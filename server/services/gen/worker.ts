import fs from 'node:fs';
import path from 'node:path';
import { config } from '../../config.ts';
import { getDb, newId, recordUsageEvent } from '../../db.ts';
import { extractVideoThumbnail, probeMedia } from '../ffprobe.ts';
import { buildObjectPath, computeFileSha256, deleteStorageObject } from '../storage.ts';
import { mockProvider } from './mock.ts';
import type { GenerationProvider, GenSpec } from './provider.ts';

export interface GenerationJobRow {
  id: string;
  project_id: string;
  owner_id: string;
  provider: string;
  status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
  spec_json: string;
  cost_usd: number;
  started_at: string | null;
  output_asset_id: string | null;
  error: string | null;
  created_at: string;
  updated_at: string;
}

export const MAX_ACTIVE_JOBS_PER_OWNER = 40;

const PROVIDERS: Record<string, GenerationProvider> = { mock: mockProvider };
const active = new Map<string, { ctl: AbortController; projectId: string }>();
let timer: NodeJS.Timeout | null = null;
let draining = false;

export function registerGenerationProvider(provider: GenerationProvider): void {
  PROVIDERS[provider.id] = provider;
}

export function activeGenerationProvider(): GenerationProvider | undefined {
  return PROVIDERS[config.generationProvider];
}

const billedSeconds = (p: GenerationProvider | undefined, spec: GenSpec) => p?.billedSeconds?.(spec) ?? spec.duration;

// Committed spend lives in the append-only generation_spend ledger: deleting a project or job never lowers it,
// and every enqueued job counts (a failed paid call may still bill).
export function spendCap(ownerId: string, shots: GenSpec[]) {
  const provider = activeGenerationProvider();
  const rate = provider?.costPerSecondUsd ?? Infinity;
  const requestUsd = shots.reduce((s, x) => s + billedSeconds(provider, x), 0) * rate;
  const { spent, total } = getDb()
    .prepare(
      `SELECT COALESCE(SUM(CASE WHEN owner_id = ? THEN cost_usd END), 0) AS spent, COALESCE(SUM(cost_usd), 0) AS total FROM generation_spend`,
    )
    .get(ownerId) as { spent: number; total: number };
  const capUsd = config.generationSpendCapUsd;
  const totalCapUsd = config.generationTotalSpendCapUsd || capUsd;
  const ownerOk = spent + requestUsd <= capUsd + 1e-9;
  const totalOk = total + requestUsd <= totalCapUsd + 1e-9;
  return { allowed: requestUsd <= 0 || (ownerOk && totalOk), scope: ownerOk ? 'total' : 'owner', spentUsd: spent, requestUsd, capUsd };
}

export function activeJobCount(ownerId: string): number {
  return (
    getDb()
      .prepare(`SELECT COUNT(*) AS n FROM generation_jobs WHERE owner_id = ? AND status IN ('queued', 'running')`)
      .get(ownerId) as { n: number }
  ).n;
}

export function mapGenerationJob(row: GenerationJobRow) {
  const { refImage: _serverPath, ...spec } = JSON.parse(row.spec_json) as GenSpec;
  return {
    id: row.id,
    projectId: row.project_id,
    provider: row.provider,
    status: row.status,
    spec,
    assetId: row.output_asset_id,
    error: row.error,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function getOwnedGenerationJob(jobId: string, ownerId: string): GenerationJobRow | undefined {
  return getDb().prepare(`SELECT * FROM generation_jobs WHERE id = ? AND owner_id = ?`).get(jobId, ownerId) as
    | GenerationJobRow
    | undefined;
}

export function enqueueGenerationJobs(projectId: string, ownerId: string, shots: GenSpec[]): GenerationJobRow[] {
  const db = getDb();
  const now = new Date().toISOString();
  const insertJob = db.prepare(
    `INSERT INTO generation_jobs (id, project_id, owner_id, provider, status, spec_json, cost_usd, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'queued', ?, ?, ?, ?)`,
  );
  const insertSpend = db.prepare(`INSERT INTO generation_spend (job_id, owner_id, cost_usd, created_at) VALUES (?, ?, ?, ?)`);
  const provider = activeGenerationProvider();
  const rate = provider?.costPerSecondUsd ?? 0;
  const ids = db.transaction(() =>
    shots.map((spec) => {
      const id = newId('gen');
      const cost = billedSeconds(provider, spec) * rate;
      insertJob.run(id, projectId, ownerId, config.generationProvider, JSON.stringify(spec), cost, now, now);
      insertSpend.run(id, ownerId, cost, now);
      return id;
    }),
  )();
  setImmediate(() => void drain());
  return ids.map((id) => db.prepare(`SELECT * FROM generation_jobs WHERE id = ?`).get(id) as GenerationJobRow);
}

export function cancelGenerationJob(jobId: string): boolean {
  const changed = getDb()
    .prepare(
      `UPDATE generation_jobs SET status = 'cancelled', error = 'Cancelled by user', updated_at = ?
       WHERE id = ? AND status IN ('queued', 'running')`,
    )
    .run(new Date().toISOString(), jobId).changes;
  active.get(jobId)?.ctl.abort();
  return changed > 0;
}

// Called before a project is deleted: its rows cascade away, so stop the work that would outlive them.
export function abortProjectGenerations(projectId: string): void {
  for (const job of active.values()) if (job.projectId === projectId) job.ctl.abort();
}

function fail(jobId: string, error: string): void {
  getDb()
    .prepare(`UPDATE generation_jobs SET status = 'failed', error = ?, updated_at = ? WHERE id = ? AND status = 'running'`)
    .run(error, new Date().toISOString(), jobId);
}

// Files land in storage first; the job flip to `completed` and the asset row commit together, only while the
// job is still `running`. A cancel or project delete that raced us leaves no row and no files.
async function ingest(row: GenerationJobRow, file: string, seconds: number): Promise<void> {
  const assetId = newId('ast');
  const obj = buildObjectPath('uploads', `${assetId}.mp4`);
  const thumb = buildObjectPath('thumbnails', `${assetId}.jpg`);
  let committed = false;
  try {
    fs.renameSync(file, obj.absolutePath);
    const probe = await probeMedia(obj.absolutePath);
    await extractVideoThumbnail(obj.absolutePath, thumb.absolutePath, Math.min(1, probe.durationSeconds * 0.25));
    const sha256 = await computeFileSha256(obj.absolutePath);
    const spec = JSON.parse(row.spec_json) as GenSpec;
    const db = getDb();
    const now = new Date().toISOString();
    committed = db.transaction(() => {
      const flipped = db
        .prepare(
          `UPDATE generation_jobs SET status = 'completed', output_asset_id = ?, error = NULL, updated_at = ?
           WHERE id = ? AND status = 'running'`,
        )
        .run(assetId, now, row.id).changes;
      if (!flipped) return false;
      db.prepare(
        `INSERT INTO media_assets (
           id, project_id, owner_id, type, storage_object_path, original_filename,
           mime_type, sha256, size_bytes, duration_seconds, width, height, frame_rate,
           video_codec, audio_codec, has_audio, thumbnail_object_path, processing_status,
           processing_error, origin_metadata, created_at
         ) VALUES (?, ?, ?, 'video', ?, ?, 'video/mp4', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ready', NULL, ?, ?)`,
      ).run(
        assetId,
        row.project_id,
        row.owner_id,
        obj.relativePath,
        `${row.id}.mp4`,
        sha256,
        fs.statSync(obj.absolutePath).size,
        probe.durationSeconds,
        probe.width,
        probe.height,
        probe.frameRate,
        probe.videoCodec,
        probe.audioCodec,
        probe.hasAudio ? 1 : 0,
        thumb.relativePath,
        JSON.stringify({ source: 'generated', provider: row.provider, jobId: row.id, prompt: spec.prompt, seed: spec.seed }),
        now,
      );
      recordUsageEvent(row.owner_id, 'generation_seconds', seconds, row.project_id, {
        provider: row.provider,
        jobId: row.id,
        costUsd: row.cost_usd,
      });
      return true;
    })();
  } finally {
    if (!committed) {
      deleteStorageObject(obj.relativePath);
      deleteStorageObject(thumb.relativePath);
    }
  }
}

async function runJob(row: GenerationJobRow): Promise<void> {
  const now = new Date().toISOString();
  const claimed = getDb()
    .prepare(`UPDATE generation_jobs SET status = 'running', started_at = ?, updated_at = ? WHERE id = ? AND status = 'queued'`)
    .run(now, now, row.id).changes;
  if (!claimed) return;
  const ctl = new AbortController();
  active.set(row.id, { ctl, projectId: row.project_id });
  const outDir = path.join(config.tempDir, 'gen', row.id);
  try {
    const provider = PROVIDERS[row.provider];
    if (!provider) throw new Error(`Unknown generation provider: ${row.provider}`);
    const spec = JSON.parse(row.spec_json) as GenSpec;
    const { file } = await provider.submit(spec, outDir, ctl.signal);
    if (ctl.signal.aborted) return;
    await ingest(row, file, billedSeconds(provider, spec));
  } catch (err) {
    fail(row.id, err instanceof Error ? err.message : String(err));
  } finally {
    active.delete(row.id);
    try {
      // Windows: a just-killed provider child can still hold a handle for a moment.
      fs.rmSync(outDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {
      // Best-effort temp cleanup; never fail the queue over it.
    }
  }
}

// Fair order on the single serial worker: next job belongs to the owner whose last start is oldest
// (never-started owners first), so one owner's backlog cannot starve everyone else.
const NEXT_JOB = `
  SELECT j.* FROM generation_jobs j
  LEFT JOIN (SELECT owner_id, MAX(started_at) AS last FROM generation_jobs WHERE started_at IS NOT NULL GROUP BY owner_id) o
    ON o.owner_id = j.owner_id
  WHERE j.status = 'queued'
  ORDER BY o.last IS NOT NULL, o.last ASC, j.created_at ASC, j.rowid ASC
  LIMIT 1`;

async function drain(): Promise<void> {
  if (draining) return;
  draining = true;
  try {
    for (;;) {
      const row = getDb().prepare(NEXT_JOB).get() as GenerationJobRow | undefined;
      if (!row) break;
      await runJob(row);
    }
  } finally {
    draining = false;
  }
}

export function initGenerationWorker(): void {
  getDb()
    .prepare(
      `UPDATE generation_jobs SET status = 'failed', error = 'Interrupted by server restart', updated_at = ?
       WHERE status = 'running'`,
    )
    .run(new Date().toISOString());
  if (!timer) {
    timer = setInterval(() => void drain(), 1500);
    timer.unref();
  }
  void drain();
}

export function stopGenerationWorker(): void {
  if (timer) clearInterval(timer);
  timer = null;
  for (const job of active.values()) job.ctl.abort();
}
