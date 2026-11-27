import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { MOTION_TEMPLATES } from '../../src/constants/templates.ts';
import { formatBytes, formatTimecode } from '../../src/utils/timecode.ts';
import { rasterizeMotionGraphicPng } from '../../server/services/motionGraphics.ts';
import { computeTimelineDuration, createDefaultTracks } from '../../server/services/timelineHelpers.ts';

describe('FrameForge studio utilities & motion graphics engine', () => {
  it('formats timecodes and byte sizes accurately', () => {
    expect(formatTimecode(0)).toBe('00:00');
    expect(formatTimecode(65.5)).toBe('01:05');
    expect(formatTimecode(65.5, true, 30)).toBe('01:05:15');
    expect(formatTimecode(3661)).toBe('01:01:01');
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(1024 * 1024 * 2.5)).toBe('2.5 MB');
  });

  it('computes timeline duration ignoring hidden tracks', () => {
    const tracks = createDefaultTracks('prj_test');
    const videoTrack = tracks.find((t) => t.type === 'video')!;
    const gfxTrack = tracks.find((t) => t.type === 'graphics')!;
    gfxTrack.visible = false;

    const duration = computeTimelineDuration(tracks, [
      {
        id: 'c1',
        projectId: 'prj_test',
        trackId: videoTrack.id,
        assetId: 'a1',
        label: 'Clip 1',
        startOnTimelineSeconds: 0,
        sourceInSeconds: 0,
        sourceOutSeconds: 8,
        durationSeconds: 8,
        properties: { volume: 1, fadeInSeconds: 0, fadeOutSeconds: 0, transition: 'cut', opacity: 1 },
      },
      {
        id: 'c2',
        projectId: 'prj_test',
        trackId: gfxTrack.id,
        assetId: null,
        label: 'Hidden GFX',
        startOnTimelineSeconds: 0,
        sourceInSeconds: 0,
        sourceOutSeconds: 20,
        durationSeconds: 20,
        properties: { volume: 0, fadeInSeconds: 0, fadeOutSeconds: 0, transition: 'cut', opacity: 1 },
      },
    ]);

    expect(duration).toBe(8);
  });

  it('rasterizes all 12 motion graphics templates into transparent RGBA PNGs', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ff-gfx-test-'));
    try {
      expect(MOTION_TEMPLATES).toHaveLength(12);
      for (const tpl of MOTION_TEMPLATES) {
        const outPng = path.join(tmpDir, `${tpl.id}.png`);
        await rasterizeMotionGraphicPng(tpl.id, tpl.defaultParams, 1280, 720, outPng);
        expect(fs.existsSync(outPng)).toBe(true);
        const meta = await sharp(outPng).metadata();
        expect(meta.width).toBe(1280);
        expect(meta.height).toBe(720);
        expect(meta.hasAlpha).toBe(true);
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
