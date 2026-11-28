import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const SR = 22050;
const HOP = 256; // 11.6 ms frames → timing error < 1 frame
const MIN_GAP = Math.round((0.1 * SR) / HOP); // ≥ 100 ms between beats
const WIN = Math.round((1.5 * SR) / HOP); // ±1.5 s adaptive threshold

// Beat times in seconds: log-energy flux onsets (peaks above local mean + 2σ), then tempo-locked.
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

  const onsets: number[] = [];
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
    if (peak) onsets.push(i);
  }
  const sec = (f: number) => (f * HOP) / SR;
  if (onsets.length < 4) return onsets.map(sec);

  // Onsets are not beats (off-beat hats, fills): lock to one tempo. Period = onset-envelope
  // autocorrelation over 60–180 BPM, weighted toward 120 BPM (1-octave log prior).
  let period = 0;
  let bestScore = -Infinity;
  for (let lag = Math.round((60 / 180) * (SR / HOP)); lag <= Math.round(SR / HOP); lag += 1) {
    let ac = 0;
    for (let i = lag; i < frames; i += 1) ac += flux[i] * flux[i - lag];
    const score = ac * Math.exp(-0.5 * Math.log2(sec(lag) / 0.5) ** 2);
    if (score > bestScore) {
      bestScore = score;
      period = lag;
    }
  }
  const near = (c: number, r: number) => {
    let v = 0;
    for (let j = Math.max(0, c - r); j <= Math.min(frames - 1, c + r); j += 1) v = Math.max(v, flux[j]);
    return v;
  };
  let phase = 0;
  let phaseScore = -1;
  for (let ph = 0; ph < period; ph += 1) {
    let s = 0;
    for (let c = ph; c < frames; c += period) s += near(c, 2);
    if (s > phaseScore) {
      phaseScore = s;
      phase = ph;
    }
  }

  // Walk the grid from the first on-phase onset; each beat re-anchors on an onset within ±TOL.
  const TOL = Math.round((0.046 * SR) / HOP);
  const offGrid = (o: number) => {
    const d = (((o - phase) % period) + period) % period;
    return Math.min(d, period - d);
  };
  const beats: number[] = [];
  const last = onsets.at(-1)!;
  for (let c = onsets.find((o) => offGrid(o) <= TOL) ?? onsets[0]; c <= last + TOL; ) {
    const hits = onsets.filter((o) => Math.abs(o - c) <= TOL);
    const beat = hits.length ? hits.reduce((a, b) => (flux[b] > flux[a] ? b : a)) : c;
    beats.push(sec(beat));
    c = beat + period;
  }
  return beats;
}
