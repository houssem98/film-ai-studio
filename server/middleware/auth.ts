import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { getDb, newId } from '../db.ts';
import type { Project, User } from '../../src/types/studio.ts';

export interface AuthenticatedRequest extends Request {
  user?: User;
}

interface UserRow {
  id: string;
  email: string;
  display_name: string;
  default_voice: string;
  created_at: string;
}

function mapUser(row: UserRow): User {
  return {
    id: row.id,
    email: row.email,
    displayName: row.display_name,
    defaultVoice: (row.default_voice as User['defaultVoice']) || 'Kore',
    createdAt: row.created_at,
  };
}

export function createSessionForUser(res: Response, userId: string): string {
  const db = getDb();
  const token = crypto.randomBytes(24).toString('hex');
  const now = new Date();
  const expires = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
  db.prepare(
    `INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)`,
  ).run(token, userId, now.toISOString(), expires.toISOString());

  res.cookie('ff_session', token, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: 30 * 24 * 60 * 60 * 1000,
  });
  return token;
}

export function resolveSessionUser(req: Request, res: Response): User {
  const db = getDb();
  const cookieToken = req.cookies?.ff_session as string | undefined;

  if (cookieToken) {
    const row = db
      .prepare(
        `SELECT u.* FROM sessions s
         JOIN users u ON u.id = s.user_id
         WHERE s.token = ? AND s.expires_at > ?`,
      )
      .get(cookieToken, new Date().toISOString()) as UserRow | undefined;

    if (row) {
      return mapUser(row);
    }
  }

  // Fallback to default studio workspace account and establish session cookie
  let defaultUser = db
    .prepare(`SELECT * FROM users WHERE id = 'user_studio_default'`)
    .get() as UserRow | undefined;

  if (!defaultUser) {
    const now = new Date().toISOString();
    const id = newId('user');
    db.prepare(
      `INSERT INTO users (id, email, display_name, default_voice, created_at) VALUES (?, ?, ?, ?, ?)`,
    ).run(id, 'producer@frameforge.studio', 'Studio Producer', 'Kore', now);
    defaultUser = db.prepare(`SELECT * FROM users WHERE id = ?`).get(id) as UserRow;
  }

  createSessionForUser(res, defaultUser.id);
  return mapUser(defaultUser);
}

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  try {
    req.user = resolveSessionUser(req, res);
    next();
  } catch (err) {
    res.status(401).json({ error: err instanceof Error ? err.message : 'Unauthorized' });
  }
}

export function getOwnedProject(projectId: string, userId: string): Project | null {
  const db = getDb();
  const row = db
    .prepare(`SELECT * FROM projects WHERE id = ? AND owner_id = ?`)
    .get(projectId, userId) as
    | {
        id: string;
        owner_id: string;
        title: string;
        description: string;
        status: Project['status'];
        target_platform: Project['targetPlatform'];
        aspect_ratio: Project['aspectRatio'];
        target_duration_seconds: number;
        language: string;
        creative_brief: string;
        cover_asset_id: string | null;
        timeline_version: number;
        created_at: string;
        updated_at: string;
      }
    | undefined;

  if (!row) return null;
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
