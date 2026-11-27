import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type { ShotSpec, TimelineClip } from '../../../src/types/studio.ts';
import type { FaceTrack } from '../faceTrack.ts';
import { buildShotPrompt } from './cameraPrompts.ts';
import { checkContinuity, type ContinuityJudge } from './continuity.ts';
import type { GenSpec, GenerationProvider } from './provider.ts';

const execFileAsync = promisify(execFile);
const INSERT_SECONDS = 2;
const ANALYSIS_W = 480;

// Best reference for a macro insert: largest tracked face box × sharpest face (Laplacian variance).
export async function pickInsertSourceFrame(video: string, track: FaceTrack): Promise<number> {
  const w = ANALYSIS_W;
  const h = 2 * Math.round((ANALYSIS_W * track.height) / track.width / 2);
  const { stdout } = await execFileAsync(
    'ffmpeg',
    ['-v', 'error', '-i', video, '-vf', `scale=${w}:${h},format=gray`, '-f', 'rawvideo', '-'],
    { encoding: 'buffer', maxBuffer: 1 << 30 },
  );
  const buf = stdout as unknown as Buffer;
  let best = -1;
  let bestScore = -1;
  track.frames.forEach((f, i) => {
    if (!f || (i + 1) * w * h > buf.length) return;
    const base = i * w * h;
    const x0 = Math.max(1, Math.floor((f.cx - f.w / 2) * w));
    const x1 = Math.min(w - 2, Math.ceil((f.cx + f.w / 2) * w));
    const y0 = Math.max(1, Math.floor((f.cy - f.h / 2) * h));
    const y1 = Math.min(h - 2, Math.ceil((f.cy + f.h / 2) * h));
    let n = 0;
    let sum = 0;
    let sq = 0;
    for (let y = y0; y <= y1; y += 1) {
      for (let x = x0; x <= x1; x += 1) {
        const p = base + y * w + x;
        const lap = 4 * buf[p] - buf[p - 1] - buf[p + 1] - buf[p - w] - buf[p + w];
        n += 1;
        sum += lap;
        sq += lap * lap;
      }
    }
    if (!n) return;
    const score = f.w * f.h * (sq / n - (sum / n) ** 2);
    if (score > bestScore) {
      bestScore = score;
      best = i;
    }
  });
  if (best < 0) throw new Error('No tracked face to build a macro insert from.');
  return best;
}

// Generates a 2 s eye/face macro from the best tracked frame and cuts it into the target clip at `at`.
export async function buildEyeInsert(p: {
  video: string;
  track: FaceTrack;
  clips: TimelineClip[];
  targetClipId: string;
  at: number;
  subject: string;
  provider: GenerationProvider;
  judge: ContinuityJudge;
  ingest: (file: string) => Promise<string>;
  workDir: string;
  seed?: number;
}) {
  const target = p.clips.find((c) => c.id === p.targetClipId);
  if (!target) throw new Error(`Clip ${p.targetClipId} not found.`);
  const offset = p.at - target.startOnTimelineSeconds;
  if (offset <= 0 || offset + INSERT_SECONDS >= target.durationSeconds) {
    throw new Error(`Insert at ${p.at}s does not fit inside clip ${target.id}.`);
  }
  fs.mkdirSync(p.workDir, { recursive: true });

  const sourceFrameIndex = await pickInsertSourceFrame(p.video, p.track);
  const sourceFrame = path.join(p.workDir, `insert_source_${sourceFrameIndex}.png`);
  await execFileAsync('ffmpeg', [
    '-v', 'error', '-y', '-i', p.video, '-vf', `select=eq(n\\,${sourceFrameIndex})`, '-fps_mode', 'passthrough', '-frames:v', '1', sourceFrame,
  ]);

  const face = p.track.frames[sourceFrameIndex]!;
  const seed = p.seed ?? sourceFrameIndex;
  const shot: ShotSpec = {
    subject: p.subject,
    action: face.w >= 0.25 ? 'intense stare, eyes locked on the opponent' : 'breathing hard, focused stare',
    camera: face.w >= 0.25 ? 'eye_macro' : 'face_macro',
    aspect: '9:16',
    duration: INSERT_SECONDS,
    seed,
  };
  const spec: GenSpec = {
    prompt: buildShotPrompt(shot, p.provider.maxPromptChars),
    aspect: shot.aspect,
    duration: shot.duration,
    seed,
    refImage: sourceFrame,
  };
  const { file: insertFile } = await p.provider.submit(spec, path.join(p.workDir, 'gen'));
  const insertAssetId = await p.ingest(insertFile);

  const insertFrame = path.join(p.workDir, 'insert_frame.png');
  await execFileAsync('ffmpeg', ['-v', 'error', '-y', '-ss', String(INSERT_SECONDS / 2), '-i', insertFile, '-frames:v', '1', insertFrame]);
  const continuity = await checkContinuity([sourceFrame, insertFrame], p.judge);

  const speed = target.properties.speed ?? 1;
  const clips = p.clips.flatMap((c): TimelineClip[] =>
    c.id !== target.id
      ? [c]
      : [
          { ...c, durationSeconds: offset, sourceOutSeconds: c.sourceInSeconds + offset * speed },
          {
            ...c,
            id: `${c.id}_insert`,
            assetId: insertAssetId,
            label: `${shot.camera} insert`,
            startOnTimelineSeconds: p.at,
            sourceInSeconds: 0,
            sourceOutSeconds: INSERT_SECONDS,
            durationSeconds: INSERT_SECONDS,
            properties: { volume: 0, fadeInSeconds: 0, fadeOutSeconds: 0, transition: 'flash_black', opacity: 1, fitMode: 'cover' },
          },
          {
            ...c,
            id: `${c.id}_after`,
            startOnTimelineSeconds: p.at + INSERT_SECONDS,
            sourceInSeconds: c.sourceInSeconds + (offset + INSERT_SECONDS) * speed,
            durationSeconds: c.durationSeconds - offset - INSERT_SECONDS,
            properties: { ...c.properties, transition: 'cut' },
          },
        ],
  );

  return { sourceFrameIndex, sourceFrame, shot, spec, insertFile, insertAssetId, continuity, clips };
}
