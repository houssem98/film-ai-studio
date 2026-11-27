// HOLDOUT — written before server/services/beats.ts was changed for K1 finding G3. Never edit after creation.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { detectBeats } from '../../server/services/beats.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'k1-beats-holdout-'));
const DUR = 20;
const OFFSET = 0.25;
const NOISE_AMPLITUDE = 0.1; // −20 dB re a 1.0 peak

// Kick (60 Hz, fast decay) on every beat, hi-hat (7 kHz, 30 ms) on every off-beat 8th, pink-noise bed.
function kickHatOverPinkNoise(bpm: number): { file: string; truth: number[] } {
  const p = 60 / bpm;
  const file = path.join(dir, `kickhat_${bpm}_pink.wav`);
  const kick = `0.8*sin(2*PI*60*t)*exp(-40*mod(t-${OFFSET},${p}))*gte(t,${OFFSET})`;
  const hat = `0.35*sin(2*PI*7000*t)*lt(mod(t-${OFFSET + p / 2},${p}),0.03)*gte(t,${OFFSET + p / 2})`;
  execFileSync('ffmpeg', [
    '-v', 'error', '-y',
    '-filter_complex',
    `aevalsrc='${kick}+${hat}':s=44100:d=${DUR}[c];` +
      `anoisesrc=color=pink:amplitude=${NOISE_AMPLITUDE}:sample_rate=44100:duration=${DUR}:seed=11[n];` +
      `[c][n]amix=inputs=2:normalize=0[out]`,
    '-map', '[out]',
    file,
  ]);
  const truth: number[] = [];
  for (let k = 0; OFFSET + k * p < DUR - 0.01; k += 1) truth.push(OFFSET + k * p);
  return { file, truth };
}

// One-to-one greedy match within ±30 ms.
function score(truth: number[], detected: number[]) {
  const used = new Set<number>();
  let hits = 0;
  for (const t of truth) {
    let best = -1;
    let bestD = 0.03;
    detected.forEach((d, i) => {
      const dd = Math.abs(d - t);
      if (!used.has(i) && dd <= bestD) {
        best = i;
        bestD = dd;
      }
    });
    if (best >= 0) {
      used.add(best);
      hits += 1;
    }
  }
  return { matched: hits / truth.length, extra: (detected.length - hits) / truth.length };
}

describe('K1 G3 beat detection — holdout (kick + off-beat hat + pink noise)', () => {
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  for (const bpm of [97, 143]) {
    it(`${bpm} BPM → ≥95% true beats matched ±30 ms, ≤5% extra detections`, async () => {
      const { file, truth } = kickHatOverPinkNoise(bpm);
      const s = score(truth, await detectBeats(file));
      expect(s.matched).toBeGreaterThanOrEqual(0.95);
      expect(s.extra).toBeLessThanOrEqual(0.05);
    });
  }
});
