import { normalizeNCRNumber, extractNCRAndRemark } from './parseNCProgress';
import { getMaterialBaseKey } from './materialCode';
import * as XLSX from 'xlsx';
import {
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
  NCProgressTransaction,
  WarehouseCapacityConfig,
  StockOpnameItem,
  AuditSLocItem,
  STOScope,
} from '../types/warehouse';
import { MB51Dataset } from '../types/productivity';

export interface ParsedWarehouseState {
  pipeCapacities?: WarehousePipeCapacity[];
  fastSlowData?: FastSlowPipe[];
  coilStripData?: CoilStripArea[];
  ncWarehouseData?: PipeNCWarehouse[];
  ncItems?: PipeNCItem[];
  looSTData?: LooComparisonItem[];
  looLTData?: LooComparisonItem[];
  unfifoData?: UnfifoItem[];
  unfifoCoilData?: UnfifoCoilItem[];
  unfifoPipeData?: UnfifoPipeItem[];
  damagedPackagingData?: DamagedPackagingItem[];
  incomingPackagingData?: IncomingPackagingItem[];
  ncProgressData?: NCProgressTransaction[];
  stoData?: StockOpnameItem[];
  stoScope?: STOScope;
  stoScopes?: STOScope[];
  auditSLocData?: AuditSLocItem[];
  productivityData?: MB51Dataset;
  customerBreakdown?: Record<string, Array<{ customer: string; qty: number; tonase: number }>>;
  lastUpdated: string;
  snapshotKey?: string;
  targetDate?: string;
  uploadedCategories?: ('pipe' | 'coil' | 'loo' | 'damaged_pkg' | 'incoming_pkg' | 'progress_nc' | 'sto' | 'audit_sloc' | 'productivity')[];
}

export interface ParseExcelOptions {
  targetDate?: string;
  uploadedCategories?: ('pipe' | 'coil' | 'loo' | 'damaged_pkg' | 'incoming_pkg' | 'progress_nc' | 'sto' | 'audit_sloc' | 'productivity')[];
  customCapacities?: WarehouseCapacityConfig;
}

const PIPE_CAPACITY_MAP: Record<string, number> = {
  'Gd.01': 930.0,
  'Gd.02': 755.0,
  'Gd.03': 580.0,
  'Gd.04': 450.0,
  'Gd.05': 450.0,
  'Gd.10': 350.0,
  'Gd.11': 860.0,
  'Gd.12': 750.0,
  'Gd.13': 354.0,
  'Gd.14': 255.0,
};

const COIL_CAPACITY_MAP: Record<string, number> = {
  'Gd.01': 7000.0,
  'Gd.02': 7000.0,
  'Gd.03': 7000.0,
  'Gd.04': 7000.0,
  'Gd.05': 7000.0,
  'Gd.06': 8500.0,
  'Gd.07': 8500.0,
  'Gd.08': 8500.0,
  'Gd.09': 8500.0,
  'Gd.10': 7000.0,
  'Gd.11': 7000.0,
  'Gd.12': 7000.0,
  'Gd.13': 7000.0,
  'Gd.14': 7000.0,
};

const COIL_AREA_LABELS: Record<string, string> = {
  'Gd.01': 'Area Gd.01',
  'Gd.02': 'Area K1, K2, K3',
  'Gd.03': 'Area K5, K6',
  'Gd.04': 'Area Gd.04',
  'Gd.05': 'Area Gd.05',
  'Gd.06': 'Gd.06 (Main Coil)',
  'Gd.07': 'Gd.07 (Main Coil)',
  'Gd.08': 'Gd.08 (Main Coil)',
  'Gd.09': 'Gd.09 (Main Coil)',
  'Gd.10': 'Area K9',
  'Gd.11': 'Area K7 & K8',
  'Gd.12': 'Area Gd.12',
  'Gd.13': 'Area Gd.13',
  'Gd.14': 'Area Gd.14',
};

const DIAMETER_MAP: Record<string, string> = {
  BAA: '25.4',
  BCA: '28.6',
  BEA: '31.8',
  BFH: '34.0',
  BIA: '38.1',
  BOK: '48.6',
  CAA: '50.8',
  CCA: '54.0',
  CGC: '60.5',
  AMA: '19.1',
  AOA: '22.2',
  AKO: '17.3',
  CBG: '53.0',
  BGB: '35.0',
  BKO: '42.7',
  AAW: '21.3',
  BBB: '26.7',
  DBP: '42.2',
  EBR: '60.3',
  GAH: '73.0',
  HBE: '88.9',
  ABG: '50x100',
  ABF: '50x50',
  ACW: '26x50',
  AKA: '15.9',
};

function normalizeGudang(sloc: string | undefined): string {
  if (!sloc) return 'Gd.01';
  const s = String(sloc).toUpperCase().trim();

  // Pola Standar SAP Spindo: 5A* = Gd.01 s/d 5N* = Gd.14
  // Cocokkan pola 5[A-N] di awal, setelah pemisah (-, /, _, spasi), atau mandiri (misal: "1105-5M08", "5M08", "5A01")
  const match5Letter = s.match(/(?:^|[\s/_\-])5([A-N])/);
  if (match5Letter) {
    const charCode = match5Letter[1].charCodeAt(0);
    const whNumber = charCode - 65 + 1; // 'A' = 65 -> 1
    const padNum = whNumber < 10 ? `0${whNumber}` : `${whNumber}`;
    return `Gd.${padNum}`;
  }

  // Cek jika mengandung pola Gd.01 - Gd.14 langsung
  const matchGd = s.match(/GD\.?(\d{1,2})/);
  if (matchGd) {
    const num = parseInt(matchGd[1], 10);
    const padNum = num < 10 ? `0${num}` : `${num}`;
    return `Gd.${padNum}`;
  }

  // Fallback cek keberadaan 5A - 5N di mana saja dalam string
  const matchAny5 = s.match(/5([A-N])/);
  if (matchAny5) {
    const charCode = matchAny5[1].charCodeAt(0);
    const whNumber = charCode - 65 + 1;
    const padNum = whNumber < 10 ? `0${whNumber}` : `${whNumber}`;
    return `Gd.${padNum}`;
  }

  return 'Gd.01';
}

/**
 * Mapping khusus Coil & Strip.
 * Di area coil/strip, SLOC 5G adalah Gd.08 dan 5H adalah Gd.09
 * (Gd.07 tidak dipakai untuk coil/strip).
 */
function normalizeCoilGudang(sloc: string | undefined): string {
  const s = String(sloc || '').toUpperCase().trim();
  const match = s.match(/(?:^|[\s/_\-])5([A-N])/);
  if (match) {
    if (match[1] === 'G') return 'Gd.08';
    if (match[1] === 'H') return 'Gd.09';
  }
  return normalizeGudang(sloc);
}

function parseNumber(val: unknown): number {
  if (typeof val === 'number') return isNaN(val) ? 0 : val;
  if (!val) return 0;
  let s = String(val).trim();
  if (!s || s === '-' || s === '0') return 0;

  // Cek tanda minus di belakang ("5-", "17.760-") atau depan
  let isNegative = false;
  if (s.endsWith('-')) {
    isNegative = true;
    s = s.slice(0, -1).trim();
  } else if (s.startsWith('-')) {
    isNegative = true;
    s = s.slice(1).trim();
  }

  s = s.replace(/[^\d.,]/g, '');
  if (!s) return 0;

  // Format SAP Indonesia / Jerman:
  if (s.includes('.') && s.includes(',')) {
    if (s.lastIndexOf(',') > s.lastIndexOf('.')) {
      // "1.234,56" -> Titik ribuan, koma desimal
      s = s.replace(/\./g, '').replace(',', '.');
    } else {
      // "1,234.56" -> Koma ribuan, titik desimal
      s = s.replace(/,/g, '');
    }
  } else if (s.includes(',')) {
    const parts = s.split(',');
    if (parts.length > 2) {
      s = s.replace(/,/g, '');
    } else if (parts.length === 2 && parts[1].length === 3 && parts[0].length <= 3 && parts[0] !== '0') {
      s = parts[0] + parts[1];
    } else {
      s = s.replace(',', '.');
    }
  } else if (s.includes('.')) {
    const parts = s.split('.');
    if (parts.length > 2) {
      // "1.234.567" -> titik ribuan
      s = s.replace(/\./g, '');
    } else if (parts.length === 2 && parts[1].length === 3 && parts[0].length <= 3 && parts[0] !== '0') {
      // e.g. "17.760", "2.452", "15.000" -> integer ribuan dari SAP
      s = parts[0] + parts[1];
    }
  }

  const n = parseFloat(s);
  if (isNaN(n)) return 0;
  return isNegative ? -n : n;
}

/**
 * Format tanggal dari Excel serial date / SAP date ke DD.MM.YYYY
 */
export function formatSapDate(val: unknown, batchStr: string = ''): string {
  if (!val) {
    if (batchStr) {
      const matchBatch = batchStr.match(/^[1-9](\d{2})/);
      if (matchBatch) {
        return `01.01.20${matchBatch[1]}`;
      }
    }
    return '-';
  }

  const s = String(val).trim();
  const num = parseFloat(s);

  if (!isNaN(num) && num >= 30000 && num <= 60000) {
    const excelBase = new Date(1899, 11, 30);
    const dateObj = new Date(excelBase.getTime() + num * 86400000);
    const day = String(dateObj.getDate()).padStart(2, '0');
    const month = String(dateObj.getMonth() + 1).padStart(2, '0');
    const year = dateObj.getFullYear();
    return `${day}.${month}.${year}`;
  }

  if (!isNaN(num) && num >= 1990 && num <= 2050) {
    return `01.01.${Math.round(num)}`;
  }

  if (s.includes('-') && s.length >= 8) {
    const parts = s.split('T')[0].split('-');
    if (parts.length === 3 && parts[0].length === 4) {
      return `${parts[2].padStart(2, '0')}.${parts[1].padStart(2, '0')}.${parts[0]}`;
    }
  }

  if (/^\d{1,2}[\.\/\-]\d{1,2}[\.\/\-]\d{2,4}$/.test(s)) {
    const parts = s.split(/[\.\/\-]/);
    const d = parts[0].padStart(2, '0');
    const m = parts[1].padStart(2, '0');
    let y = parts[2];
    if (y.length === 2) {
      y = parseInt(y, 10) >= 70 ? `19${y}` : `20${y}`;
    }
    return `${d}.${m}.${y}`;
  }

  if (batchStr) {
    const matchBatch = batchStr.match(/^[1-9](\d{2})/);
    if (matchBatch) {
      return `01.01.20${matchBatch[1]}`;
    }
  }

  return s;
}

/**
 * Ekstrak tahun produksi (Prod. Year) dari baris data Excel SAP
 */
export function extractProductionYear(row: Record<string, unknown>, batchStr: string = ''): string {
  // 1. Cek kolom Prod. Year / Tahun Produksi secara eksplisit
  const rawProdYear = getRowValue(row, [
    'Prod. Year',
    'Prod.Year',
    'Prod Year',
    'PROD. YEAR',
    'Production Year',
    'PROD YEAR',
    'ProdYear',
    'Tahun Produksi',
    'Tahun',
    'Thn Produksi',
    'THN PRODUKSI',
    'Year',
    'YEAR'
  ]);

  if (rawProdYear !== undefined && rawProdYear !== null && String(rawProdYear).trim() !== '') {
    const s = String(rawProdYear).trim();
    const num = parseFloat(s);

    if (!isNaN(num) && num >= 1990 && num <= 2050) {
      return String(Math.round(num));
    }

    if (!isNaN(num) && num >= 10 && num <= 50) {
      return `20${Math.round(num)}`;
    }

    const match4 = s.match(/\b(19\d{2}|20\d{2})\b/);
    if (match4) return match4[1];

    if (!isNaN(num) && num >= 30000 && num <= 60000) {
      const excelBase = new Date(1899, 11, 30);
      const d = new Date(excelBase.getTime() + num * 86400000);
      return String(d.getFullYear());
    }
  }

  // 2. Cek Inc.Date / Posting Date / Tgl Masuk
  const rawDate = getRowValue(row, [
    'Inc.Date',
    'Inc Date',
    'IncDate',
    'Posting Date',
    'PostingDate',
    'TPTP Inc.Date',
    'Tgl Masuk',
    'Tgl. Masuk',
    'GR Date',
    'Doc. Date'
  ]);

  if (rawDate !== undefined && rawDate !== null && String(rawDate).trim() !== '') {
    const s = String(rawDate).trim();
    const num = parseFloat(s);

    if (!isNaN(num) && num >= 30000 && num <= 60000) {
      const excelBase = new Date(1899, 11, 30);
      const d = new Date(excelBase.getTime() + num * 86400000);
      return String(d.getFullYear());
    }

    const match4 = s.match(/\b(19\d{2}|20\d{2})\b/);
    if (match4) return match4[1];

    const match2 = s.match(/[\.\/\-](\d{2})$/);
    if (match2) {
      const y2 = parseInt(match2[1], 10);
      if (y2 >= 0 && y2 <= 50) return `20${match2[1]}`;
      if (y2 >= 80 && y2 <= 99) return `19${match2[1]}`;
    }
  }

  // 3. Ekstrak dari Format Batch Spindo
  if (batchStr) {
    const cleanBatch = batchStr.trim().toUpperCase();

    // Pola Spindo standard: Plant(1 digit) + Tahun(2 digit) + Seq (misal: 4241012D0C -> 2024, 5233195F0A -> 2023, 5200112 -> 2020)
    const matchSpindoBatch = cleanBatch.match(/^[1-9](\d{2})\d{3,}/);
    if (matchSpindoBatch) {
      const y2 = parseInt(matchSpindoBatch[1], 10);
      if (y2 >= 10 && y2 <= 40) {
        return `20${matchSpindoBatch[1]}`;
      }
    }

    // Pola Batch YYYYMMDD (misal: 20240510A)
    const matchYYYY = cleanBatch.match(/^(19\d{2}|20\d{2})/);
    if (matchYYYY) {
      return matchYYYY[1];
    }
  }

  return 'Tidak Diketahui';
}

function getRowValue(row: Record<string, unknown>, keys: string[]): unknown {
  const rowKeys = Object.keys(row);
  for (const k of keys) {
    if (row[k] !== undefined) return row[k];
    const cleanTarget = k.toLowerCase().replace(/[\s._-]/g, '');
    const foundKey = rowKeys.find(rk => rk.toLowerCase().replace(/[\s._-]/g, '') === cleanTarget);
    if (foundKey && row[foundKey] !== undefined) return row[foundKey];
  }
  return undefined;
}

const SUMMARY_LABEL_REGEX =
  /^(?:\*+|grand\s*total|sub[\s-]*total|total(?:\s+(?:keseluruhan|stock|stok|semua|all|akhir|order|loo|berat|qty|gudang|sloc|pipa|coil|strip|gd\.?\s*\d{1,2}|5[a-n]\w*))?|overall\s*result|result|jumlah(?:\s+(?:keseluruhan|total|stock|stok|order))?|sum)$/i;

/**
 * Deteksi label baris ringkasan/subtotal/grand total dari export Excel SAP (ALV Grid / Pivot).
 * Tetap aman untuk nama customer asli yang mengandung kata "TOTAL" (mis. "PT. TOTAL TANJUNG INDAH").
 */
function isSummaryLabel(val: unknown): boolean {
  const s = String(val ?? '').trim();
  if (!s) return false;
  return SUMMARY_LABEL_REGEX.test(s);
}

/**
 * Filter untuk memisahkan bahan baku Coil / Strip dari produk pipa
 */
function isCoilOrStripMaterial(desc: string | undefined | null, matNum: string = ''): boolean {
  const d = String(desc || '').toUpperCase();
  const m = String(matNum || '').toUpperCase();

  // Pipa / Tubing / Hollow jangan dikategorikan sebagai coil/strip
  if (
    d.includes('PIPA') ||
    d.includes('PIPE') ||
    d.includes('TUB') ||
    d.includes('HOLLOW') ||
    d.includes('SCH') ||
    d.includes('SCH40') ||
    d.includes('BLACK') ||
    d.includes('GALV') ||
    d.includes('BENTUK')
  ) {
    return false;
  }

  if (
    d.includes('STRIP') ||
    d.includes('COIL') ||
    d.includes('SLIT') ||
    d.includes('HRC') ||
    d.includes('CRC') ||
    d.includes('PO COIL') ||
    d.includes('SKP')
  ) {
    return true;
  }
  if (
    m.startsWith('C1') ||
    m.startsWith('C2') ||
    m.startsWith('C3') ||
    m.startsWith('S1') ||
    m.startsWith('S2') ||
    m.startsWith('C-') ||
    m.startsWith('S-')
  ) {
    return true;
  }
  return false;
}

/**
 * Ekstraksi spesifikasi dimensi pipa: Diameter x Tebal x Panjang
 */
export function extractPipeDimension(
  desc: string | undefined | null,
  matNum: string = '',
  rawPanjang: string = ''
): { dimension: string; panjangMm: number } {
  const descClean = String(desc || '').replace(/[\"\']/g, '').trim();
  const matClean = String(matNum || '').trim();

  // Ekstraksi parameter tebal dan panjang dari kode material SAP Spindo
  // Pola: [Prefix A-Z0-9]+[Tebal 4 digit: 0455=4.55][-+][Panjang 5 digit: 06000=6000 atau 60000=6000 atau A6000=6000/10600]
  const matchMat = matClean.match(/([A-Z0-9]+?)(\d{4})([-+])([A-Z0-9]{5})/);
  let tDecoded: string | null = null;
  let pDecoded: string | null = null;
  let pMmVal = 6000;
  let prefix = '';

  if (matchMat) {
    prefix = matchMat[1];
    const tVal = parseInt(matchMat[2], 10) / 100;
    tDecoded = tVal % 1 === 0 ? String(tVal) : (tVal * 10) % 1 === 0 ? tVal.toFixed(1) : tVal.toFixed(2);

    const sign = matchMat[3];
    const pRaw = matchMat[4];
    if (/^\d+$/.test(pRaw)) {
      const pNum = parseInt(pRaw, 10);
      if (sign === '-') {
        // Format pipa standar (-): satuan mm langsung (misal 06000 = 6000, 00720 = 720, 12000 = 12000)
        pMmVal = pNum;
      } else {
        // Format pipa presisi / mekanikal / automotive (+):
        // Satuan 0.1 mm (misal 03100 = 310, 03250 = 325, 07420 = 742, 11700 = 1170, 60000 = 6000)
        pMmVal = pNum / 10;
      }
    } else if (pRaw.startsWith('A') && /^\d+$/.test(pRaw.slice(1))) {
      pMmVal = parseInt(pRaw.slice(1), 10);
    } else {
      pMmVal = parseNumber(rawPanjang) || 6000;
    }
    pDecoded = pMmVal % 1 === 0 ? String(parseInt(String(pMmVal), 10)) : String(pMmVal);
  }

  // Cari pola dimensi di descClean terlebih dahulu, baru matClean jika descClean kosong/tidak mengandung dimensi
  const candidates = [descClean, matClean].filter(Boolean);
  for (const text of candidates) {
    // 1. Pipa Kotak/Hollow: 100x50x3,20x6220 atau 50x100x1,70x6000
    const matchKotak = text.match(/(\d+[\.,]?\d*)\s*[xX]\s*(\d+[\.,]?\d*)\s*[xX]\s*(\d+[\.,]?\d*)\s*[xX]\s*(\d+[\.,]?\d*)\b/);
    if (matchKotak) {
      const d1 = matchKotak[1].replace(',', '.');
      const d2 = matchKotak[2].replace(',', '.');
      const t = tDecoded || matchKotak[3].replace(',', '.');
      let p = pDecoded || matchKotak[4].replace(',', '.').replace(/\.+$/, '');
      if (p.endsWith('.0') || p.endsWith('.00')) {
        p = String(parseInt(p, 10));
      }
      let pNum = parseFloat(p) || pMmVal;
      if (pNum < 25) pNum = pNum * 1000;
      return { dimension: `${d1}x${d2} x ${t} x ${p}`, panjangMm: pNum };
    }

    // 2. Pipa Bulat Lengkap 3 Angka: 60,3x4,55x6000 atau 73x5,16x12000 atau 38.1 x 2.2 x 310
    const matchBulat = text.match(/(\d+[\.,]?\d*)\s*[xX]\s*(\d+[\.,]?\d*)\s*[xX]\s*(\d+[\.,]?\d*)\b/);
    if (matchBulat) {
      const d = matchBulat[1].replace(',', '.');
      const t = tDecoded || matchBulat[2].replace(',', '.');
      let pStr = pDecoded || matchBulat[3].replace(',', '.').replace(/\.+$/, '');
      if (pStr.endsWith('.0') || pStr.endsWith('.00')) {
        pStr = String(parseInt(pStr, 10));
      }
      let pNum = parseFloat(pStr) || pMmVal;
      if (pNum < 25) pNum = pNum * 1000;
      return { dimension: `${d} x ${t} x ${pStr}`, panjangMm: pNum };
    }
  }

  // 3. Cari diameter dari deskripsi teks (contoh '38,1x' atau '73x') + tebal & panjang kode material
  if (tDecoded && pDecoded) {
    const matchDInDesc = descClean.match(/(\d+[\.,]\d+|\d+)\s*[xX]/);
    if (matchDInDesc) {
      const dStr = matchDInDesc[1].replace(',', '.');
      return { dimension: `${dStr} x ${tDecoded} x ${pDecoded}`, panjangMm: pMmVal };
    }

    // 4. Lookup diameter dari mapping kode family SAP
    for (const [k, dVal] of Object.entries(DIAMETER_MAP)) {
      if (prefix.endsWith(k)) {
        return { dimension: `${dVal} x ${tDecoded} x ${pDecoded}`, panjangMm: pMmVal };
      }
    }

    return { dimension: `${tDecoded} x ${pDecoded}`, panjangMm: pMmVal };
  }

  return { dimension: descClean || matClean || 'N/A', panjangMm: parseNumber(rawPanjang) || (matchMat ? pMmVal : 6000) };
}

/**
 * Dapatkan panjang pipa (dalam mm) dari kode material SAP, deskripsi, atau raw panjang.
 */
function getPipeLengthMm(matNum?: string, desc?: string, rawPanjang?: string): number {
  const { panjangMm } = extractPipeDimension(desc, matNum, rawPanjang);
  if (panjangMm && panjangMm !== 6000) {
    return panjangMm;
  }
  // Cek pola meter di deskripsi (contoh: "X 6M", "X 2.5M", "X 12M", "X 1.2 M")
  const descStr = String(desc || '');
  const matchMeter = descStr.match(/[xX]\s*(\d+[\.,]?\d*)\s*M(?:TR)?\b/i);
  if (matchMeter) {
    const val = parseFloat(matchMeter[1].replace(',', '.'));
    if (!isNaN(val) && val > 0) {
      return val < 100 ? val * 1000 : val;
    }
  }
  // Cek pola eksplisit panjang (contoh: "P=2500", "L=2500", "PANJANG 1200")
  const matchExplicit = descStr.match(/\b(?:[PL]|PANJANG|LENGTH)\s*[:=]?\s*(\d+[\.,]?\d*)\b/i);
  if (matchExplicit) {
    const val = parseFloat(matchExplicit[1].replace(',', '.'));
    if (!isNaN(val) && val > 0) {
      return val < 50 ? val * 1000 : val;
    }
  }
  return panjangMm || 6000;
}

/**
 * Klasifikasi jenis pipa:
 * - ST (Short Tube): Panjang pipa < 3000 mm
 * - LT (Long Tube): Panjang pipa >= 3000 mm
 */
export function getPipeType(matNum?: string, desc?: string, rawPanjang?: string): 'LT' | 'ST' {
  const len = getPipeLengthMm(matNum, desc, rawPanjang);
  return len < 3000 ? 'ST' : 'LT';
}

function isCoilOrStripRow(row: Record<string, unknown>): boolean {
  const past = String(
    getRowValue(row, ['PAST', 'Past', 'Jenis Stock', 'Kategori Stock', 'Status Barang']) || ''
  ).toUpperCase().trim();

  // Jika kolom PAST secara eksplisit menandakan pipa (misal: "3. STOCK PIPA", "STOCK PIPA", "PIPA", "STOCK FG", "STOCK WIP")
  if (past.includes('PIPA') || past.includes('PIPE') || past.includes('FG') || past.includes('WIP')) {
    return false;
  }
  // Jika kolom PAST secara eksplisit menandakan coil/strip (misal: "1. STOCK COIL", "COIL", "STRIP", "RAW MATERIAL", "BAHAN BAKU")
  if (past.includes('COIL') || past.includes('STRIP') || past.includes('RAW') || past.includes('BAHAN BAKU') || past.includes('BB')) {
    return true;
  }

  // Karakteristik fisik dimensi: memiliki diameter pipa atau panjang pipa standar (> 0 mm)
  // Coils TIDAK memiliki diameter pipa ataupun panjang pipa (6000 mm dsb.)
  const lebar = parseNumber(getRowValue(row, ['LEBAR', 'Lebar', 'Width']));
  const tebal = parseNumber(getRowValue(row, ['TEBAL', 'Tebal', 'TEBAL AKTUAL', 'Thickness']));
  const diameter = parseNumber(getRowValue(row, ['DIAM "', 'DIAM MM', 'DIAMETER', 'Diameter', 'OD']));
  const panjang = parseNumber(getRowValue(row, ['PANJANG', 'Panjang', 'Length', 'Length(mm)']));

  if (diameter > 0 || panjang > 0) {
    return false;
  }

  const desc = String(
    getRowValue(row, ['DESCRIPTION', 'Description', 'Deskripsi']) || ''
  ).toUpperCase();

  // Jika deskripsi secara eksplisit produk pipa
  if (
    desc.includes('PIPA') ||
    desc.includes('PIPE') ||
    desc.includes('HOLLOW') ||
    desc.includes('TUBING') ||
    desc.includes('SCH40') ||
    desc.includes('SCH 40') ||
    desc.includes('CAN') ||
    desc.includes('BIA') ||
    desc.includes('BEA')
  ) {
    return false;
  }

  // 1. Cek kolom spesifik Coil dari ekspor SAP:
  const coilSpec = String(
    getRowValue(row, ['Coil Specification', 'COIL SPECIFICATION', 'Coil Spec', 'CoilSpecification', 'Spec Coil']) || ''
  ).trim();
  if (coilSpec && coilSpec !== '-' && coilSpec !== '0') {
    return true;
  }

  const cManuf = String(
    getRowValue(row, ['C.MANUFAKTUR', 'C.Manufaktur', 'CMANUFAKTUR', 'C_MANUFAKTUR', 'Manufaktur Coil']) || ''
  ).trim();
  if (cManuf && cManuf !== '-' && cManuf !== '0') {
    return true;
  }

  const mat = String(
    getRowValue(row, ['MATERIAL NUMBER', 'Material Number', 'Material', 'Kode Material', 'Material No']) || ''
  ).toUpperCase().trim();

  // Material prefix standard Spindo: RC = Raw Coil, RS = Raw Strip
  if (/^R[CS][0-9\-_]/i.test(mat)) {
    return true;
  }

  const kategori = String(
    getRowValue(row, [
      'Jenis Material',
      'Jenis_Material',
      'JenisMaterial',
      'Jenis',
      'Jenis Bahan',
      'Kategori',
      'Category',
      'Tipe'
    ]) || ''
  ).toUpperCase();

  if (
    kategori === 'COIL' ||
    kategori === 'STRIP' ||
    kategori === 'SLITTING' ||
    kategori.includes('COIL') ||
    kategori.includes('STRIP') ||
    kategori.includes('SLIT') ||
    kategori.includes('BAHAN BAKU') ||
    kategori.includes('RAW')
  ) {
    return true;
  }

  // Pola dimensi coil: e.g. "3.00 X 1219 X C"
  const combinedText = `${desc} ${coilSpec}`.toUpperCase();
  if (/\bX\s*C\b/i.test(combinedText)) {
    return true;
  }

  // Karakteristik fisik SAP coil: memiliki LEBAR > 0, TEBAL > 0, dan tanpa diameter atau panjang pipa
  if (lebar > 0 && tebal > 0 && diameter === 0 && panjang === 0) {
    return true;
  }

  return false;
}

/**
 * Resolusi cerdas Berat (KG) dan Kuantitas (Btg / Roll) dari baris raw data SAP.
 * Pada SAP zppshstock / MB52:
 * BOm = Base Unit of Measure (Satuan Dasar)
 * EOm = Entry Unit of Measure (Satuan Input)
 */
function resolveStockWeightAndQty(
  row: Record<string, unknown>,
  itemType: 'pipe' | 'coil' = 'coil'
): { weightKg: number; qty: number } {
  // ==========================================
  // LOGIKA DEFINITIF PIPA (FINISHED GOODS)
  // Sesuai instruksi mutlak: Jumlah stock mengikuti total kolom TTL STOCK EOm (KG)
  // BOm = Batang / Pcs (Kuantitas)
  // EOm = Kilogram (KG) (Bobot Stock)
  // ==========================================
  if (itemType === 'pipe') {
    const rawTtlStockEom = getRowValue(row, [
      'TTL STOCK EOm',
      'TTL STOCK EOM',
      'TTL STOK EOm',
      'TTL STOK EOM',
      'Total Stok EOm',
      'Total Stock EOm',
      'Total Stok EOM',
      'Total Stock EOM',
      'STOK EOm',
      'STOCK EOm',
      'STOK EOM',
      'STOCK EOM',
      'EOm',
      'EOM',
      'KG EOm',
      'KG EOM',
      'Stock EOm (KG)',
      'Stock EOM (KG)',
      'TTL STOCK EOm (KG)',
      'TTL STOK EOm (KG)'
    ]);

    if (rawTtlStockEom !== undefined && rawTtlStockEom !== null && String(rawTtlStockEom).trim() !== '') {
      const weightKg = parseNumber(rawTtlStockEom);

      const rawBom = getRowValue(row, [
        'TTL STOK BOm',
        'TTL STOK BOM',
        'TTL STOCK BOm',
        'TTL STOCK BOM',
        'Total Stok BOm',
        'Total Stock BOm',
        'STOK BOm',
        'STOCK BOm',
        'STOK BOM',
        'STOCK BOM',
        'Unrestricted',
        'UNRESTRICTED',
        'Qty (Btg)',
        'Qty Btg',
        'Qty(Btg)',
        'Batang',
        'Btg',
        'Pcs',
        'Pieces',
        'Qty',
        'Kuantitas'
      ]);
      const parsedBom = parseNumber(rawBom);
      const qty = parsedBom > 0 ? parsedBom : (weightKg !== 0 ? 1 : 0);

      return { weightKg, qty };
    }
  }

  const explicitWeight = parseNumber(
    getRowValue(row, [
      'Berat',
      'Weight',
      'Stock (KG)',
      'Stock(KG)',
      'Qty (KG)',
      'Qty(KG)',
      'Total (KG)',
      'Net Weight',
      'Sum of Tonase',
      'Tonase'
    ])
  );

  // Untuk itemType === 'coil', 'Unrestricted' di SAP Base UoM adalah KILOGRAM (bobot), bukan kuantitas roll!
  // Jadi 'Unrestricted' hanya diekstrak sebagai explicitQty untuk pipa.
  const qtyKeys = itemType === 'coil'
    ? [
        'Roll',
        'Qty (Roll)',
        'Jumlah Roll',
        'Rolls',
        'Kuantitas Roll',
        'Qty Roll'
      ]
    : [
        'Unrestricted',
        'UNRESTRICTED',
        'Qty (Btg)',
        'Qty Btg',
        'Qty(Btg)',
        'Batang',
        'Btg',
        'Pcs',
        'Pieces',
        'Kuantitas'
      ];

  const explicitQty = parseNumber(getRowValue(row, qtyKeys));

  let valBom = parseNumber(
    getRowValue(row, [
      'TTL STOK BOm',
      'TTL STOK BOM',
      'TTL STOCK BOm',
      'TTL STOCK BOM',
      'TTL STOK',
      'TTL STOCK',
      'Total Stok BOm',
      'Total Stock BOm',
      'Total Stok',
      'Total Stock',
      'STOK BOm',
      'STOCK BOm',
      'STOK BOM',
      'STOCK BOM',
      'S.AKHIR BOm FREE',
      'S.AWAL BOm FREE'
    ])
  );

  // Jika valBom masih 0, cari breakdown stock di SAP (Free + SO + Blok)
  if (valBom <= 0) {
    const akhirFree = parseNumber(getRowValue(row, ['S.AKHIR BOm FREE', 'S.AKHIR BOM FREE', 'SAKHIR BOm FREE']));
    const akhirSo = parseNumber(getRowValue(row, ['S.AKHIR BOm SO', 'S.AKHIR BOM SO', 'SAKHIR BOm SO']));
    const blokBom = parseNumber(getRowValue(row, ['BLOK STOK BOm', 'BLOK STOK BOM']));
    if (akhirFree > 0 || akhirSo > 0 || blokBom > 0) {
      valBom = akhirFree + akhirSo + blokBom;
    }
  }

  let valEom = parseNumber(
    getRowValue(row, [
      'TTL STOCK EOm',
      'TTL STOCK EOM',
      'TTL STOK EOm',
      'TTL STOK EOM',
      'Total Stok EOm',
      'Total Stock EOm',
      'STOK EOm',
      'STOCK EOm',
      'STOK EOM',
      'STOCK EOM',
      'S.AKHIR EOm FREE',
      'S.AWAL EOm FREE'
    ])
  );

  // Jika valEom masih 0, cari breakdown stock di SAP (Free + SO + Blok)
  if (valEom <= 0) {
    const akhirFreeEom = parseNumber(getRowValue(row, ['S.AKHIR EOm FREE', 'S.AKHIR EOM FREE', 'SAKHIR EOm FREE']));
    const akhirSoEom = parseNumber(getRowValue(row, ['S.AKHIR EOm SO', 'S.AKHIR EOM SO', 'SAKHIR EOm SO']));
    const blokEom = parseNumber(getRowValue(row, ['BLOK STOK EOm', 'BLOK STOK EOM']));
    if (akhirFreeEom > 0 || akhirSoEom > 0 || blokEom > 0) {
      valEom = akhirFreeEom + akhirSoEom + blokEom;
    }
  }

  // Jika masih 0, cek kolom Unrestricted use
  if (valBom <= 0 && valEom <= 0) {
    const unres = parseNumber(getRowValue(row, ['Unrestricted', 'UNRESTRICTED', 'Unrestricted Use']));
    if (unres > 0) {
      if (itemType === 'coil') {
        if (unres > 50) {
          valBom = unres; // Berat KG
        } else {
          valEom = unres; // Qty roll
        }
      } else {
        valBom = unres; // Qty btg
      }
    }
  }

  let weightKg = 0;
  let qty = 0;

  if (itemType === 'coil') {
    // ==========================================
    // LOGIKA RESOLUSI COIL & STRIP (HEURISTIK FISIK)
    // Sesuai instruksi definitif: Bobot (KG) diambil langsung dari kolom TTL STOK BOm.
    // Pada SAP bahan baku (ROH):
    // BOm = Base UoM = Kilogram (KG) fisik aktual (contoh data: 18150,00 -> 18.150 kg -> 18,15 Ton).
    // EOm = Entry UoM = Kuantitas Roll / ST (contoh: 1 roll).
    // ==========================================
    if (valBom > 0) {
      weightKg = valBom;
      qty = (valEom > 0 && valEom <= 50) ? valEom : (explicitQty > 0 ? explicitQty : 1);
    } else if (explicitWeight > 0) {
      weightKg = explicitWeight;
      qty = (explicitQty > 0) ? explicitQty : ((valEom > 0 && valEom <= 50) ? valEom : 1);
    } else if (valEom > 0) {
      if (valEom > 50) {
        weightKg = valEom;
        qty = explicitQty > 0 ? explicitQty : 1;
      } else {
        qty = valEom;
        weightKg = 0;
      }
    } else if (explicitQty > 0) {
      qty = explicitQty;
      weightKg = 0;
    }

    return {
      weightKg,
      qty: qty > 0 ? qty : (weightKg > 0 ? 1 : 0)
    };
  }

  // ==========================================
  // LOGIKA RESOLUSI PIPA (FINISHED GOODS)
  // BOm = Batang / Pcs (Kuantitas)
  // EOm = Kilogram (KG) (Berat)
  // ==========================================
  if (explicitWeight > 0 && explicitQty > 0) {
    weightKg = explicitWeight;
    qty = explicitQty;
  } else if (explicitWeight > 0) {
    weightKg = explicitWeight;
    qty = explicitQty > 0 ? explicitQty : (valBom > 0 ? valBom : 1);
  } else if (explicitQty > 0) {
    qty = explicitQty;
    weightKg = valEom > 0 ? valEom : (explicitWeight > 0 ? explicitWeight : 0);
  } else {
    if (valEom > 0 && valBom > 0) {
      if (valBom > valEom && valBom > 200 && valEom <= 50) {
        // Varian langka terbalik pada pipa
        weightKg = valBom;
        qty = valEom;
      } else {
        weightKg = valEom;
        qty = valBom;
      }
    } else if (valEom > 0) {
      weightKg = valEom;
      qty = valBom > 0 ? valBom : 1;
    } else if (valBom > 0) {
      qty = valBom;
      weightKg = 0;
    }
  }

  return {
    weightKg,
    qty: qty > 0 ? qty : (weightKg > 0 ? 1 : 0)
  };
}

export function parseExcelFiles(
  pipeRows: Record<string, unknown>[],
  coilRows: Record<string, unknown>[],
  looRows: Record<string, unknown>[],
  options?: ParseExcelOptions
): ParsedWarehouseState {
  const effectivePipeCapMap = options?.customCapacities?.pipeCapacities || PIPE_CAPACITY_MAP;
  const effectiveCoilCapMap = options?.customCapacities?.coilCapacities || COIL_CAPACITY_MAP;
  const effectiveCoilAreaLabels = options?.customCapacities?.areaLabels || COIL_AREA_LABELS;

  // Pisahkan otomatis baris Coil & Strip dari baris Pipa (mendukung 1 file gabungan zppshstock maupun 2 file terpisah)
  // Menjaga integritas data tanpa deduplikasi intra-file agar total stock pipa sama persis dengan total kolom TTL STOCK EOm di Excel
  let effectivePipeRows: Record<string, unknown>[] = [];
  let effectiveCoilRows: Record<string, unknown>[] = [];

  const processStockRow = (row: Record<string, unknown>, sourceSlot: 'pipe' | 'coil') => {
    if (!row || typeof row !== 'object') return;

    if (sourceSlot === 'pipe') {
      // Data dari slot Pipa:
      // Setiap baris pada file Data Pipa yang diupload user wajib masuk ke effectivePipeRows agar total stock
      // sama persis dengan total kolom TTL STOCK EOm di Excel.
      // Pengecualian hanya untuk baris yang secara eksplisit murni coil dari file gabungan SAP (PAST = 1. STOCK COIL dsb.)
      // dan tidak memiliki dimensi pipa (panjang > 0 atau diameter > 0).
      const past = String(getRowValue(row, ['PAST', 'Past', 'Jenis Stock', 'Kategori Stock', 'Status Barang']) || '').toUpperCase().trim();
      const isExplicitCoil = past.includes('1. STOCK COIL') || past.includes('2. STOCK STRIP') || past.includes('STOCK COIL') || past.includes('STOCK STRIP') || past.includes('RAW MATERIAL') || past.includes('BAHAN BAKU');
      const isExplicitPipe = past.includes('PIPA') || past.includes('PIPE') || past.includes('3. STOCK PIPA');

      const panjang = parseNumber(getRowValue(row, ['PANJANG', 'Panjang', 'Length', 'Length(mm)']));
      const diameter = parseNumber(getRowValue(row, ['DIAM "', 'DIAM MM', 'DIAMETER', 'Diameter', 'OD']));
      const hasPipeDim = diameter > 0 || panjang > 0;

      if (isExplicitCoil && !isExplicitPipe && !hasPipeDim) {
        effectiveCoilRows.push(row);
      } else {
        effectivePipeRows.push(row);
      }
      return;
    }

    if (sourceSlot === 'coil') {
      // Data dari slot Coil:
      // Masuk ke effectiveCoilRows, kecuali jika user mengupload file pipa di slot coil saat slot pipa kosong
      const past = String(getRowValue(row, ['PAST', 'Past', 'Jenis Stock', 'Kategori Stock', 'Status Barang']) || '').toUpperCase().trim();
      const isExplicitPipe = past.includes('PIPA') || past.includes('PIPE') || past.includes('3. STOCK PIPA');
      const isExplicitCoil = past.includes('1. STOCK COIL') || past.includes('2. STOCK STRIP') || past.includes('STOCK COIL') || past.includes('STOCK STRIP') || past.includes('RAW MATERIAL') || past.includes('BAHAN BAKU');

      const panjang = parseNumber(getRowValue(row, ['PANJANG', 'Panjang', 'Length', 'Length(mm)']));
      const diameter = parseNumber(getRowValue(row, ['DIAM "', 'DIAM MM', 'DIAMETER', 'Diameter', 'OD']));
      const hasPipeDim = diameter > 0 || panjang > 0;

      if (pipeRows.length === 0 && (isExplicitPipe || hasPipeDim) && !isExplicitCoil) {
        effectivePipeRows.push(row);
      } else {
        effectiveCoilRows.push(row);
      }
      return;
    }
  };

  pipeRows.forEach((r) => processStockRow(r, 'pipe'));
  coilRows.forEach((r) => processStockRow(r, 'coil'));

  const gudangMap: Record<string, {
    kapasitas: number;
    wipLt: number;
    fgLt: number;
    wipSt: number;
    fgSt: number;
    customerStock: number;
    freeStock: number;
    fastTon: number;
    slowTon: number;
    fgLtSlow: number;
    fgStSlow: number;
    wipLtSlow: number;
    wipStSlow: number;
    fgLtFast: number;
    fgStFast: number;
    wipLtFast: number;
    wipStFast: number;
    primeTon: number;
    primeLtTon: number;
    primeStTon: number;
    gradeETon: number;
    gradeELtTon: number;
    gradeEStTon: number;
    gradeCTon: number;
    gradeCLtTon: number;
    gradeCStTon: number;
    qtyLt: number;
    qtySt: number;
    yearlySlowTon: Record<string, number>;
  }> = {};

  const allGudangs = ['Gd.01', 'Gd.02', 'Gd.03', 'Gd.04', 'Gd.05', 'Gd.10', 'Gd.11', 'Gd.12', 'Gd.13', 'Gd.14'];
  allGudangs.forEach(g => {
    gudangMap[g] = {
      kapasitas: effectivePipeCapMap[g] ?? PIPE_CAPACITY_MAP[g] ?? 500,
      wipLt: 0,
      fgLt: 0,
      wipSt: 0,
      fgSt: 0,
      customerStock: 0,
      freeStock: 0,
      fastTon: 0,
      slowTon: 0,
      fgLtSlow: 0,
      fgStSlow: 0,
      wipLtSlow: 0,
      wipStSlow: 0,
      fgLtFast: 0,
      fgStFast: 0,
      wipLtFast: 0,
      wipStFast: 0,
      primeTon: 0,
      primeLtTon: 0,
      primeStTon: 0,
      gradeETon: 0,
      gradeELtTon: 0,
      gradeEStTon: 0,
      gradeCTon: 0,
      gradeCLtTon: 0,
      gradeCStTon: 0,
      qtyLt: 0,
      qtySt: 0,
      yearlySlowTon: {},
    };
  });

  const ncItemAggMap: Record<string, {
    gudang: string;
    ukuran: string;
    customer: string;
    kodeMaterial: string;
    type: 'LT' | 'ST';
    grade: 'Grade C' | 'Grade E';
    fgTon: number;
    wipTon: number;
    totalTon: number;
    qty: number;
    noNCList: Set<string>;
    remarksList: Set<string>;
    noNC?: string;
    remarks: string;
  }> = {};

  const customerBreakdownMap: Record<string, Record<string, { qty: number; tonase: number }>> = {};
  const stockByMaterial: Record<string, {
    fgTon: number;
    wipTon: number;
    fgQty: number;
    wipQty: number;
    primeTon: number;
    gradeCTon: number;
    gradeETon: number;
    customer: string;
    ukuran: string;
    type: 'LT' | 'ST';
    gudang: string;
    gudangList: Set<string>;
    gudangBreakdown: Record<string, {
      fgTon: number;
      wipTon: number;
      totalStockTon: number;
      fgQty: number;
      wipQty: number;
      totalStockQty: number;
      primeTon: number;
      gradeCTon: number;
      gradeETon: number;
    }>;
    batches: Array<{ batch: string; date: string; rawDate: unknown; qty: number; tonase: number }>;
  }> = {};

  const unfifoPipeList: UnfifoPipeItem[] = [];

  // 1. Process Raw Pipe Stock
  effectivePipeRows.forEach((row, idx) => {
    const sloc = String(getRowValue(row, ['SLOC', 'Gudang', 'Storage Location', 'SLoc', 'Sloc']) || '').trim();
    const rawPanjang = String(getRowValue(row, ['PANJANG', 'Panjang', 'Length', 'Length(mm)']) || '').trim();
    const matNum = String(getRowValue(row, ['MATERIAL NUMBER', 'Material Number', 'Material', 'Kode Material', 'Material No']) || '').trim();
    const desc = String(getRowValue(row, ['DESCRIPTION', 'Description', 'Deskripsi']) || '').trim();
    const rawBatchEarly = String(getRowValue(row, ['BATCH', 'Batch', 'Lot', 'No. Batch', 'No Batch']) || '').trim();
    const rawCustEarly = String(getRowValue(row, ['Customer', 'CUSTOMER', 'Nama Customer', 'Pelanggan', 'Customers Gabungan']) || '').trim();
    const rawPastEarly = String(getRowValue(row, ['PAST', 'Past', 'Jenis Stock', 'Kategori Stock', 'Status Barang']) || '').trim();
    const rawUkuranEarly = String(getRowValue(row, ['Ukuran', 'UKURAN', 'Dimension', 'Dimensi']) || '').trim();
    const diamEarly = parseNumber(getRowValue(row, ['DIAM "', 'DIAM MM', 'DIAMETER', 'Diameter', 'OD']));
    const panjangEarly = parseNumber(rawPanjang);

    // Lewati baris Grand Total / Subtotal / Overall Result dari export ALV SAP atau Excel pivot
    // agar tidak menggandakan seluruh stok gudang ke fallback Gd.01 maupun mencemari stockByMaterial.
    if (
      isSummaryLabel(sloc) ||
      isSummaryLabel(matNum) ||
      isSummaryLabel(desc) ||
      isSummaryLabel(rawCustEarly) ||
      isSummaryLabel(rawPastEarly)
    ) {
      return;
    }
    const hasPipeIdentity = Boolean(
      matNum || desc || rawBatchEarly || rawUkuranEarly || diamEarly > 0 || panjangEarly > 0
    );
    if (!hasPipeIdentity) return;

    const g = normalizeGudang(sloc);

    const { weightKg, qty: resolvedPipeQty } = resolveStockWeightAndQty(row, 'pipe');
    const tonase = weightKg / 1000;
    if (tonase === 0 || isNaN(tonase)) return;

    const { dimension: cleanDim, panjangMm: extractedPanjang } = extractPipeDimension(desc, matNum, rawPanjang);

    const isST = extractedPanjang < 3000;
    const isLT = !isST;

    const status = String(getRowValue(row, ['Status', 'STATUS', 'Proses', 'Process', 'Status Proses', 'Jenis Proses', 'STAT', 'Kategori', 'Status Barang']) || '').toUpperCase().trim();
    const upperDesc = desc.toUpperCase();

    // Klasifikasi status FG vs WIP (Aturan Resmi Spindo):
    // Jika pada kolom DESCRIPTION terdapat kata kunci "MP" -> FG (Finished Goods), selain itu -> WIP (Work In Process)
    const hasMPKeyword = /\bMP\b/i.test(desc) || /\bMP\s/i.test(desc) || /\sMP\b/i.test(desc);
    const isExplicitFG = /\bFG\b/.test(status) || status.includes('FINISHED') || status.includes('SUDAH');
    const isExplicitWIP = /\bWIP\b/.test(status) || status.includes('BELUM');

    const isFG = isExplicitWIP ? false : (isExplicitFG || hasMPKeyword);
    const isWIP = !isFG;

    const customer = String(getRowValue(row, ['Customer', 'CUSTOMER', 'Nama Customer', 'Pelanggan', 'Customers Gabungan']) || '').trim();
    const hasCustomer = customer !== '' && !customer.toUpperCase().includes('GENERAL') && customer !== '0';

    const pasm = String(getRowValue(row, ['PASM', 'PASM Status', 'Status PASM']) || '').toUpperCase();
    const isSlow = pasm.includes('SLOW') || pasm === 'S';

    const pasg = String(getRowValue(row, ['PASG', 'PASG Status', 'Status PASG']) || '').toUpperCase();
    const rawBatch = String(getRowValue(row, ['BATCH', 'Batch', 'Lot', 'No. Batch', 'No Batch']) || '').trim();
    const upperBatch = rawBatch.toUpperCase();

    // Kolom CUST.REMARK / No NC dari file SAP raw
    const rawCustRemark = String(
      getRowValue(row, [
        'CUST.REMARK',
        'CUST. REMARK',
        'CUST_REMARK',
        'Cust. Remarks',
        'Cust. Remark',
        'Cust Remarks',
        'CUSTOMER REMARK',
        'REMARKS',
        'Remarks',
        'Catatan Mutu',
        'Keterangan',
        'Alasan NC',
        'ALASAN',
        'Alasan',
        'STATUS MUTU'
      ]) || ''
    ).trim();

    const rawNoNC = String(
      getRowValue(row, [
        'NO NC',
        'No NC',
        'No. NC',
        'NO_NC',
        'No_NC',
        'NO NCR',
        'No NCR',
        'No. NCR',
        'NCR',
        'NO DOKUMEN',
        'No Dokumen',
        'No. Dokumen',
        'NO NC/NCR',
        'No NC/NCR'
      ]) || ''
    ).trim();

    // Ekstrak dan standardisasi pola nomor dokumen NC jika tertulis di dalam CUST.REMARK atau kolom NO NC
    const extractedFromRemark = extractNCRAndRemark(rawCustRemark);
    const extractedNoNC = rawNoNC ? normalizeNCRNumber(rawNoNC) : (extractedFromRemark.ncrNumber || '');
    const finalNoNC = extractedNoNC ? normalizeNCRNumber(extractedNoNC) : '';

    const upperCust = rawCustRemark.toUpperCase();

    // Deteksi UNFIFO Pipa: Hanya jika kolom UNFIFO atau PASM secara eksplisit berisi penanda
    const rawUnfifo = String(getRowValue(row, ['UNFIFO', 'Unfifo', 'STATUS UNFIFO', 'Status UNFIFO']) || '').toUpperCase().trim();
    const isUnfifoPipe = Boolean(rawUnfifo) || isSlow;

    // Suffix A / 0A / F0A = Prime (bukan NC), harus dicek SEBELUM grade C/E
    const endsWithPrime = upperBatch.endsWith('A') || upperBatch.endsWith('0A') || upperBatch.endsWith('F0A');

    const endsWithC = !endsWithPrime && (upperBatch.endsWith('C') || upperBatch.endsWith('0C') || upperBatch.endsWith('L0C'));
    const endsWithE = !endsWithPrime && (upperBatch.endsWith('E') || upperBatch.endsWith('0E') || upperBatch.endsWith('L0E'));

    // Grade hanya dari akhiran batch C/E. Baris tanpa suffix C/E tidak masuk grade mana pun.
    const isGradeC = endsWithC;
    const isGradeE = endsWithE;

    const isNC = !endsWithPrime && (
      isGradeC ||
      isGradeE ||
      pasg.includes('NON') ||
      pasg.includes('NC') ||
      upperCust.includes('NCR') ||
      upperCust.includes('DEPORMASI') ||
      upperCust.includes('DEFORMASI') ||
      upperCust.includes('KARAT') ||
      upperCust.includes('CACAT') ||
      upperCust.includes('RETURN') ||
      upperCust.includes('OVER') ||
      upperCust.includes('KL') ||
      upperCust.includes('KD') ||
      upperCust.includes('KLD') ||
      Boolean(finalNoNC) ||
      (rawCustRemark !== '' && rawCustRemark !== '-' && rawCustRemark !== '0' && rawCustRemark !== 'PRIME' && !rawCustRemark.startsWith('OK'))
    );

    const target = gudangMap[g] || gudangMap['Gd.01'];

    if (isLT && isWIP) target.wipLt += tonase;
    if (isLT && isFG) target.fgLt += tonase;
    if (isST && isWIP) target.wipSt += tonase;
    if (isST && isFG) target.fgSt += tonase;

    const rowQty = resolvedPipeQty > 0
      ? resolvedPipeQty
      : parseNumber(getRowValue(row, ['Unrestricted', 'UNRESTRICTED', 'TTL STOK BOm', 'TTL STOK BOM', 'TTL STOCK BOm', 'Qty', 'Qty (Btg)']) || 0);

    // Qty (batang) per gudang & tipe pipa — dipakai kolom Qty di menu Pipa NC
    if (isLT) target.qtyLt += rowQty;
    else target.qtySt += rowQty;

    if (hasCustomer) {
      target.customerStock += tonase;
      if (!customerBreakdownMap[g]) customerBreakdownMap[g] = {};
      if (!customerBreakdownMap['ALL']) customerBreakdownMap['ALL'] = {};

      const custKey = customer;
      if (!customerBreakdownMap[g][custKey]) customerBreakdownMap[g][custKey] = { qty: 0, tonase: 0 };
      customerBreakdownMap[g][custKey].qty += rowQty;
      customerBreakdownMap[g][custKey].tonase += tonase;

      if (!customerBreakdownMap['ALL'][custKey]) customerBreakdownMap['ALL'][custKey] = { qty: 0, tonase: 0 };
      customerBreakdownMap['ALL'][custKey].qty += rowQty;
      customerBreakdownMap['ALL'][custKey].tonase += tonase;
    } else {
      target.freeStock += tonase;
    }

    if (isSlow) {
      target.slowTon += tonase;
      if (isLT && isFG) target.fgLtSlow += tonase;
      if (isST && isFG) target.fgStSlow += tonase;
      if (isLT && isWIP) target.wipLtSlow += tonase;
      if (isST && isWIP) target.wipStSlow += tonase;
    } else {
      target.fastTon += tonase;
      if (isLT && isFG) target.fgLtFast += tonase;
      if (isST && isFG) target.fgStFast += tonase;
      if (isLT && isWIP) target.wipLtFast += tonase;
      if (isST && isWIP) target.wipStFast += tonase;
    }

    // Tahun produksi (Prod. Year) — dipakai agregasi slow per tahun + drilldown UNFIFO
    const extractedYear = extractProductionYear(row, rawBatch);

    if (isSlow) {
      if (!target.yearlySlowTon[extractedYear]) target.yearlySlowTon[extractedYear] = 0;
      target.yearlySlowTon[extractedYear] += tonase;
    }

    // Hanya baris NC dengan suffix batch C/E yang masuk bucket grade.
    // Baris NC tanpa suffix C/E (mis. batch B) diabaikan dari Grade C/E dan tidak dianggap Prime.
    const assignedGrade: 'Grade C' | 'Grade E' = isGradeC ? 'Grade C' : 'Grade E';
    const isGradedNC = isNC && (isGradeC || isGradeE);

    if (isGradedNC) {
      if (assignedGrade === 'Grade C') {
        target.gradeCTon += tonase;
        if (isLT) target.gradeCLtTon += tonase;
        else target.gradeCStTon += tonase;
      } else {
        target.gradeETon += tonase;
        if (isLT) target.gradeELtTon += tonase;
        else target.gradeEStTon += tonase;
      }

      const custName = customer || 'General Stock';
      // Agregasi Pipa NC per: Gudang + Ukuran + Customer + Tipe (LT/ST) + Grade
      const aggKey = `${g}|${cleanDim}|${custName}|${isLT ? 'LT' : 'ST'}|${assignedGrade}`;

      if (!ncItemAggMap[aggKey]) {
        ncItemAggMap[aggKey] = {
          gudang: g,
          ukuran: cleanDim,
          customer: custName,
          kodeMaterial: matNum || 'N/A',
          type: isLT ? 'LT' : 'ST',
          grade: assignedGrade,
          fgTon: 0,
          wipTon: 0,
          totalTon: 0,
          qty: 0,
          noNCList: new Set<string>(),
          remarksList: new Set<string>(),
          remarks: rawCustRemark || '-'
        };
      }

      if (finalNoNC) ncItemAggMap[aggKey].noNCList.add(finalNoNC);
      if (rawCustRemark && rawCustRemark !== '-' && rawCustRemark !== '0') {
        ncItemAggMap[aggKey].remarksList.add(rawCustRemark);
      }

      if (isFG) ncItemAggMap[aggKey].fgTon += tonase;
      if (isWIP) ncItemAggMap[aggKey].wipTon += tonase;
      ncItemAggMap[aggKey].totalTon += tonase;
      ncItemAggMap[aggKey].qty += rowQty;
    } else if (!isNC) {
      target.primeTon += tonase;
      if (isLT) target.primeLtTon += tonase;
      else target.primeStTon += tonase;
    }

    const rawKodeMat = matNum || `MAT-${idx}`;
    const baseKodeMat = getMaterialBaseKey(rawKodeMat);
    const pipeGrade: 'PRIME' | 'Grade C' | 'Grade E' | null = !isNC ? 'PRIME' : isGradeC ? 'Grade C' : isGradeE ? 'Grade E' : null;

    if (!stockByMaterial[baseKodeMat]) {
      stockByMaterial[baseKodeMat] = {
        fgTon: 0,
        wipTon: 0,
        fgQty: 0,
        wipQty: 0,
        primeTon: 0,
        gradeCTon: 0,
        gradeETon: 0,
        customer: customer || 'General Stock',
        ukuran: cleanDim,
        type: isLT ? 'LT' : 'ST',
        gudang: g,
        gudangList: new Set<string>(),
        gudangBreakdown: {},
        batches: []
      };
    }
    stockByMaterial[baseKodeMat].gudangList.add(g);
    if (!stockByMaterial[baseKodeMat].gudangBreakdown[g]) {
      stockByMaterial[baseKodeMat].gudangBreakdown[g] = {
        fgTon: 0,
        wipTon: 0,
        totalStockTon: 0,
        fgQty: 0,
        wipQty: 0,
        totalStockQty: 0,
        primeTon: 0,
        gradeCTon: 0,
        gradeETon: 0
      };
    }

    if (pipeGrade === 'PRIME') {
      stockByMaterial[baseKodeMat].primeTon += tonase;
      stockByMaterial[baseKodeMat].gudangBreakdown[g].primeTon += tonase;
    } else if (pipeGrade === 'Grade C') {
      stockByMaterial[baseKodeMat].gradeCTon += tonase;
      stockByMaterial[baseKodeMat].gudangBreakdown[g].gradeCTon += tonase;
    } else if (pipeGrade === 'Grade E') {
      stockByMaterial[baseKodeMat].gradeETon += tonase;
      stockByMaterial[baseKodeMat].gudangBreakdown[g].gradeETon += tonase;
    }

    if (isFG) {
      stockByMaterial[baseKodeMat].fgTon += tonase;
      stockByMaterial[baseKodeMat].fgQty += rowQty;
      stockByMaterial[baseKodeMat].gudangBreakdown[g].fgTon += tonase;
      stockByMaterial[baseKodeMat].gudangBreakdown[g].fgQty += rowQty;
      stockByMaterial[baseKodeMat].gudangBreakdown[g].totalStockTon += tonase;
      stockByMaterial[baseKodeMat].gudangBreakdown[g].totalStockQty += rowQty;
    }
    if (isWIP) {
      stockByMaterial[baseKodeMat].wipTon += tonase;
      stockByMaterial[baseKodeMat].wipQty += rowQty;
      stockByMaterial[baseKodeMat].gudangBreakdown[g].wipTon += tonase;
      stockByMaterial[baseKodeMat].gudangBreakdown[g].wipQty += rowQty;
      stockByMaterial[baseKodeMat].gudangBreakdown[g].totalStockTon += tonase;
      stockByMaterial[baseKodeMat].gudangBreakdown[g].totalStockQty += rowQty;
    }

    const rawIncDate = getRowValue(row, ['Inc.Date', 'Posting Date', 'TPTP Inc.Date', 'Prod. Year']);
    const formattedDate = formatSapDate(rawIncDate, rawBatch);
    const qty = resolvedPipeQty > 0
      ? resolvedPipeQty
      : parseNumber(row['TTL STOK BOm'] || row['TTL STOK BOM'] || row['Qty'] || 1);
    stockByMaterial[baseKodeMat].batches.push({
      batch: rawBatch,
      date: formattedDate,
      rawDate: rawIncDate,
      qty,
      tonase
    });

    if (isUnfifoPipe) {
      unfifoPipeList.push({
        gudang: g,
        kodeMaterial: matNum || rawKodeMat,
        ukuran: cleanDim,
        customer: customer || 'General Stock',
        batch: rawBatch,
        qtyBtg: Math.round(rowQty || qty),
        tonase: Number(tonase.toFixed(3)),
        incDate: formattedDate,
        prodYear: extractedYear,
        unfifoStatus: isSlow ? 'SLOW MOVING' : (rawUnfifo || 'UNFIFO'),
        processType: isFG ? 'FG' : 'WIP'
      });
    }
  });

  const pipeCapacities: WarehousePipeCapacity[] = allGudangs.map(g => {
    const d = gudangMap[g];
    const totalStock = d.wipLt + d.fgLt + d.wipSt + d.fgSt;
    const persenTerisi = d.kapasitas > 0 ? (totalStock / d.kapasitas) * 100 : 0;
    const selisih = d.kapasitas - totalStock;
    const persenFreeStock = totalStock > 0 ? (d.freeStock / totalStock) * 100 : 0;

    return {
      gudang: g,
      kapasitas: Number(d.kapasitas.toFixed(1)),
      stock: Number(totalStock.toFixed(3)),
      persenTerisi: Number(persenTerisi.toFixed(1)),
      selisih: Number(selisih.toFixed(3)),
      wipLt: Number(d.wipLt.toFixed(3)),
      fgLt: Number(d.fgLt.toFixed(3)),
      wipSt: Number(d.wipSt.toFixed(3)),
      fgSt: Number(d.fgSt.toFixed(3)),
      customerStock: Number(d.customerStock.toFixed(3)),
      freeStock: Number(d.freeStock.toFixed(3)),
      persenFreeStock: Number(persenFreeStock.toFixed(1)),
    };
  });

  const fastSlowData: FastSlowPipe[] = allGudangs.map(g => {
    const d = gudangMap[g];
    const total = d.fastTon + d.slowTon;
    const fastPersen = total > 0 ? (d.fastTon / total) * 100 : 0;
    const slowPersen = total > 0 ? (d.slowTon / total) * 100 : 0;

    return {
      gudang: g,
      fastTon: Number(d.fastTon.toFixed(3)),
      fastPersen: Number(fastPersen.toFixed(1)),
      slowTon: Number(d.slowTon.toFixed(3)),
      slowPersen: Number(slowPersen.toFixed(1)),
      totalTon: Number(total.toFixed(3)),
      fgLtSlow: Number(d.fgLtSlow.toFixed(3)),
      fgStSlow: Number(d.fgStSlow.toFixed(3)),
      wipLtSlow: Number(d.wipLtSlow.toFixed(3)),
      wipStSlow: Number(d.wipStSlow.toFixed(3)),
      fgFastTon: Number(((d.fgLtFast || 0) + (d.fgStFast || 0)).toFixed(3)),
      wipFastTon: Number(((d.wipLtFast || 0) + (d.wipStFast || 0)).toFixed(3)),
      fgLtFast: Number(d.fgLtFast.toFixed(3)),
      fgStFast: Number(d.fgStFast.toFixed(3)),
      wipLtFast: Number(d.wipLtFast.toFixed(3)),
      wipStFast: Number(d.wipStFast.toFixed(3)),
      yearlySlowTon: Object.fromEntries(
        Object.entries(d.yearlySlowTon).map(([k, v]) => [k, Number(v.toFixed(3))])
      ),
    };
  });

  const ncWarehouseData: PipeNCWarehouse[] = allGudangs.map(g => {
    const d = gudangMap[g];
    const total = d.primeTon + d.gradeETon + d.gradeCTon;
    const persenGradeE = total > 0 ? (d.gradeETon / total) * 100 : 0;
    return {
      gudang: g,
      prime: Number(d.primeTon.toFixed(3)),
      gradeE: Number(d.gradeETon.toFixed(3)),
      gradeC: Number(d.gradeCTon.toFixed(3)),
      persenGradeE: Number(persenGradeE.toFixed(1)),
      primeLt: Number(d.primeLtTon.toFixed(3)),
      primeSt: Number(d.primeStTon.toFixed(3)),
      gradeELt: Number(d.gradeELtTon.toFixed(3)),
      gradeESt: Number(d.gradeEStTon.toFixed(3)),
      gradeCLt: Number(d.gradeCLtTon.toFixed(3)),
      gradeCSt: Number(d.gradeCStTon.toFixed(3)),
      qty: Math.round(d.qtyLt + d.qtySt),
      qtyLt: Math.round(d.qtyLt),
      qtySt: Math.round(d.qtySt),
    };
  });

  const parsedNCItems: PipeNCItem[] = Object.values(ncItemAggMap)
    .sort((a, b) => b.totalTon - a.totalTon)
    .map((item, idx) => {
      const noNCJoined = Array.from(item.noNCList).filter(Boolean).join(', ');
      const rawRemarks = Array.from(item.remarksList).filter((r) => r && r !== '-' && r !== '0');
      const remarksJoined = rawRemarks.join('; ');
      return {
        id: `nc-${idx + 1}`,
        gudang: item.gudang,
        ukuran: item.ukuran,
        customer: item.customer,
        kodeMaterial: item.kodeMaterial,
        type: item.type,
        grade: item.grade,
        fgTon: Number(item.fgTon.toFixed(3)),
        wipTon: Number(item.wipTon.toFixed(3)),
        totalTon: Number(item.totalTon.toFixed(3)),
        qty: item.qty > 0 ? Math.round(item.qty) : undefined,
        noNC: noNCJoined || undefined,
        remarks: remarksJoined || (item.remarks !== '-' ? item.remarks : (item.grade === 'Grade C' ? 'Grade C Repair' : 'Hold Mutu Grade E')),
      };
    });

  // 2. Process Coil & Strip
  const coilAreaMap: Record<string, { coilQty: number; coilTon: number; stripQty: number; stripTon: number; kap: number }> = {};
  const unfifoCoilList: UnfifoCoilItem[] = [];

  Object.keys(effectiveCoilCapMap).forEach((g) => {
    coilAreaMap[g] = { coilQty: 0, coilTon: 0, stripQty: 0, stripTon: 0, kap: effectiveCoilCapMap[g] || 7000 };
  });

  effectiveCoilRows.forEach(row => {
    const sloc = String(getRowValue(row, ['SLOC', 'Gudang', 'Storage Location', 'SLoc', 'Sloc']) || '').trim();
    const rawMatNum = String(getRowValue(row, ['MATERIAL NUMBER', 'Material Number', 'Kode Material', 'Material', 'Material No']) || '').trim();
    const rawSpec = String(getRowValue(row, ['Coil Specification', 'COIL SPECIFICATION', 'Coil Spec', 'Specification', 'Spec', 'DESCRIPTION', 'Description']) || '').trim();
    const desc = String(getRowValue(row, ['DESCRIPTION', 'Description', 'Deskripsi', 'Coil Specification']) || rawSpec).toUpperCase().trim();
    const rawBatchCheck = String(getRowValue(row, ['BATCH', 'Batch', 'Lot']) || '').trim();
    const tebalCheck = parseNumber(getRowValue(row, ['TEBAL', 'Tebal', 'TEBAL AKTUAL', 'Tebal Aktual', 'Thickness']) || 0);
    const lebarCheck = parseNumber(getRowValue(row, ['LEBAR', 'Lebar', 'Width']) || 0);

    if (
      isSummaryLabel(sloc) ||
      isSummaryLabel(rawMatNum) ||
      isSummaryLabel(rawSpec) ||
      isSummaryLabel(desc)
    ) {
      return;
    }
    if (!rawMatNum && !rawSpec && !desc && !rawBatchCheck && tebalCheck <= 0 && lebarCheck <= 0) {
      return;
    }

    const g = normalizeCoilGudang(sloc);
    const jenisMat = String(getRowValue(row, [
      'Jenis Material',
      'Jenis_Material',
      'JenisMaterial',
      'Jenis',
      'Jenis Bahan',
      'Kategori',
      'Category',
      'Tipe'
    ]) || '').toUpperCase();
    const isExplicitCoil = jenisMat === 'COIL' || jenisMat.includes('COIL') || desc.includes('COIL') || rawSpec.toUpperCase().includes('COIL');
    const isExplicitStrip = jenisMat === 'STRIP' || jenisMat.includes('STRIP') || jenisMat.includes('SLIT') ||
                    desc.includes('STRIP') || desc.includes('SLIT') || rawSpec.toUpperCase().includes('STRIP') || rawSpec.toUpperCase().includes('SLIT');

    // Strip hanya jika secara eksplisit Strip, atau kode material Strip (S1-, S2-, RS-) DAN bukan Coil eksplisit, DAN bukan grade baja seperti SPHC/SS400/SAE
    const isMatStripCode = /^R?S[0-9\-_]/i.test(rawMatNum) &&
      !rawMatNum.toUpperCase().startsWith('SP') &&
      !rawMatNum.toUpperCase().startsWith('SS') &&
      !rawMatNum.toUpperCase().startsWith('SA');

    const isStrip = isExplicitStrip ? true : (isExplicitCoil ? false : isMatStripCode);

    const { weightKg, qty: resolvedCoilQty } = resolveStockWeightAndQty(row, 'coil');
    const tonase = weightKg / 1000;
    const rawQty = resolvedCoilQty;

    if (!coilAreaMap[g]) {
      coilAreaMap[g] = { coilQty: 0, coilTon: 0, stripQty: 0, stripTon: 0, kap: effectiveCoilCapMap[g] || 7000 };
    }

    const target = coilAreaMap[g];
    if (isStrip) {
      target.stripQty += rawQty;
      target.stripTon += tonase;
    } else {
      target.coilQty += rawQty;
      target.coilTon += tonase;
    }

    // Deteksi UNFIFO Coil: Gunakan kolom PASM (SLOW/S atau terisi status non-kosong/non-FAST) atau kolom UNFIFO
    const rawUnfifo = String(getRowValue(row, ['UNFIFO', 'Unfifo', 'STATUS UNFIFO', 'Status UNFIFO']) || '').toUpperCase().trim();
    const rawPasm = String(getRowValue(row, ['PASM', 'PASM Status', 'Status PASM']) || '').toUpperCase().trim();
    const rawCustRemark = String(getRowValue(row, ['CUST.REMARK', 'CUST REMARK', 'Cust Remark', 'Cust. Remark', 'Remark', 'Remarks', 'Catatan']) || '').trim();
    const rawManuf = String(getRowValue(row, ['C.MANUFAKTUR', 'C.Manufaktur', 'CMANUFAKTUR', 'C_MANUFAKTUR', 'Manufaktur', 'Manufacturer']) || '-');
    const rawBatch = String(getRowValue(row, ['BATCH', 'Batch', 'Lot']) || '');
    const tebal = parseNumber(getRowValue(row, ['TEBAL', 'Tebal', 'TEBAL AKTUAL', 'Tebal Aktual', 'Thickness']) || 0);
    const lebar = parseNumber(getRowValue(row, ['LEBAR', 'Lebar', 'Width']) || 0);
    const rawIncDate = getRowValue(row, ['Inc.Date', 'TPTP Inc.Date', 'Posting Date', 'REMARKS', 'Remarks']);
    const formattedIncDate = formatSapDate(rawIncDate, rawBatch);

    const isPasmUnfifo = rawPasm !== '' && !rawPasm.includes('FAST') && rawPasm !== 'F';
    const isUnfifoCoil = Boolean(rawUnfifo) || isPasmUnfifo;

    if (isUnfifoCoil) {
      unfifoCoilList.push({
        gudang: g,
        kodeMaterial: rawMatNum || desc,
        specification: rawSpec || desc,
        manufaktur: rawManuf,
        batch: rawBatch,
        tebal,
        lebar,
        qtyRoll: Math.round(rawQty),
        tonase: Number(tonase.toFixed(3)),
        incDate: formattedIncDate,
        unfifoStatus: rawPasm || rawUnfifo || 'UNFIFO',
        issueNote: rawCustRemark && rawCustRemark !== '-' && rawCustRemark !== '0' ? rawCustRemark : undefined,
      });
    }
  });

  const coilStripData: CoilStripArea[] = Object.keys(coilAreaMap)
    .filter(g => {
      const d = coilAreaMap[g];
      return d.coilTon > 0 || d.stripTon > 0 || d.coilQty > 0 || d.stripQty > 0;
    })
    .map(g => {
    const d = coilAreaMap[g];
    const totalQty = d.coilQty + d.stripQty;
    const totalTon = d.coilTon + d.stripTon;
    const persenTerisi = d.kap > 0 ? (totalTon / d.kap) * 100 : 0;

    return {
      gudang: g,
      area: effectiveCoilAreaLabels[g] || COIL_AREA_LABELS[g] || `Area ${g}`,
      coilQty: Math.round(d.coilQty),
      coilTon: Number(d.coilTon.toFixed(2)),
      stripQty: Math.round(d.stripQty),
      stripTon: Number(d.stripTon.toFixed(2)),
      totalQty: Math.round(totalQty),
      totalTon: Number(totalTon.toFixed(2)),
      kapasitas: d.kap,
      persenTerisi: Number(persenTerisi.toFixed(1)),
    };
  });

  // 3. Process LOO
  const looSTList: LooComparisonItem[] = [];
  const looLTList: LooComparisonItem[] = [];

  const looAggMap: Record<string, {
    customer: string;
    customerList: Set<string>;
    ukuran: string;
    kodeMaterial: string;
    looTon: number;
    looQty: number;
    type: 'LT' | 'ST';
  }> = {};

  looRows.forEach(row => {
    let rawKodeMat = String(
      getRowValue(row, [
        'Material',
        'Material Number',
        'Material Code',
        'Material No',
        'Mat. No',
        'Mat. Number',
        'Item Code',
        'Item',
        'Item No',
        'Kode Material',
        'Kode Barang',
        'Kode',
        'Matnr',
        'Part Number',
        'Part No',
        'Materialnummer',
        'Material / Ukuran',
        'Ukuran'
      ]) || ''
    ).trim();

    const desc = String(
      getRowValue(row, [
        'Description',
        'Material Description',
        'Item Description',
        'DESCRIPTION',
        'Deskripsi',
        'Deskripsi Material',
        'Nama Barang',
        'Nama Material',
        'Ukuran',
        'Spec',
        'Specification',
        'Dimensi',
        'Dimension'
      ]) || rawKodeMat
    ).trim();

    if (!rawKodeMat && !desc) return;
    if (!rawKodeMat) rawKodeMat = desc;

    if (isSummaryLabel(rawKodeMat) || isSummaryLabel(desc)) {
      return;
    }

    if (isCoilOrStripMaterial(desc, rawKodeMat)) {
      return;
    }

    const rawBeratKurang = parseNumber(
      getRowValue(row, [
        'Kurang (KG)',
        'Berat Kurang (KG)',
        'Berat Kurang',
        'Order (KG)',
        'Berat Order (KG)',
        'Berat Order',
        'Qty.Kurang',
        'Qty Kurang',
        'Qty Kurang (KG)',
        'Open Qty (KG)',
        'Open Quantity (KG)',
        'Open Weight (KG)',
        'Open Weight',
        'Open KG',
        'Open Ton',
        'Outs (KG)',
        'Outs Qty (KG)',
        'Outs Qty',
        'Outs Weight',
        'Outstanding (KG)',
        'Outstanding',
        'Sisa (KG)',
        'Sisa Order (KG)',
        'Sisa Order',
        'Sisa Qty',
        'Total Kurang',
        'Total Kurang (KG)',
        'Total Order (KG)',
        'Total Order',
        'KURANG (KG)',
        'ORDER (KG)',
        'Weight',
        'Tonase',
        'Berat',
        'Net Weight',
        'Total Weight',
        'Quantity',
        'Kuantitas',
        'Qty',
        'Jumlah'
      ]) || 0
    );

    let looTon = rawBeratKurang / 1000;
    // Jika kolom langsung satuan Ton
    if (rawBeratKurang > 0 && rawBeratKurang < 100) {
      const tonHeader = getRowValue(row, ['Tonase', 'Open Ton', 'LOO Ton', 'Order (Ton)', 'Kurang (Ton)']);
      if (tonHeader) {
        looTon = rawBeratKurang;
      }
    }

    const looQty = parseNumber(
      getRowValue(row, [
        'Qty.Kurang',
        'Qty Kurang',
        'Qty. Order',
        'Qty Order',
        'Qty Btg',
        'Qty Pcs',
        'Outs Btg',
        'Outs Pcs',
        'Sisa Btg',
        'Sisa Pcs',
        'Open Btg',
        'Open Pcs',
        'Btg',
        'Pcs',
        'Batang',
        'QTY.KURANG',
        'QTY ORDER',
        'Quantity',
        'Qty',
        'Kuantitas',
        'Jumlah'
      ]) || 0
    );

    const custName = String(
      getRowValue(row, [
        'Pelanggan',
        'Nama Pelanggan',
        'Pelanggan                    .',
        'Customers Gabungan',
        'Customer',
        'Customer Name',
        'Nama Customer',
        'Nama Pemesan',
        'Pemesan',
        'CUSTOMER',
        'Sold to party',
        'Sold-to party',
        'Ship to party',
        'Ship-to party',
        'Sold To',
        'Ship To',
        'Name 1',
        'Name 2',
        'Nama 1',
        'Nama 2',
        'Cust Name',
        'Cust',
        'Client',
        'Buyer'
      ]) || ''
    ).trim();

    if (isSummaryLabel(custName)) return;

    const baseLooMat = getMaterialBaseKey(rawKodeMat);
    const { dimension: looCleanDim, panjangMm: looPanjang } = extractPipeDimension(desc, rawKodeMat);
    const type: 'LT' | 'ST' = looPanjang < 3000 ? 'ST' : 'LT';

    if (!looAggMap[baseLooMat]) {
      looAggMap[baseLooMat] = {
        customer: custName || 'General Customer',
        customerList: new Set<string>(),
        ukuran: looCleanDim,
        kodeMaterial: baseLooMat,
        looTon: 0,
        looQty: 0,
        type
      };
    }
    if (custName && custName !== '0' && custName !== '-' && !custName.toUpperCase().includes('GENERAL')) {
      looAggMap[baseLooMat].customerList.add(custName);
    }
    looAggMap[baseLooMat].looTon += looTon;
    looAggMap[baseLooMat].looQty += looQty;
  });

  const combinedMatKeys = Array.from(new Set([...Object.keys(stockByMaterial), ...Object.keys(looAggMap)]));

  combinedMatKeys.forEach((k) => {
    const stock = stockByMaterial[k];
    const loo = looAggMap[k];

    if (isCoilOrStripMaterial(stock?.ukuran, k) || isCoilOrStripMaterial(loo?.ukuran, k)) {
      return;
    }

    if (!loo && (!stock || (stock.fgTon + stock.wipTon) <= 0)) {
      return;
    }

    const looCustStr = loo?.customerList && loo.customerList.size > 0
      ? Array.from(loo.customerList).join(', ')
      : (loo?.customer && loo.customer !== 'General Customer' ? loo.customer : '');

    const customer = looCustStr || (stock?.customer && stock.customer !== 'General Stock' ? stock.customer : (loo?.customer || 'General Customer'));

    const ukuran = stock?.ukuran || loo?.ukuran || k;
    const type: 'LT' | 'ST' = stock?.type || loo?.type || 'LT';

    const fgTon = stock?.fgTon || 0;
    const wipTon = stock?.wipTon || 0;
    const totalStockTon = fgTon + wipTon;
    const fgQty = stock?.fgQty || 0;
    const wipQty = stock?.wipQty || 0;
    const totalStockQty = fgQty + wipQty;

    const looTon = loo?.looTon || 0;
    const looQty = loo?.looQty || 0;
    const persenFulfillment = looTon > 0 ? (totalStockTon / looTon) * 100 : (totalStockTon > 0 ? 100 : 0);

    const gudangsArr = stock?.gudangList
      ? Array.from(stock.gudangList).sort()
      : (stock?.gudang ? [stock.gudang] : []);
    const gudangDisplay = gudangsArr.length > 0 ? gudangsArr.join(', ') : '-';
    const primeTon = stock?.primeTon || 0;
    const gradeCTon = stock?.gradeCTon || 0;
    const gradeETon = stock?.gradeETon || 0;

    let dominantGrade: 'PRIME' | 'Grade C' | 'Grade E' | 'Campur' = 'PRIME';
    if (gradeETon > 0 && primeTon === 0 && gradeCTon === 0) dominantGrade = 'Grade E';
    else if (gradeCTon > 0 && primeTon === 0 && gradeETon === 0) dominantGrade = 'Grade C';
    else if ((primeTon > 0 && (gradeCTon > 0 || gradeETon > 0)) || (gradeCTon > 0 && gradeETon > 0)) dominantGrade = 'Campur';

    const primeFulfill = looTon > 0 ? (primeTon / looTon) * 100 : (primeTon > 0 ? 100 : 0);

    const normalizedBreakdown: NonNullable<LooComparisonItem['gudangBreakdown']> = {};
    if (stock?.gudangBreakdown) {
      for (const gKey of Object.keys(stock.gudangBreakdown).sort()) {
        const b = stock.gudangBreakdown[gKey];
        const bFgQty = Math.round(b.fgQty || 0);
        const bWipQty = Math.round(b.wipQty || 0);
        const bTotQty = Math.round(b.totalStockQty || (bFgQty + bWipQty));
        normalizedBreakdown[gKey] = {
          fgTon: Number((b.fgTon || 0).toFixed(3)),
          wipTon: Number((b.wipTon || 0).toFixed(3)),
          totalStockTon: Number((b.totalStockTon || ((b.fgTon || 0) + (b.wipTon || 0))).toFixed(3)),
          fgQty: bFgQty,
          wipQty: bWipQty,
          totalQty: bTotQty,
          totalStockQty: bTotQty,
          primeTon: Number((b.primeTon || 0).toFixed(3)),
          gradeCTon: Number((b.gradeCTon || 0).toFixed(3)),
          gradeETon: Number((b.gradeETon || 0).toFixed(3)),
        };
      }
    }

    const item: LooComparisonItem = {
      no: 0,
      customer,
      ukuran,
      kodeMaterial: k,
      type,
      grade: dominantGrade,
      primeTon: Number(primeTon.toFixed(3)),
      gradeCTon: Number(gradeCTon.toFixed(3)),
      gradeETon: Number(gradeETon.toFixed(3)),
      gudang: gudangDisplay,
      gudangs: gudangsArr,
      fgTon: Number(fgTon.toFixed(3)),
      wipTon: Number(wipTon.toFixed(3)),
      totalStockTon: Number(totalStockTon.toFixed(3)),
      looTon: Number(looTon.toFixed(3)),
      persenFulfillment: Number(persenFulfillment.toFixed(1)),
      primeFulfillment: Number(primeFulfill.toFixed(1)),
      fgQty: Math.round(fgQty),
      wipQty: Math.round(wipQty),
      totalQty: Math.round(totalStockQty),
      looQty: Math.round(looQty),
      gudangBreakdown: normalizedBreakdown
    };

    if (type === 'ST') {
      looSTList.push(item);
    } else {
      looLTList.push(item);
    }
  });

  // Simpan seluruh item LOO dan pool stock pipa tanpa pemotongan slice(0, 200)
  // agar tidak ada item LOO atau stok gudang yang hilang pada tampilan maupun upload parsial.
  looSTList.sort((a, b) => b.looTon - a.looTon || b.totalStockTon - a.totalStockTon);
  const looSTData = looSTList.map((item, idx) => ({ ...item, no: idx + 1 }));

  looLTList.sort((a, b) => b.looTon - a.looTon || b.totalStockTon - a.totalStockTon);
  const looLTData = looLTList.map((item, idx) => ({ ...item, no: idx + 1 }));

  // 4. Calculate UNFIFO Violations
  const unfifoData: UnfifoItem[] = [];
  Object.keys(stockByMaterial).forEach(k => {
    const entry = stockByMaterial[k];
    if (entry.batches.length >= 2) {
      entry.batches.sort((a, b) => {
        const yrA = parseInt(a.batch.slice(1, 3), 10) || 20;
        const yrB = parseInt(b.batch.slice(1, 3), 10) || 20;
        return yrA - yrB;
      });

      const oldest = entry.batches[0];
      const newest = entry.batches[entry.batches.length - 1];

      const matchOld = oldest.batch.match(/^\d(\d{2})/);
      const matchNew = newest.batch.match(/^\d(\d{2})/);
      let diffDays = 365;

      if (matchOld && matchNew) {
        const yrOld = 2000 + parseInt(matchOld[1], 10);
        const yrNew = 2000 + parseInt(matchNew[1], 10);
        diffDays = Math.max((yrNew - yrOld) * 365, 90);
      }

      if (diffDays >= 90 && oldest.qty > 0) {
        unfifoData.push({
          gudang: entry.gudang,
          kodeMaterial: k,
          ukuran: entry.ukuran,
          customer: entry.customer,
          batchOld: oldest.batch,
          batchNew: newest.batch,
          dateOld: oldest.date,
          dateNew: newest.date,
          qtyOld: oldest.qty,
          tonaseOld: Number(oldest.tonase.toFixed(2)),
          agingDays: diffDays
        });
      }
    }
  });

  unfifoData.sort((a, b) => b.agingDays - a.agingDays);

  const finalCustomerBreakdown: Record<string, Array<{ customer: string; qty: number; tonase: number }>> = {};
  Object.keys(customerBreakdownMap).forEach(g => {
    finalCustomerBreakdown[g] = Object.keys(customerBreakdownMap[g])
      .map(cust => ({
        customer: cust,
        qty: customerBreakdownMap[g][cust].qty,
        tonase: Number(customerBreakdownMap[g][cust].tonase.toFixed(3))
      }))
      .sort((a, b) => b.tonase - a.tonase);
  });

  const result: ParsedWarehouseState = {
    lastUpdated: new Date().toLocaleString('id-ID'),
  };

  const hasPipe = Boolean(effectivePipeRows && effectivePipeRows.length > 0);
  const hasCoil = Boolean(effectiveCoilRows && effectiveCoilRows.length > 0);
  const hasLoo = Boolean(looRows && looRows.length > 0);

  if (hasPipe) {
    result.pipeCapacities = pipeCapacities;
    result.fastSlowData = fastSlowData;
    result.ncWarehouseData = ncWarehouseData;
    result.ncItems = parsedNCItems;
    result.unfifoPipeData = unfifoPipeList;
    result.customerBreakdown = finalCustomerBreakdown;
  }

  if (hasCoil) {
    result.coilStripData = coilStripData;
    result.unfifoCoilData = unfifoCoilList;
  }

  if (hasLoo || hasPipe) {
    result.looSTData = looSTData;
    result.looLTData = looLTData;
  }

  if (hasPipe || hasCoil) {
    result.unfifoData = unfifoData.slice(0, 10);
  }

  return result;
}

export async function parseWorkbookFromFile(file: File): Promise<XLSX.WorkBook> {
  const arrayBuf = await file.arrayBuffer();
  const data = new Uint8Array(arrayBuf);
  let workbook: XLSX.WorkBook | null = null;
  let lastError: unknown = null;

  // Nonaktifkan parsing style/formula/HTML untuk mempercepat XLSX.read 30-50% tanpa mengubah nilai sel
  const fastOpts = { cellFormula: false, cellHTML: false, cellStyles: false };

  // Strategi 1: Array buffer standard
  try {
    workbook = XLSX.read(data, { type: 'array', cellDates: true, raw: false, ...fastOpts });
  } catch (err1) {
    lastError = err1;
  }

  // Strategi 2: Array buffer raw tanpa date parsing
  if (!workbook) {
    try {
      workbook = XLSX.read(data, { type: 'array', raw: true, ...fastOpts });
    } catch (err2) {
      lastError = err2;
    }
  }

  // Strategi 3: Text decode (jika SAP export menghasilkan HTML / XML Spreadsheet / TSV / CSV dengan ekstensi .xlsx/.xls)
  if (!workbook) {
    try {
      const textUtf8 = new TextDecoder('utf-8').decode(data);
      workbook = XLSX.read(textUtf8, { type: 'string', ...fastOpts });
    } catch (err3) {
      lastError = err3;
    }
  }

  // Strategi 4: Windows-1252 / ANSI decode (format standar export lama SAP GUI)
  if (!workbook) {
    try {
      const textAnsi = new TextDecoder('windows-1252').decode(data);
      workbook = XLSX.read(textAnsi, { type: 'string', ...fastOpts });
    } catch (err4) {
      lastError = err4;
    }
  }

  if (!workbook) {
    const errMsg = lastError instanceof Error ? lastError.message : String(lastError);
    if (errMsg.includes('Bad compressed size') || errMsg.includes('corrupted') || errMsg.includes('end of central directory')) {
      throw new Error(`File korup atau belum selesai diexport dari SAP (ukuran byte tidak utuh). Silakan buka file di Excel lalu klik "Save As" (.xlsx), atau export ulang dari SAP.`);
    }
    throw new Error(`Gagal membuka file Excel: ${errMsg}`);
  }

  if (!workbook.SheetNames || workbook.SheetNames.length === 0) {
    throw new Error('Workbook tidak memiliki lembar kerja (sheet).');
  }

  return workbook;
}

function extractRowsFromWorksheet(worksheet: XLSX.WorkSheet): Record<string, unknown>[] {
  if (!worksheet || !worksheet['!ref']) return [];

  const rawMatrix = XLSX.utils.sheet_to_json<unknown[]>(worksheet, { header: 1, defval: '' });
  if (!rawMatrix || rawMatrix.length === 0) return [];

  // Kata kunci penanda kolom header SAP (case-insensitive)
  const headerKeywords = [
    'material', 'sloc', 'storage location', 'batch', 'unrestricted', 'unrestricted use',
    'sum of tonase', 'ttl stock', 'ttl stok', 'berat', 'weight', 'tonase', 'mvt',
    'movement type', 'posting date', 'entry date', 'time of entry', 'order', 'package',
    'serial', 'customer', 'name 2', 'bwart', 'deskripsi', 'description', 'kondisi',
    'slot', 'dinding', 'segel', 'tgl', 'date', 'plant', 'werk', 'unfifo', 'fast', 'slow',
    'ukuran', 'dimension', 'qty', 'kuantitas', 'alasan nc', 'problem', 'text'
  ];

  let bestHeaderIdx = -1;
  let maxScore = 0;
  const scanLimit = Math.min(rawMatrix.length, 30);

  for (let i = 0; i < scanLimit; i++) {
    const rowArr = rawMatrix[i];
    if (!Array.isArray(rowArr) || rowArr.length === 0) continue;

    let score = 0;
    let filledCols = 0;

    for (let c = 0; c < rowArr.length; c++) {
      const cell = rowArr[c];
      if (cell === undefined || cell === null || cell === '') continue;
      const strVal = String(cell).trim().toLowerCase();
      if (strVal.length > 0) {
        filledCols++;
        for (let k = 0; k < headerKeywords.length; k++) {
          const kw = headerKeywords[k];
          if (strVal.includes(kw) || kw.includes(strVal)) {
            score += 3;
            break;
          }
        }
      }
    }

    if (filledCols >= 2 && score > maxScore) {
      maxScore = score;
      bestHeaderIdx = i;
    }
  }

  if (bestHeaderIdx !== -1 && maxScore >= 3) {
    const headerRow = rawMatrix[bestHeaderIdx] as unknown[];
    const colCount = headerRow.length;
    const headers: string[] = new Array(colCount);
    for (let colIdx = 0; colIdx < colCount; colIdx++) {
      const cleanH = String(headerRow[colIdx] ?? '').trim();
      headers[colIdx] = cleanH || `__EMPTY_${colIdx}`;
    }

    const parsedRows: Record<string, unknown>[] = [];
    for (let r = bestHeaderIdx + 1; r < rawMatrix.length; r++) {
      const rowArr = rawMatrix[r] as unknown[];
      if (!Array.isArray(rowArr) || rowArr.length === 0) continue;

      const rowObj: Record<string, unknown> = {};
      let hasAnyVal = false;
      for (let colIdx = 0; colIdx < colCount; colIdx++) {
        const val = rowArr[colIdx];
        if (!hasAnyVal && val !== undefined && val !== null && val !== '') {
          if (typeof val !== 'string' || val.trim() !== '') {
            hasAnyVal = true;
          }
        }
        rowObj[headers[colIdx]] = val ?? '';
      }

      if (hasAnyVal) {
        parsedRows.push(rowObj);
      }
    }

    return parsedRows;
  }

  return XLSX.utils.sheet_to_json<Record<string, unknown>>(worksheet, { defval: '' });
}

export function extractRowsFromWorkbook(
  workbook: XLSX.WorkBook,
  targetSheetName?: string,
  fallbackToFirst = false
): Record<string, unknown>[] {
  let worksheet: XLSX.WorkSheet | null = null;

  if (targetSheetName) {
    const targetLower = targetSheetName.toLowerCase();
    if (workbook.Sheets[targetSheetName] && workbook.Sheets[targetSheetName]['!ref']) {
      worksheet = workbook.Sheets[targetSheetName];
    } else {
      const matchedName = workbook.SheetNames.find((name) => {
        const nl = name.toLowerCase();
        return nl === targetLower || nl.includes(targetLower);
      });
      if (matchedName && workbook.Sheets[matchedName] && workbook.Sheets[matchedName]['!ref']) {
        worksheet = workbook.Sheets[matchedName];
      }
    }
    // Jika target sheet secara spesifik diminta namun tidak ditemukan, fallback hanya bila diminta
    if (!worksheet && !fallbackToFirst) {
      return [];
    }
  }

  if (!worksheet) {
    // Cari sheet pertama yang berisi data (lewati sheet 'petunjuk' jika terdapat sheet data lain)
    for (const sName of workbook.SheetNames) {
      if (sName.toLowerCase().includes('petunjuk') && workbook.SheetNames.length > 1) continue;
      const ws = workbook.Sheets[sName];
      if (ws && ws['!ref']) {
        worksheet = ws;
        break;
      }
    }
  }

  if (!worksheet) {
    worksheet = workbook.Sheets[workbook.SheetNames[0]];
  }

  if (!worksheet) {
    throw new Error('Sheet kosong atau tidak ditemukan.');
  }

  return extractRowsFromWorksheet(worksheet);
}

export async function readExcelFile(file: File, targetSheetName?: string): Promise<Record<string, unknown>[]> {
  const workbook = await parseWorkbookFromFile(file);
  return extractRowsFromWorkbook(workbook, targetSheetName, false);
}

export async function readExcelWorkbookMultiSheets(
  file: File,
  sheetMatchers: Record<string, string[]>
): Promise<Record<string, Record<string, unknown>[]>> {
  const workbook = await parseWorkbookFromFile(file);
  const result: Record<string, Record<string, unknown>[]> = {};

  for (const [key, matchers] of Object.entries(sheetMatchers)) {
    const foundSheetName = workbook.SheetNames.find((sName) => {
      const lower = sName.toLowerCase();
      return matchers.some((m) => lower.includes(m.toLowerCase()));
    });
    if (foundSheetName && workbook.Sheets[foundSheetName]) {
      result[key] = extractRowsFromWorksheet(workbook.Sheets[foundSheetName]);
    }
  }

  return result;
}

export function extractRawMatrixFromWorkbook(
  workbook: XLSX.WorkBook,
  preferredSheetKeyword?: string
): unknown[][] {
  if (!workbook || !workbook.SheetNames || workbook.SheetNames.length === 0) return [];

  // Prioritaskan sheet sesuai parameter (mis. 'mb51') atau kata kunci STO, lalu sheet data terbesar via !ref (O(1))
  const sheetNames = workbook.SheetNames;
  let targetSheetName = sheetNames[0];

  const preferredSheet = preferredSheetKeyword
    ? sheetNames.find((name) => name.toLowerCase().includes(preferredSheetKeyword.toLowerCase()))
    : undefined;

  const stoSheet = preferredSheet
    ? undefined
    : sheetNames.find((name) => {
        const lower = name.toLowerCase();
        return lower.includes('sto') || lower.includes('opname') || lower.includes('rekonsiliasi') || lower.includes('fisik');
      });

  if (preferredSheet) {
    targetSheetName = preferredSheet;
  } else if (stoSheet) {
    targetSheetName = stoSheet;
  } else {
    // Hitung jumlah baris via decode_range(!ref) secara O(1) tanpa konversi sheet_to_json di setiap sheet
    let maxRows = 0;
    for (const name of sheetNames) {
      const lower = name.toLowerCase();
      if (lower.includes('petunjuk') || lower.includes('info') || lower.includes('readme') || lower.includes('cover')) continue;
      const ws = workbook.Sheets[name];
      if (ws && ws['!ref']) {
        const range = XLSX.utils.decode_range(ws['!ref']);
        const rowCount = range.e.r - range.s.r + 1;
        if (rowCount > maxRows) {
          maxRows = rowCount;
          targetSheetName = name;
        }
      }
    }
  }

  const worksheet = workbook.Sheets[targetSheetName];
  if (!worksheet) return [];
  return XLSX.utils.sheet_to_json<unknown[]>(worksheet, { header: 1, defval: '' });
}

export async function readExcelFileRawMatrix(file: File, preferredSheetKeyword?: string): Promise<unknown[][]> {
  const workbook = await parseWorkbookFromFile(file);
  return extractRawMatrixFromWorkbook(workbook, preferredSheetKeyword);
}

export {
  parseStockOpnameFile,
  parseSapNumber,
  parseSapWeight,
  normalizeSLocGudang,
  calculateSTOSummary,
  calculateSTOGudangRecap,
  calculateSTOSLocRecap,
  calculateSTOPeriodSummary,
  generateMockStockOpnameData,
} from './parseStockOpname';

export {
  parseAuditSLocFile,
  calculateAuditSLocSummary,
  calculateAuditSLocGudangRecap,
  calculateAuditSLocRecap,
  calculateAuditSLocPeriodSummary,
  normalizeAuditSLocItem,
  getAuditSLocItemWeights,
} from './parseAuditSLoc';


