import { execFile } from 'node:child_process';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const fromRoot = (p: string) => fileURLToPath(new URL(`../../${p}`, import.meta.url));
const SCRIPT = fromRoot('scripts/face_track.py');
const MODEL = fromRoot('server/assets/models/face_landmarker.task');
const MIN_CROP_W = 360; // never upscale more than 3x into 1080 wide

export type FaceMove = 'track_face' | 'punch_in_face';
export interface FaceBox {
  cx: number;
  cy: number;
  w: number;
  h: number;
}
export interface FaceTrack {
  width: number;
  height: number;
  fps: number;
  frames: Array<FaceBox | null>;
}
export interface CropWindow {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function faceTrackCommand(video: string): { cmd: string; args: string[] } {
  const venv = fromRoot(process.platform === 'win32' ? '.venv/Scripts/python.exe' : '.venv/bin/python');
  const cmd = process.env.FACE_TRACK_PYTHON || (fs.existsSync(venv) ? venv : 'python');
  return { cmd, args: ['-I', SCRIPT, video, MODEL] };
}

// MediaPipe runs out-of-process (scripts/face_track.py); results are cached next to the source file.
export async function trackFaces(video: string, cacheFile?: string, signal?: AbortSignal): Promise<FaceTrack> {
  if (cacheFile && fs.existsSync(cacheFile)) return JSON.parse(fs.readFileSync(cacheFile, 'utf8')) as FaceTrack;
  if (!fs.existsSync(MODEL)) throw new Error(`Face tracking model missing: ${MODEL}`);
  const { cmd, args } = faceTrackCommand(video);
  let stdout: string;
  try {
    ({ stdout } = await execFileAsync(cmd, args, { maxBuffer: 1 << 26, signal }));
  } catch (err) {
    const e = err as NodeJS.ErrnoException & { stderr?: string };
    if (signal?.aborted) throw err;
    if (e.code === 'ENOENT') {
      throw new Error(`Python not found for face tracking: ${cmd} (set FACE_TRACK_PYTHON or create .venv with mediapipe).`);
    }
    throw new Error(`Face tracking failed: ${String(e.stderr || e.message).trim().split('\n').at(-1)}`);
  }
  const raw = JSON.parse(stdout) as Omit<FaceTrack, 'frames'> & { frames: Array<[number, number, number, number] | null> };
  const track: FaceTrack = { ...raw, frames: raw.frames.map((f) => f && { cx: f[0], cy: f[1], w: f[2], h: f[3] }) };
  if (cacheFile) fs.writeFileSync(cacheFile, JSON.stringify(track));
  return track;
}

// Gap-filled, ±7-frame moving average, then rate-limited so the camera never jumps.
export function smoothFacePath(track: FaceTrack): Array<{ cx: number; cy: number; w: number }> {
  const n = track.frames.length;
  const known = track.frames.map((f, i) => (f ? i : -1)).filter((i) => i >= 0);
  if (!known.length) return Array.from({ length: n }, () => ({ cx: 0.5, cy: 0.5, w: 0 }));
  const filled = track.frames.map((f, i) => f ?? track.frames[known.reduce((a, b) => (Math.abs(b - i) < Math.abs(a - i) ? b : a))]!);
  const R = 7;
  const MAX_STEP = 0.015;
  const out: Array<{ cx: number; cy: number; w: number }> = [];
  for (let i = 0; i < n; i += 1) {
    const span = filled.slice(Math.max(0, i - R), i + R + 1);
    const avg = (k: 'cx' | 'cy' | 'w') => span.reduce((a, f) => a + f[k], 0) / span.length;
    const p = { cx: avg('cx'), cy: avg('cy'), w: avg('w') };
    const prev = out[i - 1];
    if (prev) {
      const step = (k: 'cx' | 'cy' | 'w') => prev[k] + Math.max(-MAX_STEP, Math.min(MAX_STEP, p[k] - prev[k]));
      out.push({ cx: step('cx'), cy: step('cy'), w: step('w') });
    } else out.push(p);
  }
  return out;
}

// Source-pixel crop window per source frame, in the output aspect (w/h), never narrower than MIN_CROP_W.
// No face anywhere → centred slow push. Ramps are timed from startSeconds.
export function faceCropWindows(track: FaceTrack, move: FaceMove, aspect: number, dur: number, startSeconds = 0): CropWindow[] {
  const { width: sw, height: sh, fps } = track;
  const [w0, h0] = sw / sh > aspect ? [sh * aspect, sh] : [sw, sw / aspect];
  const maxZoom = Math.max(1, w0 / MIN_CROP_W);
  const path = smoothFacePath(track);
  const hasFace = track.frames.some(Boolean);
  const peakFaceW = Math.max(...path.map((p) => p.w)) * sw;
  const zPeak = Math.min(maxZoom, Math.max(1, w0 / (peakFaceW / 0.45)));
  const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

  return path.map((p, i) => {
    const t = clamp((i / fps - startSeconds) / Math.max(dur, 1e-3), 0, 1);
    const tAbs = Math.max(0, i / fps - startSeconds);
    const zoom = !hasFace
      ? 1 + (Math.min(1.15, maxZoom) - 1) * t
      : move === 'track_face'
        ? Math.min(2, maxZoom)
        : 1 + (zPeak - 1) * (1 - (1 - Math.min(1, tAbs / 0.25)) ** 3);
    const w = w0 / zoom;
    const h = h0 / zoom;
    const [cx, cy] = hasFace ? [p.cx * sw, p.cy * sh] : [sw / 2, sh / 2];
    return { x: clamp(cx - w / 2, 0, sw - w), y: clamp(cy - h / 2, 0, sh - h), w, h };
  });
}

// Piecewise-linear ffmpeg expression over (time, value) keys.
function lerpExpr(v: string, keys: Array<[number, number]>): string {
  let expr = keys.at(-1)![1].toFixed(2);
  for (let i = keys.length - 2; i >= 0; i -= 1) {
    const [t0, a] = keys[i];
    const [t1, b] = keys[i + 1];
    expr = `if(lt(${v},${t1.toFixed(3)}),${a.toFixed(2)}+${(b - a).toFixed(2)}*(${v}-${t0.toFixed(3)})/${(t1 - t0).toFixed(3)},${expr})`;
  }
  return expr;
}

// Replaces fit + camera move for a face move: moving crop at the widest window, scale, then zoom within it.
// Input time 0 = source second sourceStart; output plays at `speed`.
export function faceMoveFilters(
  track: FaceTrack,
  move: FaceMove,
  W: number,
  H: number,
  fps: number,
  dur: number,
  sourceStart: number,
  speed: number,
): string[] {
  const windows = faceCropWindows(track, move, W / H, dur * speed, sourceStart);
  const first = Math.min(windows.length - 1, Math.max(0, Math.floor(sourceStart * track.fps)));
  const last = Math.min(windows.length - 1, Math.ceil((sourceStart + dur * speed) * track.fps));
  const step = Math.max(1, Math.round(track.fps / 5));
  const idx: number[] = [];
  for (let i = first; i < last; i += step) idx.push(i);
  idx.push(last);
  const time = (i: number) => (i / track.fps - sourceStart) / speed;
  const big = Math.max(...idx.map((i) => windows[i].w));
  const bigH = (big * H) / W;
  const cx = (i: number) => windows[i].x + windows[i].w / 2;
  const cy = (i: number) => windows[i].y + windows[i].h / 2;
  const bx = (i: number) => Math.min(track.width - big, Math.max(0, cx(i) - big / 2));
  const by = (i: number) => Math.min(track.height - bigH, Math.max(0, cy(i) - bigH / 2));
  const filters = [
    `crop=${big.toFixed(0)}:${bigH.toFixed(0)}:x='${lerpExpr('t', idx.map((i) => [time(i), bx(i)]))}':y='${lerpExpr('t', idx.map((i) => [time(i), by(i)]))}'`,
    `scale=${W}:${H}`,
    'setsar=1',
  ];
  if (idx.some((i) => Math.abs(windows[i].w - big) > 1)) {
    const s = W / big;
    filters.push(
      `fps=${fps}`,
      `zoompan=z='${lerpExpr('it', idx.map((i) => [time(i), big / windows[i].w]))}':d=1:x='${lerpExpr('it', idx.map((i) => [time(i), (windows[i].x - bx(i)) * s]))}':y='${lerpExpr('it', idx.map((i) => [time(i), (windows[i].y - by(i)) * s]))}':s=${W}x${H}:fps=${fps}`,
      'setsar=1',
    );
  }
  return filters;
}
