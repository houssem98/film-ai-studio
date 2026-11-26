import { execFile } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TimelineClip, TimelineTrack } from '../../src/types/studio.ts';

const execFileAsync = promisify(execFile);
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r4-gate-'));
process.env.FRAMEFORGE_DATA_DIR = dataDir;

const FPS = 30;
const IN = 0.5;
const DUR = 4;
const RAMP = { atSeconds: 1.5, speed: 0.4 };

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

describe('R4 speed ramp', () => {
  let server: http.Server;
  let baseUrl = '';
  let cookie = '';
  let out = '';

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
      body: JSON.stringify({ title: 'R4 gate', aspectRatio: '16:9', targetPlatform: 'youtube', targetDurationSeconds: DUR }),
    });
    const projectId = ((await created.json()) as { project: { id: string } }).project.id;

    const src = path.join(dataDir, 'src.mp4');
    await execFileAsync('ffmpeg', [
      '-y', '-f', 'lavfi', '-i', `testsrc2=s=640x360:r=${FPS}:d=4`,
      '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=4',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', src,
    ]);
    const form = new FormData();
    form.append('file', new Blob([fs.readFileSync(src)], { type: 'video/mp4' }), 'src.mp4');
    const up = await api(`/api/projects/${projectId}/media/upload`, { method: 'POST', body: form });
    expect(up.status).toBe(201);
    const assetId = ((await up.json()) as { asset: { id: string } }).asset.id;

    const ws = await api(`/api/projects/${projectId}`);
    const tracks = ((await ws.json()) as { timeline: { tracks: TimelineTrack[] } }).timeline.tracks;
    const clip = {
      id: 'clp_ramp',
      projectId,
      trackId: tracks.find((t) => t.type === 'video')!.id,
      assetId,
      label: 'ramp',
      startOnTimelineSeconds: 0,
      sourceInSeconds: IN,
      sourceOutSeconds: IN + 2.5,
      durationSeconds: DUR,
      properties: {
        volume: 1,
        fadeInSeconds: 0,
        fadeOutSeconds: 0,
        transition: 'cut',
        opacity: 1,
        fitMode: 'cover',
        colorGrade: 'natural',
        speed: 1,
        speedRamp: RAMP,
      },
    } as TimelineClip;

    const saved = await api(`/api/projects/${projectId}/timeline`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tracks, clips: [clip] }),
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
      if (job.status === 'completed' || job.status === 'failed') break;
    }
    expect(job?.error).toBeNull();
    expect(job?.status).toBe('completed');
    out = path.join(dataDir, 'out.mp4');
    fs.writeFileSync(out, Buffer.from(await (await fetch(`${baseUrl}${job!.downloadUrl}`)).arrayBuffer()));
  }, 120000);

  afterAll(async () => {
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
    (await import('../../server/services/renderWorker.ts')).stopRenderWorker();
    (await import('../../server/db.ts')).closeDb();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  it('pure segment builder: 4s at 1.0, ramp at 1.5s to 0.4 → [in, in+1.5] and [in+1.5, in+2.5]', async () => {
    const { buildSpeedRampSegments } = await import('../../server/services/renderWorker.ts');
    const segments = buildSpeedRampSegments(IN, DUR, 1, RAMP);
    expect(segments.map((s) => [s.sourceStart, s.sourceEnd])).toEqual([
      [IN, IN + 1.5],
      [IN + 1.5, IN + 2.5],
    ]);
  });

  it('render duration == clip duration ±1 frame, footage to the end', async () => {
    const { stdout } = await execFileAsync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', out]);
    expect(Math.abs(Number(stdout.trim()) - DUR)).toBeLessThanOrEqual(1 / FPS);
    // Growth beyond the ledger line: the base canvas pads any timeline to full length, so prove
    // the ramped clip itself still shows footage just before its end.
    const { stdout: canvas } = await execFileAsync(
      'ffmpeg',
      ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=#0B1020:s=64x36', '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'],
      { encoding: 'buffer', maxBuffer: 1 << 20 },
    );
    expect(psnr(await frameRgb(out, DUR - 0.1), canvas as unknown as Buffer)).toBeLessThan(30);
  });

  it('audio and video stream durations within 50 ms', async () => {
    const { stdout } = await execFileAsync('ffprobe', [
      '-v', 'error', '-show_entries', 'stream=codec_type,duration', '-of', 'json', out,
    ]);
    const streams = (JSON.parse(stdout) as { streams: Array<{ codec_type: string; duration: string }> }).streams;
    const dur = (type: string) => Number(streams.find((s) => s.codec_type === type)!.duration);
    expect(Math.abs(dur('audio') - dur('video'))).toBeLessThanOrEqual(0.05);
  });
});
