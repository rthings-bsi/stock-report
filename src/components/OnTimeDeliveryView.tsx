'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Chart as ChartJS, registerables } from 'chart.js';
import { Bar, Doughnut } from 'react-chartjs-2';
import {
  Truck,
  CheckCircle2,
  Clock,
  AlertTriangle,
  RefreshCw,
  Settings,
  Settings2,
  Search,
  RotateCcw,
  ExternalLink,
  TrendingUp,
  PieChart,
  BarChart3,
  Layers,
  Table2,
  KeyRound,
  X,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  ShieldCheck,
  Trash2,
  Calendar,
} from 'lucide-react';
import type {
  OtdSyncDataset,
  OtdSyncMeta,
  SmartSmsLoadingRow,
} from '@/types/otd';
import { formatTon, formatQty, cn } from '@/lib/utils';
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

type FgScope = 'ALL' | 'ST' | 'LT' | 'MIX';
type SlaFilter = 'ALL' | 'ONTIME' | 'DELAY' | 'PENDING';
type TrendGrain = 'daily' | 'weekly' | 'monthly';
type DockMetric = 'minutesPerTon' | 'sessions' | 'tonnage';
type TableSortKey =
  | 'shipmentDate'
  | 'shipmentNumber'
  | 'customerSummary'
  | 'plannedTonnage'
  | 'actualLoadingMinutes'
  | 'minutesPerTon'
  | 'loadingSlaStatus';

interface OnTimeDeliveryViewProps {
  canSync?: boolean;
}

const MONTH_NAMES_ID = [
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

function formatDateShort(iso: string | null | undefined): string {
  if (!iso) return '-';
  const part = iso.slice(0, 10);
  const [y, m, d] = part.split('-');
  if (!y || !m || !d) return part;
  const mIdx = Math.max(0, Math.min(11, parseInt(m, 10) - 1));
  return `${d} ${MONTH_NAMES_ID[mIdx]} ${y}`;
}

function formatMonthLabel(ym: string): string {
  const [y, m] = ym.split('-');
  const mIdx = Math.max(0, Math.min(11, parseInt(m || '1', 10) - 1));
  return `${MONTH_NAMES_ID[mIdx]} ${y}`;
}

function formatDateTimeWib(iso: string | null | undefined): string {
  if (!iso) return '-';
  try {
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return iso;
    return new Intl.DateTimeFormat('id-ID', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      timeZone: 'Asia/Jakarta',
    }).format(dt);
  } catch {
    return iso.slice(0, 16).replace('T', ' ');
  }
}

function formatMinutesReadable(mins: number | null | undefined): string {
  if (mins === null || mins === undefined || !Number.isFinite(mins)) return '-';
  const rounded = Math.round(mins);
  if (rounded < 60) return `${rounded} mnt`;
  const hrs = Math.floor(rounded / 60);
  const rem = rounded % 60;
  return rem > 0 ? `${hrs}j ${rem}m` : `${hrs}j`;
}

function getIsoWeekKey(isoDate: string): { key: string; label: string } {
  const [y, m, d] = isoDate.slice(0, 10).split('-').map(Number);
  const dt = new Date(Date.UTC(y || 2026, (m || 1) - 1, d || 1));
  const dayNum = dt.getUTCDay() || 7;
  dt.setUTCDate(dt.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(dt.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil((((dt.getTime() - yearStart.getTime()) / 86_400_000) + 1) / 7);
  return {
    key: `${dt.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`,
    label: `W${String(weekNo).padStart(2, '0')} '${String(dt.getUTCFullYear()).slice(-2)}`,
  };
}

function normalizeSlaStatus(status: string | null | undefined): 'ONTIME' | 'DELAY' | 'PENDING' {
  const upper = (status || '').toUpperCase().trim();
  if (upper === 'ONTIME' || upper === 'ON_TIME' || upper === 'ON TIME') return 'ONTIME';
  if (upper === 'DELAY' || upper === 'LATE') return 'DELAY';
  return 'PENDING';
}

export const OnTimeDeliveryView: React.FC<OnTimeDeliveryViewProps> = ({
  canSync = true,
}) => {
  const { isVeloHub } = useUITheme();

  // Remote synced state
  const [dataset, setDataset] = useState<OtdSyncDataset | null>(null);
  const [syncMeta, setSyncMeta] = useState<OtdSyncMeta | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [statusBanner, setStatusBanner] = useState<{
    type: 'success' | 'error' | 'warning';
    message: string;
    code?: string;
  } | null>(null);

  // Filters
  const [fgScope, setFgScope] = useState<FgScope>('ALL');
  const [slaFilter, setSlaFilter] = useState<SlaFilter>('ALL');
  const [selectedDock, setSelectedDock] = useState<string>('ALL');
  const [selectedMonth, setSelectedMonth] = useState<string>('ALL');
  const [selectedDelayReason, setSelectedDelayReason] = useState<string>('ALL');
  const [searchTerm, setSearchTerm] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (searchOpen) {
      searchInputRef.current?.focus();
    }
  }, [searchOpen]);

  // Chart toggles
  const [trendGrain, setTrendGrain] = useState<TrendGrain>('daily');
  const [dockMetric, setDockMetric] = useState<DockMetric>('minutesPerTon');

  // Table sort & pagination
  const [sortKey, setSortKey] = useState<TableSortKey>('shipmentDate');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 25;

  // Connection / Sync settings modal & header actions menu
  const [showActionsMenu, setShowActionsMenu] = useState(false);
  const actionsMenuRef = useRef<HTMLDivElement>(null);
  const [showConfigModal, setShowConfigModal] = useState(false);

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
  const [cfgPlantId, setCfgPlantId] = useState('5');
  const [cfgAuthMode, setCfgAuthMode] = useState<'none' | 'login' | 'cookie'>('none');
  const [cfgUsername, setCfgUsername] = useState('');
  const [cfgPassword, setCfgPassword] = useState('');
  const [cfgMfaChallenge, setCfgMfaChallenge] = useState<{
    tempToken: string;
    mfaMethod: string;
    maskedPhone?: string | null;
    hasTotp?: boolean;
    hasWhatsApp?: boolean;
  } | null>(null);
  const [cfgMfaCode, setCfgMfaCode] = useState('');
  const [cfgCookie, setCfgCookie] = useState('');
  const [cfgDateFrom, setCfgDateFrom] = useState('');
  const [cfgDateTo, setCfgDateTo] = useState('');
  const [cfgTesting, setCfgTesting] = useState(false);
  const [cfgMessage, setCfgMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  const loadStoredData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/otd', { cache: 'no-store' });
      const json = await res.json();
      if (res.ok && json.success) {
        setDataset(json.data || null);
        setSyncMeta(json.syncMeta || null);
        if (json.syncMeta?.plantId) {
          setCfgPlantId(String(json.syncMeta.plantId));
        }
      } else {
        setStatusBanner({
          type: 'error',
          message: json.error || 'Gagal memuat data On-Time Delivery.',
        });
      }
    } catch {
      setStatusBanner({
        type: 'error',
        message: 'Gagal menghubungi server API On-Time Delivery.',
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadStoredData();
  }, [loadStoredData]);

  const handleSyncSmartSms = useCallback(
    async (override?: {
      plantId?: string;
      sessionCookie?: string;
      dateFrom?: string;
      dateTo?: string;
    }) => {
      setSyncing(true);
      setStatusBanner(null);
      setCfgMessage(null);
      try {
        const res = await fetch('/api/otd/sync', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'sync',
            plantId: override?.plantId || cfgPlantId || syncMeta?.plantId || '5',
            sessionCookie: override?.sessionCookie || undefined,
            dateFrom: override?.dateFrom || undefined,
            dateTo: override?.dateTo || undefined,
            saveCookie: true,
          }),
        });
        const json = await res.json();
        if (!res.ok || !json.success) {
          setStatusBanner({
            type: json.code === 'SMARTSMS_AUTH_EXPIRED' ? 'warning' : 'error',
            message: json.error || 'Sinkronisasi Smart SMS gagal.',
            code: json.code,
          });
          if (override) {
            setCfgMessage({
              type: 'error',
              text: json.error || 'Sinkronisasi Smart SMS gagal.',
            });
          }
          return false;
        }

        setDataset(json.data || null);
        setSyncMeta(json.syncMeta || null);
        setCfgCookie('');
        setStatusBanner({
          type: 'success',
          message: json.message || 'Sinkronisasi Smart SMS berhasil.',
        });
        if (override) {
          setShowConfigModal(false);
        }
        return true;
      } catch {
        setStatusBanner({
          type: 'error',
          message: 'Koneksi gagal saat melakukan sinkronisasi ke Smart SMS.',
        });
        return false;
      } finally {
        setSyncing(false);
      }
    },
    [cfgPlantId, syncMeta?.plantId]
  );

  const handleTestConnection = useCallback(async () => {
    setCfgTesting(true);
    setCfgMessage(null);
    const manualCookie = cfgAuthMode === 'cookie' ? cfgCookie.trim() : '';
    try {
      const res = await fetch('/api/otd/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'test_connection',
          plantId: cfgPlantId || '5',
          sessionCookie: manualCookie || undefined,
          saveCookie: Boolean(manualCookie),
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setCfgMessage({
          type: 'error',
          text: json.error || 'Tes koneksi Smart SMS gagal.',
        });
      } else {
        if (json.syncMeta) setSyncMeta(json.syncMeta);
        if (manualCookie) {
          setCfgCookie('');
          setCfgAuthMode('none');
        }
        setCfgMessage({
          type: 'success',
          text: json.message || 'Koneksi Smart SMS aktif.',
        });
      }
    } catch {
      setCfgMessage({ type: 'error', text: 'Gagal menghubungi server API.' });
    } finally {
      setCfgTesting(false);
    }
  }, [cfgPlantId, cfgCookie, cfgAuthMode]);

  const handleSmartSmsLogin = useCallback(async () => {
    if (!cfgUsername.trim() || !cfgPassword) {
      setCfgMessage({ type: 'error', text: 'Isi username dan password Smart SMS terlebih dahulu.' });
      return;
    }
    setCfgTesting(true);
    setCfgMessage(null);
    try {
      const res = await fetch('/api/otd/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'login_smartsms',
          plantId: cfgPlantId || '5',
          username: cfgUsername.trim(),
          password: cfgPassword,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setCfgMessage({ type: 'error', text: json.error || 'Login Smart SMS gagal.' });
        return;
      }
      if (json.mfaRequired && json.mfa) {
        setCfgMfaChallenge(json.mfa);
        setCfgMfaCode('');
        setCfgMessage({
          type: 'success',
          text: json.message || 'Masukkan kode OTP / Authenticator Smart SMS.',
        });
        return;
      }
      if (json.syncMeta) setSyncMeta(json.syncMeta);
      setCfgPassword('');
      setCfgMfaChallenge(null);
      setCfgAuthMode('none');
      setCfgMessage({
        type: 'success',
        text: json.message || 'Login Smart SMS berhasil. Anda bisa langsung klik Sync.',
      });
    } catch {
      setCfgMessage({ type: 'error', text: 'Gagal menghubungi server API login Smart SMS.' });
    } finally {
      setCfgTesting(false);
    }
  }, [cfgPlantId, cfgUsername, cfgPassword]);

  const handleVerifyMfa = useCallback(async () => {
    if (!cfgMfaChallenge || !cfgMfaCode.trim()) {
      setCfgMessage({ type: 'error', text: 'Masukkan kode verifikasi MFA terlebih dahulu.' });
      return;
    }
    setCfgTesting(true);
    setCfgMessage(null);
    try {
      const res = await fetch('/api/otd/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'verify_mfa',
          plantId: cfgPlantId || '5',
          tempToken: cfgMfaChallenge.tempToken,
          mfaMethod: cfgMfaChallenge.mfaMethod,
          mfaCode: cfgMfaCode.trim(),
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setCfgMessage({ type: 'error', text: json.error || 'Kode MFA tidak valid.' });
        return;
      }
      if (json.syncMeta) setSyncMeta(json.syncMeta);
      setCfgPassword('');
      setCfgMfaCode('');
      setCfgMfaChallenge(null);
      setCfgAuthMode('none');
      setCfgMessage({
        type: 'success',
        text: json.message || 'Verifikasi MFA berhasil. Sesi Smart SMS aktif.',
      });
    } catch {
      setCfgMessage({ type: 'error', text: 'Gagal memverifikasi MFA Smart SMS.' });
    } finally {
      setCfgTesting(false);
    }
  }, [cfgPlantId, cfgMfaChallenge, cfgMfaCode]);

  const handleResendWaOtp = useCallback(async () => {
    if (!cfgMfaChallenge) return;
    setCfgTesting(true);
    setCfgMessage(null);
    try {
      const res = await fetch('/api/otd/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'send_wa_otp',
          tempToken: cfgMfaChallenge.tempToken,
        }),
      });
      const json = await res.json();
      setCfgMessage({
        type: res.ok && json.success ? 'success' : 'error',
        text: json.message || json.error || 'Permintaan OTP selesai.',
      });
    } finally {
      setCfgTesting(false);
    }
  }, [cfgMfaChallenge]);

  const handleClearCookie = useCallback(async () => {
    setCfgTesting(true);
    setCfgMessage(null);
    try {
      const res = await fetch('/api/otd/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'clear_cookie' }),
      });
      const json = await res.json();
      if (res.ok && json.success) {
        if (json.syncMeta) setSyncMeta(json.syncMeta);
        setCfgMessage({ type: 'success', text: json.message });
      } else {
        setCfgMessage({ type: 'error', text: json.error || 'Gagal menghapus cookie.' });
      }
    } finally {
      setCfgTesting(false);
    }
  }, []);

  const allRows = useMemo(() => dataset?.rows || [], [dataset]);

  // Distinct dropdown options
  const availableMonths = useMemo(() => {
    const set = new Set<string>();
    for (const r of allRows) {
      if (r.shipmentDate && r.shipmentDate.length >= 7) {
        set.add(r.shipmentDate.slice(0, 7));
      }
    }
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [allRows]);

  const availableDocks = useMemo(() => {
    const map = new Map<string, string>();
    for (const r of allRows) {
      if (r.currentDock?.dockCode) {
        map.set(r.currentDock.dockCode, r.currentDock.dockName || r.currentDock.dockCode);
      }
    }
    return Array.from(map.entries())
      .map(([code, name]) => ({ code, name }))
      .sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
  }, [allRows]);

  const isFiltered =
    fgScope !== 'ALL' ||
    slaFilter !== 'ALL' ||
    selectedDock !== 'ALL' ||
    selectedMonth !== 'ALL' ||
    selectedDelayReason !== 'ALL' ||
    searchTerm.trim() !== '';

  // Base filtered rows (excluding table search & delay-reason drilldown for summary charts vs full)
  const filteredRows = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return allRows.filter((r) => {
      if (fgScope !== 'ALL' && (r.fgType || '').toUpperCase() !== fgScope) return false;
      if (slaFilter !== 'ALL' && normalizeSlaStatus(r.loadingSlaStatus) !== slaFilter) return false;
      if (selectedDock !== 'ALL') {
        const dockCode = r.currentDock?.dockCode || '';
        if (dockCode !== selectedDock && !dockCode.startsWith(selectedDock)) return false;
      }
      if (selectedMonth !== 'ALL' && !(r.shipmentDate || '').startsWith(selectedMonth)) return false;
      if (selectedDelayReason !== 'ALL') {
        const reason =
          r.loadingDelayProblem?.problemName ||
          (normalizeSlaStatus(r.loadingSlaStatus) === 'DELAY' ? 'Belum Diisi Alasan' : '');
        if (reason !== selectedDelayReason) return false;
      }
      if (q) {
        const hay = [
          r.shipmentNumber,
          r.customerSummary,
          r.plateNumber || '',
          r.currentDock?.dockCode || '',
          r.currentDock?.dockName || '',
          r.vehicleType?.typeName || '',
          r.loadingDelayProblem?.problemName || '',
          r.loadingDelayNotes || '',
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allRows, fgScope, slaFilter, selectedDock, selectedMonth, selectedDelayReason, searchTerm]);

  useEffect(() => {
    setPage(1);
  }, [fgScope, slaFilter, selectedDock, selectedMonth, selectedDelayReason, searchTerm]);

  // Compute KPI dynamically from filteredRows (falling back to official Smart SMS KPI when unfiltered)
  const computedKpi = useMemo(() => {
    const hasFilter = isFiltered;
    let ontimeCount = 0;
    let delayCount = 0;
    let pendingCount = 0;
    let totalTonnage = 0;
    let loadedTonnage = 0;
    let totalLoadingMinutes = 0;
    let completedWithMinutes = 0;
    let onTargetCount = 0;
    let evaluatedEffCount = 0;

    for (const r of filteredRows) {
      const st = normalizeSlaStatus(r.loadingSlaStatus);
      const ton = Number(r.plannedTonnage || 0);
      totalTonnage += ton;

      if (st === 'ONTIME') ontimeCount += 1;
      else if (st === 'DELAY') delayCount += 1;
      else pendingCount += 1;

      if (typeof r.actualLoadingMinutes === 'number' && r.actualLoadingMinutes > 0) {
        totalLoadingMinutes += r.actualLoadingMinutes;
        loadedTonnage += ton;
        completedWithMinutes += 1;
      }

      if (r.isTargetAchieved === true) {
        onTargetCount += 1;
        evaluatedEffCount += 1;
      } else if (r.isTargetAchieved === false) {
        evaluatedEffCount += 1;
      }
    }

    if (!hasFilter && dataset?.kpi) {
      const k = dataset.kpi;
      return {
        totalShipments: dataset.fetchedRows || filteredRows.length,
        totalEvaluated: k.totalEvaluated,
        ontimeCount: k.ontimeCount,
        delayCount: k.delayCount,
        pendingCount: Math.max(0, (dataset.fetchedRows || filteredRows.length) - k.totalEvaluated),
        ontimeRatePercent: k.ontimeRatePercent,
        avgLoadingMinutes: k.avgLoadingMinutes,
        totalTonnageLoaded: k.totalTonnageLoaded,
        totalPlannedTonnage: totalTonnage,
        avgMinutesPerTon: k.avgMinutesPerTon,
        targetMinutesPerTon: k.targetMinutesPerTon,
        deltaMinutesPerTon: k.deltaMinutesPerTon,
        isTargetAchieved: k.isTargetAchieved,
        efficiencyCompliancePercent: k.efficiencyCompliancePercent,
        totalDockSessions: k.totalDockSessions,
      };
    }

    const totalEvaluated = ontimeCount + delayCount;
    const ontimeRatePercent =
      totalEvaluated > 0 ? Math.round((ontimeCount / totalEvaluated) * 100) : 0;
    const avgLoadingMinutes =
      completedWithMinutes > 0 ? Math.round(totalLoadingMinutes / completedWithMinutes) : 0;
    const avgMinutesPerTon =
      loadedTonnage > 0 ? Number((totalLoadingMinutes / loadedTonnage).toFixed(2)) : 0;
    const targetMinutesPerTon =
      fgScope === 'ST'
        ? 52.3
        : fgScope === 'LT'
        ? 16.2
        : fgScope === 'MIX'
        ? 35
        : dataset?.kpi?.targetMinutesPerTon || 36.91;
    const deltaMinutesPerTon =
      avgMinutesPerTon > 0
        ? Number((avgMinutesPerTon - targetMinutesPerTon).toFixed(2))
        : 0;
    const efficiencyCompliancePercent =
      evaluatedEffCount > 0 ? Math.round((onTargetCount / evaluatedEffCount) * 100) : 0;

    return {
      totalShipments: filteredRows.length,
      totalEvaluated,
      ontimeCount,
      delayCount,
      pendingCount,
      ontimeRatePercent,
      avgLoadingMinutes,
      totalTonnageLoaded: Number(loadedTonnage.toFixed(2)),
      totalPlannedTonnage: Number(totalTonnage.toFixed(2)),
      avgMinutesPerTon,
      targetMinutesPerTon,
      deltaMinutesPerTon,
      isTargetAchieved: avgMinutesPerTon > 0 ? avgMinutesPerTon <= targetMinutesPerTon : true,
      efficiencyCompliancePercent,
      totalDockSessions: completedWithMinutes,
    };
  }, [isFiltered, filteredRows, dataset, fgScope]);

  // FG Type breakdown from filteredRows
  const fgBreakdown = useMemo(() => {
    if (!isFiltered && dataset?.fgTypePerformance?.length) {
      return dataset.fgTypePerformance;
    }
    const groups: Record<
      string,
      {
        fgType: string;
        label: string;
        totalShipments: number;
        completedCount: number;
        ontime: number;
        delay: number;
        totalTonnage: number;
        totalMinutes: number;
        targetMinutesPerTon: number;
      }
    > = {
      ST: {
        fgType: 'ST',
        label: 'ST (Short Tube)',
        totalShipments: 0,
        completedCount: 0,
        ontime: 0,
        delay: 0,
        totalTonnage: 0,
        totalMinutes: 0,
        targetMinutesPerTon: 52.3,
      },
      LT: {
        fgType: 'LT',
        label: 'LT (Long Tube)',
        totalShipments: 0,
        completedCount: 0,
        ontime: 0,
        delay: 0,
        totalTonnage: 0,
        totalMinutes: 0,
        targetMinutesPerTon: 16.2,
      },
      MIX: {
        fgType: 'MIX',
        label: 'MIX (Short & Long)',
        totalShipments: 0,
        completedCount: 0,
        ontime: 0,
        delay: 0,
        totalTonnage: 0,
        totalMinutes: 0,
        targetMinutesPerTon: 35,
      },
    };

    for (const r of filteredRows) {
      const key = (r.fgType || 'ST').toUpperCase();
      const bucket = groups[key] || groups.ST;
      bucket.totalShipments += 1;
      const st = normalizeSlaStatus(r.loadingSlaStatus);
      if (st === 'ONTIME') bucket.ontime += 1;
      else if (st === 'DELAY') bucket.delay += 1;
      if (typeof r.actualLoadingMinutes === 'number' && r.actualLoadingMinutes > 0) {
        bucket.completedCount += 1;
        bucket.totalMinutes += r.actualLoadingMinutes;
        bucket.totalTonnage += Number(r.plannedTonnage || 0);
      }
    }

    return Object.values(groups).map((g) => {
      const evaluated = g.ontime + g.delay;
      const avgMinutesPerTon =
        g.totalTonnage > 0 ? Number((g.totalMinutes / g.totalTonnage).toFixed(2)) : 0;
      const deltaMinutesPerTon =
        avgMinutesPerTon > 0
          ? Number((avgMinutesPerTon - g.targetMinutesPerTon).toFixed(2))
          : 0;
      return {
        fgType: g.fgType,
        label: g.label,
        totalShipments: g.totalShipments,
        completedCount: g.completedCount,
        totalTonnage: Number(g.totalTonnage.toFixed(2)),
        totalMinutes: g.totalMinutes,
        avgLoadingMinutes:
          g.completedCount > 0 ? Math.round(g.totalMinutes / g.completedCount) : 0,
        targetMinutesPerTon: g.targetMinutesPerTon,
        avgMinutesPerTon,
        deltaMinutesPerTon,
        isTargetAchieved: avgMinutesPerTon <= g.targetMinutesPerTon,
        ontimeRatePercent: evaluated > 0 ? Math.round((g.ontime / evaluated) * 100) : 0,
      };
    });
  }, [isFiltered, dataset, filteredRows]);

  // Dynamic OTD Trend (Daily / Weekly / Monthly) computed from filteredRows so On-Time vs Delay counts are always exact
  const trendSeries = useMemo(() => {
    const map = new Map<
      string,
      { key: string; label: string; ontime: number; delay: number; pending: number; tonnage: number }
    >();

    for (const r of filteredRows) {
      if (!r.shipmentDate) continue;
      const iso = r.shipmentDate.slice(0, 10);
      let key = iso;
      let label = iso.slice(8, 10) + ' ' + MONTH_NAMES_ID[Math.max(0, parseInt(iso.slice(5, 7), 10) - 1)];

      if (trendGrain === 'weekly') {
        const w = getIsoWeekKey(iso);
        key = w.key;
        label = w.label;
      } else if (trendGrain === 'monthly') {
        key = iso.slice(0, 7);
        label = formatMonthLabel(key);
      }

      const cur = map.get(key) || { key, label, ontime: 0, delay: 0, pending: 0, tonnage: 0 };
      const st = normalizeSlaStatus(r.loadingSlaStatus);
      if (st === 'ONTIME') cur.ontime += 1;
      else if (st === 'DELAY') cur.delay += 1;
      else cur.pending += 1;
      cur.tonnage += Number(r.plannedTonnage || 0);
      map.set(key, cur);
    }

    const sorted = Array.from(map.values())
      .filter((item) => slaFilter === 'PENDING' || item.ontime + item.delay > 0)
      .sort((a, b) => a.key.localeCompare(b.key));
    const slice = trendGrain === 'daily' ? sorted.slice(-18) : sorted;
    return slice.map((item) => {
      const ev = item.ontime + item.delay;
      return {
        ...item,
        otdPct: ev > 0 ? Math.round((item.ontime / ev) * 100) : null,
      };
    });
  }, [filteredRows, trendGrain, slaFilter]);

  // Real daily efficiency (minutes/ton) sparkline for KPI card
  const efficiencySparkline = useMemo(() => {
    const map = new Map<string, { mins: number; tons: number }>();
    for (const r of filteredRows) {
      if (!r.shipmentDate || typeof r.actualLoadingMinutes !== 'number' || r.actualLoadingMinutes <= 0) {
        continue;
      }
      const key = r.shipmentDate.slice(0, 10);
      const cur = map.get(key) || { mins: 0, tons: 0 };
      cur.mins += r.actualLoadingMinutes;
      cur.tons += Number(r.plannedTonnage || 0);
      map.set(key, cur);
    }
    const pts = Array.from(map.entries())
      .filter(([, v]) => v.tons > 0)
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-10)
      .map(([key, v]) => ({
        key,
        mpt: Number((v.mins / v.tons).toFixed(2)),
      }));
    return pts;
  }, [filteredRows]);

  // Pareto Delay Reasons
  const delayParetoList = useMemo(() => {
    if (!isFiltered && dataset?.delayPareto?.length) {
      return dataset.delayPareto.slice(0, 8);
    }
    const map = new Map<string, { reason: string; count: number; totalDelayMins: number; withMins: number }>();
    for (const r of filteredRows) {
      if (normalizeSlaStatus(r.loadingSlaStatus) !== 'DELAY') continue;
      const reason = r.loadingDelayProblem?.problemName || 'Belum Diisi Alasan';
      const cur = map.get(reason) || { reason, count: 0, totalDelayMins: 0, withMins: 0 };
      cur.count += 1;
      if (typeof r.actualLoadingMinutes === 'number' && r.actualLoadingMinutes > 0) {
        const excess = Math.max(
          0,
          r.actualLoadingMinutes - Number(r.targetLoadingMinutes || 0)
        );
        cur.totalDelayMins += excess > 0 ? excess : r.actualLoadingMinutes;
        cur.withMins += 1;
      }
      map.set(reason, cur);
    }
    return Array.from(map.values())
      .map((x) => ({
        reason: x.reason,
        count: x.count,
        avgDelayMinutes: x.withMins > 0 ? Math.round(x.totalDelayMins / x.withMins) : 0,
      }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 8);
  }, [isFiltered, dataset, filteredRows]);

  // Dock / Gate Performance
  const dockList = useMemo(() => {
    if (!isFiltered && dataset?.dockPerformance?.length) {
      return dataset.dockPerformance.filter((d) => d.sessions > 0);
    }
    const map = new Map<
      string,
      {
        dockCode: string;
        dockName: string;
        sessions: number;
        totalMinutes: number;
        totalTonnage: number;
        targetMinutesPerTon: number;
      }
    >();
    const targetMpt = computedKpi.targetMinutesPerTon || 36.91;

    for (const r of filteredRows) {
      if (!r.currentDock?.dockCode) continue;
      const code = r.currentDock.dockCode;
      const cur = map.get(code) || {
        dockCode: code,
        dockName: r.currentDock.dockName || code,
        sessions: 0,
        totalMinutes: 0,
        totalTonnage: 0,
        targetMinutesPerTon: targetMpt,
      };
      cur.sessions += 1;
      if (typeof r.actualLoadingMinutes === 'number' && r.actualLoadingMinutes > 0) {
        cur.totalMinutes += r.actualLoadingMinutes;
      }
      cur.totalTonnage += Number(r.plannedTonnage || 0);
      map.set(code, cur);
    }

    return Array.from(map.values())
      .map((d) => {
        const avgMpt = d.totalTonnage > 0 ? Number((d.totalMinutes / d.totalTonnage).toFixed(2)) : 0;
        return {
          plantId: Number(dataset?.plantId || 5),
          plantCode: '1105',
          dockCode: d.dockCode,
          dockLabel: d.dockCode,
          dockName: d.dockName,
          sessions: d.sessions,
          totalMinutes: d.totalMinutes,
          totalTonnage: Number(d.totalTonnage.toFixed(2)),
          avgMinutes: d.sessions > 0 ? Math.round(d.totalMinutes / d.sessions) : 0,
          avgMinutesPerTon: avgMpt,
          targetMinutesPerTon: d.targetMinutesPerTon,
          deltaMinutesPerTon: Number((avgMpt - d.targetMinutesPerTon).toFixed(2)),
          isTargetAchieved: avgMpt <= d.targetMinutesPerTon,
        };
      })
      .sort((a, b) => b.sessions - a.sessions);
  }, [isFiltered, dataset, filteredRows, computedKpi.targetMinutesPerTon]);

  const topDocksForChart = useMemo(() => {
    const arr = [...dockList];
    if (dockMetric === 'minutesPerTon') {
      arr.sort((a, b) => b.avgMinutesPerTon - a.avgMinutesPerTon);
    } else if (dockMetric === 'tonnage') {
      arr.sort((a, b) => b.totalTonnage - a.totalTonnage);
    } else {
      arr.sort((a, b) => b.sessions - a.sessions);
    }
    return arr.slice(0, 12);
  }, [dockList, dockMetric]);

  // Vehicle Type Performance
  const vehicleList = useMemo(() => {
    if (!isFiltered && dataset?.vehicleTypePerformance?.length) {
      return dataset.vehicleTypePerformance
        .filter((v) => v.ontime + v.delay > 0 || v.totalTonnage > 0)
        .sort((a, b) => b.count - a.count)
        .slice(0, 8);
    }
    const map = new Map<
      string,
      {
        typeName: string;
        count: number;
        ontime: number;
        delay: number;
        totalActual: number;
        completed: number;
        totalTonnage: number;
      }
    >();
    for (const r of filteredRows) {
      const name = r.vehicleType?.typeName || 'Belum Ditentukan';
      const cur = map.get(name) || {
        typeName: name,
        count: 0,
        ontime: 0,
        delay: 0,
        totalActual: 0,
        completed: 0,
        totalTonnage: 0,
      };
      cur.count += 1;
      const st = normalizeSlaStatus(r.loadingSlaStatus);
      if (st === 'ONTIME') cur.ontime += 1;
      else if (st === 'DELAY') cur.delay += 1;
      if (typeof r.actualLoadingMinutes === 'number' && r.actualLoadingMinutes > 0) {
        cur.totalActual += r.actualLoadingMinutes;
        cur.completed += 1;
      }
      cur.totalTonnage += Number(r.plannedTonnage || 0);
      map.set(name, cur);
    }

    const targetMpt = computedKpi.targetMinutesPerTon || 36.91;
    return Array.from(map.values())
      .map((v) => {
        const ev = v.ontime + v.delay;
        const avgMpt = v.totalTonnage > 0 ? Number((v.totalActual / v.totalTonnage).toFixed(2)) : 0;
        return {
          typeName: v.typeName,
          targetMinutes: 140,
          count: v.count,
          totalActual: v.totalActual,
          totalTonnage: Number(v.totalTonnage.toFixed(2)),
          ontime: v.ontime,
          delay: v.delay,
          avgActualMinutes: v.completed > 0 ? Math.round(v.totalActual / v.completed) : 0,
          avgMinutesPerTon: avgMpt,
          targetMinutesPerTon: targetMpt,
          deltaMinutesPerTon: Number((avgMpt - targetMpt).toFixed(2)),
          isTargetAchieved: avgMpt <= targetMpt,
          ontimeRatePercent: ev > 0 ? Math.round((v.ontime / ev) * 100) : 0,
        };
      })
      .sort((a, b) => b.count - a.count)
      .slice(0, 8);
  }, [isFiltered, dataset, filteredRows, computedKpi.targetMinutesPerTon]);

  // Sorted & paginated shipment table rows
  const sortedRows = useMemo(() => {
    const arr = [...filteredRows];
    arr.sort((a, b) => {
      let cmp = 0;
      switch (sortKey) {
        case 'shipmentDate':
          cmp = (a.shipmentDate || '').localeCompare(b.shipmentDate || '');
          break;
        case 'shipmentNumber':
          cmp = (a.shipmentNumber || '').localeCompare(b.shipmentNumber || '');
          break;
        case 'customerSummary':
          cmp = (a.customerSummary || '').localeCompare(b.customerSummary || '');
          break;
        case 'plannedTonnage':
          cmp = Number(a.plannedTonnage || 0) - Number(b.plannedTonnage || 0);
          break;
        case 'actualLoadingMinutes':
          cmp = Number(a.actualLoadingMinutes ?? -1) - Number(b.actualLoadingMinutes ?? -1);
          break;
        case 'minutesPerTon':
          cmp = Number(a.minutesPerTon ?? -1) - Number(b.minutesPerTon ?? -1);
          break;
        case 'loadingSlaStatus':
          cmp = normalizeSlaStatus(a.loadingSlaStatus).localeCompare(
            normalizeSlaStatus(b.loadingSlaStatus)
          );
          break;
      }
      return sortDir === 'asc' ? cmp : -cmp;
    });
    return arr;
  }, [filteredRows, sortKey, sortDir]);

  const totalPages = Math.max(1, Math.ceil(sortedRows.length / PAGE_SIZE));
  const pagedRows = useMemo(() => {
    const start = (page - 1) * PAGE_SIZE;
    return sortedRows.slice(start, start + PAGE_SIZE);
  }, [sortedRows, page]);

  const toggleSort = (key: TableSortKey) => {
    if (sortKey === key) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir('desc');
    }
  };

  const renderSortIcon = (key: TableSortKey) => {
    if (sortKey !== key) return <ArrowUpDown className="w-3 h-3 opacity-35" />;
    return sortDir === 'asc' ? (
      <ArrowUp className="w-3 h-3 text-emerald-600" />
    ) : (
      <ArrowDown className="w-3 h-3 text-emerald-600" />
    );
  };

  const resetFilters = () => {
    setFgScope('ALL');
    setSlaFilter('ALL');
    setSelectedDock('ALL');
    setSelectedMonth('ALL');
    setSelectedDelayReason('ALL');
    setSearchTerm('');
  };

  // Lazy-loaded Excel export (3 sheets) registered in Header
  const handleExportExcel = useCallback(async () => {
    if (!sortedRows.length) return;
    const XLSX = await import('xlsx');
    const wb = XLSX.utils.book_new();

    const detailSheet = XLSX.utils.json_to_sheet(
      sortedRows.map((r, i) => ({
        No: i + 1,
        'Tanggal Shipment': r.shipmentDate ? r.shipmentDate.slice(0, 10) : '-',
        'No Shipment': r.shipmentNumber,
        Customer: r.customerSummary,
        'Tipe FG': r.fgType,
        'Tipe Kendaraan': r.vehicleType?.typeName || '-',
        'No Polisi': r.plateNumber || '-',
        'Gate / Dock': r.currentDock?.dockCode || '-',
        'Tonase (Ton)': Number(r.plannedTonnage || 0),
        'Target Loading (Mnt)': r.targetLoadingMinutes ?? '',
        'Aktual Loading (Mnt)': r.actualLoadingMinutes ?? '',
        'Pure Dock (Mnt)': r.pureDockLoadingMinutes ?? '',
        'Target Mnt/Ton': r.targetMinutesPerTon ?? '',
        'Aktual Mnt/Ton': r.minutesPerTon ?? '',
        'Status SLA': normalizeSlaStatus(r.loadingSlaStatus),
        'Mulai Muat (Stage 3)': r.stage3LoadingStartedAt || '',
        'Selesai Muat (Stage 4)': r.stage4LoadingFinishedAt || '',
        'Masalah Delay': r.loadingDelayProblem?.problemName || '',
        'Catatan Delay': r.loadingDelayNotes || '',
      }))
    );
    XLSX.utils.book_append_sheet(wb, detailSheet, 'Detail Shipment OTD');

    const dockSheet = XLSX.utils.json_to_sheet(
      dockList.map((d) => ({
        Gate: d.dockCode,
        'Nama Gate': d.dockName,
        'Jumlah Sesi': d.sessions,
        'Total Tonase': d.totalTonnage,
        'Avg Durasi (Mnt)': d.avgMinutes,
        'Avg Mnt/Ton': d.avgMinutesPerTon,
        'Target Mnt/Ton': d.targetMinutesPerTon,
        Status: d.isTargetAchieved ? 'Achieved' : 'Over Target',
      }))
    );
    XLSX.utils.book_append_sheet(wb, dockSheet, 'Performa Gate');

    const paretoSheet = XLSX.utils.json_to_sheet(
      delayParetoList.map((p, idx) => ({
        Rank: idx + 1,
        'Alasan Delay': p.reason,
        'Jumlah Kejadian': p.count,
        'Rata-rata Delay (Mnt)': p.avgDelayMinutes,
      }))
    );
    XLSX.utils.book_append_sheet(wb, paretoSheet, 'Pareto Delay');

    const stamp = new Date().toISOString().slice(0, 10);
    XLSX.writeFile(wb, `SPINDO_OnTime_Delivery_SmartSMS_${stamp}.xlsx`);
  }, [sortedRows, dockList, delayParetoList]);

  useRegisterHeaderExport(
    dataset && sortedRows.length > 0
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
            primarySoft: 'rgba(108, 99, 255, 0.16)',
            ontime: '#10b981',
            delay: '#f43f5e',
            pending: '#cbd5e1',
            amber: '#f59e0b',
            line: '#4f46e5',
          }
        : {
            primary: '#006041',
            primarySoft: 'rgba(0, 96, 65, 0.14)',
            ontime: '#059669',
            delay: '#e11d48',
            pending: '#cbd5e1',
            amber: '#d97706',
            line: '#0f766e',
          },
    [isVeloHub]
  );

  // Chart datasets
  const trendChartData = useMemo(
    () => ({
      labels: trendSeries.map((t) => t.label),
      datasets: [
        {
          type: 'bar' as const,
          label: 'On-Time',
          data: trendSeries.map((t) => t.ontime),
          backgroundColor: palette.ontime,
          borderRadius: 5,
          stack: 'sla',
          order: 2,
          yAxisID: 'y',
        },
        {
          type: 'bar' as const,
          label: 'Delay',
          data: trendSeries.map((t) => t.delay),
          backgroundColor: palette.delay,
          borderRadius: 5,
          stack: 'sla',
          order: 2,
          yAxisID: 'y',
        },
        {
          type: 'line' as const,
          label: 'OTD %',
          data: trendSeries.map((t) => t.otdPct),
          borderColor: palette.line,
          backgroundColor: palette.line,
          borderWidth: 2,
          pointRadius: 3,
          pointBackgroundColor: '#ffffff',
          pointBorderColor: palette.line,
          pointBorderWidth: 2,
          tension: 0.35,
          spanGaps: true,
          clip: false,
          order: 0,
          yAxisID: 'y1',
        },
      ],
    }),
    [trendSeries, palette]
  );

  const slaDoughnutData = useMemo(
    () => ({
      labels: ['On-Time', 'Delay', 'Pending / Waiting'],
      datasets: [
        {
          data: [
            computedKpi.ontimeCount,
            computedKpi.delayCount,
            computedKpi.pendingCount,
          ],
          backgroundColor: [palette.ontime, palette.delay, palette.pending],
          borderWidth: 2,
          borderColor: '#ffffff',
          hoverOffset: 4,
        },
      ],
    }),
    [computedKpi, palette]
  );

  const paretoChartData = useMemo(
    () => ({
      labels: delayParetoList.map((d) =>
        d.reason.length > 26 ? `${d.reason.slice(0, 24)}…` : d.reason
      ),
      datasets: [
        {
          label: 'Kejadian Delay',
          data: delayParetoList.map((d) => d.count),
          backgroundColor: delayParetoList.map((d) =>
            selectedDelayReason === d.reason ? palette.primary : palette.delay
          ),
          borderRadius: 6,
          barThickness: 16,
        },
      ],
    }),
    [delayParetoList, selectedDelayReason, palette]
  );

  const dockChartData = useMemo(() => {
    const targetMpt = computedKpi.targetMinutesPerTon || 36.91;
    return {
      labels: topDocksForChart.map((d) => d.dockCode.replace(/^GATE\s*-\s*/i, 'G-')),
      datasets: [
        {
          label:
            dockMetric === 'minutesPerTon'
              ? 'Avg Menit / Ton'
              : dockMetric === 'tonnage'
              ? 'Total Tonase (T)'
              : 'Jumlah Sesi',
          data: topDocksForChart.map((d) =>
            dockMetric === 'minutesPerTon'
              ? d.avgMinutesPerTon
              : dockMetric === 'tonnage'
              ? d.totalTonnage
              : d.sessions
          ),
          backgroundColor: topDocksForChart.map((d) => {
            if (selectedDock === d.dockCode) return palette.primary;
            if (dockMetric === 'minutesPerTon') {
              return d.avgMinutesPerTon > targetMpt ? palette.delay : palette.ontime;
            }
            return palette.primary;
          }),
          borderRadius: 6,
          maxBarThickness: 28,
        },
      ],
    };
  }, [topDocksForChart, dockMetric, selectedDock, computedKpi.targetMinutesPerTon, palette]);

  return (
    <div className="space-y-6">
      {/* Header Banner + Sync Controls */}
      <MenuBanner
        title="On-Time Delivery"
        watermark="OTD SLA"
        icon={Truck}
        filterLabel="Filter"
        filterBar={
          <>
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <div className={SURFACE_SEGMENT_WRAP}>
                {(['ALL', 'ST', 'LT', 'MIX'] as FgScope[]).map((scope) => (
                  <button
                    key={scope}
                    type="button"
                    onClick={() => setFgScope(scope)}
                    className={SURFACE_SEGMENT_BTN(fgScope === scope)}
                  >
                    {scope === 'ALL' ? 'Semua' : scope}
                  </button>
                ))}
              </div>

              <BannerSelect
                value={selectedMonth}
                onChange={setSelectedMonth}
                icon={Calendar}
                variant="surface"
                options={[
                  { value: 'ALL', label: 'Semua Bulan' },
                  ...availableMonths.map((ym) => ({
                    value: ym,
                    label: formatMonthLabel(ym),
                  })),
                ]}
              />

              <BannerSelect
                value={slaFilter}
                onChange={(val) => setSlaFilter(val as SlaFilter)}
                icon={ShieldCheck}
                variant="surface"
                options={[
                  { value: 'ALL', label: 'Status SLA' },
                  { value: 'ONTIME', label: 'On-Time' },
                  { value: 'DELAY', label: 'Delay' },
                  { value: 'PENDING', label: 'Pending / Waiting' },
                ]}
              />

              <BannerSelect
                value={selectedDock}
                onChange={setSelectedDock}
                icon={Truck}
                variant="surface"
                options={[
                  { value: 'ALL', label: `Gate (${availableDocks.length})` },
                  ...availableDocks.map((d) => ({
                    value: d.code,
                    label: d.code,
                  })),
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
                    placeholder="Cari shipment / customer…"
                    aria-label="Cari shipment atau customer"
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
                  aria-label="Cari shipment atau customer"
                  title="Cari shipment / customer"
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
                            setCfgMessage(null);
                            setCfgCookie('');
                            setCfgMfaChallenge(null);
                            setCfgAuthMode(syncMeta?.configured ? 'none' : 'login');
                            setShowConfigModal(true);
                          }}
                          className={cn(
                            'w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-semibold text-left transition-colors cursor-pointer',
                            isVeloHub
                              ? 'hover:bg-[#eef0ff] hover:text-[#5B52F6]'
                              : 'hover:bg-[#e7f0ee]/80 hover:text-[#006041]'
                          )}
                        >
                          <Settings2 className="size-3.5 shrink-0 opacity-80" />
                          <span>Koneksi Smart SMS</span>
                        </button>

                        <div className="my-1 h-px bg-zinc-100" />
                      </>
                    )}

                    <a
                      href={syncMeta?.sourceUrl || 'https://smart-sms.spindo.com/reports/loading'}
                      target="_blank"
                      rel="noopener noreferrer"
                      role="menuitem"
                      onClick={() => setShowActionsMenu(false)}
                      className={cn(
                        'w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-semibold transition-colors',
                        isVeloHub
                          ? 'hover:bg-[#eef0ff] hover:text-[#5B52F6]'
                          : 'hover:bg-[#e7f0ee]/80 hover:text-[#006041]'
                      )}
                    >
                      <ExternalLink className="size-3.5 shrink-0 opacity-80" />
                      <span>Buka Smart SMS</span>
                    </a>
                  </div>
                )}
              </div>

              {canSync && (
                <button
                  type="button"
                  disabled={syncing}
                  onClick={() => handleSyncSmartSms()}
                  aria-label={syncing ? 'Menyinkronkan Smart SMS' : 'Sync Smart SMS'}
                  title={syncing ? 'Menyinkronkan…' : 'Sync Smart SMS'}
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

      {/* Active Delay Reason Filter Chip */}
      {selectedDelayReason !== 'ALL' && (
        <div className="flex items-center px-1">
          <button
            type="button"
            onClick={() => setSelectedDelayReason('ALL')}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-rose-50 text-rose-700 border border-rose-200 text-[11px] font-medium hover:bg-rose-100"
          >
            Alasan: {selectedDelayReason}
            <X className="w-3 h-3" />
          </button>
        </div>
      )}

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
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600" />
            )}
            <span>{statusBanner.message}</span>
          </div>
          <div className="flex items-center gap-2">
            {(statusBanner.code === 'SMARTSMS_AUTH_EXPIRED' ||
              statusBanner.code === 'SMARTSMS_NOT_CONFIGURED') &&
              canSync && (
                <button
                  type="button"
                  onClick={() => {
                    setCfgMessage(null);
                    setCfgCookie('');
                    setCfgMfaChallenge(null);
                    setCfgAuthMode('login');
                    setShowConfigModal(true);
                  }}
                  className="px-2.5 py-1 rounded-lg bg-amber-600 text-white font-semibold hover:bg-amber-700 transition-colors"
                >
                  Login / Perbarui Sesi
                </button>
              )}
            <button
              type="button"
              onClick={() => setStatusBanner(null)}
              className="p-1 rounded-md hover:bg-black/5"
              aria-label="Tutup notifikasi"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Loading Skeleton or Empty State */}
      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div
              key={i}
              className="h-28 rounded-2xl border border-slate-200/70 bg-white animate-pulse"
            />
          ))}
        </div>
      ) : !dataset ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center space-y-4">
          <div
            className={cn(
              'w-14 h-14 mx-auto rounded-2xl flex items-center justify-center',
              isVeloHub
                ? 'bg-[#efeeff] text-[#6c63ff]'
                : 'bg-emerald-50 text-[#006041]'
            )}
          >
            <Truck className="w-7 h-7" />
          </div>
          <div className="max-w-md mx-auto space-y-1.5">
            <h3 className="text-base font-bold text-slate-900">
              Data On-Time Delivery Belum Disinkronkan
            </h3>
            <p className="text-xs text-slate-500 leading-relaxed">
              Tarik data Loading SLA, performa gate, tren ritase, dan daftar shipment langsung dari{' '}
              <span className="font-semibold text-slate-700">
                smart-sms.spindo.com/reports/loading
              </span>{' '}
              dengan satu klik.
            </p>
          </div>
          {canSync && (
            <div className="flex items-center justify-center gap-2.5 pt-1">
              <button
                type="button"
                disabled={syncing}
                onClick={() => handleSyncSmartSms()}
                className={cn(
                  'inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold text-white shadow-sm transition-all disabled:opacity-60',
                  isVeloHub
                    ? 'bg-[#6c63ff] hover:bg-[#5a51e6]'
                    : 'bg-[#006041] hover:bg-[#004e34]'
                )}
              >
                <RefreshCw className={cn('w-4 h-4', syncing && 'animate-spin')} />
                {syncing ? 'Menarik Data Smart SMS…' : 'Sync Data Smart SMS Sekarang'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setCfgMessage(null);
                  setCfgCookie('');
                  setCfgMfaChallenge(null);
                  setCfgAuthMode('login');
                  setShowConfigModal(true);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
              >
                <KeyRound className="w-3.5 h-3.5" />
                Login Smart SMS
              </button>
            </div>
          )}
        </div>
      ) : (
        <>
          {/* Row 1: 4 Visual Executive KPI Cards (theme-adapted UI 1 Fore Emerald & UI 2 VeloHub Spatial) */}
          {(() => {
            const delayPct =
              computedKpi.totalEvaluated > 0
                ? ((computedKpi.delayCount / computedKpi.totalEvaluated) * 100)
                    .toFixed(1)
                    .replace('.', ',')
                : '0,0';
            const otdPct = Math.max(0, Math.min(100, computedKpi.ontimeRatePercent));
            const otdOk = otdPct >= 85;
            const topReason = delayParetoList[0]?.reason;

            // Radial gauge geometry
            const ringR = 26;
            const ringCirc = 2 * Math.PI * ringR;
            const ringOffset = ringCirc * (1 - otdPct / 100);
            const ringColor = otdOk
              ? isVeloHub
                ? '#6c63ff'
                : '#006041'
              : '#f59e0b';

            // FG proportional bar colors adapted per theme
            const fgColors: Record<string, string> = isVeloHub
              ? { ST: '#6c63ff', LT: '#06b6d4', MIX: '#a855f7' }
              : { ST: '#006041', LT: '#0d9488', MIX: '#9ea84a' };
            const fgTotal = Math.max(
              1,
              fgBreakdown.reduce((acc, g) => acc + g.totalShipments, 0)
            );

            // Real SVG sparkline path for Efisiensi Loading (mnt/ton)
            const sparkVals =
              efficiencySparkline.length >= 2
                ? efficiencySparkline.map((p) => p.mpt)
                : [computedKpi.avgMinutesPerTon || 1, computedKpi.avgMinutesPerTon || 1];
            const sparkMin = Math.min(...sparkVals);
            const sparkMax = Math.max(...sparkVals);
            const sparkSpan = Math.max(0.5, sparkMax - sparkMin);
            const sparkW = 112;
            const sparkH = 44;
            const padX = 5;
            const padY = 6;
            const sparkPts = sparkVals.map((val, idx) => {
              const x =
                sparkVals.length === 1
                  ? sparkW / 2
                  : padX + (idx / (sparkVals.length - 1)) * (sparkW - padX * 2);
              const norm = (val - sparkMin) / sparkSpan;
              const y = sparkH - padY - norm * (sparkH - padY * 2);
              return { x, y };
            });
            const sparkLinePath = sparkPts.reduce((acc, pt, i) => {
              if (i === 0) return `M ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`;
              const prev = sparkPts[i - 1];
              const cx = ((prev.x + pt.x) / 2).toFixed(1);
              return `${acc} C ${cx} ${prev.y.toFixed(1)}, ${cx} ${pt.y.toFixed(1)}, ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`;
            }, '');
            const lastPt = sparkPts[sparkPts.length - 1];
            const firstPt = sparkPts[0];
            const sparkAreaPath = `${sparkLinePath} L ${lastPt.x.toFixed(1)} ${sparkH} L ${firstPt.x.toFixed(1)} ${sparkH} Z`;
            const sparkColor = computedKpi.isTargetAchieved
              ? isVeloHub
                ? '#10b981'
                : '#006041'
              : '#e11d48';
            const sparkGradId = isVeloHub ? 'otdSparkGradVH' : 'otdSparkGradFE';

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
            const dividerCls = isVeloHub ? 'border-zinc-100' : 'border-[#efece6]';
            const headerIconCls = cn(
              'size-[18px] shrink-0',
              isVeloHub ? 'text-zinc-700' : 'text-[#1a332b]/75'
            );

            return (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                {/* Card 1: On-Time Rate */}
                <div className={baseCard}>
                  <div className="flex items-center justify-between gap-2">
                    <span className={titleCls}>On-Time Rate</span>
                    <CheckCircle2 className={headerIconCls} strokeWidth={1.65} />
                  </div>

                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className={bigNumCls}>{otdPct}%</div>
                      <div className={subCls}>
                        {formatQty(computedKpi.ontimeCount)} / {formatQty(computedKpi.totalEvaluated)}
                      </div>
                    </div>

                    <div className="relative size-16 shrink-0">
                      <svg viewBox="0 0 64 64" className="size-full -rotate-90">
                        <circle
                          cx="32"
                          cy="32"
                          r={ringR}
                          fill="none"
                          stroke={isVeloHub ? '#e4e4e7' : '#ebe7df'}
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
                        {otdPct}%
                      </div>
                    </div>
                  </div>

                  <div
                    className={cn(
                      'pt-3 border-t flex items-center justify-between gap-2 text-[11px]',
                      dividerCls
                    )}
                  >
                    <span
                      className={cn(
                        'inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md font-semibold font-tabular shrink-0',
                        otdOk
                          ? isVeloHub
                            ? 'bg-emerald-50 text-emerald-700'
                            : 'bg-[#e7f2ed] text-[#006041]'
                          : 'bg-amber-50 text-amber-700'
                      )}
                    >
                      <span
                        className="size-1.5 rounded-full"
                        style={{ backgroundColor: ringColor }}
                      />
                      {formatQty(computedKpi.pendingCount)} Pending
                    </span>
                    <span className={cn('h-3.5 w-px', isVeloHub ? 'bg-zinc-200' : 'bg-[#e4dfd6]')} />
                    <span className={cn('font-medium truncate', isVeloHub ? 'text-zinc-500' : 'text-[#6e6a64]')}>
                      Target ≥85%
                    </span>
                  </div>
                </div>

                {/* Card 2: Total Shipment */}
                <div className={baseCard}>
                  <div className="flex items-center justify-between gap-2">
                    <span className={titleCls}>Total Shipment</span>
                    <Truck className={headerIconCls} strokeWidth={1.65} />
                  </div>

                  <div>
                    <div className={bigNumCls}>{formatQty(computedKpi.totalShipments)}</div>
                    <div className={subCls}>rit · {formatTon(computedKpi.totalTonnageLoaded)} T</div>
                  </div>

                  <div className="flex flex-col gap-2">
                    <div
                      className={cn(
                        'h-2 w-full rounded-full overflow-hidden flex gap-0.5',
                        isVeloHub ? 'bg-zinc-100' : 'bg-[#ece8e1]'
                      )}
                    >
                      {fgBreakdown.map((fg) => {
                        const pct = (fg.totalShipments / fgTotal) * 100;
                        if (pct <= 0) return null;
                        return (
                          <button
                            key={fg.fgType}
                            type="button"
                            onClick={() =>
                              setFgScope((prev) =>
                                prev === fg.fgType ? 'ALL' : (fg.fgType as FgScope)
                              )
                            }
                            title={`${fg.fgType}: ${formatQty(fg.totalShipments)} rit (${pct.toFixed(1)}%)`}
                            className="h-full transition-opacity hover:opacity-80 cursor-pointer first:rounded-l-full last:rounded-r-full"
                            style={{
                              width: `${Math.max(2, pct)}%`,
                              backgroundColor: fgColors[fg.fgType] || '#64748b',
                            }}
                          />
                        );
                      })}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
                      {fgBreakdown.map((fg) => (
                        <button
                          key={fg.fgType}
                          type="button"
                          onClick={() =>
                            setFgScope((prev) =>
                              prev === fg.fgType ? 'ALL' : (fg.fgType as FgScope)
                            )
                          }
                          title={`${formatQty(fg.totalShipments)} rit (${((fg.totalShipments / fgTotal) * 100).toFixed(1)}%)`}
                          className={cn(
                            'inline-flex items-center gap-1.5 font-medium cursor-pointer transition-opacity',
                            fgScope !== 'ALL' && fgScope !== fg.fgType ? 'opacity-40' : 'opacity-100',
                            isVeloHub ? 'text-zinc-600' : 'text-[#3c4a44]'
                          )}
                        >
                          <span
                            className="size-2 rounded-full shrink-0"
                            style={{ backgroundColor: fgColors[fg.fgType] || '#64748b' }}
                          />
                          {fg.fgType}
                        </button>
                      ))}
                    </div>

                    <div className={cn('text-[11px] font-medium font-tabular', isVeloHub ? 'text-zinc-500' : 'text-[#736f69]')}>
                      {formatQty(computedKpi.totalDockSessions)} sesi dock selesai
                    </div>
                  </div>
                </div>

                {/* Card 3: Efisiensi Loading */}
                <div className={baseCard}>
                  <div className="flex items-center justify-between gap-2">
                    <span className={titleCls}>Efisiensi Loading</span>
                    <Clock className={headerIconCls} strokeWidth={1.65} />
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className={bigNumCls}>{computedKpi.avgMinutesPerTon.toFixed(1)}</div>
                      <div className={subCls}>
                        mnt/T · tgt {computedKpi.targetMinutesPerTon.toFixed(1)}
                      </div>
                    </div>

                    <svg
                      viewBox={`0 0 ${sparkW} ${sparkH}`}
                      className="h-11 w-24 shrink-0 overflow-visible"
                      aria-label="Tren harian menit per ton"
                    >
                      <defs>
                        <linearGradient id={sparkGradId} x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor={sparkColor} stopOpacity="0.22" />
                          <stop offset="100%" stopColor={sparkColor} stopOpacity="0" />
                        </linearGradient>
                      </defs>
                      <path d={sparkAreaPath} fill={`url(#${sparkGradId})`} />
                      <path
                        d={sparkLinePath}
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
                        computedKpi.isTargetAchieved
                          ? 'bg-emerald-50 text-emerald-700'
                          : 'bg-rose-50 text-rose-700'
                      )}
                    >
                      {computedKpi.deltaMinutesPerTon <= 0 ? '↓' : '↑'}{' '}
                      {Math.abs(computedKpi.deltaMinutesPerTon).toFixed(1)} mnt{' '}
                      {computedKpi.deltaMinutesPerTon <= 0 ? 'lebih cepat' : 'lebih lambat'}
                    </span>
                    <span className={cn('font-medium font-tabular', isVeloHub ? 'text-zinc-500' : 'text-[#6e6a64]')}>
                      Avg {formatMinutesReadable(computedKpi.avgLoadingMinutes)}/rit
                    </span>
                  </div>
                </div>

                {/* Card 4: Shipment Delay */}
                <div className={baseCard}>
                  <div className="flex items-center justify-between gap-2">
                    <span className={titleCls}>Shipment Delay</span>
                    <AlertTriangle className={headerIconCls} strokeWidth={1.65} />
                  </div>

                  <div>
                    <div className={bigNumCls}>{formatQty(computedKpi.delayCount)}</div>
                    <div className={subCls}>
                      {delayPct}% · {computedKpi.efficiencyCompliancePercent}% eff.
                    </div>
                  </div>

                  <div className="pt-0.5">
                    {topReason ? (
                      <button
                        type="button"
                        onClick={() =>
                          setSelectedDelayReason((prev) =>
                            prev === topReason ? 'ALL' : topReason
                          )
                        }
                        title="Klik untuk memfilter daftar shipment berdasarkan alasan delay terbanyak"
                        className={cn(
                          'inline-flex max-w-full items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer',
                          selectedDelayReason === topReason
                            ? 'bg-rose-600 text-white'
                            : 'bg-rose-50 text-rose-700 hover:bg-rose-100'
                        )}
                      >
                        <span className="truncate">Top: {topReason}</span>
                        <ArrowRight className="size-3.5 shrink-0" />
                      </button>
                    ) : (
                      <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-50 text-[11px] font-semibold text-emerald-700">
                        <ShieldCheck className="size-3.5" />
                        Tidak ada delay
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })()}

          {/* Row 2: 3 Equal Analytics Cards */}
          <div className="grid grid-cols-12 gap-4">
            {/* Trend OTD & Ritase */}
            <CustomizableCard
              id="otd-trend"
              title="Tren On-Time vs Delay"
              subtitle="Perbandingan ritase SLA dan rasio OTD (%)"
              icon={TrendingUp}
              width="col-span-4"
              badge={
                <div className={SURFACE_SEGMENT_WRAP}>
                  {(
                    [
                      ['daily', 'Hari'],
                      ['weekly', 'Minggu'],
                      ['monthly', 'Bulan'],
                    ] as [TrendGrain, string][]
                  ).map(([g, lbl]) => (
                    <button
                      key={g}
                      type="button"
                      onClick={() => setTrendGrain(g)}
                      className={SURFACE_SEGMENT_BTN(trendGrain === g)}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
              }
            >
              <div className="h-64">
                <Bar
                  data={trendChartData as any}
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
                        ticks: { font: { size: 10 }, maxRotation: 40 },
                      },
                      y: {
                        stacked: true,
                        beginAtZero: true,
                        grid: { color: 'rgba(148,163,184,0.14)' },
                        ticks: { font: { size: 10 } },
                      },
                      y1: {
                        position: 'right',
                        min: 0,
                        max: 100,
                        grid: { display: false },
                        ticks: {
                          font: { size: 10 },
                          callback: (v) => `${v}%`,
                        },
                      },
                    },
                  }}
                />
              </div>
            </CustomizableCard>

            {/* SLA Composition & FG Performance */}
            <CustomizableCard
              id="otd-sla-fg"
              title="Status SLA & Tipe FG"
              subtitle="Proporsi On-Time, Delay & performa ST/LT/MIX"
              icon={PieChart}
              width="col-span-4"
            >
              <div className="flex flex-col gap-3">
                <div className="relative h-40">
                  <Doughnut
                    data={slaDoughnutData}
                    options={{
                      responsive: true,
                      maintainAspectRatio: false,
                      cutout: '68%',
                      plugins: {
                        legend: {
                          position: 'right',
                          labels: { boxWidth: 10, font: { size: 11 }, padding: 10 },
                        },
                        tooltip: tooltipStyle,
                      },
                    }}
                  />
                  <div className="pointer-events-none absolute inset-y-0 left-0 right-[118px] flex flex-col items-center justify-center">
                    <span className="text-xl font-extrabold text-slate-900 leading-none">
                      {computedKpi.ontimeRatePercent}%
                    </span>
                    <span className="text-[10px] font-semibold text-slate-500 mt-0.5">
                      OTD RATE
                    </span>
                  </div>
                </div>

                {/* ST / LT / MIX Mini Breakdown */}
                <div className="grid grid-cols-3 gap-2 pt-1 border-t border-slate-100">
                  {fgBreakdown.map((fg) => (
                    <button
                      key={fg.fgType}
                      type="button"
                      onClick={() =>
                        setFgScope((prev) =>
                          prev === fg.fgType ? 'ALL' : (fg.fgType as FgScope)
                        )
                      }
                      className={cn(
                        'rounded-xl border p-2 text-left transition-all',
                        fgScope === fg.fgType
                          ? isVeloHub
                            ? 'border-[#6c63ff] bg-[#f4f3ff]'
                            : 'border-[#006041] bg-emerald-50/70'
                          : 'border-slate-200/80 bg-slate-50/60 hover:bg-slate-100/70'
                      )}
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-bold text-slate-800">
                          {fg.fgType}
                        </span>
                        <span
                          className={cn(
                            'text-[10px] font-bold',
                            fg.ontimeRatePercent >= 80
                              ? 'text-emerald-600'
                              : 'text-amber-600'
                          )}
                        >
                          {fg.ontimeRatePercent}%
                        </span>
                      </div>
                      <div className="text-[10px] text-slate-500 mt-0.5">
                        {formatQty(fg.totalShipments)} rit • {fg.avgMinutesPerTon.toFixed(1)} m/T
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            </CustomizableCard>

            {/* Pareto Penyebab Delay */}
            <CustomizableCard
              id="otd-pareto"
              title="Pareto Penyebab Delay"
              subtitle="Klik batang untuk filter daftar shipment"
              icon={Layers}
              width="col-span-4"
              badge={
                <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200">
                  {formatQty(computedKpi.delayCount)} Kasus
                </span>
              }
            >
              {delayParetoList.length === 0 ? (
                <div className="h-64 flex flex-col items-center justify-center text-slate-400 text-xs gap-1.5">
                  <ShieldCheck className="w-8 h-8 text-emerald-500/70" />
                  <span>Tidak ada kasus delay pada filter aktif.</span>
                </div>
              ) : (
                <div className="h-64">
                  <Bar
                    data={paretoChartData}
                    options={{
                      indexAxis: 'y',
                      responsive: true,
                      maintainAspectRatio: false,
                      onClick: (_evt, elements) => {
                        if (!elements.length) return;
                        const idx = elements[0].index;
                        const clicked = delayParetoList[idx]?.reason;
                        if (clicked) {
                          setSelectedDelayReason((prev) =>
                            prev === clicked ? 'ALL' : clicked
                          );
                        }
                      },
                      plugins: {
                        legend: { display: false },
                        tooltip: {
                          ...tooltipStyle,
                          callbacks: {
                            label: (ctx) => {
                              const item = delayParetoList[ctx.dataIndex];
                              return item
                                ? ` ${item.count} kasus (rata-rata delay ${formatMinutesReadable(item.avgDelayMinutes)})`
                                : '';
                            },
                          },
                        },
                      },
                      scales: {
                        x: {
                          beginAtZero: true,
                          grid: { color: 'rgba(148,163,184,0.14)' },
                          ticks: { precision: 0, font: { size: 10 } },
                        },
                        y: {
                          grid: { display: false },
                          ticks: { font: { size: 10 } },
                        },
                      },
                    }}
                  />
                </div>
              )}
            </CustomizableCard>
          </div>

          {/* Row 3: Gate Performance + Vehicle Type Performance */}
          <div className="grid grid-cols-12 gap-4">
            <CustomizableCard
              id="otd-dock-perf"
              title="Performa Loading per Gate / Dock"
              subtitle="Hijau ≤ target, merah melampaui target mnt/ton (klik batang untuk filter gate)"
              icon={BarChart3}
              width="col-span-7"
              badge={
                <div className={SURFACE_SEGMENT_WRAP}>
                  {(
                    [
                      ['minutesPerTon', 'Mnt/Ton'],
                      ['sessions', 'Sesi'],
                      ['tonnage', 'Tonase'],
                    ] as [DockMetric, string][]
                  ).map(([m, lbl]) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setDockMetric(m)}
                      className={SURFACE_SEGMENT_BTN(dockMetric === m)}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
              }
            >
              <div className="h-64">
                <Bar
                  data={dockChartData}
                  options={{
                    responsive: true,
                    maintainAspectRatio: false,
                    onClick: (_evt, elements) => {
                      if (!elements.length) return;
                      const clickedDock = topDocksForChart[elements[0].index]?.dockCode;
                      if (clickedDock) {
                        setSelectedDock((prev) =>
                          prev === clickedDock ? 'ALL' : clickedDock
                        );
                      }
                    },
                    plugins: {
                      legend: { display: false },
                      tooltip: {
                        ...tooltipStyle,
                        callbacks: {
                          title: (items) => {
                            const d = topDocksForChart[items[0]?.dataIndex ?? 0];
                            return d ? `${d.dockCode} (${d.dockName})` : '';
                          },
                          label: (ctx) => {
                            const d = topDocksForChart[ctx.dataIndex];
                            if (!d) return '';
                            return [
                              ` Avg Mnt/Ton: ${d.avgMinutesPerTon.toFixed(2)} (Target ${d.targetMinutesPerTon})`,
                              ` Sesi: ${d.sessions} • Avg Durasi: ${formatMinutesReadable(d.avgMinutes)}`,
                              ` Tonase: ${formatTon(d.totalTonnage)} T`,
                            ];
                          },
                        },
                      },
                    },
                    scales: {
                      x: {
                        grid: { display: false },
                        ticks: { font: { size: 10 }, maxRotation: 35 },
                      },
                      y: {
                        beginAtZero: true,
                        grid: { color: 'rgba(148,163,184,0.14)' },
                        ticks: { font: { size: 10 } },
                      },
                    },
                  }}
                />
              </div>
            </CustomizableCard>

            <CustomizableCard
              id="otd-vehicle-perf"
              title="Performa per Tipe Armada"
              subtitle="Ketepatan SLA & kecepatan muat per jenis kendaraan"
              icon={Truck}
              width="col-span-5"
            >
              <div className="overflow-x-auto max-h-64">
                <table className="w-full text-xs">
                  <thead className="sticky top-0 bg-slate-50/95 text-[10px] uppercase tracking-wider text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="py-2 px-2 text-left font-semibold">Armada</th>
                      <th className="py-2 px-2 text-right font-semibold">Rit</th>
                      <th className="py-2 px-2 text-right font-semibold">Tonase</th>
                      <th className="py-2 px-2 text-right font-semibold">Mnt/T</th>
                      <th className="py-2 px-2 text-right font-semibold">OTD %</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {vehicleList.map((v) => (
                      <tr
                        key={v.typeName}
                        className="hover:bg-slate-50/80 transition-colors"
                      >
                        <td className="py-2 px-2 font-semibold text-slate-800 whitespace-nowrap">
                          {v.typeName}
                          <div className="text-[10px] font-normal text-slate-400">
                            {v.ontime} OK • {v.delay} Delay
                          </div>
                        </td>
                        <td className="py-2 px-2 text-right tabular-nums text-slate-700">
                          {formatQty(v.count)}
                        </td>
                        <td className="py-2 px-2 text-right tabular-nums text-slate-700">
                          {formatTon(v.totalTonnage)}
                        </td>
                        <td className="py-2 px-2 text-right tabular-nums">
                          <span
                            className={cn(
                              'font-semibold',
                              v.isTargetAchieved ? 'text-emerald-700' : 'text-rose-600'
                            )}
                          >
                            {v.avgMinutesPerTon > 0 ? v.avgMinutesPerTon.toFixed(1) : '-'}
                          </span>
                        </td>
                        <td className="py-2 px-2 text-right">
                          <span
                            className={cn(
                              'inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold',
                              v.ontimeRatePercent >= 85
                                ? 'bg-emerald-50 text-emerald-700'
                                : v.ontimeRatePercent >= 75
                                ? 'bg-amber-50 text-amber-700'
                                : 'bg-rose-50 text-rose-700'
                            )}
                          >
                            {v.ontimeRatePercent}%
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </CustomizableCard>
          </div>

          {/* Row 4: Full Shipment Detail Table */}
          <div className="grid grid-cols-12 gap-4">
            <CustomizableCard
              id="otd-detail-table"
              title="Daftar Shipment & Evaluasi Loading SLA"
              subtitle={`Menampilkan ${formatQty(sortedRows.length)} dari ${formatQty(allRows.length)} shipment tersinkronisasi`}
              icon={Table2}
              width="col-span-12"
            >
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50/90 text-[10px] uppercase tracking-wider text-slate-500">
                      <th className="py-2.5 px-2.5 text-left font-semibold">
                        <button
                          type="button"
                          onClick={() => toggleSort('shipmentDate')}
                          className="inline-flex items-center gap-1 hover:text-slate-800"
                        >
                          Tanggal {renderSortIcon('shipmentDate')}
                        </button>
                      </th>
                      <th className="py-2.5 px-2.5 text-left font-semibold">
                        <button
                          type="button"
                          onClick={() => toggleSort('shipmentNumber')}
                          className="inline-flex items-center gap-1 hover:text-slate-800"
                        >
                          No Shipment {renderSortIcon('shipmentNumber')}
                        </button>
                      </th>
                      <th className="py-2.5 px-2.5 text-left font-semibold">
                        <button
                          type="button"
                          onClick={() => toggleSort('customerSummary')}
                          className="inline-flex items-center gap-1 hover:text-slate-800"
                        >
                          Customer {renderSortIcon('customerSummary')}
                        </button>
                      </th>
                      <th className="py-2.5 px-2 text-center font-semibold">FG</th>
                      <th className="py-2.5 px-2.5 text-left font-semibold">Armada & Gate</th>
                      <th className="py-2.5 px-2.5 text-right font-semibold">
                        <button
                          type="button"
                          onClick={() => toggleSort('plannedTonnage')}
                          className="inline-flex items-center gap-1 hover:text-slate-800"
                        >
                          Tonase {renderSortIcon('plannedTonnage')}
                        </button>
                      </th>
                      <th className="py-2.5 px-2.5 text-right font-semibold">
                        <button
                          type="button"
                          onClick={() => toggleSort('actualLoadingMinutes')}
                          className="inline-flex items-center gap-1 hover:text-slate-800"
                        >
                          Durasi {renderSortIcon('actualLoadingMinutes')}
                        </button>
                      </th>
                      <th className="py-2.5 px-2.5 text-right font-semibold">
                        <button
                          type="button"
                          onClick={() => toggleSort('minutesPerTon')}
                          className="inline-flex items-center gap-1 hover:text-slate-800"
                        >
                          Mnt/Ton {renderSortIcon('minutesPerTon')}
                        </button>
                      </th>
                      <th className="py-2.5 px-2.5 text-center font-semibold">
                        <button
                          type="button"
                          onClick={() => toggleSort('loadingSlaStatus')}
                          className="inline-flex items-center gap-1 hover:text-slate-800"
                        >
                          Status {renderSortIcon('loadingSlaStatus')}
                        </button>
                      </th>
                      <th className="py-2.5 px-2.5 text-left font-semibold">Keterangan Delay</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {pagedRows.length === 0 ? (
                      <tr>
                        <td
                          colSpan={10}
                          className="py-10 text-center text-slate-400 text-xs"
                        >
                          Tidak ada shipment yang cocok dengan filter saat ini.
                        </td>
                      </tr>
                    ) : (
                      pagedRows.map((row: SmartSmsLoadingRow) => {
                        const sla = normalizeSlaStatus(row.loadingSlaStatus);
                        return (
                          <tr
                            key={row.id}
                            className="hover:bg-slate-50/80 transition-colors"
                          >
                            <td className="py-2.5 px-2.5 whitespace-nowrap text-slate-700 font-medium">
                              {formatDateShort(row.shipmentDate)}
                              {row.stage3LoadingStartedAt && (
                                <div className="text-[10px] text-slate-400">
                                  {formatDateTimeWib(row.stage3LoadingStartedAt)}
                                </div>
                              )}
                            </td>
                            <td className="py-2.5 px-2.5 whitespace-nowrap font-mono font-semibold text-slate-800">
                              {row.shipmentNumber}
                            </td>
                            <td
                              className="py-2.5 px-2.5 max-w-[220px] truncate text-slate-700 font-medium"
                              title={row.customerSummary}
                            >
                              {row.customerSummary}
                            </td>
                            <td className="py-2.5 px-2 text-center">
                              <span className="inline-flex px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 font-bold text-[10px]">
                                {row.fgType}
                              </span>
                            </td>
                            <td className="py-2.5 px-2.5 whitespace-nowrap">
                              <div className="font-semibold text-slate-700">
                                {row.currentDock?.dockCode || (
                                  <span className="text-slate-400 font-normal">Belum Assign</span>
                                )}
                              </div>
                              <div className="text-[10px] text-slate-500">
                                {row.vehicleType?.typeName || '-'}
                                {row.plateNumber ? ` • ${row.plateNumber}` : ''}
                              </div>
                            </td>
                            <td className="py-2.5 px-2.5 text-right tabular-nums font-semibold text-slate-800">
                              {formatTon(row.plannedTonnage)} T
                            </td>
                            <td className="py-2.5 px-2.5 text-right tabular-nums whitespace-nowrap">
                              <span className="font-semibold text-slate-800">
                                {formatMinutesReadable(row.actualLoadingMinutes)}
                              </span>
                              {row.targetLoadingMinutes !== null && (
                                <div className="text-[10px] text-slate-400">
                                  Tgt {formatMinutesReadable(row.targetLoadingMinutes)}
                                </div>
                              )}
                            </td>
                            <td className="py-2.5 px-2.5 text-right tabular-nums whitespace-nowrap">
                              {row.minutesPerTon !== null ? (
                                <span
                                  className={cn(
                                    'font-bold',
                                    row.isTargetAchieved === false
                                      ? 'text-rose-600'
                                      : 'text-emerald-700'
                                  )}
                                >
                                  {row.minutesPerTon.toFixed(1)}
                                </span>
                              ) : (
                                <span className="text-slate-300">-</span>
                              )}
                            </td>
                            <td className="py-2.5 px-2.5 text-center whitespace-nowrap">
                              <span
                                className={cn(
                                  'inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold border',
                                  sla === 'ONTIME'
                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                    : sla === 'DELAY'
                                    ? 'bg-rose-50 text-rose-700 border-rose-200'
                                    : 'bg-slate-100 text-slate-600 border-slate-200'
                                )}
                              >
                                {sla === 'ONTIME'
                                  ? 'ON-TIME'
                                  : sla === 'DELAY'
                                  ? 'DELAY'
                                  : 'PENDING'}
                              </span>
                            </td>
                            <td
                              className="py-2.5 px-2.5 max-w-[200px] truncate text-slate-600"
                              title={
                                [
                                  row.loadingDelayProblem?.problemName,
                                  row.loadingDelayNotes,
                                ]
                                  .filter(Boolean)
                                  .join(' — ') || '-'
                              }
                            >
                              {row.loadingDelayProblem?.problemName ? (
                                <span className="font-medium text-rose-700">
                                  {row.loadingDelayProblem.problemName}
                                </span>
                              ) : (
                                <span className="text-slate-300">-</span>
                              )}
                              {row.loadingDelayNotes && (
                                <div className="text-[10px] text-slate-400 truncate">
                                  {row.loadingDelayNotes}
                                </div>
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              {/* Pagination Footer */}
              {sortedRows.length > PAGE_SIZE && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-3 mt-3 border-t border-slate-100 text-xs text-slate-500">
                  <span>
                    Menampilkan {(page - 1) * PAGE_SIZE + 1}–
                    {Math.min(page * PAGE_SIZE, sortedRows.length)} dari{' '}
                    <strong className="text-slate-700">{formatQty(sortedRows.length)}</strong>{' '}
                    shipment
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={page <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                      Prev
                    </button>
                    <span className="px-2 font-semibold text-slate-700">
                      Hal {page} / {totalPages}
                    </span>
                    <button
                      type="button"
                      disabled={page >= totalPages}
                      onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                    >
                      Next
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </CustomizableCard>
          </div>
        </>
      )}

      {/* Connection & Sync Configuration Modal */}
      {showConfigModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 backdrop-blur-[2px] p-4"
          onClick={() => setShowConfigModal(false)}
        >
          <div
            className="w-full max-w-lg rounded-2xl bg-white border border-slate-200 shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
              <div className="flex items-center gap-2.5">
                <div
                  className={cn(
                    'w-9 h-9 rounded-xl flex items-center justify-center',
                    isVeloHub
                      ? 'bg-[#efeeff] text-[#6c63ff]'
                      : 'bg-emerald-50 text-[#006041]'
                  )}
                >
                  <KeyRound className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    Koneksi & Sinkronisasi Smart SMS
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    smart-sms.spindo.com/api/reports/loading
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowConfigModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs">
              {/* Current status pill */}
              <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200/80">
                <div>
                  <div className="font-semibold text-slate-700 flex items-center gap-1.5">
                    <span
                      className={cn(
                        'w-2 h-2 rounded-full',
                        syncMeta?.configured ? 'bg-emerald-500' : 'bg-amber-500'
                      )}
                    />
                    Status Sesi Smart SMS
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    {syncMeta?.configured
                      ? `Aktif (${
                          syncMeta.cookieSource === 'db'
                            ? 'Server DB'
                            : syncMeta.cookieSource === 'env'
                            ? 'Env Variable'
                            : 'Capture RAE Lokal'
                        })${syncMeta.accountName ? ` • ${syncMeta.accountName}` : ''}`
                      : 'Belum terhubung — login dengan akun Smart SMS atau tempel cookie sesi'}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {syncMeta?.configured && (
                    <button
                      type="button"
                      onClick={() =>
                        setCfgAuthMode((prev) => (prev === 'none' ? 'login' : 'none'))
                      }
                      className="px-2.5 py-1 rounded-lg text-[11px] font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-200"
                    >
                      {cfgAuthMode === 'none' ? 'Ganti Akun' : 'Tutup Form'}
                    </button>
                  )}
                  {syncMeta?.cookieSource === 'db' && (
                    <button
                      type="button"
                      disabled={cfgTesting}
                      onClick={handleClearCookie}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold text-rose-600 hover:bg-rose-50 border border-rose-200"
                      title="Hapus sesi tersimpan di server"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  )}
                </div>
              </div>

              {/* Plant ID */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Plant ID Smart SMS
                  </label>
                  <select
                    value={cfgPlantId}
                    onChange={(e) => setCfgPlantId(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-slate-800 focus:outline-none focus:border-emerald-500"
                  >
                    <option value="5">5 — Plant 1105 Karawang (SKF)</option>
                    <option value="1">1 — Plant 1101 Kalibutuh</option>
                    <option value="2">2 — Plant 1102 Rungkut</option>
                    <option value="3">3 — Plant 1103 Waru</option>
                    <option value="4">4 — Plant 1104 Beji</option>
                    <option value="6">6 — Plant 1106 Gedangan</option>
                    <option value="7">7 — Plant 1107 Driyorejo</option>
                  </select>
                </div>

                <div className="flex items-end">
                  <button
                    type="button"
                    disabled={cfgTesting || syncing}
                    onClick={handleTestConnection}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-slate-700 font-semibold hover:bg-slate-100 disabled:opacity-50"
                  >
                    {cfgTesting ? 'Menguji Koneksi…' : 'Test Koneksi (/api/auth/me)'}
                  </button>
                </div>
              </div>

              {/* Optional Auth Replacement Panel (hidden when already connected to prevent browser password autofill) */}
              {cfgAuthMode !== 'none' && (
                <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5 space-y-3">
                  <div className="flex items-center gap-1.5 border-b border-slate-200 pb-2">
                    <button
                      type="button"
                      onClick={() => {
                        setCfgAuthMode('login');
                        setCfgCookie('');
                      }}
                      className={cn(
                        'px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors',
                        cfgAuthMode === 'login'
                          ? isVeloHub
                            ? 'bg-[#6c63ff] text-white'
                            : 'bg-[#006041] text-white'
                          : 'text-slate-600 hover:bg-slate-200/70'
                      )}
                    >
                      Login Smart SMS
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setCfgAuthMode('cookie');
                        setCfgMfaChallenge(null);
                      }}
                      className={cn(
                        'px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors',
                        cfgAuthMode === 'cookie'
                          ? isVeloHub
                            ? 'bg-[#6c63ff] text-white'
                            : 'bg-[#006041] text-white'
                          : 'text-slate-600 hover:bg-slate-200/70'
                      )}
                    >
                      Tempel Cookie Manual
                    </button>
                  </div>

                  {cfgAuthMode === 'login' ? (
                    cfgMfaChallenge ? (
                      <div className="space-y-2.5">
                        <div className="text-[11px] text-slate-600">
                          Verifikasi MFA ({cfgMfaChallenge.mfaMethod}
                          {cfgMfaChallenge.maskedPhone ? ` • ${cfgMfaChallenge.maskedPhone}` : ''})
                        </div>
                        <div className="flex gap-2">
                          <input
                            type="text"
                            inputMode="numeric"
                            autoComplete="one-time-code"
                            value={cfgMfaCode}
                            onChange={(e) => setCfgMfaCode(e.target.value)}
                            placeholder="Masukkan 6 digit kode OTP / Authenticator"
                            className="flex-1 px-3 py-2 rounded-xl border border-slate-200 bg-white text-slate-800 font-mono text-xs"
                          />
                          <button
                            type="button"
                            disabled={cfgTesting}
                            onClick={handleVerifyMfa}
                            className={cn(
                              'px-3.5 py-2 rounded-xl text-xs font-semibold text-white',
                              isVeloHub ? 'bg-[#6c63ff]' : 'bg-[#006041]'
                            )}
                          >
                            Verifikasi
                          </button>
                        </div>
                        {cfgMfaChallenge.hasWhatsApp && (
                          <button
                            type="button"
                            disabled={cfgTesting}
                            onClick={handleResendWaOtp}
                            className="text-[11px] font-semibold text-emerald-700 hover:underline"
                          >
                            Kirim ulang OTP WhatsApp
                          </button>
                        )}
                      </div>
                    ) : (
                      <div className="space-y-2.5">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                              Username Smart SMS
                            </label>
                            <input
                              type="text"
                              name="smartsms_user_field"
                              autoComplete="off"
                              value={cfgUsername}
                              onChange={(e) => setCfgUsername(e.target.value)}
                              placeholder="Misal: KA220"
                              className="w-full px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-slate-800"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                              Password Smart SMS
                            </label>
                            <input
                              type="password"
                              name="smartsms_pass_field"
                              autoComplete="new-password"
                              value={cfgPassword}
                              onChange={(e) => setCfgPassword(e.target.value)}
                              placeholder="Password akun Smart SMS"
                              className="w-full px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-slate-800"
                            />
                          </div>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[10px] text-slate-400">
                            Password tidak pernah disimpan — hanya dipakai untuk menerbitkan sesi cookie.
                          </span>
                          <button
                            type="button"
                            disabled={cfgTesting}
                            onClick={handleSmartSmsLogin}
                            className={cn(
                              'shrink-0 px-3 py-1.5 rounded-lg text-[11px] font-semibold text-white disabled:opacity-50',
                              isVeloHub
                                ? 'bg-[#6c63ff] hover:bg-[#5a51e6]'
                                : 'bg-[#006041] hover:bg-[#004e34]'
                            )}
                          >
                            {cfgTesting ? 'Memproses…' : 'Login & Simpan Sesi'}
                          </button>
                        </div>
                      </div>
                    )
                  ) : (
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Cookie{' '}
                        <code className="px-1 py-0.5 rounded bg-white border border-slate-200 text-[11px]">
                          smart_sms_session
                        </code>
                      </label>
                      <textarea
                        rows={2}
                        name="smartsms_session_token_raw"
                        autoComplete="off"
                        spellCheck={false}
                        data-lpignore="true"
                        value={cfgCookie}
                        onChange={(e) => setCfgCookie(e.target.value)}
                        placeholder="Tempel token JWT smart_sms_session dari DevTools → Application → Cookies…"
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-emerald-500 font-mono text-[11px] resize-none"
                      />
                      <p className="text-[10px] text-slate-400 mt-1">
                        Disimpan di server secara aman (tidak pernah dikirim balik ke browser) dan otomatis diperbarui bila Smart SMS menerbitkan cookie baru.
                      </p>
                    </div>
                  )}
                </div>
              )}

              {/* Optional Date Range for Sync */}
              <div className="grid grid-cols-2 gap-3 pt-1">
                <div>
                  <label className="flex items-center gap-1 font-semibold text-slate-700 mb-1">
                    <Calendar className="w-3 h-3 text-slate-400" />
                    Sync Dari Tanggal (Opsional)
                  </label>
                  <input
                    type="date"
                    value={cfgDateFrom}
                    onChange={(e) => setCfgDateFrom(e.target.value)}
                    className="w-full px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-slate-800"
                  />
                </div>
                <div>
                  <label className="flex items-center gap-1 font-semibold text-slate-700 mb-1">
                    <Calendar className="w-3 h-3 text-slate-400" />
                    Sampai Tanggal (Opsional)
                  </label>
                  <input
                    type="date"
                    value={cfgDateTo}
                    onChange={(e) => setCfgDateTo(e.target.value)}
                    className="w-full px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-slate-800"
                  />
                </div>
              </div>

              {cfgMessage && (
                <div
                  className={cn(
                    'px-3 py-2 rounded-xl border text-[11px] font-medium',
                    cfgMessage.type === 'success'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-rose-50 border-rose-200 text-rose-800'
                  )}
                >
                  {cfgMessage.text}
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 px-5 py-3.5 bg-slate-50 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setShowConfigModal(false)}
                className="px-3.5 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-200/70"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={syncing || cfgTesting}
                onClick={() =>
                  handleSyncSmartSms({
                    plantId: cfgPlantId,
                    sessionCookie:
                      cfgAuthMode === 'cookie' ? cfgCookie.trim() || undefined : undefined,
                    dateFrom: cfgDateFrom || undefined,
                    dateTo: cfgDateTo || undefined,
                  })
                }
                className={cn(
                  'inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold text-white shadow-sm disabled:opacity-60',
                  isVeloHub
                    ? 'bg-[#6c63ff] hover:bg-[#5a51e6]'
                    : 'bg-[#006041] hover:bg-[#004e34]'
                )}
              >
                <RefreshCw className={cn('w-3.5 h-3.5', syncing && 'animate-spin')} />
                {syncing ? 'Menyinkronkan…' : 'Simpan & Sync Sekarang'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
