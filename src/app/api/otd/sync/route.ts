import { NextResponse } from 'next/server';
import {
  hasPermission,
  isAuthContext,
  rejectCrossOrigin,
  requireAuth,
} from '@/lib/auth-server';
import {
  SMARTSMS_LOADING_PAGE_URL,
  SmartSmsAuthError,
  SmartSmsClient,
  loginSmartSmsWithCredentials,
  sendSmartSmsWaOtp,
  verifySmartSmsMfa,
} from '@/lib/smartSmsClient';
import {
  buildOtdSyncMeta,
  loadOtdDataset,
  resolveSmartSmsCredentials,
  saveOtdDataset,
  saveSmartSmsAuthConfig,
} from '@/lib/otdStorage';
import type { OtdSyncDataset } from '@/types/otd';

export const dynamic = 'force-dynamic';
export const revalidate = 0;
export const maxDuration = 60;

const NO_CACHE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
};

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

interface SyncRequestBody {
  action?:
    | 'sync'
    | 'test_connection'
    | 'save_config'
    | 'clear_cookie'
    | 'login_smartsms'
    | 'verify_mfa'
    | 'send_wa_otp';
  plantId?: string | number;
  dateFrom?: string | null;
  dateTo?: string | null;
  fgType?: 'ALL' | 'ST' | 'LT' | 'MIX';
  sessionCookie?: string;
  saveCookie?: boolean;
  username?: string;
  password?: string;
  tempToken?: string;
  mfaMethod?: string;
  mfaCode?: string;
}

export async function POST(request: Request) {
  const originError = rejectCrossOrigin(request);
  if (originError) return originError;

  const auth = await requireAuth(request);
  if (!isAuthContext(auth)) return auth;

  const canSync =
    auth.user.role === 'admin' ||
    hasPermission(auth, 'canUploadProductivity') ||
    hasPermission(auth, 'canUploadLoo') ||
    hasPermission(auth, 'canSaveSnapshot');

  if (!canSync) {
    return NextResponse.json(
      { success: false, error: 'Anda tidak memiliki izin untuk sinkronisasi Smart SMS.' },
      { status: 403, headers: NO_CACHE_HEADERS }
    );
  }

  let body: SyncRequestBody = {};
  try {
    body = (await request.json()) as SyncRequestBody;
  } catch {
    body = {};
  }

  const action = body.action || 'sync';
  const actor = auth.user.name || auth.user.username || 'admin';

  try {
    // Action: clear stored session cookie from server DB
    if (action === 'clear_cookie') {
      await saveSmartSmsAuthConfig({
        sessionCookie: null,
        updatedBy: actor,
      });
      const existing = await loadOtdDataset();
      const syncMeta = await buildOtdSyncMeta(existing);
      return NextResponse.json(
        {
          success: true,
          message: 'Cookie sesi Smart SMS yang tersimpan di server telah dihapus.',
          syncMeta,
        },
        { headers: NO_CACHE_HEADERS }
      );
    }

    // Action: direct Smart SMS login with username & password (password never stored)
    if (action === 'login_smartsms') {
      const username = typeof body.username === 'string' ? body.username.trim() : '';
      const password = typeof body.password === 'string' ? body.password : '';
      if (!username || !password) {
        return NextResponse.json(
          { success: false, error: 'Masukkan username dan password Smart SMS Anda.' },
          { status: 400, headers: NO_CACHE_HEADERS }
        );
      }

      const plantId = String(body.plantId || '5').trim() || '5';
      const loginRes = await loginSmartSmsWithCredentials(username, password);
      if (loginRes.mfaRequired && loginRes.mfa) {
        return NextResponse.json(
          {
            success: true,
            mfaRequired: true,
            mfa: loginRes.mfa,
            message: 'Masukkan kode verifikasi MFA Smart SMS untuk menyelesaikan login.',
          },
          { headers: NO_CACHE_HEADERS }
        );
      }

      if (loginRes.sessionCookie) {
        await saveSmartSmsAuthConfig({
          sessionCookie: loginRes.sessionCookie,
          plantId,
          updatedBy: actor,
        });
      }
      const existing = await loadOtdDataset();
      const syncMeta = await buildOtdSyncMeta(existing);
      const accountName =
        loginRes.user?.fullName || loginRes.user?.name || loginRes.user?.username || username;
      return NextResponse.json(
        {
          success: true,
          mfaRequired: false,
          accountName,
          message: `Berhasil login Smart SMS (${accountName}). Sesi tersimpan di server.`,
          syncMeta,
        },
        { headers: NO_CACHE_HEADERS }
      );
    }

    // Action: resend WhatsApp OTP for MFA
    if (action === 'send_wa_otp') {
      const tempToken = typeof body.tempToken === 'string' ? body.tempToken.trim() : '';
      if (!tempToken) {
        return NextResponse.json(
          { success: false, error: 'Token sesi MFA tidak ditemukan. Silakan login ulang.' },
          { status: 400, headers: NO_CACHE_HEADERS }
        );
      }
      const otpInfo = await sendSmartSmsWaOtp(tempToken);
      return NextResponse.json(
        {
          success: true,
          cooldownSeconds: otpInfo.cooldownSeconds ?? 60,
          message: 'Kode OTP WhatsApp berhasil dikirim ulang.',
        },
        { headers: NO_CACHE_HEADERS }
      );
    }

    // Action: verify Smart SMS MFA code and store resulting session cookie
    if (action === 'verify_mfa') {
      const tempToken = typeof body.tempToken === 'string' ? body.tempToken.trim() : '';
      const mfaMethod = typeof body.mfaMethod === 'string' ? body.mfaMethod.trim() : 'TOTP_AUTHENTICATOR';
      const mfaCode = typeof body.mfaCode === 'string' ? body.mfaCode.trim() : '';
      const plantId = String(body.plantId || '5').trim() || '5';

      if (!tempToken || !mfaCode) {
        return NextResponse.json(
          { success: false, error: 'Masukkan kode OTP / Authenticator terlebih dahulu.' },
          { status: 400, headers: NO_CACHE_HEADERS }
        );
      }

      const verified = await verifySmartSmsMfa({
        tempToken,
        method: mfaMethod,
        code: mfaCode,
      });
      await saveSmartSmsAuthConfig({
        sessionCookie: verified.sessionCookie,
        plantId,
        updatedBy: actor,
      });
      const existing = await loadOtdDataset();
      const syncMeta = await buildOtdSyncMeta(existing);
      const accountName =
        verified.user?.fullName || verified.user?.name || verified.user?.username || 'Terautentikasi';
      return NextResponse.json(
        {
          success: true,
          accountName,
          message: `Verifikasi MFA berhasil (${accountName}). Sesi Smart SMS tersimpan di server.`,
          syncMeta,
        },
        { headers: NO_CACHE_HEADERS }
      );
    }

    const resolved = await resolveSmartSmsCredentials();
    const effectivePlantId = String(body.plantId || resolved.plantId || '5').trim() || '5';
    const rawSuppliedCookie = typeof body.sessionCookie === 'string' ? body.sessionCookie.trim() : '';
    const cleanedSuppliedCookie = rawSuppliedCookie
      .replace(/^smart_sms_session=/i, '')
      .replace(/^["']|["']$/g, '')
      .split(';')[0]
      .trim();

    // Guard against browser password autofill accidentally sending a short non-JWT password as a cookie
    if (cleanedSuppliedCookie && cleanedSuppliedCookie.length < 40 && !cleanedSuppliedCookie.includes('.')) {
      return NextResponse.json(
        {
          success: false,
          code: 'INVALID_COOKIE_FORMAT',
          error:
            'Nilai pada kolom Cookie bukan token JWT smart_sms_session (kemungkinan terisi autofill browser). Kosongkan kolom Cookie jika sesi sudah aktif, atau gunakan tab Login Smart SMS.',
        },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const suppliedCookie = cleanedSuppliedCookie;
    const effectiveCookie = suppliedCookie || resolved.sessionCookie;

    // Action: save_config only (without running full sync)
    if (action === 'save_config') {
      if (!suppliedCookie && !body.plantId) {
        return NextResponse.json(
          { success: false, error: 'Masukkan cookie sesi atau Plant ID terlebih dahulu.' },
          { status: 400, headers: NO_CACHE_HEADERS }
        );
      }

      let verifiedAccount: string | null = null;
      if (effectiveCookie) {
        const testClient = new SmartSmsClient(effectiveCookie, effectivePlantId);
        const me = await testClient.getAuthMe();
        verifiedAccount = me?.fullName || me?.name || me?.username || null;
        const cookieToStore = testClient.getRefreshedCookie() || suppliedCookie || undefined;
        await saveSmartSmsAuthConfig({
          sessionCookie: cookieToStore,
          plantId: effectivePlantId,
          updatedBy: actor,
        });
      } else {
        await saveSmartSmsAuthConfig({
          plantId: effectivePlantId,
          updatedBy: actor,
        });
      }

      const existing = await loadOtdDataset();
      const syncMeta = await buildOtdSyncMeta(existing);
      return NextResponse.json(
        {
          success: true,
          message: verifiedAccount
            ? `Koneksi Smart SMS tersimpan dan terverifikasi (${verifiedAccount}).`
            : 'Konfigurasi Smart SMS berhasil disimpan.',
          accountName: verifiedAccount,
          syncMeta,
        },
        { headers: NO_CACHE_HEADERS }
      );
    }

    if (!effectiveCookie) {
      return NextResponse.json(
        {
          success: false,
          code: 'SMARTSMS_NOT_CONFIGURED',
          error:
            'Cookie sesi Smart SMS belum dikonfigurasi. Klik ikon Koneksi untuk memasukkan cookie smart_sms_session.',
        },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    // Action: test_connection
    if (action === 'test_connection') {
      const client = new SmartSmsClient(effectiveCookie, effectivePlantId);
      const me = await client.getAuthMe();
      const refreshed = client.getRefreshedCookie();
      if (refreshed || (suppliedCookie && body.saveCookie !== false)) {
        await saveSmartSmsAuthConfig({
          sessionCookie: refreshed || suppliedCookie || effectiveCookie,
          plantId: effectivePlantId,
          updatedBy: actor,
        });
      }
      const existing = await loadOtdDataset();
      const syncMeta = await buildOtdSyncMeta(existing);
      const accountName = me?.fullName || me?.name || me?.username || 'Terautentikasi';
      return NextResponse.json(
        {
          success: true,
          message: `Koneksi Smart SMS aktif (${accountName}).`,
          accountName,
          syncMeta,
        },
        { headers: NO_CACHE_HEADERS }
      );
    }

    // Action: sync full loading report from Smart SMS
    const dateFrom =
      body.dateFrom && ISO_DATE_RE.test(body.dateFrom) ? body.dateFrom : null;
    const dateTo =
      body.dateTo && ISO_DATE_RE.test(body.dateTo) ? body.dateTo : null;
    const fgType =
      body.fgType && ['ALL', 'ST', 'LT', 'MIX'].includes(body.fgType)
        ? body.fgType
        : 'ALL';

    const client = new SmartSmsClient(effectiveCookie, effectivePlantId);
    const result = await client.fetchAllLoadingRows({
      plantId: effectivePlantId,
      dateFrom,
      dateTo,
      fgType,
    });

    // Persist refreshed sliding cookie or newly supplied cookie automatically
    const cookieToPersist =
      result.refreshedCookie ||
      (suppliedCookie && body.saveCookie !== false ? suppliedCookie : null);
    if (cookieToPersist) {
      await saveSmartSmsAuthConfig({
        sessionCookie: cookieToPersist,
        plantId: effectivePlantId,
        updatedBy: actor,
      });
    }

    const firstPlant = result.rows.find((r) => r.plant)?.plant;
    const plantName =
      firstPlant?.plantName ||
      result.authUser?.plantName ||
      `Plant ${effectivePlantId} - Karawang (SKF)`;
    const accountName =
      result.authUser?.fullName ||
      result.authUser?.name ||
      result.authUser?.username ||
      null;

    const dataset: OtdSyncDataset = {
      sourceUrl: SMARTSMS_LOADING_PAGE_URL,
      syncedAt: new Date().toISOString(),
      syncedBy: actor,
      plantId: effectivePlantId,
      plantName,
      accountName,
      dateFrom,
      dateTo,
      totalRequests: result.requestCount,
      expectedTotalRows: result.expectedTotal,
      fetchedRows: result.rows.length,
      kpi: result.initial.kpi,
      fgTypeCounts: result.initial.fgTypeCounts,
      fgTypePerformance: result.initial.fgTypePerformance || [],
      dockPerformance: result.initial.dockPerformance || [],
      vehicleTypePerformance: result.initial.vehicleTypePerformance || [],
      timeTrends: result.initial.timeTrends || { daily: [], weekly: [], monthly: [] },
      delayPareto: result.initial.delayPareto || [],
      rows: result.rows,
    };

    await saveOtdDataset(dataset);
    const syncMeta = await buildOtdSyncMeta(dataset);

    return NextResponse.json(
      {
        success: true,
        message: `Berhasil sinkronisasi ${dataset.fetchedRows} shipment dari Smart SMS (${dataset.totalRequests} request).`,
        data: dataset,
        syncMeta,
      },
      { headers: NO_CACHE_HEADERS }
    );
  } catch (err) {
    if (err instanceof SmartSmsAuthError) {
      return NextResponse.json(
        {
          success: false,
          code: err.status === 401 ? 'SMARTSMS_AUTH_EXPIRED' : 'SMARTSMS_FORBIDDEN',
          error: err.message,
        },
        { status: err.status, headers: NO_CACHE_HEADERS }
      );
    }

    console.error('[API /api/otd/sync POST] error:', err);
    return NextResponse.json(
      {
        success: false,
        error:
          process.env.NODE_ENV === 'production'
            ? 'Gagal melakukan sinkronisasi data dari Smart SMS. Silakan coba lagi.'
            : String(err instanceof Error ? err.message : err),
      },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}
