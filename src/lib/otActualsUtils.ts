// Client-side Excel parser, template generator, dummy preview builder,
// and Planning (ShiftApp) vs Actual (Excel) reconciliation engine.
// Uses dynamic import('xlsx') to keep initial bundle lean.

import type {
  ActualOvertimeRow,
  MonthlyActualOvertime,
  ShiftAppEmployeeOvertime,
} from '@/types/manpowerOvertime';

export type OtMatchStatus = 'MATCHED' | 'OVER' | 'UNDER' | 'ONLY_ACTUAL' | 'ONLY_PLAN';

export interface ReconciledOtRow {
  key: string;
  employeeCode: string;
  employeeName: string;
  sectionName: string;
  location: string;
  department: string;
  employmentStatus: string;
  costCenter: string;
  workCenter: string;
  directIndirect: string;
  planOtHours: number;
  actualOtHours: number;
  gapOtHours: number; // actual - plan
  actualCostRp: number | null;
  status: OtMatchStatus;
}

export interface OtReconciliationSummary {
  totalPlanOt: number;
  totalActualOt: number;
  totalGapOt: number;
  totalActualCostRp: number | null;
  matchedCount: number;
  overCount: number;
  underCount: number;
  onlyActualCount: number;
  onlyPlanCount: number;
  rows: ReconciledOtRow[];
}

function normHeader(raw: unknown): string {
  return String(raw || '')
    .toLowerCase()
    .replace(/[._/\\()\-:]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normName(raw: unknown): string {
  return String(raw || '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function normCode(raw: unknown): string {
  return String(raw || '')
    .trim()
    .toUpperCase();
}

function parseLocaleNumber(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  let s = String(raw).trim().replace(/[Rp\s]/gi, '');
  if (!s || s === '-') return null;
  // Handle Indonesian "1.234,50" vs US "1,234.50"
  if (s.includes(',') && s.includes('.')) {
    if (s.lastIndexOf(',') > s.lastIndexOf('.')) {
      s = s.replace(/\./g, '').replace(',', '.');
    } else {
      s = s.replace(/,/g, '');
    }
  } else if (s.includes(',')) {
    const parts = s.split(',');
    s = parts.length === 2 && parts[1].length <= 2 ? s.replace(',', '.') : s.replace(/,/g, '');
  }
  const num = Number(s);
  return Number.isFinite(num) ? num : null;
}

function findColumnIndex(headers: string[], matchers: Array<(h: string) => boolean>): number {
  for (const fn of matchers) {
    const idx = headers.findIndex(fn);
    if (idx >= 0) return idx;
  }
  return -1;
}

export function detectMonthFromFilename(filename: string): string | null {
  const m = filename.match(/(20\d{2})[-_\s](0[1-9]|1[0-2])/);
  return m ? `${m[1]}-${m[2]}` : null;
}

export async function parseActualOvertimeWorkbook(file: File): Promise<{
  sheetName: string;
  detectedMonth: string | null;
  detectedColumns: string[];
  rows: ActualOvertimeRow[];
  totalOtHours: number;
  totalCostRp: number | null;
}> {
  const XLSX = await import('xlsx');
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: 'array' });

  const preferredSheet =
    wb.SheetNames.find((n) => n.toLowerCase().includes('overtime')) || wb.SheetNames[0];
  if (!preferredSheet) {
    throw new Error('File Excel tidak memiliki sheet data.');
  }

  const ws = wb.Sheets[preferredSheet];
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: '' });
  if (!matrix.length) {
    throw new Error('Sheet Excel kosong.');
  }

  // Scan first 15 rows to locate the header row containing No.Karyawan / Nama Karyawan
  let headerRowIdx = -1;
  let headers: string[] = [];
  let rawHeaders: string[] = [];
  for (let i = 0; i < Math.min(15, matrix.length); i++) {
    const row = Array.isArray(matrix[i]) ? matrix[i] : [];
    const normalized = row.map(normHeader);
    const hasCodeOrName = normalized.some(
      (h) =>
        h.includes('karyawan') ||
        h === 'nik' ||
        h.includes('employee') ||
        h.includes('overtime')
    );
    if (hasCodeOrName && normalized.filter(Boolean).length >= 3) {
      headerRowIdx = i;
      headers = normalized;
      rawHeaders = row.map((c) => String(c || '').trim());
      break;
    }
  }

  if (headerRowIdx < 0) {
    throw new Error(
      'Baris header tidak ditemukan. Pastikan terdapat kolom No.Karyawan, Nama Karyawan, dan Overtime (Jam).'
    );
  }

  const idxCode = findColumnIndex(headers, [
    (h) => h.includes('no karyawan') || h === 'nik' || h === 'employee code' || h === 'kode',
    (h) => h.includes('no') && h.includes('kar'),
  ]);
  const idxName = findColumnIndex(headers, [
    (h) => h.includes('nama karyawan') || h === 'employee name',
    (h) => h === 'nama' || h.includes('nama'),
  ]);
  const idxLoc = findColumnIndex(headers, [
    (h) => h.includes('tempat bekerja') || h.includes('lokasi') || h.includes('plant'),
  ]);
  const idxDept = findColumnIndex(headers, [
    (h) => h.includes('departemen') || h === 'dept' || h.includes('department'),
  ]);
  const idxStatus = findColumnIndex(headers, [
    (h) => h === 'status' || h.includes('status karyawan'),
  ]);
  const idxCostCenter = findColumnIndex(headers, [(h) => h.includes('cost center')]);
  const idxWorkCenter = findColumnIndex(headers, [
    (h) => h.includes('work center') || h.includes('section') || h.includes('gudang'),
  ]);
  const idxDirect = findColumnIndex(headers, [
    (h) => h.includes('direct') || h.includes('indirect'),
  ]);
  const idxOtHours = findColumnIndex(headers, [
    (h) => (h.includes('overtime') || h === 'ot' || h.includes('lembur')) && h.includes('jam'),
    (h) => h.includes('actual ot') || h === 'ot mh' || h === 'ot hours',
    (h) => h.includes('overtime') && !h.includes('rp') && !h.includes('biaya') && !h.includes('konv'),
  ]);
  const idxConv = findColumnIndex(headers, [
    (h) => h.includes('konversi') || h.includes('converted'),
  ]);
  const idxCost = findColumnIndex(headers, [
    (h) => h.includes('rp') || h.includes('biaya') || h.includes('cost') || h.includes('nominal'),
  ]);

  if (idxCode < 0 && idxName < 0) {
    throw new Error('Kolom No.Karyawan atau Nama Karyawan wajib ada.');
  }
  if (idxOtHours < 0) {
    throw new Error('Kolom Overtime (Jam) tidak ditemukan pada header Excel.');
  }

  const parsed: ActualOvertimeRow[] = [];
  for (let r = headerRowIdx + 1; r < matrix.length; r++) {
    const row = Array.isArray(matrix[r]) ? matrix[r] : [];
    const employeeCode = idxCode >= 0 ? normCode(row[idxCode]) : '';
    const employeeName = idxName >= 0 ? String(row[idxName] || '').trim() : '';

    // Skip empty or subtotal/total rows
    if (!employeeCode && !employeeName) continue;
    const lowerName = employeeName.toLowerCase();
    const lowerCode = employeeCode.toLowerCase();
    if (
      lowerName === 'total' ||
      lowerName === 'grand total' ||
      lowerCode === 'total' ||
      lowerName.startsWith('total ')
    ) {
      continue;
    }

    const otVal = parseLocaleNumber(row[idxOtHours]);
    const convVal = idxConv >= 0 ? parseLocaleNumber(row[idxConv]) : null;
    const costVal = idxCost >= 0 ? parseLocaleNumber(row[idxCost]) : null;

    parsed.push({
      employeeCode,
      employeeName,
      location: idxLoc >= 0 ? String(row[idxLoc] || '').trim() : '',
      department: idxDept >= 0 ? String(row[idxDept] || '').trim() : '',
      employmentStatus: idxStatus >= 0 ? String(row[idxStatus] || '').trim() : '',
      costCenter: idxCostCenter >= 0 ? String(row[idxCostCenter] || '').trim() : '',
      workCenter: idxWorkCenter >= 0 ? String(row[idxWorkCenter] || '').trim() : '',
      directIndirect: idxDirect >= 0 ? String(row[idxDirect] || '').trim() : '',
      actualOtHours: otVal !== null && otVal >= 0 ? Number(otVal.toFixed(2)) : 0,
      convertedOtHours:
        convVal !== null && convVal >= 0 ? Number(convVal.toFixed(2)) : null,
      actualOtCostRp: costVal !== null && costVal >= 0 ? Math.round(costVal) : null,
    });
  }

  if (parsed.length === 0) {
    throw new Error('Tidak ada baris karyawan valid yang terbaca dari sheet tersebut.');
  }

  const totalOtHours = Number(parsed.reduce((s, r) => s + r.actualOtHours, 0).toFixed(2));
  const hasCost = parsed.some((r) => r.actualOtCostRp !== null);
  const totalCostRp = hasCost
    ? Math.round(parsed.reduce((s, r) => s + (r.actualOtCostRp || 0), 0))
    : null;

  return {
    sheetName: preferredSheet,
    detectedMonth: detectMonthFromFilename(file.name),
    detectedColumns: rawHeaders.filter(Boolean),
    rows: parsed,
    totalOtHours,
    totalCostRp,
  };
}

export async function downloadActualOvertimeTemplate(
  month: string,
  sampleEmployees: ShiftAppEmployeeOvertime[] = []
): Promise<void> {
  const XLSX = await import('xlsx');
  const wb = XLSX.utils.book_new();
  const source = sampleEmployees.slice(0, 5);
  const rows =
    source.length > 0
      ? source.map((emp) => ({
          'No.Karyawan': emp.employeeCode,
          'Nama Karyawan': emp.employeeName,
          'Tempat Bekerja': 'SKF',
          Departemen: 'WH',
          Status: 'Non All-In',
          'Cost Center': '1105410501',
          'Work Center': `WAREHOUSE ${emp.sectionName.toUpperCase()}`,
          'Direct / Indirect': emp.sectionName.toLowerCase().includes('office')
            ? 'Indirect'
            : 'Direct',
          'Overtime (Jam)': emp.totalOvertime,
          'Overtime Konversi': emp.totalConvertedOvertime,
          'Biaya Lembur (Rp)': Math.round(emp.totalConvertedOvertime * 28000),
        }))
      : [
          {
            'No.Karyawan': 'BA428',
            'Nama Karyawan': 'Contoh Karyawan',
            'Tempat Bekerja': 'SKF',
            Departemen: 'WH',
            Status: 'Non All-In',
            'Cost Center': '1105410501',
            'Work Center': 'WAREHOUSE UNIT 5',
            'Direct / Indirect': 'Direct',
            'Overtime (Jam)': 95,
            'Overtime Konversi': 180,
            'Biaya Lembur (Rp)': 5040000,
          },
        ];

  const ws = XLSX.utils.json_to_sheet(rows);
  XLSX.utils.book_append_sheet(wb, ws, 'Data Overtime Warehouse');
  XLSX.writeFile(wb, `${month}_Data_Overtime_Warehouse_Template.xlsx`);
}

/**
 * Deterministic dummy/example monthly actual overtime matching the user's screenshot schema.
 * Always flagged `isDummy: true` so users clearly distinguish preview vs uploaded payroll data.
 */
export function buildDummyMonthlyActuals(
  month: string,
  planEmployees: ShiftAppEmployeeOvertime[]
): MonthlyActualOvertime {
  const variances = [0, 2, -3, 0, 4, -2, 0, 6, -5, 1, 0, -1, 3, -4, 0];
  const rows: ActualOvertimeRow[] = planEmployees.map((emp, idx) => {
    const delta = variances[idx % variances.length];
    const actualOt = Math.max(0, Number((emp.totalOvertime + delta).toFixed(1)));
    const convRatio = emp.totalOvertime > 0 ? emp.totalConvertedOvertime / emp.totalOvertime : 1.85;
    const convOt = Number((actualOt * convRatio).toFixed(1));
    const isIndirect =
      emp.sectionName.toLowerCase().includes('office') ||
      emp.sectionName.toLowerCase().includes('repair');
    const secClean = emp.sectionName.toUpperCase();
    return {
      employeeCode: emp.employeeCode,
      employeeName: emp.employeeName,
      location: 'SKF',
      department: 'WH',
      employmentStatus: isIndirect ? 'All-In' : 'Non All-In',
      costCenter: isIndirect ? '1105410599' : '1105410501',
      workCenter: `WH ${secClean}`,
      directIndirect: isIndirect ? 'Indirect' : 'Direct',
      actualOtHours: actualOt,
      convertedOtHours: convOt,
      actualOtCostRp: Math.round(convOt * 28000),
    };
  });

  const totalOtHours = Number(rows.reduce((s, r) => s + r.actualOtHours, 0).toFixed(1));
  const totalConvertedHours = Number(
    rows.reduce((s, r) => s + (r.convertedOtHours || 0), 0).toFixed(1)
  );
  const totalCostRp = Math.round(rows.reduce((s, r) => s + (r.actualOtCostRp || 0), 0));

  return {
    month,
    fileName: `${month} Data Overtime (Contoh Dummy).xlsx`,
    sheetName: 'Data Overtime Warehouse',
    uploadedAt: new Date().toISOString(),
    uploadedBy: 'Data Contoh',
    totalOtHours,
    totalConvertedHours,
    totalCostRp,
    rowCount: rows.length,
    isDummy: true,
    rows,
  };
}

export function reconcileOtPlanVsActual(
  planEmployees: ShiftAppEmployeeOvertime[],
  actualEntry: MonthlyActualOvertime | null
): OtReconciliationSummary {
  const actualByCode = new Map<string, ActualOvertimeRow>();
  const actualByName = new Map<string, ActualOvertimeRow>();

  for (const r of actualEntry?.rows || []) {
    if (r.employeeCode) actualByCode.set(normCode(r.employeeCode), r);
    if (r.employeeName) actualByName.set(normName(r.employeeName), r);
  }

  const matchedActualKeys = new Set<ActualOvertimeRow>();
  const rows: ReconciledOtRow[] = [];

  let matchedCount = 0;
  let overCount = 0;
  let underCount = 0;
  let onlyActualCount = 0;
  let onlyPlanCount = 0;

  for (const p of planEmployees) {
    const codeKey = normCode(p.employeeCode);
    const nameKey = normName(p.employeeName);
    const act =
      (codeKey && actualByCode.get(codeKey)) ||
      (nameKey && actualByName.get(nameKey)) ||
      undefined;

    if (act) matchedActualKeys.add(act);

    const planOt = Number(p.totalOvertime || 0);
    const actualOt = act ? Number(act.actualOtHours || 0) : 0;
    const gapOt = Number((actualOt - planOt).toFixed(1));

    let status: OtMatchStatus;
    if (!act) {
      status = 'ONLY_PLAN';
      onlyPlanCount += 1;
    } else if (Math.abs(gapOt) < 0.05) {
      status = 'MATCHED';
      matchedCount += 1;
    } else if (gapOt > 0) {
      status = 'OVER';
      overCount += 1;
    } else {
      status = 'UNDER';
      underCount += 1;
    }

    rows.push({
      key: `plan-${p.employeeId || codeKey}`,
      employeeCode: p.employeeCode || act?.employeeCode || '-',
      employeeName: p.employeeName || act?.employeeName || '-',
      sectionName: p.sectionName || act?.workCenter || '-',
      location: act?.location || '-',
      department: act?.department || 'WH',
      employmentStatus: act?.employmentStatus || '-',
      costCenter: act?.costCenter || '-',
      workCenter: act?.workCenter || p.sectionName || '-',
      directIndirect: act?.directIndirect || '-',
      planOtHours: planOt,
      actualOtHours: actualOt,
      gapOtHours: gapOt,
      actualCostRp: act?.actualOtCostRp ?? null,
      status,
    });
  }

  // Append rows present only in uploaded Excel (not in ShiftApp plan)
  for (const act of actualEntry?.rows || []) {
    if (matchedActualKeys.has(act)) continue;
    onlyActualCount += 1;
    rows.push({
      key: `act-${act.employeeCode || act.employeeName}`,
      employeeCode: act.employeeCode || '-',
      employeeName: act.employeeName || '-',
      sectionName: act.workCenter || '-',
      location: act.location || '-',
      department: act.department || 'WH',
      employmentStatus: act.employmentStatus || '-',
      costCenter: act.costCenter || '-',
      workCenter: act.workCenter || '-',
      directIndirect: act.directIndirect || '-',
      planOtHours: 0,
      actualOtHours: act.actualOtHours,
      gapOtHours: act.actualOtHours,
      actualCostRp: act.actualOtCostRp ?? null,
      status: 'ONLY_ACTUAL',
    });
  }

  rows.sort((a, b) => Math.abs(b.gapOtHours) - Math.abs(a.gapOtHours));

  const totalPlanOt = Number(rows.reduce((s, r) => s + r.planOtHours, 0).toFixed(1));
  const totalActualOt = Number(rows.reduce((s, r) => s + r.actualOtHours, 0).toFixed(1));
  const totalGapOt = Number((totalActualOt - totalPlanOt).toFixed(1));
  const hasCost = rows.some((r) => r.actualCostRp !== null);
  const totalActualCostRp = hasCost
    ? Math.round(rows.reduce((s, r) => s + (r.actualCostRp || 0), 0))
    : null;

  return {
    totalPlanOt,
    totalActualOt,
    totalGapOt,
    totalActualCostRp,
    matchedCount,
    overCount,
    underCount,
    onlyActualCount,
    onlyPlanCount,
    rows,
  };
}
