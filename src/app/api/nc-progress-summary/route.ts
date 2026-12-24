import { NextResponse } from 'next/server';
import { hasPermission, isAuthContext, requireAuth } from '@/lib/auth-server';
import { supabase, isSupabaseConfigured } from '@/lib/supabase';
import {
  NCProgressAggInput,
  buildNCProgressBuckets,
  getCachedNcProgressSummary,
  getNCDedupeKey,
  setCachedNcProgressSummary,
} from '@/lib/ncProgressSummary';

export const dynamic = 'force-dynamic';
export const revalidate = 0;
export const maxDuration = 60;

const SLIM_COLUMNS =
  'id,snapshot_key,posting_date,entry_date,movement_type,transaction_type,work_center,storage_location,material,material_description,batch,text,quantity,qty_in_un_of_entry,kg_gi,kg_gr,material_document,material_doc_item';
const PAGE_SIZE = 1000;
const MAX_ROWS_CAP = 60_000;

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

function mapSlimDbRow(r: any): NCProgressAggInput {
  return {
    entryDate: r.entry_date,
    postingDate: r.posting_date,
    movementType: r.movement_type,
    transactionType: r.transaction_type,
    workCenter: r.work_center,
    storageLocation: r.storage_location,
    material: r.material,
    materialDescription: r.material_description,
    batch: r.batch,
    text: r.text,
    quantity: Number(r.quantity) || 0,
    qtyInUnOfEntry: Number(r.qty_in_un_of_entry) || 0,
    kgGI: Number(r.kg_gi) || 0,
    kgGR: Number(r.kg_gr) || 0,
    materialDocument: r.material_document,
    materialDocItem: r.material_doc_item,
  };
}

function dedupeOrderedRows(rows: NCProgressAggInput[]): NCProgressAggInput[] {
  const seen = new Set<string>();
  const unique: NCProgressAggInput[] = [];
  for (let i = 0; i < rows.length; i++) {
    const key = getNCDedupeKey(rows[i]);
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(rows[i]);
  }
  return unique;
}

async function fetchSummaryFromSupabase() {
  if (!supabase) return null;

  const firstPage = await supabase
    .from('nc_progress')
    .select(SLIM_COLUMNS, { count: 'exact' })
    .order('id', { ascending: false })
    .range(0, PAGE_SIZE - 1);

  if (firstPage.error) {
    throw firstPage.error;
  }

  const allRaw: any[] = [...(firstPage.data || [])];
  const totalCount = Math.min(firstPage.count ?? allRaw.length, MAX_ROWS_CAP);

  if (totalCount > PAGE_SIZE) {
    const offsets: number[] = [];
    for (let offset = PAGE_SIZE; offset < totalCount; offset += PAGE_SIZE) {
      offsets.push(offset);
    }

    const restPages = await Promise.all(
      offsets.map((offset) =>
        supabase!
          .from('nc_progress')
          .select(SLIM_COLUMNS)
          .order('id', { ascending: false })
          .range(offset, offset + PAGE_SIZE - 1)
      )
    );

    for (const page of restPages) {
      if (page.error) throw page.error;
      if (page.data?.length) allRaw.push(...page.data);
    }
  }

  const snapSet = new Set<string>();
  for (let i = 0; i < allRaw.length; i++) {
    if (allRaw[i].snapshot_key) snapSet.add(String(allRaw[i].snapshot_key));
  }

  const deduped = dedupeOrderedRows(allRaw.map(mapSlimDbRow));
  return buildNCProgressBuckets(deduped, snapSet.size);
}

function fetchSummaryFromSqlite() {
  const db = getLocalDb();
  if (!db) {
    return buildNCProgressBuckets([], 0);
  }

  const rows = db
    .prepare(
      `SELECT snapshot_key, nc_progress_data
       FROM warehouse_snapshots
       WHERE nc_progress_data IS NOT NULL AND nc_progress_data != '[]' AND nc_progress_data != ''
       ORDER BY snapshot_key DESC
       LIMIT 120`
    )
    .all() as Array<{ snapshot_key: string; nc_progress_data: string }>;

  const snapSet = new Set<string>();
  const allTx: NCProgressAggInput[] = [];
  for (const r of rows) {
    try {
      const parsed = JSON.parse(r.nc_progress_data);
      if (Array.isArray(parsed) && parsed.length > 0) {
        snapSet.add(r.snapshot_key);
        allTx.push(...parsed);
      }
    } catch {}
  }

  const deduped = dedupeOrderedRows(allTx);
  return buildNCProgressBuckets(deduped, snapSet.size);
}

export async function GET(request: Request) {
  const auth = await requireAuth(request);
  if (!isAuthContext(auth)) return auth;

  if (auth.user.role !== 'admin' && !hasPermission(auth, 'viewProgressNC')) {
    return NextResponse.json(
      { success: false, error: 'Akses ditolak untuk melihat ringkasan Progres NC.' },
      { status: 403 }
    );
  }

  try {
    const { searchParams } = new URL(request.url);
    const bypassCache = searchParams.get('fresh') === '1';

    if (!bypassCache) {
      const cached = getCachedNcProgressSummary();
      if (cached) {
        return NextResponse.json({ success: true, data: cached, cached: true });
      }
    }

    const summary = isSupabaseConfigured && supabase
      ? await fetchSummaryFromSupabase()
      : fetchSummaryFromSqlite();

    const result = summary ?? buildNCProgressBuckets([], 0);
    setCachedNcProgressSummary(result);

    return NextResponse.json({ success: true, data: result, cached: false });
  } catch (err) {
    console.error('NC Progress summary GET error:', err);
    return NextResponse.json(
      { success: false, error: 'Gagal memuat ringkasan lintas tanggal Progres NC.' },
      { status: 500 }
    );
  }
}
