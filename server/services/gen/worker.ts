import fs from 'node:fs';
import path from 'node:path';
import { config } from '../../config.ts';
import { getDb, newId, recordUsageEvent } from '../../db.ts';
import { extractVideoThumbnail, probeMedia } from '../ffprobe.ts';
import { buildObjectPath, computeFileSha256 } from '../storage.ts';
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
  output_asset_id: string | null;
  error: string | null;
  created_at: string;
  updated_at: string;
}

const PROVIDERS: Record<string, GenerationProvider> = { mock: mockProvider };
const active = new Map<string, AbortController>();
let timer: NodeJS.Timeout | null = null;
let draining = false;

export function registerGenerationProvider(provider: GenerationProvider): void {
  PROVIDERS[provider.id] = provider;
}

export function activeGenerationProvider(): GenerationProvider | undefined {
  return PROVIDERS[config.generationProvider];
}

// Committed spend counts every job ever enqueued (any status): a failed paid call may still bill.
export function spendCap(ownerId: string, shots: GenSpec[]) {
  const rate = activeGenerationProvider()?.costPerSecondUsd ?? Infinity;
  const requestUsd = shots.reduce((s, x) => s + x.duration, 0) * rate;
  const { spent } = getDb()
    .prepare(`SELECT COALESCE(SUM(cost_usd), 0) AS spent FROM generation_jobs WHERE owner_id = ?`)
    .get(ownerId) as { spent: number };
  const capUsd = config.generationSpendCapUsd;
  return { allowed: spent + requestUsd <= capUsd + 1e-9, spentUsd: spent, requestUsd, capUsd };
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
  const insert = db.prepare(
    `INSERT INTO generation_jobs (id, project_id, owner_id, provider, status, spec_json, cost_usd, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'queued', ?, ?, ?, ?)`,
  );
  const rate = activeGenerationProvider()?.costPerSecondUsd ?? 0;
  const ids = db.transaction(() =>
    shots.map((spec) => {
      const id = newId('gen');
      insert.run(id, projectId, ownerId, config.generationProvider, JSON.stringify(spec), spec.duration * rate, now, now);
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
  active.get(jobId)?.abort();
  return changed > 0;
}

function finish(jobId: string, status: 'completed' | 'failed', assetId: string | null, error: string | null): boolean {
  return getDb()
    .prepare(
      `UPDATE generation_jobs SET status = ?, output_asset_id = ?, error = ?, updated_at = ?
       WHERE id = ? AND status = 'running'`,
    )
    .run(status, assetId, error, new Date().toISOString(), jobId).changes > 0;
}

async function ingest(row: GenerationJobRow, file: string): Promise<string> {
  const assetId = newId('ast');
  const obj = buildObjectPath('uploads', `${assetId}.mp4`);
  fs.renameSync(file, obj.absolutePath);
  const probe = await probeMedia(obj.absolutePath);
  const thumb = buildObjectPath('thumbnails', `${assetId}.jpg`);
  await extractVideoThumbnail(obj.absolutePath, thumb.absolutePath, Math.min(1, probe.durationSeconds * 0.25));
  const spec = JSON.parse(row.spec_json) as GenSpec;
  getDb()
    .prepare(
      `INSERT INTO media_assets (
         id, project_id, owner_id, type, storage_object_path, original_filename,
         mime_type, sha256, size_bytes, duration_seconds, width, height, frame_rate,
         video_codec, audio_codec, has_audio, thumbnail_object_path, processing_status,
         processing_error, origin_metadata, created_at
       ) VALUES (?, ?, ?, 'video', ?, ?, 'video/mp4', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ready', NULL, ?, ?)`,
    )
    .run(
      assetId,
      row.project_id,
      row.owner_id,
      obj.relativePath,
      `${row.id}.mp4`,
      await computeFileSha256(obj.absolutePath),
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
      new Date().toISOString(),
    );
  return assetId;
}

async function runJob(row: GenerationJobRow): Promise<void> {
  const db = getDb();
  const claimed = db
    .prepare(`UPDATE generation_jobs SET status = 'running', updated_at = ? WHERE id = ? AND status = 'queued'`)
    .run(new Date().toISOString(), row.id).changes;
  if (!claimed) return;
  const ctl = new AbortController();
  active.set(row.id, ctl);
  const outDir = path.join(config.tempDir, 'gen', row.id);
  try {
    const provider = PROVIDERS[row.provider];
    if (!provider) throw new Error(`Unknown generation provider: ${row.provider}`);
    const spec = JSON.parse(row.spec_json) as GenSpec;
    const { file } = await provider.submit(spec, outDir, ctl.signal);
    if (ctl.signal.aborted) return;
    if (finish(row.id, 'completed', await ingest(row, file), null)) {
      recordUsageEvent(row.owner_id, 'generation_seconds', spec.duration, row.project_id, {
        provider: row.provider,
        jobId: row.id,
        costUsd: row.cost_usd,
      });
    }
  } catch (err) {
    finish(row.id, 'failed', null, err instanceof Error ? err.message : String(err));
  } finally {
    active.delete(row.id);
    fs.rmSync(outDir, { recursive: true, force: true });
  }
}

async function drain(): Promise<void> {
  if (draining) return;
  draining = true;
  try {
    for (;;) {
      const row = getDb()
        .prepare(`SELECT * FROM generation_jobs WHERE status = 'queued' ORDER BY created_at ASC, rowid ASC LIMIT 1`)
        .get() as GenerationJobRow | undefined;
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
  for (const ctl of active.values()) ctl.abort();
}
