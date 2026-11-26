import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const SR = 22050;
const HOP = 256; // 11.6 ms frames → timing error < 1 frame
const MIN_GAP = Math.round((0.1 * SR) / HOP); // ≥ 100 ms between beats
const WIN = Math.round((1.5 * SR) / HOP); // ±1.5 s adaptive threshold

// Beat/onset times in seconds: log-energy flux peaks above local mean + 2σ.
export async function detectBeats(file: string): Promise<number[]> {
  const { stdout } = await execFileAsync(
    'ffmpeg',
    ['-v', 'error', '-i', file, '-ac', '1', '-ar', String(SR), '-f', 'f32le', '-'],
    { encoding: 'buffer', maxBuffer: 1 << 30 },
  );
  const buf = stdout as unknown as Buffer;
  const n = Math.floor(buf.length / 4);
  const x = new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + n * 4));

  const frames = Math.floor(n / HOP);
  const level = new Float64Array(frames);
  for (let i = 0; i < frames; i += 1) {
    let e = 0;
    for (let j = i * HOP; j < (i + 1) * HOP; j += 1) e += x[j] * x[j];
    level[i] = Math.log1p(1000 * e);
  }
  const flux = level.map((c, i) => (i === 0 ? 0 : Math.max(0, c - level[i - 1])));

  const s1 = new Float64Array(frames + 1);
  const s2 = new Float64Array(frames + 1);
  for (let i = 0; i < frames; i += 1) {
    s1[i + 1] = s1[i] + flux[i];
    s2[i + 1] = s2[i] + flux[i] * flux[i];
  }

  const beats: number[] = [];
  for (let i = 0; i < frames; i += 1) {
    const lo = Math.max(0, i - WIN);
    const hi = Math.min(frames, i + WIN + 1);
    const mean = (s1[hi] - s1[lo]) / (hi - lo);
    const sd = Math.sqrt(Math.max(0, (s2[hi] - s2[lo]) / (hi - lo) - mean * mean));
    if (flux[i] <= mean + 2 * sd) continue;
    let peak = true;
    for (let k = Math.max(0, i - MIN_GAP); k <= Math.min(frames - 1, i + MIN_GAP) && peak; k += 1) {
      if (flux[k] > flux[i] || (flux[k] === flux[i] && k < i)) peak = false;
    }
    if (peak) beats.push((i * HOP) / SR);
  }
  return beats;
}
