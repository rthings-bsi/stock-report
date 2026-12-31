// Smart SMS Loading Report & On-Time Delivery (OTD) Types
// Derived from https://smart-sms.spindo.com/api/reports/loading

export type SmartSmsFgType = 'ST' | 'LT' | 'MIX';
export type SmartSmsSlaStatus = 'ONTIME' | 'DELAY' | 'PENDING' | string;

export interface SmartSmsPlant {
  id: number;
  plantCode: string;
  plantName: string;
}

export interface SmartSmsDock {
  id: number;
  dockCode: string;
  dockName: string;
}

export interface SmartSmsVehicleType {
  id: number;
  typeCode: string;
  typeName: string;
  targetLoadingMinutes: number | null;
}

export interface SmartSmsDelayProblem {
  id: number;
  problemName: string;
  problemCategory?: string | null;
}

export interface SmartSmsLoadingRow {
  id: number;
  shipmentNumber: string;
  shipmentDate: string; // ISO string e.g. 2026-12-05T00:00:00.000Z
  customerSummary: string;
  plateNumber: string | null;
  fgType: SmartSmsFgType | string;
  plannedTonnage: number;
  targetLoadingMinutes: number | null;
  actualLoadingMinutes: number | null;
  pureDockLoadingMinutes: number | null;
  targetMinutesPerTon: number | null;
  minutesPerTon: number | null;
  deltaMinutesPerTon: number | null;
  isTargetAchieved: boolean | null;
  loadingSlaStatus: SmartSmsSlaStatus;
  loadingDelayNotes: string | null;
  stage3LoadingStartedAt: string | null;
  stage4LoadingFinishedAt: string | null;
  plant: SmartSmsPlant | null;
  currentDock: SmartSmsDock | null;
  vehicleType: SmartSmsVehicleType | null;
  loadingDelayProblem: SmartSmsDelayProblem | null;
}

export interface SmartSmsCategoryTargets {
  ST: number;
  LT: number;
  MIX: number;
  blended: number;
}

export interface SmartSmsKpi {
  totalEvaluated: number;
  ontimeCount: number;
  delayCount: number;
  ontimeRatePercent: number;
  avgLoadingMinutes: number;
  totalDockSessions: number;
  totalTonnageLoaded: number;
  totalLoadingMinutes: number;
  avgMinutesPerTon: number;
  targetMinutesPerTon: number;
  deltaMinutesPerTon: number;
  isTargetAchieved: boolean;
  efficiencyCompliancePercent: number;
  onTargetShipmentsCount: number;
  overTargetShipmentsCount: number;
  categoryTargets?: SmartSmsCategoryTargets;
}

export interface SmartSmsFgTypeCounts {
  ALL: number;
  ST: number;
  LT: number;
  MIX: number;
}

export interface SmartSmsFgPerformance {
  fgType: string;
  label: string;
  totalShipments: number;
  completedCount: number;
  totalTonnage: number;
  totalMinutes: number;
  avgLoadingMinutes: number;
  targetMinutesPerTon: number;
  avgMinutesPerTon: number;
  deltaMinutesPerTon: number;
  isTargetAchieved: boolean;
  ontimeRatePercent: number;
}

export interface SmartSmsDockPerformance {
  plantId: number;
  plantCode: string;
  dockCode: string;
  dockLabel: string;
  dockName: string;
  slotCount?: number;
  sessions: number;
  totalMinutes: number;
  totalTonnage: number;
  avgMinutes: number;
  avgMinutesPerTon: number;
  targetMinutesPerTon: number;
  deltaMinutesPerTon: number;
  isTargetAchieved: boolean;
}

export interface SmartSmsVehiclePerformance {
  typeName: string;
  targetMinutes: number;
  count: number;
  totalActual: number;
  totalTonnage: number;
  ontime: number;
  delay: number;
  avgActualMinutes: number;
  avgMinutesPerTon: number;
  targetMinutesPerTon: number;
  deltaMinutesPerTon: number;
  isTargetAchieved: boolean;
  ontimeRatePercent: number;
}

export interface SmartSmsTimeTrendPoint {
  key: string;
  label: string;
  ritCount: number;
  totalTonnage: number;
  totalMinutes: number;
  avgMinutesPerTon: number;
}

export interface SmartSmsDelayPareto {
  reason: string;
  count: number;
  avgDelayMinutes: number;
}

export interface SmartSmsLoadingReportPayload {
  kpi: SmartSmsKpi;
  fgTypeCounts: SmartSmsFgTypeCounts;
  fgTypePerformance: SmartSmsFgPerformance[];
  dockPerformance: SmartSmsDockPerformance[];
  vehicleTypePerformance: SmartSmsVehiclePerformance[];
  timeTrends: {
    daily: SmartSmsTimeTrendPoint[];
    weekly: SmartSmsTimeTrendPoint[];
    monthly: SmartSmsTimeTrendPoint[];
  };
  delayPareto: SmartSmsDelayPareto[];
  rows: SmartSmsLoadingRow[];
}

export interface OtdSyncDataset {
  sourceUrl: string;
  syncedAt: string;
  syncedBy: string;
  plantId: string;
  plantName: string;
  accountName: string | null;
  dateFrom: string | null;
  dateTo: string | null;
  totalRequests: number;
  expectedTotalRows: number;
  fetchedRows: number;
  kpi: SmartSmsKpi;
  fgTypeCounts: SmartSmsFgTypeCounts;
  fgTypePerformance: SmartSmsFgPerformance[];
  dockPerformance: SmartSmsDockPerformance[];
  vehicleTypePerformance: SmartSmsVehiclePerformance[];
  timeTrends: {
    daily: SmartSmsTimeTrendPoint[];
    weekly: SmartSmsTimeTrendPoint[];
    monthly: SmartSmsTimeTrendPoint[];
  };
  delayPareto: SmartSmsDelayPareto[];
  rows: SmartSmsLoadingRow[];
}

export type SmartSmsCookieSource = 'db' | 'env' | 'local_rae' | 'none';

export interface OtdSyncMeta {
  configured: boolean;
  cookieSource: SmartSmsCookieSource;
  cookieUpdatedAt: string | null;
  plantId: string;
  plantName: string;
  lastSyncedAt: string | null;
  syncedBy: string | null;
  rowCount: number;
  accountName: string | null;
  sourceUrl: string;
}
