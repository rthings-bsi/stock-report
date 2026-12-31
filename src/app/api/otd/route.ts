import { NextResponse } from 'next/server';
import {
  hasPermission,
  isAuthContext,
  requireAuth,
} from '@/lib/auth-server';
import { buildOtdSyncMeta, loadOtdDataset } from '@/lib/otdStorage';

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
    hasPermission(auth, 'viewProductivity') ||
    hasPermission(auth, 'viewLoo') ||
    hasPermission(auth, 'viewCapacity');

  if (!canView) {
    return NextResponse.json(
      { success: false, error: 'Akses ditolak untuk menu On-Time Delivery.' },
      { status: 403, headers: NO_CACHE_HEADERS }
    );
  }

  try {
    const dataset = await loadOtdDataset();
    const syncMeta = await buildOtdSyncMeta(dataset);

    return NextResponse.json(
      {
        success: true,
        data: dataset,
        syncMeta,
      },
      { headers: NO_CACHE_HEADERS }
    );
  } catch (err) {
    console.error('[API /api/otd GET] error:', err);
    return NextResponse.json(
      {
        success: false,
        error:
          process.env.NODE_ENV === 'production'
            ? 'Gagal memuat data On-Time Delivery.'
            : String(err instanceof Error ? err.message : err),
      },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}
