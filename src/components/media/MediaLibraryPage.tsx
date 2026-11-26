import { useRef, useState } from 'react';
import {
  FileAudio,
  FileImage,
  FileText,
  FileVideo,
  RotateCcw,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react';
import { api } from '../../services/api.ts';
import type { MediaAsset, MediaType, Project } from '../../types/studio.ts';
import { formatBytes, formatTimecode } from '../../utils/timecode.ts';

interface MediaLibraryPageProps {
  projects: Project[];
  activeProjectId: string | null;
  onSelectProject: (projectId: string) => void;
  assets: MediaAsset[];
  onRefresh: () => Promise<void>;
  onOpenInStudio: (projectId: string) => void;
}

interface UploadTask {
  id: string;
  file: File;
  filename: string;
  progress: number;
  status: 'uploading' | 'completed' | 'failed' | 'cancelled';
  error?: string;
  abort?: () => void;
}

const MEDIA_FILTERS: Array<{ id: 'all' | MediaType; label: string }> = [
  { id: 'all', label: 'All Media' },
  { id: 'video', label: 'Video' },
  { id: 'audio', label: 'Audio' },
  { id: 'image', label: 'Images' },
  { id: 'narration', label: 'Narration' },
  { id: 'export', label: 'Exports' },
];

export function MediaLibraryPage({
  projects,
  activeProjectId,
  onSelectProject,
  assets,
  onRefresh,
  onOpenInStudio,
}: MediaLibraryPageProps) {
  const targetProjectId = activeProjectId ?? projects[0]?.id ?? null;
  const [filterType, setFilterType] = useState<'all' | MediaType>('all');
  const [uploads, setUploads] = useState<UploadTask[]>([]);
  const [dragging, setDragging] = useState(false);
  const [previewAsset, setPreviewAsset] = useState<MediaAsset | null>(null);
  const [transcriptText, setTranscriptText] = useState<string | null>(null);
  const [transcribingId, setTranscribingId] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const visibleAssets = assets.filter((a) => {
    if (filterType !== 'all' && a.type !== filterType) return false;
    return true;
  });

  const startUploadFile = (file: File, projectId: string) => {
    const taskId = `up_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const { promise, abort } = api.uploadMediaWithProgress(projectId, file, (pct) => {
      setUploads((prev) =>
        prev.map((u) => (u.id === taskId ? { ...u, progress: pct } : u)),
      );
    });

    setUploads((prev) => [
      {
        id: taskId,
        file,
        filename: file.name,
        progress: 0,
        status: 'uploading',
        abort,
      },
      ...prev,
    ]);

    promise
      .then(async () => {
        setUploads((prev) =>
          prev.map((u) =>
            u.id === taskId ? { ...u, progress: 100, status: 'completed' } : u,
          ),
        );
        await onRefresh();
      })
      .catch((err) => {
        const msg = err instanceof Error ? err.message : 'Upload failed';
        setUploads((prev) =>
          prev.map((u) =>
            u.id === taskId
              ? {
                  ...u,
                  status: msg.toLowerCase().includes('cancel') ? 'cancelled' : 'failed',
                  error: msg,
                }
              : u,
          ),
        );
      });
  };

  const handleFiles = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    if (!targetProjectId) {
      setErrorBanner('Create or select a project before uploading media.');
      return;
    }
    setErrorBanner(null);
    for (const file of Array.from(fileList)) {
      startUploadFile(file, targetProjectId);
    }
  };

  const handleDelete = async (assetId: string) => {
    setErrorBanner(null);
    try {
      await api.deleteMedia(assetId);
      if (previewAsset?.id === assetId) setPreviewAsset(null);
      await onRefresh();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to delete asset.');
    }
  };

  const handleTranscribe = async (asset: MediaAsset) => {
    setTranscribingId(asset.id);
    setErrorBanner(null);
    try {
      const res = await api.transcribeAsset(asset.projectId, asset.id);
      setPreviewAsset(asset);
      setTranscriptText(res.transcript || res.note || 'No spoken dialogue detected.');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Transcription failed.');
    } finally {
      setTranscribingId(null);
    }
  };

  return (
    <div className="mx-auto max-w-7xl space-y-6 p-6 lg:p-8">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#27334D] pb-5">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#F4F7FF]">Media Library</h1>
          <p className="mt-1 text-sm text-[#91A2C0]">
            Upload MP4/MOV video, MP3/WAV audio, and PNG/JPG/WebP images with automated metadata and thumbnail extraction.
          </p>
        </div>

        {projects.length > 0 ? (
          <div className="flex items-center gap-3">
            <label htmlFor="upload-project-select" className="text-xs text-[#91A2C0]">
              Upload target:
            </label>
            <select
              id="upload-project-select"
              value={targetProjectId ?? ''}
              onChange={(e) => onSelectProject(e.target.value)}
              className="rounded-xl border border-[#27334D] bg-[#11182B] px-3 py-2 text-xs text-[#F4F7FF] focus:border-[#78A9FF] focus:outline-none"
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                </option>
              ))}
            </select>
          </div>
        ) : null}
      </div>

      {errorBanner ? (
        <div className="flex items-center justify-between rounded-xl border border-[#F07878]/40 bg-[#F07878]/10 px-4 py-3 text-xs text-[#F07878]">
          <span>{errorBanner}</span>
          <button type="button" onClick={() => setErrorBanner(null)}>
            <X className="h-4 w-4" />
          </button>
        </div>
      ) : null}

      {/* Upload Dropzone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          handleFiles(e.dataTransfer.files);
        }}
        className={`flex flex-col items-center justify-center rounded-2xl border border-dashed px-6 py-9 text-center transition-colors ${
          dragging
            ? 'border-[#78A9FF] bg-[#78A9FF]/10'
            : 'border-[#27334D] bg-[#11182B] hover:border-[#78A9FF]/50'
        }`}
      >
        <UploadCloud className="h-8 w-8 text-[#78A9FF]" />
        <h2 className="mt-3 font-display text-base font-semibold text-[#F4F7FF]">
          Drop source footage, audio, or images here
        </h2>
        <p className="mt-1 text-xs text-[#91A2C0]">
          Supports MP4, MOV, MP3, WAV, PNG, JPG, WebP up to 500 MB per file. Private vault storage with duplicate detection.
        </p>
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept=".mp4,.mov,.mp3,.wav,.png,.jpg,.jpeg,.webp"
          className="hidden"
          onChange={(e) => {
            handleFiles(e.target.files);
            e.target.value = '';
          }}
        />
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="mt-4 rounded-xl bg-[#78A9FF] px-4 py-2 text-xs font-semibold text-[#0B1020] hover:bg-[#8FB8FF] transition-colors"
        >
          Select Media Files
        </button>
      </div>

      {/* Active Upload Progress List */}
      {uploads.length > 0 ? (
        <div className="space-y-2 rounded-2xl border border-[#27334D] bg-[#11182B] p-4">
          <div className="flex items-center justify-between text-xs font-medium text-[#91A2C0]">
            <span>Upload Queue</span>
            <button
              type="button"
              onClick={() => setUploads((prev) => prev.filter((u) => u.status === 'uploading'))}
              className="text-[#78A9FF] hover:underline"
            >
              Clear finished
            </button>
          </div>
          {uploads.map((u) => (
            <div key={u.id} className="flex items-center gap-4 border-t border-[#27334D] pt-2.5 text-xs">
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between">
                  <span className="truncate font-medium text-[#F4F7FF]">{u.filename}</span>
                  <span className="font-mono tabular-nums text-[#91A2C0]">
                    {u.status === 'uploading' ? `${u.progress}%` : u.status}
                  </span>
                </div>
                {u.status === 'uploading' ? (
                  <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[#0B1020]">
                    <div
                      className="h-full rounded-full bg-[#78A9FF] transition-all"
                      style={{ width: `${u.progress}%` }}
                    />
                  </div>
                ) : null}
                {u.error ? <div className="mt-1 text-[11px] text-[#F07878]">{u.error}</div> : null}
              </div>
              {u.status === 'uploading' && u.abort ? (
                <button
                  type="button"
                  onClick={() => u.abort?.()}
                  className="rounded-lg border border-[#27334D] px-2.5 py-1 text-[11px] text-[#91A2C0] hover:text-[#F4F7FF]"
                >
                  Cancel
                </button>
              ) : null}
              {(u.status === 'failed' || u.status === 'cancelled') && targetProjectId ? (
                <button
                  type="button"
                  onClick={() => {
                    setUploads((prev) => prev.filter((item) => item.id !== u.id));
                    startUploadFile(u.file, targetProjectId);
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#27334D] px-2.5 py-1 text-[11px] text-[#78A9FF]"
                >
                  <RotateCcw className="h-3 w-3" /> Retry
                </button>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}

      {/* Type Filter Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-1 rounded-xl border border-[#27334D] bg-[#11182B] p-1">
          {MEDIA_FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setFilterType(f.id)}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                filterType === f.id
                  ? 'bg-[#151F35] text-[#F4F7FF]'
                  : 'text-[#91A2C0] hover:text-[#F4F7FF]'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
        <div className="font-mono text-xs tabular-nums text-[#91A2C0]">
          {visibleAssets.length} assets
        </div>
      </div>

      {/* Asset Grid */}
      {visibleAssets.length === 0 ? (
        <div className="rounded-2xl border border-[#27334D] bg-[#11182B] px-6 py-12 text-center">
          <h3 className="font-display text-base font-semibold text-[#F4F7FF]">No media assets found</h3>
          <p className="mt-1 text-xs text-[#91A2C0]">
            Upload video, audio, or image files above to inspect technical metadata and use them in your timeline.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {visibleAssets.map((asset) => {
            const Icon =
              asset.type === 'video' || asset.type === 'export'
                ? FileVideo
                : asset.type === 'audio' || asset.type === 'narration'
                  ? FileAudio
                  : FileImage;

            return (
              <div
                key={asset.id}
                className="flex flex-col justify-between overflow-hidden rounded-2xl border border-[#27334D] bg-[#11182B]"
              >
                <button
                  type="button"
                  onClick={() => {
                    setPreviewAsset(asset);
                    setTranscriptText(null);
                  }}
                  className="relative aspect-video w-full overflow-hidden bg-[#0B1020] text-left"
                >
                  {asset.thumbnailUrl ? (
                    <img
                      src={asset.thumbnailUrl}
                      alt={asset.originalFilename}
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center">
                      <Icon className="h-9 w-9 text-[#78A9FF]/70" />
                    </div>
                  )}
                  <div className="absolute inset-0 bg-gradient-to-t from-[#0B1020]/80 via-transparent to-transparent" />
                  <div className="absolute bottom-2.5 left-3 right-3 flex items-center justify-between font-mono text-[11px] tabular-nums text-[#F4F7FF]">
                    <span className="uppercase">{asset.type}</span>
                    <span>
                      {asset.durationSeconds > 0 ? formatTimecode(asset.durationSeconds) : 'Still'}
                    </span>
                  </div>
                </button>

                <div className="p-4">
                  <div className="truncate text-sm font-semibold text-[#F4F7FF]">
                    {asset.originalFilename}
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5 font-mono text-[11px] tabular-nums text-[#91A2C0]">
                    {asset.width > 0 ? (
                      <>
                        <span>
                          {asset.width}×{asset.height}
                        </span>
                        <span aria-hidden="true">·</span>
                      </>
                    ) : null}
                    {asset.frameRate > 0 ? (
                      <>
                        <span>{asset.frameRate} fps</span>
                        <span aria-hidden="true">·</span>
                      </>
                    ) : null}
                    <span>{asset.videoCodec || asset.audioCodec || asset.mimeType}</span>
                    <span aria-hidden="true">·</span>
                    <span>{formatBytes(asset.sizeBytes)}</span>
                  </div>

                  <div className="mt-3 flex items-center justify-between border-t border-[#27334D] pt-3">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onOpenInStudio(asset.projectId)}
                        className="rounded-lg bg-[#151F35] px-2.5 py-1.5 text-xs font-medium text-[#F4F7FF] hover:bg-[#1E2B48]"
                      >
                        Use in Studio
                      </button>
                      {asset.hasAudio || asset.type === 'audio' || asset.type === 'narration' ? (
                        <button
                          type="button"
                          disabled={transcribingId === asset.id}
                          onClick={() => handleTranscribe(asset)}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#27334D] px-2.5 py-1.5 text-xs text-[#91A2C0] hover:text-[#F4F7FF]"
                        >
                          <FileText className="h-3 w-3 text-[#78A9FF]" />
                          {transcribingId === asset.id ? 'Transcribing...' : 'Transcribe'}
                        </button>
                      ) : null}
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDelete(asset.id)}
                      aria-label={`Delete ${asset.originalFilename}`}
                      className="rounded-lg p-1.5 text-[#91A2C0] hover:bg-[#F07878]/15 hover:text-[#F07878]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Preview Modal */}
      {previewAsset ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="w-full max-w-3xl rounded-2xl border border-[#27334D] bg-[#11182B] p-6">
            <div className="flex items-center justify-between border-b border-[#27334D] pb-3">
              <div className="min-w-0">
                <h3 className="truncate font-display text-base font-semibold text-[#F4F7FF]">
                  {previewAsset.originalFilename}
                </h3>
                <p className="font-mono text-xs tabular-nums text-[#91A2C0]">
                  {previewAsset.width > 0 ? `${previewAsset.width}×${previewAsset.height} · ` : ''}
                  {formatTimecode(previewAsset.durationSeconds)} · {formatBytes(previewAsset.sizeBytes)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPreviewAsset(null)}
                className="rounded-lg p-2 text-[#91A2C0] hover:text-[#F4F7FF]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 overflow-hidden rounded-xl bg-[#0B1020]">
              {previewAsset.type === 'video' || previewAsset.type === 'export' ? (
                <video
                  src={previewAsset.streamUrl}
                  controls
                  className="max-h-[420px] w-full"
                />
              ) : previewAsset.type === 'audio' || previewAsset.type === 'narration' ? (
                <div className="p-8">
                  <audio src={previewAsset.streamUrl} controls className="w-full" />
                </div>
              ) : (
                <img
                  src={previewAsset.streamUrl}
                  alt={previewAsset.originalFilename}
                  referrerPolicy="no-referrer"
                  className="mx-auto max-h-[420px] object-contain"
                />
              )}
            </div>

            {transcriptText !== null ? (
              <div className="mt-4 rounded-xl border border-[#27334D] bg-[#0B1020] p-4">
                <div className="text-xs font-semibold text-[#78A9FF]">Extracted Transcript</div>
                <p className="mt-1.5 whitespace-pre-wrap text-xs leading-relaxed text-[#F4F7FF]">
                  {transcriptText}
                </p>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
