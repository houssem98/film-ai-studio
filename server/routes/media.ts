import { Router } from 'express';
import fs from 'node:fs';
import multer from 'multer';
import path from 'node:path';
import { config, ensureStorageDirectories } from '../config.ts';
import { getDb, newId } from '../db.ts';
import {
  type AuthenticatedRequest,
  getOwnedProject,
  requireAuth,
  resolveSessionUser,
} from '../middleware/auth.ts';
import {
  detectActiveFrameInsets,
  extractVideoThumbnail,
  probeMedia,
  processImageAsset,
} from '../services/ffprobe.ts';
import {
  buildObjectPath,
  computeFileSha256,
  createSignedAssetToken,
  deleteStorageObject,
  resolveSafeStoragePath,
  verifySignedAssetToken,
} from '../services/storage.ts';
import type { MediaAsset, MediaType, ProcessingStatus } from '../../src/types/studio.ts';

export const mediaRouter = Router();

interface AssetRow {
  id: string;
  project_id: string;
  owner_id: string;
  type: MediaType;
  storage_object_path: string;
  original_filename: string;
  mime_type: string;
  sha256: string;
  size_bytes: number;
  duration_seconds: number;
  width: number;
  height: number;
  frame_rate: number;
  video_codec: string | null;
  audio_codec: string | null;
  has_audio: number;
  thumbnail_object_path: string | null;
  processing_status: ProcessingStatus;
  processing_error: string | null;
  origin_metadata: string;
  created_at: string;
}

export function mapAssetRow(row: AssetRow): MediaAsset {
  const streamToken = createSignedAssetToken(row.id, row.owner_id, 'stream', 7200);
  const thumbToken = row.thumbnail_object_path
    ? createSignedAssetToken(row.id, row.owner_id, 'thumb', 7200)
    : null;

  return {
    id: row.id,
    projectId: row.project_id,
    ownerId: row.owner_id,
    type: row.type,
    storageObjectPath: row.storage_object_path,
    originalFilename: row.original_filename,
    mimeType: row.mime_type,
    sha256: row.sha256,
    sizeBytes: row.size_bytes,
    durationSeconds: row.duration_seconds,
    width: row.width,
    height: row.height,
    frameRate: row.frame_rate,
    videoCodec: row.video_codec,
    audioCodec: row.audio_codec,
    hasAudio: Boolean(row.has_audio),
    thumbnailObjectPath: row.thumbnail_object_path,
    thumbnailUrl: thumbToken
      ? `/api/media/${row.id}/thumbnail?token=${encodeURIComponent(thumbToken)}`
      : null,
    streamUrl: `/api/media/${row.id}/stream?token=${encodeURIComponent(streamToken)}`,
    processingStatus: row.processing_status,
    processingError: row.processing_error,
    originMetadata: JSON.parse(row.origin_metadata || '{}'),
    createdAt: row.created_at,
  };
}

const ALLOWED_EXTENSIONS = new Map<string, { type: MediaType; mime: string }>([
  ['.mp4', { type: 'video', mime: 'video/mp4' }],
  ['.mov', { type: 'video', mime: 'video/quicktime' }],
  ['.mp3', { type: 'audio', mime: 'audio/mpeg' }],
  ['.wav', { type: 'audio', mime: 'audio/wav' }],
  ['.png', { type: 'image', mime: 'image/png' }],
  ['.jpg', { type: 'image', mime: 'image/jpeg' }],
  ['.jpeg', { type: 'image', mime: 'image/jpeg' }],
  ['.webp', { type: 'image', mime: 'image/webp' }],
]);

const uploadMiddleware = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => {
      ensureStorageDirectories();
      cb(null, config.tempDir);
    },
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      cb(null, `upload_${Date.now()}_${Math.random().toString(36).slice(2, 8)}${ext}`);
    },
  }),
  limits: {
    fileSize: config.maxUploadBytes,
  },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(ext)) {
      cb(
        new Error(
          `Unsupported file type "${ext}". Allowed: MP4, MOV, MP3, WAV, PNG, JPG, WebP.`,
        ),
      );
      return;
    }
    cb(null, true);
  },
});

mediaRouter.get('/media', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const projectId = String(req.query.projectId || '').trim();
  const type = String(req.query.type || '').trim();

  let rows: AssetRow[];
  if (projectId) {
    rows = db
      .prepare(`SELECT * FROM media_assets WHERE owner_id = ? AND project_id = ? ORDER BY created_at DESC`)
      .all(req.user!.id, projectId) as AssetRow[];
  } else {
    rows = db
      .prepare(`SELECT * FROM media_assets WHERE owner_id = ? ORDER BY created_at DESC`)
      .all(req.user!.id) as AssetRow[];
  }

  const assets = rows
    .filter((r) => (!type || type === 'all' ? true : r.type === type))
    .map(mapAssetRow);

  res.json({ assets });
});

mediaRouter.post(
  '/projects/:projectId/media/upload',
  requireAuth,
  (req: AuthenticatedRequest, res, next) => {
    const project = getOwnedProject(req.params.projectId, req.user!.id);
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    uploadMiddleware.single('file')(req, res, (err) => {
      if (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Upload rejected.' });
        return;
      }
      next();
    });
  },
  async (req: AuthenticatedRequest, res) => {
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: 'No media file received.' });
      return;
    }

    const db = getDb();
    const projectId = req.params.projectId;
    const ownerId = req.user!.id;

    try {
      // Check workspace storage quota
      const quotaRow = db
        .prepare(`SELECT COALESCE(SUM(size_bytes), 0) AS total FROM media_assets WHERE owner_id = ?`)
        .get(ownerId) as { total: number };
      if (Number(quotaRow.total) + file.size > config.maxStorageBytes) {
        fs.unlinkSync(file.path);
        res.status(413).json({ error: 'Workspace storage quota exceeded.' });
        return;
      }

      const ext = path.extname(file.originalname).toLowerCase();
      const spec = ALLOWED_EXTENSIONS.get(ext)!;
      const sha256 = await computeFileSha256(file.path);

      // Duplicate detection within project
      const dup = db
        .prepare(
          `SELECT * FROM media_assets WHERE project_id = ? AND owner_id = ? AND sha256 = ? AND type != 'export' LIMIT 1`,
        )
        .get(projectId, ownerId, sha256) as AssetRow | undefined;

      if (dup) {
        fs.unlinkSync(file.path);
        res.json({ asset: mapAssetRow(dup), duplicate: true });
        return;
      }

      const assetId = newId('ast');
      const { relativePath: relObjPath, absolutePath: absObjPath } = buildObjectPath(
        'uploads',
        `${assetId}${ext}`,
      );
      fs.renameSync(file.path, absObjPath);

      let durationSeconds = 0;
      let width = 0;
      let height = 0;
      let frameRate = 0;
      let videoCodec: string | null = null;
      let audioCodec: string | null = null;
      let hasAudio = false;
      let thumbRelPath: string | null = null;

      if (spec.type === 'video' || spec.type === 'audio') {
        const probe = await probeMedia(absObjPath);
        durationSeconds = probe.durationSeconds;
        width = probe.width;
        height = probe.height;
        frameRate = probe.frameRate;
        videoCodec = probe.videoCodec;
        audioCodec = probe.audioCodec;
        hasAudio = probe.hasAudio;

        if (spec.type === 'video') {
          if (!probe.videoCodec || probe.width <= 0 || probe.durationSeconds <= 0) {
            deleteStorageObject(relObjPath);
            res.status(400).json({ error: 'Uploaded file does not contain a valid readable video stream.' });
            return;
          }
          const thumbObj = buildObjectPath('thumbnails', `${assetId}.jpg`);
          await extractVideoThumbnail(
            absObjPath,
            thumbObj.absolutePath,
            Math.min(1, probe.durationSeconds * 0.25),
          );
          thumbRelPath = thumbObj.relativePath;
        }
      } else if (spec.type === 'image') {
        const thumbObj = buildObjectPath('thumbnails', `${assetId}.jpg`);
        const dims = await processImageAsset(absObjPath, thumbObj.absolutePath);
        width = dims.width;
        height = dims.height;
        durationSeconds = 5;
        thumbRelPath = thumbObj.relativePath;
      }

      const now = new Date().toISOString();
      db.prepare(
        `INSERT INTO media_assets (
           id, project_id, owner_id, type, storage_object_path, original_filename,
           mime_type, sha256, size_bytes, duration_seconds, width, height, frame_rate,
           video_codec, audio_codec, has_audio, thumbnail_object_path, processing_status,
           processing_error, origin_metadata, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ready', NULL, ?, ?)`,
      ).run(
        assetId,
        projectId,
        ownerId,
        spec.type,
        relObjPath,
        file.originalname,
        spec.mime,
        sha256,
        file.size,
        durationSeconds,
        width,
        height,
        frameRate,
        videoCodec,
        audioCodec,
        hasAudio ? 1 : 0,
        thumbRelPath,
        JSON.stringify({ source: 'user_upload', licenseNote: 'User uploaded source media' }),
        now,
      );

      db.prepare(`UPDATE projects SET updated_at = ? WHERE id = ?`).run(now, projectId);
      const inserted = db.prepare(`SELECT * FROM media_assets WHERE id = ?`).get(assetId) as AssetRow;
      res.status(201).json({ asset: mapAssetRow(inserted), duplicate: false });
    } catch (err) {
      if (fs.existsSync(file.path)) {
        try {
          fs.unlinkSync(file.path);
        } catch {
          // ignore
        }
      }
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to inspect uploaded media file.',
      });
    }
  },
);

mediaRouter.get('/media/:assetId/stream', (req, res) => {
  const db = getDb();
  const row = db.prepare(`SELECT * FROM media_assets WHERE id = ?`).get(req.params.assetId) as
    | AssetRow
    | undefined;
  if (!row) {
    res.status(404).json({ error: 'Asset not found.' });
    return;
  }

  const token = typeof req.query.token === 'string' ? req.query.token : undefined;
  const tokenOk = verifySignedAssetToken(token, row.id, row.owner_id, 'stream');
  if (!tokenOk) {
    const user = resolveSessionUser(req, res);
    if (user.id !== row.owner_id) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
  }

  const absPath = resolveSafeStoragePath(row.storage_object_path);
  if (!fs.existsSync(absPath)) {
    res.status(404).json({ error: 'Media file missing on disk.' });
    return;
  }

  const stat = fs.statSync(absPath);
  const range = req.headers.range;

  if (range) {
    const parts = range.replace(/bytes=/, '').split('-');
    const start = parseInt(parts[0], 10);
    const end = parts[1] ? parseInt(parts[1], 10) : stat.size - 1;
    if (Number.isNaN(start) || start >= stat.size || end >= stat.size) {
      res.status(416).setHeader('Content-Range', `bytes */${stat.size}`).end();
      return;
    }
    const chunkSize = end - start + 1;
    res.writeHead(206, {
      'Content-Range': `bytes ${start}-${end}/${stat.size}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': chunkSize,
      'Content-Type': row.mime_type,
      'Cache-Control': 'private, max-age=3600',
    });
    fs.createReadStream(absPath, { start, end }).pipe(res);
    return;
  }

  res.writeHead(200, {
    'Content-Length': stat.size,
    'Content-Type': row.mime_type,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'private, max-age=3600',
  });
  fs.createReadStream(absPath).pipe(res);
});

mediaRouter.get('/media/:assetId/thumbnail', (req, res) => {
  const db = getDb();
  const row = db.prepare(`SELECT * FROM media_assets WHERE id = ?`).get(req.params.assetId) as
    | AssetRow
    | undefined;
  if (!row || !row.thumbnail_object_path) {
    res.status(404).json({ error: 'Thumbnail not found.' });
    return;
  }

  const token = typeof req.query.token === 'string' ? req.query.token : undefined;
  const tokenOk = verifySignedAssetToken(token, row.id, row.owner_id, 'thumb');
  if (!tokenOk) {
    const user = resolveSessionUser(req, res);
    if (user.id !== row.owner_id) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
  }

  const absPath = resolveSafeStoragePath(row.thumbnail_object_path);
  if (!fs.existsSync(absPath)) {
    res.status(404).json({ error: 'Thumbnail missing.' });
    return;
  }
  res.setHeader('Content-Type', 'image/jpeg');
  res.setHeader('Cache-Control', 'private, max-age=3600');
  fs.createReadStream(absPath).pipe(res);
});

mediaRouter.post(
  '/projects/:projectId/media/:assetId/detect-crop',
  requireAuth,
  async (req: AuthenticatedRequest, res) => {
    const project = getOwnedProject(req.params.projectId, req.user!.id);
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const db = getDb();
    const row = db
      .prepare(`SELECT * FROM media_assets WHERE id = ? AND project_id = ? AND owner_id = ?`)
      .get(req.params.assetId, project.id, req.user!.id) as AssetRow | undefined;
    if (!row || row.type !== 'video') {
      res.status(404).json({ error: 'Video asset not found.' });
      return;
    }
    const absPath = resolveSafeStoragePath(row.storage_object_path);
    if (!fs.existsSync(absPath)) {
      res.status(404).json({ error: 'Source file missing on disk.' });
      return;
    }
    const tempPng = path.join(config.tempDir, `crop_${row.id}_${Date.now()}.png`);
    const cropInsets = await detectActiveFrameInsets(absPath, row.duration_seconds || 5, tempPng);
    res.json({ cropInsets });
  },
);

mediaRouter.delete('/media/:assetId', requireAuth, (req: AuthenticatedRequest, res) => {
  const db = getDb();
  const row = db
    .prepare(`SELECT * FROM media_assets WHERE id = ? AND owner_id = ?`)
    .get(req.params.assetId, req.user!.id) as AssetRow | undefined;
  if (!row) {
    res.status(404).json({ error: 'Asset not found.' });
    return;
  }
  db.prepare(`DELETE FROM media_assets WHERE id = ? AND owner_id = ?`).run(row.id, req.user!.id);
  deleteStorageObject(row.storage_object_path);
  deleteStorageObject(row.thumbnail_object_path);
  res.json({ deleted: true, assetId: row.id });
});
