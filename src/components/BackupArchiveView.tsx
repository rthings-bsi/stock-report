'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Database,
  Download,
  FileSpreadsheet,
  FileText,
  HardDrive,
  Loader2,
  RefreshCw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  BANNER_GLASS_BTN,
  BANNER_PRIMARY_BTN,
  MenuBanner,
} from './MenuBanner';
import { splitMB51DatasetChunks } from '@/lib/parseMB51';
import type { MB51Dataset } from '@/types/productivity';
import {
  BACKUP_MODULES,
  BackupModuleId,
  buildMonthlyBackupTables,
  detectBackupModuleFromFileName,
  downloadMonthlyBackupCsvZip,
  downloadMonthlyBackupExcel,
  downloadSingleModuleCsv,
  MonthlyBackupPayload,
  MonthlyBackupSnapshotData,
  parseMonthlyBackupFile,
  parseSingleModuleCsvBackup,
  ParsedMonthlyBackupResult,
} from '@/lib/monthlyBackupExport';

interface MonthlyArchiveSummary {
  month: string;
  label: string;
  snapshotKeys: string[];
  snapshotCount: number;
  dateRange: { start: string; end: string } | null;
  productivityDays: number;
  productivityRecords: number;
  productivityHourly: number;
  incomingPkgCount: number;
  ncProgressRows: number;
  looRows: number;
  estimatedBytes: number;
}

interface BackupArchiveViewProps {
  canManageBackup?: boolean;
  onDataMutated?: () => Promise<void> | void;
}

type ExportFormatMode = 'xlsx' | 'csv_zip' | 'csv_single';

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 KB';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const BackupArchiveView: React.FC<BackupArchiveViewProps> = ({
  canManageBackup = true,
  onDataMutated,
}) => {
  const [months, setMonths] = useState<MonthlyArchiveSummary[]>([]);
  const [storageSource, setStorageSource] = useState<'supabase' | 'sqlite'>('sqlite');
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  const [exportFormat, setExportFormat] = useState<ExportFormatMode>('xlsx');
  const [singleCsvModule, setSingleCsvModule] = useState<BackupModuleId>('pipe');
  const [selectedModules, setSelectedModules] = useState<BackupModuleId[]>(
    () => BACKUP_MODULES.map((m) => m.id)
  );
  const [backedUpMonths, setBackedUpMonths] = useState<Set<string>>(() => new Set());

  const [progress, setProgress] = useState<{
    month: string;
    message: string;
    pct: number;
  } | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<MonthlyArchiveSummary | null>(null);
  const [deleteScopes, setDeleteScopes] = useState<{
    snapshots: boolean;
    productivity: boolean;
    incoming_pkg: boolean;
  }>({ snapshots: true, productivity: true, incoming_pkg: true });
  const [deleteConfirmText, setDeleteConfirmText] = useState<string>('');
  const [isDeleting, setIsDeleting] = useState<boolean>(false);

  const [showRestoreModal, setShowRestoreModal] = useState<boolean>(false);
  const [restoreFile, setRestoreFile] = useState<File | null>(null);
  const [restoreCsvText, setRestoreCsvText] = useState<string | null>(null);
  const [restoreCsvModule, setRestoreCsvModule] = useState<BackupModuleId>('pipe');
  const [restorePreview, setRestorePreview] = useState<ParsedMonthlyBackupResult | null>(null);
  const [restoreParseError, setRestoreParseError] = useState<string | null>(null);
  const [isRestoring, setIsRestoring] = useState<boolean>(false);
  const [isDraggingRestore, setIsDraggingRestore] = useState<boolean>(false);
  const [restoreProgress, setRestoreProgress] = useState<{
    message: string;
    pct: number;
  } | null>(null);

  const fetchSummary = useCallback(async () => {
    setIsLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/backup', { cache: 'no-store' });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || `HTTP ${res.status}: Gagal memuat daftar arsip bulanan`);
      }
      setMonths(json.months || []);
      if (json.storageSource) setStorageSource(json.storageSource);
    } catch (e: unknown) {
      setErrorMsg(e instanceof Error ? e.message : 'Gagal memuat ringkasan backup bulanan');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchSummary();
  }, [fetchSummary]);

  const totals = useMemo(() => {
    return months.reduce(
      (acc, m) => ({
        snapshots: acc.snapshots + m.snapshotCount,
        prodRecords: acc.prodRecords + m.productivityRecords,
        incoming: acc.incoming + m.incomingPkgCount,
        heavyRows: acc.heavyRows + m.ncProgressRows + m.looRows,
        bytes: acc.bytes + m.estimatedBytes,
      }),
      { snapshots: 0, prodRecords: 0, incoming: 0, heavyRows: 0, bytes: 0 }
    );
  }, [months]);

  const toggleModule = (id: BackupModuleId) => {
    setSelectedModules((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const fetchMonthlyPayload = async (
    summary: MonthlyArchiveSummary,
    modulesToLoad: BackupModuleId[]
  ): Promise<MonthlyBackupPayload> => {
    const modSet = new Set<BackupModuleId>(modulesToLoad);
    const needCore = [
      'pipe',
      'fast_slow',
      'coil_strip',
      'nc_warehouse',
      'nc_items',
      'loo',
      'unfifo',
      'unfifo_coil',
      'unfifo_pipe',
      'damaged_pkg',
      'customer_breakdown',
    ].some((m) => modSet.has(m as BackupModuleId));
    const needNc = modSet.has('nc_progress');
    const needSto = modSet.has('sto');
    const needAudit = modSet.has('audit_sloc');
    const needSnapshots = needCore || needNc || needSto || needAudit;

    setProgress({
      month: summary.month,
      message: `Mengambil metadata ${summary.label}...`,
      pct: 10,
    });

    const metaRes = await fetch(
      `/api/backup?month=${encodeURIComponent(summary.month)}&part=meta`,
      { cache: 'no-store' }
    );
    const metaJson = await metaRes.json().catch(() => null);
    if (!metaRes.ok || !metaJson?.success) {
      throw new Error(metaJson?.error || `Gagal mengambil metadata ${summary.month}`);
    }

    const manifest: Array<{
      snapshotKey: string;
      date: string;
      lastUpdated: string;
      hasNcProgress: boolean;
      hasSto: boolean;
      hasAuditSLoc: boolean;
    }> = metaJson.snapshots || [];

    const snapshots: MonthlyBackupSnapshotData[] = [];
    if (needSnapshots && manifest.length > 0) {
      for (let i = 0; i < manifest.length; i++) {
        const snapMeta = manifest[i];
        const basePct = 15 + Math.round((i / manifest.length) * 75);
        setProgress({
          month: summary.month,
          message: `Mengunduh snapshot ${snapMeta.date} (${i + 1}/${manifest.length})...`,
          pct: basePct,
        });

        let coreData: any = {};
        if (needCore) {
          const coreRes = await fetch(
            `/api/backup?month=${encodeURIComponent(summary.month)}&snapshotKey=${encodeURIComponent(snapMeta.snapshotKey)}&part=core`,
            { cache: 'no-store' }
          );
          const coreJson = await coreRes.json().catch(() => null);
          if (!coreRes.ok || !coreJson?.success) {
            throw new Error(coreJson?.error || `Gagal memuat data core ${snapMeta.snapshotKey}`);
          }
          coreData = coreJson.data || {};
        }

        const ncProgressData: any[] = [];
        if (needNc && snapMeta.hasNcProgress) {
          let page = 0;
          let hasMore = true;
          while (hasMore) {
            const ncRes = await fetch(
              `/api/backup?month=${encodeURIComponent(summary.month)}&snapshotKey=${encodeURIComponent(snapMeta.snapshotKey)}&part=nc_progress&page=${page}`,
              { cache: 'no-store' }
            );
            const ncJson = await ncRes.json().catch(() => null);
            if (!ncRes.ok || !ncJson?.success) {
              throw new Error(ncJson?.error || `Gagal memuat NC Progress ${snapMeta.snapshotKey}`);
            }
            const batch = ncJson.data?.items || [];
            ncProgressData.push(...batch);
            hasMore = Boolean(ncJson.data?.hasMore);
            page += 1;
          }
        }

        let stoData: any[] = [];
        if (needSto && snapMeta.hasSto) {
          const stoRes = await fetch(
            `/api/backup?month=${encodeURIComponent(summary.month)}&snapshotKey=${encodeURIComponent(snapMeta.snapshotKey)}&part=sto`,
            { cache: 'no-store' }
          );
          const stoJson = await stoRes.json().catch(() => null);
          if (stoRes.ok && stoJson?.success) {
            stoData = stoJson.data?.items || [];
          }
        }

        let auditSLocData: any[] = [];
        if (needAudit && snapMeta.hasAuditSLoc) {
          const asRes = await fetch(
            `/api/backup?month=${encodeURIComponent(summary.month)}&snapshotKey=${encodeURIComponent(snapMeta.snapshotKey)}&part=audit_sloc`,
            { cache: 'no-store' }
          );
          const asJson = await asRes.json().catch(() => null);
          if (asRes.ok && asJson?.success) {
            auditSLocData = asJson.data?.items || [];
          }
        }

        snapshots.push({
          snapshotKey: snapMeta.snapshotKey,
          date: snapMeta.date,
          lastUpdated: snapMeta.lastUpdated,
          pipeCapacities: coreData.pipeCapacities || [],
          fastSlowData: coreData.fastSlowData || [],
          coilStripData: coreData.coilStripData || [],
          ncWarehouseData: coreData.ncWarehouseData || [],
          ncItems: coreData.ncItems || [],
          looSTData: coreData.looSTData || [],
          looLTData: coreData.looLTData || [],
          unfifoData: coreData.unfifoData || [],
          unfifoCoilData: coreData.unfifoCoilData || [],
          unfifoPipeData: coreData.unfifoPipeData || [],
          damagedPackagingData: coreData.damagedPackagingData || [],
          ncProgressData,
          stoData,
          auditSLocData,
          customerBreakdown: coreData.customerBreakdown || {},
        });
      }
    }

    setProgress({
      month: summary.month,
      message: `Menyusun file backup ${summary.label}...`,
      pct: 95,
    });

    return {
      month: summary.month,
      label: summary.label,
      exportedAt: new Date().toLocaleString('id-ID'),
      snapshots,
      productivityRecords: metaJson.productivityRecords || [],
      productivityHourly: metaJson.productivityHourly || [],
      incomingPackaging: metaJson.incomingPackaging || [],
    };
  };

  const handleRunBackup = async (
    summary: MonthlyArchiveSummary,
    modeOverride?: ExportFormatMode
  ) => {
    const mode = modeOverride || exportFormat;
    const modulesForRun =
      mode === 'csv_single' ? [singleCsvModule] : selectedModules;

    if (modulesForRun.length === 0) {
      setErrorMsg('Pilih minimal satu modul data untuk di-backup.');
      return;
    }

    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const payload = await fetchMonthlyPayload(summary, modulesForRun);

      if (mode === 'xlsx') {
        const res = downloadMonthlyBackupExcel(payload, modulesForRun);
        setNoticeMsg(
          `Backup Excel ${summary.label} berhasil diunduh (${res.sheetCount} sheet, ${res.totalRows.toLocaleString('id-ID')} baris).`
        );
      } else if (mode === 'csv_zip') {
        const res = downloadMonthlyBackupCsvZip(payload, modulesForRun);
        setNoticeMsg(
          `Backup CSV (ZIP) ${summary.label} berhasil diunduh (${res.fileCount} file CSV, ${res.totalRows.toLocaleString('id-ID')} baris).`
        );
      } else {
        const { tables } = buildMonthlyBackupTables(payload, modulesForRun);
        if (tables.length === 0) {
          const meta = BACKUP_MODULES.find((m) => m.id === singleCsvModule);
          setErrorMsg(`Modul "${meta?.label || singleCsvModule}" kosong pada bulan ${summary.label}.`);
          return;
        }
        downloadSingleModuleCsv(summary.month, tables[0].meta.csvFileName, tables[0].rows);
        setNoticeMsg(
          `Backup CSV "${tables[0].meta.label}" bulan ${summary.label} berhasil diunduh (${tables[0].rows.length.toLocaleString('id-ID')} baris).`
        );
      }

      setBackedUpMonths((prev) => {
        const next = new Set(prev);
        next.add(summary.month);
        return next;
      });
    } catch (e: unknown) {
      setErrorMsg(e instanceof Error ? e.message : 'Gagal membuat file backup bulanan');
    } finally {
      setProgress(null);
    }
  };

  const handleOpenDeleteModal = (m: MonthlyArchiveSummary) => {
    if (!canManageBackup) return;
    setDeleteTarget(m);
    setDeleteScopes({
      snapshots: m.snapshotCount > 0,
      productivity: m.productivityRecords > 0,
      incoming_pkg: m.incomingPkgCount > 0,
    });
    setDeleteConfirmText('');
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    const activeScopes = (Object.entries(deleteScopes) as Array<[string, boolean]>)
      .filter(([, enabled]) => enabled)
      .map(([k]) => k);
    if (activeScopes.length === 0) {
      setErrorMsg('Pilih minimal satu cakupan data yang ingin dihapus.');
      return;
    }

    setIsDeleting(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const url =
        `/api/backup?month=${encodeURIComponent(deleteTarget.month)}` +
        `&confirm=${encodeURIComponent(`HAPUS_${deleteTarget.month}`)}` +
        `&scopes=${encodeURIComponent(activeScopes.join(','))}`;
      const res = await fetch(url, { method: 'DELETE' });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || `HTTP ${res.status}: Gagal menghapus data bulan ${deleteTarget.month}`);
      }

      const d = json.deleted || {};
      setNoticeMsg(
        `Data bulan ${deleteTarget.label} berhasil dihapus (${d.snapshotsCount || 0} snapshot harian, ${d.productivityRecordsRemoved || 0} bucket MB51, ${d.incomingPkgRemoved || 0} incoming packaging).`
      );
      setDeleteTarget(null);
      setDeleteConfirmText('');
      await fetchSummary();
      await onDataMutated?.();
    } catch (e: unknown) {
      setErrorMsg(e instanceof Error ? e.message : 'Gagal menghapus data bulanan');
    } finally {
      setIsDeleting(false);
    }
  };

  const resetRestoreModalState = () => {
    setRestoreFile(null);
    setRestoreCsvText(null);
    setRestoreCsvModule('pipe');
    setRestorePreview(null);
    setRestoreParseError(null);
    setRestoreProgress(null);
    setIsDraggingRestore(false);
  };

  const handleOpenRestoreModal = () => {
    if (!canManageBackup) return;
    resetRestoreModalState();
    setShowRestoreModal(true);
  };

  const handleSelectRestoreFile = async (file: File | null) => {
    if (!file) return;
    setRestoreFile(file);
    setRestoreParseError(null);
    setRestorePreview(null);
    setRestoreCsvText(null);

    try {
      if (file.name.toLowerCase().endsWith('.csv')) {
        const text = await file.text();
        setRestoreCsvText(text);
        const guessed = detectBackupModuleFromFileName(file.name);
        const targetMod = guessed || restoreCsvModule;
        if (guessed) setRestoreCsvModule(guessed);
        const parsed = parseSingleModuleCsvBackup(text, targetMod, file.name);
        setRestorePreview(parsed);
      } else {
        const parsed = await parseMonthlyBackupFile(file);
        setRestorePreview(parsed);
      }
    } catch (e: unknown) {
      setRestoreParseError(
        e instanceof Error ? e.message : 'Gagal membaca file backup. Periksa format file.'
      );
    }
  };

  const handleChangeRestoreCsvModule = (nextModule: BackupModuleId) => {
    setRestoreCsvModule(nextModule);
    if (!restoreFile || restoreCsvText === null) return;
    setRestoreParseError(null);
    try {
      const parsed = parseSingleModuleCsvBackup(restoreCsvText, nextModule, restoreFile.name);
      setRestorePreview(parsed);
    } catch (e: unknown) {
      setRestorePreview(null);
      setRestoreParseError(
        e instanceof Error ? e.message : 'Kolom CSV tidak cocok dengan modul yang dipilih.'
      );
    }
  };

  const handleConfirmRestore = async () => {
    if (!restorePreview || isRestoring) return;
    setIsRestoring(true);
    setErrorMsg(null);
    setNoticeMsg(null);
    setRestoreParseError(null);

    const { payload, detectedModules } = restorePreview;
    const detectedSet = new Set<BackupModuleId>(detectedModules);

    const steps: Array<{ label: string; body: Record<string, unknown> }> = [];
    const fallbackNow = new Date().toLocaleString('id-ID');

    for (const snap of payload.snapshots) {
      const snapLastUpdated = snap.lastUpdated || fallbackNow;
      const coreData: Record<string, unknown> = {};
      if (detectedSet.has('pipe') && snap.pipeCapacities.length > 0) {
        coreData.pipeCapacities = snap.pipeCapacities;
      }
      if (detectedSet.has('fast_slow') && snap.fastSlowData.length > 0) {
        coreData.fastSlowData = snap.fastSlowData;
      }
      if (detectedSet.has('coil_strip') && snap.coilStripData.length > 0) {
        coreData.coilStripData = snap.coilStripData;
      }
      if (detectedSet.has('nc_warehouse') && snap.ncWarehouseData.length > 0) {
        coreData.ncWarehouseData = snap.ncWarehouseData;
      }
      if (detectedSet.has('nc_items') && snap.ncItems.length > 0) {
        coreData.ncItems = snap.ncItems;
      }
      if (detectedSet.has('loo') && (snap.looSTData.length > 0 || snap.looLTData.length > 0)) {
        coreData.looSTData = snap.looSTData;
        coreData.looLTData = snap.looLTData;
      }
      if (detectedSet.has('unfifo') && snap.unfifoData.length > 0) {
        coreData.unfifoData = snap.unfifoData;
      }
      if (detectedSet.has('unfifo_coil') && snap.unfifoCoilData.length > 0) {
        coreData.unfifoCoilData = snap.unfifoCoilData;
      }
      if (detectedSet.has('unfifo_pipe') && snap.unfifoPipeData.length > 0) {
        coreData.unfifoPipeData = snap.unfifoPipeData;
      }
      if (detectedSet.has('damaged_pkg') && snap.damagedPackagingData.length > 0) {
        coreData.damagedPackagingData = snap.damagedPackagingData;
      }
      if (
        detectedSet.has('customer_breakdown') &&
        Object.keys(snap.customerBreakdown || {}).length > 0
      ) {
        coreData.customerBreakdown = snap.customerBreakdown;
      }

      if (Object.keys(coreData).length > 0) {
        steps.push({
          label: `Mengembalikan snapshot inti ${snap.date}...`,
          body: {
            part: 'core',
            snapshotKey: snap.snapshotKey,
            lastUpdated: snapLastUpdated,
            data: coreData,
          },
        });
      }

      if (snap.ncProgressData.length > 0) {
        const NC_CHUNK = 1000;
        const totalChunks = Math.ceil(snap.ncProgressData.length / NC_CHUNK);
        for (let c = 0; c < totalChunks; c++) {
          const slice = snap.ncProgressData.slice(c * NC_CHUNK, (c + 1) * NC_CHUNK);
          steps.push({
            label: `Mengembalikan Progres NC ${snap.date} (bagian ${c + 1}/${totalChunks})...`,
            body: {
              part: 'nc_progress',
              snapshotKey: snap.snapshotKey,
              lastUpdated: snapLastUpdated,
              items: slice,
              chunkIndex: c,
              totalChunks,
            },
          });
        }
      }

      if (snap.stoData.length > 0) {
        const STO_CHUNK = 2000;
        const totalChunks = Math.ceil(snap.stoData.length / STO_CHUNK);
        for (let c = 0; c < totalChunks; c++) {
          const slice = snap.stoData.slice(c * STO_CHUNK, (c + 1) * STO_CHUNK);
          steps.push({
            label: `Mengembalikan Stock Opname ${snap.date} (bagian ${c + 1}/${totalChunks})...`,
            body: {
              part: 'sto',
              snapshotKey: snap.snapshotKey,
              lastUpdated: snapLastUpdated,
              items: slice,
              chunkIndex: c,
              totalChunks,
            },
          });
        }
      }

      if (snap.auditSLocData.length > 0) {
        const AUDIT_CHUNK = 2000;
        const totalChunks = Math.ceil(snap.auditSLocData.length / AUDIT_CHUNK);
        for (let c = 0; c < totalChunks; c++) {
          const slice = snap.auditSLocData.slice(c * AUDIT_CHUNK, (c + 1) * AUDIT_CHUNK);
          steps.push({
            label: `Mengembalikan Audit SLoc ${snap.date} (bagian ${c + 1}/${totalChunks})...`,
            body: {
              part: 'audit_sloc',
              snapshotKey: snap.snapshotKey,
              lastUpdated: snapLastUpdated,
              items: slice,
              chunkIndex: c,
              totalChunks,
            },
          });
        }
      }
    }

    if (payload.productivityRecords.length > 0 || payload.productivityHourly.length > 0) {
      const ds: MB51Dataset = {
        sourceFile: restoreFile?.name || `Restore_${payload.month}`,
        lastUpdated: new Date().toISOString(),
        totalRowsRead: payload.productivityRecords.length,
        postingDates: Array.from(
          new Set(
            payload.productivityRecords
              .filter((r) => r.dateMode === 'posting_date')
              .map((r) => r.tanggal)
          )
        ).sort(),
        tanggalKerjaDates: Array.from(
          new Set(
            payload.productivityRecords
              .filter((r) => r.dateMode === 'tanggal_kerja')
              .map((r) => r.tanggal)
          )
        ).sort(),
        records: payload.productivityRecords,
        hourlyRecords: payload.productivityHourly,
      };
      const prodChunks = splitMB51DatasetChunks(ds, 2_500_000);
      prodChunks.forEach((chunk, idx) => {
        steps.push({
          label: `Mengembalikan Produktivitas MB51 (bagian ${idx + 1}/${prodChunks.length})...`,
          body: {
            part: 'productivity',
            dataset: chunk,
          },
        });
      });
    }

    if (payload.incomingPackaging.length > 0) {
      steps.push({
        label: `Mengembalikan Audit Incoming Packaging (${payload.incomingPackaging.length} record)...`,
        body: {
          part: 'incoming_pkg',
          items: payload.incomingPackaging,
        },
      });
    }

    try {
      const MAX_ATTEMPTS = 3;
      for (let i = 0; i < steps.length; i++) {
        const step = steps[i];
        const basePct = Math.max(5, Math.round((i / steps.length) * 95));
        setRestoreProgress({
          message: step.label,
          pct: basePct,
        });

        const bodyStr = JSON.stringify(step.body);
        for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
          try {
            const res = await fetch('/api/backup', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: bodyStr,
            });
            const rawText = await res.text();
            let json: { success?: boolean; error?: string } | null = null;
            try {
              json = rawText ? JSON.parse(rawText) : null;
            } catch {
              json = null;
            }
            if (res.ok && json?.success) {
              break;
            }

            const isTransient =
              (res.status >= 500 && !json?.error) ||
              res.status === 502 ||
              res.status === 503 ||
              res.status === 504;
            if (isTransient && attempt < MAX_ATTEMPTS) {
              setRestoreProgress({
                message: `${step.label} (mencoba ulang ${attempt}/${MAX_ATTEMPTS - 1}...)`,
                pct: basePct,
              });
              await new Promise((r) => setTimeout(r, attempt * 800));
              continue;
            }

            throw new Error(
              json?.error || `HTTP ${res.status}: Gagal saat ${step.label}`
            );
          } catch (fetchErr: unknown) {
            const isNetworkErr =
              fetchErr instanceof TypeError ||
              (fetchErr instanceof Error &&
                /fetch|network|reset|aborted/i.test(fetchErr.message));
            if (isNetworkErr && attempt < MAX_ATTEMPTS) {
              setRestoreProgress({
                message: `${step.label} (mencoba ulang ${attempt}/${MAX_ATTEMPTS - 1}...)`,
                pct: basePct,
              });
              await new Promise((r) => setTimeout(r, attempt * 800));
              continue;
            }
            throw fetchErr;
          }
        }
      }

      setRestoreProgress({ message: 'Menyegarkan data dashboard...', pct: 100 });
      const fileLabel = restoreFile?.name || '';
      setShowRestoreModal(false);
      resetRestoreModalState();
      setNoticeMsg(
        `Restore bulan ${payload.label}${fileLabel ? ` (${fileLabel})` : ''} berhasil (${payload.snapshots.length} snapshot harian, ${payload.productivityRecords.length.toLocaleString('id-ID')} bucket MB51, ${payload.incomingPackaging.length.toLocaleString('id-ID')} incoming packaging).`
      );
      await fetchSummary();
      await onDataMutated?.();
    } catch (e: unknown) {
      setRestoreParseError(
        e instanceof Error ? e.message : 'Gagal melakukan restore backup ke database.'
      );
    } finally {
      setIsRestoring(false);
      setRestoreProgress(null);
    }
  };

  return (
    <div className="space-y-6 font-sans">
      <MenuBanner
        title="Backup & Arsip Bulanan"
        icon={Database}
        watermark="arsip data"
      >
        <div className="h-9 inline-flex items-center gap-1.5 px-3.5 rounded-full bg-white/12 text-[#d0d784] border border-white/25 text-xs font-bold">
          <HardDrive className="w-3.5 h-3.5" />
          <span>{storageSource === 'supabase' ? 'Supabase Cloud' : 'SQLite Lokal'}</span>
        </div>
        {!canManageBackup && (
          <div className="h-9 inline-flex items-center gap-1.5 px-3.5 rounded-full bg-white/12 text-white/90 border border-white/25 text-xs font-bold">
            <Download className="w-3.5 h-3.5 text-[#d0d784]" />
            <span>Download Saja</span>
          </div>
        )}
        {canManageBackup && (
          <button
            type="button"
            onClick={handleOpenRestoreModal}
            disabled={isLoading || Boolean(progress) || isRestoring}
            className={BANNER_PRIMARY_BTN}
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Restore Backup</span>
          </button>
        )}
        <button
          type="button"
          onClick={fetchSummary}
          disabled={isLoading || Boolean(progress) || isRestoring}
          className={BANNER_GLASS_BTN}
        >
          <RefreshCw className={cn('w-3.5 h-3.5', isLoading && 'animate-spin')} />
          <span>Muat Ulang</span>
        </button>
      </MenuBanner>

      {/* Alert Notifications */}
      {errorMsg && (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 font-semibold">
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
            <span>{errorMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="text-rose-500 hover:text-rose-700 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {noticeMsg && (
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-900 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 font-semibold">
            <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
            <span>{noticeMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setNoticeMsg(null)}
            className="text-emerald-600 hover:text-emerald-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Progress Indicator */}
      {progress && (
        <div className="rounded-2xl border border-[#b2d2c7] bg-[#e7f0ee]/60 px-5 py-4 space-y-2">
          <div className="flex items-center justify-between text-xs font-bold text-[#006041]">
            <div className="flex items-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>{progress.message}</span>
            </div>
            <span className="font-mono">{progress.pct}%</span>
          </div>
          <div className="h-2 w-full rounded-full bg-white overflow-hidden border border-[#d6e7e1]">
            <div
              className="h-full bg-[#006041] transition-all duration-300 rounded-full"
              style={{ width: `${progress.pct}%` }}
            />
          </div>
        </div>
      )}

      {/* Summary KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-2xl border border-[#e8e4dd] bg-white p-4 shadow-2xs">
          <span className="text-[11px] font-bold uppercase tracking-wider text-[#787470]">
            Periode Tersimpan
          </span>
          <div className="mt-1.5 text-2xl font-extrabold font-mono text-[#1a4034]">
            {months.length} <span className="text-xs font-semibold text-[#787470]">Bulan</span>
          </div>
          <div className="mt-1 text-[11px] text-[#787470]">
            Estimasi total: <span className="font-mono font-semibold">{formatBytes(totals.bytes)}</span>
          </div>
        </div>

        <div className="rounded-2xl border border-[#e8e4dd] bg-white p-4 shadow-2xs">
          <span className="text-[11px] font-bold uppercase tracking-wider text-[#787470]">
            Snapshot Gudang
          </span>
          <div className="mt-1.5 text-2xl font-extrabold font-mono text-[#1a4034]">
            {totals.snapshots} <span className="text-xs font-semibold text-[#787470]">Hari</span>
          </div>
          <div className="mt-1 text-[11px] text-[#787470]">
            {totals.heavyRows.toLocaleString('id-ID')} baris LOO &amp; Progres NC
          </div>
        </div>

        <div className="rounded-2xl border border-[#e8e4dd] bg-white p-4 shadow-2xs">
          <span className="text-[11px] font-bold uppercase tracking-wider text-[#787470]">
            Produktivitas MB51
          </span>
          <div className="mt-1.5 text-2xl font-extrabold font-mono text-[#1a4034]">
            {totals.prodRecords.toLocaleString('id-ID')}{' '}
            <span className="text-xs font-semibold text-[#787470]">Bucket</span>
          </div>
          <div className="mt-1 text-[11px] text-[#787470]">Rekap Shift &amp; Per Gudang</div>
        </div>

        <div className="rounded-2xl border border-[#e8e4dd] bg-white p-4 shadow-2xs">
          <span className="text-[11px] font-bold uppercase tracking-wider text-[#787470]">
            Incoming Packaging
          </span>
          <div className="mt-1.5 text-2xl font-extrabold font-mono text-[#1a4034]">
            {totals.incoming.toLocaleString('id-ID')}{' '}
            <span className="text-xs font-semibold text-[#787470]">Record</span>
          </div>
          <div className="mt-1 text-[11px] text-[#787470]">Riwayat audit harian RTP</div>
        </div>
      </div>

      {/* Format & Module Picker Panel */}
      <div className="rounded-[22px] border border-[#e8e4dd] bg-white p-5 shadow-2xs space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-extrabold text-[#1a4034]">
              Pengaturan Format &amp; Modul Backup
            </h2>
            <p className="text-xs text-[#787470] mt-0.5">
              Pilih format ekspor (.xlsx multi-sheet atau .csv sesuai data upload) dan modul yang ingin disertakan.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'xlsx', label: 'Excel (.xlsx Multi-Sheet)', icon: FileSpreadsheet },
                { id: 'csv_zip', label: 'CSV Semua Modul (.zip)', icon: Archive },
                { id: 'csv_single', label: 'CSV 1 Modul (.csv)', icon: FileText },
              ] as const
            ).map((opt) => {
              const Icon = opt.icon;
              const active = exportFormat === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setExportFormat(opt.id)}
                  className={cn(
                    'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold border transition-all cursor-pointer',
                    active
                      ? 'bg-[#006041] text-white border-[#006041] shadow-xs'
                      : 'bg-[#f4f2ef] text-[#4a4950] border-[#e8e4dd] hover:bg-[#e7f0ee] hover:text-[#006041]'
                  )}
                >
                  <Icon className={cn('w-3.5 h-3.5', active ? 'text-[#d0d784]' : '')} />
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {exportFormat === 'csv_single' ? (
          <div className="pt-3 border-t border-[#efece6] flex flex-col sm:flex-row sm:items-center gap-3">
            <label className="text-xs font-bold text-[#1a4034] shrink-0">
              Pilih Modul CSV Tunggal:
            </label>
            <select
              value={singleCsvModule}
              onChange={(e) => setSingleCsvModule(e.target.value as BackupModuleId)}
              className="w-full sm:w-80 rounded-xl border border-[#d9d4cb] bg-[#faf8f5] px-3 py-2 text-xs font-semibold text-[#1a4034] focus:outline-none focus:border-[#006041]"
            >
              {BACKUP_MODULES.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label} ({m.csvFileName})
                </option>
              ))}
            </select>
          </div>
        ) : (
          <div className="pt-3 border-t border-[#efece6] space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-[#787470]">
                Modul Disertakan ({selectedModules.length}/{BACKUP_MODULES.length})
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedModules(BACKUP_MODULES.map((m) => m.id))}
                  className="text-[11px] font-bold text-[#006041] hover:underline cursor-pointer"
                >
                  Pilih Semua
                </button>
                <span className="text-[#d4cfc7]">|</span>
                <button
                  type="button"
                  onClick={() =>
                    setSelectedModules(
                      BACKUP_MODULES.map((m) => m.id).filter((id) => id !== 'productivity_hourly')
                    )
                  }
                  className="text-[11px] font-bold text-[#59575c] hover:text-[#006041] hover:underline cursor-pointer"
                >
                  Ringkas (Tanpa MB51 Per Jam)
                </button>
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {BACKUP_MODULES.map((mod) => {
                const active = selectedModules.includes(mod.id);
                return (
                  <button
                    key={mod.id}
                    type="button"
                    onClick={() => toggleModule(mod.id)}
                    className={cn(
                      'px-2.5 py-1 rounded-full text-[11px] font-bold border transition-all cursor-pointer',
                      active
                        ? 'bg-[#e7f0ee] text-[#006041] border-[#b2d2c7]'
                        : 'bg-[#faf8f5] text-[#8c8882] border-[#e8e4dd] line-through'
                    )}
                  >
                    {mod.label}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Monthly Archive List */}
      <div className="rounded-[22px] border border-[#e8e4dd] bg-white shadow-2xs overflow-hidden">
        <div className="px-5 py-4 border-b border-[#efece6] flex items-center justify-between">
          <div>
            <h2 className="text-sm font-extrabold text-[#1a4034]">
              Daftar Data Per Bulan
            </h2>
            <p className="text-xs text-[#787470]">
              {canManageBackup
                ? 'Download backup terlebih dahulu sebelum menghapus data bulan lama untuk menghemat database.'
                : 'Download arsip bulanan dalam format Excel atau CSV.'}
            </p>
          </div>
        </div>

        {isLoading ? (
          <div className="p-10 text-center text-xs text-[#787470] flex items-center justify-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin text-[#006041]" />
            <span>Memindai data bulanan di database...</span>
          </div>
        ) : months.length === 0 ? (
          <div className="p-10 text-center text-xs text-[#787470] space-y-3">
            <p>Belum ada data arsip bulanan yang tersimpan.</p>
            {canManageBackup && (
              <button
                type="button"
                onClick={handleOpenRestoreModal}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#006041] hover:bg-[#004d34] text-white font-bold text-xs cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5 text-[#d0d784]" />
                <span>Restore dari File Backup (.xlsx / .zip / .csv)</span>
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-[#f4f2ef] text-[11px] font-extrabold uppercase tracking-wider text-[#59575c] border-b border-[#e8e4dd]">
                  <th className="py-3 px-4">Bulan</th>
                  <th className="py-3 px-3 text-right">Snapshot Harian</th>
                  <th className="py-3 px-3 text-right">Baris LOO + NC</th>
                  <th className="py-3 px-3 text-right">MB51 (Bucket)</th>
                  <th className="py-3 px-3 text-right">Incoming Pkg</th>
                  <th className="py-3 px-3 text-right">Estimasi Size</th>
                  <th className="py-3 px-4 text-right">
                    {canManageBackup ? 'Aksi Backup & Hapus' : 'Aksi Backup'}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#efece6] text-xs">
                {months.map((m) => {
                  const isBusy = progress?.month === m.month;
                  const isBackedUp = backedUpMonths.has(m.month);
                  return (
                    <tr key={m.month} className="hover:bg-[#faf8f5] transition-colors">
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-extrabold text-[#1a4034] text-sm">{m.label}</span>
                          <span className="px-2 py-0.5 rounded-full bg-[#f4f2ef] text-[#59575c] font-mono text-[10.5px] font-bold">
                            {m.month}
                          </span>
                          {isBackedUp && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10.5px] font-bold">
                              <CheckCircle2 className="w-3 h-3" />
                              Sudah di-Backup
                            </span>
                          )}
                        </div>
                        {m.dateRange && (
                          <div className="text-[11px] text-[#787470] font-mono mt-0.5">
                            Rentang: {m.dateRange.start} s/d {m.dateRange.end}
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 px-3 text-right font-mono font-bold text-[#1a4034]">
                        {m.snapshotCount} hari
                      </td>
                      <td className="py-3.5 px-3 text-right font-mono text-[#4a4950]">
                        <div>{(m.looRows + m.ncProgressRows).toLocaleString('id-ID')}</div>
                        <div className="text-[10.5px] text-[#8c8882]">
                          LOO {m.looRows.toLocaleString('id-ID')} · NC {m.ncProgressRows.toLocaleString('id-ID')}
                        </div>
                      </td>
                      <td className="py-3.5 px-3 text-right font-mono text-[#4a4950]">
                        <div>{m.productivityRecords.toLocaleString('id-ID')}</div>
                        <div className="text-[10.5px] text-[#8c8882]">{m.productivityDays} hari kerja</div>
                      </td>
                      <td className="py-3.5 px-3 text-right font-mono text-[#4a4950]">
                        {m.incomingPkgCount.toLocaleString('id-ID')}
                      </td>
                      <td className="py-3.5 px-3 text-right font-mono font-semibold text-[#1a4034]">
                        {formatBytes(m.estimatedBytes)}
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="flex items-center justify-end gap-1.5 flex-wrap">
                          <button
                            type="button"
                            disabled={Boolean(progress) || isDeleting}
                            onClick={() => handleRunBackup(m, 'xlsx')}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-[#006041] hover:bg-[#004d34] text-white text-[11px] font-bold transition-colors disabled:opacity-50 cursor-pointer"
                            title="Download Excel (.xlsx)"
                          >
                            <FileSpreadsheet className="w-3.5 h-3.5 text-[#d0d784]" />
                            <span>Excel (.xlsx)</span>
                          </button>

                          <button
                            type="button"
                            disabled={Boolean(progress) || isDeleting}
                            onClick={() =>
                              handleRunBackup(
                                m,
                                exportFormat === 'csv_single' ? 'csv_single' : 'csv_zip'
                              )
                            }
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-[#e7f0ee] hover:bg-[#d6e7e1] text-[#006041] border border-[#b2d2c7] text-[11px] font-bold transition-colors disabled:opacity-50 cursor-pointer"
                            title={
                              exportFormat === 'csv_single'
                                ? 'Download CSV modul tunggal terpilih'
                                : 'Download CSV semua modul (.zip)'
                            }
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span>
                              {isBusy
                                ? 'Proses...'
                                : exportFormat === 'csv_single'
                                ? 'CSV (.csv)'
                                : 'CSV (.zip)'}
                            </span>
                          </button>

                          {canManageBackup && (
                            <button
                              type="button"
                              disabled={Boolean(progress) || isDeleting}
                              onClick={() => handleOpenDeleteModal(m)}
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[11px] font-bold transition-colors disabled:opacity-50 cursor-pointer"
                              title={`Hapus seluruh data bulan ${m.label}`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>Hapus</span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Safety Delete Modal */}
      {canManageBackup && deleteTarget && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-white border border-[#e8e4dd] shadow-xl overflow-hidden">
            <div className="px-5 py-4 bg-rose-600 text-white flex items-center justify-between">
              <div className="flex items-center gap-2 font-extrabold text-sm">
                <Trash2 className="w-4 h-4" />
                <span>Hapus Data Bulan {deleteTarget.label}</span>
              </div>
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => setDeleteTarget(null)}
                className="text-white/80 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs">
              {!backedUpMonths.has(deleteTarget.month) && (
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-amber-900 space-y-2">
                  <div className="flex items-start gap-2 font-semibold">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    <span>
                      Anda belum mengunduh backup bulan <strong>{deleteTarget.label}</strong> di sesi ini. Disarankan backup dulu agar tidak kehilangan riwayat data.
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={Boolean(progress) || isDeleting}
                    onClick={() => handleRunBackup(deleteTarget, 'xlsx')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#006041] hover:bg-[#004d34] text-white font-bold text-[11px] cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5 text-[#d0d784]" />
                    <span>Backup Excel Dulu (.xlsx)</span>
                  </button>
                </div>
              )}

              <div className="space-y-2">
                <span className="font-bold text-[#1a4034] block">Pilih data yang akan dihapus:</span>
                <label className="flex items-center justify-between p-2.5 rounded-xl border border-[#e8e4dd] bg-[#faf8f5] cursor-pointer">
                  <span className="flex items-center gap-2 font-semibold text-[#1a4034]">
                    <input
                      type="checkbox"
                      checked={deleteScopes.snapshots}
                      onChange={(e) =>
                        setDeleteScopes((s) => ({ ...s, snapshots: e.target.checked }))
                      }
                      className="rounded border-slate-300 text-[#006041]"
                    />
                    Snapshot Gudang &amp; SAP ({deleteTarget.snapshotCount} hari)
                  </span>
                  <span className="font-mono text-[#787470]">
                    {(deleteTarget.looRows + deleteTarget.ncProgressRows).toLocaleString('id-ID')} baris
                  </span>
                </label>

                <label className="flex items-center justify-between p-2.5 rounded-xl border border-[#e8e4dd] bg-[#faf8f5] cursor-pointer">
                  <span className="flex items-center gap-2 font-semibold text-[#1a4034]">
                    <input
                      type="checkbox"
                      checked={deleteScopes.productivity}
                      onChange={(e) =>
                        setDeleteScopes((s) => ({ ...s, productivity: e.target.checked }))
                      }
                      className="rounded border-slate-300 text-[#006041]"
                    />
                    Produktivitas MB51
                  </span>
                  <span className="font-mono text-[#787470]">
                    {deleteTarget.productivityRecords.toLocaleString('id-ID')} bucket
                  </span>
                </label>

                <label className="flex items-center justify-between p-2.5 rounded-xl border border-[#e8e4dd] bg-[#faf8f5] cursor-pointer">
                  <span className="flex items-center gap-2 font-semibold text-[#1a4034]">
                    <input
                      type="checkbox"
                      checked={deleteScopes.incoming_pkg}
                      onChange={(e) =>
                        setDeleteScopes((s) => ({ ...s, incoming_pkg: e.target.checked }))
                      }
                      className="rounded border-slate-300 text-[#006041]"
                    />
                    Audit Incoming Packaging
                  </span>
                  <span className="font-mono text-[#787470]">
                    {deleteTarget.incomingPkgCount.toLocaleString('id-ID')} record
                  </span>
                </label>
              </div>

              <div className="space-y-1.5">
                <label className="block font-bold text-[#1a4034]">
                  Ketik <code className="px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 font-mono">HAPUS_{deleteTarget.month}</code> untuk konfirmasi:
                </label>
                <input
                  type="text"
                  value={deleteConfirmText}
                  onChange={(e) => setDeleteConfirmText(e.target.value)}
                  placeholder={`HAPUS_${deleteTarget.month}`}
                  className="w-full rounded-xl border border-[#d9d4cb] px-3 py-2 text-xs font-mono focus:outline-none focus:border-rose-500"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={isDeleting}
                  onClick={() => setDeleteTarget(null)}
                  className="px-4 py-2 rounded-full border border-[#d9d4cb] text-[#4a4950] font-bold hover:bg-[#f4f2ef] cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={
                    isDeleting ||
                    deleteConfirmText.trim() !== `HAPUS_${deleteTarget.month}` ||
                    (!deleteScopes.snapshots &&
                      !deleteScopes.productivity &&
                      !deleteScopes.incoming_pkg)
                  }
                  onClick={handleConfirmDelete}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-rose-600 hover:bg-rose-700 text-white font-bold disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
                >
                  {isDeleting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>Hapus Permanen</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Restore Backup Modal */}
      {canManageBackup && showRestoreModal && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-2xl rounded-2xl bg-white border border-[#e8e4dd] shadow-xl overflow-hidden max-h-[90vh] flex flex-col">
            <div className="px-5 py-4 bg-gradient-to-r from-[#1a4034] to-[#006041] text-white flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2 font-extrabold text-sm">
                <Upload className="w-4 h-4 text-[#d0d784]" />
                <span>Restore Data dari File Backup</span>
              </div>
              <button
                type="button"
                disabled={isRestoring}
                onClick={() => {
                  setShowRestoreModal(false);
                  resetRestoreModalState();
                }}
                className="text-white/80 hover:text-white disabled:opacity-40 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs overflow-y-auto">
              <label
                onDragOver={(e) => {
                  e.preventDefault();
                  if (!isRestoring) setIsDraggingRestore(true);
                }}
                onDragLeave={() => setIsDraggingRestore(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDraggingRestore(false);
                  if (isRestoring) return;
                  const dropped = e.dataTransfer.files?.[0] || null;
                  handleSelectRestoreFile(dropped);
                }}
                className={cn(
                  'block rounded-2xl border-2 border-dashed p-5 text-center transition-all cursor-pointer',
                  isDraggingRestore
                    ? 'border-[#006041] bg-[#e7f0ee]/70'
                    : 'border-[#d6e7e1] bg-[#faf8f5] hover:border-[#006041] hover:bg-[#e7f0ee]/35',
                  isRestoring && 'opacity-50 pointer-events-none'
                )}
              >
                <input
                  type="file"
                  accept=".xlsx,.xls,.zip,.csv"
                  disabled={isRestoring}
                  onChange={(e) => {
                    const picked = e.target.files?.[0] || null;
                    handleSelectRestoreFile(picked);
                    e.currentTarget.value = '';
                  }}
                  className="hidden"
                />
                <Upload className="w-7 h-7 mx-auto text-[#006041] mb-2" />
                <p className="font-extrabold text-[#1a4034] text-sm">
                  {restoreFile
                    ? restoreFile.name
                    : 'Pilih atau seret file backup (.xlsx, _CSV.zip, atau .csv)'}
                </p>
                <p className="text-[11px] text-[#787470] mt-1">
                  Mendukung file <code className="font-mono">Backup_SPINDO_YYYY-MM.xlsx</code>,{' '}
                  <code className="font-mono">Backup_SPINDO_YYYY-MM_CSV.zip</code>, maupun CSV modul tunggal.
                </p>
              </label>

              {restoreFile && restoreFile.name.toLowerCase().endsWith('.csv') && (
                <div className="rounded-xl border border-[#e8e4dd] bg-[#faf8f5] p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <label className="font-bold text-[#1a4034] shrink-0">
                    Target Modul CSV Tunggal:
                  </label>
                  <select
                    value={restoreCsvModule}
                    disabled={isRestoring}
                    onChange={(e) => handleChangeRestoreCsvModule(e.target.value as BackupModuleId)}
                    className="w-full sm:w-72 rounded-xl border border-[#d9d4cb] bg-white px-3 py-1.5 text-xs font-semibold text-[#1a4034] focus:outline-none focus:border-[#006041]"
                  >
                    {BACKUP_MODULES.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label} ({m.csvFileName})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {restoreParseError && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-rose-800 flex items-start gap-2 font-semibold">
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <span>{restoreParseError}</span>
                </div>
              )}

              {restorePreview && (
                <div className="rounded-2xl border border-[#b2d2c7] bg-[#e7f0ee]/45 p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 text-[#006041]" />
                      <span className="font-extrabold text-sm text-[#1a4034]">
                        Preview Isi Backup — {restorePreview.payload.label}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="px-2 py-0.5 rounded-full bg-white border border-[#b2d2c7] font-mono text-[10.5px] font-bold text-[#006041]">
                        {restorePreview.payload.month}
                      </span>
                      <span className="px-2 py-0.5 rounded-full bg-[#006041] text-white font-mono text-[10.5px] font-bold uppercase">
                        .{restorePreview.sourceFormat}
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <div className="rounded-xl bg-white border border-[#d6e7e1] p-2.5">
                      <div className="text-[10px] font-bold uppercase text-[#787470]">Snapshot Harian</div>
                      <div className="font-mono font-extrabold text-sm text-[#1a4034] mt-0.5">
                        {restorePreview.payload.snapshots.length} hari
                      </div>
                    </div>
                    <div className="rounded-xl bg-white border border-[#d6e7e1] p-2.5">
                      <div className="text-[10px] font-bold uppercase text-[#787470]">MB51 Bucket</div>
                      <div className="font-mono font-extrabold text-sm text-[#1a4034] mt-0.5">
                        {restorePreview.payload.productivityRecords.length.toLocaleString('id-ID')}
                      </div>
                    </div>
                    <div className="rounded-xl bg-white border border-[#d6e7e1] p-2.5">
                      <div className="text-[10px] font-bold uppercase text-[#787470]">Incoming Pkg</div>
                      <div className="font-mono font-extrabold text-sm text-[#1a4034] mt-0.5">
                        {restorePreview.payload.incomingPackaging.length.toLocaleString('id-ID')}
                      </div>
                    </div>
                    <div className="rounded-xl bg-white border border-[#d6e7e1] p-2.5">
                      <div className="text-[10px] font-bold uppercase text-[#787470]">Total Baris</div>
                      <div className="font-mono font-extrabold text-sm text-[#1a4034] mt-0.5">
                        {restorePreview.totalRows.toLocaleString('id-ID')}
                      </div>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <div className="text-[10.5px] font-bold uppercase tracking-wider text-[#59575c]">
                      Modul Terdeteksi ({restorePreview.detectedModules.length})
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {restorePreview.detectedModules.map((modId) => {
                        const meta = BACKUP_MODULES.find((m) => m.id === modId);
                        const cnt = restorePreview.moduleRowCounts[modId] || 0;
                        return (
                          <span
                            key={modId}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white border border-[#b2d2c7] text-[11px] font-bold text-[#1a4034]"
                          >
                            <span>{meta?.label || modId}</span>
                            <span className="font-mono text-[#006041]">
                              {cnt.toLocaleString('id-ID')}
                            </span>
                          </span>
                        );
                      })}
                    </div>
                  </div>

                  <p className="text-[11px] text-[#4a4950] leading-relaxed">
                    Proses restore akan memulihkan tanggal/bulan dari file backup tanpa menghapus data bulan lain yang sudah tersimpan di database.
                  </p>
                </div>
              )}

              {restoreProgress && (
                <div className="rounded-xl border border-[#b2d2c7] bg-[#e7f0ee]/60 px-4 py-3 space-y-2">
                  <div className="flex items-center justify-between text-xs font-bold text-[#006041]">
                    <div className="flex items-center gap-2">
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>{restoreProgress.message}</span>
                    </div>
                    <span className="font-mono">{restoreProgress.pct}%</span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-white overflow-hidden border border-[#d6e7e1]">
                    <div
                      className="h-full bg-[#006041] transition-all duration-300 rounded-full"
                      style={{ width: `${restoreProgress.pct}%` }}
                    />
                  </div>
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={isRestoring}
                  onClick={() => {
                    setShowRestoreModal(false);
                    resetRestoreModalState();
                  }}
                  className="px-4 py-2 rounded-full border border-[#d9d4cb] text-[#4a4950] font-bold hover:bg-[#f4f2ef] disabled:opacity-40 cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={!restorePreview || isRestoring}
                  onClick={handleConfirmRestore}
                  className="inline-flex items-center gap-1.5 px-5 py-2 rounded-full bg-[#006041] hover:bg-[#004d34] text-white font-bold disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
                >
                  {isRestoring ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Upload className="w-3.5 h-3.5 text-[#d0d784]" />
                  )}
                  <span>{isRestoring ? 'Memulihkan...' : 'Mulai Restore ke Database'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
