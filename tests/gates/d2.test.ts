import { execFile } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { AthleteEditPlan } from '../../src/types/studio.ts';

// The real director route runs; only the Gemini SDK is replaced (no network, no spend).
const director = vi.hoisted(() => ({ calls: 0, json: '' }));
vi.mock('@google/genai', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@google/genai')>();
  class GoogleGenAI {
    models = {
      generateContent: async () => {
        director.calls += 1;
        return { text: director.json };
      },
    };
  }
  return { ...mod, GoogleGenAI };
});

const execFileAsync = promisify(execFile);
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'd2-gate-'));
process.env.FRAMEFORGE_DATA_DIR = dataDir;
process.env.GEMINI_API_KEY = 'd2-gate-mocked-sdk';

const TOTAL = 37;
const moves = ['crash_zoom', 'push_in', 'punch_in', 'shake', 'pull_out', 'dutch', 'push_in', 'whip_pan', 'crash_zoom'];
director.json = JSON.stringify({
  hookText: 'He waited his whole life for this night',
  shots: moves.map((cameraMove, i) => ({
    description: `hero shot ${i + 1}: fighter in the cage`,
    captionLine: `Line ${i + 1} of the fight`,
    duration: 3.5,
    cameraMove,
    transition: i % 2 ? 'flash_black' : 'zoom_blur',
  })),
});

describe('D2 Fight Edit wizard', () => {
  let server: http.Server;
  let baseUrl = '';
  let cookie = '';

  const api = (p: string, init: RequestInit = {}) =>
    fetch(`${baseUrl}${p}`, { ...init, headers: { Cookie: cookie, ...(init.headers || {}) } });
  const post = (p: string, body: unknown) =>
    api(p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const upload = async (projectId: string, file: string, mime: string) => {
    const form = new FormData();
    form.append('file', new Blob([fs.readFileSync(file)], { type: mime }), path.basename(file));
    const res = await api(`/api/projects/${projectId}/media/upload`, { method: 'POST', body: form });
    expect(res.status).toBe(201);
    return ((await res.json()) as { asset: { id: string } }).asset.id;
  };

  beforeAll(async () => {
    const { createApiApp } = await import('../../server/app.ts');
    const { initRenderWorker } = await import('../../server/services/renderWorker.ts');
    const { initGenerationWorker } = await import('../../server/services/gen/worker.ts');
    const app = createApiApp();
    initRenderWorker();
    initGenerationWorker();
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (addr && typeof addr === 'object') baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
    cookie = ((await fetch(`${baseUrl}/api/auth/me`)).headers.get('set-cookie') || '').split(';')[0];
  });

  afterAll(async () => {
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
    (await import('../../server/services/gen/worker.ts')).stopGenerationWorker();
    (await import('../../server/services/renderWorker.ts')).stopRenderWorker();
    (await import('../../server/db.ts')).closeDb();
    fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });

  it('API flow upload photo + hook + music → shot list → generate (mock) → render → download 200', async () => {
    const photo = path.join(dataDir, 'fighter.png');
    const hook = path.join(dataDir, 'hook.mp4');
    const music = path.join(dataDir, 'music.wav');
    await execFileAsync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=540x960:d=1', '-frames:v', '1', photo]);
    await execFileAsync('ffmpeg', [
      '-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=540x960:r=30:d=5,hue=h=200',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', hook,
    ]);
    await execFileAsync('ffmpeg', [
      '-v', 'error', '-y', '-f', 'lavfi',
      '-i', `aevalsrc='0.8*if(lt(mod(t,0.5),0.01),sin(2*PI*1000*t),0)+0.05*sin(2*PI*220*t)':s=44100:d=${TOTAL}`,
      music,
    ]);

    const created = await post('/api/projects', { title: 'D2 gate', aspectRatio: '9:16', targetPlatform: 'tiktok', targetDurationSeconds: TOTAL });
    const projectId = ((await created.json()) as { project: { id: string } }).project.id;
    const photoAssetId = await upload(projectId, photo, 'image/png');
    const hookAssetId = await upload(projectId, hook, 'video/mp4');
    const musicAssetId = await upload(projectId, music, 'audio/wav');

    // shot list (director)
    const planned = await post(`/api/projects/${projectId}/fight-edit/plan`, { fighterName: 'Diomande', brief: 'title fight walkout', language: 'en' });
    expect(planned.status).toBe(200);
    const plan = ((await planned.json()) as { plan: AthleteEditPlan }).plan;
    expect(director.calls).toBe(1);
    expect(plan.shots.length).toBeGreaterThanOrEqual(8);

    // generate (mock provider, photo as character reference)
    const { fightShotSpecs } = await import('../../src/utils/fightEdit.ts');
    const gen = await post(`/api/projects/${projectId}/character-shots`, {
      character: { wardrobe: 'black fight shorts, taped hands', refImageAssetId: photoAssetId },
      shots: fightShotSpecs(plan, 'Diomande, MMA fighter'),
    });
    expect(gen.status).toBe(202);
    const shotAssetIds: string[] = [];
    for (const { id } of ((await gen.json()) as { jobs: Array<{ id: string }> }).jobs) {
      type Job = { status: string; assetId: string | null; error: string | null };
      let job: Job | null = null;
      for (let i = 0; i < 240 && job?.status !== 'completed' && job?.status !== 'failed'; i += 1) {
        await new Promise((r) => setTimeout(r, 250));
        job = ((await (await api(`/api/generations/${id}`)).json()) as { job: Job }).job;
      }
      expect(job?.status).toBe('completed');
      shotAssetIds.push(job!.assetId!);
    }

    // assemble + render + download
    const assembled = await post(`/api/projects/${projectId}/fight-edit/assemble`, { plan, hookAssetId, musicAssetId, shotAssetIds });
    expect(assembled.status).toBe(200);
    const started = await post(`/api/projects/${projectId}/renders`, { presetId: 'vertical_social', burnSubtitles: false });
    expect(started.status).toBe(202);
    const jobId = ((await started.json()) as { renderJob: { id: string } }).renderJob.id;
    type RJob = { status: string; error: string | null; downloadUrl: string | null };
    let job: RJob | null = null;
    const t0 = Date.now();
    while (Date.now() - t0 < 8 * 60_000) {
      await new Promise((r) => setTimeout(r, 1000));
      job = ((await (await api(`/api/renders/${jobId}`)).json()) as { renderJob: RJob }).renderJob;
      if (job.status === 'completed' || job.status === 'failed') break;
    }
    expect(job?.error ?? null).toBeNull();
    const download = await fetch(`${baseUrl}${job!.downloadUrl}`);
    expect(download.status).toBe(200);
    expect((await download.arrayBuffer()).byteLength).toBeGreaterThan(100_000);
  }, 9 * 60_000);

  it('golden path exercised in a real browser, screenshot path in journal', () => {
    const journal = fs.readFileSync('docs/CINEMA_JOURNAL.md', 'utf8');
    const d2 = journal.split('\n## ').filter((e) => / · D2\b/.test(e.split('\n')[0]));
    const shots = d2.flatMap((e) => [...e.matchAll(/browser screenshot: (\S+\.png)/g)].map((m) => m[1]));
    expect(shots.length).toBeGreaterThan(0);
    expect(fs.existsSync(shots.at(-1)!)).toBe(true);
  });
});
