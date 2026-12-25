import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, CheckCircle2, Cpu, Plus, RotateCcw } from 'lucide-react';
import { useStudio } from '../context/StudioContext.tsx';
import { fetchProvidersOverview, type ProvidersOverviewResponse } from '../lib/api.ts';
import { STUDIO_HERO_ART } from '../components/CategoryArt.ts';
import { CATEGORY_META, type Project } from '../../shared/types.ts';

function getResumePath(project: Project): string {
  if (
    project.promptsDownloadedAt ||
    project.completedExportCount > 0 ||
    project.uploadedCount > 0 ||
    project.status === 'Video Production' ||
    project.status === 'Editing' ||
    project.status === 'Completed'
  ) {
    return '/studio/combine';
  }
  if (project.status === 'Scene Prompts Ready') {
    return '/studio/prompts';
  }
  if (project.status === 'Script Approved' || project.status === 'Script Generated') {
    return '/studio/script';
  }
  return '/studio/config';
}

export function DashboardPage() {
  const navigate = useNavigate();
  const { projects, completedTitles, archivedProjectIds, stats, loadingProjects, selectProject } =
    useStudio();

  const [providerOverview, setProviderOverview] = useState<ProvidersOverviewResponse | null>(null);
  const [providerLoadError, setProviderLoadError] = useState(false);

  // Read lightweight provider metadata only (NO AI generation or test calls)
  useEffect(() => {
    let cancelled = false;
    fetchProvidersOverview()
      .then((res) => {
        if (!cancelled) {
          setProviderOverview(res);
          setProviderLoadError(false);
        }
      })
      .catch(() => {
        if (!cancelled) setProviderLoadError(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const recentProjects = projects
    .filter((p) => !archivedProjectIds.includes(p.id) && p.status !== 'Completed')
    .slice(0, 6);

  const completedList = completedTitles.slice(0, 6);

  const openProject = (project: Project) => {
    selectProject(project.id);
    navigate(getResumePath(project));
  };

  return (
    <div className="space-y-10">
      {/* Minimal Cinematic Hero */}
      <section className="relative rounded-2xl overflow-hidden border border-slate-800/70 bg-[#101322]">
        <img
          src={STUDIO_HERO_ART}
          alt=""
          className="absolute inset-0 w-full h-full object-cover opacity-[0.18]"
        />
        <div className="absolute inset-0 bg-gradient-to-r from-[#080A12]/95 via-[#080A12]/80 to-[#080A12]/45" />
        <div className="absolute inset-0 bg-gradient-to-t from-[#080A12]/90 via-transparent to-transparent" />

        <div className="relative px-6 py-14 sm:px-12 sm:py-20 max-w-2xl">
          <p className="text-xs font-medium uppercase tracking-[0.22em] text-[#EF4444] mb-4">
            KidZoro Creations
          </p>
          <h1 className="font-display text-3xl sm:text-5xl font-bold tracking-tight text-[#F8FAFC] leading-[1.12]">
            Your Stories. Your Vision. Your Creation.
          </h1>
          <p className="mt-4 text-sm sm:text-base text-[#9CA3AF] leading-relaxed max-w-xl">
            Pick any Anime, Movie, Web Series, K-Drama, or TV Series. Generate natural Tamil or
            English scripts, split into 10-second scenes, copy your permanent Host Template and
            Gemini prompts, upload clips, and combine them into one MP4.
          </p>

          <div className="mt-7 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => navigate('/create')}
              className="inline-flex items-center gap-2.5 px-7 py-3.5 rounded-xl bg-[#EF4444] hover:bg-[#DC2626] text-white text-sm font-semibold transition-all shadow-lg shadow-[#EF4444]/20 whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Create New Project</span>
            </button>
            <Link
              to="/host-template"
              className="inline-flex items-center gap-2 px-5 py-3.5 rounded-xl bg-[#15182A] hover:bg-slate-800 border border-slate-700/80 text-sm font-medium text-[#F8FAFC] transition-colors whitespace-nowrap"
            >
              <span>Host Template</span>
              <ArrowRight className="w-4 h-4 text-[#3B82F6]" />
            </Link>
          </div>
        </div>
      </section>

      {/* Production Summary + AI Provider Status */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <section
          aria-label="Production statistics"
          className="lg:col-span-2 rounded-2xl bg-[#101322] border border-slate-800/80 p-6 flex flex-col justify-between gap-4"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-base font-semibold text-[#F8FAFC]">
              Studio Overview
            </h2>
            <Link
              to="/projects"
              className="text-xs font-medium text-[#3B82F6] hover:text-blue-300"
            >
              Manage projects
            </Link>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-5">
            <div>
              <p className="text-xs text-[#9CA3AF]">Total Projects</p>
              <p className="mt-1 font-display text-2xl font-bold text-[#F8FAFC] tabular-nums">
                {stats.totalProjects}
              </p>
            </div>
            <div>
              <p className="text-xs text-[#9CA3AF]">In Progress</p>
              <p className="mt-1 font-display text-2xl font-bold text-[#8B5CF6] tabular-nums">
                {stats.inProgressProjects}
              </p>
            </div>
            <div>
              <p className="text-xs text-[#9CA3AF]">Completed</p>
              <p className="mt-1 font-display text-2xl font-bold text-emerald-400 tabular-nums">
                {stats.completedVideos}
              </p>
            </div>
            <div>
              <p className="text-xs text-[#9CA3AF]">Uploaded Clips</p>
              <p className="mt-1 font-display text-2xl font-bold text-[#3B82F6] tabular-nums">
                {stats.videosUploaded}
              </p>
            </div>
          </div>
        </section>

        {/* AI Provider Status (Read-only metadata — zero generation calls) */}
        <section
          aria-label="AI Provider Status"
          className="rounded-2xl bg-[#101322] border border-slate-800/80 p-6 space-y-4"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-base font-semibold text-[#F8FAFC] flex items-center gap-2">
              <Cpu className="w-4 h-4 text-[#3B82F6]" />
              <span>AI Provider Status</span>
            </h2>
            <Link
              to="/providers"
              className="text-xs font-medium text-[#3B82F6] hover:text-blue-300 whitespace-nowrap"
            >
              AI Settings
            </Link>
          </div>

          {providerLoadError ? (
            <p className="text-xs text-[#9CA3AF]">
              Unable to read provider metadata right now. Open AI Settings to check server status.
            </p>
          ) : !providerOverview ? (
            <div className="space-y-2">
              {[1, 2, 3].map((i) => (
                <div key={i} className="h-8 rounded-lg bg-[#15182A] animate-pulse" />
              ))}
            </div>
          ) : (
            <div className="space-y-2">
              {providerOverview.providers.map((p) => {
                const isPrimary = providerOverview.settings.primaryProvider === p.id;
                const statusLabel = !p.configured
                  ? 'Not configured'
                  : !p.enabled
                  ? 'Disabled'
                  : p.lastErrorClass === 'billing' || p.lastErrorClass === 'quota_exhausted'
                  ? 'Limit / credit error'
                  : p.health === 'cooldown'
                  ? 'Cooling down'
                  : p.lastSuccessAt
                  ? 'Configured (used)'
                  : 'Configured · Credits unknown';

                const statusClass = !p.configured || !p.enabled
                  ? 'text-[#9CA3AF]'
                  : p.lastErrorClass === 'billing' || p.lastErrorClass === 'quota_exhausted' || p.health === 'cooldown'
                  ? 'text-amber-300'
                  : p.lastSuccessAt
                  ? 'text-emerald-400'
                  : 'text-slate-300';

                return (
                  <div
                    key={p.id}
                    className="flex items-center justify-between gap-2 rounded-lg bg-[#15182A]/90 border border-slate-800/70 px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-medium text-[#F8FAFC] truncate">
                        {p.name}
                        {isPrimary ? (
                          <span className="ml-1.5 text-[10px] text-[#3B82F6] font-normal">
                            Primary
                          </span>
                        ) : null}
                      </p>
                      <p className="text-[11px] text-[#9CA3AF] truncate">{p.model}</p>
                    </div>
                    <span className={`text-[11px] font-medium shrink-0 ${statusClass}`}>
                      {statusLabel}
                    </span>
                  </div>
                );
              })}
              <p className="text-[11px] text-[#9CA3AF]/80 pt-1">
                Status reflects configuration only — no credit checks or AI calls are sent here.
              </p>
            </div>
          )}
        </section>
      </div>

      {/* Recent Projects */}
      <section aria-label="Recent projects">
        <div className="flex items-end justify-between gap-4 mb-5">
          <div>
            <h2 className="font-display text-xl font-semibold text-[#F8FAFC]">Recent Projects</h2>
            <p className="text-xs text-[#9CA3AF] mt-1">
              Pick up where you left off in your guided workflow.
            </p>
          </div>
          {projects.length > 0 && (
            <Link
              to="/projects"
              className="inline-flex items-center gap-1 text-xs font-medium text-[#8B5CF6] hover:text-violet-300 transition-colors whitespace-nowrap"
            >
              <span>View all</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          )}
        </div>

        {loadingProjects ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {[1, 2, 3].map((i) => (
              <div
                key={i}
                className="h-28 rounded-xl bg-[#15182A] border border-slate-800/70 animate-pulse"
              />
            ))}
          </div>
        ) : recentProjects.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-800 bg-[#101322]/60 p-10 text-center">
            <p className="text-sm font-medium text-[#F8FAFC]">No active projects yet</p>
            <p className="text-xs text-[#9CA3AF] mt-1.5 max-w-md mx-auto">
              Create a project to choose a category, discover cached titles, and write your first
              review script.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {recentProjects.map((project) => (
              <button
                key={project.id}
                type="button"
                onClick={() => openProject(project)}
                className="text-left p-5 rounded-xl bg-[#15182A]/85 hover:bg-[#15182A] border border-slate-800/80 hover:border-[#8B5CF6]/50 transition-all cursor-pointer flex flex-col gap-3"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="text-sm font-semibold text-[#F8FAFC] truncate">
                      {project.projectName}
                    </h3>
                    <p className="text-xs text-[#9CA3AF] mt-0.5 truncate">
                      {CATEGORY_META[project.category].shortLabel} · {project.reviewSettings.duration} min ·{' '}
                      {project.reviewSettings.aspectRatio}
                    </p>
                  </div>
                </div>

                <div className="flex items-center justify-between text-xs pt-2 border-t border-slate-800/60 tabular-nums">
                  <span className="text-[#8B5CF6] font-medium">{project.status}</span>
                  <span className="text-[#9CA3AF]">
                    {project.sceneCount > 0
                      ? `${project.uploadedCount}/${project.sceneCount} clips`
                      : new Date(project.updatedAt).toLocaleDateString()}
                  </span>
                </div>
              </button>
            ))}
          </div>
        )}
      </section>

      {/* Completed Projects Section */}
      <section aria-label="Completed projects">
        <div className="flex items-end justify-between gap-4 mb-5">
          <div>
            <h2 className="font-display text-xl font-semibold text-[#F8FAFC] flex items-center gap-2">
              <CheckCircle2 className="w-5 h-5 text-emerald-400" />
              <span>Completed Projects</span>
            </h2>
            <p className="text-xs text-[#9CA3AF] mt-1">
              Completed titles are automatically excluded from default discovery recommendations.
            </p>
          </div>
          {completedTitles.length > 0 && (
            <Link
              to="/projects?tab=completed"
              className="inline-flex items-center gap-1 text-xs font-medium text-emerald-400 hover:text-emerald-300 transition-colors whitespace-nowrap"
            >
              <span>View all ({completedTitles.length})</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          )}
        </div>

        {completedList.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-800 bg-[#101322]/60 p-8 text-center">
            <p className="text-sm font-medium text-[#F8FAFC]">No completed projects yet</p>
            <p className="text-xs text-[#9CA3AF] mt-1 max-w-md mx-auto">
              Titles are only marked completed when you explicitly mark a project complete in
              Projects or after exporting.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {completedList.map((item) => {
              const linked = projects.find((p) => p.id === item.projectId);
              return (
                <article
                  key={item.id}
                  className="p-4 rounded-xl bg-[#15182A]/85 border border-emerald-500/25 flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    {item.posterUrl ? (
                      <img
                        src={item.posterUrl}
                        alt={item.title}
                        referrerPolicy="no-referrer"
                        className="w-10 h-14 rounded object-cover bg-[#101322] shrink-0"
                      />
                    ) : (
                      <div className="w-10 h-14 rounded bg-[#101322] border border-slate-800 flex items-center justify-center text-emerald-400 shrink-0">
                        <CheckCircle2 className="w-4 h-4" />
                      </div>
                    )}
                    <div className="min-w-0">
                      <h3 className="text-sm font-semibold text-[#F8FAFC] truncate">
                        {item.title}
                      </h3>
                      <p className="text-xs text-[#9CA3AF] mt-0.5 truncate">
                        {CATEGORY_META[item.category].shortLabel}
                        {item.releaseYear ? ` · ${item.releaseYear}` : ''}
                      </p>
                      <p className="text-[11px] text-emerald-400 mt-0.5 tabular-nums">
                        Completed {new Date(item.completedAt).toLocaleDateString()}
                      </p>
                    </div>
                  </div>
                  {linked && (
                    <button
                      type="button"
                      onClick={() => openProject(linked)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#101322] hover:bg-slate-800 border border-slate-700 text-xs text-[#F8FAFC] cursor-pointer shrink-0"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Reopen</span>
                    </button>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
