// ShiftApp Supervisor & Manpower Overtime Types
// Derived from verified reverse-api-engineer capture (run 163d59b59d9d)
// Source: https://shift-app-alpha.vercel.app/supervisor

export interface ShiftAppSectionRef {
  id: string;
  name: string;
}

export interface ShiftAppProfile {
  id?: string;
  username?: string;
  name?: string;
  role?: string;
  sectionId?: string | null;
  sectionName?: string | null;
  sections?: ShiftAppSectionRef[];
}

export interface ShiftAppTeamMember {
  id: string;
  employeeCode: string;
  name: string;
  sectionId?: string | null;
  sectionName?: string | null;
  isActive?: boolean;
}

export interface ShiftAppOvertimeBreakdownBucket {
  overtime: number;
  converted: number;
}

export interface ShiftAppEmployeeOvertime {
  employeeId: string;
  employeeName: string;
  employeeCode: string;
  sectionName: string;
  totalOvertime: number;
  totalConvertedOvertime: number;
  approvedCount: number;
  pendingCount: number;
  rejectedCount: number;
  breakdown: {
    weekday: ShiftAppOvertimeBreakdownBucket;
    weekend: ShiftAppOvertimeBreakdownBucket;
    holiday: ShiftAppOvertimeBreakdownBucket;
  };
}

export interface ShiftAppMonthlySectionStat {
  weekdayOt: number;
  weekendOt: number;
  holidayOt: number;
  weekdayConv: number;
  weekendConv: number;
  holidayConv: number;
}

export interface ShiftAppMonthlyTrendPoint {
  month: string; // YYYY-MM
  label: string;
  fullLabel: string;
  weekdayOt: number;
  weekendOt: number;
  holidayOt: number;
  totalOt: number;
  weekdayConv: number;
  weekendConv: number;
  holidayConv: number;
  totalConv: number;
  bySection?: Record<string, ShiftAppMonthlySectionStat>;
}

export interface ShiftAppScheduleRow {
  id: string;
  workDate: string; // YYYY-MM-DD
  overtimeHours: number;
  regularHours: number;
  status: 'approved' | 'pending' | 'draft' | 'rejected' | string;
  employeeId: string;
  employeeName: string;
  employeeCode: string;
  sectionId?: string | null;
  sectionName: string;
  shiftCode?: string | null;
  shiftName?: string | null;
  shiftTimeRange?: string | null;
  shiftDayType: 'weekday' | 'weekend' | 'holiday' | string;
  shiftGroup: string; // '1' | '2' | '3'
  jobRoleTitle?: string | null;
}

export interface ShiftAppDailyBucket {
  date: string; // YYYY-MM-DD
  scheduledCount: number;
  approvedCount: number;
  pendingCount: number;
  draftCount: number;
  uniqueEmployees: number;
  regularHours: number;
  overtimeHours: number;
}

export interface ShiftAppSectionSummary {
  sectionName: string;
  employeeCount: number;
  scheduledShifts: number;
  approvedShifts: number;
  pendingShifts: number;
  draftShifts: number;
  regularHours: number;
  overtimeHours: number;
  convertedOvertimeHours: number;
  weekdayOt: number;
  weekendOt: number;
  holidayOt: number;
}

export interface ManpowerOvertimeDataset {
  sourceUrl: string;
  syncedAt: string;
  syncedBy: string;
  accountName: string | null;
  accountRole: string | null;
  month: string; // YYYY-MM
  fromDate: string;
  toDate: string;
  totalRequests: number;
  profile: ShiftAppProfile | null;
  teamCount: number;
  overtimeEmployees: ShiftAppEmployeeOvertime[];
  monthlyTrend: ShiftAppMonthlyTrendPoint[];
  schedules: ShiftAppScheduleRow[];
  holidays: string[];
  sections: string[];
  totals: {
    activeEmployees: number;
    scheduledShifts: number;
    approvedShifts: number;
    pendingShifts: number;
    draftShifts: number;
    regularHours: number;
    overtimeHours: number;
    convertedOvertimeHours: number;
    weekdayOt: number;
    weekendOt: number;
    holidayOt: number;
    overtimeRatioPct: number;
  };
}

export interface ManpowerOvertimeMonthParams {
  requiredManpower?: number | null;
  requiredBySection?: Record<string, number>;
  actualAttendanceCount?: number | null;
  scheduledAttendanceCount?: number | null;
  budgetOtHours?: number | null;
  hourlyOtRateRp?: number | null; // Rp per converted OT hour (Depnaker weighted)
  manualOtCostRp?: number | null; // Optional direct Rp total override
  outboundTonnageOverride?: number | null; // Optional override vs Smart SMS auto tonnage
  otOutputTonnage?: number | null; // Output (ton) produced during overtime
  outboundSections?: string[]; // Empty array = all sections
}

export interface ManpowerOvertimeConfig {
  autoSyncEnabled: boolean;
  autoSyncIntervalMinutes: number;
  defaultRequiredManpower: number | null;
  defaultRequiredBySection: Record<string, number>;
  defaultHourlyOtRateRp: number | null;
  monthlyParams: Record<string, ManpowerOvertimeMonthParams>;
}

export type ShiftAppCookieSource = 'db' | 'env' | 'local_rae' | 'none';

export interface ManpowerOvertimeSyncMeta {
  configured: boolean;
  cookieSource: ShiftAppCookieSource;
  cookieUpdatedAt: string | null;
  tokenExpiresAt: string | null;
  lastSyncedAt: string | null;
  syncedBy: string | null;
  accountName: string | null;
  activeMonth: string | null;
  employeeCount: number;
  scheduleCount: number;
  sourceUrl: string;
}

export interface AutoOutboundMonthMap {
  [yearMonth: string]: {
    tonnage: number;
    ritCount: number;
    source: string;
  };
}

export interface ActualOvertimeRow {
  employeeCode: string; // No.Karyawan
  employeeName: string; // Nama Karyawan
  location: string; // Tempat Bekerja
  department: string; // Departemen
  employmentStatus: string; // Status (e.g. All-In / Non All-In)
  costCenter: string; // Cost Center
  workCenter: string; // Work Center
  directIndirect: string; // Direct / Indirect
  actualOtHours: number; // Overtime (Jam)
  convertedOtHours?: number | null; // Optional OT Konversi
  actualOtCostRp?: number | null; // Optional Biaya Lembur (Rp)
}

export interface MonthlyActualOvertime {
  month: string; // YYYY-MM
  fileName: string;
  sheetName: string;
  uploadedAt: string;
  uploadedBy: string;
  totalOtHours: number;
  totalConvertedHours: number | null;
  totalCostRp: number | null;
  rowCount: number;
  isDummy?: boolean;
  rows: ActualOvertimeRow[];
}

export type ActualOvertimeStore = Record<string, MonthlyActualOvertime>;
