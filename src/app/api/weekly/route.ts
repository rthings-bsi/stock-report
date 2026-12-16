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

const WEEKLY_SNAPSHOT_SELECT = `
  snapshot_key, last_updated,
  pipe_capacities, fast_slow_data, coil_strip_data,
  nc_warehouse_data, nc_items,
  loo_st_data, loo_lt_data,
  unfifo_data, unfifo_coil_data, unfifo_pipe_data,
  damaged_packaging_data, incoming_packaging_data,
  nc_progress_data
`;

interface WeeklySnapshotRow {
  snapshot_key: string;
  last_updated: string;
  pipe_capacities?: any;
  fast_slow_data?: any;
  coil_strip_data?: any;
  nc_warehouse_data?: any;
  nc_items?: any;
  loo_st_data?: any;
  loo_lt_data?: any;
  unfifo_data?: any;
  unfifo_coil_data?: any;
  unfifo_pipe_data?: any;
  damaged_packaging_data?: any;
  incoming_packaging_data?: any;
  nc_progress_data?: any;
}

function hasAnyCoreModule(snap: WeeklySnapshotRow | null | undefined): boolean {
  if (!snap) return false;
  return (
    parseJsonSafe(snap.pipe_capacities, []).length > 0 ||
    parseJsonSafe(snap.fast_slow_data, []).length > 0 ||
    parseJsonSafe(snap.coil_strip_data, []).length > 0 ||
    parseJsonSafe(snap.loo_st_data, []).length > 0 ||
    parseJsonSafe(snap.loo_lt_data, []).length > 0
  );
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
    const useSupabase = Boolean(isSupabaseConfigured && supabase);

    // 1. Tahap penemuan ringan secara PARALEL:
    //    - Ambil productivity_data + HANYA daftar snapshot_key & last_updated (tanpa 14 kolom JSONB berat).
    let prodDataset: MB51Dataset | null = null;
    let snapshotMetaList: Array<{ snapshot_key: string; last_updated: string }> = [];
    const legacyKeysSet = new Set<string>();
    const normKeysSet = new Set<string>();
    const extraDates: string[] = [];

    if (db) {
      // Mode SQLite lokal: cepat dan terisolasi tanpa tarik seluruh JSONB
      try {
        const rows = db.prepare(`
          SELECT snapshot_key, last_updated
          FROM warehouse_snapshots
          WHERE snapshot_key LIKE 'snap_%'
          ORDER BY snapshot_key ASC
        `).all() as Array<{ snapshot_key: string; last_updated?: string }>;
        if (rows && rows.length > 0) {
          snapshotMetaList = rows.map((r) => ({
            snapshot_key: r.snapshot_key,
            last_updated: r.last_updated || '',
          }));
        }
      } catch (e) {
        console.warn('SQLite read snapshot keys for weekly route failed:', e);
      }

      try {
        const row = db.prepare("SELECT dataset FROM productivity_data WHERE data_key = 'current' LIMIT 1").get();
        if (row?.dataset) prodDataset = parseJsonSafe(row.dataset, null);
      } catch (e) {
        console.warn('SQLite productivity read warning in weekly route:', e);
      }

      try {
        db.prepare('SELECT DISTINCT tgl_incoming AS d FROM incoming_packaging WHERE tgl_incoming IS NOT NULL').all()
          .forEach((r: { d?: string }) => { if (r.d) extraDates.push(r.d); });
        db.prepare('SELECT DISTINCT tgl_scan_in AS d FROM damaged_packaging WHERE tgl_scan_in IS NOT NULL').all()
          .forEach((r: { d?: string }) => { if (r.d) extraDates.push(r.d); });
      } catch {}
    }

    // Mode Supabase Cloud (Production / Vercel): seluruh discovery query dijalankan paralel dalam 1 roundtrip
    const needSupaSnapshots = snapshotMetaList.length === 0 && useSupabase;
    const needSupaProd = !prodDataset && useSupabase;
    if ((needSupaSnapshots || needSupaProd) && supabase) {
      const [supaProdRes, supaLegacyKeysRes, supaNormList] = await Promise.all([
        needSupaProd
          ? supabase
              .from('productivity_data')
              .select('dataset')
              .eq('data_key', 'current')
              .maybeSingle()
              .then((res) => res, (err) => {
                console.warn('Supabase productivity read warning in weekly route:', err);
                return { data: null };
              })
          : Promise.resolve({ data: null }),
        needSupaSnapshots
          ? supabase
              .from('warehouse_snapshots')
              .select('snapshot_key, last_updated')
              .like('snapshot_key', 'snap_%')
              .order('snapshot_key', { ascending: true })
              .then((res) => res, (err) => {
                console.warn('Supabase legacy snapshot keys read warning in weekly route:', err);
                return { data: null };
              })
          : Promise.resolve({ data: null }),
        needSupaSnapshots
          ? getNormalizedSnapshotsListFromSupabase(supabase).catch(() => [])
          : Promise.resolve([]),
      ]);

      if (!prodDataset && supaProdRes?.data?.dataset) {
        prodDataset = parseJsonSafe(supaProdRes.data.dataset, null);
      }

      if (needSupaSnapshots) {
        const byKey = new Map<string, { snapshot_key: string; last_updated: string }>();
        (supaLegacyKeysRes?.data || []).forEach((r: { snapshot_key: string; last_updated?: string }) => {
          legacyKeysSet.add(r.snapshot_key);
          byKey.set(r.snapshot_key, {
            snapshot_key: r.snapshot_key,
            last_updated: r.last_updated || '',
          });
        });
        (supaNormList || []).forEach((n: { snapshot_key: string; last_updated?: string }) => {
          normKeysSet.add(n.snapshot_key);
          if (!byKey.has(n.snapshot_key)) {
            byKey.set(n.snapshot_key, {
              snapshot_key: n.snapshot_key,
              last_updated: n.last_updated || '',
            });
          }
        });
        snapshotMetaList = Array.from(byKey.values()).sort((a, b) =>
          a.snapshot_key.localeCompare(b.snapshot_key)
        );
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

    const snapshotKeys = snapshotMetaList.map((s) => s.snapshot_key);
    const prodDates = [
      ...(prodDataset?.tanggalKerjaDates || []),
      ...(prodDataset?.postingDates || []),
      ...(prodDataset?.records || []).map((r) => r.tanggal),
    ].filter((d) => Boolean(d) && !String(d).startsWith('2025'));
    extraDates.push(...prodDates);

    // 2. Deteksi seluruh pekan yang tersedia secara kontinu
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

    // 3. Tentukan HANYA 1-2 snapshot target (firstSnap & lastSnap) yang benar-benar diperlukan
    const weekSnapshotKeys = snapshotKeys.filter((k) => {
      const snapDate = k.replace(/^snap_/, '');
      return snapDate >= selectedPeriod.startDate && snapDate <= selectedPeriod.endDate;
    });
    const priorSnapshotKeys = snapshotKeys.filter((k) => {
      const snapDate = k.replace(/^snap_/, '');
      return snapDate < selectedPeriod.startDate;
    });
    const priorSnapKey = priorSnapshotKeys.length > 0 ? priorSnapshotKeys[priorSnapshotKeys.length - 1] : null;
    const latestSnapKey = snapshotKeys.length > 0 ? snapshotKeys[snapshotKeys.length - 1] : null;

    let firstSnapKey: string | null = weekSnapshotKeys[0] || priorSnapKey || null;
    let lastSnapKey: string | null =
      weekSnapshotKeys.length > 0 ? weekSnapshotKeys[weekSnapshotKeys.length - 1] : (priorSnapKey || null);

    if (weekSnapshotKeys.length === 1 && priorSnapKey) {
      firstSnapKey = priorSnapKey;
      lastSnapKey = weekSnapshotKeys[0];
    }

    const targetKeys = Array.from(new Set([firstSnapKey, lastSnapKey].filter((k): k is string => Boolean(k))));
    const loadedSnapshots = new Map<string, WeeklySnapshotRow>();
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

    // 4. Tahap pemuatan terarah: HANYA ambil data untuk targetKeys (maks 2 snapshot) + NC pekan terpilih
    const fromSqlite = Boolean(db && legacyKeysSet.size === 0 && normKeysSet.size === 0 && snapshotKeys.length > 0);
    if (fromSqlite && db) {
      if (targetKeys.length > 0) {
        try {
          const placeholders = targetKeys.map(() => '?').join(',');
          const rows = db.prepare(`
            SELECT ${WEEKLY_SNAPSHOT_SELECT}
            FROM warehouse_snapshots
            WHERE snapshot_key IN (${placeholders})
          `).all(...targetKeys) as WeeklySnapshotRow[];
          rows.forEach((r) => loadedSnapshots.set(r.snapshot_key, r));
        } catch (e) {
          console.warn('SQLite targeted snapshot read failed in weekly route:', e);
        }
      }

      // Kumpulkan NC dari targetKeys + snapshot lain di pekan ini (hanya kolom nc_progress_data)
      targetKeys.forEach((k) => {
        const snap = loadedSnapshots.get(k);
        if (snap?.nc_progress_data) collectNcItems(parseJsonSafe(snap.nc_progress_data, []));
      });

      const extraNcKeys = Array.from(
        new Set([...weekSnapshotKeys, ...(priorSnapKey ? [priorSnapKey] : [])])
      ).filter((k) => !loadedSnapshots.has(k));

      if (extraNcKeys.length > 0) {
        try {
          const placeholders = extraNcKeys.map(() => '?').join(',');
          const ncRows = db.prepare(`
            SELECT snapshot_key, nc_progress_data
            FROM warehouse_snapshots
            WHERE snapshot_key IN (${placeholders})
              AND nc_progress_data IS NOT NULL
              AND length(nc_progress_data) > 5
          `).all(...extraNcKeys) as Array<{ snapshot_key: string; nc_progress_data?: string }>;
          ncRows.forEach((r) => collectNcItems(parseJsonSafe(r.nc_progress_data, [])));
        } catch {}
      }

      // Fallback bila pekan berasal dari MB51 sedangkan data NC bulanan tersimpan di snapshot terbaru
      if (uniqueNcMap.size === 0 && latestSnapKey && !loadedSnapshots.has(latestSnapKey) && !extraNcKeys.includes(latestSnapKey)) {
        try {
          const latestNcRow = db.prepare(`
            SELECT nc_progress_data FROM warehouse_snapshots WHERE snapshot_key = ? LIMIT 1
          `).get(latestSnapKey) as { nc_progress_data?: string } | undefined;
          if (latestNcRow?.nc_progress_data) {
            collectNcItems(parseJsonSafe(latestNcRow.nc_progress_data, []));
          }
        } catch {}
      }
    } else if (useSupabase && supabase) {
      const sb = supabase;
      const legacyTargetKeys = targetKeys.filter((k) => legacyKeysSet.has(k));
      const normOnlyTargetKeys = targetKeys.filter((k) => !legacyKeysSet.has(k) && normKeysSet.has(k));
      const ncWeekKeys = Array.from(
        new Set([...weekSnapshotKeys, ...(priorSnapKey ? [priorSnapKey] : [])])
      );
      const ncNormKeys = ncWeekKeys.filter((k) => normKeysSet.has(k));

      const hydrateNormalizedForWeekly = async (snapKey: string): Promise<WeeklySnapshotRow | null> => {
        try {
          const norm = await getNormalizedSnapshotFromSupabase(sb, snapKey, {
            includeSto: false,
            includeCustomerBreakdown: false,
            includeNcProgress: false,
          });
          if (!norm) return null;
          return {
            snapshot_key: norm.snapshotKey,
            last_updated: norm.lastUpdated || '',
            pipe_capacities: norm.pipeCapacities,
            fast_slow_data: norm.fastSlowData,
            coil_strip_data: norm.coilStripData,
            nc_warehouse_data: norm.ncWarehouseData,
            nc_items: norm.ncItems,
            loo_st_data: norm.looSTData,
            loo_lt_data: norm.looLTData,
            unfifo_data: norm.unfifoData,
            unfifo_coil_data: norm.unfifoCoilData,
            unfifo_pipe_data: norm.unfifoPipeData,
            damaged_packaging_data: norm.damagedPackagingData,
            incoming_packaging_data: norm.incomingPackagingData,
            nc_progress_data: norm.ncProgressData,
          };
        } catch {
          return null;
        }
      };

      // Jalankan seluruh pemuatan target snapshot + NC ternormalisasi secara PARALEL (1 gelombang)
      const [legacyRes, normHydratedRows, normNcItems] = await Promise.all([
        legacyTargetKeys.length > 0
          ? sb
              .from('warehouse_snapshots')
              .select(WEEKLY_SNAPSHOT_SELECT)
              .in('snapshot_key', legacyTargetKeys)
              .then((res) => res, (err) => {
                console.warn('Supabase targeted legacy snapshots read warning:', err);
                return { data: null };
              })
          : Promise.resolve({ data: [] as WeeklySnapshotRow[] }),
        normOnlyTargetKeys.length > 0
          ? Promise.all(normOnlyTargetKeys.map((k) => hydrateNormalizedForWeekly(k)))
          : Promise.resolve([] as Array<WeeklySnapshotRow | null>),
        ncNormKeys.length > 0
          ? getNormalizedNcProgressBySnapshotKeys(sb, ncNormKeys, { slim: true }).catch(() => [])
          : Promise.resolve([] as NCProgressTransaction[]),
      ]);

      (legacyRes?.data || []).forEach((r: WeeklySnapshotRow) => {
        loadedSnapshots.set(r.snapshot_key, r);
      });
      normHydratedRows.forEach((r) => {
        if (r) loadedSnapshots.set(r.snapshot_key, r);
      });

      // Pengaman jika baris legacy di warehouse_snapshots ternyata kosong/stub sementara data ada di tabel ternormalisasi
      const stubKeysToHydrate = legacyTargetKeys.filter(
        (k) => normKeysSet.has(k) && !hasAnyCoreModule(loadedSnapshots.get(k))
      );
      if (stubKeysToHydrate.length > 0) {
        const hydrated = await Promise.all(stubKeysToHydrate.map((k) => hydrateNormalizedForWeekly(k)));
        hydrated.forEach((r) => {
          if (r) {
            const existing = loadedSnapshots.get(r.snapshot_key);
            loadedSnapshots.set(r.snapshot_key, {
              ...existing,
              ...r,
              incoming_packaging_data: existing?.incoming_packaging_data || r.incoming_packaging_data,
              nc_progress_data: existing?.nc_progress_data || r.nc_progress_data,
            });
          }
        });
      }

      // Kumpulkan transaksi NC dari snapshot ter-load + hasil query ternormalisasi
      targetKeys.forEach((k) => {
        const snap = loadedSnapshots.get(k);
        if (snap?.nc_progress_data) collectNcItems(parseJsonSafe(snap.nc_progress_data, []));
      });
      collectNcItems(normNcItems as NCProgressTransaction[]);

      // Cek sisa legacy nc_progress_data dalam pekan yang sama jika masih kosong (hanya kolom nc_progress_data)
      if (uniqueNcMap.size === 0) {
        const extraLegacyNcKeys = ncWeekKeys.filter((k) => legacyKeysSet.has(k) && !loadedSnapshots.has(k));
        if (extraLegacyNcKeys.length > 0) {
          const { data: extraLegacyNc } = await supabase
            .from('warehouse_snapshots')
            .select('snapshot_key, nc_progress_data')
            .in('snapshot_key', extraLegacyNcKeys);
          (extraLegacyNc || []).forEach((r: { nc_progress_data?: any }) => {
            if (r.nc_progress_data) collectNcItems(parseJsonSafe(r.nc_progress_data, []));
          });
        }
      }

      // Fallback bila pekan berasal dari MB51 sedangkan data NC bulanan tersimpan di snapshot terbaru
      if (uniqueNcMap.size === 0 && latestSnapKey) {
        if (normKeysSet.has(latestSnapKey) && !ncNormKeys.includes(latestSnapKey)) {
          const latestNormNc = await getNormalizedNcProgressBySnapshotKeys(supabase, [latestSnapKey], { slim: true }).catch(() => []);
          collectNcItems(latestNormNc as NCProgressTransaction[]);
        }
        if (uniqueNcMap.size === 0 && legacyKeysSet.has(latestSnapKey) && !loadedSnapshots.has(latestSnapKey)) {
          const { data: latestLeg } = await supabase
            .from('warehouse_snapshots')
            .select('nc_progress_data')
            .eq('snapshot_key', latestSnapKey)
            .maybeSingle();
          if (latestLeg?.nc_progress_data) {
            collectNcItems(parseJsonSafe(latestLeg.nc_progress_data, []));
          }
        }
      }
    }

    const firstSnap = firstSnapKey ? (loadedSnapshots.get(firstSnapKey) ?? null) : null;
    const lastSnap = lastSnapKey ? (loadedSnapshots.get(lastSnapKey) ?? null) : null;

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
