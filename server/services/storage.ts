import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { config, ensureStorageDirectories } from '../config.ts';

export type StorageBucket = 'uploads' | 'thumbnails' | 'audio' | 'renders' | 'temp';

function bucketRoot(bucket: StorageBucket): string {
  switch (bucket) {
    case 'uploads':
      return config.uploadsDir;
    case 'thumbnails':
      return config.thumbnailsDir;
    case 'audio':
      return config.audioDir;
    case 'renders':
      return config.rendersDir;
    case 'temp':
      return config.tempDir;
  }
}

export function resolveSafeStoragePath(relativeObjectPath: string): string {
  ensureStorageDirectories();
  const normalized = relativeObjectPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!normalized || normalized.includes('..')) {
    throw new Error('Invalid storage path');
  }
  const abs = path.resolve(config.dataDir, normalized);
  const rootWithSep = path.resolve(config.dataDir) + path.sep;
  if (!abs.startsWith(rootWithSep)) {
    throw new Error('Storage path escapes private data root');
  }
  return abs;
}

export function buildObjectPath(bucket: StorageBucket, filename: string): {
  relativePath: string;
  absolutePath: string;
} {
  ensureStorageDirectories();
  const safeName = path.basename(filename).replace(/[^a-zA-Z0-9._-]/g, '_');
  const relativePath = `${bucket}/${safeName}`;
  const absolutePath = path.resolve(bucketRoot(bucket), safeName);
  const rootWithSep = path.resolve(bucketRoot(bucket)) + path.sep;
  if (!absolutePath.startsWith(rootWithSep)) {
    throw new Error('Invalid generated filename');
  }
  return { relativePath, absolutePath };
}

export function computeFileSha256(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

export function deleteStorageObject(relativeObjectPath: string | null | undefined): void {
  if (!relativeObjectPath) return;
  try {
    const abs = resolveSafeStoragePath(relativeObjectPath);
    if (fs.existsSync(abs)) {
      fs.unlinkSync(abs);
    }
  } catch {
    // Best-effort cleanup
  }
}

export function createSignedAssetToken(
  assetId: string,
  ownerId: string,
  kind: 'stream' | 'thumb' | 'download',
  ttlSeconds = 3600,
): string {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const payload = `${assetId}:${ownerId}:${kind}:${exp}`;
  const sig = crypto
    .createHmac('sha256', config.sessionSecret)
    .update(payload)
    .digest('hex')
    .slice(0, 24);
  return `${exp}.${sig}`;
}

export function verifySignedAssetToken(
  token: string | undefined,
  assetId: string,
  ownerId: string,
  kind: 'stream' | 'thumb' | 'download',
): boolean {
  if (!token) return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const exp = Number(parts[0]);
  if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) return false;
  const payload = `${assetId}:${ownerId}:${kind}:${exp}`;
  const expected = crypto
    .createHmac('sha256', config.sessionSecret)
    .update(payload)
    .digest('hex')
    .slice(0, 24);
  try {
    return crypto.timingSafeEqual(Buffer.from(parts[1]), Buffer.from(expected));
  } catch {
    return false;
  }
}
