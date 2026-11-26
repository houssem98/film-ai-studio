import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type { GenerationProvider } from './provider.ts';

const execFileAsync = promisify(execFile);

const SIZE = { '9:16': '540x960', '16:9': '960x540', '1:1': '720x720' } as const;

// Offline stand-in: deterministic testsrc2 tinted by seed, single-threaded bitexact x264.
export const mockProvider: GenerationProvider = {
  id: 'mock',
  maxPromptChars: 2000,
  costPerSecondUsd: 0,
  async submit(spec, outDir, signal) {
    fs.mkdirSync(outDir, { recursive: true });
    const file = path.join(outDir, `mock-${spec.seed}.mp4`);
    await execFileAsync('ffmpeg', [
      '-v', 'error', '-y',
      '-f', 'lavfi', '-i', `testsrc2=s=${SIZE[spec.aspect]}:r=30`,
      '-frames:v', String(Math.max(1, Math.round(spec.duration * 30))),
      '-vf', `hue=h=${spec.seed % 360}`,
      '-c:v', 'libx264', '-preset', 'ultrafast', '-threads', '1', '-pix_fmt', 'yuv420p',
      '-map_metadata', '-1', '-fflags', '+bitexact', '-flags:v', '+bitexact',
      file,
    ], { signal });
    return { file };
  },
};
