import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { GenerationProvider } from '../../server/services/gen/provider.ts';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'g6-gate-'));
process.env.FRAMEFORGE_DATA_DIR = dataDir;
delete process.env.GENERATION_PROVIDER;
delete process.env.GENERATION_SPEND_CAP_USD;

const TERMINAL = ['completed', 'failed', 'cancelled'];
const SHOT = { prompt: 'belt raise under arena lights', aspect: '9:16', duration: 4, seed: 1 };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let providerCalls = 0;

describe('G6 spend cap', () => {
  let server: http.Server;
  let baseUrl = '';
  const owners: Record<'a' | 'b', { cookie: string; id: string; projectId: string }> = {
    a: { cookie: '', id: '', projectId: '' },
    b: { cookie: '', id: '', projectId: '' },
  };
  let defaultCap: unknown;

  const api = (who: 'a' | 'b', p: string, init: RequestInit = {}) =>
    fetch(`${baseUrl}${p}`, { ...init, headers: { Cookie: owners[who].cookie, 'Content-Type': 'application/json', ...(init.headers || {}) } });

  async function submit(who: 'a' | 'b', n: number) {
    const shots = Array.from({ length: n }, (_, i) => ({ ...SHOT, seed: i + 1 }));
    const r = await api(who, `/api/projects/${owners[who].projectId}/generations`, { method: 'POST', body: JSON.stringify({ shots }) });
    const body = (await r.json()) as { jobs?: Array<{ id: string }> };
    return { status: r.status, jobs: body.jobs ?? [] };
  }

  async function settle(who: 'a' | 'b', ids: string[]) {
    const out: string[] = [];
    for (const id of ids) {
      let status = '';
      for (let i = 0; i < 600 && !TERMINAL.includes(status); i += 1) {
        await sleep(50);
        status = ((await (await api(who, `/api/generations/${id}`)).json()) as { job: { status: string } }).job.status;
      }
      out.push(status);
    }
    return out;
  }

  beforeAll(async () => {
    const { config } = await import('../../server/config.ts');
    defaultCap = config.generationSpendCapUsd;
    const { createApiApp } = await import('../../server/app.ts');
    const worker = await import('../../server/services/gen/worker.ts');
    const { mockProvider } = await import('../../server/services/gen/mock.ts');
    const paid: GenerationProvider = {
      id: 'paid',
      maxPromptChars: 2000,
      costPerSecondUsd: 0.5,
      submit: (spec, outDir, signal) => {
        providerCalls += 1;
        return mockProvider.submit(spec, outDir, signal);
      },
    };
    worker.registerGenerationProvider(paid);
    worker.initGenerationWorker();
    config.generationProvider = 'paid';
    config.generationSpendCapUsd = 5;
    config.generationTotalSpendCapUsd = 10; // K2-D3: total defaults to the per-owner cap; raise it so the per-owner bound is what binds.

    server = createApiApp().listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    const addr = server.address();
    baseUrl = addr && typeof addr === 'object' ? `http://127.0.0.1:${addr.port}` : '';
    for (const who of ['a', 'b'] as const) {
      const r = await fetch(`${baseUrl}/api/auth/switch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: `owner-${who}@g6.test` }),
      });
      owners[who].cookie = (r.headers.get('set-cookie') || '').split(';')[0];
      owners[who].id = ((await r.json()) as { user: { id: string } }).user.id;
      const created = await api(who, '/api/projects', {
        method: 'POST',
        body: JSON.stringify({ title: `G6 ${who}`, aspectRatio: '9:16', targetPlatform: 'tiktok', targetDurationSeconds: 6 }),
      });
      owners[who].projectId = ((await created.json()) as { project: { id: string } }).project.id;
    }
  }, 60000);

  afterAll(async () => {
    const { config } = await import('../../server/config.ts');
    config.generationProvider = 'mock';
    config.generationSpendCapUsd = 0;
    config.generationTotalSpendCapUsd = 0;
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
    (await import('../../server/services/gen/worker.ts')).stopGenerationWorker();
    (await import('../../server/db.ts')).closeDb();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  it('per-owner cap from config (GENERATION_SPEND_CAP_USD unset → $0)', () => {
    expect(defaultCap).toBe(0);
  });

  it('submit exceeding cap → 402 and zero provider calls', async () => {
    const first = await submit('a', 2); // 2 × 4 s × $0.5 = $4 ≤ $5
    expect([first.status, ...(await settle('a', first.jobs.map((j) => j.id)))]).toEqual([202, 'completed', 'completed']);
    const before = providerCalls;
    const over = await submit('a', 1); // $4 + $2 > $5
    await sleep(500);
    expect([over.status, over.jobs.length, providerCalls - before]).toEqual([402, 0, 0]);
  }, 60000);

  it('cap is per owner: another owner still has budget', async () => {
    const r = await submit('b', 1);
    expect([r.status, ...(await settle('b', r.jobs.map((j) => j.id)))]).toEqual([202, 'completed']);
  }, 60000);

  it('one usage event per completed job with provider + seconds', async () => {
    const { getDb } = await import('../../server/db.ts');
    const rows = getDb()
      .prepare(`SELECT user_id, amount, meta_json FROM usage_events WHERE event_type = 'generation_seconds' ORDER BY created_at`)
      .all() as Array<{ user_id: string; amount: number; meta_json: string }>;
    expect(rows.map((r) => [r.user_id, r.amount, (JSON.parse(r.meta_json) as { provider?: string }).provider])).toEqual([
      [owners.a.id, 4, 'paid'],
      [owners.a.id, 4, 'paid'],
      [owners.b.id, 4, 'paid'],
    ]);
  });
});
