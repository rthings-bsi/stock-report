import { NextResponse } from 'next/server';
import { hasPermission, isAuthContext, requireAuth } from '@/lib/auth-server';
import {
  buildRetrievalSyncMeta,
  loadRetrievalConfig,
  loadRetrievalDataset,
} from '@/lib/retrievalTimeStorage';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const NO_CACHE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
};

export async function GET(request: Request) {
  const auth = await requireAuth(request);
  if (!isAuthContext(auth)) return auth;

  const canView =
    auth.user.role === 'admin' ||
    hasPermission(auth, 'viewLoo') ||
    hasPermission(auth, 'viewProductivity') ||
    hasPermission(auth, 'viewCapacity');

  if (!canView) {
    return NextResponse.json(
      { success: false, error: 'Akses ditolak untuk menu Retrieval Time.' },
      { status: 403, headers: NO_CACHE_HEADERS }
    );
  }

  try {
    const [dataset, config] = await Promise.all([
      loadRetrievalDataset(),
      loadRetrievalConfig(),
    ]);
    const syncMeta = await buildRetrievalSyncMeta(dataset, config);

    return NextResponse.json(
      {
        success: true,
        data: dataset,
        config,
        syncMeta,
      },
      { headers: NO_CACHE_HEADERS }
    );
  } catch (err) {
    console.error('[API /api/retrieval-time GET] error:', err);
    return NextResponse.json(
      {
        success: false,
        error:
          process.env.NODE_ENV === 'production'
            ? 'Gagal memuat data Retrieval Time.'
            : String(err instanceof Error ? err.message : err),
      },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}
