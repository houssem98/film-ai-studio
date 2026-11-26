import { Router } from 'express';
import { config } from '../config.ts';
import { getDb, newId } from '../db.ts';
import {
  type AuthenticatedRequest,
  createSessionForUser,
  requireAuth,
} from '../middleware/auth.ts';
import { checkFfmpegCapabilities } from '../services/ffprobe.ts';
import { GEMINI_MODELS } from '../services/gemini.ts';
import type { ServerHealth, UsageStats, UserQuotas } from '../../src/types/studio.ts';

export const accountRouter = Router();

accountRouter.get('/health', async (_req, res) => {
  const ff = await checkFfmpegCapabilities();
  const payload: ServerHealth = {
    ok: true,
    ffmpegAvailable: ff.available,
    ffmpegVersion: ff.version,
    scenedetectAvailable: ff.scenedetectAvailable,
    geminiConfigured: Boolean(config.geminiApiKey && config.geminiApiKey !== 'MY_GEMINI_API_KEY'),
    models: { ...GEMINI_MODELS },
  };
  res.json(payload);
});

function computeUserUsage(userId: string): UsageStats {
  const db = getDb();
  const storageRow = db
    .prepare(`SELECT COALESCE(SUM(size_bytes), 0) AS total, COALESCE(SUM(CASE WHEN type IN ('video','audio') THEN duration_seconds ELSE 0 END), 0) AS dur FROM media_assets WHERE owner_id = ?`)
    .get(userId) as { total: number; dur: number };

  const events = db
    .prepare(
      `SELECT event_type, COALESCE(SUM(amount), 0) AS total FROM usage_events WHERE user_id = ? GROUP BY event_type`,
    )
    .all(userId) as Array<{ event_type: string; total: number }>;

  const map = new Map(events.map((e) => [e.event_type, e.total]));

  return {
    storageBytes: Number(storageRow.total || 0),
    totalSourceDurationSeconds: Number((storageRow.dur || 0).toFixed(1)),
    aiRequestCount: Number(map.get('ai_request') || 0),
    ttsGeneratedSeconds: Number((map.get('tts_seconds') || 0).toFixed(1)),
    renderComputeSeconds: Number((map.get('render_seconds') || 0).toFixed(1)),
    failedRenderCount: Number(map.get('render_failed') || 0),
    retriedRenderCount: Number(map.get('render_retried') || 0),
  };
}

accountRouter.get('/auth/me', requireAuth, (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const quotas: UserQuotas = {
    maxUploadBytes: config.maxUploadBytes,
    maxStorageBytes: config.maxStorageBytes,
    maxProjectDurationSeconds: config.maxProjectDurationSeconds,
    maxConcurrentRenders: config.maxRenderConcurrency,
  };
  const usage = computeUserUsage(user.id);
  res.json({ user, quotas, usage });
});

accountRouter.patch('/auth/profile', requireAuth, (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const { displayName, defaultVoice } = req.body as {
    displayName?: string;
    defaultVoice?: string;
  };
  const nextName = (displayName ?? user.displayName).trim().slice(0, 80);
  if (!nextName) {
    res.status(400).json({ error: 'Display name is required.' });
    return;
  }
  const allowedVoices = ['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr'];
  const nextVoice = defaultVoice && allowedVoices.includes(defaultVoice)
    ? defaultVoice
    : user.defaultVoice;

  const db = getDb();
  db.prepare(`UPDATE users SET display_name = ?, default_voice = ? WHERE id = ?`).run(
    nextName,
    nextVoice,
    user.id,
  );
  res.json({
    user: {
      ...user,
      displayName: nextName,
      defaultVoice: nextVoice,
    },
  });
});

accountRouter.post('/auth/switch', (req, res) => {
  const { email, displayName } = req.body as { email?: string; displayName?: string };
  const normalizedEmail = (email ?? '').trim().toLowerCase();
  if (!normalizedEmail || !normalizedEmail.includes('@')) {
    res.status(400).json({ error: 'Valid email address is required.' });
    return;
  }

  const db = getDb();
  let row = db.prepare(`SELECT * FROM users WHERE email = ?`).get(normalizedEmail) as
    | {
        id: string;
        email: string;
        display_name: string;
        default_voice: string;
        created_at: string;
      }
    | undefined;

  if (!row) {
    const id = newId('user');
    const now = new Date().toISOString();
    const safeName = (displayName ?? normalizedEmail.split('@')[0]).trim().slice(0, 80) || 'Producer';
    db.prepare(
      `INSERT INTO users (id, email, display_name, default_voice, created_at) VALUES (?, ?, ?, ?, ?)`,
    ).run(id, normalizedEmail, safeName, 'Kore', now);
    row = db.prepare(`SELECT * FROM users WHERE id = ?`).get(id) as typeof row;
  }

  createSessionForUser(res, row!.id);
  res.json({
    user: {
      id: row!.id,
      email: row!.email,
      displayName: row!.display_name,
      defaultVoice: row!.default_voice,
      createdAt: row!.created_at,
    },
  });
});
