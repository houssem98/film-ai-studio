import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CameraMove, ClipProperties } from '../../src/types/studio.ts';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r3-gate-'));
process.env.FRAMEFORGE_DATA_DIR = dataDir;

const W = 270;
const H = 480;
const FPS = 30;
const DUR = 2;
const PRESETS: CameraMove[] = ['push_in', 'pull_out', 'crash_zoom', 'shake', 'whip_pan', 'dutch', 'punch_in'];
const src = path.join(dataDir, 'src.mp4');
const LOSSLESS = ['-c:v', 'libx264', '-qp', '0', '-pix_fmt', 'yuv420p'];

function ffmpeg(args: string[]) {
  return spawnSync('ffmpeg', ['-v', 'error', '-y', ...args], { encoding: 'utf8' });
}

function meanSsim(a: string, b: string): number {
  const r = spawnSync('ffmpeg', ['-i', a, '-i', b, '-lavfi', '[0:v][1:v]ssim', '-f', 'null', '-'], { encoding: 'utf8' });
  return Number(/All:([\d.]+)/.exec(r.stderr)?.[1]);
}

function probe(file: string) {
  const r = spawnSync(
    'ffprobe',
    ['-v', 'error', '-count_frames', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,nb_read_frames', '-of', 'json', file],
    { encoding: 'utf8' },
  );
  return (JSON.parse(r.stdout) as { streams: Array<{ width: number; height: number; nb_read_frames: string }> }).streams[0];
}

async function render(move: CameraMove): Promise<{ status: number | null; out: string }> {
  const { buildVisualColorAndFramingFilters } = await import('../../server/services/renderWorker.ts');
  const props = { fitMode: 'cover', colorGrade: 'natural', cameraMove: move } as ClipProperties;
  const filters = buildVisualColorAndFramingFilters(props, W, H, FPS, DUR, false);
  const out = path.join(dataDir, `${move}.mp4`);
  const r = ffmpeg(['-i', src, '-vf', `${filters.join(',')},fps=${FPS}`, ...LOSSLESS, out]);
  return { status: r.status, out };
}

describe('R3 camera-move presets', () => {
  let none = '';

  beforeAll(async () => {
    expect(ffmpeg(['-f', 'lavfi', '-i', `testsrc2=s=${W}x${H}:r=${FPS}:d=${DUR}`, ...LOSSLESS, src]).status).toBe(0);
    none = (await render('none')).out;
  }, 60000);

  afterAll(() => {
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  it('none render matches the source (SSIM > 0.99)', () => {
    expect(meanSsim(none, src)).toBeGreaterThan(0.99);
  });

  it.each(PRESETS)(
    '%s renders 2s at 270×480, 60 frames, and moves the camera (SSIM vs none < 0.97)',
    async (move) => {
      const { status, out } = await render(move);
      expect(status).toBe(0);
      const s = probe(out);
      expect([s.width, s.height]).toEqual([W, H]);
      expect(Number(s.nb_read_frames)).toBe(DUR * FPS);
      expect(meanSsim(out, none)).toBeLessThan(0.97);
    },
    60000,
  );
});
