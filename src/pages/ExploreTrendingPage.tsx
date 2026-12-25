import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  ExternalLink,
  PenLine,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import { fetchTrending } from '../lib/api.ts';
import {
  filterExcludedMediaItems,
  formatCacheAge,
  readDiscoveryCache,
  writeDiscoveryCache,
} from '../lib/discoveryCache.ts';
import { useStudio } from '../context/StudioContext.tsx';
import { TitleCard } from '../components/TitleCard.tsx';
import {
  CATEGORY_META,
  SOURCE_LABELS,
  type ContentCategory,
  type MediaItem,
  type Project,
  type SourceCitation,
  type TrendingResponse,
} from '../../shared/types.ts';

const VALID_CATEGORIES: ContentCategory[] = ['anime', 'movies', 'web_series', 'k_drama'];

export function ExploreTrendingPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const {
    completedTitles,
    getCompletedExclusions,
    isTitleCompleted,
    findExistingProjectForMedia,
    selectProject,
    createProjectFromMedia,
    pushToast,
  } = useStudio();

  const initialCat = searchParams.get('category') as ContentCategory | null;
  const category: ContentCategory =
    initialCat && VALID_CATEGORIES.includes(initialCat) ? initialCat : 'anime';

  const [queryInput, setQueryInput] = useState('');
  const [activeQuery, setActiveQuery] = useState('');
  const [data, setData] = useState<TrendingResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [detailItem, setDetailItem] = useState<MediaItem | null>(null);
  const [duplicateWarning, setDuplicateWarning] = useState<{
    item: MediaItem;
    existing: Project | null;
    completed: boolean;
  } | null>(null);
  const [creatingId, setCreatingId] = useState<string | null>(null);

  const [showManual, setShowManual] = useState(false);
  const [manualTitle, setManualTitle] = useState('');
  const [manualYear, setManualYear] = useState('');
  const [manualOverview, setManualOverview] = useState('');

  const [rawItems, setRawItems] = useState<MediaItem[]>([]);
  const [cacheSourceLabel, setCacheSourceLabel] = useState<string | null>(null);

  const loadTitles = useCallback(
    async (cat: ContentCategory, q: string, refresh = false) => {
      const { excludeIds, excludeTitles } = getCompletedExclusions();
      const cachedRead = readDiscoveryCache(cat, q);

      if (!refresh && cachedRead?.isFresh) {
        const filtered = filterExcludedMediaItems(
          cachedRead.entry.response.items,
          excludeIds,
          excludeTitles
        );
        setRawItems(cachedRead.entry.response.items);
        setData({
          ...cachedRead.entry.response,
          items: filtered.items,
          cached: true,
          excludedCount: filtered.excludedCount,
        });
        setCacheSourceLabel(`Saved locally · ${formatCacheAge(cachedRead.ageMs)}`);
        setError(null);
        setLoading(false);
        return;
      }

      setLoading(true);
      setError(null);
      try {
        const res = await fetchTrending(cat, q, refresh, excludeIds, excludeTitles);
        writeDiscoveryCache(cat, q, res);
        const filtered = filterExcludedMediaItems(res.items, excludeIds, excludeTitles);
        setRawItems(res.items);
        setData({
          ...res,
          items: filtered.items,
          excludedCount: Math.max(res.excludedCount || 0, filtered.excludedCount),
        });
        setCacheSourceLabel(res.cached ? 'Server cache' : 'Fresh fetch');
      } catch (err) {
        if (cachedRead) {
          const filtered = filterExcludedMediaItems(
            cachedRead.entry.response.items,
            excludeIds,
            excludeTitles
          );
          setRawItems(cachedRead.entry.response.items);
          setData({
            ...cachedRead.entry.response,
            items: filtered.items,
            cached: true,
            excludedCount: filtered.excludedCount,
            notice: `Live discovery is temporarily unavailable (${err instanceof Error ? err.message : 'network error'}). Showing your saved cached list from ${formatCacheAge(cachedRead.ageMs)}.`,
          });
          setCacheSourceLabel(`Stale local cache · ${formatCacheAge(cachedRead.ageMs)}`);
          setError(null);
        } else {
          setRawItems([]);
          setData(null);
          setCacheSourceLabel(null);
          setError(err instanceof Error ? err.message : 'Unable to load popular titles.');
        }
      } finally {
        setLoading(false);
      }
    },
    [getCompletedExclusions]
  );

  // Load titles only when category or search query changes (reuses valid browser cache)
  useEffect(() => {
    void loadTitles(category, activeQuery, false);
  }, [category, activeQuery, loadTitles]);

  // Locally re-filter completed titles without triggering unnecessary API requests
  useEffect(() => {
    if (rawItems.length === 0) return;
    const { excludeIds, excludeTitles } = getCompletedExclusions();
    const filtered = filterExcludedMediaItems(rawItems, excludeIds, excludeTitles);
    setData((prev) =>
      prev
        ? {
            ...prev,
            items: filtered.items,
            excludedCount: filtered.excludedCount,
          }
        : prev
    );
  }, [completedTitles.length, rawItems, getCompletedExclusions]);

  const handleCategorySwitch = (cat: ContentCategory) => {
    setQueryInput('');
    setActiveQuery('');
    setSearchParams({ category: cat });
  };

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    setActiveQuery(queryInput.trim());
  };

  const createProjectNow = async (item: MediaItem) => {
    setCreatingId(item.id);
    try {
      let overrides: Partial<Project['reviewSettings']> | undefined;
      let customName: string | undefined;
      try {
        const raw = sessionStorage.getItem('kidzoro_pending_project_setup_v1');
        if (raw) {
          const parsed = JSON.parse(raw) as {
            customName?: string;
            overrides?: Partial<Project['reviewSettings']>;
          };
          overrides = parsed.overrides;
          customName = parsed.customName;
          sessionStorage.removeItem('kidzoro_pending_project_setup_v1');
        }
      } catch {
        // Ignore storage errors
      }
      await createProjectFromMedia(item, overrides, customName);
      navigate('/studio/config');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Unable to create project.', 'error');
    } finally {
      setCreatingId(null);
    }
  };

  const handleSelectTitle = async (item: MediaItem) => {
    const completed = isTitleCompleted(item);
    const existing = findExistingProjectForMedia(item);
    if (completed || existing) {
      setDuplicateWarning({ item, existing, completed });
      return;
    }
    await createProjectNow(item);
  };

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualTitle.trim()) return;
    const item: MediaItem = {
      id: `manual_${category}_${Date.now()}`,
      externalId: `manual_${Date.now()}`,
      category,
      source: 'manual',
      title: manualTitle.trim(),
      releaseYear: manualYear.trim(),
      rating: null,
      overview: manualOverview.trim() || `Manual entry for ${manualTitle.trim()}.`,
      popularity: null,
      posterUrl: null,
      backdropUrl: null,
      genres: [],
      verified: false,
    };
    await handleSelectTitle(item);
  };

  const citations: SourceCitation[] = data?.citations || [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <button
            type="button"
            onClick={() => navigate('/create')}
            className="inline-flex items-center gap-1.5 text-xs text-[#9CA3AF] hover:text-[#F8FAFC] mb-2 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to categories</span>
          </button>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#F8FAFC]">
            {data ? `${data.items.length} Available ` : 'Top 20 Popular '}
            {CATEGORY_META[category].label}
          </h1>
          <p className="text-xs sm:text-sm text-[#9CA3AF] mt-1">
            Source: {data ? SOURCE_LABELS[data.source] : CATEGORY_META[category].sourceName}
            {cacheSourceLabel ? (
              <>
                {' '}
                · <span className="text-[#3B82F6]">{cacheSourceLabel}</span>
              </>
            ) : data?.lastUpdated ? (
              <>
                {' '}
                · Updated {new Date(data.lastUpdated).toLocaleTimeString()}
                {data.cached ? ' (cached)' : ''}
              </>
            ) : null}
            {data && data.excludedCount ? (
              <>
                {' '}
                · {data.excludedCount} completed title{data.excludedCount === 1 ? '' : 's'} hidden
              </>
            ) : null}
          </p>
          {data?.rankingNote && (
            <p className="text-[11px] text-[#9CA3AF]/85 mt-1">{data.rankingNote}</p>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setShowManual((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#15182A] hover:bg-slate-800 border border-slate-700/80 text-xs font-medium text-[#F8FAFC] cursor-pointer whitespace-nowrap"
          >
            <PenLine className="w-3.5 h-3.5" />
            <span>Manual Title</span>
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadTitles(category, activeQuery, true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#15182A] hover:bg-slate-800 border border-slate-700/80 text-xs font-medium text-[#F8FAFC] cursor-pointer disabled:opacity-60 whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Category tabs + Search */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-800/70 pb-4">
        <div className="flex items-center gap-1.5 overflow-x-auto">
          {VALID_CATEGORIES.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => handleCategorySwitch(cat)}
              className={`px-3.5 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                category === cat
                  ? 'bg-[#8B5CF6] text-white'
                  : 'text-[#9CA3AF] hover:text-[#F8FAFC] hover:bg-[#15182A]'
              }`}
            >
              {CATEGORY_META[cat].label}
            </button>
          ))}
        </div>

        <form onSubmit={handleSearch} className="flex items-center gap-2 w-full md:w-80">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={queryInput}
              onChange={(e) => setQueryInput(e.target.value)}
              placeholder={`Search ${CATEGORY_META[category].shortLabel}...`}
              className="w-full pl-9 pr-3 py-2 rounded-lg bg-[#101322] border border-slate-700/80 text-xs text-[#F8FAFC] placeholder:text-[#9CA3AF]/60 focus:outline-none focus:border-[#8B5CF6]"
            />
          </div>
          <button
            type="submit"
            className="px-3.5 py-2 rounded-lg bg-[#15182A] hover:bg-slate-800 border border-slate-700/80 text-xs font-medium text-[#F8FAFC] cursor-pointer whitespace-nowrap"
          >
            Search
          </button>
        </form>
      </div>

      {/* Fallback / Cache Notice */}
      {data?.notice && !loading && (
        <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 px-4 py-3 flex items-start gap-2.5 text-xs text-amber-100">
          <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
          <div className="flex-1 leading-relaxed">{data.notice}</div>
          <button
            type="button"
            onClick={() => void loadTitles(category, activeQuery, true)}
            className="text-amber-200 hover:text-white underline shrink-0 cursor-pointer"
          >
            Retry Primary
          </button>
        </div>
      )}

      {/* Inline Manual Title Entry */}
      {showManual && (
        <form
          onSubmit={(e) => void handleManualSubmit(e)}
          className="rounded-xl bg-[#15182A] border border-slate-700/80 p-5 space-y-3"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[#F8FAFC]">
              Enter a {CATEGORY_META[category].label} Title Manually
            </h2>
            <button
              type="button"
              onClick={() => setShowManual(false)}
              className="text-[#9CA3AF] hover:text-[#F8FAFC] cursor-pointer"
              aria-label="Close manual entry"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <input
              type="text"
              required
              value={manualTitle}
              onChange={(e) => setManualTitle(e.target.value)}
              placeholder="Title name"
              className="sm:col-span-2 px-3 py-2 rounded-lg bg-[#101322] border border-slate-700/80 text-xs text-[#F8FAFC] placeholder:text-[#9CA3AF]/60 focus:outline-none focus:border-[#8B5CF6]"
            />
            <input
              type="text"
              value={manualYear}
              onChange={(e) => setManualYear(e.target.value)}
              placeholder="Year (optional)"
              className="px-3 py-2 rounded-lg bg-[#101322] border border-slate-700/80 text-xs text-[#F8FAFC] placeholder:text-[#9CA3AF]/60 focus:outline-none focus:border-[#8B5CF6]"
            />
          </div>
          <textarea
            rows={2}
            value={manualOverview}
            onChange={(e) => setManualOverview(e.target.value)}
            placeholder="Brief factual overview (optional)"
            className="w-full px-3 py-2 rounded-lg bg-[#101322] border border-slate-700/80 text-xs text-[#F8FAFC] placeholder:text-[#9CA3AF]/60 focus:outline-none focus:border-[#8B5CF6]"
          />
          <div className="flex justify-end">
            <button
              type="submit"
              className="px-4 py-2 rounded-lg bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-xs font-medium cursor-pointer"
            >
              Use This Title
            </button>
          </div>
        </form>
      )}

      {/* Results */}
      {loading ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4">
          {Array.from({ length: 10 }).map((_, idx) => (
            <div
              key={idx}
              className="aspect-[3/5] rounded-xl bg-[#15182A] border border-slate-800/70 animate-pulse"
            />
          ))}
        </div>
      ) : error ? (
        <div className="rounded-xl bg-[#15182A] border border-amber-500/30 p-8 text-center space-y-4">
          <p className="text-sm font-medium text-[#F8FAFC]">All discovery sources are temporarily unavailable</p>
          <p className="text-xs text-[#9CA3AF] max-w-lg mx-auto leading-relaxed">{error}</p>
          <div className="flex items-center justify-center gap-3 flex-wrap">
            <button
              type="button"
              onClick={() => void loadTitles(category, activeQuery, true)}
              className="px-4 py-2 rounded-lg bg-[#101322] border border-slate-700 text-xs text-[#F8FAFC] hover:border-slate-500 cursor-pointer"
            >
              Retry Live Fetch
            </button>
            <button
              type="button"
              onClick={() => setShowManual(true)}
              className="px-4 py-2 rounded-lg bg-[#8B5CF6] hover:bg-[#7C3AED] text-xs font-medium text-white cursor-pointer"
            >
              Enter Title Manually
            </button>
          </div>
        </div>
      ) : data && data.items.length > 0 ? (
        <div className="space-y-6">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4">
            {data.items.map((item, idx) => (
              <TitleCard
                key={item.id}
                item={item}
                rank={idx + 1}
                selected={creatingId === item.id}
                onSelect={(it) => void handleSelectTitle(it)}
                onViewDetails={(it) => setDetailItem(it)}
              />
            ))}
          </div>

          {data.items.length < 20 && (
            <p className="text-xs text-[#9CA3AF] text-center">
              Showing all {data.items.length} eligible non-completed titles available from{' '}
              {SOURCE_LABELS[data.source]}.
            </p>
          )}

          {citations.length > 0 && (
            <div className="rounded-xl bg-[#101322] border border-slate-800/70 p-4 space-y-2">
              <p className="text-xs font-medium text-[#F8FAFC]">
                Sources ({citations.length})
              </p>
              <div className="flex flex-wrap gap-x-4 gap-y-1.5">
                {citations.slice(0, 12).map((c) => (
                  <a
                    key={c.url}
                    href={c.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] text-[#3B82F6] hover:text-blue-300 transition-colors"
                  >
                    <span className="max-w-[220px] truncate">{c.title || c.url}</span>
                    <ExternalLink className="w-3 h-3 shrink-0" />
                  </a>
                ))}
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="rounded-xl bg-[#15182A]/70 border border-slate-800 p-10 text-center space-y-3">
          <p className="text-sm text-[#F8FAFC]">
            No eligible non-completed titles matched your request.
          </p>
          <p className="text-xs text-[#9CA3AF]">
            Try a different search query, restore a completed review in My Projects, or enter a
            title manually.
          </p>
          <button
            type="button"
            onClick={() => setShowManual(true)}
            className="px-4 py-2 rounded-lg bg-[#8B5CF6] text-xs font-medium text-white cursor-pointer"
          >
            Enter Title Manually
          </button>
        </div>
      )}

      {/* Detail Modal */}
      {detailItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm">
          <div className="w-full max-w-lg rounded-2xl bg-[#15182A] border border-slate-700/80 p-6 space-y-4">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs text-[#8B5CF6] font-medium">
                  {CATEGORY_META[detailItem.category].label} · {detailItem.releaseYear || 'Current'} ·{' '}
                  {SOURCE_LABELS[detailItem.source]}
                </p>
                <h2 className="font-display text-xl font-bold text-[#F8FAFC] mt-0.5">
                  {detailItem.title}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setDetailItem(null)}
                className="text-[#9CA3AF] hover:text-[#F8FAFC] p-1 cursor-pointer"
                aria-label="Close details"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {detailItem.genres.length > 0 && (
              <p className="text-xs text-[#9CA3AF]">{detailItem.genres.join(' · ')}</p>
            )}

            <p className="text-sm text-[#F8FAFC]/90 leading-relaxed">{detailItem.overview}</p>

            {detailItem.episodesOrRuntime && (
              <p className="text-xs text-[#9CA3AF]">{detailItem.episodesOrRuntime}</p>
            )}

            {detailItem.popularityLabel && (
              <p className="text-xs text-[#3B82F6]">{detailItem.popularityLabel}</p>
            )}

            <div className="flex items-center justify-between gap-3 pt-3 border-t border-slate-800/80">
              {detailItem.sourceUrl ? (
                <a
                  href={detailItem.sourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-xs text-[#3B82F6] hover:text-blue-300"
                >
                  <span>Open source page</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              ) : (
                <span className="text-xs text-[#9CA3AF]">{SOURCE_LABELS[detailItem.source]}</span>
              )}
              <button
                type="button"
                onClick={() => {
                  const chosen = detailItem;
                  setDetailItem(null);
                  void handleSelectTitle(chosen);
                }}
                className="px-5 py-2.5 rounded-lg bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-xs font-semibold cursor-pointer"
              >
                Start Review Project
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Duplicate Project / Completed Title Guard Modal */}
      {duplicateWarning && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl bg-[#15182A] border border-slate-700/80 p-6 space-y-4">
            <h2 className="font-display text-lg font-bold text-[#F8FAFC]">
              {duplicateWarning.completed ? 'Title Already Completed' : 'Existing Project Found'}
            </h2>
            <p className="text-sm text-[#9CA3AF] leading-relaxed">
              {duplicateWarning.completed
                ? `"${duplicateWarning.item.title}" is already in your Completed Reviews list. Restore it in My Projects if you want to create a new review for it.`
                : `You already have a project for "${duplicateWarning.item.title}" (${duplicateWarning.existing?.status}). Open the existing project to avoid duplicates.`}
            </p>
            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setDuplicateWarning(null)}
                className="px-4 py-2 rounded-lg bg-[#101322] border border-slate-700 text-xs text-[#F8FAFC] cursor-pointer"
              >
                Close
              </button>
              {duplicateWarning.existing && (
                <button
                  type="button"
                  onClick={() => {
                    const id = duplicateWarning.existing!.id;
                    setDuplicateWarning(null);
                    selectProject(id);
                    navigate('/studio/config');
                  }}
                  className="px-4 py-2 rounded-lg bg-[#8B5CF6] hover:bg-[#7C3AED] text-xs font-semibold text-white cursor-pointer"
                >
                  Open Existing Project
                </button>
              )}
              {duplicateWarning.completed && (
                <button
                  type="button"
                  onClick={() => {
                    setDuplicateWarning(null);
                    navigate('/projects?tab=completed');
                  }}
                  className="px-4 py-2 rounded-lg bg-[#3B82F6] hover:bg-blue-500 text-xs font-semibold text-white cursor-pointer"
                >
                  View Completed Reviews
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
