import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { config } from '../config.ts';
import type { CropWindow } from './faceTrack.ts';

const execFileAsync = promisify(execFile);

export interface UpscaleProvider {
  id: string;
  scale: number;
  upscaleFrames(inDir: string, outDir: string): Promise<void>;
}

// realesrgan-ncnn-vulkan CLI. Off unless UPSCALE_PROVIDER=realesrgan (binary + weights are a human gate, L1/R12).
export function createRealEsrganNcnn({
  command = [config.realEsrganBin],
  model = 'realesrgan-x4plus',
  tile = 256,
  scale = 4,
}: { command?: string[]; model?: string; tile?: number; scale?: number } = {}): UpscaleProvider {
  return {
    id: 'realesrgan',
    scale,
    async upscaleFrames(inDir, outDir) {
      fs.mkdirSync(outDir, { recursive: true });
      const [cmd, ...pre] = command;
      try {
        await execFileAsync(cmd, [...pre, '-i', inDir, '-o', outDir, '-s', String(scale), '-n', model, '-t', String(tile), '-f', 'png'], {
          maxBuffer: 1 << 24,
        });
      } catch (err) {
        const e = err as { stderr?: string; message: string };
        throw new Error(`Real-ESRGAN failed: ${String(e.stderr || e.message).trim().slice(-300)}`);
      }
    },
  };
}

export function activeUpscaler(): UpscaleProvider | null {
  return config.upscaleProvider === 'realesrgan' ? createRealEsrganNcnn() : null;
}

export const needsUpscale = (cropW: number, outW: number) => outW / cropW > 2;

// Deep zoom: crop → frames → upscaler → final scale to W×H, so the final graph never stretches the raw crop.
export async function prepareDeepZoomClip(p: {
  input: string;
  crop: CropWindow;
  sourceStart: number;
  dur: number;
  fps: number;
  W: number;
  H: number;
  workDir: string;
  upscaler: UpscaleProvider;
}): Promise<{ status: 'completed'; file: string } | { status: 'failed'; reason: string }> {
  const raw = path.join(p.workDir, 'crop');
  const up = path.join(p.workDir, 'up');
  const file = path.join(p.workDir, 'deepzoom.mp4');
  fs.mkdirSync(raw, { recursive: true });
  const { x, y, w, h } = p.crop;
  try {
    await execFileAsync('ffmpeg', [
      '-v', 'error', '-y', '-ss', p.sourceStart.toFixed(3), '-t', p.dur.toFixed(3), '-i', p.input,
      '-vf', `crop=${Math.round(w)}:${Math.round(h)}:${Math.round(x)}:${Math.round(y)},fps=${p.fps}`,
      path.join(raw, '%06d.png'),
    ]);
    await p.upscaler.upscaleFrames(raw, up);
    await execFileAsync('ffmpeg', [
      '-v', 'error', '-y', '-framerate', String(p.fps), '-i', path.join(up, '%06d.png'),
      '-vf', `scale=${p.W}:${p.H}:flags=lanczos,setsar=1`,
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '16', '-pix_fmt', 'yuv420p', file,
    ]);
    return { status: 'completed', file };
  } catch (err) {
    return { status: 'failed', reason: err instanceof Error ? err.message : String(err) };
  }
}
