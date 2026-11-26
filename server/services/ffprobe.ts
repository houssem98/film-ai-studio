import { execFile } from 'node:child_process';
import fs from 'node:fs';
import { promisify } from 'node:util';
import sharp from 'sharp';
import type { VerificationReport } from '../../src/types/studio.ts';

const execFileAsync = promisify(execFile);

export interface MediaProbeResult {
  durationSeconds: number;
  width: number;
  height: number;
  frameRate: number;
  videoCodec: string | null;
  audioCodec: string | null;
  hasAudio: boolean;
  containerFormat: string;
}

interface FfprobeStream {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  r_frame_rate?: string;
  avg_frame_rate?: string;
  duration?: string;
}

interface FfprobeOutput {
  format?: {
    duration?: string;
    format_name?: string;
  };
  streams?: FfprobeStream[];
}

function parseFps(rate?: string): number {
  if (!rate) return 0;
  const parts = rate.split('/');
  if (parts.length === 2) {
    const num = Number(parts[0]);
    const den = Number(parts[1]);
    if (Number.isFinite(num) && Number.isFinite(den) && den > 0) {
      return Number((num / den).toFixed(2));
    }
  }
  const n = Number(rate);
  return Number.isFinite(n) ? Number(n.toFixed(2)) : 0;
}

export async function checkFfmpegCapabilities(): Promise<{
  available: boolean;
  version: string;
  scenedetectAvailable: boolean;
}> {
  let version = 'unavailable';
  let available = false;
  try {
    const { stdout } = await execFileAsync('ffmpeg', ['-version'], { timeout: 5000 });
    const firstLine = stdout.split('\n')[0] || '';
    version = firstLine.replace(/^ffmpeg version\s+/i, '').split(' ')[0] || 'installed';
    available = true;
  } catch {
    available = false;
  }

  let scenedetectAvailable = false;
  try {
    await execFileAsync('python3', ['-c', 'import scenedetect'], { timeout: 3000 });
    scenedetectAvailable = true;
  } catch {
    scenedetectAvailable = false;
  }

  return { available, version, scenedetectAvailable };
}

export async function probeMedia(filePath: string): Promise<MediaProbeResult> {
  const { stdout } = await execFileAsync(
    'ffprobe',
    ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', filePath],
    { timeout: 20000 },
  );

  const parsed = JSON.parse(stdout) as FfprobeOutput;
  const streams = parsed.streams ?? [];
  const videoStream = streams.find((s) => s.codec_type === 'video');
  const audioStream = streams.find((s) => s.codec_type === 'audio');

  const durationRaw =
    Number(parsed.format?.duration) ||
    Number(videoStream?.duration) ||
    Number(audioStream?.duration) ||
    0;

  return {
    durationSeconds: Number.isFinite(durationRaw) ? Number(durationRaw.toFixed(3)) : 0,
    width: videoStream?.width ?? 0,
    height: videoStream?.height ?? 0,
    frameRate: parseFps(videoStream?.avg_frame_rate || videoStream?.r_frame_rate),
    videoCodec: videoStream?.codec_name ?? null,
    audioCodec: audioStream?.codec_name ?? null,
    hasAudio: Boolean(audioStream),
    containerFormat: parsed.format?.format_name ?? '',
  };
}

export async function extractVideoThumbnail(
  videoPath: string,
  outJpgPath: string,
  atSeconds: number,
): Promise<void> {
  const seek = Math.max(0, Number.isFinite(atSeconds) ? atSeconds : 0).toFixed(2);
  await execFileAsync(
    'ffmpeg',
    [
      '-y',
      '-ss',
      seek,
      '-i',
      videoPath,
      '-frames:v',
      '1',
      '-vf',
      'scale=640:-2',
      '-q:v',
      '3',
      outJpgPath,
    ],
    { timeout: 20000 },
  );
  if (!fs.existsSync(outJpgPath) || fs.statSync(outJpgPath).size === 0) {
    // Fallback to frame 0 if seek overshot
    await execFileAsync(
      'ffmpeg',
      ['-y', '-i', videoPath, '-frames:v', '1', '-vf', 'scale=640:-2', '-q:v', '3', outJpgPath],
      { timeout: 20000 },
    );
  }
}

export async function processImageAsset(
  imagePath: string,
  outThumbPath: string,
): Promise<{ width: number; height: number }> {
  const meta = await sharp(imagePath).metadata();
  await sharp(imagePath)
    .resize({ width: 640, withoutEnlargement: true })
    .jpeg({ quality: 84 })
    .toFile(outThumbPath);
  return {
    width: meta.width ?? 0,
    height: meta.height ?? 0,
  };
}

export async function extractAudioTrackForAi(
  videoPath: string,
  outWavPath: string,
): Promise<boolean> {
  try {
    await execFileAsync(
      'ffmpeg',
      [
        '-y',
        '-i',
        videoPath,
        '-vn',
        '-acodec',
        'pcm_s16le',
        '-ar',
        '16000',
        '-ac',
        '1',
        outWavPath,
      ],
      { timeout: 45000 },
    );
    return fs.existsSync(outWavPath) && fs.statSync(outWavPath).size > 128;
  } catch {
    return false;
  }
}

export interface DetectedBoundary {
  startSeconds: number;
  endSeconds: number;
}

export async function detectSceneBoundaries(
  videoPath: string,
  durationSeconds: number,
): Promise<DetectedBoundary[]> {
  const safeDuration = Math.max(0.5, durationSeconds);
  const cutPoints: number[] = [0];

  try {
    const { stderr } = await execFileAsync(
      'ffmpeg',
      [
        '-i',
        videoPath,
        '-vf',
        "select='gt(scene,0.28)',showinfo",
        '-f',
        'null',
        '-',
      ],
      { timeout: 60000, maxBuffer: 4 * 1024 * 1024 },
    );

    const regex = /pts_time:([0-9]+(?:\.[0-9]+)?)/g;
    let match: RegExpExecArray | null = null;
    while ((match = regex.exec(stderr)) !== null) {
      const ts = Number(match[1]);
      if (Number.isFinite(ts) && ts > 1.2 && ts < safeDuration - 1.0) {
        const last = cutPoints[cutPoints.length - 1];
        if (ts - last >= 2.0) {
          cutPoints.push(Number(ts.toFixed(2)));
        }
      }
    }
  } catch {
    // Fall back to deterministic uniform segmentation below if scene filter produces no output
  }

  cutPoints.push(Number(safeDuration.toFixed(2)));

  // Subdivide any long continuous beat (> 9s) so Gemini inspects mid-action moments too
  const refined: DetectedBoundary[] = [];
  for (let i = 0; i < cutPoints.length - 1; i += 1) {
    const start = cutPoints[i];
    const end = cutPoints[i + 1];
    const span = end - start;
    if (span < 0.4) continue;
    if (span > 9.5) {
      const parts = Math.min(5, Math.ceil(span / 7.5));
      const step = span / parts;
      for (let k = 0; k < parts; k += 1) {
        const subStart = Number((start + k * step).toFixed(2));
        const subEnd = k === parts - 1 ? end : Number((start + (k + 1) * step).toFixed(2));
        if (subEnd - subStart >= 0.4) {
          refined.push({ startSeconds: subStart, endSeconds: subEnd });
        }
      }
    } else {
      refined.push({ startSeconds: start, endSeconds: end });
    }
  }

  if (refined.length === 0) {
    refined.push({ startSeconds: 0, endSeconds: Number(safeDuration.toFixed(2)) });
  }

  return refined.slice(0, 20);
}

export async function detectActiveFrameInsets(
  videoPath: string,
  durationSeconds: number,
  tempPngPath: string,
): Promise<{ top: number; right: number; bottom: number; left: number }> {
  const sampleAt = Math.min(Math.max(0.5, durationSeconds * 0.25), Math.max(0.5, durationSeconds - 0.5));
  try {
    await execFileAsync(
      'ffmpeg',
      ['-y', '-ss', sampleAt.toFixed(2), '-i', videoPath, '-frames:v', '1', tempPngPath],
      { timeout: 15000 },
    );
    const { data, info } = await sharp(tempPngPath).raw().toBuffer({ resolveWithObject: true });
    const w = info.width;
    const h = info.height;
    const ch = info.channels;
    if (w < 16 || h < 16) return { top: 0, right: 0, bottom: 0, left: 0 };

    // Sample column/row brightness medians to locate solid dark screen-record bars
    const isColDark = (x: number) => {
      let bright = 0;
      const samples = 24;
      for (let s = 1; s < samples - 1; s += 1) {
        const y = Math.floor((s / samples) * h);
        const i = (y * w + x) * ch;
        const lum = (data[i] + data[i + 1] + data[i + 2]) / 3;
        if (lum > 24) bright += 1;
      }
      return bright <= 2;
    };

    const isRowDark = (y: number, xStart: number, xEnd: number) => {
      let bright = 0;
      const samples = 24;
      const span = Math.max(1, xEnd - xStart);
      for (let s = 1; s < samples - 1; s += 1) {
        const x = Math.min(w - 1, xStart + Math.floor((s / samples) * span));
        const i = (y * w + x) * ch;
        const lum = (data[i] + data[i + 1] + data[i + 2]) / 3;
        if (lum > 24) bright += 1;
      }
      return bright <= 2;
    };

    let leftPx = 0;
    while (leftPx < Math.floor(w * 0.35) && isColDark(leftPx)) leftPx += 1;

    let rightPx = w - 1;
    while (rightPx > Math.ceil(w * 0.65) && isColDark(rightPx)) rightPx -= 1;

    let topPx = 0;
    while (topPx < Math.floor(h * 0.25) && isRowDark(topPx, leftPx, rightPx)) topPx += 1;

    let bottomPx = h - 1;
    while (bottomPx > Math.ceil(h * 0.75) && isRowDark(bottomPx, leftPx, rightPx)) bottomPx -= 1;

    // Also trim thin UI/caption strip if there's a dark gap just above bottom caption text
    const scanUpStart = Math.max(Math.ceil(h * 0.85), bottomPx - Math.floor(h * 0.08));
    for (let y = bottomPx; y >= scanUpStart; y -= 1) {
      if (isRowDark(y, leftPx, rightPx) && y < h - 4) {
        bottomPx = y - 1;
        break;
      }
    }

    const left = leftPx / w > 0.01 ? Number((leftPx / w).toFixed(3)) : 0;
    const right = (w - 1 - rightPx) / w > 0.01 ? Number(((w - 1 - rightPx) / w).toFixed(3)) : 0;
    const top = topPx / h > 0.01 ? Number((topPx / h).toFixed(3)) : 0;
    const bottom = (h - 1 - bottomPx) / h > 0.01 ? Number(((h - 1 - bottomPx) / h).toFixed(3)) : 0;

    return {
      top: Math.min(0.35, top),
      right: Math.min(0.35, right),
      bottom: Math.min(0.35, bottom),
      left: Math.min(0.35, left),
    };
  } catch {
    return { top: 0, right: 0, bottom: 0, left: 0 };
  } finally {
    if (fs.existsSync(tempPngPath)) {
      try {
        fs.unlinkSync(tempPngPath);
      } catch {
        // ignore
      }
    }
  }
}

export async function probeRenderVerification(
  mp4Path: string,
  expectedWidth: number,
  expectedHeight: number,
): Promise<VerificationReport> {
  if (!fs.existsSync(mp4Path)) {
    throw new Error('Verification failed: rendered MP4 file does not exist on disk.');
  }
  const stat = fs.statSync(mp4Path);
  if (stat.size < 1024) {
    throw new Error(`Verification failed: rendered MP4 file is unexpectedly small (${stat.size} bytes).`);
  }

  const probe = await probeMedia(mp4Path);
  const validContainer =
    probe.containerFormat.includes('mp4') || probe.containerFormat.includes('mov');

  if (!validContainer) {
    throw new Error(`Verification failed: invalid container format "${probe.containerFormat}".`);
  }
  if (!probe.videoCodec || probe.width !== expectedWidth || probe.height !== expectedHeight) {
    throw new Error(
      `Verification failed: expected ${expectedWidth}x${expectedHeight} video stream, got ${probe.width}x${probe.height} (${probe.videoCodec}).`,
    );
  }
  if (probe.durationSeconds <= 0.1) {
    throw new Error(`Verification failed: invalid output duration (${probe.durationSeconds}s).`);
  }

  return {
    exists: true,
    fileSizeBytes: stat.size,
    containerFormat: probe.containerFormat,
    videoCodec: probe.videoCodec,
    audioCodec: probe.audioCodec,
    width: probe.width,
    height: probe.height,
    durationSeconds: probe.durationSeconds,
    hasVideoStream: Boolean(probe.videoCodec),
    hasAudioStream: probe.hasAudio,
    verifiedAt: new Date().toISOString(),
  };
}
