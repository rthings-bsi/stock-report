import type { HeadcountConfig, MB51Dataset, MB51HourlyRecord } from '@/types/productivity';

export interface ProductivityCacheEntry {
  dataset: MB51Dataset;
  headcount: HeadcountConfig;
  hourlyLoaded: boolean;
  fetchedAt: number;
}

const PRODUCTIVITY_CACHE_TTL_MS = 5 * 60 * 1000;

let cachedEntry: ProductivityCacheEntry | null = null;
let productivityCacheVersion: string | number | undefined = undefined;
let lastSelectedProductivityDate = '';

export function clearProductivityCache() {
  cachedEntry = null;
  lastSelectedProductivityDate = '';
}

export function getFreshProductivityCache(): ProductivityCacheEntry | null {
  if (!cachedEntry) return null;
  if (Date.now() - cachedEntry.fetchedAt > PRODUCTIVITY_CACHE_TTL_MS) {
    cachedEntry = null;
    return null;
  }
  return cachedEntry;
}

export function setProductivityCacheEntry(entry: ProductivityCacheEntry) {
  cachedEntry = entry;
}

export function patchProductivityCacheHeadcount(headcount: HeadcountConfig) {
  if (!cachedEntry) return;
  cachedEntry = {
    ...cachedEntry,
    headcount,
    fetchedAt: Date.now(),
  };
}

export function patchProductivityCacheHourly(hourlyRecords: MB51HourlyRecord[]) {
  if (!cachedEntry) return;
  cachedEntry = {
    ...cachedEntry,
    dataset: {
      ...cachedEntry.dataset,
      hourlyRecords,
    },
    hourlyLoaded: true,
    fetchedAt: Date.now(),
  };
}

export function getProductivityCacheVersion(): string | number | undefined {
  return productivityCacheVersion;
}

export function setProductivityCacheVersion(version: string | number) {
  productivityCacheVersion = version;
}

export function getLastSelectedProductivityDate(): string {
  return lastSelectedProductivityDate;
}

export function setLastSelectedProductivityDate(date: string) {
  lastSelectedProductivityDate = date;
}
