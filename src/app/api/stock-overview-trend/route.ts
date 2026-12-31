import { NextResponse } from 'next/server';
import { hasPermission, isAuthContext, requireAuth } from '@/lib/auth-server';
import { supabase, isSupabaseConfigured } from '@/lib/supabase';
import {
  buildEmptyMonthlyTrend,
  extractSnapshotYearMonth,
  getCachedStockTrend,
  setCachedStockTrend,
  type MonthlyStockSnapshot,
  type StockOverviewTrendResponse,
} from '@/lib/stockOverviewUtils';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

let localDb: any = null;
function getLocalDb() {
  if (!localDb) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const dbModule = require('@/lib/db');
      const resolved = dbModule?.default !== undefined ? dbModule.default : dbModule;
      if (resolved && typeof resolved.prepare === 'function') {
        localDb = resolved;
      }
    } catch {
      localDb = null;
    }
  }
  return localDb;
}

function parseJsonArraySafe(raw: unknown): any[] {
  if (Array.isArray(raw)) return raw;
  if (typeof raw === 'string' && raw.trim().startsWith('[')) {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

/** Pick latest snapshot_key per YYYY-MM that actually has non-zero stock data */
function buildMonthlyTrendFromAggMap(
  aggByKey: Map<string, { pipeTon: number; wipTon: number; fgTon: number; coilTon: number }>,
  source: StockOverviewTrendResponse['source']
): StockOverviewTrendResponse {
  const bestByYearMonth = new Map<
    string,
    { year: number; month: number; key: string; agg: { pipeTon: number; wipTon: number; fgTon: number; coilTon: number } }
  >();

  for (const [key, agg] of aggByKey.entries()) {
    if (agg.pipeTon <= 0 && agg.coilTon <= 0) continue;
    const ym = extractSnapshotYearMonth(key);
    if (!ym || (ym.year !== 2026 && ym.year !== 2027)) continue;
    const bucket = `${ym.year}-${String(ym.month).padStart(2, '0')}`;
    const prev = bestByYearMonth.get(bucket);
    if (!prev || key > prev.key) {
      bestByYearMonth.set(bucket, { year: ym.year, month: ym.month, key, agg });
    }
  }

  const months = buildEmptyMonthlyTrend();
  let snapshotCount2026 = 0;
  let snapshotCount2027 = 0;

  for (const { year, month, key, agg } of bestByYearMonth.values()) {
    const entry: MonthlyStockSnapshot = {
      pipeTon: Number(agg.pipeTon.toFixed(2)),
      wipTon: Number(agg.wipTon.toFixed(2)),
      fgTon: Number(agg.fgTon.toFixed(2)),
      coilTon: Number(agg.coilTon.toFixed(2)),
      totalTon: Number((agg.pipeTon + agg.coilTon).toFixed(2)),
      snapshotKey: key,
    };
    const point = months[month - 1];
    if (year === 2026) {
      point.y2026 = entry;
      snapshotCount2026++;
    } else if (year === 2027) {
      point.y2027 = entry;
      snapshotCount2027++;
    }
  }

  return { months, snapshotCount2026, snapshotCount2027, source };
}

async function fetchTrendFromSupabase(): Promise<StockOverviewTrendResponse | null> {
  if (!supabase) return null;

  const [pipeRes, coilRes] = await Promise.all([
    supabase
      .from('pipe_capacities')
      .select('snapshot_key,stock,wip_lt,fg_lt,wip_st,fg_st')
      .or('snapshot_key.like.snap_2026-%,snapshot_key.like.snap_2027-%')
      .limit(10000),
    supabase
      .from('coil_strip')
      .select('snapshot_key,total_ton')
      .or('snapshot_key.like.snap_2026-%,snapshot_key.like.snap_2027-%')
      .limit(10000),
  ]);

  const aggByKey = new Map<string, { pipeTon: number; wipTon: number; fgTon: number; coilTon: number }>();
  const ensureAgg = (k: string) => {
    let cur = aggByKey.get(k);
    if (!cur) {
      cur = { pipeTon: 0, wipTon: 0, fgTon: 0, coilTon: 0 };
      aggByKey.set(k, cur);
    }
    return cur;
  };

  for (const r of pipeRes.data || []) {
    const cur = ensureAgg(String(r.snapshot_key));
    cur.pipeTon += Number(r.stock) || 0;
    cur.wipTon += (Number(r.wip_lt) || 0) + (Number(r.wip_st) || 0);
    cur.fgTon += (Number(r.fg_lt) || 0) + (Number(r.fg_st) || 0);
  }
  for (const r of coilRes.data || []) {
    const cur = ensureAgg(String(r.snapshot_key));
    cur.coilTon += Number(r.total_ton) || 0;
  }

  // Fallback for months not yet in normalized tables
  const coveredMonths = new Set<string>();
  for (const [k, a] of aggByKey.entries()) {
    if (a.pipeTon <= 0 && a.coilTon <= 0) continue;
    const ym = extractSnapshotYearMonth(k);
    if (ym) coveredMonths.add(`${ym.year}-${String(ym.month).padStart(2, '0')}`);
  }

  const legKeyRes = await supabase
    .from('warehouse_snapshots')
    .select('snapshot_key')
    .or('snapshot_key.like.snap_2026-%,snapshot_key.like.snap_2027-%')
    .order('snapshot_key', { ascending: false })
    .limit(500);

  const missingKeys: string[] = [];
  const seenMissingMonth = new Set<string>();
  for (const r of legKeyRes.data || []) {
    const k = String(r?.snapshot_key || '');
    const ym = extractSnapshotYearMonth(k);
    if (!ym || (ym.year !== 2026 && ym.year !== 2027)) continue;
    const b = `${ym.year}-${String(ym.month).padStart(2, '0')}`;
    if (coveredMonths.has(b) || seenMissingMonth.has(b)) continue;
    seenMissingMonth.add(b);
    missingKeys.push(k);
  }

  if (missingKeys.length > 0) {
    const legacyRowsRes = await supabase
      .from('warehouse_snapshots')
      .select('snapshot_key,pipe_capacities,coil_strip_data')
      .in('snapshot_key', missingKeys);

    for (const row of legacyRowsRes.data || []) {
      const k = String(row.snapshot_key);
      const cur = ensureAgg(k);
      if (cur.pipeTon === 0) {
        for (const p of parseJsonArraySafe(row.pipe_capacities)) {
          cur.pipeTon += Number(p?.stock) || 0;
          cur.wipTon += (Number(p?.wipLt) || 0) + (Number(p?.wipSt) || 0);
          cur.fgTon += (Number(p?.fgLt) || 0) + (Number(p?.fgSt) || 0);
        }
      }
      if (cur.coilTon === 0) {
        for (const c of parseJsonArraySafe(row.coil_strip_data)) {
          cur.coilTon += Number(c?.totalTon) || 0;
        }
      }
    }
  }

  return buildMonthlyTrendFromAggMap(aggByKey, 'supabase');
}

function fetchTrendFromSqlite(): StockOverviewTrendResponse {
  const db = getLocalDb();
  if (!db) {
    return {
      months: buildEmptyMonthlyTrend(),
      snapshotCount2026: 0,
      snapshotCount2027: 0,
      source: 'empty',
    };
  }

  const aggByKey = new Map<string, { pipeTon: number; wipTon: number; fgTon: number; coilTon: number }>();
  const ensureAgg = (k: string) => {
    let cur = aggByKey.get(k);
    if (!cur) {
      cur = { pipeTon: 0, wipTon: 0, fgTon: 0, coilTon: 0 };
      aggByKey.set(k, cur);
    }
    return cur;
  };

  try {
    const pipeRows = db
      .prepare(
        `SELECT snapshot_key, SUM(stock) AS stock, SUM(wip_lt + wip_st) AS wip_ton, SUM(fg_lt + fg_st) AS fg_ton
         FROM pipe_capacities
         WHERE snapshot_key LIKE 'snap_2026-%' OR snapshot_key LIKE 'snap_2027-%'
         GROUP BY snapshot_key`
      )
      .all();
    for (const r of pipeRows || []) {
      const cur = ensureAgg(String(r.snapshot_key));
      cur.pipeTon = Number(r.stock) || 0;
      cur.wipTon = Number(r.wip_ton) || 0;
      cur.fgTon = Number(r.fg_ton) || 0;
    }
  } catch {}

  try {
    const coilRows = db
      .prepare(
        `SELECT snapshot_key, SUM(total_ton) AS coil_ton
         FROM coil_strip
         WHERE snapshot_key LIKE 'snap_2026-%' OR snapshot_key LIKE 'snap_2027-%'
         GROUP BY snapshot_key`
      )
      .all();
    for (const r of coilRows || []) {
      const cur = ensureAgg(String(r.snapshot_key));
      cur.coilTon = Number(r.coil_ton) || 0;
    }
  } catch {}

  // Legacy warehouse_snapshots fallback (only rows with actual pipe or coil payload)
  try {
    const legRows = db
      .prepare(
        `SELECT snapshot_key, pipe_capacities, coil_strip_data
         FROM warehouse_snapshots
         WHERE (snapshot_key LIKE 'snap_2026-%' OR snapshot_key LIKE 'snap_2027-%')
           AND (length(COALESCE(pipe_capacities, '')) > 5 OR length(COALESCE(coil_strip_data, '')) > 5)
         ORDER BY snapshot_key DESC`
      )
      .all();

    const bestLegacyMonth = new Set<string>();
    for (const row of legRows || []) {
      const k = String(row.snapshot_key);
      const ym = extractSnapshotYearMonth(k);
      if (!ym || (ym.year !== 2026 && ym.year !== 2027)) continue;
      const b = `${ym.year}-${String(ym.month).padStart(2, '0')}`;
      if (bestLegacyMonth.has(b)) continue;
      const cur = ensureAgg(k);
      if (cur.pipeTon > 0 || cur.coilTon > 0) {
        bestLegacyMonth.add(b);
        continue;
      }
      for (const p of parseJsonArraySafe(row.pipe_capacities)) {
        cur.pipeTon += Number(p?.stock) || 0;
        cur.wipTon += (Number(p?.wipLt) || 0) + (Number(p?.wipSt) || 0);
        cur.fgTon += (Number(p?.fgLt) || 0) + (Number(p?.fgSt) || 0);
      }
      for (const c of parseJsonArraySafe(row.coil_strip_data)) {
        cur.coilTon += Number(c?.totalTon) || 0;
      }
      if (cur.pipeTon > 0 || cur.coilTon > 0) {
        bestLegacyMonth.add(b);
      }
    }
  } catch {}

  return buildMonthlyTrendFromAggMap(aggByKey, 'sqlite');
}

export async function GET(request: Request) {
  const auth = await requireAuth(request);
  if (!isAuthContext(auth)) return auth;
  if (auth.user.role !== 'admin' && !hasPermission(auth, 'viewCapacity')) {
    return NextResponse.json({ success: false, error: 'Akses ditolak' }, { status: 403 });
  }

  const { searchParams } = new URL(request.url);
  const forceRefresh = searchParams.get('refresh') === '1';

  if (!forceRefresh) {
    const cached = getCachedStockTrend();
    if (cached) {
      return NextResponse.json({ success: true, ...cached, cached: true });
    }
  }

  try {
    let data: StockOverviewTrendResponse;
    if (isSupabaseConfigured && supabase) {
      const supa = await fetchTrendFromSupabase();
      data = supa || fetchTrendFromSqlite();
    } else {
      data = fetchTrendFromSqlite();
    }

    setCachedStockTrend(data);
    return NextResponse.json({ success: true, ...data });
  } catch (err) {
    console.error('[API /api/stock-overview-trend] Error:', err);
    return NextResponse.json(
      {
        success: false,
        error:
          process.env.NODE_ENV === 'production'
            ? 'Gagal memuat trend stock bulanan.'
            : String((err as Error)?.message || err),
      },
      { status: 500 }
    );
  }
}
