import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { GenSpec } from '../../server/services/gen/provider.ts';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'g1-gate-'));
process.env.FRAMEFORGE_DATA_DIR = dataDir;
delete process.env.GENERATION_PROVIDER;

const SPECS: GenSpec[] = [
  { prompt: 'hand-wrap macro, gym light', aspect: '9:16', duration: 2, seed: 7 },
  { prompt: 'crowd wide, arena haze', aspect: '16:9', duration: 1.5, seed: 42 },
];

function probe(file: string) {
  const r = spawnSync(
    'ffprobe',
    ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,duration:format=format_name', '-of', 'json', file],
    { encoding: 'utf8' },
  );
  const j = JSON.parse(r.stdout) as { streams: Array<{ width: number; height: number; duration: string }>; format: { format_name: string } };
  return { ...j.streams[0], format: j.format.format_name };
}

const sha256 = (file: string) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

async function submit(spec: GenSpec, dir: string) {
  const { mockProvider } = await import('../../server/services/gen/mock.ts');
  return mockProvider.submit(spec, path.join(dataDir, dir));
}

describe('G1 provider interface + mock provider', () => {
  afterAll(() => {
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  it.each(SPECS)('mock.submit($aspect, $duration s) → mp4 at spec aspect + duration (ffprobe exact)', async (spec) => {
    const { file } = await submit(spec, `a-${spec.seed}`);
    const s = probe(file);
    const [num, den] = spec.aspect.split(':').map(Number);
    expect(s.format).toContain('mp4');
    expect(s.width * den).toBe(s.height * num);
    expect(Number(s.duration)).toBe(spec.duration);
  }, 60000);

  it('same spec + seed → same sha256', async () => {
    const a = await submit(SPECS[0], 'b1');
    const b = await submit(SPECS[0], 'b2');
    expect(sha256(a.file)).toBe(sha256(b.file));
  }, 60000);

  it("config default provider === 'mock'", async () => {
    const { config } = await import('../../server/config.ts');
    expect(config.generationProvider).toBe('mock');
  });
});
