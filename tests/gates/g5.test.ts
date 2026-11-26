import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { GenSpec } from '../../server/services/gen/provider.ts';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'g5-gate-'));
process.env.FRAMEFORGE_DATA_DIR = dataDir;
delete process.env.GENERATION_PROVIDER;

const TEMPLATE = new URL('../../server/services/gen/workflows/wan22_i2v.json', import.meta.url);
const PLACEHOLDERS = ['frames', 'height', 'image', 'prompt', 'seed', 'width'];
const SPEC: GenSpec = { prompt: 'hooded walkout through arena haze', aspect: '9:16', duration: 5, seed: 1234 };

let fixture = '';
let refImage = '';
let mode: 'ok' | 'fail500' = 'ok';
let calls: string[] = [];
let posted: unknown = null;
let historyHits = 0;

const listen = (srv: http.Server) =>
  new Promise<string>((resolve) =>
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      resolve(addr && typeof addr === 'object' ? `http://127.0.0.1:${addr.port}` : '');
    }),
  );

// Minimal ComfyUI HTTP API: /upload/image, /prompt, /history/{id}, /view.
const comfy = http.createServer((req, res) => {
  const url = new URL(req.url || '/', 'http://stub');
  calls.push(`${req.method} ${url.pathname}`);
  const chunks: Buffer[] = [];
  req.on('data', (c: Buffer) => chunks.push(c));
  req.on('end', () => {
    const json = (code: number, body: unknown) => {
      res.writeHead(code, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (req.method === 'POST' && url.pathname === '/upload/image') return json(200, { name: 'ref_stub.png', subfolder: '', type: 'input' });
    if (req.method === 'POST' && url.pathname === '/prompt') {
      if (mode === 'fail500') return json(500, { error: 'stub failure' });
      posted = (JSON.parse(Buffer.concat(chunks).toString('utf8')) as { prompt: unknown }).prompt;
      return json(200, { prompt_id: 'p-1', number: 1, node_errors: {} });
    }
    if (req.method === 'GET' && url.pathname === '/history/p-1') {
      historyHits += 1;
      if (historyHits < 2) return json(200, {});
      return json(200, {
        'p-1': {
          status: { status_str: 'success', completed: true },
          outputs: { '60': { images: [{ filename: 'wan_00001_.mp4', subfolder: 'video', type: 'output' }], animated: [true] } },
        },
      });
    }
    const q = url.searchParams;
    if (req.method === 'GET' && url.pathname === '/view' && q.get('filename') === 'wan_00001_.mp4' && q.get('subfolder') === 'video' && q.get('type') === 'output') {
      res.writeHead(200, { 'Content-Type': 'video/mp4' });
      return res.end(fs.readFileSync(fixture));
    }
    json(404, { error: 'not found' });
  });
});

// Values the adapter put where the template had {{name}}, found by walking both graphs in parallel.
function substituted(template: unknown, graph: unknown, out: Record<string, unknown> = {}): Record<string, unknown> {
  if (typeof template === 'string') {
    const m = /^\{\{(\w+)\}\}$/.exec(template);
    if (m) out[m[1]] = graph;
  } else if (template && typeof template === 'object') {
    for (const [k, v] of Object.entries(template)) substituted(v, (graph as Record<string, unknown> | null)?.[k], out);
  }
  return out;
}

describe('G5 ComfyUI adapter + Wan 2.2 I2V workflow contract', () => {
  let comfyUrl = '';
  let server: http.Server;
  let baseUrl = '';
  let cookie = '';
  let projectId = '';
  let ownerId = '';
  const api = (p: string, init: RequestInit = {}) =>
    fetch(`${baseUrl}${p}`, { ...init, headers: { Cookie: cookie, 'Content-Type': 'application/json', ...(init.headers || {}) } });
  const comfyProvider = async () => {
    const { createComfyProvider } = await import('../../server/services/gen/comfyui.ts');
    return createComfyProvider({ baseUrl: comfyUrl, pollMs: 1 });
  };

  beforeAll(async () => {
    const { mockProvider } = await import('../../server/services/gen/mock.ts');
    fixture = (await mockProvider.submit({ ...SPEC, duration: 1 }, path.join(dataDir, 'fixture'))).file;
    refImage = path.join(dataDir, 'ref.png');
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=gray:s=64x64', '-frames:v', '1', refImage]);
    comfyUrl = await listen(comfy);

    const { createApiApp } = await import('../../server/app.ts');
    const { initGenerationWorker } = await import('../../server/services/gen/worker.ts');
    server = createApiApp().listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    const addr = server.address();
    baseUrl = addr && typeof addr === 'object' ? `http://127.0.0.1:${addr.port}` : '';
    initGenerationWorker();
    const me = await fetch(`${baseUrl}/api/auth/me`);
    cookie = (me.headers.get('set-cookie') || '').split(';')[0];
    ownerId = ((await me.json()) as { user: { id: string } }).user.id;
    const created = await api('/api/projects', {
      method: 'POST',
      body: JSON.stringify({ title: 'G5 gate', aspectRatio: '9:16', targetPlatform: 'tiktok', targetDurationSeconds: 6 }),
    });
    projectId = ((await created.json()) as { project: { id: string } }).project.id;
  }, 60000);

  afterAll(async () => {
    await new Promise<void>((resolve) => comfy.close(() => resolve()));
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
    (await import('../../server/services/gen/worker.ts')).stopGenerationWorker();
    (await import('../../server/db.ts')).closeDb();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  it('POST /prompt → poll /history/{id} → GET /view → mp4 stored', async () => {
    calls = [];
    const outDir = path.join(dataDir, 'ok');
    const { file } = await (await comfyProvider()).submit({ ...SPEC, refImage }, outDir);
    expect(calls).toEqual(['POST /upload/image', 'POST /prompt', 'GET /history/p-1', 'GET /history/p-1', 'GET /view']);
    expect([path.dirname(file) === outDir, fs.statSync(file).size]).toEqual([true, fs.statSync(fixture).size]);
  }, 30000);

  it('every placeholder (prompt, image, seed, frames, width, height) substituted, no {{ left', () => {
    const template = JSON.parse(fs.readFileSync(TEMPLATE, 'utf8')) as unknown;
    const v = substituted(template, posted);
    const [w, h, frames] = [v.width, v.height, v.frames] as number[];
    expect(Object.keys(v).sort()).toEqual(PLACEHOLDERS);
    expect(JSON.stringify(posted).includes('{{')).toBe(false);
    expect([v.prompt, v.image, v.seed, Number.isInteger(w) && w * 16 === h * 9, Number.isInteger(frames) && frames > 1 && (frames - 1) % 4 === 0]).toEqual([
      SPEC.prompt, 'ref_stub.png', SPEC.seed, true, true,
    ]);
  });

  it('stub 500 → retried then failed', async () => {
    const worker = await import('../../server/services/gen/worker.ts');
    const { config } = await import('../../server/config.ts');
    worker.registerGenerationProvider(await comfyProvider());
    config.generationProvider = 'comfyui';
    mode = 'fail500';
    calls = [];
    try {
      const [job] = worker.enqueueGenerationJobs(projectId, ownerId, [{ ...SPEC, refImage }]);
      let status = '';
      for (let i = 0; i < 600 && !['completed', 'failed', 'cancelled'].includes(status); i += 1) {
        await new Promise((r) => setTimeout(r, 50));
        status = ((await (await api(`/api/generations/${job.id}`)).json()) as { job: { status: string } }).job.status;
      }
      expect([status, calls.filter((c) => c === 'POST /prompt').length > 1]).toEqual(['failed', true]);
    } finally {
      mode = 'ok';
      config.generationProvider = 'mock';
    }
  }, 60000);
});
