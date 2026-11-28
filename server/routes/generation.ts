import { type Response, Router } from 'express';
import { type AuthenticatedRequest, getOwnedProject, requireAuth } from '../middleware/auth.ts';
import { CAMERA_PROMPTS } from '../services/gen/cameraPrompts.ts';
import { buildCharacterShots, type CharacterProfile, resolveCharacterImage } from '../services/gen/character.ts';
import type { GenSpec } from '../services/gen/provider.ts';
import {
  activeGenerationProvider,
  activeJobCount,
  cancelGenerationJob,
  MAX_ACTIVE_JOBS_PER_OWNER,
  enqueueGenerationJobs,
  getOwnedGenerationJob,
  mapGenerationJob,
  spendCap,
} from '../services/gen/worker.ts';
import type { ShotSpec } from '../../src/types/studio.ts';

export const generationRouter = Router();

const ASPECTS = new Set(['9:16', '16:9', '1:1']);
const str = (v: unknown, max: number) => typeof v === 'string' && v.trim().length > 0 && v.length <= max;
const optStr = (v: unknown, max: number) => v === undefined || str(v, max);
// Timeline is 30 fps: requested lengths snap to whole frames so outputs and billing match exactly.
const snap = (d: number) => Math.max(1, Math.round(d * 30)) / 30;
const timing = (v: { aspect?: unknown; duration?: unknown; seed?: unknown }) =>
  typeof v.aspect === 'string' &&
  ASPECTS.has(v.aspect) &&
  typeof v.duration === 'number' &&
  v.duration > 0 &&
  v.duration <= 60 &&
  Number.isInteger(v.seed) &&
  (v.seed as number) >= 0;

function parseShot(s: unknown): GenSpec | null {
  const v = s as Partial<GenSpec> | null;
  if (!v || !str(v.prompt, 2000) || !timing(v)) return null;
  return { prompt: v.prompt!.trim(), aspect: v.aspect!, duration: snap(v.duration!), seed: v.seed! };
}

function parseShotSpec(s: unknown): ShotSpec | null {
  const v = s as Partial<ShotSpec> | null;
  if (!v || !str(v.subject, 500) || !optStr(v.wardrobe, 500) || !optStr(v.action, 500) || !timing(v)) return null;
  if (typeof v.camera !== 'string' || !(v.camera in CAMERA_PROMPTS)) return null;
  return { subject: v.subject!, wardrobe: v.wardrobe, action: v.action, camera: v.camera, aspect: v.aspect!, duration: snap(v.duration!), seed: v.seed! };
}

function parseList<T>(raw: unknown, parse: (s: unknown) => T | null): T[] | null {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 20) return null;
  const out = raw.map(parse);
  return out.some((x) => !x) ? null : (out as T[]);
}

// Check and enqueue run synchronously, so concurrent requests cannot both pass the cap.
function enqueueWithinCap(req: AuthenticatedRequest, res: Response, projectId: string, specs: GenSpec[]): void {
  if (!activeGenerationProvider()) {
    res.status(503).json({ error: 'Configured generation provider is not available.' });
    return;
  }
  if (activeJobCount(req.user!.id) + specs.length > MAX_ACTIVE_JOBS_PER_OWNER) {
    res.status(429).json({ error: `At most ${MAX_ACTIVE_JOBS_PER_OWNER} generation jobs may be queued or running per account.` });
    return;
  }
  const spend = spendCap(req.user!.id, specs);
  if (!spend.allowed) {
    res.status(402).json({
      error:
        spend.scope === 'total'
          ? 'Studio-wide generation spend cap reached.'
          : `Generation spend cap reached: $${spend.spentUsd.toFixed(2)} spent + $${spend.requestUsd.toFixed(2)} requested > $${spend.capUsd.toFixed(2)} cap.`,
      ...spend,
    });
    return;
  }
  const jobs = enqueueGenerationJobs(projectId, req.user!.id, specs);
  res.status(202).json({ jobs: jobs.map(mapGenerationJob) });
}

generationRouter.post('/projects/:projectId/generations', requireAuth, (req: AuthenticatedRequest, res) => {
  const project = getOwnedProject(req.params.projectId, req.user!.id);
  if (!project) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  const shots = parseList((req.body as { shots?: unknown })?.shots, parseShot);
  if (!shots) {
    res.status(400).json({ error: 'shots must be 1–20 items of { prompt, aspect, duration (0–60 s), seed }.' });
    return;
  }
  enqueueWithinCap(req, res, project.id, shots);
});

generationRouter.post('/projects/:projectId/character-shots', requireAuth, (req: AuthenticatedRequest, res) => {
  const project = getOwnedProject(req.params.projectId, req.user!.id);
  if (!project) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  const body = req.body as { character?: Partial<CharacterProfile>; shots?: unknown };
  const c = body?.character;
  if (!c || !str(c.wardrobe, 500) || !optStr(c.description, 500) || !str(c.refImageAssetId, 64)) {
    res.status(400).json({ error: 'character needs wardrobe and refImageAssetId (an image you uploaded).' });
    return;
  }
  const refImage = resolveCharacterImage(req.user!.id, c.refImageAssetId!);
  if (!refImage) {
    res.status(400).json({ error: 'Character reference image not found in your media.' });
    return;
  }
  const shots = parseList(body.shots, parseShotSpec);
  if (!shots) {
    res.status(400).json({ error: 'shots must be 1–20 ShotSpecs { subject, camera, aspect, duration (0–60 s), seed }.' });
    return;
  }
  const profile: CharacterProfile = { description: c.description, wardrobe: c.wardrobe!, refImageAssetId: c.refImageAssetId! };
  enqueueWithinCap(req, res, project.id, buildCharacterShots(profile, refImage, shots, activeGenerationProvider()?.maxPromptChars ?? 2000));
});

generationRouter.get('/generations/:jobId', requireAuth, (req: AuthenticatedRequest, res) => {
  const row = getOwnedGenerationJob(req.params.jobId, req.user!.id);
  if (!row) {
    res.status(404).json({ error: 'Generation job not found.' });
    return;
  }
  res.json({ job: mapGenerationJob(row) });
});

generationRouter.post('/generations/:jobId/cancel', requireAuth, (req: AuthenticatedRequest, res) => {
  const row = getOwnedGenerationJob(req.params.jobId, req.user!.id);
  if (!row) {
    res.status(404).json({ error: 'Generation job not found.' });
    return;
  }
  if (!cancelGenerationJob(row.id)) {
    res.status(400).json({ error: 'Generation job can no longer be cancelled.' });
    return;
  }
  res.json({ job: mapGenerationJob(getOwnedGenerationJob(row.id, req.user!.id)!) });
});
