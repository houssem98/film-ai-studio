import { execFile } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { TimelineClip, TimelineTrack } from '../../src/types/studio.ts';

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
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'd1-gate-'));
process.env.FRAMEFORGE_DATA_DIR = dataDir;

const FPS = 30;
const TOTAL = 37;
const W = 1080;
const H = 1920;
const RENDER_BUDGET_MS = 8 * 60_000;
const moves = ['crash_zoom', 'push_in', 'punch_in', 'shake', 'pull_out', 'dutch', 'push_in', 'whip_pan', 'crash_zoom'];
const transitions = ['flash_black', 'zoom_blur', 'cut', 'whip', 'flash_black', 'zoom_blur', 'cut', 'whip', 'flash_black'];
const directorJson = {
  hookText: 'He waited his whole life for this night',
  shots: moves.map((cameraMove, i) => ({
    description: `hero shot ${i + 1}: fighter in the cage, dramatic light`,
    captionLine: `Line ${i + 1} of the fight`,
    duration: 3 + (i % 3) * 0.5,
    cameraMove,
    transition: transitions[i],
  })),
};

describe('D1 brief → shot list → timeline auto-assembly', () => {
  let server: http.Server;
  let baseUrl = '';
  let cookie = '';
  let out = '';
  let renderMs = Infinity;
  let clips: TimelineClip[] = [];
  let beats: number[] = [];
  let hookAssetId = '';

  const api = (p: string, init: RequestInit = {}) =>
    fetch(`${baseUrl}${p}`, { ...init, headers: { Cookie: cookie, ...(init.headers || {}) } });
  const json = (body: unknown): RequestInit => ({
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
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
    const { detectBeats } = await import('../../server/services/beats.ts');
    const { planAthleteEdit } = await import('../../server/services/gemini.ts');
    const { buildFightEditTimeline } = await import('../../server/services/timelineHelpers.ts');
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

    // Mocked director (no network): the brief becomes a shot list.
    const client = {
      models: { generateContent: async () => ({ text: JSON.stringify(directorJson) }) },
    } as unknown as Parameters<typeof planAthleteEdit>[1];
    const plan = await planAthleteEdit({ fighterName: 'Diomande', brief: 'title fight walkout', language: 'en' }, client);

    const music = path.join(dataDir, 'music.wav');
    await execFileAsync('ffmpeg', [
      '-v', 'error', '-y', '-f', 'lavfi',
      '-i', `aevalsrc='0.8*if(lt(mod(t,0.5),0.01),sin(2*PI*1000*t),0)+0.05*sin(2*PI*220*t)':s=44100:d=${TOTAL}`,
      music,
    ]);
    const hook = path.join(dataDir, 'hook.mp4');
    await execFileAsync('ffmpeg', [
      '-v', 'error', '-y', '-f', 'lavfi', '-i', `testsrc2=s=540x960:r=${FPS}:d=5,hue=h=200`,
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', hook,
    ]);

    const created = await api('/api/projects', json({ title: 'D1 gate', aspectRatio: '9:16', targetPlatform: 'tiktok', targetDurationSeconds: TOTAL }));
    const projectId = ((await created.json()) as { project: { id: string } }).project.id;
    hookAssetId = await upload(projectId, hook, 'video/mp4');
    const musicAssetId = await upload(projectId, music, 'audio/wav');
    beats = await detectBeats(music);

    // Mock provider renders every shot (0.5 s spare for beat snapping and transition handles).
    const gen = await api(
      `/api/projects/${projectId}/generations`,
      json({ shots: plan.shots.map((s, i) => ({ prompt: s.description, aspect: '9:16', duration: Math.ceil(s.duration + 1), seed: i + 1 })) }),
    );
    expect(gen.status).toBe(202);
    const jobIds = ((await gen.json()) as { jobs: Array<{ id: string }> }).jobs.map((j) => j.id);
    const shotAssetIds: string[] = [];
    for (const id of jobIds) {
      type Job = { status: string; assetId: string | null; error: string | null };
      let job: Job | null = null;
      for (let i = 0; i < 240 && job?.status !== 'completed' && job?.status !== 'failed'; i += 1) {
        await new Promise((r) => setTimeout(r, 250));
        job = ((await (await api(`/api/generations/${id}`)).json()) as { job: Job }).job;
      }
      expect(job?.error ?? null).toBeNull();
      shotAssetIds.push(job!.assetId!);
    }

    const tracks = ((await (await api(`/api/projects/${projectId}`)).json()) as { timeline: { tracks: TimelineTrack[] } })
      .timeline.tracks;
    clips = buildFightEditTimeline({ projectId, tracks, plan, hookAssetId, shotAssetIds, musicAssetId, beats });
    const saved = await api(`/api/projects/${projectId}/timeline`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tracks, clips }),
    });
    expect(saved.status).toBe(200);

    const t0 = Date.now();
    const started = await api(`/api/projects/${projectId}/renders`, json({ presetId: 'vertical_social', burnSubtitles: false }));
    expect(started.status).toBe(202);
    const jobId = ((await started.json()) as { renderJob: { id: string } }).renderJob.id;
    type RJob = { status: string; error: string | null; downloadUrl: string | null };
    let job: RJob | null = null;
    while (Date.now() - t0 < RENDER_BUDGET_MS) {
      await new Promise((r) => setTimeout(r, 1000));
      job = ((await (await api(`/api/renders/${jobId}`)).json()) as { renderJob: RJob }).renderJob;
      if (job.status === 'completed' || job.status === 'failed') break;
    }
    renderMs = Date.now() - t0;
    expect(job?.error ?? null).toBeNull();
    expect(job?.status).toBe('completed');
    out = path.join(dataDir, 'out.mp4');
    fs.writeFileSync(out, Buffer.from(await (await fetch(`${baseUrl}${job!.downloadUrl}`)).arrayBuffer()));
  }, RENDER_BUDGET_MS + 120_000);

  afterAll(async () => {
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
    (await import('../../server/services/gen/worker.ts')).stopGenerationWorker();
    (await import('../../server/services/renderWorker.ts')).stopRenderWorker();
    (await import('../../server/db.ts')).closeDb();
    fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });

  it('mocked director + mock provider → render passes every R9 ffprobe assert', async () => {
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

    const { stderr } = await execFileAsync('ffmpeg', ['-hide_banner', '-nostats', '-i', out, '-af', 'ebur128', '-f', 'null', '-']);
    const integrated = Number([...stderr.matchAll(/I:\s+(-?[\d.]+) LUFS/g)].at(-1)![1]);
    expect(Math.abs(integrated + 14)).toBeLessThanOrEqual(1);

    const render = ffmpegCalls.find((c) => c.includes('-filter_complex'))!;
    const captions = render.filter((a, i) => render[i - 1] === '-i' && /gfx_cap\d+\.png$/.test(a));
    expect(captions.length).toBeGreaterThanOrEqual(8);
    expect(renderMs).toBeLessThan(RENDER_BUDGET_MS);
  }, 60_000);

  it('(grown) caption overlays render the cinematic_caption template, not the opening_title fallback', async () => {
    const { getMotionTemplate, FIGHT_EDIT_TEMPLATE } = await import('../../src/constants/templates.ts');
    expect(getMotionTemplate(FIGHT_EDIT_TEMPLATE.captionTemplate).id).toBe('cinematic_caption');
    expect(getMotionTemplate('watermark').id).toBe('watermark');
    const captions = clips.filter((c) => /^cap\d+$/.test(c.id));
    for (const c of captions) expect(c.properties.templateId).toBe('cinematic_caption');
  });

  it('hook clip at 0s', () => {
    const hookClip = clips.find((c) => c.assetId === hookAssetId)!;
    expect(hookClip.startOnTimelineSeconds).toBe(0);
    const firstVideo = [...clips].filter((c) => c.trackId === hookClip.trackId).sort((a, b) => a.startOnTimelineSeconds - b.startOnTimelineSeconds)[0];
    expect(firstVideo.id).toBe(hookClip.id);
  });

  it('captions start on beat-snapped shot starts', () => {
    const hookClip = clips.find((c) => c.assetId === hookAssetId)!;
    const shotStarts = clips
      .filter((c) => c.trackId === hookClip.trackId && c.id !== hookClip.id)
      .map((c) => c.startOnTimelineSeconds);
    const captions = clips.filter((c) => /^cap\d+$/.test(c.id));
    expect(captions.length).toBeGreaterThanOrEqual(8);
    for (const c of captions) {
      expect(shotStarts.some((s) => Math.abs(s - c.startOnTimelineSeconds) < 1e-6)).toBe(true);
      expect(Math.min(...beats.map((b) => Math.abs(b - c.startOnTimelineSeconds)))).toBeLessThanOrEqual(1 / FPS);
    }
  });
});
