// HOLDOUT — written before server/services/beats.ts existed. Never edit after creation.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { detectBeats } from '../../server/services/beats.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'r7-holdout-'));
const DUR = 20;
const OFFSET = 0.25;
const NOISE_AMPLITUDE = 0.1; // −20 dB re the 1.0-peak click

function clickTrackOverPinkNoise(bpm: number): { file: string; truth: number[] } {
  const p = 60 / bpm;
  const file = path.join(dir, `click_${bpm}_pink.wav`);
  execFileSync('ffmpeg', [
    '-v', 'error', '-y',
    '-filter_complex',
    `aevalsrc='if(gte(t,${OFFSET})*lt(mod(t-${OFFSET},${p}),0.01),sin(2*PI*1000*t),0)':s=44100:d=${DUR}[c];` +
      `anoisesrc=color=pink:amplitude=${NOISE_AMPLITUDE}:sample_rate=44100:duration=${DUR}:seed=7[n];` +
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

describe('R7 beat detection — holdout', () => {
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  it.each([97, 143])('%i BPM click track over pink noise at −20 dB → ≥95% matched ±30 ms, ≤5% extra', async (bpm) => {
    const { file, truth } = clickTrackOverPinkNoise(bpm);
    const s = score(truth, await detectBeats(file));
    expect(s.matched).toBeGreaterThanOrEqual(0.95);
    expect(s.extra).toBeLessThanOrEqual(0.05);
  });
});
