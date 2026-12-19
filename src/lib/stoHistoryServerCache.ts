import type { SupabaseClient } from '@supabase/supabase-js';
import type { StockOpnameItem, StockOpnamePeriodSummary } from '@/types/warehouse';
import { calculateSTOPeriodSummary } from '@/lib/parseStockOpname';
import { mergeStockOpnameRows } from '@/lib/supabaseNormalized';

export const STO_SUMMARY_CACHE_KEY = 'cache_sto_period_summaries_v2';
const MAX_STO_HISTORY_PERIODS = 12;
const COLD_FETCH_CONCURRENCY = 2;

type CachedSummaryMap = Record<string, StockOpnamePeriodSummary>;

// Deduplicate concurrent cold-cache builds inside the same server process
let inFlightHistoryPromise: Promise<StockOpnamePeriodSummary[]> | null = null;

function isValidCachedSummary(val: unknown): val is StockOpnamePeriodSummary {
  if (!val || typeof val !== 'object') return false;
  const obj = val as Record<string, unknown>;
  return (
    typeof obj.periodKey === 'string' &&
    typeof obj.totalItems === 'number' &&
    typeof obj.byCategory === 'object' &&
    obj.byCategory !== null &&
    typeof obj.byScope === 'object' &&
    obj.byScope !== null
  );
}

function parseCachedMap(raw: unknown): CachedSummaryMap {
  let obj: unknown = raw;
  if (typeof raw === 'string') {
    try {
      obj = JSON.parse(raw);
    } catch {
      return {};
    }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return {};
  const result: CachedSummaryMap = {};
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    if (isValidCachedSummary(v)) {
      result[k] = v;
    }
  }
  return result;
}

async function runWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> {
  if (items.length === 0) return [];
  const results = new Array<R>(items.length);
  let nextIdx = 0;
  const workerCount = Math.min(concurrency, items.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (true) {
        const idx = nextIdx++;
        if (idx >= items.length) break;
        results[idx] = await worker(items[idx]);
      }
    })
  );
  return results;
}

function sortPeriodsAsc(periods: StockOpnamePeriodSummary[]): StockOpnamePeriodSummary[] {
  return periods
    .filter((p) => p.totalItems > 0)
    .sort((a, b) => a.periodKey.localeCompare(b.periodKey));
}

function readSqliteCacheMap(db: any): CachedSummaryMap {
  if (!db) return {};
  try {
    const row = db
      .prepare('SELECT value FROM app_settings WHERE key = ? LIMIT 1')
      .get(STO_SUMMARY_CACHE_KEY) as { value?: string } | undefined;
    return parseCachedMap(row?.value);
  } catch {
    return {};
  }
}

function writeSqliteCacheMap(db: any, map: CachedSummaryMap): void {
  if (!db) return;
  try {
    db.prepare(
      `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    ).run(STO_SUMMARY_CACHE_KEY, JSON.stringify(map), new Date().toISOString());
  } catch (err) {
    console.error('[STO Cache] SQLite write error:', err);
  }
}

async function readSupabaseCacheMap(supabase: SupabaseClient): Promise<CachedSummaryMap> {
  try {
    const { data, error } = await supabase
      .from('warehouse_snapshots')
      .select('customer_breakdown')
      .eq('snapshot_key', STO_SUMMARY_CACHE_KEY)
      .maybeSingle();
    if (error || !data) return {};
    return parseCachedMap((data as { customer_breakdown?: unknown }).customer_breakdown);
  } catch (err) {
    console.error('[STO Cache] Supabase read error:', err);
    return {};
  }
}

async function writeSupabaseCacheMap(supabase: SupabaseClient, map: CachedSummaryMap): Promise<void> {
  try {
    const { error } = await supabase
      .from('warehouse_snapshots')
      .upsert(
        {
          snapshot_key: STO_SUMMARY_CACHE_KEY,
          last_updated: new Date().toISOString(),
          customer_breakdown: map,
        },
        { onConflict: 'snapshot_key' }
      );
    if (error) {
      console.error('[STO Cache] Supabase write error:', error.message);
    }
  } catch (err) {
    console.error('[STO Cache] Supabase write exception:', err);
  }
}

function pruneCacheMap(map: CachedSummaryMap, keepKeys: string[]): CachedSummaryMap {
  const keepSet = new Set(keepKeys);
  const pruned: CachedSummaryMap = {};
  for (const key of Object.keys(map)) {
    if (keepSet.has(key)) {
      pruned[key] = map[key];
    }
  }
  return pruned;
}

async function computeStoHistory(
  db: any,
  supabase: SupabaseClient | null
): Promise<StockOpnamePeriodSummary[]> {
  // === PATH A: SUPABASE ===
  if (supabase) {
    // 2 tiny parallel metadata queries (~30-60ms total, zero raw data_json!)
    const [cachedMap, keyRes] = await Promise.all([
      readSupabaseCacheMap(supabase),
      supabase
        .from('stock_opname')
        .select('snapshot_key')
        .order('snapshot_key', { ascending: false })
        .limit(500),
    ]);

    let source: 'normalized' | 'legacy' = 'normalized';
    let uniqueKeys: string[] = [];
    const legacyUpdatedMap = new Map<string, string>();

    if (!keyRes.error && keyRes.data && keyRes.data.length > 0) {
      const seen = new Set<string>();
      for (const r of keyRes.data as Array<{ snapshot_key?: string }>) {
        const key = String(r.snapshot_key || '');
        if (!key || seen.has(key)) continue;
        seen.add(key);
        uniqueKeys.push(key);
        if (uniqueKeys.length >= MAX_STO_HISTORY_PERIODS) break;
      }
    } else {
      // Fallback ke legacy warehouse_snapshots (metadata ONLY, tanpa sto_data!)
      source = 'legacy';
      const { data: legKeys } = await supabase
        .from('warehouse_snapshots')
        .select('snapshot_key, last_updated')
        .not('sto_data', 'is', null)
        .like('snapshot_key', 'snap_%')
        .order('snapshot_key', { ascending: false })
        .limit(MAX_STO_HISTORY_PERIODS);

      if (legKeys && legKeys.length > 0) {
        for (const r of legKeys as Array<{ snapshot_key?: string; last_updated?: string }>) {
          const key = String(r.snapshot_key || '');
          if (!key) continue;
          uniqueKeys.push(key);
          legacyUpdatedMap.set(key, String(r.last_updated || ''));
        }
      }
    }

    if (uniqueKeys.length === 0) {
      return [];
    }

    const missingKeys = uniqueKeys.filter((k) => !cachedMap[k]);

    // FAST PATH: 100% cache hit -> zero raw blob downloads!
    if (missingKeys.length === 0) {
      const periods = uniqueKeys.map((k) => cachedMap[k]).filter(Boolean);
      return sortPeriodsAsc(periods);
    }

    // SELF-HEALING COLD PATH: fetch raw items ONLY for missing keys with bounded concurrency
    const updatedMap: CachedSummaryMap = { ...cachedMap };
    let computedCount = 0;

    await runWithConcurrency(missingKeys, COLD_FETCH_CONCURRENCY, async (key) => {
      try {
        let items: StockOpnameItem[] = [];
        let lastUpdated = legacyUpdatedMap.get(key) || '';

        if (source === 'normalized') {
          const { data: rows, error } = await supabase
            .from('stock_opname')
            .select('data_json')
            .eq('snapshot_key', key);
          if (error) {
            console.error(`[STO Cache] Failed fetching stock_opname key=${key}:`, error.message);
            return;
          }
          items = mergeStockOpnameRows(rows) as StockOpnameItem[];
        } else {
          const { data: row, error } = await supabase
            .from('warehouse_snapshots')
            .select('sto_data, last_updated')
            .eq('snapshot_key', key)
            .maybeSingle();
          if (error || !row) return;
          const raw = (row as { sto_data?: unknown; last_updated?: string }).sto_data;
          lastUpdated = String((row as { last_updated?: string }).last_updated || lastUpdated);
          items = (typeof raw === 'string' ? JSON.parse(raw) : raw) || [];
        }

        const summary = calculateSTOPeriodSummary(Array.isArray(items) ? items : [], key, lastUpdated);
        updatedMap[key] = summary;
        computedCount++;
      } catch (err) {
        console.error(`[STO Cache] Error computing summary for key=${key}:`, err);
      }
    });

    const prunedMap = pruneCacheMap(updatedMap, uniqueKeys);
    if (computedCount > 0 || Object.keys(cachedMap).length !== Object.keys(prunedMap).length) {
      await writeSupabaseCacheMap(supabase, prunedMap);
    }

    const periods = uniqueKeys.map((k) => prunedMap[k]).filter(Boolean);
    return sortPeriodsAsc(periods);
  }

  // === PATH B: LOCAL SQLITE ===
  if (!db) return [];

  const cachedMap = readSqliteCacheMap(db);
  const metaRows = db
    .prepare(
      `SELECT snapshot_key, last_updated
       FROM warehouse_snapshots
       WHERE sto_data IS NOT NULL AND length(sto_data) > 10 AND snapshot_key LIKE 'snap_%'
       ORDER BY snapshot_key DESC
       LIMIT ?`
    )
    .all(MAX_STO_HISTORY_PERIODS) as Array<{ snapshot_key: string; last_updated: string }>;

  if (!metaRows || metaRows.length === 0) return [];

  const uniqueKeys = metaRows.map((r) => r.snapshot_key);
  const updatedMap: CachedSummaryMap = { ...cachedMap };
  let computedCount = 0;

  for (const row of metaRows) {
    if (updatedMap[row.snapshot_key]) continue;
    try {
      const dataRow = db
        .prepare('SELECT sto_data FROM warehouse_snapshots WHERE snapshot_key = ? LIMIT 1')
        .get(row.snapshot_key) as { sto_data?: string } | undefined;
      if (!dataRow?.sto_data) continue;
      const arr = JSON.parse(dataRow.sto_data);
      updatedMap[row.snapshot_key] = calculateSTOPeriodSummary(
        Array.isArray(arr) ? arr : [],
        row.snapshot_key,
        row.last_updated || ''
      );
      computedCount++;
    } catch {
      // skip corrupt row
    }
  }

  const prunedMap = pruneCacheMap(updatedMap, uniqueKeys);
  if (computedCount > 0 || Object.keys(cachedMap).length !== Object.keys(prunedMap).length) {
    writeSqliteCacheMap(db, prunedMap);
  }

  const periods = uniqueKeys.map((k) => prunedMap[k]).filter(Boolean);
  return sortPeriodsAsc(periods);
}

/**
 * Ambil ringkasan STO per periode dari materialized cache (auto-compute hanya jika cache miss).
 */
export async function getCachedStoHistory(
  db: any,
  supabase: SupabaseClient | null
): Promise<StockOpnamePeriodSummary[]> {
  if (inFlightHistoryPromise) {
    return inFlightHistoryPromise;
  }
  inFlightHistoryPromise = computeStoHistory(db, supabase).finally(() => {
    inFlightHistoryPromise = null;
  });
  return inFlightHistoryPromise;
}

/**
 * Invalidate seluruh cache (jika snapshotKeys tidak diberikan) atau hanya snapshotKeys tertentu.
 */
export async function invalidateStoHistoryCache(
  db: any,
  supabase: SupabaseClient | null,
  snapshotKeys?: string[]
): Promise<void> {
  const clearAll = !snapshotKeys || snapshotKeys.length === 0;
  const keysToRemove = new Set<string>();
  if (!clearAll) {
    for (const k of snapshotKeys) {
      if (!k) continue;
      keysToRemove.add(k);
      if (k.startsWith('snap_')) keysToRemove.add(k.slice(5));
      else keysToRemove.add(`snap_${k}`);
    }
  }

  // SQLite invalidation
  if (db) {
    try {
      if (clearAll) {
        db.prepare('DELETE FROM app_settings WHERE key = ?').run(STO_SUMMARY_CACHE_KEY);
      } else {
        const existing = readSqliteCacheMap(db);
        let changed = false;
        for (const k of keysToRemove) {
          if (existing[k]) {
            delete existing[k];
            changed = true;
          }
        }
        if (changed) writeSqliteCacheMap(db, existing);
      }
    } catch (err) {
      console.error('[STO Cache] SQLite invalidate error:', err);
    }
  }

  // Supabase invalidation
  if (supabase) {
    try {
      if (clearAll) {
        await supabase
          .from('warehouse_snapshots')
          .delete()
          .eq('snapshot_key', STO_SUMMARY_CACHE_KEY);
      } else {
        const existing = await readSupabaseCacheMap(supabase);
        let changed = false;
        for (const k of keysToRemove) {
          if (existing[k]) {
            delete existing[k];
            changed = true;
          }
        }
        if (changed) {
          await writeSupabaseCacheMap(supabase, existing);
        }
      }
    } catch (err) {
      console.error('[STO Cache] Supabase invalidate error:', err);
    }
  }
}

/**
 * Tulis langsung 1 entri ringkasan periode ke materialized cache (dipakai saat upload single-chunk full replace).
 */
export async function upsertStoHistoryCacheEntry(
  db: any,
  supabase: SupabaseClient | null,
  summary: StockOpnamePeriodSummary
): Promise<void> {
  if (!summary?.periodKey) return;

  if (db) {
    try {
      const existing = readSqliteCacheMap(db);
      existing[summary.periodKey] = summary;
      const keepKeys = Object.keys(existing).sort().slice(-MAX_STO_HISTORY_PERIODS);
      writeSqliteCacheMap(db, pruneCacheMap(existing, keepKeys));
    } catch (err) {
      console.error('[STO Cache] SQLite upsert entry error:', err);
    }
  }

  if (supabase) {
    try {
      const existing = await readSupabaseCacheMap(supabase);
      existing[summary.periodKey] = summary;
      const keepKeys = Object.keys(existing).sort().slice(-MAX_STO_HISTORY_PERIODS);
      await writeSupabaseCacheMap(supabase, pruneCacheMap(existing, keepKeys));
    } catch (err) {
      console.error('[STO Cache] Supabase upsert entry error:', err);
    }
  }
}
