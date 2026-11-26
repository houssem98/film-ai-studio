import { useState } from 'react';
import { CheckCircle2, Download, Play, X } from 'lucide-react';
import type { MediaAsset, RenderJob } from '../../types/studio.ts';
import { formatBytes, formatTimecode } from '../../utils/timecode.ts';

interface ExportHistoryPageProps {
  exportsList: Array<{ renderJob: RenderJob; asset: MediaAsset | null }>;
  loading: boolean;
}

export function ExportHistoryPage({ exportsList, loading }: ExportHistoryPageProps) {
  const [playingExport, setPlayingExport] = useState<{
    job: RenderJob;
    asset: MediaAsset;
  } | null>(null);

  return (
    <div className="mx-auto max-w-7xl space-y-6 p-6 lg:p-8">
      <div className="border-b border-[#27334D] pb-5">
        <h1 className="font-display text-2xl font-bold text-[#F4F7FF]">Export History</h1>
        <p className="mt-1 text-sm text-[#91A2C0]">
          Completed, probe-verified MP4 masters stored in your private export vault.
        </p>
      </div>

      {loading ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {[1, 2].map((i) => (
            <div key={i} className="h-44 animate-pulse rounded-2xl border border-[#27334D] bg-[#11182B]" />
          ))}
        </div>
      ) : exportsList.length === 0 ? (
        <div className="rounded-2xl border border-[#27334D] bg-[#11182B] px-6 py-14 text-center">
          <h3 className="font-display text-base font-semibold text-[#F4F7FF]">
            No completed MP4 exports yet
          </h3>
          <p className="mt-1 text-xs text-[#91A2C0]">
            Completed renders appear here after passing H.264/AAC stream and dimension verification.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {exportsList.map(({ renderJob, asset }) => {
            const report = renderJob.verificationReport;
            return (
              <div
                key={renderJob.id}
                className="flex flex-col justify-between overflow-hidden rounded-2xl border border-[#27334D] bg-[#11182B]"
              >
                <div className="flex gap-4 p-5">
                  <div className="relative h-28 w-44 shrink-0 overflow-hidden rounded-xl border border-[#27334D] bg-[#0B1020]">
                    {asset?.thumbnailUrl ? (
                      <img
                        src={asset.thumbnailUrl}
                        alt={renderJob.projectTitle || 'Export'}
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover"
                      />
                    ) : null}
                    {asset ? (
                      <button
                        type="button"
                        onClick={() => setPlayingExport({ job: renderJob, asset })}
                        aria-label="Play exported video"
                        className="absolute inset-0 flex items-center justify-center bg-black/40 opacity-90 hover:bg-black/25 transition-colors"
                      >
                        <span className="flex h-10 w-10 items-center justify-center rounded-full bg-[#F4F7FF] text-[#0B1020]">
                          <Play className="ml-0.5 h-4 w-4" />
                        </span>
                      </button>
                    ) : null}
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 text-xs text-[#47C6A5]">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      <span>Verified MP4</span>
                    </div>
                    <h3 className="mt-1 truncate font-display text-base font-semibold text-[#F4F7FF]">
                      {renderJob.projectTitle || renderJob.projectId}
                    </h3>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5 font-mono text-[11px] tabular-nums text-[#91A2C0]">
                      <span>
                        {report?.width ?? renderJob.exportSettings.width}×
                        {report?.height ?? renderJob.exportSettings.height}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{formatTimecode(report?.durationSeconds ?? asset?.durationSeconds ?? 0)}</span>
                      <span aria-hidden="true">·</span>
                      <span>{formatBytes(report?.fileSizeBytes ?? asset?.sizeBytes ?? 0)}</span>
                    </div>
                    <div className="mt-1 font-mono text-[11px] text-[#91A2C0]">
                      {report?.videoCodec || 'h264'} / {report?.audioCodec || 'aac'} ·{' '}
                      {renderJob.completedAt
                        ? new Date(renderJob.completedAt).toLocaleString()
                        : ''}
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between border-t border-[#27334D] bg-[#0B1020]/40 px-5 py-3">
                  {asset ? (
                    <button
                      type="button"
                      onClick={() => setPlayingExport({ job: renderJob, asset })}
                      className="text-xs font-medium text-[#78A9FF] hover:underline"
                    >
                      Play Verified Export
                    </button>
                  ) : (
                    <span className="text-xs text-[#91A2C0]">Asset unavailable</span>
                  )}
                  {renderJob.downloadUrl ? (
                    <a
                      href={renderJob.downloadUrl}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-[#78A9FF] px-3.5 py-1.5 text-xs font-semibold text-[#0B1020] hover:bg-[#8FB8FF]"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Download MP4
                    </a>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {playingExport ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
          <div className="w-full max-w-4xl rounded-2xl border border-[#27334D] bg-[#11182B] p-6">
            <div className="flex items-center justify-between border-b border-[#27334D] pb-3">
              <div>
                <h3 className="font-display text-base font-semibold text-[#F4F7FF]">
                  {playingExport.job.projectTitle} — Export Master
                </h3>
                <p className="font-mono text-xs tabular-nums text-[#91A2C0]">
                  {playingExport.asset.width}×{playingExport.asset.height} ·{' '}
                  {formatTimecode(playingExport.asset.durationSeconds)} ·{' '}
                  {formatBytes(playingExport.asset.sizeBytes)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPlayingExport(null)}
                className="rounded-lg p-2 text-[#91A2C0] hover:text-[#F4F7FF]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-4 overflow-hidden rounded-xl bg-[#0B1020]">
              <video
                src={playingExport.asset.streamUrl}
                controls
                autoPlay
                className="max-h-[480px] w-full"
              />
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
