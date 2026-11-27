import { execFile } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ClipProperties, TimelineClip, TimelineTrack } from '../../src/types/studio.ts';

// Capture the render's ffmpeg argv (passthrough) to count caption overlays in the final graph.
const ffmpegCalls = vi.hoisted(() => [] as string[][]);
vi.mock('node:child_process', async (importOriginal) => {
  const mod = await importOriginal<typeof import('node:child_process')>();
  const spawn = ((cmd: string, args: readonly string[], opts: object) => {
    if (cmd === 'ffmpeg') ffmpegCalls.push([...args]);
    return mod.spawn(cmd, args, opts);
  }) as typeof mod.spawn;
  return { ...mod, spawn, default: { ...mod, spawn } };
});

const execFileAsync = promisify(execFile);
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'r9-gate-'));
process.env.FRAMEFORGE_DATA_DIR = dataDir;

const FPS = 30;
const TOTAL = 37;
const CLIPS = 10;
const CAPTIONS = 8;
const W = 1080;
const H = 1920;
const RENDER_BUDGET_MS = 8 * 60_000;

const base: ClipProperties = { volume: 1, fadeInSeconds: 0, fadeOutSeconds: 0, transition: 'cut', opacity: 1 };

describe('R9 E2E fight-edit render from fixtures', () => {
  let server: http.Server;
  let baseUrl = '';
  let cookie = '';
  let out = '';
  let renderMs = Infinity;
  let integrated = NaN;
  let cutTimes: number[] = [];
  let outBeats: number[] = [];
  let detectBeats: (file: string) => Promise<number[]>;

  const api = (p: string, init: RequestInit = {}) =>
    fetch(`${baseUrl}${p}`, { ...init, headers: { Cookie: cookie, ...(init.headers || {}) } });

  const upload = async (projectId: string, file: string, mime: string) => {
    const form = new FormData();
    form.append('file', new Blob([fs.readFileSync(file)], { type: mime }), path.basename(file));
    const res = await api(`/api/projects/${projectId}/media/upload`, { method: 'POST', body: form });
    expect(res.status).toBe(201);
    return ((await res.json()) as { asset: { id: string } }).asset.id;
  };

  beforeAll(async () => {
    ({ detectBeats } = await import('../../server/services/beats.ts'));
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

    // Synthetic 120 BPM music: 10 ms 1 kHz clicks every 0.5 s over a quiet 220 Hz bed.
    const music = path.join(dataDir, 'music.wav');
    await execFileAsync('ffmpeg', [
      '-v', 'error', '-y', '-f', 'lavfi',
      '-i', `aevalsrc='0.8*if(lt(mod(t,0.5),0.01),sin(2*PI*1000*t),0)+0.05*sin(2*PI*220*t)':s=44100:d=${TOTAL}`,
      music,
    ]);
    // 10 silent testsrc2 clips, hue-rotated so every cut is visible.
    const clipFiles = await Promise.all(
      Array.from({ length: CLIPS }, async (_, i) => {
        const f = path.join(dataDir, `clip${i}.mp4`);
        await execFileAsync('ffmpeg', [
          '-v', 'error', '-y', '-f', 'lavfi', '-i', `testsrc2=s=360x640:r=${FPS}:d=5,hue=h=${i * 36}`,
          '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', f,
        ]);
        return f;
      }),
    );

    const created = await api('/api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'R9 gate', aspectRatio: '9:16', targetPlatform: 'tiktok', targetDurationSeconds: TOTAL }),
    });
    const projectId = ((await created.json()) as { project: { id: string } }).project.id;
    const musicId = await upload(projectId, music, 'audio/wav');
    const clipIds: string[] = [];
    for (const f of clipFiles) clipIds.push(await upload(projectId, f, 'video/mp4'));

    const tracks = ((await (await api(`/api/projects/${projectId}`)).json()) as { timeline: { tracks: TimelineTrack[] } })
      .timeline.tracks;
    const trackId = (type: TimelineTrack['type']) => tracks.find((t) => t.type === type)!.id;

    // Cuts on detected music beats nearest k·3.7 s, snapped to the frame grid.
    const beats = await detectBeats(music);
    const snap = (s: number) => Math.round(s * FPS) / FPS;
    const cuts = [0];
    for (let k = 1; k < CLIPS; k += 1) {
      const target = (k * TOTAL) / CLIPS;
      cuts.push(snap(beats.reduce((a, b) => (Math.abs(b - target) < Math.abs(a - target) ? b : a))));
    }
    cuts.push(TOTAL);

    const clip = (id: string, type: TimelineTrack['type'], start: number, dur: number, extra: Partial<TimelineClip>) =>
      ({
        id,
        projectId,
        trackId: trackId(type),
        assetId: null,
        label: id,
        startOnTimelineSeconds: start,
        sourceInSeconds: 0,
        sourceOutSeconds: dur,
        durationSeconds: dur,
        properties: base,
        ...extra,
      }) as TimelineClip;

    const clips: TimelineClip[] = [
      ...clipIds.map((assetId, i) =>
        clip(`shot${i}`, 'video', cuts[i], cuts[i + 1] - cuts[i], {
          assetId,
          properties: { ...base, fitMode: 'cover', colorGrade: 'mma_cinematic' },
        }),
      ),
      ...Array.from({ length: CAPTIONS }, (_, i) =>
        clip(`cap${i}`, 'graphics', cuts[i + 1] + 0.3, cuts[i + 2] - cuts[i + 1] - 0.6, {
          properties: {
            ...base,
            templateId: 'cinematic_caption',
            templateParams: {
              title: `Line ${i + 1} of the fight`,
              subtitle: '',
              kicker: '',
              accentColor: '#FFFFFF',
              backgroundColor: '#000000',
              textColor: '#FFFFFF',
              fontSize: 44,
              position: 'bottom_center',
              animation: 'fade',
              safeMarginPercent: 8,
            },
          },
        }),
      ),
      clip('music', 'music', 0, TOTAL, { assetId: musicId }),
    ];

    const saved = await api(`/api/projects/${projectId}/timeline`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tracks, clips }),
    });
    expect(saved.status).toBe(200);

    const t0 = Date.now();
    const started = await api(`/api/projects/${projectId}/renders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ presetId: 'vertical_social', burnSubtitles: false }),
    });
    expect(started.status).toBe(202);
    const jobId = ((await started.json()) as { renderJob: { id: string } }).renderJob.id;

    type Job = { status: string; error: string | null; downloadUrl: string | null };
    let job: Job | null = null;
    while (Date.now() - t0 < RENDER_BUDGET_MS) {
      await new Promise((r) => setTimeout(r, 1000));
      job = ((await (await api(`/api/renders/${jobId}`)).json()) as { renderJob: Job }).renderJob;
      if (job.status === 'completed' || job.status === 'failed') break;
    }
    renderMs = Date.now() - t0;
    expect(job?.error ?? null).toBeNull();
    expect(job?.status).toBe('completed');
    out = path.join(dataDir, 'out.mp4');
    fs.writeFileSync(out, Buffer.from(await (await fetch(`${baseUrl}${job!.downloadUrl}`)).arrayBuffer()));

    // Output measurements run here (seconds of decode under a loaded suite); the tests below only assert.
    const { stderr } = await execFileAsync('ffmpeg', ['-hide_banner', '-nostats', '-i', out, '-af', 'ebur128', '-f', 'null', '-']);
    integrated = Number([...stderr.matchAll(/I:\s+(-?[\d.]+) LUFS/g)].at(-1)![1]);
    const fw = 36;
    const fh = 64;
    const { stdout } = await execFileAsync(
      'ffmpeg',
      ['-v', 'error', '-i', out, '-vf', `scale=${fw}:${fh}`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'],
      { encoding: 'buffer', maxBuffer: 1 << 28 },
    );
    const buf = stdout as unknown as Buffer;
    const size = fw * fh * 3;
    const frames = Math.floor(buf.length / size);
    const diff = [0];
    for (let f = 1; f < frames; f += 1) {
      let s = 0;
      for (let j = 0; j < size; j += 1) s += Math.abs(buf[f * size + j] - buf[(f - 1) * size + j]);
      diff.push(s / size);
    }
    const median = [...diff].sort((a, b) => a - b)[Math.floor(diff.length / 2)];
    cutTimes = diff.flatMap((d, f) => (d > Math.max(8, 4 * median) ? [f / FPS] : []));
    outBeats = await detectBeats(out);
  }, RENDER_BUDGET_MS + 60_000);

  afterAll(async () => {
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
    (await import('../../server/services/renderWorker.ts')).stopRenderWorker();
    (await import('../../server/db.ts')).closeDb();
    fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });

  it('1080×1920, 30fps, 37s ±0.1, h264+aac', async () => {
    const { stdout } = await execFileAsync('ffprobe', [
      '-v', 'error', '-show_entries', 'stream=codec_type,codec_name,width,height,r_frame_rate:format=duration', '-of', 'json', out,
    ]);
    const probe = JSON.parse(stdout) as {
      streams: Array<{ codec_type: string; codec_name: string; width?: number; height?: number; r_frame_rate?: string }>;
      format: { duration: string };
    };
    const v = probe.streams.find((s) => s.codec_type === 'video')!;
    const a = probe.streams.find((s) => s.codec_type === 'audio')!;
    expect([v.width, v.height, v.r_frame_rate, v.codec_name, a.codec_name]).toEqual([W, H, '30/1', 'h264', 'aac']);
    expect(Math.abs(Number(probe.format.duration) - TOTAL)).toBeLessThanOrEqual(0.1);
  });

  it('−14 ±1 LUFS', () => {
    expect(Math.abs(integrated + 14)).toBeLessThanOrEqual(1);
  });

  it('every cut within 1 frame of a detected beat', () => {
    expect(cutTimes.length).toBe(CLIPS - 1);
    for (const c of cutTimes) {
      const nearest = Math.min(...outBeats.map((b) => Math.abs(b - c)));
      expect(nearest).toBeLessThanOrEqual(1 / FPS);
    }
  });

  it('≥ 8 caption overlays', () => {
    const render = ffmpegCalls.find((a) => a.includes('-filter_complex'))!;
    const graph = render[render.indexOf('-filter_complex') + 1];
    const pngInputs = render.flatMap((a, i) => (render[i - 1] === '-i' && /gfx_cap\d+\.png$/.test(a) ? [a] : []));
    expect(pngInputs.length).toBeGreaterThanOrEqual(CAPTIONS);
    expect((graph.match(/\[ovp\d+\]overlay=/g) ?? []).length).toBeGreaterThanOrEqual(CAPTIONS);
  });

  it('render wall time < 8 min', () => {
    expect(renderMs).toBeLessThan(RENDER_BUDGET_MS);
  });
});
