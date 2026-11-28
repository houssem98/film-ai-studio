// K2 convening 2 finding tests (docs/councils/K2.md, convening 2 groups A–D).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { GenerationProvider, GenSpec } from '../../server/services/gen/provider.ts';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'k2-3-'));
process.env.FRAMEFORGE_DATA_DIR = dataDir;
delete process.env.GENERATION_PROVIDER;
process.env.GENERATION_SPEND_CAP_USD = '5';
process.env.GENERATION_TOTAL_SPEND_CAP_USD = '1000'; // slack, so only the per-owner bound can bind

type Owner = { cookie: string; id: string; projectId: string };
type Job = { id: string; status: string };
const JSON_HEADERS = { 'Content-Type': 'application/json' };
const TERMINAL = ['completed', 'failed', 'cancelled'];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const shot = (duration: number, seed = 1) => ({ prompt: 'k2c2 shot', aspect: '9:16' as const, duration, seed });

let baseUrl = '';
let fixture = '';
let png = '';
let config: typeof import('../../server/config.ts').config;
let worker: typeof import('../../server/services/gen/worker.ts');
let db: typeof import('../../server/db.ts');

// ComfyUI stub: logs every request with its JSON body.
const comfyLog: Array<{ method: string; path: string; body: unknown }> = [];
const comfy = { queued: 0, failFirstPrompt: false, finish: true, running: [] as string[], pending: [] as string[] };
const comfyServer = http.createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on('data', (c: Buffer) => chunks.push(c));
  req.on('end', () => {
    const p = new URL(req.url || '/', 'http://stub').pathname;
    let body: unknown = null;
    try {
      body = JSON.parse(Buffer.concat(chunks).toString());
    } catch {
      // multipart upload
    }
    comfyLog.push({ method: req.method || '', path: p, body });
    const json = (code: number, b: unknown) => {
      res.writeHead(code, JSON_HEADERS);
      res.end(JSON.stringify(b));
    };
    if (p === '/upload/image') return json(200, { name: 'ref.png' });
    if (p === '/prompt') {
      comfy.queued += 1;
      // ComfyUI queued the prompt, but the proxy in front of the rented GPU timed out.
      if (comfy.failFirstPrompt && comfy.queued === 1) return json(503, { error: 'upstream timeout' });
      return json(200, { prompt_id: `p${comfy.queued}`, node_errors: {} });
    }
    if (p === '/queue' && req.method === 'GET') {
      const entry = (id: string, i: number) => [i, id, {}, {}, []];
      return json(200, { queue_running: comfy.running.map(entry), queue_pending: comfy.pending.map(entry) });
    }
    if (p.startsWith('/history/')) {
      const id = p.split('/')[2];
      const done = { [id]: { status: { status_str: 'success' }, outputs: { '9': { gifs: [{ filename: 'w.mp4', subfolder: '', type: 'output' }] } } } };
      return json(200, comfy.finish ? done : {});
    }
    if (p === '/view') {
      res.writeHead(200, { 'Content-Type': 'video/mp4' });
      return res.end(fs.readFileSync(fixture));
    }
    json(200, {});
  });
});
let comfyUrl = '';

function veoClient(failFirst: boolean) {
  const calls = { creates: 0 };
  const client = {
    models: {
      generateVideos: async () => {
        calls.creates += 1;
        if (failFirst && calls.creates === 1) throw new Error('got status: 503 UNAVAILABLE');
        return { name: 'op', done: true, response: { generatedVideos: [{ video: { uri: 'stub' } }] } };
      },
    },
    operations: { getVideosOperation: async ({ operation }: { operation: unknown }) => operation },
    files: { download: async ({ downloadPath }: { downloadPath: string }) => fs.copyFileSync(fixture, downloadPath) },
  };
  return { calls, client };
}

const api = (o: Owner, p: string, init: RequestInit = {}) => fetch(`${baseUrl}${p}`, { ...init, headers: { Cookie: o.cookie, ...(init.headers || {}) } });
const post = (o: Owner, p: string, body: unknown) => api(o, p, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(body) });

async function newProject(o: Owner): Promise<string> {
  const r = await post(o, '/api/projects', { title: 'K2c2', aspectRatio: '9:16', targetPlatform: 'tiktok', targetDurationSeconds: 6 });
  return ((await r.json()) as { project: { id: string } }).project.id;
}

async function owner(tag: string): Promise<Owner> {
  const r = await fetch(`${baseUrl}/api/auth/switch`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ email: `${tag}@k2c2.test` }) });
  const o = { cookie: (r.headers.get('set-cookie') || '').split(';')[0], id: ((await r.json()) as { user: { id: string } }).user.id, projectId: '' };
  o.projectId = await newProject(o);
  return o;
}

async function submit(o: Owner, shots: unknown[]) {
  const r = await post(o, `/api/projects/${o.projectId}/generations`, { shots });
  return { status: r.status, jobs: ((await r.json()) as { jobs?: Job[] }).jobs ?? [] };
}

async function settle(o: Owner, jobs: Job[]): Promise<Job[]> {
  const out: Job[] = [];
  for (const j of jobs) {
    let job = j;
    for (let i = 0; i < 1200 && !TERMINAL.includes(job.status); i += 1) {
      await sleep(50);
      job = ((await (await api(o, `/api/generations/${j.id}`)).json()) as { job: Job }).job;
    }
    out.push(job);
  }
  return out;
}

const spentUsd = (ownerId: string) =>
  (db.getDb().prepare(`SELECT COALESCE(SUM(cost_usd), 0) AS s FROM generation_spend WHERE owner_id = ?`).get(ownerId) as { s: number }).s;

function use(provider: string, capUsd: number) {
  config.generationProvider = provider;
  config.generationSpendCapUsd = capUsd;
}

describe('K2 convening 2 findings', () => {
  let server: http.Server;

  beforeAll(async () => {
    config = (await import('../../server/config.ts')).config;
    worker = await import('../../server/services/gen/worker.ts');
    db = await import('../../server/db.ts');
    const { mockProvider } = await import('../../server/services/gen/mock.ts');
    fixture = (await mockProvider.submit(shot(1), path.join(dataDir, 'fx'))).file;
    png = path.join(dataDir, 'ref.png');
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red:s=64x64', '-frames:v', '1', png]);
    await new Promise<void>((r) => comfyServer.listen(0, '127.0.0.1', () => r()));
    const ca = comfyServer.address();
    comfyUrl = ca && typeof ca === 'object' ? `http://127.0.0.1:${ca.port}` : '';

    const paid: GenerationProvider = { id: 'paid', maxPromptChars: 2000, costPerSecondUsd: 0.5, submit: (s, d, sig) => mockProvider.submit(s, d, sig) };
    worker.registerGenerationProvider(paid);
    worker.initGenerationWorker();
    const { createApiApp } = await import('../../server/app.ts');
    server = createApiApp().listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    const addr = server.address();
    baseUrl = addr && typeof addr === 'object' ? `http://127.0.0.1:${addr.port}` : '';
  }, 120000);

  afterAll(async () => {
    use('mock', 0);
    config.generationTotalSpendCapUsd = 0;
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
    await new Promise<void>((resolve) => comfyServer.close(() => resolve()));
    worker.stopGenerationWorker();
    db.closeDb();
    fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    delete process.env.GENERATION_SPEND_CAP_USD;
    delete process.env.GENERATION_TOTAL_SPEND_CAP_USD;
  });

  it('D caps come from GENERATION_SPEND_CAP_USD and GENERATION_TOTAL_SPEND_CAP_USD', () => {
    expect([config.generationSpendCapUsd, config.generationTotalSpendCapUsd]).toEqual([5, 1000]);
  });

  it('B per-owner ledger binds after project delete while the total cap is slack (env-set caps, via the route)', async () => {
    config.generationProvider = 'paid';
    const o = await owner('b1');
    const first = await submit(o, [shot(4), shot(4, 2)]); // $4 of the owner's $5
    await settle(o, first.jobs);
    await api(o, `/api/projects/${o.projectId}`, { method: 'DELETE' });
    o.projectId = await newProject(o);
    expect([first.status, (await submit(o, [shot(4, 3)])).status]).toEqual([202, 402]);
  }, 60000);

  it('B Veo billed seconds drive the cap check, job cost_usd and generation_spend.cost_usd', async () => {
    const { createVeoProvider } = await import('../../server/services/gen/veo.ts');
    worker.registerGenerationProvider(createVeoProvider(veoClient(false).client as never, { pollMs: 1 }));
    use('veo', 2);
    const blocked = await submit(await owner('b2a'), [shot(0.1)]); // bills 4 s × $0.75 = $3 > $2, empty ledger
    use('veo', 10);
    const o = await owner('b2b');
    const ok = await submit(o, [shot(0.1)]);
    const [done] = await settle(o, ok.jobs);
    const cost = db
      .getDb()
      .prepare(`SELECT j.cost_usd AS job, s.cost_usd AS spend FROM generation_jobs j JOIN generation_spend s ON s.job_id = j.id WHERE j.id = ?`)
      .get(done.id) as { job: number; spend: number };
    expect([blocked.status, ok.status, done.status, cost.job, cost.spend]).toEqual([402, 202, 'completed', 3, 3]);
  }, 60000);

  it('C cancel and deadline stop the ComfyUI prompt before the provider returns', async () => {
    const { createComfyProvider } = await import('../../server/services/gen/comfyui.ts');
    const spec: GenSpec = { ...shot(4), refImage: png };
    const stops = async (run: (since: number) => Promise<unknown>) => {
      comfy.queued = 0;
      const since = comfyLog.length;
      await run(since).catch(() => {});
      const sent = comfyLog.slice(since).filter((r) => r.method === 'POST');
      return {
        interrupt: sent.some((r) => r.path === '/interrupt'),
        deleted: sent.filter((r) => r.path === '/queue').flatMap((r) => (r.body as { delete?: string[] })?.delete ?? []),
      };
    };
    comfy.finish = false;
    comfy.running = ['p1'];
    comfy.pending = [];
    const cancelled = await stops(async (since) => {
      const ctl = new AbortController();
      const p = createComfyProvider({ baseUrl: comfyUrl, pollMs: 5 }).submit(spec, path.join(dataDir, 'c1'), ctl.signal);
      for (let i = 0; i < 200 && !comfyLog.slice(since).some((r) => r.path.startsWith('/history/')); i += 1) await sleep(10);
      ctl.abort();
      await p;
    });
    comfy.running = ['someone-else'];
    comfy.pending = ['p1'];
    const timedOut = await stops(() => createComfyProvider({ baseUrl: comfyUrl, pollMs: 5, timeoutMs: 200 }).submit(spec, path.join(dataDir, 'c2')));
    comfy.finish = true;
    comfy.running = [];
    comfy.pending = [];
    expect([cancelled, timedOut]).toEqual([
      { interrupt: true, deleted: ['p1'] },
      { interrupt: false, deleted: ['p1'] },
    ]);
  }, 60000);

  it('A paid submit requests never outnumber what the ledger charged (ComfyUI POST /prompt, Veo generateVideos)', async () => {
    const { createComfyProvider } = await import('../../server/services/gen/comfyui.ts');
    const { createVeoProvider } = await import('../../server/services/gen/veo.ts');
    worker.registerGenerationProvider(createComfyProvider({ baseUrl: comfyUrl, pollMs: 5 }));
    use('comfyui', 0.41); // exactly one 4 s Wan shot: 65 frames / 16 × $0.10 = $0.40625
    comfy.queued = 0;
    comfy.failFirstPrompt = true;
    const c = await owner('a-comfy');
    const form = new FormData();
    form.append('file', new Blob([fs.readFileSync(png)], { type: 'image/png' }), 'ref.png');
    const asset = ((await (await api(c, `/api/projects/${c.projectId}/media/upload`, { method: 'POST', body: form })).json()) as { asset: { id: string } }).asset;
    const since = comfyLog.length;
    const r = await post(c, `/api/projects/${c.projectId}/character-shots`, {
      character: { wardrobe: 'red wraps', refImageAssetId: asset.id },
      shots: [{ subject: 'walkout', camera: 'dolly_in', aspect: '9:16', duration: 4, seed: 1 }],
    });
    await settle(c, ((await r.json()) as { jobs?: Job[] }).jobs ?? []);
    comfy.failFirstPrompt = false;
    const comfyPosts = comfyLog.slice(since).filter((x) => x.method === 'POST' && x.path === '/prompt').length;
    const comfyCharged = Math.round(spentUsd(c.id) / 0.40625);

    const veo = veoClient(true);
    worker.registerGenerationProvider(createVeoProvider(veo.client as never, { pollMs: 1 }));
    use('veo', 3); // exactly one 4 s Veo shot
    const v = await owner('a-veo');
    await settle(v, (await submit(v, [shot(4)])).jobs);
    const veoCharged = Math.round(spentUsd(v.id) / 3);

    expect([comfyPosts <= comfyCharged, veo.calls.creates <= veoCharged]).toEqual([true, true]);
  }, 60000);

  it('D invalid cap env values resolve to $0', async () => {
    process.env.GENERATION_SPEND_CAP_USD = 'abc';
    process.env.GENERATION_TOTAL_SPEND_CAP_USD = '-3';
    vi.resetModules();
    const fresh = (await import('../../server/config.ts')).config;
    expect([fresh.generationSpendCapUsd, fresh.generationTotalSpendCapUsd]).toEqual([0, 0]);
  });
});
