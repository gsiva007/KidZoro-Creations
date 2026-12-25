import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Archive,
  ArchiveRestore,
  CheckCircle2,
  Copy,
  Download,
  Edit3,
  Plus,
  RotateCcw,
  Search,
  Trash2,
} from 'lucide-react';
import { useStudio } from '../context/StudioContext.tsx';
import { ConfirmModal } from '../components/ConfirmModal.tsx';
import { videoStorage } from '../lib/storage.ts';
import { CATEGORY_META, SOURCE_LABELS, type Project } from '../../shared/types.ts';

function getResumePath(project: Project): string {
  if (project.status === 'Completed' || project.status === 'Editing' || project.status === 'Video Production') {
    return '/studio/combine';
  }
  if (project.status === 'Scene Prompts Ready') return '/studio/prompts';
  if (project.status === 'Script Approved' || project.status === 'Script Generated') {
    return '/studio/script';
  }
  return '/studio/config';
}

function getCompletionPercent(project: Project): number {
  if (project.status === 'Completed') return 100;
  if (project.status === 'Editing') return 88;
  if (project.status === 'Video Production') {
    const ratio = project.sceneCount > 0 ? project.uploadedCount / project.sceneCount : 0;
    return Math.round(55 + ratio * 30);
  }
  if (project.status === 'Scene Prompts Ready') return 50;
  if (project.status === 'Script Approved') return 35;
  if (project.status === 'Script Generated') return 22;
  return 10;
}

type ProjectsTab = 'all' | 'in_progress' | 'completed' | 'archived';

export function MyProjectsPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const rawTab = searchParams.get('tab');
  const activeTab: ProjectsTab =
    rawTab === 'completed'
      ? 'completed'
      : rawTab === 'in_progress'
      ? 'in_progress'
      : rawTab === 'archived'
      ? 'archived'
      : 'all';

  const {
    projects,
    completedTitles,
    archivedProjectIds,
    toggleArchiveProject,
    selectProject,
    renameProject,
    duplicateProject,
    deleteProject,
    markProjectCompleted,
    restoreCompletedTitle,
    pushToast,
  } = useStudio();

  const [query, setQuery] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editValue, setEditValue] = useState('');
  const [pendingDelete, setPendingDelete] = useState<Project | null>(null);
  const [pendingComplete, setPendingComplete] = useState<Project | null>(null);
  const [pendingRestore, setPendingRestore] = useState<{ id: string; title: string } | null>(null);
  const [exportKeyByProject, setExportKeyByProject] = useState<Record<string, string>>({});

  useEffect(() => {
    let cancelled = false;
    void videoStorage
      .listByKind('export')
      .then((list) => {
        if (cancelled) return;
        const map: Record<string, string> = {};
        const sorted = [...list].sort(
          (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
        );
        for (const item of sorted) {
          if (!map[item.projectId]) map[item.projectId] = item.key;
        }
        setExportKeyByProject(map);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [projects.length]);

  const activeProjects = useMemo(
    () => projects.filter((p) => !archivedProjectIds.includes(p.id)),
    [projects, archivedProjectIds]
  );

  const inProgressProjects = useMemo(
    () => activeProjects.filter((p) => p.status !== 'Completed'),
    [activeProjects]
  );

  const archivedProjects = useMemo(
    () => projects.filter((p) => archivedProjectIds.includes(p.id)),
    [projects, archivedProjectIds]
  );

  const normalizedQuery = query.trim().toLowerCase();

  const visibleProjects = useMemo(() => {
    const list =
      activeTab === 'in_progress'
        ? inProgressProjects
        : activeTab === 'archived'
        ? archivedProjects
        : activeProjects;
    if (!normalizedQuery) return list;
    return list.filter(
      (p) =>
        p.projectName.toLowerCase().includes(normalizedQuery) ||
        p.contentTitle.toLowerCase().includes(normalizedQuery) ||
        p.status.toLowerCase().includes(normalizedQuery) ||
        p.reviewSettings.language.toLowerCase().includes(normalizedQuery) ||
        CATEGORY_META[p.category].label.toLowerCase().includes(normalizedQuery)
    );
  }, [activeTab, inProgressProjects, archivedProjects, activeProjects, normalizedQuery]);

  const visibleCompleted = useMemo(() => {
    if (!normalizedQuery) return completedTitles;
    return completedTitles.filter(
      (c) =>
        c.title.toLowerCase().includes(normalizedQuery) ||
        c.canonicalKey.toLowerCase().includes(normalizedQuery) ||
        CATEGORY_META[c.category].label.toLowerCase().includes(normalizedQuery)
    );
  }, [completedTitles, normalizedQuery]);

  const handleOpen = (project: Project) => {
    selectProject(project.id);
    navigate(getResumePath(project));
  };

  const commitRename = async () => {
    if (editingId && editValue.trim()) {
      await renameProject(editingId, editValue.trim());
    }
    setEditingId(null);
  };

  const handleReopenCompleted = (projectId: string) => {
    const proj = projects.find((p) => p.id === projectId);
    if (proj) {
      selectProject(proj.id);
      navigate('/studio/combine');
    }
  };

  const handleCreateNewVersion = async (projectId: string) => {
    const created = await duplicateProject(projectId);
    if (created) {
      selectProject(created.id);
      navigate('/studio/script');
    }
  };

  const handleRedownloadExport = async (projectId: string, name: string) => {
    const key = exportKeyByProject[projectId];
    if (!key) {
      pushToast('No locally cached MP4 export found for this project.', 'info');
      return;
    }
    const rec = await videoStorage.getMedia(key).catch(() => null);
    if (!rec?.blob) {
      pushToast('Exported MP4 is no longer in local browser storage.', 'error');
      return;
    }
    const url = URL.createObjectURL(rec.blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 50) || 'kidzoro'}.mp4`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    pushToast('Downloaded cached MP4 export.', 'success');
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#F8FAFC]">
            Production History &amp; Projects
          </h1>
          <p className="text-xs sm:text-sm text-[#9CA3AF] mt-1">
            Resume unfinished projects, re-download cached MP4 exports, archive old drafts, and
            manage globally excluded Completed Reviews.
          </p>
        </div>

        <button
          type="button"
          onClick={() => navigate('/create')}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          <span>Create Project</span>
        </button>
      </div>

      {/* Tabs + Search */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-800/70 pb-3">
        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => setSearchParams({})}
            className={`px-3.5 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
              activeTab === 'all'
                ? 'bg-[#8B5CF6] text-white'
                : 'text-[#9CA3AF] hover:text-[#F8FAFC] hover:bg-[#15182A]'
            }`}
          >
            Active ({activeProjects.length})
          </button>
          <button
            type="button"
            onClick={() => setSearchParams({ tab: 'in_progress' })}
            className={`px-3.5 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
              activeTab === 'in_progress'
                ? 'bg-[#8B5CF6] text-white'
                : 'text-[#9CA3AF] hover:text-[#F8FAFC] hover:bg-[#15182A]'
            }`}
          >
            In Progress ({inProgressProjects.length})
          </button>
          <button
            type="button"
            onClick={() => setSearchParams({ tab: 'completed' })}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
              activeTab === 'completed'
                ? 'bg-[#8B5CF6] text-white'
                : 'text-[#9CA3AF] hover:text-[#F8FAFC] hover:bg-[#15182A]'
            }`}
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>Completed Reviews ({completedTitles.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setSearchParams({ tab: 'archived' })}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
              activeTab === 'archived'
                ? 'bg-[#8B5CF6] text-white'
                : 'text-[#9CA3AF] hover:text-[#F8FAFC] hover:bg-[#15182A]'
            }`}
          >
            <Archive className="w-3.5 h-3.5" />
            <span>Archived ({archivedProjects.length})</span>
          </button>
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="w-3.5 h-3.5 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search title, status, language..."
            className="w-full pl-8 pr-3 py-2 rounded-lg bg-[#101322] border border-slate-700/80 text-xs text-[#F8FAFC] placeholder:text-[#9CA3AF]/60 focus:outline-none focus:border-[#8B5CF6]"
          />
        </div>
      </div>

      {activeTab !== 'completed' ? (
        visibleProjects.length === 0 ? (
          <div className="rounded-2xl bg-[#15182A]/70 border border-dashed border-slate-800 p-12 text-center space-y-3">
            <p className="text-sm font-medium text-[#F8FAFC]">
              {normalizedQuery
                ? 'No matching projects found'
                : activeTab === 'archived'
                ? 'No archived projects'
                : activeTab === 'in_progress'
                ? 'No in-progress projects right now'
                : 'No projects saved yet'}
            </p>
            <p className="text-xs text-[#9CA3AF]">
              Create a project to build your next review video.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {visibleProjects.map((project) => {
              const pct = getCompletionPercent(project);
              const isArchived = archivedProjectIds.includes(project.id);
              const hasCachedExport = Boolean(exportKeyByProject[project.id]);
              return (
                <article
                  key={project.id}
                  className="rounded-xl bg-[#15182A]/90 border border-slate-800/80 hover:border-slate-600/80 p-5 flex flex-col gap-3.5 transition-colors"
                >
                  <div className="space-y-1">
                    {editingId === project.id ? (
                      <input
                        autoFocus
                        type="text"
                        value={editValue}
                        onChange={(e) => setEditValue(e.target.value)}
                        onBlur={() => void commitRename()}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') void commitRename();
                          if (e.key === 'Escape') setEditingId(null);
                        }}
                        className="w-full px-2.5 py-1 rounded bg-[#101322] border border-[#8B5CF6] text-sm text-[#F8FAFC] focus:outline-none"
                      />
                    ) : (
                      <h2 className="text-sm font-semibold text-[#F8FAFC] truncate">
                        {project.projectName}
                      </h2>
                    )}
                    <p className="text-xs text-[#9CA3AF] truncate">
                      {CATEGORY_META[project.category].shortLabel} · {project.reviewSettings.language}{' '}
                      · {project.reviewSettings.duration} min · {project.reviewSettings.aspectRatio}
                    </p>
                  </div>

                  {/* Production History Metadata */}
                  <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] bg-[#101322] border border-slate-800/70 rounded-lg px-3 py-2 tabular-nums">
                    <span className="text-[#9CA3AF]">
                      Script: <strong className="text-[#F8FAFC]">v{project.currentVersion || 0}</strong>{' '}
                      {project.scriptApproved ? (
                        <span className="text-emerald-400">Approved</span>
                      ) : (
                        <span className="text-amber-300">Draft</span>
                      )}
                    </span>
                    <span className="text-[#9CA3AF]">
                      Scenes: <strong className="text-[#F8FAFC]">{project.sceneCount}</strong>
                    </span>
                    <span className="text-[#9CA3AF]">
                      Clips:{' '}
                      <strong className="text-[#F8FAFC]">
                        {project.uploadedCount}/{project.sceneCount}
                      </strong>
                    </span>
                    <span className="text-[#9CA3AF]">
                      Exports:{' '}
                      <strong className="text-[#F8FAFC]">{project.completedExportCount}</strong>
                    </span>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] tabular-nums">
                      <span
                        className={`font-medium ${
                          project.status === 'Completed' ? 'text-emerald-400' : 'text-[#8B5CF6]'
                        }`}
                      >
                        {project.status}
                      </span>
                      <span className="text-[#9CA3AF]">{pct}%</span>
                    </div>
                    <div className="h-1.5 rounded-full bg-[#101322] overflow-hidden">
                      <div
                        className={`h-full ${
                          project.status === 'Completed'
                            ? 'bg-emerald-500'
                            : 'bg-gradient-to-r from-[#8B5CF6] to-[#3B82F6]'
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-800/70">
                    <span className="text-[11px] text-[#9CA3AF] tabular-nums">
                      {new Date(project.updatedAt).toLocaleDateString()}
                    </span>
                    <div className="flex items-center gap-0.5">
                      {hasCachedExport && (
                        <button
                          type="button"
                          onClick={() =>
                            void handleRedownloadExport(project.id, project.projectName)
                          }
                          className="p-1.5 rounded text-emerald-400 hover:bg-emerald-500/10 cursor-pointer"
                          title="Re-download exported MP4"
                          aria-label="Re-download exported MP4"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {project.status !== 'Completed' && (
                        <button
                          type="button"
                          onClick={() => setPendingComplete(project)}
                          className="p-1.5 rounded text-[#9CA3AF] hover:text-emerald-400 cursor-pointer"
                          title="Mark project completed"
                          aria-label="Mark project completed"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => toggleArchiveProject(project.id)}
                        className="p-1.5 rounded text-[#9CA3AF] hover:text-[#F8FAFC] cursor-pointer"
                        title={isArchived ? 'Restore from Archive' : 'Archive project'}
                        aria-label={isArchived ? 'Restore from Archive' : 'Archive project'}
                      >
                        {isArchived ? (
                          <ArchiveRestore className="w-3.5 h-3.5" />
                        ) : (
                          <Archive className="w-3.5 h-3.5" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingId(project.id);
                          setEditValue(project.projectName);
                        }}
                        className="p-1.5 rounded text-[#9CA3AF] hover:text-[#F8FAFC] cursor-pointer"
                        title="Rename"
                        aria-label="Rename project"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleCreateNewVersion(project.id)}
                        className="p-1.5 rounded text-[#9CA3AF] hover:text-[#F8FAFC] cursor-pointer"
                        title="Create New Version"
                        aria-label="Create new version"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setPendingDelete(project)}
                        className="p-1.5 rounded text-[#9CA3AF] hover:text-rose-400 cursor-pointer"
                        title="Delete"
                        aria-label="Delete project"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleOpen(project)}
                        className="ml-1 px-3 py-1.5 rounded-lg bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-xs font-medium cursor-pointer"
                      >
                        Open
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )
      ) : visibleCompleted.length === 0 ? (
        <div className="rounded-2xl bg-[#15182A]/70 border border-dashed border-slate-800 p-12 text-center space-y-2">
          <p className="text-sm font-medium text-[#F8FAFC]">
            {normalizedQuery ? 'No matching completed reviews' : 'No completed reviews yet'}
          </p>
          <p className="text-xs text-[#9CA3AF] max-w-md mx-auto">
            After exporting a verified MP4 in Combine Video, confirm completion to add that title here
            and exclude it from future recommendations.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {visibleCompleted.map((item) => {
            const linkedProject = projects.find((p) => p.id === item.projectId);
            const hasCachedExport = Boolean(exportKeyByProject[item.projectId]);
            return (
              <article
                key={item.id}
                className="rounded-xl bg-[#15182A]/90 border border-emerald-500/25 p-5 flex flex-col gap-4"
              >
                <div className="flex items-start gap-3.5">
                  {item.posterUrl ? (
                    <img
                      src={item.posterUrl}
                      alt={item.title}
                      referrerPolicy="no-referrer"
                      className="w-12 h-16 rounded-md object-cover shrink-0 bg-[#101322]"
                    />
                  ) : (
                    <div className="w-12 h-16 rounded-md bg-[#101322] border border-slate-800 flex items-center justify-center shrink-0 text-emerald-400">
                      <CheckCircle2 className="w-5 h-5" />
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <h2 className="text-sm font-semibold text-[#F8FAFC] truncate">{item.title}</h2>
                    <p className="text-xs text-[#9CA3AF] mt-0.5">
                      {CATEGORY_META[item.category].shortLabel}
                      {item.releaseYear ? ` · ${item.releaseYear}` : ''}
                    </p>
                    <p className="text-[11px] text-[#9CA3AF]/80 mt-1 truncate">
                      {SOURCE_LABELS[item.source]} · ID: {item.canonicalKey}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800/70">
                  <span className="text-[11px] text-emerald-400 tabular-nums">
                    Completed {new Date(item.completedAt).toLocaleDateString()}
                  </span>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {hasCachedExport && linkedProject && (
                      <button
                        type="button"
                        onClick={() =>
                          void handleRedownloadExport(linkedProject.id, linkedProject.projectName)
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 text-[11px] text-emerald-200 cursor-pointer"
                      >
                        <Download className="w-3 h-3" />
                        <span>MP4</span>
                      </button>
                    )}
                    {linkedProject && (
                      <>
                        <button
                          type="button"
                          onClick={() => handleReopenCompleted(linkedProject.id)}
                          className="px-2.5 py-1.5 rounded-lg bg-[#101322] hover:bg-slate-800 border border-slate-700 text-[11px] text-[#F8FAFC] cursor-pointer"
                        >
                          Reopen
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleCreateNewVersion(linkedProject.id)}
                          className="px-2.5 py-1.5 rounded-lg bg-[#8B5CF6]/20 hover:bg-[#8B5CF6]/30 border border-[#8B5CF6]/40 text-[11px] text-violet-200 cursor-pointer"
                        >
                          New Version
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => setPendingRestore({ id: item.id, title: item.title })}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#101322] hover:bg-slate-800 border border-slate-700 text-[11px] text-[#F8FAFC] cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Restore</span>
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      <ConfirmModal
        open={Boolean(pendingDelete)}
        title="Delete Project"
        description={`Permanently delete "${pendingDelete?.projectName || ''}" and its locally stored video clips?`}
        confirmLabel="Delete"
        destructive
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => {
          if (pendingDelete) void deleteProject(pendingDelete.id);
          setPendingDelete(null);
        }}
      />

      <ConfirmModal
        open={Boolean(pendingComplete)}
        title="Mark Project Completed"
        description={`Mark "${pendingComplete?.contentTitle || pendingComplete?.projectName || ''}" as completed? It will move to Completed Projects and be hidden from default discovery recommendations.`}
        confirmLabel="Mark Completed"
        onCancel={() => setPendingComplete(null)}
        onConfirm={() => {
          if (pendingComplete) void markProjectCompleted(pendingComplete.id);
          setPendingComplete(null);
        }}
      />

      <ConfirmModal
        open={Boolean(pendingRestore)}
        title="Restore Title to Recommendations"
        description={`Restore "${pendingRestore?.title || ''}" so it can appear in future Top 20 discovery recommendations again?`}
        confirmLabel="Restore Title"
        onCancel={() => setPendingRestore(null)}
        onConfirm={() => {
          if (pendingRestore) void restoreCompletedTitle(pendingRestore.id);
          setPendingRestore(null);
        }}
      />
    </div>
  );
}
