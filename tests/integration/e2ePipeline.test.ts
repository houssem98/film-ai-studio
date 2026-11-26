import { execFile } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const execFileAsync = promisify(execFile);

const tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ff-e2e-data-'));
process.env.FRAMEFORGE_DATA_DIR = tempDataDir;

describe('FrameForge End-to-End Video Production Pipeline', () => {
  let server: http.Server;
  let baseUrl = '';
  let cookieHeader = '';
  let sampleVideoPath = '';

  beforeAll(async () => {
    sampleVideoPath = path.join(tempDataDir, 'sample_input.mp4');
    await execFileAsync('ffmpeg', [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=size=640x360:rate=30:duration=3',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:sample_rate=48000:duration=3',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      sampleVideoPath,
    ]);

    const { createApiApp } = await import('../../server/app.ts');
    const { initRenderWorker } = await import('../../server/services/renderWorker.ts');
    const app = createApiApp();
    initRenderWorker();

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (addr && typeof addr === 'object') {
          baseUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });

    const authRes = await fetch(`${baseUrl}/api/auth/me`);
    expect(authRes.status).toBe(200);
    const setCookie = authRes.headers.get('set-cookie');
    if (setCookie) {
      cookieHeader = setCookie.split(';')[0];
    }
  }, 30000);

  afterAll(async () => {
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    // Windows refuses to delete the SQLite files while the handle is open.
    (await import('../../server/services/renderWorker.ts')).stopRenderWorker();
    (await import('../../server/db.ts')).closeDb();
    fs.rmSync(tempDataDir, { recursive: true, force: true });
  });

  it('creates project, uploads real video, edits multi-track timeline, renders and verifies MP4 export', async () => {
    // 1. Create project
    const createRes = await fetch(`${baseUrl}/api/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieHeader },
      body: JSON.stringify({
        title: 'Integration Render Test',
        aspectRatio: '16:9',
        targetPlatform: 'youtube',
        targetDurationSeconds: 10,
      }),
    });
    expect(createRes.status).toBe(201);
    const { project } = (await createRes.json()) as { project: { id: string } };
    expect(project.id).toMatch(/^prj_/);

    // 2. Reject invalid file extension
    const badForm = new FormData();
    badForm.append('file', new Blob(['not a video'], { type: 'text/plain' }), 'bad.txt');
    const badRes = await fetch(`${baseUrl}/api/projects/${project.id}/media/upload`, {
      method: 'POST',
      headers: { Cookie: cookieHeader },
      body: badForm,
    });
    expect(badRes.status).toBe(400);

    // 3. Upload real MP4 sample video
    const videoBytes = fs.readFileSync(sampleVideoPath);
    const goodForm = new FormData();
    goodForm.append('file', new Blob([videoBytes], { type: 'video/mp4' }), 'sample_input.mp4');
    const uploadRes = await fetch(`${baseUrl}/api/projects/${project.id}/media/upload`, {
      method: 'POST',
      headers: { Cookie: cookieHeader },
      body: goodForm,
    });
    expect(uploadRes.status).toBe(201);
    const { asset } = (await uploadRes.json()) as {
      asset: {
        id: string;
        width: number;
        height: number;
        durationSeconds: number;
        hasAudio: boolean;
        thumbnailUrl: string | null;
      };
    };
    expect(asset.width).toBe(640);
    expect(asset.height).toBe(360);
    expect(asset.durationSeconds).toBeGreaterThan(2.5);
    expect(asset.hasAudio).toBe(true);
    expect(asset.thumbnailUrl).toBeTruthy();

    // 4. Verify thumbnail is fetchable
    const thumbRes = await fetch(`${baseUrl}${asset.thumbnailUrl}`);
    expect(thumbRes.status).toBe(200);
    expect(thumbRes.headers.get('content-type')).toContain('image/jpeg');

    // 5. Hydrate workspace and edit timeline with video + motion graphic + caption
    const wsRes = await fetch(`${baseUrl}/api/projects/${project.id}`, {
      headers: { Cookie: cookieHeader },
    });
    expect(wsRes.status).toBe(200);
    const ws = (await wsRes.json()) as {
      timeline: { tracks: Array<{ id: string; type: string }> };
    };
    const videoTrack = ws.timeline.tracks.find((t) => t.type === 'video')!;
    const gfxTrack = ws.timeline.tracks.find((t) => t.type === 'graphics')!;
    const capTrack = ws.timeline.tracks.find((t) => t.type === 'captions')!;

    const saveTlRes = await fetch(`${baseUrl}/api/projects/${project.id}/timeline`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookieHeader },
      body: JSON.stringify({
        tracks: ws.timeline.tracks,
        clips: [
          {
            id: 'clp_vid_1',
            projectId: project.id,
            trackId: videoTrack.id,
            assetId: asset.id,
            label: 'Sample Slow-Mo Fight Clip',
            startOnTimelineSeconds: 0,
            sourceInSeconds: 0,
            sourceOutSeconds: 1.5,
            durationSeconds: 3.0,
            properties: {
              volume: 0.9,
              fadeInSeconds: 0.1,
              fadeOutSeconds: 0.1,
              transition: 'crossfade',
              opacity: 1,
              speed: 0.5,
              smoothSlowMo: true,
              fitMode: 'slow_push',
              colorGrade: 'fight_night_grit',
              vignette: true,
              letterbox: true,
            },
          },
          {
            id: 'clp_gfx_1',
            projectId: project.id,
            trackId: gfxTrack.id,
            assetId: null,
            label: 'Lower Third',
            startOnTimelineSeconds: 0.2,
            sourceInSeconds: 0,
            sourceOutSeconds: 1.8,
            durationSeconds: 1.8,
            properties: {
              volume: 0,
              fadeInSeconds: 0.2,
              fadeOutSeconds: 0.2,
              transition: 'crossfade',
              opacity: 1,
              templateId: 'lower_third',
              templateParams: {
                title: 'FrameForge Verified',
                subtitle: 'Automated E2E Render',
                kicker: 'TEST SUITE',
                accentColor: '#78A9FF',
                backgroundColor: '#11182B',
                textColor: '#F4F7FF',
                fontSize: 32,
                position: 'bottom_left',
                animation: 'slide_up',
                safeMarginPercent: 7,
              },
            },
          },
          {
            id: 'clp_cap_1',
            projectId: project.id,
            trackId: capTrack.id,
            assetId: null,
            label: 'Caption 1',
            startOnTimelineSeconds: 0.5,
            sourceInSeconds: 0,
            sourceOutSeconds: 1.5,
            durationSeconds: 1.5,
            properties: {
              volume: 0,
              fadeInSeconds: 0,
              fadeOutSeconds: 0,
              transition: 'cut',
              opacity: 1,
              subtitleText: 'Verified subtitle burn-in',
            },
          },
        ],
      }),
    });
    expect(saveTlRes.status).toBe(200);

    // 6. Enqueue background MP4 render
    const renderRes = await fetch(`${baseUrl}/api/projects/${project.id}/renders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieHeader },
      body: JSON.stringify({ presetId: 'youtube_hd', burnSubtitles: true }),
    });
    expect(renderRes.status).toBe(202);
    const { renderJob } = (await renderRes.json()) as { renderJob: { id: string } };

    // 7. Poll background worker until completion
    interface PolledJob {
      status: string;
      downloadUrl: string | null;
      error: string | null;
      verificationReport: {
        exists: boolean;
        width: number;
        height: number;
        hasVideoStream: boolean;
        hasAudioStream: boolean;
        durationSeconds: number;
      } | null;
    }
    let finalJob: PolledJob | null = null;

    for (let i = 0; i < 60; i += 1) {
      await new Promise((r) => setTimeout(r, 500));
      const poll = await fetch(`${baseUrl}/api/renders/${renderJob.id}`, {
        headers: { Cookie: cookieHeader },
      });
      const data = (await poll.json()) as { renderJob: PolledJob };
      finalJob = data.renderJob;
      if (finalJob.status === 'completed' || finalJob.status === 'failed') break;
    }

    expect(finalJob?.error).toBeNull();
    expect(finalJob?.status).toBe('completed');
    expect(finalJob?.verificationReport?.exists).toBe(true);
    expect(finalJob?.verificationReport?.width).toBe(1920);
    expect(finalJob?.verificationReport?.height).toBe(1080);
    expect(finalJob?.verificationReport?.hasVideoStream).toBe(true);
    expect(finalJob?.verificationReport?.hasAudioStream).toBe(true);
    expect(finalJob?.downloadUrl).toBeTruthy();

    // 8. Download the real MP4 and probe with ffprobe
    const dlRes = await fetch(`${baseUrl}${finalJob!.downloadUrl}`);
    expect(dlRes.status).toBe(200);
    const mp4Buf = Buffer.from(await dlRes.arrayBuffer());
    expect(mp4Buf.byteLength).toBeGreaterThan(5000);

    const downloadedPath = path.join(tempDataDir, 'downloaded_export.mp4');
    fs.writeFileSync(downloadedPath, mp4Buf);
    const { stdout } = await execFileAsync('ffprobe', [
      '-v',
      'quiet',
      '-print_format',
      'json',
      '-show_streams',
      downloadedPath,
    ]);
    const probed = JSON.parse(stdout) as {
      streams: Array<{ codec_type: string; codec_name: string; width?: number; height?: number }>;
    };
    const vStream = probed.streams.find((s) => s.codec_type === 'video');
    const aStream = probed.streams.find((s) => s.codec_type === 'audio');
    expect(vStream?.codec_name).toBe('h264');
    expect(vStream?.width).toBe(1920);
    expect(vStream?.height).toBe(1080);
    expect(aStream?.codec_name).toBe('aac');

    // 9. Verify ownership isolation across different workspace accounts
    const switchRes = await fetch(`${baseUrl}/api/auth/switch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'other-user@frameforge.studio', displayName: 'Other User' }),
    });
    expect(switchRes.status).toBe(200);
    const otherCookie = (switchRes.headers.get('set-cookie') || '').split(';')[0];

    const foreignProjectRes = await fetch(`${baseUrl}/api/projects/${project.id}`, {
      headers: { Cookie: otherCookie },
    });
    expect(foreignProjectRes.status).toBe(404);
  }, 45000);
});
