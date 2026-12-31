'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Chart as ChartJS, registerables } from 'chart.js';
import { Bar, Doughnut } from 'react-chartjs-2';
import {
  Users,
  CheckCircle2,
  Clock,
  AlertTriangle,
  RefreshCw,
  Settings,
  Settings2,
  SlidersHorizontal,
  Search,
  RotateCcw,
  ExternalLink,
  TrendingUp,
  BarChart3,
  PieChart,
  Table2,
  Calculator,
  KeyRound,
  X,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Trash2,
  Calendar,
  Building2,
  ShieldCheck,
  Wallet,
  Upload,
  Download,
  FileSpreadsheet,
} from 'lucide-react';
import type {
  ActualOvertimeRow,
  ActualOvertimeStore,
  AutoOutboundMonthMap,
  ManpowerOvertimeConfig,
  ManpowerOvertimeDataset,
  ManpowerOvertimeMonthParams,
  ManpowerOvertimeSyncMeta,
  MonthlyActualOvertime,
} from '@/types/manpowerOvertime';
import {
  buildDummyMonthlyActuals,
  downloadActualOvertimeTemplate,
  parseActualOvertimeWorkbook,
  reconcileOtPlanVsActual,
  type OtMatchStatus,
} from '@/lib/otActualsUtils';
import { formatQty, cn } from '@/lib/utils';
import { tooltipStyle } from '@/lib/chartTheme';
import {
  MenuBanner,
  BannerSelect,
  SURFACE_SEGMENT_WRAP,
  SURFACE_SEGMENT_BTN,
  SURFACE_RESET_BTN,
} from './MenuBanner';
import { CustomizableCard } from './CustomizableCard';
import { useRegisterHeaderExport } from './HeaderExportContext';
import { useUITheme } from './UIThemeContext';

ChartJS.register(...registerables);

type ShiftScope = 'ALL' | '1' | '2' | '3';
type StatusFilter = 'ALL' | 'approved' | 'pending' | 'draft';
type SectionMetric = 'ot' | 'regular' | 'emp';
type TrendMode = 'actual' | 'converted';
type EmpSortKey =
  | 'employeeName'
  | 'sectionName'
  | 'scheduledShifts'
  | 'regularHours'
  | 'overtimeHours'
  | 'convertedHours'
  | 'approvedCount';

interface ManpowerOvertimeViewProps {
  canSync?: boolean;
}

const MONTH_ID = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'Mei',
  'Jun',
  'Jul',
  'Agu',
  'Sep',
  'Okt',
  'Nov',
  'Des',
];

function formatMonthLabel(ym: string | null | undefined): string {
  if (!ym || !/^\d{4}-\d{2}$/.test(ym)) return ym || '-';
  const [y, m] = ym.split('-');
  const idx = Math.max(0, Math.min(11, parseInt(m, 10) - 1));
  return `${MONTH_ID[idx]} ${y}`;
}

function formatNum(val: number, decimals = 1): string {
  return new Intl.NumberFormat('id-ID', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(Number.isFinite(val) ? val : 0);
}

function formatRupiah(val: number): string {
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(Number.isFinite(val) ? val : 0);
}

function formatShortDateWib(iso: string | null | undefined): string {
  if (!iso) return '-';
  try {
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return iso;
    return new Intl.DateTimeFormat('id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      timeZone: 'Asia/Jakarta',
    }).format(dt);
  } catch {
    return iso.slice(0, 10);
  }
}

function getCurrentWibYearMonth(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    timeZone: 'Asia/Jakarta',
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === 'year')?.value || String(new Date().getFullYear());
  const m =
    parts.find((p) => p.type === 'month')?.value ||
    String(new Date().getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

function buildRecentMonths(count = 8): string[] {
  const cur = getCurrentWibYearMonth();
  const [y0, m0] = cur.split('-').map(Number);
  const list: string[] = [];
  for (let i = 0; i < count; i++) {
    const dt = new Date(Date.UTC(y0, m0 - 1 - i, 1));
    list.push(`${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`);
  }
  return list;
}

const DEFAULT_CONFIG: ManpowerOvertimeConfig = {
  autoSyncEnabled: true,
  autoSyncIntervalMinutes: 30,
  defaultRequiredManpower: null,
  defaultRequiredBySection: {},
  defaultHourlyOtRateRp: null,
  monthlyParams: {},
};

function parseOptionalNumber(raw: string): number | null {
  const cleaned = raw.trim().replace(',', '.');
  if (!cleaned) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) && num >= 0 ? num : null;
}

export const ManpowerOvertimeView: React.FC<ManpowerOvertimeViewProps> = ({
  canSync = true,
}) => {
  const { isVeloHub } = useUITheme();

  // Remote synced state
  const [dataset, setDataset] = useState<ManpowerOvertimeDataset | null>(null);
  const [config, setConfig] = useState<ManpowerOvertimeConfig>(DEFAULT_CONFIG);
  const [autoOutboundByMonth, setAutoOutboundByMonth] = useState<AutoOutboundMonthMap>({});
  const [actualsByMonth, setActualsByMonth] = useState<ActualOvertimeStore>({});
  const [syncMeta, setSyncMeta] = useState<ManpowerOvertimeSyncMeta | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);

  // Plan vs Actual (GAP) reconciliation UI state
  const [tableView, setTableView] = useState<'gap' | 'schedule'>('gap');
  const [gapFilter, setGapFilter] = useState<'ALL' | OtMatchStatus>('ALL');
  const [gapPage, setGapPage] = useState(1);
  const [hideDummyPreview, setHideDummyPreview] = useState(false);

  // Upload OT Aktual modal state
  const [showUploadModal, setShowUploadModal] = useState(false);
  const [upMonth, setUpMonth] = useState<string>(getCurrentWibYearMonth());
  const [upFileName, setUpFileName] = useState('');
  const [upSheetName, setUpSheetName] = useState('Data Overtime Warehouse');
  const [upRows, setUpRows] = useState<ActualOvertimeRow[]>([]);
  const [upDetectedCols, setUpDetectedCols] = useState<string[]>([]);
  const [upTotalOt, setUpTotalOt] = useState(0);
  const [upTotalCost, setUpTotalCost] = useState<number | null>(null);
  const [upParsing, setUpParsing] = useState(false);
  const [upSaving, setUpSaving] = useState(false);
  const [upMsg, setUpMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [selectedSyncMonth, setSelectedSyncMonth] = useState<string>(getCurrentWibYearMonth());
  const [statusBanner, setStatusBanner] = useState<{
    type: 'success' | 'warning' | 'error';
    message: string;
    code?: string;
  } | null>(null);

  // Guard so auto-sync runs cleanly without loop
  const autoSyncTriggeredRef = useRef(false);

  // Filters
  const [shiftScope, setShiftScope] = useState<ShiftScope>('ALL');
  const [selectedSection, setSelectedSection] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
  const [searchTerm, setSearchTerm] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (searchOpen) {
      searchInputRef.current?.focus();
    }
  }, [searchOpen]);

  // Chart toggles
  const [trendMode, setTrendMode] = useState<TrendMode>('actual');
  const [sectionMetric, setSectionMetric] = useState<SectionMetric>('ot');

  // Table sort & pagination
  const [sortKey, setSortKey] = useState<EmpSortKey>('overtimeHours');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 20;

  // Modals & header actions menu
  const [showActionsMenu, setShowActionsMenu] = useState(false);
  const actionsMenuRef = useRef<HTMLDivElement>(null);
  const [showConnModal, setShowConnModal] = useState(false);
  const [showParamModal, setShowParamModal] = useState(false);

  useEffect(() => {
    if (!showActionsMenu) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (actionsMenuRef.current && !actionsMenuRef.current.contains(event.target as Node)) {
        setShowActionsMenu(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setShowActionsMenu(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [showActionsMenu]);

  // Connection modal fields
  const [cfgToken, setCfgToken] = useState('');
  const [cfgShowTokenInput, setCfgShowTokenInput] = useState(false);
  const [cfgTesting, setCfgTesting] = useState(false);
  const [cfgConnMsg, setCfgConnMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );
  const [cfgAutoSync, setCfgAutoSync] = useState(true);
  const [cfgInterval, setCfgInterval] = useState('30');

  // Formula parameter modal fields
  const [pRequiredMp, setPRequiredMp] = useState('');
  const [pRequiredBySection, setPRequiredBySection] = useState<Record<string, string>>({});
  const [pActualAttend, setPActualAttend] = useState('');
  const [pSchedAttend, setPSchedAttend] = useState('');
  const [pBudgetOt, setPBudgetOt] = useState('');
  const [pHourlyRate, setPHourlyRate] = useState('');
  const [pManualCost, setPManualCost] = useState('');
  const [pOutboundTonOverride, setPOutboundTonOverride] = useState('');
  const [pOtOutputTon, setPOtOutputTon] = useState('');
  const [pOutboundSections, setPOutboundSections] = useState<string[]>([]);
  const [pSaving, setPSaving] = useState(false);
  const [pMsg, setPMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const loadStored = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/manpower-overtime', { cache: 'no-store' });
      const json = await res.json();
      if (res.ok && json.success) {
        const ds = (json.data || null) as ManpowerOvertimeDataset | null;
        const cfg = (json.config || DEFAULT_CONFIG) as ManpowerOvertimeConfig;
        setDataset(ds);
        setConfig(cfg);
        setAutoOutboundByMonth(json.autoOutboundByMonth || {});
        setActualsByMonth(json.actualsByMonth || {});
        setSyncMeta(json.syncMeta || null);
        setCfgAutoSync(cfg.autoSyncEnabled);
        setCfgInterval(String(cfg.autoSyncIntervalMinutes || 30));
        if (ds?.month) setSelectedSyncMonth(ds.month);
      } else {
        setStatusBanner({
          type: 'error',
          message: json.error || 'Gagal memuat data Manpower & Overtime.',
        });
      }
    } catch {
      setStatusBanner({
        type: 'error',
        message: 'Gagal menghubungi server API Manpower & Overtime.',
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadStored();
  }, [loadStored]);

  const handleSync = useCallback(
    async (opts?: { month?: string; authToken?: string; silent?: boolean }) => {
      const targetMonth = opts?.month || selectedSyncMonth || getCurrentWibYearMonth();
      if (!opts?.silent) setStatusBanner(null);
      setSyncing(true);
      try {
        const res = await fetch('/api/manpower-overtime/sync', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'sync',
            month: targetMonth,
            authToken: opts?.authToken || undefined,
            saveToken: Boolean(opts?.authToken),
          }),
        });
        const json = await res.json();
        if (!res.ok || !json.success) {
          if (!opts?.silent) {
            setStatusBanner({
              type: json.code === 'SHIFTAPP_AUTH_EXPIRED' ? 'warning' : 'error',
              message: json.error || 'Sinkronisasi ShiftApp gagal.',
              code: json.code,
            });
          } else if (json.code === 'SHIFTAPP_AUTH_EXPIRED') {
            setStatusBanner({
              type: 'warning',
              message: 'Auto-sync terjeda: sesi ShiftApp telah berakhir. Klik Koneksi untuk memperbarui cookie.',
              code: json.code,
            });
          }
          if (opts?.authToken) {
            setCfgConnMsg({ type: 'error', text: json.error || 'Sinkronisasi gagal.' });
          }
          return false;
        }

        if (json.data) setDataset(json.data);
        if (json.config) setConfig(json.config);
        if (json.autoOutboundByMonth) setAutoOutboundByMonth(json.autoOutboundByMonth);
        if (json.syncMeta) setSyncMeta(json.syncMeta);
        setSelectedSyncMonth(targetMonth);
        setCfgToken('');
        setCfgShowTokenInput(false);

        if (!opts?.silent) {
          setStatusBanner({
            type: 'success',
            message: json.message || 'Sinkronisasi ShiftApp berhasil.',
          });
        }
        if (opts?.authToken) {
          setShowConnModal(false);
        }
        return true;
      } catch {
        if (!opts?.silent) {
          setStatusBanner({
            type: 'error',
            message: 'Koneksi gagal saat menyinkronkan ShiftApp.',
          });
        }
        return false;
      } finally {
        setSyncing(false);
      }
    },
    [selectedSyncMonth]
  );

  // Automatic background sync on mount when stale or empty (plus periodic timer while tab is open)
  useEffect(() => {
    if (loading || !canSync || !syncMeta?.configured || !config.autoSyncEnabled) return;
    const intervalMs = Math.max(5, config.autoSyncIntervalMinutes || 30) * 60_000;

    if (!autoSyncTriggeredRef.current) {
      const lastSyncMs = dataset?.syncedAt ? new Date(dataset.syncedAt).getTime() : 0;
      const isStale = !dataset || Date.now() - lastSyncMs >= intervalMs;
      if (isStale) {
        autoSyncTriggeredRef.current = true;
        handleSync({ month: dataset?.month || getCurrentWibYearMonth(), silent: true });
      }
    }

    const timer = window.setInterval(() => {
      handleSync({ month: selectedSyncMonth, silent: true });
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [
    loading,
    canSync,
    syncMeta?.configured,
    config.autoSyncEnabled,
    config.autoSyncIntervalMinutes,
    dataset?.syncedAt,
    dataset?.month,
    selectedSyncMonth,
    handleSync,
  ]);

  const handleMonthChange = (newMonth: string) => {
    setSelectedSyncMonth(newMonth);
    if (canSync && syncMeta?.configured && newMonth !== dataset?.month) {
      handleSync({ month: newMonth });
    }
  };

  // Populate parameter modal whenever opened or active month changes
  const openParamModal = useCallback(() => {
    const activeMonth = dataset?.month || selectedSyncMonth;
    const mp = config.monthlyParams?.[activeMonth] || {};
    setPRequiredMp(
      mp.requiredManpower !== null && mp.requiredManpower !== undefined
        ? String(mp.requiredManpower)
        : config.defaultRequiredManpower !== null && config.defaultRequiredManpower !== undefined
        ? String(config.defaultRequiredManpower)
        : ''
    );
    const reqSecInit: Record<string, string> = {};
    for (const sec of dataset?.sections || []) {
      const val = mp.requiredBySection?.[sec] ?? config.defaultRequiredBySection?.[sec];
      reqSecInit[sec] = val !== null && val !== undefined ? String(val) : '';
    }
    setPRequiredBySection(reqSecInit);
    setPActualAttend(
      mp.actualAttendanceCount !== null && mp.actualAttendanceCount !== undefined
        ? String(mp.actualAttendanceCount)
        : ''
    );
    setPSchedAttend(
      mp.scheduledAttendanceCount !== null && mp.scheduledAttendanceCount !== undefined
        ? String(mp.scheduledAttendanceCount)
        : ''
    );
    setPBudgetOt(
      mp.budgetOtHours !== null && mp.budgetOtHours !== undefined ? String(mp.budgetOtHours) : ''
    );
    setPHourlyRate(
      mp.hourlyOtRateRp !== null && mp.hourlyOtRateRp !== undefined
        ? String(mp.hourlyOtRateRp)
        : config.defaultHourlyOtRateRp !== null && config.defaultHourlyOtRateRp !== undefined
        ? String(config.defaultHourlyOtRateRp)
        : ''
    );
    setPManualCost(
      mp.manualOtCostRp !== null && mp.manualOtCostRp !== undefined ? String(mp.manualOtCostRp) : ''
    );
    setPOutboundTonOverride(
      mp.outboundTonnageOverride !== null && mp.outboundTonnageOverride !== undefined
        ? String(mp.outboundTonnageOverride)
        : ''
    );
    setPOtOutputTon(
      mp.otOutputTonnage !== null && mp.otOutputTonnage !== undefined
        ? String(mp.otOutputTonnage)
        : ''
    );
    setPOutboundSections(Array.isArray(mp.outboundSections) ? mp.outboundSections : []);
    setPMsg(null);
    setShowParamModal(true);
  }, [dataset?.month, dataset?.sections, selectedSyncMonth, config]);

  const handleSaveParams = async () => {
    const activeMonth = dataset?.month || selectedSyncMonth;
    setPSaving(true);
    setPMsg(null);
    try {
      const reqBySecClean: Record<string, number> = {};
      for (const [sec, raw] of Object.entries(pRequiredBySection)) {
        const parsed = parseOptionalNumber(raw);
        if (parsed !== null) {
          reqBySecClean[sec] = Math.round(parsed);
        }
      }
      const nextMonthParams: ManpowerOvertimeMonthParams = {
        requiredManpower: parseOptionalNumber(pRequiredMp),
        requiredBySection: reqBySecClean,
        actualAttendanceCount: parseOptionalNumber(pActualAttend),
        scheduledAttendanceCount: parseOptionalNumber(pSchedAttend),
        budgetOtHours: parseOptionalNumber(pBudgetOt),
        hourlyOtRateRp: parseOptionalNumber(pHourlyRate),
        manualOtCostRp: parseOptionalNumber(pManualCost),
        outboundTonnageOverride: parseOptionalNumber(pOutboundTonOverride),
        otOutputTonnage: parseOptionalNumber(pOtOutputTon),
        outboundSections: pOutboundSections,
      };
      const nextConfig: Partial<ManpowerOvertimeConfig> = {
        defaultRequiredManpower:
          nextMonthParams.requiredManpower ?? config.defaultRequiredManpower,
        defaultRequiredBySection: {
          ...(config.defaultRequiredBySection || {}),
          ...reqBySecClean,
        },
        defaultHourlyOtRateRp: nextMonthParams.hourlyOtRateRp ?? config.defaultHourlyOtRateRp,
        monthlyParams: {
          [activeMonth]: nextMonthParams,
        },
      };

      const res = await fetch('/api/manpower-overtime/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'save_config', config: nextConfig }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setPMsg({ type: 'error', text: json.error || 'Gagal menyimpan parameter.' });
        return;
      }
      setConfig(json.config);
      setPMsg({ type: 'success', text: 'Parameter rumus berhasil disimpan.' });
      setTimeout(() => setShowParamModal(false), 450);
    } catch {
      setPMsg({ type: 'error', text: 'Gagal menghubungi server API.' });
    } finally {
      setPSaving(false);
    }
  };

  const handleTestConnection = async () => {
    setCfgTesting(true);
    setCfgConnMsg(null);
    const manual = cfgShowTokenInput ? cfgToken.trim() : '';
    try {
      const res = await fetch('/api/manpower-overtime/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'test_connection',
          authToken: manual || undefined,
          saveToken: Boolean(manual),
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setCfgConnMsg({ type: 'error', text: json.error || 'Tes koneksi ShiftApp gagal.' });
      } else {
        if (json.syncMeta) setSyncMeta(json.syncMeta);
        if (manual) {
          setCfgToken('');
          setCfgShowTokenInput(false);
        }
        setCfgConnMsg({ type: 'success', text: json.message || 'Koneksi ShiftApp aktif.' });
      }
    } catch {
      setCfgConnMsg({ type: 'error', text: 'Gagal menghubungi server API.' });
    } finally {
      setCfgTesting(false);
    }
  };

  const handleSaveAutoSyncPref = async (enabled: boolean, intervalMins: number) => {
    setCfgAutoSync(enabled);
    setCfgInterval(String(intervalMins));
    try {
      const res = await fetch('/api/manpower-overtime/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'save_config',
          config: {
            autoSyncEnabled: enabled,
            autoSyncIntervalMinutes: intervalMins,
          },
        }),
      });
      const json = await res.json();
      if (res.ok && json.success && json.config) {
        setConfig(json.config);
      }
    } catch {
      // ignore transient toggle error
    }
  };

  const handleClearCookie = async () => {
    setCfgTesting(true);
    setCfgConnMsg(null);
    try {
      const res = await fetch('/api/manpower-overtime/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'clear_cookie' }),
      });
      const json = await res.json();
      if (res.ok && json.success) {
        if (json.syncMeta) setSyncMeta(json.syncMeta);
        setCfgConnMsg({ type: 'success', text: json.message });
      } else {
        setCfgConnMsg({ type: 'error', text: json.error || 'Gagal menghapus cookie.' });
      }
    } finally {
      setCfgTesting(false);
    }
  };

  const activeMonth = dataset?.month || selectedSyncMonth;
  const activeMonthParams = config.monthlyParams?.[activeMonth] || {};
  const availableMonths = useMemo(() => {
    const base = new Set(buildRecentMonths(8));
    if (dataset?.month) base.add(dataset.month);
    for (const t of dataset?.monthlyTrend || []) {
      if (t.month) base.add(t.month);
    }
    return Array.from(base).sort((a, b) => b.localeCompare(a));
  }, [dataset?.month, dataset?.monthlyTrend]);

  const availableSections = useMemo(() => dataset?.sections || [], [dataset]);

  const isFiltered =
    shiftScope !== 'ALL' ||
    selectedSection !== 'ALL' ||
    statusFilter !== 'ALL' ||
    searchTerm.trim() !== '';

  const resetFilters = () => {
    setShiftScope('ALL');
    setSelectedSection('ALL');
    setStatusFilter('ALL');
    setSearchTerm('');
  };

  // Filtered schedule rows
  const filteredSchedules = useMemo(() => {
    const rows = dataset?.schedules || [];
    const q = searchTerm.trim().toLowerCase();
    return rows.filter((r) => {
      if (shiftScope !== 'ALL' && r.shiftGroup !== shiftScope) return false;
      if (selectedSection !== 'ALL' && r.sectionName !== selectedSection) return false;
      if (statusFilter !== 'ALL' && r.status !== statusFilter) return false;
      if (q) {
        const hay = `${r.employeeName} ${r.employeeCode} ${r.sectionName} ${r.jobRoleTitle || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [dataset?.schedules, shiftScope, selectedSection, statusFilter, searchTerm]);

  // Converted OT lookup per employee from ShiftApp official overtime monitoring
  const otEmpMap = useMemo(() => {
    const map = new Map<string, ManpowerOvertimeDataset['overtimeEmployees'][number]>();
    for (const e of dataset?.overtimeEmployees || []) {
      map.set(e.employeeId, e);
    }
    return map;
  }, [dataset?.overtimeEmployees]);

  // Aggregated filtered employee rows
  const employeeRows = useMemo(() => {
    const map = new Map<
      string,
      {
        employeeId: string;
        employeeName: string;
        employeeCode: string;
        sectionName: string;
        scheduledShifts: number;
        approvedCount: number;
        pendingCount: number;
        draftCount: number;
        regularHours: number;
        overtimeHours: number;
        convertedHours: number;
        weekdayOt: number;
        weekendOt: number;
        holidayOt: number;
      }
    >();

    for (const r of filteredSchedules) {
      const cur = map.get(r.employeeId) || {
        employeeId: r.employeeId,
        employeeName: r.employeeName,
        employeeCode: r.employeeCode,
        sectionName: r.sectionName,
        scheduledShifts: 0,
        approvedCount: 0,
        pendingCount: 0,
        draftCount: 0,
        regularHours: 0,
        overtimeHours: 0,
        convertedHours: 0,
        weekdayOt: 0,
        weekendOt: 0,
        holidayOt: 0,
      };
      cur.scheduledShifts += 1;
      if (r.status === 'approved') cur.approvedCount += 1;
      else if (r.status === 'pending') cur.pendingCount += 1;
      else if (r.status === 'draft') cur.draftCount += 1;
      cur.regularHours += r.regularHours;
      cur.overtimeHours += r.overtimeHours;
      if (r.shiftDayType === 'holiday') cur.holidayOt += r.overtimeHours;
      else if (r.shiftDayType === 'weekend') cur.weekendOt += r.overtimeHours;
      else cur.weekdayOt += r.overtimeHours;
      map.set(r.employeeId, cur);
    }

    return Array.from(map.values()).map((emp) => {
      const ref = otEmpMap.get(emp.employeeId);
      const useOfficial =
        !isFiltered && ref !== undefined;
      const ot = useOfficial ? ref!.totalOvertime : Number(emp.overtimeHours.toFixed(1));
      const conv = useOfficial
        ? ref!.totalConvertedOvertime
        : ref && ref.totalOvertime > 0
        ? Number(((emp.overtimeHours / ref.totalOvertime) * ref.totalConvertedOvertime).toFixed(1))
        : Number((emp.overtimeHours * 1.85).toFixed(1));
      return {
        ...emp,
        regularHours: Number(emp.regularHours.toFixed(1)),
        overtimeHours: ot,
        convertedHours: conv,
      };
    });
  }, [filteredSchedules, otEmpMap, isFiltered]);

  // Core KPI metrics & exact 8-formula calculations
  const metrics = useMemo(() => {
    let regMh = 0;
    let otMh = 0;
    let convMh = 0;
    let approved = 0;
    let pending = 0;
    let draft = 0;
    let weekdayOt = 0;
    let weekendOt = 0;
    let holidayOt = 0;
    const shiftCounts: Record<'1' | '2' | '3', number> = { '1': 0, '2': 0, '3': 0 };

    for (const r of filteredSchedules) {
      regMh += r.regularHours;
      otMh += r.overtimeHours;
      if (r.status === 'approved') approved += 1;
      else if (r.status === 'pending') pending += 1;
      else if (r.status === 'draft') draft += 1;
      if (r.shiftDayType === 'holiday') holidayOt += r.overtimeHours;
      else if (r.shiftDayType === 'weekend') weekendOt += r.overtimeHours;
      else weekdayOt += r.overtimeHours;
      if (r.shiftGroup === '1' || r.shiftGroup === '2' || r.shiftGroup === '3') {
        shiftCounts[r.shiftGroup] += 1;
      }
    }

    for (const e of employeeRows) {
      convMh += e.convertedHours;
    }

    if (!isFiltered && dataset?.totals) {
      otMh = dataset.totals.overtimeHours;
      convMh = dataset.totals.convertedOvertimeHours;
      regMh = dataset.totals.regularHours;
      approved = dataset.totals.approvedShifts;
      pending = dataset.totals.pendingShifts;
      draft = dataset.totals.draftShifts;
      weekdayOt = dataset.totals.weekdayOt;
      weekendOt = dataset.totals.weekendOt;
      holidayOt = dataset.totals.holidayOt;
    }

    const actualMp = employeeRows.length;
    const requiredMp =
      activeMonthParams.requiredManpower !== null &&
      activeMonthParams.requiredManpower !== undefined
        ? activeMonthParams.requiredManpower
        : config.defaultRequiredManpower;

    const manpowerGap = requiredMp !== null ? actualMp - requiredMp : null;
    const manpowerFulfillmentPct =
      requiredMp !== null && requiredMp > 0
        ? Number(((actualMp / requiredMp) * 100).toFixed(1))
        : null;

    const scheduledTotal = filteredSchedules.length;
    const hasManualAttendance =
      activeMonthParams.actualAttendanceCount !== null &&
      activeMonthParams.actualAttendanceCount !== undefined;
    const attendNumerator = hasManualAttendance
      ? activeMonthParams.actualAttendanceCount!
      : approved;
    const attendDenominator =
      hasManualAttendance &&
      activeMonthParams.scheduledAttendanceCount !== null &&
      activeMonthParams.scheduledAttendanceCount !== undefined
        ? activeMonthParams.scheduledAttendanceCount
        : scheduledTotal;
    const attendanceRatePct =
      attendDenominator > 0
        ? Number(((attendNumerator / attendDenominator) * 100).toFixed(1))
        : null;

    const totalMh = regMh + otMh;
    const overtimeRatioPct = totalMh > 0 ? Number(((otMh / totalMh) * 100).toFixed(1)) : 0;

    const budgetOt =
      activeMonthParams.budgetOtHours !== null &&
      activeMonthParams.budgetOtHours !== undefined
        ? activeMonthParams.budgetOtHours
        : null;
    const otAchievementPct =
      budgetOt !== null && budgetOt > 0 ? Number(((otMh / budgetOt) * 100).toFixed(1)) : null;

    // Outbound OT MH (scoped to selected outboundSections if user configured them)
    const outboundSecSet = new Set(activeMonthParams.outboundSections || []);
    let outboundOtMh = otMh;
    let outboundConvMh = convMh;
    if (outboundSecSet.size > 0) {
      outboundOtMh = 0;
      outboundConvMh = 0;
      for (const e of employeeRows) {
        if (outboundSecSet.has(e.sectionName)) {
          outboundOtMh += e.overtimeHours;
          outboundConvMh += e.convertedHours;
        }
      }
    }

    const autoOutbound = autoOutboundByMonth[activeMonth] || null;
    const hasTonOverride =
      activeMonthParams.outboundTonnageOverride !== null &&
      activeMonthParams.outboundTonnageOverride !== undefined;
    const outboundTonnage = hasTonOverride
      ? activeMonthParams.outboundTonnageOverride!
      : autoOutbound?.tonnage ?? null;
    const outboundTonSource = hasTonOverride
      ? 'Parameter'
      : autoOutbound
      ? 'Smart SMS'
      : null;

    const otPerTonOutbound =
      outboundTonnage !== null && outboundTonnage > 0
        ? Number((outboundOtMh / outboundTonnage).toFixed(2))
        : null;

    const otOutputTon =
      activeMonthParams.otOutputTonnage !== null &&
      activeMonthParams.otOutputTonnage !== undefined
        ? activeMonthParams.otOutputTonnage
        : null;
    const otProductivity =
      otOutputTon !== null && outboundOtMh > 0
        ? Number((otOutputTon / outboundOtMh).toFixed(2))
        : null;

    const hourlyRate =
      activeMonthParams.hourlyOtRateRp !== null &&
      activeMonthParams.hourlyOtRateRp !== undefined
        ? activeMonthParams.hourlyOtRateRp
        : config.defaultHourlyOtRateRp;
    const hasManualCost =
      activeMonthParams.manualOtCostRp !== null &&
      activeMonthParams.manualOtCostRp !== undefined;
    const outboundOtCostRp = hasManualCost
      ? activeMonthParams.manualOtCostRp!
      : hourlyRate !== null && hourlyRate > 0
      ? Math.round(outboundConvMh * hourlyRate)
      : null;
    const otCostPerTon =
      outboundOtCostRp !== null && outboundTonnage !== null && outboundTonnage > 0
        ? Math.round(outboundOtCostRp / outboundTonnage)
        : null;

    return {
      actualMp,
      requiredMp,
      manpowerGap,
      manpowerFulfillmentPct,
      hasManualAttendance,
      attendNumerator,
      attendDenominator,
      attendanceRatePct,
      approved,
      pending,
      draft,
      scheduledTotal,
      regMh: Number(regMh.toFixed(1)),
      otMh: Number(otMh.toFixed(1)),
      convMh: Number(convMh.toFixed(1)),
      totalMh: Number(totalMh.toFixed(1)),
      overtimeRatioPct,
      weekdayOt: Number(weekdayOt.toFixed(1)),
      weekendOt: Number(weekendOt.toFixed(1)),
      holidayOt: Number(holidayOt.toFixed(1)),
      shiftCounts,
      budgetOt,
      otAchievementPct,
      outboundOtMh: Number(outboundOtMh.toFixed(1)),
      outboundConvMh: Number(outboundConvMh.toFixed(1)),
      outboundTonnage,
      outboundTonSource,
      otPerTonOutbound,
      otOutputTon,
      otProductivity,
      hourlyRate,
      outboundOtCostRp,
      otCostPerTon,
      hasManualCost,
      outboundScopeLabel:
        outboundSecSet.size > 0 ? `${outboundSecSet.size} section` : 'Semua section',
    };
  }, [
    filteredSchedules,
    employeeRows,
    isFiltered,
    dataset?.totals,
    activeMonth,
    activeMonthParams,
    config,
    autoOutboundByMonth,
  ]);

  // Daily OT sparkline for KPI card
  const dailyOtSparkline = useMemo(() => {
    const map = new Map<string, number>();
    for (const r of filteredSchedules) {
      if (!r.workDate) continue;
      map.set(r.workDate, (map.get(r.workDate) || 0) + r.overtimeHours);
    }
    return Array.from(map.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-14)
      .map(([date, ot]) => ({ date, ot: Number(ot.toFixed(1)) }));
  }, [filteredSchedules]);

  // Section summary for chart
  const sectionSummary = useMemo(() => {
    const map = new Map<
      string,
      { sectionName: string; emps: Set<string>; regularHours: number; overtimeHours: number }
    >();
    for (const r of filteredSchedules) {
      const key = r.sectionName || 'Lainnya';
      const cur = map.get(key) || {
        sectionName: key,
        emps: new Set<string>(),
        regularHours: 0,
        overtimeHours: 0,
      };
      cur.emps.add(r.employeeId);
      cur.regularHours += r.regularHours;
      cur.overtimeHours += r.overtimeHours;
      map.set(key, cur);
    }
    const list = Array.from(map.values()).map((s) => ({
      sectionName: s.sectionName,
      employeeCount: s.emps.size,
      regularHours: Number(s.regularHours.toFixed(1)),
      overtimeHours: Number(s.overtimeHours.toFixed(1)),
    }));
    if (sectionMetric === 'regular') {
      list.sort((a, b) => b.regularHours - a.regularHours);
    } else if (sectionMetric === 'emp') {
      list.sort((a, b) => b.employeeCount - a.employeeCount);
    } else {
      list.sort((a, b) => b.overtimeHours - a.overtimeHours);
    }
    return list;
  }, [filteredSchedules, sectionMetric]);

  // Manpower Distribution per WH / Section (always shows all sections so rows stay clickable)
  const manpowerDistribution = useMemo(() => {
    const rows = dataset?.schedules || [];
    const q = searchTerm.trim().toLowerCase();
    const map = new Map<string, { emps: Set<string>; overtimeHours: number }>();

    for (const sec of availableSections) {
      map.set(sec, { emps: new Set<string>(), overtimeHours: 0 });
    }
    for (const sec of Object.keys(activeMonthParams.requiredBySection || {})) {
      if (!map.has(sec)) map.set(sec, { emps: new Set<string>(), overtimeHours: 0 });
    }

    for (const r of rows) {
      if (shiftScope !== 'ALL' && r.shiftGroup !== shiftScope) continue;
      if (statusFilter !== 'ALL' && r.status !== statusFilter) continue;
      if (q) {
        const hay = `${r.employeeName} ${r.employeeCode} ${r.sectionName} ${r.jobRoleTitle || ''}`.toLowerCase();
        if (!hay.includes(q)) continue;
      }
      const key = r.sectionName || 'Lainnya';
      const cur = map.get(key) || { emps: new Set<string>(), overtimeHours: 0 };
      cur.emps.add(r.employeeId);
      cur.overtimeHours += r.overtimeHours;
      map.set(key, cur);
    }

    const list = Array.from(map.entries())
      .map(([sectionName, stats]) => {
        const rawReq =
          activeMonthParams.requiredBySection?.[sectionName] ??
          config.defaultRequiredBySection?.[sectionName];
        const required =
          rawReq !== null && rawReq !== undefined && Number.isFinite(rawReq)
            ? Number(rawReq)
            : null;
        const actual = stats.emps.size;
        return {
          sectionName,
          required,
          actual,
          gap: required !== null ? actual - required : null,
          overtimeHours: Number(stats.overtimeHours.toFixed(1)),
        };
      })
      .filter((row) => row.actual > 0 || row.overtimeHours > 0 || row.required !== null)
      .sort((a, b) => a.sectionName.localeCompare(b.sectionName, 'id', { numeric: true }));

    const hasAnyRequired = list.some((r) => r.required !== null);
    const totalRequired = hasAnyRequired
      ? list.reduce((sum, r) => sum + (r.required ?? 0), 0)
      : null;
    const totalActual = list.reduce((sum, r) => sum + r.actual, 0);
    const totalGap = totalRequired !== null ? totalActual - totalRequired : null;
    const totalOt = Number(list.reduce((sum, r) => sum + r.overtimeHours, 0).toFixed(1));

    return { rows: list, totalRequired, totalActual, totalGap, totalOt, hasAnyRequired };
  }, [
    dataset?.schedules,
    availableSections,
    activeMonthParams.requiredBySection,
    config.defaultRequiredBySection,
    shiftScope,
    statusFilter,
    searchTerm,
  ]);

  // Sorted & paginated employee table
  const sortedEmployees = useMemo(() => {
    const arr = [...employeeRows];
    arr.sort((a, b) => {
      let cmp = 0;
      switch (sortKey) {
        case 'employeeName':
          cmp = a.employeeName.localeCompare(b.employeeName);
          break;
        case 'sectionName':
          cmp = a.sectionName.localeCompare(b.sectionName);
          break;
        case 'scheduledShifts':
          cmp = a.scheduledShifts - b.scheduledShifts;
          break;
        case 'regularHours':
          cmp = a.regularHours - b.regularHours;
          break;
        case 'overtimeHours':
          cmp = a.overtimeHours - b.overtimeHours;
          break;
        case 'convertedHours':
          cmp = a.convertedHours - b.convertedHours;
          break;
        case 'approvedCount':
          cmp = a.approvedCount - b.approvedCount;
          break;
      }
      return sortDir === 'asc' ? cmp : -cmp;
    });
    return arr;
  }, [employeeRows, sortKey, sortDir]);

  useEffect(() => {
    setPage(1);
  }, [shiftScope, selectedSection, statusFilter, searchTerm]);

  const totalPages = Math.max(1, Math.ceil(sortedEmployees.length / PAGE_SIZE));
  const pagedEmployees = useMemo(() => {
    const start = (page - 1) * PAGE_SIZE;
    return sortedEmployees.slice(start, start + PAGE_SIZE);
  }, [sortedEmployees, page]);

  const toggleSort = (key: EmpSortKey) => {
    if (sortKey === key) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortKey(key);
      setSortDir('desc');
    }
  };

  const renderSortIcon = (key: EmpSortKey) => {
    if (sortKey !== key) return <ArrowUpDown className="size-3 opacity-35" />;
    return sortDir === 'asc' ? (
      <ArrowUp className="size-3 text-emerald-600" />
    ) : (
      <ArrowDown className="size-3 text-emerald-600" />
    );
  };

  // Official 8 Formulas Array (exact match to user's Image 2)
  const formulaRows = useMemo(
    () => [
      {
        key: 'mp_gap',
        label: 'Manpower Gap',
        formula: 'Actual Manpower − Required Manpower',
        liveCalc:
          metrics.requiredMp !== null
            ? `${formatQty(metrics.actualMp)} − ${formatQty(metrics.requiredMp)}`
            : `${formatQty(metrics.actualMp)} − [Required?]`,
        result:
          metrics.manpowerGap !== null
            ? `${metrics.manpowerGap > 0 ? '+' : ''}${formatQty(metrics.manpowerGap)} org`
            : null,
        source: metrics.requiredMp !== null ? 'ShiftApp + Param' : 'Perlu Input',
        tone:
          metrics.manpowerGap === null
            ? 'muted'
            : metrics.manpowerGap >= 0
            ? 'ok'
            : 'warn',
      },
      {
        key: 'mp_fulfill',
        label: 'Manpower Fulfillment',
        formula: 'Actual Manpower ÷ Required Manpower × 100%',
        liveCalc:
          metrics.requiredMp !== null && metrics.requiredMp > 0
            ? `${formatQty(metrics.actualMp)} ÷ ${formatQty(metrics.requiredMp)} × 100%`
            : `${formatQty(metrics.actualMp)} ÷ [Required?] × 100%`,
        result:
          metrics.manpowerFulfillmentPct !== null
            ? `${formatNum(metrics.manpowerFulfillmentPct, 1)}%`
            : null,
        source: metrics.requiredMp !== null ? 'ShiftApp + Param' : 'Perlu Input',
        tone:
          metrics.manpowerFulfillmentPct === null
            ? 'muted'
            : metrics.manpowerFulfillmentPct >= 100
            ? 'ok'
            : 'warn',
      },
      {
        key: 'attendance',
        label: 'Attendance Rate',
        formula: 'Jumlah hadir ÷ Jumlah terjadwal × 100%',
        liveCalc: `${formatQty(metrics.attendNumerator)} ÷ ${formatQty(metrics.attendDenominator)} × 100%`,
        result:
          metrics.attendanceRatePct !== null
            ? `${formatNum(metrics.attendanceRatePct, 1)}%`
            : null,
        source: metrics.hasManualAttendance ? 'Parameter Aktual' : 'ShiftApp (Approved)*',
        tone:
          metrics.attendanceRatePct === null
            ? 'muted'
            : metrics.attendanceRatePct >= 95
            ? 'ok'
            : 'warn',
      },
      {
        key: 'ot_ratio',
        label: 'Overtime Ratio',
        formula: 'OT MH ÷ (Regular MH + OT MH) × 100%',
        liveCalc: `${formatNum(metrics.otMh, 1)} ÷ (${formatNum(metrics.regMh, 1)} + ${formatNum(metrics.otMh, 1)}) × 100%`,
        result: `${formatNum(metrics.overtimeRatioPct, 1)}%`,
        source: 'ShiftApp Live',
        tone: metrics.overtimeRatioPct <= 25 ? 'ok' : 'warn',
      },
      {
        key: 'ot_budget',
        label: 'OT Achievement terhadap Budget',
        formula: 'Actual OT ÷ Budget OT × 100%',
        liveCalc:
          metrics.budgetOt !== null && metrics.budgetOt > 0
            ? `${formatNum(metrics.otMh, 1)} ÷ ${formatNum(metrics.budgetOt, 1)} × 100%`
            : `${formatNum(metrics.otMh, 1)} ÷ [Budget?] × 100%`,
        result:
          metrics.otAchievementPct !== null
            ? `${formatNum(metrics.otAchievementPct, 1)}%`
            : null,
        source: metrics.budgetOt !== null ? 'ShiftApp + Param' : 'Perlu Input',
        tone:
          metrics.otAchievementPct === null
            ? 'muted'
            : metrics.otAchievementPct <= 100
            ? 'ok'
            : 'danger',
      },
      {
        key: 'ot_per_ton',
        label: 'OT per Ton Outbound',
        formula: 'OT MH untuk outbound ÷ Total tonase outbound',
        liveCalc:
          metrics.outboundTonnage !== null && metrics.outboundTonnage > 0
            ? `${formatNum(metrics.outboundOtMh, 1)} jam ÷ ${formatNum(metrics.outboundTonnage, 1)} T`
            : `${formatNum(metrics.outboundOtMh, 1)} jam ÷ [Tonase?]`,
        result:
          metrics.otPerTonOutbound !== null
            ? `${formatNum(metrics.otPerTonOutbound, 2)} jam/T`
            : null,
        source: metrics.outboundTonSource
          ? `ShiftApp + ${metrics.outboundTonSource}`
          : 'Perlu Input',
        tone: metrics.otPerTonOutbound !== null ? 'neutral' : 'muted',
      },
      {
        key: 'ot_prod',
        label: 'OT Productivity',
        formula: 'Output selama lembur ÷ OT MH aktivitas terkait',
        liveCalc:
          metrics.otOutputTon !== null && metrics.outboundOtMh > 0
            ? `${formatNum(metrics.otOutputTon, 1)} T ÷ ${formatNum(metrics.outboundOtMh, 1)} jam`
            : `[Output OT?] ÷ ${formatNum(metrics.outboundOtMh, 1)} jam`,
        result:
          metrics.otProductivity !== null
            ? `${formatNum(metrics.otProductivity, 2)} T/jam`
            : null,
        source: metrics.otOutputTon !== null ? 'ShiftApp + Param' : 'Perlu Input',
        tone: metrics.otProductivity !== null ? 'ok' : 'muted',
      },
      {
        key: 'ot_cost_ton',
        label: 'OT Cost per Ton Outbound',
        formula: 'Biaya lembur outbound ÷ Tonase outbound',
        liveCalc:
          metrics.outboundOtCostRp !== null &&
          metrics.outboundTonnage !== null &&
          metrics.outboundTonnage > 0
            ? `${formatRupiah(metrics.outboundOtCostRp)} ÷ ${formatNum(metrics.outboundTonnage, 1)} T`
            : `[Biaya OT?] ÷ ${
                metrics.outboundTonnage !== null
                  ? `${formatNum(metrics.outboundTonnage, 1)} T`
                  : '[Tonase?]'
              }`,
        result:
          metrics.otCostPerTon !== null ? `${formatRupiah(metrics.otCostPerTon)}/T` : null,
        source:
          metrics.outboundOtCostRp !== null && metrics.outboundTonSource
            ? metrics.hasManualCost
              ? `Param + ${metrics.outboundTonSource}`
              : `Conv. OT + ${metrics.outboundTonSource}`
            : 'Perlu Input',
        tone: metrics.otCostPerTon !== null ? 'neutral' : 'muted',
      },
    ],
    [metrics]
  );

  const handleUploadFileChange = async (file: File | null) => {
    if (!file) return;
    setUpParsing(true);
    setUpMsg(null);
    try {
      const parsed = await parseActualOvertimeWorkbook(file);
      setUpFileName(file.name);
      setUpSheetName(parsed.sheetName);
      setUpRows(parsed.rows);
      setUpDetectedCols(parsed.detectedColumns);
      setUpTotalOt(parsed.totalOtHours);
      setUpTotalCost(parsed.totalCostRp);
      if (parsed.detectedMonth) setUpMonth(parsed.detectedMonth);
      setUpMsg({
        type: 'success',
        text: `Berhasil membaca ${parsed.rows.length} baris (${formatNum(parsed.totalOtHours, 1)} jam OT) dari sheet "${parsed.sheetName}".`,
      });
    } catch (err) {
      setUpRows([]);
      setUpDetectedCols([]);
      setUpTotalOt(0);
      setUpTotalCost(null);
      setUpMsg({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal membaca file Excel OT Aktual.',
      });
    } finally {
      setUpParsing(false);
    }
  };

  const handleSaveUploadedActuals = async () => {
    if (!upRows.length) {
      setUpMsg({ type: 'error', text: 'Pilih file Excel OT aktual terlebih dahulu.' });
      return;
    }
    setUpSaving(true);
    setUpMsg(null);
    try {
      const res = await fetch('/api/manpower-overtime/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'save_actuals',
          actuals: {
            month: upMonth,
            fileName: upFileName || `${upMonth}_Data_Overtime.xlsx`,
            sheetName: upSheetName || 'Data Overtime Warehouse',
            rows: upRows,
          },
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setUpMsg({ type: 'error', text: json.error || 'Gagal menyimpan data OT aktual.' });
        return;
      }
      if (json.actualsByMonth) setActualsByMonth(json.actualsByMonth);
      setHideDummyPreview(false);
      setTableView('gap');
      setStatusBanner({ type: 'success', message: json.message });
      setUpRows([]);
      setUpFileName('');
      setUpDetectedCols([]);
      setShowUploadModal(false);
    } catch {
      setUpMsg({ type: 'error', text: 'Gagal menghubungi server API.' });
    } finally {
      setUpSaving(false);
    }
  };

  const handleDeleteActuals = async (month: string) => {
    setUpSaving(true);
    setUpMsg(null);
    try {
      const res = await fetch('/api/manpower-overtime/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'delete_actuals', month }),
      });
      const json = await res.json();
      if (res.ok && json.success) {
        if (json.actualsByMonth) setActualsByMonth(json.actualsByMonth);
        setUpMsg({ type: 'success', text: json.message });
      } else {
        setUpMsg({ type: 'error', text: json.error || 'Gagal menghapus data aktual.' });
      }
    } finally {
      setUpSaving(false);
    }
  };

  // Active monthly actuals (real uploaded Excel if present; otherwise optional dummy preview matching screenshot schema)
  const activeActualEntry = useMemo<MonthlyActualOvertime | null>(() => {
    const uploaded = actualsByMonth[activeMonth];
    if (uploaded) return uploaded;
    if (hideDummyPreview || !dataset?.overtimeEmployees?.length) return null;
    return buildDummyMonthlyActuals(activeMonth, dataset.overtimeEmployees);
  }, [actualsByMonth, activeMonth, hideDummyPreview, dataset?.overtimeEmployees]);

  // Reconcile ShiftApp Planning vs Uploaded Actuals (GAP = Actual - Plan)
  const reconciliation = useMemo(() => {
    const basePlan = dataset?.overtimeEmployees || [];
    const q = searchTerm.trim().toLowerCase();
    const filteredPlan = basePlan.filter((e) => {
      if (selectedSection !== 'ALL' && e.sectionName !== selectedSection) return false;
      if (q) {
        const hay = `${e.employeeName} ${e.employeeCode} ${e.sectionName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const filteredActual: MonthlyActualOvertime | null = activeActualEntry
      ? {
          ...activeActualEntry,
          rows: activeActualEntry.rows.filter((r) => {
            if (selectedSection !== 'ALL') {
              const secMatch =
                r.workCenter.toLowerCase().includes(selectedSection.toLowerCase()) ||
                basePlan.some(
                  (p) =>
                    p.employeeCode.toUpperCase() === r.employeeCode.toUpperCase() &&
                    p.sectionName === selectedSection
                );
              if (!secMatch) return false;
            }
            if (q) {
              const hay = `${r.employeeName} ${r.employeeCode} ${r.workCenter} ${r.costCenter} ${r.directIndirect}`.toLowerCase();
              if (!hay.includes(q)) return false;
            }
            return true;
          }),
        }
      : null;

    return reconcileOtPlanVsActual(filteredPlan, filteredActual);
  }, [dataset?.overtimeEmployees, activeActualEntry, selectedSection, searchTerm]);

  const filteredGapRows = useMemo(() => {
    if (gapFilter === 'ALL') return reconciliation.rows;
    return reconciliation.rows.filter((r) => r.status === gapFilter);
  }, [reconciliation.rows, gapFilter]);

  useEffect(() => {
    setGapPage(1);
  }, [gapFilter, selectedSection, searchTerm, activeMonth]);

  const gapTotalPages = Math.max(1, Math.ceil(filteredGapRows.length / PAGE_SIZE));
  const pagedGapRows = useMemo(() => {
    const start = (gapPage - 1) * PAGE_SIZE;
    return filteredGapRows.slice(start, start + PAGE_SIZE);
  }, [filteredGapRows, gapPage]);

  // Lazy-loaded Excel export (4 sheets including GAP Plan vs Aktual) in top header
  const handleExportExcel = useCallback(async () => {
    if (!dataset) return;
    const XLSX = await import('xlsx');
    const wb = XLSX.utils.book_new();

    const kpiSheet = XLSX.utils.json_to_sheet(
      formulaRows.map((f, i) => ({
        No: i + 1,
        Indikator: f.label,
        Rumus: f.formula,
        'Perhitungan Live': f.liveCalc,
        Hasil: f.result || 'Belum diisi',
        'Sumber Data': f.source,
      }))
    );
    XLSX.utils.book_append_sheet(wb, kpiSheet, '8 Indikator KPI');

    const gapSheet = XLSX.utils.json_to_sheet(
      reconciliation.rows.map((r, idx) => ({
        No: idx + 1,
        'No.Karyawan': r.employeeCode,
        'Nama Karyawan': r.employeeName,
        'Tempat Bekerja': r.location,
        Departemen: r.department,
        Status: r.employmentStatus,
        'Cost Center': r.costCenter,
        'Work Center': r.workCenter,
        'Direct / Indirect': r.directIndirect,
        'OT Plan ShiftApp (Jam)': r.planOtHours,
        'OT Aktual Excel (Jam)': r.actualOtHours,
        'GAP Aktual - Plan (Jam)': r.gapOtHours,
        'Biaya Lembur (Rp)': r.actualCostRp ?? '',
        'Status Rekonsiliasi': r.status,
        'Jenis Data': activeActualEntry?.isDummy ? 'Data Contoh (Dummy)' : 'Upload Aktual',
      }))
    );
    XLSX.utils.book_append_sheet(wb, gapSheet, 'GAP Plan vs Aktual');

    const empSheet = XLSX.utils.json_to_sheet(
      sortedEmployees.map((e, idx) => ({
        No: idx + 1,
        NIK: e.employeeCode,
        Nama: e.employeeName,
        Section: e.sectionName,
        'Jadwal Shift': e.scheduledShifts,
        Approved: e.approvedCount,
        Pending: e.pendingCount,
        Draft: e.draftCount,
        'Regular MH (Jam)': e.regularHours,
        'OT MH Aktual (Jam)': e.overtimeHours,
        'OT Konversi Depnaker': e.convertedHours,
        'Weekday OT': e.weekdayOt,
        'Weekend OT': e.weekendOt,
        'Holiday OT': e.holidayOt,
      }))
    );
    XLSX.utils.book_append_sheet(wb, empSheet, 'Rekap Karyawan');

    const secSheet = XLSX.utils.json_to_sheet(
      sectionSummary.map((s) => ({
        Section: s.sectionName,
        'Jumlah Karyawan': s.employeeCount,
        'Regular MH (Jam)': s.regularHours,
        'OT MH (Jam)': s.overtimeHours,
        'OT Ratio (%)':
          s.regularHours + s.overtimeHours > 0
            ? Number(((s.overtimeHours / (s.regularHours + s.overtimeHours)) * 100).toFixed(1))
            : 0,
      }))
    );
    XLSX.utils.book_append_sheet(wb, secSheet, 'Per Section');

    XLSX.writeFile(wb, `SPINDO_Manpower_Overtime_${activeMonth}.xlsx`);
  }, [
    dataset,
    formulaRows,
    reconciliation.rows,
    activeActualEntry?.isDummy,
    sortedEmployees,
    sectionSummary,
    activeMonth,
  ]);

  useRegisterHeaderExport(
    dataset
      ? {
          label: 'Export Excel',
          onExport: handleExportExcel,
        }
      : null
  );

  // Palette responsive to UI 1 (Fore Emerald) & UI 2 (VeloHub Spatial)
  const palette = useMemo(
    () =>
      isVeloHub
        ? {
            primary: '#6c63ff',
            secondary: '#06b6d4',
            tertiary: '#a855f7',
            ok: '#10b981',
            warn: '#f59e0b',
            danger: '#f43f5e',
            neutral: '#e4e4e7',
          }
        : {
            primary: '#006041',
            secondary: '#0d9488',
            tertiary: '#9ea84a',
            ok: '#059669',
            warn: '#d97706',
            danger: '#e11d48',
            neutral: '#ebe7df',
          },
    [isVeloHub]
  );

  // Trend 6 bulan chart
  const trendChartData = useMemo(() => {
    const pts = dataset?.monthlyTrend || [];
    return {
      labels: pts.map((p) => p.label),
      datasets:
        trendMode === 'converted'
          ? [
              {
                label: 'Weekday Conv.',
                data: pts.map((p) => p.weekdayConv),
                backgroundColor: palette.primary,
                borderRadius: 5,
                stack: 'ot',
              },
              {
                label: 'Weekend Conv.',
                data: pts.map((p) => p.weekendConv),
                backgroundColor: palette.secondary,
                borderRadius: 5,
                stack: 'ot',
              },
              {
                label: 'Holiday Conv.',
                data: pts.map((p) => p.holidayConv),
                backgroundColor: palette.danger,
                borderRadius: 5,
                stack: 'ot',
              },
            ]
          : [
              {
                label: 'Weekday OT',
                data: pts.map((p) => p.weekdayOt),
                backgroundColor: palette.primary,
                borderRadius: 5,
                stack: 'ot',
              },
              {
                label: 'Weekend OT',
                data: pts.map((p) => p.weekendOt),
                backgroundColor: palette.secondary,
                borderRadius: 5,
                stack: 'ot',
              },
              {
                label: 'Holiday OT',
                data: pts.map((p) => p.holidayOt),
                backgroundColor: palette.danger,
                borderRadius: 5,
                stack: 'ot',
              },
            ],
    };
  }, [dataset?.monthlyTrend, trendMode, palette]);

  // Section chart
  const sectionChartData = useMemo(() => {
    const top = sectionSummary.slice(0, 11);
    return {
      labels: top.map((s) => s.sectionName),
      datasets: [
        {
          label:
            sectionMetric === 'regular'
              ? 'Regular MH (Jam)'
              : sectionMetric === 'emp'
              ? 'Karyawan'
              : 'OT MH (Jam)',
          data: top.map((s) =>
            sectionMetric === 'regular'
              ? s.regularHours
              : sectionMetric === 'emp'
              ? s.employeeCount
              : s.overtimeHours
          ),
          backgroundColor: top.map((s) =>
            selectedSection === s.sectionName
              ? palette.danger
              : sectionMetric === 'regular'
              ? palette.secondary
              : palette.primary
          ),
          borderRadius: 6,
          barThickness: 14,
        },
      ],
    };
  }, [sectionSummary, sectionMetric, selectedSection, palette]);

  // Day type OT doughnut
  const dayTypeBreakdown = useMemo(() => {
    const total = Math.max(0, metrics.weekdayOt + metrics.weekendOt + metrics.holidayOt);
    const items = [
      { label: 'Weekday OT', value: metrics.weekdayOt, color: palette.primary },
      { label: 'Weekend OT', value: metrics.weekendOt, color: palette.secondary },
      { label: 'Holiday OT', value: metrics.holidayOt, color: palette.danger },
    ];
    return items.map((item) => ({
      ...item,
      pct: total > 0 ? Math.round((item.value / total) * 100) : 0,
    }));
  }, [metrics.weekdayOt, metrics.weekendOt, metrics.holidayOt, palette]);

  const dayTypeDoughnutData = useMemo(
    () => ({
      labels: dayTypeBreakdown.map((d) => d.label),
      datasets: [
        {
          data: dayTypeBreakdown.map((d) => d.value),
          backgroundColor: dayTypeBreakdown.map((d) => d.color),
          borderWidth: 2,
          borderColor: '#ffffff',
        },
      ],
    }),
    [dayTypeBreakdown]
  );

  // Inline Chart.js plugin: numeric labels at right end of Per Section horizontal bars
  const sectionValueLabelsPlugin = useMemo(
    () => ({
      id: 'sectionValueLabels',
      afterDatasetsDraw(chart: any) {
        const { ctx } = chart;
        const meta = chart.getDatasetMeta(0);
        const dataset0 = chart.data.datasets?.[0];
        if (!meta?.data || !dataset0?.data) return;
        const isOrg = String(dataset0.label || '').includes('Karyawan');
        ctx.save();
        ctx.font = '600 10px ui-sans-serif, system-ui, sans-serif';
        ctx.fillStyle = '#3f3f46';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        meta.data.forEach((bar: any, idx: number) => {
          const val = Number(dataset0.data[idx] || 0);
          const text = isOrg
            ? `${formatQty(Math.round(val))}`
            : `${formatQty(Math.round(val))} j`;
          ctx.fillText(text, bar.x + 6, bar.y);
        });
        ctx.restore();
      },
    }),
    []
  );

  // Inline Chart.js plugin: numeric labels directly on Doughnut arcs (slices >= 8%)
  const doughnutValueLabelsPlugin = useMemo(
    () => ({
      id: 'doughnutValueLabels',
      afterDatasetsDraw(chart: any) {
        const { ctx } = chart;
        const meta = chart.getDatasetMeta(0);
        const values: number[] = (chart.data.datasets?.[0]?.data || []).map((v: any) =>
          Number(v || 0)
        );
        const total = values.reduce((a, b) => a + b, 0);
        if (!meta?.data || total <= 0) return;
        ctx.save();
        ctx.font = '700 10px ui-sans-serif, system-ui, sans-serif';
        ctx.fillStyle = '#ffffff';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        meta.data.forEach((arc: any, idx: number) => {
          const val = values[idx];
          if (val / total < 0.08) return;
          const pos = arc.tooltipPosition();
          ctx.fillText(`${Math.round((val / total) * 100)}%`, pos.x, pos.y);
        });
        ctx.restore();
      },
    }),
    []
  );

  // Sparkline geometry for Overtime Ratio KPI card
  const sparkVals =
    dailyOtSparkline.length >= 2
      ? dailyOtSparkline.map((d) => d.ot)
      : [metrics.otMh || 1, metrics.otMh || 1];
  const sMin = Math.min(...sparkVals);
  const sMax = Math.max(...sparkVals);
  const sSpan = Math.max(1, sMax - sMin);
  const sW = 96;
  const sH = 42;
  const sPts = sparkVals.map((v, i) => ({
    x: 4 + (i / Math.max(1, sparkVals.length - 1)) * (sW - 8),
    y: sH - 5 - ((v - sMin) / sSpan) * (sH - 10),
  }));
  const sparkLine = sPts.reduce((acc, p, i) => {
    if (i === 0) return `M ${p.x.toFixed(1)} ${p.y.toFixed(1)}`;
    const prev = sPts[i - 1];
    const cx = ((prev.x + p.x) / 2).toFixed(1);
    return `${acc} C ${cx} ${prev.y.toFixed(1)}, ${cx} ${p.y.toFixed(1)}, ${p.x.toFixed(1)} ${p.y.toFixed(1)}`;
  }, '');
  const sparkArea = `${sparkLine} L ${sPts[sPts.length - 1].x.toFixed(1)} ${sH} L ${sPts[0].x.toFixed(1)} ${sH} Z`;
  const sparkColor = metrics.overtimeRatioPct <= 25 ? (isVeloHub ? '#10b981' : '#006041') : '#e11d48';

  const baseCard = cn(
    'rounded-2xl border bg-white p-5 flex flex-col justify-between gap-3.5 transition-colors duration-200 min-w-0 shadow-[0_1px_2px_rgba(0,0,0,0.03)]',
    isVeloHub
      ? 'border-zinc-200/80 hover:border-zinc-300/90 text-[#121726]'
      : 'border-[#e6e2db] hover:border-[#006041]/30 text-[#142e25]'
  );
  const titleCls = cn(
    'text-[13px] font-semibold tracking-[-0.01em] truncate',
    isVeloHub ? 'text-zinc-900' : 'text-[#1a332b]'
  );
  const bigNumCls = cn(
    'text-[30px] xl:text-[32px] font-bold tracking-[-0.03em] leading-none font-tabular',
    isVeloHub ? 'text-zinc-950' : 'text-[#142e25]'
  );
  const subCls = cn(
    'text-xs font-medium font-tabular mt-1.5',
    isVeloHub ? 'text-zinc-500' : 'text-[#6a6660]'
  );
  const headerIconCls = cn(
    'size-[18px] shrink-0',
    isVeloHub ? 'text-zinc-700' : 'text-[#1a332b]/75'
  );
  const dividerCls = isVeloHub ? 'border-zinc-100' : 'border-[#efece6]';

  // Ring gauge for Fulfillment (or Attendance if Required MP not yet filled)
  const ringValue =
    metrics.manpowerFulfillmentPct !== null
      ? Math.min(100, metrics.manpowerFulfillmentPct)
      : Math.min(100, metrics.attendanceRatePct ?? 0);
  const ringLabel =
    metrics.manpowerFulfillmentPct !== null
      ? `${Math.round(metrics.manpowerFulfillmentPct)}%`
      : metrics.attendanceRatePct !== null
      ? `${Math.round(metrics.attendanceRatePct)}%`
      : '-';
  const ringR = 26;
  const ringCirc = 2 * Math.PI * ringR;
  const ringOffset = ringCirc * (1 - ringValue / 100);
  const ringOk =
    metrics.manpowerFulfillmentPct !== null
      ? metrics.manpowerFulfillmentPct >= 100
      : (metrics.attendanceRatePct ?? 0) >= 90;
  const ringColor = ringOk ? palette.ok : palette.warn;

  const schedTotalSafe = Math.max(1, metrics.approved + metrics.pending + metrics.draft);

  return (
    <div className="space-y-6">
      {/* Menu Banner + Balanced 1-Row Filter Bar */}
      <MenuBanner
        title="Manpower & Overtime"
        watermark="SHIFTAPP"
        icon={Users}
        filterLabel="Filter"
        filterBar={
          <>
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <div className={SURFACE_SEGMENT_WRAP}>
                {(
                  [
                    ['ALL', 'Semua'],
                    ['1', 'S1'],
                    ['2', 'S2'],
                    ['3', 'S3'],
                  ] as [ShiftScope, string][]
                ).map(([val, lbl]) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => setShiftScope(val)}
                    className={SURFACE_SEGMENT_BTN(shiftScope === val)}
                  >
                    {lbl}
                  </button>
                ))}
              </div>

              <BannerSelect
                value={selectedSyncMonth}
                onChange={handleMonthChange}
                icon={Calendar}
                variant="surface"
                options={availableMonths.map((ym) => ({
                  value: ym,
                  label: formatMonthLabel(ym),
                }))}
              />

              <BannerSelect
                value={selectedSection}
                onChange={setSelectedSection}
                icon={Building2}
                variant="surface"
                options={[
                  { value: 'ALL', label: `Section (${availableSections.length})` },
                  ...availableSections.map((s) => ({ value: s, label: s })),
                ]}
              />

              <BannerSelect
                value={statusFilter}
                onChange={(v) => setStatusFilter(v as StatusFilter)}
                icon={ShieldCheck}
                variant="surface"
                options={[
                  { value: 'ALL', label: 'Status' },
                  { value: 'approved', label: 'Approved' },
                  { value: 'pending', label: 'Pending' },
                  { value: 'draft', label: 'Draft' },
                ]}
              />

              {isFiltered && (
                <button
                  type="button"
                  onClick={resetFilters}
                  className={SURFACE_RESET_BTN}
                  title="Reset semua filter"
                >
                  <RotateCcw className="size-3.5" />
                  Reset
                </button>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0 ml-auto">
              {searchOpen || searchTerm ? (
                <div className="relative w-52 sm:w-56 shrink-0 transition-all duration-200">
                  <Search className="size-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    ref={searchInputRef}
                    type="text"
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    onBlur={() => {
                      if (!searchTerm.trim()) setSearchOpen(false);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') {
                        setSearchTerm('');
                        setSearchOpen(false);
                      }
                    }}
                    placeholder="Cari nama / NIK…"
                    aria-label="Cari nama atau NIK"
                    className={cn(
                      'h-9 w-full pl-8 pr-8 text-xs rounded-full border transition-colors focus:outline-none',
                      isVeloHub
                        ? 'bg-white border-[#6c63ff]/70 text-zinc-800 placeholder:text-zinc-400 shadow-2xs'
                        : 'bg-white border-[#006041]/50 text-[#222126] placeholder:text-[#8c8780] shadow-2xs'
                    )}
                  />
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      setSearchTerm('');
                      setSearchOpen(false);
                    }}
                    aria-label={searchTerm ? 'Hapus pencarian' : 'Tutup pencarian'}
                    title={searchTerm ? 'Hapus pencarian' : 'Tutup pencarian'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 rounded-full text-zinc-400 hover:text-zinc-700 cursor-pointer"
                  >
                    <X className="size-3" />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setSearchOpen(true)}
                  aria-label="Cari nama atau NIK"
                  title="Cari nama / NIK"
                  className={cn(
                    'h-9 w-9 inline-flex items-center justify-center rounded-full border transition-colors shrink-0 cursor-pointer',
                    isVeloHub
                      ? 'bg-white/90 border-zinc-200/90 text-zinc-600 hover:text-[#5B52F6] hover:border-[#6c63ff]/50 hover:bg-[#efeeff]'
                      : 'bg-[#f8f6f2] border-[#e6e2db] text-[#59575c] hover:text-[#006041] hover:border-[#006041]/40 hover:bg-white'
                  )}
                >
                  <Search className="size-3.5" />
                </button>
              )}

              <div ref={actionsMenuRef} className="relative">
                <button
                  type="button"
                  onClick={() => setShowActionsMenu((prev) => !prev)}
                  aria-haspopup="menu"
                  aria-expanded={showActionsMenu}
                  aria-label="Pengaturan & aksi lainnya"
                  title="Pengaturan & aksi lainnya"
                  className={cn(
                    'h-9 w-9 inline-flex items-center justify-center rounded-full border transition-colors shrink-0 cursor-pointer',
                    isVeloHub
                      ? 'bg-white/90 border-zinc-200/90 text-zinc-600 hover:text-[#5B52F6] hover:border-[#6c63ff]/50 hover:bg-[#efeeff]'
                      : 'bg-[#f8f6f2] border-[#e6e2db] text-[#59575c] hover:text-[#006041] hover:border-[#006041]/40 hover:bg-white'
                  )}
                >
                  <Settings
                    className={cn(
                      'size-4 transition-transform duration-200',
                      showActionsMenu && 'rotate-45'
                    )}
                  />
                </button>

                {showActionsMenu && (
                  <div
                    role="menu"
                    className={cn(
                      'absolute right-0 mt-2 w-56 p-1.5 z-50 rounded-2xl border bg-white text-zinc-800',
                      isVeloHub
                        ? 'border-slate-200/80 shadow-[0_14px_34px_-10px_rgba(30,41,59,0.22)]'
                        : 'border-[#e6e2db] shadow-[0_14px_34px_-10px_rgba(26,64,52,0.22)]'
                    )}
                  >
                    {canSync && (
                      <>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setShowActionsMenu(false);
                            setUpMonth(activeMonth);
                            setUpMsg(null);
                            setUpRows([]);
                            setUpFileName('');
                            setUpDetectedCols([]);
                            setShowUploadModal(true);
                          }}
                          className={cn(
                            'w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-semibold text-left transition-colors cursor-pointer',
                            isVeloHub
                              ? 'hover:bg-[#eef0ff] hover:text-[#5B52F6]'
                              : 'hover:bg-[#e7f0ee]/80 hover:text-[#006041]'
                          )}
                        >
                          <Upload className="size-3.5 shrink-0 opacity-80" />
                          <span>Upload OT Aktual</span>
                        </button>

                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setShowActionsMenu(false);
                            openParamModal();
                          }}
                          className={cn(
                            'w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-semibold text-left transition-colors cursor-pointer',
                            isVeloHub
                              ? 'hover:bg-[#eef0ff] hover:text-[#5B52F6]'
                              : 'hover:bg-[#e7f0ee]/80 hover:text-[#006041]'
                          )}
                        >
                          <SlidersHorizontal className="size-3.5 shrink-0 opacity-80" />
                          <span>Parameter KPI</span>
                        </button>

                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setShowActionsMenu(false);
                            setCfgConnMsg(null);
                            setCfgToken('');
                            setCfgShowTokenInput(!syncMeta?.configured);
                            setShowConnModal(true);
                          }}
                          className={cn(
                            'w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-semibold text-left transition-colors cursor-pointer',
                            isVeloHub
                              ? 'hover:bg-[#eef0ff] hover:text-[#5B52F6]'
                              : 'hover:bg-[#e7f0ee]/80 hover:text-[#006041]'
                          )}
                        >
                          <Settings2 className="size-3.5 shrink-0 opacity-80" />
                          <span>Koneksi & Auto-Sync</span>
                        </button>

                        <div className="my-1 h-px bg-zinc-100" />
                      </>
                    )}

                    <a
                      href={syncMeta?.sourceUrl || 'https://shift-app-alpha.vercel.app/supervisor'}
                      target="_blank"
                      rel="noopener noreferrer"
                      role="menuitem"
                      onClick={() => setShowActionsMenu(false)}
                      className={cn(
                        'w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-xs font-semibold transition-colors',
                        isVeloHub
                          ? 'hover:bg-[#eef0ff] hover:text-[#5B52F6]'
                          : 'hover:bg-[#e7f0ee]/80 hover:text-[#006041]'
                      )}
                    >
                      <span className="inline-flex items-center gap-2.5">
                        <ExternalLink className="size-3.5 shrink-0 opacity-80" />
                        <span>Buka ShiftApp</span>
                      </span>
                    </a>
                  </div>
                )}
              </div>

              {canSync && (
                <button
                  type="button"
                  disabled={syncing}
                  onClick={() => handleSync({ month: selectedSyncMonth })}
                  aria-label={syncing ? 'Menyinkronkan ShiftApp' : 'Sync ShiftApp'}
                  title={syncing ? 'Menyinkronkan…' : 'Sync ShiftApp'}
                  className={cn(
                    'h-9 w-9 inline-flex items-center justify-center rounded-full transition-all shrink-0 cursor-pointer active:scale-95 disabled:opacity-45 disabled:cursor-not-allowed',
                    isVeloHub
                      ? 'bg-gradient-to-br from-[#7c74ff] to-[#5b52f6] text-white shadow-[0_6px_16px_-6px_rgba(108,99,255,0.55)] hover:brightness-105'
                      : 'bg-[#006041] hover:bg-[#1a4034] text-white shadow-[0_4px_12px_-4px_rgba(0,96,65,0.45)]'
                  )}
                >
                  <RefreshCw className={cn('size-4', syncing && 'animate-spin')} />
                </button>
              )}
            </div>
          </>
        }
      />

      {/* Feedback Banner */}
      {statusBanner && (
        <div
          className={cn(
            'flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-xl border text-xs font-medium',
            statusBanner.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : statusBanner.type === 'warning'
              ? 'bg-amber-50 border-amber-200 text-amber-900'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          )}
        >
          <div className="flex items-center gap-2">
            {statusBanner.type === 'success' ? (
              <CheckCircle2 className="size-4 shrink-0 text-emerald-600" />
            ) : (
              <AlertTriangle className="size-4 shrink-0 text-amber-600" />
            )}
            <span>{statusBanner.message}</span>
          </div>
          <div className="flex items-center gap-2">
            {(statusBanner.code === 'SHIFTAPP_AUTH_EXPIRED' ||
              statusBanner.code === 'SHIFTAPP_NOT_CONFIGURED') &&
              canSync && (
                <button
                  type="button"
                  onClick={() => {
                    setCfgConnMsg(null);
                    setCfgShowTokenInput(true);
                    setShowConnModal(true);
                  }}
                  className="px-2.5 py-1 rounded-lg bg-amber-600 text-white font-semibold hover:bg-amber-700"
                >
                  Perbarui Cookie
                </button>
              )}
            <button
              type="button"
              onClick={() => setStatusBanner(null)}
              className="p-1 rounded-md hover:bg-black/5"
            >
              <X className="size-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Loading / Empty */}
      {loading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-36 rounded-2xl border border-zinc-200/70 bg-white animate-pulse" />
          ))}
        </div>
      ) : !dataset ? (
        <div className="rounded-2xl border border-dashed border-zinc-300 bg-white p-10 text-center flex flex-col items-center gap-4">
          <div
            className={cn(
              'size-14 rounded-2xl flex items-center justify-center',
              isVeloHub ? 'bg-[#efeeff] text-[#6c63ff]' : 'bg-emerald-50 text-[#006041]'
            )}
          >
            <Users className="size-7" />
          </div>
          <div className="max-w-md flex flex-col gap-1.5">
            <h3 className="text-base font-bold text-zinc-900">
              Data Manpower & Overtime Belum Disinkronkan
            </h3>
            <p className="text-xs text-zinc-500 leading-relaxed">
              Tarik jadwal shift, jumlah personel aktif, dan rekap jam lembur langsung dari{' '}
              <strong className="text-zinc-700">shift-app-alpha.vercel.app/supervisor</strong>{' '}
              dengan auto-sync otomatis.
            </p>
          </div>
          {canSync && (
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                disabled={syncing}
                onClick={() => handleSync({ month: selectedSyncMonth })}
                className={cn(
                  'inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold text-white shadow-sm disabled:opacity-60',
                  isVeloHub ? 'bg-[#6c63ff] hover:bg-[#5a51e6]' : 'bg-[#006041] hover:bg-[#004e34]'
                )}
              >
                <RefreshCw className={cn('size-4', syncing && 'animate-spin')} />
                {syncing ? 'Menarik Data ShiftApp…' : 'Sync ShiftApp Sekarang'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setCfgConnMsg(null);
                  setCfgShowTokenInput(true);
                  setShowConnModal(true);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50"
              >
                <KeyRound className="size-3.5" />
                Atur Cookie
              </button>
            </div>
          )}
        </div>
      ) : (
        <>
          {/* Row 1: 4 Crisp White Executive KPI Cards (matching approved On-Time Delivery design) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            {/* Card 1: Manpower & Fulfillment */}
            <div className={baseCard}>
              <div className="flex items-center justify-between gap-2">
                <span className={titleCls}>
                  {metrics.requiredMp !== null ? 'Manpower Fulfillment' : 'Actual Manpower'}
                </span>
                <Users className={headerIconCls} strokeWidth={1.65} />
              </div>

              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className={bigNumCls}>{formatQty(metrics.actualMp)}</div>
                  <div className={subCls}>
                    {metrics.requiredMp !== null
                      ? `orang · req ${formatQty(metrics.requiredMp)}`
                      : `orang aktif · ${availableSections.length} section`}
                  </div>
                </div>

                <div className="relative size-16 shrink-0">
                  <svg viewBox="0 0 64 64" className="size-full -rotate-90">
                    <circle
                      cx="32"
                      cy="32"
                      r={ringR}
                      fill="none"
                      stroke={palette.neutral}
                      strokeWidth="6.5"
                    />
                    <circle
                      cx="32"
                      cy="32"
                      r={ringR}
                      fill="none"
                      stroke={ringColor}
                      strokeWidth="6.5"
                      strokeLinecap="round"
                      strokeDasharray={ringCirc}
                      strokeDashoffset={ringOffset}
                      className="transition-all duration-700"
                    />
                  </svg>
                  <div className="absolute inset-0 flex items-center justify-center text-xs font-semibold font-tabular text-zinc-800">
                    {ringLabel}
                  </div>
                </div>
              </div>

              <div
                className={cn(
                  'pt-3 border-t flex items-center justify-between gap-2 text-[11px]',
                  dividerCls
                )}
              >
                {metrics.manpowerGap !== null ? (
                  <>
                    <span
                      className={cn(
                        'inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md font-semibold font-tabular shrink-0',
                        metrics.manpowerGap >= 0
                          ? 'bg-emerald-50 text-emerald-700'
                          : 'bg-amber-50 text-amber-700'
                      )}
                    >
                      Gap {metrics.manpowerGap > 0 ? '+' : ''}
                      {metrics.manpowerGap} org
                    </span>
                    <span className="h-3.5 w-px bg-zinc-200" />
                    <span className="text-zinc-500 font-medium truncate">
                      Fulfillment {ringLabel}
                    </span>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={openParamModal}
                    className="inline-flex items-center gap-1 font-semibold text-amber-700 hover:underline cursor-pointer"
                  >
                    Isi Required MP untuk Gap <ArrowRight className="size-3" />
                  </button>
                )}
              </div>
            </div>

            {/* Card 2: Attendance / Jadwal Approval */}
            <div className={baseCard}>
              <div className="flex items-center justify-between gap-2">
                <span className={titleCls}>Attendance Rate</span>
                <CheckCircle2 className={headerIconCls} strokeWidth={1.65} />
              </div>

              <div>
                <div className={bigNumCls}>
                  {metrics.attendanceRatePct !== null
                    ? `${formatNum(metrics.attendanceRatePct, 1)}%`
                    : '-'}
                </div>
                <div className={subCls}>
                  {formatQty(metrics.attendNumerator)} / {formatQty(metrics.attendDenominator)}{' '}
                  {metrics.hasManualAttendance ? 'hadir aktual' : 'jadwal approved*'}
                </div>
              </div>

              <div className="flex flex-col gap-2">
                <div
                  className={cn(
                    'h-2 w-full rounded-full overflow-hidden flex gap-0.5',
                    isVeloHub ? 'bg-zinc-100' : 'bg-[#ece8e1]'
                  )}
                >
                  <span
                    className="h-full first:rounded-l-full"
                    style={{
                      width: `${(metrics.approved / schedTotalSafe) * 100}%`,
                      backgroundColor: palette.primary,
                    }}
                    title={`Approved: ${formatQty(metrics.approved)}`}
                  />
                  <span
                    className="h-full"
                    style={{
                      width: `${(metrics.pending / schedTotalSafe) * 100}%`,
                      backgroundColor: palette.warn,
                    }}
                    title={`Pending: ${formatQty(metrics.pending)}`}
                  />
                  <span
                    className="h-full last:rounded-r-full"
                    style={{
                      width: `${(metrics.draft / schedTotalSafe) * 100}%`,
                      backgroundColor: '#cbd5e1',
                    }}
                    title={`Draft: ${formatQty(metrics.draft)}`}
                  />
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-zinc-600 font-tabular">
                  <span className="inline-flex items-center gap-1">
                    <span className="size-2 rounded-full" style={{ backgroundColor: palette.primary }} />
                    {formatQty(metrics.approved)} OK
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="size-2 rounded-full" style={{ backgroundColor: palette.warn }} />
                    {formatQty(metrics.pending)} Pnd
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="size-2 rounded-full bg-slate-300" />
                    {formatQty(metrics.draft)} Drf
                  </span>
                </div>
              </div>
            </div>

            {/* Card 3: Overtime Ratio */}
            <div className={baseCard}>
              <div className="flex items-center justify-between gap-2">
                <span className={titleCls}>Overtime Ratio</span>
                <Clock className={headerIconCls} strokeWidth={1.65} />
              </div>

              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className={bigNumCls}>{formatNum(metrics.overtimeRatioPct, 1)}%</div>
                  <div className={subCls}>
                    {formatQty(Math.round(metrics.otMh))} OT · {formatQty(Math.round(metrics.regMh))} Reg
                  </div>
                </div>

                <svg
                  viewBox={`0 0 ${sW} ${sH}`}
                  className="h-11 w-24 shrink-0 overflow-visible"
                  aria-label="Tren harian OT jam"
                >
                  <defs>
                    <linearGradient id="mpOtSparkGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor={sparkColor} stopOpacity="0.22" />
                      <stop offset="100%" stopColor={sparkColor} stopOpacity="0" />
                    </linearGradient>
                  </defs>
                  <path d={sparkArea} fill="url(#mpOtSparkGrad)" />
                  <path
                    d={sparkLine}
                    fill="none"
                    stroke={sparkColor}
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </div>

              <div className="flex flex-col items-start gap-1.5 text-[11px]">
                <span
                  className={cn(
                    'inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md font-semibold font-tabular',
                    metrics.overtimeRatioPct <= 25
                      ? 'bg-emerald-50 text-emerald-700'
                      : 'bg-rose-50 text-rose-700'
                  )}
                >
                  {formatNum(metrics.convMh, 1)} jam konversi Depnaker
                </span>
                <span className="text-zinc-500 font-medium font-tabular">
                  Total {formatQty(Math.round(metrics.totalMh))} man-hours
                </span>
              </div>
            </div>

            {/* Card 4: OT Plan vs Aktual (GAP) */}
            <div className={baseCard}>
              <div className="flex items-center justify-between gap-2">
                <span className={titleCls}>
                  {activeActualEntry ? 'GAP OT (Aktual − Plan)' : 'OT vs Budget & Cost/Ton'}
                </span>
                <Wallet className={headerIconCls} strokeWidth={1.65} />
              </div>

              <div>
                <div className={bigNumCls}>
                  {activeActualEntry ? (
                    <span
                      className={
                        reconciliation.totalGapOt > 0
                          ? 'text-rose-600'
                          : reconciliation.totalGapOt < 0
                          ? 'text-emerald-700'
                          : ''
                      }
                    >
                      {reconciliation.totalGapOt > 0 ? '+' : ''}
                      {formatNum(reconciliation.totalGapOt, 1)} j
                    </span>
                  ) : metrics.otAchievementPct !== null ? (
                    `${formatNum(metrics.otAchievementPct, 1)}%`
                  ) : (
                    `${formatQty(Math.round(metrics.otMh))} j`
                  )}
                </div>
                <div className={subCls}>
                  {activeActualEntry
                    ? `Plan ${formatQty(Math.round(reconciliation.totalPlanOt))} j · Akt ${formatQty(Math.round(reconciliation.totalActualOt))} j`
                    : metrics.otAchievementPct !== null
                    ? `vs budget ${formatQty(Math.round(metrics.budgetOt || 0))} jam`
                    : 'OT planning bulan ini'}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                {activeActualEntry?.isDummy && (
                  <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-amber-50 text-amber-700 border border-amber-200 text-[10px] font-semibold">
                    Data Contoh
                  </span>
                )}
                {activeActualEntry ? (
                  <button
                    type="button"
                    onClick={() => {
                      setUpMonth(activeMonth);
                      setUpMsg(null);
                      setShowUploadModal(true);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-zinc-100 text-zinc-700 hover:bg-zinc-200 text-[11px] font-semibold transition-colors cursor-pointer"
                  >
                    <Upload className="size-3" />
                    Upload Aktual
                  </button>
                ) : metrics.otCostPerTon !== null ? (
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-emerald-50 text-[11px] font-semibold text-emerald-700 font-tabular">
                    {formatRupiah(metrics.otCostPerTon)}/Ton outbound
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={openParamModal}
                    className="inline-flex max-w-full items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-50 text-amber-800 hover:bg-amber-100 text-[11px] font-semibold transition-colors cursor-pointer"
                  >
                    <span className="truncate">Atur Budget & Tarif OT</span>
                    <ArrowRight className="size-3.5 shrink-0" />
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Row 2: 3 Visual Analytics Cards */}
          <div className="grid grid-cols-12 gap-4">
            {/* Tren OT 6 Bulan */}
            <CustomizableCard
              id="mp-trend-6m"
              title="Tren OT 6 Bulan"
              subtitle="Weekday, Weekend & Holiday (Jam)"
              icon={TrendingUp}
              width="col-span-4"
              badge={
                <div className={SURFACE_SEGMENT_WRAP}>
                  {(
                    [
                      ['actual', 'Aktual'],
                      ['converted', 'Konv.'],
                    ] as [TrendMode, string][]
                  ).map(([m, lbl]) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setTrendMode(m)}
                      className={SURFACE_SEGMENT_BTN(trendMode === m)}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
              }
            >
              <div className="h-64">
                <Bar
                  data={trendChartData}
                  options={{
                    responsive: true,
                    maintainAspectRatio: false,
                    interaction: { mode: 'index', intersect: false },
                    plugins: {
                      legend: {
                        position: 'bottom',
                        labels: { boxWidth: 10, font: { size: 10 } },
                      },
                      tooltip: tooltipStyle,
                    },
                    scales: {
                      x: {
                        stacked: true,
                        grid: { display: false },
                        ticks: { font: { size: 10 } },
                      },
                      y: {
                        stacked: true,
                        beginAtZero: true,
                        grid: { color: 'rgba(148,163,184,0.14)' },
                        ticks: { font: { size: 10 } },
                      },
                    },
                  }}
                />
              </div>
            </CustomizableCard>

            {/* OT & Manpower per Section */}
            <CustomizableCard
              id="mp-by-section"
              title="Per Section"
              subtitle="Klik batang untuk filter section"
              icon={BarChart3}
              width="col-span-4"
              badge={
                <div className={SURFACE_SEGMENT_WRAP}>
                  {(
                    [
                      ['ot', 'OT'],
                      ['regular', 'Reg'],
                      ['emp', 'Org'],
                    ] as [SectionMetric, string][]
                  ).map(([m, lbl]) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setSectionMetric(m)}
                      className={SURFACE_SEGMENT_BTN(sectionMetric === m)}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
              }
            >
              <div className="h-64">
                <Bar
                  data={sectionChartData}
                  plugins={[sectionValueLabelsPlugin]}
                  options={{
                    indexAxis: 'y',
                    responsive: true,
                    maintainAspectRatio: false,
                    layout: {
                      padding: { right: 44 },
                    },
                    onClick: (_evt, elements) => {
                      if (!elements.length) return;
                      const clicked = sectionSummary[elements[0].index]?.sectionName;
                      if (clicked) {
                        setSelectedSection((prev) => (prev === clicked ? 'ALL' : clicked));
                      }
                    },
                    plugins: {
                      legend: { display: false },
                      tooltip: tooltipStyle,
                    },
                    scales: {
                      x: {
                        beginAtZero: true,
                        grace: '14%',
                        grid: { color: 'rgba(148,163,184,0.14)' },
                        ticks: { font: { size: 10 } },
                      },
                      y: {
                        grid: { display: false },
                        ticks: { font: { size: 10 } },
                      },
                    },
                  }}
                />
              </div>
            </CustomizableCard>

            {/* Komposisi Hari & Shift */}
            <CustomizableCard
              id="mp-day-shift"
              title="Komposisi Hari & Shift"
              subtitle="Proporsi OT per tipe hari & jadwal shift"
              icon={PieChart}
              width="col-span-4"
            >
              <div className="flex flex-col gap-2.5 h-64 justify-between">
                <div className="relative h-32">
                  <Doughnut
                    data={dayTypeDoughnutData}
                    plugins={[doughnutValueLabelsPlugin]}
                    options={{
                      responsive: true,
                      maintainAspectRatio: false,
                      cutout: '60%',
                      plugins: {
                        legend: { display: false },
                        tooltip: tooltipStyle,
                      },
                    }}
                  />
                  <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                    <span className="text-sm font-bold text-zinc-900 font-tabular leading-none">
                      {formatQty(Math.round(metrics.otMh))}
                    </span>
                    <span className="text-[9px] font-semibold text-zinc-400 mt-0.5">
                      JAM OT
                    </span>
                  </div>
                </div>

                {/* Numeric breakdown rows for each day type */}
                <div className="flex flex-col gap-1 text-[11px] font-tabular">
                  {dayTypeBreakdown.map((item) => (
                    <div key={item.label} className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-zinc-600 font-medium">
                        <span
                          className="size-2 rounded-full shrink-0"
                          style={{ backgroundColor: item.color }}
                        />
                        {item.label}
                      </span>
                      <span className="text-zinc-900 font-semibold">
                        {formatQty(Math.round(item.value))} j{' '}
                        <span className="text-zinc-400 font-medium">({item.pct}%)</span>
                      </span>
                    </div>
                  ))}
                </div>

                <div className="grid grid-cols-3 gap-1.5 pt-2 border-t border-zinc-100">
                  {(['1', '2', '3'] as const).map((g) => (
                    <button
                      key={g}
                      type="button"
                      onClick={() => setShiftScope((prev) => (prev === g ? 'ALL' : g))}
                      className={cn(
                        'rounded-xl border py-1.5 px-2 text-center transition-colors cursor-pointer',
                        shiftScope === g
                          ? isVeloHub
                            ? 'border-[#6c63ff] bg-[#f4f3ff]'
                            : 'border-[#006041] bg-emerald-50/70'
                          : 'border-zinc-200/80 bg-zinc-50/70 hover:bg-zinc-100/70'
                      )}
                    >
                      <div className="text-[10px] font-semibold text-zinc-500">Shift {g}</div>
                      <div className="text-xs font-bold text-zinc-900 font-tabular mt-0.5">
                        {formatQty(metrics.shiftCounts[g])}
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            </CustomizableCard>
          </div>

          {/* Row 3: Plan vs Aktual (GAP) & Rekap Manpower per Karyawan */}
          <div className="grid grid-cols-12 gap-4">
            <CustomizableCard
              id="mp-employee-table"
              title={
                tableView === 'gap'
                  ? 'Perbandingan OT Planning vs Aktual (GAP)'
                  : 'Rekap Manpower & Overtime per Karyawan'
              }
              subtitle={
                tableView === 'gap'
                  ? activeActualEntry
                    ? `${activeActualEntry.isDummy ? 'Data Contoh (Dummy) • ' : `${activeActualEntry.fileName} • `}${formatQty(filteredGapRows.length)} karyawan • ${formatMonthLabel(activeMonth)}`
                    : `Belum ada upload OT aktual bulan ${formatMonthLabel(activeMonth)}`
                  : `Menampilkan ${formatQty(sortedEmployees.length)} karyawan • ${formatMonthLabel(activeMonth)}`
              }
              icon={Table2}
              width="col-span-12"
              badge={
                <div className="flex flex-wrap items-center gap-2">
                  <div className={SURFACE_SEGMENT_WRAP}>
                    <button
                      type="button"
                      onClick={() => setTableView('gap')}
                      className={SURFACE_SEGMENT_BTN(tableView === 'gap')}
                    >
                      Plan vs Aktual
                    </button>
                    <button
                      type="button"
                      onClick={() => setTableView('schedule')}
                      className={SURFACE_SEGMENT_BTN(tableView === 'schedule')}
                    >
                      Jadwal ShiftApp
                    </button>
                  </div>
                </div>
              }
            >
              {tableView === 'gap' ? (
                <div className="flex flex-col gap-3">
                  {/* Summary & Filter Pills */}
                  <div className="flex flex-wrap items-center justify-between gap-2.5">
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      {(
                        [
                          ['ALL', `Semua (${reconciliation.rows.length})`],
                          ['OVER', `Over Plan (${reconciliation.overCount})`],
                          ['UNDER', `Under Plan (${reconciliation.underCount})`],
                          ['MATCHED', `Sesuai (${reconciliation.matchedCount})`],
                          ['ONLY_ACTUAL', `Hanya Aktual (${reconciliation.onlyActualCount})`],
                          ['ONLY_PLAN', `Hanya Plan (${reconciliation.onlyPlanCount})`],
                        ] as ['ALL' | OtMatchStatus, string][]
                      ).map(([st, lbl]) => (
                        <button
                          key={st}
                          type="button"
                          onClick={() => setGapFilter(st)}
                          className={cn(
                            'px-2.5 py-1 rounded-full border font-semibold transition-colors cursor-pointer',
                            gapFilter === st
                              ? isVeloHub
                                ? 'bg-[#6c63ff] border-[#6c63ff] text-white'
                                : 'bg-[#006041] border-[#006041] text-white'
                              : 'bg-white border-zinc-200 text-zinc-600 hover:bg-zinc-50'
                          )}
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-[11px]">
                      {activeActualEntry?.isDummy && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-50 border border-amber-200 text-amber-800 font-semibold">
                          Data Contoh (Dummy)
                        </span>
                      )}
                      {canSync && (
                        <button
                          type="button"
                          onClick={() => {
                            setUpMonth(activeMonth);
                            setUpMsg(null);
                            setShowUploadModal(true);
                          }}
                          className={cn(
                            'inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-white font-semibold cursor-pointer',
                            isVeloHub
                              ? 'bg-[#6c63ff] hover:bg-[#5a51e6]'
                              : 'bg-[#006041] hover:bg-[#004e34]'
                          )}
                        >
                          <Upload className="size-3" />
                          Upload Excel
                        </button>
                      )}
                      {activeActualEntry?.isDummy && (
                        <button
                          type="button"
                          onClick={() => setHideDummyPreview(true)}
                          className="px-2 py-1 rounded-full text-zinc-500 hover:text-zinc-800 hover:bg-zinc-100 cursor-pointer"
                        >
                          Sembunyikan Contoh
                        </button>
                      )}
                      {!activeActualEntry && (
                        <button
                          type="button"
                          onClick={() => setHideDummyPreview(false)}
                          className="px-2.5 py-1 rounded-full border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 font-semibold cursor-pointer"
                        >
                          Tampilkan Contoh
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Reconciliation Table matching user's exact Excel schema */}
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-zinc-200 bg-zinc-50/90 text-[10px] uppercase tracking-wider text-zinc-500">
                          <th className="py-2.5 px-2.5 text-left font-semibold whitespace-nowrap">
                            No.Karyawan
                          </th>
                          <th className="py-2.5 px-2.5 text-left font-semibold whitespace-nowrap">
                            Nama Karyawan
                          </th>
                          <th className="py-2.5 px-2.5 text-left font-semibold whitespace-nowrap">
                            Status / Dept
                          </th>
                          <th className="py-2.5 px-2.5 text-left font-semibold whitespace-nowrap">
                            Cost Center
                          </th>
                          <th className="py-2.5 px-2.5 text-left font-semibold whitespace-nowrap">
                            Work Center
                          </th>
                          <th className="py-2.5 px-2.5 text-center font-semibold whitespace-nowrap">
                            Direct / Indirect
                          </th>
                          <th className="py-2.5 px-2.5 text-right font-semibold whitespace-nowrap">
                            OT Plan (Jam)
                          </th>
                          <th className="py-2.5 px-2.5 text-right font-semibold whitespace-nowrap">
                            OT Aktual (Jam)
                          </th>
                          <th className="py-2.5 px-2.5 text-right font-semibold whitespace-nowrap">
                            GAP (Jam)
                          </th>
                          <th className="py-2.5 px-2.5 text-right font-semibold whitespace-nowrap">
                            Biaya (Rp)
                          </th>
                          <th className="py-2.5 px-2.5 text-center font-semibold whitespace-nowrap">
                            Keterangan
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-100">
                        {pagedGapRows.length === 0 ? (
                          <tr>
                            <td colSpan={11} className="py-10 text-center text-zinc-400">
                              Tidak ada data perbandingan sesuai filter saat ini.
                            </td>
                          </tr>
                        ) : (
                          pagedGapRows.map((row) => (
                            <tr key={row.key} className="hover:bg-zinc-50/70 transition-colors">
                              <td className="py-2.5 px-2.5 font-mono text-[11px] font-semibold text-zinc-800 whitespace-nowrap">
                                {row.employeeCode}
                              </td>
                              <td className="py-2.5 px-2.5 font-semibold text-zinc-900 whitespace-nowrap">
                                {row.employeeName}
                              </td>
                              <td className="py-2.5 px-2.5 whitespace-nowrap text-zinc-600">
                                <div>{row.employmentStatus}</div>
                                <div className="text-[10px] text-zinc-400">
                                  {row.location} · {row.department}
                                </div>
                              </td>
                              <td className="py-2.5 px-2.5 font-mono text-[11px] text-zinc-600 whitespace-nowrap">
                                {row.costCenter}
                              </td>
                              <td className="py-2.5 px-2.5 text-zinc-700 max-w-[180px] truncate" title={row.workCenter}>
                                {row.workCenter}
                              </td>
                              <td className="py-2.5 px-2.5 text-center whitespace-nowrap">
                                <span
                                  className={cn(
                                    'inline-flex px-2 py-0.5 rounded text-[10px] font-semibold',
                                    row.directIndirect.toLowerCase().includes('indirect')
                                      ? 'bg-zinc-100 text-zinc-700'
                                      : 'bg-sky-50 text-sky-700'
                                  )}
                                >
                                  {row.directIndirect}
                                </span>
                              </td>
                              <td className="py-2.5 px-2.5 text-right font-tabular text-zinc-700 whitespace-nowrap">
                                {formatNum(row.planOtHours, 1)}
                              </td>
                              <td className="py-2.5 px-2.5 text-right font-tabular font-bold text-zinc-900 whitespace-nowrap">
                                {formatNum(row.actualOtHours, 1)}
                              </td>
                              <td className="py-2.5 px-2.5 text-right font-tabular font-bold whitespace-nowrap">
                                <span
                                  className={cn(
                                    row.gapOtHours > 0
                                      ? 'text-rose-600'
                                      : row.gapOtHours < 0
                                      ? 'text-emerald-700'
                                      : 'text-zinc-500'
                                  )}
                                >
                                  {row.gapOtHours > 0 ? '+' : ''}
                                  {formatNum(row.gapOtHours, 1)}
                                </span>
                              </td>
                              <td className="py-2.5 px-2.5 text-right font-tabular text-zinc-600 whitespace-nowrap">
                                {row.actualCostRp !== null ? formatRupiah(row.actualCostRp) : '-'}
                              </td>
                              <td className="py-2.5 px-2.5 text-center whitespace-nowrap">
                                <span
                                  className={cn(
                                    'inline-flex px-2 py-0.5 rounded-full text-[10px] font-bold border',
                                    row.status === 'MATCHED'
                                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                      : row.status === 'OVER'
                                      ? 'bg-rose-50 text-rose-700 border-rose-200'
                                      : row.status === 'UNDER'
                                      ? 'bg-sky-50 text-sky-700 border-sky-200'
                                      : 'bg-amber-50 text-amber-800 border-amber-200'
                                  )}
                                >
                                  {row.status === 'MATCHED'
                                    ? 'Sesuai'
                                    : row.status === 'OVER'
                                    ? 'Over Plan'
                                    : row.status === 'UNDER'
                                    ? 'Under Plan'
                                    : row.status === 'ONLY_ACTUAL'
                                    ? 'Hanya Aktual'
                                    : 'Hanya Plan'}
                                </span>
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                      {filteredGapRows.length > 0 && (
                        <tfoot>
                          <tr className="border-t-2 border-zinc-200 bg-zinc-50 font-bold text-zinc-900">
                            <td colSpan={6} className="py-2.5 px-2.5 text-left">
                              {gapFilter !== 'ALL' ? 'TOTAL SEMUA' : 'TOTAL'} ({formatQty(reconciliation.rows.length)} karyawan)
                            </td>
                            <td className="py-2.5 px-2.5 text-right font-tabular">
                              {formatNum(reconciliation.totalPlanOt, 1)}
                            </td>
                            <td className="py-2.5 px-2.5 text-right font-tabular">
                              {formatNum(reconciliation.totalActualOt, 1)}
                            </td>
                            <td
                              className={cn(
                                'py-2.5 px-2.5 text-right font-tabular',
                                reconciliation.totalGapOt > 0
                                  ? 'text-rose-600'
                                  : reconciliation.totalGapOt < 0
                                  ? 'text-emerald-700'
                                  : ''
                              )}
                            >
                              {reconciliation.totalGapOt > 0 ? '+' : ''}
                              {formatNum(reconciliation.totalGapOt, 1)}
                            </td>
                            <td className="py-2.5 px-2.5 text-right font-tabular">
                              {reconciliation.totalActualCostRp !== null
                                ? formatRupiah(reconciliation.totalActualCostRp)
                                : '-'}
                            </td>
                            <td className="py-2.5 px-2.5 text-center text-[10px] text-zinc-500">
                              {activeActualEntry?.isDummy ? 'Dummy' : 'Aktual'}
                            </td>
                          </tr>
                        </tfoot>
                      )}
                    </table>
                  </div>

                  {filteredGapRows.length > PAGE_SIZE && (
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-zinc-100 text-xs text-zinc-500">
                      <span>
                        Menampilkan {(gapPage - 1) * PAGE_SIZE + 1}–
                        {Math.min(gapPage * PAGE_SIZE, filteredGapRows.length)} dari{' '}
                        <strong className="text-zinc-800">{formatQty(filteredGapRows.length)}</strong>{' '}
                        karyawan
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={gapPage <= 1}
                          onClick={() => setGapPage((p) => Math.max(1, p - 1))}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 disabled:opacity-40"
                        >
                          <ChevronLeft className="size-3.5" />
                          Prev
                        </button>
                        <span className="px-2 font-semibold text-zinc-700">
                          Hal {gapPage} / {gapTotalPages}
                        </span>
                        <button
                          type="button"
                          disabled={gapPage >= gapTotalPages}
                          onClick={() => setGapPage((p) => Math.min(gapTotalPages, p + 1))}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 disabled:opacity-40"
                        >
                          Next
                          <ChevronRight className="size-3.5" />
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-zinc-200 bg-zinc-50/90 text-[10px] uppercase tracking-wider text-zinc-500">
                      <th className="py-2.5 px-3 text-left font-semibold">
                        <button
                          type="button"
                          onClick={() => toggleSort('employeeName')}
                          className="inline-flex items-center gap-1 hover:text-zinc-900"
                        >
                          Karyawan {renderSortIcon('employeeName')}
                        </button>
                      </th>
                      <th className="py-2.5 px-3 text-left font-semibold">
                        <button
                          type="button"
                          onClick={() => toggleSort('sectionName')}
                          className="inline-flex items-center gap-1 hover:text-zinc-900"
                        >
                          Section {renderSortIcon('sectionName')}
                        </button>
                      </th>
                      <th className="py-2.5 px-3 text-right font-semibold">
                        <button
                          type="button"
                          onClick={() => toggleSort('scheduledShifts')}
                          className="inline-flex items-center gap-1 hover:text-zinc-900"
                        >
                          Jadwal {renderSortIcon('scheduledShifts')}
                        </button>
                      </th>
                      <th className="py-2.5 px-3 text-right font-semibold">
                        <button
                          type="button"
                          onClick={() => toggleSort('regularHours')}
                          className="inline-flex items-center gap-1 hover:text-zinc-900"
                        >
                          Regular MH {renderSortIcon('regularHours')}
                        </button>
                      </th>
                      <th className="py-2.5 px-3 text-right font-semibold">
                        <button
                          type="button"
                          onClick={() => toggleSort('overtimeHours')}
                          className="inline-flex items-center gap-1 hover:text-zinc-900"
                        >
                          OT Aktual {renderSortIcon('overtimeHours')}
                        </button>
                      </th>
                      <th className="py-2.5 px-3 text-right font-semibold">
                        <button
                          type="button"
                          onClick={() => toggleSort('convertedHours')}
                          className="inline-flex items-center gap-1 hover:text-zinc-900"
                        >
                          Konv. Depnaker {renderSortIcon('convertedHours')}
                        </button>
                      </th>
                      <th className="py-2.5 px-3 text-center font-semibold">
                        <button
                          type="button"
                          onClick={() => toggleSort('approvedCount')}
                          className="inline-flex items-center gap-1 hover:text-zinc-900"
                        >
                          Status {renderSortIcon('approvedCount')}
                        </button>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100">
                    {pagedEmployees.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="py-10 text-center text-zinc-400">
                          Tidak ada data karyawan sesuai filter.
                        </td>
                      </tr>
                    ) : (
                      pagedEmployees.map((emp) => (
                        <tr key={emp.employeeId} className="hover:bg-zinc-50/70 transition-colors">
                          <td className="py-2.5 px-3">
                            <div className="font-semibold text-zinc-900">{emp.employeeName}</div>
                            <div className="text-[10px] font-mono text-zinc-400">{emp.employeeCode}</div>
                          </td>
                          <td className="py-2.5 px-3 text-zinc-700 whitespace-nowrap">
                            {emp.sectionName}
                          </td>
                          <td className="py-2.5 px-3 text-right font-tabular text-zinc-700">
                            {formatQty(emp.scheduledShifts)} hari
                          </td>
                          <td className="py-2.5 px-3 text-right font-tabular text-zinc-700">
                            {formatNum(emp.regularHours, 1)} j
                          </td>
                          <td className="py-2.5 px-3 text-right font-tabular font-bold text-zinc-900">
                            {formatNum(emp.overtimeHours, 1)} j
                          </td>
                          <td className="py-2.5 px-3 text-right font-tabular text-zinc-600">
                            {formatNum(emp.convertedHours, 1)} j
                          </td>
                          <td className="py-2.5 px-3 text-center whitespace-nowrap">
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-[10px] font-semibold">
                              {emp.approvedCount} OK
                            </span>
                            {emp.pendingCount > 0 && (
                              <span className="ml-1 inline-flex items-center px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 text-[10px] font-semibold">
                                {emp.pendingCount} Pnd
                              </span>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              {sortedEmployees.length > PAGE_SIZE && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-3 mt-3 border-t border-zinc-100 text-xs text-zinc-500">
                  <span>
                    Menampilkan {(page - 1) * PAGE_SIZE + 1}–
                    {Math.min(page * PAGE_SIZE, sortedEmployees.length)} dari{' '}
                    <strong className="text-zinc-800">{formatQty(sortedEmployees.length)}</strong>{' '}
                    karyawan
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={page <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 disabled:opacity-40"
                    >
                      <ChevronLeft className="size-3.5" />
                      Prev
                    </button>
                    <span className="px-2 font-semibold text-zinc-700">
                      Hal {page} / {totalPages}
                    </span>
                    <button
                      type="button"
                      disabled={page >= totalPages}
                      onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 disabled:opacity-40"
                    >
                      Next
                      <ChevronRight className="size-3.5" />
                    </button>
                  </div>
                </div>
              )}
                </>
              )}
            </CustomizableCard>
          </div>

          {/* Row 4: Manpower Distribution per WH / Section */}
          {manpowerDistribution.rows.length > 0 && (
            <div className="grid grid-cols-12 gap-4">
              <CustomizableCard
                id="mp-distribution"
                title="Manpower Distribution"
                subtitle={
                  manpowerDistribution.hasAnyRequired
                    ? `Distribusi kebutuhan vs aktual per WH / section • ${formatMonthLabel(activeMonth)}`
                    : 'Target Required per WH belum diisi — klik Isi Required untuk menghitung Gap'
                }
                icon={Building2}
                width="col-span-12"
                badge={
                  canSync ? (
                    <button
                      type="button"
                      onClick={openParamModal}
                      className={cn(
                        'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[11px] font-semibold border transition-colors cursor-pointer',
                        isVeloHub
                          ? 'bg-white border-zinc-200/90 text-zinc-700 hover:border-[#6c63ff]/50 hover:text-[#5B52F6]'
                          : 'bg-[#f8f6f2] border-[#e6e2db] text-[#222126] hover:border-[#006041]/40 hover:text-[#006041]'
                      )}
                    >
                      <SlidersHorizontal className="size-3" />
                      <span>Isi Required</span>
                    </button>
                  ) : undefined
                }
              >
                <div className="overflow-x-auto">
                  <table className="w-full text-sm border-collapse">
                    <thead>
                      <tr className="border-b border-zinc-200 text-xs font-semibold text-zinc-600">
                        <th className="py-2.5 px-3 text-left">WH</th>
                        <th className="py-2.5 px-3 text-right">Required</th>
                        <th className="py-2.5 px-3 text-right">Actual</th>
                        <th className="py-2.5 px-3 text-right">Gap</th>
                        <th className="py-2.5 px-3 text-right">OT (MH)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-100">
                      {manpowerDistribution.rows.map((row) => {
                        const isActive = selectedSection === row.sectionName;
                        return (
                          <tr
                            key={row.sectionName}
                            onClick={() =>
                              setSelectedSection((prev) =>
                                prev === row.sectionName ? 'ALL' : row.sectionName
                              )
                            }
                            title="Klik untuk memfilter section ini"
                            className={cn(
                              'cursor-pointer transition-colors',
                              isActive
                                ? isVeloHub
                                  ? 'bg-[#efeeff]/80'
                                  : 'bg-emerald-50/70'
                                : 'hover:bg-zinc-50/90'
                            )}
                          >
                            <td className="py-3 px-3 text-left font-medium text-zinc-800 whitespace-nowrap">
                              {row.sectionName}
                            </td>
                            <td className="py-3 px-3 text-right font-tabular text-zinc-700">
                              {row.required !== null ? formatQty(row.required) : '-'}
                            </td>
                            <td className="py-3 px-3 text-right font-tabular text-zinc-800">
                              {formatQty(row.actual)}
                            </td>
                            <td className="py-3 px-3 text-right font-tabular whitespace-nowrap">
                              {row.gap === null ? (
                                <span className="text-zinc-400">-</span>
                              ) : (
                                <span className="inline-flex items-center justify-end gap-2">
                                  <span
                                    aria-hidden="true"
                                    className={cn(
                                      'size-2.5 rounded-full shrink-0',
                                      row.gap < 0
                                        ? 'bg-gradient-to-br from-rose-400 to-rose-600 shadow-[0_0_0_2px_rgba(244,63,94,0.14)]'
                                        : 'bg-gradient-to-br from-emerald-400 to-emerald-600 shadow-[0_0_0_2px_rgba(16,185,129,0.14)]'
                                    )}
                                  />
                                  <span
                                    className={cn(
                                      'font-medium',
                                      row.gap < 0 ? 'text-zinc-900' : 'text-zinc-800'
                                    )}
                                  >
                                    {row.gap < 0
                                      ? `−${formatQty(Math.abs(row.gap))}`
                                      : row.gap > 0
                                      ? `+${formatQty(row.gap)}`
                                      : '0'}
                                  </span>
                                </span>
                              )}
                            </td>
                            <td className="py-3 px-3 text-right font-tabular text-zinc-800">
                              {formatQty(Math.round(row.overtimeHours))}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                    <tfoot>
                      <tr className="border-t border-zinc-200 font-bold text-zinc-900">
                        <td className="py-3 px-3 text-left">Total</td>
                        <td className="py-3 px-3 text-right font-tabular">
                          {manpowerDistribution.totalRequired !== null
                            ? formatQty(manpowerDistribution.totalRequired)
                            : '-'}
                        </td>
                        <td className="py-3 px-3 text-right font-tabular">
                          {formatQty(manpowerDistribution.totalActual)}
                        </td>
                        <td className="py-3 px-3 text-right font-tabular">
                          {manpowerDistribution.totalGap === null
                            ? '-'
                            : manpowerDistribution.totalGap < 0
                            ? `−${formatQty(Math.abs(manpowerDistribution.totalGap))}`
                            : manpowerDistribution.totalGap > 0
                            ? `+${formatQty(manpowerDistribution.totalGap)}`
                            : '0'}
                        </td>
                        <td className="py-3 px-3 text-right font-tabular">
                          {formatQty(Math.round(manpowerDistribution.totalOt))}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </CustomizableCard>
            </div>
          )}
        </>
      )}

      {/* Modal 1: Parameter 8 Rumus Perhitungan */}
      {showParamModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 backdrop-blur-[2px] p-4"
          onClick={() => setShowParamModal(false)}
        >
          <div
            className="w-full max-w-2xl rounded-2xl bg-white border border-zinc-200 shadow-2xl overflow-hidden max-h-[90vh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-100">
              <div className="flex items-center gap-2.5">
                <span
                  className={cn(
                    'size-9 rounded-xl flex items-center justify-center',
                    isVeloHub ? 'bg-[#efeeff] text-[#6c63ff]' : 'bg-emerald-50 text-[#006041]'
                  )}
                >
                  <Calculator className="size-4" />
                </span>
                <div>
                  <h3 className="text-sm font-bold text-zinc-900">
                    Parameter Rumus ({formatMonthLabel(activeMonth)})
                  </h3>
                  <p className="text-[11px] text-zinc-500">
                    Melengkapi indikator yang tidak tersedia langsung di ShiftApp
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowParamModal(false)}
                className="p-1.5 rounded-lg text-zinc-400 hover:bg-zinc-100"
              >
                <X className="size-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto flex flex-col gap-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block font-semibold text-zinc-700 mb-1">
                    Required Manpower (Orang)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={pRequiredMp}
                    onChange={(e) => setPRequiredMp(e.target.value)}
                    placeholder={`Actual saat ini: ${metrics.actualMp}`}
                    className="w-full px-3 py-2 rounded-xl border border-zinc-200 bg-white focus:outline-none focus:border-emerald-500"
                  />
                  <span className="text-[10px] text-zinc-400">
                    Untuk Manpower Gap & Fulfillment
                  </span>
                </div>

                <div>
                  <label className="block font-semibold text-zinc-700 mb-1">
                    Budget OT (Jam / Bulan)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={pBudgetOt}
                    onChange={(e) => setPBudgetOt(e.target.value)}
                    placeholder={`Actual OT: ${formatNum(metrics.otMh, 0)} jam`}
                    className="w-full px-3 py-2 rounded-xl border border-zinc-200 bg-white focus:outline-none focus:border-emerald-500"
                  />
                  <span className="text-[10px] text-zinc-400">
                    Untuk OT Achievement terhadap Budget
                  </span>
                </div>

                <div>
                  <label className="block font-semibold text-zinc-700 mb-1">
                    Jumlah Hadir Aktual (Opsional)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={pActualAttend}
                    onChange={(e) => setPActualAttend(e.target.value)}
                    placeholder={`Default approved: ${metrics.approved}`}
                    className="w-full px-3 py-2 rounded-xl border border-zinc-200 bg-white focus:outline-none focus:border-emerald-500"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-zinc-700 mb-1">
                    Jumlah Terjadwal Aktual (Opsional)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={pSchedAttend}
                    onChange={(e) => setPSchedAttend(e.target.value)}
                    placeholder={`Default jadwal: ${metrics.scheduledTotal}`}
                    className="w-full px-3 py-2 rounded-xl border border-zinc-200 bg-white focus:outline-none focus:border-emerald-500"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-zinc-700 mb-1">
                    Tarif Lembur / Jam Konversi (Rp)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={pHourlyRate}
                    onChange={(e) => setPHourlyRate(e.target.value)}
                    placeholder="Misal: 28000"
                    className="w-full px-3 py-2 rounded-xl border border-zinc-200 bg-white focus:outline-none focus:border-emerald-500"
                  />
                  <span className="text-[10px] text-zinc-400">
                    Dikalikan {formatNum(metrics.outboundConvMh, 1)} jam konversi Depnaker
                  </span>
                </div>

                <div>
                  <label className="block font-semibold text-zinc-700 mb-1">
                    Biaya Lembur Total Manual (Rp, Opsional)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={pManualCost}
                    onChange={(e) => setPManualCost(e.target.value)}
                    placeholder="Mengganti hitungan tarif × jam konversi"
                    className="w-full px-3 py-2 rounded-xl border border-zinc-200 bg-white focus:outline-none focus:border-emerald-500"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-zinc-700 mb-1">
                    Tonase Outbound Override (Ton, Opsional)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={pOutboundTonOverride}
                    onChange={(e) => setPOutboundTonOverride(e.target.value)}
                    placeholder={
                      autoOutboundByMonth[activeMonth]
                        ? `Otomatis Smart SMS: ${autoOutboundByMonth[activeMonth].tonnage} T`
                        : 'Isi total tonase outbound'
                    }
                    className="w-full px-3 py-2 rounded-xl border border-zinc-200 bg-white focus:outline-none focus:border-emerald-500"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-zinc-700 mb-1">
                    Output Selama Lembur (Ton)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={pOtOutputTon}
                    onChange={(e) => setPOtOutputTon(e.target.value)}
                    placeholder="Untuk OT Productivity (T/jam)"
                    className="w-full px-3 py-2 rounded-xl border border-zinc-200 bg-white focus:outline-none focus:border-emerald-500"
                  />
                </div>
              </div>

              {availableSections.length > 0 && (
                <div>
                  <label className="block font-semibold text-zinc-700 mb-1.5">
                    Required Manpower per WH / Section{' '}
                    <span className="font-normal text-zinc-400">
                      (untuk tabel Manpower Distribution)
                    </span>
                  </label>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {availableSections.map((sec) => (
                      <div
                        key={`req-${sec}`}
                        className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl border border-zinc-200 bg-zinc-50/70"
                      >
                        <span className="text-[11px] font-medium text-zinc-700 truncate" title={sec}>
                          {sec}
                        </span>
                        <input
                          type="number"
                          min={0}
                          value={pRequiredBySection[sec] ?? ''}
                          onChange={(e) =>
                            setPRequiredBySection((prev) => ({
                              ...prev,
                              [sec]: e.target.value,
                            }))
                          }
                          placeholder="-"
                          aria-label={`Required manpower ${sec}`}
                          className="w-16 px-2 py-1 text-right text-[11px] font-tabular rounded-lg border border-zinc-200 bg-white focus:outline-none focus:border-emerald-500"
                        />
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {availableSections.length > 0 && (
                <div>
                  <label className="block font-semibold text-zinc-700 mb-1.5">
                    Scope Section untuk OT Outbound{' '}
                    <span className="font-normal text-zinc-400">
                      (kosongkan = semua section)
                    </span>
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {availableSections.map((sec) => {
                      const active = pOutboundSections.includes(sec);
                      return (
                        <button
                          key={sec}
                          type="button"
                          onClick={() =>
                            setPOutboundSections((prev) =>
                              prev.includes(sec)
                                ? prev.filter((x) => x !== sec)
                                : [...prev, sec]
                            )
                          }
                          className={cn(
                            'px-2.5 py-1 rounded-full text-[11px] font-medium border transition-colors cursor-pointer',
                            active
                              ? isVeloHub
                                ? 'bg-[#6c63ff] border-[#6c63ff] text-white'
                                : 'bg-[#006041] border-[#006041] text-white'
                              : 'bg-zinc-50 border-zinc-200 text-zinc-700 hover:bg-zinc-100'
                          )}
                        >
                          {sec}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {pMsg && (
                <div
                  className={cn(
                    'px-3 py-2 rounded-xl border text-[11px] font-medium',
                    pMsg.type === 'success'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-rose-50 border-rose-200 text-rose-800'
                  )}
                >
                  {pMsg.text}
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 px-5 py-3.5 bg-zinc-50 border-t border-zinc-100">
              <button
                type="button"
                onClick={() => setShowParamModal(false)}
                className="px-3.5 py-2 rounded-xl text-xs font-semibold text-zinc-600 hover:bg-zinc-200/70"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={pSaving}
                onClick={handleSaveParams}
                className={cn(
                  'px-4 py-2 rounded-xl text-xs font-semibold text-white shadow-sm disabled:opacity-60',
                  isVeloHub ? 'bg-[#6c63ff] hover:bg-[#5a51e6]' : 'bg-[#006041] hover:bg-[#004e34]'
                )}
              >
                {pSaving ? 'Menyimpan…' : 'Simpan Parameter'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal 2: Koneksi & Auto-Sync ShiftApp */}
      {showConnModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 backdrop-blur-[2px] p-4"
          onClick={() => setShowConnModal(false)}
        >
          <div
            className="w-full max-w-lg rounded-2xl bg-white border border-zinc-200 shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-100">
              <div className="flex items-center gap-2.5">
                <span
                  className={cn(
                    'size-9 rounded-xl flex items-center justify-center',
                    isVeloHub ? 'bg-[#efeeff] text-[#6c63ff]' : 'bg-emerald-50 text-[#006041]'
                  )}
                >
                  <KeyRound className="size-4" />
                </span>
                <div>
                  <h3 className="text-sm font-bold text-zinc-900">
                    Koneksi & Auto-Sync ShiftApp
                  </h3>
                  <p className="text-[11px] text-zinc-500">
                    shift-app-alpha.vercel.app/supervisor
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowConnModal(false)}
                className="p-1.5 rounded-lg text-zinc-400 hover:bg-zinc-100"
              >
                <X className="size-4" />
              </button>
            </div>

            <div className="p-5 flex flex-col gap-4 text-xs">
              <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-zinc-50 border border-zinc-200/80">
                <div>
                  <div className="font-semibold text-zinc-800 flex items-center gap-1.5">
                    <span
                      className={cn(
                        'size-2 rounded-full',
                        syncMeta?.configured ? 'bg-emerald-500' : 'bg-amber-500'
                      )}
                    />
                    Status Sesi ShiftApp
                  </div>
                  <div className="text-[11px] text-zinc-500 mt-0.5">
                    {syncMeta?.configured
                      ? `Aktif (${
                          syncMeta.cookieSource === 'db'
                            ? 'Server DB'
                            : syncMeta.cookieSource === 'env'
                            ? 'Env Variable'
                            : 'Capture RAE Lokal'
                        })${
                          syncMeta.tokenExpiresAt
                            ? ` • exp ${formatShortDateWib(syncMeta.tokenExpiresAt)}`
                            : ''
                        }`
                      : 'Belum terhubung — tempel cookie shift-auth-token'}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {syncMeta?.configured && (
                    <button
                      type="button"
                      onClick={() => setCfgShowTokenInput((v) => !v)}
                      className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-white border border-zinc-200 text-zinc-700 hover:bg-zinc-100"
                    >
                      {cfgShowTokenInput ? 'Tutup' : 'Ganti Cookie'}
                    </button>
                  )}
                  {syncMeta?.cookieSource === 'db' && (
                    <button
                      type="button"
                      disabled={cfgTesting}
                      onClick={handleClearCookie}
                      className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 border border-rose-200"
                      title="Hapus sesi tersimpan di server"
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {/* Auto-Sync Controls */}
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => handleSaveAutoSyncPref(!cfgAutoSync, Number(cfgInterval) || 30)}
                  className={cn(
                    'flex items-center justify-between px-3.5 py-2.5 rounded-xl border font-semibold transition-colors cursor-pointer',
                    cfgAutoSync
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-zinc-50 border-zinc-200 text-zinc-600'
                  )}
                >
                  <span>Auto-Sync</span>
                  <span className="text-[11px]">{cfgAutoSync ? 'AKTIF' : 'NONAKTIF'}</span>
                </button>

                <select
                  value={cfgInterval}
                  onChange={(e) => handleSaveAutoSyncPref(cfgAutoSync, Number(e.target.value))}
                  className="px-3 py-2 rounded-xl border border-zinc-200 bg-white text-zinc-800"
                >
                  <option value="15">Setiap 15 menit</option>
                  <option value="30">Setiap 30 menit</option>
                  <option value="60">Setiap 1 jam</option>
                  <option value="120">Setiap 2 jam</option>
                </select>
              </div>

              <button
                type="button"
                disabled={cfgTesting || syncing}
                onClick={handleTestConnection}
                className="w-full px-3 py-2 rounded-xl border border-zinc-200 bg-zinc-50 text-zinc-700 font-semibold hover:bg-zinc-100 disabled:opacity-50"
              >
                {cfgTesting ? 'Menguji Koneksi…' : 'Test Koneksi (/supervisor/profile)'}
              </button>

              {cfgShowTokenInput && (
                <div>
                  <label className="block font-semibold text-zinc-700 mb-1">
                    Cookie{' '}
                    <code className="px-1 py-0.5 rounded bg-zinc-100 text-[11px]">
                      shift-auth-token
                    </code>
                  </label>
                  <textarea
                    rows={3}
                    name="shiftapp_auth_token_raw"
                    autoComplete="off"
                    spellCheck={false}
                    data-lpignore="true"
                    value={cfgToken}
                    onChange={(e) => setCfgToken(e.target.value)}
                    placeholder="Tempel token JWT shift-auth-token dari DevTools → Application → Cookies…"
                    className="w-full px-3 py-2 rounded-xl border border-zinc-200 bg-white font-mono text-[11px] focus:outline-none focus:border-emerald-500 resize-none"
                  />
                  <p className="text-[10px] text-zinc-400 mt-1">
                    Disimpan aman di server (tidak pernah dikirim balik ke browser). Masa berlaku JWT ShiftApp: 7 hari.
                  </p>
                </div>
              )}

              {cfgConnMsg && (
                <div
                  className={cn(
                    'px-3 py-2 rounded-xl border text-[11px] font-medium',
                    cfgConnMsg.type === 'success'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-rose-50 border-rose-200 text-rose-800'
                  )}
                >
                  {cfgConnMsg.text}
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 px-5 py-3.5 bg-zinc-50 border-t border-zinc-100">
              <button
                type="button"
                onClick={() => setShowConnModal(false)}
                className="px-3.5 py-2 rounded-xl text-xs font-semibold text-zinc-600 hover:bg-zinc-200/70"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={syncing || cfgTesting}
                onClick={() =>
                  handleSync({
                    month: selectedSyncMonth,
                    authToken: cfgShowTokenInput ? cfgToken.trim() || undefined : undefined,
                  })
                }
                className={cn(
                  'inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold text-white shadow-sm disabled:opacity-60',
                  isVeloHub ? 'bg-[#6c63ff] hover:bg-[#5a51e6]' : 'bg-[#006041] hover:bg-[#004e34]'
                )}
              >
                <RefreshCw className={cn('size-3.5', syncing && 'animate-spin')} />
                {syncing ? 'Menyinkronkan…' : 'Simpan & Sync Sekarang'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal 3: Upload OT Aktual Bulanan (Excel Data Overtime Warehouse) */}
      {showUploadModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 backdrop-blur-[2px] p-4"
          onClick={() => setShowUploadModal(false)}
        >
          <div
            className="w-full max-w-2xl rounded-2xl bg-white border border-zinc-200 shadow-2xl overflow-hidden max-h-[90vh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-100">
              <div className="flex items-center gap-2.5">
                <span
                  className={cn(
                    'size-9 rounded-xl flex items-center justify-center',
                    isVeloHub ? 'bg-[#efeeff] text-[#6c63ff]' : 'bg-emerald-50 text-[#006041]'
                  )}
                >
                  <FileSpreadsheet className="size-4" />
                </span>
                <div>
                  <h3 className="text-sm font-bold text-zinc-900">
                    Upload OT Aktual (Bulanan)
                  </h3>
                  <p className="text-[11px] text-zinc-500">
                    Sheet: <strong>Data Overtime Warehouse</strong> • Dibandingkan otomatis dengan ShiftApp Planning
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowUploadModal(false)}
                className="p-1.5 rounded-lg text-zinc-400 hover:bg-zinc-100"
              >
                <X className="size-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto flex flex-col gap-4 text-xs">
              {/* Month picker + Template download */}
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div className="w-48">
                  <label className="block font-semibold text-zinc-700 mb-1">
                    Periode Bulan Aktual
                  </label>
                  <input
                    type="month"
                    value={upMonth}
                    onChange={(e) => setUpMonth(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-zinc-200 bg-white text-zinc-800 focus:outline-none focus:border-emerald-500"
                  />
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      downloadActualOvertimeTemplate(
                        upMonth,
                        dataset?.overtimeEmployees || []
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-zinc-200 bg-zinc-50 text-zinc-700 font-semibold hover:bg-zinc-100 cursor-pointer"
                  >
                    <Download className="size-3.5" />
                    Download Template (.xlsx)
                  </button>

                  {actualsByMonth[upMonth] && (
                    <button
                      type="button"
                      disabled={upSaving}
                      onClick={() => handleDeleteActuals(upMonth)}
                      className="inline-flex items-center gap-1 px-3 py-2 rounded-xl border border-rose-200 bg-rose-50 text-rose-700 font-semibold hover:bg-rose-100 cursor-pointer"
                    >
                      <Trash2 className="size-3.5" />
                      Hapus {upMonth}
                    </button>
                  )}
                </div>
              </div>

              {/* File Input Dropzone */}
              <label className="flex flex-col items-center justify-center gap-2 p-6 rounded-2xl border-2 border-dashed border-zinc-300 bg-zinc-50/70 hover:bg-zinc-100/70 transition-colors cursor-pointer text-center">
                <Upload className="size-6 text-zinc-400" />
                <div>
                  <span className="font-semibold text-zinc-800">
                    {upParsing
                      ? 'Membaca file Excel…'
                      : upFileName || 'Klik untuk pilih file Excel OT Aktual (.xlsx / .xls / .csv)'}
                  </span>
                  <p className="text-[10.5px] text-zinc-500 mt-0.5">
                    Kolom: No.Karyawan, Nama Karyawan, Tempat Bekerja, Departemen, Status, Cost Center, Work Center, Direct/Indirect, Overtime (Jam), Biaya (Rp opsional)
                  </p>
                </div>
                <input
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0] || null;
                    handleUploadFileChange(f);
                    e.target.value = '';
                  }}
                />
              </label>

              {/* Live Preview */}
              {upRows.length > 0 && (
                <div className="rounded-xl border border-zinc-200 overflow-hidden">
                  <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 bg-zinc-50 border-b border-zinc-200 text-[11px]">
                    <span className="font-semibold text-zinc-800">
                      Preview: {formatQty(upRows.length)} karyawan • Total {formatNum(upTotalOt, 1)} jam OT
                      {upTotalCost !== null ? ` • ${formatRupiah(upTotalCost)}` : ''}
                    </span>
                    <span className="text-zinc-500">Sheet: {upSheetName}</span>
                  </div>
                  {upDetectedCols.length > 0 && (
                    <div className="flex flex-wrap gap-1 px-3.5 py-2 border-b border-zinc-100">
                      {upDetectedCols.slice(0, 12).map((c) => (
                        <span
                          key={c}
                          className="px-2 py-0.5 rounded bg-zinc-100 text-[10px] font-medium text-zinc-600"
                        >
                          {c}
                        </span>
                      ))}
                    </div>
                  )}
                  <div className="overflow-x-auto max-h-44">
                    <table className="w-full text-[11px]">
                      <thead className="bg-zinc-50/70 text-zinc-500 border-b border-zinc-100">
                        <tr>
                          <th className="py-1.5 px-2.5 text-left">No.Karyawan</th>
                          <th className="py-1.5 px-2.5 text-left">Nama</th>
                          <th className="py-1.5 px-2.5 text-left">Work Center</th>
                          <th className="py-1.5 px-2.5 text-right">OT (Jam)</th>
                          <th className="py-1.5 px-2.5 text-right">Biaya (Rp)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-100">
                        {upRows.slice(0, 5).map((r, i) => (
                          <tr key={`${r.employeeCode}-${i}`}>
                            <td className="py-1.5 px-2.5 font-mono">{r.employeeCode}</td>
                            <td className="py-1.5 px-2.5">{r.employeeName}</td>
                            <td className="py-1.5 px-2.5 truncate max-w-[140px]">{r.workCenter || '-'}</td>
                            <td className="py-1.5 px-2.5 text-right font-tabular font-semibold">
                              {formatNum(r.actualOtHours, 1)}
                            </td>
                            <td className="py-1.5 px-2.5 text-right font-tabular">
                              {r.actualOtCostRp != null ? formatRupiah(r.actualOtCostRp) : '-'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {upMsg && (
                <div
                  className={cn(
                    'px-3 py-2 rounded-xl border text-[11px] font-medium',
                    upMsg.type === 'success'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-rose-50 border-rose-200 text-rose-800'
                  )}
                >
                  {upMsg.text}
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 px-5 py-3.5 bg-zinc-50 border-t border-zinc-100">
              <button
                type="button"
                onClick={() => setShowUploadModal(false)}
                className="px-3.5 py-2 rounded-xl text-xs font-semibold text-zinc-600 hover:bg-zinc-200/70"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={upSaving || upRows.length === 0}
                onClick={handleSaveUploadedActuals}
                className={cn(
                  'inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold text-white shadow-sm disabled:opacity-50',
                  isVeloHub ? 'bg-[#6c63ff] hover:bg-[#5a51e6]' : 'bg-[#006041] hover:bg-[#004e34]'
                )}
              >
                <Upload className="size-3.5" />
                {upSaving ? 'Menyimpan…' : 'Simpan & Bandingkan'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
