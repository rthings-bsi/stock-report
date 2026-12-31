// Server-side persistence & safe credential resolution for Smart SMS OTD Sync.
// Uses existing `productivity_data` table in both Supabase (production) and SQLite (local)
// with dedicated keys `otd_smartsms_current` and `otd_smartsms_auth` — no destructive schema migration needed.

import fs from 'fs';
import os from 'os';
import path from 'path';
import { supabase, isSupabaseConfigured } from '@/lib/supabase';
import { SMARTSMS_LOADING_PAGE_URL } from '@/lib/smartSmsClient';
import type {
  OtdSyncDataset,
  OtdSyncMeta,
  SmartSmsCookieSource,
} from '@/types/otd';

const OTD_DATA_KEY = 'otd_smartsms_current';
const OTD_AUTH_KEY = 'otd_smartsms_auth';
const LOCAL_JSON_PATH = path.join(process.cwd(), 'data', 'otd_smartsms.json');

interface StoredOtdAuthConfig {
  sessionCookie?: string;
  plantId?: string;
  updatedAt?: string;
  updatedBy?: string;
}

interface StoredOtdPublicMeta {
  plantId?: string;
  plantName?: string;
  lastSyncedAt?: string;
  syncedBy?: string;
  rowCount?: number;
  accountName?: string | null;
  sourceUrl?: string;
}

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

function readLocalRaeEnvCookie(): { cookie: string; plantId: string } | null {
  // Convenience fallback ONLY on local dev (never on Vercel/cloud)
  if (process.env.VERCEL || process.env.VERCEL_ENV) return null;

  const candidatePaths: string[] = [];
  if (process.env.SMARTSMS_ENV_FILE) {
    candidatePaths.push(process.env.SMARTSMS_ENV_FILE);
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
    // Ignore filesystem permission issues
  }

  for (const envPath of candidatePaths) {
    try {
      if (!fs.existsSync(envPath)) continue;
      const lines = fs.readFileSync(envPath, 'utf-8').split(/\r?\n/);
      let cookie = '';
      let plantId = '5';
      for (const raw of lines) {
        const line = raw.trim();
        if (!line || line.startsWith('#') || !line.includes('=')) continue;
        const eqIdx = line.indexOf('=');
        const k = line.slice(0, eqIdx).trim();
        const v = line.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, '');
        if (k === 'SMARTSMS_SESSION_COOKIE' && v && !v.includes('your_smart_sms_session')) {
          cookie = v;
        } else if (k === 'SMARTSMS_PLANT_ID' && v) {
          plantId = v;
        }
      }
      if (cookie) {
        return { cookie, plantId };
      }
    } catch {
      // Try next candidate
    }
  }
  return null;
}

async function loadStoredAuthConfig(): Promise<StoredOtdAuthConfig | null> {
  if (isSupabaseConfigured && supabase) {
    try {
      const { data, error } = await supabase
        .from('productivity_data')
        .select('headcount')
        .eq('data_key', OTD_AUTH_KEY)
        .maybeSingle();
      if (!error && data?.headcount) {
        return safeJsonParse<StoredOtdAuthConfig>(data.headcount);
      }
    } catch (err) {
      console.warn('[OTD] Failed reading auth config from Supabase:', err);
    }
  }

  const db = getLocalDb();
  if (db) {
    try {
      const row = db
        .prepare('SELECT headcount FROM productivity_data WHERE data_key = ? LIMIT 1')
        .get(OTD_AUTH_KEY) as { headcount?: string } | undefined;
      if (row?.headcount) {
        return safeJsonParse<StoredOtdAuthConfig>(row.headcount);
      }
    } catch (err) {
      console.warn('[OTD] Failed reading auth config from SQLite:', err);
    }
  }

  return null;
}

export async function saveSmartSmsAuthConfig(params: {
  sessionCookie?: string | null;
  plantId?: string;
  updatedBy: string;
}): Promise<void> {
  const existing = (await loadStoredAuthConfig()) || {};
  const nextConfig: StoredOtdAuthConfig = {
    sessionCookie:
      params.sessionCookie === null
        ? undefined
        : params.sessionCookie !== undefined
        ? params.sessionCookie
            .trim()
            .replace(/^smart_sms_session=/i, '')
            .split(';')[0]
            .trim()
        : existing.sessionCookie,
    plantId: params.plantId ? String(params.plantId).trim() : existing.plantId || '5',
    updatedAt: new Date().toISOString(),
    updatedBy: params.updatedBy,
  };

  if (isSupabaseConfigured && supabase) {
    const { error } = await supabase.from('productivity_data').upsert(
      {
        data_key: OTD_AUTH_KEY,
        headcount: nextConfig,
        last_updated: nextConfig.updatedAt,
      },
      { onConflict: 'data_key' }
    );
    if (error) {
      console.error('[OTD] Failed saving auth config to Supabase:', error.message);
      throw new Error('Gagal menyimpan konfigurasi koneksi Smart SMS ke database cloud.');
    }
  }

  const db = getLocalDb();
  if (db) {
    db.prepare(
      `
      INSERT INTO productivity_data (data_key, headcount, last_updated)
      VALUES (?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(data_key) DO UPDATE SET
        headcount = excluded.headcount,
        last_updated = CURRENT_TIMESTAMP
    `
    ).run(OTD_AUTH_KEY, JSON.stringify(nextConfig));
  }
}

export async function resolveSmartSmsCredentials(): Promise<{
  sessionCookie: string | null;
  plantId: string;
  cookieSource: SmartSmsCookieSource;
  cookieUpdatedAt: string | null;
}> {
  const stored = await loadStoredAuthConfig();
  if (stored?.sessionCookie) {
    return {
      sessionCookie: stored.sessionCookie,
      plantId: stored.plantId || process.env.SMARTSMS_PLANT_ID || '5',
      cookieSource: 'db',
      cookieUpdatedAt: stored.updatedAt || null,
    };
  }

  const envCookie = (process.env.SMARTSMS_SESSION_COOKIE || '').trim();
  if (envCookie) {
    return {
      sessionCookie: envCookie,
      plantId: stored?.plantId || process.env.SMARTSMS_PLANT_ID || '5',
      cookieSource: 'env',
      cookieUpdatedAt: null,
    };
  }

  const rae = readLocalRaeEnvCookie();
  if (rae?.cookie) {
    return {
      sessionCookie: rae.cookie,
      plantId: stored?.plantId || rae.plantId || '5',
      cookieSource: 'local_rae',
      cookieUpdatedAt: null,
    };
  }

  return {
    sessionCookie: null,
    plantId: stored?.plantId || process.env.SMARTSMS_PLANT_ID || '5',
    cookieSource: 'none',
    cookieUpdatedAt: stored?.updatedAt || null,
  };
}

export async function loadOtdDataset(): Promise<OtdSyncDataset | null> {
  if (isSupabaseConfigured && supabase) {
    try {
      const { data, error } = await supabase
        .from('productivity_data')
        .select('dataset')
        .eq('data_key', OTD_DATA_KEY)
        .maybeSingle();
      if (!error && data?.dataset) {
        return safeJsonParse<OtdSyncDataset>(data.dataset);
      }
    } catch (err) {
      console.warn('[OTD] Failed reading dataset from Supabase:', err);
    }
  }

  const db = getLocalDb();
  if (db) {
    try {
      const row = db
        .prepare('SELECT dataset FROM productivity_data WHERE data_key = ? LIMIT 1')
        .get(OTD_DATA_KEY) as { dataset?: string } | undefined;
      if (row?.dataset) {
        return safeJsonParse<OtdSyncDataset>(row.dataset);
      }
    } catch (err) {
      console.warn('[OTD] Failed reading dataset from SQLite:', err);
    }
  }

  try {
    if (fs.existsSync(LOCAL_JSON_PATH)) {
      return safeJsonParse<OtdSyncDataset>(fs.readFileSync(LOCAL_JSON_PATH, 'utf-8'));
    }
  } catch {
    // Ignore local fallback error
  }

  return null;
}

export async function saveOtdDataset(dataset: OtdSyncDataset): Promise<void> {
  const publicMeta: StoredOtdPublicMeta = {
    plantId: dataset.plantId,
    plantName: dataset.plantName,
    lastSyncedAt: dataset.syncedAt,
    syncedBy: dataset.syncedBy,
    rowCount: dataset.fetchedRows,
    accountName: dataset.accountName,
    sourceUrl: dataset.sourceUrl,
  };

  if (isSupabaseConfigured && supabase) {
    const { error } = await supabase.from('productivity_data').upsert(
      {
        data_key: OTD_DATA_KEY,
        dataset,
        headcount: publicMeta,
        last_updated: dataset.syncedAt,
      },
      { onConflict: 'data_key' }
    );
    if (error) {
      console.error('[OTD] Failed saving dataset to Supabase:', error.message);
      throw new Error('Gagal menyimpan data On-Time Delivery ke Supabase.');
    }
  }

  const db = getLocalDb();
  if (db) {
    db.prepare(
      `
      INSERT INTO productivity_data (data_key, dataset, headcount, last_updated)
      VALUES (?, ?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(data_key) DO UPDATE SET
        dataset = excluded.dataset,
        headcount = excluded.headcount,
        last_updated = CURRENT_TIMESTAMP
    `
    ).run(OTD_DATA_KEY, JSON.stringify(dataset), JSON.stringify(publicMeta));
  }

  // Local non-Vercel JSON backup (ignored by git via data/*)
  if (!process.env.VERCEL) {
    try {
      fs.mkdirSync(path.dirname(LOCAL_JSON_PATH), { recursive: true });
      fs.writeFileSync(LOCAL_JSON_PATH, JSON.stringify(dataset), 'utf-8');
    } catch {
      // Ignore read-only fs errors
    }
  }
}

export async function buildOtdSyncMeta(dataset: OtdSyncDataset | null): Promise<OtdSyncMeta> {
  const creds = await resolveSmartSmsCredentials();
  return {
    configured: Boolean(creds.sessionCookie),
    cookieSource: creds.cookieSource,
    cookieUpdatedAt: creds.cookieUpdatedAt,
    plantId: dataset?.plantId || creds.plantId || '5',
    plantName: dataset?.plantName || `Plant ${creds.plantId || '5'} - Karawang (SKF)`,
    lastSyncedAt: dataset?.syncedAt || null,
    syncedBy: dataset?.syncedBy || null,
    rowCount: dataset?.fetchedRows || 0,
    accountName: dataset?.accountName || null,
    sourceUrl: dataset?.sourceUrl || SMARTSMS_LOADING_PAGE_URL,
  };
}
