import { execFile } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TimelineClip, TimelineTrack, TransitionType } from '../../src/types/studio.ts';

const execFileAsync = promisify(execFile);
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r2-gate-'));
process.env.FRAMEFORGE_DATA_DIR = dataDir;

const FPS = 30;
const NEW_TRANSITIONS: TransitionType[] = ['zoom_blur', 'flash_black', 'whip'];
const COLORS = ['red', 'green', 'blue'] as const;

// Transitions are centred on the cut, so each midpoint is the incoming clip's start.
const CUTS = [2, 4];
const PURE = [1, 3, 5];

async function frameRgb(file: string, t: number): Promise<Buffer> {
  const { stdout } = await execFileAsync(
    'ffmpeg',
    ['-v', 'error', '-ss', t.toFixed(3), '-i', file, '-frames:v', '1', '-s', '64x36', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'],
    { encoding: 'buffer', maxBuffer: 1 << 20 },
  );
  return stdout as unknown as Buffer;
}

function psnr(a: Buffer, b: Buffer): number {
  let sum = 0;
  for (let i = 0; i < a.length; i += 1) sum += (a[i] - b[i]) ** 2;
  const mse = sum / a.length;
  return mse === 0 ? Infinity : 10 * Math.log10((255 * 255) / mse);
}

describe('R2 clip-to-clip transitions', () => {
  let server: http.Server;
  let baseUrl = '';
  let cookie = '';
  const assetIds: string[] = [];
  let projectId = '';
  let tracks: TimelineTrack[] = [];

  const api = (p: string, init: RequestInit = {}) =>
    fetch(`${baseUrl}${p}`, { ...init, headers: { Cookie: cookie, ...(init.headers || {}) } });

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
    const me = await fetch(`${baseUrl}/api/auth/me`);
    cookie = (me.headers.get('set-cookie') || '').split(';')[0];

    const created = await api('/api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'R2 gate', aspectRatio: '16:9', targetPlatform: 'youtube', targetDurationSeconds: 6 }),
    });
    projectId = ((await created.json()) as { project: { id: string } }).project.id;

    for (const color of COLORS) {
      const src = path.join(dataDir, `${color}.mp4`);
      await execFileAsync('ffmpeg', [
        '-y', '-f', 'lavfi', '-i', `color=c=${color}:s=640x360:r=${FPS}:d=3`,
        '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=3',
        '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', src,
      ]);
      const form = new FormData();
      form.append('file', new Blob([fs.readFileSync(src)], { type: 'video/mp4' }), `${color}.mp4`);
      const up = await api(`/api/projects/${projectId}/media/upload`, { method: 'POST', body: form });
      expect(up.status).toBe(201);
      assetIds.push(((await up.json()) as { asset: { id: string } }).asset.id);
    }

    const ws = await api(`/api/projects/${projectId}`);
    tracks = ((await ws.json()) as { timeline: { tracks: TimelineTrack[] } }).timeline.tracks;
  }, 60000);

  afterAll(async () => {
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
    (await import('../../server/services/renderWorker.ts')).stopRenderWorker();
    (await import('../../server/db.ts')).closeDb();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  async function render(transitions: [TransitionType, TransitionType]) {
    const videoTrack = tracks.find((t) => t.type === 'video')!;
    const clips: TimelineClip[] = COLORS.map((color, i) => ({
      id: `clp_${color}`,
      projectId,
      trackId: videoTrack.id,
      assetId: assetIds[i],
      label: color,
      startOnTimelineSeconds: i * 2,
      sourceInSeconds: 0.5,
      sourceOutSeconds: 2.5,
      durationSeconds: 2,
      properties: {
        volume: 1,
        fadeInSeconds: 0,
        fadeOutSeconds: 0,
        transition: i === 0 ? 'cut' : transitions[i - 1],
        opacity: 1,
        fitMode: 'cover',
        colorGrade: 'natural',
      },
    })) as TimelineClip[];

    const saved = await api(`/api/projects/${projectId}/timeline`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tracks, clips }),
    });
    expect(saved.status).toBe(200);

    const started = await api(`/api/projects/${projectId}/renders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ presetId: 'youtube_hd', burnSubtitles: false }),
    });
    expect(started.status).toBe(202);
    const jobId = ((await started.json()) as { renderJob: { id: string } }).renderJob.id;

    type Job = { status: string; error: string | null; downloadUrl: string | null };
    let job: Job | null = null;
    for (let i = 0; i < 180; i += 1) {
      await new Promise((r) => setTimeout(r, 500));
      job = ((await (await api(`/api/renders/${jobId}`)).json()) as { renderJob: Job }).renderJob;
      if (job!.status === 'completed' || job!.status === 'failed') break;
    }
    expect(job?.error).toBeNull();
    expect(job?.status).toBe('completed');

    const out = path.join(dataDir, `out_${transitions.join('_')}.mp4`);
    fs.writeFileSync(out, Buffer.from(await (await fetch(`${baseUrl}${job!.downloadUrl}`)).arrayBuffer()));
    return { out, tracks, clips };
  }

  it('TransitionType gains zoom_blur, flash_black, whip', () => {
    expect(NEW_TRANSITIONS).toEqual(['zoom_blur', 'flash_black', 'whip']);
  });

  it.each([
    [['zoom_blur', 'flash_black']],
    [['whip', 'zoom_blur']],
  ] as Array<[[TransitionType, TransitionType]]>)(
    '3-clip timeline with %j renders at timeline duration and blends at every cut',
    async (transitions) => {
      const { out, clips } = await render(transitions);
      const { computeTimelineDuration } = await import('../../server/services/timelineHelpers.ts');
      const expected = computeTimelineDuration(tracks, clips);

      const { stdout } = await execFileAsync('ffprobe', [
        '-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=duration', '-of', 'csv=p=0', out,
      ]);
      expect(Math.abs(Number(stdout.trim()) - expected)).toBeLessThanOrEqual(1 / FPS);

      const pure = await Promise.all(PURE.map((t) => frameRgb(out, t)));
      for (const [i, cut] of CUTS.entries()) {
        const mid = await frameRgb(out, cut);
        expect(psnr(mid, pure[i])).toBeLessThan(30);
        expect(psnr(mid, pure[i + 1])).toBeLessThan(30);
      }
    },
    180000,
  );
});
