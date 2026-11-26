import { useState } from 'react';
import { Film, X } from 'lucide-react';
import { defaultPresetForAspectRatio, EXPORT_PRESETS } from '../../constants/templates.ts';
import type { AspectRatio, ExportPresetId } from '../../types/studio.ts';
import { formatTimecode } from '../../utils/timecode.ts';

interface ExportModalProps {
  open: boolean;
  projectTitle: string;
  aspectRatio: AspectRatio;
  timelineDuration: number;
  clipCount: number;
  onClose: () => void;
  onStartRender: (presetId: ExportPresetId, burnSubtitles: boolean) => Promise<void>;
}

export function ExportModal({
  open,
  projectTitle,
  aspectRatio,
  timelineDuration,
  clipCount,
  onClose,
  onStartRender,
}: ExportModalProps) {
  const [presetId, setPresetId] = useState<ExportPresetId>(() =>
    defaultPresetForAspectRatio(aspectRatio),
  );
  const [burnSubtitles, setBurnSubtitles] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const presets = Object.values(EXPORT_PRESETS);

  const handleSubmit = async () => {
    if (timelineDuration <= 0.2 || clipCount === 0) {
      setError('Add at least one visible video, image, or graphic clip to the timeline before exporting.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await onStartRender(presetId, burnSubtitles);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to enqueue render job.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="export-modal-title"
        className="w-full max-w-lg rounded-2xl border border-[#27334D] bg-[#11182B] p-6 shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-[#27334D] pb-4">
          <div className="flex items-center gap-2.5">
            <Film className="h-5 w-5 text-[#78A9FF]" />
            <div>
              <h2 id="export-modal-title" className="font-display text-lg font-semibold text-[#F4F7FF]">
                Export MP4 Master
              </h2>
              <p className="text-xs text-[#91A2C0] truncate max-w-xs">
                {projectTitle} · <span className="font-mono tabular-nums">{formatTimecode(timelineDuration)}</span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close export modal"
            className="rounded-lg p-2 text-[#91A2C0] hover:bg-[#151F35] hover:text-[#F4F7FF] transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-5 space-y-4">
          {error ? (
            <div className="rounded-xl border border-[#F07878]/40 bg-[#F07878]/10 px-4 py-2.5 text-xs text-[#F07878]">
              {error}
            </div>
          ) : null}

          <div className="space-y-2">
            <div className="text-xs font-medium text-[#91A2C0]">Select Render Preset</div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {presets.map((p) => (
                <button
                  key={p.presetId}
                  type="button"
                  onClick={() => setPresetId(p.presetId)}
                  className={`rounded-xl border p-3 text-left transition-colors ${
                    presetId === p.presetId
                      ? 'border-[#78A9FF] bg-[#78A9FF]/15 text-[#F4F7FF]'
                      : 'border-[#27334D] bg-[#0B1020] text-[#91A2C0] hover:border-[#78A9FF]/40'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-[#F4F7FF]">{p.label}</span>
                    <span className="font-mono text-[11px] text-[#78A9FF]">{p.aspectRatio}</span>
                  </div>
                  <div className="mt-1 font-mono text-[11px] opacity-80">
                    {p.width}×{p.height} · {p.fps}fps
                  </div>
                </button>
              ))}
            </div>
          </div>

          <label className="flex items-center justify-between rounded-xl border border-[#27334D] bg-[#0B1020] px-4 py-3 cursor-pointer">
            <div>
              <div className="text-xs font-medium text-[#F4F7FF]">Burn Captions into Video</div>
              <div className="text-[11px] text-[#91A2C0]">
                Composite styled caption track directly onto MP4 frames
              </div>
            </div>
            <input
              type="checkbox"
              checked={burnSubtitles}
              onChange={(e) => setBurnSubtitles(e.target.checked)}
              className="h-4 w-4 accent-[#78A9FF]"
            />
          </label>

          <div className="rounded-xl border border-[#27334D] bg-[#0B1020]/60 px-4 py-3 text-xs text-[#91A2C0]">
            Renders execute asynchronously in the background FFmpeg worker. Output is probed for H.264/AAC container integrity before becoming downloadable.
          </div>
        </div>

        <div className="mt-6 flex items-center justify-end gap-3 border-t border-[#27334D] pt-4">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-[#27334D] px-4 py-2 text-xs font-medium text-[#91A2C0] hover:bg-[#151F35] hover:text-[#F4F7FF] transition-colors whitespace-nowrap"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={handleSubmit}
            className="rounded-xl bg-[#78A9FF] px-5 py-2 text-xs font-semibold text-[#0B1020] hover:bg-[#8FB8FF] disabled:opacity-60 transition-colors whitespace-nowrap"
          >
            {submitting ? 'Queuing Render...' : 'Start Background Render'}
          </button>
        </div>
      </div>
    </div>
  );
}
