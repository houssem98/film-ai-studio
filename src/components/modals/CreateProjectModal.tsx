import { useState } from 'react';
import { X } from 'lucide-react';
import type { AspectRatio, Project, TargetPlatform } from '../../types/studio.ts';

interface CreateProjectModalProps {
  open: boolean;
  onClose: () => void;
  onCreate: (payload: {
    title: string;
    description: string;
    targetPlatform: TargetPlatform;
    aspectRatio: AspectRatio;
    targetDurationSeconds: number;
    language: string;
    creativeBrief: string;
  }) => Promise<void>;
}

const PLATFORM_OPTIONS: Array<{
  id: TargetPlatform;
  label: string;
  ratio: AspectRatio;
  duration: number;
}> = [
  { id: 'youtube', label: 'YouTube Landscape', ratio: '16:9', duration: 90 },
  { id: 'vertical_short', label: 'Vertical Short', ratio: '9:16', duration: 45 },
  { id: 'square_social', label: 'Square Social', ratio: '1:1', duration: 30 },
  { id: 'custom', label: 'Custom Master', ratio: '16:9', duration: 120 },
];

export function CreateProjectModal({ open, onClose, onCreate }: CreateProjectModalProps) {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [targetPlatform, setTargetPlatform] = useState<TargetPlatform>('youtube');
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>('16:9');
  const [targetDurationSeconds, setTargetDurationSeconds] = useState(60);
  const [language, setLanguage] = useState('en');
  const [creativeBrief, setCreativeBrief] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const handlePlatformChange = (platform: TargetPlatform) => {
    setTargetPlatform(platform);
    const matched = PLATFORM_OPTIONS.find((p) => p.id === platform);
    if (matched) {
      setAspectRatio(matched.ratio);
      setTargetDurationSeconds(matched.duration);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      setError('Enter a project title.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await onCreate({
        title: title.trim(),
        description: description.trim(),
        targetPlatform,
        aspectRatio,
        targetDurationSeconds,
        language,
        creativeBrief: creativeBrief.trim(),
      });
      setTitle('');
      setDescription('');
      setCreativeBrief('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create project.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="create-project-title"
        className="w-full max-w-xl rounded-2xl border border-[#27334D] bg-[#11182B] p-6 shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-[#27334D] pb-4">
          <div>
            <h2 id="create-project-title" className="font-display text-lg font-semibold text-[#F4F7FF]">
              Create Video Project
            </h2>
            <p className="mt-0.5 text-xs text-[#91A2C0]">
              Configure output framing, duration target, and editorial brief.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-lg p-2 text-[#91A2C0] hover:bg-[#151F35] hover:text-[#F4F7FF] transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          {error ? (
            <div className="rounded-xl border border-[#F07878]/40 bg-[#F07878]/10 px-4 py-2.5 text-xs text-[#F07878]">
              {error}
            </div>
          ) : null}

          <div>
            <label htmlFor="project-title-input" className="block text-xs font-medium text-[#91A2C0]">
              Project Name
            </label>
            <input
              id="project-title-input"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Alpine Observatory Documentary"
              className="mt-1.5 w-full rounded-xl border border-[#27334D] bg-[#0B1020] px-3.5 py-2.5 text-sm text-[#F4F7FF] placeholder-[#91A2C0]/50 focus:border-[#78A9FF] focus:outline-none"
              autoFocus
            />
          </div>

          <div>
            <label htmlFor="project-desc-input" className="block text-xs font-medium text-[#91A2C0]">
              Description (optional)
            </label>
            <input
              id="project-desc-input"
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Short summary for your studio library"
              className="mt-1.5 w-full rounded-xl border border-[#27334D] bg-[#0B1020] px-3.5 py-2.5 text-sm text-[#F4F7FF] placeholder-[#91A2C0]/50 focus:border-[#78A9FF] focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-[#91A2C0]">Target Format</label>
              <div className="mt-1.5 grid grid-cols-2 gap-2">
                {PLATFORM_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => handlePlatformChange(opt.id)}
                    className={`rounded-xl border px-3 py-2 text-left text-xs transition-colors ${
                      targetPlatform === opt.id
                        ? 'border-[#78A9FF] bg-[#78A9FF]/15 text-[#F4F7FF]'
                        : 'border-[#27334D] bg-[#0B1020] text-[#91A2C0] hover:border-[#78A9FF]/40'
                    }`}
                  >
                    <div className="font-medium truncate">{opt.label}</div>
                    <div className="mt-0.5 font-mono text-[11px] opacity-80">{opt.ratio}</div>
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-3">
              <div>
                <label htmlFor="project-ratio-select" className="block text-xs font-medium text-[#91A2C0]">
                  Aspect Ratio
                </label>
                <select
                  id="project-ratio-select"
                  value={aspectRatio}
                  onChange={(e) => setAspectRatio(e.target.value as AspectRatio)}
                  className="mt-1.5 w-full rounded-xl border border-[#27334D] bg-[#0B1020] px-3 py-2 text-sm text-[#F4F7FF] focus:border-[#78A9FF] focus:outline-none"
                >
                  <option value="16:9">16:9 Landscape</option>
                  <option value="9:16">9:16 Vertical</option>
                  <option value="1:1">1:1 Square</option>
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="project-duration-input" className="block text-xs font-medium text-[#91A2C0]">
                    Target Sec
                  </label>
                  <input
                    id="project-duration-input"
                    type="number"
                    min={5}
                    max={1800}
                    value={targetDurationSeconds}
                    onChange={(e) => setTargetDurationSeconds(Number(e.target.value) || 60)}
                    className="mt-1.5 w-full rounded-xl border border-[#27334D] bg-[#0B1020] px-3 py-2 font-mono text-sm tabular-nums text-[#F4F7FF] focus:border-[#78A9FF] focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="project-lang-select" className="block text-xs font-medium text-[#91A2C0]">
                    Language
                  </label>
                  <select
                    id="project-lang-select"
                    value={language}
                    onChange={(e) => setLanguage(e.target.value)}
                    className="mt-1.5 w-full rounded-xl border border-[#27334D] bg-[#0B1020] px-3 py-2 text-sm text-[#F4F7FF] focus:border-[#78A9FF] focus:outline-none"
                  >
                    <option value="en">English</option>
                    <option value="es">Spanish</option>
                    <option value="fr">French</option>
                    <option value="de">German</option>
                    <option value="ja">Japanese</option>
                  </select>
                </div>
              </div>
            </div>
          </div>

          <div>
            <label htmlFor="project-brief-input" className="block text-xs font-medium text-[#91A2C0]">
              Creative Brief (optional)
            </label>
            <textarea
              id="project-brief-input"
              rows={3}
              value={creativeBrief}
              onChange={(e) => setCreativeBrief(e.target.value)}
              placeholder="Tone, audience, key takeaways, or visual pacing notes for AI analysis and storyboarding..."
              className="mt-1.5 w-full rounded-xl border border-[#27334D] bg-[#0B1020] px-3.5 py-2.5 text-sm text-[#F4F7FF] placeholder-[#91A2C0]/50 focus:border-[#78A9FF] focus:outline-none"
            />
          </div>

          <div className="flex items-center justify-end gap-3 border-t border-[#27334D] pt-4">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-[#27334D] px-4 py-2 text-xs font-medium text-[#91A2C0] hover:bg-[#151F35] hover:text-[#F4F7FF] transition-colors whitespace-nowrap"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-xl bg-[#78A9FF] px-5 py-2 text-xs font-semibold text-[#0B1020] hover:bg-[#8FB8FF] disabled:opacity-60 transition-colors whitespace-nowrap"
            >
              {submitting ? 'Creating...' : 'Create Project'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
