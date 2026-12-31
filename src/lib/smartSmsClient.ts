// Native TypeScript HTTP client for Smart SMS Loading Report API
// Adapted from verified reverse-api-engineer capture (run 1a8a30d54e7c)
// Endpoints wrapped:
//   - GET https://smart-sms.spindo.com/api/auth/me (session validation & sliding cookie refresh)
//   - GET https://smart-sms.spindo.com/api/reports/loading (KPI, breakdowns & rows with 500-row cap partitioning)

import type {
  SmartSmsLoadingReportPayload,
  SmartSmsLoadingRow,
} from '@/types/otd';

export const SMARTSMS_BASE_URL = 'https://smart-sms.spindo.com';
export const SMARTSMS_LOADING_PAGE_URL = `${SMARTSMS_BASE_URL}/reports/loading`;
const USER_AGENT = 'api-client/1.0';
const PAGE_SIZE_CAP = 500;
const REQUEST_DELAY_MS = 200;
const MAX_REQUESTS = 60;
const REQUEST_TIMEOUT_MS = 30_000;

export class SmartSmsAuthError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'SmartSmsAuthError';
    this.status = status;
  }
}

export interface SmartSmsAuthUser {
  id?: number;
  name?: string;
  fullName?: string;
  username?: string;
  email?: string;
  role?: string;
  plantId?: number | null;
  plantName?: string | null;
}

export interface SmartSmsSyncOptions {
  plantId?: string | number;
  dateFrom?: string | null;
  dateTo?: string | null;
  fgType?: 'ALL' | 'ST' | 'LT' | 'MIX' | null;
}

export interface SmartSmsFetchAllResult {
  rows: SmartSmsLoadingRow[];
  initial: SmartSmsLoadingReportPayload;
  expectedTotal: number;
  requestCount: number;
  refreshedCookie: string | null;
  authUser: SmartSmsAuthUser | null;
}

export interface SmartSmsMfaChallenge {
  tempToken: string;
  mfaMethod: string;
  username?: string;
  fullName?: string;
  hasTotp?: boolean;
  hasWhatsApp?: boolean;
  maskedPhone?: string | null;
}

export interface SmartSmsLoginResult {
  mfaRequired: boolean;
  sessionCookie?: string;
  user?: SmartSmsAuthUser | null;
  mfa?: SmartSmsMfaChallenge;
}

export async function loginSmartSmsWithCredentials(
  username: string,
  password: string
): Promise<SmartSmsLoginResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(`${SMARTSMS_BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, */*',
        'User-Agent': USER_AGENT,
      },
      body: JSON.stringify({ username: username.trim(), password }),
      cache: 'no-store',
      signal: controller.signal,
    });

    const payload = (await res.json().catch(() => ({}))) as {
      success?: boolean;
      message?: string;
      data?: any;
    };

    if (!res.ok || payload.success === false) {
      throw new SmartSmsAuthError(
        res.status || 401,
        payload.message || 'Login Smart SMS gagal. Periksa username & password Anda.'
      );
    }

    const data = payload.data || {};
    if (data.mfaRequired && data.tempToken) {
      return {
        mfaRequired: true,
        mfa: {
          tempToken: String(data.tempToken),
          mfaMethod: String(data.mfaMethod || 'TOTP_AUTHENTICATOR'),
          username: data.username,
          fullName: data.fullName,
          hasTotp: Boolean(data.hasTotp),
          hasWhatsApp: Boolean(data.hasWhatsApp),
          maskedPhone: data.maskedPhone ?? null,
        },
      };
    }

    const cookie = extractSmartSmsCookieFromHeaders(res.headers);
    if (!cookie) {
      throw new SmartSmsAuthError(
        401,
        'Login berhasil tetapi server Smart SMS tidak mengembalikan cookie sesi.'
      );
    }

    return {
      mfaRequired: false,
      sessionCookie: cookie,
      user: data.user || data || null,
    };
  } catch (err: any) {
    if (err instanceof SmartSmsAuthError) throw err;
    if (err?.name === 'AbortError') {
      throw new Error('Koneksi login ke Smart SMS timeout (30 detik).');
    }
    throw new Error(`Gagal menghubungi server login Smart SMS: ${err?.message || 'network error'}`);
  } finally {
    clearTimeout(timer);
  }
}

export async function sendSmartSmsWaOtp(tempToken: string): Promise<{ cooldownSeconds?: number }> {
  const res = await fetch(`${SMARTSMS_BASE_URL}/api/auth/mfa/send-wa-otp`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, */*',
      'User-Agent': USER_AGENT,
    },
    body: JSON.stringify({ tempToken }),
    cache: 'no-store',
  });
  const payload = (await res.json().catch(() => ({}))) as {
    success?: boolean;
    message?: string;
    data?: { cooldownSeconds?: number };
  };
  if (!res.ok || payload.success === false) {
    throw new SmartSmsAuthError(
      res.status || 400,
      payload.message || 'Gagal mengirim OTP WhatsApp Smart SMS.'
    );
  }
  return payload.data || {};
}

export async function verifySmartSmsMfa(params: {
  tempToken: string;
  method: string;
  code: string;
}): Promise<{ sessionCookie: string; user?: SmartSmsAuthUser | null }> {
  const res = await fetch(`${SMARTSMS_BASE_URL}/api/auth/mfa/verify`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, */*',
      'User-Agent': USER_AGENT,
    },
    body: JSON.stringify({
      tempToken: params.tempToken,
      method: params.method,
      code: params.code.trim(),
    }),
    cache: 'no-store',
  });
  const payload = (await res.json().catch(() => ({}))) as {
    success?: boolean;
    message?: string;
    data?: any;
  };
  if (!res.ok || payload.success === false) {
    throw new SmartSmsAuthError(
      res.status || 401,
      payload.message || 'Kode verifikasi MFA tidak valid.'
    );
  }
  const cookie = extractSmartSmsCookieFromHeaders(res.headers);
  if (!cookie) {
    throw new SmartSmsAuthError(
      401,
      'Verifikasi MFA berhasil tetapi cookie sesi Smart SMS tidak diterima.'
    );
  }
  return {
    sessionCookie: cookie,
    user: payload.data?.user || payload.data || null,
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function extractSmartSmsCookieFromHeaders(headers: Headers): string | null {
  const rawSetCookies: string[] = [];
  const anyHeaders = headers as Headers & { getSetCookie?: () => string[] };
  if (typeof anyHeaders.getSetCookie === 'function') {
    rawSetCookies.push(...anyHeaders.getSetCookie());
  } else {
    const single = headers.get('set-cookie');
    if (single) rawSetCookies.push(single);
  }

  for (const headerVal of rawSetCookies) {
    const match = headerVal.match(/(?:^|,\s*)smart_sms_session=([^;\s]+)/);
    if (match && match[1]) {
      return match[1].trim();
    }
  }
  return null;
}

function parseIsoDate(iso: string): Date {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(y, (m || 1) - 1, d || 1));
}

function formatIsoDate(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function addUtcDays(date: Date, days: number): Date {
  const copy = new Date(date.getTime());
  copy.setUTCDate(copy.getUTCDate() + days);
  return copy;
}

export class SmartSmsClient {
  private sessionCookie: string;
  private refreshedCookie: string | null = null;
  private plantId: string;
  private requestCount = 0;
  private lastRequestTs = 0;

  constructor(sessionCookie: string, plantId: string | number = '5') {
    const cleaned = sessionCookie
      .trim()
      .replace(/^smart_sms_session=/i, '')
      .replace(/^["']|["']$/g, '')
      .split(';')[0]
      .trim();

    if (!cleaned) {
      throw new SmartSmsAuthError(
        401,
        'Cookie sesi Smart SMS (smart_sms_session) belum diatur.'
      );
    }

    this.sessionCookie = cleaned;
    this.plantId = String(plantId || '5').trim() || '5';
  }

  getRefreshedCookie(): string | null {
    return this.refreshedCookie;
  }

  getRequestCount(): number {
    return this.requestCount;
  }

  private async getJson<T>(
    apiPath: string,
    params?: Record<string, string>
  ): Promise<{ success?: boolean; message?: string; data?: T }> {
    if (this.requestCount >= MAX_REQUESTS) {
      throw new Error(`Melebihi batas maksimum request Smart SMS (${MAX_REQUESTS}).`);
    }

    const now = Date.now();
    const elapsed = now - this.lastRequestTs;
    if (this.requestCount > 0 && elapsed < REQUEST_DELAY_MS) {
      await sleep(REQUEST_DELAY_MS - elapsed);
    }

    const url = new URL(`${SMARTSMS_BASE_URL}${apiPath}`);
    if (params) {
      for (const [k, v] of Object.entries(params)) {
        if (v !== undefined && v !== null && v !== '') {
          url.searchParams.set(k, v);
        }
      }
    }

    for (let attempt = 0; attempt < 3; attempt++) {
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
            Accept: 'application/json, */*',
            Cookie: `smart_sms_session=${this.sessionCookie}`,
          },
          cache: 'no-store',
          signal: controller.signal,
        });
      } catch (err: any) {
        clearTimeout(timer);
        if (err?.name === 'AbortError') {
          throw new Error('Koneksi ke Smart SMS timeout (30 detik).');
        }
        throw new Error(`Gagal menghubungi server Smart SMS: ${err?.message || 'network error'}`);
      } finally {
        clearTimeout(timer);
      }

      const newCookie = extractSmartSmsCookieFromHeaders(res.headers);
      if (newCookie && newCookie !== this.sessionCookie) {
        this.sessionCookie = newCookie;
        this.refreshedCookie = newCookie;
      }

      if (res.status === 429) {
        const retryHeader = res.headers.get('retry-after') || '5';
        const waitSec = /^\d+$/.test(retryHeader) ? Math.min(15, parseInt(retryHeader, 10)) : 5;
        await sleep(waitSec * 1000);
        continue;
      }

      if (res.status === 401 || res.status === 403) {
        let serverMsg =
          res.status === 401
            ? 'Sesi Smart SMS tidak valid atau telah berakhir. Silakan perbarui cookie smart_sms_session.'
            : 'Akun Smart SMS tidak memiliki izin akses untuk plant yang dipilih.';
        try {
          const body = await res.json();
          if (body?.message) serverMsg = String(body.message);
        } catch {
          // ignore non-json error body
        }
        throw new SmartSmsAuthError(res.status, serverMsg);
      }

      if (!res.ok) {
        throw new Error(`Smart SMS mengembalikan status HTTP ${res.status}.`);
      }

      const payload = (await res.json()) as {
        success?: boolean;
        message?: string;
        data?: T;
      };

      if (payload.success === false) {
        throw new Error(payload.message || 'Smart SMS API mengembalikan error.');
      }

      return payload;
    }

    throw new Error('Gagal menarik data Smart SMS setelah 3 percobaan (rate limited).');
  }

  async getAuthMe(): Promise<SmartSmsAuthUser | null> {
    const res = await this.getJson<SmartSmsAuthUser & { user?: SmartSmsAuthUser }>('/api/auth/me');
    const data = res.data;
    if (!data) return null;
    return data.user ? data.user : data;
  }

  async getLoadingReport(
    options: SmartSmsSyncOptions = {}
  ): Promise<SmartSmsLoadingReportPayload> {
    const params: Record<string, string> = {
      plantId: String(options.plantId || this.plantId),
    };
    if (options.dateFrom) params.dateFrom = options.dateFrom;
    if (options.dateTo) params.dateTo = options.dateTo;
    if (options.fgType && options.fgType !== 'ALL') {
      params.fgType = options.fgType;
    }

    const res = await this.getJson<SmartSmsLoadingReportPayload>('/api/reports/loading', params);
    if (!res.data) {
      throw new Error('Respons Smart SMS /api/reports/loading tidak memiliki field data.');
    }
    return res.data;
  }

  async fetchAllLoadingRows(
    options: SmartSmsSyncOptions = {}
  ): Promise<SmartSmsFetchAllResult> {
    const pid = String(options.plantId || this.plantId);
    const fgKey =
      options.fgType && options.fgType !== 'ALL'
        ? (options.fgType.toUpperCase() as 'ST' | 'LT' | 'MIX')
        : 'ALL';

    // 1. Validate session & capture sliding refreshed cookie + account identity
    let authUser: SmartSmsAuthUser | null = null;
    try {
      authUser = await this.getAuthMe();
    } catch (err) {
      if (err instanceof SmartSmsAuthError) throw err;
      // Non-auth transient failure on /api/auth/me shouldn't block loading report
    }

    // 2. Initial full-summary call
    const initial = await this.getLoadingReport({
      plantId: pid,
      dateFrom: options.dateFrom || undefined,
      dateTo: options.dateTo || undefined,
      fgType: fgKey === 'ALL' ? undefined : fgKey,
    });

    const initialRows = Array.isArray(initial.rows) ? initial.rows : [];
    const counts = initial.fgTypeCounts || { ALL: initialRows.length, ST: 0, LT: 0, MIX: 0 };
    const expectedTotal =
      (counts as unknown as Record<string, number>)[fgKey] ?? initialRows.length;

    if (initialRows.length < PAGE_SIZE_CAP && initialRows.length >= expectedTotal) {
      return {
        rows: initialRows,
        initial,
        expectedTotal,
        requestCount: this.requestCount,
        refreshedCookie: this.refreshedCookie,
        authUser,
      };
    }

    // 3. Bypass 500-row API cap using daily trend windows + recursive date bisection
    const daily = initial.timeTrends?.daily || [];
    let dStart: Date;
    let dEnd: Date;
    if (options.dateFrom && options.dateTo) {
      dStart = parseIsoDate(options.dateFrom);
      dEnd = parseIsoDate(options.dateTo);
    } else if (daily.length > 0) {
      dStart = parseIsoDate(daily[0].key);
      dEnd = parseIsoDate(daily[daily.length - 1].key);
    } else {
      dStart = parseIsoDate('2020-01-01');
      dEnd = parseIsoDate('2035-12-31');
    }

    const seen = new Map<number, SmartSmsLoadingRow>();

    const collectWindow = async (
      start: Date,
      end: Date,
      subFg: 'ST' | 'LT' | 'MIX' | null
    ): Promise<void> => {
      const subKey = subFg || 'ALL';
      const data = await this.getLoadingReport({
        plantId: pid,
        dateFrom: formatIsoDate(start),
        dateTo: formatIsoDate(end),
        fgType: subFg || undefined,
      });

      const batch = Array.isArray(data.rows) ? data.rows : [];
      const subCounts = (data.fgTypeCounts || {}) as unknown as Record<string, number>;
      const subTotal = subCounts[subKey] ?? batch.length;

      if (batch.length >= PAGE_SIZE_CAP && subTotal > batch.length) {
        if (start.getTime() < end.getTime()) {
          const diffDays = Math.floor((end.getTime() - start.getTime()) / 86_400_000);
          const mid = addUtcDays(start, Math.floor(diffDays / 2));
          await collectWindow(start, mid, subFg);
          await collectWindow(addUtcDays(mid, 1), end, subFg);
          return;
        }
        if (subFg === null) {
          for (const fgOpt of ['ST', 'LT', 'MIX'] as const) {
            await collectWindow(start, end, fgOpt);
          }
          return;
        }
      }

      for (const item of batch) {
        if (item && typeof item.id === 'number') {
          seen.set(item.id, item);
        }
      }
    };

    if (daily.length > 0 && fgKey === 'ALL' && !options.dateFrom && !options.dateTo) {
      const windows: Array<[Date, Date]> = [];
      let winStart = parseIsoDate(daily[0].key);
      let acc = 0;

      for (let idx = 0; idx < daily.length; idx++) {
        const day = parseIsoDate(daily[idx].key);
        const cnt = Number(daily[idx].ritCount || 0);
        if (acc > 0 && acc + cnt >= 400) {
          const prevDay = parseIsoDate(daily[idx - 1].key);
          windows.push([winStart, prevDay]);
          winStart = day;
          acc = cnt;
        } else {
          acc += cnt;
        }
      }
      windows.push([winStart, parseIsoDate(daily[daily.length - 1].key)]);

      for (const [wStart, wEnd] of windows) {
        await collectWindow(wStart, wEnd, null);
      }
    } else {
      await collectWindow(dStart, dEnd, fgKey === 'ALL' ? null : fgKey);
    }

    // Also retain any rows from the initial call that fell outside daily trend dates (e.g. pending shipments)
    for (const row of initialRows) {
      if (row && typeof row.id === 'number' && !seen.has(row.id)) {
        seen.set(row.id, row);
      }
    }

    const allRows = Array.from(seen.values()).sort((a, b) => {
      const da = a.shipmentDate || '';
      const db = b.shipmentDate || '';
      if (da !== db) return db.localeCompare(da);
      return b.id - a.id;
    });

    return {
      rows: allRows,
      initial,
      expectedTotal,
      requestCount: this.requestCount,
      refreshedCookie: this.refreshedCookie,
      authUser,
    };
  }
}
