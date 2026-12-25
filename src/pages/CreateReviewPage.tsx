import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, Check, PenLine, UserCheck } from 'lucide-react';
import { useStudio } from '../context/StudioContext.tsx';
import { CATEGORY_ART } from '../components/CategoryArt.ts';
import {
  CATEGORY_META,
  type AspectRatio,
  type ContentCategory,
  type MediaItem,
  type ReviewSettings,
  type ScriptLanguage,
  type VideoDuration,
} from '../../shared/types.ts';
import { logStudioEvent } from '../../shared/logger.ts';

const PENDING_PROJECT_SETUP_KEY = 'kidzoro_pending_project_setup_v1';

type CategoryCardId = ContentCategory | 'tv_series' | 'custom';

interface CategoryCardSpec {
  id: CategoryCardId;
  mappedCategory: ContentCategory;
  label: string;
  sourceName: string;
  description: string;
  art: string;
}

const CATEGORY_CARDS: CategoryCardSpec[] = [
  {
    id: 'anime',
    mappedCategory: 'anime',
    label: CATEGORY_META.anime.label,
    sourceName: CATEGORY_META.anime.sourceName,
    description: CATEGORY_META.anime.description,
    art: CATEGORY_ART.anime,
  },
  {
    id: 'movies',
    mappedCategory: 'movies',
    label: CATEGORY_META.movies.label,
    sourceName: CATEGORY_META.movies.sourceName,
    description: CATEGORY_META.movies.description,
    art: CATEGORY_ART.movies,
  },
  {
    id: 'web_series',
    mappedCategory: 'web_series',
    label: CATEGORY_META.web_series.label,
    sourceName: CATEGORY_META.web_series.sourceName,
    description: CATEGORY_META.web_series.description,
    art: CATEGORY_ART.web_series,
  },
  {
    id: 'k_drama',
    mappedCategory: 'k_drama',
    label: CATEGORY_META.k_drama.label,
    sourceName: CATEGORY_META.k_drama.sourceName,
    description: CATEGORY_META.k_drama.description,
    art: CATEGORY_ART.k_drama,
  },
  {
    id: 'tv_series',
    mappedCategory: 'web_series',
    label: 'TV Series',
    sourceName: 'Public TV Discovery',
    description: 'Popular broadcast shows, sitcoms, and long-running television series.',
    art: CATEGORY_ART.web_series,
  },
  {
    id: 'custom',
    mappedCategory: 'movies',
    label: 'Custom',
    sourceName: 'Manual Entry',
    description: 'Review any specific title, franchise, or custom topic by entering it directly.',
    art: CATEGORY_ART.movies,
  },
];

export function CreateReviewPage() {
  const navigate = useNavigate();
  const { createProjectFromMedia, preferences, presenterProfile, presenterPhotos, pushToast } = useStudio();
  const [selectedCard, setSelectedCard] = useState<CategoryCardId>('anime');
  const [selectedCategory, setSelectedCategory] = useState<ContentCategory>('anime');
  const [showManual, setShowManual] = useState(false);
  const [manualTitle, setManualTitle] = useState('');
  const [manualYear, setManualYear] = useState('');
  const [manualOverview, setManualOverview] = useState('');
  const [customName, setCustomName] = useState('');
  const [language, setLanguage] = useState<ScriptLanguage>(preferences.defaultLanguage);
  const [duration, setDuration] = useState<VideoDuration>(preferences.defaultDuration);
  const [clipDurationSeconds, setClipDurationSeconds] = useState<number>(10);
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>(preferences.defaultAspectRatio);
  const [submitting, setSubmitting] = useState(false);

  const buildOverrides = (): Partial<ReviewSettings> => ({
    language,
    duration,
    aspectRatio,
    clipDurationSeconds,
    geminiWorkflow: clipDurationSeconds === 10 ? 'custom_10s' : 'veo_3_1',
  });

  const stashPendingSetup = () => {
    try {
      sessionStorage.setItem(
        PENDING_PROJECT_SETUP_KEY,
        JSON.stringify({
          customName: customName.trim() || undefined,
          overrides: buildOverrides(),
        })
      );
    } catch {
      // Ignore storage errors
    }
  };

  const handleSelectCard = (card: CategoryCardSpec) => {
    setSelectedCard(card.id);
    logStudioEvent('INFO', 'CATEGORY_SELECTED', {
      category: card.id === 'custom' ? 'custom' : card.mappedCategory,
      title: card.label,
    });
    if (card.id === 'custom') {
      setShowManual(true);
      window.setTimeout(() => {
        document.getElementById('manual-entry-form')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        document.getElementById('manual-title-input')?.focus();
      }, 60);
      return;
    }
    setSelectedCategory(card.mappedCategory);
  };

  const handleContinueToDiscovery = () => {
    if (selectedCard === 'custom') {
      setShowManual(true);
      window.setTimeout(() => {
        document.getElementById('manual-entry-form')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        document.getElementById('manual-title-input')?.focus();
      }, 60);
      return;
    }
    stashPendingSetup();
    navigate(`/trending?category=${selectedCategory}`);
  };

  const handleManualCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualTitle.trim()) {
      pushToast('Please enter a title first.', 'error');
      return;
    }
    setSubmitting(true);
    try {
      const media: MediaItem = {
        id: `manual_${selectedCategory}_${Date.now()}`,
        externalId: `manual_${Date.now()}`,
        category: selectedCategory,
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
      try {
        sessionStorage.removeItem(PENDING_PROJECT_SETUP_KEY);
      } catch {
        // Ignore storage errors
      }
      await createProjectFromMedia(media, buildOverrides(), customName.trim() || undefined);
      navigate('/studio/config');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Unable to create project.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-8">
      <div>
        <p className="text-xs font-medium uppercase tracking-[0.2em] text-[#8B5CF6]">
          Step 1 of 4
        </p>
        <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#F8FAFC] mt-1">
          Choose a Content Category
        </h1>
        <p className="text-sm text-[#9CA3AF] mt-2 max-w-xl">
          Select Anime, Movies, Web Series, K-Drama, TV Series, or Custom to start a new review
          project.
        </p>
        <div className="mt-4 inline-flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-xl bg-[#15182A]/90 border border-slate-800/80 px-3.5 py-2 text-xs text-[#9CA3AF]">
          <span className="inline-flex items-center gap-1.5 text-[#F8FAFC] font-medium">
            <UserCheck className="w-3.5 h-3.5 text-[#8B5CF6]" />
            {presenterProfile.name}
            {presenterPhotos.length > 0 ? (
              <span className="text-emerald-300 font-normal">
                ({presenterPhotos.length} ref photo{presenterPhotos.length === 1 ? '' : 's'})
              </span>
            ) : (
              <span className="text-amber-300 font-normal">(no ref photos)</span>
            )}
          </span>
          <span className="text-slate-700">·</span>
          <span>
            Defaults: {preferences.defaultLanguage}, {preferences.defaultDuration} min,{' '}
            {preferences.defaultAspectRatio}, {preferences.defaultScriptStyle}
          </span>
          <Link to="/settings" className="text-[#8B5CF6] hover:text-[#A78BFA] underline ml-1">
            Settings
          </Link>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
        {CATEGORY_CARDS.map((card) => {
          const isSelected = selectedCard === card.id;
          return (
            <button
              key={card.id}
              type="button"
              onClick={() => handleSelectCard(card)}
              className={`group relative aspect-[4/3] sm:aspect-[16/11] rounded-2xl overflow-hidden text-left border transition-all duration-300 cursor-pointer ${
                isSelected
                  ? 'border-[#8B5CF6] ring-2 ring-[#8B5CF6]/40 scale-[1.01]'
                  : 'border-slate-800/80 hover:border-slate-600'
              }`}
            >
              <img
                src={card.art}
                alt=""
                className={`absolute inset-0 w-full h-full object-cover transition-transform duration-500 ${
                  isSelected ? 'scale-105 opacity-75' : 'opacity-45 group-hover:scale-105 group-hover:opacity-65'
                }`}
              />
              <div className="absolute inset-0 bg-gradient-to-t from-[#080A12] via-[#080A12]/55 to-transparent" />

              {isSelected && (
                <div className="absolute top-3.5 right-3.5 w-7 h-7 rounded-full bg-[#8B5CF6] flex items-center justify-center text-white">
                  <Check className="w-4 h-4" />
                </div>
              )}

              <div className="relative h-full p-5 flex flex-col justify-end">
                <p className="text-[11px] font-medium uppercase tracking-wider text-[#3B82F6]">
                  {card.sourceName}
                </p>
                <h2 className="font-display text-2xl font-bold text-[#F8FAFC] mt-1">
                  {card.label}
                </h2>
                <p className="text-xs text-[#9CA3AF] mt-1.5 leading-relaxed">
                  {card.description}
                </p>
              </div>
            </button>
          );
        })}
      </div>

      {/* Project Details Bar */}
      <section className="rounded-2xl bg-[#15182A]/90 border border-slate-800/80 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-[#F8FAFC]">Project Details</h2>
            <p className="text-xs text-[#9CA3AF] mt-0.5">
              Defaults are pre-selected for a {duration} min ({Math.ceil((duration * 60) / clipDurationSeconds)} × {clipDurationSeconds}s) {language} review.
            </p>
          </div>
          {clipDurationSeconds === 10 && (
            <span className="text-[11px] text-amber-200 bg-amber-500/10 border border-amber-500/30 rounded-lg px-2.5 py-1">
              10s planning unit (Gemini / Veo 3.1 single clips cap at 8s)
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <label className="block space-y-1 sm:col-span-2 lg:col-span-1">
            <span className="text-[11px] text-[#9CA3AF]">Project Name (Optional)</span>
            <input
              type="text"
              value={customName}
              onChange={(e) => setCustomName(e.target.value)}
              placeholder="Auto from title"
              className="w-full px-3 py-2 rounded-lg bg-[#101322] border border-slate-700/80 text-xs text-[#F8FAFC] placeholder:text-[#9CA3AF]/50 focus:outline-none focus:border-[#8B5CF6]"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-[11px] text-[#9CA3AF]">Language</span>
            <select
              value={language}
              onChange={(e) => setLanguage(e.target.value as ScriptLanguage)}
              className="w-full px-3 py-2 rounded-lg bg-[#101322] border border-slate-700/80 text-xs text-[#F8FAFC] focus:outline-none focus:border-[#8B5CF6]"
            >
              <option value="Tamil">Tamil</option>
              <option value="English">English</option>
              <option value="Tanglish">Tanglish</option>
            </select>
          </label>

          <label className="block space-y-1">
            <span className="text-[11px] text-[#9CA3AF]">Video Duration</span>
            <select
              value={duration}
              onChange={(e) => setDuration(Number(e.target.value) as VideoDuration)}
              className="w-full px-3 py-2 rounded-lg bg-[#101322] border border-slate-700/80 text-xs text-[#F8FAFC] focus:outline-none focus:border-[#8B5CF6]"
            >
              <option value={1}>1 min</option>
              <option value={2}>2 min</option>
              <option value={2.5}>2.5 min</option>
              <option value={3}>3 min</option>
            </select>
          </label>

          <label className="block space-y-1">
            <span className="text-[11px] text-[#9CA3AF]">Scene Duration</span>
            <select
              value={clipDurationSeconds}
              onChange={(e) => setClipDurationSeconds(Number(e.target.value))}
              className="w-full px-3 py-2 rounded-lg bg-[#101322] border border-slate-700/80 text-xs text-[#F8FAFC] focus:outline-none focus:border-[#8B5CF6]"
            >
              <option value={10}>10 seconds (Default)</option>
              <option value={8}>8 seconds (Veo 3.1 max)</option>
              <option value={6}>6 seconds (Veo 3.1)</option>
              <option value={4}>4 seconds (Veo 3.1)</option>
            </select>
          </label>

          <label className="block space-y-1">
            <span className="text-[11px] text-[#9CA3AF]">Aspect Ratio</span>
            <select
              value={aspectRatio}
              onChange={(e) => setAspectRatio(e.target.value as AspectRatio)}
              className="w-full px-3 py-2 rounded-lg bg-[#101322] border border-slate-700/80 text-xs text-[#F8FAFC] focus:outline-none focus:border-[#8B5CF6]"
            >
              <option value="16:9">16:9 Landscape (YouTube · 30:70 Split-Screen)</option>
              <option value="9:16">9:16 Portrait (Shorts/Reels)</option>
              <option value="1:1">1:1 Square</option>
            </select>
          </label>
        </div>
      </section>

      <div className="flex flex-wrap items-center justify-between gap-4 pt-2 border-t border-slate-800/70">
        <button
          type="button"
          onClick={() => setShowManual((prev) => !prev)}
          className="inline-flex items-center gap-2 text-sm text-[#9CA3AF] hover:text-[#F8FAFC] transition-colors cursor-pointer"
        >
          <PenLine className="w-4 h-4" />
          <span>{showManual ? 'Hide manual title entry' : 'Or enter a title manually'}</span>
        </button>

        <button
          type="button"
          onClick={handleContinueToDiscovery}
          className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-[#8B5CF6] hover:bg-[#7C3AED] text-white text-sm font-semibold transition-colors whitespace-nowrap cursor-pointer"
        >
          <span>
            {selectedCard === 'custom'
              ? 'Enter Custom Title Below'
              : selectedCard === 'tv_series'
                ? 'Explore Top 20 TV Series'
                : `Explore Top 20 ${CATEGORY_META[selectedCategory].shortLabel}`}
          </span>
          <ArrowRight className="w-4 h-4" />
        </button>
      </div>

      {showManual && (
        <form
          id="manual-entry-form"
          onSubmit={(e) => void handleManualCreate(e)}
          className="rounded-2xl bg-[#15182A]/90 border border-slate-800/80 p-6 space-y-4 max-w-2xl"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="font-display text-lg font-semibold text-[#F8FAFC]">
              {selectedCard === 'custom'
                ? 'Custom Title Entry'
                : `Manual ${selectedCard === 'tv_series' ? 'TV Series' : CATEGORY_META[selectedCategory].label} Entry`}
            </h3>
            {selectedCard === 'custom' && (
              <label className="flex items-center gap-2 text-xs text-[#9CA3AF]">
                <span>Type</span>
                <select
                  value={selectedCategory}
                  onChange={(e) => setSelectedCategory(e.target.value as ContentCategory)}
                  className="px-2.5 py-1.5 rounded-lg bg-[#101322] border border-slate-700/80 text-xs text-[#F8FAFC] focus:outline-none focus:border-[#8B5CF6]"
                >
                  <option value="anime">Anime</option>
                  <option value="movies">Movie</option>
                  <option value="web_series">Web / TV Series</option>
                  <option value="k_drama">K-Drama</option>
                </select>
              </label>
            )}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <label className="sm:col-span-2 block space-y-1.5">
              <span className="text-xs text-[#9CA3AF]">Title *</span>
              <input
                id="manual-title-input"
                type="text"
                required
                value={manualTitle}
                onChange={(e) => setManualTitle(e.target.value)}
                placeholder="Enter any anime, movie, series, or K-drama title"
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#101322] border border-slate-700/80 text-sm text-[#F8FAFC] placeholder:text-[#9CA3AF]/50 focus:outline-none focus:border-[#8B5CF6]"
              />
            </label>
            <label className="block space-y-1.5">
              <span className="text-xs text-[#9CA3AF]">Release Year</span>
              <input
                type="text"
                value={manualYear}
                onChange={(e) => setManualYear(e.target.value)}
                placeholder="e.g., 2025"
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#101322] border border-slate-700/80 text-sm text-[#F8FAFC] placeholder:text-[#9CA3AF]/50 focus:outline-none focus:border-[#8B5CF6]"
              />
            </label>
          </div>
          <label className="block space-y-1.5">
            <span className="text-xs text-[#9CA3AF]">Brief Context (Optional)</span>
            <textarea
              rows={3}
              value={manualOverview}
              onChange={(e) => setManualOverview(e.target.value)}
              placeholder="Add any accurate plot context or notes you want the script writer to reference."
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#101322] border border-slate-700/80 text-sm text-[#F8FAFC] placeholder:text-[#9CA3AF]/50 focus:outline-none focus:border-[#8B5CF6]"
            />
          </label>
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={submitting}
              className="px-5 py-2.5 rounded-lg bg-[#3B82F6] hover:bg-blue-500 text-white text-sm font-medium transition-colors cursor-pointer disabled:opacity-60"
            >
              {submitting ? 'Creating...' : 'Continue to Configuration'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
