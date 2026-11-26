import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { buildMotionTemplateSvg, rasterizeMotionGraphicPng } from '../../server/services/motionGraphics.ts';
import type { MotionTemplateParams } from '../../src/types/studio.ts';

const W = 1080;
const H = 1920;
const MARGIN = 8;

const params = (title: string): MotionTemplateParams => ({
  title,
  subtitle: '',
  kicker: '',
  accentColor: '#FFFFFF',
  backgroundColor: '#000000',
  textColor: '#FFFFFF',
  fontSize: 44,
  position: 'bottom_center',
  animation: 'fade',
  safeMarginPercent: MARGIN,
});

describe('R6 watermark', () => {
  let bbox = { left: W, top: H, right: -1, bottom: -1 };

  it('PNG alpha bbox area < 2% of frame', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'r6-'));
    const out = path.join(dir, 'wm.png');
    await rasterizeMotionGraphicPng('watermark', params('@frameforge.fights'), W, H, out);
    const { data, info } = await sharp(fs.readFileSync(out)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    fs.rmSync(dir, { recursive: true, force: true });
    expect([info.width, info.height]).toEqual([W, H]);
    for (let y = 0; y < H; y += 1) {
      for (let x = 0; x < W; x += 1) {
        if (data[(y * W + x) * 4 + 3] > 0) {
          bbox = {
            left: Math.min(bbox.left, x),
            top: Math.min(bbox.top, y),
            right: Math.max(bbox.right, x),
            bottom: Math.max(bbox.bottom, y),
          };
        }
      }
    }
    expect(bbox.right).toBeGreaterThanOrEqual(0);
    const area = (bbox.right - bbox.left + 1) * (bbox.bottom - bbox.top + 1);
    expect(area).toBeLessThan(0.02 * W * H);
  });

  it('bbox inside safe margins', () => {
    const mx = Math.round((W * MARGIN) / 100);
    const my = Math.round((H * MARGIN) / 100);
    expect(bbox.left).toBeGreaterThanOrEqual(mx);
    expect(bbox.top).toBeGreaterThanOrEqual(my);
    expect(bbox.right).toBeLessThanOrEqual(W - mx);
    expect(bbox.bottom).toBeLessThanOrEqual(H - my);
  });

  it('text escaped', () => {
    const svg = buildMotionTemplateSvg('watermark', params('<script>alert(1)</script>'), W, H);
    expect(svg).not.toContain('<script>');
    expect(svg).toContain('&lt;script&gt;');
  });
});
