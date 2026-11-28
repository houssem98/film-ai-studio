import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export interface AppConfig {
  port: number;
  dataDir: string;
  dbPath: string;
  uploadsDir: string;
  thumbnailsDir: string;
  audioDir: string;
  rendersDir: string;
  tempDir: string;
  sessionSecret: string;
  maxUploadBytes: number;
  maxStorageBytes: number;
  maxProjectDurationSeconds: number;
  maxRenderConcurrency: number;
  geminiApiKey: string;
  generationProvider: string;
  generationSpendCapUsd: number;
  generationTotalSpendCapUsd: number;
  upscaleProvider: 'none' | 'realesrgan';
  realEsrganBin: string;
}

const spendCap = Number(process.env.GENERATION_SPEND_CAP_USD || 0);
const totalSpendCap = Number(process.env.GENERATION_TOTAL_SPEND_CAP_USD || 0);

function resolveDataDir(): string {
  const configured = process.env.FRAMEFORGE_DATA_DIR?.trim();
  if (configured) {
    return path.resolve(process.cwd(), configured);
  }
  return path.resolve(process.cwd(), '.frameforge-data');
}

const dataDir = resolveDataDir();

export const config: AppConfig = {
  port: Number(process.env.PORT || 3000),
  dataDir,
  dbPath: path.join(dataDir, 'frameforge.sqlite'),
  uploadsDir: path.join(dataDir, 'uploads'),
  thumbnailsDir: path.join(dataDir, 'thumbnails'),
  audioDir: path.join(dataDir, 'audio'),
  rendersDir: path.join(dataDir, 'renders'),
  tempDir: path.join(dataDir, 'temp'),
  sessionSecret:
    process.env.SESSION_SECRET?.trim() ||
    crypto.createHash('sha256').update(dataDir + ':frameforge-local-secret').digest('hex'),
  maxUploadBytes: Number(process.env.MAX_UPLOAD_MB || 500) * 1024 * 1024,
  maxStorageBytes: 10 * 1024 * 1024 * 1024, // 10 GB per workspace quota
  maxProjectDurationSeconds: 1800, // 30 minutes
  maxRenderConcurrency: Math.max(1, Number(process.env.MAX_RENDER_CONCURRENCY || 2)),
  geminiApiKey: process.env.GEMINI_API_KEY?.trim() || '',
  generationProvider: process.env.GENERATION_PROVIDER?.trim() || 'mock',
  // Per-owner lifetime generation spend; invalid or unset → $0 (only free providers run).
  generationSpendCapUsd: Number.isFinite(spendCap) && spendCap > 0 ? spendCap : 0,
  // All-owner lifetime generation spend, so new identities add no headroom; unset → equals the per-owner cap.
  generationTotalSpendCapUsd: Number.isFinite(totalSpendCap) && totalSpendCap > 0 ? totalSpendCap : 0,
  upscaleProvider: process.env.UPSCALE_PROVIDER?.trim() === 'realesrgan' ? 'realesrgan' : 'none',
  realEsrganBin: process.env.REALESRGAN_BIN?.trim() || 'realesrgan-ncnn-vulkan',
};

export function ensureStorageDirectories(): void {
  const dirs = [
    config.dataDir,
    config.uploadsDir,
    config.thumbnailsDir,
    config.audioDir,
    config.rendersDir,
    config.tempDir,
  ];
  for (const dir of dirs) {
    fs.mkdirSync(dir, { recursive: true });
  }
}
