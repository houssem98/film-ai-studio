import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ShotSpec } from '../../src/types/studio.ts';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'c1-gate-'));
process.env.FRAMEFORGE_DATA_DIR = dataDir;
delete process.env.GENERATION_PROVIDER;

const WARDROBE = 'black fight shorts with gold trim, red hand wraps';
const SHOTS: ShotSpec[] = [
  { subject: 'hand-wrap macro', camera: 'dolly_in', aspect: '9:16', duration: 2, seed: 1 },
  { subject: 'hooded walkout', wardrobe: 'grey hoodie', camera: 'low_angle_push', aspect: '9:16', duration: 2, seed: 2 },
  { subject: 'stare-down, sweat on brow', camera: 'handheld', aspect: '9:16', duration: 2, seed: 3 },
];

type Job = { id: string; spec: { prompt: string; refImageAssetId?: string } };

describe('C1 character profile injected into every ShotSpec', () => {
  let server: http.Server;
  let baseUrl = '';
  const owners = { a: { cookie: '', projectId: '' }, b: { cookie: '', projectId: '' } };
  const assets = { a: '', b: '' };

  const api = (who: 'a' | 'b', p: string, init: RequestInit = {}) =>
    fetch(`${baseUrl}${p}`, { ...init, headers: { Cookie: owners[who].cookie, ...(init.headers || {}) } });
  const characterShots = (character: Record<string, unknown>) =>
    api('a', `/api/projects/${owners.a.projectId}/character-shots`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ character, shots: SHOTS }),
    });

  beforeAll(async () => {
    const { createApiApp } = await import('../../server/app.ts');
    const { initGenerationWorker } = await import('../../server/services/gen/worker.ts');
    server = createApiApp().listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    const addr = server.address();
    baseUrl = addr && typeof addr === 'object' ? `http://127.0.0.1:${addr.port}` : '';
    initGenerationWorker();

    for (const who of ['a', 'b'] as const) {
      const r = await fetch(`${baseUrl}/api/auth/switch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: `owner-${who}@c1.test` }),
      });
      owners[who].cookie = (r.headers.get('set-cookie') || '').split(';')[0];
      const created = await api(who, '/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: `C1 ${who}`, aspectRatio: '9:16', targetPlatform: 'tiktok', targetDurationSeconds: 6 }),
      });
      owners[who].projectId = ((await created.json()) as { project: { id: string } }).project.id;

      const png = path.join(dataDir, `ref-${who}.png`);
      execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=${who === 'a' ? 'red' : 'blue'}:s=256x256`, '-frames:v', '1', png]);
      const form = new FormData();
      form.append('file', new Blob([fs.readFileSync(png)], { type: 'image/png' }), `fighter-${who}.png`);
      const up = await api(who, `/api/projects/${owners[who].projectId}/media/upload`, { method: 'POST', body: form });
      assets[who] = ((await up.json()) as { asset: { id: string } }).asset.id;
    }
  }, 60000);

  afterAll(async () => {
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
    (await import('../../server/services/gen/worker.ts')).stopGenerationWorker();
    (await import('../../server/db.ts')).closeDb();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  it('profile → every shot prompt contains wardrobe text and refImageAssetId', async () => {
    const r = await characterShots({ name: 'Karim', description: 'welterweight, shaved head', wardrobe: WARDROBE, refImageAssetId: assets.a });
    expect(r.status).toBe(202);
    const { jobs } = (await r.json()) as { jobs: Job[] };
    expect(jobs.map((j) => [j.spec.prompt.includes(WARDROBE), j.spec.refImageAssetId])).toEqual(SHOTS.map(() => [true, assets.a]));
  });

  it('missing ref image → 400', async () => {
    const statuses = await Promise.all(
      [
        { wardrobe: WARDROBE },
        { wardrobe: WARDROBE, refImageAssetId: 'ast_does_not_exist' },
        { wardrobe: WARDROBE, refImageAssetId: assets.b }, // another owner's image
      ].map(async (c) => (await characterShots(c)).status),
    );
    expect(statuses).toEqual([400, 400, 400]);
  });
});
