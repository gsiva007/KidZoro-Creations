import {
  getCanonicalKey,
  normalizeTitle,
  type ContentCategory,
  type MediaItem,
  type TrendingResponse,
} from '../../shared/types.ts';

const CACHE_PREFIX = 'kidzoro_discovery_cache_v1:';
const INDEX_KEY = 'kidzoro_discovery_cache_index_v1';
const MAX_CACHE_ENTRIES = 24;

export const DEFAULT_LIST_TTL_MS = 30 * 60 * 1000; // 30 minutes
export const SEARCH_LIST_TTL_MS = 15 * 60 * 1000; // 15 minutes

export interface DiscoveryCacheEntry {
  key: string;
  category: ContentCategory;
  query: string;
  savedAt: number;
  expiresAt: number;
  response: TrendingResponse;
}

export interface DiscoveryCacheReadResult {
  entry: DiscoveryCacheEntry;
  isFresh: boolean;
  isStale: boolean;
  ageMs: number;
}

export function buildDiscoveryCacheKey(category: ContentCategory, query: string): string {
  const normalizedQuery = normalizeTitle(query);
  return `${CACHE_PREFIX}${category}:${normalizedQuery || '__default__'}`;
}

function readIndex(): string[] {
  try {
    const raw = localStorage.getItem(INDEX_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function writeIndex(keys: string[]) {
  try {
    localStorage.setItem(INDEX_KEY, JSON.stringify(keys.slice(0, MAX_CACHE_ENTRIES)));
  } catch {
    // Ignore storage quota errors
  }
}

export function readDiscoveryCache(
  category: ContentCategory,
  query: string,
  now = Date.now()
): DiscoveryCacheReadResult | null {
  try {
    const key = buildDiscoveryCacheKey(category, query);
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const entry = JSON.parse(raw) as DiscoveryCacheEntry;
    if (!entry || !entry.response || !Array.isArray(entry.response.items)) {
      return null;
    }
    const ageMs = Math.max(0, now - (entry.savedAt || 0));
    const isFresh = now < (entry.expiresAt || 0);
    return {
      entry,
      isFresh,
      isStale: !isFresh,
      ageMs,
    };
  } catch {
    return null;
  }
}

export function writeDiscoveryCache(
  category: ContentCategory,
  query: string,
  response: TrendingResponse,
  now = Date.now()
): DiscoveryCacheEntry | null {
  try {
    const key = buildDiscoveryCacheKey(category, query);
    const trimmed = query.trim();
    const ttlMs = trimmed ? SEARCH_LIST_TTL_MS : DEFAULT_LIST_TTL_MS;
    const entry: DiscoveryCacheEntry = {
      key,
      category,
      query: trimmed,
      savedAt: now,
      expiresAt: now + ttlMs,
      response,
    };
    localStorage.setItem(key, JSON.stringify(entry));

    const prevIndex = readIndex().filter((k) => k !== key);
    const nextIndex = [key, ...prevIndex];
    if (nextIndex.length > MAX_CACHE_ENTRIES) {
      const removed = nextIndex.splice(MAX_CACHE_ENTRIES);
      for (const oldKey of removed) {
        try {
          localStorage.removeItem(oldKey);
        } catch {
          // Ignore cleanup errors
        }
      }
    }
    writeIndex(nextIndex);
    return entry;
  } catch {
    return null;
  }
}

export function clearDiscoveryCache(): void {
  try {
    const index = readIndex();
    for (const key of index) {
      localStorage.removeItem(key);
    }
    localStorage.removeItem(INDEX_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function filterExcludedMediaItems(
  items: MediaItem[],
  excludeIds: string[],
  excludeTitles: string[]
): { items: MediaItem[]; excludedCount: number } {
  const idSet = new Set(excludeIds.map((id) => id.trim().toLowerCase()).filter(Boolean));
  const titleSet = new Set<string>();
  const titleYearSet = new Set<string>();

  for (const raw of excludeTitles) {
    const str = raw.trim();
    if (!str) continue;
    if (str.includes('::')) {
      const [tPart, yPart] = str.split('::');
      const norm = normalizeTitle(tPart || '');
      const yr = (yPart || '').trim();
      if (norm && /^\d{4}$/.test(yr)) {
        titleYearSet.add(`${norm}::${yr}`);
        continue;
      }
      if (norm) titleSet.add(norm);
    } else {
      const norm = normalizeTitle(str);
      if (norm) titleSet.add(norm);
    }
  }

  let excludedCount = 0;
  const filtered = items.filter((item) => {
    const keys = [
      item.id.toLowerCase(),
      item.externalId.toLowerCase(),
      (item.canonicalKey || getCanonicalKey(item)).toLowerCase(),
    ];
    if (typeof item.malId === 'number' && item.malId > 0) {
      keys.push(`mal:${item.malId}`, String(item.malId), `mal_${item.malId}`, `anime_${item.malId}`);
    }
    if (keys.some((k) => idSet.has(k))) {
      excludedCount += 1;
      return false;
    }
    const norm = normalizeTitle(item.title);
    const yr = (item.releaseYear || '').slice(0, 4);
    if (norm && titleSet.has(norm)) {
      excludedCount += 1;
      return false;
    }
    if (norm && /^\d{4}$/.test(yr) && titleYearSet.has(`${norm}::${yr}`)) {
      excludedCount += 1;
      return false;
    }
    if (item.originalTitle) {
      const origNorm = normalizeTitle(item.originalTitle);
      if (origNorm && titleSet.has(origNorm)) {
        excludedCount += 1;
        return false;
      }
      if (origNorm && /^\d{4}$/.test(yr) && titleYearSet.has(`${origNorm}::${yr}`)) {
        excludedCount += 1;
        return false;
      }
    }
    return true;
  });

  return { items: filtered, excludedCount };
}

export function formatCacheAge(ageMs: number): string {
  const mins = Math.floor(ageMs / 60000);
  if (mins < 1) return 'just now';
  if (mins === 1) return '1 min ago';
  if (mins < 60) return `${mins} mins ago`;
  const hrs = Math.floor(mins / 60);
  return hrs === 1 ? '1 hr ago' : `${hrs} hrs ago`;
}
