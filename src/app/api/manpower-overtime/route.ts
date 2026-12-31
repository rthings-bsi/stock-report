import { NextResponse } from 'next/server';
import { hasPermission, isAuthContext, requireAuth } from '@/lib/auth-server';
import {
  buildManpowerOtSyncMeta,
  loadActualOvertimeStore,
  loadAutoOutboundTonnageByMonth,
  loadManpowerOtConfig,
  loadManpowerOtDataset,
} from '@/lib/manpowerOvertimeStorage';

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
    hasPermission(auth, 'viewCapacity');

  if (!canView) {
    return NextResponse.json(
      { success: false, error: 'Akses ditolak untuk menu Manpower & Overtime.' },
      { status: 403, headers: NO_CACHE_HEADERS }
    );
  }

  try {
    const [dataset, config, autoOutboundByMonth, actualsByMonth] = await Promise.all([
      loadManpowerOtDataset(),
      loadManpowerOtConfig(),
      loadAutoOutboundTonnageByMonth(),
      loadActualOvertimeStore(),
    ]);
    const syncMeta = await buildManpowerOtSyncMeta(dataset);

    return NextResponse.json(
      {
        success: true,
        data: dataset,
        config,
        autoOutboundByMonth,
        actualsByMonth,
        syncMeta,
      },
      { headers: NO_CACHE_HEADERS }
    );
  } catch (err) {
    console.error('[API /api/manpower-overtime GET] error:', err);
    return NextResponse.json(
      {
        success: false,
        error:
          process.env.NODE_ENV === 'production'
            ? 'Gagal memuat data Manpower & Overtime.'
            : String(err instanceof Error ? err.message : err),
      },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}
