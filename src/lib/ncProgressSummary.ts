import { NCProgressTransaction } from '@/types/warehouse';
import { formatExcelDate } from './excelDate';
import { normalizeGudang } from './parseNCProgress';
import { getPipeType } from './parser';

export interface NCProgressDailyBucket {
  date: string;       // DD/MM/YYYY
  month: string;      // YYYY-MM
  gudang: string;     // Gd.XX
  pipeType: 'LT' | 'ST';
  ncInCTon: number;
  ncInETon: number;
  outRepTon: number;  // signed net: OUT_REPAIR (261) - OUT_REPAIR_RETURN (262)
  inPrimeTon: number;
  ncInCQty: number;
  ncInEQty: number;
  outRepQty: number;  // signed net: OUT_REPAIR (261) - OUT_REPAIR_RETURN (262)
  inPrimeQty: number;
}

export interface NCProgressSummaryResponse {
  buckets: NCProgressDailyBucket[];
  dates: string[];
  months: string[];
  snapshotCount: number;
  totalUniqueRows: number;
}

export interface NCProgressAggInput {
  entryDate?: string;
  postingDate?: string;
  movementType?: string;
  transactionType?: NCProgressTransaction['transactionType'] | string;
  workCenter?: string;
  storageLocation?: string;
  material?: string;
  materialDescription?: string;
  batch?: string;
  text?: string;
  quantity?: number;
  qtyInUnOfEntry?: number;
  kgGI?: number;
  kgGR?: number;
  materialDocument?: string;
  materialDocItem?: string;
  userName?: string;
  snapshotKey?: string;
}

export function dateToSortNum(ddmmyyyy: string): number {
  const m = String(ddmmyyyy || '').match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  return m ? Number(`${m[3]}${m[2]}${m[1]}`) : 0;
}

export function isNCMutationType(type: string | undefined): boolean {
  return (
    type === 'IN_NC' ||
    type === 'OUT_REPAIR' ||
    type === 'OUT_REPAIR_RETURN' ||
    type === 'IN_OK_PRIME'
  );
}

export function isGradeETransaction(tx: Pick<NCProgressAggInput, 'batch' | 'text' | 'materialDescription'>): boolean {
  const b = (tx.batch || '').trim().toUpperCase();
  return (
    b.endsWith('E') ||
    (!b.endsWith('C') &&
      ((tx.text || '').toUpperCase().includes('GRADE E') ||
        (tx.materialDescription || '').toUpperCase().includes('GRADE E')))
  );
}

export function isCleanNCTransaction(t: NCProgressAggInput): boolean {
  const m = String(t.movementType || '').trim();
  const wc = String(t.workCenter || '').trim().toUpperCase();
  const doc = String(t.materialDocument || '').trim().toUpperCase();
  const usr = String(t.userName || '').trim().toUpperCase();
  const isRepWC = wc.startsWith('REP');
  const txType = t.transactionType;

  // Exclude fallback non-SAP rows (e.g. stock snapshot accidentally uploaded into Progress NC)
  if (doc.startsWith('DOC-') && usr === 'SYSTEM') {
    return false;
  }

  if (
    m === '261' || m.startsWith('261') ||
    m === '262' || m.startsWith('262') ||
    m === '101' || m.startsWith('101') ||
    m === '551' || m.startsWith('551') ||
    m === '553' || m.startsWith('553') ||
    m === '555' || m.startsWith('555') ||
    txType === 'OUT_REPAIR' ||
    txType === 'OUT_REPAIR_RETURN' ||
    txType === 'IN_OK_PRIME' ||
    txType === 'REJECT_REPAIR'
  ) {
    if (!isRepWC) return false;
  }

  if (txType === 'OTHER') return false;

  if (txType === 'IN_NC' || m === '309' || m.startsWith('309')) {
    const b = (t.batch || '').trim().toUpperCase();
    if (!b.endsWith('C') && !b.endsWith('E')) return false;
    // In SAP MVT 309 (transfer posting), odd Material Doc.Item (1,3,5...) is the FROM/OUT leg
    // (e.g. E->C or E->A); only even Material Doc.Item (2,4,6...) is the receiving IN leg into NC.
    const itemNum = Number(String(t.materialDocItem || '').trim());
    if (/^\d{8,12}$/.test(doc) && Number.isInteger(itemNum) && itemNum > 0 && itemNum % 2 === 1) {
      return false;
    }
    return true;
  }

  return true;
}

export function getNCDedupeKey(t: NCProgressAggInput): string {
  const doc = String(t.materialDocument || '').trim();
  const item = String(t.materialDocItem || '').trim();
  const mvt = String(t.movementType || '').trim();
  const dt = formatExcelDate(t.postingDate || t.entryDate);
  const batch = String(t.batch || '').trim().toUpperCase();

  if (doc) {
    // SAP materialDocument + item + movementType + batch is unique across snapshots
    // (postingDate can shift between re-uploads, so exclude it to prevent double counting)
    return `${doc}|${item}|${mvt}|${batch}`;
  }
  const sloc = String(t.storageLocation || '').trim().toUpperCase();
  const mat = String(t.material || '').trim().toUpperCase();
  const qty = Number(t.quantity || t.kgGI || t.kgGR || 0);
  const pcs = Number(t.qtyInUnOfEntry || 0);
  return `NODOC|${dt}|${mvt}|${sloc}|${mat}|${batch}|${qty}|${pcs}`;
}

/**
 * Selects authoritative NC Progress rows across overlapping snapshots without losing daily rows
 * or resurrecting cancelled/reversed documents from stale daily pulls:
 * 1. Drops synthetic fallback non-SAP rows (`DOC-*` + `SYSTEM`).
 * 2. When a multi-day re-pull snapshot (>= 5 distinct posting dates) covers a posting date strictly
 *    before that snapshot's latest posting date, uses only the latest such multi-day snapshot for
 *    that date (superseding stale daily rows that were later cancelled/reversed in SAP).
 * 3. For all other dates, keeps rows from daily snapshots and deduplicates globally by
 *    `materialDocument | materialDocItem | movementType | batch` (first occurrence wins, so callers
 *    should order input newest-first).
 */
export function selectAuthoritativeNCRows(rows: NCProgressAggInput[]): NCProgressAggInput[] {
  const validRows: Array<{ row: NCProgressAggInput; date: string; dateNum: number; snap: string }> = [];
  const snapStats = new Map<string, { dates: Set<string>; maxDateNum: number }>();

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const doc = String(row.materialDocument || '').trim().toUpperCase();
    const usr = String(row.userName || '').trim().toUpperCase();
    if (doc.startsWith('DOC-') && usr === 'SYSTEM') continue;

    const date = formatExcelDate(row.postingDate || row.entryDate);
    const dateNum = dateToSortNum(date);
    if (!dateNum) continue;

    const snap = String(row.snapshotKey || '');
    validRows.push({ row, date, dateNum, snap });

    if (snap) {
      let st = snapStats.get(snap);
      if (!st) {
        st = { dates: new Set<string>(), maxDateNum: 0 };
        snapStats.set(snap, st);
      }
      st.dates.add(date);
      if (dateNum > st.maxDateNum) st.maxDateNum = dateNum;
    }
  }

  // Pick latest authoritative multi-day snapshot (>= 5 dates) per posting date (strictly before snap maxDate)
  const authSnapByDate = new Map<string, string>();
  for (let i = 0; i < validRows.length; i++) {
    const { date, dateNum, snap } = validRows[i];
    if (!snap) continue;
    const st = snapStats.get(snap);
    if (!st || st.dates.size < 5 || dateNum >= st.maxDateNum) continue;

    const prev = authSnapByDate.get(date);
    if (!prev || snap > prev) {
      authSnapByDate.set(date, snap);
    }
  }

  const seen = new Set<string>();
  const result: NCProgressAggInput[] = [];
  for (let i = 0; i < validRows.length; i++) {
    const { row, date, snap } = validRows[i];
    const authSnap = authSnapByDate.get(date);
    if (authSnap && snap !== authSnap) continue;

    const key = getNCDedupeKey(row);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(row);
  }

  return result;
}

export function buildNCProgressBuckets(
  rows: NCProgressAggInput[],
  snapshotCount = 1
): NCProgressSummaryResponse {
  const bucketMap = new Map<string, NCProgressDailyBucket>();
  const dateSet = new Set<string>();
  const monthSet = new Set<string>();
  let totalUniqueRows = 0;

  for (let i = 0; i < rows.length; i++) {
    const tx = rows[i];
    if (!isNCMutationType(tx.transactionType)) continue;
    if (!isCleanNCTransaction(tx)) continue;

    const date = formatExcelDate(tx.postingDate || tx.entryDate);
    const m = date.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    if (!m) continue;
    const month = `${m[3]}-${m[2]}`;

    const gudang = normalizeGudang(tx.storageLocation || '');
    const pipeType = getPipeType(tx.material || '', tx.materialDescription || '');
    const ton = (Number(tx.quantity) || Number(tx.kgGI) || Number(tx.kgGR) || 0) / 1000;
    const qty = Number(tx.qtyInUnOfEntry) || 0;

    const key = `${date}|${gudang}|${pipeType}`;
    let bucket = bucketMap.get(key);
    if (!bucket) {
      bucket = {
        date,
        month,
        gudang,
        pipeType,
        ncInCTon: 0,
        ncInETon: 0,
        outRepTon: 0,
        inPrimeTon: 0,
        ncInCQty: 0,
        ncInEQty: 0,
        outRepQty: 0,
        inPrimeQty: 0,
      };
      bucketMap.set(key, bucket);
    }

    if (tx.transactionType === 'IN_NC') {
      if (isGradeETransaction(tx)) {
        bucket.ncInETon += ton;
        bucket.ncInEQty += qty;
      } else {
        bucket.ncInCTon += ton;
        bucket.ncInCQty += qty;
      }
    } else if (tx.transactionType === 'OUT_REPAIR') {
      bucket.outRepTon += ton;
      bucket.outRepQty += qty;
    } else if (tx.transactionType === 'OUT_REPAIR_RETURN') {
      bucket.outRepTon -= ton;
      bucket.outRepQty -= qty;
    } else if (tx.transactionType === 'IN_OK_PRIME') {
      bucket.inPrimeTon += ton;
      bucket.inPrimeQty += qty;
    }

    dateSet.add(date);
    monthSet.add(month);
    totalUniqueRows++;
  }

  const buckets = Array.from(bucketMap.values()).map((b) => ({
    ...b,
    ncInCTon: Number(b.ncInCTon.toFixed(4)),
    ncInETon: Number(b.ncInETon.toFixed(4)),
    outRepTon: Number(b.outRepTon.toFixed(4)),
    inPrimeTon: Number(b.inPrimeTon.toFixed(4)),
    ncInCQty: Math.round(b.ncInCQty),
    ncInEQty: Math.round(b.ncInEQty),
    outRepQty: Math.round(b.outRepQty),
    inPrimeQty: Math.round(b.inPrimeQty),
  }));

  const dates = Array.from(dateSet).sort((a, b) => dateToSortNum(b) - dateToSortNum(a));
  const months = Array.from(monthSet).sort();

  return {
    buckets,
    dates,
    months,
    snapshotCount,
    totalUniqueRows,
  };
}

// Lightweight in-memory cache (120s TTL) shared across requests in the same server instance
let summaryCache: { data: NCProgressSummaryResponse; expiresAt: number } | null = null;
const SUMMARY_CACHE_TTL_MS = 120_000;

export function getCachedNcProgressSummary(): NCProgressSummaryResponse | null {
  if (summaryCache && Date.now() < summaryCache.expiresAt) {
    return summaryCache.data;
  }
  return null;
}

export function setCachedNcProgressSummary(data: NCProgressSummaryResponse): void {
  summaryCache = {
    data,
    expiresAt: Date.now() + SUMMARY_CACHE_TTL_MS,
  };
}

export function invalidateNcProgressSummaryCache(): void {
  summaryCache = null;
}
