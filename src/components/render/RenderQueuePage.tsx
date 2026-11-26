import { AlertTriangle, CheckCircle2, Download, RefreshCw, XCircle } from 'lucide-react';
import { api } from '../../services/api.ts';
import type { RenderJob } from '../../types/studio.ts';

interface RenderQueuePageProps {
  renderJobs: RenderJob[];
  loading: boolean;
  onRefresh: () => Promise<void>;
  onOpenExports: () => void;
}

export function RenderQueuePage({
  renderJobs,
  loading,
  onRefresh,
  onOpenExports,
}: RenderQueuePageProps) {
  const handleCancel = async (jobId: string) => {
    await api.cancelRenderJob(jobId);
    await onRefresh();
  };

  const handleRetry = async (jobId: string) => {
    await api.retryRenderJob(jobId);
    await onRefresh();
  };

  return (
    <div className="mx-auto max-w-7xl space-y-6 p-6 lg:p-8">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#27334D] pb-5">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#F4F7FF]">Render Queue</h1>
          <p className="mt-1 text-sm text-[#91A2C0]">
            Background FFmpeg and motion-graphics encoding pipeline with output verification.
          </p>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          className="inline-flex items-center gap-2 rounded-xl border border-[#27334D] bg-[#11182B] px-4 py-2 text-xs font-medium text-[#F4F7FF] hover:bg-[#151F35]"
        >
          <RefreshCw className="h-3.5 w-3.5 text-[#78A9FF]" />
          Refresh Queue
        </button>
      </div>

      {loading ? (
        <div className="space-y-3">
          {[1, 2].map((i) => (
            <div key={i} className="h-24 animate-pulse rounded-2xl border border-[#27334D] bg-[#11182B]" />
          ))}
        </div>
      ) : renderJobs.length === 0 ? (
        <div className="rounded-2xl border border-[#27334D] bg-[#11182B] px-6 py-14 text-center">
          <h3 className="font-display text-base font-semibold text-[#F4F7FF]">No render jobs queued</h3>
          <p className="mt-1 text-xs text-[#91A2C0]">
            Open any project in Video Studio and click Export video to start a background MP4 render.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {renderJobs.map((job) => {
            const isActive =
              job.status !== 'completed' && job.status !== 'failed' && job.status !== 'cancelled';

            return (
              <div
                key={job.id}
                className="rounded-2xl border border-[#27334D] bg-[#11182B] p-5"
              >
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-display text-base font-semibold text-[#F4F7FF]">
                        {job.projectTitle || job.projectId}
                      </h3>
                      <span className="font-mono text-xs text-[#91A2C0]">
                        v{job.timelineVersion} · {job.exportSettings.width}×{job.exportSettings.height} · {job.exportSettings.aspectRatio}
                      </span>
                    </div>

                    <div className="mt-2 flex items-center gap-2 text-xs">
                      {job.status === 'completed' ? (
                        <CheckCircle2 className="h-4 w-4 text-[#47C6A5]" />
                      ) : job.status === 'failed' || job.status === 'cancelled' ? (
                        <AlertTriangle className="h-4 w-4 text-[#F07878]" />
                      ) : null}
                      <span
                        className={
                          job.status === 'completed'
                            ? 'font-medium text-[#47C6A5]'
                            : job.status === 'failed' || job.status === 'cancelled'
                              ? 'font-medium text-[#F07878]'
                              : 'font-medium text-[#78A9FF]'
                        }
                      >
                        {job.status.replace('_', ' ').toUpperCase()} — {job.stageMessage}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="font-mono text-sm font-semibold tabular-nums text-[#F4F7FF]">
                      {job.progress}%
                    </span>
                    {isActive ? (
                      <button
                        type="button"
                        onClick={() => handleCancel(job.id)}
                        className="inline-flex items-center gap-1 rounded-xl border border-[#27334D] px-3 py-1.5 text-xs text-[#F07878] hover:bg-[#F07878]/10"
                      >
                        <XCircle className="h-3.5 w-3.5" /> Cancel
                      </button>
                    ) : null}
                    {job.status === 'failed' || job.status === 'cancelled' ? (
                      <button
                        type="button"
                        onClick={() => handleRetry(job.id)}
                        className="inline-flex items-center gap-1 rounded-xl border border-[#27334D] bg-[#151F35] px-3 py-1.5 text-xs font-medium text-[#78A9FF] hover:bg-[#1D2B48]"
                      >
                        <RefreshCw className="h-3.5 w-3.5" /> Retry
                      </button>
                    ) : null}
                    {job.status === 'completed' && job.downloadUrl ? (
                      <>
                        <a
                          href={job.downloadUrl}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-[#47C6A5] px-3.5 py-1.5 text-xs font-semibold text-[#0B1020] hover:bg-[#5CD4B5]"
                        >
                          <Download className="h-3.5 w-3.5" /> Download MP4
                        </a>
                        <button
                          type="button"
                          onClick={onOpenExports}
                          className="rounded-xl border border-[#27334D] px-3 py-1.5 text-xs text-[#91A2C0] hover:text-[#F4F7FF]"
                        >
                          Inspect
                        </button>
                      </>
                    ) : null}
                  </div>
                </div>

                <div className="mt-4 h-2 w-full overflow-hidden rounded-full bg-[#0B1020]">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${
                      job.status === 'completed'
                        ? 'bg-[#47C6A5]'
                        : job.status === 'failed' || job.status === 'cancelled'
                          ? 'bg-[#F07878]'
                          : 'bg-[#78A9FF]'
                    }`}
                    style={{ width: `${job.progress}%` }}
                  />
                </div>

                {job.error ? (
                  <div className="mt-3 rounded-xl border border-[#F07878]/30 bg-[#F07878]/10 px-3.5 py-2 text-xs text-[#F07878]">
                    {job.error}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
