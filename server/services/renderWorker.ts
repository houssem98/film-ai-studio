import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';
import { COLOR_GRADE_PRESETS, getMotionTemplate } from '../../src/constants/templates.ts';
import type {
  CameraMove,
  ClipProperties,
  ExportSettings,
  MediaAsset,
  RenderJob,
  RenderJobStatus,
  SpeedRamp,
  TimelineClip,
  TimelineTrack,
  TransitionType,
  VerificationReport,
} from '../../src/types/studio.ts';
import { config } from '../config.ts';
import { getDb, newId, recordUsageEvent } from '../db.ts';
import { logEvent } from '../logger.ts';
import { faceMoveFilters, trackFaces, type FaceMove, type FaceTrack } from './faceTrack.ts';
import { probeRenderVerification } from './ffprobe.ts';
import { rasterizeMotionGraphicPng } from './motionGraphics.ts';
import {
  buildObjectPath,
  computeFileSha256,
  createSignedAssetToken,
  resolveSafeStoragePath,
} from './storage.ts';
import { computeTimelineDuration } from './timelineHelpers.ts';

interface RenderJobRow {
  id: string;
  project_id: string;
  owner_id: string;
  timeline_version: number;
  status: RenderJobStatus;
  progress: number;
  stage_message: string;
  export_settings_json: string;
  output_asset_id: string | null;
  verification_report_json: string | null;
  error: string | null;
  retry_count: number;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
}

// Transitions rendered with FFmpeg xfade; the window is centred on the cut and eats source handles.
const XFADE: Partial<Record<TransitionType, { name: string; duration: number }>> = {
  zoom_blur: { name: 'fade', duration: 0.4 },
  // xfade's fadeblack never gets below ~30% luma; both sides fade to black at the cut instead (see flashIn/flashOut).
  flash_black: { name: 'fade', duration: 0.4 },
  whip: { name: 'slideleft', duration: 0.3 },
};

const clipSpeed = (clip: TimelineClip) => Math.min(2.0, Math.max(0.25, clip.properties?.speed ?? 1));

const execFileAsync = promisify(execFile);
const activeProcesses = new Map<string, ChildProcess>();
const jobAborts = new Map<string, AbortController>(); // kills execFile children (loudness passes, face sidecar)
const cancelledJobs = new Set<string>();
let activeCount = 0;
let workerTimer: NodeJS.Timeout | null = null;

export function mapRenderJobRow(row: RenderJobRow, projectTitle?: string): RenderJob {
  let downloadUrl: string | null = null;
  if (row.status === 'completed' && row.output_asset_id) {
    const token = createSignedAssetToken(row.output_asset_id, row.owner_id, 'download', 7200);
    downloadUrl = `/api/exports/${row.output_asset_id}/download?token=${encodeURIComponent(token)}`;
  }

  return {
    id: row.id,
    projectId: row.project_id,
    projectTitle,
    ownerId: row.owner_id,
    timelineVersion: row.timeline_version,
    status: row.status,
    progress: row.progress,
    stageMessage: row.stage_message,
    exportSettings: JSON.parse(row.export_settings_json) as ExportSettings,
    outputAssetId: row.output_asset_id,
    downloadUrl,
    verificationReport: row.verification_report_json
      ? (JSON.parse(row.verification_report_json) as VerificationReport)
      : null,
    error: row.error,
    retryCount: row.retry_count,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    completedAt: row.completed_at,
  };
}

function updateJobStatus(
  jobId: string,
  status: RenderJobStatus,
  progress: number,
  stageMessage: string,
  extra: {
    outputAssetId?: string | null;
    verificationReport?: VerificationReport | null;
    error?: string | null;
    completedAt?: string | null;
  } = {},
): void {
  if (cancelledJobs.has(jobId) && status !== 'cancelled') return; // a cancel is final
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE render_jobs
     SET status = ?, progress = ?, stage_message = ?,
         output_asset_id = COALESCE(?, output_asset_id),
         verification_report_json = COALESCE(?, verification_report_json),
         error = ?,
         completed_at = COALESCE(?, completed_at),
         updated_at = ?
     WHERE id = ?`,
  ).run(
    status,
    progress,
    stageMessage,
    extra.outputAssetId ?? null,
    extra.verificationReport ? JSON.stringify(extra.verificationReport) : null,
    extra.error ?? null,
    extra.completedAt ?? null,
    now,
    jobId,
  );
}

export function cancelRenderJob(jobId: string): boolean {
  const db = getDb();
  const row = db.prepare(`SELECT status FROM render_jobs WHERE id = ?`).get(jobId) as
    | { status: RenderJobStatus }
    | undefined;
  if (!row) return false;
  if (row.status === 'completed' || row.status === 'failed' || row.status === 'cancelled') {
    return false;
  }

  cancelledJobs.add(jobId);
  jobAborts.get(jobId)?.abort();
  const proc = activeProcesses.get(jobId);
  if (proc && !proc.killed) {
    proc.kill('SIGTERM');
  }
  updateJobStatus(jobId, 'cancelled', 0, 'Cancelled by user', {
    error: 'Render cancelled by user',
    completedAt: new Date().toISOString(),
  });
  return true;
}

export function triggerRenderWorkerPoll(): void {
  setImmediate(() => {
    void drainRenderQueue();
  });
}

export function initRenderWorker(): void {
  const db = getDb();
  // Recover any jobs interrupted by server restart
  const interrupted = db
    .prepare(
      `SELECT id FROM render_jobs WHERE status IN ('validating','preparing_assets','rendering','mixing_audio','encoding','verifying','uploading')`,
    )
    .all() as Array<{ id: string }>;

  for (const j of interrupted) {
    updateJobStatus(j.id, 'failed', 0, 'Interrupted by server restart', {
      error: 'Worker process restarted during render. Click Retry to re-run this job.',
      completedAt: new Date().toISOString(),
    });
  }

  if (!workerTimer) {
    workerTimer = setInterval(() => {
      void drainRenderQueue();
    }, 1500);
    workerTimer.unref();
  }
  void drainRenderQueue();
}

export function stopRenderWorker(): void {
  if (workerTimer) clearInterval(workerTimer);
  workerTimer = null;
}

async function drainRenderQueue(): Promise<void> {
  if (activeCount >= config.maxRenderConcurrency) return;

  const db = getDb();
  const availableSlots = config.maxRenderConcurrency - activeCount;
  if (availableSlots <= 0) return;

  const queued = db
    .prepare(`SELECT * FROM render_jobs WHERE status = 'queued' ORDER BY created_at ASC LIMIT ?`)
    .all(availableSlots) as RenderJobRow[];

  for (const job of queued) {
    if (activeCount >= config.maxRenderConcurrency) break;
    activeCount += 1;
    void executeRenderJob(job)
      .catch((err) => {
        logEvent('error', 'render_job_unhandled', {
          jobId: job.id,
          error: err instanceof Error ? err.message : String(err),
        });
      })
      .finally(() => {
        activeCount = Math.max(0, activeCount - 1);
        void drainRenderQueue();
      });
  }
}

function formatSrtTime(sec: number): string {
  const safe = Math.max(0, sec);
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = Math.floor(safe % 60);
  const ms = Math.round((safe - Math.floor(safe)) * 1000);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

// Timeline [0, dur) played at `speed`, switching to `ramp.speed` at `ramp.atSeconds` (timeline time).
export function buildSpeedRampSegments(sourceIn: number, dur: number, speed: number, ramp?: SpeedRamp) {
  const seg = (sourceStart: number, duration: number, s: number) => ({
    sourceStart,
    sourceEnd: sourceStart + duration * s,
    duration,
    speed: s,
  });
  if (!ramp || !(ramp.atSeconds > 0 && ramp.atSeconds < dur)) return [seg(sourceIn, dur, speed)];
  const first = seg(sourceIn, ramp.atSeconds, speed);
  return [first, seg(first.sourceEnd, dur - ramp.atSeconds, Math.min(2.0, Math.max(0.25, ramp.speed)))];
}

const clipSegments = (clip: TimelineClip) =>
  buildSpeedRampSegments(
    Math.max(0, clip.sourceInSeconds),
    clip.durationSeconds,
    clipSpeed(clip),
    clip.properties?.speedRamp,
  );

function buildAtempoFilters(speed: number): string[] {
  const safe = Math.min(2.0, Math.max(0.25, speed));
  if (Math.abs(safe - 1) < 0.01) return [];
  const filters: string[] = [];
  let remaining = safe;
  while (remaining < 0.5) {
    filters.push('atempo=0.5');
    remaining /= 0.5;
  }
  while (remaining > 2.0) {
    filters.push('atempo=2.0');
    remaining /= 2.0;
  }
  if (Math.abs(remaining - 1) >= 0.01) {
    filters.push(`atempo=${remaining.toFixed(3)}`);
  }
  return filters;
}

const even = (v: number) => Math.ceil(v / 2) * 2;

// Input is a W×H frame; zoompan re-timestamps at fps, so frames are normalised to fps first.
// The stream starts `head` s before the cut (xfade overlap); moves are timed from the cut.
function cameraMoveFilters(move: CameraMove | undefined, W: number, H: number, fps: number, dur: number, head = 0): string[] {
  const it = head > 0 ? `max(0,it-${head.toFixed(3)})` : 'it';
  const t = head > 0 ? `max(0,t-${head.toFixed(3)})` : 't';
  const zoom = (z: string) => [
    `fps=${fps}`,
    `zoompan=z='${z}':d=1:x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':s=${W}x${H}:fps=${fps}`,
  ];
  const overscan = (s: number) => `scale=${even(W * s)}:${even(H * s)}`;
  const tail = Math.max(0, head + dur - 0.3).toFixed(3);
  const tilt = (6 * Math.PI) / 180;
  const pushIn = zoom(`1+0.15*min(1,${it}/${dur.toFixed(3)})`);
  const punch = zoom(`if(lt(${it},0.067),1+0.15*${it}/0.067,1.15)`);
  const moves: Record<Exclude<CameraMove, 'none'>, string[]> = {
    push_in: pushIn,
    // Face moves on footage go through faceMoveFilters; stills fall back to the centred move.
    track_face: pushIn,
    punch_in_face: punch,
    pull_out: zoom(`1.15-0.15*min(1,${it}/${dur.toFixed(3)})`),
    crash_zoom: zoom(`1+0.4*(1-pow(1-min(1,${it}/0.25),3))`),
    punch_in: punch,
    shake: [
      overscan(1.08),
      `crop=${W}:${H}:x='(iw-ow)/2*(1+sin(${t}*53)*exp(-2.5*${t}))':y='(ih-oh)/2*(1+cos(${t}*41)*exp(-2.5*${t}))'`,
    ],
    whip_pan: [
      overscan(1.2),
      `crop=${W}:${H}:x='(iw-ow)/2*(1+min(1,max(0,(t-${tail})/0.3)))':y='(ih-oh)/2'`,
      `gblur=sigma=10:sigmaV=0:enable='gte(t,${tail})'`,
    ],
    dutch: [
      overscan(Math.cos(tilt) + Math.max(W / H, H / W) * Math.sin(tilt)),
      `rotate=${tilt.toFixed(4)}:ow=${W}:oh=${H}`,
    ],
  };
  return !move || move === 'none' ? [] : [...moves[move], 'setsar=1'];
}

export function buildVisualColorAndFramingFilters(
  props: ClipProperties | undefined,
  W: number,
  H: number,
  fps: number,
  dur: number,
  isImage: boolean,
  framing?: string[],
  head = 0,
): string[] {
  // `framing` (face moves) replaces crop insets, fit and camera move.
  const filters: string[] = [...(framing ?? [])];
  const ci = !framing && props?.cropInsets;
  if (ci && (ci.top > 0.004 || ci.right > 0.004 || ci.bottom > 0.004 || ci.left > 0.004)) {
    const l = Math.min(0.4, Math.max(0, Number(ci.left) || 0));
    const r = Math.min(0.4, Math.max(0, Number(ci.right) || 0));
    const t = Math.min(0.4, Math.max(0, Number(ci.top) || 0));
    const b = Math.min(0.4, Math.max(0, Number(ci.bottom) || 0));
    const wRatio = Math.max(0.2, 1 - l - r);
    const hRatio = Math.max(0.2, 1 - t - b);
    filters.push(
      `crop=w='max(2,trunc((iw*${wRatio.toFixed(4)})/2)*2)':h='max(2,trunc((ih*${hRatio.toFixed(4)})/2)*2)':x='round(iw*${l.toFixed(4)})':y='round(ih*${t.toFixed(4)})'`,
    );
  }

  const fitMode = props?.fitMode || 'contain';
  const totalFrames = Math.max(2, Math.round(dur * fps));

  if (framing) {
    // already cropped and scaled to W×H
  } else if (fitMode === 'cover') {
    filters.push(`scale=${W}:${H}:force_original_aspect_ratio=increase`, `crop=${W}:${H}`, 'setsar=1');
  } else if (fitMode === 'slow_push') {
    if (isImage) {
      filters.push(
        `scale=${Math.round(W * 1.15)}:${Math.round(H * 1.15)}:force_original_aspect_ratio=increase`,
        `crop=${Math.round(W * 1.15)}:${Math.round(H * 1.15)}`,
        `zoompan=z='min(1+0.12*(on/${totalFrames}),1.14)':d=${totalFrames}:x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':s=${W}x${H}:fps=${fps}`,
        'setsar=1',
      );
    } else {
      filters.push(
        `scale=${W}:${H}:force_original_aspect_ratio=increase`,
        `crop=${W}:${H}`,
        `zoompan=z='min(1+0.10*(in/${totalFrames}),1.12)':d=1:x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':s=${W}x${H}:fps=${fps}`,
        'setsar=1',
      );
    }
  } else {
    filters.push(
      `scale=${W}:${H}:force_original_aspect_ratio=decrease`,
      `pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:color=#0B1020`,
      'setsar=1',
    );
  }
  if (!framing) filters.push(...cameraMoveFilters(props?.cameraMove, W, H, fps, dur, head));

  const preset = COLOR_GRADE_PRESETS[props?.colorGrade || 'natural'] ?? COLOR_GRADE_PRESETS.natural;
  const contrast = Math.min(2, Math.max(0.4, props?.contrast ?? preset.contrast));
  const saturation = Math.min(2.5, Math.max(0, props?.saturation ?? preset.saturation));
  const brightness = Math.min(0.4, Math.max(-0.4, props?.brightness ?? preset.brightness));

  if (
    Math.abs(contrast - 1) > 0.01 ||
    Math.abs(saturation - 1) > 0.01 ||
    Math.abs(brightness) > 0.005
  ) {
    filters.push(
      `eq=contrast=${contrast.toFixed(2)}:saturation=${saturation.toFixed(2)}:brightness=${brightness.toFixed(3)}`,
    );
  }
  if (preset.colorBalance) {
    filters.push(`colorbalance=${preset.colorBalance}`);
  }
  if (props?.filmGrain) {
    filters.push('noise=c0s=12:c0f=t+u');
  }
  if (props?.vignette) {
    filters.push('vignette=PI/4');
  }
  if (props?.letterbox) {
    filters.push(
      'drawbox=x=0:y=0:w=iw:h=round(ih*0.115):color=black:t=fill',
      'drawbox=x=0:y=ih-round(ih*0.115):w=iw:h=round(ih*0.115):color=black:t=fill',
    );
  }

  return filters;
}

// loudnorm alone limits only a few dB, so quiet, peaky mixes land well under -14 LUFS. Measure the
// audio-only mix through the final chain and raise a pre-gain into a -2 dBFS limiter until it lands.
async function loudnessChain(inputArgs: string[], audioGraph: string, signal: AbortSignal): Promise<string> {
  const loudnorm = 'loudnorm=I=-14:TP=-1.5:LRA=11';
  let pre = '';
  let gain = 0;
  for (let pass = 0; pass < 4; pass += 1) {
    const { stderr } = await execFileAsync(
      'ffmpeg',
      ['-hide_banner', '-nostats', ...inputArgs, '-filter_complex', `${audioGraph};[mixm]${pre}${loudnorm}:print_format=json[m]`, '-map', '[m]', '-f', 'null', '-'],
      { maxBuffer: 1 << 26, signal },
    );
    const outputI = Number(JSON.parse(stderr.slice(stderr.lastIndexOf('{'), stderr.lastIndexOf('}') + 1)).output_i);
    if (!Number.isFinite(outputI) || outputI >= -14.5) break;
    gain += 2 * (-14 - outputI);
    pre = `volume=${gain.toFixed(2)}dB,alimiter=limit=0.7943:level=false,`;
  }
  return `,${pre}${loudnorm}`;
}

function runFfmpegWithProgress(
  jobId: string,
  args: string[],
  totalDurationSeconds: number,
  timeoutMs: number,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const proc = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] });
    activeProcesses.set(jobId, proc);

    let stderrTail = '';
    const timer = setTimeout(() => {
      if (!proc.killed) {
        proc.kill('SIGKILL');
      }
      reject(new Error('Render worker timed out while encoding MP4.'));
    }, timeoutMs);

    proc.stderr.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      stderrTail = (stderrTail + text).slice(-6000);
      const timeMatch = /time=(\d{2}):(\d{2}):(\d{2}(?:\.\d+)?)/.exec(text);
      if (timeMatch && totalDurationSeconds > 0) {
        const cur =
          Number(timeMatch[1]) * 3600 + Number(timeMatch[2]) * 60 + Number(timeMatch[3]);
        const ratio = Math.min(1, Math.max(0, cur / totalDurationSeconds));
        const pct = Math.round(40 + ratio * 48); // 40%..88%
        const stage: RenderJobStatus = pct < 75 ? 'rendering' : 'encoding';
        const msg =
          stage === 'rendering'
            ? `Rendering video frames (${Math.round(ratio * 100)}%)`
            : `Encoding H.264 MP4 (${Math.round(ratio * 100)}%)`;
        if (!cancelledJobs.has(jobId)) {
          updateJobStatus(jobId, stage, pct, msg);
        }
      }
    });

    proc.on('error', (err) => {
      clearTimeout(timer);
      activeProcesses.delete(jobId);
      reject(err);
    });

    proc.on('close', (code) => {
      clearTimeout(timer);
      activeProcesses.delete(jobId);
      if (cancelledJobs.has(jobId)) {
        reject(new Error('Render cancelled by user'));
        return;
      }
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`FFmpeg exited with code ${code}: ${stderrTail.slice(-400)}`));
      }
    });
  });
}

async function executeRenderJob(jobRow: RenderJobRow): Promise<void> {
  const jobId = jobRow.id;
  const startedMs = Date.now();
  const workDir = path.join(config.tempDir, jobId);
  fs.mkdirSync(workDir, { recursive: true });
  const abort = new AbortController();
  jobAborts.set(jobId, abort);
  const { signal } = abort;

  const checkCancelled = () => {
    if (cancelledJobs.has(jobId)) {
      throw new Error('Render cancelled by user');
    }
  };

  try {
    const db = getDb();
    const settings = JSON.parse(jobRow.export_settings_json) as ExportSettings;
    const W = settings.width || 1920;
    const H = settings.height || 1080;
    const fps = settings.fps || 30;

    updateJobStatus(jobId, 'validating', 5, 'Validating project and saved timeline');
    checkCancelled();

    const projectRow = db
      .prepare(`SELECT id, owner_id, title FROM projects WHERE id = ? AND owner_id = ?`)
      .get(jobRow.project_id, jobRow.owner_id) as
      | { id: string; owner_id: string; title: string }
      | undefined;

    if (!projectRow) {
      throw new Error('Project not found or ownership validation failed.');
    }

    const timelineRow = db
      .prepare(`SELECT tracks_json, clips_json FROM timelines WHERE project_id = ?`)
      .get(jobRow.project_id) as { tracks_json: string; clips_json: string } | undefined;

    if (!timelineRow) {
      throw new Error('Project timeline does not exist.');
    }

    const tracks = JSON.parse(timelineRow.tracks_json) as TimelineTrack[];
    const clips = JSON.parse(timelineRow.clips_json) as TimelineClip[];
    const totalDuration = computeTimelineDuration(tracks, clips);

    if (totalDuration <= 0.2) {
      throw new Error('Timeline has no visible clips to render. Add at least one video, image, or graphic clip.');
    }
    if (totalDuration > config.maxProjectDurationSeconds) {
      throw new Error(
        `Project duration (${totalDuration}s) exceeds maximum allowed limit (${config.maxProjectDurationSeconds}s).`,
      );
    }

    updateJobStatus(jobId, 'preparing_assets', 15, 'Preparing authorized media assets & motion graphics');
    checkCancelled();

    const trackMap = new Map(tracks.map((t) => [t.id, t]));
    const assetRows = db
      .prepare(`SELECT * FROM media_assets WHERE project_id = ? AND owner_id = ?`)
      .all(jobRow.project_id, jobRow.owner_id) as Array<{
      id: string;
      type: MediaAsset['type'];
      storage_object_path: string;
      has_audio: number;
      duration_seconds: number;
    }>;
    const assetMap = new Map(assetRows.map((a) => [a.id, a]));

    const visibleVisualClips: Array<{
      clip: TimelineClip;
      trackType: TimelineTrack['type'];
      assetPath?: string;
      assetType?: MediaAsset['type'];
      hasAudio?: boolean;
      sourceDuration?: number;
      overlayPngPath?: string;
      faceTrack?: FaceTrack;
    }> = [];

    const activeAudioClips: Array<{
      clip: TimelineClip;
      assetPath: string;
      isVideoSource: boolean;
      trackType: TimelineTrack['type'];
    }> = [];

    const srtEntries: string[] = [];
    let srtIndex = 1;

    // Sort tracks by order so upper tracks composite over lower tracks cleanly,
    // with main video first, then overlay, then graphics, then captions on top.
    const layerPriority: Record<TimelineTrack['type'], number> = {
      video: 1,
      overlay: 2,
      graphics: 3,
      captions: 4,
      narration: 5,
      music: 6,
      sfx: 7,
    };

    const sortedClips = [...clips].sort((a, b) => {
      const ta = trackMap.get(a.trackId);
      const tb = trackMap.get(b.trackId);
      const pa = ta ? layerPriority[ta.type] : 99;
      const pb = tb ? layerPriority[tb.type] : 99;
      if (pa !== pb) return pa - pb;
      return a.startOnTimelineSeconds - b.startOnTimelineSeconds;
    });

    const hasLetterboxAt = (start: number, dur: number) =>
      clips.some((c) => {
        const tr = trackMap.get(c.trackId);
        return (
          Boolean(tr?.visible) &&
          (tr?.type === 'video' || tr?.type === 'overlay') &&
          Boolean(c.properties?.letterbox) &&
          c.startOnTimelineSeconds < start + dur &&
          c.startOnTimelineSeconds + c.durationSeconds > start
        );
      });

    for (const clip of sortedClips) {
      checkCancelled();
      const track = trackMap.get(clip.trackId);
      if (!track || clip.durationSeconds <= 0.05) continue;

      if ((track.type === 'video' || track.type === 'overlay') && track.visible && clip.assetId) {
        const asset = assetMap.get(clip.assetId);
        if (!asset) {
          throw new Error(`Missing or unauthorized media asset (${clip.assetId}) for clip "${clip.label}".`);
        }
        const absPath = resolveSafeStoragePath(asset.storage_object_path);
        if (!fs.existsSync(absPath)) {
          throw new Error(`Source media file missing on disk for "${clip.label}".`);
        }

        const move = clip.properties?.cameraMove;
        visibleVisualClips.push({
          clip,
          trackType: track.type,
          assetPath: absPath,
          assetType: asset.type,
          hasAudio: Boolean(asset.has_audio),
          sourceDuration: Number(asset.duration_seconds) || 0,
          faceTrack:
            asset.type === 'video' && (move === 'track_face' || move === 'punch_in_face')
              ? await trackFaces(absPath, `${absPath}.faces.json`, signal)
              : undefined,
        });

        if (
          asset.type === 'video' &&
          Boolean(asset.has_audio) &&
          !track.muted &&
          (clip.properties?.volume ?? 1) > 0
        ) {
          activeAudioClips.push({
            clip,
            assetPath: absPath,
            isVideoSource: true,
            trackType: track.type,
          });
        }
      } else if (track.type === 'graphics' && track.visible && clip.properties?.templateId) {
        const def = getMotionTemplate(clip.properties.templateId);
        const rawParams = { ...def.defaultParams, ...(clip.properties.templateParams || {}) };
        const letterboxed = hasLetterboxAt(clip.startOnTimelineSeconds, clip.durationSeconds);
        const params =
          letterboxed && (def.id === 'lower_third' || def.id === 'timeline_graphic')
            ? { ...rawParams, safeMarginPercent: Math.max(rawParams.safeMarginPercent ?? 8, 14) }
            : rawParams;
        const pngPath = path.join(workDir, `gfx_${clip.id}.png`);
        await rasterizeMotionGraphicPng(def.id, params, W, H, pngPath);
        visibleVisualClips.push({
          clip,
          trackType: 'graphics',
          overlayPngPath: pngPath,
        });
      } else if (track.type === 'captions' && track.visible && clip.properties?.subtitleText?.trim()) {
        const text = clip.properties.subtitleText.trim();
        srtEntries.push(
          `${srtIndex++}\n${formatSrtTime(clip.startOnTimelineSeconds)} --> ${formatSrtTime(clip.startOnTimelineSeconds + clip.durationSeconds)}\n${text}\n`,
        );

        if (settings.burnSubtitles !== false) {
          const def = getMotionTemplate('subtitle_style');
          const subStyle = clip.properties.subtitleStyle;
          const letterboxed = hasLetterboxAt(clip.startOnTimelineSeconds, clip.durationSeconds);
          const pngPath = path.join(workDir, `sub_${clip.id}.png`);
          await rasterizeMotionGraphicPng(
            'subtitle_style',
            {
              ...def.defaultParams,
              title: text,
              fontSize: subStyle?.fontSize ?? def.defaultParams.fontSize,
              textColor: subStyle?.textColor ?? def.defaultParams.textColor,
              backgroundColor: subStyle?.backgroundColor ?? def.defaultParams.backgroundColor,
              safeMarginPercent: letterboxed
                ? Math.max(def.defaultParams.safeMarginPercent ?? 8, 14)
                : def.defaultParams.safeMarginPercent,
            },
            W,
            H,
            pngPath,
          );
          visibleVisualClips.push({
            clip,
            trackType: 'captions',
            overlayPngPath: pngPath,
          });
        }
      } else if (
        (track.type === 'narration' || track.type === 'music' || track.type === 'sfx') &&
        !track.muted &&
        clip.assetId &&
        (clip.properties?.volume ?? 1) > 0
      ) {
        const asset = assetMap.get(clip.assetId);
        if (!asset) {
          throw new Error(`Missing or unauthorized audio asset (${clip.assetId}) for "${clip.label}".`);
        }
        const absPath = resolveSafeStoragePath(asset.storage_object_path);
        if (!fs.existsSync(absPath)) {
          throw new Error(`Audio file missing on disk for "${clip.label}".`);
        }
        activeAudioClips.push({
          clip,
          assetPath: absPath,
          isVideoSource: false,
          trackType: track.type,
        });
      }
    }

    if (srtEntries.length > 0) {
      fs.writeFileSync(path.join(workDir, 'subtitles.srt'), srtEntries.join('\n'), 'utf8');
    }

    updateJobStatus(jobId, 'rendering', 30, 'Compositing timeline video & motion graphics');
    checkCancelled();

    // Build FFmpeg command & filter_complex
    const ffmpegArgs: string[] = ['-y'];
    const filterParts: string[] = [];

    // Input 0: dark studio base canvas
    filterParts.push(
      `color=c=#0B1020:s=${W}x${H}:r=${fps}:d=${totalDuration.toFixed(3)}[base0]`,
    );
    let currentVideoLabel = '[base0]';
    let inputIndex = 0;

    // Link clip i → i+1 when they butt on one track and the incoming transition is an xfade type.
    const isFootage = (v: (typeof visibleVisualClips)[number]) =>
      Boolean(v.assetPath) && (v.assetType === 'video' || v.assetType === 'image');
    const headExt = visibleVisualClips.map(() => 0);
    const tailExt = visibleVisualClips.map(() => 0);
    for (let i = 0; i + 1 < visibleVisualClips.length; i += 1) {
      const a = visibleVisualClips[i];
      const b = visibleVisualClips[i + 1];
      const spec = XFADE[b.clip.properties?.transition || 'cut'];
      if (!spec || !isFootage(a) || !isFootage(b) || a.clip.trackId !== b.clip.trackId) continue;
      if (Math.abs(a.clip.startOnTimelineSeconds + a.clip.durationSeconds - b.clip.startOnTimelineSeconds) > 1 / fps) continue;
      // B's missing head source (sourceIn < head) is padded with its first frame, so only A's tail bounds d.
      const aEnd = clipSegments(a.clip).at(-1)!;
      const tailRoom = a.assetType === 'video' ? ((a.sourceDuration ?? 0) - aEnd.sourceEnd) / aEnd.speed : Infinity;
      const d = Math.min(spec.duration, 2 * tailRoom, a.clip.durationSeconds, b.clip.durationSeconds);
      if (d < 2 / fps) continue;
      tailExt[i] = d / 2;
      headExt[i + 1] = d / 2;
    }
    let chainLabel = '';
    let chainStart = 0;
    let chainLen = 0;
    let chainTrans: TransitionType = 'cut';

    for (let i = 0; i < visibleVisualClips.length; i += 1) {
      const item = visibleVisualClips[i];
      const { clip } = item;
      const start = Math.max(0, clip.startOnTimelineSeconds);
      const dur = Math.max(0.1, clip.durationSeconds);
      const end = start + dur;

      if (item.overlayPngPath) {
        const idx = inputIndex++;
        ffmpegArgs.push('-loop', '1', '-t', dur.toFixed(3), '-i', item.overlayPngPath);
        const fadeDur = Math.min(0.3, dur / 3);
        const outFadeStart = Math.max(0, dur - fadeDur);
        const prepLabel = `[ovp${idx}]`;
        const nextLabel = `[v${i}]`;
        filterParts.push(
          `[${idx}:v]format=rgba,fade=t=in:st=0:d=${fadeDur.toFixed(2)}:alpha=1,fade=t=out:st=${outFadeStart.toFixed(2)}:d=${fadeDur.toFixed(2)}:alpha=1,setpts=PTS-STARTPTS+${start.toFixed(3)}/TB${prepLabel}`,
        );
        filterParts.push(
          `${currentVideoLabel}${prepLabel}overlay=0:0:enable='between(t,${start.toFixed(3)},${end.toFixed(3)})':eof_action=pass${nextLabel}`,
        );
        currentVideoLabel = nextLabel;
      } else if (isFootage(item)) {
        const idx = inputIndex++;
        const isImage = item.assetType === 'image';
        const head = headExt[i];
        const tail = tailExt[i];
        const len = head + dur + tail;
        const trans = clip.properties?.transition || 'cut';
        const fadeDur = Math.min(0.4, dur / 3);
        const fadeFilters =
          trans === 'crossfade' || trans === 'dip_black'
            ? `,fade=t=in:st=0:d=${fadeDur.toFixed(2)}:alpha=1` +
              (tail > 0 ? '' : `,fade=t=out:st=${Math.max(0, dur - fadeDur).toFixed(2)}:d=${fadeDur.toFixed(2)}:alpha=1`)
            : '';

        const leadFilters: string[] = [];
        let framing: string[] | undefined;
        if (isImage) {
          ffmpegArgs.push('-loop', '1', '-t', len.toFixed(3), '-i', item.assetPath!);
        } else {
          const speed = clipSpeed(clip);
          const ramp = clip.properties?.speedRamp;
          const pad = Math.max(0, head - Math.max(0, clip.sourceInSeconds) / speed);
          const segs = buildSpeedRampSegments(
            Math.max(0, clip.sourceInSeconds - (head - pad) * speed),
            len - pad,
            speed,
            ramp && { atSeconds: head - pad + ramp.atSeconds, speed: ramp.speed },
          );
          const [s0, s1] = segs;
          const span = segs.at(-1)!.sourceEnd - s0.sourceStart;
          if (item.faceTrack) {
            const move = clip.properties!.cameraMove as FaceMove;
            framing = faceMoveFilters(item.faceTrack, move, W, H, fps, len, s0.sourceStart - pad * speed, speed);
          }
          ffmpegArgs.push('-ss', s0.sourceStart.toFixed(3), '-t', Math.max(0.1, span).toFixed(3), '-i', item.assetPath!);
          if (s1) {
            const cut = (s0.sourceEnd - s0.sourceStart).toFixed(4);
            leadFilters.push(
              'setpts=PTS-STARTPTS',
              `setpts='if(lt(T,${cut}),T/${s0.speed},${s0.duration.toFixed(4)}+(T-${cut})/${s1.speed})/TB'`,
            );
          } else if (Math.abs(speed - 1) >= 0.01) {
            leadFilters.push(`setpts=${(1 / speed).toFixed(4)}*(PTS-STARTPTS)`);
          } else {
            leadFilters.push('setpts=PTS-STARTPTS');
          }
          if (segs.some((s) => s.speed < 0.95) && clip.properties?.smoothSlowMo) {
            leadFilters.push(`minterpolate=fps=${fps}:mi_mode=blend`);
          }
          if (pad > 1e-3) leadFilters.push(`tpad=start_duration=${pad.toFixed(3)}:start_mode=clone`);
        }

        // zoom_blur: punch in over the outgoing tail, settle from 1.3× over the incoming head.
        const zoomIn = trans === 'zoom_blur' && head > 0 ? `+0.3*max(0,1-it/${(2 * head).toFixed(3)})` : '';
        const zoomOut =
          tail > 0 && visibleVisualClips[i + 1].clip.properties?.transition === 'zoom_blur'
            ? `+0.3*min(1,max(0,(it-${(head + dur - tail).toFixed(3)})/${(2 * tail).toFixed(3)}))`
            : '';
        const zoomFilter =
          zoomIn || zoomOut
            ? `,zoompan=z='1${zoomIn}${zoomOut}':d=1:x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':s=${W}x${H}:fps=${fps}`
            : '';
        // flash_black: outgoing tail reaches black at the cut, incoming head rises from black after it.
        const flashIn = trans === 'flash_black' && head > 0 ? `,fade=t=in:st=${head.toFixed(3)}:d=${head.toFixed(3)}` : '';
        const flashOut =
          tail > 0 && visibleVisualClips[i + 1].clip.properties?.transition === 'flash_black'
            ? `,fade=t=out:st=${(len - 2 * tail).toFixed(3)}:d=${tail.toFixed(3)}`
            : '';

        const visualChain = buildVisualColorAndFramingFilters(clip.properties, W, H, fps, dur, isImage, framing, head);
        const raw = `[raw${idx}]`;
        filterParts.push(
          `[${idx}:v]${[...leadFilters, ...visualChain].join(',')},fps=${fps}${zoomFilter},format=yuva420p${fadeFilters}${flashIn}${flashOut},setpts=PTS-STARTPTS${raw}`,
        );

        if (head > 0) {
          const d = 2 * head;
          const offset = chainLen - d;
          const blur = trans === 'zoom_blur' ? `,gblur=sigma=12:enable='between(t,${offset.toFixed(3)},${(offset + d).toFixed(3)})'` : '';
          const xf = `[xf${idx}]`;
          filterParts.push(
            `${chainLabel}${raw}xfade=transition=${XFADE[trans]!.name}:duration=${d.toFixed(3)}:offset=${offset.toFixed(3)}${blur}${xf}`,
          );
          chainLabel = xf;
          chainLen = offset + len;
        } else {
          chainLabel = raw;
          chainStart = start;
          chainLen = len;
          chainTrans = trans;
        }

        if (tail === 0) {
          const prepLabel = `[vid${idx}]`;
          const nextLabel = `[v${i}]`;
          const s = chainStart.toFixed(3);
          filterParts.push(`${chainLabel}setpts=PTS-STARTPTS+${s}/TB${prepLabel}`);
          const overlayExpr =
            chainTrans === 'slide_left'
              ? `overlay=x='if(lt(t-${s},0.45),${W}*(1-(t-${s})/0.45),0)':y=0:enable='between(t,${s},${end.toFixed(3)})':eof_action=pass`
              : `overlay=0:0:enable='between(t,${s},${end.toFixed(3)})':eof_action=pass`;
          filterParts.push(`${currentVideoLabel}${prepLabel}${overlayExpr}${nextLabel}`);
          currentVideoLabel = nextLabel;
        }
      }
    }

    filterParts.push(`${currentVideoLabel}format=yuv420p[vout]`);

    // Audio mixing with slow-motion atempo, sidechain music ducking, and loudness normalization
    updateJobStatus(jobId, 'mixing_audio', 36, 'Preparing multi-track cinematic audio mix');
    const audioStart = filterParts.length;
    filterParts.push(`anullsrc=r=48000:cl=stereo:d=${totalDuration.toFixed(3)}[audbase]`);
    const baseAudioMixLabels: string[] = ['[audbase]'];
    const narrationMixLabels: string[] = [];
    const musicMixLabels: string[] = [];
    let shouldDuckMusic = false;

    for (let i = 0; i < activeAudioClips.length; i += 1) {
      const ac = activeAudioClips[i];
      const { clip } = ac;
      const idx = inputIndex++;
      const sourceIn = Math.max(0, clip.sourceInSeconds);
      const dur = Math.max(0.1, clip.durationSeconds);
      const speed = ac.isVideoSource ? clipSpeed(clip) : 1;
      const segs = buildSpeedRampSegments(sourceIn, dur, speed, ac.isVideoSource ? clip.properties?.speedRamp : undefined);
      const srcDuration = Math.max(0.1, segs.at(-1)!.sourceEnd - sourceIn);
      const delayMs = Math.max(0, Math.round(clip.startOnTimelineSeconds * 1000));
      const vol = Math.min(2, Math.max(0, clip.properties?.volume ?? 1));
      const fadeIn = Math.min(dur / 2, Math.max(0, clip.properties?.fadeInSeconds ?? 0));
      const fadeOut = Math.min(dur / 2, Math.max(0, clip.properties?.fadeOutSeconds ?? 0));

      ffmpegArgs.push('-ss', sourceIn.toFixed(3), '-t', srcDuration.toFixed(3), '-i', ac.assetPath);

      const fadeChain: string[] = [];
      if (fadeIn > 0.02) fadeChain.push(`afade=t=in:st=0:d=${fadeIn.toFixed(2)}`);
      if (fadeOut > 0.02) {
        fadeChain.push(
          `afade=t=out:st=${Math.max(0, dur - fadeOut).toFixed(2)}:d=${fadeOut.toFixed(2)}`,
        );
      }
      const tempo = (s: number) => buildAtempoFilters(s).map((f) => `,${f}`).join('');
      const fadeStr = fadeChain.length > 0 ? `,${fadeChain.join(',')}` : '';
      const outLbl = `[aud${i}]`;
      const pre = `[${idx}:a]asetpts=PTS-STARTPTS,aresample=48000,aformat=channel_layouts=stereo`;
      const post = `volume=${vol.toFixed(2)}${fadeStr},adelay=${delayMs}|${delayMs}${outLbl}`;
      if (segs.length === 1) {
        filterParts.push(`${pre}${tempo(speed)},${post}`);
      } else {
        const cut = (segs[0].sourceEnd - segs[0].sourceStart).toFixed(4);
        filterParts.push(
          `${pre},asplit=2[as${i}a][as${i}b]`,
          `[as${i}a]atrim=end=${cut},asetpts=PTS-STARTPTS${tempo(segs[0].speed)}[ar${i}a]`,
          `[as${i}b]atrim=start=${cut},asetpts=PTS-STARTPTS${tempo(segs[1].speed)}[ar${i}b]`,
          `[ar${i}a][ar${i}b]concat=n=2:v=0:a=1,${post}`,
        );
      }

      if (ac.trackType === 'narration') {
        narrationMixLabels.push(outLbl);
      } else if (ac.trackType === 'music') {
        musicMixLabels.push(outLbl);
        if (clip.properties?.duckMusic !== false) {
          shouldDuckMusic = true;
        }
      } else {
        baseAudioMixLabels.push(outLbl);
      }
    }

    const finalMixLabels: string[] = [...baseAudioMixLabels];

    if (narrationMixLabels.length > 0 && musicMixLabels.length > 0 && shouldDuckMusic) {
      if (narrationMixLabels.length === 1) {
        filterParts.push(`${narrationMixLabels[0]}asplit=2[narr_sc][narr_main]`);
      } else {
        filterParts.push(
          `${narrationMixLabels.join('')}amix=inputs=${narrationMixLabels.length}:duration=longest:dropout_transition=0:normalize=0,asplit=2[narr_sc][narr_main]`,
        );
      }

      if (musicMixLabels.length === 1) {
        filterParts.push(`${musicMixLabels[0]}anull[music_raw]`);
      } else {
        filterParts.push(
          `${musicMixLabels.join('')}amix=inputs=${musicMixLabels.length}:duration=longest:dropout_transition=0:normalize=0[music_raw]`,
        );
      }

      filterParts.push(
        `[music_raw][narr_sc]sidechaincompress=threshold=0.025:ratio=6:attack=120:release=450[music_ducked]`,
      );
      finalMixLabels.push('[narr_main]', '[music_ducked]');
    } else {
      finalMixLabels.push(...narrationMixLabels, ...musicMixLabels);
    }

    if (finalMixLabels.length === 1) {
      filterParts.push(`[audbase]anull[aout]`);
    } else {
      const mix = `${finalMixLabels.join('')}amix=inputs=${finalMixLabels.length}:duration=first:dropout_transition=0:normalize=0`;
      const norm =
        totalDuration >= 1.5 && activeAudioClips.length > 0
          ? await loudnessChain(ffmpegArgs.slice(1), [...filterParts.slice(audioStart), `${mix}[mixm]`].join(';'), signal)
          : '';
      filterParts.push(`${mix}${norm}[aout]`);
    }

    const tempMp4 = path.join(workDir, 'output.mp4');
    ffmpegArgs.push(
      '-filter_complex',
      filterParts.join(';'),
      '-map',
      '[vout]',
      '-map',
      '[aout]',
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-b:v',
      `${settings.videoBitrateKbps || 5000}k`,
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      `${settings.audioBitrateKbps || 192}k`,
      '-ar',
      '48000',
      '-ac',
      '2',
      '-movflags',
      '+faststart',
      '-t',
      totalDuration.toFixed(3),
      tempMp4,
    );

    logEvent('info', 'render_ffmpeg_start', {
      jobId,
      projectId: jobRow.project_id,
      duration: totalDuration,
      resolution: `${W}x${H}`,
    });

    checkCancelled();
    await runFfmpegWithProgress(jobId, ffmpegArgs, totalDuration, 10 * 60 * 1000);
    checkCancelled();

    updateJobStatus(jobId, 'verifying', 92, 'Verifying rendered MP4 container, streams, and sync');
    const verification = await probeRenderVerification(tempMp4, W, H);
    checkCancelled();

    updateJobStatus(jobId, 'uploading', 96, 'Storing verified MP4 in private export vault');
    const outputAssetId = newId('ast');
    const safeTitle = projectRow.title.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40) || 'export';
    const exportFilename = `${safeTitle}_${settings.presetId}_${outputAssetId}.mp4`;
    const { relativePath: relRenderPath, absolutePath: absRenderPath } = buildObjectPath(
      'renders',
      exportFilename,
    );
    fs.copyFileSync(tempMp4, absRenderPath);
    const sha256 = await computeFileSha256(absRenderPath);

    // Extract thumbnail from final export
    const { relativePath: relThumbPath, absolutePath: absThumbPath } = buildObjectPath(
      'thumbnails',
      `${outputAssetId}.jpg`,
    );
    try {
      await new Promise<void>((resThumb, rejThumb) => {
        const p = spawn(
          'ffmpeg',
          [
            '-y',
            '-ss',
            Math.min(1, Math.max(0, verification.durationSeconds / 4)).toFixed(2),
            '-i',
            absRenderPath,
            '-frames:v',
            '1',
            '-vf',
            'scale=640:-2',
            '-q:v',
            '3',
            absThumbPath,
          ],
          { stdio: 'ignore' },
        );
        p.on('close', (c) => (c === 0 ? resThumb() : rejThumb(new Error('thumb failed'))));
      });
    } catch {
      // Optional thumbnail
    }

    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO media_assets (
         id, project_id, owner_id, type, storage_object_path, original_filename,
         mime_type, sha256, size_bytes, duration_seconds, width, height, frame_rate,
         video_codec, audio_codec, has_audio, thumbnail_object_path, processing_status,
         processing_error, origin_metadata, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      outputAssetId,
      jobRow.project_id,
      jobRow.owner_id,
      'export',
      relRenderPath,
      exportFilename,
      'video/mp4',
      sha256,
      verification.fileSizeBytes,
      verification.durationSeconds,
      verification.width,
      verification.height,
      fps,
      verification.videoCodec,
      verification.audioCodec,
      verification.hasAudioStream ? 1 : 0,
      fs.existsSync(absThumbPath) ? relThumbPath : null,
      'ready',
      null,
      JSON.stringify({
        source: 'ffmpeg_render',
        renderJobId: jobId,
        licenseNote: 'Exported master from project timeline',
      }),
      now,
    );

    db.prepare(`UPDATE projects SET status = 'exported', updated_at = ? WHERE id = ?`).run(
      now,
      jobRow.project_id,
    );

    const computeSeconds = Number(((Date.now() - startedMs) / 1000).toFixed(2));
    recordUsageEvent(jobRow.owner_id, 'render_seconds', computeSeconds, jobRow.project_id, {
      jobId,
      width: W,
      height: H,
      durationSeconds: verification.durationSeconds,
    });

    updateJobStatus(jobId, 'completed', 100, 'Export verified and ready for download', {
      outputAssetId,
      verificationReport: verification,
      completedAt: now,
    });

    logEvent('info', 'render_completed', {
      jobId,
      outputAssetId,
      fileSizeBytes: verification.fileSizeBytes,
      durationSeconds: verification.durationSeconds,
      computeSeconds,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (!cancelledJobs.has(jobId)) {
      recordUsageEvent(jobRow.owner_id, 'render_failed', 1, jobRow.project_id, { jobId, message });
      updateJobStatus(jobId, 'failed', 0, 'Render failed', {
        error: message,
        completedAt: new Date().toISOString(),
      });
      logEvent('error', 'render_failed', { jobId, error: message });
    }
  } finally {
    cancelledJobs.delete(jobId);
    activeProcesses.delete(jobId);
    jobAborts.delete(jobId);
    try {
      fs.rmSync(workDir, { recursive: true, force: true });
    } catch {
      // Best-effort temp cleanup
    }
  }
}
