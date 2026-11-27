import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AthleteEditPlan, AthleteEditShot, TimelineClip, TimelineTrack } from '../../src/types/studio.ts';

const execFileAsync = promisify(execFile);
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'k1-1-gate-'));
process.env.FRAMEFORGE_DATA_DIR = dataDir;

const FPS = 30;
const HANDLE = 0.25;
const TOTAL = 37;
const TRACKS = (['video', 'graphics', 'music'] as const).map((type) => ({ id: `t_${type}`, type })) as unknown as TimelineTrack[];

const plan = (durs: number[], over: Array<Partial<AthleteEditShot>> = []): AthleteEditPlan => ({
  hookText: 'hook',
  hookSeconds: 3,
  shots: durs.map((duration, i) => ({ description: 'd', captionLine: 'line', duration, cameraMove: 'none', transition: 'cut', ...over[i] })),
});

async function assemble(pl: AthleteEditPlan, beats: number[], shotSeconds: number[]): Promise<TimelineClip[]> {
  const { buildFightEditTimeline } = await import('../../server/services/timelineHelpers.ts');
  const args = {
    projectId: 'p',
    tracks: TRACKS,
    plan: pl,
    hookAssetId: 'hook',
    shotAssetIds: pl.shots.map((_, i) => `s${i}`),
    musicAssetId: 'm',
    beats,
    shotSeconds,
  };
  return buildFightEditTimeline(args);
}

// Every shot slot > 0 and ≤ its asset length − handle; video track gap-free and ending at 37 s.
function expectSlotsFit(clips: TimelineClip[], shotSeconds: number[]) {
  const video = clips.filter((c) => c.trackId === 't_video').sort((a, b) => a.startOnTimelineSeconds - b.startOnTimelineSeconds);
  video.forEach((c, i) => {
    expect(c.durationSeconds).toBeGreaterThan(0);
    if (i > 0) {
      const prev = video[i - 1];
      expect(Math.abs(prev.startOnTimelineSeconds + prev.durationSeconds - c.startOnTimelineSeconds)).toBeLessThanOrEqual(1e-6);
    }
  });
  video.slice(1).forEach((c, k) => expect(c.durationSeconds).toBeLessThanOrEqual(shotSeconds[k] - HANDLE + 1e-6));
  const last = video.at(-1)!;
  expect(Math.abs(last.startOnTimelineSeconds + last.durationSeconds - TOTAL)).toBeLessThanOrEqual(1 / FPS);
}

const grid = (step: number, skip: (t: number) => boolean = () => false) =>
  Array.from({ length: Math.floor(TOTAL / step) }, (_, k) => (k + 1) * step).filter((t) => !skip(t));

function gray(file: string, t: number): Buffer {
  return execFileSync('ffmpeg', ['-v', 'error', '-ss', t.toFixed(3), '-i', file, '-frames:v', '1', '-s', '64x36', '-f', 'rawvideo', '-pix_fmt', 'gray', '-']);
}
const mean = (b: Buffer) => b.reduce((a, v) => a + v, 0) / b.length;
function psnr(a: Buffer, b: Buffer): number {
  let sum = 0;
  for (let i = 0; i < a.length; i += 1) sum += (a[i] - b[i]) ** 2;
  const mse = sum / a.length;
  return mse === 0 ? Infinity : 10 * Math.log10((255 * 255) / mse);
}

// One-to-one greedy match within ±30 ms (same scoring as R7).
function score(truth: number[], detected: number[]) {
  const used = new Set<number>();
  let hits = 0;
  for (const t of truth) {
    let best = -1;
    let bestD = 0.03;
    detected.forEach((d, i) => {
      const dd = Math.abs(d - t);
      if (!used.has(i) && dd <= bestD) {
        best = i;
        bestD = dd;
      }
    });
    if (best >= 0) {
      used.add(best);
      hits += 1;
    }
  }
  return { matched: hits / truth.length, extra: (detected.length - hits) / truth.length };
}

describe('K1 convening 1 findings', () => {
  let server: http.Server;
  let baseUrl = '';
  let cookie = '';
  let fightProject = '';
  let renderProject = '';
  const ids: Record<string, string> = {};

  const api = (p: string, init: RequestInit = {}) =>
    fetch(`${baseUrl}${p}`, { ...init, headers: { Cookie: cookie, ...(init.headers || {}) }, signal: AbortSignal.timeout(30_000) });
  const json = (method: string, body: unknown): RequestInit => ({
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  async function upload(projectId: string, name: string, ffArgs: string[], type: string): Promise<string> {
    const file = path.join(dataDir, name);
    execFileSync('ffmpeg', ['-v', 'error', '-y', ...ffArgs, file]);
    const form = new FormData();
    form.append('file', new Blob([fs.readFileSync(file)], { type }), name);
    const up = await api(`/api/projects/${projectId}/media/upload`, { method: 'POST', body: form });
    expect(up.status).toBe(201);
    return ((await up.json()) as { asset: { id: string } }).asset.id;
  }
  const tracksOf = async (projectId: string) =>
    ((await (await api(`/api/projects/${projectId}`)).json()) as { timeline: { tracks: TimelineTrack[] } }).timeline.tracks;

  async function render(clips: Array<Omit<TimelineClip, 'projectId' | 'trackId'>>, name: string): Promise<string> {
    const tracks = await tracksOf(renderProject);
    const vt = tracks.find((t) => t.type === 'video')!.id;
    const full = clips.map((c) => ({ ...c, projectId: renderProject, trackId: vt }));
    expect((await api(`/api/projects/${renderProject}/timeline`, json('PUT', { tracks, clips: full }))).status).toBe(200);
    const started = await api(`/api/projects/${renderProject}/renders`, json('POST', { presetId: 'youtube_hd', burnSubtitles: false }));
    expect(started.status).toBe(202);
    const jobId = ((await started.json()) as { renderJob: { id: string } }).renderJob.id;
    type Job = { status: string; error: string | null; downloadUrl: string | null };
    let job: Job | null = null;
    for (let i = 0; i < 240; i += 1) {
      await new Promise((r) => setTimeout(r, 500));
      job = ((await (await api(`/api/renders/${jobId}`)).json()) as { renderJob: Job }).renderJob;
      if (job.status === 'completed' || job.status === 'failed') break;
    }
    expect(job?.error ?? null).toBeNull();
    const out = path.join(dataDir, `${name}_out.mp4`);
    fs.writeFileSync(out, Buffer.from(await (await fetch(`${baseUrl}${job!.downloadUrl}`)).arrayBuffer()));
    return out;
  }
  const props = (extra: Record<string, unknown> = {}) => ({
    volume: 1, fadeInSeconds: 0, fadeOutSeconds: 0, transition: 'cut', opacity: 1, fitMode: 'cover', ...extra,
  }) as TimelineClip['properties'];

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
    const mk = async (aspectRatio: string, title: string) =>
      ((await (await api('/api/projects', json('POST', { title, aspectRatio, targetPlatform: 'youtube', targetDurationSeconds: TOTAL }))).json()) as {
        project: { id: string };
      }).project.id;
    fightProject = await mk('9:16', 'K1 fight');
    renderProject = await mk('16:9', 'K1 render');

    const v = (d: number) => ['-f', 'lavfi', '-i', `testsrc2=s=160x284:r=30:d=${d}`, '-pix_fmt', 'yuv420p'];
    ids.hook = await upload(fightProject, 'hook.mp4', v(3), 'video/mp4');
    ids.shot = await upload(fightProject, 'shot.mp4', v(6), 'video/mp4');
    ids.music = await upload(fightProject, 'music.wav', ['-f', 'lavfi', '-i', "aevalsrc='sin(2*PI*1000*t)*lt(mod(t,0.5),0.01)':s=44100:d=38"], 'audio/wav');
    ids.music2 = await upload(fightProject, 'music2.wav', ['-f', 'lavfi', '-i', "aevalsrc='sin(2*PI*880*t)*lt(mod(t,0.5),0.01)':s=44100:d=38"], 'audio/wav');

    const w = (name: string, src: string, d = 4) =>
      upload(renderProject, name, ['-f', 'lavfi', '-i', src, '-f', 'lavfi', '-i', `sine=f=440:d=${d}`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest'], 'video/mp4');
    ids.white = await w('white.mp4', 'color=c=white:s=640x360:r=30:d=4');
    ids.texA = await w('texA.mp4', 'testsrc2=s=640x360:r=30:d=4');
    ids.texB = await w('texB.mp4', 'testsrc2=s=640x360:r=30:d=4,vflip,hue=h=120');
    ids.sync = await upload(renderProject, 'sync.mp4', [
      '-f', 'lavfi', '-i', "color=c=black:s=320x180:r=30:d=6,drawbox=x=0:y=0:w=iw:h=ih:color=white:t=fill:enable='between(t,2,2.1)'",
      '-f', 'lavfi', '-i', "aevalsrc='0.8*sin(2*PI*1000*t)*between(t,2,2.1)':s=48000:d=6",
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest',
    ], 'video/mp4');
  }, 120_000);

  afterAll(async () => {
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
    (await import('../../server/services/renderWorker.ts')).stopRenderWorker();
    (await import('../../server/db.ts')).closeDb();
    fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });

  const assembleBody = (pl: AthleteEditPlan, musicAssetId = ids.music) => ({
    plan: pl,
    hookAssetId: ids.hook,
    musicAssetId,
    shotAssetIds: pl.shots.map(() => ids.shot),
  });

  it('G7 assemble on a timeline missing the graphics track → 4xx, server stays up', async () => {
    const tracks = await tracksOf(fightProject);
    expect((await api(`/api/projects/${fightProject}/timeline`, json('PUT', { tracks: tracks.filter((t) => t.type !== 'graphics'), clips: [] }))).status).toBe(200);
    try {
      const res = await api(`/api/projects/${fightProject}/fight-edit/assemble`, json('POST', assembleBody(plan(Array(8).fill(4.25)))));
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(res.status).toBeLessThan(500);
    } finally {
      await api(`/api/projects/${fightProject}/timeline`, json('PUT', { tracks, clips: [] }));
    }
    expect((await api('/api/auth/me')).status).toBe(200);
  }, 60_000);

  it('G7 beat detection failure (music file gone) → 5xx, server stays up', async () => {
    const { getDb } = await import('../../server/db.ts');
    const { resolveSafeStoragePath } = await import('../../server/services/storage.ts');
    const row = getDb().prepare('SELECT storage_object_path FROM media_assets WHERE id = ?').get(ids.music2) as { storage_object_path: string };
    fs.rmSync(resolveSafeStoragePath(row.storage_object_path));
    const res = await api(`/api/projects/${fightProject}/fight-edit/assemble`, json('POST', assembleBody(plan(Array(8).fill(4.25)), ids.music2)));
    expect(res.status).toBeGreaterThanOrEqual(500);
    expect((await api('/api/auth/me')).status).toBe(200);
  }, 60_000);

  it('G1 sparse beats [4, 30] → every slot > 0, ≤ asset − handle, edit ends at 37 s', async () => {
    const shotSeconds = Array(10).fill(5);
    expectSlotsFit(await assemble(plan(Array(10).fill(3.4)), [4, 30], shotSeconds), shotSeconds);
  });

  it('G1 onset gap 12–20 s, no beats, and 8 × 4.25 s plans → slots still fit their assets', async () => {
    const ten = Array(10).fill(5);
    expectSlotsFit(await assemble(plan(Array(10).fill(3.4)), grid(0.5, (t) => t > 12 && t < 20), ten), ten);
    expectSlotsFit(await assemble(plan(Array(10).fill(3.4)), [], ten), ten);
    const eight = Array(8).fill(6);
    expectSlotsFit(await assemble(plan(Array(8).fill(4.25)), grid(0.5), eight), eight);
  });

  it('G1 assemble rejects a plan whose shots do not fill the edit (10 × 10 s, 8 × 1 s) → 400', async () => {
    for (const durs of [Array(10).fill(10), Array(8).fill(1)]) {
      const res = await api(`/api/projects/${fightProject}/fight-edit/assemble`, json('POST', assembleBody(plan(durs))));
      expect(res.status).toBe(400);
    }
  }, 60_000);

  it('G1 assemble rejects shot footage too short for its slot → 400', async () => {
    const res = await api(
      `/api/projects/${fightProject}/fight-edit/assemble`,
      json('POST', { ...assembleBody(plan(Array(8).fill(4.25))), shotAssetIds: Array(8).fill(ids.hook) }),
    );
    expect(res.status).toBe(400);
  }, 60_000);

  it("G4 shot k's transition (into the next shot) renders at the k → k+1 cut", async () => {
    const shotSeconds = Array(10).fill(5);
    const over: Array<Partial<AthleteEditShot>> = [];
    over[3] = { transition: 'flash_black' };
    const clips = await assemble(plan(Array(10).fill(3.4), over), grid(0.5), shotSeconds);
    const byId = (id: string) => clips.find((c) => c.id === id)!;
    expect(byId('shot4').properties.transition).toBe('flash_black');
    expect(byId('shot3').properties.transition).toBe('cut');
  });

  it('G9 camera move is timed from the cut, not from the xfade head', async () => {
    const rw = await import('../../server/services/renderWorker.ts');
    const build = rw.buildVisualColorAndFramingFilters as unknown as (...a: unknown[]) => string[];
    const HEAD = 0.2;
    const zp = build({ cameraMove: 'punch_in', fitMode: 'cover' }, 1920, 1080, FPS, 3, false, undefined, HEAD).find((f) => f.startsWith('zoompan'))!;
    const z = /z='([^']+)'/.exec(zp)![1];
    const fn = new Function('it', 'iff', 'lt', 'gte', 'min', 'max', 'pow', `return ${z.replace(/\bif\(/g, 'iff(')}`);
    const zoom = (it: number) =>
      fn(it, (c: number, a: number, b: number) => (c ? a : b), (a: number, b: number) => +(a < b), (a: number, b: number) => +(a >= b), Math.min, Math.max, Math.pow) as number;
    expect(zoom(HEAD)).toBeLessThanOrEqual(1.001);
    expect(zoom(HEAD + 0.033)).toBeGreaterThan(1.01);
    expect(zoom(HEAD + 0.033)).toBeLessThan(1.14);
    expect(zoom(HEAD + 0.1)).toBeCloseTo(1.15, 3);
  });

  it('G11 Arabic presentation forms render RTL with the Naskh font, no letter-spacing', async () => {
    const { buildMotionTemplateSvg } = await import('../../server/services/motionGraphics.ts');
    const { getMotionTemplate } = await import('../../src/constants/templates.ts');
    const svg = buildMotionTemplateSvg('cinematic_caption', { ...getMotionTemplate('cinematic_caption').defaultParams, title: 'ﻫﻜﺬﺍ' }, 1080, 1920);
    expect(svg).toContain('direction="rtl"');
    expect(svg).toContain('Noto Naskh Arabic');
    expect(svg).not.toMatch(/letter-spacing/);
  });

  it('G12 a long caption never drops words', async () => {
    const { buildMotionTemplateSvg } = await import('../../server/services/motionGraphics.ts');
    const { getMotionTemplate } = await import('../../src/constants/templates.ts');
    const words = Array.from({ length: 60 }, (_, i) => `w${i + 1}`);
    const svg = buildMotionTemplateSvg('cinematic_caption', { ...getMotionTemplate('cinematic_caption').defaultParams, title: words.join(' ') }, 1080, 1920);
    for (const w of words) expect(svg).toMatch(new RegExp(`[ >]${w}[ <]`));
  });

  it('G3 kick on the beat + hi-hat on the off-beat, 120 BPM 20 s → ≥95% beats matched ±30 ms, ≤5% extra', async () => {
    const { detectBeats } = await import('../../server/services/beats.ts');
    const file = path.join(dataDir, 'kickhat_120.wav');
    const p = 0.5;
    const OFF = 0.25;
    execFileSync('ffmpeg', [
      '-v', 'error', '-y', '-f', 'lavfi', '-i',
      `aevalsrc='0.8*sin(2*PI*60*t)*exp(-40*mod(t-${OFF},${p}))*gte(t,${OFF})+0.35*sin(2*PI*7000*t)*lt(mod(t-${OFF + p / 2},${p}),0.03)*gte(t,${OFF + p / 2})':s=44100:d=20`,
      file,
    ]);
    const truth: number[] = [];
    for (let k = 0; OFF + k * p < 20 - 0.01; k += 1) truth.push(OFF + k * p);
    const s = score(truth, await detectBeats(file));
    expect(s.matched).toBeGreaterThanOrEqual(0.95);
    expect(s.extra).toBeLessThanOrEqual(0.05);
  });

  it('G5 flash_black into a clip with no head handle (sourceIn 0, as buildEyeInsert emits) still flashes', async () => {
    const out = await render(
      [
        { id: 'A', assetId: ids.white, label: 'A', startOnTimelineSeconds: 0, sourceInSeconds: 0, sourceOutSeconds: 2, durationSeconds: 2, properties: props() },
        { id: 'B', assetId: ids.white, label: 'B', startOnTimelineSeconds: 2, sourceInSeconds: 0, sourceOutSeconds: 2, durationSeconds: 2, properties: props({ transition: 'flash_black' }) },
      ],
      'g5',
    );
    expect(mean(gray(out, 2.0))).toBeLessThan(60);
  }, 180_000);

  it('G10 zoom_blur is not a plain crossfade: midpoint differs from xfade=fade of the same frames', async () => {
    const out = await render(
      [
        { id: 'A', assetId: ids.texA, label: 'A', startOnTimelineSeconds: 0, sourceInSeconds: 0, sourceOutSeconds: 2, durationSeconds: 2, properties: props() },
        { id: 'B', assetId: ids.texB, label: 'B', startOnTimelineSeconds: 2, sourceInSeconds: 0.5, sourceOutSeconds: 2.5, durationSeconds: 2, properties: props({ transition: 'zoom_blur' }) },
      ],
      'g10_zoom',
    );
    const ref = path.join(dataDir, 'g10_ref.mp4');
    const src = (n: string) => path.join(dataDir, n);
    execFileSync('ffmpeg', [
      '-v', 'error', '-y', '-i', src('texA.mp4'), '-i', src('texB.mp4'), '-filter_complex',
      '[0:v]trim=0:2.2,setpts=PTS-STARTPTS[a];[1:v]trim=0.3:2.5,setpts=PTS-STARTPTS[b];[a][b]xfade=transition=fade:duration=0.4:offset=1.8,format=yuv420p[v]',
      '-map', '[v]', '-c:v', 'libx264', ref,
    ]);
    expect(psnr(gray(out, 2.0), gray(ref, 2.0))).toBeLessThan(30);
  }, 180_000);

  it('G10 speed ramp keeps audio in sync with picture: flash and beep at source 2.0 s land together (≤ 50 ms)', async () => {
    const out = await render(
      [
        {
          id: 'R', assetId: ids.sync, label: 'R', startOnTimelineSeconds: 0, sourceInSeconds: 0.5, sourceOutSeconds: 2.75, durationSeconds: 4,
          properties: props({ speed: 1, speedRamp: { atSeconds: 1, speed: 0.5 } }),
        },
      ],
      'g10_sync',
    );
    const { stdout: v } = await execFileAsync('ffmpeg', ['-v', 'error', '-i', out, '-s', '16x9', '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], {
      encoding: 'buffer', maxBuffer: 1 << 26,
    });
    const frames = v as unknown as Buffer;
    let flash = -1;
    for (let i = 0; i * 144 < frames.length; i += 1) if (mean(frames.subarray(i * 144, (i + 1) * 144)) > 128) { flash = i / FPS; break; }
    const { stdout: a } = await execFileAsync('ffmpeg', ['-v', 'error', '-i', out, '-ac', '1', '-ar', '8000', '-f', 'f32le', '-'], {
      encoding: 'buffer', maxBuffer: 1 << 26,
    });
    const buf = a as unknown as Buffer;
    const x = new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + Math.floor(buf.length / 4) * 4));
    const peak = x.reduce((m, s) => Math.max(m, Math.abs(s)), 0);
    const beep = x.findIndex((s) => Math.abs(s) > 0.3 * peak) / 8000;
    expect(flash).toBeGreaterThan(1.5);
    expect(Math.abs(beep - flash)).toBeLessThanOrEqual(0.05);
  }, 180_000);
});
