import { useState } from 'react';
import { Eye, Plus } from 'lucide-react';
import { MOTION_TEMPLATES } from '../../constants/templates.ts';
import type {
  AspectRatio,
  MotionTemplateDefinition,
  MotionTemplateParams,
} from '../../types/studio.ts';
import { MotionGraphicPreview } from '../graphics/MotionGraphicPreview.tsx';

interface TemplatesPageProps {
  hasActiveProject: boolean;
  projectAspectRatio: AspectRatio;
  onInsertTemplate: (template: MotionTemplateDefinition, params: MotionTemplateParams) => Promise<void>;
}

export function TemplatesPage({
  hasActiveProject,
  projectAspectRatio,
  onInsertTemplate,
}: TemplatesPageProps) {
  const [selected, setSelected] = useState<MotionTemplateDefinition>(MOTION_TEMPLATES[0]);
  const [params, setParams] = useState<MotionTemplateParams>({ ...MOTION_TEMPLATES[0].defaultParams });
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>(projectAspectRatio);
  const [showSafeGuides, setShowSafeGuides] = useState(true);
  const [inserting, setInserting] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const selectTemplate = (tpl: MotionTemplateDefinition) => {
    setSelected(tpl);
    setParams({ ...tpl.defaultParams });
    setFeedback(null);
  };

  const handleInsert = async () => {
    if (!hasActiveProject) return;
    setInserting(true);
    setFeedback(null);
    try {
      await onInsertTemplate(selected, params);
      setFeedback(`Inserted "${selected.name}" onto the active project's Motion GFX track.`);
    } finally {
      setInserting(false);
    }
  };

  const aspectClass =
    aspectRatio === '9:16'
      ? 'aspect-[9/16] max-h-[420px]'
      : aspectRatio === '1:1'
        ? 'aspect-square max-h-[400px]'
        : 'aspect-video w-full';

  return (
    <div className="mx-auto max-w-7xl space-y-6 p-6 lg:p-8">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#27334D] pb-5">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#F4F7FF]">Motion Graphics Templates</h1>
          <p className="mt-1 text-sm text-[#91A2C0]">
            Reusable compositions rendered live in preview and composited directly into final MP4 video frames.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {(['16:9', '9:16', '1:1'] as AspectRatio[]).map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => setAspectRatio(r)}
              className={`rounded-lg border px-3 py-1.5 font-mono text-xs transition-colors ${
                aspectRatio === r
                  ? 'border-[#78A9FF] bg-[#78A9FF]/15 text-[#F4F7FF]'
                  : 'border-[#27334D] bg-[#11182B] text-[#91A2C0]'
              }`}
            >
              {r}
            </button>
          ))}
          <button
            type="button"
            onClick={() => setShowSafeGuides((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs ${
              showSafeGuides
                ? 'border-[#47C6A5]/60 bg-[#47C6A5]/10 text-[#47C6A5]'
                : 'border-[#27334D] bg-[#11182B] text-[#91A2C0]'
            }`}
          >
            <Eye className="h-3.5 w-3.5" /> Safe Margins
          </button>
        </div>
      </div>

      {feedback ? (
        <div className="rounded-xl border border-[#47C6A5]/40 bg-[#47C6A5]/10 px-4 py-2.5 text-xs text-[#47C6A5]">
          {feedback}
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Template list */}
        <div className="space-y-2 lg:col-span-4">
          {MOTION_TEMPLATES.map((tpl, idx) => (
            <button
              key={tpl.id}
              type="button"
              onClick={() => selectTemplate(tpl)}
              className={`w-full rounded-xl border p-3.5 text-left transition-colors ${
                selected.id === tpl.id
                  ? 'border-[#78A9FF] bg-[#151F35]'
                  : 'border-[#27334D] bg-[#11182B] hover:border-[#78A9FF]/40'
              }`}
            >
              <div className="flex items-center justify-between text-xs">
                <span className="font-mono text-[#78A9FF]">
                  {String(idx + 1).padStart(2, '0')} · {tpl.category}
                </span>
                <span className="font-mono tabular-nums text-[#91A2C0]">
                  {tpl.defaultDurationSeconds}s
                </span>
              </div>
              <div className="mt-1 font-display text-sm font-semibold text-[#F4F7FF]">
                {tpl.name}
              </div>
              <div className="mt-0.5 text-xs text-[#91A2C0] line-clamp-2">{tpl.description}</div>
            </button>
          ))}
        </div>

        {/* Live Stage + Parameter Controls */}
        <div className="space-y-5 lg:col-span-8">
          <div className="flex items-center justify-center rounded-2xl border border-[#27334D] bg-[#11182B] p-6">
            <div
              className={`relative mx-auto overflow-hidden rounded-xl border border-[#27334D] bg-gradient-to-br from-[#0B1020] via-[#13223F] to-[#0B1020] ${aspectClass}`}
            >
              <MotionGraphicPreview
                templateId={selected.id}
                params={params}
                aspectRatio={aspectRatio}
                showSafeGuides={showSafeGuides}
              />
            </div>
          </div>

          <div className="rounded-2xl border border-[#27334D] bg-[#11182B] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#27334D] pb-3">
              <div>
                <h2 className="font-display text-base font-semibold text-[#F4F7FF]">
                  {selected.name} Parameters
                </h2>
                <p className="text-xs text-[#91A2C0]">Customize copy, palette, and safe margin framing.</p>
              </div>
              <button
                type="button"
                disabled={!hasActiveProject || inserting}
                onClick={handleInsert}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#78A9FF] px-4 py-2 text-xs font-semibold text-[#0B1020] hover:bg-[#8FB8FF] disabled:opacity-50 whitespace-nowrap"
              >
                <Plus className="h-3.5 w-3.5" />
                {!hasActiveProject
                  ? 'Open a Project to Insert'
                  : inserting
                    ? 'Inserting...'
                    : 'Insert into Active Studio'}
              </button>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs text-[#91A2C0]">Kicker / Label</label>
                <input
                  type="text"
                  value={params.kicker}
                  onChange={(e) => setParams({ ...params, kicker: e.target.value })}
                  className="mt-1 w-full rounded-xl border border-[#27334D] bg-[#0B1020] px-3 py-2 text-xs text-[#F4F7FF]"
                />
              </div>
              <div>
                <label className="block text-xs text-[#91A2C0]">Primary Title / Text</label>
                <input
                  type="text"
                  value={params.title}
                  onChange={(e) => setParams({ ...params, title: e.target.value })}
                  className="mt-1 w-full rounded-xl border border-[#27334D] bg-[#0B1020] px-3 py-2 text-xs text-[#F4F7FF]"
                />
              </div>
              <div>
                <label className="block text-xs text-[#91A2C0]">Subtitle / Attribution</label>
                <input
                  type="text"
                  value={params.subtitle}
                  onChange={(e) => setParams({ ...params, subtitle: e.target.value })}
                  className="mt-1 w-full rounded-xl border border-[#27334D] bg-[#0B1020] px-3 py-2 text-xs text-[#F4F7FF]"
                />
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-xs text-[#91A2C0]">Accent</label>
                  <input
                    type="color"
                    value={params.accentColor}
                    onChange={(e) => setParams({ ...params, accentColor: e.target.value })}
                    className="mt-1 h-9 w-full cursor-pointer rounded-lg border border-[#27334D] bg-[#0B1020] p-1"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#91A2C0]">Surface</label>
                  <input
                    type="color"
                    value={params.backgroundColor}
                    onChange={(e) => setParams({ ...params, backgroundColor: e.target.value })}
                    className="mt-1 h-9 w-full cursor-pointer rounded-lg border border-[#27334D] bg-[#0B1020] p-1"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#91A2C0]">Text</label>
                  <input
                    type="color"
                    value={params.textColor}
                    onChange={(e) => setParams({ ...params, textColor: e.target.value })}
                    className="mt-1 h-9 w-full cursor-pointer rounded-lg border border-[#27334D] bg-[#0B1020] p-1"
                  />
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
