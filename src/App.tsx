import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Clapperboard,
  Download,
  Film,
  FolderKanban,
  FolderPlus,
  LayoutDashboard,
  Layers,
  Menu,
  Settings,
  Sparkles,
  Swords,
  Wand2,
  X,
} from 'lucide-react';
import { FightEditWizard } from './components/fightedit/FightEditWizard.tsx';
import { DashboardPage } from './components/dashboard/DashboardPage.tsx';
import { VideoStudioPage } from './components/editor/VideoStudioPage.tsx';
import { MediaLibraryPage } from './components/media/MediaLibraryPage.tsx';
import { CreateProjectModal } from './components/modals/CreateProjectModal.tsx';
import { ExportModal } from './components/modals/ExportModal.tsx';
import { ProjectsPage } from './components/projects/ProjectsPage.tsx';
import { ExportHistoryPage } from './components/render/ExportHistoryPage.tsx';
import { RenderQueuePage } from './components/render/RenderQueuePage.tsx';
import { SettingsPage } from './components/settings/SettingsPage.tsx';
import { StoryboardPage } from './components/storyboard/StoryboardPage.tsx';
import { TemplatesPage } from './components/templates/TemplatesPage.tsx';
import { api, type ProjectWorkspaceData } from './services/api.ts';
import type {
  ExportPresetId,
  MediaAsset,
  MotionTemplateDefinition,
  MotionTemplateParams,
  Project,
  RenderJob,
  ServerHealth,
  StudioPage,
  TimelineClip,
  TimelineState,
  UsageStats,
  User,
  UserQuotas,
} from './types/studio.ts';

const NAV_ITEMS: Array<{
  id: StudioPage;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'projects', label: 'Projects', icon: FolderKanban },
  { id: 'media', label: 'Media Library', icon: Layers },
  { id: 'studio', label: 'Video Studio', icon: Clapperboard },
  { id: 'storyboard', label: 'Storyboard', icon: Sparkles },
  { id: 'fightedit', label: 'Fight Edit', icon: Swords },
  { id: 'templates', label: 'Templates', icon: Wand2 },
  { id: 'queue', label: 'Render Queue', icon: Activity },
  { id: 'exports', label: 'Export History', icon: Download },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export default function App() {
  const [page, setPage] = useState<StudioPage>(() => {
    const saved = window.localStorage.getItem('ff_active_page') as StudioPage | null;
    return saved && NAV_ITEMS.some((i) => i.id === saved) ? saved : 'dashboard';
  });
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [user, setUser] = useState<User | null>(null);
  const [quotas, setQuotas] = useState<UserQuotas | null>(null);
  const [usage, setUsage] = useState<UsageStats | null>(null);
  const [health, setHealth] = useState<ServerHealth | null>(null);

  const [projects, setProjects] = useState<Project[]>([]);
  const [allMedia, setAllMedia] = useState<MediaAsset[]>([]);
  const [renderJobs, setRenderJobs] = useState<RenderJob[]>([]);
  const [exportsList, setExportsList] = useState<
    Array<{ renderJob: RenderJob; asset: MediaAsset | null }>
  >([]);

  const [activeProjectId, setActiveProjectId] = useState<string | null>(() =>
    window.localStorage.getItem('ff_active_project_id'),
  );
  const [workspace, setWorkspace] = useState<ProjectWorkspaceData | null>(null);

  const [loadingGlobal, setLoadingGlobal] = useState(true);
  const [globalError, setGlobalError] = useState<string | null>(null);
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [exportModalOpen, setExportModalOpen] = useState(false);

  const navigateTo = useCallback((nextPage: StudioPage) => {
    setPage(nextPage);
    setMobileMenuOpen(false);
    window.localStorage.setItem('ff_active_page', nextPage);
  }, []);

  const selectProjectId = useCallback((projectId: string | null) => {
    setActiveProjectId(projectId);
    if (projectId) {
      window.localStorage.setItem('ff_active_project_id', projectId);
    } else {
      window.localStorage.removeItem('ff_active_project_id');
    }
  }, []);

  const refreshGlobalData = useCallback(async () => {
    try {
      const [acctRes, projRes, mediaRes, rendersRes, exportsRes, healthRes] = await Promise.all([
        api.getAccount(),
        api.listProjects(),
        api.listMedia(),
        api.listRenders(),
        api.listExports(),
        api.getHealth(),
      ]);
      setUser(acctRes.user);
      setQuotas(acctRes.quotas);
      setUsage(acctRes.usage);
      setProjects(projRes.projects);
      setAllMedia(mediaRes.assets);
      setRenderJobs(rendersRes.renderJobs);
      setExportsList(exportsRes.exports);
      setHealth(healthRes);
      setGlobalError(null);

      setActiveProjectId((prev) => {
        if (prev && projRes.projects.some((p) => p.id === prev)) return prev;
        const first = projRes.projects[0]?.id ?? null;
        if (first) window.localStorage.setItem('ff_active_project_id', first);
        return first;
      });
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : 'Failed to load workspace data.');
    } finally {
      setLoadingGlobal(false);
    }
  }, []);

  const refreshActiveWorkspace = useCallback(async () => {
    if (!activeProjectId) {
      setWorkspace(null);
      return;
    }
    try {
      const data = await api.getProjectWorkspace(activeProjectId);
      setWorkspace(data);
    } catch {
      setWorkspace(null);
    }
  }, [activeProjectId]);

  useEffect(() => {
    void refreshGlobalData();
  }, [refreshGlobalData]);

  useEffect(() => {
    void refreshActiveWorkspace();
  }, [refreshActiveWorkspace]);

  // Poll active render jobs automatically
  const hasActiveRender = useMemo(
    () =>
      renderJobs.some(
        (j) =>
          j.status === 'queued' ||
          j.status === 'validating' ||
          j.status === 'preparing_assets' ||
          j.status === 'rendering' ||
          j.status === 'mixing_audio' ||
          j.status === 'encoding' ||
          j.status === 'verifying' ||
          j.status === 'uploading',
      ),
    [renderJobs],
  );

  useEffect(() => {
    if (!hasActiveRender) return;
    const id = window.setInterval(async () => {
      try {
        const [rendersRes, exportsRes, acctRes] = await Promise.all([
          api.listRenders(),
          api.listExports(),
          api.getAccount(),
        ]);
        setRenderJobs(rendersRes.renderJobs);
        setExportsList(exportsRes.exports);
        setUsage(acctRes.usage);
      } catch {
        // retry on next tick
      }
    }, 1800);
    return () => window.clearInterval(id);
  }, [hasActiveRender]);

  const handleCreateProject = async (payload: Parameters<typeof api.createProject>[0]) => {
    const res = await api.createProject(payload);
    selectProjectId(res.project.id);
    await refreshGlobalData();
    await api.getProjectWorkspace(res.project.id).then(setWorkspace);
    navigateTo('studio');
  };

  const handleOpenProject = async (projectId: string, targetPage: StudioPage = 'studio') => {
    selectProjectId(projectId);
    navigateTo(targetPage);
  };

  const handleDeleteProject = async (projectId: string) => {
    await api.deleteProject(projectId);
    if (activeProjectId === projectId) {
      selectProjectId(null);
      setWorkspace(null);
    }
    await refreshGlobalData();
  };

  const handleStartRender = async (presetId: ExportPresetId, burnSubtitles: boolean) => {
    if (!workspace?.project) return;
    await api.startRender(workspace.project.id, { presetId, burnSubtitles });
    await refreshGlobalData();
    await refreshActiveWorkspace();
    navigateTo('queue');
  };

  const handleInsertTemplateFromGallery = async (
    tpl: MotionTemplateDefinition,
    params: MotionTemplateParams,
  ) => {
    if (!workspace?.project || !workspace?.timeline) return;
    const gfxTrack =
      workspace.timeline.tracks.find((t) => t.type === 'graphics') ?? workspace.timeline.tracks[0];
    if (!gfxTrack) return;

    const existingOnTrack = workspace.timeline.clips.filter((c) => c.trackId === gfxTrack.id);
    const startSec =
      existingOnTrack.length > 0
        ? Math.max(...existingOnTrack.map((c) => c.startOnTimelineSeconds + c.durationSeconds))
        : 0;

    const newClip: TimelineClip = {
      id: `clp_${Date.now().toString(36)}`,
      projectId: workspace.project.id,
      trackId: gfxTrack.id,
      assetId: null,
      label: tpl.name,
      startOnTimelineSeconds: Number(startSec.toFixed(2)),
      sourceInSeconds: 0,
      sourceOutSeconds: tpl.defaultDurationSeconds,
      durationSeconds: tpl.defaultDurationSeconds,
      properties: {
        volume: 0,
        fadeInSeconds: 0.3,
        fadeOutSeconds: 0.3,
        transition: 'crossfade',
        opacity: 1,
        templateId: tpl.id,
        templateParams: { ...params },
      },
    };

    const res = await api.saveTimeline(workspace.project.id, {
      tracks: workspace.timeline.tracks,
      clips: [...workspace.timeline.clips, newClip],
    });
    setWorkspace((prev) => (prev ? { ...prev, timeline: res.timeline } : prev));
  };

  const timelineDuration = useMemo(() => {
    if (!workspace?.timeline) return 0;
    const visibleIds = new Set(
      workspace.timeline.tracks.filter((t) => t.visible).map((t) => t.id),
    );
    let maxEnd = 0;
    for (const c of workspace.timeline.clips) {
      if (!visibleIds.has(c.trackId)) continue;
      maxEnd = Math.max(maxEnd, c.startOnTimelineSeconds + c.durationSeconds);
    }
    return Number(maxEnd.toFixed(2));
  }, [workspace?.timeline]);

  const activeNavLabel = NAV_ITEMS.find((n) => n.id === page)?.label ?? 'Dashboard';

  return (
    <div className="flex min-h-screen bg-[#0B1020] text-[#F4F7FF]">
      {/* Persistent Left Sidebar (Desktop) */}
      <aside className="hidden w-60 shrink-0 flex-col border-r border-[#27334D] bg-[#0B1020] lg:flex">
        <div className="flex h-14 items-center gap-2.5 border-b border-[#27334D] px-5">
          <Film className="h-5 w-5 text-[#78A9FF]" />
          <span className="font-display text-base font-bold tracking-wider text-[#F4F7FF] whitespace-nowrap">
            FRAMEFORGE
          </span>
        </div>

        <nav className="flex-1 space-y-1 p-3" aria-label="Studio navigation">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = page === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => navigateTo(item.id)}
                className={`flex w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-left text-xs font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[#1F3356] text-[#F4F7FF]'
                    : 'text-[#91A2C0] hover:bg-[#11182B] hover:text-[#F4F7FF]'
                }`}
              >
                <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-[#78A9FF]' : ''}`} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        {workspace?.project ? (
          <div className="border-t border-[#27334D] p-4">
            <div className="text-[11px] text-[#91A2C0]">Active Project</div>
            <div className="mt-1 truncate text-xs font-semibold text-[#F4F7FF]">
              {workspace.project.title}
            </div>
            <div className="mt-0.5 font-mono text-[11px] tabular-nums text-[#78A9FF]">
              {workspace.project.aspectRatio} · v{workspace.timeline.version}
            </div>
          </div>
        ) : null}
      </aside>

      {/* Mobile Navigation Drawer */}
      {mobileMenuOpen ? (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className="fixed inset-0 bg-black/70" onClick={() => setMobileMenuOpen(false)} />
          <aside className="relative z-10 flex w-64 flex-col border-r border-[#27334D] bg-[#0B1020]">
            <div className="flex h-14 items-center justify-between border-b border-[#27334D] px-5">
              <span className="font-display text-base font-bold tracking-wider text-[#F4F7FF]">
                FRAMEFORGE
              </span>
              <button type="button" onClick={() => setMobileMenuOpen(false)}>
                <X className="h-4 w-4 text-[#91A2C0]" />
              </button>
            </div>
            <nav className="flex-1 space-y-1 p-3">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = page === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => navigateTo(item.id)}
                    className={`flex w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-left text-xs font-medium ${
                      active
                        ? 'bg-[#1F3356] text-[#F4F7FF]'
                        : 'text-[#91A2C0] hover:bg-[#11182B]'
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
          </aside>
        </div>
      ) : null}

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Bar (3-zone contract) */}
        <header className="flex h-14 shrink-0 items-center justify-between gap-4 border-b border-[#27334D] bg-[#11182B] px-4 lg:px-6">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="rounded-lg p-1.5 text-[#91A2C0] hover:bg-[#151F35] lg:hidden"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="flex items-center gap-2 text-xs text-[#91A2C0] truncate">
              <span className="font-medium text-[#F4F7FF] whitespace-nowrap">{activeNavLabel}</span>
              {workspace?.project && (page === 'studio' || page === 'storyboard') ? (
                <>
                  <span aria-hidden="true">/</span>
                  <span className="truncate text-[#91A2C0]">{workspace.project.title}</span>
                </>
              ) : null}
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {user ? (
              <span className="hidden text-xs text-[#91A2C0] sm:inline whitespace-nowrap">
                {user.displayName}
              </span>
            ) : null}
            <button
              type="button"
              onClick={() => setCreateModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#151F35] border border-[#27334D] px-3.5 py-1.5 text-xs font-medium text-[#F4F7FF] hover:bg-[#1F2D4A] transition-colors whitespace-nowrap"
            >
              <FolderPlus className="h-3.5 w-3.5 text-[#78A9FF]" />
              New Project
            </button>
          </div>
        </header>

        {globalError ? (
          <div className="mx-6 mt-4 flex items-center justify-between rounded-xl border border-[#F07878]/40 bg-[#F07878]/10 px-4 py-2.5 text-xs text-[#F07878]">
            <span>{globalError}</span>
            <button
              type="button"
              onClick={() => void refreshGlobalData()}
              className="font-semibold underline"
            >
              Retry
            </button>
          </div>
        ) : null}

        <div className="flex-1 overflow-y-auto">
          {page === 'dashboard' ? (
            <DashboardPage
              projects={projects}
              assets={allMedia}
              renderJobs={renderJobs}
              usage={usage}
              quotas={quotas}
              loading={loadingGlobal}
              onCreateProject={() => setCreateModalOpen(true)}
              onOpenProject={handleOpenProject}
              onNavigate={navigateTo}
            />
          ) : null}

          {page === 'projects' ? (
            <ProjectsPage
              projects={projects}
              loading={loadingGlobal}
              onCreateProject={() => setCreateModalOpen(true)}
              onOpenProject={handleOpenProject}
              onDeleteProject={handleDeleteProject}
            />
          ) : null}

          {page === 'media' ? (
            <MediaLibraryPage
              projects={projects}
              activeProjectId={activeProjectId}
              onSelectProject={(id) => selectProjectId(id)}
              assets={allMedia}
              onRefresh={async () => {
                await refreshGlobalData();
                await refreshActiveWorkspace();
              }}
              onOpenInStudio={(projId) => handleOpenProject(projId, 'studio')}
            />
          ) : null}

          {page === 'studio' ? (
            <VideoStudioPage
              project={workspace?.project ?? null}
              timeline={workspace?.timeline ?? null}
              assets={workspace?.assets ?? []}
              analyses={workspace?.analyses ?? []}
              storyboards={workspace?.storyboards ?? []}
              defaultVoice={user?.defaultVoice ?? 'Kore'}
              onTimelinePersisted={(nextTimeline: TimelineState) =>
                setWorkspace((prev) => (prev ? { ...prev, timeline: nextTimeline } : prev))
              }
              onProjectUpdated={(nextProject: Project) => {
                setWorkspace((prev) => (prev ? { ...prev, project: nextProject } : prev));
                setProjects((prev) =>
                  prev.map((p) => (p.id === nextProject.id ? nextProject : p)),
                );
              }}
              onRefreshWorkspace={async () => {
                await refreshGlobalData();
                await refreshActiveWorkspace();
              }}
              onOpenExport={() => setExportModalOpen(true)}
              onOpenStoryboardPage={() => navigateTo('storyboard')}
            />
          ) : null}

          {page === 'storyboard' ? (
            <StoryboardPage
              project={workspace?.project ?? null}
              assets={workspace?.assets ?? []}
              analyses={workspace?.analyses ?? []}
              storyboards={workspace?.storyboards ?? []}
              defaultVoice={user?.defaultVoice ?? 'Kore'}
              onRefreshWorkspace={async () => {
                await refreshGlobalData();
                await refreshActiveWorkspace();
              }}
              onOpenStudio={() => navigateTo('studio')}
            />
          ) : null}

          {page === 'fightedit' ? <FightEditWizard /> : null}

          {page === 'templates' ? (
            <TemplatesPage
              hasActiveProject={Boolean(workspace?.project)}
              projectAspectRatio={workspace?.project?.aspectRatio ?? '16:9'}
              onInsertTemplate={handleInsertTemplateFromGallery}
            />
          ) : null}

          {page === 'queue' ? (
            <RenderQueuePage
              renderJobs={renderJobs}
              loading={loadingGlobal}
              onRefresh={async () => {
                await refreshGlobalData();
                await refreshActiveWorkspace();
              }}
              onOpenExports={() => navigateTo('exports')}
            />
          ) : null}

          {page === 'exports' ? (
            <ExportHistoryPage exportsList={exportsList} loading={loadingGlobal} />
          ) : null}

          {page === 'settings' ? (
            <SettingsPage
              user={user}
              quotas={quotas}
              usage={usage}
              health={health}
              onRefreshAccount={refreshGlobalData}
            />
          ) : null}
        </div>
      </div>

      <CreateProjectModal
        open={createModalOpen}
        onClose={() => setCreateModalOpen(false)}
        onCreate={handleCreateProject}
      />

      {workspace?.project ? (
        <ExportModal
          open={exportModalOpen}
          projectTitle={workspace.project.title}
          aspectRatio={workspace.project.aspectRatio}
          timelineDuration={timelineDuration}
          clipCount={workspace.timeline.clips.length}
          onClose={() => setExportModalOpen(false)}
          onStartRender={handleStartRender}
        />
      ) : null}
    </div>
  );
}
