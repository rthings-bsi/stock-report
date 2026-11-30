import { NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';
import { hasPermission, isAuthContext, requireAuth } from '@/lib/auth-server';
import { supabase, isSupabaseConfigured } from '@/lib/supabase';
import {
  getNormalizedNcProgressBySnapshotKeys,
  getNormalizedSnapshotFromSupabase,
  getNormalizedSnapshotsListFromSupabase,
} from '@/lib/supabaseNormalized';
import {
  detectAvailableWeeks,
  computeWeeklyNCAnalysis,
  computeWeeklyProductivity,
  computeWeeklyCapacity,
  computeWeeklyFastSlow,
  computeWeeklyCoilStrip,
  computeWeeklyNCStock,
  computeWeeklyLoo,
  computeWeeklyUnfifo,
  computeWeeklyPackaging,
  generateWeeklyInsights,
  aggregateMB51ForWeek,
  parseDateSafe,
  formatDateToYmd,
} from '@/lib/weeklyAnalytics';
import {
  NCProgressTransaction,
  WarehousePipeCapacity,
  FastSlowPipe,
  CoilStripArea,
  PipeNCWarehouse,
  PipeNCItem,
  LooComparisonItem,
  UnfifoItem,
  UnfifoCoilItem,
  UnfifoPipeItem,
  DamagedPackagingItem,
  IncomingPackagingItem,
} from '@/types/warehouse';
import { MB51Dataset } from '@/types/productivity';

export const dynamic = 'force-dynamic';
export const revalidate = 0;
export const maxDuration = 60;

const DATA_DIR = path.join(process.cwd(), 'data');
const PRODUCTIVITY_JSON_PATH = path.join(DATA_DIR, 'mb51_productivity.json');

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

export async function GET(request: Request) {
  const auth = await requireAuth(request);
  if (!isAuthContext(auth)) return auth;

  if (auth.user.role !== 'admin' && !hasPermission(auth, 'viewWeeklyAnalytics')) {
    return NextResponse.json(
      { success: false, error: 'Akses ditolak: Anda tidak memiliki izin untuk melihat modul Analisis Mingguan.' },
      { status: 403 }
    );
  }

  try {
    const { searchParams } = new URL(request.url);
    const requestedWeek = searchParams.get('week');

    const db = getLocalDb();

    // 1. Ambil data produktivitas (Supabase -> SQLite -> JSON lokal)
    let prodDataset: MB51Dataset | null = null;
    if (isSupabaseConfigured && supabase) {
      try {
        const { data: supaRow } = await supabase
          .from('productivity_data')
          .select('dataset')
          .eq('data_key', 'current')
          .maybeSingle();
        if (supaRow?.dataset) {
          prodDataset = parseJsonSafe(supaRow.dataset, null);
        }
      } catch (e) {
        console.warn('Supabase productivity read warning in weekly route:', e);
      }
    }
    if (!prodDataset && db) {
      try {
        const row = db.prepare("SELECT dataset FROM productivity_data WHERE data_key = 'current' LIMIT 1").get();
        if (row?.dataset) prodDataset = parseJsonSafe(row.dataset, null);
      } catch (e) {
        console.warn('SQLite productivity read warning in weekly route:', e);
      }
    }
    if (!prodDataset) {
      try {
        if (fs.existsSync(PRODUCTIVITY_JSON_PATH)) {
          prodDataset = JSON.parse(fs.readFileSync(PRODUCTIVITY_JSON_PATH, 'utf-8'));
        }
      } catch (e) {
        console.warn('Failed to load mb51_productivity.json in weekly route:', e);
      }
    }

    // 2. Ambil list snapshots komprehensif dari SQLite / Supabase
    let snapshotRows: Array<{
      snapshot_key: string;
      last_updated: string;
      pipe_capacities?: string;
      fast_slow_data?: string;
      coil_strip_data?: string;
      nc_warehouse_data?: string;
      nc_items?: string;
      loo_st_data?: string;
      loo_lt_data?: string;
      unfifo_data?: string;
      unfifo_coil_data?: string;
      unfifo_pipe_data?: string;
      damaged_packaging_data?: string;
      incoming_packaging_data?: string;
      nc_progress_data?: string;
    }> = [];

    if (db) {
      try {
        const rows = db.prepare(`
          SELECT snapshot_key, last_updated,
                 pipe_capacities, fast_slow_data, coil_strip_data,
                 nc_warehouse_data, nc_items,
                 loo_st_data, loo_lt_data,
                 unfifo_data, unfifo_coil_data, unfifo_pipe_data,
                 damaged_packaging_data, incoming_packaging_data,
                 nc_progress_data
          FROM warehouse_snapshots
          WHERE snapshot_key LIKE 'snap_%'
          ORDER BY snapshot_key ASC
        `).all();
        if (rows && rows.length > 0) {
          snapshotRows = rows;
        }
      } catch (e) {
        console.warn('SQLite read snapshots for weekly route failed:', e);
      }
    }

    if (snapshotRows.length === 0 && isSupabaseConfigured && supabase) {
      try {
        const [{ data: supaRows }, normList] = await Promise.all([
          supabase
            .from('warehouse_snapshots')
            .select(`
              snapshot_key, last_updated,
              pipe_capacities, fast_slow_data, coil_strip_data,
              nc_warehouse_data, nc_items,
              loo_st_data, loo_lt_data,
              unfifo_data, unfifo_coil_data, unfifo_pipe_data,
              damaged_packaging_data, incoming_packaging_data,
              nc_progress_data
            `)
            .like('snapshot_key', 'snap_%')
            .order('snapshot_key', { ascending: true }),
          getNormalizedSnapshotsListFromSupabase(supabase).catch(() => []),
        ]);
        const byKey = new Map<string, (typeof snapshotRows)[number]>();
        (supaRows || []).forEach((r) => byKey.set(r.snapshot_key, r));
        (normList || []).forEach((n: { snapshot_key: string; last_updated?: string }) => {
          if (!byKey.has(n.snapshot_key)) {
            byKey.set(n.snapshot_key, {
              snapshot_key: n.snapshot_key,
              last_updated: n.last_updated || '',
            });
          }
        });
        snapshotRows = Array.from(byKey.values()).sort((a, b) =>
          a.snapshot_key.localeCompare(b.snapshot_key)
        );
      } catch (supaErr) {
        console.warn('Supabase read snapshots for weekly route failed:', supaErr);
      }
    }

    const snapshotKeys = snapshotRows.map((s) => s.snapshot_key);
    const extraDates: string[] = [
      ...(prodDataset?.tanggalKerjaDates || []),
      ...(prodDataset?.postingDates || []),
      ...(prodDataset?.records || []).map((r) => r.tanggal),
    ].filter((d) => Boolean(d) && !String(d).startsWith('2025'));

    snapshotRows.forEach((snap) => {
      const ncList = parseJsonSafe(snap.nc_progress_data, []);
      if (Array.isArray(ncList)) ncList.forEach((it) => { if (it?.postingDate || it?.entryDate) extraDates.push(it.postingDate || it.entryDate); });
      const incList = parseJsonSafe(snap.incoming_packaging_data, []);
      if (Array.isArray(incList)) incList.forEach((it) => { if (it?.tglIncoming) extraDates.push(it.tglIncoming); });
      const dmgList = parseJsonSafe(snap.damaged_packaging_data, []);
      if (Array.isArray(dmgList)) dmgList.forEach((it) => { if (it?.tglScanIn) extraDates.push(it.tglScanIn); });
    });

    if (db) {
      try {
        db.prepare('SELECT DISTINCT tgl_incoming AS d FROM incoming_packaging WHERE tgl_incoming IS NOT NULL').all()
          .forEach((r: { d?: string }) => { if (r.d) extraDates.push(r.d); });
        db.prepare('SELECT DISTINCT tgl_scan_in AS d FROM damaged_packaging WHERE tgl_scan_in IS NOT NULL').all()
          .forEach((r: { d?: string }) => { if (r.d) extraDates.push(r.d); });
      } catch {}
    }

    // 3. Deteksi seluruh pekan yang tersedia secara kontinu
    const availableWeeks = detectAvailableWeeks(snapshotKeys, extraDates);

    if (availableWeeks.length === 0) {
      return NextResponse.json({
        success: true,
        availableWeeks: [],
        selectedWeek: null,
        report: null,
      });
    }

    // Tentukan pekan aktif (pilihan user atau pekan terbaru yang ada datanya)
    let selectedPeriod =
      availableWeeks.find((w) => w.snapshotKeys.length > 0 || w.dates.length > 0) ||
      availableWeeks[0];
    if (requestedWeek) {
      const matched = availableWeeks.find((w) => w.id === requestedWeek);
      if (matched) selectedPeriod = matched;
    }

    // 4. Filter snapshot dalam pekan ini & snapshot sebelum pekan ini sebagai start snapshot
    const weekSnapshots = snapshotRows.filter((s) => {
      const snapDate = s.snapshot_key.replace(/^snap_/, '');
      return snapDate >= selectedPeriod.startDate && snapDate <= selectedPeriod.endDate;
    });

    const priorSnapshots = snapshotRows.filter((s) => {
      const snapDate = s.snapshot_key.replace(/^snap_/, '');
      return snapDate < selectedPeriod.startDate;
    });
    const priorSnap = priorSnapshots.length > 0 ? priorSnapshots[priorSnapshots.length - 1] : null;

    let firstSnap: (typeof snapshotRows)[number] | null = weekSnapshots[0] || priorSnap || null;
    let lastSnap: (typeof snapshotRows)[number] | null =
      weekSnapshots.length > 0 ? weekSnapshots[weekSnapshots.length - 1] : (priorSnap || null);

    if (weekSnapshots.length === 1 && priorSnap) {
      firstSnap = priorSnap;
      lastSnap = weekSnapshots[0];
    }

    // Jika snapshot terpilih hanya tersedia di tabel ternormalisasi Supabase, hydrate sebelum ekstraksi modul & NC
    const hydrateNormalizedIfEmpty = async (
      snap: (typeof snapshotRows)[number] | null
    ): Promise<(typeof snapshotRows)[number] | null> => {
      if (!snap || snap.pipe_capacities !== undefined || !isSupabaseConfigured || !supabase) return snap;
      try {
        const norm = await getNormalizedSnapshotFromSupabase(supabase, snap.snapshot_key);
        if (!norm) return snap;
        return {
          ...snap,
          pipe_capacities: norm.pipeCapacities as any,
          fast_slow_data: norm.fastSlowData as any,
          coil_strip_data: norm.coilStripData as any,
          nc_warehouse_data: norm.ncWarehouseData as any,
          nc_items: norm.ncItems as any,
          loo_st_data: norm.looSTData as any,
          loo_lt_data: norm.looLTData as any,
          unfifo_data: norm.unfifoData as any,
          unfifo_coil_data: norm.unfifoCoilData as any,
          unfifo_pipe_data: norm.unfifoPipeData as any,
          damaged_packaging_data: norm.damagedPackagingData as any,
          incoming_packaging_data: norm.incomingPackagingData as any,
          nc_progress_data: norm.ncProgressData as any,
        };
      } catch {
        return snap;
      }
    };

    if (!db && isSupabaseConfigured && supabase) {
      if (firstSnap && lastSnap && firstSnap.snapshot_key === lastSnap.snapshot_key) {
        firstSnap = await hydrateNormalizedIfEmpty(firstSnap);
        lastSnap = firstSnap;
      } else {
        [firstSnap, lastSnap] = await Promise.all([
          hydrateNormalizedIfEmpty(firstSnap),
          hydrateNormalizedIfEmpty(lastSnap),
        ]);
      }
    }

    // 5. Kumpulkan transaksi NC unik di pekan ini dari snapshot terkait (sudah termasuk hasil hidrasi)
    const hydratedByKey = new Map<string, (typeof snapshotRows)[number]>();
    if (firstSnap) hydratedByKey.set(firstSnap.snapshot_key, firstSnap);
    if (lastSnap) hydratedByKey.set(lastSnap.snapshot_key, lastSnap);

    const uniqueNcMap = new Map<string, NCProgressTransaction>();
    const collectNcItems = (items: NCProgressTransaction[]) => {
      if (!Array.isArray(items)) return;
      items.forEach((it, idx) => {
        const dStr = it.postingDate || it.entryDate || '';
        const dt = parseDateSafe(dStr);
        if (!dt) return;
        const ymd = formatDateToYmd(dt);
        if (ymd >= selectedPeriod.startDate && ymd <= selectedPeriod.endDate) {
          const txId = it.id || `${it.materialDocument}_${it.materialDocItem || idx}_${it.movementType}`;
          if (!uniqueNcMap.has(txId)) {
            uniqueNcMap.set(txId, it);
          }
        }
      });
    };

    snapshotRows.forEach((snap) => {
      const source = hydratedByKey.get(snap.snapshot_key) ?? snap;
      if (!source.nc_progress_data) return;
      collectNcItems(parseJsonSafe(source.nc_progress_data, []));
    });

    if (!db && isSupabaseConfigured && supabase) {
      const missingNcKeys = [
        ...weekSnapshots,
        ...(priorSnap ? [priorSnap] : []),
      ]
        .map((s) => hydratedByKey.get(s.snapshot_key) ?? s)
        .filter((s) => parseJsonSafe(s.nc_progress_data, []).length === 0)
        .map((s) => s.snapshot_key);

      if (missingNcKeys.length > 0) {
        const normNc = await getNormalizedNcProgressBySnapshotKeys(supabase, missingNcKeys).catch(() => []);
        collectNcItems(normNc as NCProgressTransaction[]);
      }

      // Fallback bila pekan berasal dari MB51 sedangkan data NC bulanan tersimpan di snapshot terbaru
      if (uniqueNcMap.size === 0 && snapshotRows.length > 0) {
        const latestKey = snapshotRows[snapshotRows.length - 1].snapshot_key;
        if (!hydratedByKey.has(latestKey) && !missingNcKeys.includes(latestKey)) {
          const normNc = await getNormalizedNcProgressBySnapshotKeys(supabase, [latestKey]).catch(() => []);
          collectNcItems(normNc as NCProgressTransaction[]);
        }
      }
    }

    const allNcTransactions = Array.from(uniqueNcMap.values());

    // Ekstraksi data modul dari snapshot awal dan akhir
    const firstPipes: WarehousePipeCapacity[] = parseJsonSafe(firstSnap?.pipe_capacities, []);
    const lastPipes: WarehousePipeCapacity[] = parseJsonSafe(lastSnap?.pipe_capacities, []);
    const firstFS: FastSlowPipe[] = parseJsonSafe(firstSnap?.fast_slow_data, []);
    const lastFS: FastSlowPipe[] = parseJsonSafe(lastSnap?.fast_slow_data, []);
    const firstCoils: CoilStripArea[] = parseJsonSafe(firstSnap?.coil_strip_data, []);
    const lastCoils: CoilStripArea[] = parseJsonSafe(lastSnap?.coil_strip_data, []);
    const firstNCWh: PipeNCWarehouse[] = parseJsonSafe(firstSnap?.nc_warehouse_data, []);
    const lastNCWh: PipeNCWarehouse[] = parseJsonSafe(lastSnap?.nc_warehouse_data, []);
    const ncItems: PipeNCItem[] = parseJsonSafe(lastSnap?.nc_items || firstSnap?.nc_items, []);

    const lastLooST: LooComparisonItem[] = parseJsonSafe(lastSnap?.loo_st_data || firstSnap?.loo_st_data, []);
    const lastLooLT: LooComparisonItem[] = parseJsonSafe(lastSnap?.loo_lt_data || firstSnap?.loo_lt_data, []);

    const unfifoItems: UnfifoItem[] = parseJsonSafe(lastSnap?.unfifo_data || firstSnap?.unfifo_data, []);
    const unfifoCoil: UnfifoCoilItem[] = parseJsonSafe(lastSnap?.unfifo_coil_data || firstSnap?.unfifo_coil_data, []);
    const unfifoPipe: UnfifoPipeItem[] = parseJsonSafe(lastSnap?.unfifo_pipe_data || firstSnap?.unfifo_pipe_data, []);

    const incomingPkg: IncomingPackagingItem[] = parseJsonSafe(lastSnap?.incoming_packaging_data || firstSnap?.incoming_packaging_data, []);
    const damagedPkg: DamagedPackagingItem[] = parseJsonSafe(lastSnap?.damaged_packaging_data || firstSnap?.damaged_packaging_data, []);

    // 6. Hitung agregasi MB51 untuk Smart Fallback
    const mb51Agg = aggregateMB51ForWeek(prodDataset, selectedPeriod);

    // 7. Hitung kalkulasi analitik seluruh 9 modul
    const capacitySummary = computeWeeklyCapacity(
      firstPipes,
      lastPipes,
      firstCoils,
      lastCoils,
      selectedPeriod,
      mb51Agg
    );

    const fastSlowSummary = computeWeeklyFastSlow(
      firstFS,
      lastFS,
      selectedPeriod,
      capacitySummary.warehouseMovement,
      mb51Agg
    );

    const coilStripSummary = computeWeeklyCoilStrip(
      firstCoils,
      lastCoils,
      selectedPeriod,
      mb51Agg
    );

    const ncSummary = computeWeeklyNCAnalysis(allNcTransactions, selectedPeriod);

    const ncStockSummary = computeWeeklyNCStock(
      firstNCWh,
      lastNCWh,
      ncItems,
      selectedPeriod,
      ncSummary
    );

    const looSummary = computeWeeklyLoo(
      lastLooST,
      lastLooLT,
      lastPipes,
      selectedPeriod,
      mb51Agg
    );

    const unfifoSummary = computeWeeklyUnfifo(
      unfifoItems,
      unfifoCoil,
      unfifoPipe,
      selectedPeriod
    );

    const packagingSummary = computeWeeklyPackaging(
      incomingPkg,
      damagedPkg,
      selectedPeriod,
      mb51Agg
    );

    const productivitySummary = computeWeeklyProductivity(prodDataset, selectedPeriod);

    // 8. Generate Executive Insights Komprehensif
    const keyInsights = generateWeeklyInsights(
      ncSummary,
      productivitySummary,
      capacitySummary,
      fastSlowSummary,
      coilStripSummary,
      ncStockSummary,
      looSummary,
      unfifoSummary,
      packagingSummary
    );

    return NextResponse.json({
      success: true,
      availableWeeks,
      selectedWeek: selectedPeriod.id,
      report: {
        period: selectedPeriod,
        capacitySummary,
        fastSlowSummary,
        coilStripSummary,
        ncStockSummary,
        ncSummary,
        looSummary,
        unfifoSummary,
        packagingSummary,
        productivitySummary,
        keyInsights,
      },
    });
  } catch (error) {
    console.error('Weekly analytics API error:', error);
    return NextResponse.json({ success: false, error: 'Internal server error' }, { status: 500 });
  }
}
