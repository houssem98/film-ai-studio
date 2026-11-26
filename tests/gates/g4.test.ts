import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { GenSpec } from '../../server/services/gen/provider.ts';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'g4-gate-'));
process.env.FRAMEFORGE_DATA_DIR = dataDir;
delete process.env.GENERATION_PROVIDER;
delete process.env.GEMINI_API_KEY;

// Every non-loopback fetch is recorded and refused: the adapter must never reach the real API.
const external: string[] = [];
const realFetch = globalThis.fetch;
vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
  const url = input instanceof Request ? input.url : String(input);
  if (!url.startsWith('http://127.0.0.1')) {
    external.push(url);
    return Promise.reject(new Error(`network blocked: ${url}`));
  }
  return realFetch(input, init);
});

const SPEC: GenSpec = { prompt: 'slow-mo glove through a shaft of light', aspect: '9:16', duration: 6, seed: 3 };
const BLOCK_REASON = 'Celebrity likeness blocked by safety filter';
let fixture = '';

function stubClient(opts: { fail429?: number; blocked?: boolean } = {}) {
  const calls: string[] = [];
  const args: { generate?: unknown; download?: { downloadPath: string } } = {};
  let rateLimited = opts.fail429 ?? 0;
  let polls = 0;
  const client = {
    models: {
      generateVideos: async (p: unknown) => {
        calls.push('generateVideos');
        args.generate = p;
        if (rateLimited-- > 0) throw new Error('got status: 429 Too Many Requests. RESOURCE_EXHAUSTED');
        return { name: 'operations/stub-1', done: false };
      },
    },
    operations: {
      getVideosOperation: async ({ operation }: { operation: { name: string } }) => {
        calls.push('getVideosOperation');
        polls += 1;
        if (polls < 2) return { name: operation.name, done: false };
        return opts.blocked
          ? { name: operation.name, done: true, response: { generatedVideos: [], raiMediaFilteredCount: 1, raiMediaFilteredReasons: [BLOCK_REASON] } }
          : { name: operation.name, done: true, response: { generatedVideos: [{ video: { uri: 'https://stub.invalid/v.mp4', mimeType: 'video/mp4' } }] } };
      },
    },
    files: {
      download: async ({ downloadPath }: { file: unknown; downloadPath: string }) => {
        calls.push('download');
        args.download = { downloadPath };
        fs.copyFileSync(fixture, downloadPath);
      },
    },
  };
  return { calls, args, client };
}

async function veo(client: unknown) {
  const { createVeoProvider } = await import('../../server/services/gen/veo.ts');
  return createVeoProvider(client as Parameters<typeof createVeoProvider>[0], { pollMs: 1 });
}

describe('G4 Veo adapter (contract)', () => {
  let server: http.Server;
  let baseUrl = '';
  let cookie = '';
  let projectId = '';
  const api = (p: string, init: RequestInit = {}) =>
    fetch(`${baseUrl}${p}`, { ...init, headers: { Cookie: cookie, 'Content-Type': 'application/json', ...(init.headers || {}) } });

  beforeAll(async () => {
    const { mockProvider } = await import('../../server/services/gen/mock.ts');
    fixture = (await mockProvider.submit({ ...SPEC, duration: 1 }, path.join(dataDir, 'fixture'))).file;
    const { createApiApp } = await import('../../server/app.ts');
    const { initGenerationWorker } = await import('../../server/services/gen/worker.ts');
    const app = createApiApp();
    initGenerationWorker();
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (addr && typeof addr === 'object') baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
    cookie = ((await fetch(`${baseUrl}/api/auth/me`)).headers.get('set-cookie') || '').split(';')[0];
    const created = await api('/api/projects', {
      method: 'POST',
      body: JSON.stringify({ title: 'G4 gate', aspectRatio: '9:16', targetPlatform: 'tiktok', targetDurationSeconds: 6 }),
    });
    projectId = ((await created.json()) as { project: { id: string } }).project.id;
  }, 60000);

  afterAll(async () => {
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
    (await import('../../server/services/gen/worker.ts')).stopGenerationWorker();
    (await import('../../server/db.ts')).closeDb();
    vi.unstubAllGlobals();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  it('submit → poll → download stored', async () => {
    const stub = stubClient();
    const outDir = path.join(dataDir, 'ok');
    const { file } = await (await veo(stub.client)).submit(SPEC, outDir);
    const req = stub.args.generate as { model?: string; config?: { aspectRatio?: string; durationSeconds?: number } };
    expect(stub.calls).toEqual(['generateVideos', 'getVideosOperation', 'getVideosOperation', 'download']);
    expect([req.model?.startsWith('veo-'), req.config?.aspectRatio, req.config?.durationSeconds, JSON.stringify(req).includes(SPEC.prompt)]).toEqual([
      true, '9:16', 6, true,
    ]);
    expect([path.dirname(file) === outDir, file === stub.args.download?.downloadPath, fs.statSync(file).size]).toEqual([
      true, true, fs.statSync(fixture).size,
    ]);
  }, 30000);

  it('429 retried via withRetry', async () => {
    const stub = stubClient({ fail429: 1 });
    const { file } = await (await veo(stub.client)).submit(SPEC, path.join(dataDir, 'retry'));
    expect([stub.calls.filter((c) => c === 'generateVideos').length, fs.existsSync(file)]).toEqual([2, true]);
  }, 30000);

  it('safety-blocked → job failed with reason surfaced', async () => {
    const worker = await import('../../server/services/gen/worker.ts');
    const { config } = await import('../../server/config.ts');
    worker.registerGenerationProvider(await veo(stubClient({ blocked: true }).client));
    config.generationProvider = 'veo';
    config.generationSpendCapUsd = 100; // Veo is paid; G6 blocks it at the default $0 cap.
    try {
      const r = await api(`/api/projects/${projectId}/generations`, { method: 'POST', body: JSON.stringify({ shots: [SPEC] }) });
      const [job] = ((await r.json()) as { jobs: Array<{ id: string }> }).jobs;
      let status = '';
      let error = '';
      for (let i = 0; i < 600 && !['completed', 'failed', 'cancelled'].includes(status); i += 1) {
        await new Promise((res) => setTimeout(res, 50));
        ({ status, error } = ((await (await api(`/api/generations/${job.id}`)).json()) as { job: { status: string; error: string } }).job);
      }
      expect([status, error.includes(BLOCK_REASON)]).toEqual(['failed', true]);
    } finally {
      config.generationProvider = 'mock';
      config.generationSpendCapUsd = 0;
    }
  }, 60000);

  it('zero real network calls', () => {
    expect(external).toEqual([]);
  });
});
