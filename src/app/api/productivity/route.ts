import { NextResponse } from 'next/server';
import { execFile } from 'child_process';
import { promisify } from 'util';
import fs from 'fs';
import path from 'path';
import os from 'os';
import {
  hasPermission,
  isAuthContext,
  rejectCrossOrigin,
  requireAuth,
} from '@/lib/auth-server';
import { supabase, isSupabaseConfigured } from '@/lib/supabase';
import { hasProductivityUploadPermission } from '@/types/auth';

const execFileAsync = promisify(execFile);

export const dynamic = 'force-dynamic';
export const revalidate = 0;
export const maxDuration = 60;

const NO_CACHE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
};

const DATA_DIR = path.join(process.cwd(), 'data');
const PRODUCTIVITY_JSON_PATH = path.join(DATA_DIR, 'mb51_productivity.json');
const HEADCOUNT_JSON_PATH = path.join(DATA_DIR, 'mb51_headcount.json');
const PARSER_SCRIPT_PATH = path.join(process.cwd(), 'scripts', 'parse_mb51_productivity.py');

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

interface HeadcountConfig {
  defaultManpower: Record<string, { 'Shift 1': number | null; 'Shift 2': number | null; 'Shift 3': number | null }>;
  dateOverrides: Array<{
    tanggal: string;
    gudang: string;
    shift: 'Shift 1' | 'Shift 2' | 'Shift 3';
    man: number | null;
  }>;
  thresholds: {
    lowKgPerMan: number;
    idleTxPerMan: number;
    heavyKgPerTx: number;
  };
}

const DEFAULT_HEADCOUNT_CONFIG: HeadcountConfig = {
  defaultManpower: {
    'Gd.01': { 'Shift 1': 4, 'Shift 2': 3, 'Shift 3': 1 },
    'Gd.02': { 'Shift 1': 6, 'Shift 2': 5, 'Shift 3': 1 },
    'Gd.03': { 'Shift 1': 3, 'Shift 2': 3, 'Shift 3': 1 },
    'Gd.04': { 'Shift 1': 4, 'Shift 2': 4, 'Shift 3': 1 },
    'Gd.05': { 'Shift 1': 6, 'Shift 2': 5, 'Shift 3': 3 },
    'Gd.06': { 'Shift 1': 4, 'Shift 2': 3, 'Shift 3': null },
    'Gd.08': { 'Shift 1': 4, 'Shift 2': 3, 'Shift 3': null },
    'Gd.09': { 'Shift 1': null, 'Shift 2': null, 'Shift 3': null },
    'Gd.10': { 'Shift 1': 6, 'Shift 2': 5, 'Shift 3': 5 },
    'Gd.11': { 'Shift 1': 6, 'Shift 2': 5, 'Shift 3': 5 },
    'Gd.12': { 'Shift 1': 3, 'Shift 2': 3, 'Shift 3': 1 },
    'Gd.13': { 'Shift 1': 3, 'Shift 2': 4, 'Shift 3': 2 },
    'Gd.14': { 'Shift 1': 5, 'Shift 2': 5, 'Shift 3': 3 },
  },
  dateOverrides: [],
  thresholds: {
    lowKgPerMan: 5000,
    idleTxPerMan: 25,
    heavyKgPerTx: 2000,
  },
};

function loadHeadcountConfig(): HeadcountConfig {
  try {
    if (fs.existsSync(HEADCOUNT_JSON_PATH)) {
      const raw = JSON.parse(fs.readFileSync(HEADCOUNT_JSON_PATH, 'utf-8'));
      return {
        defaultManpower: {
          ...DEFAULT_HEADCOUNT_CONFIG.defaultManpower,
          ...(raw.defaultManpower || {}),
        },
        dateOverrides: Array.isArray(raw.dateOverrides) ? raw.dateOverrides : [],
        thresholds: {
          ...DEFAULT_HEADCOUNT_CONFIG.thresholds,
          ...(raw.thresholds || {}),
        },
      };
    }
  } catch (e) {
    console.warn('Failed to read mb51_headcount.json, using default:', e);
  }
  return DEFAULT_HEADCOUNT_CONFIG;
}

function loadProductivityDataset() {
  if (!fs.existsSync(PRODUCTIVITY_JSON_PATH)) {
    return null;
  }
  return JSON.parse(fs.readFileSync(PRODUCTIVITY_JSON_PATH, 'utf-8'));
}

function sanitizeProductivityDataset(dataset: any) {
  if (!dataset || !Array.isArray(dataset.records)) return dataset;

  const records = dataset.records.filter((r: any) => !String(r.tanggal || '').startsWith('2025'));
  const hourlyRecords = Array.isArray(dataset.hourlyRecords)
    ? dataset.hourlyRecords.filter(
        (h: any) => h.dateMode === 'tanggal_kerja' && !String(h.tanggal || '').startsWith('2025')
      )
    : [];

  const deriveDates = (mode: 'posting_date' | 'tanggal_kerja', existingList: unknown) => {
    const set = new Set<string>(Array.isArray(existingList) ? existingList.map(String) : []);
    for (const r of records) {
      if (r.dateMode === mode && r.tanggal) set.add(String(r.tanggal));
    }
    return Array.from(set).filter((d) => d && !d.startsWith('2025')).sort();
  };

  return {
    ...dataset,
    totalRowsRead: records.length,
    postingDates: deriveDates('posting_date', dataset.postingDates),
    tanggalKerjaDates: deriveDates('tanggal_kerja', dataset.tanggalKerjaDates),
    records,
    hourlyRecords,
  };
}

function loadExistingProductivityDataset(db: any) {
  if (db) {
    try {
      const row = db.prepare("SELECT dataset FROM productivity_data WHERE data_key = 'current' LIMIT 1").get() as any;
      if (row?.dataset) return JSON.parse(row.dataset);
    } catch {}
  }
  return loadProductivityDataset();
}

function mergeProductivityDatasets(existingDataset: any, incomingDataset: any) {
  if (!existingDataset || !Array.isArray(existingDataset.records)) {
    return sanitizeProductivityDataset(incomingDataset);
  }

  // Kunci replace per (dateMode|tanggal) agar Shift 3 dini hari H-1 tidak menghapus posting_date H-1 eksisting.
  const incomingKeys = new Set<string>();
  for (const r of incomingDataset.records) {
    if (r.tanggal && !String(r.tanggal).startsWith('2025')) {
      incomingKeys.add(`${r.dateMode || ''}|${r.tanggal}`);
    }
  }

  const mergedRecords = existingDataset.records.filter(
    (r: any) => !incomingKeys.has(`${r.dateMode || ''}|${r.tanggal}`) && !String(r.tanggal || '').startsWith('2025')
  );
  mergedRecords.push(...incomingDataset.records.filter((r: any) => !String(r.tanggal || '').startsWith('2025')));

  const existingHourly = (Array.isArray(existingDataset.hourlyRecords) ? existingDataset.hourlyRecords : []).filter(
    (hb: any) => hb.dateMode === 'tanggal_kerja'
  );
  const incomingHourly = (Array.isArray(incomingDataset.hourlyRecords) ? incomingDataset.hourlyRecords : []).filter(
    (hb: any) => hb.dateMode === 'tanggal_kerja'
  );
  const mergedHourly = existingHourly.filter(
    (hb: any) => !incomingKeys.has(`${hb.dateMode || ''}|${hb.tanggal}`) && !String(hb.tanggal || '').startsWith('2025')
  );
  mergedHourly.push(...incomingHourly.filter((hb: any) => !String(hb.tanggal || '').startsWith('2025')));

  const datesFor = (mode: 'posting_date' | 'tanggal_kerja') =>
    Array.from(new Set(mergedRecords.filter((r: any) => r.dateMode === mode && r.tanggal).map((r: any) => String(r.tanggal)))).sort();

  return {
    sourceFile: incomingDataset.sourceFile || existingDataset.sourceFile || 'SAP_MB51_Export.xlsx',
    lastUpdated: incomingDataset.lastUpdated || new Date().toISOString(),
    totalRowsRead: (existingDataset.totalRowsRead || 0) + (incomingDataset.totalRowsRead || 0),
    postingDates: datesFor('posting_date'),
    tanggalKerjaDates: datesFor('tanggal_kerja'),
    records: mergedRecords,
    hourlyRecords: mergedHourly,
  };
}

async function persistHeadcountConfig(config: HeadcountConfig) {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(HEADCOUNT_JSON_PATH, JSON.stringify(config, null, 2), 'utf-8');
  } catch (e) {
    console.warn('Headcount JSON write skipped (read-only/cloud):', e);
  }

  const db = getLocalDb();
  if (db) {
    try {
      db.prepare(`
        INSERT INTO productivity_data (data_key, headcount, last_updated)
        VALUES ('current', ?, CURRENT_TIMESTAMP)
        ON CONFLICT(data_key) DO UPDATE SET
          headcount = excluded.headcount,
          last_updated = excluded.last_updated
      `).run(JSON.stringify(config));
    } catch (e) {
      console.warn('SQLite save headcount warning:', e);
    }
  }

  if (isSupabaseConfigured && supabase) {
    const { error } = await supabase.from('productivity_data').upsert({
      data_key: 'current',
      headcount: config,
      last_updated: new Date().toISOString(),
    }, { onConflict: 'data_key' });
    if (error) {
      throw new Error(`Gagal menyimpan headcount ke Supabase: ${error.message || JSON.stringify(error)}`);
    }
  }
}

export async function GET(request: Request) {
  const auth = await requireAuth(request);
  if (!isAuthContext(auth)) return auth;

  const url = new URL(request.url);
  const isDiagnostic = url.searchParams.get('check') === '1' || url.searchParams.get('diagnostic') === '1';

  // Mode diagnostik: hanya untuk Administrator / Pengelola User
  if (isDiagnostic) {
    if (auth.user.role !== 'admin' && !hasPermission(auth, 'canManageUsers')) {
      return NextResponse.json(
        { success: false, error: 'Akses ditolak: Mode diagnostik hanya untuk Administrator.' },
        { status: 403 }
      );
    }

    const diag: Record<string, any> = {
      timestamp: new Date().toISOString(),
      environment: {
        isCloudDeploy: Boolean(process.env.VERCEL || process.env.VERCEL_ENV || process.env.ENABLE_SUPABASE === 'true'),
        nodeEnv: process.env.NODE_ENV,
        isSupabaseConfigured,
        hasSupabaseUrl: Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL),
        hasServiceRoleKey: Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY),
        hasAnySupabaseKey: Boolean(
          process.env.SUPABASE_SERVICE_ROLE_KEY ||
          process.env.SUPABASE_SERVICE_KEY ||
          process.env.SUPABASE_KEY ||
          process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
          process.env.SUPABASE_ANON_KEY
        ),
      },
      tables: {},
      summary: '',
    };

    if (!isSupabaseConfigured || !supabase) {
      diag.summary = 'Supabase BELUM terkonfigurasi. Pastikan NEXT_PUBLIC_SUPABASE_URL dan SUPABASE_SERVICE_ROLE_KEY sudah diset di Vercel Environment Variables.';
      return NextResponse.json({ success: false, diagnostic: diag });
    }

    try {
      const { data, error } = await supabase.from('productivity_data').select('data_key, last_updated').limit(1);
      diag.tables.productivity_data = error
        ? { exists: false, error: error.message, code: error.code }
        : { exists: true, rowCount: data?.length ?? 0 };
    } catch (e: any) {
      diag.tables.productivity_data = { exists: false, exception: e?.message };
    }

    try {
      const { data, error } = await supabase.from('warehouse_snapshots').select('snapshot_key, audit_sloc_data, sto_data, nc_progress_data').limit(1);
      diag.tables.warehouse_snapshots = error
        ? { exists: false, error: error.message, code: error.code }
        : { exists: true, hasAuditSLocCol: true, rowCount: data?.length ?? 0 };
    } catch (e: any) {
      diag.tables.warehouse_snapshots = { exists: false, exception: e?.message };
    }

    try {
      const { data, error } = await supabase.from('roles').select('id, key').limit(1);
      diag.tables.roles = error
        ? { exists: false, error: error.message }
        : { exists: true, rowCount: data?.length ?? 0 };
    } catch (e: any) {
      diag.tables.roles = { exists: false, exception: e?.message };
    }

    const allOk = Boolean(diag.tables.productivity_data?.exists && diag.tables.warehouse_snapshots?.exists);
    diag.summary = allOk
      ? 'Database Supabase SIAP. Tabel productivity_data dan warehouse_snapshots terdeteksi.'
      : 'Tabel Supabase BELUM LENGKAP. Silakan jalankan script supabase/supabase_master_migration.sql di Supabase SQL Editor.';

    return NextResponse.json({ success: allOk, diagnostic: diag });
  }

  // Otorisasi melihat modul produktivitas (role lama dengan viewProductivity undefined tetap diizinkan sesuai UI)
  if (
    auth.user.role !== 'admin' &&
    (!auth.permissions || auth.permissions.viewProductivity === false)
  ) {
    return NextResponse.json(
      { success: false, error: 'Akses ditolak: Anda tidak memiliki izin untuk melihat modul Produktivitas.' },
      { status: 403 }
    );
  }

  try {
    const { searchParams } = new URL(request.url);
    const onlyHourly = searchParams.get('only_hourly') === 'true';
    const includeHourly = searchParams.get('include_hourly') !== 'false';

    const buildProductivityResponse = (
      dataset: any,
      headcount: HeadcountConfig,
      source: string
    ) => {
      if (onlyHourly) {
        return NextResponse.json(
          {
            success: true,
            hourlyRecords: dataset?.hourlyRecords || [],
            source,
          },
          { headers: NO_CACHE_HEADERS }
        );
      }

      const responseDataset =
        includeHourly || !dataset
          ? dataset
          : { ...dataset, hourlyRecords: [] };

      return NextResponse.json(
        {
          success: true,
          dataset: responseDataset,
          headcount,
          hourlyOmitted: !includeHourly && Boolean(dataset),
          hasHourlyRecords: Array.isArray(dataset?.hourlyRecords) && dataset.hourlyRecords.length > 0,
          source,
        },
        { headers: NO_CACHE_HEADERS }
      );
    };

    // 1. Supabase Cloud (Primary jika aktif)
    if (isSupabaseConfigured && supabase) {
      try {
        const selectCols = onlyHourly ? 'dataset' : 'dataset, headcount, last_updated';
        const { data: supaRow } = await supabase
          .from('productivity_data')
          .select(selectCols)
          .eq('data_key', 'current')
          .maybeSingle();

        const rowAny = supaRow as any;
        if (rowAny && rowAny.dataset) {
          const rawDataset = typeof rowAny.dataset === 'string' ? JSON.parse(rowAny.dataset) : rowAny.dataset;
          const dataset = sanitizeProductivityDataset(rawDataset);
          const headcount = onlyHourly
            ? DEFAULT_HEADCOUNT_CONFIG
            : (rowAny.headcount
              ? (typeof rowAny.headcount === 'string' ? JSON.parse(rowAny.headcount) : rowAny.headcount)
              : loadHeadcountConfig());

          return buildProductivityResponse(dataset, headcount, 'supabase');
        }
      } catch (supaErr) {
        console.warn('Supabase productivity read warning:', supaErr);
      }
    }

    // 2. SQLite Database Lokal
    const db = getLocalDb();
    if (db) {
      try {
        const row = db.prepare("SELECT dataset, headcount, last_updated FROM productivity_data WHERE data_key = 'current' LIMIT 1").get() as any;
        if (row && row.dataset) {
          const rawDataset = JSON.parse(row.dataset);
          const dataset = sanitizeProductivityDataset(rawDataset);
          const headcount = onlyHourly
            ? DEFAULT_HEADCOUNT_CONFIG
            : (row.headcount ? JSON.parse(row.headcount) : loadHeadcountConfig());
          return buildProductivityResponse(dataset, headcount, 'sqlite');
        }
      } catch (sqlErr) {
        console.warn('SQLite productivity read warning:', sqlErr);
      }
    }

    // 3. Fallback File JSON Lokal
    const rawDataset = loadProductivityDataset();
    const dataset = sanitizeProductivityDataset(rawDataset);
    const headcount = loadHeadcountConfig();

    // Auto-seed ke Supabase jika di cloud deploy tabel productivity_data masih kosong dan ada data valid
    if (dataset && Array.isArray(dataset.records) && dataset.records.length > 0 && isSupabaseConfigured && supabase) {
      try {
        await supabase.from('productivity_data').upsert({
          data_key: 'current',
          dataset,
          headcount,
          last_updated: new Date().toISOString(),
        }, { onConflict: 'data_key' });
        console.log('[SUPABASE] Auto-seed dataset produktivitas MB51 ke Supabase berhasil');
      } catch (seedErr) {
        console.warn('[SUPABASE] Auto-seed warning:', seedErr);
      }
    }

    return buildProductivityResponse(dataset, headcount, 'json_file');
  } catch (err: any) {
    console.error('Error loading MB51 productivity data:', err);
    return NextResponse.json(
      { success: false, error: err?.message || 'Gagal memuat data produktivitas MB51' },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  const originErr = rejectCrossOrigin(request);
  if (originErr) return originErr;

  const auth = await requireAuth(request);
  if (!isAuthContext(auth)) return auth;

  const contentType = request.headers.get('content-type') || '';

  try {
    // 1. JSON body -> Save Headcount Config or Reset Default
    if (contentType.includes('application/json')) {
      const body = await request.json();
      if (body.action === 'reset_headcount' || (body.action === 'save_headcount' && body.headcount)) {
        if (
          auth.user.role !== 'admin' &&
          !hasPermission(auth, 'canManageCapacity') &&
          !hasPermission(auth, 'canManageUsers')
        ) {
          return NextResponse.json(
            { success: false, error: 'Akses ditolak: Hanya Administrator atau Pengelola Kapasitas yang dapat mengubah konfigurasi headcount.' },
            { status: 403 }
          );
        }

        const nextConfig: HeadcountConfig =
          body.action === 'reset_headcount'
            ? DEFAULT_HEADCOUNT_CONFIG
            : {
                defaultManpower: {
                  ...DEFAULT_HEADCOUNT_CONFIG.defaultManpower,
                  ...(body.headcount.defaultManpower || {}),
                },
                dateOverrides: Array.isArray(body.headcount.dateOverrides) ? body.headcount.dateOverrides : [],
                thresholds: {
                  ...DEFAULT_HEADCOUNT_CONFIG.thresholds,
                  ...(body.headcount.thresholds || {}),
                },
              };

        await persistHeadcountConfig(nextConfig);
        return NextResponse.json({ success: true, headcount: nextConfig });
      }

      if (body.action === 'save_dataset' || body.dataset) {
        if (
          !hasProductivityUploadPermission(auth.user.role, auth.permissions) &&
          !hasPermission(auth, 'canUploadPipe')
        ) {
          return NextResponse.json(
            { success: false, error: 'Akses ditolak: Anda tidak memiliki izin untuk menyimpan dataset produktivitas.' },
            { status: 403 }
          );
        }

        const incomingDataset = body.dataset;
        if (!incomingDataset || !Array.isArray(incomingDataset.records) || incomingDataset.records.length === 0) {
          return NextResponse.json(
            { success: false, error: 'Dataset MB51 kosong atau tidak memuat transaksi yang valid' },
            { status: 400 }
          );
        }

        // Ambil dataset eksisting untuk proses merge cerdas
        let existingDataset: any = null;
        if (isSupabaseConfigured && supabase) {
          try {
            const { data: supaRow } = await supabase
              .from('productivity_data')
              .select('dataset')
              .eq('data_key', 'current')
              .maybeSingle();
            if (supaRow?.dataset) {
              existingDataset = typeof supaRow.dataset === 'string' ? JSON.parse(supaRow.dataset) : supaRow.dataset;
            }
          } catch {}
        }
        const db = getLocalDb();
        if (!existingDataset) {
          existingDataset = loadExistingProductivityDataset(db);
        }

        const finalDataset = body.replace
          ? sanitizeProductivityDataset(incomingDataset)
          : mergeProductivityDatasets(existingDataset, incomingDataset);

        // 1. Simpan ke JSON Lokal jika bisa
        try {
          fs.mkdirSync(DATA_DIR, { recursive: true });
          fs.writeFileSync(PRODUCTIVITY_JSON_PATH, JSON.stringify(finalDataset, null, 2), 'utf-8');
        } catch (e) {
          console.warn('Filesystem write warning:', e);
        }

        // 2. Simpan ke SQLite
        if (db) {
          try {
            db.prepare(`
              INSERT INTO productivity_data (data_key, dataset, last_updated)
              VALUES ('current', ?, CURRENT_TIMESTAMP)
              ON CONFLICT(data_key) DO UPDATE SET
                dataset = excluded.dataset,
                last_updated = excluded.last_updated
            `).run(JSON.stringify(finalDataset));
          } catch (e) {
            console.warn('SQLite save dataset warning:', e);
          }
        }

        // 3. Simpan ke Supabase
        let supaErrorDetail: string | null = null;
        if (isSupabaseConfigured && supabase) {
          try {
            const { error: supaErr } = await supabase.from('productivity_data').upsert({
              data_key: 'current',
              dataset: finalDataset,
              last_updated: new Date().toISOString(),
            }, { onConflict: 'data_key' });
            if (supaErr) {
              console.error('Supabase save dataset error:', supaErr);
              supaErrorDetail = supaErr.message || JSON.stringify(supaErr);
            }
          } catch (e: any) {
            console.warn('Supabase save dataset warning:', e);
            supaErrorDetail = e?.message || 'Exception during Supabase save';
          }
        }

        if (supaErrorDetail) {
          return NextResponse.json(
            {
              success: false,
              error: `Gagal menyimpan dataset produktivitas ke Supabase: ${supaErrorDetail}`,
              persisted: {
                supabase: `error: ${supaErrorDetail}`,
                sqlite: db ? 'saved' : 'skipped',
              },
            },
            { status: 500 }
          );
        }

        const persisted = {
          supabase: isSupabaseConfigured ? 'saved' : 'not_configured',
          sqlite: db ? 'saved' : 'skipped',
        };

        if (body.minimalResponse === true) {
          return NextResponse.json({
            success: true,
            totalRowsRead: finalDataset.totalRowsRead,
            postingDates: finalDataset.postingDates,
            tanggalKerjaDates: finalDataset.tanggalKerjaDates,
            persisted,
          });
        }

        return NextResponse.json({
          success: true,
          dataset: finalDataset,
          persisted,
        });
      }

      return NextResponse.json({ success: false, error: 'Action tidak dikenali' }, { status: 400 });
    }

    // 2. Multipart Form Data -> Upload File MB51 (.xlsx / .xls / .csv)
    if (contentType.includes('multipart/form-data')) {
      if (
        !hasProductivityUploadPermission(auth.user.role, auth.permissions) &&
        !hasPermission(auth, 'canUploadPipe')
      ) {
        return NextResponse.json(
          { success: false, error: 'Akses ditolak: Anda tidak memiliki izin untuk mengunggah file produktivitas MB51.' },
          { status: 403 }
        );
      }

      const formData = await request.formData();
      const file = formData.get('file') as File | null;
      if (!file) {
        return NextResponse.json({ success: false, error: 'File tidak ditemukan pada request' }, { status: 400 });
      }

      // Validasi batas ukuran file (maksimal 25 MB)
      if (file.size > 25 * 1024 * 1024) {
        return NextResponse.json(
          { success: false, error: `Ukuran file (${(file.size / (1024 * 1024)).toFixed(1)} MB) melebihi batas maksimal 25 MB.` },
          { status: 400 }
        );
      }

      const ext = path.extname(file.name).toLowerCase();
      if (!['.xlsx', '.xls', '.csv', '.tsv', '.txt'].includes(ext)) {
        return NextResponse.json(
          { success: false, error: 'Format file harus .xlsx, .xls, .csv, .tsv, atau .txt (Export SAP MB51)' },
          { status: 400 }
        );
      }

      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'spindo-mb51-'));
      const tmpInputPath = path.join(tmpDir, file.name.replace(/[^a-zA-Z0-9._ -]/g, '_'));
      const tmpOutputPath = path.join(tmpDir, 'output.json');

      try {
        const arrayBuffer = await file.arrayBuffer();
        fs.writeFileSync(tmpInputPath, Buffer.from(arrayBuffer));

        await execFileAsync(
          'python',
          ['-I', PARSER_SCRIPT_PATH, '--input', tmpInputPath, '--output', tmpOutputPath],
          { timeout: 180000, maxBuffer: 10 * 1024 * 1024 }
        );

        if (!fs.existsSync(tmpOutputPath)) {
          throw new Error('Parser tidak menghasilkan output data yang valid');
        }

        const incomingParsed = JSON.parse(fs.readFileSync(tmpOutputPath, 'utf-8'));
        const db = getLocalDb();
        let existingDataset = loadExistingProductivityDataset(db);
        if (!existingDataset && isSupabaseConfigured && supabase) {
          try {
            const { data: supaRow } = await supabase.from('productivity_data').select('dataset').eq('data_key', 'current').maybeSingle();
            if (supaRow?.dataset) {
              existingDataset = typeof supaRow.dataset === 'string' ? JSON.parse(supaRow.dataset) : supaRow.dataset;
            }
          } catch {}
        }
        const dataset = mergeProductivityDatasets(existingDataset, incomingParsed);

        try {
          fs.mkdirSync(DATA_DIR, { recursive: true });
          fs.writeFileSync(PRODUCTIVITY_JSON_PATH, JSON.stringify(dataset, null, 2), 'utf-8');
        } catch (fsErr) {
          console.warn('Filesystem write skipped (read-only/cloud):', fsErr);
        }
        const headcount = loadHeadcountConfig();

        // Simpan ke SQLite
        if (db) {
          try {
            db.prepare(`
              INSERT INTO productivity_data (data_key, dataset, headcount, last_updated)
              VALUES ('current', ?, ?, CURRENT_TIMESTAMP)
              ON CONFLICT(data_key) DO UPDATE SET
                dataset = excluded.dataset,
                last_updated = excluded.last_updated
            `).run(JSON.stringify(dataset), JSON.stringify(headcount));
          } catch (e) {
            console.warn('SQLite save productivity dataset warning:', e);
          }
        }

        // Simpan ke Supabase
        let supaErrorDetail: string | null = null;
        if (isSupabaseConfigured && supabase) {
          try {
            const { error: supaErr } = await supabase.from('productivity_data').upsert({
              data_key: 'current',
              dataset,
              headcount,
              last_updated: new Date().toISOString(),
            }, { onConflict: 'data_key' });
            if (supaErr) {
              console.error('Supabase save productivity dataset warning:', supaErr);
              supaErrorDetail = supaErr.message || JSON.stringify(supaErr);
            }
          } catch (e: any) {
            console.warn('Supabase save productivity dataset warning:', e);
            supaErrorDetail = e?.message || 'Exception during Supabase save';
          }
        }

        if (supaErrorDetail) {
          return NextResponse.json(
            {
              success: false,
              error: `Gagal menyimpan dataset produktivitas ke Supabase: ${supaErrorDetail}`,
              persisted: { supabase: `error: ${supaErrorDetail}` },
            },
            { status: 500 }
          );
        }

        return NextResponse.json({
          success: true,
          dataset,
          headcount,
          persisted: {
            supabase: isSupabaseConfigured ? 'saved' : 'not_configured',
          },
        });
      } finally {
        try {
          fs.rmSync(tmpDir, { recursive: true, force: true });
        } catch {
          // ignore cleanup error
        }
      }
    }

    return NextResponse.json({ success: false, error: 'Tipe konten (Content-Type) tidak didukung.' }, { status: 400 });
  } catch (err: any) {
    console.error('Error in POST /api/productivity:', err);
    return NextResponse.json(
      {
        success: false,
        error: contentType.includes('application/json')
          ? (err?.message || 'Terjadi kesalahan saat menyimpan data produktivitas.')
          : 'Terjadi kesalahan saat memproses data SAP MB51. Silakan periksa format file.',
      },
      { status: 500 }
    );
  }
}

export async function DELETE(request: Request) {
  const originErr = rejectCrossOrigin(request);
  if (originErr) return originErr;

  const auth = await requireAuth(request);
  if (!isAuthContext(auth)) return auth;

  // Wajibkan izin kelola user (admin) atau kelola kapasitas untuk menghapus data produktivitas
  if (
    auth.user.role !== 'admin' &&
    !hasPermission(auth, 'canManageUsers') &&
    !hasPermission(auth, 'canManageCapacity')
  ) {
    return NextResponse.json(
      { success: false, error: 'Akses ditolak: Hanya Administrator atau Pengelola Kapasitas yang dapat menghapus data produktivitas.' },
      { status: 403 }
    );
  }

  try {
    const { searchParams } = new URL(request.url);
    const dateParam = searchParams.get('date');
    const confirm = searchParams.get('confirm');

    const cleanDate = dateParam ? dateParam.trim().replace(/^snap_/, '') : null;
    const isSingleDateDelete = Boolean(cleanDate && cleanDate !== '' && cleanDate !== 'latest' && cleanDate !== 'ALL');

    // Jika ingin mereset seluruh data, wajibkan parameter confirm=CONFIRM_DELETE_ALL
    if (!isSingleDateDelete && confirm !== 'CONFIRM_DELETE_ALL') {
      return NextResponse.json(
        {
          success: false,
          error: 'Penghapusan seluruh riwayat produktivitas memerlukan parameter confirm=CONFIRM_DELETE_ALL.',
        },
        { status: 400 }
      );
    }

    const emptyDataset = {
      sourceFile: '',
      lastUpdated: new Date().toISOString(),
      totalRowsRead: 0,
      postingDates: [],
      tanggalKerjaDates: [],
      records: [],
      hourlyRecords: [],
    };

    let targetDataset = emptyDataset;

    if (isSingleDateDelete && cleanDate) {
      // Ambil dataset yang ada saat ini
      let currentDataset: any = null;
      const db = getLocalDb();
      if (db) {
        try {
          const row = db.prepare("SELECT dataset FROM productivity_data WHERE data_key = 'current' LIMIT 1").get() as any;
          if (row?.dataset) {
            currentDataset = typeof row.dataset === 'string' ? JSON.parse(row.dataset) : row.dataset;
          }
        } catch (e) {
          console.warn('SQLite read error during DELETE:', e);
        }
      }

      if (!currentDataset && isSupabaseConfigured && supabase) {
        try {
          const { data } = await supabase.from('productivity_data').select('dataset').eq('data_key', 'current').maybeSingle();
          if (data?.dataset) {
            currentDataset = typeof data.dataset === 'string' ? JSON.parse(data.dataset) : data.dataset;
          }
        } catch (e) {
          console.warn('Supabase read error during DELETE:', e);
        }
      }

      if (!currentDataset) {
        currentDataset = loadProductivityDataset();
      }

      if (currentDataset && Array.isArray(currentDataset.records)) {
        const filteredRecords = currentDataset.records.filter((r: any) => r.tanggal !== cleanDate);
        const filteredHourly = Array.isArray(currentDataset.hourlyRecords)
          ? currentDataset.hourlyRecords.filter((h: any) => h.tanggal !== cleanDate)
          : [];
        const postingDates = (currentDataset.postingDates || []).filter((d: string) => d !== cleanDate);
        const tanggalKerjaDates = (currentDataset.tanggalKerjaDates || []).filter((d: string) => d !== cleanDate);

        targetDataset = {
          sourceFile: currentDataset.sourceFile || '',
          lastUpdated: new Date().toISOString(),
          totalRowsRead: filteredRecords.length,
          postingDates,
          tanggalKerjaDates,
          records: filteredRecords,
          hourlyRecords: filteredHourly,
        };
      }
    }

    // 1. Simpan ke file JSON lokal
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      fs.writeFileSync(PRODUCTIVITY_JSON_PATH, JSON.stringify(targetDataset, null, 2), 'utf-8');
    } catch (e) {
      console.warn('Filesystem write warning during DELETE:', e);
    }

    // 2. Simpan ke SQLite
    const db = getLocalDb();
    if (db) {
      try {
        db.prepare(`
          INSERT INTO productivity_data (data_key, dataset, last_updated)
          VALUES ('current', ?, CURRENT_TIMESTAMP)
          ON CONFLICT(data_key) DO UPDATE SET
            dataset = excluded.dataset,
            last_updated = excluded.last_updated
        `).run(JSON.stringify(targetDataset));
      } catch (e) {
        console.warn('SQLite save error during DELETE:', e);
      }
    }

    // 3. Simpan ke Supabase jika terkonfigurasi
    if (isSupabaseConfigured && supabase) {
      try {
        await supabase.from('productivity_data').upsert({
          data_key: 'current',
          dataset: targetDataset,
          last_updated: new Date().toISOString(),
        }, { onConflict: 'data_key' });
      } catch (e) {
        console.warn('Supabase save error during DELETE:', e);
      }
    }

    return NextResponse.json({
      success: true,
      message: isSingleDateDelete
        ? `Data produktivitas tanggal ${cleanDate} berhasil dihapus.`
        : 'Semua data transaksi produktivitas berhasil direset.',
      deletedDate: isSingleDateDelete ? cleanDate : null,
      remainingRows: targetDataset.totalRowsRead,
      dataset: targetDataset,
    });
  } catch (err: any) {
    console.error('Error in DELETE /api/productivity:', err);
    return NextResponse.json(
      { success: false, error: 'Terjadi kesalahan pada server saat menghapus data produktivitas.' },
      { status: 500 }
    );
  }
}

