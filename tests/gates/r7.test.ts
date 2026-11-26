import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { detectBeats } from '../../server/services/beats.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'r7-gate-'));
const DUR = 20;
const OFFSET = 0.25;

function clickTrack(bpm: number): { file: string; truth: number[] } {
  const p = 60 / bpm;
  const file = path.join(dir, `click_${bpm}.wav`);
  execFileSync('ffmpeg', [
    '-v', 'error', '-y', '-f', 'lavfi',
    '-i', `aevalsrc='if(gte(t,${OFFSET})*lt(mod(t-${OFFSET},${p}),0.01),sin(2*PI*1000*t),0)':s=44100:d=${DUR}`,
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

describe('R7 beat detection — improvement set', () => {
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('ffmpeg click track 120 BPM 20s → ≥95% true beats matched ±30 ms, ≤5% extra detections', async () => {
    const { file, truth } = clickTrack(120);
    const s = score(truth, await detectBeats(file));
    expect(s.matched).toBeGreaterThanOrEqual(0.95);
    expect(s.extra).toBeLessThanOrEqual(0.05);
  });
});
