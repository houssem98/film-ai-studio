import { Film, FolderPlus, Layers, Play, Sparkles, Upload } from 'lucide-react';
import type {
  MediaAsset,
  Project,
  RenderJob,
  StudioPage,
  UsageStats,
  UserQuotas,
} from '../../types/studio.ts';
import { formatBytes, formatDurationCompact } from '../../utils/timecode.ts';

interface DashboardPageProps {
  projects: Project[];
  assets: MediaAsset[];
  renderJobs: RenderJob[];
  usage: UsageStats | null;
  quotas: UserQuotas | null;
  loading: boolean;
  onCreateProject: () => void;
  onOpenProject: (projectId: string, page?: StudioPage) => void;
  onNavigate: (page: StudioPage) => void;
}

export function DashboardPage({
  projects,
  assets,
  renderJobs,
  usage,
  quotas,
  loading,
  onCreateProject,
  onOpenProject,
  onNavigate,
}: DashboardPageProps) {
  const completedExports = renderJobs.filter((j) => j.status === 'completed').length;
  const activeRenders = renderJobs.filter(
    (j) =>
      j.status === 'queued' ||
      j.status === 'validating' ||
      j.status === 'preparing_assets' ||
      j.status === 'rendering' ||
      j.status === 'mixing_audio' ||
      j.status === 'encoding' ||
      j.status === 'verifying' ||
      j.status === 'uploading',
  ).length;

  const storagePct =
    usage && quotas && quotas.maxStorageBytes > 0
      ? Math.min(100, Math.round((usage.storageBytes / quotas.maxStorageBytes) * 100))
      : 0;

  return (
    <div className="mx-auto max-w-7xl space-y-8 p-6 lg:p-8">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#27334D] pb-6">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-[#F4F7FF] lg:text-3xl">
            Production Overview
          </h1>
          <p className="mt-1.5 text-sm text-[#91A2C0]">
            Manage active video productions, uploaded footage, AI storyboards, and verified MP4 exports.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => onNavigate('media')}
            className="inline-flex items-center gap-2 rounded-xl border border-[#27334D] bg-[#11182B] px-4 py-2 text-xs font-medium text-[#F4F7FF] hover:bg-[#151F35] transition-colors whitespace-nowrap shrink-0"
          >
            <Upload className="h-3.5 w-3.5 text-[#78A9FF]" />
            Media Library
          </button>
          <button
            type="button"
            onClick={onCreateProject}
            className="inline-flex items-center gap-2 rounded-xl bg-[#78A9FF] px-4 py-2 text-xs font-semibold text-[#0B1020] hover:bg-[#8FB8FF] transition-colors whitespace-nowrap shrink-0"
          >
            <FolderPlus className="h-3.5 w-3.5" />
            New Project
          </button>
        </div>
      </div>

      {/* Studio metrics strip */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-2xl border border-[#27334D] bg-[#11182B] p-5">
          <div className="text-xs font-medium text-[#91A2C0]">Active Projects</div>
          <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-[#F4F7FF]">
            {loading ? '—' : projects.length}
          </div>
          <div className="mt-1 text-xs text-[#91A2C0]">Persistent studio workspaces</div>
        </div>

        <div className="rounded-2xl border border-[#27334D] bg-[#11182B] p-5">
          <div className="text-xs font-medium text-[#91A2C0]">Ingested Media</div>
          <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-[#F4F7FF]">
            {loading ? '—' : assets.filter((a) => a.type !== 'export').length}
          </div>
          <div className="mt-1 text-xs text-[#91A2C0]">
            {usage ? formatDurationCompact(usage.totalSourceDurationSeconds) : '0m 00s'} source footage
          </div>
        </div>

        <div className="rounded-2xl border border-[#27334D] bg-[#11182B] p-5">
          <div className="text-xs font-medium text-[#91A2C0]">Verified MP4 Exports</div>
          <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-[#47C6A5]">
            {loading ? '—' : completedExports}
          </div>
          <div className="mt-1 text-xs text-[#91A2C0]">
            {activeRenders > 0 ? `${activeRenders} rendering now` : 'Worker idle'}
          </div>
        </div>

        <div className="rounded-2xl border border-[#27334D] bg-[#11182B] p-5">
          <div className="text-xs font-medium text-[#91A2C0]">Vault Storage</div>
          <div className="mt-2 font-mono text-2xl font-bold tabular-nums text-[#F4F7FF]">
            {usage ? formatBytes(usage.storageBytes) : '0 B'}
          </div>
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[#0B1020]">
            <div
              className="h-full rounded-full bg-[#78A9FF] transition-all"
              style={{ width: `${Math.max(2, storagePct)}%` }}
            />
          </div>
        </div>
      </div>

      {/* Recent projects */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-lg font-semibold text-[#F4F7FF]">Recent Projects</h2>
          {projects.length > 0 ? (
            <button
              type="button"
              onClick={() => onNavigate('projects')}
              className="text-xs font-medium text-[#78A9FF] hover:underline whitespace-nowrap"
            >
              View all projects
            </button>
          ) : null}
        </div>

        {loading ? (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {[1, 2, 3].map((n) => (
              <div
                key={n}
                className="h-56 animate-pulse rounded-2xl border border-[#27334D] bg-[#11182B]"
              />
            ))}
          </div>
        ) : projects.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-[#27334D] bg-[#11182B] px-6 py-14 text-center">
            <svg
              viewBox="0 0 240 120"
              className="mb-5 h-28 w-56"
              aria-hidden="true"
            >
              <rect x="20" y="14" width="200" height="82" rx="12" fill="#151F35" stroke="#27334D" strokeWidth="1.5" />
              <polygon points="36,80 86,44 126,70 162,36 204,76 204,88 36,88" fill="#1D2B48" />
              <circle cx="176" cy="36" r="10" fill="#F2BE68" fillOpacity="0.85" />
              <rect x="44" y="102" width="152" height="8" rx="4" fill="#27334D" />
              <rect x="44" y="102" width="68" height="8" rx="4" fill="#78A9FF" />
            </svg>
            <h3 className="font-display text-lg font-semibold text-[#F4F7FF]">
              Start your first video production
            </h3>
            <p className="mt-1.5 max-w-md text-sm text-[#91A2C0]">
              Create a project to upload footage, extract scenes with AI, direct an editable storyboard, and export a verified MP4.
            </p>
            <button
              type="button"
              onClick={onCreateProject}
              className="mt-5 inline-flex items-center gap-2 rounded-xl bg-[#78A9FF] px-5 py-2.5 text-xs font-semibold text-[#0B1020] hover:bg-[#8FB8FF] transition-colors"
            >
              <FolderPlus className="h-4 w-4" />
              Create First Project
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {projects.slice(0, 6).map((proj) => {
              const projAssets = assets.filter((a) => a.projectId === proj.id);
              const thumbAsset = projAssets.find((a) => a.thumbnailUrl);
              return (
                <div
                  key={proj.id}
                  className="group flex flex-col justify-between rounded-2xl border border-[#27334D] bg-[#11182B] overflow-hidden hover:border-[#78A9FF]/50 transition-colors"
                >
                  <button
                    type="button"
                    onClick={() => onOpenProject(proj.id, 'studio')}
                    className="relative aspect-video w-full overflow-hidden bg-[#0B1020] text-left"
                  >
                    {thumbAsset?.thumbnailUrl ? (
                      <img
                        src={thumbAsset.thumbnailUrl}
                        alt={proj.title}
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-[#0B1020] via-[#11182B] to-[#151F35]">
                        <Film className="h-9 w-9 text-[#27334D]" />
                      </div>
                    )}
                    <div className="absolute inset-0 bg-gradient-to-t from-[#0B1020]/85 via-transparent to-transparent" />
                    <div className="absolute bottom-3 left-4 right-4 flex items-center justify-between text-xs text-[#F4F7FF]">
                      <span className="font-mono tabular-nums">{proj.aspectRatio}</span>
                      <span className="inline-flex items-center gap-1 font-medium text-[#78A9FF]">
                        <Play className="h-3 w-3" /> Open Studio
                      </span>
                    </div>
                  </button>

                  <div className="flex flex-1 flex-col justify-between p-4">
                    <div>
                      <h3 className="font-display text-base font-semibold text-[#F4F7FF] truncate">
                        {proj.title}
                      </h3>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-[#91A2C0]">
                        <span className="capitalize">{proj.status}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">{proj.targetDurationSeconds}s target</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">{projAssets.length} assets</span>
                      </div>
                    </div>

                    <div className="mt-4 flex items-center gap-2 border-t border-[#27334D] pt-3">
                      <button
                        type="button"
                        onClick={() => onOpenProject(proj.id, 'studio')}
                        className="flex-1 rounded-lg bg-[#151F35] px-3 py-1.5 text-xs font-medium text-[#F4F7FF] hover:bg-[#1E2B48] transition-colors whitespace-nowrap"
                      >
                        Editor
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenProject(proj.id, 'storyboard')}
                        className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#27334D] px-3 py-1.5 text-xs font-medium text-[#91A2C0] hover:text-[#F4F7FF] transition-colors whitespace-nowrap"
                      >
                        <Sparkles className="h-3 w-3 text-[#78A9FF]" />
                        Storyboard
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenProject(proj.id, 'media')}
                        className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#27334D] px-3 py-1.5 text-xs font-medium text-[#91A2C0] hover:text-[#F4F7FF] transition-colors whitespace-nowrap"
                      >
                        <Layers className="h-3 w-3" />
                        Media
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Recent Render Jobs */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-lg font-semibold text-[#F4F7FF]">Recent Render Activity</h2>
          <button
            type="button"
            onClick={() => onNavigate('queue')}
            className="text-xs font-medium text-[#78A9FF] hover:underline whitespace-nowrap"
          >
            Open Render Queue
          </button>
        </div>

        {renderJobs.length === 0 ? (
          <div className="rounded-2xl border border-[#27334D] bg-[#11182B] px-5 py-6 text-sm text-[#91A2C0]">
            No render jobs queued yet. Open a project in Video Studio and click Export video when your timeline is ready.
          </div>
        ) : (
          <div className="overflow-hidden rounded-2xl border border-[#27334D] bg-[#11182B]">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#27334D] text-[#91A2C0]">
                <tr>
                  <th className="px-4 py-3 font-medium">Project</th>
                  <th className="px-4 py-3 font-medium">Format</th>
                  <th className="px-4 py-3 font-medium">Stage</th>
                  <th className="px-4 py-3 font-medium text-right">Progress</th>
                  <th className="px-4 py-3 font-medium text-right">Output</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#27334D]">
                {renderJobs.slice(0, 5).map((job) => (
                  <tr key={job.id} className="hover:bg-[#151F35]/60">
                    <td className="px-4 py-3 font-medium text-[#F4F7FF]">
                      {job.projectTitle || job.projectId}
                    </td>
                    <td className="px-4 py-3 font-mono tabular-nums text-[#91A2C0]">
                      {job.exportSettings.width}×{job.exportSettings.height}
                    </td>
                    <td className="px-4 py-3 text-[#91A2C0]">
                      <span
                        className={
                          job.status === 'completed'
                            ? 'text-[#47C6A5]'
                            : job.status === 'failed'
                              ? 'text-[#F07878]'
                              : 'text-[#78A9FF]'
                        }
                      >
                        {job.stageMessage}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-[#F4F7FF]">
                      {job.progress}%
                    </td>
                    <td className="px-4 py-3 text-right">
                      {job.downloadUrl ? (
                        <a
                          href={job.downloadUrl}
                          className="font-medium text-[#47C6A5] hover:underline whitespace-nowrap"
                        >
                          Download MP4
                        </a>
                      ) : (
                        <span className="text-[#91A2C0]">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
