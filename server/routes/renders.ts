import { Router } from 'express';
import fs from 'node:fs';
import { EXPORT_PRESETS } from '../../src/constants/templates.ts';
import type { ExportPresetId, ExportSettings } from '../../src/types/studio.ts';
import { config } from '../config.ts';
import { getDb, newId, recordUsageEvent } from '../db.ts';
import {
  type AuthenticatedRequest,
  getOwnedProject,
  requireAuth,
  resolveSessionUser,
} from '../middleware/auth.ts';
import {
  cancelRenderJob,
  mapRenderJobRow,
  triggerRenderWorkerPoll,
} from '../services/renderWorker.ts';
import { resolveSafeStoragePath, verifySignedAssetToken } from '../services/storage.ts';
import { computeTimelineDuration } from '../services/timelineHelpers.ts';
import { mapAssetRow } from './media.ts';

export const rendersRouter = Router();

rendersRouter.get('/renders', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const projectId = String(req.query.projectId || '').trim();

  const rows = (
    projectId
      ? db
          .prepare(
            `SELECT r.*, p.title AS project_title FROM render_jobs r
             JOIN projects p ON p.id = r.project_id
             WHERE r.owner_id = ? AND r.project_id = ?
             ORDER BY r.created_at DESC`,
          )
          .all(req.user!.id, projectId)
      : db
          .prepare(
            `SELECT r.*, p.title AS project_title FROM render_jobs r
             JOIN projects p ON p.id = r.project_id
             WHERE r.owner_id = ?
             ORDER BY r.created_at DESC`,
          )
          .all(req.user!.id)
  ) as Array<Parameters<typeof mapRenderJobRow>[0] & { project_title: string }>;

  res.json({
    renderJobs: rows.map((r) => mapRenderJobRow(r, r.project_title)),
  });
});

rendersRouter.post('/projects/:projectId/renders', requireAuth, (req: AuthenticatedRequest, res) => {
  const project = getOwnedProject(req.params.projectId, req.user!.id);
  if (!project) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }

  const { presetId = 'youtube_hd', burnSubtitles = true } = req.body as {
    presetId?: ExportPresetId;
    burnSubtitles?: boolean;
  };

  const preset = EXPORT_PRESETS[presetId] ?? EXPORT_PRESETS.youtube_hd;
  const exportSettings: ExportSettings = {
    presetId: preset.presetId,
    width: preset.width,
    height: preset.height,
    aspectRatio: preset.aspectRatio,
    fps: preset.fps,
    videoBitrateKbps: preset.videoBitrateKbps,
    audioBitrateKbps: preset.audioBitrateKbps,
    burnSubtitles: Boolean(burnSubtitles),
  };

  const db = getDb();
  const tlRow = db.prepare(`SELECT * FROM timelines WHERE project_id = ?`).get(project.id) as
    | { version: number; tracks_json: string; clips_json: string }
    | undefined;
  if (!tlRow) {
    res.status(400).json({ error: 'Project timeline not initialized.' });
    return;
  }

  const duration = computeTimelineDuration(JSON.parse(tlRow.tracks_json), JSON.parse(tlRow.clips_json));
  if (duration <= 0.2) {
    res.status(400).json({
      error: 'Timeline has no visible clips. Add footage, images, or motion graphics before exporting.',
    });
    return;
  }

  // Enforce per-user pending/active render limit
  const activeCountRow = db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM render_jobs
       WHERE owner_id = ? AND status IN ('queued','validating','preparing_assets','rendering','mixing_audio','encoding','verifying','uploading')`,
    )
    .get(req.user!.id) as { cnt: number };

  if (activeCountRow.cnt >= config.maxRenderConcurrency + 3) {
    res.status(429).json({
      error: 'Too many active or queued renders for your workspace. Wait for an active export to finish.',
    });
    return;
  }

  const jobId = newId('rnd');
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO render_jobs (
       id, project_id, owner_id, timeline_version, status, progress, stage_message,
       export_settings_json, output_asset_id, verification_report_json, error, retry_count,
       created_at, updated_at, completed_at
     ) VALUES (?, ?, ?, ?, 'queued', 0, 'Queued for background worker', ?, NULL, NULL, NULL, 0, ?, ?, NULL)`,
  ).run(jobId, project.id, req.user!.id, tlRow.version, JSON.stringify(exportSettings), now, now);

  db.prepare(`UPDATE projects SET status = 'rendering', updated_at = ? WHERE id = ?`).run(
    now,
    project.id,
  );

  triggerRenderWorkerPoll();

  const row = db
    .prepare(`SELECT * FROM render_jobs WHERE id = ?`)
    .get(jobId) as Parameters<typeof mapRenderJobRow>[0];

  res.status(202).json({ renderJob: mapRenderJobRow(row, project.title) });
});

rendersRouter.get('/renders/:jobId', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT r.*, p.title AS project_title FROM render_jobs r
       JOIN projects p ON p.id = r.project_id
       WHERE r.id = ? AND r.owner_id = ?`,
    )
    .get(req.params.jobId, req.user!.id) as
    | (Parameters<typeof mapRenderJobRow>[0] & { project_title: string })
    | undefined;

  if (!row) {
    res.status(404).json({ error: 'Render job not found.' });
    return;
  }
  res.json({ renderJob: mapRenderJobRow(row, row.project_title) });
});

rendersRouter.post('/renders/:jobId/cancel', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const row = db
    .prepare(`SELECT * FROM render_jobs WHERE id = ? AND owner_id = ?`)
    .get(req.params.jobId, req.user!.id) as Parameters<typeof mapRenderJobRow>[0] | undefined;

  if (!row) {
    res.status(404).json({ error: 'Render job not found.' });
    return;
  }

  const cancelled = cancelRenderJob(row.id);
  if (!cancelled) {
    res.status(400).json({ error: 'Render job can no longer be cancelled.' });
    return;
  }

  const updated = db
    .prepare(`SELECT * FROM render_jobs WHERE id = ?`)
    .get(row.id) as Parameters<typeof mapRenderJobRow>[0];
  res.json({ renderJob: mapRenderJobRow(updated) });
});

rendersRouter.post('/renders/:jobId/retry', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const row = db
    .prepare(`SELECT * FROM render_jobs WHERE id = ? AND owner_id = ?`)
    .get(req.params.jobId, req.user!.id) as Parameters<typeof mapRenderJobRow>[0] | undefined;

  if (!row) {
    res.status(404).json({ error: 'Render job not found.' });
    return;
  }
  if (row.status !== 'failed' && row.status !== 'cancelled') {
    res.status(400).json({ error: 'Only failed or cancelled jobs can be retried.' });
    return;
  }

  const now = new Date().toISOString();
  db.prepare(
    `UPDATE render_jobs
     SET status = 'queued', progress = 0, stage_message = 'Re-queued for retry',
         error = NULL, retry_count = retry_count + 1, completed_at = NULL, updated_at = ?
     WHERE id = ?`,
  ).run(now, row.id);

  recordUsageEvent(req.user!.id, 'render_retried', 1, row.project_id, { jobId: row.id });
  triggerRenderWorkerPoll();

  const updated = db
    .prepare(`SELECT * FROM render_jobs WHERE id = ?`)
    .get(row.id) as Parameters<typeof mapRenderJobRow>[0];
  res.json({ renderJob: mapRenderJobRow(updated) });
});

rendersRouter.get('/exports', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT r.*, p.title AS project_title FROM render_jobs r
       JOIN projects p ON p.id = r.project_id
       WHERE r.owner_id = ? AND r.status = 'completed' AND r.output_asset_id IS NOT NULL
       ORDER BY r.completed_at DESC`,
    )
    .all(req.user!.id) as Array<Parameters<typeof mapRenderJobRow>[0] & { project_title: string }>;

  const exportsList = rows.map((r) => {
    const assetRow = db
      .prepare(`SELECT * FROM media_assets WHERE id = ?`)
      .get(r.output_asset_id!) as Parameters<typeof mapAssetRow>[0] | undefined;

    return {
      renderJob: mapRenderJobRow(r, r.project_title),
      asset: assetRow ? mapAssetRow(assetRow) : null,
    };
  });

  res.json({ exports: exportsList });
});

rendersRouter.get('/exports/:assetId/download', (req, res) => {
  const db = getDb();
  const row = db
    .prepare(`SELECT * FROM media_assets WHERE id = ? AND type = 'export'`)
    .get(req.params.assetId) as Parameters<typeof mapAssetRow>[0] | undefined;

  if (!row) {
    res.status(404).json({ error: 'Export file not found.' });
    return;
  }

  const token = typeof req.query.token === 'string' ? req.query.token : undefined;
  const tokenOk = verifySignedAssetToken(token, row.id, row.owner_id, 'download');
  if (!tokenOk) {
    const user = resolveSessionUser(req, res);
    if (user.id !== row.owner_id) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
  }

  const absPath = resolveSafeStoragePath(row.storage_object_path);
  if (!fs.existsSync(absPath)) {
    res.status(404).json({ error: 'Exported MP4 file missing on disk.' });
    return;
  }

  const stat = fs.statSync(absPath);
  res.setHeader('Content-Type', 'video/mp4');
  res.setHeader('Content-Length', stat.size);
  res.setHeader('Content-Disposition', `attachment; filename="${row.original_filename}"`);
  fs.createReadStream(absPath).pipe(res);
});
