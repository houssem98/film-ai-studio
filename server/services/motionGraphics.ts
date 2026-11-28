import '../fonts.ts';
import sharp from 'sharp';
import type { MotionTemplateId, MotionTemplateParams } from '../../src/types/studio.ts';

function escapeXml(str: string): string {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function wrapLines(text: string, maxChars: number, maxLines = 4): string[] {
  const words = (text || '').trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = '';
  for (const w of words) {
    if ((current + ' ' + w).trim().length <= maxChars) {
      current = (current + ' ' + w).trim();
    } else {
      if (current) lines.push(current);
      current = w;
    }
  }
  if (current) lines.push(current);
  return lines.slice(0, maxLines);
}

export function buildMotionTemplateSvg(
  templateId: MotionTemplateId,
  params: MotionTemplateParams,
  width: number,
  height: number,
): string {
  const marginX = Math.round((width * (params.safeMarginPercent ?? 8)) / 100);
  const marginY = Math.round((height * (params.safeMarginPercent ?? 8)) / 100);
  const scale = Math.min(width / 1920, height / 1080);
  const fontBase = Math.max(18, Math.round((params.fontSize || 42) * Math.max(0.65, scale)));
  const accent = escapeXml(params.accentColor || '#78A9FF');
  const bg = escapeXml(params.backgroundColor || '#0B1020');
  const fg = escapeXml(params.textColor || '#F4F7FF');
  const muted = '#91A2C0';
  const fontFamily = 'Plus Jakarta Sans, DM Sans, DejaVu Sans, sans-serif';
  const monoFamily = 'JetBrains Mono, DejaVu Sans Mono, monospace';

  if (templateId === 'lower_third') {
    const boxW = Math.min(width - marginX * 2, Math.round(760 * Math.max(0.75, scale)));
    const boxH = Math.round(140 * Math.max(0.75, scale));
    const x = marginX;
    const y = height - marginY - boxH;
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
      <rect x="${x}" y="${y}" width="${boxW}" height="${boxH}" rx="16" fill="${bg}" fill-opacity="0.92" stroke="#27334D" stroke-width="2" />
      <rect x="${x + 20}" y="${y + 24}" width="6" height="${boxH - 48}" rx="3" fill="${accent}" />
      <text x="${x + 44}" y="${y + 44}" fill="${accent}" font-family="${monoFamily}" font-size="${Math.round(16 * Math.max(0.8, scale))}" font-weight="600" letter-spacing="2">${escapeXml(params.kicker)}</text>
      <text x="${x + 44}" y="${y + 84}" fill="${fg}" font-family="${fontFamily}" font-size="${Math.round(34 * Math.max(0.75, scale))}" font-weight="700">${escapeXml(params.title)}</text>
      <text x="${x + 44}" y="${y + 114}" fill="${muted}" font-family="${fontFamily}" font-size="${Math.round(20 * Math.max(0.8, scale))}">${escapeXml(params.subtitle)}</text>
    </svg>`;
  }

  if (templateId === 'subtitle_style') {
    const lines = wrapLines(params.title, width < height ? 34 : 58);
    const lineH = Math.round(fontBase * 1.35);
    const boxH = Math.max(72, lines.length * lineH + 34);
    const boxW = Math.min(width - marginX * 2, Math.round(width * 0.84));
    const x = Math.round((width - boxW) / 2);
    const y = height - marginY - boxH;
    const tspans = lines
      .map(
        (line, i) =>
          `<text x="${width / 2}" y="${y + 26 + Math.round(fontBase * 0.85) + i * lineH}" text-anchor="middle" fill="${fg}" font-family="${fontFamily}" font-size="${fontBase}" font-weight="600">${escapeXml(line)}</text>`,
      )
      .join('');
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
      <rect x="${x}" y="${y}" width="${boxW}" height="${boxH}" rx="14" fill="${bg}" fill-opacity="0.86" stroke="#27334D" stroke-width="1.5" />
      ${tspans}
    </svg>`;
  }

  if (templateId === 'cinematic_caption') {
    // Arabic/Hebrew in any block, incl. presentation forms pasted from PDF/Word.
    const rtl = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/.test(params.title);
    const family = rtl
      ? 'Noto Naskh Arabic, Amiri, Times New Roman, serif'
      : 'Cinzel, Cormorant SC, Georgia, Times New Roman, serif';
    // Long text shrinks to fit 4 lines (min 18 px); past that every line is still drawn, never dropped.
    let size = fontBase;
    const wrap = () => wrapLines(params.title, Math.floor((width * 0.84) / (size * 0.62)), Infinity);
    let lines = wrap();
    while (lines.length > 4 && size > 18) {
      size = Math.max(18, Math.round(size * 0.85));
      lines = wrap();
    }
    const lineH = Math.round(size * 1.3);
    const firstBaseline = Math.round(height * 0.68 - (lines.length * lineH) / 2 + size * 0.8);
    // Arabic must keep letter-spacing 0 or the glyphs stop joining.
    const style = rtl ? 'direction="rtl"' : 'font-variant="small-caps" letter-spacing="1.5"';
    const textSvg = lines
      .map(
        (line, i) =>
          `<text x="${width / 2}" y="${firstBaseline + i * lineH}" text-anchor="middle" ${style} fill="${fg}" font-family="${family}" font-size="${size}" font-weight="500" filter="url(#capShadow)">${escapeXml(line)}</text>`,
      )
      .join('');
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
      <defs><filter id="capShadow" x="-10%" y="-50%" width="120%" height="200%"><feGaussianBlur in="SourceAlpha" stdDeviation="3" /><feOffset dy="2" result="blur" /><feFlood flood-color="#000000" flood-opacity="0.65" /><feComposite in2="blur" operator="in" /><feMerge><feMergeNode /><feMergeNode in="SourceGraphic" /></feMerge></filter></defs>
      ${textSvg}
    </svg>`;
  }

  if (templateId === 'watermark') {
    const size = Math.max(14, Math.round(Math.min(width, height) * 0.024));
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
      <text x="${width - marginX - 2}" y="${marginY + size}" text-anchor="end" fill="${fg}" fill-opacity="0.7" font-family="${fontFamily}" font-size="${size}" font-weight="600" letter-spacing="1">${escapeXml(params.title)}</text>
    </svg>`;
  }

  if (templateId === 'stats_card') {
    const cardW = Math.min(width - marginX * 2, Math.round(780 * Math.max(0.8, scale)));
    const cardH = Math.round(340 * Math.max(0.8, scale));
    const x = Math.round((width - cardW) / 2);
    const y = Math.round((height - cardH) / 2);
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
      <rect x="${x}" y="${y}" width="${cardW}" height="${cardH}" rx="20" fill="${bg}" fill-opacity="0.94" stroke="#27334D" stroke-width="2" />
      <text x="${x + 44}" y="${y + 56}" fill="${accent}" font-family="${monoFamily}" font-size="${Math.round(18 * Math.max(0.8, scale))}" font-weight="600" letter-spacing="2">${escapeXml(params.kicker)}</text>
      <text x="${x + 44}" y="${y + 160}" fill="${fg}" font-family="${monoFamily}" font-size="${Math.round(92 * Math.max(0.7, scale))}" font-weight="700">${escapeXml(params.metricValue || '98.4')}<tspan fill="${accent}" font-size="${Math.round(36 * Math.max(0.7, scale))}"> ${escapeXml(params.metricUnit || '%')}</tspan></text>
      <text x="${x + 44}" y="${y + 225}" fill="${fg}" font-family="${fontFamily}" font-size="${Math.round(30 * Math.max(0.75, scale))}" font-weight="600">${escapeXml(params.title)}</text>
      <text x="${x + 44}" y="${y + 268}" fill="${muted}" font-family="${fontFamily}" font-size="${Math.round(20 * Math.max(0.75, scale))}">${escapeXml(params.subtitle)}</text>
      <text x="${x + 44}" y="${y + 305}" fill="${accent}" font-family="${monoFamily}" font-size="${Math.round(18 * Math.max(0.75, scale))}">${escapeXml(params.metricDelta || '')}</text>
    </svg>`;
  }

  if (templateId === 'quote_card') {
    const cardW = Math.min(width - marginX * 2, Math.round(1120 * Math.max(0.8, scale)));
    const cardH = Math.round(380 * Math.max(0.8, scale));
    const x = Math.round((width - cardW) / 2);
    const y = Math.round((height - cardH) / 2);
    const lines = wrapLines(`“${params.title}”`, width < height ? 28 : 44);
    const lineH = Math.round(fontBase * 1.32);
    const textSvg = lines
      .map(
        (line, i) =>
          `<text x="${x + 56}" y="${y + 130 + i * lineH}" fill="${fg}" font-family="${fontFamily}" font-size="${fontBase}" font-weight="600">${escapeXml(line)}</text>`,
      )
      .join('');
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
      <rect x="${x}" y="${y}" width="${cardW}" height="${cardH}" rx="20" fill="${bg}" fill-opacity="0.93" stroke="#27334D" stroke-width="2" />
      <text x="${x + 56}" y="${y + 62}" fill="${accent}" font-family="${monoFamily}" font-size="18" font-weight="600" letter-spacing="2">${escapeXml(params.kicker)}</text>
      ${textSvg}
      <text x="${x + 56}" y="${y + cardH - 44}" fill="${muted}" font-family="${fontFamily}" font-size="22">${escapeXml(params.subtitle)}</text>
    </svg>`;
  }

  if (templateId === 'timeline_graphic') {
    const items = (params.items && params.items.length > 0 ? params.items : [
      { label: '01 · Ingest', value: 'Metadata' },
      { label: '02 · Analyze', value: 'Scenes' },
      { label: '03 · Direct', value: 'Storyboard' },
      { label: '04 · Export', value: 'MP4' },
    ]).slice(0, 4);
    const cardW = width - marginX * 2;
    const cardH = Math.round(280 * Math.max(0.8, scale));
    const x = marginX;
    const y = height - marginY - cardH;
    const stepW = (cardW - 120) / Math.max(1, items.length - 1);
    const lineY = y + 165;
    const nodesSvg = items
      .map((item, idx) => {
        const cx = Math.round(x + 60 + idx * stepW);
        return `<circle cx="${cx}" cy="${lineY}" r="12" fill="${accent}" />
          <text x="${cx}" y="${lineY - 28}" text-anchor="middle" fill="${fg}" font-family="${monoFamily}" font-size="18" font-weight="600">${escapeXml(item.label)}</text>
          <text x="${cx}" y="${lineY + 40}" text-anchor="middle" fill="${muted}" font-family="${fontFamily}" font-size="18">${escapeXml(item.value)}</text>`;
      })
      .join('');
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
      <rect x="${x}" y="${y}" width="${cardW}" height="${cardH}" rx="18" fill="${bg}" fill-opacity="0.93" stroke="#27334D" stroke-width="2" />
      <text x="${x + 48}" y="${y + 52}" fill="${accent}" font-family="${monoFamily}" font-size="18" font-weight="600">${escapeXml(params.kicker)}</text>
      <text x="${x + 48}" y="${y + 92}" fill="${fg}" font-family="${fontFamily}" font-size="30" font-weight="700">${escapeXml(params.title)}</text>
      <line x1="${x + 60}" y1="${lineY}" x2="${x + cardW - 60}" y2="${lineY}" stroke="#27334D" stroke-width="4" />
      ${nodesSvg}
    </svg>`;
  }

  if (templateId === 'split_screen') {
    const topH = Math.round(86 * Math.max(0.8, scale));
    const halfW = Math.round(width / 2);
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
      <rect x="${halfW - 2}" y="0" width="4" height="${height}" fill="${accent}" fill-opacity="0.85" />
      <rect x="${marginX}" y="${marginY}" width="${Math.round(340 * Math.max(0.8, scale))}" height="${topH}" rx="12" fill="${bg}" fill-opacity="0.88" stroke="#27334D" stroke-width="1.5" />
      <text x="${marginX + 24}" y="${marginY + 50}" fill="${fg}" font-family="${fontFamily}" font-size="24" font-weight="600">${escapeXml(params.leftLabel || 'Source Footage')}</text>
      <rect x="${halfW + marginX}" y="${marginY}" width="${Math.round(340 * Math.max(0.8, scale))}" height="${topH}" rx="12" fill="${bg}" fill-opacity="0.88" stroke="#27334D" stroke-width="1.5" />
      <text x="${halfW + marginX + 24}" y="${marginY + 50}" fill="${accent}" font-family="${fontFamily}" font-size="24" font-weight="600">${escapeXml(params.rightLabel || 'Composited Master')}</text>
    </svg>`;
  }

  if (templateId === 'credits') {
    const items = (params.items && params.items.length > 0 ? params.items : [
      { label: 'Direction & Edit', value: 'Studio Producer' },
      { label: 'Narration Voice', value: 'Kore Synthesis' },
      { label: 'Motion Graphics', value: 'FrameForge Compositor' },
    ]).slice(0, 6);
    const cardW = Math.min(width - marginX * 2, Math.round(980 * Math.max(0.8, scale)));
    const cardH = Math.round((220 + items.length * 64) * Math.max(0.8, scale));
    const x = Math.round((width - cardW) / 2);
    const y = Math.round((height - cardH) / 2);
    const rows = items
      .map(
        (item, idx) =>
          `<text x="${x + 56}" y="${y + 185 + idx * 58}" fill="${muted}" font-family="${monoFamily}" font-size="20">${escapeXml(item.label)}</text>
           <text x="${x + cardW - 56}" y="${y + 185 + idx * 58}" text-anchor="end" fill="${fg}" font-family="${fontFamily}" font-size="24" font-weight="600">${escapeXml(item.value)}</text>`,
      )
      .join('');
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
      <rect x="${x}" y="${y}" width="${cardW}" height="${cardH}" rx="20" fill="${bg}" fill-opacity="0.94" stroke="#27334D" stroke-width="2" />
      <text x="${x + 56}" y="${y + 64}" fill="${accent}" font-family="${monoFamily}" font-size="18" font-weight="600" letter-spacing="2">${escapeXml(params.kicker)}</text>
      <text x="${x + 56}" y="${y + 114}" fill="${fg}" font-family="${fontFamily}" font-size="40" font-weight="700">${escapeXml(params.title)}</text>
      <line x1="${x + 56}" y1="${y + 138}" x2="${x + cardW - 56}" y2="${y + 138}" stroke="#27334D" stroke-width="1.5" />
      ${rows}
    </svg>`;
  }

  // opening_title, chapter_intro, end_card
  const cardW = Math.min(width - marginX * 2, Math.round(1260 * Math.max(0.8, scale)));
  const cardH = Math.round(380 * Math.max(0.8, scale));
  const x = Math.round((width - cardW) / 2);
  const y = Math.round((height - cardH) / 2);
  const lines = wrapLines(params.title, width < height ? 22 : 34);
  const lineH = Math.round(fontBase * 1.18);
  const titleSvg = lines
    .map(
      (line, i) =>
        `<text x="${width / 2}" y="${y + 165 + i * lineH}" text-anchor="middle" fill="${fg}" font-family="${fontFamily}" font-size="${fontBase}" font-weight="700">${escapeXml(line)}</text>`,
    )
    .join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <rect x="${x}" y="${y}" width="${cardW}" height="${cardH}" rx="22" fill="${bg}" fill-opacity="0.90" stroke="#27334D" stroke-width="2" />
    <rect x="${width / 2 - 40}" y="${y + 54}" width="80" height="4" rx="2" fill="${accent}" />
    <text x="${width / 2}" y="${y + 92}" text-anchor="middle" fill="${accent}" font-family="${monoFamily}" font-size="${Math.round(18 * Math.max(0.8, scale))}" font-weight="600" letter-spacing="3">${escapeXml(params.kicker)}</text>
    ${titleSvg}
    <text x="${width / 2}" y="${y + cardH - 52}" text-anchor="middle" fill="${muted}" font-family="${fontFamily}" font-size="${Math.round(24 * Math.max(0.8, scale))}">${escapeXml(params.subtitle)}</text>
  </svg>`;
}

export async function rasterizeMotionGraphicPng(
  templateId: MotionTemplateId,
  params: MotionTemplateParams,
  width: number,
  height: number,
  outPngPath: string,
): Promise<void> {
  const svg = buildMotionTemplateSvg(templateId, params, width, height);
  await sharp(Buffer.from(svg, 'utf-8')).png().toFile(outPngPath);
}
