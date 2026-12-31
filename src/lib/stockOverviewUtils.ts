export type MaterialFamilyKey = 'CR' | 'HR' | 'Galvanis' | 'Pipa Hitam' | 'Stainless' | 'Lainnya';

export interface MaterialFamilyMeta {
  key: MaterialFamilyKey;
  label: string;
  shortDesc: string;
  colorFore: string;
}

export const MATERIAL_FAMILY_META: Record<MaterialFamilyKey, MaterialFamilyMeta> = {
  CR: {
    key: 'CR',
    label: 'CR (Cold Rolled)',
    shortDesc: 'STKM C / SPCC / SPCD / YST',
    colorFore: '#059669',
  },
  HR: {
    key: 'HR',
    label: 'HR (Hot Rolled)',
    shortDesc: 'STKM H / SPHC / SS400',
    colorFore: '#0284c7',
  },
  Galvanis: {
    key: 'Galvanis',
    label: 'Galvanis (GI)',
    shortDesc: 'Pipa GI / Kotak GI / SGCC',
    colorFore: '#10b981',
  },
  'Pipa Hitam': {
    key: 'Pipa Hitam',
    label: 'Pipa Hitam / API',
    shortDesc: 'API 5L Gr.B / A53 Gr.B / Black',
    colorFore: '#d97706',
  },
  Stainless: {
    key: 'Stainless',
    label: 'Stainless Steel',
    shortDesc: 'SUS 201 / 304 / 316',
    colorFore: '#8b5cf6',
  },
  Lainnya: {
    key: 'Lainnya',
    label: 'Material Lainnya',
    shortDesc: 'Spesifikasi khusus / umum',
    colorFore: '#64748b',
  },
};

/**
 * Klasifikasikan jenis material SPINDO berdasarkan kode material SAP & spesifikasi.
 * Mengikuti pola standar kode produk SPINDO:
 * - X1B / X3B / XFB / STX / SPCC / SPCD / CR -> CR (Cold Rolled / Mech Tube STKM C)
 * - Z1B / ZAB / STZ / SPHC / SS400 / HR -> HR (Hot Rolled / Mech Tube STKM H)
 * - G1B / G5B / P3K / SGCC / GI / GALV -> Galvanis
 * - H1B / H2B / H3B / A2B / A4B / API / A53 -> Pipa Hitam / API
 * - SUS / SS304 / SS201 / STAINLESS -> Stainless Steel
 */
export function classifyMaterialFamily(kodeMaterial?: string, spec?: string): MaterialFamilyKey {
  const code = String(kodeMaterial || '').trim().toUpperCase();
  const s = String(spec || '').trim().toUpperCase();
  const combined = `${code} ${s}`;

  // 1. Cek kata kunci spesifikasi eksplisit terlebih dahulu (terutama untuk Coil & Strip)
  if (/\b(SUS|STAINLESS|SS\s*304|SS\s*316|SS\s*201|304L|316L)\b/.test(combined)) {
    return 'Stainless';
  }
  if (/\b(GALV|GALVANIS|GALVANIZED|SGCC|SGCD|GI|ZINC|PRE-GALV)\b/.test(s) || /^P3K/.test(code) || /^G\d[A-Z]/.test(code) || /^STG/.test(code)) {
    return 'Galvanis';
  }
  if (/\b(SPCC|SPCD|SPCE|CRC|CR\b|STKM\s*C|COLD\s*ROLL)/.test(s)) {
    return 'CR';
  }
  if (/\b(SPHC|SPHD|SPHE|HRC|HR\b|SS\s*400|STKM\s*H|HOT\s*ROLL)/.test(s)) {
    return 'HR';
  }
  if (/\b(API\s*5L|A53|P\.?HITAM|BLACK\s*PIPE)/.test(s)) {
    return 'Pipa Hitam';
  }

  // 2. Klasifikasi dari prefix kode material SAP SPINDO
  if (!code || code === 'N/A' || code === '-') return 'Lainnya';
  if (/^(ST)?X[0-9A-Z]/.test(code) || /^C1[-_]/.test(code)) {
    return 'CR';
  }
  if (/^(ST)?Z[0-9A-Z]/.test(code) || /^C2[-_]/.test(code)) {
    return 'HR';
  }
  if (/^(ST)?(H\d|A[24]B)/.test(code)) {
    return 'Pipa Hitam';
  }
  if (/^(ST)?S[0-9A-Z]/.test(code)) {
    return 'Stainless';
  }
  if (/^(ST)?(Y|P)/.test(code)) {
    return 'CR';
  }

  return 'Lainnya';
}

export interface MonthlyStockSnapshot {
  pipeTon: number;
  wipTon: number;
  fgTon: number;
  coilTon: number;
  totalTon: number;
  snapshotKey: string;
}

export interface MonthlyStockTrendPoint {
  monthIndex: number; // 1..12
  label: string;      // Jan..Des
  y2026: MonthlyStockSnapshot | null;
  y2027: MonthlyStockSnapshot | null;
}

export interface StockOverviewTrendResponse {
  months: MonthlyStockTrendPoint[];
  snapshotCount2026: number;
  snapshotCount2027: number;
  source: 'supabase' | 'sqlite' | 'empty';
}

export const MONTH_SHORT_ID = [
  'Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun',
  'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des',
] as const;

export function extractSnapshotYearMonth(snapshotKey?: string): { year: number; month: number } | null {
  if (!snapshotKey) return null;
  const m = String(snapshotKey).match(/^snap_(\d{4})-(\d{2})-\d{2}/);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  if (year < 2020 || year > 2099 || month < 1 || month > 12) return null;
  return { year, month };
}

export function buildEmptyMonthlyTrend(): MonthlyStockTrendPoint[] {
  return MONTH_SHORT_ID.map((label, idx) => ({
    monthIndex: idx + 1,
    label,
    y2026: null,
    y2027: null,
  }));
}

let trendCache: { data: StockOverviewTrendResponse; expiresAt: number } | null = null;
const TREND_CACHE_TTL_MS = 120_000;

export function getCachedStockTrend(): StockOverviewTrendResponse | null {
  if (trendCache && Date.now() < trendCache.expiresAt) {
    return trendCache.data;
  }
  return null;
}

export function setCachedStockTrend(data: StockOverviewTrendResponse) {
  trendCache = { data, expiresAt: Date.now() + TREND_CACHE_TTL_MS };
}

export function clearStockTrendCache() {
  trendCache = null;
}
