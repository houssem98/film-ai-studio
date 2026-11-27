import { Router } from 'express';
import { FIGHT_EDIT_TEMPLATE } from '../../src/constants/templates.ts';
import type { AthleteEditPlan, CameraMove, TimelineTrack, TransitionType } from '../../src/types/studio.ts';
import { getDb } from '../db.ts';
import { type AuthenticatedRequest, getOwnedProject, requireAuth } from '../middleware/auth.ts';
import { detectBeats } from '../services/beats.ts';
import { planAthleteEdit } from '../services/gemini.ts';
import { resolveSafeStoragePath } from '../services/storage.ts';
import { buildFightEditTimeline } from '../services/timelineHelpers.ts';

export const fightEditRouter = Router();

const str = (v: unknown, max: number): v is string => typeof v === 'string' && v.trim().length > 0 && v.length <= max;

// The plan comes back from the client: re-clamp it to the template before it reaches the renderer.
function parsePlan(raw: unknown): AthleteEditPlan | null {
  const t = FIGHT_EDIT_TEMPLATE;
  const p = raw as { hookText?: unknown; shots?: unknown } | null;
  if (!p || typeof p.hookText !== 'string' || p.hookText.length > 300) return null;
  if (!Array.isArray(p.shots) || p.shots.length < t.minShots || p.shots.length > t.maxShots) return null;
  const shots = (p.shots as Array<Record<string, unknown>>).map((s) => ({
    description: String(s?.description ?? '').slice(0, 500),
    captionLine: String(s?.captionLine ?? '').split(/\s+/).filter(Boolean).slice(0, t.maxCaptionWords).join(' '),
    duration: Number(s?.duration),
    cameraMove: t.cameraMoves.includes(s?.cameraMove as CameraMove) ? (s.cameraMove as CameraMove) : t.defaultCameraMove,
    transition: t.transitions.includes(s?.transition as TransitionType) ? (s.transition as TransitionType) : t.defaultTransition,
  }));
  if (shots.some((s) => !(s.duration >= 1 && s.duration <= 10))) return null;
  return { hookText: p.hookText, hookSeconds: t.hookSeconds, shots };
}

fightEditRouter.post('/projects/:projectId/fight-edit/plan', requireAuth, async (req: AuthenticatedRequest, res) => {
  const project = getOwnedProject(req.params.projectId, req.user!.id);
  if (!project) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  const { fighterName, brief, language } = (req.body ?? {}) as Record<string, unknown>;
  if (!str(fighterName, 120) || !str(brief, 2000) || !str(language, 40)) {
    res.status(400).json({ error: 'fighterName, brief and language are required.' });
    return;
  }
  try {
    res.json({ plan: await planAthleteEdit({ fighterName, brief, language }) });
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : 'Director failed.' });
  }
});

fightEditRouter.post('/projects/:projectId/fight-edit/assemble', requireAuth, async (req: AuthenticatedRequest, res) => {
  const project = getOwnedProject(req.params.projectId, req.user!.id);
  if (!project) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  const body = (req.body ?? {}) as { plan?: unknown; hookAssetId?: unknown; musicAssetId?: unknown; shotAssetIds?: unknown };
  const plan = parsePlan(body.plan);
  const shotAssetIds = Array.isArray(body.shotAssetIds) ? body.shotAssetIds : [];
  if (!plan || !str(body.hookAssetId, 64) || !str(body.musicAssetId, 64) || shotAssetIds.length !== plan.shots.length) {
    res.status(400).json({ error: 'Need a plan of 8–10 shots, hookAssetId, musicAssetId and one shotAssetId per shot.' });
    return;
  }

  const db = getDb();
  const asset = (id: unknown, type: 'video' | 'audio') =>
    typeof id === 'string'
      ? (db
          .prepare(`SELECT storage_object_path FROM media_assets WHERE id = ? AND project_id = ? AND owner_id = ? AND type = ?`)
          .get(id, project.id, req.user!.id, type) as { storage_object_path: string } | undefined)
      : undefined;
  const music = asset(body.musicAssetId, 'audio');
  if (!asset(body.hookAssetId, 'video') || !music || shotAssetIds.some((id) => !asset(id, 'video'))) {
    res.status(400).json({ error: 'Hook, music and shot assets must be your video/audio media in this project.' });
    return;
  }

  const tl = db.prepare(`SELECT version, tracks_json FROM timelines WHERE project_id = ?`).get(project.id) as
    | { version: number; tracks_json: string }
    | undefined;
  if (!tl) {
    res.status(404).json({ error: 'Project timeline does not exist.' });
    return;
  }
  const tracks = JSON.parse(tl.tracks_json) as TimelineTrack[];
  const beats = await detectBeats(resolveSafeStoragePath(music.storage_object_path));
  const clips = buildFightEditTimeline({
    projectId: project.id,
    tracks,
    plan,
    hookAssetId: body.hookAssetId as string,
    shotAssetIds: shotAssetIds as string[],
    musicAssetId: body.musicAssetId as string,
    beats,
  });

  const now = new Date().toISOString();
  const version = tl.version + 1;
  db.prepare(`UPDATE timelines SET version = ?, clips_json = ?, updated_at = ? WHERE project_id = ?`).run(
    version,
    JSON.stringify(clips),
    now,
    project.id,
  );
  db.prepare(`UPDATE projects SET timeline_version = ?, status = 'editing', updated_at = ? WHERE id = ?`).run(version, now, project.id);
  res.json({ timeline: { projectId: project.id, version, tracks, clips, updatedAt: now } });
});
