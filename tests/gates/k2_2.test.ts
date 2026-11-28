// K2 convening 1 finding test, group D3 (docs/councils/K2.md): total spend is bounded across identities.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { GenerationProvider } from '../../server/services/gen/provider.ts';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'k2-2-'));
process.env.FRAMEFORGE_DATA_DIR = dataDir;
delete process.env.GENERATION_PROVIDER;
delete process.env.GENERATION_SPEND_CAP_USD;
delete process.env.GENERATION_TOTAL_SPEND_CAP_USD;

const JSON_HEADERS = { 'Content-Type': 'application/json' };
const TERMINAL = ['completed', 'failed', 'cancelled'];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const shot = (seed: number) => ({ prompt: 'k2 d3 shot', aspect: '9:16', duration: 4, seed });
let baseUrl = '';
let providerCalls = 0;

type Owner = { cookie: string; projectId: string };

async function owner(tag: string): Promise<Owner> {
  const r = await fetch(`${baseUrl}/api/auth/switch`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ email: `${tag}@k2d3.test` }) });
  const cookie = (r.headers.get('set-cookie') || '').split(';')[0];
  const p = await fetch(`${baseUrl}/api/projects`, {
    method: 'POST',
    headers: { Cookie: cookie, ...JSON_HEADERS },
    body: JSON.stringify({ title: 'K2 D3', aspectRatio: '9:16', targetPlatform: 'tiktok', targetDurationSeconds: 6 }),
  });
  return { cookie, projectId: ((await p.json()) as { project: { id: string } }).project.id };
}

async function submit(o: Owner, n: number) {
  const r = await fetch(`${baseUrl}/api/projects/${o.projectId}/generations`, {
    method: 'POST',
    headers: { Cookie: o.cookie, ...JSON_HEADERS },
    body: JSON.stringify({ shots: Array.from({ length: n }, (_, i) => shot(i + 1)) }),
  });
  return { status: r.status, jobs: ((await r.json()) as { jobs?: Array<{ id: string }> }).jobs ?? [] };
}

async function settle(o: Owner, ids: string[]) {
  for (const id of ids) {
    let status = '';
    for (let i = 0; i < 600 && !TERMINAL.includes(status); i += 1) {
      await sleep(50);
      status = ((await (await fetch(`${baseUrl}/api/generations/${id}`, { headers: { Cookie: o.cookie } })).json()) as { job: { status: string } }).job.status;
    }
  }
}

describe('K2 convening 1 finding D3', () => {
  let server: http.Server;

  beforeAll(async () => {
    const { config } = await import('../../server/config.ts');
    const worker = await import('../../server/services/gen/worker.ts');
    const { mockProvider } = await import('../../server/services/gen/mock.ts');
    const paid: GenerationProvider = {
      id: 'paid',
      maxPromptChars: 2000,
      costPerSecondUsd: 0.5,
      submit: (s, d, sig) => {
        providerCalls += 1;
        return mockProvider.submit(s, d, sig);
      },
    };
    worker.registerGenerationProvider(paid);
    worker.initGenerationWorker();
    config.generationProvider = 'paid';
    config.generationSpendCapUsd = 5;
    const { createApiApp } = await import('../../server/app.ts');
    server = createApiApp().listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    const addr = server.address();
    baseUrl = addr && typeof addr === 'object' ? `http://127.0.0.1:${addr.port}` : '';
  }, 60000);

  afterAll(async () => {
    const { config } = await import('../../server/config.ts');
    config.generationProvider = 'mock';
    config.generationSpendCapUsd = 0;
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
    (await import('../../server/services/gen/worker.ts')).stopGenerationWorker();
    (await import('../../server/db.ts')).closeDb();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  it('D3 a fresh identity adds no spend headroom (total cap defaults to the configured cap)', async () => {
    const first = await owner('d3a');
    const spent = await submit(first, 2); // 2 × 4 s × $0.5 = $4 of $5
    await settle(first, spent.jobs.map((j) => j.id));
    const before = providerCalls;
    const fresh = await submit(await owner('d3b'), 1); // $4 + $2 > $5 in total
    await sleep(500);
    expect([spent.status, fresh.status, fresh.jobs.length, providerCalls - before]).toEqual([202, 402, 0, 0]);
  }, 60000);
});
