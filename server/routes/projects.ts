import { Router } from 'express';
import { getDb, newId } from '../db.ts';
import {
  type AuthenticatedRequest,
  getOwnedProject,
  requireAuth,
} from '../middleware/auth.ts';
import { abortProjectGenerations } from '../services/gen/worker.ts';
import { deleteStorageObject } from '../services/storage.ts';
import { createDefaultTracks } from '../services/timelineHelpers.ts';
import { mapAssetRow } from './media.ts';
import { mapRenderJobRow } from '../services/renderWorker.ts';
import type {
  AspectRatio,
  Project,
  ProjectStatus,
  SceneAnalysis,
  Storyboard,
  TargetPlatform,
  TimelineState,
} from '../../src/types/studio.ts';

export const projectsRouter = Router();

interface ProjectRow {
  id: string;
  owner_id: string;
  title: string;
  description: string;
  status: ProjectStatus;
  target_platform: TargetPlatform;
  aspect_ratio: AspectRatio;
  target_duration_seconds: number;
  language: string;
  creative_brief: string;
  cover_asset_id: string | null;
  timeline_version: number;
  created_at: string;
  updated_at: string;
}

function mapProject(row: ProjectRow): Project {
  return {
    id: row.id,
    ownerId: row.owner_id,
    title: row.title,
    description: row.description,
    status: row.status,
    targetPlatform: row.target_platform,
    aspectRatio: row.aspect_ratio,
    targetDurationSeconds: row.target_duration_seconds,
    language: row.language,
    creativeBrief: row.creative_brief,
    coverAssetId: row.cover_asset_id,
    timelineVersion: row.timeline_version,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

projectsRouter.get('/', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const search = String(req.query.search || '').trim().toLowerCase();
  const status = String(req.query.status || '').trim();

  const rows = db
    .prepare(`SELECT * FROM projects WHERE owner_id = ? ORDER BY updated_at DESC`)
    .all(req.user!.id) as ProjectRow[];

  const filtered = rows
    .filter((r) => {
      if (status && status !== 'all' && r.status !== status) return false;
      if (
        search &&
        !r.title.toLowerCase().includes(search) &&
        !r.description.toLowerCase().includes(search)
      ) {
        return false;
      }
      return true;
    })
    .map(mapProject);

  res.json({ projects: filtered });
});

projectsRouter.post('/', requireAuth, (req: AuthenticatedRequest, res) => {
  const {
    title,
    description = '',
    targetPlatform = 'youtube',
    aspectRatio = '16:9',
    targetDurationSeconds = 60,
    language = 'en',
    creativeBrief = '',
  } = req.body as Partial<Project>;

  const cleanTitle = (title ?? '').trim().slice(0, 120);
  if (!cleanTitle) {
    res.status(400).json({ error: 'Project title is required.' });
    return;
  }

  const validPlatforms: TargetPlatform[] = ['youtube', 'vertical_short', 'square_social', 'custom'];
  const validRatios: AspectRatio[] = ['16:9', '9:16', '1:1'];
  const safePlatform = validPlatforms.includes(targetPlatform) ? targetPlatform : 'youtube';
  const safeRatio = validRatios.includes(aspectRatio) ? aspectRatio : '16:9';
  const safeDur = Math.max(5, Math.min(1800, Number(targetDurationSeconds) || 60));

  const db = getDb();
  const projectId = newId('prj');
  const now = new Date().toISOString();

  const tx = db.transaction(() => {
    db.prepare(
      `INSERT INTO projects (
        id, owner_id, title, description, status, target_platform, aspect_ratio,
        target_duration_seconds, language, creative_brief, cover_asset_id,
        timeline_version, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?, NULL, 1, ?, ?)`,
    ).run(
      projectId,
      req.user!.id,
      cleanTitle,
      String(description).slice(0, 1000),
      safePlatform,
      safeRatio,
      safeDur,
      String(language || 'en').slice(0, 16),
      String(creativeBrief).slice(0, 2000),
      now,
      now,
    );

    const tracks = createDefaultTracks(projectId);
    db.prepare(
      `INSERT INTO timelines (project_id, version, tracks_json, clips_json, updated_at)
       VALUES (?, 1, ?, '[]', ?)`,
    ).run(projectId, JSON.stringify(tracks), now);
  });

  tx();
  const created = getOwnedProject(projectId, req.user!.id);
  res.status(201).json({ project: created });
});

projectsRouter.get('/:projectId', requireAuth, (req: AuthenticatedRequest, res) => {
  const project = getOwnedProject(req.params.projectId, req.user!.id);
  if (!project) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }

  const db = getDb();
  const timelineRow = db
    .prepare(`SELECT * FROM timelines WHERE project_id = ?`)
    .get(project.id) as
    | { project_id: string; version: number; tracks_json: string; clips_json: string; updated_at: string }
    | undefined;

  const timeline: TimelineState = timelineRow
    ? {
        projectId: project.id,
        version: timelineRow.version,
        tracks: JSON.parse(timelineRow.tracks_json),
        clips: JSON.parse(timelineRow.clips_json),
        updatedAt: timelineRow.updated_at,
      }
    : {
        projectId: project.id,
        version: 1,
        tracks: createDefaultTracks(project.id),
        clips: [],
        updatedAt: project.updatedAt,
      };

  const assetRows = db
    .prepare(`SELECT * FROM media_assets WHERE project_id = ? AND owner_id = ? ORDER BY created_at DESC`)
    .all(project.id, req.user!.id) as Parameters<typeof mapAssetRow>[0][];
  const assets = assetRows.map(mapAssetRow);

  const analysisRows = db
    .prepare(`SELECT * FROM scene_analyses WHERE project_id = ? ORDER BY analysis_version DESC, created_at DESC`)
    .all(project.id) as Array<{
    id: string;
    project_id: string;
    asset_id: string;
    analysis_version: number;
    status: SceneAnalysis['status'];
    model_used: string;
    full_transcript: string;
    suggested_title: string;
    suggested_description: string;
    chapter_suggestions: string;
    scenes_json: string;
    error: string | null;
    created_at: string;
  }>;

  const analyses: SceneAnalysis[] = analysisRows.map((a) => ({
    id: a.id,
    projectId: a.project_id,
    assetId: a.asset_id,
    analysisVersion: a.analysis_version,
    status: a.status,
    modelUsed: a.model_used,
    fullTranscript: a.full_transcript,
    suggestedTitle: a.suggested_title,
    suggestedDescription: a.suggested_description,
    chapterSuggestions: JSON.parse(a.chapter_suggestions),
    scenes: JSON.parse(a.scenes_json),
    error: a.error,
    createdAt: a.created_at,
  }));

  const storyboardRows = db
    .prepare(`SELECT * FROM storyboards WHERE project_id = ? ORDER BY version DESC`)
    .all(project.id) as Array<{
    id: string;
    project_id: string;
    version: number;
    title: string;
    status: Storyboard['status'];
    items_json: string;
    created_at: string;
    updated_at: string;
  }>;

  const storyboards: Storyboard[] = storyboardRows.map((s) => ({
    id: s.id,
    projectId: s.project_id,
    version: s.version,
    title: s.title,
    status: s.status,
    items: JSON.parse(s.items_json),
    createdAt: s.created_at,
    updatedAt: s.updated_at,
  }));

  const renderRows = db
    .prepare(`SELECT * FROM render_jobs WHERE project_id = ? AND owner_id = ? ORDER BY created_at DESC`)
    .all(project.id, req.user!.id) as Parameters<typeof mapRenderJobRow>[0][];
  const renderJobs = renderRows.map((r) => mapRenderJobRow(r, project.title));

  res.json({
    project,
    timeline,
    assets,
    analyses,
    storyboards,
    renderJobs,
  });
});

projectsRouter.patch('/:projectId', requireAuth, (req: AuthenticatedRequest, res) => {
  const project = getOwnedProject(req.params.projectId, req.user!.id);
  if (!project) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }

  const body = req.body as Partial<Project>;
  const nextTitle = body.title !== undefined ? body.title.trim().slice(0, 120) : project.title;
  if (!nextTitle) {
    res.status(400).json({ error: 'Project title cannot be empty.' });
    return;
  }

  const validRatios: AspectRatio[] = ['16:9', '9:16', '1:1'];
  const validPlatforms: TargetPlatform[] = ['youtube', 'vertical_short', 'square_social', 'custom'];
  const validStatuses: ProjectStatus[] = ['draft', 'analyzing', 'editing', 'rendering', 'exported'];

  const nextRatio = body.aspectRatio && validRatios.includes(body.aspectRatio)
    ? body.aspectRatio
    : project.aspectRatio;
  const nextPlatform = body.targetPlatform && validPlatforms.includes(body.targetPlatform)
    ? body.targetPlatform
    : project.targetPlatform;
  const nextStatus = body.status && validStatuses.includes(body.status)
    ? body.status
    : project.status;

  const now = new Date().toISOString();
  const db = getDb();
  db.prepare(
    `UPDATE projects
     SET title = ?, description = ?, status = ?, target_platform = ?, aspect_ratio = ?,
         target_duration_seconds = ?, language = ?, creative_brief = ?, cover_asset_id = ?,
         updated_at = ?
     WHERE id = ? AND owner_id = ?`,
  ).run(
    nextTitle,
    body.description !== undefined ? String(body.description).slice(0, 1000) : project.description,
    nextStatus,
    nextPlatform,
    nextRatio,
    body.targetDurationSeconds !== undefined
      ? Math.max(5, Math.min(1800, Number(body.targetDurationSeconds) || project.targetDurationSeconds))
      : project.targetDurationSeconds,
    body.language !== undefined ? String(body.language).slice(0, 16) : project.language,
    body.creativeBrief !== undefined ? String(body.creativeBrief).slice(0, 2000) : project.creativeBrief,
    body.coverAssetId !== undefined ? body.coverAssetId : project.coverAssetId,
    now,
    project.id,
    req.user!.id,
  );

  res.json({ project: getOwnedProject(project.id, req.user!.id) });
});

projectsRouter.delete('/:projectId', requireAuth, (req: AuthenticatedRequest, res) => {
  const project = getOwnedProject(req.params.projectId, req.user!.id);
  if (!project) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }

  const db = getDb();
  const assets = db
    .prepare(`SELECT storage_object_path, thumbnail_object_path FROM media_assets WHERE project_id = ?`)
    .all(project.id) as Array<{ storage_object_path: string; thumbnail_object_path: string | null }>;

  abortProjectGenerations(project.id);
  db.prepare(`DELETE FROM projects WHERE id = ? AND owner_id = ?`).run(project.id, req.user!.id);

  for (const a of assets) {
    deleteStorageObject(a.storage_object_path);
    deleteStorageObject(a.thumbnail_object_path);
  }

  res.json({ deleted: true, projectId: project.id });
});
