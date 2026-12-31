import { NextResponse } from 'next/server';
import {
  hasPermission,
  isAuthContext,
  rejectCrossOrigin,
  requireAuth,
} from '@/lib/auth-server';
import {
  SHIFTAPP_SUPERVISOR_URL,
  ShiftAppAuthError,
  ShiftAppClient,
  cleanShiftAppToken,
  getMonthDateBounds,
} from '@/lib/shiftAppClient';
import {
  buildManpowerOtSyncMeta,
  deleteMonthlyActualOvertime,
  loadAutoOutboundTonnageByMonth,
  loadManpowerOtConfig,
  loadManpowerOtDataset,
  resolveShiftAppCredentials,
  saveManpowerOtConfig,
  saveManpowerOtDataset,
  saveMonthlyActualOvertime,
  saveShiftAppAuthToken,
} from '@/lib/manpowerOvertimeStorage';
import type {
  ActualOvertimeRow,
  ManpowerOvertimeConfig,
  ManpowerOvertimeDataset,
  MonthlyActualOvertime,
} from '@/types/manpowerOvertime';

export const dynamic = 'force-dynamic';
export const revalidate = 0;
export const maxDuration = 60;

const NO_CACHE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
};

const YEAR_MONTH_RE = /^\d{4}-\d{2}$/;

interface SyncBody {
  action?:
    | 'sync'
    | 'test_connection'
    | 'save_config'
    | 'clear_cookie'
    | 'save_actuals'
    | 'delete_actuals';
  month?: string; // YYYY-MM
  authToken?: string;
  saveToken?: boolean;
  config?: Partial<ManpowerOvertimeConfig>;
  actuals?: {
    month?: string;
    fileName?: string;
    sheetName?: string;
    rows?: ActualOvertimeRow[];
  };
}

function getCurrentWibYearMonth(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    timeZone: 'Asia/Jakarta',
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === 'year')?.value || String(new Date().getFullYear());
  const m = parts.find((p) => p.type === 'month')?.value || String(new Date().getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

export async function POST(request: Request) {
  const originError = rejectCrossOrigin(request);
  if (originError) return originError;

  const auth = await requireAuth(request);
  if (!isAuthContext(auth)) return auth;

  const canSync =
    auth.user.role === 'admin' ||
    hasPermission(auth, 'canUploadProductivity') ||
    hasPermission(auth, 'canSaveSnapshot');

  if (!canSync) {
    return NextResponse.json(
      { success: false, error: 'Anda tidak memiliki izin untuk sinkronisasi atau mengubah parameter Manpower & Overtime.' },
      { status: 403, headers: NO_CACHE_HEADERS }
    );
  }

  let body: SyncBody = {};
  try {
    body = (await request.json()) as SyncBody;
  } catch {
    body = {};
  }

  const action = body.action || 'sync';
  const actor = auth.user.name || auth.user.username || 'admin';

  try {
    // 1. Clear stored cookie
    if (action === 'clear_cookie') {
      await saveShiftAppAuthToken(null, actor);
      const existing = await loadManpowerOtDataset();
      const syncMeta = await buildManpowerOtSyncMeta(existing);
      return NextResponse.json(
        {
          success: true,
          message: 'Cookie sesi ShiftApp yang tersimpan di server telah dihapus.',
          syncMeta,
        },
        { headers: NO_CACHE_HEADERS }
      );
    }

    // 2. Save formula/auto-sync configuration
    if (action === 'save_config') {
      const current = await loadManpowerOtConfig();
      const incoming = body.config || {};
      const merged: ManpowerOvertimeConfig = {
        autoSyncEnabled:
          typeof incoming.autoSyncEnabled === 'boolean'
            ? incoming.autoSyncEnabled
            : current.autoSyncEnabled,
        autoSyncIntervalMinutes:
          typeof incoming.autoSyncIntervalMinutes === 'number' && incoming.autoSyncIntervalMinutes >= 5
            ? Math.min(240, Math.round(incoming.autoSyncIntervalMinutes))
            : current.autoSyncIntervalMinutes,
        defaultRequiredManpower:
          incoming.defaultRequiredManpower === null
            ? null
            : typeof incoming.defaultRequiredManpower === 'number' && incoming.defaultRequiredManpower >= 0
            ? incoming.defaultRequiredManpower
            : current.defaultRequiredManpower,
        defaultRequiredBySection:
          incoming.defaultRequiredBySection && typeof incoming.defaultRequiredBySection === 'object'
            ? incoming.defaultRequiredBySection
            : current.defaultRequiredBySection,
        defaultHourlyOtRateRp:
          incoming.defaultHourlyOtRateRp === null
            ? null
            : typeof incoming.defaultHourlyOtRateRp === 'number' && incoming.defaultHourlyOtRateRp >= 0
            ? incoming.defaultHourlyOtRateRp
            : current.defaultHourlyOtRateRp,
        monthlyParams: {
          ...current.monthlyParams,
          ...(incoming.monthlyParams || {}),
        },
      };
      const saved = await saveManpowerOtConfig(merged);
      return NextResponse.json(
        {
          success: true,
          message: 'Parameter perhitungan & auto-sync berhasil disimpan.',
          config: saved,
        },
        { headers: NO_CACHE_HEADERS }
      );
    }

    // 2b. Save uploaded monthly actual overtime Excel rows
    if (action === 'save_actuals') {
      const targetMonth = String(body.actuals?.month || body.month || '').trim();
      if (!YEAR_MONTH_RE.test(targetMonth)) {
        return NextResponse.json(
          { success: false, error: 'Format bulan harus YYYY-MM (contoh: 2026-09).' },
          { status: 400, headers: NO_CACHE_HEADERS }
        );
      }
      const rawRows = Array.isArray(body.actuals?.rows) ? body.actuals!.rows : [];
      if (rawRows.length === 0) {
        return NextResponse.json(
          { success: false, error: 'Tidak ada baris data OT aktual yang valid untuk disimpan.' },
          { status: 400, headers: NO_CACHE_HEADERS }
        );
      }
      if (rawRows.length > 5000) {
        return NextResponse.json(
          { success: false, error: 'Jumlah baris melebihi batas maksimum (5.000 baris per bulan).' },
          { status: 400, headers: NO_CACHE_HEADERS }
        );
      }

      const cleanedRows: ActualOvertimeRow[] = rawRows
        .map((r) => {
          const code = String(r.employeeCode || '').trim().toUpperCase();
          const name = String(r.employeeName || '').trim();
          const ot = Number(r.actualOtHours);
          const conv =
            r.convertedOtHours !== null && r.convertedOtHours !== undefined
              ? Number(r.convertedOtHours)
              : null;
          const cost =
            r.actualOtCostRp !== null && r.actualOtCostRp !== undefined
              ? Number(r.actualOtCostRp)
              : null;
          return {
            employeeCode: code,
            employeeName: name,
            location: String(r.location || '').trim(),
            department: String(r.department || '').trim(),
            employmentStatus: String(r.employmentStatus || '').trim(),
            costCenter: String(r.costCenter || '').trim(),
            workCenter: String(r.workCenter || '').trim(),
            directIndirect: String(r.directIndirect || '').trim(),
            actualOtHours: Number.isFinite(ot) && ot >= 0 ? Number(ot.toFixed(2)) : 0,
            convertedOtHours:
              conv !== null && Number.isFinite(conv) && conv >= 0 ? Number(conv.toFixed(2)) : null,
            actualOtCostRp:
              cost !== null && Number.isFinite(cost) && cost >= 0 ? Math.round(cost) : null,
          };
        })
        .filter((r) => r.employeeCode || r.employeeName);

      if (cleanedRows.length === 0) {
        return NextResponse.json(
          { success: false, error: 'Semua baris kosong (tidak memiliki No.Karyawan atau Nama).' },
          { status: 400, headers: NO_CACHE_HEADERS }
        );
      }

      const totalOtHours = Number(
        cleanedRows.reduce((s, r) => s + r.actualOtHours, 0).toFixed(2)
      );
      const hasConv = cleanedRows.some((r) => r.convertedOtHours !== null);
      const totalConvertedHours = hasConv
        ? Number(cleanedRows.reduce((s, r) => s + (r.convertedOtHours || 0), 0).toFixed(2))
        : null;
      const hasCost = cleanedRows.some((r) => r.actualOtCostRp !== null);
      const totalCostRp = hasCost
        ? Math.round(cleanedRows.reduce((s, r) => s + (r.actualOtCostRp || 0), 0))
        : null;

      const entry: MonthlyActualOvertime = {
        month: targetMonth,
        fileName: String(body.actuals?.fileName || `Data_Overtime_${targetMonth}.xlsx`).slice(0, 120),
        sheetName: String(body.actuals?.sheetName || 'Data Overtime Warehouse').slice(0, 80),
        uploadedAt: new Date().toISOString(),
        uploadedBy: actor,
        totalOtHours,
        totalConvertedHours,
        totalCostRp,
        rowCount: cleanedRows.length,
        isDummy: false,
        rows: cleanedRows,
      };

      const actualsByMonth = await saveMonthlyActualOvertime(entry);
      return NextResponse.json(
        {
          success: true,
          message: `Berhasil menyimpan ${cleanedRows.length} data OT aktual bulan ${targetMonth} (${totalOtHours} jam).`,
          actualsByMonth,
        },
        { headers: NO_CACHE_HEADERS }
      );
    }

    // 2c. Delete uploaded monthly actual overtime data
    if (action === 'delete_actuals') {
      const targetMonth = String(body.month || '').trim();
      if (!YEAR_MONTH_RE.test(targetMonth)) {
        return NextResponse.json(
          { success: false, error: 'Format bulan tidak valid.' },
          { status: 400, headers: NO_CACHE_HEADERS }
        );
      }
      const actualsByMonth = await deleteMonthlyActualOvertime(targetMonth);
      return NextResponse.json(
        {
          success: true,
          message: `Data OT aktual bulan ${targetMonth} telah dihapus.`,
          actualsByMonth,
        },
        { headers: NO_CACHE_HEADERS }
      );
    }

    const resolved = await resolveShiftAppCredentials();
    const rawSupplied = typeof body.authToken === 'string' ? cleanShiftAppToken(body.authToken) : '';

    // Reject browser autofill short strings that are obviously not JWT tokens
    if (rawSupplied && rawSupplied.length < 40 && !rawSupplied.includes('.')) {
      return NextResponse.json(
        {
          success: false,
          code: 'INVALID_COOKIE_FORMAT',
          error:
            'Nilai pada kolom Cookie bukan token JWT shift-auth-token. Tempel token lengkap dari DevTools → Application → Cookies.',
        },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const effectiveToken = rawSupplied || resolved.authToken;
    if (!effectiveToken) {
      return NextResponse.json(
        {
          success: false,
          code: 'SHIFTAPP_NOT_CONFIGURED',
          error:
            'Cookie sesi ShiftApp (shift-auth-token) belum dikonfigurasi. Klik tombol Koneksi untuk memasukkan cookie.',
        },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    // 3. Test connection
    if (action === 'test_connection') {
      const client = new ShiftAppClient(effectiveToken);
      const profile = await client.getProfile();
      if (rawSupplied && body.saveToken !== false) {
        await saveShiftAppAuthToken(rawSupplied, actor);
      }
      const existing = await loadManpowerOtDataset();
      const syncMeta = await buildManpowerOtSyncMeta(existing);
      const accName = profile?.name || profile?.username || 'Terautentikasi';
      return NextResponse.json(
        {
          success: true,
          message: `Koneksi ShiftApp aktif (${accName}${profile?.role ? ` • ${profile.role}` : ''}).`,
          accountName: accName,
          syncMeta,
        },
        { headers: NO_CACHE_HEADERS }
      );
    }

    // 4. Full sync from ShiftApp
    const targetMonth =
      body.month && YEAR_MONTH_RE.test(body.month) ? body.month : getCurrentWibYearMonth();
    const { fromDate, toDate } = getMonthDateBounds(targetMonth);

    const client = new ShiftAppClient(effectiveToken);

    // Run independent read requests in parallel-friendly batches (slight stagger respected inside client)
    const profile = await client.getProfile();
    const [team, overtime, schedules] = await Promise.all([
      client.getTeam(),
      client.getOvertimeSummary(fromDate, toDate),
      client.getAllSchedules(fromDate, toDate),
    ]);

    if (rawSupplied && body.saveToken !== false) {
      await saveShiftAppAuthToken(rawSupplied, actor);
    }

    const activeEmpIds = new Set<string>();
    let approvedShifts = 0;
    let pendingShifts = 0;
    let draftShifts = 0;
    let regularHours = 0;
    let overtimeHoursFromSched = 0;
    const sectionSet = new Set<string>();

    for (const row of schedules.items) {
      if (row.employeeId) activeEmpIds.add(row.employeeId);
      if (row.sectionName) sectionSet.add(row.sectionName);
      if (row.status === 'approved') approvedShifts += 1;
      else if (row.status === 'pending') pendingShifts += 1;
      else if (row.status === 'draft') draftShifts += 1;
      regularHours += row.regularHours;
      overtimeHoursFromSched += row.overtimeHours;
    }

    let overtimeHours = 0;
    let convertedOvertimeHours = 0;
    let weekdayOt = 0;
    let weekendOt = 0;
    let holidayOt = 0;
    for (const emp of overtime.employees) {
      if (emp.employeeId) activeEmpIds.add(emp.employeeId);
      if (emp.sectionName) sectionSet.add(emp.sectionName);
      overtimeHours += Number(emp.totalOvertime || 0);
      convertedOvertimeHours += Number(emp.totalConvertedOvertime || 0);
      weekdayOt += Number(emp.breakdown?.weekday?.overtime || 0);
      weekendOt += Number(emp.breakdown?.weekend?.overtime || 0);
      holidayOt += Number(emp.breakdown?.holiday?.overtime || 0);
    }

    const effectiveOt = overtimeHours > 0 ? overtimeHours : overtimeHoursFromSched;
    const totalMh = regularHours + effectiveOt;
    const overtimeRatioPct = totalMh > 0 ? Number(((effectiveOt / totalMh) * 100).toFixed(2)) : 0;

    const dataset: ManpowerOvertimeDataset = {
      sourceUrl: SHIFTAPP_SUPERVISOR_URL,
      syncedAt: new Date().toISOString(),
      syncedBy: actor,
      accountName: profile?.name || profile?.username || null,
      accountRole: profile?.role || null,
      month: targetMonth,
      fromDate,
      toDate,
      totalRequests: client.getRequestCount(),
      profile,
      teamCount: team.length,
      overtimeEmployees: overtime.employees,
      monthlyTrend: overtime.monthlyTrend,
      schedules: schedules.items,
      holidays: schedules.holidays,
      sections: Array.from(sectionSet).sort((a, b) => a.localeCompare(b)),
      totals: {
        activeEmployees: activeEmpIds.size,
        scheduledShifts: schedules.items.length,
        approvedShifts,
        pendingShifts,
        draftShifts,
        regularHours: Number(regularHours.toFixed(1)),
        overtimeHours: Number(effectiveOt.toFixed(1)),
        convertedOvertimeHours: Number(convertedOvertimeHours.toFixed(1)),
        weekdayOt: Number(weekdayOt.toFixed(1)),
        weekendOt: Number(weekendOt.toFixed(1)),
        holidayOt: Number(holidayOt.toFixed(1)),
        overtimeRatioPct,
      },
    };

    await saveManpowerOtDataset(dataset);
    const [syncMeta, config, autoOutboundByMonth] = await Promise.all([
      buildManpowerOtSyncMeta(dataset),
      loadManpowerOtConfig(),
      loadAutoOutboundTonnageByMonth(),
    ]);

    return NextResponse.json(
      {
        success: true,
        message: `Berhasil sinkronisasi ${dataset.totals.activeEmployees} karyawan & ${dataset.schedules.length} jadwal (${targetMonth}) dari ShiftApp.`,
        data: dataset,
        config,
        autoOutboundByMonth,
        syncMeta,
      },
      { headers: NO_CACHE_HEADERS }
    );
  } catch (err) {
    if (err instanceof ShiftAppAuthError) {
      return NextResponse.json(
        {
          success: false,
          code: err.status === 401 ? 'SHIFTAPP_AUTH_EXPIRED' : 'SHIFTAPP_FORBIDDEN',
          error: err.message,
        },
        { status: err.status, headers: NO_CACHE_HEADERS }
      );
    }

    console.error('[API /api/manpower-overtime/sync POST] error:', err);
    return NextResponse.json(
      {
        success: false,
        error:
          process.env.NODE_ENV === 'production'
            ? 'Gagal melakukan sinkronisasi data dari ShiftApp.'
            : String(err instanceof Error ? err.message : err),
      },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}
