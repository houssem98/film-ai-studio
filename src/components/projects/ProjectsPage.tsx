import { useState } from 'react';
import { FolderPlus, Search, Trash2 } from 'lucide-react';
import type { Project, ProjectStatus, StudioPage } from '../../types/studio.ts';

interface ProjectsPageProps {
  projects: Project[];
  loading: boolean;
  onCreateProject: () => void;
  onOpenProject: (projectId: string, page?: StudioPage) => void;
  onDeleteProject: (projectId: string) => Promise<void>;
}

const STATUS_FILTERS: Array<{ id: 'all' | ProjectStatus; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'draft', label: 'Draft' },
  { id: 'analyzing', label: 'Analyzing' },
  { id: 'editing', label: 'Editing' },
  { id: 'rendering', label: 'Rendering' },
  { id: 'exported', label: 'Exported' },
];

export function ProjectsPage({
  projects,
  loading,
  onCreateProject,
  onOpenProject,
  onDeleteProject,
}: ProjectsPageProps) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | ProjectStatus>('all');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const filtered = projects.filter((p) => {
    if (statusFilter !== 'all' && p.status !== statusFilter) return false;
    const q = search.trim().toLowerCase();
    if (q && !p.title.toLowerCase().includes(q) && !p.description.toLowerCase().includes(q)) {
      return false;
    }
    return true;
  });

  const handleDelete = async (id: string) => {
    setDeletingId(id);
    try {
      await onDeleteProject(id);
      setConfirmDeleteId(null);
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="mx-auto max-w-7xl space-y-6 p-6 lg:p-8">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#27334D] pb-5">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#F4F7FF]">Projects</h1>
          <p className="mt-1 text-sm text-[#91A2C0]">
            Search, reopen, or manage persistent studio workspaces.
          </p>
        </div>
        <button
          type="button"
          onClick={onCreateProject}
          className="inline-flex items-center gap-2 rounded-xl bg-[#78A9FF] px-4 py-2 text-xs font-semibold text-[#0B1020] hover:bg-[#8FB8FF] transition-colors whitespace-nowrap"
        >
          <FolderPlus className="h-3.5 w-3.5" />
          New Project
        </button>
      </div>

      {/* Search & Status Filters */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="relative w-full max-w-sm">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#91A2C0]" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search projects..."
            className="w-full rounded-xl border border-[#27334D] bg-[#11182B] py-2 pl-10 pr-4 text-sm text-[#F4F7FF] placeholder-[#91A2C0]/60 focus:border-[#78A9FF] focus:outline-none"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1 rounded-xl border border-[#27334D] bg-[#11182B] p-1">
          {STATUS_FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setStatusFilter(f.id)}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                statusFilter === f.id
                  ? 'bg-[#151F35] text-[#F4F7FF]'
                  : 'text-[#91A2C0] hover:text-[#F4F7FF]'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <div className="space-y-3">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-16 animate-pulse rounded-2xl border border-[#27334D] bg-[#11182B]" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-2xl border border-[#27334D] bg-[#11182B] px-6 py-12 text-center">
          <h3 className="font-display text-base font-semibold text-[#F4F7FF]">
            {projects.length === 0 ? 'No projects yet' : 'No matching projects'}
          </h3>
          <p className="mt-1 text-xs text-[#91A2C0]">
            {projects.length === 0
              ? 'Create your first project to begin ingesting footage.'
              : 'Adjust your search query or status filter.'}
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-[#27334D] bg-[#11182B]">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#27334D] text-[#91A2C0]">
              <tr>
                <th className="px-5 py-3.5 font-medium">Project</th>
                <th className="px-5 py-3.5 font-medium">Format</th>
                <th className="px-5 py-3.5 font-medium">Status</th>
                <th className="px-5 py-3.5 font-medium text-right">Target</th>
                <th className="px-5 py-3.5 font-medium">Updated</th>
                <th className="px-5 py-3.5 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#27334D]">
              {filtered.map((proj) => (
                <tr key={proj.id} className="hover:bg-[#151F35]/60">
                  <td className="px-5 py-3.5">
                    <button
                      type="button"
                      onClick={() => onOpenProject(proj.id, 'studio')}
                      className="text-left font-medium text-[#F4F7FF] hover:text-[#78A9FF]"
                    >
                      {proj.title}
                    </button>
                    {proj.description ? (
                      <div className="mt-0.5 max-w-md truncate text-[11px] text-[#91A2C0]">
                        {proj.description}
                      </div>
                    ) : null}
                  </td>
                  <td className="px-5 py-3.5 font-mono tabular-nums text-[#91A2C0]">
                    {proj.aspectRatio} · {proj.language.toUpperCase()}
                  </td>
                  <td className="px-5 py-3.5 capitalize text-[#F4F7FF]">{proj.status}</td>
                  <td className="px-5 py-3.5 text-right font-mono tabular-nums text-[#91A2C0]">
                    {proj.targetDurationSeconds}s
                  </td>
                  <td className="px-5 py-3.5 font-mono tabular-nums text-[#91A2C0]">
                    {new Date(proj.updatedAt).toLocaleDateString()}
                  </td>
                  <td className="px-5 py-3.5 text-right">
                    <div className="inline-flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onOpenProject(proj.id, 'studio')}
                        className="rounded-lg bg-[#151F35] px-3 py-1.5 text-xs font-medium text-[#F4F7FF] hover:bg-[#1F2D4A] whitespace-nowrap"
                      >
                        Open Studio
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenProject(proj.id, 'storyboard')}
                        className="rounded-lg border border-[#27334D] px-3 py-1.5 text-xs font-medium text-[#91A2C0] hover:text-[#F4F7FF] whitespace-nowrap"
                      >
                        Storyboard
                      </button>
                      {confirmDeleteId === proj.id ? (
                        <button
                          type="button"
                          disabled={deletingId === proj.id}
                          onClick={() => handleDelete(proj.id)}
                          className="rounded-lg bg-[#F07878] px-3 py-1.5 text-xs font-semibold text-[#0B1020] whitespace-nowrap"
                        >
                          {deletingId === proj.id ? 'Deleting...' : 'Confirm'}
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(proj.id)}
                          aria-label={`Delete ${proj.title}`}
                          className="rounded-lg p-1.5 text-[#91A2C0] hover:bg-[#F07878]/15 hover:text-[#F07878]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
