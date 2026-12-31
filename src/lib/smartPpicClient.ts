// Server-side HTTP client for Smart PPIC Supabase PostgREST API
// Derived from verified reverse-api-engineer capture (run e6376eab509f)

import type { RetrievalTimeDataset, RetrievalTimeRecord } from '@/types/retrievalTime';

export const SMART_PPIC_BASE_URL = (
  process.env.SMART_PPIC_BASE_URL || 'https://smart-ppic.spindo.my.id/rest/v1'
).replace(/\/+$/, '');
export const SMART_PPIC_SOURCE_URL = 'https://smart-ppic.spindo.my.id/#/p3-confirmation';
export const DEFAULT_TARGET_RETRIEVAL_HOURS = 14.5;
const REQUEST_TIMEOUT_MS = 20_000;
const PAGE_SIZE = 1000;
const MAX_PAGES = 40;
const MAX_RETRIES = 2;

export class SmartPpicClientError extends Error {
  status: number;
  code: string;
  constructor(message: string, status = 500, code = 'SMART_PPIC_ERROR') {
    super(message);
    this.name = 'SmartPpicClientError';
    this.status = status;
    this.code = code;
  }
}

export function cleanSupabaseKey(raw: string): string {
  return raw
    .trim()
    .replace(/^['"]|['"]$/g, '')
    .replace(/^Bearer\s+/i, '')
    .trim();
}

function buildHeaders(apiKey: string, extra?: Record<string, string>): Record<string, string> {
  return {
    apikey: apiKey,
    Authorization: `Bearer ${apiKey}`,
    Accept: 'application/json',
    'Accept-Profile': 'public',
    'User-Agent': 'spindo-warehouse-dashboard/1.0',
    ...(extra || {}),
  };
}

async function fetchJsonWithRetry(
  apiKey: string,
  tablePath: string,
  params: Record<string, string>,
  extraHeaders?: Record<string, string>
): Promise<{ data: unknown; total: number | null }> {
  const qs = new URLSearchParams(params).toString();
  const url = `${SMART_PPIC_BASE_URL}/${tablePath.replace(/^\/+/, '')}${qs ? `?${qs}` : ''}`;

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    let resp: Response;
    try {
      resp = await fetch(url, {
        method: 'GET',
        headers: buildHeaders(apiKey, extraHeaders),
        cache: 'no-store',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (err) {
      if (attempt < MAX_RETRIES) {
        await new Promise((r) => setTimeout(r, 700 * (attempt + 1)));
        continue;
      }
      throw new SmartPpicClientError(
        `Tidak dapat menghubungi Smart PPIC (${err instanceof Error ? err.message : 'timeout'}).`,
        502,
        'NETWORK_ERROR'
      );
    }

    if (resp.status === 429 && attempt < MAX_RETRIES) {
      const retryAfter = Number(resp.headers.get('retry-after'));
      const waitMs = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 2500;
      await new Promise((r) => setTimeout(r, Math.min(waitMs, 8000)));
      continue;
    }

    if (resp.status === 401 || resp.status === 403) {
      throw new SmartPpicClientError(
        `Kunci API Smart PPIC tidak valid atau tidak memiliki izin (HTTP ${resp.status}). Perbarui API key di menu Koneksi Smart PPIC.`,
        401,
        'AUTH_INVALID'
      );
    }

    if (!resp.ok) {
      const body = await resp.text().catch(() => '');
      throw new SmartPpicClientError(
        `Smart PPIC merespons HTTP ${resp.status} pada ${tablePath}.`,
        502,
        'UPSTREAM_ERROR'
      );
    }

    let total: number | null = null;
    const rangeHeader = resp.headers.get('content-range') || '';
    const slashIdx = rangeHeader.indexOf('/');
    if (slashIdx >= 0) {
      const right = rangeHeader.slice(slashIdx + 1).trim();
      if (/^\d+$/.test(right)) total = Number(right);
    }

    const data = await resp.json();
    return { data, total };
  }

  throw new SmartPpicClientError(`Gagal memuat ${tablePath} setelah beberapa percobaan.`, 502);
}

async function fetchAllPages<T = Record<string, unknown>>(
  apiKey: string,
  tablePath: string,
  baseParams: Record<string, string>
): Promise<T[]> {
  const allRows: T[] = [];
  let exactTotal: number | null = null;

  for (let page = 0; page < MAX_PAGES; page++) {
    const offset = page * PAGE_SIZE;
    const { data, total } = await fetchJsonWithRetry(
      apiKey,
      tablePath,
      { ...baseParams, limit: String(PAGE_SIZE), offset: String(offset) },
      { Prefer: 'count=exact' }
    );
    if (total !== null) exactTotal = total;
    if (!Array.isArray(data) || data.length === 0) break;
    allRows.push(...(data as T[]));
    if (data.length < PAGE_SIZE) break;
    if (exactTotal !== null && allRows.length >= exactTotal) break;
  }

  return allRows;
}

export async function testSmartPpicConnection(
  apiKey: string,
  plantId = '1105'
): Promise<{ ok: boolean; totalConfirmations: number | null; latestDate: string | null }> {
  const cleaned = cleanSupabaseKey(apiKey);
  if (!cleaned) {
    throw new SmartPpicClientError('Supabase API key Smart PPIC belum diisi.', 400, 'MISSING_KEY');
  }

  const params: Record<string, string> = {
    select: 'id,tanggal',
    order: 'tanggal.desc',
    limit: '1',
  };
  if (plantId && plantId.toUpperCase() !== 'ALL') {
    params.plant_id = `eq.${plantId}`;
  }

  const { data, total } = await fetchJsonWithRetry(cleaned, 'p3_confirmations', params, {
    Prefer: 'count=exact',
  });
  const rows = Array.isArray(data) ? (data as Array<{ tanggal?: string }>) : [];
  return {
    ok: true,
    totalConfirmations: total,
    latestDate: rows[0]?.tanggal || null,
  };
}

function parseIsoMs(ts: unknown): number | null {
  if (!ts || typeof ts !== 'string') return null;
  const ms = Date.parse(ts);
  return Number.isFinite(ms) ? ms : null;
}

function computeLeadTimeMin(startTs: unknown, endTs: unknown): number | null {
  const s = parseIsoMs(startTs);
  const e = parseIsoMs(endTs);
  if (s === null || e === null) return null;
  return Math.max(0, Math.round((e - s) / 60_000));
}

function computeQtyStatus(
  actFg: number | null,
  p3Pcs: number | null
): 'PASS' | 'MINUS' | 'OVER' | 'NO DATA' {
  if (actFg === null) return 'NO DATA';
  const target = p3Pcs ?? 0;
  if (actFg === target) return 'PASS';
  return actFg < target ? 'MINUS' : 'OVER';
}

function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

function toNum(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export async function fetchSmartPpicRetrievalDataset(opts: {
  apiKey: string;
  plantId?: string;
  dateFrom?: string | null;
  dateTo?: string | null;
  syncedBy: string;
}): Promise<RetrievalTimeDataset> {
  const apiKey = cleanSupabaseKey(opts.apiKey);
  if (!apiKey) {
    throw new SmartPpicClientError(
      'Supabase API key Smart PPIC belum dikonfigurasi.',
      400,
      'MISSING_KEY'
    );
  }

  const plantId = (opts.plantId || '1105').trim() || '1105';
  const confParams: Record<string, string> = {
    select:
      'id,tanggal,plant_id,customer,kode_material,act_fg,area,problem,pic,confirm_status,confirm_remark,confirmed_by,confirmed_at,updated_by,updated_at,created_at',
    order: 'tanggal.desc,updated_at.desc.nullslast,created_at.desc',
  };
  if (opts.dateFrom && opts.dateTo) {
    confParams.and = `(tanggal.gte.${opts.dateFrom},tanggal.lte.${opts.dateTo})`;
  } else if (opts.dateFrom) {
    confParams.tanggal = `gte.${opts.dateFrom}`;
  } else if (opts.dateTo) {
    confParams.tanggal = `lte.${opts.dateTo}`;
  }
  if (plantId.toUpperCase() !== 'ALL') {
    confParams.plant_id = `eq.${plantId}`;
  }

  // Stage 1: fetch base tables in parallel
  const [confirmations, familySetup, customers] = await Promise.all([
    fetchAllPages<Record<string, unknown>>(apiKey, 'p3_confirmations', confParams),
    fetchAllPages<Record<string, unknown>>(apiKey, 'material_family_setup', {
      select: 'kode_material,family_name,customer_code',
    }),
    fetchAllPages<Record<string, unknown>>(apiKey, 'master_customer', {
      select: 'customer_code,customer_name,customer_short_name',
    }),
  ]);

  const uniqueDates = Array.from(
    new Set(confirmations.map((c) => String(c.tanggal || '')).filter(Boolean))
  ).sort();
  const dateBatches = chunk(uniqueDates, 8);

  // Stage 2: fetch entries, raw PPIC p3 upload timestamps, and stock/BOM metadata in parallel batches
  const [entriesBatches, uploadsBatches, stockBatches] = await Promise.all([
    Promise.all(
      dateBatches.map((batch) => {
        const p: Record<string, string> = {
          select: 'tanggal,plant_id,customer,kode_material,act_fg,area,problem,pic,updated_by,updated_at,created_at',
          deleted_at: 'is.null',
          tanggal: `in.(${batch.join(',')})`,
          order: 'created_at.asc',
        };
        if (plantId.toUpperCase() !== 'ALL') p.plant_id = `eq.${plantId}`;
        return fetchAllPages<Record<string, unknown>>(apiKey, 'p3_confirmation_entries', p);
      })
    ),
    Promise.all(
      dateBatches.map((batch) => {
        const p: Record<string, string> = {
          select:
            'p3_no,so_number,so_item,kode_material,customer_code,tanggal,plant_id,p3_qty,uploaded_by,uploaded_at,created_at',
          tanggal: `in.(${batch.join(',')})`,
          order: 'tanggal.desc,created_at.asc',
        };
        if (plantId.toUpperCase() !== 'ALL') p.plant_id = `eq.${plantId}`;
        return fetchAllPages<Record<string, unknown>>(apiKey, 'p3', p);
      })
    ),
    Promise.all(
      dateBatches.map((batch) => {
        const p: Record<string, string> = {
          select:
            'tanggal,plant_id,customer,customer_short_name,kode_material,material_name,material_kategori,p3_pcs,p3_kg',
          tanggal: `in.(${batch.join(',')})`,
        };
        if (plantId.toUpperCase() !== 'ALL') p.plant_id = `eq.${plantId}`;
        return fetchAllPages<Record<string, unknown>>(apiKey, 'v_p3_vs_stock_with_bom', p);
      })
    ),
  ]);

  const entries = entriesBatches.flat();
  const p3Uploads = uploadsBatches.flat();
  const stockRows = stockBatches.flat();

  // Build lookups
  const custNameByCode = new Map<string, string>();
  const custShortByName = new Map<string, string>();
  for (const c of customers) {
    const code = String(c.customer_code || '').trim();
    const name = String(c.customer_name || '').trim();
    const short = String(c.customer_short_name || '').trim();
    if (code && name) custNameByCode.set(code, name);
    if (name && short) custShortByName.set(name, short);
  }

  const famByCustMat = new Map<string, string>();
  const famByMat = new Map<string, string>();
  for (const f of familySetup) {
    const mat = String(f.kode_material || '').trim();
    const fam = String(f.family_name || '').trim();
    const ccode = String(f.customer_code || '').trim();
    if (mat && fam) {
      famByMat.set(mat, fam);
      if (ccode) famByCustMat.set(`${ccode}__${mat}`, fam);
    }
  }

  interface UploadMeta {
    uploadedAt: string | null;
    uploadedBy: string | null;
    p3QtySum: number;
    p3Nos: Set<string>;
    soNumbers: Set<string>;
  }
  const uploadMeta = new Map<string, UploadMeta>();
  const uploadMetaFallback = new Map<string, UploadMeta>();

  const upsertUpload = (map: Map<string, UploadMeta>, key: string, row: Record<string, unknown>) => {
    const upAt = (row.uploaded_at || row.created_at || null) as string | null;
    const upBy = row.uploaded_by ? String(row.uploaded_by).trim() : null;
    const qty = Number(row.p3_qty || 0);
    let cur = map.get(key);
    if (!cur) {
      cur = { uploadedAt: upAt, uploadedBy: upBy, p3QtySum: 0, p3Nos: new Set(), soNumbers: new Set() };
      map.set(key, cur);
    } else {
      const curMs = parseIsoMs(cur.uploadedAt);
      const newMs = parseIsoMs(upAt);
      if (newMs !== null && (curMs === null || newMs < curMs)) {
        cur.uploadedAt = upAt;
        if (upBy) cur.uploadedBy = upBy;
      } else if (!cur.uploadedBy && upBy) {
        cur.uploadedBy = upBy;
      }
    }
    cur.p3QtySum += Number.isFinite(qty) ? qty : 0;
    if (row.p3_no) cur.p3Nos.add(String(row.p3_no));
    if (row.so_number) {
      const so = String(row.so_number);
      const item = row.so_item;
      cur.soNumbers.add(item ? `${so}-${item}` : so);
    }
  };

  for (const row of p3Uploads) {
    const tgl = String(row.tanggal || '');
    const plant = String(row.plant_id || '1105');
    const rawMat = String(row.kode_material || '').trim();
    const ccode = String(row.customer_code || '').trim();
    const matKey = famByCustMat.get(`${ccode}__${rawMat}`) || famByMat.get(rawMat) || rawMat;
    const cname = custNameByCode.get(ccode) || ccode || '-';
    upsertUpload(uploadMeta, `${tgl}__${matKey}__${cname}__${plant}`, row);
    upsertUpload(uploadMetaFallback, `${tgl}__${matKey}__${plant}`, row);
  }

  const entriesMap = new Map<string, Record<string, unknown>[]>();
  for (const ent of entries) {
    const key = `${String(ent.tanggal || '')}__${String(ent.kode_material || '')}__${String(
      ent.customer || '-'
    )}__${String(ent.plant_id || '1105')}`;
    const bucket = entriesMap.get(key);
    if (bucket) bucket.push(ent);
    else entriesMap.set(key, [ent]);
  }

  const stockMap = new Map<string, Record<string, unknown>>();
  for (const st of stockRows) {
    const key = `${String(st.tanggal || '')}__${String(st.kode_material || '')}__${String(
      st.customer || '-'
    )}__${String(st.plant_id || '1105')}`;
    stockMap.set(key, st);
  }

  const areaSet = new Set<string>();
  const customerSet = new Set<string>();
  const records: RetrievalTimeRecord[] = [];

  for (const cf of confirmations) {
    const tgl = String(cf.tanggal || '');
    const mat = String(cf.kode_material || '');
    const cname = String(cf.customer || '-');
    const plant = String(cf.plant_id || '1105');
    const key = `${tgl}__${mat}__${cname}__${plant}`;
    const st = stockMap.get(key);
    const rowEntries = entriesMap.get(key) || [];
    const up = uploadMeta.get(key) || uploadMetaFallback.get(`${tgl}__${mat}__${plant}`);

    let actFg: number | null = null;
    let area = '';
    let problem: string | null = null;
    let pic: string | null = null;
    let updatedAt: string | null = null;
    let updatedBy: string | null = null;

    if (rowEntries.length > 0) {
      actFg = Number(
        rowEntries.reduce((s, e) => s + Number(e.act_fg || 0), 0).toFixed(2)
      );
      const areas = Array.from(
        new Set(rowEntries.map((e) => String(e.area || '').trim()).filter(Boolean))
      );
      const probs = Array.from(
        new Set(rowEntries.map((e) => String(e.problem || '').trim()).filter(Boolean))
      );
      const pics = Array.from(
        new Set(
          rowEntries
            .map((e) => String(e.pic || e.updated_by || '').trim())
            .filter(Boolean)
        )
      );
      area = areas.join(', ');
      problem = probs.length > 0 ? probs.join(' | ') : null;
      pic = pics.length > 0 ? pics.join(', ') : null;
      const latest = rowEntries.reduce((best, cur) => {
        const bm = parseIsoMs(best.updated_at || best.created_at) ?? 0;
        const cm = parseIsoMs(cur.updated_at || cur.created_at) ?? 0;
        return cm >= bm ? cur : best;
      }, rowEntries[0]);
      updatedAt = (latest.updated_at || cf.updated_at || null) as string | null;
      updatedBy = pic || (cf.updated_by ? String(cf.updated_by) : null);
    } else {
      actFg = toNum(cf.act_fg);
      area = String(cf.area || '').trim();
      problem = cf.problem ? String(cf.problem).trim() : null;
      pic = cf.pic ? String(cf.pic).trim() : null;
      updatedAt = (cf.updated_at || null) as string | null;
      updatedBy = cf.updated_by ? String(cf.updated_by) : pic;
    }

    const displayArea = area || 'Tanpa Area';
    areaSet.add(displayArea);
    if (cname && cname !== '-') customerSet.add(cname);

    const p3Pcs = st && st.p3_pcs !== undefined ? toNum(st.p3_pcs) : up ? up.p3QtySum : null;
    const p3Kg = st ? toNum(st.p3_kg) : null;
    const uploadedAt = up?.uploadedAt || null;
    const uploadedBy = up?.uploadedBy || null;
    const confirmedAt = (cf.confirmed_at || null) as string | null;
    const rawConfirmStatus = String(cf.confirm_status || '');

    records.push({
      id: String(cf.id || key),
      tanggal: tgl,
      plantId: plant,
      customer: cname,
      customerShortName:
        (st?.customer_short_name ? String(st.customer_short_name) : null) ||
        custShortByName.get(cname) ||
        null,
      kodeMaterial: mat,
      materialName: st?.material_name ? String(st.material_name) : mat,
      materialKategori: st?.material_kategori ? String(st.material_kategori) : null,
      p3Nos: up ? Array.from(up.p3Nos).sort() : [],
      soNumbers: up ? Array.from(up.soNumbers).sort() : [],
      p3Pcs,
      p3Kg,
      actFg,
      qtyStatus:
        p3Pcs !== null ? computeQtyStatus(actFg, p3Pcs) : actFg !== null ? 'PASS' : 'NO DATA',
      area: displayArea,
      pic,
      problem,
      confirmStatus: rawConfirmStatus === 'YES' || rawConfirmStatus === 'NO' ? rawConfirmStatus : null,
      confirmRemark: cf.confirm_remark ? String(cf.confirm_remark).trim() : null,
      uploadedBy,
      uploadedAt,
      updatedBy,
      updatedAt,
      confirmedBy: cf.confirmed_by ? String(cf.confirmed_by).trim() : null,
      confirmedAt,
      leadTimeUploadToActMin: computeLeadTimeMin(uploadedAt, updatedAt),
      leadTimeActToConfirmMin: computeLeadTimeMin(updatedAt, confirmedAt),
      leadTimeTotalMin: computeLeadTimeMin(uploadedAt, confirmedAt),
      entriesCount: rowEntries.length,
    });
  }

  return {
    sourceUrl: SMART_PPIC_SOURCE_URL,
    syncedAt: new Date().toISOString(),
    syncedBy: opts.syncedBy,
    plantId,
    dateFrom: uniqueDates[0] || opts.dateFrom || null,
    dateTo: uniqueDates[uniqueDates.length - 1] || opts.dateTo || null,
    totalRecords: records.length,
    areas: Array.from(areaSet).sort((a, b) => a.localeCompare(b, 'id', { numeric: true })),
    customers: Array.from(customerSet).sort((a, b) => a.localeCompare(b, 'id')),
    records,
  };
}
