import { SupabaseClient } from '@supabase/supabase-js';
import { normalizeWildcardMaterialCode } from './materialCode';

// Chunk size & concurrency for bulk inserts to avoid HTTP payload limits in PostgREST while minimizing RTT
const CHUNK_SIZE = 800;
const CHUNK_INSERT_CONCURRENCY = 3;

function clampNumeric(val: unknown, maxAbs: number, decimals = 2): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return 0;
  const clamped = Math.max(-maxAbs, Math.min(maxAbs, num));
  const factor = 10 ** decimals;
  return Math.round(clamped * factor) / factor;
}

const safeNum62 = (v: unknown) => clampNumeric(v, 9999.99, 2);
const safeNum102 = (v: unknown) => clampNumeric(v, 99999999.99, 2);
const safeNum122 = (v: unknown) => clampNumeric(v, 9999999999.99, 2);
const safeNum123 = (v: unknown) => clampNumeric(v, 999999999.999, 3);
const safeNum142 = (v: unknown) => clampNumeric(v, 999999999999.99, 2);

function safeInt(v: unknown): number {
  const num = Math.round(Number(v));
  if (!Number.isFinite(num)) return 0;
  return Math.max(-2147483648, Math.min(2147483647, num));
}

function safeNullableInt(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  return safeInt(v);
}

async function chunkInsert(supabase: SupabaseClient, table: string, rows: any[]) {
  if (!rows || rows.length === 0) return;
  const chunks: any[][] = [];
  for (let i = 0; i < rows.length; i += CHUNK_SIZE) {
    chunks.push(rows.slice(i, i + CHUNK_SIZE));
  }
  if (chunks.length === 1) {
    const { error } = await supabase.from(table).insert(chunks[0]);
    if (error) {
      console.warn(`[Supabase Normalized] Error inserting into ${table}:`, error);
      throw error;
    }
    return;
  }

  let nextIdx = 0;
  let firstErr: unknown = null;
  const worker = async () => {
    while (!firstErr && nextIdx < chunks.length) {
      const idx = nextIdx++;
      const { error } = await supabase.from(table).insert(chunks[idx]);
      if (error) {
        firstErr = error;
        console.warn(`[Supabase Normalized] Error inserting into ${table} (chunk ${idx + 1}/${chunks.length}):`, error);
        return;
      }
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(CHUNK_INSERT_CONCURRENCY, chunks.length) }, worker)
  );
  if (firstErr) throw firstErr;
}

function isMissingColumnError(err: unknown, column: string): boolean {
  const msg = String((err as any)?.message || err || '').toLowerCase();
  return (
    msg.includes(column.toLowerCase()) &&
    (msg.includes('does not exist') || msg.includes('could not find') || msg.includes('schema cache'))
  );
}

// Kolom qty (nc_items.qty, nc_warehouse.qty/qty_lt/qty_st) baru ada setelah
// supabase/supabase_migration_nc_qty.sql dijalankan. Jika database belum dimigrasi,
// insert diulang tanpa kolom tersebut supaya upload stock tidak gagal.
async function chunkInsertWithOptionalColumns(
  supabase: SupabaseClient,
  table: string,
  rows: any[],
  optionalColumns: string[]
) {
  try {
    await chunkInsert(supabase, table, rows);
  } catch (err) {
    if (optionalColumns.length === 0 || !isMissingColumnError(err, optionalColumns[0])) throw err;
    console.warn(
      `[Supabase Normalized] Kolom ${optionalColumns.join(', ')} belum ada di tabel ${table}; ` +
        'insert diulang tanpa kolom tersebut. Jalankan supabase/supabase_migration_nc_qty.sql.'
    );
    const strippedRows = rows.map((row) => {
      const clone = { ...row };
      optionalColumns.forEach((col) => delete clone[col]);
      return clone;
    });
    await chunkInsert(supabase, table, strippedRows);
  }
}

export async function getNormalizedSnapshotsListFromSupabase(supabase: SupabaseClient) {
  const { data, error } = await supabase
    .from('snapshots')
    .select('snapshot_key, last_updated, created_at')
    .like('snapshot_key', 'snap_%')
    .order('snapshot_key', { ascending: false });

  if (error) throw error;
  return data || [];
}

const NC_PROGRESS_WEEKLY_COLUMNS =
  'id,item_id,entry_date,posting_date,movement_type,storage_location,work_center,material,material_description,quantity,qty_in_un_of_entry,kg_gi,kg_gr,material_document,material_doc_item';

// Paginasi paralel agar tidak terpotong batas default PostgREST 1.000 baris sekaligus meminimalkan roundtrip beruntun
async function fetchAllSnapshotRows(
  supabase: SupabaseClient,
  table: string,
  snapKey: string,
  columns = '*'
) {
  const pageSize = 1000;
  const maxRows = 50000;
  const firstRes = await supabase
    .from(table)
    .select(columns, { count: 'exact' })
    .eq('snapshot_key', snapKey)
    .order('id', { ascending: true })
    .range(0, pageSize - 1);

  if (firstRes.error || !firstRes.data || firstRes.data.length === 0) {
    return { data: [] as any[] };
  }

  const all: any[] = [...firstRes.data];
  if (firstRes.data.length < pageSize) {
    return { data: all };
  }

  const totalCount = typeof firstRes.count === 'number' ? Math.min(firstRes.count, maxRows) : null;
  if (totalCount !== null && totalCount > pageSize) {
    const offsets: number[] = [];
    for (let offset = pageSize; offset < totalCount; offset += pageSize) {
      offsets.push(offset);
    }
    const CONCURRENCY = 6;
    for (let i = 0; i < offsets.length; i += CONCURRENCY) {
      const batch = offsets.slice(i, i + CONCURRENCY);
      const batchResults = await Promise.all(
        batch.map((offset) =>
          supabase
            .from(table)
            .select(columns)
            .eq('snapshot_key', snapKey)
            .order('id', { ascending: true })
            .range(offset, offset + pageSize - 1)
        )
      );
      for (const res of batchResults) {
        if (!res.error && res.data && res.data.length > 0) {
          all.push(...res.data);
        }
      }
    }
    return { data: all };
  }

  // Fallback jika count header tidak tersedia
  for (let offset = pageSize; offset < maxRows; offset += pageSize) {
    const { data, error } = await supabase
      .from(table)
      .select(columns)
      .eq('snapshot_key', snapKey)
      .order('id', { ascending: true })
      .range(offset, offset + pageSize - 1);
    if (error || !data || data.length === 0) break;
    all.push(...data);
    if (data.length < pageSize) break;
  }
  return { data: all };
}

function mapNcProgressRow(r: any) {
  return {
    id: r.item_id || String(r.id),
    entryDate: r.entry_date,
    timeOfEntry: r.time_of_entry,
    plant: r.plant,
    storageLocation: r.storage_location,
    postingDate: r.posting_date,
    movementType: r.movement_type,
    customer: r.customer,
    purchaseOrder: r.purchase_order,
    order: r.order_no,
    workCenter: r.work_center,
    material: r.material,
    materialDescription: r.material_description,
    batch: r.batch,
    qtyInUnOfEntry: Number(r.qty_in_un_of_entry) || 0,
    quantity: Number(r.quantity) || 0,
    amountInLC: Number(r.amount_in_lc) || 0,
    documentHeaderText: r.document_header_text,
    materialDocument: r.material_document,
    materialDocItem: r.material_doc_item,
    reference: r.reference,
    grGiSlip: r.gr_gi_slip,
    userName: r.user_name,
    text: r.text,
    unloadingPoint: r.unloading_point,
    salesOrder: r.sales_order,
    salesOrderItem: r.sales_order_item,
    kgGI: Number(r.kg_gi) || 0,
    kgGR: Number(r.kg_gr) || 0,
    transactionType: r.transaction_type,
    ncrNumber: r.ncr_number,
    problemRemark: r.problem_remark,
  };
}

export async function getNormalizedNcProgressBySnapshotKeys(
  supabase: SupabaseClient,
  snapshotKeys: string[],
  options?: { slim?: boolean }
) {
  const keys = Array.from(new Set(snapshotKeys.filter(Boolean)));
  if (keys.length === 0) return [];
  const columns = options?.slim ? NC_PROGRESS_WEEKLY_COLUMNS : '*';
  const results = await Promise.all(
    keys.map((k) => fetchAllSnapshotRows(supabase, 'nc_progress', k, columns))
  );
  return results.flatMap((res) => (res.data || []).map(mapNcProgressRow));
}

function parseJsonArraySafe(v: any): any[] {
  if (Array.isArray(v)) return v;
  if (typeof v === 'string') {
    try {
      const p = JSON.parse(v);
      return Array.isArray(p) ? p : [];
    } catch {
      return [];
    }
  }
  return [];
}

/** Menggabungkan array `data_json` dari satu atau beberapa baris chunk `stock_opname` untuk snapshot yang sama. */
export function mergeStockOpnameRows(rows: Array<{ data_json?: unknown }> | null | undefined): any[] {
  if (!Array.isArray(rows) || rows.length === 0) return [];
  if (rows.length === 1) return parseJsonArraySafe(rows[0]?.data_json);
  const merged: any[] = [];
  for (const row of rows) {
    const arr = parseJsonArraySafe(row?.data_json);
    if (arr.length > 0) {
      merged.push(...arr);
    }
  }
  return merged;
}

function parseJsonObjectSafe(v: any): Record<string, any> {
  if (v && typeof v === 'object' && !Array.isArray(v)) return v;
  if (typeof v === 'string') {
    try {
      const p = JSON.parse(v);
      return p && typeof p === 'object' && !Array.isArray(p) ? p : {};
    } catch {
      return {};
    }
  }
  return {};
}

function mapLooRowsToSplit(looRows: any[]): { looSTData: any[]; looLTData: any[] } {
  const looSTData: any[] = [];
  const looLTData: any[] = [];
  for (const r of looRows || []) {
    const primeTon = Number(r.prime_ton) || 0;
    const totalStockTon = Number(r.total_stock_ton) || 0;
    const looTon = Number(r.loo_ton) || 0;
    const rawPersen = Number(r.persen_fulfillment) || 0;
    const rawPrimePct = Number(r.prime_fulfillment) || 0;
    const persenFulfillment =
      rawPersen >= 9999.99 && looTon > 0
        ? Number(((totalStockTon / looTon) * 100).toFixed(1))
        : rawPersen;
    const primeFulfillment =
      rawPrimePct >= 9999.99 && looTon > 0
        ? Number(((primeTon / looTon) * 100).toFixed(1))
        : rawPrimePct;

    const item = {
      no: r.no_urut,
      gudang: r.gudang,
      gudangs: typeof r.gudangs === 'string' ? JSON.parse(r.gudangs) : r.gudangs,
      customer: r.customer,
      ukuran: r.ukuran,
      kodeMaterial: normalizeWildcardMaterialCode(r.kode_material),
      type: r.material_type,
      grade: r.grade,
      primeTon,
      gradeCTon: Number(r.grade_c_ton) || 0,
      gradeETon: Number(r.grade_e_ton) || 0,
      fgTon: Number(r.fg_ton) || 0,
      wipTon: Number(r.wip_ton) || 0,
      totalStockTon,
      looTon,
      persenFulfillment,
      primeFulfillment,
      fgQty: Number(r.fg_qty) || 0,
      wipQty: Number(r.wip_qty) || 0,
      totalQty: Number(r.total_qty) || 0,
      looQty: Number(r.loo_qty) || 0,
      gudangBreakdown: typeof r.gudang_breakdown === 'string' ? JSON.parse(r.gudang_breakdown) : r.gudang_breakdown,
    };
    if (r.loo_type === 'ST') {
      looSTData.push(item);
    } else {
      looLTData.push(item);
    }
  }
  return { looSTData, looLTData };
}

/**
 * Ambil khusus `loo_items` (untuk merge lintas upload Pipa/LOO) tanpa mengunduh 12 tabel besar lainnya.
 */
export async function fetchLatestLooItemsFromSupabase(
  supabase: SupabaseClient,
  snapshotKey: string
): Promise<{ looSTData: any[]; looLTData: any[] }> {
  let { data: looRows } = await fetchAllSnapshotRows(supabase, 'loo_items', snapshotKey);
  if (!looRows || looRows.length === 0) {
    const { data: latestRow } = await supabase
      .from('loo_items')
      .select('snapshot_key')
      .order('snapshot_key', { ascending: false })
      .limit(1);
    if (latestRow && latestRow.length > 0 && latestRow[0].snapshot_key) {
      const fb = await fetchAllSnapshotRows(supabase, 'loo_items', latestRow[0].snapshot_key);
      looRows = fb.data || [];
    }
  }
  if (looRows && looRows.length > 0) {
    return mapLooRowsToSplit(looRows);
  }
  return { looSTData: [], looLTData: [] };
}

function mapCoreModuleRows(rows: {
  pipeRows: any[];
  fsRows: any[];
  coilRows: any[];
  ncWhRows: any[];
  ncItemRows: any[];
  looRows: any[];
  unfifoRows: any[];
  unfifoCoilRows: any[];
  unfifoPipeRows: any[];
  damagedRows: any[];
  custRows: any[];
}) {
  const pipeCapacities = (rows.pipeRows || []).map((r: any) => ({
    gudang: r.gudang,
    kapasitas: Number(r.kapasitas) || 0,
    stock: Number(r.stock) || 0,
    persenTerisi: Number(r.persen_terisi) || 0,
    selisih: Number(r.selisih) || 0,
    wipLt: Number(r.wip_lt) || 0,
    fgLt: Number(r.fg_lt) || 0,
    wipSt: Number(r.wip_st) || 0,
    fgSt: Number(r.fg_st) || 0,
    customerStock: Number(r.customer_stock) || 0,
    freeStock: Number(r.free_stock) || 0,
    persenFreeStock: Number(r.persen_free_stock) || 0,
  }));

  const fastSlowData = (rows.fsRows || []).map((r: any) => ({
    gudang: r.gudang,
    fastTon: Number(r.fast_ton) || 0,
    fastPersen: Number(r.fast_persen) || 0,
    slowTon: Number(r.slow_ton) || 0,
    slowPersen: Number(r.slow_persen) || 0,
    totalTon: Number(r.total_ton) || 0,
    fgLtSlow: Number(r.fg_lt_slow) || 0,
    fgStSlow: Number(r.fg_st_slow) || 0,
    wipLtSlow: Number(r.wip_lt_slow) || 0,
    wipStSlow: Number(r.wip_st_slow) || 0,
    yearlySlowTon: typeof r.yearly_slow_ton === 'string' ? JSON.parse(r.yearly_slow_ton) : (r.yearly_slow_ton || {}),
  }));

  const coilStripData = (rows.coilRows || []).map((r: any) => ({
    gudang: r.gudang,
    area: r.area,
    coilQty: Number(r.coil_qty) || 0,
    coilTon: Number(r.coil_ton) || 0,
    stripQty: Number(r.strip_qty) || 0,
    stripTon: Number(r.strip_ton) || 0,
    totalQty: Number(r.total_qty) || 0,
    totalTon: Number(r.total_ton) || 0,
    kapasitas: Number(r.kapasitas) || 0,
    persenTerisi: Number(r.persen_terisi) || 0,
  }));

  const ncWarehouseData = (rows.ncWhRows || []).map((r: any) => ({
    gudang: r.gudang,
    prime: Number(r.prime) || 0,
    gradeE: Number(r.grade_e) || 0,
    gradeC: Number(r.grade_c) || 0,
    persenGradeE: Number(r.persen_grade_e) || 0,
    qty: r.qty === null || r.qty === undefined ? undefined : Number(r.qty),
    qtyLt: r.qty_lt === null || r.qty_lt === undefined ? undefined : Number(r.qty_lt),
    qtySt: r.qty_st === null || r.qty_st === undefined ? undefined : Number(r.qty_st),
  }));

  const ncItems = (rows.ncItemRows || []).map((r: any) => ({
    id: r.item_id || String(r.id),
    noNC: r.no_nc || undefined,
    gudang: r.gudang,
    ukuran: r.ukuran,
    customer: r.customer,
    kodeMaterial: r.kode_material,
    type: r.type,
    grade: r.grade,
    fgTon: Number(r.fg_ton) || 0,
    wipTon: Number(r.wip_ton) || 0,
    totalTon: Number(r.total_ton) || 0,
    qty: r.qty === null || r.qty === undefined ? undefined : Number(r.qty),
    remarks: r.remarks,
  }));

  const { looSTData, looLTData } = mapLooRowsToSplit(rows.looRows || []);

  const unfifoData = (rows.unfifoRows || []).map((r: any) => ({
    gudang: r.gudang,
    kodeMaterial: normalizeWildcardMaterialCode(r.kode_material),
    ukuran: r.ukuran,
    customer: r.customer,
    batchOld: r.batch_old,
    batchNew: r.batch_new,
    dateOld: r.date_old,
    dateNew: r.date_new,
    qtyOld: Number(r.qty_old) || 0,
    tonaseOld: Number(r.tonase_old) || 0,
    agingDays: Number(r.aging_days) || 0,
  }));

  const unfifoCoilData = (rows.unfifoCoilRows || []).map((r: any) => ({
    gudang: r.gudang,
    kodeMaterial: r.kode_material,
    specification: r.specification,
    manufaktur: r.manufaktur,
    batch: r.batch,
    tebal: Number(r.tebal) || 0,
    lebar: Number(r.lebar) || 0,
    qtyRoll: Number(r.qty_roll) || 0,
    tonase: Number(r.tonase) || 0,
    incDate: r.inc_date,
    unfifoStatus: r.unfifo_status,
    issueNote: r.issue_note,
  }));

  const unfifoPipeData = (rows.unfifoPipeRows || []).map((r: any) => ({
    gudang: r.gudang,
    kodeMaterial: r.kode_material,
    ukuran: r.ukuran,
    customer: r.customer,
    batch: r.batch,
    prodYear: r.prod_year,
    qtyBtg: Number(r.qty_btg) || 0,
    tonase: Number(r.tonase) || 0,
    incDate: r.inc_date,
    unfifoStatus: r.unfifo_status,
    issueNote: r.issue_note,
  }));

  const damagedPackagingData = (rows.damagedRows || []).map((r: any) => ({
    id: r.item_id || String(r.id),
    no: r.no_urut,
    packageNo: r.package_no,
    serialNo: r.serial_no,
    plant: r.plant,
    customer: r.customer,
    userScan: r.user_scan,
    tglScanIn: r.tgl_scan_in,
    jamScanIn: r.jam_scan_in,
    kondisi: r.kondisi,
    slot: r.slot,
    kaki: r.kaki,
    rangka: r.rangka,
    pengait: r.pengait,
    dinding: r.dinding,
    labelItem: r.label_item,
    limbah: r.limbah,
    defectCategory: r.defect_category,
  }));

  const customerBreakdown: Record<string, Array<{ customer: string; qty: number; tonase: number }>> = {};
  for (const r of rows.custRows || []) {
    if (!customerBreakdown[r.gudang]) {
      customerBreakdown[r.gudang] = [];
    }
    customerBreakdown[r.gudang].push({
      customer: r.customer,
      qty: Number(r.qty) || 0,
      tonase: Number(r.tonase) || 0,
    });
  }

  return {
    pipeCapacities,
    fastSlowData,
    coilStripData,
    ncWarehouseData,
    ncItems,
    looSTData,
    looLTData,
    unfifoData,
    unfifoCoilData,
    unfifoPipeData,
    damagedPackagingData,
    customerBreakdown,
  };
}

export async function getNormalizedSnapshotFromSupabase(
  supabase: SupabaseClient,
  key: string,
  options?: {
    includeSto?: boolean;
    includeCustomerBreakdown?: boolean;
    includeNcProgress?: boolean;
  }
) {
  let headerQuery = supabase
    .from('snapshots')
    .select('snapshot_key, last_updated, created_at')
    .like('snapshot_key', 'snap_%');

  if (key === 'latest') {
    headerQuery = headerQuery.order('snapshot_key', { ascending: false }).limit(1);
  } else {
    headerQuery = headerQuery.eq('snapshot_key', key).limit(1);
  }

  const { data: headerRows, error: headerErr } = await headerQuery;
  if (headerErr) throw headerErr;

  let header = headerRows && headerRows.length > 0 ? headerRows[0] : null;
  if (!header && key !== 'latest') {
    // Fallback: Jika snapshot key tertentu tidak ditemukan, ambil snapshot terbaru agar tidak null
    const { data: latestRows } = await supabase
      .from('snapshots')
      .select('snapshot_key, last_updated, created_at')
      .like('snapshot_key', 'snap_%')
      .order('snapshot_key', { ascending: false })
      .limit(1);
    if (latestRows && latestRows.length > 0) {
      header = latestRows[0];
    }
  }
  if (!header) return null;

  const snapshotKey = header.snapshot_key;
  const includeSto = Boolean(options?.includeSto);
  const includeCustomerBreakdown = options?.includeCustomerBreakdown !== false;
  const includeNcProgress = options?.includeNcProgress !== false;

  // Fetch all child tables concurrently
  const [
    pipeRes,
    fsRes,
    coilRes,
    ncWhRes,
    ncItemsRes,
    looRes,
    unfifoRes,
    unfifoCoilRes,
    unfifoPipeRes,
    damagedRes,
    ncProgRes,
    stoRes,
    custRes,
  ] = await Promise.all([
    supabase.from('pipe_capacities').select('*').eq('snapshot_key', snapshotKey),
    supabase.from('fast_slow').select('*').eq('snapshot_key', snapshotKey),
    supabase.from('coil_strip').select('*').eq('snapshot_key', snapshotKey),
    supabase.from('nc_warehouse').select('*').eq('snapshot_key', snapshotKey),
    supabase.from('nc_items').select('*').eq('snapshot_key', snapshotKey),
    fetchAllSnapshotRows(supabase, 'loo_items', snapshotKey),
    supabase.from('unfifo_items').select('*').eq('snapshot_key', snapshotKey),
    supabase.from('unfifo_coil').select('*').eq('snapshot_key', snapshotKey),
    supabase.from('unfifo_pipe').select('*').eq('snapshot_key', snapshotKey),
    supabase.from('damaged_packaging').select('*').eq('snapshot_key', snapshotKey),
    includeNcProgress
      ? fetchAllSnapshotRows(supabase, 'nc_progress', snapshotKey)
      : Promise.resolve({ data: [] as any[] }),
    includeSto
      ? supabase.from('stock_opname').select('id, data_json').eq('snapshot_key', snapshotKey).order('id', { ascending: true })
      : Promise.resolve({ data: [] as any }),
    includeCustomerBreakdown
      ? supabase.from('customer_breakdown').select('*').eq('snapshot_key', snapshotKey)
      : Promise.resolve({ data: [] as any }),
  ]);

  // Helper untuk fallback mundur jika suatu modul belum ada data di snapshot ini
  const fetchTableWithFallback = async (table: string, currentRows: any[] | null | undefined, isSingle = false) => {
    if (currentRows && currentRows.length > 0) return currentRows;
    try {
      const { data: latestRow } = await supabase
        .from(table)
        .select('snapshot_key')
        .neq('snapshot_key', snapshotKey)
        .order('snapshot_key', { ascending: false })
        .limit(1);

      if (latestRow && latestRow.length > 0) {
        if (!isSingle && (table === 'loo_items' || table === 'nc_progress')) {
          const { data: fbData } = await fetchAllSnapshotRows(supabase, table, latestRow[0].snapshot_key);
          if (fbData && fbData.length > 0) return fbData;
        } else {
          const query = supabase.from(table).select('*').eq('snapshot_key', latestRow[0].snapshot_key);
          const { data: fbData } = isSingle ? await query.limit(1) : await query;
          if (fbData && fbData.length > 0) return fbData;
        }
      }
    } catch (e) {
      console.warn(`[Supabase Normalized] Fallback query failed for ${table}:`, e);
    }
    return currentRows || [];
  };

  const [
    pipeDataRows,
    fsDataRows,
    coilDataRows,
    ncWhDataRows,
    ncItemsDataRows,
    looDataRows,
    unfifoDataRows,
    unfifoCoilDataRows,
    unfifoPipeDataRows,
    damagedDataRows,
    ncProgDataRows,
    stoDataRows,
    custDataRows,
  ] = await Promise.all([
    fetchTableWithFallback('pipe_capacities', pipeRes.data),
    fetchTableWithFallback('fast_slow', fsRes.data),
    fetchTableWithFallback('coil_strip', coilRes.data),
    fetchTableWithFallback('nc_warehouse', ncWhRes.data),
    fetchTableWithFallback('nc_items', ncItemsRes.data),
    fetchTableWithFallback('loo_items', looRes.data),
    fetchTableWithFallback('unfifo_items', unfifoRes.data),
    fetchTableWithFallback('unfifo_coil', unfifoCoilRes.data),
    fetchTableWithFallback('unfifo_pipe', unfifoPipeRes.data),
    fetchTableWithFallback('damaged_packaging', damagedRes.data),
    includeNcProgress ? fetchTableWithFallback('nc_progress', ncProgRes.data) : Promise.resolve([]),
    includeSto ? Promise.resolve(stoRes.data || []) : Promise.resolve([]),
    includeCustomerBreakdown ? fetchTableWithFallback('customer_breakdown', custRes.data) : Promise.resolve([]),
  ]);

  const core = mapCoreModuleRows({
    pipeRows: pipeDataRows,
    fsRows: fsDataRows,
    coilRows: coilDataRows,
    ncWhRows: ncWhDataRows,
    ncItemRows: ncItemsDataRows,
    looRows: looDataRows,
    unfifoRows: unfifoDataRows,
    unfifoCoilRows: unfifoCoilDataRows,
    unfifoPipeRows: unfifoPipeDataRows,
    damagedRows: damagedDataRows,
    custRows: custDataRows || [],
  });

  // Same-snapshot legacy recovery: jika loo_items kosong atau hanya terisi separuh akibat kegagalan tulis sebelumnya,
  // pulihkan langsung dari warehouse_snapshots milik snapshotKey yang sama (bukan fallback mundur ke snapshot lama).
  const rawLooRows = looRes.data || [];
  const rawHasST = rawLooRows.some((r: any) => r.loo_type === 'ST');
  const rawHasLT = rawLooRows.some((r: any) => r.loo_type === 'LT');
  if (rawLooRows.length === 0 || !rawHasST || !rawHasLT) {
    try {
      const { data: legSnap } = await supabase
        .from('warehouse_snapshots')
        .select('loo_st_data, loo_lt_data')
        .eq('snapshot_key', snapshotKey)
        .maybeSingle();
      if (legSnap) {
        const normArr = (arr: any[]) =>
          arr.map((it: any) => ({
            ...it,
            kodeMaterial: normalizeWildcardMaterialCode(it?.kodeMaterial || ''),
          }));
        const legST = normArr(parseJsonArraySafe(legSnap.loo_st_data));
        const legLT = normArr(parseJsonArraySafe(legSnap.loo_lt_data));
        if (legST.length + legLT.length > 0 && (rawLooRows.length === 0 || legST.length + legLT.length > rawLooRows.length)) {
          core.looSTData.length = 0;
          core.looSTData.push(...legST);
          core.looLTData.length = 0;
          core.looLTData.push(...legLT);
        }
      }
    } catch (e) {
      console.warn('[Supabase Normalized] Legacy LOO recovery failed:', e);
    }
  }

  // 11. NC Progress
  const ncProgressData = ncProgDataRows.map(mapNcProgressRow);

  // 12. Stock Opname (gabungkan seluruh chunk row untuk snapshot_key yang sama)
  const stoData = mergeStockOpnameRows(stoDataRows);

  // 13. Customer Breakdown fallback
  let customerBreakdown = core.customerBreakdown;
  if (includeCustomerBreakdown && Object.keys(customerBreakdown).length === 0) {
    try {
      const { data: legRows } = await supabase
        .from('warehouse_snapshots')
        .select('customer_breakdown')
        .like('snapshot_key', 'snap_%')
        .not('customer_breakdown', 'is', null)
        .order('snapshot_key', { ascending: false })
        .limit(5);
      if (legRows) {
        for (const lr of legRows) {
          const cb = parseJsonObjectSafe(lr.customer_breakdown);
          if (Object.keys(cb).length > 0) {
            customerBreakdown = cb as any;
            break;
          }
        }
      }
    } catch (e) {
      console.warn('[Supabase Normalized] Fallback customer_breakdown failed:', e);
    }
  }

  return {
    snapshotKey,
    lastUpdated: header.last_updated,
    pipeCapacities: core.pipeCapacities,
    fastSlowData: core.fastSlowData,
    coilStripData: core.coilStripData,
    ncWarehouseData: core.ncWarehouseData,
    ncItems: core.ncItems,
    looSTData: core.looSTData,
    looLTData: core.looLTData,
    unfifoData: core.unfifoData,
    unfifoCoilData: core.unfifoCoilData,
    unfifoPipeData: core.unfifoPipeData,
    damagedPackagingData: core.damagedPackagingData,
    incomingPackagingData: [],
    ncProgressData,
    stoData,
    customerBreakdown,
    createdAt: header.created_at,
  };
}

/**
 * Membaca data mentah snapshot tertentu secara ketat (`snapshot_key = snapshotKey`) tanpa fallback mundur,
 * dipisah per bagian agar respons tetap di bawah limit payload Vercel saat backup bulanan.
 */
export async function getRawNormalizedSnapshotPartFromSupabase(
  supabase: SupabaseClient,
  snapshotKey: string,
  part: 'core' | 'nc_progress' | 'sto' | 'audit_sloc',
  page = 0
): Promise<any> {
  if (part === 'nc_progress') {
    const offset = page * 2000;
    const { data: p1 } = await supabase
      .from('nc_progress')
      .select('*')
      .eq('snapshot_key', snapshotKey)
      .range(offset, offset + 999);
    const rows = [...(p1 || [])];
    let hasMore = false;
    if ((p1 || []).length === 1000) {
      const { data: p2 } = await supabase
        .from('nc_progress')
        .select('*')
        .eq('snapshot_key', snapshotKey)
        .range(offset + 1000, offset + 1999);
      rows.push(...(p2 || []));
      if ((p2 || []).length === 1000) hasMore = true;
    }

    if (rows.length > 0) {
      return { items: rows.map(mapNcProgressRow), hasMore };
    }

    // Cek legacy warehouse_snapshots untuk snapshotKey ini saja
    if (page === 0) {
      try {
        const { data: leg } = await supabase
          .from('warehouse_snapshots')
          .select('nc_progress_data')
          .eq('snapshot_key', snapshotKey)
          .maybeSingle();
        if (leg?.nc_progress_data) {
          const arr = parseJsonArraySafe(leg.nc_progress_data);
          return { items: arr.slice(0, 2000), hasMore: arr.length > 2000 };
        }
      } catch {}
    } else {
      const { count } = await supabase
        .from('nc_progress')
        .select('*', { count: 'exact', head: true })
        .eq('snapshot_key', snapshotKey);
      if (!count) {
        try {
          const { data: leg } = await supabase
            .from('warehouse_snapshots')
            .select('nc_progress_data')
            .eq('snapshot_key', snapshotKey)
            .maybeSingle();
          if (leg?.nc_progress_data) {
            const arr = parseJsonArraySafe(leg.nc_progress_data);
            return { items: arr.slice(offset, offset + 2000), hasMore: arr.length > offset + 2000 };
          }
        } catch {}
      }
    }
    return { items: [], hasMore: false };
  }

  if (part === 'sto') {
    const { data: stoRows } = await supabase
      .from('stock_opname')
      .select('id, data_json')
      .eq('snapshot_key', snapshotKey)
      .order('id', { ascending: true });
    const stoArr = mergeStockOpnameRows(stoRows);
    if (stoArr.length > 0) return { items: stoArr };
    try {
      const { data: leg } = await supabase
        .from('warehouse_snapshots')
        .select('sto_data')
        .eq('snapshot_key', snapshotKey)
        .maybeSingle();
      if (leg?.sto_data) return { items: parseJsonArraySafe(leg.sto_data) };
    } catch {}
    return { items: [] };
  }

  if (part === 'audit_sloc') {
    try {
      const { data: leg } = await supabase
        .from('warehouse_snapshots')
        .select('audit_sloc_data')
        .eq('snapshot_key', snapshotKey)
        .maybeSingle();
      if (leg?.audit_sloc_data) return { items: parseJsonArraySafe(leg.audit_sloc_data) };
    } catch {}
    return { items: [] };
  }

  // part === 'core'
  const [
    pipeRes,
    fsRes,
    coilRes,
    ncWhRes,
    ncItemsRes,
    looRes,
    unfifoRes,
    unfifoCoilRes,
    unfifoPipeRes,
    damagedRes,
    custRes,
    legRes,
  ] = await Promise.all([
    supabase.from('pipe_capacities').select('*').eq('snapshot_key', snapshotKey),
    supabase.from('fast_slow').select('*').eq('snapshot_key', snapshotKey),
    supabase.from('coil_strip').select('*').eq('snapshot_key', snapshotKey),
    supabase.from('nc_warehouse').select('*').eq('snapshot_key', snapshotKey),
    supabase.from('nc_items').select('*').eq('snapshot_key', snapshotKey),
    fetchAllSnapshotRows(supabase, 'loo_items', snapshotKey),
    supabase.from('unfifo_items').select('*').eq('snapshot_key', snapshotKey),
    supabase.from('unfifo_coil').select('*').eq('snapshot_key', snapshotKey),
    supabase.from('unfifo_pipe').select('*').eq('snapshot_key', snapshotKey),
    supabase.from('damaged_packaging').select('*').eq('snapshot_key', snapshotKey),
    supabase.from('customer_breakdown').select('*').eq('snapshot_key', snapshotKey),
    supabase
      .from('warehouse_snapshots')
      .select('pipe_capacities, fast_slow_data, coil_strip_data, nc_warehouse_data, nc_items, loo_st_data, loo_lt_data, unfifo_data, unfifo_coil_data, unfifo_pipe_data, damaged_packaging_data, customer_breakdown')
      .eq('snapshot_key', snapshotKey)
      .maybeSingle(),
  ]);

  const rawLooRows = looRes.data || [];
  const core = mapCoreModuleRows({
    pipeRows: pipeRes.data || [],
    fsRows: fsRes.data || [],
    coilRows: coilRes.data || [],
    ncWhRows: ncWhRes.data || [],
    ncItemRows: ncItemsRes.data || [],
    looRows: rawLooRows,
    unfifoRows: unfifoRes.data || [],
    unfifoCoilRows: unfifoCoilRes.data || [],
    unfifoPipeRows: unfifoPipeRes.data || [],
    damagedRows: damagedRes.data || [],
    custRows: custRes.data || [],
  });

  const legSnap = legRes.data;
  if (legSnap) {
    if (core.pipeCapacities.length === 0) core.pipeCapacities.push(...parseJsonArraySafe(legSnap.pipe_capacities));
    if (core.fastSlowData.length === 0) core.fastSlowData.push(...parseJsonArraySafe(legSnap.fast_slow_data));
    if (core.coilStripData.length === 0) core.coilStripData.push(...parseJsonArraySafe(legSnap.coil_strip_data));
    if (core.ncWarehouseData.length === 0) core.ncWarehouseData.push(...parseJsonArraySafe(legSnap.nc_warehouse_data));
    if (core.ncItems.length === 0) core.ncItems.push(...parseJsonArraySafe(legSnap.nc_items));
    if (core.unfifoData.length === 0) {
      core.unfifoData.push(
        ...parseJsonArraySafe(legSnap.unfifo_data).map((u: any) => ({
          ...u,
          kodeMaterial: normalizeWildcardMaterialCode(u?.kodeMaterial || ''),
        }))
      );
    }
    if (core.unfifoCoilData.length === 0) core.unfifoCoilData.push(...parseJsonArraySafe(legSnap.unfifo_coil_data));
    if (core.unfifoPipeData.length === 0) core.unfifoPipeData.push(...parseJsonArraySafe(legSnap.unfifo_pipe_data));
    if (core.damagedPackagingData.length === 0) core.damagedPackagingData.push(...parseJsonArraySafe(legSnap.damaged_packaging_data));
    if (Object.keys(core.customerBreakdown).length === 0 && legSnap.customer_breakdown) {
      core.customerBreakdown = parseJsonObjectSafe(legSnap.customer_breakdown) as any;
    }

    const rawHasST = rawLooRows.some((r: any) => r.loo_type === 'ST');
    const rawHasLT = rawLooRows.some((r: any) => r.loo_type === 'LT');
    if (rawLooRows.length === 0 || !rawHasST || !rawHasLT) {
      const legST = parseJsonArraySafe(legSnap.loo_st_data).map((it: any) => ({
        ...it,
        kodeMaterial: normalizeWildcardMaterialCode(it?.kodeMaterial || ''),
      }));
      const legLT = parseJsonArraySafe(legSnap.loo_lt_data).map((it: any) => ({
        ...it,
        kodeMaterial: normalizeWildcardMaterialCode(it?.kodeMaterial || ''),
      }));
      if (legST.length + legLT.length > 0 && (rawLooRows.length === 0 || legST.length + legLT.length > rawLooRows.length)) {
        core.looSTData.length = 0;
        core.looSTData.push(...legST);
        core.looLTData.length = 0;
        core.looLTData.push(...legLT);
      }
    }
  }

  return core;
}

function mapNcProgressInsertRow(snapshotKey: string, np: any) {
  return {
    snapshot_key: snapshotKey,
    item_id: np.id || null,
    entry_date: np.entryDate || '',
    time_of_entry: np.timeOfEntry || '',
    plant: np.plant || '',
    storage_location: np.storageLocation || '',
    posting_date: np.postingDate || '',
    movement_type: np.movementType || '',
    customer: np.customer || '',
    purchase_order: np.purchaseOrder || '',
    order_no: np.order || '',
    work_center: np.workCenter || '',
    material: np.material || '',
    material_description: np.materialDescription || '',
    batch: np.batch || '',
    qty_in_un_of_entry: safeNum122(np.qtyInUnOfEntry),
    quantity: safeNum122(np.quantity),
    amount_in_lc: safeNum142(np.amountInLC),
    document_header_text: np.documentHeaderText || '',
    material_document: np.materialDocument || '',
    material_doc_item: np.materialDocItem || '',
    reference: np.reference || '',
    gr_gi_slip: np.grGiSlip || '',
    user_name: np.userName || '',
    text: np.text || '',
    unloading_point: np.unloadingPoint || '',
    sales_order: np.salesOrder || '',
    sales_order_item: np.salesOrderItem || '',
    kg_gi: safeNum122(np.kgGI),
    kg_gr: safeNum122(np.kgGR),
    transaction_type: np.transactionType || '',
    ncr_number: np.ncrNumber || '',
    problem_remark: np.problemRemark || '',
  };
}

export async function saveNormalizedNcProgressChunkToSupabase(
  supabase: SupabaseClient,
  snapshotKey: string,
  lastUpdated: string,
  items: any[],
  replaceExisting = true
) {
  if (replaceExisting) {
    const { error: headerErr } = await supabase
      .from('snapshots')
      .upsert({ snapshot_key: snapshotKey, last_updated: lastUpdated }, { onConflict: 'snapshot_key' });
    if (headerErr) throw headerErr;

    const { error: delErr } = await supabase
      .from('nc_progress')
      .delete()
      .eq('snapshot_key', snapshotKey);
    if (delErr) throw delErr;
  }

  if (items.length > 0) {
    const rows = items.map((np) => mapNcProgressInsertRow(snapshotKey, np));
    await chunkInsert(supabase, 'nc_progress', rows);
  }
}

function mapLooInsertRow(snapshotKey: string, looType: 'ST' | 'LT', l: any) {
  return {
    snapshot_key: snapshotKey,
    loo_type: looType,
    no_urut: safeNullableInt(l.no),
    gudang: l.gudang || '',
    gudangs: l.gudangs || [],
    customer: l.customer || '',
    ukuran: l.ukuran || '',
    kode_material: l.kodeMaterial || '',
    material_type: l.type || '',
    grade: l.grade || '',
    prime_ton: safeNum122(l.primeTon),
    grade_c_ton: safeNum122(l.gradeCTon),
    grade_e_ton: safeNum122(l.gradeETon),
    fg_ton: safeNum122(l.fgTon),
    wip_ton: safeNum122(l.wipTon),
    total_stock_ton: safeNum122(l.totalStockTon),
    loo_ton: safeNum122(l.looTon),
    persen_fulfillment: safeNum62(l.persenFulfillment),
    prime_fulfillment: safeNum62(l.primeFulfillment),
    fg_qty: safeInt(l.fgQty),
    wip_qty: safeInt(l.wipQty),
    total_qty: safeInt(l.totalQty),
    loo_qty: safeInt(l.looQty),
    gudang_breakdown: l.gudangBreakdown || {},
  };
}

export async function saveNormalizedSnapshotToSupabase(
  supabase: SupabaseClient,
  data: {
    snapshotKey: string;
    lastUpdated: string;
    pipeCapacities?: any[];
    fastSlowData?: any[];
    coilStripData?: any[];
    ncWarehouseData?: any[];
    ncItems?: any[];
    looSTData?: any[];
    looLTData?: any[];
    unfifoData?: any[];
    unfifoCoilData?: any[];
    unfifoPipeData?: any[];
    damagedPackagingData?: any[];
    ncProgressData?: any[];
    stoData?: any[];
    customerBreakdown?: Record<string, any[]>;
  }
) {
  const { snapshotKey, lastUpdated } = data;

  // 1. Header snapshots table
  const { error: headerErr } = await supabase
    .from('snapshots')
    .upsert({ snapshot_key: snapshotKey, last_updated: lastUpdated }, { onConflict: 'snapshot_key' });
  if (headerErr) throw headerErr;

  const tasks: Promise<any>[] = [];

  // 2. Pipe Capacities
  if (data.pipeCapacities !== undefined && data.pipeCapacities.length > 0) {
    tasks.push((async () => {
      await supabase.from('pipe_capacities').delete().eq('snapshot_key', snapshotKey);
      const rows = data.pipeCapacities!.map((p: any) => ({
        snapshot_key: snapshotKey,
        gudang: p.gudang || '',
        kapasitas: safeNum122(p.kapasitas),
        stock: safeNum122(p.stock),
        persen_terisi: safeNum62(p.persenTerisi),
        selisih: safeNum122(p.selisih),
        wip_lt: safeNum122(p.wipLt),
        fg_lt: safeNum122(p.fgLt),
        wip_st: safeNum122(p.wipSt),
        fg_st: safeNum122(p.fgSt),
        customer_stock: safeNum122(p.customerStock),
        free_stock: safeNum122(p.freeStock),
        persen_free_stock: safeNum62(p.persenFreeStock),
      }));
      await chunkInsert(supabase, 'pipe_capacities', rows);
    })());
  }

  // 3. Fast Slow
  if (data.fastSlowData !== undefined && data.fastSlowData.length > 0) {
    tasks.push((async () => {
      await supabase.from('fast_slow').delete().eq('snapshot_key', snapshotKey);
      const rows = data.fastSlowData!.map((fs: any) => ({
        snapshot_key: snapshotKey,
        gudang: fs.gudang || '',
        fast_ton: safeNum122(fs.fastTon),
        fast_persen: safeNum62(fs.fastPersen),
        slow_ton: safeNum122(fs.slowTon),
        slow_persen: safeNum62(fs.slowPersen),
        total_ton: safeNum122(fs.totalTon),
        fg_lt_slow: safeNum122(fs.fgLtSlow),
        fg_st_slow: safeNum122(fs.fgStSlow),
        wip_lt_slow: safeNum122(fs.wipLtSlow),
        wip_st_slow: safeNum122(fs.wipStSlow),
        yearly_slow_ton: fs.yearlySlowTon || {},
      }));
      await chunkInsert(supabase, 'fast_slow', rows);
    })());
  }

  // 4. Coil Strip
  if (data.coilStripData !== undefined && data.coilStripData.length > 0) {
    tasks.push((async () => {
      await supabase.from('coil_strip').delete().eq('snapshot_key', snapshotKey);
      const rows = data.coilStripData!.map((c: any) => ({
        snapshot_key: snapshotKey,
        gudang: c.gudang || '',
        area: c.area || '',
        coil_qty: safeInt(c.coilQty),
        coil_ton: safeNum122(c.coilTon),
        strip_qty: safeInt(c.stripQty),
        strip_ton: safeNum122(c.stripTon),
        total_qty: safeInt(c.totalQty),
        total_ton: safeNum122(c.totalTon),
        kapasitas: safeNum122(c.kapasitas),
        persen_terisi: safeNum62(c.persenTerisi),
      }));
      await chunkInsert(supabase, 'coil_strip', rows);
    })());
  }

  // 5. NC Warehouse
  if (data.ncWarehouseData !== undefined && data.ncWarehouseData.length > 0) {
    tasks.push((async () => {
      await supabase.from('nc_warehouse').delete().eq('snapshot_key', snapshotKey);
      const rows = data.ncWarehouseData!.map((n: any) => ({
        snapshot_key: snapshotKey,
        gudang: n.gudang || '',
        prime: safeNum122(n.prime),
        grade_e: safeNum122(n.gradeE),
        grade_c: safeNum122(n.gradeC),
        persen_grade_e: safeNum62(n.persenGradeE),
        qty: safeNullableInt(n.qty),
        qty_lt: safeNullableInt(n.qtyLt),
        qty_st: safeNullableInt(n.qtySt),
      }));
      await chunkInsertWithOptionalColumns(supabase, 'nc_warehouse', rows, ['qty', 'qty_lt', 'qty_st']);
    })());
  }

  // 6. NC Items
  if (data.ncItems !== undefined && data.ncItems.length > 0) {
    tasks.push((async () => {
      await supabase.from('nc_items').delete().eq('snapshot_key', snapshotKey);
      const rows = data.ncItems!.map((item: any) => ({
        snapshot_key: snapshotKey,
        item_id: item.id || null,
        no_nc: item.noNC || null,
        gudang: item.gudang || '',
        ukuran: item.ukuran || '',
        customer: item.customer || '',
        kode_material: item.kodeMaterial || '',
        type: item.type || '',
        grade: item.grade || '',
        fg_ton: safeNum123(item.fgTon),
        wip_ton: safeNum123(item.wipTon),
        total_ton: safeNum123(item.totalTon),
        qty: safeNullableInt(item.qty),
        remarks: item.remarks || '',
      }));
      await chunkInsertWithOptionalColumns(supabase, 'nc_items', rows, ['qty']);
    })());
  }

  // 7. LOO Items (ST & LT)
  const hasLooST = data.looSTData !== undefined && data.looSTData.length > 0;
  const hasLooLT = data.looLTData !== undefined && data.looLTData.length > 0;
  if (hasLooST || hasLooLT) {
    tasks.push((async () => {
      if (data.looSTData !== undefined && data.looLTData !== undefined) {
        const { error: delErr } = await supabase.from('loo_items').delete().eq('snapshot_key', snapshotKey);
        if (delErr) throw delErr;
      } else {
        if (hasLooST) {
          const { error: delErr } = await supabase.from('loo_items').delete().eq('snapshot_key', snapshotKey).eq('loo_type', 'ST');
          if (delErr) throw delErr;
        }
        if (hasLooLT) {
          const { error: delErr } = await supabase.from('loo_items').delete().eq('snapshot_key', snapshotKey).eq('loo_type', 'LT');
          if (delErr) throw delErr;
        }
      }

      const looRows: any[] = [];
      if (hasLooST && data.looSTData) {
        for (const l of data.looSTData) {
          looRows.push(mapLooInsertRow(snapshotKey, 'ST', l));
        }
      }
      if (hasLooLT && data.looLTData) {
        for (const l of data.looLTData) {
          looRows.push(mapLooInsertRow(snapshotKey, 'LT', l));
        }
      }
      if (looRows.length > 0) {
        await chunkInsert(supabase, 'loo_items', looRows);
      }
    })());
  }

  // 8. UNFIFO Items
  if (data.unfifoData !== undefined && data.unfifoData.length > 0) {
    tasks.push((async () => {
      await supabase.from('unfifo_items').delete().eq('snapshot_key', snapshotKey);
      const rows = data.unfifoData!.map((u: any) => ({
        snapshot_key: snapshotKey,
        gudang: u.gudang || '',
        kode_material: u.kodeMaterial || '',
        ukuran: u.ukuran || '',
        customer: u.customer || '',
        batch_old: u.batchOld || '',
        batch_new: u.batchNew || '',
        date_old: u.dateOld || '',
        date_new: u.dateNew || '',
        qty_old: safeInt(u.qtyOld),
        tonase_old: safeNum122(u.tonaseOld),
        aging_days: safeInt(u.agingDays),
      }));
      await chunkInsert(supabase, 'unfifo_items', rows);
    })());
  }

  // 9. UNFIFO Coil
  if (data.unfifoCoilData !== undefined && data.unfifoCoilData.length > 0) {
    tasks.push((async () => {
      await supabase.from('unfifo_coil').delete().eq('snapshot_key', snapshotKey);
      const rows = data.unfifoCoilData!.map((uc: any) => ({
        snapshot_key: snapshotKey,
        gudang: uc.gudang || '',
        kode_material: uc.kodeMaterial || '',
        specification: uc.specification || '',
        manufaktur: uc.manufaktur || '',
        batch: uc.batch || '',
        tebal: safeNum102(uc.tebal),
        lebar: safeNum102(uc.lebar),
        qty_roll: safeInt(uc.qtyRoll),
        tonase: safeNum123(uc.tonase),
        inc_date: uc.incDate || '',
        unfifo_status: uc.unfifoStatus || '',
        issue_note: uc.issueNote || '',
      }));
      await chunkInsert(supabase, 'unfifo_coil', rows);
    })());
  }

  // 10. UNFIFO Pipe
  if (data.unfifoPipeData !== undefined && data.unfifoPipeData.length > 0) {
    tasks.push((async () => {
      await supabase.from('unfifo_pipe').delete().eq('snapshot_key', snapshotKey);
      const rows = data.unfifoPipeData!.map((up: any) => ({
        snapshot_key: snapshotKey,
        gudang: up.gudang || '',
        kode_material: up.kodeMaterial || '',
        ukuran: up.ukuran || '',
        customer: up.customer || '',
        batch: up.batch || '',
        prod_year: up.prodYear || '',
        qty_btg: safeInt(up.qtyBtg),
        tonase: safeNum123(up.tonase),
        inc_date: up.incDate || '',
        unfifo_status: up.unfifoStatus || '',
        issue_note: up.issueNote || '',
      }));
      await chunkInsert(supabase, 'unfifo_pipe', rows);
    })());
  }

  // 11. Damaged Packaging
  if (data.damagedPackagingData !== undefined && data.damagedPackagingData.length > 0) {
    tasks.push((async () => {
      await supabase.from('damaged_packaging').delete().eq('snapshot_key', snapshotKey);
      const rows = data.damagedPackagingData!.map((d: any) => ({
        snapshot_key: snapshotKey,
        item_id: d.id || null,
        no_urut: safeNullableInt(d.no),
        package_no: d.packageNo || '',
        serial_no: d.serialNo || '',
        plant: d.plant || '',
        customer: d.customer || '',
        user_scan: d.userScan || '',
        tgl_scan_in: d.tglScanIn || '',
        jam_scan_in: d.jamScanIn || '',
        kondisi: d.kondisi || '',
        slot: d.slot || '',
        kaki: d.kaki || '',
        rangka: d.rangka || '',
        pengait: d.pengait || '',
        dinding: d.dinding || '',
        label_item: d.labelItem || '',
        limbah: d.limbah || '',
        defect_category: d.defectCategory || '',
      }));
      await chunkInsert(supabase, 'damaged_packaging', rows);
    })());
  }

  // 12. NC Progress
  if (data.ncProgressData !== undefined && data.ncProgressData.length > 0) {
    tasks.push((async () => {
      await supabase.from('nc_progress').delete().eq('snapshot_key', snapshotKey);
      const rows = data.ncProgressData!.map((np: any) => mapNcProgressInsertRow(snapshotKey, np));
      await chunkInsert(supabase, 'nc_progress', rows);
    })());
  }

  // 13. Stock Opname
  if (data.stoData !== undefined) {
    const stoList = typeof data.stoData === 'string'
      ? JSON.parse(data.stoData)
      : data.stoData;
    if (Array.isArray(stoList) && stoList.length > 0) {
      tasks.push((async () => {
        await supabase.from('stock_opname').delete().eq('snapshot_key', snapshotKey);
        await chunkInsert(supabase, 'stock_opname', [
          {
            snapshot_key: snapshotKey,
            data_json: stoList,
          },
        ]);
      })());
    }
  }

  // 14. Customer Breakdown
  if (data.customerBreakdown !== undefined) {
    const custObj = typeof data.customerBreakdown === 'string'
      ? JSON.parse(data.customerBreakdown)
      : data.customerBreakdown;
    if (custObj && typeof custObj === 'object' && Object.keys(custObj).length > 0) {
      tasks.push((async () => {
        const rows: any[] = [];
        for (const [gudangName, custList] of Object.entries(custObj)) {
          if (Array.isArray(custList)) {
            for (const item of custList) {
              rows.push({
                snapshot_key: snapshotKey,
                gudang: gudangName,
                customer: (item as any).customer || '',
                qty: safeInt((item as any).qty),
                tonase: safeNum123((item as any).tonase),
              });
            }
          }
        }
        if (rows.length > 0) {
          await supabase.from('customer_breakdown').delete().eq('snapshot_key', snapshotKey);
          await chunkInsert(supabase, 'customer_breakdown', rows);
        }
      })());
    }
  }

  await Promise.all(tasks);
}

export async function deleteNormalizedSnapshotFromSupabase(supabase: SupabaseClient, snapshotKey: string | string[]) {
  const rawKeys = Array.isArray(snapshotKey) ? snapshotKey : [snapshotKey];
  const keys = Array.from(
    new Set(
      rawKeys.flatMap((k) => [
        k,
        k.startsWith('snap_') ? k.replace('snap_', '') : `snap_${k}`,
      ])
    )
  );

  const tables = [
    'pipe_capacities', 'fast_slow', 'coil_strip', 'nc_warehouse',
    'nc_items', 'loo_items', 'unfifo_items', 'unfifo_coil', 'unfifo_pipe',
    'damaged_packaging', 'nc_progress', 'stock_opname', 'customer_breakdown'
  ];

  for (const t of tables) {
    try {
      const { error } = await supabase.from(t).delete().in('snapshot_key', keys);
      if (error) {
        console.warn(`[Supabase Normalized] Error deleting from ${t}:`, error);
      }
    } catch (err) {
      console.warn(`[Supabase Normalized] Exception deleting from ${t}:`, err);
    }
  }

  try {
    const { error } = await supabase.from('snapshots').delete().in('snapshot_key', keys);
    if (error) {
      console.warn(`[Supabase Normalized] Error deleting from snapshots:`, error);
    }
  } catch (err) {
    console.warn(`[Supabase Normalized] Exception deleting from snapshots:`, err);
  }
}

export async function deleteAllNormalizedSnapshotsFromSupabase(supabase: SupabaseClient) {
  const childTables = [
    'pipe_capacities', 'fast_slow', 'coil_strip', 'nc_warehouse',
    'nc_items', 'loo_items', 'unfifo_items', 'unfifo_coil', 'unfifo_pipe',
    'damaged_packaging', 'nc_progress', 'stock_opname', 'customer_breakdown'
  ];

  for (const t of childTables) {
    try {
      const { error } = await supabase.from(t).delete().like('snapshot_key', '%');
      if (error) {
        console.warn(`[Supabase Normalized] Error deleting all from ${t}:`, error);
      }
    } catch (err) {
      console.warn(`[Supabase Normalized] Exception deleting all from ${t}:`, err);
    }
  }

  try {
    const { error } = await supabase.from('snapshots').delete().like('snapshot_key', '%');
    if (error) {
      console.warn(`[Supabase Normalized] Error deleting all from snapshots:`, error);
    }
  } catch (err) {
    console.warn(`[Supabase Normalized] Exception deleting all from snapshots:`, err);
  }
}

export async function deleteNormalizedSnapshotsByMonthFromSupabase(
  supabase: SupabaseClient,
  month: string
): Promise<{ deletedKeys: string[] }> {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
    throw new Error(`Format bulan tidak valid: ${month}. Gunakan YYYY-MM.`);
  }

  const orFilter = `snapshot_key.like.snap_${month}-%,snapshot_key.like.${month}-%`;
  const [{ data: normRows }, { data: legRows }] = await Promise.all([
    supabase.from('snapshots').select('snapshot_key').or(orFilter),
    supabase.from('warehouse_snapshots').select('snapshot_key').or(orFilter),
  ]);

  const deletedKeys = Array.from(
    new Set([
      ...(normRows || []).map((r: any) => r.snapshot_key),
      ...(legRows || []).map((r: any) => r.snapshot_key),
    ].filter(Boolean))
  ).sort();

  if (deletedKeys.length > 0) {
    await deleteNormalizedSnapshotFromSupabase(supabase, deletedKeys);
  }

  const { error: whErr } = await supabase.from('warehouse_snapshots').delete().or(orFilter);
  if (whErr) {
    console.warn(`[Supabase] Error deleting monthly warehouse_snapshots (${month}):`, whErr);
  }

  return { deletedKeys };
}
