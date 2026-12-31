// Smart PPIC P3 Confirmation & Retrieval Time Types
// Derived from verified reverse-api-engineer capture (run e6376eab509f)
// Source: https://smart-ppic.spindo.my.id/#/p3-confirmation

export type RetrievalMetricMode = 'total' | 'lt1';
export type RetrievalSlaStatus = 'ON_TARGET' | 'OVER_TARGET' | 'PENDING';
export type SmartPpicKeySource = 'db' | 'env' | 'local_rae' | 'none';

export interface RetrievalTimeRecord {
  id: string;
  tanggal: string; // YYYY-MM-DD (P3 date)
  plantId: string;
  customer: string;
  customerShortName: string | null;
  kodeMaterial: string;
  materialName: string;
  materialKategori: string | null;
  p3Nos: string[];
  soNumbers: string[];
  p3Pcs: number | null;
  p3Kg: number | null;
  actFg: number | null;
  qtyStatus: 'PASS' | 'MINUS' | 'OVER' | 'NO DATA';
  area: string;
  pic: string | null;
  problem: string | null;
  confirmStatus: 'YES' | 'NO' | null;
  confirmRemark: string | null;
  uploadedBy: string | null;
  uploadedAt: string | null; // ISO timestamp (PPIC upload)
  updatedBy: string | null;
  updatedAt: string | null; // ISO timestamp (WH ACT input)
  confirmedBy: string | null;
  confirmedAt: string | null; // ISO timestamp (WH confirmation)
  leadTimeUploadToActMin: number | null; // LT1: uploadedAt -> updatedAt
  leadTimeActToConfirmMin: number | null; // LT2: updatedAt -> confirmedAt
  leadTimeTotalMin: number | null; // TOT: uploadedAt -> confirmedAt
  entriesCount: number;
}

export interface RetrievalTimeDataset {
  sourceUrl: string;
  syncedAt: string;
  syncedBy: string;
  plantId: string;
  dateFrom: string | null;
  dateTo: string | null;
  totalRecords: number;
  areas: string[];
  customers: string[];
  records: RetrievalTimeRecord[];
}

export interface RetrievalTimeConfig {
  targetHours: number; // default 14.5 jam per item
  plantId: string; // default '1105'
  metricMode: RetrievalMetricMode; // 'lt1' (Upload PPIC -> PIC & Update / Konfirmasi WH, default) | 'total' (Upload -> Verif Akhir LT2)
  dateRangeDays: number; // 0 = semua, 30 / 60 / 90 hari terakhir
  autoSyncEnabled: boolean;
  autoSyncIntervalMinutes: number;
}

export interface RetrievalTimeSyncMeta {
  configured: boolean;
  keySource: SmartPpicKeySource;
  keyUpdatedAt: string | null;
  lastSyncedAt: string | null;
  syncedBy: string | null;
  plantId: string;
  dateFrom: string | null;
  dateTo: string | null;
  recordCount: number;
  sourceUrl: string;
}
