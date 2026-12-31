'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Chart as ChartJS, registerables } from 'chart.js';
import { Bar } from 'react-chartjs-2';
import {
  Timer,
  CheckCircle2,
  Clock,
  AlertTriangle,
  Package,
  RefreshCw,
  Settings,
  Settings2,
  Search,
  RotateCcw,
  ExternalLink,
  TrendingUp,
  BarChart3,
  Table2,
  Calendar,
  MapPin,
  X,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  KeyRound,
  Trash2,
} from 'lucide-react';
import type {
  RetrievalMetricMode,
  RetrievalSlaStatus,
  RetrievalTimeConfig,
  RetrievalTimeDataset,
  RetrievalTimeRecord,
  RetrievalTimeSyncMeta,
} from '@/types/retrievalTime';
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

type SlaFilter = 'ALL' | RetrievalSlaStatus;
type TrendGrain = 'daily' | 'monthly';
type SortKey =
  | 'tanggal'
  | 'materialName'
  | 'area'
  | 'uploadedAt'
  | 'confirmTs'
  | 'durationMin'
  | 'deltaMin';

interface RetrievalTimeViewProps {
  canSync?: boolean;
}

const DEFAULT_CONFIG: RetrievalTimeConfig = {
  targetHours: 14.5,
  plantId: '1105',
  metricMode: 'lt1',
  dateRangeDays: 0,
  autoSyncEnabled: true,
  autoSyncIntervalMinutes: 30,
};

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

function formatNum(val: number, decimals = 1): string {
  return val.toLocaleString('id-ID', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

function formatMonthLabel(ym: string): string {
  const [y, m] = ym.split('-');
  const idx = Number(m) - 1;
  if (!Number.isFinite(idx) || idx < 0 || idx > 11) return ym;
  return `${MONTH_NAMES_ID[idx]} ${y}`;
}

function formatDateShort(iso: string | null | undefined): string {
  if (!iso) return '-';
  const [y, m, d] = iso.slice(0, 10).split('-');
  const idx = Number(m) - 1;
  if (!d || !Number.isFinite(idx) || idx < 0 || idx > 11) return iso;
  return `${d} ${MONTH_NAMES_ID[idx]} ${y.slice(-2)}`;
}

function formatTimestampWib(iso: string | null | undefined): { date: string; time: string } | null {
  if (!iso) return null;
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return null;
  const dateFmt = new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: '2-digit',
    month: 'short',
    year: '2-digit',
  }).format(dt);
  const timeFmt = new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
    .format(dt)
    .replace('.', ':');
  return { date: dateFmt, time: timeFmt };
}

function formatDurationCompact(minutes: number): string {
  const hrs = Math.floor(minutes / 60);
  const mins = Math.round(minutes % 60);
  if (hrs <= 0) return `${mins}m`;
  if (mins === 0) return `${hrs}j`;
  return `${hrs}j ${mins}m`;
}

function percentile(sorted: number[], p: number): number | null {
  if (sorted.length === 0) return null;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

function getDurationMin(r: RetrievalTimeRecord, mode: RetrievalMetricMode): number | null {
  return mode === 'lt1' ? r.leadTimeUploadToActMin : r.leadTimeTotalMin;
}

function getConfirmTs(r: RetrievalTimeRecord, mode: RetrievalMetricMode): string | null {
  return mode === 'lt1' ? r.updatedAt : r.confirmedAt;
}

function getConfirmActor(r: RetrievalTimeRecord, mode: RetrievalMetricMode): string | null {
  return mode === 'lt1' ? r.updatedBy || r.pic : r.confirmedBy;
}

// Inline numeric labels for Area horizontal bars
const areaValueLabelsPlugin = {
  id: 'rtAreaValueLabels',
  afterDatasetsDraw(chart: any) {
    const meta = chart.getDatasetMeta(0);
    if (!meta || meta.hidden) return;
    const ctx = chart.ctx as CanvasRenderingContext2D;
    const values = (chart.data.datasets[0]?.data || []) as number[];
    ctx.save();
    ctx.font = '700 10px ui-sans-serif, system-ui, sans-serif';
    ctx.fillStyle = '#334155';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    meta.data.forEach((bar: any, idx: number) => {
      const val = values[idx];
      if (typeof val !== 'number' || !Number.isFinite(val)) return;
      ctx.fillText(`${formatNum(val, 1)} j`, bar.x + 6, bar.y);
    });
    ctx.restore();
  },
};

export const RetrievalTimeView: React.FC<RetrievalTimeViewProps> = ({ canSync = true }) => {
  const { isVeloHub } = useUITheme();

  const [dataset, setDataset] = useState<RetrievalTimeDataset | null>(null);
  const [config, setConfig] = useState<RetrievalTimeConfig>(DEFAULT_CONFIG);
  const [syncMeta, setSyncMeta] = useState<RetrievalTimeSyncMeta | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [statusBanner, setStatusBanner] = useState<{
    type: 'success' | 'warning' | 'error';
    message: string;
  } | null>(null);

  const autoSyncTriggeredRef = useRef(false);

  // Filters
  const [slaFilter, setSlaFilter] = useState<SlaFilter>('ALL');
  const [selectedMonth, setSelectedMonth] = useState<string>('ALL');
  const [selectedArea, setSelectedArea] = useState<string>('ALL');
  const [metricMode, setMetricMode] = useState<RetrievalMetricMode>('lt1');
  const [searchTerm, setSearchTerm] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);

  // Charts & table state
  const [trendGrain, setTrendGrain] = useState<TrendGrain>('daily');
  const [sortKey, setSortKey] = useState<SortKey>('tanggal');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 25;

  // Gear menu & modal
  const [showActionsMenu, setShowActionsMenu] = useState(false);
  const actionsMenuRef = useRef<HTMLDivElement>(null);
  const [showConfigModal, setShowConfigModal] = useState(false);

  // Modal fields
  const [cfgTargetHours, setCfgTargetHours] = useState('14.5');
  const [cfgPlantId, setCfgPlantId] = useState('1105');
  const [cfgMetricMode, setCfgMetricMode] = useState<RetrievalMetricMode>('lt1');
  const [cfgDateRangeDays, setCfgDateRangeDays] = useState('0');
  const [cfgAutoSync, setCfgAutoSync] = useState(true);
  const [cfgInterval, setCfgInterval] = useState('30');
  const [cfgApiKey, setCfgApiKey] = useState('');
  const [cfgShowKeyInput, setCfgShowKeyInput] = useState(false);
  const [cfgBusy, setCfgBusy] = useState(false);
  const [cfgMsg, setCfgMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    if (searchOpen) searchInputRef.current?.focus();
  }, [searchOpen]);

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

  const targetHours = config.targetHours > 0 ? config.targetHours : 14.5;
  const targetMinutes = targetHours * 60;
  const targetLabel = `${formatNum(targetHours, 1)}j`;

  const loadStored = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/retrieval-time', { cache: 'no-store' });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setStatusBanner({
          type: 'error',
          message: json.error || 'Gagal memuat data Retrieval Time.',
        });
        return;
      }
      if (json.data) setDataset(json.data);
      if (json.config) {
        setConfig(json.config);
        setMetricMode(json.config.metricMode === 'total' ? 'total' : 'lt1');
      }
      if (json.syncMeta) setSyncMeta(json.syncMeta);
    } catch {
      setStatusBanner({
        type: 'error',
        message: 'Tidak dapat menghubungi API Retrieval Time.',
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadStored();
  }, [loadStored]);

  const handleSync = useCallback(
    async (opts?: { silent?: boolean }) => {
      if (!canSync) return;
      setSyncing(true);
      if (!opts?.silent) setStatusBanner(null);
      try {
        const res = await fetch('/api/retrieval-time/sync', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'sync', plantId: config.plantId }),
        });
        const json = await res.json();
        if (!res.ok || !json.success) {
          setStatusBanner({
            type: json.code === 'MISSING_KEY' ? 'warning' : 'error',
            message: json.error || 'Sinkronisasi Smart PPIC gagal.',
          });
          return;
        }
        if (json.data) setDataset(json.data);
        if (json.config) setConfig(json.config);
        if (json.syncMeta) setSyncMeta(json.syncMeta);
        if (!opts?.silent) {
          setStatusBanner({
            type: 'success',
            message: json.message || 'Data Retrieval Time berhasil disinkronkan.',
          });
        }
      } catch {
        setStatusBanner({
          type: 'error',
          message: 'Koneksi gagal saat menyinkronkan ke Smart PPIC.',
        });
      } finally {
        setSyncing(false);
      }
    },
    [canSync, config.plantId]
  );

  // Auto-sync once on mount if missing or stale, then on interval
  useEffect(() => {
    if (loading || !canSync || !syncMeta?.configured || !config.autoSyncEnabled) return;
    if (autoSyncTriggeredRef.current) return;
    const intervalMs = Math.max(5, config.autoSyncIntervalMinutes) * 60_000;
    const lastMs = syncMeta.lastSyncedAt ? Date.parse(syncMeta.lastSyncedAt) : 0;
    const isStale = !dataset || !lastMs || Date.now() - lastMs >= intervalMs;
    if (isStale) {
      autoSyncTriggeredRef.current = true;
      handleSync({ silent: Boolean(dataset) });
    }
  }, [loading, canSync, syncMeta, config.autoSyncEnabled, config.autoSyncIntervalMinutes, dataset, handleSync]);

  useEffect(() => {
    if (!canSync || !syncMeta?.configured || !config.autoSyncEnabled) return;
    const intervalMs = Math.max(5, config.autoSyncIntervalMinutes) * 60_000;
    const timer = window.setInterval(() => {
      handleSync({ silent: true });
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [canSync, syncMeta?.configured, config.autoSyncEnabled, config.autoSyncIntervalMinutes, handleSync]);

  const openConfigModal = () => {
    setCfgTargetHours(String(config.targetHours));
    setCfgPlantId(config.plantId);
    setCfgMetricMode(config.metricMode);
    setCfgDateRangeDays(String(config.dateRangeDays));
    setCfgAutoSync(config.autoSyncEnabled);
    setCfgInterval(String(config.autoSyncIntervalMinutes));
    setCfgApiKey('');
    setCfgShowKeyInput(!syncMeta?.configured);
    setCfgMsg(null);
    setShowConfigModal(true);
  };

  const handleSaveConfig = async () => {
    setCfgBusy(true);
    setCfgMsg(null);
    const parsedTarget = Number(cfgTargetHours.replace(',', '.'));
    if (!Number.isFinite(parsedTarget) || parsedTarget <= 0) {
      setCfgMsg({ type: 'error', text: 'Target jam harus angka lebih dari 0 (contoh: 14.5).' });
      setCfgBusy(false);
      return;
    }
    try {
      const res = await fetch('/api/retrieval-time/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'save_config',
          config: {
            targetHours: parsedTarget,
            plantId: cfgPlantId.trim() || '1105',
            metricMode: cfgMetricMode,
            dateRangeDays: Math.max(0, Math.round(Number(cfgDateRangeDays) || 0)),
            autoSyncEnabled: cfgAutoSync,
            autoSyncIntervalMinutes: Math.max(5, Math.round(Number(cfgInterval) || 30)),
          },
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setCfgMsg({ type: 'error', text: json.error || 'Gagal menyimpan pengaturan.' });
        return;
      }
      if (json.config) {
        setConfig(json.config);
        setMetricMode(json.config.metricMode === 'total' ? 'total' : 'lt1');
      }
      if (json.syncMeta) setSyncMeta(json.syncMeta);
      setCfgMsg({ type: 'success', text: 'Pengaturan tersimpan.' });
      setTimeout(() => setShowConfigModal(false), 450);
    } catch {
      setCfgMsg({ type: 'error', text: 'Gagal menghubungi server API.' });
    } finally {
      setCfgBusy(false);
    }
  };

  const handleTestConnection = async () => {
    setCfgBusy(true);
    setCfgMsg(null);
    const manualKey = cfgShowKeyInput ? cfgApiKey.trim() : '';
    try {
      const res = await fetch('/api/retrieval-time/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'test_connection',
          apiKey: manualKey || undefined,
          saveKey: Boolean(manualKey),
          plantId: cfgPlantId.trim() || '1105',
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setCfgMsg({ type: 'error', text: json.error || 'Tes koneksi Smart PPIC gagal.' });
      } else {
        if (json.syncMeta) setSyncMeta(json.syncMeta);
        setCfgApiKey('');
        setCfgMsg({ type: 'success', text: json.message || 'Koneksi Smart PPIC aktif.' });
      }
    } catch {
      setCfgMsg({ type: 'error', text: 'Gagal menghubungi server API.' });
    } finally {
      setCfgBusy(false);
    }
  };

  const handleClearKey = async () => {
    setCfgBusy(true);
    setCfgMsg(null);
    try {
      const res = await fetch('/api/retrieval-time/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'clear_key' }),
      });
      const json = await res.json();
      if (json.syncMeta) setSyncMeta(json.syncMeta);
      setCfgMsg({
        type: json.success ? 'success' : 'error',
        text: json.message || json.error || 'Selesai.',
      });
    } catch {
      setCfgMsg({ type: 'error', text: 'Gagal menghapus key tersimpan.' });
    } finally {
      setCfgBusy(false);
    }
  };

  // Enrich records with active metric duration, delta vs target, and SLA status
  const enrichedRows = useMemo(() => {
    const raw = dataset?.records || [];
    return raw.map((r) => {
      const durationMin = getDurationMin(r, metricMode);
      const slaStatus: RetrievalSlaStatus =
        durationMin === null
          ? 'PENDING'
          : durationMin <= targetMinutes
          ? 'ON_TARGET'
          : 'OVER_TARGET';
      const deltaMin = durationMin !== null ? durationMin - targetMinutes : null;
      return {
        ...r,
        durationMin,
        deltaMin,
        slaStatus,
        confirmTs: getConfirmTs(r, metricMode),
        confirmActor: getConfirmActor(r, metricMode),
      };
    });
  }, [dataset?.records, metricMode, targetMinutes]);

  const availableMonths = useMemo(() => {
    const set = new Set<string>();
    for (const r of enrichedRows) {
      if (r.tanggal && r.tanggal.length >= 7) set.add(r.tanggal.slice(0, 7));
    }
    return Array.from(set).sort().reverse();
  }, [enrichedRows]);

  const availableAreas = useMemo(() => {
    const set = new Set<string>();
    for (const r of enrichedRows) {
      set.add(r.area || 'Tanpa Area');
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'id', { numeric: true }));
  }, [enrichedRows]);

  const filteredRows = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return enrichedRows.filter((r) => {
      if (slaFilter !== 'ALL' && r.slaStatus !== slaFilter) return false;
      if (selectedMonth !== 'ALL' && !r.tanggal.startsWith(selectedMonth)) return false;
      if (selectedArea !== 'ALL' && r.area !== selectedArea) return false;
      if (q) {
        const hay = `${r.kodeMaterial} ${r.materialName} ${r.customer} ${
          r.customerShortName || ''
        } ${r.area} ${r.uploadedBy || ''} ${r.confirmActor || ''} ${r.p3Nos.join(' ')} ${r.soNumbers.join(
          ' '
        )}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [enrichedRows, slaFilter, selectedMonth, selectedArea, searchTerm]);

  // Rows filtered by everything except selectedArea (for Area comparison chart click-through)
  const areaBaseRows = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return enrichedRows.filter((r) => {
      if (slaFilter !== 'ALL' && r.slaStatus !== slaFilter) return false;
      if (selectedMonth !== 'ALL' && !r.tanggal.startsWith(selectedMonth)) return false;
      if (q) {
        const hay = `${r.kodeMaterial} ${r.materialName} ${r.customer} ${
          r.customerShortName || ''
        } ${r.area} ${r.uploadedBy || ''} ${r.confirmActor || ''} ${r.p3Nos.join(' ')} ${r.soNumbers.join(
          ' '
        )}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [enrichedRows, slaFilter, selectedMonth, searchTerm]);

  const isFiltered =
    slaFilter !== 'ALL' ||
    selectedMonth !== 'ALL' ||
    selectedArea !== 'ALL' ||
    searchTerm.trim() !== '';

  const resetFilters = () => {
    setSlaFilter('ALL');
    setSelectedMonth('ALL');
    setSelectedArea('ALL');
    setSearchTerm('');
  };

  useEffect(() => {
    setPage(1);
  }, [slaFilter, selectedMonth, selectedArea, metricMode, searchTerm]);

  // KPI metrics
  const kpis = useMemo(() => {
    const total = filteredRows.length;
    let onTarget = 0;
    let overTarget = 0;
    let pending = 0;
    const durations: number[] = [];

    for (const r of filteredRows) {
      if (r.slaStatus === 'ON_TARGET') onTarget++;
      else if (r.slaStatus === 'OVER_TARGET') overTarget++;
      else pending++;
      if (r.durationMin !== null) durations.push(r.durationMin);
    }

    durations.sort((a, b) => a - b);
    const evaluated = onTarget + overTarget;
    const slaPct = evaluated > 0 ? Math.round((onTarget / evaluated) * 100) : null;
    const avgMin =
      durations.length > 0 ? durations.reduce((s, v) => s + v, 0) / durations.length : null;
    const medianMin = percentile(durations, 50);
    const p90Min = percentile(durations, 90);
    const deltaAvgHours = avgMin !== null ? (avgMin - targetMinutes) / 60 : null;

    // Slowest area among evaluated over-target items
    const areaOverCounts = new Map<string, number>();
    for (const r of filteredRows) {
      if (r.slaStatus === 'OVER_TARGET') {
        areaOverCounts.set(r.area, (areaOverCounts.get(r.area) || 0) + 1);
      }
    }
    let worstArea: { name: string; count: number } | null = null;
    for (const [name, count] of areaOverCounts.entries()) {
      if (!worstArea || count > worstArea.count) worstArea = { name, count };
    }

    return {
      total,
      evaluated,
      onTarget,
      overTarget,
      pending,
      slaPct,
      overPct: evaluated > 0 ? (overTarget / evaluated) * 100 : null,
      avgHours: avgMin !== null ? avgMin / 60 : null,
      medianHours: medianMin !== null ? medianMin / 60 : null,
      p90Hours: p90Min !== null ? p90Min / 60 : null,
      deltaAvgHours,
      worstArea,
    };
  }, [filteredRows, targetMinutes]);

  // Trend series (daily / monthly)
  const trendSeries = useMemo(() => {
    const map = new Map<string, { onTarget: number; overTarget: number; sumMin: number; count: number }>();
    for (const r of filteredRows) {
      const bucket = trendGrain === 'monthly' ? r.tanggal.slice(0, 7) : r.tanggal;
      if (!bucket) continue;
      const cur = map.get(bucket) || { onTarget: 0, overTarget: 0, sumMin: 0, count: 0 };
      if (r.slaStatus === 'ON_TARGET') cur.onTarget++;
      else if (r.slaStatus === 'OVER_TARGET') cur.overTarget++;
      if (r.durationMin !== null) {
        cur.sumMin += r.durationMin;
        cur.count++;
      }
      map.set(bucket, cur);
    }

    return Array.from(map.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, v]) => ({
        key,
        label: trendGrain === 'monthly' ? formatMonthLabel(key) : formatDateShort(key).slice(0, 6),
        onTarget: v.onTarget,
        overTarget: v.overTarget,
        avgHours: v.count > 0 ? Number((v.sumMin / v.count / 60).toFixed(2)) : null,
      }));
  }, [filteredRows, trendGrain]);

  // Area comparison (average hours vs target)
  const areaStats = useMemo(() => {
    const map = new Map<
      string,
      { count: number; evaluated: number; onTarget: number; overTarget: number; sumMin: number }
    >();
    for (const r of areaBaseRows) {
      const key = r.area || 'Tanpa Area';
      const cur = map.get(key) || { count: 0, evaluated: 0, onTarget: 0, overTarget: 0, sumMin: 0 };
      cur.count++;
      if (r.slaStatus === 'ON_TARGET') cur.onTarget++;
      else if (r.slaStatus === 'OVER_TARGET') cur.overTarget++;
      if (r.durationMin !== null) {
        cur.evaluated++;
        cur.sumMin += r.durationMin;
      }
      map.set(key, cur);
    }
    return Array.from(map.entries())
      .map(([area, s]) => ({
        area,
        count: s.count,
        evaluated: s.evaluated,
        onTarget: s.onTarget,
        overTarget: s.overTarget,
        avgHours: s.evaluated > 0 ? Number((s.sumMin / s.evaluated / 60).toFixed(2)) : 0,
      }))
      .filter((x) => x.evaluated > 0)
      .sort((a, b) => b.avgHours - a.avgHours);
  }, [areaBaseRows]);

  // Sorted & paginated table rows
  const sortedRows = useMemo(() => {
    const arr = [...filteredRows];
    arr.sort((a, b) => {
      let cmp = 0;
      switch (sortKey) {
        case 'tanggal':
          cmp = (a.tanggal || '').localeCompare(b.tanggal || '');
          break;
        case 'materialName':
          cmp = (a.materialName || '').localeCompare(b.materialName || '');
          break;
        case 'area':
          cmp = (a.area || '').localeCompare(b.area || '', 'id', { numeric: true });
          break;
        case 'uploadedAt':
          cmp = (a.uploadedAt ? Date.parse(a.uploadedAt) : -1) - (b.uploadedAt ? Date.parse(b.uploadedAt) : -1);
          break;
        case 'confirmTs':
          cmp = (a.confirmTs ? Date.parse(a.confirmTs) : -1) - (b.confirmTs ? Date.parse(b.confirmTs) : -1);
          break;
        case 'durationMin':
          cmp = (a.durationMin ?? -1) - (b.durationMin ?? -1);
          break;
        case 'deltaMin':
          cmp = (a.deltaMin ?? -999999) - (b.deltaMin ?? -999999);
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

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortKey(key);
      setSortDir(key === 'durationMin' || key === 'deltaMin' || key === 'tanggal' ? 'desc' : 'asc');
    }
  };

  const renderSortIcon = (key: SortKey) => {
    if (sortKey !== key) return <ArrowUpDown className="size-3 opacity-35" />;
    return sortDir === 'asc' ? (
      <ArrowUp className="size-3 text-zinc-900" />
    ) : (
      <ArrowDown className="size-3 text-zinc-900" />
    );
  };

  // Header Excel export (lazy xlsx)
  const handleExportExcel = useCallback(async () => {
    const XLSX = await import('xlsx');
    const detailRows = sortedRows.map((r) => {
      const up = formatTimestampWib(r.uploadedAt);
      const cf = formatTimestampWib(r.confirmTs);
      return {
        'Tanggal P3': r.tanggal,
        'Kode Material': r.kodeMaterial,
        'Nama Material': r.materialName,
        Customer: r.customerShortName || r.customer,
        Area: r.area,
        'No P3': r.p3Nos.join(', '),
        'No SO': r.soNumbers.join(', '),
        'Qty P3 (PCS)': r.p3Pcs ?? '',
        'Actual FG (PCS)': r.actFg ?? '',
        'Status Qty': r.qtyStatus,
        'Upload PPIC (WIB)': up ? `${up.date} ${up.time}` : '-',
        'Uploader PPIC': r.uploadedBy || '-',
        [metricMode === 'lt1' ? 'Konfirmasi WH / PIC Update (WIB)' : 'Verifikasi Akhir (WIB)']: cf
          ? `${cf.date} ${cf.time}`
          : '-',
        [metricMode === 'lt1' ? 'PIC WH' : 'Verifikasi Oleh']: r.confirmActor || '-',
        'Durasi (Jam)': r.durationMin !== null ? Number((r.durationMin / 60).toFixed(2)) : '',
        'Target (Jam)': targetHours,
        'Selisih Target (Jam)': r.deltaMin !== null ? Number((r.deltaMin / 60).toFixed(2)) : '',
        'Status SLA':
          r.slaStatus === 'ON_TARGET'
            ? 'On Target'
            : r.slaStatus === 'OVER_TARGET'
            ? 'Over Target'
            : 'Pending',
        Problem: r.problem || '',
        Remark: r.confirmRemark || '',
      };
    });

    const areaRows = areaStats.map((a) => ({
      Area: a.area,
      'Total Item': a.count,
      Terevaluasi: a.evaluated,
      [`On Target (≤${targetHours}j)`]: a.onTarget,
      [`Over Target (>${targetHours}j)`]: a.overTarget,
      'SLA (%)': a.evaluated > 0 ? Number(((a.onTarget / a.evaluated) * 100).toFixed(1)) : '',
      'Rata-rata (Jam)': a.avgHours,
      'Target (Jam)': targetHours,
      'Selisih Target (Jam)': Number((a.avgHours - targetHours).toFixed(2)),
    }));

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(detailRows), 'Detail Retrieval Time');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(areaRows), 'Ringkasan per Area');
    XLSX.writeFile(wb, `Retrieval_Time_P3_${new Date().toISOString().slice(0, 10)}.xlsx`);
  }, [sortedRows, areaStats, metricMode, targetHours]);

  const headerExportConfig = useMemo(
    () =>
      dataset && sortedRows.length > 0
        ? { label: 'Export Excel', onExport: handleExportExcel }
        : null,
    [dataset, sortedRows.length, handleExportExcel]
  );
  useRegisterHeaderExport(headerExportConfig);

  // Palette matching UI 1 (Fore) & UI 2 (VeloHub)
  const palette = useMemo(
    () =>
      isVeloHub
        ? { ok: '#10b981', over: '#f43f5e', avg: '#5b52f6', target: '#f59e0b' }
        : { ok: '#006041', over: '#dc2626', avg: '#0f766e', target: '#d97706' },
    [isVeloHub]
  );

  const trendChartData = useMemo(
    () => ({
      labels: trendSeries.map((d) => d.label),
      datasets: [
        {
          type: 'bar' as const,
          label: `On Target (≤${targetLabel})`,
          data: trendSeries.map((d) => d.onTarget),
          backgroundColor: palette.ok,
          borderRadius: 5,
          stack: 'items',
          yAxisID: 'y',
          order: 2,
        },
        {
          type: 'bar' as const,
          label: `Over Target (>${targetLabel})`,
          data: trendSeries.map((d) => d.overTarget),
          backgroundColor: palette.over,
          borderRadius: 5,
          stack: 'items',
          yAxisID: 'y',
          order: 2,
        },
        {
          type: 'line' as const,
          label: 'Rata-rata (Jam)',
          data: trendSeries.map((d) => d.avgHours),
          borderColor: palette.avg,
          backgroundColor: palette.avg,
          borderWidth: 2,
          pointRadius: 3,
          pointBackgroundColor: '#ffffff',
          pointBorderWidth: 2,
          tension: 0.35,
          spanGaps: true,
          yAxisID: 'yHours',
          order: 1,
        },
        {
          type: 'line' as const,
          label: `Target (${targetLabel})`,
          data: trendSeries.map(() => targetHours),
          borderColor: palette.target,
          borderWidth: 1.5,
          borderDash: [5, 4],
          pointRadius: 0,
          pointHoverRadius: 0,
          fill: false,
          yAxisID: 'yHours',
          order: 0,
        },
      ],
    }),
    [trendSeries, palette, targetHours, targetLabel]
  );

  const areaChartData = useMemo(() => {
    const top = areaStats.slice(0, 12);
    return {
      labels: top.map((a) => a.area),
      datasets: [
        {
          label: 'Rata-rata (Jam)',
          data: top.map((a) => a.avgHours),
          backgroundColor: top.map((a) => {
            const over = a.avgHours > targetHours;
            if (selectedArea !== 'ALL' && a.area !== selectedArea) {
              return over ? 'rgba(244,63,94,0.22)' : 'rgba(16,185,129,0.22)';
            }
            return over ? palette.over : palette.ok;
          }),
          borderRadius: 6,
          barThickness: 16,
        },
      ],
    };
  }, [areaStats, selectedArea, targetHours, palette]);

  // KPI Card shared minimalist white style (matches approved OTD cards)
  const kpiCardCls = cn(
    'rounded-2xl bg-white border p-5 flex flex-col justify-between gap-3 transition-shadow',
    isVeloHub
      ? 'border-zinc-200/80 shadow-[0_6px_22px_-12px_rgba(30,41,59,0.12)]'
      : 'border-[#e6e2db] shadow-[0_4px_18px_-12px_rgba(26,64,52,0.16)]'
  );
  const kpiIconCls = cn('size-[18px] shrink-0', isVeloHub ? 'text-zinc-700' : 'text-[#1a332b]/75');

  const ringR = 24;
  const ringCirc = 2 * Math.PI * ringR;
  const ringPct = kpis.slaPct ?? 0;
  const ringOffset = ringCirc * (1 - Math.min(100, ringPct) / 100);
  const ringColor = ringPct >= 85 ? palette.ok : ringPct >= 70 ? '#f59e0b' : palette.over;

  const evalSafe = Math.max(1, kpis.total);

  return (
    <div className="space-y-6">
      {/* Header Banner + Balanced 1-Row Filter Bar */}
      <MenuBanner
        title="Retrieval Time"
        watermark="P3 SLA"
        icon={Timer}
        filterLabel="Filter"
        filterBar={
          <>
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <div className={SURFACE_SEGMENT_WRAP}>
                {(
                  [
                    ['ALL', 'Semua'],
                    ['ON_TARGET', `≤${targetLabel}`],
                    ['OVER_TARGET', `>${targetLabel}`],
                    ['PENDING', 'Pending'],
                  ] as [SlaFilter, string][]
                ).map(([val, lbl]) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => setSlaFilter(val)}
                    className={SURFACE_SEGMENT_BTN(slaFilter === val)}
                  >
                    {lbl}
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
                  ...availableMonths.map((ym) => ({ value: ym, label: formatMonthLabel(ym) })),
                ]}
              />

              <BannerSelect
                value={selectedArea}
                onChange={setSelectedArea}
                icon={MapPin}
                variant="surface"
                options={[
                  { value: 'ALL', label: `Area (${availableAreas.length})` },
                  ...availableAreas.map((a) => ({ value: a, label: a })),
                ]}
              />

              <BannerSelect
                value={metricMode}
                onChange={(v) => setMetricMode(v as RetrievalMetricMode)}
                icon={Clock}
                variant="surface"
                options={[
                  { value: 'lt1', label: 'Konf WH (LT1)' },
                  { value: 'total', label: 'Verif Akhir (TOT)' },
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
                    placeholder="Cari material / area / P3…"
                    aria-label="Cari material, customer, area, atau nomor P3"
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
                  aria-label="Cari material, customer, atau area"
                  title="Cari material / customer / area / P3"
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
                            openConfigModal();
                          }}
                          className={cn(
                            'w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-semibold text-left transition-colors cursor-pointer',
                            isVeloHub
                              ? 'hover:bg-[#eef0ff] hover:text-[#5B52F6]'
                              : 'hover:bg-[#e7f0ee]/80 hover:text-[#006041]'
                          )}
                        >
                          <Settings2 className="size-3.5 shrink-0 opacity-80" />
                          <span>Target & Koneksi PPIC</span>
                        </button>
                        <div className="my-1 h-px bg-zinc-100" />
                      </>
                    )}
                    <a
                      href={syncMeta?.sourceUrl || 'https://smart-ppic.spindo.my.id/#/p3-confirmation'}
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
                      <span>Buka Smart PPIC</span>
                    </a>
                  </div>
                )}
              </div>

              {canSync && (
                <button
                  type="button"
                  disabled={syncing}
                  onClick={() => handleSync()}
                  aria-label={syncing ? 'Menyinkronkan Smart PPIC' : 'Sync Smart PPIC'}
                  title={syncing ? 'Menyinkronkan…' : 'Sync Smart PPIC'}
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
          <span>{statusBanner.message}</span>
          <button
            type="button"
            onClick={() => setStatusBanner(null)}
            className="text-current opacity-60 hover:opacity-100 cursor-pointer"
            aria-label="Tutup notifikasi"
          >
            <X className="size-3.5" />
          </button>
        </div>
      )}

      {/* Loading / Empty State */}
      {loading ? (
        <div className="rounded-2xl border border-zinc-200/80 bg-white p-12 text-center text-sm text-zinc-500">
          Memuat data Retrieval Time…
        </div>
      ) : !dataset ? (
        <div className="rounded-2xl border border-dashed border-zinc-300 bg-white p-12 flex flex-col items-center gap-3 text-center">
          <Timer className="size-8 text-zinc-400" />
          <div className="text-sm font-semibold text-zinc-800">
            Belum ada data sinkronisasi Smart PPIC
          </div>
          <p className="text-xs text-zinc-500 max-w-md">
            Klik tombol sync untuk menarik data P3 Confirmation (Tgl/Jam Upload PPIC vs Konfirmasi
            WH vs Area) dengan target <strong>{formatNum(targetHours, 1)} jam</strong> per item.
          </p>
          {canSync && (
            <button
              type="button"
              disabled={syncing}
              onClick={() => handleSync()}
              className={cn(
                'mt-1 inline-flex items-center gap-2 px-4 py-2 rounded-full text-xs font-bold text-white cursor-pointer disabled:opacity-50',
                isVeloHub ? 'bg-[#5b52f6] hover:bg-[#4e46e5]' : 'bg-[#006041] hover:bg-[#1a4034]'
              )}
            >
              <RefreshCw className={cn('size-3.5', syncing && 'animate-spin')} />
              <span>{syncing ? 'Menyinkronkan…' : 'Sync Smart PPIC Sekarang'}</span>
            </button>
          )}
        </div>
      ) : (
        <>
          {/* Row 1: 4 Minimalist KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            {/* Card 1: SLA Retrieval Rate */}
            <div className={kpiCardCls}>
              <div className="flex items-start justify-between gap-2">
                <span className="text-xs font-semibold text-zinc-500">SLA Retrieval Rate</span>
                <CheckCircle2 className={kpiIconCls} strokeWidth={1.75} />
              </div>
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="text-[28px] leading-none font-extrabold tracking-tight text-zinc-900 font-tabular">
                    {kpis.slaPct !== null ? `${kpis.slaPct}%` : '-'}
                  </div>
                  <div className="text-xs text-zinc-500 font-tabular mt-1.5">
                    {formatQty(kpis.onTarget)} / {formatQty(kpis.evaluated)} item
                  </div>
                </div>
                <svg width="56" height="56" viewBox="0 0 56 56" className="shrink-0">
                  <circle cx="28" cy="28" r={ringR} fill="none" stroke="#f1f5f9" strokeWidth="5.5" />
                  <circle
                    cx="28"
                    cy="28"
                    r={ringR}
                    fill="none"
                    stroke={ringColor}
                    strokeWidth="5.5"
                    strokeLinecap="round"
                    strokeDasharray={ringCirc}
                    strokeDashoffset={ringOffset}
                    transform="rotate(-90 28 28)"
                  />
                  <text
                    x="28"
                    y="32"
                    textAnchor="middle"
                    fontSize="11"
                    fontWeight="700"
                    fill="#0f172a"
                  >
                    {kpis.slaPct !== null ? `${kpis.slaPct}%` : '-'}
                  </text>
                </svg>
              </div>
              <div className="flex items-center justify-between gap-2 pt-2.5 border-t border-zinc-100 text-[11px]">
                <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 font-semibold font-tabular">
                  {formatQty(kpis.pending)} Pending
                </span>
                <span className="text-zinc-500 font-medium">Target ≤ {targetLabel}</span>
              </div>
            </div>

            {/* Card 2: Rata-rata Durasi */}
            <div className={kpiCardCls}>
              <div className="flex items-start justify-between gap-2">
                <span className="text-xs font-semibold text-zinc-500">
                  Rata-rata ({metricMode === 'lt1' ? 'LT1 · Konf WH' : 'TOT · Verif Akhir'})
                </span>
                <Clock className={kpiIconCls} strokeWidth={1.75} />
              </div>
              <div>
                <div className="text-[28px] leading-none font-extrabold tracking-tight text-zinc-900 font-tabular">
                  {kpis.avgHours !== null ? `${formatNum(kpis.avgHours, 1)} j` : '-'}
                </div>
                <div className="text-xs text-zinc-500 font-tabular mt-1.5">
                  Target {formatNum(targetHours, 1)} jam · Median{' '}
                  {kpis.medianHours !== null ? `${formatNum(kpis.medianHours, 1)} j` : '-'}
                </div>
              </div>
              <div className="flex items-center justify-between gap-2 pt-2.5 border-t border-zinc-100 text-[11px]">
                {kpis.deltaAvgHours !== null ? (
                  <span
                    className={cn(
                      'px-2 py-0.5 rounded-full font-semibold font-tabular',
                      kpis.deltaAvgHours <= 0
                        ? 'bg-emerald-50 text-emerald-700'
                        : 'bg-rose-50 text-rose-700'
                    )}
                  >
                    {kpis.deltaAvgHours <= 0
                      ? `↓ ${formatNum(Math.abs(kpis.deltaAvgHours), 1)}j lebih cepat`
                      : `↑ +${formatNum(kpis.deltaAvgHours, 1)}j lewat target`}
                  </span>
                ) : (
                  <span className="text-zinc-400">Belum ada durasi</span>
                )}
                <span className="text-zinc-500 font-tabular">
                  P90 {kpis.p90Hours !== null ? `${formatNum(kpis.p90Hours, 1)}j` : '-'}
                </span>
              </div>
            </div>

            {/* Card 3: Total Item P3 */}
            <div className={kpiCardCls}>
              <div className="flex items-start justify-between gap-2">
                <span className="text-xs font-semibold text-zinc-500">Total Item P3</span>
                <Package className={kpiIconCls} strokeWidth={1.75} />
              </div>
              <div>
                <div className="text-[28px] leading-none font-extrabold tracking-tight text-zinc-900 font-tabular">
                  {formatQty(kpis.total)}
                </div>
                <div className="text-xs text-zinc-500 font-tabular mt-1.5">
                  {formatQty(kpis.evaluated)} terevaluasi · {availableAreas.length} area
                </div>
              </div>
              <div className="pt-2.5 border-t border-zinc-100 space-y-1.5">
                <div className="flex h-1.5 w-full rounded-full overflow-hidden bg-zinc-100">
                  <div
                    style={{
                      width: `${(kpis.onTarget / evalSafe) * 100}%`,
                      backgroundColor: palette.ok,
                    }}
                  />
                  <div
                    style={{
                      width: `${(kpis.overTarget / evalSafe) * 100}%`,
                      backgroundColor: palette.over,
                    }}
                  />
                  <div
                    style={{ width: `${(kpis.pending / evalSafe) * 100}%` }}
                    className="bg-amber-400"
                  />
                </div>
                <div className="flex items-center justify-between text-[10px] text-zinc-500 font-tabular">
                  <span>On {formatQty(kpis.onTarget)}</span>
                  <span>Over {formatQty(kpis.overTarget)}</span>
                  <span>Pend {formatQty(kpis.pending)}</span>
                </div>
              </div>
            </div>

            {/* Card 4: Over Target (>14.5j) */}
            <div className={kpiCardCls}>
              <div className="flex items-start justify-between gap-2">
                <span className="text-xs font-semibold text-zinc-500">
                  Over Target (&gt;{targetLabel})
                </span>
                <AlertTriangle className={kpiIconCls} strokeWidth={1.75} />
              </div>
              <div>
                <div className="text-[28px] leading-none font-extrabold tracking-tight text-zinc-900 font-tabular">
                  {formatQty(kpis.overTarget)}
                </div>
                <div className="text-xs text-zinc-500 font-tabular mt-1.5">
                  {kpis.overPct !== null ? `${formatNum(kpis.overPct, 1)}% dari terevaluasi` : '-'}
                </div>
              </div>
              <div className="pt-2.5 border-t border-zinc-100">
                {kpis.worstArea ? (
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedArea((prev) =>
                        prev === kpis.worstArea!.name ? 'ALL' : kpis.worstArea!.name
                      )
                    }
                    className="w-full inline-flex items-center justify-between gap-1.5 px-2.5 py-1 rounded-full bg-rose-50 hover:bg-rose-100 text-rose-700 text-[11px] font-semibold transition-colors cursor-pointer"
                  >
                    <span className="truncate">
                      Top: {kpis.worstArea.name} ({kpis.worstArea.count})
                    </span>
                    <ArrowRight className="size-3 shrink-0" />
                  </button>
                ) : (
                  <span className="inline-flex px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 text-[11px] font-semibold">
                    Semua sesuai target
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Row 2: Tren Retrieval Time & Perbandingan Area */}
          <div className="grid grid-cols-12 gap-4">
            <CustomizableCard
              id="rt-trend"
              title="Tren Retrieval Time vs Target"
              subtitle={`Jumlah item on/over target & rata-rata jam (target ${formatNum(targetHours, 1)} jam)`}
              icon={TrendingUp}
              width="col-span-8"
              badge={
                <div className={SURFACE_SEGMENT_WRAP}>
                  {(
                    [
                      ['daily', 'Hari'],
                      ['monthly', 'Bulan'],
                    ] as [TrendGrain, string][]
                  ).map(([val, lbl]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setTrendGrain(val)}
                      className={SURFACE_SEGMENT_BTN(trendGrain === val)}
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
                        labels: { boxWidth: 10, boxHeight: 10, font: { size: 11 } },
                      },
                      tooltip: tooltipStyle,
                    },
                    scales: {
                      x: {
                        stacked: true,
                        grid: { display: false },
                        ticks: { font: { size: 10 }, maxRotation: 0, autoSkip: true },
                      },
                      y: {
                        stacked: true,
                        beginAtZero: true,
                        title: { display: true, text: 'Item', font: { size: 10 } },
                        grid: { color: 'rgba(148,163,184,0.14)' },
                        ticks: { font: { size: 10 }, precision: 0 },
                      },
                      yHours: {
                        position: 'right',
                        beginAtZero: true,
                        title: { display: true, text: 'Jam', font: { size: 10 } },
                        grid: { display: false },
                        ticks: { font: { size: 10 }, callback: (v) => `${v}j` },
                      },
                    },
                  }}
                />
              </div>
            </CustomizableCard>

            <CustomizableCard
              id="rt-area"
              title="Rata-rata per Area"
              subtitle={`Merah > ${formatNum(targetHours, 1)} jam • klik batang untuk filter`}
              icon={BarChart3}
              width="col-span-4"
            >
              <div className="h-64">
                {areaStats.length === 0 ? (
                  <div className="h-full flex items-center justify-center text-xs text-zinc-400">
                    Belum ada area dengan durasi terevaluasi
                  </div>
                ) : (
                  <Bar
                    data={areaChartData}
                    plugins={[areaValueLabelsPlugin]}
                    options={{
                      indexAxis: 'y',
                      responsive: true,
                      maintainAspectRatio: false,
                      layout: { padding: { right: 44 } },
                      onClick: (_evt, elements) => {
                        if (!elements.length) return;
                        const clicked = areaStats[elements[0].index]?.area;
                        if (clicked) {
                          setSelectedArea((prev) => (prev === clicked ? 'ALL' : clicked));
                        }
                      },
                      plugins: {
                        legend: { display: false },
                        tooltip: tooltipStyle,
                      },
                      scales: {
                        x: {
                          beginAtZero: true,
                          grace: '15%',
                          grid: { color: 'rgba(148,163,184,0.14)' },
                          ticks: { font: { size: 10 }, callback: (v) => `${v}j` },
                        },
                        y: {
                          grid: { display: false },
                          ticks: { font: { size: 10 } },
                        },
                      },
                    }}
                  />
                )}
              </div>
            </CustomizableCard>
          </div>

          {/* Row 3: Detail Table — Upload PPIC vs Konfirmasi WH vs Area */}
          <div className="grid grid-cols-12 gap-4">
            <CustomizableCard
              id="rt-detail-table"
              title={
                metricMode === 'lt1'
                  ? 'Detail Retrieval Time (Upload PPIC vs PIC & Update WH)'
                  : 'Detail Retrieval Time (Upload PPIC vs Verifikasi Akhir)'
              }
              subtitle={`${formatQty(sortedRows.length)} item • Target ${formatNum(
                targetHours,
                1
              )} jam per item • Waktu dalam WIB`}
              icon={Table2}
              width="col-span-12"
            >
              <div className="overflow-x-auto">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-zinc-200 bg-zinc-50/70 text-[11px] font-semibold text-zinc-600">
                      <th className="py-2.5 px-2.5 text-left whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => toggleSort('tanggal')}
                          className="inline-flex items-center gap-1 cursor-pointer hover:text-zinc-900"
                        >
                          Tgl P3 {renderSortIcon('tanggal')}
                        </button>
                      </th>
                      <th className="py-2.5 px-2.5 text-left">
                        <button
                          type="button"
                          onClick={() => toggleSort('materialName')}
                          className="inline-flex items-center gap-1 cursor-pointer hover:text-zinc-900"
                        >
                          Material & Customer {renderSortIcon('materialName')}
                        </button>
                      </th>
                      <th className="py-2.5 px-2.5 text-left whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => toggleSort('area')}
                          className="inline-flex items-center gap-1 cursor-pointer hover:text-zinc-900"
                        >
                          Area {renderSortIcon('area')}
                        </button>
                      </th>
                      <th className="py-2.5 px-2.5 text-left whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => toggleSort('uploadedAt')}
                          className="inline-flex items-center gap-1 cursor-pointer hover:text-zinc-900"
                        >
                          Upload PPIC {renderSortIcon('uploadedAt')}
                        </button>
                      </th>
                      <th className="py-2.5 px-2.5 text-left whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => toggleSort('confirmTs')}
                          className="inline-flex items-center gap-1 cursor-pointer hover:text-zinc-900"
                        >
                          {metricMode === 'lt1' ? 'Konfirmasi WH (PIC)' : 'Verifikasi Akhir'}{' '}
                          {renderSortIcon('confirmTs')}
                        </button>
                      </th>
                      <th className="py-2.5 px-2.5 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => toggleSort('durationMin')}
                          className="inline-flex items-center gap-1 cursor-pointer hover:text-zinc-900"
                        >
                          Durasi {renderSortIcon('durationMin')}
                        </button>
                      </th>
                      <th className="py-2.5 px-2.5 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => toggleSort('deltaMin')}
                          className="inline-flex items-center gap-1 cursor-pointer hover:text-zinc-900"
                        >
                          vs Target {renderSortIcon('deltaMin')}
                        </button>
                      </th>
                      <th className="py-2.5 px-2.5 text-center whitespace-nowrap">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100">
                    {pagedRows.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="py-10 text-center text-zinc-400">
                          Tidak ada data yang sesuai filter.
                        </td>
                      </tr>
                    ) : (
                      pagedRows.map((r) => {
                        const upFmt = formatTimestampWib(r.uploadedAt);
                        const cfFmt = formatTimestampWib(r.confirmTs);
                        const durHours = r.durationMin !== null ? r.durationMin / 60 : null;
                        const deltaHours = r.deltaMin !== null ? r.deltaMin / 60 : null;

                        return (
                          <tr key={r.id} className="hover:bg-zinc-50/80 transition-colors">
                            <td className="py-2.5 px-2.5 font-tabular text-zinc-700 whitespace-nowrap">
                              {formatDateShort(r.tanggal)}
                            </td>
                            <td className="py-2.5 px-2.5 min-w-[200px] max-w-[280px]">
                              <div className="font-semibold text-zinc-900 truncate" title={r.materialName}>
                                {r.materialName}
                              </div>
                              <div className="text-[10px] text-zinc-500 truncate">
                                <span className="font-mono">{r.kodeMaterial}</span>
                                {' · '}
                                {r.customerShortName || r.customer}
                              </div>
                            </td>
                            <td className="py-2.5 px-2.5 whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() =>
                                  setSelectedArea((prev) => (prev === r.area ? 'ALL' : r.area))
                                }
                                className={cn(
                                  'inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold border cursor-pointer transition-colors',
                                  selectedArea === r.area
                                    ? isVeloHub
                                      ? 'bg-[#efeeff] border-[#6c63ff] text-[#5b52f6]'
                                      : 'bg-emerald-50 border-[#006041] text-[#006041]'
                                    : 'bg-zinc-50 border-zinc-200 text-zinc-700 hover:bg-zinc-100'
                                )}
                              >
                                {r.area}
                              </button>
                            </td>
                            <td className="py-2.5 px-2.5 whitespace-nowrap font-tabular">
                              {upFmt ? (
                                <div>
                                  <div className="text-zinc-900 font-medium">
                                    {upFmt.date} · <span className="font-bold">{upFmt.time}</span>
                                  </div>
                                  <div className="text-[10px] text-zinc-400 truncate max-w-[140px]">
                                    {r.uploadedBy || '-'}
                                  </div>
                                </div>
                              ) : (
                                <span className="text-zinc-400">-</span>
                              )}
                            </td>
                            <td className="py-2.5 px-2.5 whitespace-nowrap font-tabular">
                              {cfFmt ? (
                                <div>
                                  <div className="text-zinc-900 font-medium">
                                    {cfFmt.date} · <span className="font-bold">{cfFmt.time}</span>
                                  </div>
                                  <div className="text-[10px] text-zinc-400 truncate max-w-[140px]">
                                    {r.confirmActor || '-'}
                                  </div>
                                </div>
                              ) : (
                                <span className="text-zinc-400">Belum konfirmasi</span>
                              )}
                            </td>
                            <td className="py-2.5 px-2.5 text-right whitespace-nowrap font-tabular">
                              {durHours !== null ? (
                                <div>
                                  <div
                                    className={cn(
                                      'font-bold',
                                      r.slaStatus === 'OVER_TARGET'
                                        ? 'text-rose-600'
                                        : 'text-emerald-700'
                                    )}
                                  >
                                    {formatNum(durHours, 1)} j
                                  </div>
                                  <div className="text-[10px] text-zinc-400">
                                    {formatDurationCompact(r.durationMin!)}
                                  </div>
                                </div>
                              ) : (
                                <span className="text-zinc-400">-</span>
                              )}
                            </td>
                            <td
                              className={cn(
                                'py-2.5 px-2.5 text-right whitespace-nowrap font-tabular font-semibold',
                                deltaHours === null
                                  ? 'text-zinc-400'
                                  : deltaHours > 0
                                  ? 'text-rose-600'
                                  : 'text-emerald-700'
                              )}
                            >
                              {deltaHours === null
                                ? '-'
                                : deltaHours > 0
                                ? `+${formatNum(deltaHours, 1)} j`
                                : `−${formatNum(Math.abs(deltaHours), 1)} j`}
                            </td>
                            <td className="py-2.5 px-2.5 text-center whitespace-nowrap">
                              {r.slaStatus === 'ON_TARGET' ? (
                                <span className="inline-flex px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-[10px] font-bold">
                                  On Target
                                </span>
                              ) : r.slaStatus === 'OVER_TARGET' ? (
                                <span className="inline-flex px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 text-[10px] font-bold">
                                  Over Target
                                </span>
                              ) : (
                                <span className="inline-flex px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 text-[10px] font-bold">
                                  Pending
                                </span>
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              {sortedRows.length > PAGE_SIZE && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-zinc-100 text-xs text-zinc-500">
                  <span>
                    Menampilkan {(page - 1) * PAGE_SIZE + 1}–
                    {Math.min(page * PAGE_SIZE, sortedRows.length)} dari{' '}
                    <strong className="text-zinc-800">{formatQty(sortedRows.length)}</strong> item
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={page <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 disabled:opacity-40 cursor-pointer"
                    >
                      <ChevronLeft className="size-3.5" />
                      Prev
                    </button>
                    <span className="px-2 font-tabular font-semibold text-zinc-700">
                      {page} / {totalPages}
                    </span>
                    <button
                      type="button"
                      disabled={page >= totalPages}
                      onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 disabled:opacity-40 cursor-pointer"
                    >
                      Next
                      <ChevronRight className="size-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </CustomizableCard>
          </div>
        </>
      )}

      {/* Modal: Target SLA & Koneksi Smart PPIC */}
      {showConfigModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 backdrop-blur-[2px] p-4"
          onClick={() => setShowConfigModal(false)}
        >
          <div
            className="w-full max-w-lg rounded-2xl bg-white border border-zinc-200 shadow-2xl overflow-hidden max-h-[90vh] flex flex-col"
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
                  <Settings2 className="size-4" />
                </span>
                <div>
                  <h3 className="text-sm font-bold text-zinc-900">Target & Koneksi Smart PPIC</h3>
                  <p className="text-[11px] text-zinc-500">
                    Sumber: smart-ppic.spindo.my.id/#/p3-confirmation
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowConfigModal(false)}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-700 hover:bg-zinc-100 cursor-pointer"
                aria-label="Tutup modal"
              >
                <X className="size-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 overflow-y-auto text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-zinc-700 mb-1">
                    Target Jam per Item
                  </label>
                  <input
                    type="number"
                    min={0.5}
                    step="0.5"
                    value={cfgTargetHours}
                    onChange={(e) => setCfgTargetHours(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-zinc-200 bg-white focus:outline-none focus:border-emerald-500 font-tabular"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-zinc-700 mb-1">Plant ID</label>
                  <input
                    type="text"
                    value={cfgPlantId}
                    onChange={(e) => setCfgPlantId(e.target.value)}
                    placeholder="1105"
                    className="w-full px-3 py-2 rounded-xl border border-zinc-200 bg-white focus:outline-none focus:border-emerald-500"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-zinc-700 mb-1">
                    Metode Durasi Default
                  </label>
                  <select
                    value={cfgMetricMode}
                    onChange={(e) => setCfgMetricMode(e.target.value as RetrievalMetricMode)}
                    className="w-full px-3 py-2 rounded-xl border border-zinc-200 bg-white focus:outline-none focus:border-emerald-500"
                  >
                    <option value="lt1">Upload PPIC → PIC & Update WH (LT1)</option>
                    <option value="total">Upload PPIC → Verifikasi Akhir (TOT)</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-zinc-700 mb-1">
                    Rentang Sync Data
                  </label>
                  <select
                    value={cfgDateRangeDays}
                    onChange={(e) => setCfgDateRangeDays(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-zinc-200 bg-white focus:outline-none focus:border-emerald-500"
                  >
                    <option value="0">Semua data P3</option>
                    <option value="30">30 hari terakhir</option>
                    <option value="60">60 hari terakhir</option>
                    <option value="90">90 hari terakhir</option>
                  </select>
                </div>
              </div>

              <div className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl bg-zinc-50 border border-zinc-200/80">
                <label className="inline-flex items-center gap-2 font-semibold text-zinc-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={cfgAutoSync}
                    onChange={(e) => setCfgAutoSync(e.target.checked)}
                    className="rounded border-zinc-300"
                  />
                  Auto-Sync berkala
                </label>
                <select
                  value={cfgInterval}
                  onChange={(e) => setCfgInterval(e.target.value)}
                  disabled={!cfgAutoSync}
                  className="px-2.5 py-1 rounded-lg border border-zinc-200 bg-white text-xs disabled:opacity-50"
                >
                  <option value="15">Setiap 15 menit</option>
                  <option value="30">Setiap 30 menit</option>
                  <option value="60">Setiap 60 menit</option>
                  <option value="120">Setiap 120 menit</option>
                </select>
              </div>

              <div className="pt-2 border-t border-zinc-100 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-zinc-700">
                    <KeyRound className="size-3.5" />
                    Status API Key:{' '}
                    <span
                      className={cn(
                        'px-2 py-0.5 rounded-full text-[10px] font-bold',
                        syncMeta?.configured
                          ? 'bg-emerald-50 text-emerald-700'
                          : 'bg-amber-50 text-amber-800'
                      )}
                    >
                      {syncMeta?.configured
                        ? syncMeta.keySource === 'db'
                          ? 'Tersimpan di DB'
                          : syncMeta.keySource === 'env'
                          ? 'Dari ENV'
                          : 'Lokal RAE'
                        : 'Belum Ada'}
                    </span>
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setCfgShowKeyInput((prev) => !prev)}
                      className="text-[11px] font-semibold text-zinc-600 hover:text-zinc-900 underline cursor-pointer"
                    >
                      {cfgShowKeyInput ? 'Batal Ganti' : 'Ganti Key'}
                    </button>
                    {syncMeta?.keySource === 'db' && (
                      <button
                        type="button"
                        disabled={cfgBusy}
                        onClick={handleClearKey}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-rose-600 hover:text-rose-700 cursor-pointer"
                      >
                        <Trash2 className="size-3" />
                        Hapus
                      </button>
                    )}
                  </div>
                </div>

                {cfgShowKeyInput && (
                  <textarea
                    rows={2}
                    value={cfgApiKey}
                    onChange={(e) => setCfgApiKey(e.target.value)}
                    placeholder="Tempel Supabase anon/JWT key Smart PPIC…"
                    className="w-full px-3 py-2 rounded-xl border border-zinc-200 font-mono text-[11px] focus:outline-none focus:border-emerald-500 resize-none"
                  />
                )}

                <button
                  type="button"
                  disabled={cfgBusy}
                  onClick={handleTestConnection}
                  className="w-full px-3 py-2 rounded-xl border border-zinc-200 bg-zinc-50 hover:bg-zinc-100 font-semibold text-zinc-700 transition-colors cursor-pointer disabled:opacity-50"
                >
                  {cfgBusy ? 'Memproses…' : 'Test Koneksi Smart PPIC'}
                </button>
              </div>

              {cfgMsg && (
                <div
                  className={cn(
                    'px-3 py-2 rounded-xl border text-[11px] font-medium',
                    cfgMsg.type === 'success'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-rose-50 border-rose-200 text-rose-800'
                  )}
                >
                  {cfgMsg.text}
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 px-5 py-3.5 border-t border-zinc-100 bg-zinc-50/60">
              <button
                type="button"
                onClick={() => setShowConfigModal(false)}
                className="px-4 py-2 rounded-full border border-zinc-200 bg-white text-xs font-semibold text-zinc-700 hover:bg-zinc-50 cursor-pointer"
              >
                Tutup
              </button>
              <button
                type="button"
                disabled={cfgBusy}
                onClick={handleSaveConfig}
                className={cn(
                  'px-4 py-2 rounded-full text-xs font-bold text-white cursor-pointer disabled:opacity-50',
                  isVeloHub ? 'bg-[#5b52f6] hover:bg-[#4e46e5]' : 'bg-[#006041] hover:bg-[#1a4034]'
                )}
              >
                Simpan Pengaturan
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default RetrievalTimeView;
