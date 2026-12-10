import { NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';
import {
  AuthContext,
  isAuthContext,
  rejectCrossOrigin,
  requireAuth,
} from '@/lib/auth-server';
import { resolveBackupPermissions } from '@/types/auth';
import { isSupabaseConfigured, supabase } from '@/lib/supabase';
import {
  deleteNormalizedSnapshotsByMonthFromSupabase,
  getRawNormalizedSnapshotPartFromSupabase,
  saveNormalizedNcProgressChunkToSupabase,
  saveNormalizedSnapshotToSupabase,
} from '@/lib/supabaseNormalized';
import { extractMonthFromDateStr } from '@/lib/monthlyBackupExport';

export const dynamic = 'force-dynamic';
export const revalidate = 0;
export const maxDuration = 60;

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const SNAPSHOT_KEY_RE = /^snap_\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const DATA_DIR = path.join(process.cwd(), 'data');
const PRODUCTIVITY_JSON_PATH = path.join(DATA_DIR, 'mb51_productivity.json');
const INCOMING_PKG_JSON_PATH = path.join(DATA_DIR, 'incoming_packaging.json');
const SNAPSHOT_KEY_AUDIT_PKG = 'audit_incoming_packaging';

const INDO_MONTHS = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
];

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

function formatMonthLabel(ym: string): string {
  const [y, m] = ym.split('-');
  const idx = parseInt(m, 10) - 1;
  return `${INDO_MONTHS[idx] || m} ${y}`;
}

function parseJsonSafe<T>(val: unknown, fallback: T): T {
  if (typeof val === 'string') {
    try {
      return JSON.parse(val) as T;
    } catch {
      return fallback;
    }
  }
  return (val as T) ?? fallback;
}

function snapKeyToMonth(snapshotKey: string): string | null {
  return extractMonthFromDateStr(snapshotKey);
}

async function loadProductivityDataset(db: any) {
  if (!db && isSupabaseConfigured && supabase) {
    try {
      const { data } = await supabase
        .from('productivity_data')
        .select('dataset')
        .eq('data_key', 'current')
        .maybeSingle();
      if (data?.dataset) {
        return parseJsonSafe<any>(data.dataset, null);
      }
    } catch {}
  }
  if (db) {
    try {
      const row = db
        .prepare("SELECT dataset FROM productivity_data WHERE data_key = 'current' LIMIT 1")
        .get() as any;
      if (row?.dataset) {
        return parseJsonSafe<any>(row.dataset, null);
      }
    } catch {}
  }
  try {
    if (fs.existsSync(PRODUCTIVITY_JSON_PATH)) {
      return JSON.parse(fs.readFileSync(PRODUCTIVITY_JSON_PATH, 'utf-8'));
    }
  } catch {}
  return null;
}

function mapSqliteIncomingRow(r: any) {
  return {
    id: r.id,
    tglIncoming: r.tgl_incoming,
    customer: r.customer,
    type: r.type,
    stockAktualInternal: r.stock_aktual_internal || 0,
    outQty: r.out_qty || 0,
    inQty: r.in_qty || 0,
    stockSaatIni: r.stock_saat_ini || 0,
    detailNG: {
      slot: r.slot ?? '-',
      kaki: r.kaki ?? '-',
      dinding: r.dinding ?? '-',
      rangka: r.rangka ?? '-',
    },
    keterangan: r.keterangan || '',
  };
}

async function loadIncomingPackagingItems(db: any): Promise<any[]> {
  if (!db && isSupabaseConfigured && supabase) {
    try {
      const { data } = await supabase
        .from('warehouse_snapshots')
        .select('incoming_packaging_data')
        .eq('snapshot_key', SNAPSHOT_KEY_AUDIT_PKG)
        .maybeSingle();
      if (data?.incoming_packaging_data) {
        const arr = parseJsonSafe<any[]>(data.incoming_packaging_data, []);
        if (Array.isArray(arr)) return arr;
      }
    } catch {}
  }
  if (db) {
    try {
      const rows = db.prepare('SELECT * FROM incoming_packaging ORDER BY created_at DESC').all() as any[];
      if (Array.isArray(rows) && rows.length > 0) {
        return rows.map(mapSqliteIncomingRow);
      }
    } catch {}
  }
  try {
    if (fs.existsSync(INCOMING_PKG_JSON_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(INCOMING_PKG_JSON_PATH, 'utf-8'));
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {}
  return [];
}

function filterProductivityByMonth(dataset: any, month: string) {
  const prefix = `${month}-`;
  const records = Array.isArray(dataset?.records)
    ? dataset.records.filter((r: any) => String(r.tanggal || '').startsWith(prefix))
    : [];
  const hourly = Array.isArray(dataset?.hourlyRecords)
    ? dataset.hourlyRecords.filter(
        (h: any) => h.dateMode === 'tanggal_kerja' && String(h.tanggal || '').startsWith(prefix)
      )
    : [];
  return { records, hourly };
}

function hasBackupViewPermission(auth: AuthContext): boolean {
  return resolveBackupPermissions(auth.user.role, auth.permissions).viewBackupArchive;
}

function hasBackupManagePermission(auth: AuthContext): boolean {
  return resolveBackupPermissions(auth.user.role, auth.permissions).canManageBackup;
}

export async function GET(request: Request) {
  const auth = await requireAuth(request);
  if (!isAuthContext(auth)) return auth;
  if (!hasBackupViewPermission(auth)) {
    return NextResponse.json(
      { success: false, error: 'Akses ditolak: Anda tidak memiliki izin untuk melihat/mengunduh Backup & Arsip Data.' },
      { status: 403 }
    );
  }

  try {
    const { searchParams } = new URL(request.url);
    const monthParam = searchParams.get('month')?.trim() || '';
    const partParam = searchParams.get('part')?.trim() || '';
    const snapshotKeyParam = searchParams.get('snapshotKey')?.trim() || '';
    const pageParam = Math.max(0, parseInt(searchParams.get('page') || '0', 10) || 0);

    const db = getLocalDb();
    const useSupabase = !db && isSupabaseConfigured && Boolean(supabase);
    const storageSource: 'supabase' | 'sqlite' = useSupabase ? 'supabase' : 'sqlite';

    // Mode 1: List summary semua bulan yang memiliki data
    if (!monthParam) {
      const [prodDataset, incomingItems] = await Promise.all([
        loadProductivityDataset(db),
        loadIncomingPackagingItems(db),
      ]);

      const monthMap = new Map<
        string,
        {
          snapshotKeys: Set<string>;
          ncProgressRows: number;
          looRows: number;
          snapshotBytes: number;
          prodRecords: any[];
          prodHourly: any[];
          prodDays: Set<string>;
          incomingCount: number;
          incomingBytes: number;
        }
      >();

      const ensureMonth = (ym: string) => {
        if (!monthMap.has(ym)) {
          monthMap.set(ym, {
            snapshotKeys: new Set<string>(),
            ncProgressRows: 0,
            looRows: 0,
            snapshotBytes: 0,
            prodRecords: [],
            prodHourly: [],
            prodDays: new Set<string>(),
            incomingCount: 0,
            incomingBytes: 0,
          });
        }
        return monthMap.get(ym)!;
      };

      if (db) {
        try {
          const rows = db
            .prepare(
              `SELECT snapshot_key,
                      nc_progress_data,
                      loo_st_data,
                      loo_lt_data,
                      COALESCE(length(pipe_capacities),0) +
                      COALESCE(length(fast_slow_data),0) +
                      COALESCE(length(coil_strip_data),0) +
                      COALESCE(length(nc_warehouse_data),0) +
                      COALESCE(length(nc_items),0) +
                      COALESCE(length(loo_st_data),0) +
                      COALESCE(length(loo_lt_data),0) +
                      COALESCE(length(unfifo_data),0) +
                      COALESCE(length(unfifo_coil_data),0) +
                      COALESCE(length(unfifo_pipe_data),0) +
                      COALESCE(length(damaged_packaging_data),0) +
                      COALESCE(length(nc_progress_data),0) +
                      COALESCE(length(sto_data),0) +
                      COALESCE(length(audit_sloc_data),0) +
                      COALESCE(length(customer_breakdown),0) AS total_bytes
               FROM warehouse_snapshots
               WHERE snapshot_key LIKE 'snap_%' OR snapshot_key GLOB '[0-9][0-9][0-9][0-9]-*'
               ORDER BY snapshot_key ASC`
            )
            .all() as any[];

          for (const r of rows) {
            const ym = snapKeyToMonth(r.snapshot_key);
            if (!ym) continue;
            const entry = ensureMonth(ym);
            entry.snapshotKeys.add(r.snapshot_key);
            const ncArr = parseJsonSafe<any[]>(r.nc_progress_data, []);
            const stArr = parseJsonSafe<any[]>(r.loo_st_data, []);
            const ltArr = parseJsonSafe<any[]>(r.loo_lt_data, []);
            entry.ncProgressRows += Array.isArray(ncArr) ? ncArr.length : 0;
            entry.looRows +=
              (Array.isArray(stArr) ? stArr.length : 0) +
              (Array.isArray(ltArr) ? ltArr.length : 0);
            entry.snapshotBytes += Number(r.total_bytes) || 0;
          }
        } catch (e) {
          console.warn('SQLite monthly backup list warning:', e);
        }
      } else if (useSupabase && supabase) {
        const [{ data: normList }, { data: legList }] = await Promise.all([
          supabase.from('snapshots').select('snapshot_key').like('snapshot_key', 'snap_%'),
          supabase.from('warehouse_snapshots').select('snapshot_key').like('snapshot_key', 'snap_%'),
        ]);
        for (const r of [...(normList || []), ...(legList || [])]) {
          const ym = snapKeyToMonth(r.snapshot_key);
          if (!ym) continue;
          ensureMonth(ym).snapshotKeys.add(r.snapshot_key);
        }
      }

      if (prodDataset && Array.isArray(prodDataset.records)) {
        for (const rec of prodDataset.records) {
          const ym = extractMonthFromDateStr(rec.tanggal);
          if (!ym) continue;
          const entry = ensureMonth(ym);
          entry.prodRecords.push(rec);
          if (rec.tanggal) entry.prodDays.add(rec.tanggal);
        }
      }
      if (prodDataset && Array.isArray(prodDataset.hourlyRecords)) {
        for (const hr of prodDataset.hourlyRecords) {
          if (hr.dateMode !== 'tanggal_kerja') continue;
          const ym = extractMonthFromDateStr(hr.tanggal);
          if (!ym) continue;
          ensureMonth(ym).prodHourly.push(hr);
        }
      }

      for (const ip of incomingItems) {
        const ym = extractMonthFromDateStr(ip.tglIncoming);
        if (!ym) continue;
        const entry = ensureMonth(ym);
        entry.incomingCount += 1;
        entry.incomingBytes += Buffer.byteLength(JSON.stringify(ip), 'utf8');
      }

      if (useSupabase && supabase) {
        await Promise.all(
          Array.from(monthMap.entries()).map(async ([, entry]) => {
            const keys = Array.from(entry.snapshotKeys);
            if (keys.length === 0) return;
            const [{ count: ncCnt }, { count: looCnt }] = await Promise.all([
              supabase!.from('nc_progress').select('id', { count: 'exact', head: true }).in('snapshot_key', keys),
              supabase!.from('loo_items').select('id', { count: 'exact', head: true }).in('snapshot_key', keys),
            ]);
            entry.ncProgressRows = ncCnt || 0;
            entry.looRows = looCnt || 0;
            entry.snapshotBytes =
              entry.looRows * 550 + entry.ncProgressRows * 760 + keys.length * 150_000;
          })
        );
      }

      const months = Array.from(monthMap.entries())
        .sort(([a], [b]) => b.localeCompare(a))
        .map(([ym, e]) => {
          const sortedKeys = Array.from(e.snapshotKeys).sort();
          const dates = sortedKeys.map((k) => k.replace(/^snap_/, '')).sort();
          const prodBytes =
            e.prodRecords.length + e.prodHourly.length > 0
              ? Buffer.byteLength(JSON.stringify({ r: e.prodRecords, h: e.prodHourly }), 'utf8')
              : 0;
          return {
            month: ym,
            label: formatMonthLabel(ym),
            snapshotKeys: sortedKeys,
            snapshotCount: sortedKeys.length,
            dateRange: dates.length > 0 ? { start: dates[0], end: dates[dates.length - 1] } : null,
            productivityDays: e.prodDays.size,
            productivityRecords: e.prodRecords.length,
            productivityHourly: e.prodHourly.length,
            incomingPkgCount: e.incomingCount,
            ncProgressRows: e.ncProgressRows,
            looRows: e.looRows,
            estimatedBytes: e.snapshotBytes + prodBytes + e.incomingBytes,
          };
        });

      return NextResponse.json({
        success: true,
        storageSource,
        months,
      });
    }

    // Validasi parameter bulan untuk mode detail
    if (!MONTH_RE.test(monthParam)) {
      return NextResponse.json(
        { success: false, error: 'Parameter month tidak valid (gunakan format YYYY-MM).' },
        { status: 400 }
      );
    }

    // Mode 2: Metadata bulan + data MB51 & Incoming Packaging terfilter + manifest snapshot
    if (partParam === 'meta' || !partParam) {
      const [prodDataset, incomingItems] = await Promise.all([
        loadProductivityDataset(db),
        loadIncomingPackagingItems(db),
      ]);

      const { records: productivityRecords, hourly: productivityHourly } =
        filterProductivityByMonth(prodDataset, monthParam);
      const incomingPackaging = incomingItems.filter(
        (ip) => extractMonthFromDateStr(ip.tglIncoming) === monthParam
      );

      const snapshots: Array<{
        snapshotKey: string;
        date: string;
        lastUpdated: string;
        hasNcProgress: boolean;
        hasSto: boolean;
        hasAuditSLoc: boolean;
      }> = [];

      if (db) {
        const rows = db
          .prepare(
            `SELECT snapshot_key, last_updated,
                    length(COALESCE(nc_progress_data, '[]')) AS nc_len,
                    length(COALESCE(sto_data, '[]')) AS sto_len,
                    length(COALESCE(audit_sloc_data, '[]')) AS asloc_len
             FROM warehouse_snapshots
             WHERE snapshot_key LIKE ? OR snapshot_key LIKE ?
             ORDER BY snapshot_key ASC`
          )
          .all(`snap_${monthParam}-%`, `${monthParam}-%`) as any[];

        for (const r of rows) {
          snapshots.push({
            snapshotKey: r.snapshot_key,
            date: String(r.snapshot_key).replace(/^snap_/, ''),
            lastUpdated: r.last_updated || '',
            hasNcProgress: (Number(r.nc_len) || 0) > 5,
            hasSto: (Number(r.sto_len) || 0) > 5,
            hasAuditSLoc: (Number(r.asloc_len) || 0) > 5,
          });
        }
      } else if (useSupabase && supabase) {
        const orFilter = `snapshot_key.like.snap_${monthParam}-%,snapshot_key.like.${monthParam}-%`;
        const [{ data: normRows }, { data: legRows }] = await Promise.all([
          supabase.from('snapshots').select('snapshot_key, last_updated').or(orFilter),
          supabase.from('warehouse_snapshots').select('snapshot_key, last_updated').or(orFilter),
        ]);

        const byKey = new Map<string, string>();
        for (const r of [...(legRows || []), ...(normRows || [])]) {
          if (r.snapshot_key) {
            byKey.set(r.snapshot_key, r.last_updated || byKey.get(r.snapshot_key) || '');
          }
        }

        const keys = Array.from(byKey.keys()).sort();
        const resolved = await Promise.all(
          keys.map(async (k) => {
            const [{ count: ncCnt }, { count: stoCnt }, { data: legFlags }] = await Promise.all([
              supabase!.from('nc_progress').select('id', { count: 'exact', head: true }).eq('snapshot_key', k),
              supabase!.from('stock_opname').select('id', { count: 'exact', head: true }).eq('snapshot_key', k),
              supabase!
                .from('warehouse_snapshots')
                .select('snapshot_key')
                .eq('snapshot_key', k)
                .or('nc_progress_data.not.is.null,sto_data.not.is.null,audit_sloc_data.not.is.null')
                .maybeSingle(),
            ]);
            const hasLegHeavy = Boolean(legFlags);
            return {
              snapshotKey: k,
              date: k.replace(/^snap_/, ''),
              lastUpdated: byKey.get(k) || '',
              hasNcProgress: (ncCnt || 0) > 0 || hasLegHeavy,
              hasSto: (stoCnt || 0) > 0 || hasLegHeavy,
              hasAuditSLoc: hasLegHeavy,
            };
          })
        );
        snapshots.push(...resolved);
      }

      return NextResponse.json({
        success: true,
        month: monthParam,
        label: formatMonthLabel(monthParam),
        snapshots,
        productivityRecords,
        productivityHourly,
        incomingPackaging,
      });
    }

    // Mode 3: Bagian snapshot spesifik (core | nc_progress | sto | audit_sloc)
    if (!['core', 'nc_progress', 'sto', 'audit_sloc'].includes(partParam)) {
      return NextResponse.json(
        { success: false, error: 'Parameter part tidak valid (core | nc_progress | sto | audit_sloc | meta).' },
        { status: 400 }
      );
    }

    if (!snapshotKeyParam || snapKeyToMonth(snapshotKeyParam) !== monthParam) {
      return NextResponse.json(
        { success: false, error: `snapshotKey tidak sesuai dengan bulan ${monthParam}.` },
        { status: 400 }
      );
    }

    if (db) {
      const row = db
        .prepare('SELECT * FROM warehouse_snapshots WHERE snapshot_key = ? LIMIT 1')
        .get(snapshotKeyParam) as any;

      if (!row) {
        return NextResponse.json({
          success: true,
          snapshotKey: snapshotKeyParam,
          part: partParam,
          data: partParam === 'core' ? {} : { items: [], hasMore: false },
        });
      }

      if (partParam === 'core') {
        return NextResponse.json({
          success: true,
          snapshotKey: snapshotKeyParam,
          part: 'core',
          data: {
            pipeCapacities: parseJsonSafe(row.pipe_capacities, []),
            fastSlowData: parseJsonSafe(row.fast_slow_data, []),
            coilStripData: parseJsonSafe(row.coil_strip_data, []),
            ncWarehouseData: parseJsonSafe(row.nc_warehouse_data, []),
            ncItems: parseJsonSafe(row.nc_items, []),
            looSTData: parseJsonSafe(row.loo_st_data, []),
            looLTData: parseJsonSafe(row.loo_lt_data, []),
            unfifoData: parseJsonSafe(row.unfifo_data, []),
            unfifoCoilData: parseJsonSafe(row.unfifo_coil_data, []),
            unfifoPipeData: parseJsonSafe(row.unfifo_pipe_data, []),
            damagedPackagingData: parseJsonSafe(row.damaged_packaging_data, []),
            customerBreakdown: parseJsonSafe(row.customer_breakdown, {}),
          },
        });
      }

      if (partParam === 'nc_progress') {
        const all = parseJsonSafe<any[]>(row.nc_progress_data, []);
        const start = pageParam * 2000;
        const items = Array.isArray(all) ? all.slice(start, start + 2000) : [];
        return NextResponse.json({
          success: true,
          snapshotKey: snapshotKeyParam,
          part: 'nc_progress',
          data: {
            items,
            hasMore: Array.isArray(all) && all.length > start + 2000,
          },
        });
      }

      if (partParam === 'sto') {
        return NextResponse.json({
          success: true,
          snapshotKey: snapshotKeyParam,
          part: 'sto',
          data: { items: parseJsonSafe<any[]>(row.sto_data, []) },
        });
      }

      return NextResponse.json({
        success: true,
        snapshotKey: snapshotKeyParam,
        part: 'audit_sloc',
        data: { items: parseJsonSafe<any[]>(row.audit_sloc_data, []) },
      });
    }

    if (useSupabase && supabase) {
      const partData = await getRawNormalizedSnapshotPartFromSupabase(
        supabase,
        snapshotKeyParam,
        partParam as 'core' | 'nc_progress' | 'sto' | 'audit_sloc',
        pageParam
      );
      return NextResponse.json({
        success: true,
        snapshotKey: snapshotKeyParam,
        part: partParam,
        data: partData,
      });
    }

    return NextResponse.json({
      success: true,
      snapshotKey: snapshotKeyParam,
      part: partParam,
      data: partParam === 'core' ? {} : { items: [], hasMore: false },
    });
  } catch (err: unknown) {
    console.error('Error in GET /api/backup:', err);
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Gagal memuat data backup bulanan.' },
      { status: 500 }
    );
  }
}

export async function DELETE(request: Request) {
  const crossOrigin = rejectCrossOrigin(request);
  if (crossOrigin) return crossOrigin;

  const auth = await requireAuth(request);
  if (!isAuthContext(auth)) return auth;
  if (!hasBackupManagePermission(auth)) {
    return NextResponse.json(
      { success: false, error: 'Akses ditolak: Anda tidak memiliki izin untuk menghapus data bulanan.' },
      { status: 403 }
    );
  }

  try {
    const { searchParams } = new URL(request.url);
    const month = searchParams.get('month')?.trim() || '';
    const confirm = searchParams.get('confirm')?.trim() || '';
    const scopesParam = searchParams.get('scopes')?.trim() || 'snapshots,productivity,incoming_pkg';

    if (!MONTH_RE.test(month)) {
      return NextResponse.json(
        { success: false, error: 'Parameter month tidak valid (gunakan format YYYY-MM).' },
        { status: 400 }
      );
    }

    if (confirm !== `HAPUS_${month}`) {
      return NextResponse.json(
        {
          success: false,
          error: `Konfirmasi tidak sesuai. Wajib menyertakan confirm=HAPUS_${month}.`,
        },
        { status: 400 }
      );
    }

    const scopes = new Set(
      scopesParam
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    );

    const db = getLocalDb();
    let deletedKeys: string[] = [];
    let snapshotsCount = 0;
    let productivityRecordsRemoved = 0;
    let productivityHourlyRemoved = 0;
    let incomingPkgRemoved = 0;

    // 1. Hapus Warehouse Snapshots (SQLite + Supabase) untuk bulan terkait
    if (scopes.has('snapshots')) {
      if (db) {
        const rows = db
          .prepare(
            'SELECT snapshot_key FROM warehouse_snapshots WHERE snapshot_key LIKE ? OR snapshot_key LIKE ?'
          )
          .all(`snap_${month}-%`, `${month}-%`) as Array<{ snapshot_key: string }>;
        deletedKeys = rows.map((r) => r.snapshot_key);
        snapshotsCount = deletedKeys.length;
        db.prepare(
          'DELETE FROM warehouse_snapshots WHERE snapshot_key LIKE ? OR snapshot_key LIKE ?'
        ).run(`snap_${month}-%`, `${month}-%`);
      }

      if (isSupabaseConfigured && supabase) {
        const supaRes = await deleteNormalizedSnapshotsByMonthFromSupabase(supabase, month);
        deletedKeys = Array.from(new Set([...deletedKeys, ...supaRes.deletedKeys])).sort();
        snapshotsCount = Math.max(snapshotsCount, deletedKeys.length);
      }
    }

    // 2. Hapus Data Produktivitas MB51 untuk bulan terkait
    if (scopes.has('productivity')) {
      const currentDataset = await loadProductivityDataset(db);
      if (currentDataset && Array.isArray(currentDataset.records)) {
        const prefix = `${month}-`;
        const nextRecords = currentDataset.records.filter(
          (r: any) => !String(r.tanggal || '').startsWith(prefix)
        );
        const nextHourly = Array.isArray(currentDataset.hourlyRecords)
          ? currentDataset.hourlyRecords.filter(
              (h: any) => !String(h.tanggal || '').startsWith(prefix)
            )
          : [];

        productivityRecordsRemoved = currentDataset.records.length - nextRecords.length;
        productivityHourlyRemoved =
          (Array.isArray(currentDataset.hourlyRecords) ? currentDataset.hourlyRecords.length : 0) -
          nextHourly.length;

        if (productivityRecordsRemoved > 0 || productivityHourlyRemoved > 0) {
          const datesFor = (mode: 'posting_date' | 'tanggal_kerja') =>
            Array.from(
              new Set(
                nextRecords
                  .filter((r: any) => r.dateMode === mode && r.tanggal)
                  .map((r: any) => String(r.tanggal))
              )
            ).sort();

          const nextDataset = {
            sourceFile: currentDataset.sourceFile || '',
            lastUpdated: new Date().toISOString(),
            totalRowsRead: nextRecords.length,
            postingDates: datesFor('posting_date'),
            tanggalKerjaDates: datesFor('tanggal_kerja'),
            records: nextRecords,
            hourlyRecords: nextHourly,
          };

          if (isSupabaseConfigured && supabase) {
            const { error: supaErr } = await supabase.from('productivity_data').upsert(
              {
                data_key: 'current',
                dataset: nextDataset,
                last_updated: new Date().toISOString(),
              },
              { onConflict: 'data_key' }
            );
            if (supaErr) {
              return NextResponse.json(
                {
                  success: false,
                  error: `Gagal memperbarui productivity_data di Supabase: ${supaErr.message}`,
                },
                { status: 500 }
              );
            }
          }

          if (db) {
            try {
              db.prepare(`
                INSERT INTO productivity_data (data_key, dataset, last_updated)
                VALUES ('current', ?, CURRENT_TIMESTAMP)
                ON CONFLICT(data_key) DO UPDATE SET
                  dataset = excluded.dataset,
                  last_updated = excluded.last_updated
              `).run(JSON.stringify(nextDataset));
            } catch (e) {
              console.warn('SQLite productivity delete warning:', e);
            }
          }

          try {
            fs.mkdirSync(DATA_DIR, { recursive: true });
            fs.writeFileSync(PRODUCTIVITY_JSON_PATH, JSON.stringify(nextDataset, null, 2), 'utf-8');
          } catch (e) {
            console.warn('Filesystem productivity write skipped (read-only/cloud):', e);
          }
        }
      }
    }

    // 3. Hapus Data Audit Incoming Packaging untuk bulan terkait
    if (scopes.has('incoming_pkg')) {
      if (isSupabaseConfigured && supabase) {
        try {
          const { data } = await supabase
            .from('warehouse_snapshots')
            .select('incoming_packaging_data')
            .eq('snapshot_key', SNAPSHOT_KEY_AUDIT_PKG)
            .maybeSingle();
          if (data?.incoming_packaging_data) {
            const parsed = parseJsonSafe<any[]>(data.incoming_packaging_data, []);
            if (Array.isArray(parsed)) {
              const filtered = parsed.filter((i) => extractMonthFromDateStr(i.tglIncoming) !== month);
              incomingPkgRemoved = Math.max(incomingPkgRemoved, parsed.length - filtered.length);
              await supabase.from('warehouse_snapshots').upsert(
                {
                  snapshot_key: SNAPSHOT_KEY_AUDIT_PKG,
                  incoming_packaging_data: JSON.stringify(filtered),
                  last_updated: new Date().toLocaleString('id-ID'),
                },
                { onConflict: 'snapshot_key' }
              );
            }
          }
        } catch (e) {
          console.warn('Supabase incoming_packaging monthly delete warning:', e);
        }
      }

      if (db) {
        try {
          const rows = db.prepare('SELECT id, tgl_incoming FROM incoming_packaging').all() as Array<{
            id: string;
            tgl_incoming: string;
          }>;
          const idsToDelete = rows
            .filter((r) => extractMonthFromDateStr(r.tgl_incoming) === month)
            .map((r) => r.id);
          if (idsToDelete.length > 0) {
            const stmt = db.prepare('DELETE FROM incoming_packaging WHERE id = ?');
            const delTx = db.transaction((ids: string[]) => {
              for (const id of ids) stmt.run(id);
            });
            delTx(idsToDelete);
            incomingPkgRemoved = Math.max(incomingPkgRemoved, idsToDelete.length);
          }
        } catch (e) {
          console.warn('SQLite incoming_packaging monthly delete warning:', e);
        }
      }

      try {
        if (fs.existsSync(INCOMING_PKG_JSON_PATH)) {
          const current = JSON.parse(fs.readFileSync(INCOMING_PKG_JSON_PATH, 'utf-8'));
          if (Array.isArray(current)) {
            const filtered = current.filter((i) => extractMonthFromDateStr(i.tglIncoming) !== month);
            incomingPkgRemoved = Math.max(incomingPkgRemoved, current.length - filtered.length);
            fs.writeFileSync(INCOMING_PKG_JSON_PATH, JSON.stringify(filtered, null, 2), 'utf-8');
          }
        }
      } catch (e) {
        console.warn('Filesystem incoming_packaging write skipped (read-only/cloud):', e);
      }
    }

    return NextResponse.json({
      success: true,
      month,
      deleted: {
        snapshotsCount,
        deletedKeys,
        productivityRecordsRemoved,
        productivityHourlyRemoved,
        incomingPkgRemoved,
      },
    });
  } catch (err: unknown) {
    console.error('Error in DELETE /api/backup:', err);
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Gagal menghapus data bulanan.' },
      { status: 500 }
    );
  }
}

function isMissingTableErr(err: unknown): boolean {
  const code = String((err as any)?.code || '');
  const msg = String((err as any)?.message || err || '').toLowerCase();
  return (
    code === '42P01' ||
    (msg.includes('relation') && msg.includes('does not exist')) ||
    msg.includes('could not find the table')
  );
}

function validateSnapshotKey(key: unknown): string | null {
  const k = String(key || '').trim();
  return SNAPSHOT_KEY_RE.test(k) ? k : null;
}

function handleSqliteRestoreError(part: string, sqlErr: unknown) {
  console.warn(`SQLite restore ${part} warning:`, sqlErr);
  if (!isSupabaseConfigured) {
    throw new Error(
      `Gagal menyimpan ke SQLite lokal (${part}): ${
        sqlErr instanceof Error ? sqlErr.message : String(sqlErr)
      }`
    );
  }
}

export async function POST(request: Request) {
  try {
    const crossOrigin = rejectCrossOrigin(request);
    if (crossOrigin) return crossOrigin;

    const auth = await requireAuth(request);
    if (!isAuthContext(auth)) return auth;
    if (!hasBackupManagePermission(auth)) {
      return NextResponse.json(
        { success: false, error: 'Akses ditolak: Anda tidak memiliki izin untuk melakukan restore data backup.' },
        { status: 403 }
      );
    }

    const body = await request.json();
    const part = String(body?.part || '').trim();
    const db = getLocalDb();
    const nowStr = String(body?.lastUpdated || '').trim() || new Date().toLocaleString('id-ID');

    if (
      !['core', 'nc_progress', 'sto', 'audit_sloc', 'productivity', 'incoming_pkg'].includes(part)
    ) {
      return NextResponse.json(
        { success: false, error: `Parameter part "${part}" tidak valid untuk restore.` },
        { status: 400 }
      );
    }

    // 1. RESTORE SNAPSHOT CORE MODULES
    if (part === 'core') {
      const snapshotKey = validateSnapshotKey(body?.snapshotKey);
      if (!snapshotKey) {
        return NextResponse.json(
          { success: false, error: 'snapshotKey tidak valid (wajib format snap_YYYY-MM-DD).' },
          { status: 400 }
        );
      }

      const data = body?.data && typeof body.data === 'object' ? body.data : {};

      if (db) {
        try {
          const existing = db
            .prepare('SELECT * FROM warehouse_snapshots WHERE snapshot_key = ? LIMIT 1')
            .get(snapshotKey) as any;

          const pickArrJson = (field: string, col: string) =>
            data[field] !== undefined
              ? JSON.stringify(Array.isArray(data[field]) ? data[field] : [])
              : existing?.[col] ?? '[]';

          const pickObjJson = (field: string, col: string) =>
            data[field] !== undefined
              ? JSON.stringify(data[field] && typeof data[field] === 'object' ? data[field] : {})
              : existing?.[col] ?? '{}';

          db.prepare(`
            INSERT INTO warehouse_snapshots (
              snapshot_key, last_updated,
              pipe_capacities, fast_slow_data, coil_strip_data,
              nc_warehouse_data, nc_items, loo_st_data, loo_lt_data,
              unfifo_data, unfifo_coil_data, unfifo_pipe_data,
              damaged_packaging_data, incoming_packaging_data,
              nc_progress_data, sto_data, audit_sloc_data, customer_breakdown
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
              customer_breakdown = excluded.customer_breakdown
          `).run(
            snapshotKey,
            nowStr,
            pickArrJson('pipeCapacities', 'pipe_capacities'),
            pickArrJson('fastSlowData', 'fast_slow_data'),
            pickArrJson('coilStripData', 'coil_strip_data'),
            pickArrJson('ncWarehouseData', 'nc_warehouse_data'),
            pickArrJson('ncItems', 'nc_items'),
            pickArrJson('looSTData', 'loo_st_data'),
            pickArrJson('looLTData', 'loo_lt_data'),
            pickArrJson('unfifoData', 'unfifo_data'),
            pickArrJson('unfifoCoilData', 'unfifo_coil_data'),
            pickArrJson('unfifoPipeData', 'unfifo_pipe_data'),
            pickArrJson('damagedPackagingData', 'damaged_packaging_data'),
            existing?.incoming_packaging_data ?? '[]',
            existing?.nc_progress_data ?? '[]',
            existing?.sto_data ?? '[]',
            existing?.audit_sloc_data ?? '[]',
            pickObjJson('customerBreakdown', 'customer_breakdown')
          );
        } catch (sqlErr) {
          handleSqliteRestoreError('core', sqlErr);
        }
      }

      if (isSupabaseConfigured && supabase) {
        let normOk = false;
        try {
          await saveNormalizedSnapshotToSupabase(supabase, {
            snapshotKey,
            lastUpdated: nowStr,
            ...(data.pipeCapacities !== undefined ? { pipeCapacities: data.pipeCapacities } : {}),
            ...(data.fastSlowData !== undefined ? { fastSlowData: data.fastSlowData } : {}),
            ...(data.coilStripData !== undefined ? { coilStripData: data.coilStripData } : {}),
            ...(data.ncWarehouseData !== undefined ? { ncWarehouseData: data.ncWarehouseData } : {}),
            ...(data.ncItems !== undefined ? { ncItems: data.ncItems } : {}),
            ...(data.looSTData !== undefined ? { looSTData: data.looSTData } : {}),
            ...(data.looLTData !== undefined ? { looLTData: data.looLTData } : {}),
            ...(data.unfifoData !== undefined ? { unfifoData: data.unfifoData } : {}),
            ...(data.unfifoCoilData !== undefined ? { unfifoCoilData: data.unfifoCoilData } : {}),
            ...(data.unfifoPipeData !== undefined ? { unfifoPipeData: data.unfifoPipeData } : {}),
            ...(data.damagedPackagingData !== undefined
              ? { damagedPackagingData: data.damagedPackagingData }
              : {}),
            ...(data.customerBreakdown !== undefined
              ? { customerBreakdown: data.customerBreakdown }
              : {}),
          });
          normOk = true;
        } catch (normErr) {
          if (!isMissingTableErr(normErr)) {
            throw normErr;
          }
          console.warn('Supabase normalized core restore skipped (missing tables):', normErr);
        }

        const legacyPayload: Record<string, unknown> = {
          snapshot_key: snapshotKey,
          last_updated: nowStr,
        };
        if (data.pipeCapacities !== undefined) legacyPayload.pipe_capacities = data.pipeCapacities;
        if (data.fastSlowData !== undefined) legacyPayload.fast_slow_data = data.fastSlowData;
        if (data.coilStripData !== undefined) legacyPayload.coil_strip_data = data.coilStripData;
        if (data.ncWarehouseData !== undefined) legacyPayload.nc_warehouse_data = data.ncWarehouseData;
        if (data.ncItems !== undefined) legacyPayload.nc_items = data.ncItems;
        if (data.looSTData !== undefined) legacyPayload.loo_st_data = data.looSTData;
        if (data.looLTData !== undefined) legacyPayload.loo_lt_data = data.looLTData;
        if (data.unfifoData !== undefined) legacyPayload.unfifo_data = data.unfifoData;
        if (data.unfifoCoilData !== undefined) legacyPayload.unfifo_coil_data = data.unfifoCoilData;
        if (data.unfifoPipeData !== undefined) legacyPayload.unfifo_pipe_data = data.unfifoPipeData;
        if (data.damagedPackagingData !== undefined) {
          legacyPayload.damaged_packaging_data = data.damagedPackagingData;
        }
        if (data.customerBreakdown !== undefined) {
          legacyPayload.customer_breakdown = data.customerBreakdown;
        }

        try {
          const { error: legErr } = await supabase
            .from('warehouse_snapshots')
            .upsert(legacyPayload, { onConflict: 'snapshot_key' });
          if (legErr && !normOk) {
            throw new Error(legErr.message);
          }
        } catch (legCatch) {
          if (!normOk) throw legCatch;
          console.warn('Supabase legacy core restore warning:', legCatch);
        }
      }

      return NextResponse.json({ success: true, part: 'core', snapshotKey });
    }

    // 2. RESTORE CHUNKED PROGRES NC & REPAIR
    if (part === 'nc_progress') {
      const snapshotKey = validateSnapshotKey(body?.snapshotKey);
      if (!snapshotKey) {
        return NextResponse.json(
          { success: false, error: 'snapshotKey tidak valid (wajib format snap_YYYY-MM-DD).' },
          { status: 400 }
        );
      }
      const chunkIndex = Math.max(0, Number(body?.chunkIndex) || 0);
      const items = Array.isArray(body?.items) ? body.items : [];

      if (db) {
        try {
          let mergedLocal = items;
          if (chunkIndex > 0) {
            const cur = db
              .prepare('SELECT nc_progress_data FROM warehouse_snapshots WHERE snapshot_key = ? LIMIT 1')
              .get(snapshotKey) as any;
            const prev = parseJsonSafe<any[]>(cur?.nc_progress_data, []);
            mergedLocal = Array.isArray(prev) ? [...prev, ...items] : items;
          }
          db.prepare(`
            INSERT INTO warehouse_snapshots (
              snapshot_key, last_updated, nc_progress_data,
              pipe_capacities, fast_slow_data, coil_strip_data,
              nc_warehouse_data, nc_items, loo_st_data, loo_lt_data, unfifo_data
            ) VALUES (?, ?, ?, '[]', '[]', '[]', '[]', '[]', '[]', '[]', '[]')
            ON CONFLICT(snapshot_key) DO UPDATE SET
              nc_progress_data = excluded.nc_progress_data,
              last_updated = excluded.last_updated
          `).run(snapshotKey, nowStr, JSON.stringify(mergedLocal));
        } catch (sqlErr) {
          handleSqliteRestoreError('nc_progress', sqlErr);
        }
      }

      if (isSupabaseConfigured && supabase) {
        await saveNormalizedNcProgressChunkToSupabase(
          supabase,
          snapshotKey,
          nowStr,
          items,
          chunkIndex === 0
        );
      }

      return NextResponse.json({
        success: true,
        part: 'nc_progress',
        snapshotKey,
        chunkIndex,
        count: items.length,
      });
    }

    // 3. RESTORE CHUNKED STOCK OPNAME (STO)
    if (part === 'sto') {
      const snapshotKey = validateSnapshotKey(body?.snapshotKey);
      if (!snapshotKey) {
        return NextResponse.json(
          { success: false, error: 'snapshotKey tidak valid (wajib format snap_YYYY-MM-DD).' },
          { status: 400 }
        );
      }
      const chunkIndex = Math.max(0, Number(body?.chunkIndex) || 0);
      const items = Array.isArray(body?.items) ? body.items : [];

      if (db) {
        try {
          let mergedLocal = items;
          if (chunkIndex > 0) {
            const cur = db
              .prepare('SELECT sto_data FROM warehouse_snapshots WHERE snapshot_key = ? LIMIT 1')
              .get(snapshotKey) as any;
            const prev = parseJsonSafe<any[]>(cur?.sto_data, []);
            mergedLocal = Array.isArray(prev) ? [...prev, ...items] : items;
          }
          db.prepare(`
            INSERT INTO warehouse_snapshots (
              snapshot_key, last_updated, sto_data,
              pipe_capacities, fast_slow_data, coil_strip_data,
              nc_warehouse_data, nc_items, loo_st_data, loo_lt_data, unfifo_data
            ) VALUES (?, ?, ?, '[]', '[]', '[]', '[]', '[]', '[]', '[]', '[]')
            ON CONFLICT(snapshot_key) DO UPDATE SET
              sto_data = excluded.sto_data,
              last_updated = excluded.last_updated
          `).run(snapshotKey, nowStr, JSON.stringify(mergedLocal));
        } catch (sqlErr) {
          handleSqliteRestoreError('sto', sqlErr);
        }
      }

      if (isSupabaseConfigured && supabase) {
        await supabase
          .from('snapshots')
          .upsert({ snapshot_key: snapshotKey, last_updated: nowStr }, { onConflict: 'snapshot_key' });

        let mergedSto = items;
        if (chunkIndex > 0) {
          const { data: existingStoRow } = await supabase
            .from('stock_opname')
            .select('data_json')
            .eq('snapshot_key', snapshotKey)
            .maybeSingle();
          const prev = parseJsonSafe<any[]>(existingStoRow?.data_json, []);
          if (Array.isArray(prev) && prev.length > 0) {
            mergedSto = [...prev, ...items];
          }
        }

        await supabase.from('stock_opname').delete().eq('snapshot_key', snapshotKey);
        if (mergedSto.length > 0) {
          const { error: stoErr } = await supabase
            .from('stock_opname')
            .insert([{ snapshot_key: snapshotKey, data_json: mergedSto }]);
          if (stoErr) throw stoErr;
        }

        if (mergedSto.length < 5000) {
          try {
            await supabase
              .from('warehouse_snapshots')
              .upsert(
                { snapshot_key: snapshotKey, last_updated: nowStr, sto_data: mergedSto },
                { onConflict: 'snapshot_key' }
              );
          } catch (legStoErr) {
            console.warn('Supabase legacy sto restore warning:', legStoErr);
          }
        }
      }

      return NextResponse.json({
        success: true,
        part: 'sto',
        snapshotKey,
        chunkIndex,
        count: items.length,
      });
    }

    // 4. RESTORE CHUNKED AUDIT SLOC HARIAN
    if (part === 'audit_sloc') {
      const snapshotKey = validateSnapshotKey(body?.snapshotKey);
      if (!snapshotKey) {
        return NextResponse.json(
          { success: false, error: 'snapshotKey tidak valid (wajib format snap_YYYY-MM-DD).' },
          { status: 400 }
        );
      }
      const chunkIndex = Math.max(0, Number(body?.chunkIndex) || 0);
      const items = Array.isArray(body?.items) ? body.items : [];

      if (db) {
        try {
          let mergedLocal = items;
          if (chunkIndex > 0) {
            const cur = db
              .prepare('SELECT audit_sloc_data FROM warehouse_snapshots WHERE snapshot_key = ? LIMIT 1')
              .get(snapshotKey) as any;
            const prev = parseJsonSafe<any[]>(cur?.audit_sloc_data, []);
            mergedLocal = Array.isArray(prev) ? [...prev, ...items] : items;
          }
          db.prepare(`
            INSERT INTO warehouse_snapshots (
              snapshot_key, last_updated, audit_sloc_data,
              pipe_capacities, fast_slow_data, coil_strip_data,
              nc_warehouse_data, nc_items, loo_st_data, loo_lt_data, unfifo_data
            ) VALUES (?, ?, ?, '[]', '[]', '[]', '[]', '[]', '[]', '[]', '[]')
            ON CONFLICT(snapshot_key) DO UPDATE SET
              audit_sloc_data = excluded.audit_sloc_data,
              last_updated = excluded.last_updated
          `).run(snapshotKey, nowStr, JSON.stringify(mergedLocal));
        } catch (sqlErr) {
          handleSqliteRestoreError('audit_sloc', sqlErr);
        }
      }

      if (isSupabaseConfigured && supabase) {
        await supabase
          .from('snapshots')
          .upsert({ snapshot_key: snapshotKey, last_updated: nowStr }, { onConflict: 'snapshot_key' });

        let mergedAudit = items;
        if (chunkIndex > 0) {
          const { data: existingAuditRow } = await supabase
            .from('warehouse_snapshots')
            .select('audit_sloc_data')
            .eq('snapshot_key', snapshotKey)
            .maybeSingle();
          const prev = parseJsonSafe<any[]>(existingAuditRow?.audit_sloc_data, []);
          if (Array.isArray(prev) && prev.length > 0) {
            mergedAudit = [...prev, ...items];
          }
        }

        const { error: asErr } = await supabase
          .from('warehouse_snapshots')
          .upsert(
            { snapshot_key: snapshotKey, last_updated: nowStr, audit_sloc_data: mergedAudit },
            { onConflict: 'snapshot_key' }
          );
        if (asErr) throw asErr;
      }

      return NextResponse.json({
        success: true,
        part: 'audit_sloc',
        snapshotKey,
        chunkIndex,
        count: items.length,
      });
    }

    // 5. RESTORE CHUNKED PRODUKTIVITAS MB51 (MERGE PER (dateMode|tanggal))
    if (part === 'productivity') {
      const incoming = body?.dataset;
      const incomingRecords = Array.isArray(incoming?.records) ? incoming.records : [];
      const incomingHourly = Array.isArray(incoming?.hourlyRecords) ? incoming.hourlyRecords : [];

      if (incomingRecords.length === 0 && incomingHourly.length === 0) {
        return NextResponse.json(
          { success: false, error: 'Payload dataset produktivitas MB51 kosong.' },
          { status: 400 }
        );
      }

      const existing = await loadProductivityDataset(db);
      const existingRecords = Array.isArray(existing?.records) ? existing.records : [];
      const existingHourly = Array.isArray(existing?.hourlyRecords)
        ? existing.hourlyRecords.filter((h: any) => h.dateMode === 'tanggal_kerja')
        : [];

      const incomingRecKeys = new Set<string>(
        incomingRecords
          .filter((r: any) => r.tanggal)
          .map((r: any) => `${r.dateMode || ''}|${r.tanggal}`)
      );
      const incomingHourlyKeys = new Set<string>([
        ...Array.from(incomingRecKeys),
        ...incomingHourly
          .filter((h: any) => h.tanggal)
          .map((h: any) => `${h.dateMode || ''}|${h.tanggal}`),
      ]);

      const mergedRecords = [
        ...existingRecords.filter(
          (r: any) => r.tanggal && !incomingRecKeys.has(`${r.dateMode || ''}|${r.tanggal}`)
        ),
        ...incomingRecords.filter((r: any) => r.tanggal),
      ];

      const validIncomingHourly = incomingHourly.filter(
        (h: any) => h.dateMode === 'tanggal_kerja' && h.tanggal
      );
      const mergedHourly = [
        ...existingHourly.filter(
          (h: any) => h.tanggal && !incomingHourlyKeys.has(`${h.dateMode || ''}|${h.tanggal}`)
        ),
        ...validIncomingHourly,
      ];

      const datesFor = (mode: 'posting_date' | 'tanggal_kerja') =>
        Array.from(
          new Set(
            mergedRecords
              .filter((r: any) => r.dateMode === mode && r.tanggal)
              .map((r: any) => String(r.tanggal))
          )
        ).sort();

      const nextDataset = {
        sourceFile: incoming?.sourceFile || existing?.sourceFile || 'Restore_Backup.xlsx',
        lastUpdated: new Date().toISOString(),
        totalRowsRead: mergedRecords.length,
        postingDates: datesFor('posting_date'),
        tanggalKerjaDates: datesFor('tanggal_kerja'),
        records: mergedRecords,
        hourlyRecords: mergedHourly,
      };

      if (isSupabaseConfigured && supabase) {
        const { error: supaErr } = await supabase.from('productivity_data').upsert(
          {
            data_key: 'current',
            dataset: nextDataset,
            last_updated: new Date().toISOString(),
          },
          { onConflict: 'data_key' }
        );
        if (supaErr) {
          return NextResponse.json(
            {
              success: false,
              error: `Gagal menyimpan restore produktivitas ke Supabase: ${supaErr.message}`,
            },
            { status: 500 }
          );
        }
      }

      if (db) {
        try {
          db.prepare(`
            INSERT INTO productivity_data (data_key, dataset, last_updated)
            VALUES ('current', ?, CURRENT_TIMESTAMP)
            ON CONFLICT(data_key) DO UPDATE SET
              dataset = excluded.dataset,
              last_updated = excluded.last_updated
          `).run(JSON.stringify(nextDataset));
        } catch (sqlErr) {
          handleSqliteRestoreError('productivity', sqlErr);
        }
      }

      try {
        fs.mkdirSync(DATA_DIR, { recursive: true });
        fs.writeFileSync(PRODUCTIVITY_JSON_PATH, JSON.stringify(nextDataset, null, 2), 'utf-8');
      } catch (fsErr) {
        console.warn('Filesystem productivity restore write skipped (read-only/cloud):', fsErr);
      }

      return NextResponse.json({
        success: true,
        part: 'productivity',
        recordsCount: incomingRecords.length,
        hourlyCount: validIncomingHourly.length,
      });
    }

    // 6. RESTORE AUDIT INCOMING PACKAGING (MERGE BY id)
    const incomingItems = Array.isArray(body?.items) ? body.items : [];
    if (incomingItems.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Payload items Audit Incoming Packaging kosong.' },
        { status: 400 }
      );
    }

    const existingItems = await loadIncomingPackagingItems(db);
    const mergedMap = new Map<string, any>();
    for (const item of existingItems) {
      if (item?.id) mergedMap.set(String(item.id), item);
    }
    for (const item of incomingItems) {
      if (item?.id) mergedMap.set(String(item.id), item);
    }
    const mergedList = Array.from(mergedMap.values());

    if (isSupabaseConfigured && supabase) {
      const { error: pkgErr } = await supabase.from('warehouse_snapshots').upsert(
        {
          snapshot_key: SNAPSHOT_KEY_AUDIT_PKG,
          last_updated: nowStr,
          pipe_capacities: '[]',
          fast_slow_data: '[]',
          coil_strip_data: '[]',
          nc_warehouse_data: '[]',
          nc_items: '[]',
          loo_st_data: '[]',
          loo_lt_data: '[]',
          unfifo_data: '[]',
          incoming_packaging_data: JSON.stringify(mergedList),
        },
        { onConflict: 'snapshot_key' }
      );
      if (pkgErr) {
        return NextResponse.json(
          {
            success: false,
            error: `Gagal menyimpan restore incoming packaging ke Supabase: ${pkgErr.message}`,
          },
          { status: 500 }
        );
      }
    }

    if (db) {
      try {
        db.exec(`
          CREATE TABLE IF NOT EXISTS incoming_packaging (
            id TEXT PRIMARY KEY,
            tgl_incoming TEXT NOT NULL,
            customer TEXT NOT NULL,
            type TEXT NOT NULL,
            stock_aktual_internal INTEGER DEFAULT 0,
            out_qty INTEGER DEFAULT 0,
            in_qty INTEGER DEFAULT 0,
            stock_saat_ini INTEGER DEFAULT 0,
            slot TEXT DEFAULT '-',
            kaki TEXT DEFAULT '-',
            dinding TEXT DEFAULT '-',
            rangka TEXT DEFAULT '-',
            keterangan TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
          );
        `);

        const insertStmt = db.prepare(`
          INSERT OR REPLACE INTO incoming_packaging (
            id, tgl_incoming, customer, type, stock_aktual_internal,
            out_qty, in_qty, stock_saat_ini, slot, kaki, dinding, rangka,
            keterangan, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
        `);

        const tx = db.transaction((itemsToSave: any[]) => {
          for (const item of itemsToSave) {
            insertStmt.run(
              item.id,
              item.tglIncoming || '',
              item.customer || '',
              item.type || '',
              item.stockAktualInternal || 0,
              item.outQty || 0,
              item.inQty || 0,
              item.stockSaatIni || 0,
              String(item.detailNG?.slot ?? '-'),
              String(item.detailNG?.kaki ?? '-'),
              String(item.detailNG?.dinding ?? '-'),
              String(item.detailNG?.rangka ?? '-'),
              item.keterangan || ''
            );
          }
        });
        tx(incomingItems);
      } catch (sqlErr) {
        handleSqliteRestoreError('incoming_pkg', sqlErr);
      }
    }

    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      fs.writeFileSync(INCOMING_PKG_JSON_PATH, JSON.stringify(mergedList, null, 2), 'utf-8');
    } catch (fsErr) {
      console.warn('Filesystem incoming_packaging restore write skipped (read-only/cloud):', fsErr);
    }

    return NextResponse.json({
      success: true,
      part: 'incoming_pkg',
      restoredCount: incomingItems.length,
      totalCount: mergedList.length,
    });
  } catch (err: unknown) {
    console.error('Error in POST /api/backup:', err);
    return NextResponse.json(
      {
        success: false,
        error: err instanceof Error ? err.message : 'Gagal memulihkan data backup ke database.',
      },
      { status: 500 }
    );
  }
}
