import { getGeminiClient, isProviderConfigured } from './providers.ts';
import {
  getCanonicalKey,
  normalizeTitle,
  type ContentCategory,
  type DiscoveryAttempt,
  type MediaItem,
  type MediaSourceId,
  type SourceCitation,
  type TrendingResponse,
} from '../shared/types.ts';

interface PoolCacheEntry {
  expiresAt: number;
  lastUpdated: string;
  source: Exclude<MediaSourceId, 'manual'>;
  rankingNote?: string;
  items: MediaItem[];
  citations: SourceCitation[];
}

const POOL_CACHE_TTL_MS = 20 * 60 * 1000;
const SEARCH_CACHE_TTL_MS = 10 * 60 * 1000;
const TARGET_DISPLAY_COUNT = 20;
const MAX_CANDIDATE_PAGES = 6;

const poolCache = new Map<string, PoolCacheEntry>();
const stalePoolCache = new Map<string, PoolCacheEntry>();
const sourceCooldownUntil = new Map<string, number>();

const JIKAN_BASE = 'https://api.jikan.moe/v4';
const ANILIST_URL = 'https://graphql.anilist.co';
const ITUNES_TOP_MOVIES_URL = 'https://itunes.apple.com/us/rss/topmovies/limit=100/json';
const ITUNES_SEARCH_URL = 'https://itunes.apple.com/search';
const TVMAZE_BASE = 'https://api.tvmaze.com';
const IMDB_SUGGEST_BASE = 'https://v3.sg.media-imdb.com/suggestion';

export interface ExclusionSet {
  ids: Set<string>;
  titles: Set<string>; // normalized titles (exact)
  titleYears: Set<string>; // normalized::year for disambiguating remakes
}

export function buildExclusionSet(excludeIds: string[] = [], excludeTitles: string[] = []): ExclusionSet {
  const ids = new Set<string>();
  const titles = new Set<string>();
  const titleYears = new Set<string>();

  for (const id of excludeIds) {
    const clean = id.trim().toLowerCase();
    if (clean) ids.add(clean);
  }
  for (const raw of excludeTitles) {
    const str = raw.trim();
    if (!str) continue;
    if (str.includes('::')) {
      const [tPart, yPart] = str.split('::');
      const norm = normalizeTitle(tPart || '');
      const yr = (yPart || '').trim();
      if (norm && /^\d{4}$/.test(yr)) {
        titleYears.add(`${norm}::${yr}`);
        continue;
      }
      if (norm) titles.add(norm);
    } else {
      const norm = normalizeTitle(str);
      if (norm) titles.add(norm);
    }
  }
  return { ids, titles, titleYears };
}

export function isItemExcluded(item: MediaItem, excl: ExclusionSet): boolean {
  const keys = [
    item.id.toLowerCase(),
    item.externalId.toLowerCase(),
    (item.canonicalKey || getCanonicalKey(item)).toLowerCase(),
  ];
  if (typeof item.malId === 'number' && item.malId > 0) {
    keys.push(`mal:${item.malId}`, String(item.malId), `mal_${item.malId}`, `anime_${item.malId}`);
  }
  for (const k of keys) {
    if (excl.ids.has(k)) return true;
  }

  const norm = normalizeTitle(item.title);
  const year = (item.releaseYear || '').slice(0, 4);
  if (norm && excl.titles.has(norm)) return true;
  if (norm && /^\d{4}$/.test(year) && excl.titleYears.has(`${norm}::${year}`)) return true;

  if (item.originalTitle) {
    const origNorm = normalizeTitle(item.originalTitle);
    if (origNorm && excl.titles.has(origNorm)) return true;
    if (origNorm && /^\d{4}$/.test(year) && excl.titleYears.has(`${origNorm}::${year}`)) return true;
  }
  return false;
}

function isSourceInCooldown(source: string): boolean {
  const until = sourceCooldownUntil.get(source);
  if (!until) return false;
  if (until <= Date.now()) {
    sourceCooldownUntil.delete(source);
    return false;
  }
  return true;
}

function markSourceCooldown(source: string, ms: number) {
  sourceCooldownUntil.set(source, Date.now() + ms);
}

function clearSourceCooldown(source: string) {
  sourceCooldownUntil.delete(source);
}

/**
 * Resilient HTTP fetch with timeout and exponential backoff retries (up to 2 retries)
 * for temporary failures (429, 5xx, network errors, timeouts).
 */
async function fetchWithRetry(
  url: string,
  init: RequestInit,
  opts: { timeoutMs?: number; maxRetries?: number; baseDelayMs?: number } = {}
): Promise<Response> {
  const timeoutMs = opts.timeoutMs ?? 7000;
  const maxRetries = opts.maxRetries ?? 2;
  const baseDelayMs = opts.baseDelayMs ?? 250;
  let lastError: Error = new Error('Network request failed.');

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const response = await fetch(url, {
        ...init,
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (response.ok) return response;

      const isTransient = response.status === 429 || response.status >= 500;
      lastError = new Error(`HTTP ${response.status} from ${new URL(url).hostname}`);
      (lastError as Error & { status?: number }).status = response.status;

      if (!isTransient || attempt === maxRetries) {
        throw lastError;
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const status = (err as { status?: number })?.status;
      lastError = err instanceof Error ? err : new Error(msg);
      if (status && status >= 400 && status < 500 && status !== 429) {
        throw lastError;
      }
      if (attempt === maxRetries) {
        throw lastError;
      }
    }

    const delay = baseDelayMs * Math.pow(2, attempt);
    await new Promise((r) => setTimeout(r, delay));
  }

  throw lastError;
}

function stripHtml(text: string): string {
  return text
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

// ─── ANIME ADAPTER 1: Jikan (MyAnimeList Public API) ──────────────────────────

interface JikanAnime {
  mal_id: number;
  title: string;
  title_english?: string | null;
  title_japanese?: string | null;
  year?: number | null;
  aired?: { from?: string | null };
  score?: number | null;
  synopsis?: string | null;
  popularity?: number | null;
  members?: number | null;
  episodes?: number | null;
  status?: string | null;
  url?: string;
  images?: {
    jpg?: { large_image_url?: string; image_url?: string };
    webp?: { large_image_url?: string; image_url?: string };
  };
  genres?: Array<{ name: string }>;
}

function mapJikanAnime(item: JikanAnime): MediaItem {
  const year = item.year?.toString() || (item.aired?.from ? item.aired.from.slice(0, 4) : '') || '';
  return {
    id: `mal_${item.mal_id}`,
    externalId: String(item.mal_id),
    canonicalKey: `mal:${item.mal_id}`,
    malId: item.mal_id,
    category: 'anime',
    source: 'jikan',
    title: item.title_english || item.title,
    originalTitle: item.title !== item.title_english ? item.title : item.title_japanese || undefined,
    releaseYear: year,
    rating: typeof item.score === 'number' ? Number(item.score.toFixed(1)) : null,
    overview: (item.synopsis || 'No synopsis available.')
      .replace(/\s*\[Written by MAL Rewrite\]\s*/gi, '')
      .trim(),
    popularity: item.members ?? item.popularity ?? null,
    popularityLabel: item.members ? `${Math.round(item.members / 1000)}k MAL members` : undefined,
    posterUrl:
      item.images?.webp?.large_image_url ||
      item.images?.jpg?.large_image_url ||
      item.images?.jpg?.image_url ||
      null,
    backdropUrl: item.images?.jpg?.large_image_url || null,
    genres: (item.genres || []).map((g) => g.name).slice(0, 4),
    episodesOrRuntime: item.episodes ? `${item.episodes} episodes` : undefined,
    status: item.status || undefined,
    sourceUrl: item.url || `https://myanimelist.net/anime/${item.mal_id}`,
    verified: true,
  };
}

async function fetchJikanPage(query: string, page: number): Promise<{ items: MediaItem[]; hasNext: boolean }> {
  const url = query
    ? `${JIKAN_BASE}/anime?q=${encodeURIComponent(query)}&page=${page}&limit=25&order_by=members&sort=desc&sfw=true`
    : `${JIKAN_BASE}/top/anime?filter=bypopularity&page=${page}&limit=25&sfw=true`;

  const response = await fetchWithRetry(
    url,
    { headers: { Accept: 'application/json' } },
    { timeoutMs: 2800, maxRetries: 1, baseDelayMs: 200 }
  );
  const payload = (await response.json()) as {
    data?: JikanAnime[];
    pagination?: { has_next_page?: boolean };
  };
  return {
    items: (payload.data || []).map(mapJikanAnime),
    hasNext: Boolean(payload.pagination?.has_next_page),
  };
}

// ─── ANIME ADAPTER 2: AniList GraphQL Public API ──────────────────────────────

interface AniListMedia {
  id: number;
  idMal?: number | null;
  title?: { english?: string | null; romaji?: string | null; native?: string | null };
  description?: string | null;
  averageScore?: number | null;
  popularity?: number | null;
  seasonYear?: number | null;
  startDate?: { year?: number | null } | null;
  episodes?: number | null;
  status?: string | null;
  genres?: string[];
  siteUrl?: string | null;
  bannerImage?: string | null;
  coverImage?: { extraLarge?: string | null; large?: string | null } | null;
}

function mapAniListMedia(item: AniListMedia): MediaItem {
  const title = item.title?.english || item.title?.romaji || item.title?.native || `Anime ${item.id}`;
  const origTitle =
    item.title?.romaji && item.title.romaji !== title
      ? item.title.romaji
      : item.title?.native || undefined;
  const year = String(item.seasonYear || item.startDate?.year || '');
  const rating =
    typeof item.averageScore === 'number' ? Number((item.averageScore / 10).toFixed(1)) : null;
  const canonicalKey = item.idMal ? `mal:${item.idMal}` : `anilist:${item.id}`;

  return {
    id: item.idMal ? `mal_${item.idMal}` : `anilist_${item.id}`,
    externalId: item.idMal ? String(item.idMal) : String(item.id),
    canonicalKey,
    malId: item.idMal ?? undefined,
    category: 'anime',
    source: 'anilist',
    title,
    originalTitle: origTitle,
    releaseYear: year,
    rating,
    overview: item.description ? stripHtml(item.description).slice(0, 800) : 'No synopsis available.',
    popularity: item.popularity ?? null,
    popularityLabel: item.popularity
      ? `${Math.round(item.popularity / 1000)}k AniList fans`
      : undefined,
    posterUrl: item.coverImage?.extraLarge || item.coverImage?.large || null,
    backdropUrl: item.bannerImage || item.coverImage?.extraLarge || null,
    genres: (item.genres || []).slice(0, 4),
    episodesOrRuntime: item.episodes ? `${item.episodes} episodes` : undefined,
    status: item.status || undefined,
    sourceUrl: item.siteUrl || `https://anilist.co/anime/${item.id}`,
    verified: true,
  };
}

const ANILIST_QUERY = `
query ($page: Int, $perPage: Int, $search: String) {
  Page(page: $page, perPage: $perPage) {
    pageInfo { hasNextPage }
    media(type: ANIME, sort: POPULARITY_DESC, isAdult: false, search: $search) {
      id
      idMal
      title { english romaji native }
      description(asHtml: false)
      averageScore
      popularity
      seasonYear
      startDate { year }
      episodes
      status
      genres
      siteUrl
      bannerImage
      coverImage { extraLarge large }
    }
  }
}
`;

async function fetchAniListPage(
  query: string,
  page: number
): Promise<{ items: MediaItem[]; hasNext: boolean }> {
  const variables: Record<string, unknown> = { page, perPage: 50 };
  if (query.trim()) variables.search = query.trim();

  const response = await fetchWithRetry(
    ANILIST_URL,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ query: ANILIST_QUERY, variables }),
    },
    { timeoutMs: 8000, maxRetries: 2, baseDelayMs: 300 }
  );
  const payload = (await response.json()) as {
    data?: { Page?: { pageInfo?: { hasNextPage?: boolean }; media?: AniListMedia[] } };
    errors?: Array<{ message?: string }>;
  };
  if (payload.errors?.length) {
    throw new Error(payload.errors[0].message || 'AniList GraphQL returned an error.');
  }
  return {
    items: (payload.data?.Page?.media || []).map(mapAniListMedia),
    hasNext: Boolean(payload.data?.Page?.pageInfo?.hasNextPage),
  };
}

// ─── MOVIES ADAPTER 1: Apple iTunes Top Movies Public RSS & Search API ────────

interface ItunesRssEntry {
  'im:name'?: { label?: string };
  'im:image'?: Array<{ label?: string }>;
  'im:releaseDate'?: { label?: string };
  category?: { attributes?: { label?: string } };
  summary?: { label?: string };
  id?: { attributes?: { 'im:id'?: string } };
  link?: Array<{ attributes?: { href?: string } }> | { attributes?: { href?: string } };
}

interface ItunesSearchResult {
  trackId: number;
  trackName: string;
  longDescription?: string;
  shortDescription?: string;
  artworkUrl100?: string;
  primaryGenreName?: string;
  releaseDate?: string;
  trackTimeMillis?: number;
  trackViewUrl?: string;
}

function upgradeItunesArtwork(url?: string): string | null {
  if (!url) return null;
  return url.replace(/\/\d+x\d+bb\.(jpg|png|webp)$/i, '/600x900bb.jpg');
}

function mapItunesRssMovie(entry: ItunesRssEntry, rank: number): MediaItem | null {
  const title = entry['im:name']?.label?.trim();
  const extId = entry.id?.attributes?.['im:id']?.trim();
  if (!title || !extId) return null;
  const images = entry['im:image'] || [];
  const rawImg = images[images.length - 1]?.label;
  const posterUrl = upgradeItunesArtwork(rawImg);
  const linkObj = Array.isArray(entry.link) ? entry.link[0] : entry.link;
  const year = entry['im:releaseDate']?.label?.slice(0, 4) || '';
  const genre = entry.category?.attributes?.label;

  return {
    id: `itunes_${extId}`,
    externalId: extId,
    canonicalKey: `itunes:${extId}`,
    category: 'movies',
    source: 'itunes',
    title,
    releaseYear: year,
    rating: null,
    overview: (entry.summary?.label || 'Synopsis unavailable from Apple iTunes chart feed.').slice(0, 1000),
    popularity: Math.max(1, 101 - rank),
    popularityLabel: `iTunes US Chart #${rank}`,
    posterUrl,
    backdropUrl: posterUrl,
    genres: genre ? [genre] : [],
    sourceUrl: linkObj?.attributes?.href || `https://itunes.apple.com/us/movie/id${extId}`,
    verified: true,
  };
}

function mapItunesSearchMovie(item: ItunesSearchResult): MediaItem {
  const year = item.releaseDate?.slice(0, 4) || '';
  const posterUrl = upgradeItunesArtwork(item.artworkUrl100);
  const runtimeMin = item.trackTimeMillis ? Math.round(item.trackTimeMillis / 60000) : 0;

  return {
    id: `itunes_${item.trackId}`,
    externalId: String(item.trackId),
    canonicalKey: `itunes:${item.trackId}`,
    category: 'movies',
    source: 'itunes',
    title: item.trackName,
    releaseYear: year,
    rating: null,
    overview: (
      item.longDescription ||
      item.shortDescription ||
      'Synopsis unavailable from Apple iTunes.'
    ).slice(0, 1000),
    popularity: null,
    popularityLabel: 'iTunes Movie Search',
    posterUrl,
    backdropUrl: posterUrl,
    genres: item.primaryGenreName ? [item.primaryGenreName] : [],
    episodesOrRuntime: runtimeMin > 0 ? `${runtimeMin} min` : undefined,
    sourceUrl: item.trackViewUrl || `https://itunes.apple.com/us/movie/id${item.trackId}`,
    verified: true,
  };
}

async function fetchItunesMovies(query: string): Promise<MediaItem[]> {
  if (query.trim()) {
    const url = `${ITUNES_SEARCH_URL}?term=${encodeURIComponent(query.trim())}&media=movie&entity=movie&limit=60&country=us`;
    const res = await fetchWithRetry(url, { headers: { Accept: 'application/json' } }, { timeoutMs: 7000, maxRetries: 2 });
    const data = (await res.json()) as { results?: ItunesSearchResult[] };
    return (data.results || []).filter((r) => r.trackId && r.trackName).map(mapItunesSearchMovie);
  }

  const res = await fetchWithRetry(
    ITUNES_TOP_MOVIES_URL,
    { headers: { Accept: 'application/json' } },
    { timeoutMs: 7500, maxRetries: 2 }
  );
  const data = (await res.json()) as { feed?: { entry?: ItunesRssEntry[] } };
  const entries = data.feed?.entry || [];
  return entries
    .map((e, i) => mapItunesRssMovie(e, i + 1))
    .filter((m): m is MediaItem => Boolean(m));
}

// ─── FALLBACK ADAPTER: IMDb Public Suggestion Endpoint ────────────────────────

interface ImdbSuggestItem {
  id?: string;
  l?: string; // title
  q?: string; // type e.g. 'feature', 'TV series'
  qid?: string;
  y?: number; // year
  s?: string; // stars
  rank?: number;
  i?: { imageUrl?: string };
}

async function fetchImdbSuggestions(category: ContentCategory, query: string): Promise<MediaItem[]> {
  const isDefaultSeed = !query.trim();
  const seedTerms = isDefaultSeed
    ? category === 'movies'
      ? [
          'inception',
          'interstellar',
          'oppenheimer',
          'dune',
          'the dark knight',
          'avengers endgame',
          'spider man',
          'john wick',
          'parasite',
          'avatar',
          'gladiator',
          'joker',
        ]
      : category === 'k_drama'
      ? ['squid game', 'vincenzo', 'crash landing on you', 'all of us are dead', 'goblin', 'kingdom']
      : ['breaking bad', 'stranger things', 'the boys', 'game of thrones', 'the last of us', 'dark']
    : [query.trim()];

  const out: MediaItem[] = [];
  const seen = new Set<string>();
  const perTermLimit = isDefaultSeed && category === 'movies' ? 2 : 12;

  for (const term of seedTerms) {
    const clean = term.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!clean) continue;
    const prefix = clean[0];
    const url = `${IMDB_SUGGEST_BASE}/${prefix}/${encodeURIComponent(term)}.json`;
    try {
      const res = await fetchWithRetry(
        url,
        { headers: { Accept: 'application/json' } },
        { timeoutMs: 6000, maxRetries: 1, baseDelayMs: 200 }
      );
      const data = (await res.json()) as { d?: ImdbSuggestItem[] };
      let addedForTerm = 0;
      for (const item of data.d || []) {
        if (addedForTerm >= perTermLimit) break;
        if (!item.id || !item.l || seen.has(item.id)) continue;
        if (category === 'movies' && item.qid && !['movie', 'feature', 'tvMovie'].includes(item.qid)) {
          continue;
        }
        if (
          (category === 'web_series' || category === 'k_drama') &&
          item.qid &&
          !['tvSeries', 'tvMiniSeries'].includes(item.qid)
        ) {
          continue;
        }
        addedForTerm += 1;
        seen.add(item.id);
        out.push({
          id: `imdb_${item.id}`,
          externalId: item.id,
          canonicalKey: `imdb:${item.id}`,
          category,
          source: 'imdb_suggest',
          title: item.l,
          releaseYear: item.y ? String(item.y) : '',
          rating: null,
          overview: item.s
            ? `Listed on IMDb (${item.q || 'title'}). Featuring: ${item.s}.`
            : `Public listing from IMDb (${item.q || 'title'}).`,
          popularity: typeof item.rank === 'number' ? item.rank : null,
          popularityLabel: typeof item.rank === 'number' ? `IMDb Rank #${item.rank}` : 'IMDb Public Search',
          posterUrl: item.i?.imageUrl || null,
          backdropUrl: item.i?.imageUrl || null,
          genres: item.q ? [item.q] : [],
          sourceUrl: `https://www.imdb.com/title/${item.id}/`,
          verified: true,
        });
      }
      if (out.length >= 60) break;
    } catch {
      // Try next seed term
    }
  }

  return out;
}

// ─── TVMAZE PUBLIC API: Web Series & K-Drama ──────────────────────────────────

interface TvMazeShow {
  id: number;
  url?: string;
  name: string;
  type?: string;
  language?: string | null;
  genres?: string[];
  status?: string | null;
  runtime?: number | null;
  averageRuntime?: number | null;
  premiered?: string | null;
  rating?: { average?: number | null } | null;
  weight?: number | null;
  network?: { name?: string; country?: { code?: string | null } | null } | null;
  webChannel?: { name?: string; country?: { code?: string | null } | null } | null;
  image?: { medium?: string | null; original?: string | null } | null;
  summary?: string | null;
}

function isKoreanShow(show: TvMazeShow): boolean {
  return (
    show.language === 'Korean' ||
    show.network?.country?.code === 'KR' ||
    show.webChannel?.country?.code === 'KR'
  );
}

function mapTvMazeShow(show: TvMazeShow, category: 'web_series' | 'k_drama'): MediaItem {
  const year = show.premiered ? show.premiered.slice(0, 4) : '';
  const rating =
    typeof show.rating?.average === 'number' ? Number(show.rating.average.toFixed(1)) : null;
  const rt = show.averageRuntime || show.runtime;
  return {
    id: `tvmaze_${show.id}`,
    externalId: String(show.id),
    canonicalKey: `tvmaze:${show.id}`,
    category,
    source: 'tvmaze',
    title: show.name,
    releaseYear: year,
    rating,
    overview: show.summary ? stripHtml(show.summary).slice(0, 900) : 'No synopsis available from TVmaze.',
    popularity: typeof show.weight === 'number' ? show.weight : null,
    popularityLabel:
      typeof show.weight === 'number' ? `TVmaze Weight ${show.weight}` : 'TVmaze Public API',
    posterUrl: show.image?.original || show.image?.medium || null,
    backdropUrl: show.image?.original || null,
    genres: (show.genres || []).slice(0, 4),
    episodesOrRuntime: rt ? `${rt} min/ep` : undefined,
    status: show.status || undefined,
    sourceUrl: show.url || `https://www.tvmaze.com/shows/${show.id}`,
    verified: true,
  };
}

const KDRAMA_SEED_QUERIES = [
  'squid game',
  'crash landing',
  'goblin',
  'vincenzo',
  'all of us are dead',
  'sweet home',
  'the glory',
  'kingdom',
  'queen of tears',
  'my name',
  'extraordinary attorney',
  'descendants of the sun',
  'itaewon class',
  'hotel del luna',
  'start up',
  'business proposal',
  'alchemy of souls',
  'signal',
  'moving',
  'weak hero',
  'bloodhounds',
  'twinkling watermelon',
  'flower of evil',
  'mouse',
  'happiness',
  'hospital playlist',
  'reply 1988',
  'mr sunshine',
  'my mister',
  'goblin',
  'moon lovers',
  'strong girl',
  'weightlifting fairy',
  'healer',
  'w two worlds',
];

async function fetchTvMazeWebSeries(query: string): Promise<MediaItem[]> {
  if (query.trim()) {
    const url = `${TVMAZE_BASE}/search/shows?q=${encodeURIComponent(query.trim())}`;
    const res = await fetchWithRetry(url, { headers: { Accept: 'application/json' } }, { timeoutMs: 7000, maxRetries: 2 });
    const rows = (await res.json()) as Array<{ show: TvMazeShow }>;
    return rows
      .map((r) => r.show)
      .filter((s) => s && !isKoreanShow(s))
      .map((s) => mapTvMazeShow(s, 'web_series'));
  }

  // Pull first 3 index pages (~720 real shows) and sort by TVmaze community weight + rating
  const pages = await Promise.allSettled(
    [0, 1, 2].map((p) =>
      fetchWithRetry(
        `${TVMAZE_BASE}/shows?page=${p}`,
        { headers: { Accept: 'application/json' } },
        { timeoutMs: 8000, maxRetries: 1, baseDelayMs: 250 }
      ).then((r) => r.json() as Promise<TvMazeShow[]>)
    )
  );

  const shows: TvMazeShow[] = [];
  for (const res of pages) {
    if (res.status === 'fulfilled' && Array.isArray(res.value)) {
      shows.push(...res.value);
    }
  }
  if (shows.length === 0) {
    throw new Error('TVmaze returned no series data.');
  }

  const filtered = shows.filter((s) => s && s.type === 'Scripted' && !isKoreanShow(s) && s.image);
  filtered.sort((a, b) => {
    const wDiff = (b.weight ?? 0) - (a.weight ?? 0);
    if (wDiff !== 0) return wDiff;
    return (b.rating?.average ?? 0) - (a.rating?.average ?? 0);
  });

  return filtered.slice(0, 150).map((s) => mapTvMazeShow(s, 'web_series'));
}

async function fetchTvMazeKDramas(query: string): Promise<MediaItem[]> {
  if (query.trim()) {
    const url = `${TVMAZE_BASE}/search/shows?q=${encodeURIComponent(query.trim())}`;
    const res = await fetchWithRetry(url, { headers: { Accept: 'application/json' } }, { timeoutMs: 7000, maxRetries: 2 });
    const rows = (await res.json()) as Array<{ show: TvMazeShow }>;
    return rows
      .map((r) => r.show)
      .filter((s) => s && isKoreanShow(s))
      .map((s) => mapTvMazeShow(s, 'k_drama'));
  }

  // Run curated live TVmaze public search batches to build a genuine Korean drama pool
  const byId = new Map<number, TvMazeShow>();
  const batchSize = 8;
  for (let i = 0; i < KDRAMA_SEED_QUERIES.length; i += batchSize) {
    const slice = KDRAMA_SEED_QUERIES.slice(i, i + batchSize);
    const settled = await Promise.allSettled(
      slice.map((term) =>
        fetchWithRetry(
          `${TVMAZE_BASE}/search/shows?q=${encodeURIComponent(term)}`,
          { headers: { Accept: 'application/json' } },
          { timeoutMs: 6500, maxRetries: 1, baseDelayMs: 200 }
        ).then((r) => r.json() as Promise<Array<{ show: TvMazeShow }>>)
      )
    );
    for (const r of settled) {
      if (r.status === 'fulfilled' && Array.isArray(r.value)) {
        for (const row of r.value) {
          const s = row.show;
          if (s && isKoreanShow(s) && s.image && !byId.has(s.id)) {
            byId.set(s.id, s);
          }
        }
      }
    }
    if (byId.size >= 55) break;
  }

  const list = Array.from(byId.values());
  if (list.length === 0) {
    throw new Error('TVmaze returned no Korean drama entries.');
  }
  list.sort((a, b) => {
    const wDiff = (b.weight ?? 0) - (a.weight ?? 0);
    if (wDiff !== 0) return wDiff;
    return (b.rating?.average ?? 0) - (a.rating?.average ?? 0);
  });

  return list.map((s) => mapTvMazeShow(s, 'k_drama'));
}

// ─── OPTIONAL FALLBACK: Gemini Web Search Grounding ───────────────────────────

function extractJsonArray(raw: string): unknown[] {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    const parsed = JSON.parse(candidate);
    if (Array.isArray(parsed)) return parsed;
    if (parsed && Array.isArray((parsed as { items?: unknown[] }).items)) {
      return (parsed as { items: unknown[] }).items;
    }
  } catch {
    const start = candidate.indexOf('[');
    const end = candidate.lastIndexOf(']');
    if (start >= 0 && end > start) {
      const parsed = JSON.parse(candidate.slice(start, end + 1));
      if (Array.isArray(parsed)) return parsed;
    }
  }
  return [];
}

async function discoverWithGeminiSearch(
  category: ContentCategory,
  query: string,
  excl: ExclusionSet
): Promise<{ items: MediaItem[]; citations: SourceCitation[] }> {
  if (!isProviderConfigured('gemini')) {
    throw new Error('Gemini fallback is unavailable because GEMINI_API_KEY is not set.');
  }

  const ai = getGeminiClient();
  const label =
    category === 'anime'
      ? 'Anime'
      : category === 'movies'
      ? 'Movies'
      : category === 'web_series'
      ? 'Web Series / TV Shows'
      : 'K-Dramas (Korean TV Dramas)';

  const excludeList = Array.from(excl.titles).slice(0, 30);
  const excludeNote =
    excludeList.length > 0
      ? `\nDO NOT include any of these completed titles: ${excludeList.join(', ')}.`
      : '';

  const prompt = [
    query
      ? `Search the live web for up to ${TARGET_DISPLAY_COUNT} real ${label} matching "${query}".${excludeNote}`
      : `Search the live web for ${TARGET_DISPLAY_COUNT} real, popular ${label}.${excludeNote}`,
    'Return ONLY a valid JSON array with elements:',
    '{ "title": string, "releaseYear": string, "description": string, "popularityLabel": string, "genres": string[], "sourceUrl": string }',
    'Never fabricate titles, years, ratings, or URLs.',
  ].join('\n');

  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    input: prompt,
    tools: [{ type: 'google_search' }],
    store: false,
  });

  const citationsMap = new Map<string, SourceCitation>();
  for (const step of interaction.steps ?? []) {
    if (step.type === 'model_output') {
      for (const block of step.content ?? []) {
        if (block.type === 'text') {
          for (const ann of block.annotations ?? []) {
            if (ann.type === 'url_citation' && ann.url && !citationsMap.has(ann.url)) {
              citationsMap.set(ann.url, { url: ann.url, title: ann.title });
            }
          }
        }
      }
    }
  }
  const citations = Array.from(citationsMap.values());
  const rawArr = extractJsonArray(interaction.output_text ?? '[]');
  if (rawArr.length === 0) {
    throw new Error('Live web search returned no parseable titles.');
  }

  const items: MediaItem[] = rawArr
    .map((entry, idx) => {
      const obj = (entry || {}) as Record<string, unknown>;
      const title = String(obj.title || '').trim();
      const sourceUrl =
        typeof obj.sourceUrl === 'string' && /^https?:\/\//i.test(obj.sourceUrl)
          ? obj.sourceUrl
          : citations[idx]?.url;
      const slug = normalizeTitle(title).replace(/\s+/g, '_') || `${idx + 1}`;
      return {
        id: `${category}_web_${slug}`,
        externalId: slug,
        canonicalKey: `title:${slug}`,
        category,
        source: 'gemini_search' as const,
        title,
        releaseYear: String(obj.releaseYear || '').slice(0, 12),
        rating: null,
        overview: String(obj.description || 'Description unavailable from source.').slice(0, 600),
        popularity: null,
        popularityLabel: String(obj.popularityLabel || '').slice(0, 120) || undefined,
        posterUrl: null,
        backdropUrl: null,
        genres: Array.isArray(obj.genres) ? obj.genres.map(String).slice(0, 3) : [],
        sourceUrl: sourceUrl || undefined,
        verified: citations.length > 0,
      };
    })
    .filter((item) => item.title.length > 0);

  return { items, citations };
}

// ─── DEDUP & PAGINATED FILL ───────────────────────────────────────────────────

function dedupeItems(list: MediaItem[]): MediaItem[] {
  const seenKeys = new Set<string>();
  const seenTitleYear = new Set<string>();
  const out: MediaItem[] = [];
  for (const item of list) {
    const key = (item.canonicalKey || getCanonicalKey(item)).toLowerCase();
    const norm = normalizeTitle(item.title);
    const ty = `${norm}::${(item.releaseYear || '').slice(0, 4)}`;
    if (seenKeys.has(key) || (norm && seenTitleYear.has(ty))) continue;
    seenKeys.add(key);
    if (norm) seenTitleYear.add(ty);
    out.push(item);
  }
  return out;
}

function filterAndSlice(pool: MediaItem[], excl: ExclusionSet): { eligible: MediaItem[]; excludedCount: number } {
  const deduped = dedupeItems(pool);
  const eligible: MediaItem[] = [];
  let excludedCount = 0;
  for (const item of deduped) {
    if (isItemExcluded(item, excl)) {
      excludedCount += 1;
    } else {
      eligible.push(item);
    }
  }
  return { eligible, excludedCount };
}

async function fetchPaginatedPool(
  source: 'jikan' | 'anilist',
  excl: ExclusionSet,
  fetchPage: (page: number) => Promise<{ items: MediaItem[]; hasNext: boolean }>
): Promise<MediaItem[]> {
  let pool: MediaItem[] = [];
  let page = 1;
  let hasNext = true;

  while (page <= MAX_CANDIDATE_PAGES && hasNext) {
    const { eligible } = filterAndSlice(pool, excl);
    if (eligible.length >= TARGET_DISPLAY_COUNT) break;
    const res = await fetchPage(page);
    if (res.items.length === 0) break;
    pool = dedupeItems([...pool, ...res.items]);
    hasNext = res.hasNext;
    page += 1;
    if (source === 'jikan' && hasNext && page <= MAX_CANDIDATE_PAGES) {
      const check = filterAndSlice(pool, excl);
      if (check.eligible.length < TARGET_DISPLAY_COUNT) {
        await new Promise((r) => setTimeout(r, 250));
      }
    }
  }
  return pool;
}

// ─── MAIN PUBLIC DISCOVERY ENTRYPOINT (ZERO MANDATORY KEYS) ──────────────────

export async function discoverTitles(params: {
  category: ContentCategory;
  query?: string;
  forceRefresh?: boolean;
  excludeIds?: string[];
  excludeTitles?: string[];
  simulatePrimaryFailure?: boolean;
}): Promise<TrendingResponse> {
  const {
    category,
    query = '',
    forceRefresh = false,
    excludeIds = [],
    excludeTitles = [],
    simulatePrimaryFailure = false,
  } = params;
  const cleanQuery = query.trim();
  const cacheKey = `${category}::${cleanQuery.toLowerCase()}`;
  const excl = buildExclusionSet(excludeIds, excludeTitles);
  const attempts: DiscoveryAttempt[] = [];
  const lastUpdated = new Date().toISOString();

  // Reuse fresh cache pool when not forcing refresh & not simulating failover
  const cachedPool = poolCache.get(cacheKey);
  if (!forceRefresh && !simulatePrimaryFailure && cachedPool && cachedPool.expiresAt > Date.now()) {
    const { eligible, excludedCount } = filterAndSlice(cachedPool.items, excl);
    if (eligible.length >= TARGET_DISPLAY_COUNT || cachedPool.items.length >= 20) {
      return {
        category,
        source: cachedPool.source,
        query: cleanQuery,
        lastUpdated: cachedPool.lastUpdated,
        cached: true,
        rankingNote: cachedPool.rankingNote,
        excludedCount,
        totalEligible: eligible.length,
        items: eligible.slice(0, TARGET_DISPLAY_COUNT),
        citations: cachedPool.citations,
      };
    }
  }

  const savePool = (
    source: Exclude<MediaSourceId, 'manual'>,
    items: MediaItem[],
    citations: SourceCitation[],
    rankingNote?: string
  ) => {
    const entry: PoolCacheEntry = {
      expiresAt: Date.now() + (cleanQuery ? SEARCH_CACHE_TTL_MS : POOL_CACHE_TTL_MS),
      lastUpdated,
      source,
      rankingNote,
      items: dedupeItems(items),
      citations,
    };
    poolCache.set(cacheKey, entry);
    stalePoolCache.set(cacheKey, entry);
  };

  if (category === 'anime') {
    // 1. Primary: Jikan API (MyAnimeList)
    if (!simulatePrimaryFailure && !isSourceInCooldown('jikan')) {
      try {
        const pool = await fetchPaginatedPool('jikan', excl, (p) => fetchJikanPage(cleanQuery, p));
        clearSourceCooldown('jikan');
        attempts.push({ source: 'jikan', ok: true });
        const citations = [{ url: 'https://myanimelist.net/topanime.php', title: 'MyAnimeList via Jikan API' }];
        const rankingNote = 'Ranked by real MyAnimeList member popularity.';
        savePool('jikan', pool, citations, rankingNote);
        const { eligible, excludedCount } = filterAndSlice(pool, excl);
        return {
          category,
          source: 'jikan',
          query: cleanQuery,
          lastUpdated,
          cached: false,
          fallbackUsed: false,
          rankingNote,
          excludedCount,
          totalEligible: eligible.length,
          items: eligible.slice(0, TARGET_DISPLAY_COUNT),
          citations,
          attempts,
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Jikan request failed.';
        attempts.push({ source: 'jikan', ok: false, error: msg });
        markSourceCooldown('jikan', 2 * 60 * 1000);
      }
    } else {
      attempts.push({
        source: 'jikan',
        ok: false,
        error: simulatePrimaryFailure
          ? 'Primary source failure simulated for fallback check.'
          : 'Jikan is temporarily paused after a timeout.',
      });
    }

    // 2. Fallback: AniList GraphQL Public API
    try {
      const pool = await fetchPaginatedPool('anilist', excl, (p) => fetchAniListPage(cleanQuery, p));
      clearSourceCooldown('anilist');
      attempts.push({ source: 'anilist', ok: true });
      const citations = [{ url: 'https://anilist.co/search/anime', title: 'AniList GraphQL Public API' }];
      const rankingNote = 'Ranked by real AniList community popularity (no API key required).';
      savePool('anilist', pool, citations, rankingNote);
      const { eligible, excludedCount } = filterAndSlice(pool, excl);
      return {
        category,
        source: 'anilist',
        query: cleanQuery,
        lastUpdated,
        cached: false,
        fallbackUsed: true,
        notice: simulatePrimaryFailure
          ? 'Primary source (Jikan) simulated unavailable; switched automatically to AniList.'
          : 'Primary Anime source (Jikan) timed out; switched automatically to live AniList results.',
        rankingNote,
        excludedCount,
        totalEligible: eligible.length,
        items: eligible.slice(0, TARGET_DISPLAY_COUNT),
        citations,
        attempts,
      };
    } catch (err) {
      attempts.push({
        source: 'anilist',
        ok: false,
        error: err instanceof Error ? err.message : 'AniList request failed.',
      });
    }
  } else if (category === 'movies') {
    // 1. Primary: Apple iTunes Top Movies Public RSS / Search API (no API key!)
    if (!simulatePrimaryFailure && !isSourceInCooldown('itunes')) {
      try {
        const pool = await fetchItunesMovies(cleanQuery);
        if (pool.length === 0 && cleanQuery) {
          throw new Error(`No iTunes movie results for "${cleanQuery}".`);
        }
        clearSourceCooldown('itunes');
        attempts.push({ source: 'itunes', ok: true });
        const citations = [
          {
            url: cleanQuery ? 'https://itunes.apple.com' : 'https://www.apple.com/itunes/charts/movies/',
            title: cleanQuery ? 'Apple iTunes Movie Search' : 'Apple iTunes Top Movies Chart (US)',
          },
        ];
        const rankingNote = cleanQuery
          ? 'Search matches from Apple iTunes public catalog (no API key required).'
          : 'Live Apple iTunes US Top Movies public chart (no API key required).';
        savePool('itunes', pool, citations, rankingNote);
        const { eligible, excludedCount } = filterAndSlice(pool, excl);
        return {
          category,
          source: 'itunes',
          query: cleanQuery,
          lastUpdated,
          cached: false,
          fallbackUsed: false,
          rankingNote,
          excludedCount,
          totalEligible: eligible.length,
          items: eligible.slice(0, TARGET_DISPLAY_COUNT),
          citations,
          attempts,
        };
      } catch (err) {
        attempts.push({
          source: 'itunes',
          ok: false,
          error: err instanceof Error ? err.message : 'iTunes movie fetch failed.',
        });
        if (!cleanQuery) markSourceCooldown('itunes', 60 * 1000);
      }
    } else if (simulatePrimaryFailure) {
      attempts.push({
        source: 'itunes',
        ok: false,
        error: 'Primary source failure simulated for fallback check.',
      });
    }

    // 2. Fallback: IMDb Public Suggestion Endpoint (no API key!)
    try {
      const pool = await fetchImdbSuggestions('movies', cleanQuery);
      if (pool.length === 0) throw new Error('IMDb public suggest returned no movie matches.');
      attempts.push({ source: 'imdb_suggest', ok: true });
      const citations = [{ url: 'https://www.imdb.com', title: 'IMDb Public Suggestions' }];
      const rankingNote = 'Public suggestions from IMDb (not an official box-office ranking).';
      savePool('imdb_suggest', pool, citations, rankingNote);
      const { eligible, excludedCount } = filterAndSlice(pool, excl);
      return {
        category,
        source: 'imdb_suggest',
        query: cleanQuery,
        lastUpdated,
        cached: false,
        fallbackUsed: true,
        notice: 'Primary Movies source (iTunes) unavailable; switched automatically to IMDb public results.',
        rankingNote,
        excludedCount,
        totalEligible: eligible.length,
        items: eligible.slice(0, TARGET_DISPLAY_COUNT),
        citations,
        attempts,
      };
    } catch (err) {
      attempts.push({
        source: 'imdb_suggest',
        ok: false,
        error: err instanceof Error ? err.message : 'IMDb suggest failed.',
      });
    }
  } else {
    // Web Series & K-Drama
    // 1. Primary: TVmaze Public API (no API key!)
    if (!simulatePrimaryFailure && !isSourceInCooldown(`tvmaze_${category}`)) {
      try {
        const pool =
          category === 'web_series'
            ? await fetchTvMazeWebSeries(cleanQuery)
            : await fetchTvMazeKDramas(cleanQuery);
        clearSourceCooldown(`tvmaze_${category}`);
        attempts.push({ source: 'tvmaze', ok: true });
        const citations = [{ url: 'https://www.tvmaze.com/shows', title: 'TVmaze Public API' }];
        const rankingNote =
          category === 'k_drama'
            ? 'Curated Korean TV catalog from TVmaze sorted by community weight & rating (not a Netflix/Nielsen chart).'
            : 'Public TV & streaming catalog from TVmaze sorted by community weight & rating.';
        savePool('tvmaze', pool, citations, rankingNote);
        const { eligible, excludedCount } = filterAndSlice(pool, excl);
        return {
          category,
          source: 'tvmaze',
          query: cleanQuery,
          lastUpdated,
          cached: false,
          fallbackUsed: false,
          rankingNote,
          excludedCount,
          totalEligible: eligible.length,
          items: eligible.slice(0, TARGET_DISPLAY_COUNT),
          citations,
          attempts,
        };
      } catch (err) {
        attempts.push({
          source: 'tvmaze',
          ok: false,
          error: err instanceof Error ? err.message : 'TVmaze fetch failed.',
        });
        markSourceCooldown(`tvmaze_${category}`, 60 * 1000);
      }
    } else if (simulatePrimaryFailure) {
      attempts.push({
        source: 'tvmaze',
        ok: false,
        error: 'Primary source failure simulated for fallback check.',
      });
    }

    // 2. Fallback: IMDb Public Suggestion Endpoint (no API key!)
    try {
      const pool = await fetchImdbSuggestions(category, cleanQuery);
      if (pool.length === 0) throw new Error('IMDb public suggest returned no matching shows.');
      attempts.push({ source: 'imdb_suggest', ok: true });
      const citations = [{ url: 'https://www.imdb.com', title: 'IMDb Public Suggestions' }];
      const rankingNote = 'Public suggestions from IMDb (not an official streaming chart).';
      savePool('imdb_suggest', pool, citations, rankingNote);
      const { eligible, excludedCount } = filterAndSlice(pool, excl);
      return {
        category,
        source: 'imdb_suggest',
        query: cleanQuery,
        lastUpdated,
        cached: false,
        fallbackUsed: true,
        notice: `Primary ${category === 'k_drama' ? 'K-Drama' : 'Web Series'} source (TVmaze) unavailable; switched automatically to IMDb public results.`,
        rankingNote,
        excludedCount,
        totalEligible: eligible.length,
        items: eligible.slice(0, TARGET_DISPLAY_COUNT),
        citations,
        attempts,
      };
    } catch (err) {
      attempts.push({
        source: 'imdb_suggest',
        ok: false,
        error: err instanceof Error ? err.message : 'IMDb suggest failed.',
      });
    }
  }

  // Optional Secondary Fallback: Gemini Web Search (only if key configured and not cooling down)
  if (isProviderConfigured('gemini') && !isSourceInCooldown('gemini_search')) {
    try {
      const { items, citations } = await discoverWithGeminiSearch(category, cleanQuery, excl);
      clearSourceCooldown('gemini_search');
      attempts.push({ source: 'gemini_search', ok: true });
      const rankingNote = 'Grounded web search results via Gemini (not an official chart).';
      savePool('gemini_search', items, citations, rankingNote);
      const { eligible, excludedCount } = filterAndSlice(items, excl);
      return {
        category,
        source: 'gemini_search',
        query: cleanQuery,
        lastUpdated,
        cached: false,
        fallbackUsed: true,
        notice: 'Public discovery sources were unavailable; loaded live grounded results via Gemini Web Search.',
        rankingNote,
        excludedCount,
        totalEligible: eligible.length,
        items: eligible.slice(0, TARGET_DISPLAY_COUNT),
        citations,
        attempts,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gemini Web Search failed.';
      attempts.push({ source: 'gemini_search', ok: false, error: msg });
      const lower = msg.toLowerCase();
      const isQuota =
        lower.includes('429') || lower.includes('quota') || lower.includes('resource_exhausted') || lower.includes('billing');
      markSourceCooldown('gemini_search', isQuota ? 5 * 60 * 1000 : 60 * 1000);
    }
  }

  // Stale Cache Fallback (real previously fetched results ONLY)
  const stale = stalePoolCache.get(cacheKey);
  if (stale && stale.items.length > 0) {
    const { eligible, excludedCount } = filterAndSlice(stale.items, excl);
    return {
      category,
      source: stale.source,
      query: cleanQuery,
      lastUpdated: stale.lastUpdated,
      cached: true,
      staleCacheUsed: true,
      fallbackUsed: true,
      rankingNote: stale.rankingNote,
      notice: 'All live discovery sources are temporarily unavailable. Showing previously cached real results.',
      excludedCount,
      totalEligible: eligible.length,
      items: eligible.slice(0, TARGET_DISPLAY_COUNT),
      citations: stale.citations,
      attempts,
    };
  }

  const detail = attempts.map((a) => `${a.source}: ${a.error || 'failed'}`).join(' | ');
  const err = new Error(`All discovery sources failed. ${detail}`) as Error & {
    status?: number;
    code?: string;
    attempts?: DiscoveryAttempt[];
  };
  err.status = 502;
  err.code = 'DISCOVERY_ALL_FAILED';
  err.attempts = attempts;
  throw err;
}
