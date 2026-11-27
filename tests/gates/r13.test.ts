import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TimelineClip } from '../../src/types/studio.ts';
import type { FaceTrack } from '../../server/services/faceTrack.ts';
import type { ContinuityJudge } from '../../server/services/gen/continuity.ts';

const execFileAsync = promisify(execFile);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'r13-gate-'));
const BLUR_VIDEO = path.join(dir, 'blur.mp4'); // every frame blurred except 20 (face) and 25 (no face)
const SHARP_VIDEO = path.join(dir, 'sharp.mp4'); // every frame equally sharp
const FRAMES = 30;
const box = (s: number) => ({ cx: 0.5, cy: 0.5, w: s, h: s });
const track = (size: (i: number) => number | null): FaceTrack => ({
  width: 320,
  height: 568,
  fps: 30,
  frames: Array.from({ length: FRAMES }, (_, i) => (size(i) === null ? null : box(size(i)!))),
});

let fetchCalls = 0;
const realFetch = globalThis.fetch;
const judged: Array<{ frameA: string; frameB: string }> = [];
const judge: ContinuityJudge = {
  modelId: 'r13-test-judge',
  ask: async ({ frameA, frameB }) => {
    judged.push({ frameA, frameB });
    return true;
  },
};

const mainClip = {
  id: 'clp_main',
  projectId: 'prj_r13',
  trackId: 'trk_video',
  assetId: 'ast_main',
  label: 'main',
  startOnTimelineSeconds: 0,
  sourceInSeconds: 0,
  sourceOutSeconds: 6,
  durationSeconds: 6,
  properties: { volume: 1, fadeInSeconds: 0, fadeOutSeconds: 0, transition: 'cut', opacity: 1 },
} as TimelineClip;

type Insert = Awaited<ReturnType<typeof import('../../server/services/gen/insert.ts')['buildEyeInsert']>>;
let result: Insert;

beforeAll(async () => {
  const src = (vf: string, out: string) =>
    execFileAsync('ffmpeg', [
      '-v', 'error', '-y', '-f', 'lavfi', '-i', `testsrc2=s=320x568:r=30:d=1${vf}`,
      '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '10', '-pix_fmt', 'yuv420p', out,
    ]);
  await src(`,gblur=sigma=6:enable='not(eq(n\\,20)+eq(n\\,25))'`, BLUR_VIDEO);
  await src('', SHARP_VIDEO);

  globalThis.fetch = (async () => {
    fetchCalls += 1;
    throw new Error('network blocked in R13 gate');
  }) as typeof fetch;

  const { buildEyeInsert } = await import('../../server/services/gen/insert.ts');
  const { mockProvider } = await import('../../server/services/gen/mock.ts');
  result = await buildEyeInsert({
    video: BLUR_VIDEO,
    track: track((i) => (i === 25 ? null : 0.3)),
    clips: [mainClip],
    targetClipId: 'clp_main',
    at: 2,
    subject: 'MMA fighter in the cage',
    provider: mockProvider,
    judge,
    ingest: async () => 'ast_insert',
    workDir: path.join(dir, 'work'),
    seed: 7,
  });
}, 120_000);

afterAll(() => {
  globalThis.fetch = realFetch;
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

describe('R13 generated eye/face macro inserts', () => {
  it('source frame = the tracked frame with largest face bbox × highest Laplacian variance', async () => {
    const { pickInsertSourceFrame } = await import('../../server/services/gen/insert.ts');
    // Sharpness decides: frame 20 is the only sharp frame with a face (25 is sharp but has none).
    expect(await pickInsertSourceFrame(BLUR_VIDEO, track((i) => (i === 25 ? null : 0.3)))).toBe(20);
    // Box size decides: equal sharpness, frame 10 has the largest face.
    expect(await pickInsertSourceFrame(SHARP_VIDEO, track((i) => (i === 10 ? 0.45 : 0.3)))).toBe(10);
    expect(result.sourceFrameIndex).toBe(20);
  });

  it('ShotSpec uses that frame as refImage, preset eye_macro or face_macro, 2s, 9:16', async () => {
    const { CAMERA_PROMPTS } = await import('../../server/services/gen/cameraPrompts.ts');
    expect(result.spec.refImage).toBe(result.sourceFrame);
    expect(fs.existsSync(result.sourceFrame)).toBe(true);
    expect(['eye_macro', 'face_macro']).toContain(result.shot.camera);
    expect(result.spec.prompt).toContain(CAMERA_PROMPTS[result.shot.camera]);
    expect([result.shot.duration, result.spec.duration, result.shot.aspect, result.spec.aspect]).toEqual([2, 2, '9:16', '9:16']);
    const { stdout } = await execFileAsync('ffprobe', ['-v', 'error', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', result.sourceFrame]);
    expect(stdout.trim()).toBe('320,568');
  });

  it('mock provider → insert placed at the chosen timeline point with a transition', () => {
    expect(fs.existsSync(result.insertFile)).toBe(true);
    const ins = result.clips.find((c) => c.assetId === 'ast_insert')!;
    expect([ins.trackId, ins.startOnTimelineSeconds, ins.durationSeconds]).toEqual(['trk_video', 2, 2]);
    expect(ins.properties.transition).not.toBe('cut');
    const before = result.clips.find((c) => c.assetId === 'ast_main' && c.startOnTimelineSeconds === 0)!;
    const after = result.clips.find((c) => c.assetId === 'ast_main' && c.startOnTimelineSeconds === 4)!;
    expect([before.durationSeconds, before.sourceInSeconds]).toEqual([2, 0]);
    expect([after.durationSeconds, after.sourceInSeconds]).toEqual([2, 4]);
    expect(new Set(result.clips.map((c) => c.id)).size).toBe(result.clips.length);
  });

  it('continuity check called with (source frame, insert)', () => {
    expect(judged.length).toBeGreaterThan(0);
    for (const j of judged) {
      expect(j.frameA).toBe(result.sourceFrame);
      expect(j.frameB).not.toBe(result.sourceFrame);
      expect(fs.existsSync(j.frameB)).toBe(true);
    }
    expect(result.continuity).toHaveLength(1);
  });

  it('no network calls', () => {
    expect(fetchCalls).toBe(0);
  });
});
