import * as XLSX from 'xlsx';
import type {
  AuditSLocItem,
  CoilStripArea,
  DamagedPackagingItem,
  FastSlowPipe,
  IncomingPackagingItem,
  LooComparisonItem,
  NCProgressTransaction,
  PipeNCItem,
  PipeNCWarehouse,
  StockOpnameItem,
  UnfifoCoilItem,
  UnfifoItem,
  UnfifoPipeItem,
  WarehousePipeCapacity,
} from '@/types/warehouse';
import type { DateMode, MB51BucketRecord, MB51HourlyRecord, ShiftName } from '@/types/productivity';
import type {
  AuditSLocDifferenceStatus,
  NCProgressTransactionType,
  STODifferenceStatus,
} from '@/types/warehouse';
import { sanitizeTableData } from './sanitizeFormula';

export type BackupModuleId =
  | 'pipe'
  | 'fast_slow'
  | 'coil_strip'
  | 'nc_warehouse'
  | 'nc_items'
  | 'loo'
  | 'unfifo'
  | 'unfifo_coil'
  | 'unfifo_pipe'
  | 'damaged_pkg'
  | 'incoming_pkg'
  | 'nc_progress'
  | 'sto'
  | 'audit_sloc'
  | 'productivity'
  | 'productivity_hourly'
  | 'customer_breakdown';

export interface BackupModuleMeta {
  id: BackupModuleId;
  label: string;
  sheetName: string;
  csvFileName: string;
}

export const BACKUP_MODULES: BackupModuleMeta[] = [
  { id: 'pipe', label: 'Stock Pipa vs Kapasitas', sheetName: 'Stock Pipa vs Kapasitas', csvFileName: '01_Stock_Pipa_Kapasitas.csv' },
  { id: 'fast_slow', label: 'Fast vs Slow Moving', sheetName: 'Fast vs Slow Moving', csvFileName: '02_Fast_Slow_Moving.csv' },
  { id: 'coil_strip', label: 'Coil & Strip', sheetName: 'Coil & Strip', csvFileName: '03_Coil_Strip.csv' },
  { id: 'nc_warehouse', label: 'Rekap Gudang NC', sheetName: 'Rekap Gudang NC', csvFileName: '04_Rekap_Gudang_NC.csv' },
  { id: 'nc_items', label: 'Detail Item NC', sheetName: 'Detail Item NC', csvFileName: '05_Detail_Item_NC.csv' },
  { id: 'loo', label: 'Stock Pipa vs LOO', sheetName: 'Stock Pipa vs LOO', csvFileName: '06_Stock_Pipa_vs_LOO.csv' },
  { id: 'unfifo', label: 'UNFIFO Rekap', sheetName: 'UNFIFO Rekap', csvFileName: '07_UNFIFO_Rekap.csv' },
  { id: 'unfifo_coil', label: 'UNFIFO Coil', sheetName: 'UNFIFO Coil', csvFileName: '08_UNFIFO_Coil.csv' },
  { id: 'unfifo_pipe', label: 'UNFIFO Pipa', sheetName: 'UNFIFO Pipa', csvFileName: '09_UNFIFO_Pipa.csv' },
  { id: 'damaged_pkg', label: 'Packaging Rusak', sheetName: 'Packaging Rusak', csvFileName: '10_Packaging_Rusak.csv' },
  { id: 'incoming_pkg', label: 'Audit Incoming Packaging', sheetName: 'Audit Incoming Packaging', csvFileName: '11_Audit_Incoming_Packaging.csv' },
  { id: 'nc_progress', label: 'Progres NC & Repair', sheetName: 'Progres NC & Repair', csvFileName: '12_Progres_NC_Repair.csv' },
  { id: 'sto', label: 'Stock Opname (STO)', sheetName: 'Stock Opname STO', csvFileName: '13_Stock_Opname_STO.csv' },
  { id: 'audit_sloc', label: 'Audit SLoc Harian', sheetName: 'Audit SLoc Harian', csvFileName: '14_Audit_SLoc_Harian.csv' },
  { id: 'productivity', label: 'Produktivitas MB51', sheetName: 'Produktivitas MB51', csvFileName: '15_Produktivitas_MB51.csv' },
  { id: 'productivity_hourly', label: 'MB51 Per Jam', sheetName: 'MB51 Per Jam', csvFileName: '16_MB51_Per_Jam.csv' },
  { id: 'customer_breakdown', label: 'Breakdown Customer Pipa', sheetName: 'Breakdown Customer Pipa', csvFileName: '17_Breakdown_Customer_Pipa.csv' },
];

export interface MonthlyBackupSnapshotData {
  snapshotKey: string;
  date: string;
  lastUpdated: string;
  pipeCapacities: WarehousePipeCapacity[];
  fastSlowData: FastSlowPipe[];
  coilStripData: CoilStripArea[];
  ncWarehouseData: PipeNCWarehouse[];
  ncItems: PipeNCItem[];
  looSTData: LooComparisonItem[];
  looLTData: LooComparisonItem[];
  unfifoData: UnfifoItem[];
  unfifoCoilData: UnfifoCoilItem[];
  unfifoPipeData: UnfifoPipeItem[];
  damagedPackagingData: DamagedPackagingItem[];
  ncProgressData: NCProgressTransaction[];
  stoData: StockOpnameItem[];
  auditSLocData: AuditSLocItem[];
  customerBreakdown: Record<string, Array<{ customer: string; qty: number; tonase: number }>>;
}

export interface MonthlyBackupPayload {
  month: string;
  label: string;
  exportedAt: string;
  snapshots: MonthlyBackupSnapshotData[];
  productivityRecords: MB51BucketRecord[];
  productivityHourly: MB51HourlyRecord[];
  incomingPackaging: IncomingPackagingItem[];
}

export interface BuiltBackupTable {
  meta: BackupModuleMeta;
  rows: Record<string, unknown>[];
}

export function buildMonthlyBackupTables(
  payload: MonthlyBackupPayload,
  selectedModules?: BackupModuleId[]
): {
  summaryRows: Record<string, unknown>[];
  tables: BuiltBackupTable[];
} {
  const allowed = selectedModules && selectedModules.length > 0 ? new Set<BackupModuleId>(selectedModules) : null;
  const snapshots = [...(payload.snapshots || [])].sort((a, b) => a.snapshotKey.localeCompare(b.snapshotKey));

  const pipeRows: Record<string, unknown>[] = [];
  const fastSlowRows: Record<string, unknown>[] = [];
  const coilRows: Record<string, unknown>[] = [];
  const ncWhRows: Record<string, unknown>[] = [];
  const ncItemRows: Record<string, unknown>[] = [];
  const looRows: Record<string, unknown>[] = [];
  const unfifoRows: Record<string, unknown>[] = [];
  const unfifoCoilRows: Record<string, unknown>[] = [];
  const unfifoPipeRows: Record<string, unknown>[] = [];
  const damagedPkgRows: Record<string, unknown>[] = [];
  const stoRows: Record<string, unknown>[] = [];
  const auditSlocRows: Record<string, unknown>[] = [];
  const custBreakdownRows: Record<string, unknown>[] = [];

  const uniqueNcMap = new Map<string, { snapDate: string; tx: NCProgressTransaction }>();

  for (const snap of snapshots) {
    const snapDate = snap.date || snap.snapshotKey.replace(/^snap_/, '');

    for (const p of snap.pipeCapacities || []) {
      pipeRows.push({
        'Tanggal Snapshot': snapDate,
        'Last Updated': snap.lastUpdated || '',
        'Gudang': p.gudang,
        'Kapasitas (Ton)': p.kapasitas,
        'Total Stock (Ton)': p.stock,
        'Terisi (%)': p.persenTerisi,
        'Selisih Kapasitas (Ton)': p.selisih,
        'WIP LT (Ton)': p.wipLt,
        'FG LT (Ton)': p.fgLt,
        'WIP ST (Ton)': p.wipSt,
        'FG ST (Ton)': p.fgSt,
        'Stock Customer (Ton)': p.customerStock,
        'Free Stock (Ton)': p.freeStock,
        'Free Stock (%)': p.persenFreeStock,
      });
    }

    for (const fs of snap.fastSlowData || []) {
      fastSlowRows.push({
        'Tanggal Snapshot': snapDate,
        'Gudang': fs.gudang,
        'Fast (Ton)': fs.fastTon,
        'Fast (%)': fs.fastPersen,
        'Slow (Ton)': fs.slowTon,
        'Slow (%)': fs.slowPersen,
        'Total (Ton)': fs.totalTon,
        'FG LT Slow (Ton)': fs.fgLtSlow,
        'FG ST Slow (Ton)': fs.fgStSlow,
        'WIP LT Slow (Ton)': fs.wipLtSlow,
        'WIP ST Slow (Ton)': fs.wipStSlow,
        'Rincian Tahunan Slow': fs.yearlySlowTon ? JSON.stringify(fs.yearlySlowTon) : '{}',
      });
    }

    for (const c of snap.coilStripData || []) {
      coilRows.push({
        'Tanggal Snapshot': snapDate,
        'Gudang': c.gudang,
        'Area': c.area,
        'Coil Qty (Roll)': c.coilQty,
        'Coil (Ton)': c.coilTon,
        'Strip Qty (Roll)': c.stripQty,
        'Strip (Ton)': c.stripTon,
        'Total Qty (Roll)': c.totalQty,
        'Total Tonase (Ton)': c.totalTon,
        'Kapasitas (Ton)': c.kapasitas,
        'Terisi (%)': c.persenTerisi,
      });
    }

    for (const nw of snap.ncWarehouseData || []) {
      ncWhRows.push({
        'Tanggal Snapshot': snapDate,
        'Gudang': nw.gudang,
        'Prime (Ton)': nw.prime,
        'Grade E (Ton)': nw.gradeE,
        'Grade C (Ton)': nw.gradeC,
        'Grade E (%)': nw.persenGradeE,
        'Qty Total (Btg)': nw.qty ?? '',
        'Qty LT (Btg)': nw.qtyLt ?? '',
        'Qty ST (Btg)': nw.qtySt ?? '',
      });
    }

    for (const ni of snap.ncItems || []) {
      ncItemRows.push({
        'Tanggal Snapshot': snapDate,
        'ID Item': ni.id,
        'No NC': ni.noNC || '',
        'Gudang': ni.gudang,
        'Ukuran': ni.ukuran,
        'Customer': ni.customer,
        'Kode Material': ni.kodeMaterial,
        'Tipe': ni.type,
        'Grade': ni.grade,
        'FG (Ton)': ni.fgTon,
        'WIP (Ton)': ni.wipTon,
        'Total (Ton)': ni.totalTon,
        'Qty (Btg)': ni.qty ?? '',
        'Keterangan': ni.remarks || '',
      });
    }

    const pushLoo = (items: LooComparisonItem[], defaultType: 'ST' | 'LT') => {
      for (const l of items) {
        looRows.push({
          'Tanggal Snapshot': snapDate,
          'Tipe': l.type || defaultType,
          'No': l.no,
          'Customer': l.customer,
          'Ukuran': l.ukuran,
          'Kode Material': l.kodeMaterial,
          'Gudang': l.gudang || '',
          'Daftar Gudang': Array.isArray(l.gudangs) ? l.gudangs.join(', ') : '',
          'Grade': l.grade || '',
          'Prime (Ton)': l.primeTon ?? 0,
          'Grade C (Ton)': l.gradeCTon ?? 0,
          'Grade E (Ton)': l.gradeETon ?? 0,
          'FG (Ton)': l.fgTon,
          'WIP (Ton)': l.wipTon,
          'Total Stock (Ton)': l.totalStockTon,
          'Target LOO (Ton)': l.looTon,
          'Pemenuhan (%)': l.persenFulfillment,
          'Pemenuhan Prime (%)': l.primeFulfillment ?? 0,
          'FG Qty (Btg)': l.fgQty ?? 0,
          'WIP Qty (Btg)': l.wipQty ?? 0,
          'Total Qty (Btg)': l.totalQty ?? 0,
          'Target LOO Qty (Btg)': l.looQty ?? 0,
          'Breakdown Gudang': l.gudangBreakdown ? JSON.stringify(l.gudangBreakdown) : '{}',
        });
      }
    };
    pushLoo(snap.looSTData || [], 'ST');
    pushLoo(snap.looLTData || [], 'LT');

    for (const u of snap.unfifoData || []) {
      unfifoRows.push({
        'Tanggal Snapshot': snapDate,
        'Gudang': u.gudang,
        'Kode Material': u.kodeMaterial,
        'Ukuran': u.ukuran,
        'Customer': u.customer,
        'Batch Lama': u.batchOld,
        'Batch Baru': u.batchNew,
        'Tanggal Lama': u.dateOld,
        'Tanggal Baru': u.dateNew,
        'Qty Lama (Btg)': u.qtyOld,
        'Tonase Lama (Ton)': u.tonaseOld,
        'Aging (Hari)': u.agingDays,
      });
    }

    for (const uc of snap.unfifoCoilData || []) {
      unfifoCoilRows.push({
        'Tanggal Snapshot': snapDate,
        'Gudang': uc.gudang,
        'Kode Material': uc.kodeMaterial,
        'Specification': uc.specification,
        'Manufaktur': uc.manufaktur,
        'Batch': uc.batch,
        'Tebal': uc.tebal,
        'Lebar': uc.lebar,
        'Qty (Roll)': uc.qtyRoll,
        'Tonase (Ton)': uc.tonase,
        'Incoming Date': uc.incDate,
        'Status UNFIFO': uc.unfifoStatus,
        'Issue Note': uc.issueNote || '',
      });
    }

    for (const up of snap.unfifoPipeData || []) {
      unfifoPipeRows.push({
        'Tanggal Snapshot': snapDate,
        'Gudang': up.gudang,
        'Kode Material': up.kodeMaterial,
        'Ukuran': up.ukuran,
        'Customer': up.customer,
        'Batch': up.batch,
        'Tahun Produksi': up.prodYear || '',
        'Qty (Btg)': up.qtyBtg,
        'Tonase (Ton)': up.tonase,
        'Incoming Date': up.incDate,
        'Proses': up.processType || '',
        'Status UNFIFO': up.unfifoStatus,
        'Issue Note': up.issueNote || '',
      });
    }

    for (const dp of snap.damagedPackagingData || []) {
      damagedPkgRows.push({
        'Tanggal Snapshot': snapDate,
        'ID Item': dp.id,
        'No': dp.no ?? '',
        'Package No': dp.packageNo,
        'Serial No': dp.serialNo,
        'Plant': dp.plant,
        'Customer': dp.customer,
        'User Scan': dp.userScan,
        'Tgl Scan In': dp.tglScanIn,
        'Jam Scan In': dp.jamScanIn,
        'Kondisi': dp.kondisi,
        'Slot': dp.slot || '',
        'Kaki': dp.kaki || '',
        'Rangka': dp.rangka || '',
        'Pengait': dp.pengait || '',
        'Dinding': dp.dinding || '',
        'Label Item': dp.labelItem || '',
        'Limbah': dp.limbah || '',
        'Kategori Defect': dp.defectCategory || '',
      });
    }

    (snap.ncProgressData || []).forEach((it, idx) => {
      const txId = it.id || `${it.materialDocument || ''}_${it.materialDocItem || idx}_${it.movementType || ''}`;
      uniqueNcMap.set(txId, { snapDate, tx: it });
    });

    for (const st of snap.stoData || []) {
      stoRows.push({
        'Tanggal Snapshot': snapDate,
        'ID': st.id,
        'Label ID': st.labelId,
        'Plant': st.plant,
        'Gudang': st.gudang,
        'SLoc': st.sloc,
        'Kode Material': st.material,
        'Deskripsi Material': st.materialDescription || '',
        'Ukuran': st.ukuran || '',
        'Batch': st.batch,
        'SAP Initial Qty': st.sapInitialQty,
        'UoM': st.uom,
        'Qty STO': st.qtySTO,
        'KG STO': st.kgSTO,
        'Additional STO': st.additionalSTO,
        'KG Additional STO': st.kgAdditionalSTO,
        'KG Difference Awal': st.kgDifference,
        'Diff Qty Awal': st.differencesQty,
        'Mutasi IN (Qty)': st.qtyIn,
        'Mutasi IN (KG)': st.kgIn,
        'Mutasi OUT (Qty)': st.qtyOut,
        'Mutasi OUT (KG)': st.kgOut,
        'SAP Final Qty': st.sapFinalQty,
        'Actual Final Qty': st.actualFinalQty,
        'Diff Final Qty': st.differencesFinalQty,
        'Diff Sign': st.diffSign,
        'Selisih KG Final': st.kgDiffFinal,
        'Selisih Ton Final': st.tonDiffFinal,
        'Status': st.status,
        'Remarks': st.remarks || '',
      });
    }

    for (const a of snap.auditSLocData || []) {
      auditSlocRows.push({
        'Tanggal Snapshot': snapDate,
        'ID': a.id,
        'Label': a.label,
        'Label ID': a.labelId || '',
        'Plant': a.plant,
        'Gudang': a.gudang,
        'SLoc': a.sloc,
        'Kode Material': a.material,
        'Deskripsi Material': a.materialDescription || '',
        'Ukuran': a.ukuran || '',
        'Batch': a.batch,
        'SAP Initial Qty': a.sapInitialQty,
        'EOM Weight (KG)': a.eomWeight,
        'Qty Audit': a.qtyAudit,
        'KG Audit': a.kgAudit,
        'Diff KG Audit': a.diffKgAudit,
        'Diff Qty Initial': a.diffQtyInitial,
        'SAP Final Qty': a.sapFinalQty,
        'Actual Final Qty': a.actualFinalQty,
        'Diff Audit Final Qty': a.diffAuditFinalQty,
        'Diff Sign': a.diffSign,
        'Selisih KG Final': a.kgDiffFinal,
        'Selisih Ton Final': a.tonDiffFinal,
        'Status': a.status,
        'UoM': a.uom || '',
        'Remarks': a.remarks || '',
      });
    }

    for (const [gudang, list] of Object.entries(snap.customerBreakdown || {})) {
      if (!Array.isArray(list)) continue;
      for (const item of list) {
        custBreakdownRows.push({
          'Tanggal Snapshot': snapDate,
          'Gudang': gudang,
          'Customer': item.customer,
          'Qty (Btg)': item.qty,
          'Tonase (Ton)': item.tonase,
        });
      }
    }
  }

  const ncProgressRows: Record<string, unknown>[] = [];
  for (const { snapDate, tx } of uniqueNcMap.values()) {
    ncProgressRows.push({
      'Tanggal Snapshot Sumber': snapDate,
      'ID Transaksi': tx.id,
      'Entry Date': tx.entryDate,
      'Time of Entry': tx.timeOfEntry || '',
      'Plant': tx.plant,
      'SLoc': tx.storageLocation,
      'Posting Date': tx.postingDate,
      'Movement Type': tx.movementType,
      'Tipe Transaksi': tx.transactionType,
      'Customer': tx.customer || '',
      'Purchase Order': tx.purchaseOrder || '',
      'Order': tx.order || '',
      'Work Center': tx.workCenter || '',
      'Material': tx.material,
      'Material Description': tx.materialDescription,
      'Batch': tx.batch,
      'Qty in Un of Entry': tx.qtyInUnOfEntry,
      'Quantity (KG)': tx.quantity,
      'Amount in LC': tx.amountInLC ?? 0,
      'Document Header Text': tx.documentHeaderText || '',
      'Material Document': tx.materialDocument,
      'Material Doc Item': tx.materialDocItem,
      'Reference': tx.reference || '',
      'GR/GI Slip': tx.grGiSlip || '',
      'User Name': tx.userName,
      'Text': tx.text || '',
      'Unloading Point': tx.unloadingPoint || '',
      'Sales Order': tx.salesOrder || '',
      'Sales Order Item': tx.salesOrderItem || '',
      'KG GI': tx.kgGI,
      'KG GR': tx.kgGR,
      'No NCR': tx.ncrNumber || '',
      'Problem Remark': tx.problemRemark || '',
    });
  }

  const incomingPkgRows = (payload.incomingPackaging || []).map((ip) => ({
    'Tanggal Incoming': ip.tglIncoming || '',
    'ID': ip.id,
    'Customer': ip.customer,
    'Tipe Packaging': ip.type,
    'Qty Box Kirim/Hari': ip.qtyBoxKirimHari ?? '',
    'Stock Aktual Internal': ip.stockAktualInternal,
    'Out Qty': ip.outQty,
    'In Qty': ip.inQty,
    'Stock Saat Ini': ip.stockSaatIni,
    'Status': ip.statusKategori || '',
    'NG Slot': ip.detailNG?.slot ?? 0,
    'NG Kaki': ip.detailNG?.kaki ?? 0,
    'NG Dinding': ip.detailNG?.dinding ?? 0,
    'NG Rangka': ip.detailNG?.rangka ?? 0,
    'Keterangan': ip.keterangan || '',
  }));

  const prodRows = (payload.productivityRecords || []).map((r) => ({
    'Mode Tanggal': r.dateMode,
    'Tanggal': r.tanggal,
    'Shift': r.shift,
    'Gudang': r.gudang,
    'HH Masuk (KG)': r.hhInKg,
    'HH Keluar (KG)': r.hhOutKg,
    'HH Masuk (Tx)': r.hhInTx,
    'HH Keluar (Tx)': r.hhOutTx,
    'All Masuk (KG)': r.allInKg,
    'All Keluar (KG)': r.allOutKg,
    'All Masuk (Tx)': r.allInTx,
    'All Keluar (Tx)': r.allOutTx,
    'Raw Abs (KG)': r.rawAbsKg,
    'Raw Tx': r.rawTx,
    'Coil (KG)': r.coilKg,
    'Strip (KG)': r.stripKg,
    'Pipa (KG)': r.pipaKg,
  }));

  const prodHourlyRows = (payload.productivityHourly || []).map((h) => ({
    'Mode Tanggal': h.dateMode,
    'Tanggal': h.tanggal,
    'Shift': h.shift,
    'Jam': h.hour,
    'Gudang': h.gudang,
    'HH Tx': h.hhTx,
    'All Tx': h.allTx,
    'HH Tonase (KG)': h.hhKg,
  }));

  const rawByModule: Record<BackupModuleId, Record<string, unknown>[]> = {
    pipe: pipeRows,
    fast_slow: fastSlowRows,
    coil_strip: coilRows,
    nc_warehouse: ncWhRows,
    nc_items: ncItemRows,
    loo: looRows,
    unfifo: unfifoRows,
    unfifo_coil: unfifoCoilRows,
    unfifo_pipe: unfifoPipeRows,
    damaged_pkg: damagedPkgRows,
    incoming_pkg: incomingPkgRows,
    nc_progress: ncProgressRows,
    sto: stoRows,
    audit_sloc: auditSlocRows,
    productivity: prodRows,
    productivity_hourly: prodHourlyRows,
    customer_breakdown: custBreakdownRows,
  };

  const tables: BuiltBackupTable[] = [];
  const summaryRows: Record<string, unknown>[] = [];

  for (const meta of BACKUP_MODULES) {
    if (allowed && !allowed.has(meta.id)) continue;
    const raw = rawByModule[meta.id] || [];
    const rows = sanitizeTableData(raw);
    summaryRows.push({
      'Periode Bulan': payload.month,
      'Label Bulan': payload.label,
      'Tanggal Export': payload.exportedAt,
      'Modul Data': meta.label,
      'Nama Sheet': meta.sheetName,
      'File CSV': meta.csvFileName,
      'Jumlah Baris': rows.length,
      'Status': rows.length > 0 ? 'Tersedia' : 'Kosong',
    });
    if (rows.length > 0) {
      tables.push({ meta, rows });
    }
  }

  return {
    summaryRows: sanitizeTableData(summaryRows),
    tables,
  };
}

function escapeCsvCell(val: unknown): string {
  if (val === null || val === undefined) return '';
  const str = typeof val === 'object' ? JSON.stringify(val) : String(val);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function rowsToCsv(rows: Record<string, unknown>[]): string {
  if (!rows || rows.length === 0) return '\uFEFF';
  const headerSet = new Set<string>();
  for (const row of rows) {
    Object.keys(row).forEach((k) => headerSet.add(k));
  }
  const headers = Array.from(headerSet);
  const lines = [headers.map(escapeCsvCell).join(',')];
  for (const row of rows) {
    lines.push(headers.map((h) => escapeCsvCell(row[h])).join(','));
  }
  return `\uFEFF${lines.join('\r\n')}`;
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

/** Membuat archive PKZIP (Store method 0) murni di memory tanpa dependensi eksternal. */
export function createZipBytesFromEntries(
  entries: Array<{ name: string; data: Uint8Array }>
): Uint8Array {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  const now = new Date();
  const dosTime =
    ((now.getHours() & 0x1f) << 11) |
    ((now.getMinutes() & 0x3f) << 5) |
    ((now.getSeconds() >> 1) & 0x1f);
  const dosDate =
    (((Math.max(1980, now.getFullYear()) - 1980) & 0x7f) << 9) |
    (((now.getMonth() + 1) & 0x0f) << 5) |
    (now.getDate() & 0x1f);

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    const crc = crc32(entry.data);
    const size = entry.data.length;

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    lv.setUint16(8, 0, true); // Store (no compression)
    lv.setUint16(10, dosTime, true);
    lv.setUint16(12, dosDate, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);

    localParts.push(localHeader, entry.data);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, dosTime, true);
    cv.setUint16(14, dosDate, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    centralHeader.set(nameBytes, 46);

    centralParts.push(centralHeader);
    offset += localHeader.length + size;
  }

  const centralDirSize = centralParts.reduce((s, p) => s + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralDirSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalSize = offset + centralDirSize + eocd.length;
  const result = new Uint8Array(totalSize);
  let pos = 0;
  for (const p of localParts) {
    result.set(p, pos);
    pos += p.length;
  }
  for (const p of centralParts) {
    result.set(p, pos);
    pos += p.length;
  }
  result.set(eocd, pos);
  return result;
}

function fitSheetColumns(ws: XLSX.WorkSheet, rows: Record<string, unknown>[]) {
  if (!rows || rows.length === 0) return;
  const headers = Object.keys(rows[0]);
  const sample = rows.slice(0, 80);
  ws['!cols'] = headers.map((h) => {
    let maxW = h.length;
    for (const r of sample) {
      const len = String(r[h] ?? '').length;
      if (len > maxW) maxW = len;
    }
    return { wch: Math.min(44, Math.max(12, maxW + 2)) };
  });
}

export function buildMonthlyBackupWorkbook(
  payload: MonthlyBackupPayload,
  selectedModules?: BackupModuleId[]
): XLSX.WorkBook {
  const { summaryRows, tables } = buildMonthlyBackupTables(payload, selectedModules);
  const wb = XLSX.utils.book_new();

  const summarySheet = XLSX.utils.json_to_sheet(summaryRows);
  fitSheetColumns(summarySheet, summaryRows);
  XLSX.utils.book_append_sheet(wb, summarySheet, 'Ringkasan Backup');

  for (const tbl of tables) {
    const ws = XLSX.utils.json_to_sheet(tbl.rows);
    fitSheetColumns(ws, tbl.rows);
    XLSX.utils.book_append_sheet(wb, ws, tbl.meta.sheetName);
  }

  return wb;
}

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadMonthlyBackupExcel(
  payload: MonthlyBackupPayload,
  selectedModules?: BackupModuleId[]
): { sheetCount: number; totalRows: number } {
  const wb = buildMonthlyBackupWorkbook(payload, selectedModules);
  const { tables } = buildMonthlyBackupTables(payload, selectedModules);
  XLSX.writeFile(wb, `Backup_SPINDO_${payload.month}.xlsx`);
  return {
    sheetCount: tables.length + 1,
    totalRows: tables.reduce((s, t) => s + t.rows.length, 0),
  };
}

export function downloadMonthlyBackupCsvZip(
  payload: MonthlyBackupPayload,
  selectedModules?: BackupModuleId[]
): { fileCount: number; totalRows: number } {
  const { summaryRows, tables } = buildMonthlyBackupTables(payload, selectedModules);
  const encoder = new TextEncoder();
  const entries: Array<{ name: string; data: Uint8Array }> = [
    { name: '00_Ringkasan_Backup.csv', data: encoder.encode(rowsToCsv(summaryRows)) },
  ];
  for (const tbl of tables) {
    entries.push({
      name: tbl.meta.csvFileName,
      data: encoder.encode(rowsToCsv(tbl.rows)),
    });
  }
  const zipBytes = createZipBytesFromEntries(entries);
  const blob = new Blob([zipBytes.buffer as ArrayBuffer], { type: 'application/zip' });
  triggerBlobDownload(blob, `Backup_SPINDO_${payload.month}_CSV.zip`);
  return {
    fileCount: entries.length,
    totalRows: tables.reduce((s, t) => s + t.rows.length, 0),
  };
}

export function downloadSingleModuleCsv(
  month: string,
  csvFileName: string,
  rows: Record<string, unknown>[]
) {
  const csvText = rowsToCsv(rows);
  const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8;' });
  triggerBlobDownload(blob, `Backup_SPINDO_${month}_${csvFileName}`);
}

// =============================================================================
// PARSER & RECONSTRUCTOR UNTUK RESTORE DARI BACKUP (.xlsx / .zip / .csv)
// =============================================================================

export interface ParsedMonthlyBackupResult {
  payload: MonthlyBackupPayload;
  detectedModules: BackupModuleId[];
  moduleRowCounts: Partial<Record<BackupModuleId, number>>;
  totalRows: number;
  sourceFormat: 'xlsx' | 'zip' | 'csv';
  sourceFileName: string;
}

const MONTH_ID_NAMES = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
];

function formatMonthLabelSafe(ym: string): string {
  const m = ym.match(/^(\d{4})-(0[1-9]|1[0-2])$/);
  if (!m) return ym;
  const idx = parseInt(m[2], 10) - 1;
  return `${MONTH_ID_NAMES[idx] || m[2]} ${m[1]}`;
}

export function extractMonthFromDateStr(val: unknown): string | null {
  if (!val) return null;
  const s = String(val).trim().replace(/^snap_/, '');
  if (!s) return null;

  const iso = s.match(/^(\d{4})[./-](\d{1,2})(?:[./-](\d{1,2}))?/);
  if (iso) {
    const m = iso[2].padStart(2, '0');
    const ym = `${iso[1]}-${m}`;
    return /^\d{4}-(0[1-9]|1[0-2])$/.test(ym) ? ym : null;
  }

  const dmy = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})/);
  if (dmy) {
    const m = dmy[2].padStart(2, '0');
    const ym = `${dmy[3]}-${m}`;
    return /^\d{4}-(0[1-9]|1[0-2])$/.test(ym) ? ym : null;
  }

  return null;
}

/** Mengembalikan string literal asli yang di-escape oleh sanitizeFormulaValue (CWE-1236). */
export function unescapeFormulaValue<T>(val: T): T {
  if (typeof val !== 'string') return val;
  if (/^'\s*[=+@\-\t\r]/.test(val)) {
    return val.slice(1) as unknown as T;
  }
  return val;
}

function toStr(val: unknown): string {
  const v = unescapeFormulaValue(val);
  if (v === null || v === undefined) return '';
  return String(v);
}

function toTrimStr(val: unknown): string {
  return toStr(val).trim();
}

function toNum(val: unknown, fallback = 0): number {
  const v = unescapeFormulaValue(val);
  if (typeof v === 'number') return Number.isFinite(v) ? v : fallback;
  if (v === null || v === undefined) return fallback;
  const s = String(v).trim();
  if (!s) return fallback;
  const n = Number(s);
  return Number.isFinite(n) ? n : fallback;
}

function toOptNum(val: unknown): number | undefined {
  const v = unescapeFormulaValue(val);
  if (v === null || v === undefined) return undefined;
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
  const s = String(v).trim();
  if (!s) return undefined;
  const n = Number(s);
  return Number.isFinite(n) ? n : undefined;
}

function toNgValue(val: unknown): number | string {
  const v = unescapeFormulaValue(val);
  if (v === null || v === undefined) return '-';
  if (typeof v === 'number') return Number.isFinite(v) ? v : '-';
  const s = String(v).trim();
  if (!s) return '-';
  if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s);
  return s;
}

function parseJsonObjectSafe<T>(val: unknown, fallback: T): T {
  const v = unescapeFormulaValue(val);
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    return v as T;
  }
  if (typeof v !== 'string') return fallback;
  const trimmed = v.trim();
  if (!trimmed || trimmed === '{}') return fallback;
  try {
    const parsed = JSON.parse(trimmed);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as T;
    }
  } catch {
    // ignore malformed JSON
  }
  return fallback;
}

function normalizeIsoDate(val: unknown): string {
  const v = unescapeFormulaValue(val);
  if (v === null || v === undefined) return '';
  if (v instanceof Date && !isNaN(v.getTime())) {
    const y = v.getFullYear();
    const m = String(v.getMonth() + 1).padStart(2, '0');
    const d = String(v.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  if (typeof v === 'number' && Number.isFinite(v) && v > 20000 && v < 80000) {
    const utcDays = Math.floor(v - 25569);
    const dt = new Date(utcDays * 86400 * 1000);
    const y = dt.getUTCFullYear();
    const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
    const d = String(dt.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  const s = String(v).trim().replace(/^snap_/, '');
  if (!s) return '';
  const iso = s.match(/^(\d{4})[./-](\d{1,2})[./-](\d{1,2})/);
  if (iso) {
    const m = parseInt(iso[2], 10);
    const d = parseInt(iso[3], 10);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${iso[1]}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }
  const dmy = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})/);
  if (dmy) {
    const d = parseInt(dmy[1], 10);
    const m = parseInt(dmy[2], 10);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${dmy[3]}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }
  return '';
}

export function detectBackupModuleFromFileName(fileName: string): BackupModuleId | null {
  const base = (fileName.split(/[\\/]/).pop() || fileName).toLowerCase();
  for (const mod of BACKUP_MODULES) {
    if (base === mod.csvFileName.toLowerCase() || base.endsWith(`_${mod.csvFileName.toLowerCase()}`)) {
      return mod.id;
    }
  }
  for (const mod of BACKUP_MODULES) {
    const stem = mod.csvFileName.replace(/^\d+_/, '').replace(/\.csv$/i, '').toLowerCase();
    if (base.includes(stem)) return mod.id;
  }
  return null;
}

/** Parser CSV RFC-4180 lengkap (mendukung UTF-8 BOM, tanda kutip ganda, dan newline di dalam sel). */
export function parseCsvToRows(csvText: string): Record<string, string>[] {
  const text = csvText.startsWith('\uFEFF') ? csvText.slice(1) : csvText;
  if (!text.trim()) return [];

  const parsedRows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i += 1;
      row.push(cell);
      parsedRows.push(row);
      row = [];
      cell = '';
    } else if (ch === '\n') {
      row.push(cell);
      parsedRows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    parsedRows.push(row);
  }

  const nonEmpty = parsedRows.filter((r) => r.some((c) => c !== ''));
  if (nonEmpty.length < 2) return [];

  const headers = nonEmpty[0].map((h, idx) => h.trim() || `col_${idx}`);
  const result: Record<string, string>[] = [];

  for (let r = 1; r < nonEmpty.length; r++) {
    const values = nonEmpty[r];
    if (values.every((v) => v === '')) continue;
    const obj: Record<string, string> = {};
    for (let c = 0; c < headers.length; c++) {
      obj[headers[c]] = values[c] ?? '';
    }
    result.push(obj);
  }

  return result;
}

/** Membaca arsip PKZIP (Store method 0 dan Deflate method 8) tanpa dependensi eksternal. */
export async function extractZipEntries(
  bytes: Uint8Array
): Promise<Array<{ name: string; data: Uint8Array }>> {
  if (bytes.length < 22) {
    throw new Error('File ZIP terlalu kecil atau rusak.');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const minPos = Math.max(0, bytes.length - 65557);
  let eocdPos = -1;
  for (let i = bytes.length - 22; i >= minPos; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdPos = i;
      break;
    }
  }
  if (eocdPos < 0) {
    throw new Error('Format arsip ZIP tidak valid (EOCD header tidak ditemukan).');
  }

  const totalEntries = view.getUint16(eocdPos + 10, true);
  const cdSize = view.getUint32(eocdPos + 12, true);
  const cdOffset = view.getUint32(eocdPos + 16, true);
  if (cdOffset + cdSize > bytes.length) {
    throw new Error('Header direktori file ZIP terpotong atau rusak.');
  }

  const decoder = new TextDecoder('utf-8');
  const entries: Array<{ name: string; data: Uint8Array }> = [];
  let pos = cdOffset;

  for (let idx = 0; idx < totalEntries && pos + 46 <= cdOffset + cdSize; idx++) {
    if (view.getUint32(pos, true) !== 0x02014b50) {
      throw new Error('Struktur Central Directory ZIP tidak valid.');
    }
    const method = view.getUint16(pos + 10, true);
    const compressedSize = view.getUint32(pos + 20, true);
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    const localOffset = view.getUint32(pos + 42, true);
    const name = decoder.decode(bytes.subarray(pos + 46, pos + 46 + nameLen));
    pos += 46 + nameLen + extraLen + commentLen;

    if (name.endsWith('/')) continue;

    if (localOffset + 30 > bytes.length || view.getUint32(localOffset, true) !== 0x04034b50) {
      throw new Error(`Local header ZIP tidak valid untuk "${name}".`);
    }
    const localNameLen = view.getUint16(localOffset + 26, true);
    const localExtraLen = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > bytes.length) {
      throw new Error(`Data ZIP terpotong untuk "${name}".`);
    }

    const sliceCopy = new Uint8Array(compressedSize);
    sliceCopy.set(bytes.subarray(dataStart, dataEnd));

    if (method === 0) {
      entries.push({ name, data: sliceCopy });
    } else if (method === 8) {
      if (typeof DecompressionStream === 'undefined') {
        throw new Error(`File "${name}" memakai kompresi Deflate yang tidak didukung browser ini.`);
      }
      const ds = new DecompressionStream('deflate-raw');
      const ab = await new Response(
        new Blob([sliceCopy.buffer as ArrayBuffer]).stream().pipeThrough(ds)
      ).arrayBuffer();
      entries.push({ name, data: new Uint8Array(ab) });
    } else {
      throw new Error(`Metode kompresi ZIP (${method}) pada "${name}" tidak didukung.`);
    }
  }

  return entries;
}

export function parseMonthlyBackupFromTables(
  tablesByModule: Partial<Record<BackupModuleId, Record<string, unknown>[]>>,
  options?: {
    summaryRows?: Record<string, unknown>[];
    sourceFormat?: 'xlsx' | 'zip' | 'csv';
    sourceFileName?: string;
  }
): ParsedMonthlyBackupResult {
  const snapshotMap = new Map<string, MonthlyBackupSnapshotData>();
  const ensureSnap = (isoDate: string, lastUpdated?: string): MonthlyBackupSnapshotData => {
    const key = `snap_${isoDate}`;
    let snap = snapshotMap.get(key);
    if (!snap) {
      snap = {
        snapshotKey: key,
        date: isoDate,
        lastUpdated: lastUpdated || '',
        pipeCapacities: [],
        fastSlowData: [],
        coilStripData: [],
        ncWarehouseData: [],
        ncItems: [],
        looSTData: [],
        looLTData: [],
        unfifoData: [],
        unfifoCoilData: [],
        unfifoPipeData: [],
        damagedPackagingData: [],
        ncProgressData: [],
        stoData: [],
        auditSLocData: [],
        customerBreakdown: {},
      };
      snapshotMap.set(key, snap);
    } else if (lastUpdated && !snap.lastUpdated) {
      snap.lastUpdated = lastUpdated;
    }
    return snap;
  };

  let fallbackMonth = '';
  const summaryMonth = toTrimStr(options?.summaryRows?.[0]?.['Periode Bulan']);
  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(summaryMonth)) {
    fallbackMonth = summaryMonth;
  } else if (options?.sourceFileName) {
    const fnMatch = options.sourceFileName.match(/(\d{4}-(0[1-9]|1[0-2]))/);
    if (fnMatch) fallbackMonth = fnMatch[1];
  }

  const pipeRows = tablesByModule.pipe || [];
  for (const r of pipeRows) {
    const dt = normalizeIsoDate(r['Tanggal Snapshot']);
    if (!dt) continue;
    const snap = ensureSnap(dt, toTrimStr(r['Last Updated']));
    snap.pipeCapacities.push({
      gudang: toTrimStr(r['Gudang']),
      kapasitas: toNum(r['Kapasitas (Ton)']),
      stock: toNum(r['Total Stock (Ton)']),
      persenTerisi: toNum(r['Terisi (%)']),
      selisih: toNum(r['Selisih Kapasitas (Ton)']),
      wipLt: toNum(r['WIP LT (Ton)']),
      fgLt: toNum(r['FG LT (Ton)']),
      wipSt: toNum(r['WIP ST (Ton)']),
      fgSt: toNum(r['FG ST (Ton)']),
      customerStock: toNum(r['Stock Customer (Ton)']),
      freeStock: toNum(r['Free Stock (Ton)']),
      persenFreeStock: toNum(r['Free Stock (%)']),
    });
  }

  const fastSlowRows = tablesByModule.fast_slow || [];
  for (const r of fastSlowRows) {
    const dt = normalizeIsoDate(r['Tanggal Snapshot']);
    if (!dt) continue;
    const snap = ensureSnap(dt);
    const yearlySlow = parseJsonObjectSafe<Record<string, number>>(r['Rincian Tahunan Slow'], {});
    snap.fastSlowData.push({
      gudang: toTrimStr(r['Gudang']),
      fastTon: toNum(r['Fast (Ton)']),
      fastPersen: toNum(r['Fast (%)']),
      slowTon: toNum(r['Slow (Ton)']),
      slowPersen: toNum(r['Slow (%)']),
      totalTon: toNum(r['Total (Ton)']),
      fgLtSlow: toNum(r['FG LT Slow (Ton)']),
      fgStSlow: toNum(r['FG ST Slow (Ton)']),
      wipLtSlow: toNum(r['WIP LT Slow (Ton)']),
      wipStSlow: toNum(r['WIP ST Slow (Ton)']),
      yearlySlowTon: Object.keys(yearlySlow).length > 0 ? yearlySlow : undefined,
    });
  }

  const coilRows = tablesByModule.coil_strip || [];
  for (const r of coilRows) {
    const dt = normalizeIsoDate(r['Tanggal Snapshot']);
    if (!dt) continue;
    const snap = ensureSnap(dt);
    snap.coilStripData.push({
      gudang: toTrimStr(r['Gudang']),
      area: toTrimStr(r['Area']),
      coilQty: toNum(r['Coil Qty (Roll)']),
      coilTon: toNum(r['Coil (Ton)']),
      stripQty: toNum(r['Strip Qty (Roll)']),
      stripTon: toNum(r['Strip (Ton)']),
      totalQty: toNum(r['Total Qty (Roll)']),
      totalTon: toNum(r['Total Tonase (Ton)']),
      kapasitas: toNum(r['Kapasitas (Ton)']),
      persenTerisi: toNum(r['Terisi (%)']),
    });
  }

  const ncWhRows = tablesByModule.nc_warehouse || [];
  for (const r of ncWhRows) {
    const dt = normalizeIsoDate(r['Tanggal Snapshot']);
    if (!dt) continue;
    const snap = ensureSnap(dt);
    snap.ncWarehouseData.push({
      gudang: toTrimStr(r['Gudang']),
      prime: toNum(r['Prime (Ton)']),
      gradeE: toNum(r['Grade E (Ton)']),
      gradeC: toNum(r['Grade C (Ton)']),
      persenGradeE: toNum(r['Grade E (%)']),
      qty: toOptNum(r['Qty Total (Btg)']),
      qtyLt: toOptNum(r['Qty LT (Btg)']),
      qtySt: toOptNum(r['Qty ST (Btg)']),
    });
  }

  const ncItemRows = tablesByModule.nc_items || [];
  for (let i = 0; i < ncItemRows.length; i++) {
    const r = ncItemRows[i];
    const dt = normalizeIsoDate(r['Tanggal Snapshot']);
    if (!dt) continue;
    const snap = ensureSnap(dt);
    const rawType = toTrimStr(r['Tipe']).toUpperCase();
    snap.ncItems.push({
      id: toTrimStr(r['ID Item']) || `nc-${dt}-${i + 1}`,
      noNC: toTrimStr(r['No NC']) || undefined,
      gudang: toTrimStr(r['Gudang']),
      ukuran: toStr(r['Ukuran']),
      customer: toStr(r['Customer']),
      kodeMaterial: toTrimStr(r['Kode Material']),
      type: rawType === 'ST' ? 'ST' : 'LT',
      grade: toTrimStr(r['Grade']),
      fgTon: toNum(r['FG (Ton)']),
      wipTon: toNum(r['WIP (Ton)']),
      totalTon: toNum(r['Total (Ton)']),
      qty: toOptNum(r['Qty (Btg)']),
      remarks: toStr(r['Keterangan']),
    });
  }

  const looRows = tablesByModule.loo || [];
  for (const r of looRows) {
    const dt = normalizeIsoDate(r['Tanggal Snapshot']);
    if (!dt) continue;
    const snap = ensureSnap(dt);
    const looType = toTrimStr(r['Tipe']).toUpperCase() === 'ST' ? 'ST' : 'LT';
    const rawGrade = toTrimStr(r['Grade']);
    const validGrade =
      rawGrade === 'PRIME' || rawGrade === 'Grade C' || rawGrade === 'Grade E' || rawGrade === 'Campur'
        ? rawGrade
        : undefined;
    const gudangsRaw = toTrimStr(r['Daftar Gudang']);
    const gudangsList = gudangsRaw
      ? gudangsRaw.split(',').map((s) => s.trim()).filter(Boolean)
      : [];
    const breakdown = parseJsonObjectSafe<NonNullable<LooComparisonItem['gudangBreakdown']>>(
      r['Breakdown Gudang'],
      {}
    );
    const item: LooComparisonItem = {
      no: toNum(r['No']),
      type: looType,
      customer: toStr(r['Customer']),
      ukuran: toStr(r['Ukuran']),
      kodeMaterial: toTrimStr(r['Kode Material']),
      gudang: toTrimStr(r['Gudang']) || undefined,
      gudangs: gudangsList.length > 0 ? gudangsList : undefined,
      grade: validGrade,
      primeTon: toNum(r['Prime (Ton)']),
      gradeCTon: toNum(r['Grade C (Ton)']),
      gradeETon: toNum(r['Grade E (Ton)']),
      fgTon: toNum(r['FG (Ton)']),
      wipTon: toNum(r['WIP (Ton)']),
      totalStockTon: toNum(r['Total Stock (Ton)']),
      looTon: toNum(r['Target LOO (Ton)']),
      persenFulfillment: toNum(r['Pemenuhan (%)']),
      primeFulfillment: toNum(r['Pemenuhan Prime (%)']),
      fgQty: toNum(r['FG Qty (Btg)']),
      wipQty: toNum(r['WIP Qty (Btg)']),
      totalQty: toNum(r['Total Qty (Btg)']),
      looQty: toNum(r['Target LOO Qty (Btg)']),
      gudangBreakdown: Object.keys(breakdown).length > 0 ? breakdown : undefined,
    };
    if (looType === 'ST') {
      snap.looSTData.push(item);
    } else {
      snap.looLTData.push(item);
    }
  }

  const unfifoRows = tablesByModule.unfifo || [];
  for (const r of unfifoRows) {
    const dt = normalizeIsoDate(r['Tanggal Snapshot']);
    if (!dt) continue;
    ensureSnap(dt).unfifoData.push({
      gudang: toTrimStr(r['Gudang']),
      kodeMaterial: toTrimStr(r['Kode Material']),
      ukuran: toStr(r['Ukuran']),
      customer: toStr(r['Customer']),
      batchOld: toTrimStr(r['Batch Lama']),
      batchNew: toTrimStr(r['Batch Baru']),
      dateOld: toTrimStr(r['Tanggal Lama']),
      dateNew: toTrimStr(r['Tanggal Baru']),
      qtyOld: toNum(r['Qty Lama (Btg)']),
      tonaseOld: toNum(r['Tonase Lama (Ton)']),
      agingDays: toNum(r['Aging (Hari)']),
    });
  }

  const unfifoCoilRows = tablesByModule.unfifo_coil || [];
  for (const r of unfifoCoilRows) {
    const dt = normalizeIsoDate(r['Tanggal Snapshot']);
    if (!dt) continue;
    ensureSnap(dt).unfifoCoilData.push({
      gudang: toTrimStr(r['Gudang']),
      kodeMaterial: toTrimStr(r['Kode Material']),
      specification: toStr(r['Specification']),
      manufaktur: toStr(r['Manufaktur']),
      batch: toTrimStr(r['Batch']),
      tebal: toNum(r['Tebal']),
      lebar: toNum(r['Lebar']),
      qtyRoll: toNum(r['Qty (Roll)']),
      tonase: toNum(r['Tonase (Ton)']),
      incDate: toTrimStr(r['Incoming Date']),
      unfifoStatus: toTrimStr(r['Status UNFIFO']),
      issueNote: toStr(r['Issue Note']) || undefined,
    });
  }

  const unfifoPipeRows = tablesByModule.unfifo_pipe || [];
  for (const r of unfifoPipeRows) {
    const dt = normalizeIsoDate(r['Tanggal Snapshot']);
    if (!dt) continue;
    const rawProc = toTrimStr(r['Proses']).toUpperCase();
    ensureSnap(dt).unfifoPipeData.push({
      gudang: toTrimStr(r['Gudang']),
      kodeMaterial: toTrimStr(r['Kode Material']),
      ukuran: toStr(r['Ukuran']),
      customer: toStr(r['Customer']),
      batch: toTrimStr(r['Batch']),
      prodYear: toTrimStr(r['Tahun Produksi']) || undefined,
      qtyBtg: toNum(r['Qty (Btg)']),
      tonase: toNum(r['Tonase (Ton)']),
      incDate: toTrimStr(r['Incoming Date']),
      processType: rawProc === 'FG' || rawProc === 'WIP' ? rawProc : undefined,
      unfifoStatus: toTrimStr(r['Status UNFIFO']),
      issueNote: toStr(r['Issue Note']) || undefined,
    });
  }

  const damagedPkgRows = tablesByModule.damaged_pkg || [];
  for (let i = 0; i < damagedPkgRows.length; i++) {
    const r = damagedPkgRows[i];
    const dt = normalizeIsoDate(r['Tanggal Snapshot']);
    if (!dt) continue;
    ensureSnap(dt).damagedPackagingData.push({
      id: toTrimStr(r['ID Item']) || `dpkg-${dt}-${i + 1}`,
      no: toOptNum(r['No']),
      packageNo: toTrimStr(r['Package No']),
      serialNo: toTrimStr(r['Serial No']),
      plant: toTrimStr(r['Plant']),
      customer: toStr(r['Customer']),
      userScan: toTrimStr(r['User Scan']),
      tglScanIn: toTrimStr(r['Tgl Scan In']),
      jamScanIn: toTrimStr(r['Jam Scan In']),
      kondisi: toTrimStr(r['Kondisi']),
      slot: toTrimStr(r['Slot']) || undefined,
      kaki: toTrimStr(r['Kaki']) || undefined,
      rangka: toTrimStr(r['Rangka']) || undefined,
      pengait: toTrimStr(r['Pengait']) || undefined,
      dinding: toTrimStr(r['Dinding']) || undefined,
      labelItem: toTrimStr(r['Label Item']) || undefined,
      limbah: toTrimStr(r['Limbah']) || undefined,
      defectCategory: toTrimStr(r['Kategori Defect']) || undefined,
    });
  }

  const ncProgressRows = tablesByModule.nc_progress || [];
  for (let i = 0; i < ncProgressRows.length; i++) {
    const r = ncProgressRows[i];
    const dt =
      normalizeIsoDate(r['Tanggal Snapshot Sumber']) ||
      normalizeIsoDate(r['Tanggal Snapshot']) ||
      normalizeIsoDate(r['Posting Date']);
    if (!dt) continue;
    const rawTxType = toTrimStr(r['Tipe Transaksi']) as NCProgressTransactionType;
    const txType: NCProgressTransactionType = [
      'IN_NC',
      'OUT_REPAIR',
      'OUT_REPAIR_RETURN',
      'IN_OK_PRIME',
      'REJECT_REPAIR',
      'OTHER',
    ].includes(rawTxType)
      ? rawTxType
      : 'OTHER';
    ensureSnap(dt).ncProgressData.push({
      id: toTrimStr(r['ID Transaksi']) || `ncp-${dt}-${i + 1}`,
      entryDate: toTrimStr(r['Entry Date']),
      timeOfEntry: toTrimStr(r['Time of Entry']) || undefined,
      plant: toTrimStr(r['Plant']),
      storageLocation: toTrimStr(r['SLoc']),
      postingDate: toTrimStr(r['Posting Date']),
      movementType: toTrimStr(r['Movement Type']),
      transactionType: txType,
      customer: toStr(r['Customer']) || undefined,
      purchaseOrder: toTrimStr(r['Purchase Order']) || undefined,
      order: toTrimStr(r['Order']) || undefined,
      workCenter: toTrimStr(r['Work Center']) || undefined,
      material: toTrimStr(r['Material']),
      materialDescription: toStr(r['Material Description']),
      batch: toTrimStr(r['Batch']),
      qtyInUnOfEntry: toNum(r['Qty in Un of Entry']),
      quantity: toNum(r['Quantity (KG)']),
      amountInLC: toOptNum(r['Amount in LC']),
      documentHeaderText: toStr(r['Document Header Text']) || undefined,
      materialDocument: toTrimStr(r['Material Document']),
      materialDocItem: toTrimStr(r['Material Doc Item']),
      reference: toTrimStr(r['Reference']) || undefined,
      grGiSlip: toTrimStr(r['GR/GI Slip']) || undefined,
      userName: toTrimStr(r['User Name']),
      text: toStr(r['Text']) || undefined,
      unloadingPoint: toStr(r['Unloading Point']) || undefined,
      salesOrder: toTrimStr(r['Sales Order']) || undefined,
      salesOrderItem: toTrimStr(r['Sales Order Item']) || undefined,
      kgGI: toNum(r['KG GI']),
      kgGR: toNum(r['KG GR']),
      ncrNumber: toTrimStr(r['No NCR']) || undefined,
      problemRemark: toStr(r['Problem Remark']) || undefined,
    });
  }

  const stoRows = tablesByModule.sto || [];
  for (let i = 0; i < stoRows.length; i++) {
    const r = stoRows[i];
    const dt = normalizeIsoDate(r['Tanggal Snapshot']);
    if (!dt) continue;
    const rawStatus = toTrimStr(r['Status']) as STODifferenceStatus;
    const status: STODifferenceStatus =
      rawStatus === 'SESUAI' || rawStatus === 'SELISIH_MINUS' || rawStatus === 'SELISIH_PLUS'
        ? rawStatus
        : 'SESUAI';
    ensureSnap(dt).stoData.push({
      id: toTrimStr(r['ID']) || `sto-${dt}-${i + 1}`,
      labelId: toTrimStr(r['Label ID']),
      plant: toTrimStr(r['Plant']),
      gudang: toTrimStr(r['Gudang']),
      sloc: toTrimStr(r['SLoc']),
      material: toTrimStr(r['Kode Material']),
      materialDescription: toStr(r['Deskripsi Material']) || undefined,
      ukuran: toStr(r['Ukuran']) || undefined,
      batch: toTrimStr(r['Batch']),
      sapInitialQty: toNum(r['SAP Initial Qty']),
      uom: toTrimStr(r['UoM']),
      qtySTO: toNum(r['Qty STO']),
      kgSTO: toNum(r['KG STO']),
      additionalSTO: toNum(r['Additional STO']),
      kgAdditionalSTO: toNum(r['KG Additional STO']),
      kgDifference: toNum(r['KG Difference Awal']),
      differencesQty: toNum(r['Diff Qty Awal']),
      qtyIn: toNum(r['Mutasi IN (Qty)']),
      kgIn: toNum(r['Mutasi IN (KG)']),
      qtyOut: toNum(r['Mutasi OUT (Qty)']),
      kgOut: toNum(r['Mutasi OUT (KG)']),
      sapFinalQty: toNum(r['SAP Final Qty']),
      actualFinalQty: toNum(r['Actual Final Qty']),
      differencesFinalQty: toNum(r['Diff Final Qty']),
      diffSign: toTrimStr(r['Diff Sign']),
      kgDiffFinal: toNum(r['Selisih KG Final']),
      tonDiffFinal: toNum(r['Selisih Ton Final']),
      status,
      remarks: toStr(r['Remarks']) || undefined,
    });
  }

  const auditSlocRows = tablesByModule.audit_sloc || [];
  for (let i = 0; i < auditSlocRows.length; i++) {
    const r = auditSlocRows[i];
    const dt = normalizeIsoDate(r['Tanggal Snapshot']);
    if (!dt) continue;
    const rawStatus = toTrimStr(r['Status']) as AuditSLocDifferenceStatus;
    const status: AuditSLocDifferenceStatus =
      rawStatus === 'SESUAI' || rawStatus === 'SELISIH_MINUS' || rawStatus === 'SELISIH_PLUS'
        ? rawStatus
        : 'SESUAI';
    ensureSnap(dt).auditSLocData.push({
      id: toTrimStr(r['ID']) || `asloc-${dt}-${i + 1}`,
      label: toTrimStr(r['Label']),
      labelId: toTrimStr(r['Label ID']) || undefined,
      plant: toTrimStr(r['Plant']),
      gudang: toTrimStr(r['Gudang']),
      sloc: toTrimStr(r['SLoc']),
      material: toTrimStr(r['Kode Material']),
      materialDescription: toStr(r['Deskripsi Material']) || undefined,
      ukuran: toStr(r['Ukuran']) || undefined,
      batch: toTrimStr(r['Batch']),
      sapInitialQty: toNum(r['SAP Initial Qty']),
      eomWeight: toNum(r['EOM Weight (KG)']),
      qtyAudit: toNum(r['Qty Audit']),
      kgAudit: toNum(r['KG Audit']),
      diffKgAudit: toNum(r['Diff KG Audit']),
      diffQtyInitial: toNum(r['Diff Qty Initial']),
      sapFinalQty: toNum(r['SAP Final Qty']),
      actualFinalQty: toNum(r['Actual Final Qty']),
      diffAuditFinalQty: toNum(r['Diff Audit Final Qty']),
      diffSign: toTrimStr(r['Diff Sign']),
      kgDiffFinal: toNum(r['Selisih KG Final']),
      tonDiffFinal: toNum(r['Selisih Ton Final']),
      status,
      uom: toTrimStr(r['UoM']) || undefined,
      remarks: toStr(r['Remarks']) || undefined,
    });
  }

  const custBreakdownRows = tablesByModule.customer_breakdown || [];
  for (const r of custBreakdownRows) {
    const dt = normalizeIsoDate(r['Tanggal Snapshot']);
    if (!dt) continue;
    const gudang = toTrimStr(r['Gudang']);
    if (!gudang) continue;
    const snap = ensureSnap(dt);
    if (!snap.customerBreakdown[gudang]) snap.customerBreakdown[gudang] = [];
    snap.customerBreakdown[gudang].push({
      customer: toStr(r['Customer']),
      qty: toNum(r['Qty (Btg)']),
      tonase: toNum(r['Tonase (Ton)']),
    });
  }

  const incomingPackaging: IncomingPackagingItem[] = [];
  const incomingRows = tablesByModule.incoming_pkg || [];
  for (let i = 0; i < incomingRows.length; i++) {
    const r = incomingRows[i];
    const tglIncoming = normalizeIsoDate(r['Tanggal Incoming']) || toTrimStr(r['Tanggal Incoming']);
    const rawStatus = toTrimStr(r['Status']).toUpperCase();
    const statusKategori =
      rawStatus === 'SURPLUS' || rawStatus === 'SESUAI' || rawStatus === 'DEFISIT'
        ? rawStatus
        : undefined;
    incomingPackaging.push({
      id: toTrimStr(r['ID']) || `ip-${i + 1}`,
      tglIncoming: tglIncoming || undefined,
      customer: toStr(r['Customer']),
      type: toTrimStr(r['Tipe Packaging']),
      qtyBoxKirimHari: toOptNum(r['Qty Box Kirim/Hari']),
      stockAktualInternal: toNum(r['Stock Aktual Internal']),
      outQty: toNum(r['Out Qty']),
      inQty: toNum(r['In Qty']),
      stockSaatIni: toNum(r['Stock Saat Ini']),
      statusKategori,
      detailNG: {
        slot: toNgValue(r['NG Slot']),
        kaki: toNgValue(r['NG Kaki']),
        dinding: toNgValue(r['NG Dinding']),
        rangka: toNgValue(r['NG Rangka']),
      },
      keterangan: toStr(r['Keterangan']),
    });
  }

  const productivityRecords: MB51BucketRecord[] = [];
  for (const r of tablesByModule.productivity || []) {
    const tanggal = normalizeIsoDate(r['Tanggal']);
    if (!tanggal) continue;
    const dateMode: DateMode =
      toTrimStr(r['Mode Tanggal']) === 'posting_date' ? 'posting_date' : 'tanggal_kerja';
    const rawShift = toTrimStr(r['Shift']);
    const shift: ShiftName =
      rawShift === 'Shift 2' || rawShift === 'Shift 3' ? rawShift : 'Shift 1';
    productivityRecords.push({
      dateMode,
      tanggal,
      shift,
      gudang: toTrimStr(r['Gudang']),
      hhInKg: toNum(r['HH Masuk (KG)']),
      hhOutKg: toNum(r['HH Keluar (KG)']),
      hhInTx: toNum(r['HH Masuk (Tx)']),
      hhOutTx: toNum(r['HH Keluar (Tx)']),
      allInKg: toNum(r['All Masuk (KG)']),
      allOutKg: toNum(r['All Keluar (KG)']),
      allInTx: toNum(r['All Masuk (Tx)']),
      allOutTx: toNum(r['All Keluar (Tx)']),
      rawAbsKg: toNum(r['Raw Abs (KG)']),
      rawTx: toNum(r['Raw Tx']),
      coilKg: toNum(r['Coil (KG)']),
      stripKg: toNum(r['Strip (KG)']),
      pipaKg: toNum(r['Pipa (KG)']),
    });
  }

  const productivityHourly: MB51HourlyRecord[] = [];
  for (const r of tablesByModule.productivity_hourly || []) {
    const tanggal = normalizeIsoDate(r['Tanggal']);
    if (!tanggal) continue;
    const dateMode: DateMode =
      toTrimStr(r['Mode Tanggal']) === 'posting_date' ? 'posting_date' : 'tanggal_kerja';
    const rawShift = toTrimStr(r['Shift']);
    const shift: ShiftName =
      rawShift === 'Shift 2' || rawShift === 'Shift 3' ? rawShift : 'Shift 1';
    productivityHourly.push({
      dateMode,
      tanggal,
      shift,
      hour: toNum(r['Jam']),
      gudang: toTrimStr(r['Gudang']),
      hhTx: toNum(r['HH Tx']),
      allTx: toNum(r['All Tx']),
      hhKg: toNum(r['HH Tonase (KG)']),
    });
  }

  const snapshots = Array.from(snapshotMap.values()).sort((a, b) =>
    a.snapshotKey.localeCompare(b.snapshotKey)
  );

  let detectedMonth = fallbackMonth;
  if (!detectedMonth && snapshots.length > 0) {
    detectedMonth = snapshots[0].date.slice(0, 7);
  }
  if (!detectedMonth && productivityRecords.length > 0) {
    detectedMonth = productivityRecords[0].tanggal.slice(0, 7);
  }
  if (!detectedMonth && productivityHourly.length > 0) {
    detectedMonth = productivityHourly[0].tanggal.slice(0, 7);
  }
  if (!detectedMonth && incomingPackaging.length > 0) {
    const dt = normalizeIsoDate(incomingPackaging[0].tglIncoming);
    if (dt) detectedMonth = dt.slice(0, 7);
  }
  if (!detectedMonth) {
    detectedMonth = new Date().toISOString().slice(0, 7);
  }

  const moduleRowCounts: Partial<Record<BackupModuleId, number>> = {};
  const detectedModules: BackupModuleId[] = [];
  let totalRows = 0;

  for (const mod of BACKUP_MODULES) {
    const count = tablesByModule[mod.id]?.length || 0;
    if (count > 0) {
      detectedModules.push(mod.id);
      moduleRowCounts[mod.id] = count;
      totalRows += count;
    }
  }

  if (totalRows === 0) {
    throw new Error('Tidak ada baris data modul SPINDO yang valid ditemukan dalam file backup.');
  }

  return {
    payload: {
      month: detectedMonth,
      label: formatMonthLabelSafe(detectedMonth),
      exportedAt: toTrimStr(options?.summaryRows?.[0]?.['Tanggal Export']) || new Date().toLocaleString('id-ID'),
      snapshots,
      productivityRecords,
      productivityHourly,
      incomingPackaging,
    },
    detectedModules,
    moduleRowCounts,
    totalRows,
    sourceFormat: options?.sourceFormat || 'xlsx',
    sourceFileName: options?.sourceFileName || 'backup',
  };
}

export function parseMonthlyBackupWorkbook(
  wb: XLSX.WorkBook,
  sourceFileName = 'backup.xlsx'
): ParsedMonthlyBackupResult {
  const tablesByModule: Partial<Record<BackupModuleId, Record<string, unknown>[]>> = {};
  let summaryRows: Record<string, unknown>[] = [];

  for (const sheetName of wb.SheetNames) {
    const normalized = sheetName.trim().toLowerCase();
    const ws = wb.Sheets[sheetName];
    if (!ws) continue;
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, {
      defval: '',
      raw: true,
    });
    if (normalized === 'ringkasan backup') {
      summaryRows = rows;
      continue;
    }
    const matchedMod = BACKUP_MODULES.find(
      (m) =>
        m.sheetName.toLowerCase() === normalized ||
        m.label.toLowerCase() === normalized
    );
    if (matchedMod && rows.length > 0) {
      tablesByModule[matchedMod.id] = rows;
    }
  }

  return parseMonthlyBackupFromTables(tablesByModule, {
    summaryRows,
    sourceFormat: 'xlsx',
    sourceFileName,
  });
}

export async function parseMonthlyBackupZip(
  bytes: Uint8Array,
  sourceFileName = 'backup.zip'
): Promise<ParsedMonthlyBackupResult> {
  const entries = await extractZipEntries(bytes);
  const decoder = new TextDecoder('utf-8');
  const tablesByModule: Partial<Record<BackupModuleId, Record<string, unknown>[]>> = {};
  let summaryRows: Record<string, unknown>[] = [];

  for (const entry of entries) {
    if (!entry.name.toLowerCase().endsWith('.csv')) continue;
    const text = decoder.decode(entry.data);
    const rows = parseCsvToRows(text);
    const base = (entry.name.split(/[\\/]/).pop() || entry.name).toLowerCase();
    if (base.includes('ringkasan_backup')) {
      summaryRows = rows;
      continue;
    }
    const modId = detectBackupModuleFromFileName(entry.name);
    if (modId && rows.length > 0) {
      tablesByModule[modId] = rows;
    }
  }

  return parseMonthlyBackupFromTables(tablesByModule, {
    summaryRows,
    sourceFormat: 'zip',
    sourceFileName,
  });
}

export function parseSingleModuleCsvBackup(
  csvText: string,
  moduleId: BackupModuleId,
  sourceFileName = 'backup.csv'
): ParsedMonthlyBackupResult {
  const rows = parseCsvToRows(csvText);
  return parseMonthlyBackupFromTables(
    { [moduleId]: rows },
    {
      sourceFormat: 'csv',
      sourceFileName,
    }
  );
}

export async function parseMonthlyBackupFile(
  file: File,
  singleCsvModuleId?: BackupModuleId
): Promise<ParsedMonthlyBackupResult> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) {
    const ab = await file.arrayBuffer();
    const wb = XLSX.read(ab, { type: 'array' });
    return parseMonthlyBackupWorkbook(wb, file.name);
  }
  if (lower.endsWith('.zip')) {
    const ab = await file.arrayBuffer();
    return parseMonthlyBackupZip(new Uint8Array(ab), file.name);
  }
  if (lower.endsWith('.csv')) {
    const resolvedMod = singleCsvModuleId || detectBackupModuleFromFileName(file.name);
    if (!resolvedMod) {
      throw new Error(
        `Tidak dapat mengenali modul dari nama file "${file.name}". Pilih modul target terlebih dahulu.`
      );
    }
    const text = await file.text();
    return parseSingleModuleCsvBackup(text, resolvedMod, file.name);
  }
  throw new Error('Format file tidak didukung. Gunakan file .xlsx, .zip (CSV), atau .csv hasil backup.');
}
