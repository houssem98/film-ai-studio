import { Router } from 'express';
import { type AuthenticatedRequest, getOwnedProject, requireAuth } from '../middleware/auth.ts';
import type { GenSpec } from '../services/gen/provider.ts';
import {
  activeGenerationProvider,
  cancelGenerationJob,
  enqueueGenerationJobs,
  getOwnedGenerationJob,
  mapGenerationJob,
  spendCap,
} from '../services/gen/worker.ts';

export const generationRouter = Router();

const ASPECTS = new Set(['9:16', '16:9', '1:1']);

function parseShot(s: unknown): GenSpec | null {
  const v = s as Partial<GenSpec> | null;
  if (!v || typeof v.prompt !== 'string' || !v.prompt.trim() || v.prompt.length > 2000) return null;
  if (typeof v.aspect !== 'string' || !ASPECTS.has(v.aspect)) return null;
  if (typeof v.duration !== 'number' || !(v.duration > 0 && v.duration <= 60)) return null;
  if (!Number.isInteger(v.seed) || (v.seed as number) < 0) return null;
  return { prompt: v.prompt.trim(), aspect: v.aspect, duration: v.duration, seed: v.seed as number };
}

generationRouter.post('/projects/:projectId/generations', requireAuth, (req: AuthenticatedRequest, res) => {
  const project = getOwnedProject(req.params.projectId, req.user!.id);
  if (!project) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  const raw = (req.body as { shots?: unknown })?.shots;
  const shots = Array.isArray(raw) && raw.length >= 1 && raw.length <= 20 ? raw.map(parseShot) : [null];
  if (shots.some((s) => !s)) {
    res.status(400).json({ error: 'shots must be 1–20 items of { prompt, aspect, duration (0–60 s), seed }.' });
    return;
  }
  if (!activeGenerationProvider()) {
    res.status(503).json({ error: 'Configured generation provider is not available.' });
    return;
  }
  // Check and enqueue run synchronously, so concurrent requests cannot both pass the cap.
  const spend = spendCap(req.user!.id, shots as GenSpec[]);
  if (!spend.allowed) {
    res.status(402).json({
      error: `Generation spend cap reached: $${spend.spentUsd.toFixed(2)} spent + $${spend.requestUsd.toFixed(2)} requested > $${spend.capUsd.toFixed(2)} cap.`,
      ...spend,
    });
    return;
  }
  const jobs = enqueueGenerationJobs(project.id, req.user!.id, shots as GenSpec[]);
  res.status(202).json({ jobs: jobs.map(mapGenerationJob) });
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
