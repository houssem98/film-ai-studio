// K2 convening 1 finding tests (docs/councils/K2.md, groups D1, D2, D4–D8).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { GenerationProvider, GenSpec } from '../../server/services/gen/provider.ts';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'k2-1-'));
process.env.FRAMEFORGE_DATA_DIR = dataDir;
delete process.env.GENERATION_PROVIDER;
delete process.env.GENERATION_SPEND_CAP_USD;

type Owner = { cookie: string; id: string; projectId: string };
type Job = { id: string; status: string; assetId: string | null; spec: GenSpec };
const TERMINAL = ['completed', 'failed', 'cancelled'];
const JSON_HEADERS = { 'Content-Type': 'application/json' };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const shot = (duration: number, seed = 1) => ({ prompt: 'k2 shot', aspect: '9:16' as const, duration, seed });

let baseUrl = '';
let fixture = '';
let png = '';
let render30Ms = 0;
let releaseGate: () => void = () => {};

function veoStub() {
  const calls: Array<Record<string, unknown>> = [];
  const client = {
    models: {
      generateVideos: async (p: Record<string, unknown>) => {
        calls.push(p);
        return { name: 'op', done: true, response: { generatedVideos: [{ video: { uri: 'stub' } }] } };
      },
    },
    operations: { getVideosOperation: async ({ operation }: { operation: unknown }) => operation },
    files: { download: async ({ downloadPath }: { downloadPath: string }) => fs.copyFileSync(fixture, downloadPath) },
  };
  return { calls, client };
}

const api = (o: Owner, p: string, init: RequestInit = {}) =>
  fetch(`${baseUrl}${p}`, { ...init, headers: { Cookie: o.cookie, ...JSON_HEADERS, ...(init.headers || {}) } });

async function newProject(o: Owner): Promise<string> {
  const r = await api(o, '/api/projects', {
    method: 'POST',
    body: JSON.stringify({ title: 'K2', aspectRatio: '9:16', targetPlatform: 'tiktok', targetDurationSeconds: 6 }),
  });
  return ((await r.json()) as { project: { id: string } }).project.id;
}

async function owner(tag: string): Promise<Owner> {
  const r = await fetch(`${baseUrl}/api/auth/switch`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ email: `${tag}@k2.test` }) });
  const o = { cookie: (r.headers.get('set-cookie') || '').split(';')[0], id: ((await r.json()) as { user: { id: string } }).user.id, projectId: '' };
  o.projectId = await newProject(o);
  return o;
}

async function submit(o: Owner, shots: unknown[]) {
  const r = await api(o, `/api/projects/${o.projectId}/generations`, { method: 'POST', body: JSON.stringify({ shots }) });
  return { status: r.status, jobs: ((await r.json()) as { jobs?: Job[] }).jobs ?? [] };
}

const get = async (o: Owner, id: string) => ((await (await api(o, `/api/generations/${id}`)).json()) as { job: Job }).job;
const cancel = (o: Owner, id: string) => api(o, `/api/generations/${id}/cancel`, { method: 'POST' });

async function poll(o: Owner, id: string, until: (j: Job) => boolean): Promise<Job> {
  let job = await get(o, id);
  for (let i = 0; i < 2400 && !until(job); i += 1) {
    await sleep(50);
    job = await get(o, id);
  }
  return job;
}

const settle = (o: Owner, jobs: Job[]) => Promise.all(jobs.map((j) => poll(o, j.id, (x) => TERMINAL.includes(x.status))));

async function mediaIds(o: Owner): Promise<string[]> {
  const r = await api(o, `/api/media?projectId=${o.projectId}`);
  return ((await r.json()) as { assets: Array<{ id: string }> }).assets.map((a) => a.id);
}

async function usage(ownerId: string): Promise<number[]> {
  const { getDb } = await import('../../server/db.ts');
  return (
    getDb().prepare(`SELECT amount FROM usage_events WHERE user_id = ? AND event_type = 'generation_seconds' ORDER BY created_at`).all(ownerId) as Array<{
      amount: number;
    }>
  ).map((r) => r.amount);
}

const storedFiles = () =>
  ['uploads', 'thumbnails'].flatMap((d) => (fs.existsSync(path.join(dataDir, d)) ? fs.readdirSync(path.join(dataDir, d)).map((f) => `${d}/${f}`) : []));

async function use(provider: string, capUsd: number) {
  const { config } = await import('../../server/config.ts');
  config.generationProvider = provider;
  config.generationSpendCapUsd = capUsd;
}

describe('K2 convening 1 findings', () => {
  let server: http.Server;

  beforeAll(async () => {
    const { mockProvider } = await import('../../server/services/gen/mock.ts');
    fixture = (await mockProvider.submit(shot(1), path.join(dataDir, 'fx'))).file;
    const t0 = Date.now();
    await mockProvider.submit(shot(30, 2), path.join(dataDir, 'fx30'));
    render30Ms = Date.now() - t0;
    png = path.join(dataDir, 'ref.png');
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=gray:s=64x64', '-frames:v', '1', png]);

    const worker = await import('../../server/services/gen/worker.ts');
    const { createVeoProvider } = await import('../../server/services/gen/veo.ts');
    const paid: GenerationProvider = { id: 'paid', maxPromptChars: 2000, costPerSecondUsd: 0.5, submit: (s, d, sig) => mockProvider.submit(s, d, sig) };
    // Ignores the abort signal and holds its result until the test releases it.
    const gated: GenerationProvider = {
      id: 'gated',
      maxPromptChars: 2000,
      costPerSecondUsd: 0,
      submit: async (s, d) => {
        const r = await mockProvider.submit({ ...s, duration: 10 }, d);
        await new Promise<void>((res) => (releaseGate = res));
        return r;
      },
    };
    worker.registerGenerationProvider(paid);
    worker.registerGenerationProvider(gated);
    worker.registerGenerationProvider(createVeoProvider(veoStub().client as never, { pollMs: 1 }));
    worker.initGenerationWorker();

    const { createApiApp } = await import('../../server/app.ts');
    server = createApiApp().listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    const addr = server.address();
    baseUrl = addr && typeof addr === 'object' ? `http://127.0.0.1:${addr.port}` : '';
  }, 120000);

  afterAll(async () => {
    await use('mock', 0);
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
    (await import('../../server/services/gen/worker.ts')).stopGenerationWorker();
    (await import('../../server/db.ts')).closeDb();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  it('D1 spend cap survives project delete', async () => {
    await use('paid', 5);
    const o = await owner('d1');
    await settle(o, (await submit(o, [shot(4), shot(4, 2)])).jobs); // $4 of $5
    await api(o, `/api/projects/${o.projectId}`, { method: 'DELETE' });
    o.projectId = await newProject(o);
    expect((await submit(o, [shot(4, 3)])).status).toBe(402);
  }, 60000);

  it('D2 cap, cost and usage use billed seconds (Veo bills ≥ 4 s)', async () => {
    await use('veo', 2);
    const blocked = await submit(await owner('d2a'), [shot(0.1)]); // 4 s × $0.75 = $3 > $2
    await use('veo', 10);
    const o = await owner('d2b');
    const ok = await submit(o, [shot(0.1)]);
    const [done] = await settle(o, ok.jobs);
    expect([blocked.status, ok.status, done?.status, await usage(o.id)]).toEqual([402, 202, 'completed', [4]]);
  }, 60000);

  it('D4 provider poll loops give up at their deadline', async () => {
    const { createVeoProvider } = await import('../../server/services/gen/veo.ts');
    const { createComfyProvider } = await import('../../server/services/gen/comfyui.ts');
    const never = {
      models: { generateVideos: async () => ({ name: 'op', done: false }) },
      operations: { getVideosOperation: async () => ({ name: 'op', done: false }) },
      files: { download: async () => {} },
    };
    const comfy = http.createServer((req, res) => {
      req.resume();
      req.on('end', () => {
        const u = req.url || '';
        res.writeHead(200, JSON_HEADERS);
        res.end(JSON.stringify(u.startsWith('/upload') ? { name: 'r.png' } : u.startsWith('/prompt') ? { prompt_id: 'p' } : {}));
      });
    });
    await new Promise<void>((r) => comfy.listen(0, '127.0.0.1', () => r()));
    const addr = comfy.address();
    const comfyUrl = addr && typeof addr === 'object' ? `http://127.0.0.1:${addr.port}` : '';
    const spec: GenSpec = { ...shot(4), aspect: '9:16', refImage: png };
    const t0 = Date.now();
    const settled = await Promise.race([
      Promise.allSettled([
        createVeoProvider(never as never, { pollMs: 5, timeoutMs: 300 }).submit(spec, path.join(dataDir, 'd4v')),
        createComfyProvider({ baseUrl: comfyUrl, pollMs: 5, timeoutMs: 300 }).submit(spec, path.join(dataDir, 'd4c')),
      ]).then((rs) => rs.map((r) => r.status)),
      sleep(10000).then(() => ['still polling']),
    ]);
    await new Promise<void>((r) => comfy.close(() => r()));
    expect([settled, Date.now() - t0 < 5000]).toEqual([['rejected', 'rejected'], true]);
  }, 30000);

  it('D4 one owner cannot hold the serial worker: fair order + per-owner bound', async () => {
    await use('mock', 0);
    const hog = await owner('d4hog');
    const other = await owner('d4other');
    const hogJobs = (await submit(hog, [shot(60, 1), shot(60, 2), shot(60, 3)])).jobs;
    await poll(hog, hogJobs[0].id, (j) => j.status !== 'queued');
    await settle(other, (await submit(other, [shot(1)])).jobs);
    const hogCompleted = (await Promise.all(hogJobs.map((j) => get(hog, j.id)))).filter((j) => j.status === 'completed').length;
    const flood: number[] = [];
    for (let i = 0; i < 3; i += 1) {
      const r = await submit(hog, Array.from({ length: 20 }, (_, k) => shot(1, 100 + 20 * i + k)));
      flood.push(r.status);
      hogJobs.push(...r.jobs);
    }
    await Promise.all(hogJobs.map((j) => cancel(hog, j.id)));
    expect([hogCompleted, flood[0], flood.includes(429)]).toEqual([1, 202, true]);
  }, 120000);

  it('D5 cancel stops the work: the cancelled job never yields an asset', async () => {
    await use('mock', 0);
    const o = await owner('d5');
    const [long] = (await submit(o, [shot(30)])).jobs;
    await poll(o, long.id, (j) => j.status !== 'queued');
    await cancel(o, long.id);
    const [probe] = await settle(o, (await submit(o, [shot(1, 2)])).jobs); // serial worker: runs only once the long job stops
    expect(await mediaIds(o)).toEqual([probe.assetId]);
  }, 120000);

  it('D6 project delete aborts its running job and leaves no files', async () => {
    await use('mock', 0);
    const o = await owner('d6');
    const before = storedFiles();
    const [job] = (await submit(o, [shot(30)])).jobs;
    await poll(o, job.id, (j) => j.status !== 'queued');
    await api(o, `/api/projects/${o.projectId}`, { method: 'DELETE' });
    await sleep(2 * render30Ms + 1500);
    expect(storedFiles().filter((f) => !before.includes(f))).toEqual([]);
  }, 120000);

  it('D6 cancel landing during ingest leaves no ready asset', async () => {
    await use('gated', 0);
    const o = await owner('d6b');
    const [job] = (await submit(o, [shot(1)])).jobs;
    await poll(o, job.id, (j) => j.status !== 'queued');
    await sleep(Math.max(1500, render30Ms / 2)); // provider has produced its file and is parked on the gate
    releaseGate();
    await cancel(o, job.id); // races the worker's ingest
    await sleep(2000);
    const end = await get(o, job.id);
    expect([end.status, end.assetId, await mediaIds(o)]).toEqual(['cancelled', null, []]);
  }, 60000);

  it('D7 durations snap to the 30 fps grid; asset and usage carry the produced length', async () => {
    await use('mock', 0);
    const o = await owner('d7');
    const [job] = (await submit(o, [shot(2.47)])).jobs;
    const [done] = await settle(o, [job]);
    const { assets } = (await (await api(o, `/api/media?projectId=${o.projectId}`)).json()) as { assets: Array<{ id: string; durationSeconds: number }> };
    const asset = assets.find((a) => a.id === done.assetId);
    const d = job.spec.duration;
    const [billed] = await usage(o.id);
    expect([Math.abs(d * 30 - Math.round(d * 30)) < 1e-9, Math.abs((asset?.durationSeconds ?? -1) - d) < 0.001, billed === d]).toEqual([true, true, true]);
  }, 60000);

  it('D8 Veo request carries the character reference image', async () => {
    const { createVeoProvider } = await import('../../server/services/gen/veo.ts');
    const stub = veoStub();
    await createVeoProvider(stub.client as never, { pollMs: 1 }).submit({ ...shot(4), aspect: '9:16', refImage: png, refImageAssetId: 'ast_x' }, path.join(dataDir, 'd8'));
    const image = stub.calls[0]?.image as { imageBytes?: string; mimeType?: string } | undefined;
    expect([image?.mimeType, (image?.imageBytes ?? '').length > 0]).toEqual(['image/png', true]);
  }, 30000);
});
