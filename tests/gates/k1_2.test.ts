import type { ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import util from 'node:util';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { TimelineClip, TimelineTrack } from '../../src/types/studio.ts';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'k1-2-gate-'));
process.env.FRAMEFORGE_DATA_DIR = dataDir;

// Observe the worker's child processes: loudness passes and the face-track sidecar go through
// promisified execFile, the final encode through spawn.
const hooks: { onLoudness?: () => void; onPython?: (child: ChildProcess) => void } = {};
const spawned: string[][] = [];
vi.mock('node:child_process', async (orig) => {
  const cp = (await orig()) as typeof import('node:child_process');
  const realP = util.promisify(cp.execFile);
  const execFile = ((...a: unknown[]) => (cp.execFile as (...x: unknown[]) => unknown)(...a)) as unknown as typeof cp.execFile;
  (execFile as unknown as Record<symbol, unknown>)[util.promisify.custom] = (file: string, args: string[], opts: object) => {
    if (file === 'ffmpeg' && args.join(' ').includes('print_format=json') && hooks.onLoudness) {
      const f = hooks.onLoudness;
      hooks.onLoudness = undefined;
      f();
    }
    if (args[0] === '-I' && hooks.onPython) {
      // Stand-in for a slow MediaPipe run: a real child that would live 30 s.
      const p = realP(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'], opts);
      hooks.onPython((p as unknown as { child: ChildProcess }).child);
      return p;
    }
    return realP(file, args, opts);
  };
  const spawn = ((file: string, args: string[], opts: object) => {
    if (file === 'ffmpeg' && args.includes('-filter_complex')) spawned.push(args);
    return cp.spawn(file, args, opts);
  }) as unknown as typeof cp.spawn;
  return { ...cp, default: { ...cp, execFile, spawn }, execFile, spawn };
});

describe('K1 convening 1 findings — render cancel + caption fade', () => {
  let server: http.Server;
  let baseUrl = '';
  let cookie = '';

  const api = (p: string, init: RequestInit = {}) =>
    fetch(`${baseUrl}${p}`, { ...init, headers: { Cookie: cookie, ...(init.headers || {}) } });
  const json = (method: string, body: unknown): RequestInit => ({
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  async function project(title: string): Promise<{ id: string; tracks: TimelineTrack[] }> {
    const id = ((await (await api('/api/projects', json('POST', { title, aspectRatio: '16:9', targetPlatform: 'youtube', targetDurationSeconds: 6 }))).json()) as {
      project: { id: string };
    }).project.id;
    const tracks = ((await (await api(`/api/projects/${id}`)).json()) as { timeline: { tracks: TimelineTrack[] } }).timeline.tracks;
    return { id, tracks };
  }
  async function upload(projectId: string, name: string): Promise<string> {
    const { execFileSync } = await vi.importActual<typeof import('node:child_process')>('node:child_process');
    const file = path.join(dataDir, name);
    execFileSync('ffmpeg', [
      '-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=30:d=6', '-f', 'lavfi', '-i', 'sine=f=440:d=6',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', file,
    ]);
    const form = new FormData();
    form.append('file', new Blob([fs.readFileSync(file)], { type: 'video/mp4' }), name);
    const up = await api(`/api/projects/${projectId}/media/upload`, { method: 'POST', body: form });
    expect(up.status).toBe(201);
    return ((await up.json()) as { asset: { id: string } }).asset.id;
  }
  async function startRender(p: { id: string; tracks: TimelineTrack[] }, clips: TimelineClip[]): Promise<string> {
    expect((await api(`/api/projects/${p.id}/timeline`, json('PUT', { tracks: p.tracks, clips }))).status).toBe(200);
    const started = await api(`/api/projects/${p.id}/renders`, json('POST', { presetId: 'youtube_hd', burnSubtitles: false }));
    expect(started.status).toBe(202);
    return ((await started.json()) as { renderJob: { id: string } }).renderJob.id;
  }
  const status = async (jobId: string) => ((await (await api(`/api/renders/${jobId}`)).json()) as { renderJob: { status: string } }).renderJob.status;
  const until = async (ok: () => boolean | Promise<boolean>, ms: number) => {
    for (const t0 = Date.now(); Date.now() - t0 < ms; ) {
      if (await ok()) return;
      await new Promise((r) => setTimeout(r, 100));
    }
  };
  const videoClip = (p: { id: string; tracks: TimelineTrack[] }, assetId: string, extra: Record<string, unknown> = {}) =>
    ({
      id: 'c1', projectId: p.id, trackId: p.tracks.find((t) => t.type === 'video')!.id, assetId, label: 'c',
      startOnTimelineSeconds: 0, sourceInSeconds: 0, sourceOutSeconds: 6, durationSeconds: 6,
      properties: { volume: 1, fadeInSeconds: 0, fadeOutSeconds: 0, transition: 'cut', opacity: 1, fitMode: 'cover', ...extra },
    }) as TimelineClip;

  beforeAll(async () => {
    const { createApiApp } = await import('../../server/app.ts');
    const { initRenderWorker } = await import('../../server/services/renderWorker.ts');
    const app = createApiApp();
    initRenderWorker();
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
    (await import('../../server/services/renderWorker.ts')).stopRenderWorker();
    (await import('../../server/db.ts')).closeDb();
    fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });

  it('G6 cancel during loudness analysis → no encode spawned, status cancelled', async () => {
    const { cancelRenderJob } = await import('../../server/services/renderWorker.ts');
    const p = await project('K1 G6 loudness');
    const assetId = await upload(p.id, 'loud.mp4');
    const { getDb } = await import('../../server/db.ts');
    let cancelled = false;
    // The worker can reach loudness before the POST returns, so take the job id from the DB.
    hooks.onLoudness = () => {
      const row = getDb().prepare('SELECT id FROM render_jobs WHERE project_id = ? ORDER BY created_at DESC LIMIT 1').get(p.id) as { id: string };
      cancelled = cancelRenderJob(row.id);
    };
    const before = spawned.length;
    const jobId = await startRender(p, [videoClip(p, assetId)]);
    await until(async () => cancelled && (await status(jobId)) === 'cancelled', 20_000);
    await new Promise((r) => setTimeout(r, 3000));
    expect(cancelled).toBe(true);
    expect(spawned.length - before).toBe(0);
    expect(await status(jobId)).toBe('cancelled');
  }, 60_000);

  it('G6 cancel during face tracking → python child killed, status cancelled', async () => {
    const { cancelRenderJob } = await import('../../server/services/renderWorker.ts');
    const p = await project('K1 G6 face');
    const assetId = await upload(p.id, 'face.mp4');
    let child: ChildProcess | undefined;
    hooks.onPython = (c) => {
      child = c;
      hooks.onPython = undefined;
    };
    const jobId = await startRender(p, [videoClip(p, assetId, { cameraMove: 'track_face' })]);
    await until(() => Boolean(child), 20_000);
    expect(child).toBeDefined();
    await new Promise((r) => setTimeout(r, 300));
    expect(cancelRenderJob(jobId)).toBe(true);
    await until(() => child!.exitCode !== null || child!.signalCode !== null, 5000);
    expect(child!.exitCode !== null || child!.signalCode !== null).toBe(true);
    await new Promise((r) => setTimeout(r, 1000));
    expect(await status(jobId)).toBe('cancelled');
  }, 60_000);

  it('G12 caption overlays fade in and out over 0.3 s', async () => {
    const { getMotionTemplate } = await import('../../src/constants/templates.ts');
    const p = await project('K1 G12 fade');
    const before = spawned.length;
    const caption = {
      id: 'cap', projectId: p.id, trackId: p.tracks.find((t) => t.type === 'graphics')!.id, assetId: null, label: 'cap',
      startOnTimelineSeconds: 0.5, sourceInSeconds: 0, sourceOutSeconds: 3, durationSeconds: 3,
      properties: {
        volume: 0, fadeInSeconds: 0, fadeOutSeconds: 0, transition: 'cut', opacity: 1, templateId: 'cinematic_caption',
        templateParams: { ...getMotionTemplate('cinematic_caption').defaultParams, title: 'fade check' },
      },
    } as TimelineClip;
    const jobId = await startRender(p, [caption]);
    await until(async () => ['completed', 'failed'].includes(await status(jobId)), 60_000);
    const graph = spawned.slice(before).map((a) => a[a.indexOf('-filter_complex') + 1]).join(';');
    expect(graph).toContain('fade=t=in:st=0:d=0.30:alpha=1');
    expect(graph).toContain('fade=t=out:st=2.70:d=0.30:alpha=1');
  }, 90_000);
});
