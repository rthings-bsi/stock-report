import type { StockOpnamePeriodSummary } from '@/types/warehouse';

const STO_HISTORY_TTL_MS = 5 * 60 * 1000;
const SESSION_STORAGE_KEY = 'spindo_sto_history_cache_v2';

interface StoHistoryCacheEntry {
  periods: StockOpnamePeriodSummary[];
  fetchedAt: number;
}

let memoryCache: StoHistoryCacheEntry | null = null;
let cacheVersion = 0;
let inFlightFetch: Promise<StockOpnamePeriodSummary[] | null> | null = null;

function isFresh(entry: StoHistoryCacheEntry | null): entry is StoHistoryCacheEntry {
  return Boolean(entry && Array.isArray(entry.periods) && Date.now() - entry.fetchedAt <= STO_HISTORY_TTL_MS);
}

function hasScopeMetadata(periods: StockOpnamePeriodSummary[]): boolean {
  return periods.every((p) => p && typeof p.periodKey === 'string' && p.byScope !== undefined);
}

export function getFreshStoHistoryCache(): StockOpnamePeriodSummary[] | null {
  if (isFresh(memoryCache) && hasScopeMetadata(memoryCache.periods)) {
    return memoryCache.periods;
  }
  if (typeof window !== 'undefined') {
    try {
      const raw = sessionStorage.getItem(SESSION_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as StoHistoryCacheEntry;
        if (isFresh(parsed) && hasScopeMetadata(parsed.periods)) {
          memoryCache = parsed;
          return parsed.periods;
        }
        sessionStorage.removeItem(SESSION_STORAGE_KEY);
      }
    } catch {}
  }
  return null;
}

export function setStoHistoryCache(periods: StockOpnamePeriodSummary[]): void {
  const entry: StoHistoryCacheEntry = {
    periods,
    fetchedAt: Date.now(),
  };
  memoryCache = entry;
  if (typeof window !== 'undefined') {
    try {
      sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(entry));
    } catch {}
  }
}

export function clearStoHistoryCache(): void {
  memoryCache = null;
  inFlightFetch = null;
  cacheVersion += 1;
  if (typeof window !== 'undefined') {
    try {
      sessionStorage.removeItem(SESSION_STORAGE_KEY);
    } catch {}
  }
}

export function getStoHistoryCacheVersion(): number {
  return cacheVersion;
}

/**
 * Fetch /api/warehouse?sto_history=true dengan dedup in-flight request + cache otomatis.
 */
export async function fetchStoHistoryCached(forceRefresh = false): Promise<StockOpnamePeriodSummary[] | null> {
  if (!forceRefresh) {
    const fresh = getFreshStoHistoryCache();
    if (fresh) return fresh;
  }
  if (inFlightFetch) {
    return inFlightFetch;
  }

  const reqVersion = cacheVersion;
  inFlightFetch = (async () => {
    try {
      const res = await fetch('/api/warehouse?sto_history=true');
      const json = await res.json();
      if (json?.success && Array.isArray(json.periods)) {
        // Hanya simpan cache jika tidak di-invalidate selama request berlangsung
        if (reqVersion === cacheVersion) {
          setStoHistoryCache(json.periods);
        }
        return json.periods as StockOpnamePeriodSummary[];
      }
      return null;
    } catch (err) {
      console.warn('Gagal memuat riwayat STO:', err);
      return null;
    } finally {
      inFlightFetch = null;
    }
  })();

  return inFlightFetch;
}
