// Native TypeScript HTTP client for ShiftApp Supervisor RSC endpoints
// Adapted from verified reverse-api-engineer capture (run 163d59b59d9d)
// Auth: `shift-auth-token` HttpOnly JWT cookie (7-day TTL, no public login API)
// All endpoints return Next.js App Router `text/x-component` payloads when sent with `rsc: 1`.

import type {
  ShiftAppEmployeeOvertime,
  ShiftAppMonthlyTrendPoint,
  ShiftAppProfile,
  ShiftAppScheduleRow,
  ShiftAppTeamMember,
} from '@/types/manpowerOvertime';

export const SHIFTAPP_BASE_URL = 'https://shift-app-alpha.vercel.app';
export const SHIFTAPP_SUPERVISOR_URL = `${SHIFTAPP_BASE_URL}/supervisor`;
const USER_AGENT = 'api-client/1.0';
const REQUEST_DELAY_MS = 250;
const REQUEST_TIMEOUT_MS = 30_000;

export class ShiftAppAuthError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'ShiftAppAuthError';
    this.status = status;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function cleanShiftAppToken(raw: string): string {
  return raw
    .trim()
    .replace(/^shift-auth-token=/i, '')
    .replace(/^["']|["']$/g, '')
    .split(';')[0]
    .trim();
}

export function decodeJwtExpiryIso(token: string | null | undefined): string | null {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
    const json = JSON.parse(Buffer.from(padded, 'base64').toString('utf-8')) as {
      exp?: number;
    };
    if (typeof json.exp === 'number' && Number.isFinite(json.exp)) {
      return new Date(json.exp * 1000).toISOString();
    }
    return null;
  } catch {
    return null;
  }
}

function cleanRscValue(obj: unknown): unknown {
  if (typeof obj === 'string') {
    if (obj.startsWith('$D') && obj.length > 2) return obj.slice(2);
    if (obj === '$undefined') return null;
    return obj;
  }
  if (Array.isArray(obj)) return obj.map(cleanRscValue);
  if (obj && typeof obj === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      out[k] = cleanRscValue(v);
    }
    return out;
  }
  return obj;
}

function parseRscRecords(text: string): Record<string, unknown> {
  const records: Record<string, unknown> = {};
  for (const line of text.split(/\r?\n/)) {
    const colonIdx = line.indexOf(':');
    if (colonIdx <= 0) continue;
    const recId = line.slice(0, colonIdx);
    const rest = line.slice(colonIdx + 1);
    if (!rest || (rest[0] !== '[' && rest[0] !== '{')) continue;
    try {
      records[recId] = cleanRscValue(JSON.parse(rest));
    } catch {
      // Ignore non-JSON RSC flight lines (e.g. module hints)
    }
  }
  return records;
}

function findProps<T extends Record<string, unknown>>(
  obj: unknown,
  requiredKeys: string[]
): T | null {
  if (Array.isArray(obj)) {
    for (const item of obj) {
      const found = findProps<T>(item, requiredKeys);
      if (found) return found;
    }
    return null;
  }
  if (obj && typeof obj === 'object') {
    const rec = obj as Record<string, unknown>;
    if (requiredKeys.every((k) => k in rec)) {
      return rec as T;
    }
    for (const val of Object.values(rec)) {
      const found = findProps<T>(val, requiredKeys);
      if (found) return found;
    }
  }
  return null;
}

/**
 * Parse shift time range like "07:00-18:00", "18:00-07:00", or "07:00 - 18:30" into gross span hours.
 */
export function parseShiftSpanHours(range: string | null | undefined): number | null {
  if (!range) return null;
  const match = String(range).match(/(\d{1,2}):(\d{2})\s*[-–]\s*(\d{1,2}):(\d{2})/);
  if (!match) return null;
  const startMin = parseInt(match[1], 10) * 60 + parseInt(match[2], 10);
  const endMin = parseInt(match[3], 10) * 60 + parseInt(match[4], 10);
  let diffMin = endMin - startMin;
  if (diffMin <= 0) diffMin += 24 * 60;
  return Number((diffMin / 60).toFixed(2));
}

/**
 * Compute regular paid man-hours for a ShiftApp schedule row following Indonesia Labor Law:
 * - Holiday shifts: 0 regular hours (all worked hours are overtime)
 * - Shifts >= 7.5h gross span deduct 1h standard rest break
 * - Regular hours = clamp(netWorked - overtimeHours, 0, 8)
 */
export function computeRegularHours(row: {
  shiftDayType?: string | null;
  shiftTimeRange?: string | null;
  overtimeHours?: number | string | null;
}): number {
  const dayType = String(row.shiftDayType || 'weekday').toLowerCase();
  if (dayType === 'holiday') return 0;
  const ot = Number(row.overtimeHours || 0);
  const span = parseShiftSpanHours(row.shiftTimeRange);
  if (span === null) {
    return dayType === 'weekend' ? 5 : 7;
  }
  const rest = span >= 7.5 ? 1 : 0;
  const netWorked = Math.max(0, span - rest);
  return Math.max(0, Math.min(8, Number((netWorked - ot).toFixed(2))));
}

export function getMonthDateBounds(yearMonth: string): { fromDate: string; toDate: string } {
  const [yStr, mStr] = yearMonth.split('-');
  const y = parseInt(yStr || '', 10) || new Date().getUTCFullYear();
  const m = Math.max(1, Math.min(12, parseInt(mStr || '', 10) || new Date().getUTCMonth() + 1));
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const mm = String(m).padStart(2, '0');
  return {
    fromDate: `${y}-${mm}-01`,
    toDate: `${y}-${mm}-${String(lastDay).padStart(2, '0')}`,
  };
}

export class ShiftAppClient {
  private authToken: string;
  private requestCount = 0;
  private lastRequestTs = 0;

  constructor(authToken: string) {
    const cleaned = cleanShiftAppToken(authToken);
    if (!cleaned) {
      throw new ShiftAppAuthError(
        401,
        'Cookie sesi ShiftApp (shift-auth-token) belum dikonfigurasi.'
      );
    }
    this.authToken = cleaned;
  }

  getRequestCount(): number {
    return this.requestCount;
  }

  private async fetchRsc(
    apiPath: string,
    params?: Record<string, string>
  ): Promise<Record<string, unknown>> {
    const now = Date.now();
    const elapsed = now - this.lastRequestTs;
    if (this.requestCount > 0 && elapsed < REQUEST_DELAY_MS) {
      await sleep(REQUEST_DELAY_MS - elapsed);
    }

    const url = new URL(`${SHIFTAPP_BASE_URL}${apiPath}`);
    if (params) {
      for (const [k, v] of Object.entries(params)) {
        if (v) url.searchParams.set(k, v);
      }
    }

    for (let attempt = 0; attempt < 2; attempt++) {
      this.lastRequestTs = Date.now();
      this.requestCount += 1;

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

      let res: Response;
      try {
        res = await fetch(url.toString(), {
          method: 'GET',
          headers: {
            'User-Agent': USER_AGENT,
            Accept: 'text/x-component, */*',
            rsc: '1',
            Cookie: `shift-auth-token=${this.authToken}`,
          },
          redirect: 'manual',
          cache: 'no-store',
          signal: controller.signal,
        });
      } catch (err: any) {
        clearTimeout(timer);
        if (err?.name === 'AbortError') {
          throw new Error('Koneksi ke ShiftApp timeout (30 detik).');
        }
        throw new Error(`Gagal menghubungi ShiftApp: ${err?.message || 'network error'}`);
      } finally {
        clearTimeout(timer);
      }

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location') || '';
        if (location.includes('/login')) {
          throw new ShiftAppAuthError(
            401,
            'Sesi ShiftApp (shift-auth-token) tidak valid atau telah berakhir. Silakan perbarui cookie di menu Koneksi.'
          );
        }
        throw new Error(`Redirect tidak terduga dari ShiftApp (HTTP ${res.status}).`);
      }

      if (res.status === 401 || res.status === 403) {
        throw new ShiftAppAuthError(
          res.status,
          'Akses ShiftApp ditolak. Pastikan cookie shift-auth-token masih aktif.'
        );
      }

      if (res.status === 429) {
        if (attempt === 0) {
          const retry = res.headers.get('retry-after') || '5';
          const waitSec = /^\d+$/.test(retry) ? Math.min(10, parseInt(retry, 10)) : 5;
          await sleep(waitSec * 1000);
          continue;
        }
        throw new Error('ShiftApp sedang membatasi request (HTTP 429). Coba lagi beberapa saat.');
      }

      if (!res.ok) {
        throw new Error(`ShiftApp mengembalikan status HTTP ${res.status} pada ${apiPath}.`);
      }

      const text = await res.text();
      return parseRscRecords(text);
    }

    throw new Error(`Gagal mengambil data dari ShiftApp pada ${apiPath}.`);
  }

  async getProfile(): Promise<ShiftAppProfile | null> {
    const records = await this.fetchRsc('/supervisor/profile');
    const props = findProps<{ profile?: ShiftAppProfile }>(records, ['profile']);
    return props?.profile || null;
  }

  async getTeam(): Promise<ShiftAppTeamMember[]> {
    const records = await this.fetchRsc('/supervisor/team');
    const props = findProps<{ employees?: ShiftAppTeamMember[] }>(records, ['employees']);
    return Array.isArray(props?.employees) ? props!.employees! : [];
  }

  async getOvertimeSummary(fromDate?: string, toDate?: string): Promise<{
    from: string;
    to: string;
    employees: ShiftAppEmployeeOvertime[];
    monthlyTrend: ShiftAppMonthlyTrendPoint[];
  }> {
    const params: Record<string, string> = {};
    if (fromDate) params.from = fromDate;
    if (toDate) params.to = toDate;

    const records = await this.fetchRsc('/supervisor/monitoring/overtime', params);
    const props = findProps<{
      from?: string;
      to?: string;
      initialData?: ShiftAppEmployeeOvertime[];
      monthlyTrend?: ShiftAppMonthlyTrendPoint[];
    }>(records, ['initialData', 'monthlyTrend', 'from', 'to']);

    if (!props) {
      throw new Error('Format respons ShiftApp overtime tidak sesuai (pastikan sesi masih valid).');
    }

    return {
      from: String(props.from || fromDate || ''),
      to: String(props.to || toDate || ''),
      employees: Array.isArray(props.initialData) ? props.initialData : [],
      monthlyTrend: Array.isArray(props.monthlyTrend)
        ? props.monthlyTrend.map((pt) => ({
            month: pt.month,
            label: pt.label,
            fullLabel: pt.fullLabel,
            weekdayOt: Number(pt.weekdayOt || 0),
            weekendOt: Number(pt.weekendOt || 0),
            holidayOt: Number(pt.holidayOt || 0),
            totalOt: Number(pt.totalOt || 0),
            weekdayConv: Number(pt.weekdayConv || 0),
            weekendConv: Number(pt.weekendConv || 0),
            holidayConv: Number(pt.holidayConv || 0),
            totalConv: Number(pt.totalConv || 0),
            bySection: pt.bySection || {},
          }))
        : [],
    };
  }

  async getAllSchedules(fromDate?: string, toDate?: string): Promise<{
    currentMonth: string;
    holidays: string[];
    items: ShiftAppScheduleRow[];
  }> {
    const params: Record<string, string> = {};
    if (fromDate) params.from = fromDate;
    if (toDate) params.to = toDate;

    const records = await this.fetchRsc('/supervisor/all-schedules', params);
    const props = findProps<{
      currentMonth?: string;
      holidays?: string[];
      items?: Array<Record<string, unknown>>;
    }>(records, ['items', 'currentMonth', 'departmentNames']);

    if (!props) {
      throw new Error('Format respons ShiftApp all-schedules tidak sesuai.');
    }

    const rawItems = Array.isArray(props.items) ? props.items : [];
    const items: ShiftAppScheduleRow[] = rawItems.map((r) => {
      const ot = Number(r.overtimeHours || 0);
      const shiftDayType = String(r.shiftDayType || 'weekday').toLowerCase();
      const shiftTimeRange = r.shiftTimeRange ? String(r.shiftTimeRange) : null;
      return {
        id: String(r.id || ''),
        workDate: String(r.workDate || '').slice(0, 10),
        overtimeHours: Number.isFinite(ot) ? ot : 0,
        regularHours: computeRegularHours({
          shiftDayType,
          shiftTimeRange,
          overtimeHours: Number.isFinite(ot) ? ot : 0,
        }),
        status: String(r.status || 'approved').toLowerCase(),
        employeeId: String(r.employeeId || ''),
        employeeName: String(r.employeeName || ''),
        employeeCode: String(r.employeeCode || ''),
        sectionId: r.sectionId ? String(r.sectionId) : null,
        sectionName: String(r.sectionName || 'Lainnya'),
        shiftCode: r.shiftCode ? String(r.shiftCode) : null,
        shiftName: r.shiftName ? String(r.shiftName) : null,
        shiftTimeRange,
        shiftDayType,
        shiftGroup: String(r.shiftGroup || '1'),
        jobRoleTitle: r.jobRoleTitle ? String(r.jobRoleTitle) : null,
      };
    });

    return {
      currentMonth: String(props.currentMonth || (fromDate ? fromDate.slice(0, 7) : '')),
      holidays: Array.isArray(props.holidays) ? props.holidays.map(String) : [],
      items,
    };
  }
}
