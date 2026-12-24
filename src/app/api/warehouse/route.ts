import { NextResponse } from 'next/server';
import { supabase, isSupabaseConfigured } from '../../../lib/supabase';
import {
  getNormalizedSnapshotsListFromSupabase,
  getNormalizedSnapshotFromSupabase,
  fetchLatestLooItemsFromSupabase,
  saveNormalizedSnapshotToSupabase,
  saveNormalizedNcProgressChunkToSupabase,
  deleteNormalizedSnapshotFromSupabase,
  deleteAllNormalizedSnapshotsFromSupabase,
  mergeStockOpnameRows,
} from '../../../lib/supabaseNormalized';
import { calculateSTOPeriodSummary, matchesStoScopes } from '../../../lib/parseStockOpname';
import {
  getCachedStoHistory,
  invalidateStoHistoryCache,
  upsertStoHistoryCacheEntry,
} from '../../../lib/stoHistoryServerCache';
import { invalidateNcProgressSummaryCache } from '../../../lib/ncProgressSummary';
import { STOScope } from '@/types/warehouse';
import { calculateAuditSLocPeriodSummary } from '../../../lib/parseAuditSLoc';
import { sanitizeMaterialCodeItems } from '../../../lib/materialCode';
import { mergeLooAndPipeStock } from '../../../lib/looMerge';
import {
  hasPermission,
  isAuthContext,
  rejectCrossOrigin,
  requireAuth,
  requirePermission,
} from '@/lib/auth-server';
import { RolePermissions } from '@/types/auth';

export const dynamic = 'force-dynamic';
export const revalidate = 0;
export const maxDuration = 60;

// Fallback SQLite instance for local environment
let localDb: any = null;
function getLocalDb() {
  if (!localDb) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const dbModule = require('../../../lib/db');
      const resolved = dbModule?.default !== undefined ? dbModule.default : dbModule;
      if (resolved && typeof resolved.prepare === 'function') {
        localDb = resolved;
      } else {
        localDb = null;
      }
    } catch (e) {
      console.warn('SQLite not available in this environment:', e);
      localDb = null;
    }
  }
  return localDb;
}

// Normalized SQLite helper (legacy)
function getNormDb(): any {
  return null;
}

function hasRealPipe(val: any): boolean {
  if (!Array.isArray(val) || val.length === 0) return false;
  return val.some(
    (g: any) =>
      ((g.wipLt || 0) +
        (g.fgLt || 0) +
        (g.wipSt || 0) +
        (g.fgSt || 0) +
        (g.stock || 0) +
        (g.tonaseTotal || 0)) > 0
  );
}

function hasRealCoil(val: any): boolean {
  if (!Array.isArray(val) || val.length === 0) return false;
  return val.some(
    (c: any) =>
      ((c.coilTon || 0) +
        (c.stripTon || 0) +
        (c.totalTon || 0) +
        (c.coilQty || 0) +
        (c.stripQty || 0)) > 0
  );
}

function hasArray(val: any): boolean {
  return Array.isArray(val) && val.length > 0;
}

function hasObject(val: any): boolean {
  return typeof val === 'object' && val !== null && Object.keys(val).length > 0;
}

function parseJsonSafe(val: any, fallback: any = []) {
  if (typeof val === 'string') {
    try {
      return JSON.parse(val);
    } catch {
      return fallback;
    }
  }
  return val ?? fallback;
}

const ALLOWED_SNAPSHOT_COLUMNS = new Set([
  'pipe_capacities',
  'fast_slow_data',
  'coil_strip_data',
  'nc_warehouse_data',
  'nc_items',
  'loo_st_data',
  'loo_lt_data',
  'unfifo_data',
  'unfifo_coil_data',
  'unfifo_pipe_data',
  'damaged_packaging_data',
  'incoming_packaging_data',
  'nc_progress_data',
  'sto_data',
  'audit_sloc_data',
  'customer_breakdown',
]);

function getLatestNonEmptySqliteCol(db: any, colName: string, minLength = 5): any {
  if (!db || !ALLOWED_SNAPSHOT_COLUMNS.has(colName)) return null;
  try {
    const r = db.prepare(`
      SELECT ${colName} FROM warehouse_snapshots
      WHERE ${colName} IS NOT NULL AND length(${colName}) > ?
      ORDER BY snapshot_key DESC LIMIT 1
    `).get(minLength) as any;
    return r ? r[colName] : null;
  } catch {
    return null;
  }
}

export async function GET(request: Request) {
  const auth = await requireAuth(request);
  if (!isAuthContext(auth)) return auth;

  try {
    const { searchParams } = new URL(request.url);
    const key = searchParams.get('key') || 'latest';
    const listOnly = searchParams.get('list') === 'true';
    const stoHistory = searchParams.get('sto_history') === 'true';
    const auditSLocHistory = searchParams.get('audit_sloc_history') === 'true';
    const moduleParam = searchParams.get('module');
    const includeSto = searchParams.get('include_sto') === 'true';
    const includeAuditSLoc = searchParams.get('include_audit_sloc') === 'true';

    // Handler on-demand module STO (dipanggil saat membuka tab Stock Opname)
    if (moduleParam === 'sto' || stoHistory) {
      if (auth.user.role !== 'admin' && !hasPermission(auth, 'viewSTO')) {
        return NextResponse.json(
          { success: false, error: 'Akses ditolak: Anda tidak memiliki izin untuk melihat modul Stock Opname (STO).' },
          { status: 403 }
        );
      }
    }

    if (moduleParam === 'sto') {
      const db = getLocalDb();
      if (db) {
        try {
          const stmt = key === 'latest'
            ? db.prepare(`SELECT sto_data FROM warehouse_snapshots WHERE snapshot_key LIKE 'snap_%' ORDER BY snapshot_key DESC LIMIT 1`)
            : db.prepare(`SELECT sto_data FROM warehouse_snapshots WHERE snapshot_key = ? LIMIT 1`);
          let r = key === 'latest' ? stmt.get() : stmt.get(key);
          if (r?.sto_data) {
            const stoData = parseJsonSafe(r.sto_data, []);
            if (Array.isArray(stoData) && stoData.length > 0) {
              return NextResponse.json({ success: true, stoData, data: stoData, source: 'sqlite' });
            }
          }
        } catch (e) {
          console.warn('SQLite STO module read warning:', e);
        }
      }

      if (isSupabaseConfigured && supabase) {
        try {
          let targetKey = key;
          if (targetKey === 'latest') {
            const { data: latestSnap } = await supabase
              .from('snapshots')
              .select('snapshot_key')
              .like('snapshot_key', 'snap_%')
              .order('snapshot_key', { ascending: false })
              .limit(1);
            if (latestSnap && latestSnap.length > 0) {
              targetKey = latestSnap[0].snapshot_key;
            }
          }

          let resolvedStoKey = targetKey;
          if (resolvedStoKey === 'latest') {
            const { data: latestStoKeyRow } = await supabase
              .from('stock_opname')
              .select('snapshot_key')
              .order('snapshot_key', { ascending: false })
              .limit(1);
            if (latestStoKeyRow && latestStoKeyRow.length > 0) {
              resolvedStoKey = latestStoKeyRow[0].snapshot_key;
            }
          }

          if (resolvedStoKey !== 'latest') {
            const { data: rows } = await supabase
              .from('stock_opname')
              .select('id, data_json')
              .eq('snapshot_key', resolvedStoKey)
              .order('id', { ascending: true });
            const stoData = mergeStockOpnameRows(rows);
            if (stoData.length > 0) {
              return NextResponse.json({ success: true, stoData, data: stoData, source: 'supabase_normalized' });
            }
          }

          let legQuery = supabase.from('warehouse_snapshots').select('sto_data, snapshot_key');
          if (targetKey === 'latest') {
            legQuery = legQuery.order('snapshot_key', { ascending: false }).limit(1);
          } else {
            legQuery = legQuery.eq('snapshot_key', targetKey).limit(1);
          }
          let { data: legRows } = await legQuery;

          if (legRows && legRows.length > 0 && legRows[0].sto_data) {
            const stoData = parseJsonSafe(legRows[0].sto_data, []);
            if (Array.isArray(stoData) && stoData.length > 0) {
              return NextResponse.json({ success: true, stoData, data: stoData, source: 'supabase_legacy' });
            }
          }
        } catch (supaErr) {
          console.warn('Supabase STO module read warning:', supaErr);
        }
      }

      return NextResponse.json({ success: true, stoData: [], data: [] });
    }

    // Handler riwayat komparasi STO per periode (snapshot) — baca dari materialized cache
    if (stoHistory) {
      const db = getLocalDb();
      const periods = await getCachedStoHistory(db, isSupabaseConfigured ? supabase : null);
      return NextResponse.json({ success: true, periods });
    }

    // Handler on-demand module Audit SLoc (dipanggil saat membuka tab Audit SLoc / 14 Kolom SAP)
    if (moduleParam === 'audit_sloc' || auditSLocHistory) {
      if (auth.user.role !== 'admin' && !hasPermission(auth, 'viewAuditSLoc')) {
        return NextResponse.json(
          { success: false, error: 'Akses ditolak: Anda tidak memiliki izin untuk melihat modul Audit SLoc.' },
          { status: 403 }
        );
      }
    }

    if (moduleParam === 'audit_sloc') {
      const db = getLocalDb();
      if (db) {
        try {
          const stmt = key === 'latest'
            ? db.prepare(`SELECT audit_sloc_data FROM warehouse_snapshots WHERE audit_sloc_data IS NOT NULL AND length(audit_sloc_data) > 5 ORDER BY snapshot_key DESC LIMIT 1`)
            : db.prepare(`SELECT audit_sloc_data FROM warehouse_snapshots WHERE snapshot_key = ? LIMIT 1`);
          let r = key === 'latest' ? stmt.get() : stmt.get(key);
          const hasValidAudit = r?.audit_sloc_data && String(r.audit_sloc_data).trim().length > 5;
          if (!hasValidAudit && key !== 'latest') {
            r = db.prepare(`SELECT audit_sloc_data FROM warehouse_snapshots WHERE audit_sloc_data IS NOT NULL AND length(audit_sloc_data) > 5 ORDER BY snapshot_key DESC LIMIT 1`).get();
          }
          if (r?.audit_sloc_data) {
            const auditSLocData = parseJsonSafe(r.audit_sloc_data, []);
            if (Array.isArray(auditSLocData) && auditSLocData.length > 0) {
              return NextResponse.json({ success: true, auditSLocData, data: auditSLocData, source: 'sqlite' });
            }
          }
        } catch (e) {
          console.warn('SQLite Audit SLoc module read warning:', e);
        }
      }

      if (isSupabaseConfigured && supabase) {
        try {
          let legQuery = supabase.from('warehouse_snapshots').select('audit_sloc_data, snapshot_key');
          if (key === 'latest') {
            legQuery = legQuery.order('snapshot_key', { ascending: false }).limit(1);
          } else {
            legQuery = legQuery.eq('snapshot_key', key).limit(1);
          }
          let { data: legRows } = await legQuery;

          if ((!legRows || legRows.length === 0) && key !== 'latest') {
            const fbLegRes = await supabase
              .from('warehouse_snapshots')
              .select('audit_sloc_data, snapshot_key')
              .not('audit_sloc_data', 'is', null)
              .order('snapshot_key', { ascending: false })
              .limit(1);
            if (!fbLegRes.error && fbLegRes.data && fbLegRes.data.length > 0) {
              legRows = fbLegRes.data;
            }
          }

          if (legRows && legRows.length > 0 && legRows[0].audit_sloc_data) {
            const auditSLocData = parseJsonSafe(legRows[0].audit_sloc_data, []);
            if (Array.isArray(auditSLocData) && auditSLocData.length > 0) {
              return NextResponse.json({ success: true, auditSLocData, data: auditSLocData, source: 'supabase_legacy' });
            }
          }
        } catch (supaErr) {
          console.warn('Supabase Audit SLoc module read warning:', supaErr);
        }
      }

      return NextResponse.json({ success: true, auditSLocData: [], data: [] });
    }

    // Handler riwayat komparasi Audit SLoc per periode (snapshot)
    if (auditSLocHistory) {
      const periods: any[] = [];
      const db = getLocalDb();
      if (db) {
        try {
          const rows = db.prepare(`
            SELECT snapshot_key, last_updated, audit_sloc_data
            FROM warehouse_snapshots
            WHERE audit_sloc_data IS NOT NULL AND length(audit_sloc_data) > 10
            ORDER BY snapshot_key ASC
          `).all();
          if (rows && rows.length > 0) {
            for (const r of rows) {
              const items = parseJsonSafe(r.audit_sloc_data, []);
              if (Array.isArray(items) && items.length > 0) {
                periods.push(calculateAuditSLocPeriodSummary(items, r.snapshot_key, r.last_updated));
              }
            }
          }
        } catch (e) {
          console.warn('SQLite audit_sloc_history failed:', e);
        }
      }

      if (periods.length === 0 && isSupabaseConfigured && supabase) {
        try {
          const { data: rows, error: supaErr } = await supabase
            .from('warehouse_snapshots')
            .select('snapshot_key, last_updated, audit_sloc_data')
            .not('audit_sloc_data', 'is', null)
            .order('snapshot_key', { ascending: true });
          if (!supaErr && rows) {
            for (const r of rows) {
              const items = parseJsonSafe(r.audit_sloc_data, []);
              if (Array.isArray(items) && items.length > 0) {
                periods.push(calculateAuditSLocPeriodSummary(items, r.snapshot_key, r.last_updated));
              }
            }
          }
        } catch (supaEx) {
          console.warn('Supabase audit_sloc_history error:', supaEx);
        }
      }

      return NextResponse.json({ success: true, periods });
    }

    // 1. Coba baca dari SQLite lokal terlebih dahulu (respons instan)
    const db = getLocalDb();
    const normDb = getNormDb();
    if (db) {
      try {
        if (listOnly) {
          if (normDb?.getNormalizedSnapshotsList) {
            try {
              const normRows = normDb.getNormalizedSnapshotsList(db);
              if (normRows && normRows.length > 0) {
                return NextResponse.json({ success: true, snapshots: normRows, source: 'sqlite' });
              }
            } catch (normListErr) {
              console.warn('Normalized list failed, fallback to warehouse_snapshots:', normListErr);
            }
          }

          const listStmt = db.prepare(`
            SELECT snapshot_key, last_updated, created_at
            FROM warehouse_snapshots
            WHERE snapshot_key LIKE 'snap_%'
            ORDER BY snapshot_key DESC
          `);
          const rows = listStmt.all();
          if (rows && rows.length > 0) {
            return NextResponse.json({ success: true, snapshots: rows, source: 'sqlite' });
          }
          if (!isSupabaseConfigured) {
            return NextResponse.json({ success: true, snapshots: [], source: 'sqlite' });
          }
        } else {
          // Coba ambil dari tabel-tabel ternormalisasi terlebih dahulu
          if (normDb?.getNormalizedSnapshot) {
            try {
              const normData = normDb.getNormalizedSnapshot(db, key);
              if (normData) {
                if (!hasArray(normData.ncProgressData)) {
                  try {
                    const fbNc = db.prepare(`
                      SELECT nc_progress_data FROM warehouse_snapshots
                      WHERE nc_progress_data IS NOT NULL AND length(nc_progress_data) > 5
                      ORDER BY snapshot_key DESC LIMIT 1
                    `).get();
                    if (fbNc?.nc_progress_data) {
                      normData.ncProgressData = parseJsonSafe(fbNc.nc_progress_data, []);
                    }
                  } catch {}
                }

                if (!hasArray(normData.stoData)) {
                  normData.stoData = [];
                }

                return NextResponse.json({ success: true, data: normData, source: 'sqlite' });
              }
            } catch (normGetErr) {
              console.warn('Normalized get failed, fallback to warehouse_snapshots:', normGetErr);
            }
          }

          let row: any = null;
          if (key === 'latest') {
            const stmt = db.prepare(`
              SELECT * FROM warehouse_snapshots
              WHERE snapshot_key LIKE 'snap_%'
              ORDER BY snapshot_key DESC
              LIMIT 1
            `);
            row = stmt.get();
          } else {
            const stmt = db.prepare(`
              SELECT * FROM warehouse_snapshots
              WHERE snapshot_key = ?
              LIMIT 1
            `);
            row = stmt.get(key);
          }

          if (row) {
            let pipeCapacities = parseJsonSafe(row.pipe_capacities, []);
            if (!hasRealPipe(pipeCapacities)) {
              const fb = getLatestNonEmptySqliteCol(db, 'pipe_capacities', 10);
              const p = parseJsonSafe(fb, []);
              if (hasRealPipe(p)) pipeCapacities = p;
            }

            let fastSlowData = parseJsonSafe(row.fast_slow_data, []);
            if (!hasArray(fastSlowData)) {
              const fb = getLatestNonEmptySqliteCol(db, 'fast_slow_data', 5);
              const p = parseJsonSafe(fb, []);
              if (hasArray(p)) fastSlowData = p;
            }

            let coilStripData = parseJsonSafe(row.coil_strip_data, []);
            if (!hasRealCoil(coilStripData) && !hasArray(coilStripData)) {
              const fb = getLatestNonEmptySqliteCol(db, 'coil_strip_data', 5);
              const p = parseJsonSafe(fb, []);
              if (hasRealCoil(p) || hasArray(p)) coilStripData = p;
            }

            let ncWarehouseData = parseJsonSafe(row.nc_warehouse_data, []);
            if (!hasArray(ncWarehouseData)) {
              const fb = getLatestNonEmptySqliteCol(db, 'nc_warehouse_data', 5);
              const p = parseJsonSafe(fb, []);
              if (hasArray(p)) ncWarehouseData = p;
            }

            let ncItems = parseJsonSafe(row.nc_items, []);
            if (!hasArray(ncItems)) {
              const fb = getLatestNonEmptySqliteCol(db, 'nc_items', 5);
              const p = parseJsonSafe(fb, []);
              if (hasArray(p)) ncItems = p;
            }

            let looSTData = parseJsonSafe(row.loo_st_data, []);
            if (!hasArray(looSTData)) {
              const fb = getLatestNonEmptySqliteCol(db, 'loo_st_data', 5);
              const p = parseJsonSafe(fb, []);
              if (hasArray(p)) looSTData = p;
            }

            let looLTData = parseJsonSafe(row.loo_lt_data, []);
            if (!hasArray(looLTData)) {
              const fb = getLatestNonEmptySqliteCol(db, 'loo_lt_data', 5);
              const p = parseJsonSafe(fb, []);
              if (hasArray(p)) looLTData = p;
            }

            let unfifoData = parseJsonSafe(row.unfifo_data, []);
            if (!hasArray(unfifoData)) {
              const fb = getLatestNonEmptySqliteCol(db, 'unfifo_data', 5);
              const p = parseJsonSafe(fb, []);
              if (hasArray(p)) unfifoData = p;
            }

            let unfifoCoilData = parseJsonSafe(row.unfifo_coil_data, []);
            if (!hasArray(unfifoCoilData)) {
              const fb = getLatestNonEmptySqliteCol(db, 'unfifo_coil_data', 5);
              const p = parseJsonSafe(fb, []);
              if (hasArray(p)) unfifoCoilData = p;
            }

            let unfifoPipeData = parseJsonSafe(row.unfifo_pipe_data, []);
            if (!hasArray(unfifoPipeData)) {
              const fb = getLatestNonEmptySqliteCol(db, 'unfifo_pipe_data', 5);
              const p = parseJsonSafe(fb, []);
              if (hasArray(p)) unfifoPipeData = p;
            }

            let damagedPackagingData = parseJsonSafe(row.damaged_packaging_data, []);
            if (!hasArray(damagedPackagingData)) {
              const fb = getLatestNonEmptySqliteCol(db, 'damaged_packaging_data', 5);
              const p = parseJsonSafe(fb, []);
              if (hasArray(p)) damagedPackagingData = p;
            }

            let incomingPackagingData = parseJsonSafe(row.incoming_packaging_data, []);
            if (!hasArray(incomingPackagingData)) {
              const fb = getLatestNonEmptySqliteCol(db, 'incoming_packaging_data', 5);
              const p = parseJsonSafe(fb, []);
              if (hasArray(p)) incomingPackagingData = p;
            }

            let ncProgressData = parseJsonSafe(row.nc_progress_data, []);
            if (!hasArray(ncProgressData)) {
              const fb = getLatestNonEmptySqliteCol(db, 'nc_progress_data', 5);
              const p = parseJsonSafe(fb, []);
              if (hasArray(p)) ncProgressData = p;
            }

            let stoData = parseJsonSafe(row.sto_data, []);

            let auditSLocData = parseJsonSafe(row.audit_sloc_data, []);
            if (!hasArray(auditSLocData)) {
              const fb = getLatestNonEmptySqliteCol(db, 'audit_sloc_data', 10);
              const p = parseJsonSafe(fb, []);
              if (hasArray(p)) auditSLocData = p;
            }

            let customerBreakdown = parseJsonSafe(row.customer_breakdown, {});
            if (!hasObject(customerBreakdown)) {
              const fb = getLatestNonEmptySqliteCol(db, 'customer_breakdown', 5);
              const p = parseJsonSafe(fb, {});
              if (hasObject(p)) customerBreakdown = p;
            }

            const data = {
              snapshotKey: row.snapshot_key,
              lastUpdated: row.last_updated,
              pipeCapacities,
              fastSlowData,
              coilStripData,
              ncWarehouseData,
              ncItems,
              looSTData: sanitizeMaterialCodeItems(looSTData),
              looLTData: sanitizeMaterialCodeItems(looLTData),
              unfifoData: sanitizeMaterialCodeItems(unfifoData),
              unfifoCoilData,
              unfifoPipeData,
              damagedPackagingData,
              incomingPackagingData,
              ncProgressData,
              stoData,
              auditSLocData,
              customerBreakdown,
              createdAt: row.created_at,
            };
            return NextResponse.json({ success: true, data, source: 'sqlite' });
          }
        }
      } catch (dbErr) {
        console.warn('SQLite read failed, attempting Supabase fallback:', dbErr);
      }
    }

    // 2. Fallback ke Supabase Cloud jika SQLite kosong / di Vercel
    if (isSupabaseConfigured && supabase) {
      try {
        if (listOnly) {
          // Prioritaskan daftar dari tabel snapshots ternormalisasi
          try {
            const normSnapshots = await getNormalizedSnapshotsListFromSupabase(supabase);
            if (normSnapshots && normSnapshots.length > 0) {
              return NextResponse.json({ success: true, snapshots: normSnapshots, source: 'supabase_normalized' });
            }
          } catch (normListErr) {
            console.warn('Supabase normalized list query failed, falling back to legacy:', normListErr);
          }

          const { data, error } = await supabase
            .from('warehouse_snapshots')
            .select('snapshot_key, last_updated, created_at')
            .like('snapshot_key', 'snap_%')
            .order('snapshot_key', { ascending: false });

          if (error) throw error;
          return NextResponse.json({ success: true, snapshots: data || [], source: 'supabase' });
        }

        // Prioritaskan baca dari tabel-tabel ternormalisasi Supabase
        try {
          const normData = await getNormalizedSnapshotFromSupabase(supabase, key, { includeSto });
          if (normData) {
            if (!includeSto) {
              normData.stoData = [];
            }
            return NextResponse.json({ success: true, data: normData, source: 'supabase_normalized' });
          }
        } catch (normGetErr) {
          console.warn('Supabase normalized read failed, falling back to legacy:', normGetErr);
        }

        let query = supabase
          .from('warehouse_snapshots')
          .select('*')
          .like('snapshot_key', 'snap_%');
        if (key === 'latest') {
          query = query.order('snapshot_key', { ascending: false }).limit(1);
        } else {
          query = query.eq('snapshot_key', key).limit(1);
        }

        let { data, error } = await query;
        if (error) throw error;

        let row = data && data.length > 0 ? data[0] : null;
        if (!row && key !== 'latest') {
          const { data: latestData } = await supabase
            .from('warehouse_snapshots')
            .select('*')
            .like('snapshot_key', 'snap_%')
            .order('snapshot_key', { ascending: false })
            .limit(1);
          if (latestData && latestData.length > 0) {
            row = latestData[0];
          }
        }
        if (!row) {
          return NextResponse.json({ success: true, data: null });
        }

        let pipeCapacities = parseJsonSafe(row.pipe_capacities, []);
        let fastSlowData = parseJsonSafe(row.fast_slow_data, []);
        let coilStripData = parseJsonSafe(row.coil_strip_data, []);
        let ncWarehouseData = parseJsonSafe(row.nc_warehouse_data, []);
        let ncItems = parseJsonSafe(row.nc_items, []);
        let looSTData = parseJsonSafe(row.loo_st_data, []);
        let looLTData = parseJsonSafe(row.loo_lt_data, []);
        let unfifoData = parseJsonSafe(row.unfifo_data, []);
        let unfifoCoilData = parseJsonSafe(row.unfifo_coil_data, []);
        let unfifoPipeData = parseJsonSafe(row.unfifo_pipe_data, []);
        let damagedPackagingData = parseJsonSafe(row.damaged_packaging_data, []);
        let incomingPackagingData = parseJsonSafe(row.incoming_packaging_data, []);
        let ncProgressData = parseJsonSafe(row.nc_progress_data, []);
        let stoData = includeSto ? parseJsonSafe(row.sto_data, []) : [];
        let auditSLocData = parseJsonSafe(row.audit_sloc_data, []);
        let customerBreakdown = parseJsonSafe(row.customer_breakdown, {});

        const needsLegacyFallback =
          !hasRealPipe(pipeCapacities) ||
          !hasArray(fastSlowData) ||
          !hasRealCoil(coilStripData) ||
          !hasArray(ncWarehouseData) ||
          !hasArray(ncItems) ||
          !hasArray(looSTData) ||
          !hasArray(looLTData) ||
          !hasArray(unfifoData) ||
          !hasArray(unfifoCoilData) ||
          !hasArray(unfifoPipeData) ||
          !hasArray(damagedPackagingData) ||
          !hasArray(ncProgressData) ||
          (includeSto && !hasArray(stoData)) ||
          !hasObject(customerBreakdown);

        if (needsLegacyFallback) {
          const { data: legRows } = await supabase
            .from('warehouse_snapshots')
            .select('*')
            .neq('snapshot_key', row.snapshot_key)
            .like('snapshot_key', 'snap_%')
            .order('snapshot_key', { ascending: false })
            .limit(10);

          if (legRows && legRows.length > 0) {
            for (const lr of legRows) {
              if (!hasRealPipe(pipeCapacities)) {
                const p = parseJsonSafe(lr.pipe_capacities, []);
                if (hasRealPipe(p)) pipeCapacities = p;
              }
              if (!hasArray(fastSlowData)) {
                const p = parseJsonSafe(lr.fast_slow_data, []);
                if (hasArray(p)) fastSlowData = p;
              }
              if (!hasRealCoil(coilStripData)) {
                const p = parseJsonSafe(lr.coil_strip_data, []);
                if (hasRealCoil(p)) coilStripData = p;
              }
              if (!hasArray(ncWarehouseData)) {
                const p = parseJsonSafe(lr.nc_warehouse_data, []);
                if (hasArray(p)) ncWarehouseData = p;
              }
              if (!hasArray(ncItems)) {
                const p = parseJsonSafe(lr.nc_items, []);
                if (hasArray(p)) ncItems = p;
              }
              if (!hasArray(looSTData)) {
                const p = parseJsonSafe(lr.loo_st_data, []);
                if (hasArray(p)) looSTData = p;
              }
              if (!hasArray(looLTData)) {
                const p = parseJsonSafe(lr.loo_lt_data, []);
                if (hasArray(p)) looLTData = p;
              }
              if (!hasArray(unfifoData)) {
                const p = parseJsonSafe(lr.unfifo_data, []);
                if (hasArray(p)) unfifoData = p;
              }
              if (!hasArray(unfifoCoilData)) {
                const p = parseJsonSafe(lr.unfifo_coil_data, []);
                if (hasArray(p)) unfifoCoilData = p;
              }
              if (!hasArray(unfifoPipeData)) {
                const p = parseJsonSafe(lr.unfifo_pipe_data, []);
                if (hasArray(p)) unfifoPipeData = p;
              }
              if (!hasArray(damagedPackagingData)) {
                const p = parseJsonSafe(lr.damaged_packaging_data, []);
                if (hasArray(p)) damagedPackagingData = p;
              }
              if (!hasArray(incomingPackagingData)) {
                const p = parseJsonSafe(lr.incoming_packaging_data, []);
                if (hasArray(p)) incomingPackagingData = p;
              }
              if (!hasArray(ncProgressData)) {
                const p = parseJsonSafe(lr.nc_progress_data, []);
                if (hasArray(p)) ncProgressData = p;
              }
              if (includeSto && !hasArray(stoData)) {
                const p = parseJsonSafe(lr.sto_data, []);
                if (hasArray(p)) stoData = p;
              }
              if (!hasArray(auditSLocData)) {
                const p = parseJsonSafe(lr.audit_sloc_data, []);
                if (hasArray(p)) auditSLocData = p;
              }
              if (!hasObject(customerBreakdown)) {
                const p = parseJsonSafe(lr.customer_breakdown, {});
                if (hasObject(p)) customerBreakdown = p;
              }
            }
          }
        }

        const parsedData = {
          snapshotKey: row.snapshot_key,
          lastUpdated: row.last_updated,
          pipeCapacities,
          fastSlowData,
          coilStripData,
          ncWarehouseData,
          ncItems,
          looSTData: sanitizeMaterialCodeItems(looSTData),
          looLTData: sanitizeMaterialCodeItems(looLTData),
          unfifoData: sanitizeMaterialCodeItems(unfifoData),
          unfifoCoilData,
          unfifoPipeData,
          damagedPackagingData,
          incomingPackagingData,
          ncProgressData,
          stoData,
          auditSLocData,
          customerBreakdown,
          createdAt: row.created_at,
        };

        return NextResponse.json({ success: true, data: parsedData, source: 'supabase' });
      } catch (supaErr) {
        console.warn('Supabase query failed:', supaErr);
      }
    }

    return NextResponse.json({ success: true, data: null, snapshots: [] });
  } catch (error: unknown) {
    console.error('Failed to get warehouse data:', error);
    return NextResponse.json(
      { success: false, error: 'Internal Server Error' },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  const crossOrigin = rejectCrossOrigin(request);
  if (crossOrigin) return crossOrigin;

  const auth = await requireAuth(request);
  if (!isAuthContext(auth)) return auth;

  try {
    const { searchParams } = new URL(request.url);
    const body = await request.json();

    // Handler simpan modul STO secara terpisah agar tidak kena limit payload 4.5 MB Vercel
    const isStoModulePost = searchParams.get('module') === 'sto' || body.module === 'sto';
    if (isStoModulePost) {
      if (!hasPermission(auth, 'canUploadSTO') && !hasPermission(auth, 'canEditSTO')) {
        return NextResponse.json(
          { success: false, error: 'Akses ditolak untuk menyimpan data STO.' },
          { status: 403 }
        );
      }

      const dateKey = body.snapshotKey || `snap_${new Date().toISOString().slice(0, 10)}`;
      const nowStr = body.lastUpdated || new Date().toLocaleString('id-ID');
      const chunkIndex = Number(body.chunkIndex) || 0;
      const VALID_SCOPES: STOScope[] = ['main', 'subcont', 'subcont_coil', 'subcont_pipe', 'all'];
      const rawScopes: STOScope[] = Array.isArray(body.stoScopes)
        ? body.stoScopes.filter((s: unknown): s is STOScope => VALID_SCOPES.includes(s as STOScope))
        : [];
      const fallbackScope: STOScope = VALID_SCOPES.includes(body.stoScope as STOScope) ? body.stoScope : 'all';
      const stoScopes: STOScope[] = rawScopes.length > 0 ? rawScopes : [fallbackScope];
      const isFullStoReplace = stoScopes.includes('all');
      const stoList = Array.isArray(body.stoData) ? body.stoData : [];

      if (stoList.length > 0) {
        let sqliteOk = false;
        const db = getLocalDb();
        if (db) {
          try {
            let mergedLocal = stoList;
            if (chunkIndex > 0 || !isFullStoReplace) {
              const cur = db
                .prepare('SELECT sto_data FROM warehouse_snapshots WHERE snapshot_key = ? LIMIT 1')
                .get(dateKey) as { sto_data?: string } | undefined;
              const prev = cur?.sto_data ? parseJsonSafe(cur.sto_data, []) : [];
              if (Array.isArray(prev) && prev.length > 0) {
                if (chunkIndex > 0) {
                  mergedLocal = [...prev, ...stoList];
                } else {
                  mergedLocal = [...prev.filter((i: any) => !matchesStoScopes(i, stoScopes)), ...stoList];
                }
              }
            }
            db.prepare(`
              INSERT INTO warehouse_snapshots (
                snapshot_key, last_updated, sto_data,
                pipe_capacities, fast_slow_data, coil_strip_data, nc_warehouse_data, nc_items, loo_st_data, loo_lt_data, unfifo_data
              )
              VALUES (?, ?, ?, '[]', '[]', '[]', '[]', '[]', '[]', '[]', '[]')
              ON CONFLICT(snapshot_key) DO UPDATE SET
                sto_data = excluded.sto_data,
                last_updated = excluded.last_updated
            `).run(dateKey, nowStr, JSON.stringify(mergedLocal));
            sqliteOk = true;
          } catch (e) {
            console.warn('SQLite STO module save warning:', e);
          }
        }

        let supaOk = false;
        if (isSupabaseConfigured && supabase) {
          try {
            let rowsToInsert = stoList;
            // O(N) append-only per chunk: chunk 0 reset sesuai stoScopes ('all' | 'main' | 'subcont_coil' | 'subcont_pipe'), chunk 1..K-1 hanya INSERT baris baru
            if (chunkIndex === 0) {
              const { error: snapErr } = await supabase
                .from('snapshots')
                .upsert({ snapshot_key: dateKey, last_updated: nowStr }, { onConflict: 'snapshot_key' });
              if (snapErr) throw snapErr;

              if (isFullStoReplace) {
                const { error: delErr } = await supabase
                  .from('stock_opname')
                  .delete()
                  .eq('snapshot_key', dateKey);
                if (delErr) throw delErr;
              } else {
                const { data: existingRows, error: exErr } = await supabase
                  .from('stock_opname')
                  .select('id, data_json')
                  .eq('snapshot_key', dateKey);
                if (exErr) throw exErr;

                const idsToDelete: Array<number | string> = [];
                const keptFromMixed: any[] = [];
                const replacePredicate = (item: any) => matchesStoScopes(item, stoScopes);

                for (const row of existingRows || []) {
                  const arr = parseJsonSafe(row.data_json, []);
                  if (!Array.isArray(arr) || arr.length === 0) continue;
                  if (arr.some(replacePredicate)) {
                    idsToDelete.push(row.id);
                    const kept = arr.filter((item: any) => !replacePredicate(item));
                    if (kept.length > 0) keptFromMixed.push(...kept);
                  }
                }

                if (idsToDelete.length > 0) {
                  const { error: delErr } = await supabase
                    .from('stock_opname')
                    .delete()
                    .in('id', idsToDelete);
                  if (delErr) throw delErr;
                }

                if (keptFromMixed.length > 0) {
                  rowsToInsert = [...keptFromMixed, ...stoList];
                }
              }
            }

            const { error: insErr } = await supabase
              .from('stock_opname')
              .insert([{ snapshot_key: dateKey, data_json: rowsToInsert }]);
            if (insErr) throw insErr;

            supaOk = true;
          } catch (supaErr) {
            console.error('Supabase STO module save error:', supaErr);
          }
        }

        if (!sqliteOk && !supaOk && isSupabaseConfigured) {
          return NextResponse.json(
            { success: false, error: 'Gagal menyimpan data STO ke database.' },
            { status: 500 }
          );
        }

        const totalChunks = Number(body.totalChunks) || 1;
        const activeSupabase = isSupabaseConfigured ? supabase : null;
        if (chunkIndex === 0 && totalChunks === 1 && isFullStoReplace) {
          await upsertStoHistoryCacheEntry(
            db,
            activeSupabase,
            calculateSTOPeriodSummary(stoList, dateKey, nowStr)
          );
        } else if (chunkIndex === 0 || chunkIndex === totalChunks - 1) {
          await invalidateStoHistoryCache(db, activeSupabase, [dateKey]);
        }
      }
      return NextResponse.json({
        success: true,
        message: 'STO chunk saved successfully',
        count: stoList.length,
        chunkIndex,
      });
    }

    // Handler simpan modul Audit SLoc secara terpisah agar tidak kena limit payload Vercel
    const isAuditSLocModulePost = searchParams.get('module') === 'audit_sloc' || body.module === 'audit_sloc';
    if (isAuditSLocModulePost) {
      if (
        !hasPermission(auth, 'canUploadAuditSLoc') &&
        !hasPermission(auth, 'canEditAuditSLoc')
      ) {
        return NextResponse.json(
          { success: false, error: 'Akses ditolak untuk menyimpan data Audit SLoc.' },
          { status: 403 }
        );
      }

      const dateKey = body.snapshotKey || `snap_${new Date().toISOString().slice(0, 10)}`;
      const nowStr = body.lastUpdated || new Date().toLocaleString('id-ID');
      const auditList = Array.isArray(body.auditSLocData) ? body.auditSLocData : (Array.isArray(body.data) ? body.data : []);

      if (auditList.length > 0) {
        const db = getLocalDb();
        if (db) {
          try {
            db.prepare(`
              INSERT INTO warehouse_snapshots (
                snapshot_key, last_updated, audit_sloc_data,
                pipe_capacities, fast_slow_data, coil_strip_data, nc_warehouse_data, nc_items, loo_st_data, loo_lt_data, unfifo_data
              )
              VALUES (?, ?, ?, '[]', '[]', '[]', '[]', '[]', '[]', '[]', '[]')
              ON CONFLICT(snapshot_key) DO UPDATE SET
                audit_sloc_data = excluded.audit_sloc_data,
                last_updated = excluded.last_updated
            `).run(dateKey, nowStr, JSON.stringify(auditList));
          } catch (e) {
            console.warn('SQLite Audit SLoc module save warning:', e);
          }
        }

        if (isSupabaseConfigured && supabase) {
          try {
            await supabase.from('snapshots').upsert({ snapshot_key: dateKey, last_updated: nowStr }, { onConflict: 'snapshot_key' });
            await supabase.from('warehouse_snapshots').upsert({
              snapshot_key: dateKey,
              last_updated: nowStr,
              audit_sloc_data: auditList,
            }, { onConflict: 'snapshot_key' });
          } catch (supaErr) {
            console.warn('Supabase Audit SLoc module save warning:', supaErr);
          }
        }
      }
      return NextResponse.json({ success: true, message: 'Audit SLoc data saved successfully' });
    }

    // Handler simpan modul Progres NC & Repair terpisah & chunked agar aman dari limit payload 4.5MB Vercel
    const isNcProgressModulePost = searchParams.get('module') === 'nc_progress' || body.module === 'nc_progress';
    if (isNcProgressModulePost) {
      if (
        !hasPermission(auth, 'canUploadProgressNC') &&
        !hasPermission(auth, 'canSaveSnapshot')
      ) {
        return NextResponse.json(
          { success: false, error: 'Akses ditolak untuk menyimpan data Progres NC & Repair.' },
          { status: 403 }
        );
      }

      const dateKey = body.snapshotKey || `snap_${new Date().toISOString().slice(0, 10)}`;
      const nowStr = body.lastUpdated || new Date().toLocaleString('id-ID');
      const chunkIndex = Number(body.chunkIndex) || 0;
      const ncList = Array.isArray(body.ncProgressData) ? body.ncProgressData : [];

      let sqliteOk = false;
      const db = getLocalDb();
      if (db && ncList.length > 0) {
        try {
          let mergedLocal = ncList;
          if (chunkIndex > 0) {
            const cur = db.prepare('SELECT nc_progress_data FROM warehouse_snapshots WHERE snapshot_key = ? LIMIT 1').get(dateKey) as any;
            const prev = cur?.nc_progress_data ? parseJsonSafe(cur.nc_progress_data, []) : [];
            mergedLocal = Array.isArray(prev) ? [...prev, ...ncList] : ncList;
          }
          db.prepare(`
            INSERT INTO warehouse_snapshots (
              snapshot_key, last_updated, nc_progress_data,
              pipe_capacities, fast_slow_data, coil_strip_data, nc_warehouse_data, nc_items, loo_st_data, loo_lt_data, unfifo_data
            )
            VALUES (?, ?, ?, '[]', '[]', '[]', '[]', '[]', '[]', '[]', '[]')
            ON CONFLICT(snapshot_key) DO UPDATE SET
              nc_progress_data = excluded.nc_progress_data,
              last_updated = excluded.last_updated
          `).run(dateKey, nowStr, JSON.stringify(mergedLocal));
          sqliteOk = true;
        } catch (e) {
          console.warn('SQLite NC Progress module save warning:', e);
        }
      }

      let supaOk = false;
      if (isSupabaseConfigured && supabase) {
        await saveNormalizedNcProgressChunkToSupabase(supabase, dateKey, nowStr, ncList, chunkIndex === 0);
        supaOk = true;
      }

      if (sqliteOk || supaOk) {
        invalidateNcProgressSummaryCache();
      }

      if (!sqliteOk && !supaOk && isSupabaseConfigured) {
        return NextResponse.json(
          { success: false, error: 'Gagal menyimpan data Progres NC & Repair ke database.' },
          { status: 500 }
        );
      }

      return NextResponse.json({
        success: true,
        message: 'NC Progress chunk saved successfully',
        count: ncList.length,
        chunkIndex,
      });
    }

    const categories: string[] = Array.isArray(body.uploadedCategories)
      ? body.uploadedCategories.filter((c: unknown): c is string => typeof c === 'string')
      : [];
    const categoryPermissions: Record<string, keyof RolePermissions> = {
      pipe: 'canUploadPipe',
      coil: 'canUploadCoil',
      loo: 'canUploadLoo',
      damaged_pkg: 'canUploadDamagedPkg',
      incoming_pkg: 'canUploadIncomingPkg',
      progress_nc: 'canUploadProgressNC',
      sto: 'canUploadSTO',
      audit_sloc: 'canUploadAuditSLoc',
    };

    if (categories.length > 0) {
      // Validasi whitelist ketat terhadap kategori yang dikirim
      const hasInvalidCategory = categories.some((c) => !categoryPermissions[c]);
      if (hasInvalidCategory) {
        return NextResponse.json(
          { success: false, error: 'Kategori upload tidak valid atau tidak terdaftar.' },
          { status: 400 }
        );
      }

      const denied = categories.some(
        (category) => !hasPermission(auth, categoryPermissions[category])
      );
      if (denied) {
        return NextResponse.json(
          { success: false, error: 'Akses ditolak: Anda tidak memiliki izin untuk salah satu kategori upload.' },
          { status: 403 }
        );
      }
    } else if (!hasPermission(auth, 'canSaveSnapshot')) {
      return NextResponse.json(
        { success: false, error: 'Akses ditolak untuk menyimpan snapshot.' },
        { status: 403 }
      );
    }

    const {
      pipeCapacities,
      fastSlowData,
      coilStripData,
      ncWarehouseData,
      ncItems,
      looSTData,
      looLTData,
      unfifoData,
      unfifoCoilData,
      unfifoPipeData,
      damagedPackagingData,
      incomingPackagingData,
      ncProgressData,
      stoData,
      auditSLocData,
      customerBreakdown,
      lastUpdated,
      snapshotKey,
      uploadedCategories,
    } = body;

    const nowStr = lastUpdated || new Date().toLocaleString('id-ID');
    const dateKey = snapshotKey || `snap_${new Date().toISOString().slice(0, 10)}`;

    const db = getLocalDb();

    // 1. Ambil data snapshot eksisting untuk smart-merge upload parsial
    let prevPipe: any[] = [];
    let prevFastSlow: any[] = [];
    let prevCoil: any[] = [];
    let prevNcWh: any[] = [];
    let prevNcItems: any[] = [];
    let prevLooST: any[] = [];
    let prevLooLT: any[] = [];
    let prevUnfifo: any[] = [];
    let prevUnfifoCoil: any[] = [];
    let prevUnfifoPipe: any[] = [];
    let prevDamagedPkg: any[] = [];
    let prevIncomingPkg: any[] = [];
    let prevNcProgress: any[] = [];
    let prevStoData: any[] = [];
    let prevAuditSLocData: any[] = [];
    let prevCustBreakdown: Record<string, any> = {};

    if (db) {
      try {
        let existingRow = db.prepare('SELECT * FROM warehouse_snapshots WHERE snapshot_key = ? LIMIT 1').get(dateKey) as any;
        if (!existingRow) {
          existingRow = db.prepare('SELECT * FROM warehouse_snapshots WHERE snapshot_key LIKE "snap_%" ORDER BY snapshot_key DESC LIMIT 1').get() as any;
        }

        if (existingRow) {
          prevPipe = parseJsonSafe(existingRow.pipe_capacities, []);
          prevFastSlow = parseJsonSafe(existingRow.fast_slow_data, []);
          prevCoil = parseJsonSafe(existingRow.coil_strip_data, []);
          prevNcWh = parseJsonSafe(existingRow.nc_warehouse_data, []);
          prevNcItems = parseJsonSafe(existingRow.nc_items, []);
          prevLooST = parseJsonSafe(existingRow.loo_st_data, []);
          prevLooLT = parseJsonSafe(existingRow.loo_lt_data, []);
          prevUnfifo = parseJsonSafe(existingRow.unfifo_data, []);
          prevUnfifoCoil = parseJsonSafe(existingRow.unfifo_coil_data, []);
          prevUnfifoPipe = parseJsonSafe(existingRow.unfifo_pipe_data, []);
          prevDamagedPkg = parseJsonSafe(existingRow.damaged_packaging_data, []);
          prevIncomingPkg = parseJsonSafe(existingRow.incoming_packaging_data, []);
          prevNcProgress = parseJsonSafe(existingRow.nc_progress_data, []);
          prevStoData = parseJsonSafe(existingRow.sto_data, []);
          prevAuditSLocData = parseJsonSafe(existingRow.audit_sloc_data, []);
          prevCustBreakdown = parseJsonSafe(existingRow.customer_breakdown, {});
        }

        // Multi-snapshot fallback: jika snapshot saat ini/terakhir kekurangan modul data tertentu,
        // cari mundur ke snapshot sebelumnya yang memuat data valid
        if (!hasRealPipe(prevPipe)) {
          const raw = getLatestNonEmptySqliteCol(db, 'pipe_capacities', 10);
          const p = parseJsonSafe(raw, []);
          if (hasRealPipe(p)) prevPipe = p;
        }
        if (!hasArray(prevFastSlow)) {
          const raw = getLatestNonEmptySqliteCol(db, 'fast_slow_data', 5);
          const p = parseJsonSafe(raw, []);
          if (hasArray(p)) prevFastSlow = p;
        }
        if (!hasRealCoil(prevCoil) && !hasArray(prevCoil)) {
          const raw = getLatestNonEmptySqliteCol(db, 'coil_strip_data', 5);
          const p = parseJsonSafe(raw, []);
          if (hasRealCoil(p) || hasArray(p)) prevCoil = p;
        }
        if (!hasArray(prevNcWh)) {
          const raw = getLatestNonEmptySqliteCol(db, 'nc_warehouse_data', 5);
          const p = parseJsonSafe(raw, []);
          if (hasArray(p)) prevNcWh = p;
        }
        if (!hasArray(prevNcItems)) {
          const raw = getLatestNonEmptySqliteCol(db, 'nc_items', 5);
          const p = parseJsonSafe(raw, []);
          if (hasArray(p)) prevNcItems = p;
        }
        if (!hasArray(prevLooST)) {
          const raw = getLatestNonEmptySqliteCol(db, 'loo_st_data', 5);
          const p = parseJsonSafe(raw, []);
          if (hasArray(p)) prevLooST = p;
        }
        if (!hasArray(prevLooLT)) {
          const raw = getLatestNonEmptySqliteCol(db, 'loo_lt_data', 5);
          const p = parseJsonSafe(raw, []);
          if (hasArray(p)) prevLooLT = p;
        }
        if (!hasArray(prevUnfifo)) {
          const raw = getLatestNonEmptySqliteCol(db, 'unfifo_data', 5);
          const p = parseJsonSafe(raw, []);
          if (hasArray(p)) prevUnfifo = p;
        }
        if (!hasArray(prevUnfifoCoil)) {
          const raw = getLatestNonEmptySqliteCol(db, 'unfifo_coil_data', 5);
          const p = parseJsonSafe(raw, []);
          if (hasArray(p)) prevUnfifoCoil = p;
        }
        if (!hasArray(prevUnfifoPipe)) {
          const raw = getLatestNonEmptySqliteCol(db, 'unfifo_pipe_data', 5);
          const p = parseJsonSafe(raw, []);
          if (hasArray(p)) prevUnfifoPipe = p;
        }
        if (!hasArray(prevDamagedPkg)) {
          const raw = getLatestNonEmptySqliteCol(db, 'damaged_packaging_data', 5);
          const p = parseJsonSafe(raw, []);
          if (hasArray(p)) prevDamagedPkg = p;
        }
        if (!hasArray(prevIncomingPkg)) {
          const raw = getLatestNonEmptySqliteCol(db, 'incoming_packaging_data', 5);
          const p = parseJsonSafe(raw, []);
          if (hasArray(p)) prevIncomingPkg = p;
        }
        if (!hasArray(prevNcProgress)) {
          const raw = getLatestNonEmptySqliteCol(db, 'nc_progress_data', 5);
          const p = parseJsonSafe(raw, []);
          if (hasArray(p)) prevNcProgress = p;
        }
        if (!hasArray(prevStoData)) {
          const raw = getLatestNonEmptySqliteCol(db, 'sto_data', 10);
          const p = parseJsonSafe(raw, []);
          if (hasArray(p)) prevStoData = p;
        }
        if (!hasArray(prevAuditSLocData)) {
          const raw = getLatestNonEmptySqliteCol(db, 'audit_sloc_data', 10);
          const p = parseJsonSafe(raw, []);
          if (hasArray(p)) prevAuditSLocData = p;
        }
        if (!hasObject(prevCustBreakdown)) {
          const raw = getLatestNonEmptySqliteCol(db, 'customer_breakdown', 5);
          const p = parseJsonSafe(raw, {});
          if (hasObject(p)) prevCustBreakdown = p;
        }

      } catch (err) {
        console.warn('Failed to read existing SQLite row for merge:', err);
      }
    }

    const isExplicitUpload = Array.isArray(uploadedCategories) && uploadedCategories.length > 0;
    const uploadHasPipe = isExplicitUpload ? uploadedCategories.includes('pipe') : hasRealPipe(pipeCapacities);
    const uploadHasCoil = isExplicitUpload ? uploadedCategories.includes('coil') : hasRealCoil(coilStripData);
    const uploadHasLoo = isExplicitUpload ? uploadedCategories.includes('loo') : (hasArray(looSTData) || hasArray(looLTData));
    const uploadHasDamagedPkg = isExplicitUpload ? uploadedCategories.includes('damaged_pkg') : hasArray(damagedPackagingData);
    const uploadHasIncomingPkg = isExplicitUpload ? uploadedCategories.includes('incoming_pkg') : hasArray(incomingPackagingData);
    const uploadHasProgressNC = isExplicitUpload ? uploadedCategories.includes('progress_nc') : hasArray(ncProgressData);
    const uploadHasSTO = isExplicitUpload ? (uploadedCategories.includes('sto') && hasArray(stoData)) : hasArray(stoData);
    const uploadHasAuditSLoc = isExplicitUpload ? (uploadedCategories.includes('audit_sloc') && hasArray(auditSLocData)) : hasArray(auditSLocData);

    // Fallback baca data referensi dari Supabase hanya untuk modul yang benar-benar diperlukan
    if (isSupabaseConfigured && supabase) {
      try {
        if (isExplicitUpload) {
          // Upload eksplisit (Pipa/Coil/LOO/Packaging): HANYA butuh prevLoo untuk mergeLooAndPipeStock jika Pipa atau LOO diunggah.
          // Menghindari unduh ulang 13 tabel + 10 baris SELECT * warehouse_snapshots (puluhan MB) di setiap upload!
          const needsLooMergeRef = (uploadHasPipe || uploadHasLoo) && (!hasArray(prevLooST) || !hasArray(prevLooLT));
          if (needsLooMergeRef) {
            const looRef = await fetchLatestLooItemsFromSupabase(supabase, dateKey);
            if (!hasArray(prevLooST) && looRef.looSTData.length > 0) prevLooST = looRef.looSTData;
            if (!hasArray(prevLooLT) && looRef.looLTData.length > 0) prevLooLT = looRef.looLTData;

            if (!hasArray(prevLooST) || !hasArray(prevLooLT)) {
              const { data: legLoo } = await supabase
                .from('warehouse_snapshots')
                .select('loo_st_data, loo_lt_data')
                .like('snapshot_key', 'snap_%')
                .order('snapshot_key', { ascending: false })
                .limit(2);
              for (const sRow of legLoo || []) {
                if (!hasArray(prevLooST)) {
                  const p = parseJsonSafe(sRow.loo_st_data, []);
                  if (hasArray(p)) prevLooST = p;
                }
                if (!hasArray(prevLooLT)) {
                  const p = parseJsonSafe(sRow.loo_lt_data, []);
                  if (hasArray(p)) prevLooLT = p;
                }
              }
            }
          }
        } else {
          // Non-explicit save (manual save snapshot): ambil hanya modul inti tanpa mengunduh STO / NC Progress yang besar
          const needsCloudFallback =
            !hasRealPipe(prevPipe) ||
            !hasArray(prevFastSlow) ||
            !hasRealCoil(prevCoil) ||
            !hasArray(prevNcWh) ||
            !hasArray(prevNcItems) ||
            !hasArray(prevLooST) ||
            !hasArray(prevLooLT) ||
            !hasArray(prevUnfifo) ||
            !hasArray(prevUnfifoCoil) ||
            !hasArray(prevUnfifoPipe) ||
            !hasArray(prevDamagedPkg) ||
            !hasObject(prevCustBreakdown);

          if (needsCloudFallback) {
            let cloudRef: any = null;
            try {
              cloudRef = await getNormalizedSnapshotFromSupabase(supabase, dateKey, {
                includeNcProgress: false,
                includeSto: false,
              });
              if (!cloudRef) {
                cloudRef = await getNormalizedSnapshotFromSupabase(supabase, 'latest', {
                  includeNcProgress: false,
                  includeSto: false,
                });
              }
            } catch {
              // Fallback legacy table
            }

            if (cloudRef) {
              if (!hasRealPipe(prevPipe)) prevPipe = cloudRef.pipeCapacities || [];
              if (!hasArray(prevFastSlow)) prevFastSlow = cloudRef.fastSlowData || [];
              if (!hasRealCoil(prevCoil)) prevCoil = cloudRef.coilStripData || [];
              if (!hasArray(prevNcWh)) prevNcWh = cloudRef.ncWarehouseData || [];
              if (!hasArray(prevNcItems)) prevNcItems = cloudRef.ncItems || [];
              if (!hasArray(prevLooST)) prevLooST = cloudRef.looSTData || [];
              if (!hasArray(prevLooLT)) prevLooLT = cloudRef.looLTData || [];
              if (!hasArray(prevUnfifo)) prevUnfifo = cloudRef.unfifoData || [];
              if (!hasArray(prevUnfifoCoil)) prevUnfifoCoil = cloudRef.unfifoCoilData || [];
              if (!hasArray(prevUnfifoPipe)) prevUnfifoPipe = cloudRef.unfifoPipeData || [];
              if (!hasArray(prevDamagedPkg)) prevDamagedPkg = cloudRef.damagedPackagingData || [];
              if (!hasObject(prevCustBreakdown)) prevCustBreakdown = cloudRef.customerBreakdown || {};
            }

            const stillMissing =
              !hasRealPipe(prevPipe) ||
              !hasArray(prevFastSlow) ||
              !hasRealCoil(prevCoil) ||
              !hasArray(prevLooST) ||
              !hasArray(prevLooLT);

            if (stillMissing) {
              const { data: legacyRows } = await supabase
                .from('warehouse_snapshots')
                .select('pipe_capacities, fast_slow_data, coil_strip_data, nc_warehouse_data, nc_items, loo_st_data, loo_lt_data, unfifo_data, unfifo_coil_data, unfifo_pipe_data, damaged_packaging_data, customer_breakdown')
                .like('snapshot_key', 'snap_%')
                .order('snapshot_key', { ascending: false })
                .limit(2);

              for (const sRow of legacyRows || []) {
                if (!hasRealPipe(prevPipe)) {
                  const p = parseJsonSafe(sRow.pipe_capacities, []);
                  if (hasRealPipe(p)) prevPipe = p;
                }
                if (!hasArray(prevFastSlow)) {
                  const p = parseJsonSafe(sRow.fast_slow_data, []);
                  if (hasArray(p)) prevFastSlow = p;
                }
                if (!hasRealCoil(prevCoil)) {
                  const p = parseJsonSafe(sRow.coil_strip_data, []);
                  if (hasRealCoil(p)) prevCoil = p;
                }
                if (!hasArray(prevNcWh)) {
                  const p = parseJsonSafe(sRow.nc_warehouse_data, []);
                  if (hasArray(p)) prevNcWh = p;
                }
                if (!hasArray(prevNcItems)) {
                  const p = parseJsonSafe(sRow.nc_items, []);
                  if (hasArray(p)) prevNcItems = p;
                }
                if (!hasArray(prevLooST)) {
                  const p = parseJsonSafe(sRow.loo_st_data, []);
                  if (hasArray(p)) prevLooST = p;
                }
                if (!hasArray(prevLooLT)) {
                  const p = parseJsonSafe(sRow.loo_lt_data, []);
                  if (hasArray(p)) prevLooLT = p;
                }
                if (!hasArray(prevUnfifo)) {
                  const p = parseJsonSafe(sRow.unfifo_data, []);
                  if (hasArray(p)) prevUnfifo = p;
                }
                if (!hasArray(prevUnfifoCoil)) {
                  const p = parseJsonSafe(sRow.unfifo_coil_data, []);
                  if (hasArray(p)) prevUnfifoCoil = p;
                }
                if (!hasArray(prevUnfifoPipe)) {
                  const p = parseJsonSafe(sRow.unfifo_pipe_data, []);
                  if (hasArray(p)) prevUnfifoPipe = p;
                }
                if (!hasArray(prevDamagedPkg)) {
                  const p = parseJsonSafe(sRow.damaged_packaging_data, []);
                  if (hasArray(p)) prevDamagedPkg = p;
                }
                if (!hasObject(prevCustBreakdown)) {
                  const p = parseJsonSafe(sRow.customer_breakdown, {});
                  if (hasObject(p)) prevCustBreakdown = p;
                }
              }
            }
          }
        }
      } catch (cloudMergeErr) {
        console.warn('Failed to query Supabase for merge fallback:', cloudMergeErr);
      }
    }

    const finalPipe = uploadHasPipe && hasRealPipe(pipeCapacities) ? pipeCapacities : (hasRealPipe(prevPipe) ? prevPipe : (pipeCapacities || []));
    const finalFastSlow = uploadHasPipe && hasArray(fastSlowData) ? fastSlowData : prevFastSlow;
    const finalCoil = uploadHasCoil && (hasRealCoil(coilStripData) || (coilStripData && coilStripData.length > 0))
      ? coilStripData
      : (hasRealCoil(prevCoil) ? prevCoil : (coilStripData || []));
    const finalNcWh = uploadHasPipe && hasArray(ncWarehouseData) ? ncWarehouseData : (hasArray(prevNcWh) ? prevNcWh : (ncWarehouseData || []));
    const finalNcItems = uploadHasPipe && hasArray(ncItems) ? ncItems : prevNcItems;
    const cleanPrevLooST = sanitizeMaterialCodeItems(prevLooST);
    const cleanPrevLooLT = sanitizeMaterialCodeItems(prevLooLT);
    const mergedLoo = mergeLooAndPipeStock({
      prevST: cleanPrevLooST,
      prevLT: cleanPrevLooLT,
      nextST: sanitizeMaterialCodeItems(Array.isArray(looSTData) ? looSTData : []),
      nextLT: sanitizeMaterialCodeItems(Array.isArray(looLTData) ? looLTData : []),
      hasPipe: uploadHasPipe,
      hasLoo: uploadHasLoo,
    });
    const finalLooST = mergedLoo.looSTData;
    const finalLooLT = mergedLoo.looLTData;
    const finalUnfifo = sanitizeMaterialCodeItems((uploadHasPipe || uploadHasCoil) && hasArray(unfifoData) ? unfifoData : prevUnfifo);
    const finalUnfifoCoil = uploadHasCoil ? (unfifoCoilData || []) : (hasArray(prevUnfifoCoil) ? prevUnfifoCoil : (unfifoCoilData || []));
    const finalUnfifoPipe = uploadHasPipe && hasArray(unfifoPipeData) ? unfifoPipeData : prevUnfifoPipe;
    const finalDamagedPkg = uploadHasDamagedPkg && hasArray(damagedPackagingData) ? damagedPackagingData : prevDamagedPkg;
    const finalIncomingPkg = uploadHasIncomingPkg && hasArray(incomingPackagingData) ? incomingPackagingData : prevIncomingPkg;
    const finalNcProgress = uploadHasProgressNC && hasArray(ncProgressData) ? ncProgressData : prevNcProgress;
    const finalStoData = uploadHasSTO && hasArray(stoData) ? stoData : prevStoData;
    const finalAuditSLocData = uploadHasAuditSLoc && hasArray(auditSLocData) ? auditSLocData : prevAuditSLocData;
    const finalCustBreakdown = uploadHasPipe && hasObject(customerBreakdown) ? customerBreakdown : prevCustBreakdown;

    let sqliteSaved = false;

    // 2. SIMPAN KE SQLITE
    if (db) {
      try {
        const upsertStmt = db.prepare(`
          INSERT INTO warehouse_snapshots (
            snapshot_key,
            last_updated,
            pipe_capacities,
            fast_slow_data,
            coil_strip_data,
            nc_warehouse_data,
            nc_items,
            loo_st_data,
            loo_lt_data,
            unfifo_data,
            unfifo_coil_data,
            unfifo_pipe_data,
            damaged_packaging_data,
            incoming_packaging_data,
            nc_progress_data,
            sto_data,
            audit_sloc_data,
            customer_breakdown
          ) VALUES (
            @snapshotKey,
            @lastUpdated,
            @pipeCapacities,
            @fastSlowData,
            @coilStripData,
            @ncWarehouseData,
            @ncItems,
            @looSTData,
            @looLTData,
            @unfifoData,
            @unfifoCoilData,
            @unfifoPipeData,
            @damagedPackagingData,
            @incomingPackagingData,
            @ncProgressData,
            @stoData,
            @auditSLocData,
            @customerBreakdown
          )
          ON CONFLICT(snapshot_key) DO UPDATE SET
            last_updated = excluded.last_updated,
            pipe_capacities = excluded.pipe_capacities,
            fast_slow_data = excluded.fast_slow_data,
            coil_strip_data = excluded.coil_strip_data,
            nc_warehouse_data = excluded.nc_warehouse_data,
            nc_items = excluded.nc_items,
            loo_st_data = excluded.loo_st_data,
            loo_lt_data = excluded.loo_lt_data,
            unfifo_data = excluded.unfifo_data,
            unfifo_coil_data = excluded.unfifo_coil_data,
            unfifo_pipe_data = excluded.unfifo_pipe_data,
            damaged_packaging_data = excluded.damaged_packaging_data,
            incoming_packaging_data = excluded.incoming_packaging_data,
            nc_progress_data = excluded.nc_progress_data,
            sto_data = excluded.sto_data,
            audit_sloc_data = excluded.audit_sloc_data,
            customer_breakdown = excluded.customer_breakdown,
            created_at = CURRENT_TIMESTAMP;
        `);

        upsertStmt.run({
          snapshotKey: dateKey,
          lastUpdated: nowStr,
          pipeCapacities: JSON.stringify(finalPipe),
          fastSlowData: JSON.stringify(finalFastSlow),
          coilStripData: JSON.stringify(finalCoil),
          ncWarehouseData: JSON.stringify(finalNcWh),
          ncItems: JSON.stringify(finalNcItems),
          looSTData: JSON.stringify(finalLooST),
          looLTData: JSON.stringify(finalLooLT),
          unfifoData: JSON.stringify(finalUnfifo),
          unfifoCoilData: JSON.stringify(finalUnfifoCoil),
          unfifoPipeData: JSON.stringify(finalUnfifoPipe),
          damagedPackagingData: JSON.stringify(finalDamagedPkg),
          incomingPackagingData: JSON.stringify(finalIncomingPkg),
          ncProgressData: JSON.stringify(finalNcProgress),
          stoData: JSON.stringify(finalStoData),
          auditSLocData: JSON.stringify(finalAuditSLocData),
          customerBreakdown: JSON.stringify(finalCustBreakdown),
        });
        sqliteSaved = true;

        // Simpan ke tabel-tabel SQLite ternormalisasi
        const normDb = getNormDb();
        if (normDb?.saveNormalizedSnapshot) {
          try {
            normDb.saveNormalizedSnapshot(db, {
              snapshotKey: dateKey,
              lastUpdated: nowStr,
              pipeCapacities: finalPipe,
              fastSlowData: finalFastSlow,
              coilStripData: finalCoil,
              ncWarehouseData: finalNcWh,
              ncItems: finalNcItems,
              looSTData: finalLooST,
              looLTData: finalLooLT,
              unfifoData: finalUnfifo,
              unfifoCoilData: finalUnfifoCoil,
              unfifoPipeData: finalUnfifoPipe,
              damagedPackagingData: finalDamagedPkg,
              ncProgressData: finalNcProgress,
              stoData: finalStoData,
              customerBreakdown: finalCustBreakdown,
            });
          } catch (normSaveErr) {
            console.warn('Normalized tables save warning:', normSaveErr);
          }
        }
      } catch (dbSaveErr) {
        console.error('SQLite Save Error:', dbSaveErr);
      }
    }

    // 3. SINKRONKAN KE SUPABASE (Primary ke tabel ternormalisasi, secondary legacy secara concurrent)
    let supabaseSaved = false;
    let normErrMsg: string | null = null;
    const isMissingTableErr = (err: unknown): boolean => {
      const code = String((err as any)?.code || '');
      const msg = String((err as any)?.message || err || '').toLowerCase();
      return (
        code === '42P01' ||
        (msg.includes('relation') && msg.includes('does not exist')) ||
        msg.includes('could not find the table')
      );
    };
    if (isSupabaseConfigured && supabase) {
      try {
        // Saat upload eksplisit, HANYA tulis tabel yang berubah agar tidak menghapus & menulis ulang tabel lain (seperti STO / LOO / NC)
        const writePipe = !isExplicitUpload || uploadHasPipe;
        const writeCoil = !isExplicitUpload || uploadHasCoil;
        const writeLoo = !isExplicitUpload || uploadHasPipe || uploadHasLoo;
        const writeUnfifo = !isExplicitUpload || uploadHasPipe || uploadHasCoil;
        const writeDamaged = !isExplicitUpload || uploadHasDamagedPkg;
        const writeIncoming = !isExplicitUpload || uploadHasIncomingPkg;

        const normPromise = saveNormalizedSnapshotToSupabase(supabase, {
          snapshotKey: dateKey,
          lastUpdated: nowStr,
          pipeCapacities: writePipe ? finalPipe : undefined,
          fastSlowData: writePipe ? finalFastSlow : undefined,
          coilStripData: writeCoil ? finalCoil : undefined,
          ncWarehouseData: writePipe ? finalNcWh : undefined,
          ncItems: writePipe ? finalNcItems : undefined,
          looSTData: writeLoo ? finalLooST : undefined,
          looLTData: writeLoo ? finalLooLT : undefined,
          unfifoData: writeUnfifo ? finalUnfifo : undefined,
          unfifoCoilData: writeCoil ? finalUnfifoCoil : undefined,
          unfifoPipeData: writePipe ? finalUnfifoPipe : undefined,
          damagedPackagingData: writeDamaged ? finalDamagedPkg : undefined,
          ncProgressData: uploadHasProgressNC ? finalNcProgress : undefined,
          stoData: uploadHasSTO ? finalStoData : undefined,
          customerBreakdown: writePipe ? finalCustBreakdown : undefined,
        });
        if (uploadHasProgressNC) {
          invalidateNcProgressSummaryCache();
        }

        // 3b. Simpan parsial ke legacy warehouse_snapshots (hanya kolom yang berubah agar tidak menimpa / menulis ulang payload besar)
        const legacyPayload: any = {
          snapshot_key: dateKey,
          last_updated: nowStr,
          ...(writePipe
            ? {
                pipe_capacities: finalPipe,
                fast_slow_data: finalFastSlow,
                nc_warehouse_data: finalNcWh,
                nc_items: finalNcItems,
                unfifo_pipe_data: finalUnfifoPipe,
                customer_breakdown: finalCustBreakdown,
              }
            : {}),
          ...(writeCoil
            ? {
                coil_strip_data: finalCoil,
                unfifo_coil_data: finalUnfifoCoil,
              }
            : {}),
          ...(writeLoo
            ? {
                loo_st_data: finalLooST,
                loo_lt_data: finalLooLT,
              }
            : {}),
          ...(writeUnfifo ? { unfifo_data: finalUnfifo } : {}),
          ...(writeDamaged ? { damaged_packaging_data: finalDamagedPkg } : {}),
          ...(writeIncoming ? { incoming_packaging_data: finalIncomingPkg } : {}),
          ...(uploadHasProgressNC ? { nc_progress_data: finalNcProgress } : {}),
        };

        // Hindari payload bloat Vercel (>4.5MB) pada legacy single column jika STO sangat besar
        if (uploadHasSTO && finalStoData && Array.isArray(finalStoData) && finalStoData.length < 5000) {
          legacyPayload.sto_data = finalStoData;
        }

        // Hindari payload bloat Vercel (>4.5MB) pada legacy single column jika Audit SLoc sangat besar
        if (uploadHasAuditSLoc && finalAuditSLocData && Array.isArray(finalAuditSLocData) && finalAuditSLocData.length < 5000) {
          legacyPayload.audit_sloc_data = finalAuditSLocData;
        }

        const legacyPromise = (async () => {
          let { error: supaErr } = await supabase
            .from('warehouse_snapshots')
            .upsert(legacyPayload, { onConflict: 'snapshot_key' });

          // Fallback jika kolom nc_progress_data, sto_data, atau audit_sloc_data belum ada di schema Supabase
          if (supaErr && (supaErr.message?.includes('nc_progress_data') || supaErr.message?.includes('sto_data') || supaErr.message?.includes('audit_sloc_data'))) {
            const fallbackPayload = { ...legacyPayload };
            delete fallbackPayload.nc_progress_data;
            delete fallbackPayload.sto_data;
            delete fallbackPayload.audit_sloc_data;
            const retry = await supabase
              .from('warehouse_snapshots')
              .upsert(fallbackPayload, { onConflict: 'snapshot_key' });
            supaErr = retry.error;
          }

          if (supaErr) {
            console.warn('Supabase legacy upsert warning:', supaErr);
            throw supaErr;
          }
          return true;
        })();

        const [normRes, legRes] = await Promise.allSettled([normPromise, legacyPromise]);
        if (normRes.status === 'fulfilled') {
          supabaseSaved = true;
        } else {
          const reason = normRes.reason;
          normErrMsg = (reason as any)?.message || String(reason);
          console.error('Supabase normalized sync error:', reason);
          if (isMissingTableErr(reason) && legRes.status === 'fulfilled') {
            supabaseSaved = true;
          } else {
            console.warn('Supabase sync warnings:', {
              norm: reason,
              legacy: legRes.status === 'rejected' ? legRes.reason : 'legacy ok only',
            });
          }
        }
      } catch (cloudErr) {
        normErrMsg = cloudErr instanceof Error ? cloudErr.message : String(cloudErr);
        console.warn('Supabase sync network error (data tetap aman di SQLite):', cloudErr);
      }
    }

    const partialLooSyncPayload =
      uploadHasPipe !== uploadHasLoo
        ? { looSTData: finalLooST, looLTData: finalLooLT }
        : {};

    if (uploadHasSTO && Array.isArray(finalStoData) && finalStoData.length > 0) {
      await upsertStoHistoryCacheEntry(
        db,
        isSupabaseConfigured ? supabase : null,
        calculateSTOPeriodSummary(finalStoData, dateKey, nowStr)
      );
    }

    if (!sqliteSaved && !supabaseSaved && isSupabaseConfigured) {
      return NextResponse.json(
        {
          success: false,
          error: normErrMsg
            ? `Gagal menyimpan ke tabel ternormalisasi Supabase: ${normErrMsg}`
            : 'Gagal menyimpan snapshot ke database Supabase.',
        },
        { status: 500 }
      );
    }

    if (sqliteSaved || supabaseSaved) {
      return NextResponse.json({
        success: true,
        message: 'Snapshot tersimpan dengan sukses',
        snapshotKey: dateKey,
        ...partialLooSyncPayload,
      });
    }

    return NextResponse.json({
      success: true,
      message: 'Saved in-memory only (Database unconfigured)',
      snapshotKey: dateKey,
      ...partialLooSyncPayload,
    });
  } catch (error: unknown) {
    console.error('Failed to save warehouse data:', error);
    return NextResponse.json(
      { success: false, error: `Gagal menyimpan data: ${error instanceof Error ? error.message : String(error)}` },
      { status: 500 }
    );
  }
}

export async function DELETE(request: Request) {
  const crossOrigin = rejectCrossOrigin(request);
  if (crossOrigin) return crossOrigin;

  const auth = await requirePermission(request, 'canManageUsers');
  if (!isAuthContext(auth)) return auth;

  try {
    const { searchParams } = new URL(request.url);
    const key = searchParams.get('key');
    const date = searchParams.get('date');

    let targetKey: string | null = null;
    if (key && key.trim() !== '') {
      targetKey = key.trim();
    } else if (date && date.trim() !== '') {
      const cleanDate = date.trim();
      targetKey = cleanDate.startsWith('snap_') ? cleanDate : `snap_${cleanDate}`;
    }

    const db = getLocalDb();

    // Resolusi key aktual jika targetKey adalah 'latest'
    if (targetKey === 'latest' || targetKey === 'snap_latest') {
      targetKey = null;
      if (db) {
        try {
          const row = db.prepare("SELECT snapshot_key FROM warehouse_snapshots WHERE snapshot_key LIKE 'snap_%' ORDER BY snapshot_key DESC LIMIT 1").get() as any;
          if (row?.snapshot_key) targetKey = row.snapshot_key;
        } catch {}
      }
      if (!targetKey && isSupabaseConfigured && supabase) {
        try {
          const { data: sRows } = await supabase.from('snapshots').select('snapshot_key').like('snapshot_key', 'snap_%').order('snapshot_key', { ascending: false }).limit(1);
          if (sRows && sRows.length > 0) {
            targetKey = sRows[0].snapshot_key;
          } else {
            const { data: wRows } = await supabase.from('warehouse_snapshots').select('snapshot_key').like('snapshot_key', 'snap_%').order('snapshot_key', { ascending: false }).limit(1);
            if (wRows && wRows.length > 0) targetKey = wRows[0].snapshot_key;
          }
        } catch {}
      }
    }

    if (targetKey) {
      const altKey = targetKey.startsWith('snap_') ? targetKey.replace('snap_', '') : `snap_${targetKey}`;
      const keys = [targetKey, altKey];

      // 1. Hapus snapshot spesifik dari SQLite
      if (db) {
        db.prepare('DELETE FROM warehouse_snapshots WHERE snapshot_key IN (?, ?)').run(targetKey, altKey);
        const normDb = getNormDb();
        if (normDb?.deleteNormalizedSnapshot) {
          try {
            normDb.deleteNormalizedSnapshot(db, targetKey);
          } catch (e) {
            console.warn('Failed to delete normalized snapshot:', e);
          }
        }
      }

      // 2. Hapus snapshot spesifik dari Supabase jika terkonfigurasi
      if (isSupabaseConfigured && supabase) {
        try {
          const { error: whErr } = await supabase.from('warehouse_snapshots').delete().in('snapshot_key', keys);
          if (whErr) console.warn('Supabase delete warehouse_snapshots error:', whErr);
        } catch (supErr) {
          console.warn('Supabase delete snapshot error:', supErr);
        }
        try {
          await deleteNormalizedSnapshotFromSupabase(supabase, keys);
        } catch (normErr) {
          console.warn('Supabase delete normalized snapshot error:', normErr);
        }
      }

      await invalidateStoHistoryCache(db, isSupabaseConfigured ? supabase : null, keys);
      invalidateNcProgressSummaryCache();

      return NextResponse.json({
        success: true,
        message: `Arsip data tanggal ${targetKey.replace('snap_', '')} berhasil dihapus.`,
        deletedKey: targetKey
      });
    }

    // Jika tanpa parameter key/date: Wajibkan konfirmasi eksplisit & hanya boleh dilakukan oleh Administrator
    const confirm = searchParams.get('confirm');
    if (confirm !== 'PERMANENT_WIPE_ALL_SNAPSHOTS') {
      return NextResponse.json(
        {
          success: false,
          error: 'Parameter "key" atau "date" wajib disertakan. Untuk reset total seluruh data gudang, sertakan konfirmasi confirm=PERMANENT_WIPE_ALL_SNAPSHOTS.',
        },
        { status: 400 }
      );
    }

    if (auth.user.role !== 'admin') {
      return NextResponse.json(
        { success: false, error: 'Akses ditolak: Hanya Administrator utama yang berhak melakukan reset total seluruh snapshot gudang.' },
        { status: 403 }
      );
    }

    if (db) {
      db.prepare('DELETE FROM warehouse_snapshots').run();
      const normDb = getNormDb();
      if (normDb?.deleteAllNormalizedSnapshots) {
        try {
          normDb.deleteAllNormalizedSnapshots(db);
        } catch (e) {
          console.warn('Failed to reset normalized snapshots:', e);
        }
      }
    }

    if (isSupabaseConfigured && supabase) {
      try {
        const { error: whResetErr } = await supabase.from('warehouse_snapshots').delete().like('snapshot_key', '%');
        if (whResetErr) console.warn('Supabase reset warehouse_snapshots error:', whResetErr);
      } catch (supErr) {
        console.warn('Supabase reset warehouse_snapshots error:', supErr);
      }
      try {
        await deleteAllNormalizedSnapshotsFromSupabase(supabase);
      } catch (normErr) {
        console.warn('Supabase reset normalized error:', normErr);
      }
    }

    await invalidateStoHistoryCache(db, isSupabaseConfigured ? supabase : null);
    invalidateNcProgressSummaryCache();

    return NextResponse.json({ success: true, message: 'Semua snapshot data berhasil di-reset.' });
  } catch (error: unknown) {
    console.error('Failed to reset warehouse snapshots:', error);
    return NextResponse.json(
      { success: false, error: 'Gagal mereset data snapshot' },
      { status: 500 }
    );
  }
}
