import type { AspectRatio, MotionTemplateId, MotionTemplateParams } from '../../types/studio.ts';

interface MotionGraphicPreviewProps {
  templateId: MotionTemplateId;
  params: MotionTemplateParams;
  aspectRatio?: AspectRatio;
  showSafeGuides?: boolean;
  compact?: boolean;
}

export function MotionGraphicPreview({
  templateId,
  params,
  showSafeGuides = false,
  compact = false,
}: MotionGraphicPreviewProps) {
  const accent = params.accentColor || '#78A9FF';
  const bg = params.backgroundColor || '#0B1020';
  const fg = params.textColor || '#F4F7FF';
  const safe = `${params.safeMarginPercent ?? 8}%`;

  const renderContent = () => {
    if (templateId === 'lower_third') {
      return (
        <div
          className="absolute flex items-center gap-3 rounded-xl border border-[#27334D] px-4 py-3 shadow-lg"
          style={{
            left: safe,
            bottom: safe,
            maxWidth: '72%',
            backgroundColor: `${bg}EA`,
          }}
        >
          <div className="w-1 self-stretch rounded-full" style={{ backgroundColor: accent }} />
          <div className="min-w-0">
            <div
              className="font-mono text-[10px] font-semibold tracking-widest"
              style={{ color: accent }}
            >
              {params.kicker}
            </div>
            <div
              className={`font-display font-bold truncate ${compact ? 'text-sm' : 'text-lg'}`}
              style={{ color: fg }}
            >
              {params.title}
            </div>
            <div className={`text-[#91A2C0] truncate ${compact ? 'text-[11px]' : 'text-xs'}`}>
              {params.subtitle}
            </div>
          </div>
        </div>
      );
    }

    if (templateId === 'subtitle_style') {
      return (
        <div
          className="absolute left-1/2 -translate-x-1/2 rounded-xl border border-[#27334D] px-4 py-2 text-center"
          style={{
            bottom: safe,
            maxWidth: '84%',
            backgroundColor: `${bg}E0`,
          }}
        >
          <p
            className={`font-medium leading-snug ${compact ? 'text-xs' : 'text-sm md:text-base'}`}
            style={{ color: fg }}
          >
            {params.title}
          </p>
        </div>
      );
    }

    if (templateId === 'stats_card') {
      return (
        <div className="absolute inset-0 flex items-center justify-center p-6">
          <div
            className="w-full max-w-md rounded-2xl border border-[#27334D] p-5"
            style={{ backgroundColor: `${bg}EE` }}
          >
            <div className="font-mono text-[10px] font-semibold tracking-widest" style={{ color: accent }}>
              {params.kicker}
            </div>
            <div className="mt-2 flex items-baseline gap-2 font-mono tabular-nums">
              <span className={`font-bold ${compact ? 'text-3xl' : 'text-5xl'}`} style={{ color: fg }}>
                {params.metricValue || '98.4'}
              </span>
              <span className="text-lg font-semibold" style={{ color: accent }}>
                {params.metricUnit || '%'}
              </span>
            </div>
            <div className={`mt-2 font-display font-semibold ${compact ? 'text-sm' : 'text-lg'}`} style={{ color: fg }}>
              {params.title}
            </div>
            <div className="mt-1 text-xs text-[#91A2C0]">{params.subtitle}</div>
            {params.metricDelta ? (
              <div className="mt-2 font-mono text-[11px]" style={{ color: accent }}>
                {params.metricDelta}
              </div>
            ) : null}
          </div>
        </div>
      );
    }

    if (templateId === 'quote_card') {
      return (
        <div className="absolute inset-0 flex items-center justify-center p-6">
          <div
            className="w-full max-w-lg rounded-2xl border border-[#27334D] p-6"
            style={{ backgroundColor: `${bg}EC` }}
          >
            <div className="font-mono text-[10px] font-semibold tracking-widest" style={{ color: accent }}>
              {params.kicker}
            </div>
            <blockquote
              className={`mt-3 font-display font-semibold leading-snug ${compact ? 'text-sm' : 'text-xl'}`}
              style={{ color: fg }}
            >
              “{params.title}”
            </blockquote>
            <div className="mt-3 text-xs text-[#91A2C0]">{params.subtitle}</div>
          </div>
        </div>
      );
    }

    if (templateId === 'timeline_graphic') {
      const items = (params.items && params.items.length > 0
        ? params.items
        : [
            { label: '01 · Ingest', value: 'Metadata' },
            { label: '02 · Analyze', value: 'Scenes' },
            { label: '03 · Direct', value: 'Storyboard' },
            { label: '04 · Export', value: 'MP4' },
          ]
      ).slice(0, 4);

      return (
        <div className="absolute inset-x-0 flex justify-center px-6" style={{ bottom: safe }}>
          <div
            className="w-full rounded-2xl border border-[#27334D] p-4"
            style={{ backgroundColor: `${bg}EB` }}
          >
            <div className="font-mono text-[10px] font-semibold tracking-widest" style={{ color: accent }}>
              {params.kicker}
            </div>
            <div className={`mt-1 font-display font-bold ${compact ? 'text-xs' : 'text-base'}`} style={{ color: fg }}>
              {params.title}
            </div>
            <div className="relative mt-4 grid grid-cols-4 gap-2 pt-2">
              <div className="absolute left-6 right-6 top-3.5 h-0.5 bg-[#27334D]" />
              {items.map((item, idx) => (
                <div key={idx} className="relative flex flex-col items-center text-center">
                  <div className="h-3 w-3 rounded-full" style={{ backgroundColor: accent }} />
                  <div className="mt-1.5 font-mono text-[10px] font-medium" style={{ color: fg }}>
                    {item.label}
                  </div>
                  <div className="text-[10px] text-[#91A2C0]">{item.value}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      );
    }

    if (templateId === 'split_screen') {
      return (
        <div className="absolute inset-0">
          <div className="absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2" style={{ backgroundColor: accent }} />
          <div
            className="absolute rounded-lg border border-[#27334D] px-3 py-1.5 text-xs font-semibold"
            style={{ left: safe, top: safe, backgroundColor: `${bg}E0`, color: fg }}
          >
            {params.leftLabel || 'Original Footage'}
          </div>
          <div
            className="absolute rounded-lg border border-[#27334D] px-3 py-1.5 text-xs font-semibold"
            style={{ left: `calc(50% + ${safe})`, top: safe, backgroundColor: `${bg}E0`, color: accent }}
          >
            {params.rightLabel || 'Composited Master'}
          </div>
        </div>
      );
    }

    if (templateId === 'credits') {
      const items = (params.items && params.items.length > 0
        ? params.items
        : [
            { label: 'Direction & Edit', value: 'Studio Producer' },
            { label: 'Narration Voice', value: 'Kore Synthesis' },
            { label: 'Motion Graphics', value: 'FrameForge Compositor' },
          ]
      ).slice(0, 5);

      return (
        <div className="absolute inset-0 flex items-center justify-center p-6">
          <div
            className="w-full max-w-md rounded-2xl border border-[#27334D] p-5"
            style={{ backgroundColor: `${bg}F0` }}
          >
            <div className="font-mono text-[10px] font-semibold tracking-widest" style={{ color: accent }}>
              {params.kicker}
            </div>
            <div className={`mt-1 font-display font-bold ${compact ? 'text-base' : 'text-xl'}`} style={{ color: fg }}>
              {params.title}
            </div>
            <div className="mt-3 space-y-2 border-t border-[#27334D] pt-3">
              {items.map((it, idx) => (
                <div key={idx} className="flex items-center justify-between text-xs">
                  <span className="font-mono text-[#91A2C0]">{it.label}</span>
                  <span className="font-medium" style={{ color: fg }}>
                    {it.value}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      );
    }

    // opening_title, chapter_intro, end_card
    return (
      <div className="absolute inset-0 flex items-center justify-center p-6">
        <div
          className="w-full max-w-xl rounded-2xl border border-[#27334D] px-6 py-7 text-center"
          style={{ backgroundColor: `${bg}E6` }}
        >
          <div className="mx-auto mb-3 h-1 w-12 rounded-full" style={{ backgroundColor: accent }} />
          <div className="font-mono text-[10px] font-semibold tracking-[0.2em]" style={{ color: accent }}>
            {params.kicker}
          </div>
          <div
            className={`mt-2 font-display font-bold leading-tight ${compact ? 'text-lg' : 'text-2xl md:text-3xl'}`}
            style={{ color: fg }}
          >
            {params.title}
          </div>
          {params.subtitle ? (
            <div className={`mt-2 text-[#91A2C0] ${compact ? 'text-xs' : 'text-sm'}`}>
              {params.subtitle}
            </div>
          ) : null}
        </div>
      </div>
    );
  };

  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden">
      {renderContent()}
      {showSafeGuides ? (
        <div
          className="absolute border border-dashed border-[#78A9FF]/50"
          style={{ inset: safe }}
        />
      ) : null}
    </div>
  );
}
