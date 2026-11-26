import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'g2-gate-'));
process.env.FRAMEFORGE_DATA_DIR = dataDir;
delete process.env.GENERATION_PROVIDER;

type Job = { id: string; status: string; assetId: string | null; error: string | null };
type Asset = { id: string; width: number; height: number; durationSeconds: number; videoCodec: string | null };
const TERMINAL = ['completed', 'failed', 'cancelled'];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('G2 generation_jobs queue + API', () => {
  let server: http.Server;
  let baseUrl = '';
  let cookie = '';
  let otherCookie = '';
  let projectId = '';
  let done: Job[] = [];

  const api = (p: string, init: RequestInit = {}, c = cookie) =>
    fetch(`${baseUrl}${p}`, { ...init, headers: { Cookie: c, 'Content-Type': 'application/json', ...(init.headers || {}) } });

  async function post(shots: Array<{ prompt: string; aspect: string; duration: number; seed: number }>): Promise<Job[]> {
    const r = await api(`/api/projects/${projectId}/generations`, { method: 'POST', body: JSON.stringify({ shots }) });
    expect(r.status).toBe(202);
    return ((await r.json()) as { jobs: Job[] }).jobs;
  }

  async function get(id: string): Promise<Job> {
    return ((await (await api(`/api/generations/${id}`)).json()) as { job: Job }).job;
  }

  async function poll(id: string, until: (j: Job) => boolean): Promise<Job> {
    let job = await get(id);
    for (let i = 0; i < 1200 && !until(job); i += 1) {
      await sleep(50);
      job = await get(id);
    }
    return job;
  }

  beforeAll(async () => {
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
    // No-cookie requests fall back to the shared default user; a second owner needs /auth/switch.
    const other = await fetch(`${baseUrl}/api/auth/switch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'other-owner@g2.test' }),
    });
    otherCookie = (other.headers.get('set-cookie') || '').split(';')[0];
    const created = await api('/api/projects', {
      method: 'POST',
      body: JSON.stringify({ title: 'G2 gate', aspectRatio: '9:16', targetPlatform: 'tiktok', targetDurationSeconds: 6 }),
    });
    projectId = ((await created.json()) as { project: { id: string } }).project.id;
  }, 60000);

  afterAll(async () => {
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
    (await import('../../server/services/gen/worker.ts')).stopGenerationWorker();
    (await import('../../server/db.ts')).closeDb();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  it('POST 3 shots → all completed', async () => {
    const jobs = await post([1, 2, 3].map((seed) => ({ prompt: `shot ${seed}`, aspect: '9:16', duration: 2, seed })));
    done = await Promise.all(jobs.map((j) => poll(j.id, (x) => TERMINAL.includes(x.status))));
    expect(done.map((j) => j.status)).toEqual(['completed', 'completed', 'completed']);
  }, 90000);

  it('outputs ingested as media_assets with ffprobe metadata', async () => {
    const { assets } = (await (await api(`/api/media?projectId=${projectId}`)).json()) as { assets: Asset[] };
    const got = done.map((j) => assets.find((a) => a.id === j.assetId));
    expect(got.map((a) => a && [a.width * 16 === a.height * 9 && a.width > 0, a.durationSeconds, a.videoCodec])).toEqual(
      done.map(() => [true, 2, 'h264']),
    );
  });

  it('cancel mid-job → cancelled', async () => {
    const [job] = await post([{ prompt: 'long take', aspect: '9:16', duration: 30, seed: 9 }]);
    await poll(job.id, (x) => x.status !== 'queued');
    const c = await api(`/api/generations/${job.id}/cancel`, { method: 'POST' });
    const end = await poll(job.id, (x) => TERMINAL.includes(x.status));
    await sleep(2000);
    const later = await get(job.id);
    expect([c.status, end.status, later.status, later.assetId]).toEqual([200, 'cancelled', 'cancelled', null]);
  }, 90000);

  it('restart recovery → interrupted jobs failed', async () => {
    const [job] = await post([{ prompt: 'restart', aspect: '9:16', duration: 1, seed: 11 }]);
    await poll(job.id, (x) => TERMINAL.includes(x.status));
    const { getDb } = await import('../../server/db.ts');
    getDb().prepare(`UPDATE generation_jobs SET status = 'running' WHERE id = ?`).run(job.id);
    const worker = await import('../../server/services/gen/worker.ts');
    worker.stopGenerationWorker();
    worker.initGenerationWorker();
    expect((await get(job.id)).status).toBe('failed');
  }, 60000);

  it("another owner's job id → 404", async () => {
    const id = done[0].id;
    const r = await api(`/api/generations/${id}`, {}, otherCookie);
    const c = await api(`/api/generations/${id}/cancel`, { method: 'POST' }, otherCookie);
    expect([r.status, c.status]).toEqual([404, 404]);
  });
});
