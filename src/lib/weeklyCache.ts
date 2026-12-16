import type { WeeklyPeriod, WeeklyReportData } from './weeklyAnalytics';

export interface WeeklyCacheEntry {
  availableWeeks: WeeklyPeriod[];
  selectedWeek: string;
  report: WeeklyReportData | null;
  fetchedAt: number;
}

const WEEKLY_CACHE_TTL_MS = 5 * 60 * 1000;
export const WEEKLY_DEFAULT_CACHE_KEY = '__default__';

const weeklyReportCache = new Map<string, WeeklyCacheEntry>();
let weeklyCacheVersion: number | undefined = undefined;
let lastSelectedWeeklyId = '';

export function clearWeeklyAnalyticsCache() {
  weeklyReportCache.clear();
  lastSelectedWeeklyId = '';
}

export function getFreshWeeklyCache(cacheKey: string): WeeklyCacheEntry | null {
  const entry = weeklyReportCache.get(cacheKey);
  if (!entry) return null;
  if (Date.now() - entry.fetchedAt > WEEKLY_CACHE_TTL_MS) {
    weeklyReportCache.delete(cacheKey);
    return null;
  }
  return entry;
}

export function setWeeklyCacheEntry(cacheKey: string, entry: WeeklyCacheEntry) {
  weeklyReportCache.set(cacheKey, entry);
}

export function getLastSelectedWeeklyId(): string {
  return lastSelectedWeeklyId;
}

export function setLastSelectedWeeklyId(weekId: string) {
  lastSelectedWeeklyId = weekId;
}

export function getWeeklyCacheVersion(): number | undefined {
  return weeklyCacheVersion;
}

export function setWeeklyCacheVersion(version: number) {
  weeklyCacheVersion = version;
}
