'use client';

import React, { useState, useRef } from 'react';
import { Upload, FileSpreadsheet, X, CheckCircle2, AlertCircle, Loader2, Calendar, Clock } from 'lucide-react';
import {
  parseWorkbookFromFile,
  extractRowsFromWorkbook,
  extractRawMatrixFromWorkbook,
  parseExcelFiles,
  ParsedWarehouseState,
} from '../lib/parser';
import { parseDamagedPackagingFile } from '../lib/parseDamagedPackaging';
import { parseIncomingPackagingFile } from '../lib/parseIncomingPackaging';
import { parseNCProgressRows } from '../lib/parseNCProgress';
import {
  parseStockOpnameFile,
  parseStockOpnameSubcontFile,
  parseStockOpnameSubcontPipeFile,
  isSubcontSTOItem,
  isCoilOrStripSTOItem,
} from '../lib/parseStockOpname';
import { parseAuditSLocFile } from '../lib/parseAuditSLoc';
import { parseMB51File } from '../lib/parseMB51';
import { RolePermissions, hasProductivityUploadPermission } from '../types/auth';
import { WarehouseCapacityConfig, STOScope } from '../types/warehouse';

interface UploadModalProps {
  isOpen: boolean;
  onClose: () => void;
  onDataParsed: (
    newState: ParsedWarehouseState,
    onProgress?: (statusText: string) => void
  ) => Promise<void> | void;
  userPermissions?: RolePermissions;
  isAdmin?: boolean;
  capacityConfig?: WarehouseCapacityConfig;
}

interface UploadItemRowProps {
  canUpload: boolean;
  title: string;
  subtitle?: string;
  file: File | null;
  onFileChange: (file: File | null) => void;
  inputRef: React.RefObject<HTMLInputElement | null>;
  isPackaging?: boolean;
}

const MAX_UPLOAD_SIZE = 25 * 1024 * 1024; // 25 MB
const ALLOWED_UPLOAD_EXTS = ['.xlsx', '.xls', '.csv', '.tsv', '.txt'];

const UploadItemRow: React.FC<UploadItemRowProps> = ({
  canUpload,
  title,
  subtitle,
  file,
  onFileChange,
  inputRef,
  isPackaging = false
}) => {
  if (!canUpload) return null;

  const handleSelectFile = (selected: File | null) => {
    if (!selected) {
      onFileChange(null);
      return;
    }
    const ext = '.' + selected.name.split('.').pop()?.toLowerCase();
    if (!ALLOWED_UPLOAD_EXTS.includes(ext)) {
      alert(`Format file "${selected.name}" tidak didukung. Harap pilih file .xlsx, .xls, .csv, .tsv, atau .txt.`);
      if (inputRef.current) inputRef.current.value = '';
      return;
    }
    if (selected.size > MAX_UPLOAD_SIZE) {
      alert(`Ukuran file "${selected.name}" (${(selected.size / (1024 * 1024)).toFixed(1)} MB) melebihi batas maksimal 25 MB.`);
      if (inputRef.current) inputRef.current.value = '';
      return;
    }
    onFileChange(selected);
  };

  return (
    <div
      className={`px-4 py-2.5 transition-colors ${
        file ? 'bg-[#e7f0ee]/60' : 'hover:bg-[#faf8f5]'
      }`}
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <div
            className={`h-8 w-8 rounded-full flex items-center justify-center shrink-0 transition-colors ${
              file
                ? 'bg-[#006041] text-[#d0d784]'
                : isPackaging
                ? 'bg-amber-50 text-amber-700 border border-amber-200/60'
                : 'bg-[#f4f2ef] text-[#59575c]'
            }`}
          >
            {file ? (
              <CheckCircle2 className="h-3.5 w-3.5" />
            ) : (
              <FileSpreadsheet className="h-3.5 w-3.5" />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <span className="text-xs font-bold text-[#1a4034] block truncate">
              {title}
            </span>
            {subtitle && (
              <span className="text-[10.5px] text-[#787470] block truncate leading-tight mt-0.5 font-medium">
                {subtitle}
              </span>
            )}
          </div>
        </div>

        <input
          ref={inputRef}
          type="file"
          accept=".xlsx, .xls, .csv, .txt, .tsv"
          className="hidden"
          onChange={(e) => handleSelectFile(e.target.files?.[0] || null)}
        />

        {file ? (
          <div className="flex items-center gap-1.5 shrink-0">
            <div className="inline-flex items-center gap-1 max-w-[140px] px-2.5 py-0.5 rounded-full bg-white border border-[#b2d2c7] text-[11px] font-bold text-[#006041]">
              <span className="truncate">{file.name}</span>
              <span className="text-[9.5px] text-[#75813f] font-tabular shrink-0">
                {(file.size / 1024).toFixed(0)}K
              </span>
            </div>
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              className="px-2.5 py-0.5 text-[10.5px] font-bold text-[#006041] hover:bg-[#e7f0ee] rounded-full border border-[#b2d2c7] cursor-pointer transition-colors"
              title="Ganti file"
            >
              Ganti
            </button>
            <button
              type="button"
              onClick={() => {
                onFileChange(null);
                if (inputRef.current) inputRef.current.value = '';
              }}
              className="p-1 text-[#9d9992] hover:text-rose-600 rounded-full hover:bg-rose-50 transition-colors cursor-pointer"
              title="Hapus file"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              className="px-3 py-1 text-[11px] font-bold text-[#006041] hover:text-white bg-[#e7f0ee] hover:bg-[#006041] rounded-full transition-colors cursor-pointer shrink-0"
            >
              Pilih File
            </button>
          </div>
        )}
      </div>
    </div>
  );
};

export const UploadModal: React.FC<UploadModalProps> = ({
  isOpen,
  onClose,
  onDataParsed,
  userPermissions,
  isAdmin = false,
  capacityConfig
}) => {
  const [targetDate, setTargetDate] = useState<string>(() => {
    const today = new Date();
    const y = today.getFullYear();
    const m = String(today.getMonth() + 1).padStart(2, '0');
    const d = String(today.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  });

  const [pipeFile, setPipeFile] = useState<File | null>(null);
  const [coilFile, setCoilFile] = useState<File | null>(null);
  const [looFile, setLooFile] = useState<File | null>(null);
  const [packagingFile, setPackagingFile] = useState<File | null>(null);
  const [incomingFile, setIncomingFile] = useState<File | null>(null);
  const [stoFile, setStoFile] = useState<File | null>(null);
  const [stoSubcontFile, setStoSubcontFile] = useState<File | null>(null);
  const [stoSubcontPipeFile, setStoSubcontPipeFile] = useState<File | null>(null);
  const [auditSLocFile, setAuditSLocFile] = useState<File | null>(null);
  const [mb51File, setMb51File] = useState<File | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [uploadStatus, setUploadStatus] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const canUploadPipe = isAdmin || Boolean(userPermissions?.canUploadPipe ?? userPermissions?.canUploadSAP ?? true);
  const canUploadCoil = isAdmin || Boolean(userPermissions?.canUploadCoil ?? userPermissions?.canUploadSAP ?? true);
  const canUploadLoo = isAdmin || Boolean(userPermissions?.canUploadLoo ?? userPermissions?.canUploadSAP ?? true);
  const canUploadDamagedPkg = isAdmin || Boolean(userPermissions?.canUploadDamagedPkg ?? userPermissions?.canUploadSAP ?? true);
  const canUploadIncomingPkg = isAdmin || Boolean(userPermissions?.canUploadIncomingPkg ?? userPermissions?.canUploadSAP ?? true);
  const canUploadProgressNC = isAdmin || Boolean(userPermissions?.canUploadProgressNC ?? userPermissions?.canUploadSAP ?? true);
  const canUploadSTO = isAdmin || Boolean(userPermissions?.canUploadSTO ?? userPermissions?.canUploadSAP ?? true);
  const canUploadAuditSLoc = isAdmin || Boolean(userPermissions?.canUploadAuditSLoc ?? userPermissions?.canUploadSAP ?? true);
  const canUploadProductivity =
    isAdmin ||
    (userPermissions
      ? hasProductivityUploadPermission(undefined, userPermissions)
      : true);
  const canUploadMB51 = canUploadProgressNC || canUploadProductivity;
  const hasAnyUploadPermission = canUploadPipe || canUploadCoil || canUploadLoo || canUploadDamagedPkg || canUploadIncomingPkg || canUploadMB51 || canUploadSTO || canUploadAuditSLoc;

  const pipeInputRef = useRef<HTMLInputElement>(null);
  const coilInputRef = useRef<HTMLInputElement>(null);
  const looInputRef = useRef<HTMLInputElement>(null);
  const packagingInputRef = useRef<HTMLInputElement>(null);
  const incomingInputRef = useRef<HTMLInputElement>(null);
  const stoInputRef = useRef<HTMLInputElement>(null);
  const stoSubcontInputRef = useRef<HTMLInputElement>(null);
  const stoSubcontPipeInputRef = useRef<HTMLInputElement>(null);
  const auditSLocInputRef = useRef<HTMLInputElement>(null);
  const mb51InputRef = useRef<HTMLInputElement>(null);

  if (!isOpen) return null;

  const todayStr = (() => {
    const t = new Date();
    const y = t.getFullYear();
    const m = String(t.getMonth() + 1).padStart(2, '0');
    const d = String(t.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  })();

  const isBackdate = targetDate !== todayStr;
  const selectedCount = [pipeFile, coilFile, looFile, packagingFile, incomingFile, mb51File, stoFile, stoSubcontFile, stoSubcontPipeFile, auditSLocFile].filter(Boolean).length;

  const handleProcessFiles = async () => {
    if (!pipeFile && !coilFile && !looFile && !packagingFile && !incomingFile && !mb51File && !stoFile && !stoSubcontFile && !stoSubcontPipeFile && !auditSLocFile) {
      setErrorMsg('Silakan pilih minimal satu file spreadsheet export SAP (.xlsx / .xls).');
      return;
    }

    setIsLoading(true);
    setUploadStatus('Membaca & memproses file Excel...');
    setErrorMsg(null);
    // Beri 1 frame agar indikator loading langsung tampil sebelum parsing Excel
    await new Promise((resolve) => setTimeout(resolve, 0));

    try {
      let pipeRows: Record<string, unknown>[] = [];
      let coilRows: Record<string, unknown>[] = [];
      let looRows: Record<string, unknown>[] = [];
      let packagingRows: Record<string, unknown>[] = [];
      let incomingRows: Record<string, unknown>[] = [];
      let stoRawMatrix: unknown[][] = [];
      let stoSubcontRawMatrix: unknown[][] = [];
      let stoSubcontPipeRawMatrix: unknown[][] = [];
      let auditSLocRawMatrix: unknown[][] = [];
      let mb51Workbook: Awaited<ReturnType<typeof parseWorkbookFromFile>> | null = null;

      // 1. Baca seluruh file terpilih secara paralel dan parse tiap workbook HANYA SEKALI
      const isSameFileForPipeAndCoil = Boolean(
        pipeFile && coilFile &&
        (pipeFile === coilFile || (pipeFile.name === coilFile.name && pipeFile.size === coilFile.size))
      );

      const readTasks: Promise<void>[] = [];

      if (pipeFile && canUploadPipe) {
        readTasks.push((async () => {
          try {
            const wb = await parseWorkbookFromFile(pipeFile);
            pipeRows = extractRowsFromWorkbook(wb, 'pipa', true);
          } catch (e: unknown) {
            const m = e instanceof Error ? e.message : 'Format file tidak dapat dibaca';
            throw new Error(`File Data Pipa (${pipeFile.name}): ${m}`);
          }
        })());
      }

      if (coilFile && canUploadCoil && !isSameFileForPipeAndCoil) {
        readTasks.push((async () => {
          try {
            const wb = await parseWorkbookFromFile(coilFile);
            coilRows = extractRowsFromWorkbook(wb, 'coil', true);
          } catch (e: unknown) {
            const m = e instanceof Error ? e.message : 'Format file tidak dapat dibaca';
            throw new Error(`File Data Coil (${coilFile.name}): ${m}`);
          }
        })());
      }

      if (looFile && canUploadLoo) {
        readTasks.push((async () => {
          try {
            const wb = await parseWorkbookFromFile(looFile);
            looRows = extractRowsFromWorkbook(wb, 'loo', true);
          } catch (e: unknown) {
            const m = e instanceof Error ? e.message : 'Format file tidak dapat dibaca';
            throw new Error(`File Data LOO (${looFile.name}): ${m}`);
          }
        })());
      }

      if (packagingFile && canUploadDamagedPkg) {
        readTasks.push((async () => {
          try {
            const wb = await parseWorkbookFromFile(packagingFile);
            packagingRows = extractRowsFromWorkbook(wb);
          } catch (e: unknown) {
            const m = e instanceof Error ? e.message : 'Format file tidak dapat dibaca';
            throw new Error(`File Packaging Rusak (${packagingFile.name}): ${m}`);
          }
        })());
      }

      if (incomingFile && canUploadIncomingPkg) {
        readTasks.push((async () => {
          try {
            const wb = await parseWorkbookFromFile(incomingFile);
            incomingRows = extractRowsFromWorkbook(wb);
          } catch (e: unknown) {
            const m = e instanceof Error ? e.message : 'Format file tidak dapat dibaca';
            throw new Error(`File Incoming Packaging (${incomingFile.name}): ${m}`);
          }
        })());
      }

      if (stoFile && canUploadSTO) {
        readTasks.push((async () => {
          try {
            const wb = await parseWorkbookFromFile(stoFile);
            stoRawMatrix = extractRawMatrixFromWorkbook(wb);
          } catch (e: unknown) {
            const m = e instanceof Error ? e.message : 'Format file tidak dapat dibaca';
            throw new Error(`File Data Stock Opname (${stoFile.name}): ${m}`);
          }
        })());
      }

      if (stoSubcontFile && canUploadSTO) {
        readTasks.push((async () => {
          try {
            const wb = await parseWorkbookFromFile(stoSubcontFile);
            stoSubcontRawMatrix = extractRawMatrixFromWorkbook(wb);
          } catch (e: unknown) {
            const m = e instanceof Error ? e.message : 'Format file tidak dapat dibaca';
            throw new Error(`File Data Stock Opname Subcont Coil & Strip (${stoSubcontFile.name}): ${m}`);
          }
        })());
      }

      if (stoSubcontPipeFile && canUploadSTO) {
        readTasks.push((async () => {
          try {
            const wb = await parseWorkbookFromFile(stoSubcontPipeFile);
            stoSubcontPipeRawMatrix = extractRawMatrixFromWorkbook(wb);
          } catch (e: unknown) {
            const m = e instanceof Error ? e.message : 'Format file tidak dapat dibaca';
            throw new Error(`File Data Stock Opname Subcont Pipa (${stoSubcontPipeFile.name}): ${m}`);
          }
        })());
      }

      if (auditSLocFile && canUploadAuditSLoc) {
        readTasks.push((async () => {
          try {
            const wb = await parseWorkbookFromFile(auditSLocFile);
            auditSLocRawMatrix = extractRawMatrixFromWorkbook(wb);
          } catch (e: unknown) {
            const m = e instanceof Error ? e.message : 'Format file tidak dapat dibaca';
            throw new Error(`File Data Audit SLoc (${auditSLocFile.name}): ${m}`);
          }
        })());
      }

      if (mb51File && canUploadMB51) {
        readTasks.push((async () => {
          try {
            mb51Workbook = await parseWorkbookFromFile(mb51File);
          } catch (e: unknown) {
            const m = e instanceof Error ? e.message : 'Format file tidak dapat dibaca';
            throw new Error(`File SAP MB51 (${mb51File.name}): ${m}`);
          }
        })());
      }

      await Promise.all(readTasks);

      // 2. Parse struktur data (otomatis segregasi pipe vs coil jika 1 file zppshstock diupload di slot pipa)
      let parsedResult: ParsedWarehouseState;
      try {
        parsedResult = parseExcelFiles(pipeRows, coilRows, looRows, { customCapacities: capacityConfig });
      } catch (e: unknown) {
        const m = e instanceof Error ? e.message : 'Format kolom tidak cocok dengan template SAP';
        throw new Error(`Gagal memproses data Stock / LOO: ${m}`);
      }

      const uploadedCategories: ('pipe' | 'coil' | 'loo' | 'damaged_pkg' | 'incoming_pkg' | 'progress_nc' | 'sto' | 'audit_sloc' | 'productivity')[] = [];

      if (pipeFile && pipeRows.length > 0) {
        const pipeStockTotal = (parsedResult.pipeCapacities || []).reduce((acc, c) => acc + (c.stock || 0), 0);
        if (pipeStockTotal > 0 || (parsedResult.ncWarehouseData && parsedResult.ncWarehouseData.length > 0)) {
          uploadedCategories.push('pipe');
        }
        // Jika 1 file zppshstock diupload di slot pipa dan memuat data coil/strip:
        const coilTotalFromPipe = (parsedResult.coilStripData || []).reduce((acc, c) => acc + (c.totalTon || 0), 0);
        const hasCoilDataFromPipe = coilTotalFromPipe > 0 || (parsedResult.unfifoCoilData && parsedResult.unfifoCoilData.length > 0) || (parsedResult.coilStripData && parsedResult.coilStripData.some(c => (c.totalQty || 0) > 0));
        if (!coilFile && hasCoilDataFromPipe && !uploadedCategories.includes('coil')) {
          uploadedCategories.push('coil');
        }
      }

      if (coilFile && coilRows.length > 0) {
        if (!uploadedCategories.includes('coil')) {
          uploadedCategories.push('coil');
        }
        // Jika file yang diunggah di slot coil memuat data pipa juga:
        const pipeStockTotalFromCoil = (parsedResult.pipeCapacities || []).reduce((acc, c) => acc + (c.stock || 0), 0);
        if (!pipeFile && pipeStockTotalFromCoil > 0 && !uploadedCategories.includes('pipe')) {
          uploadedCategories.push('pipe');
        }
      }

      if (looFile && looRows.length > 0) {
        const looCount = (parsedResult.looSTData?.length || 0) + (parsedResult.looLTData?.length || 0);
        if (looCount === 0) {
          throw new Error(`File LOO (${looFile.name}) terbaca ${looRows.length} baris, namun tidak ditemukan kolom order/material yang cocok. Pastikan file memuat kolom Material/Ukuran dan Kurang(KG)/Order.`);
        }
        uploadedCategories.push('loo');
      }

      if (packagingFile && canUploadDamagedPkg && packagingRows.length > 0) {
        try {
          parsedResult.damagedPackagingData = parseDamagedPackagingFile(packagingRows);
          uploadedCategories.push('damaged_pkg');
        } catch (e: unknown) {
          const m = e instanceof Error ? e.message : 'Format kolom Packaging Rusak tidak sesuai';
          throw new Error(`Gagal memproses Packaging Rusak: ${m}`);
        }
      }

      if (incomingFile && canUploadIncomingPkg && incomingRows.length > 0) {
        try {
          parsedResult.incomingPackagingData = parseIncomingPackagingFile(incomingRows);
          uploadedCategories.push('incoming_pkg');
        } catch (e: unknown) {
          const m = e instanceof Error ? e.message : 'Format kolom Incoming Packaging tidak sesuai';
          throw new Error(`Gagal memproses Incoming Packaging: ${m}`);
        }
      }

      if ((stoFile || stoSubcontFile || stoSubcontPipeFile) && canUploadSTO) {
        let parsedStoMain: ReturnType<typeof parseStockOpnameFile> = [];
        let parsedStoSubcont: ReturnType<typeof parseStockOpnameSubcontFile> = [];
        let parsedStoSubcontPipe: ReturnType<typeof parseStockOpnameSubcontPipeFile> = [];

        if (stoFile && stoRawMatrix.length > 0) {
          try {
            parsedStoMain = parseStockOpnameFile(stoRawMatrix);
            if (!parsedStoMain || parsedStoMain.length === 0) {
              throw new Error('Tidak ada baris data Stock Opname yang valid ditemukan. Pastikan file Excel memuat kolom Material/Batch dan Qty/Actual.');
            }
          } catch (e: unknown) {
            const m = e instanceof Error ? e.message : 'Format kolom Stock Opname tidak sesuai';
            throw new Error(`Gagal memproses Data Stock Opname: ${m}`);
          }
        }

        if (stoSubcontFile && stoSubcontRawMatrix.length > 0) {
          try {
            parsedStoSubcont = parseStockOpnameSubcontFile(stoSubcontRawMatrix);
            if (!parsedStoSubcont || parsedStoSubcont.length === 0) {
              throw new Error('Tidak ada baris data STO Subcont Coil & Strip yang valid ditemukan. Pastikan file memuat kolom Material Number/Batch, PCS SAP, KG SAP, Actual, dan Subcont.');
            }
          } catch (e: unknown) {
            const m = e instanceof Error ? e.message : 'Format kolom STO Subcont Coil & Strip tidak sesuai';
            throw new Error(`Gagal memproses Data Stock Opname Subcont (Coil & Strip): ${m}`);
          }
        }

        if (stoSubcontPipeFile && stoSubcontPipeRawMatrix.length > 0) {
          try {
            parsedStoSubcontPipe = parseStockOpnameSubcontPipeFile(stoSubcontPipeRawMatrix);
            if (!parsedStoSubcontPipe || parsedStoSubcontPipe.length === 0) {
              throw new Error('Tidak ada baris data STO Subcont Pipa yang valid ditemukan. Pastikan file memuat kolom Kode Material, PCS LT, KG, TOTAL, Keterangan, dan Subcont.');
            }
          } catch (e: unknown) {
            const m = e instanceof Error ? e.message : 'Format kolom STO Subcont Pipa tidak sesuai';
            throw new Error(`Gagal memproses Data Stock Opname Subcont (Pipa): ${m}`);
          }
        }

        const combinedSto = [...parsedStoMain, ...parsedStoSubcont, ...parsedStoSubcontPipe];
        if (combinedSto.length > 0) {
          parsedResult.stoData = combinedSto;
          const scopes = new Set<STOScope>();
          for (const item of combinedSto) {
            if (!isSubcontSTOItem(item)) scopes.add('main');
            else if (isCoilOrStripSTOItem(item)) scopes.add('subcont_coil');
            else scopes.add('subcont_pipe');
          }
          parsedResult.stoScopes = scopes.size >= 3 ? ['all'] : Array.from(scopes);
          parsedResult.stoScope = parsedResult.stoScopes.length === 1 ? parsedResult.stoScopes[0] : 'all';
          uploadedCategories.push('sto');
        }
      }

      if (auditSLocFile && canUploadAuditSLoc && auditSLocRawMatrix.length > 0) {
        try {
          const parsedAudit = parseAuditSLocFile(auditSLocRawMatrix);
          if (!parsedAudit || parsedAudit.length === 0) {
            throw new Error('Tidak ada baris data Audit SLoc yang valid ditemukan. Pastikan file Excel memuat 14 kolom laporan SAP (Label, Plant, SLoc, Material, Batch, dll).');
          }
          parsedResult.auditSLocData = parsedAudit;
          uploadedCategories.push('audit_sloc');
        } catch (e: unknown) {
          const m = e instanceof Error ? e.message : 'Format kolom Audit SLoc tidak sesuai';
          throw new Error(`Gagal memproses Data Audit SLoc: ${m}`);
        }
      }

      // Ekstraksi Terpadu File SAP MB51 (Progres NC, Repair & Produktivitas Gudang) dari workbook yang sudah di-parse sekali
      if (mb51File && canUploadMB51 && mb51Workbook) {
        let mb51Rows: Record<string, unknown>[] = [];
        let mb51RawMatrix: unknown[][] = [];

        if (canUploadProgressNC) {
          try {
            mb51Rows = extractRowsFromWorkbook(mb51Workbook);
          } catch {
            mb51Rows = [];
          }
        }
        if (canUploadProductivity) {
          try {
            mb51RawMatrix = extractRawMatrixFromWorkbook(mb51Workbook, 'mb51');
          } catch {
            mb51RawMatrix = [];
          }
        }

        let hasExtractedAny = false;

        // 1. Ekstraksi Data Transaksi Progres NC & Repair (MVT 309, 261, 101)
        if (canUploadProgressNC && mb51Rows.length > 0) {
          try {
            const parsedNC = parseNCProgressRows(mb51Rows);
            if (parsedNC && parsedNC.length > 0) {
              parsedResult.ncProgressData = parsedNC;
              uploadedCategories.push('progress_nc');
              hasExtractedAny = true;
            }
          } catch (ncErr: unknown) {
            console.warn('Progres NC tidak terdeteksi pada file MB51:', ncErr);
          }
        }

        // 2. Ekstraksi Data Produktivitas Tenaga Kerja Gudang (Shift & HandHeld)
        let prodFailReason: string | null = null;
        if (canUploadProductivity) {
          const tryParseProductivity = (matrix: unknown[][]) => {
            if (!matrix || matrix.length === 0) return null;
            const res = parseMB51File(matrix, mb51File.name, targetDate);
            return res && res.records.length > 0 ? res : null;
          };

          let parsedMB51 = null;
          try {
            parsedMB51 = tryParseProductivity(mb51RawMatrix);
          } catch (e1: unknown) {
            prodFailReason = e1 instanceof Error ? e1.message : String(e1);
          }

          if (!parsedMB51) {
            try {
              const fallbackMatrix = extractRawMatrixFromWorkbook(mb51Workbook);
              parsedMB51 = tryParseProductivity(fallbackMatrix);
              if (parsedMB51) prodFailReason = null;
            } catch (e2: unknown) {
              prodFailReason = prodFailReason || (e2 instanceof Error ? e2.message : String(e2));
            }
          }

          if (parsedMB51) {
            parsedResult.productivityData = parsedMB51;
            uploadedCategories.push('productivity');
            hasExtractedAny = true;
          } else {
            console.warn('Produktivitas MB51 tidak terdeteksi pada file:', prodFailReason || '0 record valid');
          }
        }

        if (!hasExtractedAny) {
          const detail = prodFailReason ? ` Detail: ${prodFailReason}` : '';
          throw new Error(`File SAP MB51 (${mb51File.name}) tidak memuat transaksi valid untuk Progres NC maupun Produktivitas Gudang.${detail}`);
        }
      }

      parsedResult.uploadedCategories = uploadedCategories;

      // 3. Format timestamp dan snapshotKey berdasarkan tanggal yang dipilih
      const chosenDate = targetDate || todayStr;
      const [yVal, mVal, dVal] = chosenDate.split('-');
      const formattedDate = `${dVal}/${mVal}/${yVal}`;
      const nowTime = new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

      parsedResult.lastUpdated = `${formattedDate}, ${nowTime}`;
      parsedResult.snapshotKey = `snap_${chosenDate}`;
      parsedResult.targetDate = chosenDate;

      setUploadStatus('Menyimpan data ke server database...');
      await onDataParsed(parsedResult, (msg) => setUploadStatus(msg));

      // Bersihkan pilihan file setelah sinkronisasi server benar-benar selesai
      setPipeFile(null);
      setCoilFile(null);
      setLooFile(null);
      setPackagingFile(null);
      setIncomingFile(null);
      setStoFile(null);
      setStoSubcontFile(null);
      setStoSubcontPipeFile(null);
      setAuditSLocFile(null);
      setMb51File(null);
      onClose();
    } catch (err: unknown) {
      console.error('Upload Error:', err);
      const msg = err instanceof Error
        ? err.message
        : 'Gagal memproses file. Pastikan format kolom file sesuai export standar SAP (MB52 / MB51 / ZMM / LOO / Packaging).';
      setErrorMsg(msg);
    } finally {
      setIsLoading(false);
      setUploadStatus('');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#18191f]/60 backdrop-blur-xs p-4 overflow-y-auto animate-in fade-in duration-150">
      <div className="w-full max-w-[520px] max-h-[92vh] my-auto flex flex-col rounded-[24px] border border-[#e6e2db] bg-white shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-150">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#efece6] px-5 py-4 bg-[#faf8f5] shrink-0">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-full bg-[#e7f0ee] border border-[#cde0d9] text-[#006041] shrink-0">
              <Upload className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-extrabold text-[#1a4034] tracking-tight leading-tight">Upload Raw Data SAP</h2>
              <p className="text-[11px] text-[#787470] font-medium leading-tight mt-0.5">Impor data stock pipa, coil/strip, LOO, dan transaksi harian</p>
            </div>
          </div>
          <button
            type="button"
            disabled={isLoading}
            onClick={onClose}
            className="rounded-full p-1.5 text-[#787470] hover:bg-[#e7f0ee] hover:text-[#006041] disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Form Body */}
        <div className="p-4 space-y-3 overflow-y-auto flex-1">
          {errorMsg && (
            <div className="flex items-start gap-2 rounded-2xl border border-rose-200 bg-rose-50/80 p-3 text-xs text-rose-900 font-medium">
              <AlertCircle className="h-4 w-4 shrink-0 text-rose-600 mt-0.5" />
              <div className="flex-1 min-w-0">
                <span className="font-bold block mb-0.5">Terjadi Kendala Pemrosesan File:</span>
                <span className="text-rose-800 text-[11px] leading-snug">{errorMsg}</span>
              </div>
            </div>
          )}

          {/* Tanggal Data Snapshot - Fore Linen Pill Bar */}
          <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-2xl bg-[#f4f2ef] border border-[#e6e2db]">
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <Calendar className="h-3.5 w-3.5 text-[#006041] shrink-0" />
              <span className="text-xs font-semibold text-[#59575c] shrink-0">Tanggal Snapshot:</span>
              <input
                type="date"
                value={targetDate}
                onChange={(e) => setTargetDate(e.target.value)}
                className="bg-transparent font-bold text-[#1a4034] focus:outline-none cursor-pointer text-xs min-w-0 flex-1"
              />
            </div>
            {isBackdate ? (
              <div className="flex items-center gap-1.5 shrink-0">
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 text-[10px] font-bold text-amber-800 border border-amber-200/80">
                  <Clock className="h-2.5 w-2.5 text-amber-600" />
                  Backdate
                </span>
                <button
                  type="button"
                  onClick={() => setTargetDate(todayStr)}
                  className="text-[10.5px] font-bold text-[#006041] hover:underline cursor-pointer"
                  title="Kembalikan ke hari ini"
                >
                  Reset
                </button>
              </div>
            ) : (
              <span className="fore-dashed-pill inline-flex items-center px-2.5 py-0.5 text-[10px] font-bold shrink-0">
                Hari Ini
              </span>
            )}
          </div>

          {!hasAnyUploadPermission && (
            <div className="flex items-center gap-2 rounded-2xl border border-[#e6e2db] bg-[#f4f2ef] p-3 text-xs text-[#787470] font-medium text-center justify-center">
              <AlertCircle className="h-4 w-4 shrink-0 text-[#9d9992]" />
              <span>Role Anda saat ini tidak memiliki izin untuk mengunggah file raw data manapun.</span>
            </div>
          )}

          {/* Unified Clean List Container */}
          <div className="rounded-[18px] border border-[#e6e2db] bg-white divide-y divide-[#efece6] overflow-hidden">
            {/* 1. Raw Stock Pipa */}
            <UploadItemRow
              canUpload={canUploadPipe}
              title="Data Stock Pipa (zppshstock)"
              file={pipeFile}
              onFileChange={setPipeFile}
              inputRef={pipeInputRef}
            />

            {/* 2. Raw Stock Coil & Strip */}
            <UploadItemRow
              canUpload={canUploadCoil}
              title="Data Stock Coil & Strip (Bahan Baku)"
              file={coilFile}
              onFileChange={setCoilFile}
              inputRef={coilInputRef}
            />

            {/* 3. Raw LOO Outstanding */}
            <UploadItemRow
              canUpload={canUploadLoo}
              title="Data LOO (Delivery Order)"
              file={looFile}
              onFileChange={setLooFile}
              inputRef={looInputRef}
            />

            {/* 4. Data Packaging Rusak (NG) */}
            <UploadItemRow
              canUpload={canUploadDamagedPkg}
              title="Data Packaging Rusak (RTP NG)"
              file={packagingFile}
              onFileChange={setPackagingFile}
              inputRef={packagingInputRef}
              isPackaging={true}
            />

            {/* 5. Data Incoming & Mutasi Packaging (RTP) */}
            <UploadItemRow
              canUpload={canUploadIncomingPkg}
              title="Data Incoming & Mutasi Packaging (RTP)"
              file={incomingFile}
              onFileChange={setIncomingFile}
              inputRef={incomingInputRef}
              isPackaging={true}
            />

            {/* 6. Data Transaksi SAP MB51 */}
            <UploadItemRow
              canUpload={canUploadMB51}
              title="Data Transaksi SAP MB51"
              file={mb51File}
              onFileChange={setMb51File}
              inputRef={mb51InputRef}
            />

            {/* 7. Data Stock Opname (Actual vs SAP) */}
            <UploadItemRow
              canUpload={canUploadSTO}
              title="Data Stock Opname (Actual vs SAP)"
              file={stoFile}
              onFileChange={setStoFile}
              inputRef={stoInputRef}
            />

            {/* 8. Data Stock Opname Subcont (Coil & Strip) */}
            <UploadItemRow
              canUpload={canUploadSTO}
              title="Data Stock Opname Subcont (Coil & Strip)"
              file={stoSubcontFile}
              onFileChange={setStoSubcontFile}
              inputRef={stoSubcontInputRef}
            />

            {/* 9. Data Stock Opname Subcont (Pipa) */}
            <UploadItemRow
              canUpload={canUploadSTO}
              title="Data Stock Opname Subcont (Pipa)"
              file={stoSubcontPipeFile}
              onFileChange={setStoSubcontPipeFile}
              inputRef={stoSubcontPipeInputRef}
            />

            {/* 10. Data Audit SLoc Harian */}
            <UploadItemRow
              canUpload={canUploadAuditSLoc}
              title="Data Audit SLoc Harian"
              file={auditSLocFile}
              onFileChange={setAuditSLocFile}
              inputRef={auditSLocInputRef}
            />
          </div>
        </div>

        {/* Modal Footer */}
        <div className="flex items-center justify-between gap-2 border-t border-[#efece6] bg-[#faf8f5] px-5 py-3 shrink-0">
          <div className="text-xs text-[#787470] font-medium min-w-0 truncate">
            {isLoading && uploadStatus ? (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-50 text-amber-800 border border-amber-200 font-semibold text-[10.5px] max-w-full truncate">
                <Loader2 className="w-3 h-3 animate-spin shrink-0 text-amber-700" />
                <span className="truncate">{uploadStatus}</span>
              </span>
            ) : selectedCount > 0 ? (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#e7f0ee] text-[#006041] border border-[#cde0d9] font-bold text-[10.5px]">
                <span className="w-1.5 h-1.5 rounded-full bg-[#006041]"></span>
                {selectedCount} file dipilih
              </span>
            ) : (
              <span className="text-[#9d9992] text-[11px]">Belum ada file dipilih</span>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={isLoading}
              onClick={onClose}
              className="rounded-full border border-[#e6e2db] bg-white px-4 py-1.5 text-xs font-bold text-[#3d3c42] hover:bg-[#f4f2ef] hover:text-[#1a4034] disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer transition-colors"
            >
              Batal
            </button>
            <button
              type="button"
              disabled={isLoading || selectedCount === 0}
              onClick={handleProcessFiles}
              className="fore-pill-primary flex items-center gap-1.5 px-4.5 py-1.5 text-xs disabled:opacity-45 cursor-pointer"
            >
              {isLoading ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#d0d784]" />
                  <span>Menyimpan...</span>
                </>
              ) : (
                <>
                  <Upload className="h-3.5 w-3.5 text-[#d0d784]" />
                  <span>{isBackdate ? `Upload (${targetDate})` : 'Upload'}</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
