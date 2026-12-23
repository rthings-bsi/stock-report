'use client';

import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  Layers,
  Clock,
  Disc,
  ShieldAlert,
  TrendingUp,
  RefreshCcw,
  LayoutDashboard,
  Boxes,
  PackageX,
  PanelLeftClose,
  PanelLeftOpen,
  ChevronDown,
  Upload,
  LogOut,
  ShieldCheck,
  User as UserIcon,
  PackageCheck,
  Users,
  UserCog,
  X,
  GitFork,
  SlidersHorizontal,
  ClipboardCheck,
  MapPinCheck,
  BarChart3,
  Database
} from 'lucide-react';
import { Navbar } from '@/components/Navbar';
import { HeaderExportProvider } from '@/components/HeaderExportContext';
import { LoginPage } from '@/components/LoginPage';
import {
  UserSession,
  RolePermissions,
  CustomRole,
  DEFAULT_ADMIN_PERMISSIONS,
  DEFAULT_STAFF_PERMISSIONS,
  resolveBackupPermissions,
  hasProductivityUploadPermission
} from '@/types/auth';
import { MetricCard } from '@/components/MetricCard';
import { PipeCapacityView } from '@/components/PipeCapacityView';
import { FastSlowView } from '@/components/FastSlowView';
import { CoilStripView } from '@/components/CoilStripView';
import { NCQualityView } from '@/components/NCQualityView';
import { NCProgressView } from '@/components/NCProgressView';
import { StockOpnameView } from '@/components/StockOpnameView';
import { AuditSLocView } from '@/components/AuditSLocView';
import ProductivityView from '@/components/ProductivityView';
import { LooFulfillmentView } from '@/components/LooFulfillmentView';
import { UnfifoView } from '@/components/UnfifoView';
import { DamagedPackagingView } from '@/components/DamagedPackagingView';
import { IncomingPackagingView } from '@/components/IncomingPackagingView';
import { PackagingBufferSettingsView } from '@/components/PackagingBufferSettingsView';
import { PACKAGING_CUSTOMER_BOX_MASTER } from '@/lib/packagingMaster';
import { sanitizeMaterialCodeItems } from '@/lib/materialCode';
import { mergeLooAndPipeStock } from '@/lib/looMerge';
import { splitMB51DatasetChunks } from '@/lib/parseMB51';
import { UserManagementView } from '@/components/UserManagementView';
import { CapacitySettingsView } from '@/components/CapacitySettingsView';
import { BackupArchiveView } from '@/components/BackupArchiveView';
import WeeklyAnalyticsView from '@/components/WeeklyAnalyticsView';
import { clearWeeklyAnalyticsCache } from '@/lib/weeklyCache';
import { clearProductivityCache } from '@/lib/productivityCache';
import { clearStoHistoryCache } from '@/lib/stoHistoryCache';
import { UploadModal } from '@/components/UploadModal';
import {
  initialPipeCapacityData,
  initialFastSlowData,
  initialCoilStripData,
  initialNCWarehouseData,
  initialNCItems,
  initialTop10LooAllAreaST,
  initialTop10LooAllAreaLT,
  initialUnfifoData,
  initialNCProgressData,
  initialDamagedPackagingData,
  initialIncomingPackagingData
} from '@/lib/mockData';
import {
  WarehousePipeCapacity,
  FastSlowPipe,
  CoilStripArea,
  PipeNCWarehouse,
  PipeNCItem,
  LooComparisonItem,
  UnfifoItem,
  UnfifoCoilItem,
  UnfifoPipeItem,
  DamagedPackagingItem,
  IncomingPackagingItem,
  NCProgressTransaction,
  StockOpnameItem,
  AuditSLocItem,
  WarehouseCapacityConfig,
  DEFAULT_PIPE_CAPACITIES,
  DEFAULT_COIL_CAPACITIES,
  DEFAULT_COIL_AREA_LABELS,
  STOScope,
} from '@/types/warehouse';
import { ParsedWarehouseState } from '@/lib/parser';
import { matchesStoScopes } from '@/lib/parseStockOpname';
import { cn, formatTon, formatPercent } from '@/lib/utils';

const VALID_TABS = [
  'capacity',
  'fastslow',
  'coilstrip',
  'nc',
  'nc_progress',
  'sto',
  'audit_sloc',
  'productivity',
  'weekly_analytics',
  'loo',
  'unfifo',
  'packaging',
  'incoming_pkg',
  'pkg_master',
  'capacity_settings',
  'users',
  'backup_archive',
] as const;

type TabType = (typeof VALID_TABS)[number];

const UPLOAD_CHUNK_MAX_BYTES = 2_200_000;
const UPLOAD_CHUNK_CONCURRENCY = 3;

function buildItemsChunksBySize<T>(items: T[], maxBytes = UPLOAD_CHUNK_MAX_BYTES): T[][] {
  const chunks: T[][] = [];
  let current: T[] = [];
  let currentBytes = 2; // []

  for (const item of items) {
    const itemLen = JSON.stringify(item).length + 1;
    if (current.length > 0 && currentBytes + itemLen > maxBytes) {
      chunks.push(current);
      current = [];
      currentBytes = 2;
    }
    current.push(item);
    currentBytes += itemLen;
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

/**
 * Helper bersama upload chunked paralel (dipakai STO & Progres NC & Repair):
 * Chunk 0 selalu dijalankan dulu (reset/delete di server), lalu chunk 1..K-1 dikirim paralel.
 */
async function postItemsChunkedParallel<T>(params: {
  url: string;
  items: T[];
  progressLabel: string;
  buildBody: (chunk: T[], chunkIndex: number, totalChunks: number) => Record<string, unknown>;
  onProgress?: (status: string) => void;
}): Promise<{ ok: boolean; error?: string }> {
  const { url, items, progressLabel, buildBody, onProgress } = params;
  const chunks = buildItemsChunksBySize(items);
  const totalChunks = chunks.length;
  if (totalChunks === 0) return { ok: true };

  const uploadOne = async (chunkIndex: number): Promise<{ ok: boolean; error?: string }> => {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(buildBody(chunks[chunkIndex], chunkIndex, totalChunks)),
    });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json?.success) {
      const errText = json?.error || `HTTP ${res.status}`;
      return {
        ok: false,
        error: totalChunks > 1 ? `${errText} (bagian ${chunkIndex + 1}/${totalChunks})` : errText,
      };
    }
    return { ok: true };
  };

  onProgress?.(totalChunks > 1 ? `${progressLabel} (1/${totalChunks})...` : `${progressLabel}...`);
  const firstRes = await uploadOne(0);
  if (!firstRes.ok || totalChunks === 1) return firstRes;

  let completed = 1;
  let nextIdx = 1;
  let firstError: string | undefined;

  const worker = async () => {
    while (!firstError && nextIdx < totalChunks) {
      const idx = nextIdx++;
      const res = await uploadOne(idx);
      if (!res.ok) {
        firstError = res.error;
        return;
      }
      completed++;
      onProgress?.(`${progressLabel} (${completed}/${totalChunks})...`);
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(UPLOAD_CHUNK_CONCURRENCY, totalChunks - 1) }, worker)
  );

  return firstError ? { ok: false, error: firstError } : { ok: true };
}

async function postStoDataChunked(params: {
  snapshotKey: string;
  lastUpdated: string;
  targetDate?: string;
  stoData: StockOpnameItem[];
  stoScopes?: STOScope[];
  onProgress?: (status: string) => void;
}): Promise<{ ok: boolean; error?: string }> {
  const { snapshotKey, lastUpdated, targetDate, stoData, stoScopes = ['all'], onProgress } = params;
  return postItemsChunkedParallel({
    url: '/api/warehouse?module=sto',
    items: stoData,
    progressLabel: 'Menyimpan data Stock Opname',
    buildBody: (chunk, chunkIndex, totalChunks) => ({
      snapshotKey,
      lastUpdated,
      targetDate,
      chunkIndex,
      totalChunks,
      stoScopes: chunkIndex === 0 ? stoScopes : undefined,
      stoData: chunk,
    }),
    onProgress,
  });
}

function applyPipeCapacityConfig(
  pipes: WarehousePipeCapacity[],
  config: WarehouseCapacityConfig,
  enabled: boolean
): WarehousePipeCapacity[] {
  if (!enabled || !pipes || pipes.length === 0) return pipes;
  return pipes.map((p) => {
    const rawCap = config.pipeCapacities?.[p.gudang];
    if (rawCap === undefined) return p;
    const newCap = Number(rawCap);
    if (!Number.isFinite(newCap) || newCap === p.kapasitas) return p;
    const newPersen = newCap > 0 ? (p.stock / newCap) * 100 : 0;
    const newSelisih = newCap - p.stock;
    return {
      ...p,
      kapasitas: newCap,
      persenTerisi: Number(newPersen.toFixed(1)),
      selisih: Number(newSelisih.toFixed(1)),
    };
  });
}

function applyCoilCapacityConfig(
  coils: CoilStripArea[],
  config: WarehouseCapacityConfig,
  enabled: boolean
): CoilStripArea[] {
  if (!enabled || !coils || coils.length === 0) return coils;
  return coils.map((c) => {
    const rawCap = config.coilCapacities?.[c.gudang];
    const resolvedCap = rawCap !== undefined && Number.isFinite(Number(rawCap)) ? Number(rawCap) : c.kapasitas;
    const newArea = config.areaLabels?.[c.gudang] || c.area;
    if (resolvedCap === c.kapasitas && newArea === c.area) return c;
    const newPersen = resolvedCap > 0 ? (c.totalTon / resolvedCap) * 100 : 0;
    return {
      ...c,
      kapasitas: resolvedCap,
      area: newArea,
      persenTerisi: Number(newPersen.toFixed(1)),
    };
  });
}

export default function Home() {
  // Master Capacity Configuration State
  const [capacityConfig, setCapacityConfig] = useState<WarehouseCapacityConfig>({
    pipeCapacities: DEFAULT_PIPE_CAPACITIES,
    coilCapacities: DEFAULT_COIL_CAPACITIES,
    areaLabels: DEFAULT_COIL_AREA_LABELS
  });
  const [hasLoadedCapacityConfig, setHasLoadedCapacityConfig] = useState(false);

  // State for all warehouse data sets
  const [pipeCapacities, setPipeCapacities] = useState<WarehousePipeCapacity[]>(initialPipeCapacityData);
  const [fastSlowData, setFastSlowData] = useState<FastSlowPipe[]>(initialFastSlowData);
  const [coilStripData, setCoilStripData] = useState<CoilStripArea[]>(initialCoilStripData);
  const [ncWarehouseData, setNcWarehouseData] = useState<PipeNCWarehouse[]>(initialNCWarehouseData);
  const [ncItems, setNcItems] = useState<PipeNCItem[]>(initialNCItems);
  const [looSTData, setLooSTData] = useState<LooComparisonItem[]>(initialTop10LooAllAreaST);
  const [looLTData, setLooLTData] = useState<LooComparisonItem[]>(initialTop10LooAllAreaLT);
  const [unfifoData, setUnfifoData] = useState<UnfifoItem[]>(initialUnfifoData);
  const [unfifoCoilData, setUnfifoCoilData] = useState<UnfifoCoilItem[]>([]);
  const [unfifoPipeData, setUnfifoPipeData] = useState<UnfifoPipeItem[]>([]);
  const [damagedPackagingData, setDamagedPackagingData] = useState<DamagedPackagingItem[]>(initialDamagedPackagingData);
  const [incomingPackagingData, setIncomingPackagingData] = useState<IncomingPackagingItem[]>(initialIncomingPackagingData);
  const [ncProgressData, setNcProgressData] = useState<NCProgressTransaction[]>(initialNCProgressData);
  const [stoData, setStoData] = useState<StockOpnameItem[]>([]);
  const [auditSLocData, setAuditSLocData] = useState<AuditSLocItem[]>([]);
  const [customerBreakdown, setCustomerBreakdown] = useState<Record<string, Array<{ customer: string; qty: number; tonase: number }>>>({});

  // Application State
  const [currentUser, setCurrentUser] = useState<UserSession | null>(null);
  const [isAuthChecking, setIsAuthChecking] = useState<boolean>(true);
  const [lastUpdated, setLastUpdated] = useState<string>('02.09.2026 - 07:31 WIB');
  const [isCustomData, setIsCustomData] = useState<boolean>(false);
  const [isUploadOpen, setIsUploadOpen] = useState<boolean>(false);
  const [productivityRefreshKey, setProductivityRefreshKey] = useState<number>(0);
  const [weeklyRefreshKey, setWeeklyRefreshKey] = useState<number>(0);
  const [stoHistoryRefreshKey, setStoHistoryRefreshKey] = useState<number>(0);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [saveSuccess, setSaveSuccess] = useState<boolean>(false);
  const [isCustomizingLayout, setIsCustomizingLayout] = useState<boolean>(false);
  const [selectedSnapshotKey, setSelectedSnapshotKey] = useState<string>('latest');
  const [isLoadingSnapshot, setIsLoadingSnapshot] = useState<boolean>(false);

  // String tanggal aktif (YYYY-MM-DD) yang disinkronkan dari header calendar / snapshot terpilih
  const activeDateString = useMemo(() => {
    if (!selectedSnapshotKey || selectedSnapshotKey === 'latest') {
      const mIso = lastUpdated.match(/(\d{4})[./\-](\d{1,2})[./\-](\d{1,2})/);
      if (mIso) return `${mIso[1]}-${mIso[2].padStart(2, '0')}-${mIso[3].padStart(2, '0')}`;
      const mLocal = lastUpdated.match(/(\d{1,2})[./\-](\d{1,2})[./\-](\d{4})/);
      if (mLocal) return `${mLocal[3]}-${mLocal[2].padStart(2, '0')}-${mLocal[1].padStart(2, '0')}`;
      return new Date().toISOString().slice(0, 10);
    }
    return selectedSnapshotKey.replace('snap_', '');
  }, [selectedSnapshotKey, lastUpdated]);
  const [activeTab, setActiveTab] = useState<TabType>('capacity');
  const [activeWeeklySubTab, setActiveWeeklySubTab] = useState<string>('overview');
  const [selectedGudangFilter, setSelectedGudangFilter] = useState<string>('ALL');
  const [isSidebarOpen, setIsSidebarOpen] = useState<boolean>(true);
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState<boolean>(false);
  const [isDashboardGroupOpen, setIsDashboardGroupOpen] = useState<boolean>(true);
  const [systemRoles, setSystemRoles] = useState<CustomRole[]>([]);
  const [packagingBufferConfig, setPackagingBufferConfig] = useState<Record<string, number>>(() => {
    if (typeof window !== 'undefined') {
      try {
        const local = localStorage.getItem('spindo_packaging_buffer_stock');
        if (local) return JSON.parse(local);
      } catch {}
    }
    return {};
  });

  const [packagingMasterData, setPackagingMasterData] = useState<Record<string, string[]>>(() => {
    if (typeof window !== 'undefined') {
      try {
        const local = localStorage.getItem('spindo_packaging_master_cache');
        if (local) {
          const parsed = JSON.parse(local);
          if (parsed && typeof parsed === 'object' && Object.keys(parsed).length > 0) {
            return parsed;
          }
        }
      } catch {}
    }
    return PACKAGING_CUSTOMER_BOX_MASTER;
  });

  // Fetch packaging buffer stock settings & master box data
  useEffect(() => {
    if (!currentUser) return;

    fetch('/api/settings?key=packaging_buffer_stock')
      .then((r) => r.json())
      .then((res) => {
        if (res?.data && typeof res.data === 'object') {
          setPackagingBufferConfig(res.data);
          try {
            localStorage.setItem('spindo_packaging_buffer_stock', JSON.stringify(res.data));
          } catch {}
        }
      })
      .catch(() => {});

    fetch('/api/settings?key=packaging_master_db')
      .then((r) => r.json())
      .then((res) => {
        if (res?.data && typeof res.data === 'object' && Object.keys(res.data).length > 0) {
          setPackagingMasterData(res.data);
          try {
            localStorage.setItem('spindo_packaging_master_cache', JSON.stringify(res.data));
          } catch {}
        }
      })
      .catch(() => {});
  }, [currentUser]);

  const handleUpdateMasterData = async (newMaster: Record<string, string[]>) => {
    setPackagingMasterData(newMaster);
    try {
      localStorage.setItem('spindo_packaging_master_cache', JSON.stringify(newMaster));
    } catch {}
    try {
      await fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: 'packaging_master_db', value: newMaster })
      });
    } catch (err) {
      console.error('Failed to sync packaging master data:', err);
    }
  };

  // Fetch all system & custom roles
  useEffect(() => {
    if (!currentUser) return;

    const fetchRoles = async () => {
      try {
        const res = await fetch('/api/roles');
        const data = await res.json();
        if (res.ok && data.success && Array.isArray(data.roles)) {
          setSystemRoles(data.roles);
          localStorage.setItem('spindo_custom_roles', JSON.stringify(data.roles));
        }
      } catch {
        const local = localStorage.getItem('spindo_custom_roles');
        if (local) setSystemRoles(JSON.parse(local));
      }
    };
    fetchRoles();
  }, [currentUser]);

  // Sync active tab from query param ?tab= or localStorage so tab persists across refresh without hash (#)
  useEffect(() => {
    try {
      // 1. Cek query param ?tab=
      const params = new URLSearchParams(window.location.search);
      const queryTab = params.get('tab') as TabType;
      if (queryTab && VALID_TABS.includes(queryTab)) {
        setActiveTab(queryTab);
        localStorage.setItem('spindo_active_tab', queryTab);
        return;
      }

      // 2. Cek localStorage
      const savedTab = localStorage.getItem('spindo_active_tab') as TabType;
      if (savedTab && VALID_TABS.includes(savedTab)) {
        setActiveTab(savedTab);
      }
    } catch {}
  }, []);

  const handleSelectTab = (tab: TabType) => {
    setActiveTab(tab);
    try {
      localStorage.setItem('spindo_active_tab', tab);
      // Bersihkan hash lama jika ada dan gunakan clean history state
      if (window.location.hash) {
        window.history.replaceState(null, '', window.location.pathname + window.location.search);
      }
    } catch {}
  };

  const handleNavigateToWeekly = useCallback((subTabId?: string) => {
    if (subTabId) {
      setActiveWeeklySubTab(subTabId);
    }
    handleSelectTab('weekly_analytics');
  }, []);

  // Sesi diverifikasi ke server (cookie HttpOnly), bukan dipercaya dari localStorage.
  useEffect(() => {
    let cancelled = false;

    const checkSession = async () => {
      try {
        const res = await fetch('/api/auth', { cache: 'no-store' });
        if (res.ok) {
          const data = await res.json().catch(() => null);
          if (!cancelled && data?.success && data.user) {
            setCurrentUser(data.user);
          }
        }
      } catch {
        // Offline / server tidak tersedia: tetap tampilkan halaman login.
      } finally {
        // Bersihkan sisa sesi lama yang dulu disimpan di browser.
        try {
          sessionStorage.removeItem('spindo_auth_session');
          localStorage.removeItem('spindo_auth_remember');
          localStorage.removeItem('spindo_auth_user');
        } catch {}
        if (!cancelled) setIsAuthChecking(false);
      }
    };

    checkSession();
    return () => {
      cancelled = true;
    };
  }, []);

  const handleLogin = (session: UserSession, _rememberMe: boolean = false) => {
    // Cookie sesi sudah dipasang oleh /api/auth (HttpOnly).
    setCurrentUser(session);
  };

  const handleLogout = async () => {
    // Hapus cookie sesi di server terlebih dahulu agar refresh tidak login ulang.
    try {
      await fetch('/api/auth', { method: 'DELETE' });
    } catch {}

    setCurrentUser(null);
    setIsCustomizingLayout(false);
    clearWeeklyAnalyticsCache();
    clearProductivityCache();
    clearStoHistoryCache();
    setWeeklyRefreshKey((prev) => prev + 1);
    setStoHistoryRefreshKey((prev) => prev + 1);
    try {
      const keysToClear = [
        'spindo_auth_session',
        'spindo_auth_remember',
        'spindo_auth_user',
        'spindo_warehouse_saved_state',
        'spindo_selected_snapshot_key',
        'spindo_users_list',
        'spindo_custom_roles',
        'spindo_packaging_buffer_stock',
        'spindo_packaging_master_cache',
        'spindo_audit_pkg_cache',
        'spindo_nc_progress_data',
        'spindo_unfifo_pipe_issues',
        'spindo_unfifo_coil_issues',
        'spindo_warehouse_capacity_config',
      ];
      keysToClear.forEach((k) => localStorage.removeItem(k));
      sessionStorage.clear();
    } catch {}
  };

  // Load saved sidebar preference
  useEffect(() => {
    try {
      const saved = localStorage.getItem('spindo_sidebar_open');
      if (saved !== null) {
        setIsSidebarOpen(saved === 'true');
      }
    } catch {}
  }, []);

  const toggleSidebar = () => {
    setIsSidebarOpen((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('spindo_sidebar_open', String(next));
      } catch {}
      return next;
    });
  };

  // Keyboard shortcut Ctrl+B / Cmd+B for sidebar toggle
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        toggleSidebar();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // Load specific snapshot key
  const loadSnapshotByKey = async (key: string) => {
    setIsLoadingSnapshot(true);
    try {
      const res = await fetch(`/api/warehouse?key=${encodeURIComponent(key)}`, { cache: 'no-store' });
      const json = await res.json();
      if (json?.success && json?.data) {
        const d = json.data;
        setSelectedSnapshotKey(d.snapshotKey || key);
        if (d.pipeCapacities?.length > 0) setPipeCapacities(d.pipeCapacities);
        else setPipeCapacities(initialPipeCapacityData);

        if (d.fastSlowData?.length > 0) setFastSlowData(d.fastSlowData);
        else setFastSlowData(initialFastSlowData);

        if (d.coilStripData?.length > 0) setCoilStripData(d.coilStripData);
        else setCoilStripData(initialCoilStripData);

        if (d.ncWarehouseData?.length > 0) setNcWarehouseData(d.ncWarehouseData);
        else setNcWarehouseData(initialNCWarehouseData);

        if (d.ncItems?.length > 0) setNcItems(d.ncItems);
        else setNcItems(initialNCItems);

        if (d.looSTData?.length > 0) setLooSTData(d.looSTData);
        else setLooSTData(initialTop10LooAllAreaST);

        if (d.looLTData?.length > 0) setLooLTData(d.looLTData);
        else setLooLTData(initialTop10LooAllAreaLT);

        if (d.unfifoData?.length > 0) setUnfifoData(d.unfifoData);
        else setUnfifoData(initialUnfifoData);

        setUnfifoCoilData(d.unfifoCoilData || []);
        setUnfifoPipeData(d.unfifoPipeData || []);

        if (d.damagedPackagingData?.length > 0) setDamagedPackagingData(d.damagedPackagingData);
        else setDamagedPackagingData(initialDamagedPackagingData);

        setIncomingPackagingData(d.incomingPackagingData || []);

        if (d.ncProgressData?.length > 0) setNcProgressData(d.ncProgressData);
        else setNcProgressData(initialNCProgressData);

        if (Array.isArray(d.stoData) && d.stoData.length > 0) {
          setStoData(d.stoData);
          try {
            sessionStorage.setItem(`spindo_sto_cache_${key}`, JSON.stringify(d.stoData));
          } catch {}
        } else {
          // Jangan fetch STO secara eager di sini; gunakan cache jika ada dan biarkan tab STO me-load on-demand
          let restoredSto = false;
          try {
            const cachedSto = sessionStorage.getItem(`spindo_sto_cache_${key}`);
            if (cachedSto) {
              const parsed = JSON.parse(cachedSto);
              if (Array.isArray(parsed)) {
                setStoData(parsed);
                restoredSto = true;
              }
            }
          } catch {}
          if (!restoredSto) setStoData([]);
        }

        if (Array.isArray(d.auditSLocData) && d.auditSLocData.length > 0) {
          setAuditSLocData(d.auditSLocData);
          try {
            sessionStorage.setItem(`spindo_audit_sloc_cache_${key}`, JSON.stringify(d.auditSLocData));
            sessionStorage.setItem('spindo_audit_sloc_cache', JSON.stringify(d.auditSLocData));
          } catch {}
        } else {
          // Jangan fetch Audit SLoc secara eager di sini; biarkan tab Audit SLoc me-load on-demand
          let restoredAudit = false;
          try {
            const cachedASLoc = sessionStorage.getItem(`spindo_audit_sloc_cache_${key}`);
            if (cachedASLoc) {
              const parsed = JSON.parse(cachedASLoc);
              if (Array.isArray(parsed)) {
                setAuditSLocData(parsed);
                restoredAudit = true;
              }
            }
          } catch {}
          if (!restoredAudit) setAuditSLocData([]);
        }
        setCustomerBreakdown(d.customerBreakdown || {});
        setLastUpdated(d.lastUpdated || '');
        setIsCustomData(true);
        try {
          localStorage.setItem('spindo_selected_snapshot_key', key);
        } catch {}
        try {
          // Omit raw STO & Audit SLoc data from localStorage cache to prevent QuotaExceededError (5MB quota)
          const cacheableD = { ...d, stoData: [], auditSLocData: [] };
          localStorage.setItem('spindo_warehouse_saved_state', JSON.stringify(cacheableD));
        } catch {}
      } else {
        console.warn('Snapshot key not found on server, retaining existing state:', key);
      }
    } catch (err) {
      console.error('Failed to load snapshot:', err);
    } finally {
      setIsLoadingSnapshot(false);
    }
  };

  // Load latest state from SQLite DB & localStorage setelah login
  useEffect(() => {
    if (!currentUser) return;

    async function loadSavedData() {
      // 1. Coba load dari localStorage terlebih dahulu untuk respon instan offline
      try {
        const localCap = localStorage.getItem('spindo_warehouse_capacity_config');
        if (localCap) {
          const capObj = JSON.parse(localCap);
          if (capObj && (capObj.pipeCapacities || capObj.coilCapacities)) {
            setCapacityConfig(capObj);
            setHasLoadedCapacityConfig(true);
          }
        }
      } catch (err) {
        console.error('Failed to parse capacity config from localStorage:', err);
      }

      try {
        const localSaved = localStorage.getItem('spindo_warehouse_saved_state');
        if (localSaved) {
          const d = JSON.parse(localSaved);
          if (d.pipeCapacities?.length > 0) setPipeCapacities(d.pipeCapacities);
          if (d.fastSlowData?.length > 0) setFastSlowData(d.fastSlowData);
          if (d.coilStripData?.length > 0) setCoilStripData(d.coilStripData);
          if (d.ncWarehouseData?.length > 0) setNcWarehouseData(d.ncWarehouseData);
          if (d.ncItems?.length > 0) setNcItems(d.ncItems);
          if (d.looSTData?.length > 0) setLooSTData(sanitizeMaterialCodeItems(d.looSTData));
          if (d.looLTData?.length > 0) setLooLTData(sanitizeMaterialCodeItems(d.looLTData));
          if (d.unfifoData?.length > 0) setUnfifoData(sanitizeMaterialCodeItems(d.unfifoData));
          if (d.unfifoCoilData?.length > 0) setUnfifoCoilData(d.unfifoCoilData);
          if (d.unfifoPipeData?.length > 0) setUnfifoPipeData(d.unfifoPipeData);
          if (d.damagedPackagingData?.length > 0) setDamagedPackagingData(d.damagedPackagingData);
          if (d.incomingPackagingData?.length > 0) setIncomingPackagingData(d.incomingPackagingData);
          if (d.ncProgressData?.length > 0) setNcProgressData(d.ncProgressData);
          if (d.auditSLocData?.length > 0) setAuditSLocData(d.auditSLocData);
          if (d.customerBreakdown && Object.keys(d.customerBreakdown).length > 0) setCustomerBreakdown(d.customerBreakdown);
          if (d.lastUpdated) setLastUpdated(d.lastUpdated);
          setIsCustomData(true);
        }
      } catch (err) {
        console.error('Failed to parse localStorage cache:', err);
      }

      // Restore STO cache scoped per snapshot key dari sessionStorage
      try {
        sessionStorage.removeItem('spindo_sto_cache'); // Hapus legacy un-scoped cache
        const savedKey = typeof window !== 'undefined' ? localStorage.getItem('spindo_selected_snapshot_key') : null;
        if (savedKey) {
          const localSto = sessionStorage.getItem(`spindo_sto_cache_${savedKey}`);
          if (localSto) {
            const stoItems = JSON.parse(localSto);
            if (Array.isArray(stoItems) && stoItems.length > 0) {
              setStoData(stoItems);
              setIsCustomData(true);
            }
          }
        }
      } catch (err) {
        console.warn('Failed to parse STO cache from sessionStorage:', err);
      }

      try {
        const localASLoc = sessionStorage.getItem('spindo_audit_sloc_cache');
        if (localASLoc) {
          const aslocItems = JSON.parse(localASLoc);
          if (Array.isArray(aslocItems) && aslocItems.length > 0) {
            setAuditSLocData(aslocItems);
            setIsCustomData(true);
          }
        }
      } catch (err) {
        console.warn('Failed to parse Audit SLoc cache from sessionStorage:', err);
      }

      // 2. Sinkronkan dengan server database Supabase / SQLite
      try {
        const savedSnapshotKey = typeof window !== 'undefined' ? localStorage.getItem('spindo_selected_snapshot_key') : null;
        const whUrl = savedSnapshotKey && savedSnapshotKey !== 'latest'
          ? `/api/warehouse?key=${encodeURIComponent(savedSnapshotKey)}`
          : '/api/warehouse';

        const [whRes, pkgRes, capRes] = await Promise.allSettled([
          fetch(whUrl, { cache: 'no-store' }),
          fetch('/api/incoming-packaging', { cache: 'no-store' }),
          fetch('/api/settings?key=warehouse_capacity_config', { cache: 'no-store' })
        ]);

        // Load master capacity config dari settings
        if (capRes.status === 'fulfilled') {
          try {
            const capJson = await capRes.value.json();
            if (capJson?.success && capJson?.data) {
              setCapacityConfig(capJson.data);
              setHasLoadedCapacityConfig(true);
              try {
                localStorage.setItem('spindo_warehouse_capacity_config', JSON.stringify(capJson.data));
              } catch {}
            }
          } catch (e) {
            console.warn('Failed to parse capacity config from API:', e);
          }
        }

        if (whRes.status === 'fulfilled') {
          const json = await whRes.value.json();
          if (json?.success) {
            if (json.data) {
              const d = json.data;
              if (d.pipeCapacities?.length > 0) setPipeCapacities(d.pipeCapacities);
              if (d.fastSlowData?.length > 0) setFastSlowData(d.fastSlowData);
              if (d.coilStripData?.length > 0) setCoilStripData(d.coilStripData);
              if (d.ncWarehouseData?.length > 0) setNcWarehouseData(d.ncWarehouseData);
              if (d.ncItems?.length > 0) setNcItems(d.ncItems);
              if (d.looSTData?.length > 0) setLooSTData(d.looSTData);
              if (d.looLTData?.length > 0) setLooLTData(d.looLTData);
              if (d.unfifoData?.length > 0) setUnfifoData(d.unfifoData);
              if (d.unfifoCoilData?.length > 0) setUnfifoCoilData(d.unfifoCoilData);
              if (d.unfifoPipeData?.length > 0) setUnfifoPipeData(d.unfifoPipeData);
              if (d.damagedPackagingData?.length > 0) setDamagedPackagingData(d.damagedPackagingData);
              if (d.ncProgressData) setNcProgressData(Array.isArray(d.ncProgressData) ? d.ncProgressData : []);
              if (Array.isArray(d.stoData) && d.stoData.length > 0) {
                setStoData(d.stoData);
                try {
                  sessionStorage.setItem(`spindo_sto_cache_${d.snapshotKey || 'latest'}`, JSON.stringify(d.stoData));
                } catch {}
              } else {
                setStoData([]);
              }
              if (Array.isArray(d.auditSLocData) && d.auditSLocData.length > 0) {
                setAuditSLocData(d.auditSLocData);
                try {
                  sessionStorage.setItem('spindo_audit_sloc_cache', JSON.stringify(d.auditSLocData));
                } catch {}
              }
              if (d.snapshotKey) {
                setSelectedSnapshotKey(d.snapshotKey);
                try {
                  localStorage.setItem('spindo_selected_snapshot_key', d.snapshotKey);
                } catch {}
              }
              if (d.customerBreakdown && Object.keys(d.customerBreakdown).length > 0) setCustomerBreakdown(d.customerBreakdown);
              if (d.lastUpdated) setLastUpdated(d.lastUpdated);
              setIsCustomData(true);
              try {
                // Omit raw STO & Audit SLoc data from localStorage cache to prevent QuotaExceededError (5MB quota)
                const cacheableD = { ...d, stoData: [], auditSLocData: [] };
                localStorage.setItem('spindo_warehouse_saved_state', JSON.stringify(cacheableD));
              } catch {}
            } else {
              // Server return data null; pertahankan data cache localStorage jika ada agar data tidak hilang
              console.warn('Server returned null warehouse data, retaining cached state.');
            }
          }
        }

        // Load incoming packaging dari tabel terpisah
        if (pkgRes.status === 'fulfilled') {
          const pkgJson = await pkgRes.value.json();
          if (pkgJson?.success && Array.isArray(pkgJson.items)) {
            setIncomingPackagingData(pkgJson.items);
          }
        }
      } catch (err) {
        console.error('Failed to auto-load saved state from server:', err);
      }
    }
    loadSavedData();
  }, [currentUser]);

  // Load STO data on-demand saat tab STO aktif agar initial page load cepat & aman dari limit payload Vercel
  useEffect(() => {
    if (!currentUser) return;
    if (activeTab === 'sto') {
      const activeKey = selectedSnapshotKey && selectedSnapshotKey !== 'latest'
        ? selectedSnapshotKey
        : (typeof window !== 'undefined' ? localStorage.getItem('spindo_selected_snapshot_key') : null) || 'latest';

      const fetchStoOnDemand = async () => {
        try {
          // 1. Coba pulihkan dari sessionStorage scoped per key jika tersedia untuk render 0ms
          try {
            const cachedSto = sessionStorage.getItem(`spindo_sto_cache_${activeKey}`);
            if (cachedSto) {
              const parsed = JSON.parse(cachedSto);
              if (Array.isArray(parsed)) {
                setStoData(parsed);
                setIsCustomData(true);
                return;
              }
            }
          } catch {}

          const stoUrl = activeKey && activeKey !== 'latest'
            ? `/api/warehouse?module=sto&key=${encodeURIComponent(activeKey)}`
            : '/api/warehouse?module=sto';
          const res = await fetch(stoUrl, { cache: 'no-store' });
          if (res.ok) {
            const json = await res.json();
            const stoList = Array.isArray(json?.data)
              ? json.data
              : (Array.isArray(json?.stoData) ? json.stoData : []);
            setStoData(stoList);
            setIsCustomData(true);
            try {
              sessionStorage.setItem(`spindo_sto_cache_${activeKey}`, JSON.stringify(stoList));
            } catch {}
          } else {
            setStoData([]);
          }
        } catch (err) {
          console.warn('Failed to load STO on-demand:', err);
          setStoData([]);
        }
      };
      fetchStoOnDemand();
    }
  }, [currentUser, activeTab, selectedSnapshotKey]);

  // Load Audit SLoc data on-demand saat tab audit_sloc aktif agar initial page load & ganti tanggal tetap cepat
  useEffect(() => {
    if (!currentUser) return;
    if (activeTab === 'audit_sloc') {
      const activeKey = selectedSnapshotKey && selectedSnapshotKey !== 'latest'
        ? selectedSnapshotKey
        : (typeof window !== 'undefined' ? localStorage.getItem('spindo_selected_snapshot_key') : null) || 'latest';

      const fetchAuditSLocOnDemand = async () => {
        try {
          // 1. Coba pulihkan dari sessionStorage scoped per snapshot key dulu untuk render 0ms
          try {
            const cachedASLoc = sessionStorage.getItem(`spindo_audit_sloc_cache_${activeKey}`);
            if (cachedASLoc) {
              const parsed = JSON.parse(cachedASLoc);
              if (Array.isArray(parsed)) {
                setAuditSLocData(parsed);
                setIsCustomData(true);
                return;
              }
            }
          } catch {}

          const aslocUrl = activeKey && activeKey !== 'latest'
            ? `/api/warehouse?module=audit_sloc&key=${encodeURIComponent(activeKey)}`
            : '/api/warehouse?module=audit_sloc';
          const res = await fetch(aslocUrl, { cache: 'no-store' });
          if (res.ok) {
            const json = await res.json();
            const aslocList = Array.isArray(json?.data)
              ? json.data
              : (Array.isArray(json?.auditSLocData) ? json.auditSLocData : []);
            setAuditSLocData(aslocList);
            setIsCustomData(true);
            try {
              sessionStorage.setItem(`spindo_audit_sloc_cache_${activeKey}`, JSON.stringify(aslocList));
              if (aslocList.length > 0) {
                sessionStorage.setItem('spindo_audit_sloc_cache', JSON.stringify(aslocList));
              }
            } catch {}
          }
        } catch (err) {
          console.warn('Failed to load Audit SLoc on-demand:', err);
        }
      };
      fetchAuditSLocOnDemand();
    }
  }, [currentUser, activeTab, selectedSnapshotKey]);

  // Simpan manual / Simpan Otomatis state aktif ke Database & LocalStorage
  const handleSaveData = async () => {
    setIsSaving(true);
    const currentState: ParsedWarehouseState = {
      pipeCapacities,
      fastSlowData,
      coilStripData,
      ncWarehouseData,
      ncItems,
      looSTData,
      looLTData,
      unfifoData,
      unfifoCoilData,
      unfifoPipeData,
      damagedPackagingData,
      incomingPackagingData,
      ncProgressData,
      stoData,
      auditSLocData,
      customerBreakdown,
      lastUpdated: new Date().toLocaleString('id-ID'),
    };

    // 1. Simpan ke Browser LocalStorage & SessionStorage untuk STO & Audit SLoc
    try {
      const cacheableState = { ...currentState, stoData: [], auditSLocData: [] };
      localStorage.setItem('spindo_warehouse_saved_state', JSON.stringify(cacheableState));
    } catch (e) {
      console.error('Failed to save to localStorage:', e);
    }
    if (stoData.length > 0) {
      try {
        sessionStorage.setItem(`spindo_sto_cache_${selectedSnapshotKey || 'latest'}`, JSON.stringify(stoData));
      } catch {}
    }
    if (auditSLocData.length > 0) {
      try {
        sessionStorage.setItem('spindo_audit_sloc_cache', JSON.stringify(auditSLocData));
      } catch {}
    }

    // 2. Simpan ke Database Backend (Omit stoData & auditSLocData agar tidak kena limit payload Vercel)
    try {
      const { stoData: _, auditSLocData: __, ...mainState } = currentState;
      await fetch('/api/warehouse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(mainState),
      });

      if (stoData.length > 0) {
        try {
          const res = await postStoDataChunked({
            snapshotKey: selectedSnapshotKey || `snap_${new Date().toISOString().slice(0, 10)}`,
            lastUpdated: currentState.lastUpdated,
            stoData,
          });
          if (!res.ok) {
            console.warn('Failed to persist STO module on manual save:', res.error);
          }
        } catch (stoErr) {
          console.warn('Failed to persist STO module on manual save:', stoErr);
        }
      }

      if (auditSLocData.length > 0) {
        try {
          await fetch('/api/warehouse?module=audit_sloc', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              snapshotKey: selectedSnapshotKey || `snap_${new Date().toISOString().slice(0, 10)}`,
              lastUpdated: currentState.lastUpdated,
              auditSLocData,
            }),
          });
        } catch (aslocErr) {
          console.warn('Failed to persist Audit SLoc module on manual save:', aslocErr);
        }
      }
      setLastUpdated(currentState.lastUpdated);
      setIsCustomData(true);
      setSaveSuccess(true);
      setTimeout(() => setSaveSuccess(false), 3000);
    } catch (err) {
      console.error('Failed to persist state to SQLite:', err);
    } finally {
      setIsSaving(false);
    }
  };

  // Handle new parsed data from Excel and auto-save
  const handleDataParsed = async (
    newState: ParsedWarehouseState,
    onProgress?: (statusText: string) => void
  ) => {
    let currentSaved: Partial<ParsedWarehouseState> = {};
    try {
      const localSaved = localStorage.getItem('spindo_warehouse_saved_state');
      if (localSaved) {
        currentSaved = JSON.parse(localSaved);
      }
    } catch (e) {
      console.error('Failed to read localStorage:', e);
    }

    const hasPipe = newState.uploadedCategories
      ? newState.uploadedCategories.includes('pipe')
      : Boolean(newState.pipeCapacities && newState.pipeCapacities.some(c => (c.stock || 0) > 0));
    const hasCoil = newState.uploadedCategories
      ? newState.uploadedCategories.includes('coil')
      : Boolean(
          (newState.coilStripData && newState.coilStripData.some(c => (c.totalTon || 0) > 0 || (c.totalQty || 0) > 0)) ||
          (newState.unfifoCoilData && newState.unfifoCoilData.length > 0)
        );
    const hasLoo = newState.uploadedCategories
      ? newState.uploadedCategories.includes('loo')
      : Boolean((newState.looSTData && newState.looSTData.length > 0) || (newState.looLTData && newState.looLTData.length > 0));
    const hasDamagedPkg = newState.uploadedCategories
      ? newState.uploadedCategories.includes('damaged_pkg')
      : Boolean(newState.damagedPackagingData && newState.damagedPackagingData.length > 0);
    const hasIncomingPkg = newState.uploadedCategories
      ? newState.uploadedCategories.includes('incoming_pkg')
      : Boolean(newState.incomingPackagingData && newState.incomingPackagingData.length > 0);
    const hasProgressNC = newState.uploadedCategories
      ? newState.uploadedCategories.includes('progress_nc')
      : Boolean(newState.ncProgressData && newState.ncProgressData.length > 0);
    const hasSTO = newState.uploadedCategories
      ? newState.uploadedCategories.includes('sto')
      : Boolean(newState.stoData && newState.stoData.length > 0);
    const hasAuditSLoc = newState.uploadedCategories
      ? newState.uploadedCategories.includes('audit_sloc')
      : Boolean(newState.auditSLocData && newState.auditSLocData.length > 0);
    const hasProductivity = newState.uploadedCategories
      ? newState.uploadedCategories.includes('productivity')
      : Boolean(newState.productivityData);

    const snapshotKey = newState.snapshotKey || `snap_${new Date().toISOString().slice(0, 10)}`;
    const nowStr = newState.lastUpdated || new Date().toLocaleString('id-ID');
    const isSameSnapshot = snapshotKey === selectedSnapshotKey;

    const nextPipeCapacities = hasPipe ? newState.pipeCapacities! : (pipeCapacities.length > 0 ? pipeCapacities : (currentSaved.pipeCapacities || []));
    const nextFastSlowData = hasPipe && newState.fastSlowData ? newState.fastSlowData : (fastSlowData.length > 0 ? fastSlowData : (currentSaved.fastSlowData || []));
    const nextNcWarehouseData = hasPipe && newState.ncWarehouseData ? newState.ncWarehouseData : (ncWarehouseData.length > 0 ? ncWarehouseData : (currentSaved.ncWarehouseData || []));
    const nextNcItems = hasPipe && newState.ncItems ? newState.ncItems : (ncItems.length > 0 ? ncItems : (currentSaved.ncItems || []));
    const nextUnfifoPipeData = hasPipe && newState.unfifoPipeData ? newState.unfifoPipeData : (unfifoPipeData.length > 0 ? unfifoPipeData : (currentSaved.unfifoPipeData || []));
    const nextCustomerBreakdown = hasPipe && newState.customerBreakdown ? newState.customerBreakdown : (Object.keys(customerBreakdown).length > 0 ? customerBreakdown : (currentSaved.customerBreakdown || {}));
    const nextUnfifoData = (hasPipe || hasCoil) && newState.unfifoData ? newState.unfifoData : (unfifoData.length > 0 ? unfifoData : (currentSaved.unfifoData || []));

    const nextCoilStripData = hasCoil ? newState.coilStripData! : (coilStripData.length > 0 ? coilStripData : (currentSaved.coilStripData || []));
    const nextUnfifoCoilData = hasCoil && newState.unfifoCoilData ? newState.unfifoCoilData : (unfifoCoilData.length > 0 ? unfifoCoilData : (currentSaved.unfifoCoilData || []));

    // Penggabungan dua arah & ketat berdasarkan kodeMaterial (tanpa fallback ukuran)
    // agar upload parsial Pipa-saja maupun LOO-saja selalu menyinkronkan FG & WIP seluruh gudang.
    const prevLooSTRef = looSTData.length > 0 ? looSTData : (currentSaved.looSTData || []);
    const prevLooLTRef = looLTData.length > 0 ? looLTData : (currentSaved.looLTData || []);
    const mergedLoo = mergeLooAndPipeStock({
      prevST: prevLooSTRef,
      prevLT: prevLooLTRef,
      nextST: newState.looSTData || [],
      nextLT: newState.looLTData || [],
      hasPipe,
      hasLoo,
    });
    const nextLooSTData = mergedLoo.looSTData;
    const nextLooLTData = mergedLoo.looLTData;

    const nextDamagedPackagingData = hasDamagedPkg ? newState.damagedPackagingData! : (damagedPackagingData.length > 0 ? damagedPackagingData : (currentSaved.damagedPackagingData || []));
    const nextIncomingPackagingData = hasIncomingPkg ? newState.incomingPackagingData! : (incomingPackagingData.length > 0 ? incomingPackagingData : (currentSaved.incomingPackagingData || []));
    const nextNcProgressData = hasProgressNC ? newState.ncProgressData! : (ncProgressData.length > 0 ? ncProgressData : (currentSaved.ncProgressData || []));
    const stoScopes: STOScope[] =
      newState.stoScopes && newState.stoScopes.length > 0
        ? newState.stoScopes
        : [newState.stoScope || 'all'];
    const isFullStoReplace = stoScopes.includes('all');
    const nextStoData = hasSTO
      ? !isFullStoReplace && isSameSnapshot
        ? [...stoData.filter((i) => !matchesStoScopes(i, stoScopes)), ...(newState.stoData || [])]
        : newState.stoData || []
      : isSameSnapshot
      ? stoData
      : [];
    const nextAuditSLocData = hasAuditSLoc ? (newState.auditSLocData || []) : (isSameSnapshot ? auditSLocData : []);

    if (hasPipe) {
      setPipeCapacities(nextPipeCapacities);
      setFastSlowData(nextFastSlowData);
      setNcWarehouseData(nextNcWarehouseData);
      setNcItems(nextNcItems);
      setUnfifoPipeData(nextUnfifoPipeData);
      setCustomerBreakdown(nextCustomerBreakdown);
    }
    if (hasCoil) {
      setCoilStripData(nextCoilStripData);
      setUnfifoCoilData(nextUnfifoCoilData);
    }
    if (hasLoo || hasPipe) {
      setLooSTData(nextLooSTData);
      setLooLTData(nextLooLTData);
    }
    if (hasPipe || hasCoil) {
      setUnfifoData(nextUnfifoData);
    }
    if (hasDamagedPkg) {
      setDamagedPackagingData(nextDamagedPackagingData);
    }
    if (hasIncomingPkg) {
      setIncomingPackagingData(nextIncomingPackagingData);
    }
    if (hasProgressNC) {
      setNcProgressData(nextNcProgressData);
    }
    setStoData(nextStoData);
    setAuditSLocData(nextAuditSLocData);

    setLastUpdated(nowStr);
    setIsCustomData(true);
    setSelectedSnapshotKey(snapshotKey);

    const mergedFullState: ParsedWarehouseState = {
      pipeCapacities: nextPipeCapacities,
      fastSlowData: nextFastSlowData,
      coilStripData: nextCoilStripData,
      ncWarehouseData: nextNcWarehouseData,
      ncItems: nextNcItems,
      looSTData: nextLooSTData,
      looLTData: nextLooLTData,
      unfifoData: nextUnfifoData,
      unfifoCoilData: nextUnfifoCoilData,
      unfifoPipeData: nextUnfifoPipeData,
      damagedPackagingData: nextDamagedPackagingData,
      incomingPackagingData: nextIncomingPackagingData,
      ncProgressData: nextNcProgressData,
      stoData: nextStoData,
      auditSLocData: nextAuditSLocData,
      customerBreakdown: nextCustomerBreakdown,
      lastUpdated: nowStr,
      snapshotKey: snapshotKey,
      targetDate: newState.targetDate,
      uploadedCategories: newState.uploadedCategories,
    };

    // 1. Simpan ke database server (Prioritas utama — tunggu selesai sebelum modal ditutup)
    setIsSaving(true);
    const syncErrors: string[] = [];
    try {
      // Pisahkan modul besar (STO, Audit SLoc, Progres NC, Produktivitas) agar main warehouse POST tidak melampaui limit payload Vercel (4.5 MB)
      const { stoData: _, auditSLocData: __, ncProgressData: ___, ...mainPostState } = mergedFullState;
      if (Array.isArray(mainPostState.uploadedCategories)) {
        mainPostState.uploadedCategories = mainPostState.uploadedCategories.filter(
          (c) => c !== 'sto' && c !== 'audit_sloc' && c !== 'productivity' && c !== 'progress_nc'
        );
      }
      const hasOtherModulesToPost = hasPipe || hasCoil || hasLoo || hasDamagedPkg || hasIncomingPkg;

      // Tahap 1 (Paralel): Simpan snapshot utama, Produktivitas MB51, dan Incoming Packaging sekaligus
      // agar Produktivitas MB51 tidak terblokir menunggu loop panjang Progres NC.
      onProgress?.(
        hasProductivity
          ? 'Menyimpan data gudang & Produktivitas MB51...'
          : 'Menyimpan data gudang ke server...'
      );

      const stage1Tasks: Promise<void>[] = [];

      if (hasOtherModulesToPost) {
        stage1Tasks.push(
          (async () => {
            const res = await fetch('/api/warehouse', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(mainPostState),
            });

            const resJson = await res.json().catch(() => null);
            if (!res.ok || !resJson?.success) {
              const errText = resJson?.error || `HTTP ${res.status}`;
              console.error('Server save error:', resJson || errText);
              syncErrors.push(`Gagal menyimpan data gudang ke server: ${errText}`);
            } else if (Array.isArray(resJson.looSTData) && Array.isArray(resJson.looLTData)) {
              // Sinkronkan hasil merge otoritatif server (terutama saat upload parsial Pipa/LOO lintas snapshot)
              setLooSTData(resJson.looSTData);
              setLooLTData(resJson.looLTData);
              mergedFullState.looSTData = resJson.looSTData;
              mergedFullState.looLTData = resJson.looLTData;
            }
          })()
        );
      }

      if (hasProductivity && newState.productivityData) {
        const prodDataset = newState.productivityData;
        stage1Tasks.push(
          (async () => {
            const prodChunks = splitMB51DatasetChunks(prodDataset);
            let prodOk = true;
            for (let idx = 0; idx < prodChunks.length; idx++) {
              if (prodChunks.length > 1) {
                onProgress?.(`Menyimpan Produktivitas MB51 (${idx + 1}/${prodChunks.length})...`);
              }
              const prodRes = await fetch('/api/productivity', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  action: 'save_dataset',
                  dataset: prodChunks[idx],
                  targetDate: newState.targetDate,
                  minimalResponse: true,
                }),
              });
              const prodJson = await prodRes.json().catch(() => null);
              if (!prodRes.ok || !prodJson?.success || String(prodJson?.persisted?.supabase || '').startsWith('error:')) {
                const errText = prodJson?.error || prodJson?.persisted?.supabase || `HTTP ${prodRes.status}`;
                syncErrors.push(
                  `Produktivitas MB51 gagal disimpan ke server${prodChunks.length > 1 ? ` (bagian ${idx + 1}/${prodChunks.length})` : ''}: ${errText}`
                );
                prodOk = false;
                break;
              }
            }
            if (prodOk) {
              clearProductivityCache();
              setProductivityRefreshKey((prev) => prev + 1);
            }
          })()
        );
      }

      if (hasIncomingPkg && newState.incomingPackagingData) {
        const incomingData = newState.incomingPackagingData;
        stage1Tasks.push(
          (async () => {
            const incRes = await fetch('/api/incoming-packaging', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(incomingData),
            });
            const incJson = await incRes.json().catch(() => null);
            if (!incRes.ok || (incJson && incJson.success === false)) {
              syncErrors.push(`Gagal menyimpan Incoming Packaging: ${incJson?.error || `HTTP ${incRes.status}`}`);
            }
          })()
        );
      }

      await Promise.all(stage1Tasks);

      // Tahap 2 (Paralel): Modul terpisah berukuran besar (STO, Audit SLoc, dan Progres NC chunked paralel)
      const stage2Tasks: Promise<void>[] = [];

      if (hasSTO && newState.stoData && newState.stoData.length > 0) {
        const stoPayload = newState.stoData;
        stage2Tasks.push(
          (async () => {
            const stoSave = await postStoDataChunked({
              snapshotKey,
              lastUpdated: nowStr,
              targetDate: newState.targetDate,
              stoData: stoPayload,
              stoScopes,
              onProgress,
            });
            if (!stoSave.ok) {
              syncErrors.push(`Gagal menyimpan data STO: ${stoSave.error}`);
            } else if (!isFullStoReplace && !isSameSnapshot) {
              try {
                const refreshRes = await fetch(`/api/warehouse?module=sto&key=${encodeURIComponent(snapshotKey)}`, {
                  cache: 'no-store',
                });
                const refreshJson = await refreshRes.json().catch(() => null);
                if (refreshRes.ok && Array.isArray(refreshJson?.stoData) && refreshJson.stoData.length > 0) {
                  setStoData(refreshJson.stoData);
                }
              } catch {}
            }
          })()
        );
      }

      if (hasAuditSLoc && newState.auditSLocData && newState.auditSLocData.length > 0) {
        const auditPayload = newState.auditSLocData;
        stage2Tasks.push(
          (async () => {
            onProgress?.('Menyimpan data Audit SLoc...');
            const auditRes = await fetch('/api/warehouse?module=audit_sloc', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                snapshotKey,
                lastUpdated: nowStr,
                targetDate: newState.targetDate,
                auditSLocData: auditPayload,
              }),
            });
            const auditJson = await auditRes.json().catch(() => null);
            if (!auditRes.ok || !auditJson?.success) {
              syncErrors.push(`Gagal menyimpan data Audit SLoc: ${auditJson?.error || `HTTP ${auditRes.status}`}`);
            }
          })()
        );
      }

      if (hasProgressNC && newState.ncProgressData && newState.ncProgressData.length > 0) {
        const ncPayload = newState.ncProgressData;
        stage2Tasks.push(
          (async () => {
            const ncSave = await postItemsChunkedParallel({
              url: '/api/warehouse?module=nc_progress',
              items: ncPayload,
              progressLabel: 'Menyimpan Progres NC & Repair',
              buildBody: (chunk, chunkIndex, totalChunks) => ({
                snapshotKey,
                lastUpdated: nowStr,
                targetDate: newState.targetDate,
                chunkIndex,
                totalChunks,
                ncProgressData: chunk,
              }),
              onProgress,
            });
            if (!ncSave.ok) {
              syncErrors.push(`Gagal menyimpan data Progres NC & Repair ke server: ${ncSave.error}`);
            }
          })()
        );
      }

      if (stage2Tasks.length > 0) {
        await Promise.all(stage2Tasks);
      }

      clearWeeklyAnalyticsCache();
      setWeeklyRefreshKey((prev) => prev + 1);
      if (hasSTO) {
        clearStoHistoryCache();
        setStoHistoryRefreshKey((prev) => prev + 1);
      }

      // 2. Cache snapshot key dan state ke LocalStorage (Diisolasi agar aman dari QuotaExceededError)
      try {
        localStorage.setItem('spindo_selected_snapshot_key', snapshotKey);
      } catch {}
      try {
        // Omit modul besar (>1MB: STO, Audit SLoc, Progres NC) dari spindo_warehouse_saved_state agar tidak melampaui kuota 5MB LocalStorage
        const cacheableState = { ...mergedFullState, stoData: [], auditSLocData: [], ncProgressData: [] };
        localStorage.setItem('spindo_warehouse_saved_state', JSON.stringify(cacheableState));
      } catch (lsErr) {
        console.warn('LocalStorage quota exceeded (data tetap aman di server database):', lsErr);
      }
      try {
        sessionStorage.removeItem('spindo_sto_cache');
        if (nextStoData && nextStoData.length > 0) {
          sessionStorage.setItem(`spindo_sto_cache_${snapshotKey}`, JSON.stringify(nextStoData));
        } else {
          sessionStorage.removeItem(`spindo_sto_cache_${snapshotKey}`);
        }
      } catch {}
      if (nextAuditSLocData && nextAuditSLocData.length > 0) {
        try {
          sessionStorage.setItem(`spindo_audit_sloc_cache_${snapshotKey}`, JSON.stringify(nextAuditSLocData));
          sessionStorage.setItem('spindo_audit_sloc_cache', JSON.stringify(nextAuditSLocData));
        } catch {}
      }

      if (syncErrors.length > 0) {
        throw new Error(syncErrors.join('\n'));
      }

      setSaveSuccess(true);
      setTimeout(() => setSaveSuccess(false), 3000);
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      console.error('Failed to sync uploaded data to server:', err);
      throw new Error(errMsg);
    } finally {
      setIsSaving(false);
    }
  };

  const handleResetData = async () => {
    try {
      await Promise.all([
        fetch('/api/warehouse', { method: 'DELETE' }),
        fetch('/api/productivity', { method: 'DELETE' }),
      ]);
      clearProductivityCache();
      setProductivityRefreshKey((prev) => prev + 1);
      clearWeeklyAnalyticsCache();
      setWeeklyRefreshKey((prev) => prev + 1);
      clearStoHistoryCache();
      setStoHistoryRefreshKey((prev) => prev + 1);
    } catch (err) {
      console.error('Failed to reset warehouse and productivity data:', err);
    }

    try {
      localStorage.removeItem('spindo_selected_snapshot_key');
    } catch {}
    try {
      sessionStorage.removeItem('spindo_sto_cache');
      if (typeof window !== 'undefined') {
        Object.keys(sessionStorage).forEach((k) => {
          if (k.startsWith('spindo_sto_cache')) {
            sessionStorage.removeItem(k);
          }
        });
      }
    } catch {}
    try {
      sessionStorage.removeItem('spindo_audit_sloc_cache');
      if (typeof window !== 'undefined') {
        Object.keys(sessionStorage).forEach((k) => {
          if (k.startsWith('spindo_audit_sloc_cache')) {
            sessionStorage.removeItem(k);
          }
        });
      }
    } catch {}

    localStorage.removeItem('spindo_warehouse_saved_state');
    setSelectedSnapshotKey('latest');
    setLastUpdated('02.09.2026 - 07:31 WIB');
    setPipeCapacities(initialPipeCapacityData);
    setFastSlowData(initialFastSlowData);
    setCoilStripData(initialCoilStripData);
    setNcWarehouseData(initialNCWarehouseData);
    setNcItems(initialNCItems);
    setLooSTData(initialTop10LooAllAreaST);
    setLooLTData(initialTop10LooAllAreaLT);
    setUnfifoData(initialUnfifoData);
    setUnfifoCoilData([]);
    setUnfifoPipeData([]);
    setDamagedPackagingData(initialDamagedPackagingData);
    setIncomingPackagingData(initialIncomingPackagingData);
    setNcProgressData(initialNCProgressData);
    setStoData([]);
    setAuditSLocData([]);
    setCustomerBreakdown({});
    setIsCustomData(false);
  };

  const handleResetSnapshot = async (key: string) => {
    try {
      const res = await fetch(`/api/warehouse?key=${encodeURIComponent(key)}`, {
        method: 'DELETE'
      });
      const data = await res.json();
      if (data.success) {
        // Hapus juga data produktivitas tanggal terkait jika ada
        const snapDate = key.replace(/^snap_/, '');
        try {
          await fetch(`/api/productivity?date=${encodeURIComponent(snapDate)}`, { method: 'DELETE' });
          clearProductivityCache();
          setProductivityRefreshKey((prev) => prev + 1);
        } catch (prodErr) {
          console.warn('Failed to delete productivity for snapshot date:', prodErr);
        }
        clearWeeklyAnalyticsCache();
        setWeeklyRefreshKey((prev) => prev + 1);
        clearStoHistoryCache();
        setStoHistoryRefreshKey((prev) => prev + 1);

        const altKey = key.startsWith('snap_') ? key.replace('snap_', '') : `snap_${key}`;
        const listRes = await fetch('/api/warehouse?list=true', { cache: 'no-store' });
        const listJson = await listRes.json();
        const rawSnapshots: any[] = listJson?.snapshots || [];
        const remainingSnapshots = rawSnapshots.filter(
          (s: any) => s.snapshot_key !== key && s.snapshot_key !== altKey
        );

        if (remainingSnapshots.length === 0) {
          await handleResetData();
        } else {
          const nextKey = remainingSnapshots[0].snapshot_key;
          await loadSnapshotByKey(nextKey);
        }
      }
    } catch (err) {
      console.error('Failed to reset specific snapshot:', err);
    }
  };

  // Terapkan master kapasitas gudang terbaru ke data snapshot secara reaktif (anti-overwrite saat refresh / ganti snapshot)
  const effectivePipeCapacities = useMemo(
    () => applyPipeCapacityConfig(pipeCapacities, capacityConfig, hasLoadedCapacityConfig),
    [pipeCapacities, capacityConfig, hasLoadedCapacityConfig]
  );
  const effectiveCoilStripData = useMemo(
    () => applyCoilCapacityConfig(coilStripData, capacityConfig, hasLoadedCapacityConfig),
    [coilStripData, capacityConfig, hasLoadedCapacityConfig]
  );

  // Aggregated KPI numbers
  const totalStockPipa = effectivePipeCapacities.reduce((acc, curr) => acc + curr.stock, 0);
  const totalKapPipa = effectivePipeCapacities.reduce((acc, curr) => acc + curr.kapasitas, 0);
  const pipeUtilisasiPct = totalKapPipa > 0 ? (totalStockPipa / totalKapPipa) * 100 : 0;

  const totalCoilStripTon = effectiveCoilStripData.reduce((acc, curr) => acc + curr.totalTon, 0);
  const totalSlowMovingTon = fastSlowData.reduce((acc, curr) => acc + curr.slowTon, 0);
  const slowMovingPct = totalStockPipa > 0 ? (totalSlowMovingTon / totalStockPipa) * 100 : 0;
  const totalGradeETon = ncWarehouseData.reduce((acc, curr) => acc + curr.gradeE, 0);
  const totalGradeCTon = ncWarehouseData.reduce((acc, curr) => acc + curr.gradeC, 0);
  const totalNCTon = totalGradeETon + totalGradeCTon;
  const totalPipeUnfifoTon = unfifoPipeData.reduce((acc, curr) => acc + curr.tonase, 0);
  const totalPipeUnfifoQty = unfifoPipeData.reduce((acc, curr) => acc + curr.qtyBtg, 0);
  const totalLooSTTon = looSTData.reduce((acc, curr) => acc + curr.looTon, 0);

  // Unified list of customer names from all warehouse stock data
  const allStockCustomers = React.useMemo(() => {
    const set = new Set<string>();
    Object.values(customerBreakdown).forEach((arr) => {
      arr.forEach((c) => {
        if (c.customer) set.add(c.customer.trim());
      });
    });
    ncItems.forEach((i) => {
      if (i.customer) set.add(i.customer.trim());
    });
    looSTData.forEach((i) => {
      if (i.customer) set.add(i.customer.trim());
    });
    looLTData.forEach((i) => {
      if (i.customer) set.add(i.customer.trim());
    });
    unfifoPipeData.forEach((i) => {
      if (i.customer) set.add(i.customer.trim());
    });
    damagedPackagingData.forEach((i) => {
      if (i.customer) set.add(i.customer.trim());
    });
    incomingPackagingData.forEach((i) => {
      if (i.customer) set.add(i.customer.trim());
    });
    return Array.from(set).filter(Boolean).sort();
  }, [customerBreakdown, ncItems, looSTData, looLTData, unfifoPipeData, damagedPackagingData, incomingPackagingData]);

  // Evaluate user role permissions dynamically
  const userPermissions: RolePermissions = useMemo(() => {
    if (!currentUser) return DEFAULT_STAFF_PERMISSIONS;
    if (currentUser.role === 'admin') return DEFAULT_ADMIN_PERMISSIONS;

    // 1. Cek dari systemRoles state
    const matchedFromState = systemRoles.find((r) => r.key.toLowerCase() === currentUser.role.toLowerCase());
    if (matchedFromState && matchedFromState.permissions) {
      return matchedFromState.permissions;
    }

    // 2. Cek dari currentUser session
    if (currentUser.permissions) return currentUser.permissions;

    // 3. Cek dari localStorage cache
    try {
      const savedRolesStr = localStorage.getItem('spindo_custom_roles');
      if (savedRolesStr) {
        const savedRoles: CustomRole[] = JSON.parse(savedRolesStr);
        const matched = savedRoles.find((r) => r.key.toLowerCase() === currentUser.role.toLowerCase());
        if (matched && matched.permissions) return matched.permissions;
      }
    } catch {}

    return DEFAULT_STAFF_PERMISSIONS;
  }, [currentUser, systemRoles]);

  const canManageUsers = currentUser?.role === 'admin' || Boolean(userPermissions.canManageUsers);
  const canUploadSAP =
    currentUser?.role === 'admin' ||
    Boolean(
      userPermissions.canUploadPipe ||
      userPermissions.canUploadCoil ||
      userPermissions.canUploadLoo ||
      userPermissions.canUploadDamagedPkg ||
      userPermissions.canUploadIncomingPkg ||
      userPermissions.canUploadProgressNC ||
      userPermissions.canUploadSTO ||
      userPermissions.canUploadAuditSLoc ||
      userPermissions.canUploadProductivity ||
      userPermissions.canUploadSAP
    );
  const canCustomizeLayout = currentUser?.role === 'admin' || Boolean(userPermissions.canCustomizeLayout);
  const canEditIncomingPkg = currentUser?.role === 'admin' || Boolean(userPermissions.canEditIncomingPkg);
  const canEditDamagedPkg = currentUser?.role === 'admin' || Boolean(userPermissions.canEditDamagedPkg);
  const canEditProgressNC = currentUser?.role === 'admin' || Boolean(userPermissions.canEditProgressNC);
  const viewCapacitySettings = currentUser?.role === 'admin' || Boolean(userPermissions.viewCapacitySettings);
  const canManageCapacity = currentUser?.role === 'admin' || Boolean(userPermissions.canManageCapacity);
  const canUploadProductivity = hasProductivityUploadPermission(currentUser?.role, userPermissions);
  const { viewBackupArchive, canManageBackup } = resolveBackupPermissions(currentUser?.role, userPermissions);
  const isEditable = canManageUsers || canUploadSAP;

  // Master definition of all possible menu items with their required permission keys
  const allDashboardMenuItems = useMemo(() => [
    { id: 'capacity', label: 'Stock Pipa vs Kapasitas', icon: Layers, desc: '% Terisi & Free Stock', permKey: 'viewCapacity' },
    { id: 'fastslow', label: 'Fast vs Slow Moving', icon: Clock, desc: 'Analisis PASM Pipa', permKey: 'viewFastSlow' },
    { id: 'coilstrip', label: 'Coil & Strip', icon: Disc, desc: 'Bahan Baku Induk', permKey: 'viewCoilStrip' },
    { id: 'nc', label: 'Stock NC', icon: ShieldAlert, desc: 'Grade E & Mutu C', permKey: 'viewNC' },
    { id: 'nc_progress', label: 'Progres NC & Repair', icon: GitFork, desc: 'MVT 309, 261 & 101', permKey: 'viewProgressNC' },
    { id: 'sto', label: 'Stock Opname (STO)', icon: ClipboardCheck, desc: 'Rekonsiliasi Actual vs SAP', permKey: 'viewSTO' },
    { id: 'audit_sloc', label: 'Audit SLoc Harian', icon: MapPinCheck, desc: 'Rekonsiliasi Fisik SLoc vs SAP', permKey: 'viewAuditSLoc' },
    { id: 'productivity', label: 'Produktivitas Gudang', icon: Users, desc: 'Analisa Manpower & Tonase MB51', permKey: 'viewProductivity' },
    { id: 'weekly_analytics', label: 'Analisis Mingguan', icon: BarChart3, desc: 'Evaluasi & Tren Lintas Menu', permKey: 'viewWeeklyAnalytics' },
    { id: 'unfifo', label: 'UNFIFO', icon: RefreshCcw, desc: 'Audit Alur Pengeluaran', permKey: 'viewUnfifo' },
    { id: 'loo', label: 'Stock Pipa vs LOO', icon: TrendingUp, desc: 'Pemenuhan Target LOO', permKey: 'viewLoo' },
    { id: 'packaging', label: 'Data Packaging Rusak', icon: PackageX, desc: 'Temuan & Status Repack', permKey: 'viewDamagedPkg' },
  ] as const, []);

  // Filter dashboard menu items dynamically strictly based on role permissions
  const dashboardMenuItems = useMemo(() => {
    return allDashboardMenuItems.filter((item) => {
      if (currentUser?.role === 'admin') return true;
      if (item.permKey === 'viewProductivity' && userPermissions.viewProductivity === undefined) return true;
      if (item.permKey === 'viewWeeklyAnalytics' && userPermissions.viewWeeklyAnalytics === undefined) return true;
      return Boolean(userPermissions[item.permKey as keyof RolePermissions]);
    });
  }, [allDashboardMenuItems, currentUser, userPermissions]);

  const allOperationalMenuItems = useMemo(() => [
    { id: 'incoming_pkg', label: 'Audit Harian Packaging', icon: PackageCheck, desc: 'Audit Mutasi & Kondisi RTP', permKey: 'viewIncomingPkg' },
    { id: 'pkg_master', label: 'Standar Buffer Stock', icon: Boxes, desc: 'Standar Kebutuhan & Master Box RTP', permKey: 'viewIncomingPkg' },
  ] as const, []);

  // Filter operational menu items dynamically based on role permissions
  const operationalMenuItems = useMemo(() => {
    return allOperationalMenuItems.filter((item) => {
      if (currentUser?.role === 'admin') return true;
      return Boolean(userPermissions[item.permKey as keyof RolePermissions]);
    });
  }, [allOperationalMenuItems, currentUser, userPermissions]);

  // Compute all available tabs allowed for current user
  const availableTabs = useMemo(() => {
    const tabs: TabType[] = [];
    dashboardMenuItems.forEach((i) => tabs.push(i.id as TabType));
    operationalMenuItems.forEach((i) => tabs.push(i.id as TabType));
    if (viewCapacitySettings) tabs.push('capacity_settings');
    if (canManageUsers) tabs.push('users');
    if (viewBackupArchive) tabs.push('backup_archive');
    return tabs;
  }, [dashboardMenuItems, operationalMenuItems, viewCapacitySettings, canManageUsers, viewBackupArchive]);

  // Handler simpan master kapasitas gudang (Pipa & Coil)
  const handleSaveCapacityConfig = async (newConfig: WarehouseCapacityConfig) => {
    setCapacityConfig(newConfig);
    setHasLoadedCapacityConfig(true);
    try {
      localStorage.setItem('spindo_warehouse_capacity_config', JSON.stringify(newConfig));
    } catch {}

    // Persist ke API settings (SQLite & Supabase)
    try {
      await fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          key: 'warehouse_capacity_config',
          value: newConfig
        })
      });
    } catch (err) {
      console.error('Failed to persist capacity config to settings API:', err);
    }
  };

  // If active tab is not allowed for current role, automatically redirect to first permitted tab
  useEffect(() => {
    if (currentUser && availableTabs.length > 0 && !availableTabs.includes(activeTab)) {
      setActiveTab(availableTabs[0]);
      try {
        localStorage.setItem('spindo_active_tab', availableTabs[0]);
      } catch {}
    }
  }, [availableTabs, activeTab, currentUser]);

  if (isAuthChecking) {
    return (
      <div className="min-h-screen w-full bg-[#f4f2ef] flex items-center justify-center font-sans text-xs font-semibold text-[#1e4a3c] gap-2.5">
        <span className="h-2.5 w-2.5 rounded-full bg-[#006041] animate-pulse" />
        <span>Memeriksa sesi login...</span>
      </div>
    );
  }

  if (!currentUser) {
    return <LoginPage onLogin={handleLogin} />;
  }

  return (
    <HeaderExportProvider>
    <div className="min-h-screen text-[#222126] bg-[#f4f2ef] flex flex-col font-sans selection:bg-[#006041] selection:text-white">
      {/* Navbar Component */}
      <Navbar
        lastUpdated={lastUpdated}
        onOpenUpload={() => {
          if (canUploadSAP) setIsUploadOpen(true);
        }}
        onResetData={handleResetData}
        onResetSnapshot={handleResetSnapshot}
        onSaveData={handleSaveData}
        onSelectSnapshot={loadSnapshotByKey}
        isCustomizingLayout={canCustomizeLayout ? isCustomizingLayout : false}
        onToggleCustomizeLayout={canCustomizeLayout ? () => setIsCustomizingLayout(!isCustomizingLayout) : undefined}
        isSaving={isSaving}
        saveSuccess={saveSuccess}
        isCustomData={isCustomData}
        selectedSnapshotKey={selectedSnapshotKey}
        isSidebarOpen={isSidebarOpen}
        onToggleSidebar={toggleSidebar}
        onToggleMobileSidebar={() => setIsMobileSidebarOpen(true)}
        currentUser={currentUser}
        onLogout={handleLogout}
      />

      {/* Mobile Drawer Navigation (Fore soft mint-porcelain slide drawer) */}
      {isMobileSidebarOpen && (
        <div className="fixed inset-0 z-50 flex md:hidden">
          <div
            className="fixed inset-0 bg-[#18191f]/45 backdrop-blur-xs transition-opacity animate-in fade-in duration-150"
            onClick={() => setIsMobileSidebarOpen(false)}
          />
          <div className="relative flex w-full max-w-xs flex-1 flex-col bg-[#faf8f5] p-4 shadow-2xl overflow-y-auto space-y-4 animate-in slide-in-from-left duration-200 border-r border-[#e6e2db]">
            <div className="flex items-center justify-between border-b border-[#e6e2db] pb-3.5">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 items-center justify-center rounded-xl bg-white px-2 py-1 border border-[#e6e2db] shrink-0">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src="/spindo-logo.png"
                    alt="SPINDO Logo"
                    className="h-6 w-auto object-contain"
                  />
                </div>
                <span className="text-xs font-extrabold tracking-[0.12em] text-[#006041] uppercase">Menu Sistem</span>
              </div>
              <button
                type="button"
                onClick={() => setIsMobileSidebarOpen(false)}
                className="h-8 w-8 rounded-full flex items-center justify-center text-[#787470] hover:text-[#006041] hover:bg-[#e7f0ee] transition-colors cursor-pointer"
                title="Tutup Menu"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Section 1: Monitoring Gudang (Mobile) */}
            {dashboardMenuItems.length > 0 && (
              <div className="space-y-1.5">
                <div className="px-3 text-[10px] font-bold uppercase tracking-[0.16em] text-[#7f8a45]">
                  Monitoring Gudang
                </div>
                <nav className="space-y-1">
                  {dashboardMenuItems.map((item) => {
                    const Icon = item.icon;
                    const isActive = activeTab === item.id;
                    return (
                      <button
                        key={item.id}
                        onClick={() => {
                          handleSelectTab(item.id);
                          setIsMobileSidebarOpen(false);
                        }}
                        className={cn(
                          "w-full flex items-center justify-between px-3.5 py-2.5 rounded-full text-[13px] transition-all text-left cursor-pointer",
                          isActive
                            ? "bg-[#006041] text-white shadow-[0_6px_16px_-6px_rgba(0,96,65,0.5)] font-bold"
                            : "text-[#3d3c42] hover:bg-[#e7f0ee] hover:text-[#006041] font-semibold"
                        )}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <Icon className={cn("h-4 w-4 shrink-0", isActive ? "text-[#d0d784]" : "text-[#787470]")} strokeWidth={isActive ? 2.2 : 1.9} />
                          <span className="truncate leading-normal">{item.label}</span>
                        </div>
                      </button>
                    );
                  })}
                </nav>
              </div>
            )}

            {/* Section 2: Operasional & Input Data (Mobile) */}
            {operationalMenuItems.length > 0 && (
              <div className="pt-3 border-t border-[#e6e2db] space-y-1.5">
                <div className="px-3 text-[10px] font-bold uppercase tracking-[0.16em] text-[#7f8a45]">
                  Operasional
                </div>
                <nav className="space-y-1">
                  {operationalMenuItems.map((item) => {
                    const Icon = item.icon;
                    const isActive = activeTab === item.id;
                    return (
                      <button
                        key={item.id}
                        onClick={() => {
                          handleSelectTab(item.id);
                          setIsMobileSidebarOpen(false);
                        }}
                        className={cn(
                          "w-full flex items-center justify-between px-3.5 py-2.5 rounded-full text-[13px] transition-all text-left cursor-pointer",
                          isActive
                            ? "bg-[#006041] text-white shadow-[0_6px_16px_-6px_rgba(0,96,65,0.5)] font-bold"
                            : "text-[#3d3c42] hover:bg-[#e7f0ee] hover:text-[#006041] font-semibold"
                        )}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <Icon className={cn("h-4 w-4 shrink-0", isActive ? "text-[#d0d784]" : "text-[#787470]")} strokeWidth={isActive ? 2.2 : 1.9} />
                          <span className="truncate leading-normal">{item.label}</span>
                        </div>
                      </button>
                    );
                  })}
                </nav>
              </div>
            )}

            {/* Menu Kelola Data & Hak Akses: Mobile */}
            {(canUploadSAP || canManageUsers || viewCapacitySettings || viewBackupArchive) && (
              <div className="pt-3 border-t border-[#e6e2db] space-y-1.5">
                <div className="px-3 text-[10px] font-bold uppercase tracking-[0.16em] text-[#7f8a45]">
                  Pengaturan &amp; Data
                </div>
                <div className="space-y-1">
                  {canUploadSAP && (
                    <button
                      type="button"
                      onClick={() => {
                        setIsUploadOpen(true);
                        setIsMobileSidebarOpen(false);
                      }}
                      className="w-full flex items-center justify-between px-3.5 py-2.5 rounded-full text-[13px] font-semibold text-[#3d3c42] hover:bg-[#e7f0ee] hover:text-[#006041] transition-all cursor-pointer"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <Upload className="h-4 w-4 text-[#006041] shrink-0" strokeWidth={2} />
                        <span className="truncate leading-normal">Upload Raw Data SAP</span>
                      </div>
                    </button>
                  )}

                  {viewCapacitySettings && (
                    <button
                      type="button"
                      onClick={() => {
                        handleSelectTab('capacity_settings');
                        setIsMobileSidebarOpen(false);
                      }}
                      className={cn(
                        "w-full flex items-center justify-between px-3.5 py-2.5 rounded-full text-[13px] transition-all cursor-pointer",
                        activeTab === 'capacity_settings'
                          ? "bg-[#006041] text-white shadow-[0_6px_16px_-6px_rgba(0,96,65,0.5)] font-bold"
                          : "text-[#3d3c42] hover:bg-[#e7f0ee] hover:text-[#006041] font-semibold"
                      )}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <SlidersHorizontal className={cn("h-4 w-4 shrink-0", activeTab === 'capacity_settings' ? "text-[#d0d784]" : "text-[#787470]")} strokeWidth={activeTab === 'capacity_settings' ? 2.2 : 1.9} />
                        <span className="truncate leading-normal">Master Kapasitas</span>
                      </div>
                    </button>
                  )}

                  {canManageUsers && (
                    <button
                      type="button"
                      onClick={() => {
                        handleSelectTab('users');
                        setIsMobileSidebarOpen(false);
                      }}
                      className={cn(
                        "w-full flex items-center justify-between px-3.5 py-2.5 rounded-full text-[13px] transition-all cursor-pointer",
                        activeTab === 'users'
                          ? "bg-[#006041] text-white shadow-[0_6px_16px_-6px_rgba(0,96,65,0.5)] font-bold"
                          : "text-[#3d3c42] hover:bg-[#e7f0ee] hover:text-[#006041] font-semibold"
                      )}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <Users className={cn("h-4 w-4 shrink-0", activeTab === 'users' ? "text-[#d0d784]" : "text-[#787470]")} strokeWidth={activeTab === 'users' ? 2.2 : 1.9} />
                        <span className="truncate leading-normal">Kelola Pengguna</span>
                      </div>
                    </button>
                  )}

                  {viewBackupArchive && (
                    <button
                      type="button"
                      onClick={() => {
                        handleSelectTab('backup_archive');
                        setIsMobileSidebarOpen(false);
                      }}
                      className={cn(
                        "w-full flex items-center justify-between px-3.5 py-2.5 rounded-full text-[13px] transition-all cursor-pointer",
                        activeTab === 'backup_archive'
                          ? "bg-[#006041] text-white shadow-[0_6px_16px_-6px_rgba(0,96,65,0.5)] font-bold"
                          : "text-[#3d3c42] hover:bg-[#e7f0ee] hover:text-[#006041] font-semibold"
                      )}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <Database className={cn("h-4 w-4 shrink-0", activeTab === 'backup_archive' ? "text-[#d0d784]" : "text-[#787470]")} strokeWidth={activeTab === 'backup_archive' ? 2.2 : 1.9} />
                        <span className="truncate leading-normal">Backup &amp; Arsip Data</span>
                      </div>
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Mobile User Profile Footer */}
            <div className="pt-3 border-t border-[#e6e2db] mt-auto">
              <div className="p-2.5 rounded-2xl bg-white border border-[#e6e2db] flex items-center justify-between gap-2.5">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="h-8 w-8 rounded-full bg-[#006041] text-white flex items-center justify-center font-extrabold text-xs shrink-0">
                    {currentUser.name.charAt(0).toUpperCase()}
                  </div>
                  <div className="min-w-0">
                    <div className="font-bold text-[#1a4034] text-xs truncate leading-snug">{currentUser.name}</div>
                    <div className="text-[11px] text-[#787470] truncate leading-snug">
                      {currentUser.role === 'admin' ? 'Administrator' : 'Staff Operasional'}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="p-1.5 rounded-full hover:bg-rose-50 text-[#9d9992] hover:text-rose-600 transition-colors cursor-pointer shrink-0"
                  title="Keluar"
                >
                  <LogOut className="h-4 w-4" strokeWidth={2} />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Main Layout Container with Sidebar */}
      <div className="flex-1 flex w-full mx-auto px-3 sm:px-6 lg:px-8 2xl:px-10 py-6 gap-6">
        {/* Fore Organic Floating Sidebar (Expandable / Collapsible Rail) */}
        <aside
          className={cn(
            "shrink-0 hidden md:flex flex-col transition-all duration-200",
            isSidebarOpen ? "w-66" : "w-15"
          )}
        >
          {isSidebarOpen ? (
            /* FULL SIDEBAR (w-66) */
            <div className="rounded-[22px] border border-[#e8e4dd] bg-white p-4 shadow-[0_2px_10px_rgba(0,0,0,0.04)] space-y-4 sticky top-[90px]">

              {/* Sidebar Header */}
              <div className="flex items-center justify-between px-2.5 pb-2.5 border-b border-[#efece6]">
                <span className="text-[10.5px] font-extrabold uppercase tracking-[0.18em] text-[#1e4a3c]">
                  Menu Navigasi
                </span>
                <button
                  type="button"
                  onClick={toggleSidebar}
                  className="p-1.5 rounded-full text-[#787470] hover:text-[#006041] hover:bg-[#e7f0ee] transition-colors cursor-pointer"
                  title="Kecilkan Sidebar (Ctrl+B)"
                >
                  <PanelLeftClose className="h-4 w-4" strokeWidth={2} />
                </button>
              </div>

              {/* Menu Section 1: Monitoring Gudang */}
              {dashboardMenuItems.length > 0 && (
                <div className="space-y-1.5">
                  <div className="px-3 text-[10px] font-bold uppercase tracking-[0.16em] text-[#7f8a45]">
                    Monitoring Gudang
                  </div>
                  <nav className="space-y-1">
                    {dashboardMenuItems.map((item) => {
                      const Icon = item.icon;
                      const isActive = activeTab === item.id;
                      return (
                        <button
                          key={item.id}
                          id={`sidebar-${item.id}`}
                          onClick={() => handleSelectTab(item.id)}
                          className={cn(
                            "w-full flex items-center justify-between px-3.5 py-2.5 rounded-full text-[13px] transition-all text-left cursor-pointer group",
                            isActive
                              ? "bg-[#006041] text-white shadow-[0_6px_18px_-6px_rgba(0,96,65,0.5)] font-bold"
                              : "text-[#4a4950] hover:bg-[#e7f0ee] hover:text-[#006041] font-semibold"
                          )}
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <Icon
                              className={cn(
                                "h-4 w-4 shrink-0 transition-colors",
                                isActive ? "text-[#d0d784]" : "text-[#8c8882] group-hover:text-[#006041]"
                              )}
                              strokeWidth={isActive ? 2.2 : 1.9}
                            />
                            <span className="truncate leading-normal">
                              {item.label}
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </nav>
                </div>
              )}

              {/* Menu Section 2: Operasional & Input Data (Desktop) */}
              {operationalMenuItems.length > 0 && (
                <div className="pt-3 border-t border-[#efece6] space-y-1.5">
                  <div className="px-3 text-[10px] font-bold uppercase tracking-[0.16em] text-[#7f8a45]">
                    Operasional
                  </div>
                  <nav className="space-y-1">
                    {operationalMenuItems.map((item) => {
                      const Icon = item.icon;
                      const isActive = activeTab === item.id;
                      return (
                        <button
                          key={item.id}
                          id={`sidebar-${item.id}`}
                          onClick={() => handleSelectTab(item.id)}
                          className={cn(
                            "w-full flex items-center justify-between px-3.5 py-2.5 rounded-full text-[13px] transition-all text-left cursor-pointer group",
                            isActive
                              ? "bg-[#006041] text-white shadow-[0_6px_18px_-6px_rgba(0,96,65,0.5)] font-bold"
                              : "text-[#4a4950] hover:bg-[#e7f0ee] hover:text-[#006041] font-semibold"
                          )}
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <Icon
                              className={cn(
                                "h-4 w-4 shrink-0 transition-colors",
                                isActive ? "text-[#d0d784]" : "text-[#8c8882] group-hover:text-[#006041]"
                              )}
                              strokeWidth={isActive ? 2.2 : 1.9}
                            />
                            <span className="truncate leading-normal">
                              {item.label}
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </nav>
                </div>
              )}

              {/* Menu Kelola Data & Hak Akses: Desktop */}
              {(canUploadSAP || canManageUsers || viewCapacitySettings || viewBackupArchive) && (
                <div className="pt-3 border-t border-[#efece6] space-y-1.5">
                  <div className="px-3 text-[10px] font-bold uppercase tracking-[0.16em] text-[#7f8a45]">
                    Pengaturan &amp; Data
                  </div>
                  <div className="space-y-1">
                    {canUploadSAP && (
                      <button
                        type="button"
                        onClick={() => setIsUploadOpen(true)}
                        className="w-full flex items-center justify-between px-3.5 py-2.5 rounded-full text-[13px] font-semibold text-[#4a4950] hover:bg-[#e7f0ee] hover:text-[#006041] transition-all text-left cursor-pointer group"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <Upload className="h-4 w-4 text-[#8c8882] group-hover:text-[#006041] shrink-0 transition-colors" strokeWidth={1.9} />
                          <span className="truncate leading-normal">Upload Raw Data SAP</span>
                        </div>
                      </button>
                    )}

                    {viewCapacitySettings && (
                      <button
                        type="button"
                        id="sidebar-capacity-settings"
                        onClick={() => handleSelectTab('capacity_settings')}
                        className={cn(
                          "w-full flex items-center justify-between px-3.5 py-2.5 rounded-full text-[13px] transition-all text-left cursor-pointer group",
                          activeTab === 'capacity_settings'
                            ? "bg-[#006041] text-white shadow-[0_6px_18px_-6px_rgba(0,96,65,0.5)] font-bold"
                            : "text-[#4a4950] hover:bg-[#e7f0ee] hover:text-[#006041] font-semibold"
                        )}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <SlidersHorizontal className={cn("h-4 w-4 shrink-0 transition-colors", activeTab === 'capacity_settings' ? "text-[#d0d784]" : "text-[#8c8882] group-hover:text-[#006041]")} strokeWidth={activeTab === 'capacity_settings' ? 2.2 : 1.9} />
                          <span className="truncate leading-normal">Master Kapasitas</span>
                        </div>
                      </button>
                    )}

                    {canManageUsers && (
                      <button
                        type="button"
                        id="sidebar-users"
                        onClick={() => handleSelectTab('users')}
                        className={cn(
                          "w-full flex items-center justify-between px-3.5 py-2.5 rounded-full text-[13px] transition-all text-left cursor-pointer group",
                          activeTab === 'users'
                            ? "bg-[#006041] text-white shadow-[0_6px_18px_-6px_rgba(0,96,65,0.5)] font-bold"
                            : "text-[#4a4950] hover:bg-[#e7f0ee] hover:text-[#006041] font-semibold"
                        )}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <Users className={cn("h-4 w-4 shrink-0 transition-colors", activeTab === 'users' ? "text-[#d0d784]" : "text-[#8c8882] group-hover:text-[#006041]")} strokeWidth={activeTab === 'users' ? 2.2 : 1.9} />
                          <span className="truncate leading-normal">Kelola Pengguna</span>
                        </div>
                      </button>
                    )}

                    {viewBackupArchive && (
                      <button
                        type="button"
                        id="sidebar-backup-archive"
                        onClick={() => handleSelectTab('backup_archive')}
                        className={cn(
                          "w-full flex items-center justify-between px-3.5 py-2.5 rounded-full text-[13px] transition-all text-left cursor-pointer group",
                          activeTab === 'backup_archive'
                            ? "bg-[#006041] text-white shadow-[0_6px_18px_-6px_rgba(0,96,65,0.5)] font-bold"
                            : "text-[#4a4950] hover:bg-[#e7f0ee] hover:text-[#006041] font-semibold"
                        )}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <Database className={cn("h-4 w-4 shrink-0 transition-colors", activeTab === 'backup_archive' ? "text-[#d0d784]" : "text-[#8c8882] group-hover:text-[#006041]")} strokeWidth={activeTab === 'backup_archive' ? 2.2 : 1.9} />
                          <span className="truncate leading-normal">Backup &amp; Arsip Data</span>
                        </div>
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* User Profile Snippet in Sidebar Footer */}
              <div className="pt-3 border-t border-[#efece6]">
                <div className="p-2.5 rounded-2xl bg-[#f4f2ef] border border-[#e6e2db] flex items-center justify-between gap-2.5 hover:border-[#006041]/30 transition-colors">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="h-8 w-8 rounded-full bg-[#006041] text-white flex items-center justify-center font-extrabold text-xs shrink-0">
                      {currentUser.name.charAt(0).toUpperCase()}
                    </div>
                    <div className="min-w-0">
                      <div className="font-bold text-[#1a4034] text-xs truncate leading-snug">
                        {currentUser.name}
                      </div>
                      <div className="text-[11px] text-[#787470] truncate leading-snug">
                        {currentUser.role === 'admin' ? 'Administrator' : 'Staff Operasional'}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleLogout}
                    className="p-1.5 rounded-full hover:bg-rose-50 text-[#9d9992] hover:text-rose-600 transition-colors cursor-pointer shrink-0"
                    title="Keluar / Ganti Akun"
                  >
                    <LogOut className="h-4 w-4" strokeWidth={2} />
                  </button>
                </div>
              </div>
            </div>
          ) : (
            /* COMPACT ICON RAIL (w-15) */
            <div className="rounded-[22px] border border-[#e8e4dd] bg-white p-2.5 shadow-[0_2px_10px_rgba(0,0,0,0.04)] flex flex-col items-center gap-2 sticky top-[90px]">
              {/* Expand Toggle */}
              <button
                type="button"
                onClick={toggleSidebar}
                className="h-9 w-9 flex items-center justify-center rounded-full text-[#787470] hover:text-[#006041] hover:bg-[#e7f0ee] transition-all cursor-pointer"
                title="Perluas Sidebar (Ctrl+B)"
              >
                <PanelLeftOpen className="h-4 w-4" strokeWidth={2} />
              </button>

              <div className="w-6 h-[1px] bg-[#efece6]" />

              {/* Dashboard Items */}
              <div className="space-y-1.5 w-full flex flex-col items-center">
                {dashboardMenuItems.map((item) => {
                  const Icon = item.icon;
                  const isActive = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      onClick={() => handleSelectTab(item.id)}
                      className={cn(
                        "h-9 w-9 flex items-center justify-center rounded-full transition-all cursor-pointer",
                        isActive
                          ? "bg-[#006041] text-[#d0d784] shadow-sm font-bold"
                          : "text-[#787470] hover:bg-[#e7f0ee] hover:text-[#006041]"
                      )}
                      title={item.label}
                    >
                      <Icon className="h-4 w-4 shrink-0" strokeWidth={isActive ? 2.2 : 1.9} />
                    </button>
                  );
                })}
              </div>

              {/* Operational Items */}
              {operationalMenuItems.length > 0 && (
                <>
                  <div className="w-6 h-[1px] bg-[#efece6]" />
                  <div className="space-y-1.5 w-full flex flex-col items-center">
                    {operationalMenuItems.map((item) => {
                      const Icon = item.icon;
                      const isActive = activeTab === item.id;
                      return (
                        <button
                          key={item.id}
                          onClick={() => handleSelectTab(item.id)}
                          className={cn(
                            "h-9 w-9 flex items-center justify-center rounded-full transition-all cursor-pointer",
                            isActive
                              ? "bg-[#006041] text-[#d0d784] shadow-sm font-bold"
                              : "text-[#787470] hover:bg-[#e7f0ee] hover:text-[#006041]"
                          )}
                          title={`${item.label} (Input RTP)`}
                        >
                          <Icon className="h-4 w-4 shrink-0" strokeWidth={isActive ? 2.2 : 1.9} />
                        </button>
                      );
                    })}
                  </div>
                </>
              )}

              {/* Admin Tools */}
              {(canUploadSAP || canManageUsers || viewCapacitySettings || viewBackupArchive) && (
                <>
                  <div className="w-6 h-[1px] bg-[#efece6]" />
                  <div className="space-y-1.5 w-full flex flex-col items-center">
                    {canUploadSAP && (
                      <button
                        type="button"
                        onClick={() => setIsUploadOpen(true)}
                        className="h-9 w-9 flex items-center justify-center rounded-full text-[#787470] hover:bg-[#e7f0ee] hover:text-[#006041] transition-all cursor-pointer"
                        title="Upload Raw Data SAP"
                      >
                        <Upload className="h-4 w-4" strokeWidth={1.9} />
                      </button>
                    )}
                    {viewCapacitySettings && (
                      <button
                        type="button"
                        onClick={() => handleSelectTab('capacity_settings')}
                        className={cn(
                          "h-9 w-9 flex items-center justify-center rounded-full transition-all cursor-pointer",
                          activeTab === 'capacity_settings'
                            ? "bg-[#006041] text-[#d0d784] shadow-sm font-bold"
                            : "text-[#787470] hover:bg-[#e7f0ee] hover:text-[#006041]"
                        )}
                        title="Master Kapasitas Gudang (Pipa & Coil)"
                      >
                        <SlidersHorizontal className="h-4 w-4" strokeWidth={activeTab === 'capacity_settings' ? 2.2 : 1.9} />
                      </button>
                    )}
                    {canManageUsers && (
                      <button
                        type="button"
                        onClick={() => handleSelectTab('users')}
                        className={cn(
                          "h-9 w-9 flex items-center justify-center rounded-full transition-all cursor-pointer",
                          activeTab === 'users'
                            ? "bg-[#006041] text-[#d0d784] shadow-sm font-bold"
                            : "text-[#787470] hover:bg-[#e7f0ee] hover:text-[#006041]"
                        )}
                        title="Kelola Pengguna & Roles"
                      >
                        <Users className="h-4 w-4" strokeWidth={activeTab === 'users' ? 2.2 : 1.9} />
                      </button>
                    )}
                    {viewBackupArchive && (
                      <button
                        type="button"
                        onClick={() => handleSelectTab('backup_archive')}
                        className={cn(
                          "h-9 w-9 flex items-center justify-center rounded-full transition-all cursor-pointer",
                          activeTab === 'backup_archive'
                            ? "bg-[#006041] text-[#d0d784] shadow-sm font-bold"
                            : "text-[#787470] hover:bg-[#e7f0ee] hover:text-[#006041]"
                        )}
                        title="Backup & Arsip Bulanan"
                      >
                        <Database className="h-4 w-4" strokeWidth={activeTab === 'backup_archive' ? 2.2 : 1.9} />
                      </button>
                    )}
                  </div>
                </>
              )}

              {/* User Avatar */}
              <div className="w-6 h-[1px] bg-[#efece6] mt-auto" />
              <div
                className="h-8 w-8 rounded-full bg-[#006041] text-white flex items-center justify-center font-extrabold text-xs shrink-0"
                title={`${currentUser.name} (${currentUser.role})`}
              >
                {currentUser.name.charAt(0).toUpperCase()}
              </div>
            </div>
          )}
        </aside>

        {/* Content Area */}
        <main className="flex-1 min-w-0 space-y-6">
          {/* Executive Overview KPI Cards (Hidden based on preference) */}
          {/* <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
            <MetricCard
              title="Stock Pipa"
              value={formatTon(totalStockPipa, { showUnit: true })}
              description={`Terisi ${formatPercent(pipeUtilisasiPct)}`}
              icon={Boxes}
              variant="blue"
            />
            <MetricCard
              title="Slow Moving"
              value={formatTon(totalSlowMovingTon, { showUnit: true })}
              description={`${formatPercent(slowMovingPct)} dari total stock`}
              icon={Clock}
              variant={slowMovingPct > 35 ? 'warning' : 'default'}
            />
            <MetricCard
              title="Stock NC"
              value={formatTon(totalNCTon, { showUnit: true })}
              description="Grade E & C"
              icon={ShieldAlert}
              variant={totalNCTon > 300 ? 'warning' : 'default'}
            />
            <MetricCard
              title="Coil & Strip"
              value={formatTon(totalCoilStripTon, { showUnit: true })}
              description="Raw Material"
              icon={Disc}
              variant="blue"
            />
            <MetricCard
              title="Pipa UNFIFO"
              value={formatTon(totalPipeUnfifoTon, { showUnit: true })}
              description={`${unfifoPipeData.length} Item Pipa`}
              icon={RefreshCcw}
              variant={unfifoPipeData.length > 0 ? 'warning' : 'default'}
            />
            <MetricCard
              title="Top LOO ST"
              value={formatTon(totalLooSTTon, { showUnit: true })}
              description="Target Order Terbuka"
              icon={TrendingUp}
              variant="blue"
            />
          </div> */}

          {/* Active Tab View */}
          <div className="space-y-6">
            {activeTab === 'capacity' && (currentUser.role === 'admin' || userPermissions.viewCapacity) && (
              <PipeCapacityView
                data={effectivePipeCapacities}
                selectedGudang={selectedGudangFilter}
                onSelectGudang={setSelectedGudangFilter}
                customerBreakdown={customerBreakdown}
                isCustomizing={canCustomizeLayout ? isCustomizingLayout : false}
                onNavigateToWeekly={handleNavigateToWeekly}
              />
            )}

            {activeTab === 'fastslow' && (currentUser.role === 'admin' || userPermissions.viewFastSlow) && (
              <FastSlowView
                data={fastSlowData}
                pipeData={unfifoPipeData}
                pipeCapacities={effectivePipeCapacities}
                isCustomizing={canCustomizeLayout ? isCustomizingLayout : false}
                onNavigateToWeekly={handleNavigateToWeekly}
              />
            )}

            {activeTab === 'coilstrip' && (currentUser.role === 'admin' || userPermissions.viewCoilStrip) && (
              <CoilStripView
                data={effectiveCoilStripData}
                isCustomizing={canCustomizeLayout ? isCustomizingLayout : false}
                onNavigateToWeekly={handleNavigateToWeekly}
              />
            )}

            {activeTab === 'nc' && (currentUser.role === 'admin' || userPermissions.viewNC) && (
              <NCQualityView
                ncWarehouseData={ncWarehouseData}
                ncItems={ncItems}
                pipeCapacities={effectivePipeCapacities}
                isCustomizing={canCustomizeLayout ? isCustomizingLayout : false}
                onNavigateToWeekly={handleNavigateToWeekly}
              />
            )}

            {activeTab === 'nc_progress' && (currentUser.role === 'admin' || userPermissions.viewProgressNC) && (
              <NCProgressView
                data={ncProgressData}
                isAdmin={currentUser?.role === 'admin' || canUploadSAP}
                canEdit={canEditProgressNC}
                onNavigateToWeekly={handleNavigateToWeekly}
                onDataUpdate={async (newData) => {
                  setNcProgressData(newData);
                  setIsCustomData(true);
                  try {
                    const updatedState: ParsedWarehouseState = {
                      pipeCapacities,
                      fastSlowData,
                      coilStripData,
                      ncWarehouseData,
                      ncItems,
                      looSTData,
                      looLTData,
                      unfifoData,
                      unfifoCoilData,
                      unfifoPipeData,
                      damagedPackagingData,
                      incomingPackagingData,
                      ncProgressData: newData,
                      stoData,
                      customerBreakdown,
                      lastUpdated,
                      snapshotKey: selectedSnapshotKey,
                      uploadedCategories: ['progress_nc'],
                    };

                    await fetch('/api/warehouse', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify(updatedState),
                    });

                    try {
                      const { stoData: _, ...safeState } = updatedState;
                      localStorage.setItem('spindo_warehouse_saved_state', JSON.stringify(safeState));
                    } catch {}
                  } catch (err) {
                    console.error('Failed to sync NC progress data:', err);
                  }
                }}
              />
            )}

            {activeTab === 'sto' && (currentUser.role === 'admin' || userPermissions.viewSTO) && (
              <StockOpnameView
                data={stoData}
                isCustomizing={canCustomizeLayout ? isCustomizingLayout : false}
                targetDate={lastUpdated}
                snapshotKey={selectedSnapshotKey !== 'latest' ? selectedSnapshotKey : undefined}
                historyRefreshKey={stoHistoryRefreshKey}
                onDataUpdate={async (newData) => {
                  setStoData(newData);
                  setIsCustomData(true);
                  try {
                    const updatedState: ParsedWarehouseState = {
                      pipeCapacities,
                      fastSlowData,
                      coilStripData,
                      ncWarehouseData,
                      ncItems,
                      looSTData,
                      looLTData,
                      unfifoData,
                      unfifoCoilData,
                      unfifoPipeData,
                      damagedPackagingData,
                      incomingPackagingData,
                      ncProgressData,
                      stoData: newData,
                      customerBreakdown,
                      lastUpdated,
                      snapshotKey: selectedSnapshotKey,
                      uploadedCategories: ['sto'],
                    };

                    // Simpan ke database server modul STO (chunked agar aman dari limit payload 4.5MB Vercel)
                    const stoSave = await postStoDataChunked({
                      snapshotKey: selectedSnapshotKey,
                      lastUpdated,
                      stoData: newData,
                    });
                    if (!stoSave.ok) {
                      console.error('Server save error for STO update:', stoSave.error);
                    } else {
                      clearStoHistoryCache();
                      setStoHistoryRefreshKey((prev) => prev + 1);
                    }

                    // Cache ke LocalStorage secara terpisah (aman dari QuotaExceededError)
                    try {
                      const { stoData: _, auditSLocData: __, ...safeState } = updatedState;
                      localStorage.setItem('spindo_warehouse_saved_state', JSON.stringify(safeState));
                      if (selectedSnapshotKey) {
                        localStorage.setItem('spindo_selected_snapshot_key', selectedSnapshotKey);
                      }
                    } catch {}
                  } catch (err) {
                    console.error('Failed to sync STO data:', err);
                  }
                }}
              />
            )}

            {activeTab === 'audit_sloc' && (currentUser.role === 'admin' || userPermissions.viewAuditSLoc) && (
              <AuditSLocView
                data={auditSLocData}
                isCustomizing={canCustomizeLayout ? isCustomizingLayout : false}
                targetDate={lastUpdated}
                onDataUpdate={async (newData) => {
                  setAuditSLocData(newData);
                  setIsCustomData(true);
                  try {
                    const updatedState: ParsedWarehouseState = {
                      pipeCapacities,
                      fastSlowData,
                      coilStripData,
                      ncWarehouseData,
                      ncItems,
                      looSTData,
                      looLTData,
                      unfifoData,
                      unfifoCoilData,
                      unfifoPipeData,
                      damagedPackagingData,
                      incomingPackagingData,
                      ncProgressData,
                      stoData,
                      auditSLocData: newData,
                      customerBreakdown,
                      lastUpdated,
                      snapshotKey: selectedSnapshotKey,
                      uploadedCategories: ['audit_sloc'],
                    };

                    // Simpan ke database server modul audit_sloc
                    const res = await fetch('/api/warehouse?module=audit_sloc', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        snapshotKey: selectedSnapshotKey,
                        lastUpdated,
                        auditSLocData: newData,
                      }),
                    });
                    const resJson = await res.json().catch(() => null);
                    if (!res.ok || !resJson?.success) {
                      console.error('Server save error for Audit SLoc update:', resJson);
                    }

                    // Cache ke LocalStorage secara terpisah (aman dari QuotaExceededError)
                    try {
                      const { stoData: _, auditSLocData: __, ...safeState } = updatedState;
                      localStorage.setItem('spindo_warehouse_saved_state', JSON.stringify(safeState));
                      if (selectedSnapshotKey) {
                        localStorage.setItem('spindo_selected_snapshot_key', selectedSnapshotKey);
                      }
                    } catch {}
                    try {
                      if (selectedSnapshotKey) {
                        sessionStorage.setItem(`spindo_audit_sloc_cache_${selectedSnapshotKey}`, JSON.stringify(newData));
                      }
                      sessionStorage.setItem('spindo_audit_sloc_cache', JSON.stringify(newData));
                    } catch {}
                  } catch (err) {
                    console.error('Failed to sync Audit SLoc data:', err);
                  }
                }}
              />
            )}

            {activeTab === 'unfifo' && (currentUser.role === 'admin' || userPermissions.viewUnfifo) && (
              <UnfifoView
                coilData={unfifoCoilData}
                pipeData={unfifoPipeData}
                isCustomizing={canCustomizeLayout ? isCustomizingLayout : false}
                onNavigateToWeekly={handleNavigateToWeekly}
              />
            )}

            {activeTab === 'productivity' && (currentUser.role === 'admin' || userPermissions.viewProductivity !== false) && (
              <ProductivityView
                onOpenUploadModal={() => setIsUploadOpen(true)}
                canUploadProductivity={canUploadProductivity}
                refreshTrigger={productivityRefreshKey}
                activeDate={activeDateString}
                onNavigateToWeekly={handleNavigateToWeekly}
              />
            )}

            {activeTab === 'weekly_analytics' && (currentUser.role === 'admin' || userPermissions.viewWeeklyAnalytics !== false) && (
              <WeeklyAnalyticsView
                onOpenUploadModal={() => setIsUploadOpen(true)}
                refreshTrigger={weeklyRefreshKey}
                pipeCapacities={effectivePipeCapacities}
                fastSlowData={fastSlowData}
                coilStripData={effectiveCoilStripData}
                ncWarehouseData={ncWarehouseData}
                ncItems={ncItems}
                ncProgressData={ncProgressData}
                looSTData={looSTData}
                looLTData={looLTData}
                unfifoPipeData={unfifoPipeData}
                unfifoCoilData={unfifoCoilData}
                damagedPackagingData={damagedPackagingData}
                incomingPackagingData={incomingPackagingData}
                capacityConfig={capacityConfig}
                packagingBufferConfig={packagingBufferConfig}
                activeWeeklySubTab={activeWeeklySubTab}
                onWeeklySubTabChange={(tab) => setActiveWeeklySubTab(tab)}
              />
            )}

            {activeTab === 'loo' && (currentUser.role === 'admin' || userPermissions.viewLoo) && (
              <LooFulfillmentView
                stData={looSTData}
                ltData={looLTData}
                pipeCapacities={effectivePipeCapacities}
                isCustomizing={canCustomizeLayout ? isCustomizingLayout : false}
                onNavigateToWeekly={handleNavigateToWeekly}
              />
            )}

            {activeTab === 'packaging' && (currentUser.role === 'admin' || userPermissions.viewDamagedPkg) && (
              <DamagedPackagingView
                data={damagedPackagingData}
                isCustomizing={canEditDamagedPkg ? isCustomizingLayout : false}
                onNavigateToWeekly={handleNavigateToWeekly}
                onDataUpdate={async (newData) => {
                  setDamagedPackagingData(newData);
                  setIsCustomData(true);
                  try {
                    const updatedState: ParsedWarehouseState = {
                      pipeCapacities,
                      fastSlowData,
                      coilStripData,
                      ncWarehouseData,
                      ncItems,
                      looSTData,
                      looLTData,
                      unfifoData,
                      unfifoCoilData,
                      unfifoPipeData,
                      damagedPackagingData: newData,
                      incomingPackagingData,
                      ncProgressData,
                      stoData,
                      customerBreakdown,
                      lastUpdated,
                      snapshotKey: selectedSnapshotKey,
                      uploadedCategories: ['damaged_pkg'],
                    };

                    await fetch('/api/warehouse', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify(updatedState),
                    });

                    try {
                      const { stoData: _, ...safeState } = updatedState;
                      localStorage.setItem('spindo_warehouse_saved_state', JSON.stringify(safeState));
                    } catch {}
                    clearWeeklyAnalyticsCache();
                    setWeeklyRefreshKey((prev) => prev + 1);
                  } catch (err) {
                    console.error('Failed to sync damaged packaging data:', err);
                  }
                }}
              />
            )}

            {activeTab === 'incoming_pkg' && (currentUser.role === 'admin' || userPermissions.viewIncomingPkg) && (
              <IncomingPackagingView
                data={incomingPackagingData}
                stockCustomers={allStockCustomers}
                isAdmin={currentUser?.role === 'admin' || canUploadSAP}
                isCustomizing={canEditIncomingPkg ? isCustomizingLayout : false}
                bufferConfig={packagingBufferConfig}
                masterData={packagingMasterData}
                onUpdateMasterData={handleUpdateMasterData}
                onOpenBufferSettings={() => handleSelectTab('pkg_master')}
                onDataUpdate={(newData) => {
                  setIncomingPackagingData(newData);
                  setIsCustomData(true);
                  clearWeeklyAnalyticsCache();
                  setWeeklyRefreshKey((prev) => prev + 1);
                }}
                onNavigateToWeekly={handleNavigateToWeekly}
              />
            )}

            {activeTab === 'pkg_master' && (currentUser.role === 'admin' || userPermissions.viewIncomingPkg) && (
              <PackagingBufferSettingsView
                initialConfig={packagingBufferConfig}
                masterData={packagingMasterData}
                onUpdateMasterData={handleUpdateMasterData}
                canEdit={currentUser?.role === 'admin' || canManageCapacity || canUploadSAP}
                onSave={(newCfg) => {
                  setPackagingBufferConfig(newCfg);
                  try {
                    localStorage.setItem('spindo_packaging_buffer_stock', JSON.stringify(newCfg));
                  } catch {}
                }}
              />
            )}

            {activeTab === 'capacity_settings' && viewCapacitySettings && (
              <CapacitySettingsView
                currentPipeCapacities={effectivePipeCapacities}
                currentCoilStripData={effectiveCoilStripData}
                config={capacityConfig}
                canEdit={canManageCapacity}
                onSave={handleSaveCapacityConfig}
              />
            )}

            {activeTab === 'users' && canManageUsers && (
              <UserManagementView
                currentUser={currentUser}
                onRolesUpdated={(updatedRoles) => setSystemRoles(updatedRoles)}
              />
            )}

            {activeTab === 'backup_archive' && viewBackupArchive && (
              <BackupArchiveView
                canManageBackup={canManageBackup}
                onDataMutated={async () => {
                  clearProductivityCache();
                  setProductivityRefreshKey((prev) => prev + 1);
                  clearWeeklyAnalyticsCache();
                  setWeeklyRefreshKey((prev) => prev + 1);
                  clearStoHistoryCache();
                  setStoHistoryRefreshKey((prev) => prev + 1);
                  try {
                    const listRes = await fetch('/api/warehouse?list=true', { cache: 'no-store' });
                    const listJson = await listRes.json().catch(() => null);
                    const remaining: Array<{ snapshot_key: string }> = listJson?.snapshots || [];
                    if (remaining.length === 0) {
                      setSelectedSnapshotKey('latest');
                      setPipeCapacities(initialPipeCapacityData);
                      setFastSlowData(initialFastSlowData);
                      setCoilStripData(initialCoilStripData);
                      setNcWarehouseData(initialNCWarehouseData);
                      setNcItems(initialNCItems);
                      setLooSTData(initialTop10LooAllAreaST);
                      setLooLTData(initialTop10LooAllAreaLT);
                      setUnfifoData(initialUnfifoData);
                      setUnfifoCoilData([]);
                      setUnfifoPipeData([]);
                      setDamagedPackagingData(initialDamagedPackagingData);
                      setNcProgressData(initialNCProgressData);
                      setStoData([]);
                      setAuditSLocData([]);
                      setCustomerBreakdown({});
                      try {
                        localStorage.removeItem('spindo_selected_snapshot_key');
                        localStorage.removeItem('spindo_warehouse_saved_state');
                      } catch {}
                    } else {
                      const stillExists = remaining.some((s) => s.snapshot_key === selectedSnapshotKey);
                      const nextKey = stillExists ? selectedSnapshotKey : remaining[0].snapshot_key;
                      await loadSnapshotByKey(nextKey);
                    }
                  } catch (e) {
                    console.warn('Failed to refresh snapshots after monthly delete:', e);
                  }
                  try {
                    const pkgRes = await fetch('/api/incoming-packaging', { cache: 'no-store' });
                    const pkgJson = await pkgRes.json().catch(() => null);
                    if (pkgJson?.success && Array.isArray(pkgJson.items)) {
                      setIncomingPackagingData(pkgJson.items);
                    }
                  } catch {}
                }}
              />
            )}
          </div>
        </main>
      </div>

      {/* Excel Upload Modal (Authorized Users Only) */}
      <UploadModal
        isOpen={canUploadSAP && isUploadOpen}
        onClose={() => setIsUploadOpen(false)}
        onDataParsed={handleDataParsed}
        userPermissions={userPermissions}
        isAdmin={currentUser?.role === 'admin'}
        capacityConfig={capacityConfig}
      />
    </div>
    </HeaderExportProvider>
  );
}
