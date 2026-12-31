import { NextResponse } from 'next/server';
import { hasPermission, isAuthContext, requireAuth } from '@/lib/auth-server';
import {
  SmartPpicClientError,
  cleanSupabaseKey,
  fetchSmartPpicRetrievalDataset,
  testSmartPpicConnection,
} from '@/lib/smartPpicClient';
import {
  buildRetrievalSyncMeta,
  loadRetrievalConfig,
  loadRetrievalDataset,
  resolveSmartPpicCredentials,
  saveRetrievalConfig,
  saveRetrievalDataset,
  saveSmartPpicApiKey,
} from '@/lib/retrievalTimeStorage';
import type { RetrievalTimeConfig } from '@/types/retrievalTime';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const NO_CACHE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function daysAgoIso(days: number): string {
  const dt = new Date(Date.now() - days * 86_400_000);
  return dt.toISOString().slice(0, 10);
}

export async function POST(request: Request) {
  const auth = await requireAuth(request);
  if (!isAuthContext(auth)) return auth;

  const canWrite =
    auth.user.role === 'admin' ||
    hasPermission(auth, 'canUploadProductivity') ||
    hasPermission(auth, 'canUploadLoo') ||
    hasPermission(auth, 'canSaveSnapshot');

  if (!canWrite) {
    return NextResponse.json(
      { success: false, error: 'Anda tidak memiliki izin mengubah/menyinkronkan Retrieval Time.' },
      { status: 403, headers: NO_CACHE_HEADERS }
    );
  }

  let body: {
    action?: 'sync' | 'test_connection' | 'save_config' | 'clear_key';
    apiKey?: string;
    saveKey?: boolean;
    plantId?: string;
    dateFrom?: string | null;
    dateTo?: string | null;
    config?: Partial<RetrievalTimeConfig>;
  } = {};

  try {
    body = await request.json();
  } catch {
    body = {};
  }

  const action = body.action || 'sync';
  const actor = auth.user.name || auth.user.username || 'admin';

  try {
    if (action === 'clear_key') {
      await saveSmartPpicApiKey(null, actor);
      const [dataset, config] = await Promise.all([loadRetrievalDataset(), loadRetrievalConfig()]);
      const syncMeta = await buildRetrievalSyncMeta(dataset, config);
      return NextResponse.json(
        { success: true, message: 'API key Smart PPIC tersimpan dihapus.', syncMeta },
        { headers: NO_CACHE_HEADERS }
      );
    }

    if (action === 'save_config') {
      const current = await loadRetrievalConfig();
      const incoming = body.config || {};
      const next: RetrievalTimeConfig = {
        targetHours:
          typeof incoming.targetHours === 'number' &&
          Number.isFinite(incoming.targetHours) &&
          incoming.targetHours > 0
            ? Number(incoming.targetHours.toFixed(2))
            : current.targetHours,
        plantId:
          typeof incoming.plantId === 'string' && incoming.plantId.trim()
            ? incoming.plantId.trim().slice(0, 16)
            : current.plantId,
        metricMode: incoming.metricMode === 'lt1' ? 'lt1' : incoming.metricMode === 'total' ? 'total' : current.metricMode,
        dateRangeDays:
          typeof incoming.dateRangeDays === 'number' &&
          Number.isFinite(incoming.dateRangeDays) &&
          incoming.dateRangeDays >= 0
            ? Math.min(730, Math.round(incoming.dateRangeDays))
            : current.dateRangeDays,
        autoSyncEnabled:
          typeof incoming.autoSyncEnabled === 'boolean'
            ? incoming.autoSyncEnabled
            : current.autoSyncEnabled,
        autoSyncIntervalMinutes:
          typeof incoming.autoSyncIntervalMinutes === 'number' &&
          Number.isFinite(incoming.autoSyncIntervalMinutes)
            ? Math.min(240, Math.max(5, Math.round(incoming.autoSyncIntervalMinutes)))
            : current.autoSyncIntervalMinutes,
      };
      const saved = await saveRetrievalConfig(next);
      const dataset = await loadRetrievalDataset();
      const syncMeta = await buildRetrievalSyncMeta(dataset, saved);
      return NextResponse.json(
        {
          success: true,
          message: 'Pengaturan target & sinkronisasi Retrieval Time berhasil disimpan.',
          config: saved,
          syncMeta,
        },
        { headers: NO_CACHE_HEADERS }
      );
    }

    // Resolve API key (optional override in request body)
    const manualKey = typeof body.apiKey === 'string' ? cleanSupabaseKey(body.apiKey) : '';
    const storedCreds = await resolveSmartPpicCredentials();
    const apiKey = manualKey || storedCreds.apiKey || '';

    if (!apiKey) {
      return NextResponse.json(
        {
          success: false,
          code: 'MISSING_KEY',
          error:
            'API key Smart PPIC belum dikonfigurasi. Buka menu gear → Koneksi Smart PPIC untuk memasukkan Supabase anon key.',
        },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const config = await loadRetrievalConfig();
    const plantId = (body.plantId || config.plantId || '1105').trim();

    if (action === 'test_connection') {
      const check = await testSmartPpicConnection(apiKey, plantId);
      if (manualKey && body.saveKey) {
        await saveSmartPpicApiKey(manualKey, actor);
      }
      const dataset = await loadRetrievalDataset();
      const syncMeta = await buildRetrievalSyncMeta(dataset, config);
      return NextResponse.json(
        {
          success: true,
          message: `Koneksi Smart PPIC aktif (Plant ${plantId}${
            check.totalConfirmations !== null ? `, ${check.totalConfirmations} data konfirmasi` : ''
          }${check.latestDate ? `, terbaru ${check.latestDate}` : ''}).`,
          syncMeta,
        },
        { headers: NO_CACHE_HEADERS }
      );
    }

    // action === 'sync'
    let dateFrom: string | null =
      body.dateFrom && DATE_RE.test(body.dateFrom) ? body.dateFrom : null;
    let dateTo: string | null = body.dateTo && DATE_RE.test(body.dateTo) ? body.dateTo : null;
    if (!dateFrom && !dateTo && config.dateRangeDays > 0) {
      dateFrom = daysAgoIso(config.dateRangeDays);
    }

    const dataset = await fetchSmartPpicRetrievalDataset({
      apiKey,
      plantId,
      dateFrom,
      dateTo,
      syncedBy: actor,
    });

    if (manualKey && body.saveKey) {
      await saveSmartPpicApiKey(manualKey, actor);
    }
    await saveRetrievalDataset(dataset);
    const syncMeta = await buildRetrievalSyncMeta(dataset, config);

    return NextResponse.json(
      {
        success: true,
        message: `Berhasil sinkron ${dataset.totalRecords} item P3 dari Smart PPIC (${dataset.areas.length} area).`,
        data: dataset,
        config,
        syncMeta,
      },
      { headers: NO_CACHE_HEADERS }
    );
  } catch (err) {
    if (err instanceof SmartPpicClientError) {
      return NextResponse.json(
        { success: false, code: err.code, error: err.message },
        { status: err.status, headers: NO_CACHE_HEADERS }
      );
    }
    console.error('[API /api/retrieval-time/sync POST] error:', err);
    return NextResponse.json(
      {
        success: false,
        error:
          process.env.NODE_ENV === 'production'
            ? 'Gagal menyinkronkan data dari Smart PPIC.'
            : String(err instanceof Error ? err.message : err),
      },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}
