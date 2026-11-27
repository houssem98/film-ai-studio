import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import {
  buildMotionTemplateSvg,
  rasterizeMotionGraphicPng,
} from '../../server/services/motionGraphics.ts';
import type { MotionTemplateParams } from '../../src/types/studio.ts';

const W = 1080;
const H = 1920;
const SERIF =
  /^(Cinzel|Cormorant SC|Cormorant Garamond|Cormorant|Playfair Display|Noto Serif|Noto Naskh Arabic|Amiri|Georgia|Times New Roman|DejaVu Serif|serif)$/;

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
  safeMarginPercent: 8,
});

const firstFamilies = (svg: string) =>
  [...svg.matchAll(/font-family="([^"]+)"/g)].map((m) =>
    m[1].split(',')[0].trim().replace(/^'|'$/g, ''),
  );

describe('R1 cinematic_caption', () => {
  const svg = buildMotionTemplateSvg('cinematic_caption', params('Reaching the top may be easy'), W, H);

  it('SVG contains no <rect', () => {
    expect(svg).not.toContain('<rect');
  });

  it('first font-family is a serif', () => {
    const families = firstFamilies(svg);
    expect(families.length).toBeGreaterThan(0);
    for (const f of families) expect(f).toMatch(SERIF);
  });

  it('PNG at 1080x1920 has alpha bbox centre-y in [0.62H, 0.74H]', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'r1-'));
    const out = path.join(dir, 'caption.png');
    await rasterizeMotionGraphicPng('cinematic_caption', params('Reaching the top may be easy'), W, H, out);
    const { data, info } = await sharp(fs.readFileSync(out))
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    fs.rmSync(dir, { recursive: true, force: true });

    expect([info.width, info.height]).toEqual([W, H]);
    let top = H;
    let bottom = -1;
    for (let y = 0; y < H; y += 1) {
      for (let x = 0; x < W; x += 1) {
        if (data[(y * W + x) * 4 + 3] > 0) {
          if (y < top) top = y;
          if (y > bottom) bottom = y;
        }
      }
    }
    expect(bottom).toBeGreaterThanOrEqual(0);
    const centreY = (top + bottom) / 2;
    expect(centreY).toBeGreaterThanOrEqual(0.62 * H);
    expect(centreY).toBeLessThanOrEqual(0.74 * H);
  });

  it('Arabic title produces direction="rtl"', () => {
    const ar = buildMotionTemplateSvg('cinematic_caption', params('هكذا انتزع ديوماندي الأساسية'), W, H);
    expect(ar).toContain('direction="rtl"');
  });

  it('bundled fonts render instead of the fallback', async () => {
    const draw = (family: string, text: string) =>
      sharp(
        Buffer.from(
          `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="200"><text x="20" y="120" font-family="${family}" font-size="64">${text}</text></svg>`,
        ),
      )
        .raw()
        .toBuffer();
    for (const [family, text] of [
      ['Cinzel', 'Reaching the top'],
      ['Noto Naskh Arabic', 'هكذا انتزع ديوماندي'],
    ]) {
      expect((await draw(family, text)).equals(await draw('sans-serif', text))).toBe(false);
    }
  });

  it('title <script> renders escaped', () => {
    const evil = buildMotionTemplateSvg('cinematic_caption', params('<script>alert(1)</script>'), W, H);
    expect(evil).not.toContain('<script>');
    expect(evil).toContain('&lt;script&gt;');
  });
});
