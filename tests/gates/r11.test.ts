import { execFile } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CameraMove, TimelineClip, TimelineTrack } from '../../src/types/studio.ts';
import type { FaceTrack } from '../../server/services/faceTrack.ts';

const execFileAsync = promisify(execFile);
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r11-gate-'));
process.env.FRAMEFORGE_DATA_DIR = dataDir;

const FIXTURE = path.resolve('tests/fixtures/face_clip.mp4');
const NO_FACE = path.join(dataDir, 'noface.mp4');
const DUR = 4;
const OUT_W = 1080;
const OUT_H = 1920;
const faceTrack = () => import('../../server/services/faceTrack.ts');

describe('R11 face tracking + face camera moves', () => {
  let server: http.Server;
  let baseUrl = '';
  let cookie = '';
  let projectId = '';
  let fixtureTrack: FaceTrack;
  const outputs: Partial<Record<string, string>> = {};
  const jobErrors: Record<string, string | null> = {};
  const outputTracks: Partial<Record<string, FaceTrack>> = {};

  const api = (p: string, init: RequestInit = {}) =>
    fetch(`${baseUrl}${p}`, { ...init, headers: { Cookie: cookie, ...(init.headers || {}) } });

  const uploaded = new Map<string, string>();
  async function render(name: string, file: string, cameraMove: CameraMove) {
    if (!uploaded.has(file)) {
      const form = new FormData();
      form.append('file', new Blob([fs.readFileSync(file)], { type: 'video/mp4' }), `${name}.mp4`);
      const up = await api(`/api/projects/${projectId}/media/upload`, { method: 'POST', body: form });
      expect(up.status).toBe(201);
      uploaded.set(file, ((await up.json()) as { asset: { id: string } }).asset.id);
    }
    const assetId = uploaded.get(file)!;
    const tracks = ((await (await api(`/api/projects/${projectId}`)).json()) as { timeline: { tracks: TimelineTrack[] } })
      .timeline.tracks;
    const clip = {
      id: `clp_${name}`,
      projectId,
      trackId: tracks.find((t) => t.type === 'video')!.id,
      assetId,
      label: name,
      startOnTimelineSeconds: 0,
      sourceInSeconds: 0,
      sourceOutSeconds: DUR,
      durationSeconds: DUR,
      properties: { volume: 1, fadeInSeconds: 0, fadeOutSeconds: 0, transition: 'cut', opacity: 1, fitMode: 'cover', cameraMove },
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
      body: JSON.stringify({ presetId: 'vertical_social', burnSubtitles: false }),
    });
    expect(started.status).toBe(202);
    const jobId = ((await started.json()) as { renderJob: { id: string } }).renderJob.id;
    type Job = { status: string; error: string | null; downloadUrl: string | null };
    let job: Job | null = null;
    for (let i = 0; i < 240; i += 1) {
      await new Promise((r) => setTimeout(r, 500));
      job = ((await (await api(`/api/renders/${jobId}`)).json()) as { renderJob: Job }).renderJob;
      if (job.status === 'completed' || job.status === 'failed') break;
    }
    jobErrors[name] = job?.status === 'completed' ? null : (job?.error ?? job?.status ?? 'no job');
    if (job?.status === 'completed') {
      const out = path.join(dataDir, `${name}_out.mp4`);
      fs.writeFileSync(out, Buffer.from(await (await fetch(`${baseUrl}${job.downloadUrl}`)).arrayBuffer()));
      outputs[name] = out;
    }
  }

  beforeAll(async () => {
    await execFileAsync('ffmpeg', [
      '-v', 'error', '-y', '-f', 'lavfi', '-i', `testsrc2=s=1280x720:r=30:d=${DUR}`,
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', NO_FACE,
    ]);
    fixtureTrack = await (await faceTrack()).trackFaces(FIXTURE);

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
    const created = await api('/api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'R11 gate', aspectRatio: '9:16', targetPlatform: 'tiktok', targetDurationSeconds: DUR }),
    });
    projectId = ((await created.json()) as { project: { id: string } }).project.id;

    await render('track', FIXTURE, 'track_face');
    await render('punch', FIXTURE, 'punch_in_face');
    await render('noface', NO_FACE, 'track_face');
    // Re-detection on the outputs runs here (MediaPipe on 1080×1920 takes seconds under load).
    const { trackFaces } = await faceTrack();
    for (const name of ['track', 'punch']) if (outputs[name]) outputTracks[name] = await trackFaces(outputs[name]!);
  }, 420_000);

  afterAll(async () => {
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
    (await import('../../server/services/renderWorker.ts')).stopRenderWorker();
    (await import('../../server/db.ts')).closeDb();
    fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });

  it('on tests/fixtures/face_clip.mp4 face detected on ≥ 90% of frames', () => {
    expect(fixtureTrack.frames.length).toBeGreaterThanOrEqual(DUR * 30 - 1);
    const hits = fixtureTrack.frames.filter(Boolean).length;
    expect(hits / fixtureTrack.frames.length).toBeGreaterThanOrEqual(0.9);
  });

  it('smoothed path frame-to-frame jump < 2% of frame width', async () => {
    const path_ = (await faceTrack()).smoothFacePath(fixtureTrack);
    expect(path_.length).toBe(fixtureTrack.frames.length);
    for (let i = 1; i < path_.length; i += 1) expect(Math.abs(path_[i].cx - path_[i - 1].cx)).toBeLessThan(0.02);
  });

  it('track_face render → face re-detected on output has centre within 10% of frame centre on ≥ 90% of frames', async () => {
    expect(jobErrors.track).toBeNull();
    const t = outputTracks.track!;
    expect([t.width, t.height]).toEqual([OUT_W, OUT_H]);
    const centred = t.frames.filter((f) => f && Math.abs(f.cx - 0.5) <= 0.1 && Math.abs(f.cy - 0.5) <= 0.1).length;
    expect(centred / t.frames.length).toBeGreaterThanOrEqual(0.9);
  });

  it('punch_in_face → face bbox ≥ 35% of output width at peak', async () => {
    expect(jobErrors.punch).toBeNull();
    const t = outputTracks.punch!;
    expect(Math.max(0, ...t.frames.map((f) => f?.w ?? 0))).toBeGreaterThanOrEqual(0.35);
  });

  it('source crop width never < 360 px (≤ 3x, no mush)', async () => {
    const { faceCropWindows } = await faceTrack();
    for (const move of ['track_face', 'punch_in_face'] as const) {
      const windows = faceCropWindows(fixtureTrack, move, OUT_W / OUT_H, DUR);
      expect(windows.length).toBe(fixtureTrack.frames.length);
      expect(Math.min(...windows.map((w) => w.w))).toBeGreaterThanOrEqual(360);
    }
  });

  it('clip with no face → falls back to centre push, exit 0', async () => {
    expect(jobErrors.noface).toBeNull();
    expect(fs.existsSync(outputs.noface!)).toBe(true);
    const { faceCropWindows } = await faceTrack();
    const empty: FaceTrack = { width: 1280, height: 720, fps: 30, frames: Array(DUR * 30).fill(null) };
    const windows = faceCropWindows(empty, 'track_face', OUT_W / OUT_H, DUR);
    for (const w of windows) {
      expect(Math.abs(w.x + w.w / 2 - 640)).toBeLessThanOrEqual(1);
      expect(Math.abs(w.y + w.h / 2 - 360)).toBeLessThanOrEqual(1);
    }
    expect(windows.at(-1)!.w).toBeLessThan(windows[0].w);
  });

  it('python or mediapipe missing → error names the missing piece', async () => {
    const { trackFaces } = await faceTrack();
    const prev = process.env.FACE_TRACK_PYTHON;
    try {
      process.env.FACE_TRACK_PYTHON = path.join(dataDir, 'no-such-python.exe');
      await expect(trackFaces(FIXTURE)).rejects.toThrow(/python/i);
      const bare = path.join(dataDir, 'bare-venv');
      await execFileAsync(path.resolve(process.platform === 'win32' ? '.venv/Scripts/python.exe' : '.venv/bin/python'), [
        '-m', 'venv', '--without-pip', bare,
      ]);
      process.env.FACE_TRACK_PYTHON = path.join(bare, process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
      await expect(trackFaces(FIXTURE)).rejects.toThrow(/mediapipe/i);
    } finally {
      if (prev === undefined) delete process.env.FACE_TRACK_PYTHON;
      else process.env.FACE_TRACK_PYTHON = prev;
    }
  }, 60_000);

  it('helper runs as `python -I`', async () => {
    const { cmd, args } = (await faceTrack()).faceTrackCommand(FIXTURE);
    expect(cmd.length).toBeGreaterThan(0);
    expect(args[0]).toBe('-I');
    expect(args[1]).toMatch(/face_track\.py$/);
  });
});
