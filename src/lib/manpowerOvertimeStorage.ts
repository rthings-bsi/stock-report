// Server-side persistence & safe credential resolution for ShiftApp Manpower & Overtime Sync.
// Reuses existing `productivity_data` table (Supabase cloud & SQLite local) with dedicated keys:
//   - `manpower_ot_current` : synced ShiftApp dataset + public sync metadata
//   - `manpower_ot_auth`    : stored `shift-auth-token` cookie (NEVER returned to client)
//   - `manpower_ot_config`  : user-editable formula parameters (Required MP, Budget OT, Tariff, Attendance)

import fs from 'fs';
import os from 'os';
import path from 'path';
import { supabase, isSupabaseConfigured } from '@/lib/supabase';
import {
  SHIFTAPP_SUPERVISOR_URL,
  cleanShiftAppToken,
  decodeJwtExpiryIso,
} from '@/lib/shiftAppClient';
import type {
  ActualOvertimeStore,
  AutoOutboundMonthMap,
  ManpowerOvertimeConfig,
  ManpowerOvertimeDataset,
  ManpowerOvertimeSyncMeta,
  MonthlyActualOvertime,
  ShiftAppCookieSource,
} from '@/types/manpowerOvertime';

const DATA_KEY = 'manpower_ot_current';
const AUTH_KEY = 'manpower_ot_auth';
const CONFIG_KEY = 'manpower_ot_config';
const ACTUALS_KEY = 'manpower_ot_actuals';
const OTD_DATA_KEY = 'otd_smartsms_current';
const LOCAL_JSON_PATH = path.join(process.cwd(), 'data', 'manpower_overtime.json');

interface StoredShiftAppAuth {
  authToken?: string;
  updatedAt?: string;
  updatedBy?: string;
}

export const DEFAULT_MANPOWER_OT_CONFIG: ManpowerOvertimeConfig = {
  autoSyncEnabled: true,
  autoSyncIntervalMinutes: 30,
  defaultRequiredManpower: null,
  defaultRequiredBySection: {},
  defaultHourlyOtRateRp: null,
  monthlyParams: {},
};

let localDbCache: any = null;
function getLocalDb() {
  if (!localDbCache) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const dbModule = require('@/lib/db');
      const resolved = dbModule?.default !== undefined ? dbModule.default : dbModule;
      if (resolved && typeof resolved.prepare === 'function') {
        localDbCache = resolved;
      }
    } catch {
      localDbCache = null;
    }
  }
  return localDbCache;
}

function safeJsonParse<T>(val: unknown): T | null {
  if (!val) return null;
  if (typeof val === 'object') return val as T;
  if (typeof val === 'string') {
    try {
      return JSON.parse(val) as T;
    } catch {
      return null;
    }
  }
  return null;
}

function readLocalRaeShiftAppToken(): string | null {
  // Local dev convenience ONLY (never executed on Vercel/cloud)
  if (process.env.VERCEL || process.env.VERCEL_ENV) return null;

  const candidatePaths: string[] = [];
  if (process.env.SHIFTAPP_ENV_FILE) {
    candidatePaths.push(process.env.SHIFTAPP_ENV_FILE);
  }

  const raeScriptsRoot = path.join(os.homedir(), '.reverse-api', 'runs', 'scripts');
  try {
    if (fs.existsSync(raeScriptsRoot)) {
      const entries = fs
        .readdirSync(raeScriptsRoot, { withFileTypes: true })
        .filter((e) => e.isDirectory())
        .map((e) => {
          const envFile = path.join(raeScriptsRoot, e.name, '.env');
          const mtime = fs.existsSync(envFile) ? fs.statSync(envFile).mtimeMs : 0;
          return { envFile, mtime };
        })
        .filter((x) => x.mtime > 0)
        .sort((a, b) => b.mtime - a.mtime);

      for (const item of entries) {
        candidatePaths.push(item.envFile);
      }
    }
  } catch {
    // Ignore permission issues
  }

  for (const envPath of candidatePaths) {
    try {
      if (!fs.existsSync(envPath)) continue;
      const lines = fs.readFileSync(envPath, 'utf-8').split(/\r?\n/);
      for (const raw of lines) {
        const line = raw.trim();
        if (!line || line.startsWith('#') || !line.includes('=')) continue;
        const eqIdx = line.indexOf('=');
        const k = line.slice(0, eqIdx).trim();
        const v = line.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, '');
        if (k === 'SHIFTAPP_AUTH_TOKEN' && v && !v.includes('your_shift_auth_token')) {
          return cleanShiftAppToken(v);
        }
      }
    } catch {
      // Try next file
    }
  }
  return null;
}

async function readProductivityKey<T>(
  dataKey: string,
  column: 'dataset' | 'headcount'
): Promise<T | null> {
  if (isSupabaseConfigured && supabase) {
    try {
      const { data, error } = await supabase
        .from('productivity_data')
        .select(column)
        .eq('data_key', dataKey)
        .maybeSingle();
      if (!error && data) {
        const val = (data as Record<string, unknown>)[column];
        if (val) return safeJsonParse<T>(val);
      }
    } catch (err) {
      console.warn(`[ManpowerOT] Supabase read warning (${dataKey}):`, err);
    }
  }

  const db = getLocalDb();
  if (db) {
    try {
      const row = db
        .prepare(`SELECT ${column} FROM productivity_data WHERE data_key = ? LIMIT 1`)
        .get(dataKey) as Record<string, unknown> | undefined;
      if (row?.[column]) return safeJsonParse<T>(row[column]);
    } catch (err) {
      console.warn(`[ManpowerOT] SQLite read warning (${dataKey}):`, err);
    }
  }

  return null;
}

async function writeProductivityKey(
  dataKey: string,
  payload: { dataset?: unknown; headcount?: unknown }
): Promise<void> {
  const nowIso = new Date().toISOString();

  if (isSupabaseConfigured && supabase) {
    const upsertRow: Record<string, unknown> = {
      data_key: dataKey,
      last_updated: nowIso,
    };
    if (payload.dataset !== undefined) upsertRow.dataset = payload.dataset;
    if (payload.headcount !== undefined) upsertRow.headcount = payload.headcount;
    const { error } = await supabase
      .from('productivity_data')
      .upsert(upsertRow, { onConflict: 'data_key' });
    if (error) {
      console.error(`[ManpowerOT] Supabase write error (${dataKey}):`, error.message);
      throw new Error('Gagal menyimpan data Manpower & Overtime ke Supabase.');
    }
  }

  const db = getLocalDb();
  if (db) {
    const dsJson = payload.dataset !== undefined ? JSON.stringify(payload.dataset) : null;
    const hcJson = payload.headcount !== undefined ? JSON.stringify(payload.headcount) : null;
    if (dsJson !== null && hcJson !== null) {
      db.prepare(`
        INSERT INTO productivity_data (data_key, dataset, headcount, last_updated)
        VALUES (?, ?, ?, CURRENT_TIMESTAMP)
        ON CONFLICT(data_key) DO UPDATE SET
          dataset = excluded.dataset,
          headcount = excluded.headcount,
          last_updated = CURRENT_TIMESTAMP
      `).run(dataKey, dsJson, hcJson);
    } else if (dsJson !== null) {
      db.prepare(`
        INSERT INTO productivity_data (data_key, dataset, last_updated)
        VALUES (?, ?, CURRENT_TIMESTAMP)
        ON CONFLICT(data_key) DO UPDATE SET
          dataset = excluded.dataset,
          last_updated = CURRENT_TIMESTAMP
      `).run(dataKey, dsJson);
    } else if (hcJson !== null) {
      db.prepare(`
        INSERT INTO productivity_data (data_key, headcount, last_updated)
        VALUES (?, ?, CURRENT_TIMESTAMP)
        ON CONFLICT(data_key) DO UPDATE SET
          headcount = excluded.headcount,
          last_updated = CURRENT_TIMESTAMP
      `).run(dataKey, hcJson);
    }
  }
}

export async function saveShiftAppAuthToken(
  authToken: string | null,
  updatedBy: string
): Promise<void> {
  const next: StoredShiftAppAuth = {
    authToken: authToken ? cleanShiftAppToken(authToken) : undefined,
    updatedAt: new Date().toISOString(),
    updatedBy,
  };
  await writeProductivityKey(AUTH_KEY, { headcount: next });
}

export async function resolveShiftAppCredentials(): Promise<{
  authToken: string | null;
  cookieSource: ShiftAppCookieSource;
  cookieUpdatedAt: string | null;
  tokenExpiresAt: string | null;
}> {
  const stored = await readProductivityKey<StoredShiftAppAuth>(AUTH_KEY, 'headcount');
  if (stored?.authToken) {
    return {
      authToken: stored.authToken,
      cookieSource: 'db',
      cookieUpdatedAt: stored.updatedAt || null,
      tokenExpiresAt: decodeJwtExpiryIso(stored.authToken),
    };
  }

  const envToken = (process.env.SHIFTAPP_AUTH_TOKEN || '').trim();
  if (envToken) {
    const cleaned = cleanShiftAppToken(envToken);
    return {
      authToken: cleaned,
      cookieSource: 'env',
      cookieUpdatedAt: null,
      tokenExpiresAt: decodeJwtExpiryIso(cleaned),
    };
  }

  const raeToken = readLocalRaeShiftAppToken();
  if (raeToken) {
    return {
      authToken: raeToken,
      cookieSource: 'local_rae',
      cookieUpdatedAt: null,
      tokenExpiresAt: decodeJwtExpiryIso(raeToken),
    };
  }

  return {
    authToken: null,
    cookieSource: 'none',
    cookieUpdatedAt: stored?.updatedAt || null,
    tokenExpiresAt: null,
  };
}

export async function loadManpowerOtDataset(): Promise<ManpowerOvertimeDataset | null> {
  const fromDb = await readProductivityKey<ManpowerOvertimeDataset>(DATA_KEY, 'dataset');
  if (fromDb) return fromDb;

  try {
    if (fs.existsSync(LOCAL_JSON_PATH)) {
      return safeJsonParse<ManpowerOvertimeDataset>(fs.readFileSync(LOCAL_JSON_PATH, 'utf-8'));
    }
  } catch {
    // Ignore local fallback error
  }
  return null;
}

export async function saveManpowerOtDataset(dataset: ManpowerOvertimeDataset): Promise<void> {
  const publicMeta = {
    lastSyncedAt: dataset.syncedAt,
    syncedBy: dataset.syncedBy,
    accountName: dataset.accountName,
    activeMonth: dataset.month,
    employeeCount: dataset.totals.activeEmployees,
    scheduleCount: dataset.schedules.length,
    sourceUrl: dataset.sourceUrl,
  };
  await writeProductivityKey(DATA_KEY, { dataset, headcount: publicMeta });

  if (!process.env.VERCEL) {
    try {
      fs.mkdirSync(path.dirname(LOCAL_JSON_PATH), { recursive: true });
      fs.writeFileSync(LOCAL_JSON_PATH, JSON.stringify(dataset), 'utf-8');
    } catch {
      // Ignore read-only fs errors
    }
  }
}

export async function loadManpowerOtConfig(): Promise<ManpowerOvertimeConfig> {
  const stored = await readProductivityKey<Partial<ManpowerOvertimeConfig>>(CONFIG_KEY, 'headcount');
  if (!stored) return { ...DEFAULT_MANPOWER_OT_CONFIG };
  return {
    autoSyncEnabled:
      typeof stored.autoSyncEnabled === 'boolean'
        ? stored.autoSyncEnabled
        : DEFAULT_MANPOWER_OT_CONFIG.autoSyncEnabled,
    autoSyncIntervalMinutes:
      typeof stored.autoSyncIntervalMinutes === 'number' && stored.autoSyncIntervalMinutes >= 5
        ? Math.min(240, stored.autoSyncIntervalMinutes)
        : DEFAULT_MANPOWER_OT_CONFIG.autoSyncIntervalMinutes,
    defaultRequiredManpower:
      typeof stored.defaultRequiredManpower === 'number' && stored.defaultRequiredManpower >= 0
        ? stored.defaultRequiredManpower
        : null,
    defaultRequiredBySection:
      stored.defaultRequiredBySection && typeof stored.defaultRequiredBySection === 'object'
        ? stored.defaultRequiredBySection
        : {},
    defaultHourlyOtRateRp:
      typeof stored.defaultHourlyOtRateRp === 'number' && stored.defaultHourlyOtRateRp >= 0
        ? stored.defaultHourlyOtRateRp
        : null,
    monthlyParams:
      stored.monthlyParams && typeof stored.monthlyParams === 'object'
        ? stored.monthlyParams
        : {},
  };
}

export async function saveManpowerOtConfig(
  config: ManpowerOvertimeConfig
): Promise<ManpowerOvertimeConfig> {
  await writeProductivityKey(CONFIG_KEY, { headcount: config });
  return config;
}

/**
 * Cross-reference real outbound tonnage per month from synced Smart SMS Loading Report (`otd_smartsms_current`).
 */
export async function loadAutoOutboundTonnageByMonth(): Promise<AutoOutboundMonthMap> {
  const out: AutoOutboundMonthMap = {};
  const otd = await readProductivityKey<{
    timeTrends?: {
      monthly?: Array<{ key?: string; totalTonnage?: number; ritCount?: number }>;
    };
  }>(OTD_DATA_KEY, 'dataset');

  const monthly = otd?.timeTrends?.monthly;
  if (Array.isArray(monthly)) {
    for (const m of monthly) {
      if (m.key && /^\d{4}-\d{2}$/.test(m.key) && typeof m.totalTonnage === 'number' && m.totalTonnage > 0) {
        out[m.key] = {
          tonnage: Number(m.totalTonnage.toFixed(2)),
          ritCount: Number(m.ritCount || 0),
          source: 'Smart SMS',
        };
      }
    }
  }
  return out;
}

export async function loadActualOvertimeStore(): Promise<ActualOvertimeStore> {
  const stored = await readProductivityKey<ActualOvertimeStore>(ACTUALS_KEY, 'dataset');
  if (!stored || typeof stored !== 'object') return {};
  return stored;
}

export async function saveMonthlyActualOvertime(
  entry: MonthlyActualOvertime
): Promise<ActualOvertimeStore> {
  const current = await loadActualOvertimeStore();
  const next: ActualOvertimeStore = {
    ...current,
    [entry.month]: entry,
  };
  await writeProductivityKey(ACTUALS_KEY, { dataset: next });
  return next;
}

export async function deleteMonthlyActualOvertime(
  month: string
): Promise<ActualOvertimeStore> {
  const current = await loadActualOvertimeStore();
  const next: ActualOvertimeStore = { ...current };
  delete next[month];
  await writeProductivityKey(ACTUALS_KEY, { dataset: next });
  return next;
}

export async function buildManpowerOtSyncMeta(
  dataset: ManpowerOvertimeDataset | null
): Promise<ManpowerOvertimeSyncMeta> {
  const creds = await resolveShiftAppCredentials();
  return {
    configured: Boolean(creds.authToken),
    cookieSource: creds.cookieSource,
    cookieUpdatedAt: creds.cookieUpdatedAt,
    tokenExpiresAt: creds.tokenExpiresAt,
    lastSyncedAt: dataset?.syncedAt || null,
    syncedBy: dataset?.syncedBy || null,
    accountName: dataset?.accountName || null,
    activeMonth: dataset?.month || null,
    employeeCount: dataset?.totals?.activeEmployees || 0,
    scheduleCount: dataset?.schedules?.length || 0,
    sourceUrl: dataset?.sourceUrl || SHIFTAPP_SUPERVISOR_URL,
  };
}
