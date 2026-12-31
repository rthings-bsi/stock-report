// Server-side persistence & safe credential resolution for Smart PPIC Retrieval Time.
// Reuses existing `productivity_data` table (Supabase cloud & SQLite local) with dedicated keys:
//   - `retrieval_p3_current` : synced Smart PPIC P3 dataset
//   - `retrieval_p3_auth`    : stored Supabase API key (NEVER returned to client)
//   - `retrieval_p3_config`  : target hours (default 14.5), plant, metric mode, auto-sync config

import fs from 'fs';
import os from 'os';
import path from 'path';
import { supabase, isSupabaseConfigured } from '@/lib/supabase';
import {
  DEFAULT_TARGET_RETRIEVAL_HOURS,
  SMART_PPIC_SOURCE_URL,
  cleanSupabaseKey,
} from '@/lib/smartPpicClient';
import type {
  RetrievalTimeConfig,
  RetrievalTimeDataset,
  RetrievalTimeSyncMeta,
  SmartPpicKeySource,
} from '@/types/retrievalTime';

const DATA_KEY = 'retrieval_p3_current';
const AUTH_KEY = 'retrieval_p3_auth';
const CONFIG_KEY = 'retrieval_p3_config';

interface StoredSmartPpicAuth {
  apiKey?: string;
  updatedAt?: string;
  updatedBy?: string;
}

export const DEFAULT_RETRIEVAL_CONFIG: RetrievalTimeConfig = {
  targetHours: DEFAULT_TARGET_RETRIEVAL_HOURS,
  plantId: '1105',
  metricMode: 'lt1',
  dateRangeDays: 0, // 0 = semua data p3_confirmations (~765 baris)
  autoSyncEnabled: true,
  autoSyncIntervalMinutes: 30,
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

function readLocalRaeSmartPpicKey(): string | null {
  // Local dev convenience ONLY (never executed on Vercel/cloud)
  if (process.env.VERCEL || process.env.VERCEL_ENV) return null;

  const candidatePaths: string[] = [];
  if (process.env.SMART_PPIC_ENV_FILE) {
    candidatePaths.push(process.env.SMART_PPIC_ENV_FILE);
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

      for (const item of entries) candidatePaths.push(item.envFile);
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
        if (
          (k === 'SPINDO_SUPABASE_KEY' || k === 'SMART_PPIC_SUPABASE_KEY') &&
          v &&
          !v.includes('your_supabase')
        ) {
          return cleanSupabaseKey(v);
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
      console.warn(`[RetrievalTime] Supabase read warning (${dataKey}):`, err);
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
      console.warn(`[RetrievalTime] SQLite read warning (${dataKey}):`, err);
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
      console.error(`[RetrievalTime] Supabase write error (${dataKey}):`, error.message);
      throw new Error('Gagal menyimpan data Retrieval Time ke Supabase.');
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

export async function saveSmartPpicApiKey(
  apiKey: string | null,
  updatedBy: string
): Promise<void> {
  const next: StoredSmartPpicAuth = {
    apiKey: apiKey ? cleanSupabaseKey(apiKey) : undefined,
    updatedAt: new Date().toISOString(),
    updatedBy,
  };
  await writeProductivityKey(AUTH_KEY, { headcount: next });
}

export async function resolveSmartPpicCredentials(): Promise<{
  apiKey: string | null;
  keySource: SmartPpicKeySource;
  keyUpdatedAt: string | null;
}> {
  const stored = await readProductivityKey<StoredSmartPpicAuth>(AUTH_KEY, 'headcount');
  if (stored?.apiKey) {
    return {
      apiKey: stored.apiKey,
      keySource: 'db',
      keyUpdatedAt: stored.updatedAt || null,
    };
  }

  const envKey = (
    process.env.SMART_PPIC_SUPABASE_KEY ||
    process.env.SPINDO_SUPABASE_KEY ||
    ''
  ).trim();
  if (envKey) {
    return {
      apiKey: cleanSupabaseKey(envKey),
      keySource: 'env',
      keyUpdatedAt: null,
    };
  }

  const raeKey = readLocalRaeSmartPpicKey();
  if (raeKey) {
    return {
      apiKey: raeKey,
      keySource: 'local_rae',
      keyUpdatedAt: null,
    };
  }

  return { apiKey: null, keySource: 'none', keyUpdatedAt: null };
}

export async function loadRetrievalDataset(): Promise<RetrievalTimeDataset | null> {
  return readProductivityKey<RetrievalTimeDataset>(DATA_KEY, 'dataset');
}

export async function saveRetrievalDataset(dataset: RetrievalTimeDataset): Promise<void> {
  await writeProductivityKey(DATA_KEY, { dataset });
}

export async function loadRetrievalConfig(): Promise<RetrievalTimeConfig> {
  const stored = await readProductivityKey<Partial<RetrievalTimeConfig>>(CONFIG_KEY, 'headcount');
  return {
    ...DEFAULT_RETRIEVAL_CONFIG,
    ...(stored || {}),
    targetHours:
      typeof stored?.targetHours === 'number' && stored.targetHours > 0
        ? stored.targetHours
        : DEFAULT_RETRIEVAL_CONFIG.targetHours,
    plantId:
      typeof stored?.plantId === 'string' && stored.plantId.trim()
        ? stored.plantId.trim()
        : DEFAULT_RETRIEVAL_CONFIG.plantId,
    metricMode: stored?.metricMode === 'total' ? 'total' : 'lt1',
    dateRangeDays:
      typeof stored?.dateRangeDays === 'number' && stored.dateRangeDays >= 0
        ? Math.round(stored.dateRangeDays)
        : DEFAULT_RETRIEVAL_CONFIG.dateRangeDays,
    autoSyncEnabled:
      typeof stored?.autoSyncEnabled === 'boolean'
        ? stored.autoSyncEnabled
        : DEFAULT_RETRIEVAL_CONFIG.autoSyncEnabled,
    autoSyncIntervalMinutes:
      typeof stored?.autoSyncIntervalMinutes === 'number' && stored.autoSyncIntervalMinutes >= 5
        ? Math.round(stored.autoSyncIntervalMinutes)
        : DEFAULT_RETRIEVAL_CONFIG.autoSyncIntervalMinutes,
  };
}

export async function saveRetrievalConfig(
  config: RetrievalTimeConfig
): Promise<RetrievalTimeConfig> {
  await writeProductivityKey(CONFIG_KEY, { headcount: config });
  return config;
}

export async function buildRetrievalSyncMeta(
  dataset: RetrievalTimeDataset | null,
  config?: RetrievalTimeConfig
): Promise<RetrievalTimeSyncMeta> {
  const creds = await resolveSmartPpicCredentials();
  return {
    configured: Boolean(creds.apiKey),
    keySource: creds.keySource,
    keyUpdatedAt: creds.keyUpdatedAt,
    lastSyncedAt: dataset?.syncedAt || null,
    syncedBy: dataset?.syncedBy || null,
    plantId: dataset?.plantId || config?.plantId || DEFAULT_RETRIEVAL_CONFIG.plantId,
    dateFrom: dataset?.dateFrom || null,
    dateTo: dataset?.dateTo || null,
    recordCount: dataset?.records?.length || 0,
    sourceUrl: dataset?.sourceUrl || SMART_PPIC_SOURCE_URL,
  };
}
