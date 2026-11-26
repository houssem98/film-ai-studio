import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ClipProperties, ColorGradePreset } from '../../src/types/studio.ts';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r5-gate-'));
process.env.FRAMEFORGE_DATA_DIR = dataDir;

const W = 270;
const H = 480;
const FPS = 30;
const src = path.join(dataDir, 'gray.mp4');
const LOSSLESS = ['-c:v', 'libx264', '-qp', '0', '-pix_fmt', 'yuv420p'];

function ffmpeg(args: string[]) {
  return spawnSync('ffmpeg', ['-v', 'error', '-y', ...args], { encoding: 'utf8' });
}

// First two decoded luma frames of the clip rendered through the real clip filter path.
async function twoLumaFrames(colorGrade: ColorGradePreset, filmGrain: boolean): Promise<[Buffer, Buffer]> {
  const { buildVisualColorAndFramingFilters } = await import('../../server/services/renderWorker.ts');
  const props = { fitMode: 'cover', colorGrade, filmGrain } as ClipProperties;
  const filters = buildVisualColorAndFramingFilters(props, W, H, FPS, 1, false);
  const out = path.join(dataDir, `${colorGrade}_${filmGrain}.mp4`);
  expect(ffmpeg(['-i', src, '-vf', `${filters.join(',')},fps=${FPS}`, ...LOSSLESS, out]).status).toBe(0);
  const raw = spawnSync('ffmpeg', ['-v', 'error', '-i', out, '-frames:v', '2', '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], {
    maxBuffer: 1 << 22,
  }).stdout;
  return [raw.subarray(0, W * H), raw.subarray(W * H, 2 * W * H)];
}

function psnr(a: Buffer, b: Buffer): number {
  let sum = 0;
  for (let i = 0; i < a.length; i += 1) sum += (a[i] - b[i]) ** 2;
  const mse = sum / a.length;
  return mse === 0 ? Infinity : 10 * Math.log10((255 * 255) / mse);
}

const yavg = (f: Buffer) => f.reduce((s, v) => s + v, 0) / f.length;

describe('R5 mma_cinematic grade + film grain', () => {
  beforeAll(() => {
    expect(ffmpeg(['-f', 'lavfi', '-i', `color=c=gray:s=${W}x${H}:r=${FPS}:d=1`, ...LOSSLESS, src]).status).toBe(0);
  });

  afterAll(() => {
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  it('static mid-gray, grain on → consecutive-frame PSNR < 45 dB', async () => {
    const [a, b] = await twoLumaFrames('mma_cinematic', true);
    expect(psnr(a, b)).toBeLessThan(45);
  });

  it('static mid-gray, grain off → consecutive frames identical', async () => {
    const [a, b] = await twoLumaFrames('mma_cinematic', false);
    expect(a.equals(b)).toBe(true);
  });

  it('mma_cinematic YAVG < natural YAVG on the same input', async () => {
    const [graded] = await twoLumaFrames('mma_cinematic', false);
    const [natural] = await twoLumaFrames('natural', false);
    expect(yavg(graded)).toBeLessThan(yavg(natural));
  });
});
