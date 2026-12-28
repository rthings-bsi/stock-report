'use client';

import React, { useState, useEffect, useRef, useMemo } from 'react';
import { createPortal } from 'react-dom';
import {
  Upload,
  Download,
  Loader2,
  Calendar as CalendarIcon,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  LayoutGrid,
  Check,
  SlidersHorizontal,
  RefreshCw,
  History,
  Palette,
  PanelLeftClose,
  PanelLeftOpen,
  Menu,
  LogOut,
  ShieldCheck,
  User as UserIcon,
  ShieldAlert,
  AlertTriangle,
  AlertCircle,
  Lock,
  Eye,
  EyeOff,
  X,
  Trash2
} from 'lucide-react';
import { UserSession } from '@/types/auth';
import { useHeaderExportAction } from './HeaderExportContext';
import { UI_THEME_OPTIONS, useUITheme } from './UIThemeContext';

export interface SnapshotMeta {
  snapshot_key: string;
  last_updated: string;
  created_at: string;
}

interface NavbarProps {
  lastUpdated: string;
  onOpenUpload: () => void;
  onResetData: () => void;
  onResetSnapshot?: (key: string) => Promise<void> | void;
  onSaveData: () => void;
  onSelectSnapshot: (key: string) => void;
  appTitle?: string;
  isCustomizingLayout?: boolean;
  onToggleCustomizeLayout?: () => void;
  isSaving?: boolean;
  saveSuccess?: boolean;
  isCustomData: boolean;
  selectedSnapshotKey?: string;
  isSidebarOpen?: boolean;
  onToggleSidebar?: () => void;
  onToggleMobileSidebar?: () => void;
  currentUser?: UserSession | null;
  onLogout?: () => void;
}

const MONTH_NAMES = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
];

export const Navbar: React.FC<NavbarProps> = ({
  lastUpdated,
  onOpenUpload,
  onResetData,
  onResetSnapshot,
  onSaveData,
  onSelectSnapshot,
  appTitle = '',
  isCustomizingLayout = false,
  onToggleCustomizeLayout,
  isSaving = false,
  saveSuccess = false,
  isCustomData,
  selectedSnapshotKey = 'latest',
  isSidebarOpen = true,
  onToggleSidebar,
  onToggleMobileSidebar,
  currentUser = null,
  onLogout
}) => {
  const [snapshots, setSnapshots] = useState<SnapshotMeta[]>([]);
  const [isOpenMenu, setIsOpenMenu] = useState<boolean>(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const [mounted, setMounted] = useState<boolean>(false);
  const headerExportAction = useHeaderExportAction();
  const { theme: uiTheme, setTheme: setUiTheme, toggleTheme: toggleUiTheme, isVeloHub } = useUITheme();
  const canExport = !currentUser || currentUser.role === 'admin' || currentUser.permissions?.canExportExcel !== false;

  useEffect(() => {
    setMounted(true);
  }, []);

  // Password confirmation modal states for critical reset
  const [isResetModalOpen, setIsResetModalOpen] = useState<boolean>(false);
  const [resetTarget, setResetTarget] = useState<{
    type: 'all' | 'date';
    key?: string;
    label?: string;
  }>({ type: 'all' });
  const [resetPassword, setResetPassword] = useState<string>('');
  const [showResetPassword, setShowResetPassword] = useState<boolean>(false);
  const [isVerifyingReset, setIsVerifyingReset] = useState<boolean>(false);
  const [resetError, setResetError] = useState<string>('');

  // Close reset modal on Escape key
  useEffect(() => {
    if (!isResetModalOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isVerifyingReset) {
        setIsResetModalOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isResetModalOpen, isVerifyingReset]);

  const executeResetAction = async () => {
    setIsResetModalOpen(false);
    setResetPassword('');
    if (resetTarget.type === 'date' && resetTarget.key) {
      if (onResetSnapshot) {
        await onResetSnapshot(resetTarget.key);
      } else {
        await fetch(`/api/warehouse?key=${encodeURIComponent(resetTarget.key)}`, { method: 'DELETE' });
      }
      await fetchSnapshots();
    } else {
      await onResetData();
      setSnapshots([]);
      await fetchSnapshots();
    }
  };

  const handleVerifyAndReset = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const trimmedPassword = resetPassword.trim();
    if (!trimmedPassword) {
      setResetError('Password wajib diisi untuk mengonfirmasi reset.');
      return;
    }

    setIsVerifyingReset(true);
    setResetError('');

    try {
      const res = await fetch('/api/auth/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: trimmedPassword })
      });
      const data = await res.json().catch(() => null);

      if (res.ok && data?.success) {
        await executeResetAction();
        return;
      }

      setResetError(data?.error || 'Password salah. Pastikan password akun yang Anda masukkan benar.');
    } catch {
      setResetError('Tidak dapat memverifikasi password. Periksa koneksi ke server.');
    } finally {
      setIsVerifyingReset(false);
    }
  };

  // Mini Calendar View Month & Year
  const [currentViewDate, setCurrentViewDate] = useState<Date>(() => new Date());

  const fetchSnapshots = async () => {
    try {
      const res = await fetch('/api/warehouse?list=true', { cache: 'no-store' });
      const json = await res.json();
      if (json?.success && Array.isArray(json?.snapshots)) {
        setSnapshots(json.snapshots);
      } else {
        setSnapshots([]);
      }
    } catch (e) {
      console.error('Failed to fetch snapshots list:', e);
      setSnapshots([]);
    }
  };

  useEffect(() => {
    fetchSnapshots();
  }, [lastUpdated, saveSuccess]);

  // Click outside to close dropdown menu
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setIsOpenMenu(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Helpers for clean date formatting
  const formatSnapDateLabel = (dateIsoOrSnap: string, lastUpdatedStr?: string): string => {
    const cleanDate = dateIsoOrSnap.replace('snap_', '').trim();
    if (cleanDate === 'latest') {
      if (lastUpdatedStr) {
        const mLocal = lastUpdatedStr.match(/^(\d{1,2})[./\-](\d{1,2})[./\-](\d{4})/);
        if (mLocal) {
          return `${mLocal[1].padStart(2, '0')}/${mLocal[2].padStart(2, '0')}/${mLocal[3]}`;
        }
        const mIso = lastUpdatedStr.match(/^(\d{4})[./\-](\d{1,2})[./\-](\d{1,2})/);
        if (mIso) {
          return `${mIso[3].padStart(2, '0')}/${mIso[2].padStart(2, '0')}/${mIso[1]}`;
        }
      }
      return 'Data Terkini';
    }

    const parts = cleanDate.split('-');
    if (parts.length === 3) {
      return `${parts[2]}/${parts[1]}/${parts[0]}`;
    }
    return cleanDate;
  };

  // Map available snapshot dates: 'YYYY-MM-DD' -> snapshot_key
  const availableDateMap = useMemo(() => {
    const map: Record<string, string> = {};
    snapshots.forEach((s) => {
      if (s.snapshot_key.startsWith('snap_')) {
        const dateStr = s.snapshot_key.replace('snap_', '');
        map[dateStr] = s.snapshot_key;
      }
    });
    return map;
  }, [snapshots]);

  // Find active date string (YYYY-MM-DD)
  const activeDateString = useMemo(() => {
    if (selectedSnapshotKey === 'latest') {
      if (snapshots.length > 0 && snapshots[0]?.snapshot_key.startsWith('snap_')) {
        return snapshots[0].snapshot_key.replace('snap_', '');
      }
      const mIso = lastUpdated.match(/(\d{4})[./\-](\d{1,2})[./\-](\d{1,2})/);
      if (mIso) return `${mIso[1]}-${mIso[2].padStart(2, '0')}-${mIso[3].padStart(2, '0')}`;
      const mLocal = lastUpdated.match(/(\d{1,2})[./\-](\d{1,2})[./\-](\d{4})/);
      if (mLocal) return `${mLocal[3]}-${mLocal[2].padStart(2, '0')}-${mLocal[1].padStart(2, '0')}`;
      return new Date().toISOString().slice(0, 10);
    }
    return selectedSnapshotKey.replace('snap_', '');
  }, [selectedSnapshotKey, snapshots, lastUpdated]);

  const activeDateLabel = useMemo(() => {
    const isLive = selectedSnapshotKey === 'latest';
    const dateFormatted = formatSnapDateLabel(selectedSnapshotKey === 'latest' ? activeDateString : selectedSnapshotKey, lastUpdated);
    return isLive ? `${dateFormatted} (Terkini)` : dateFormatted;
  }, [selectedSnapshotKey, activeDateString, lastUpdated]);

  // Calendar matrix calculation
  const calendarDays = useMemo(() => {
    const year = currentViewDate.getFullYear();
    const month = currentViewDate.getMonth();

    const firstDayIndex = new Date(year, month, 1).getDay(); // 0 = Sun
    const totalDaysInMonth = new Date(year, month + 1, 0).getDate();

    const days: Array<{ day: number; dateStr: string; isCurrentMonth: boolean; hasData: boolean; snapKey?: string }> = [];

    // Empty lead slots
    for (let i = 0; i < firstDayIndex; i++) {
      days.push({ day: 0, dateStr: '', isCurrentMonth: false, hasData: false });
    }

    // Days in current month
    for (let d = 1; d <= totalDaysInMonth; d++) {
      const monthStr = String(month + 1).padStart(2, '0');
      const dayStr = String(d).padStart(2, '0');
      const dateStr = `${year}-${monthStr}-${dayStr}`;
      const snapKey = availableDateMap[dateStr];
      days.push({
        day: d,
        dateStr,
        isCurrentMonth: true,
        hasData: Boolean(snapKey),
        snapKey
      });
    }

    return days;
  }, [currentViewDate, availableDateMap]);

  const handlePrevMonth = () => {
    setCurrentViewDate(new Date(currentViewDate.getFullYear(), currentViewDate.getMonth() - 1, 1));
  };

  const handleNextMonth = () => {
    setCurrentViewDate(new Date(currentViewDate.getFullYear(), currentViewDate.getMonth() + 1, 1));
  };

  return (
    <header
      className={
        isVeloHub
          ? 'sticky top-0 z-40 w-full bg-[#e6eaf4]/80 backdrop-blur-md pt-2.5 pb-2 border-b border-white/60'
          : 'sticky top-0 z-40 w-full bg-white/95 backdrop-blur-md'
      }
    >
      <div className={isVeloHub ? '' : 'border-b border-[#e8e4dd]'}>
        <div
          className={
            isVeloHub
              ? 'mx-auto flex min-h-[48px] w-full items-center justify-between px-3 sm:px-6 lg:px-8 2xl:px-10 gap-2'
              : 'mx-auto flex h-[66px] w-full items-center justify-between px-3 sm:px-6 lg:px-8 2xl:px-10 gap-3'
          }
        >
          {/* Brand Header */}
          <div className="flex items-center gap-2.5 min-w-0 shrink-0">
            {/* Mobile Menu Toggle */}
            {onToggleMobileSidebar && (
              <button
                type="button"
                onClick={onToggleMobileSidebar}
                className={
                  isVeloHub
                    ? 'flex md:hidden h-10 w-10 items-center justify-center rounded-xl velohub-glass text-[#121726] hover:text-[#6c63ff] transition-all cursor-pointer'
                    : 'flex md:hidden h-9 w-9 items-center justify-center rounded-full border border-[#e6e2db] bg-[#faf8f5] text-[#1a4034] hover:text-[#006041] hover:bg-[#e7f0ee] transition-all cursor-pointer'
                }
                title="Menu Navigasi"
                aria-label="Toggle Mobile Menu"
              >
                <Menu className="h-4 w-4" strokeWidth={2.2} />
              </button>
            )}

            {isVeloHub ? (
              <div className="inline-flex items-center gap-2.5 h-11 px-3.5 rounded-2xl bg-gradient-to-br from-[#7B74FF] via-[#6C63FF] to-[#5B52F6] text-white shadow-[0_8px_22px_-6px_rgba(108,99,255,0.58)] shrink-0">
                <div className="h-7 w-7 rounded-lg bg-white flex items-center justify-center p-1 shadow-2xs shrink-0">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src="/spindo-logo.png"
                    alt="SPINDO Logo"
                    className="h-full w-auto object-contain"
                  />
                </div>
                <span className="text-[13px] font-extrabold tracking-[-0.01em] whitespace-nowrap">
                  SPINDO 5
                </span>
              </div>
            ) : (
              <>
                {/* Clean Brand Logo (Unaltered SPINDO logo) */}
                <div className="flex items-center shrink-0">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src="/spindo-logo.png"
                    alt="SPINDO Logo"
                    className="h-8 w-auto object-contain"
                  />
                </div>

                <div className="hidden sm:flex items-center gap-2.5 min-w-0">
                  <div className="h-5 w-[1px] bg-[#dfd9cf]" />
                  <span className="text-xs font-extrabold tracking-[0.12em] text-[#006041] uppercase">
                    SPINDO 5
                  </span>
                </div>
              </>
            )}
          </div>

          {/* Right Actions (UI Theme Switcher + Export CTA + Snapshot Pill Menu) */}
          <div className="flex items-center gap-2 shrink-0">
            {/* Single UI Theme Toggle Button (klik untuk switch UI 1 <-> UI 2) */}
            <button
              type="button"
              onClick={toggleUiTheme}
              aria-label={isVeloHub ? 'Ganti ke UI 1 (Fore Emerald)' : 'Ganti ke UI 2 (VeloHub Spatial)'}
              title={
                isVeloHub
                  ? 'Tema aktif: UI 2 (VeloHub Spatial) — Klik untuk kembali ke UI 1 (Fore Emerald)'
                  : 'Tema aktif: UI 1 (Fore Emerald) — Klik untuk ganti ke UI 2 (VeloHub Spatial)'
              }
              className={
                isVeloHub
                  ? 'inline-flex items-center gap-1.5 h-11 px-3.5 rounded-2xl velohub-glass text-[#121726] hover:border-[#6c63ff]/45 hover:text-[#5b52f6] text-xs font-bold transition-all cursor-pointer whitespace-nowrap'
                  : 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-[#dfd9cf] bg-[#faf8f5] hover:border-[#006041]/50 hover:bg-[#e7f0ee]/60 text-[#1a4034] hover:text-[#006041] text-xs font-bold transition-all cursor-pointer whitespace-nowrap'
              }
            >
              <span
                className="h-2 w-2 rounded-full shrink-0"
                style={{ backgroundColor: isVeloHub ? '#6C63FF' : '#006041' }}
              />
              <span>{isVeloHub ? 'UI 2' : 'UI 1'}</span>
            </button>

            {/* Context-aware Export CTA (hanya tampil jika menu aktif punya fitur export) */}
            {headerExportAction && canExport && (
              <button
                type="button"
                onClick={headerExportAction.onExport}
                disabled={headerExportAction.disabled || headerExportAction.loading}
                title={headerExportAction.title || 'Ekspor data ke Excel (.xlsx)'}
                className={`fore-pill-outline inline-flex items-center gap-1.5 px-3.5 sm:px-4 text-xs cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                  isVeloHub ? 'h-11' : 'py-1.5'
                }`}
              >
                {headerExportAction.loading ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2.2} />
                ) : (
                  <Download className="h-3.5 w-3.5" strokeWidth={2.2} />
                )}
                <span className="hidden sm:inline">
                  {headerExportAction.loading ? 'Export...' : (headerExportAction.label || 'Export Excel')}
                </span>
              </button>
            )}

            {/* Unified Dropdown Menu Button with Mini Calendar (+ Profile tile in VeloHub) */}
            <div className="relative flex items-center gap-2" ref={menuRef}>
              <button
                type="button"
                onClick={() => {
                  fetchSnapshots();
                  setIsOpenMenu(!isOpenMenu);
                }}
                className={
                  isVeloHub
                    ? `flex items-center gap-2 h-11 px-3.5 rounded-2xl text-xs font-bold transition-all cursor-pointer velohub-glass ${
                        isOpenMenu || isCustomizingLayout
                          ? 'ring-2 ring-[#6c63ff]/40 text-[#5b52f6]'
                          : 'text-[#121726] hover:border-[#6c63ff]/40'
                      }`
                    : `flex items-center gap-2 border px-3.5 py-1.5 text-xs font-bold transition-all cursor-pointer rounded-full ${
                        isOpenMenu || isCustomizingLayout
                          ? 'border-[#006041] bg-[#e7f0ee] text-[#006041] shadow-2xs'
                          : 'border-[#dfd9cf] bg-[#faf8f5] text-[#1a4034] hover:border-[#006041]/50 hover:bg-[#e7f0ee]/50'
                      }`
                }
              >
                <CalendarIcon className={`h-3.5 w-3.5 ${isVeloHub ? 'text-[#6c63ff]' : 'text-[#006041]'}`} strokeWidth={2.2} />
                <span className="hidden sm:inline font-tabular">
                  {isCustomizingLayout ? 'Mode Edit Aktif' : `Tgl: ${activeDateLabel}`}
                </span>
                <ChevronDown className={`h-3.5 w-3.5 ${isVeloHub ? 'text-[#646f8a]' : 'text-[#787470]'} transition-transform ${isOpenMenu ? 'rotate-180' : ''}`} strokeWidth={2.2} />
              </button>

              {isVeloHub && currentUser && (
                <button
                  type="button"
                  onClick={() => {
                    fetchSnapshots();
                    setIsOpenMenu(!isOpenMenu);
                  }}
                  className="hidden 2xl:flex items-center gap-2.5 h-11 pl-2 pr-3.5 rounded-2xl velohub-glass hover:border-[#6c63ff]/40 transition-all cursor-pointer"
                  title={`${currentUser.name} (${currentUser.role})`}
                >
                  <div className="h-7 w-7 rounded-xl bg-gradient-to-br from-[#7B74FF] to-[#5B52F6] text-white flex items-center justify-center font-extrabold text-[11px] shadow-xs shrink-0">
                    {currentUser.name.charAt(0).toUpperCase()}
                  </div>
                  <div className="text-left leading-tight">
                    <div className="text-[9.5px] font-medium text-[#646f8a]">Profile</div>
                    <div className="text-xs font-bold text-[#121726] max-w-[110px] truncate">{currentUser.name}</div>
                  </div>
                </button>
              )}

              {/* Dropdown Content */}
              {isOpenMenu && (
                <div className={`absolute right-0 top-full mt-2.5 w-76 rounded-[20px] p-3.5 z-50 animate-in fade-in zoom-in-95 duration-150 font-sans text-xs ${
                  isVeloHub
                    ? 'velohub-glass bg-white/95!'
                    : 'border border-[#e6e2db] bg-white shadow-[0_14px_38px_-10px_rgba(26,64,52,0.18)]'
                }`}>
                  {/* User Info Header in Dropdown */}
                  {currentUser && (
                    <div className="mb-2.5 p-2.5 rounded-2xl bg-[#f4f2ef] border border-[#e8e4dd] text-[11px] space-y-0.5">
                      <div className="font-bold text-[#1a4034] flex items-center justify-between gap-2">
                        <span className="truncate">{currentUser.name}</span>
                        <span className={`text-[9.5px] font-bold px-2 py-0.5 rounded-full shrink-0 ${
                          currentUser.role === 'admin' ? 'bg-[#e7f0ee] text-[#006041] border border-[#cde0d9]' : 'bg-white text-[#59575c] border border-[#e6e2db]'
                        }`}>
                          {currentUser.role === 'admin' ? 'Full Access' : 'View Only'}
                        </span>
                      </div>
                      <div className="text-[#787470] text-[10.5px] font-medium">{currentUser.department}</div>
                    </div>
                  )}

                  {/* Theme Switcher inside Dropdown (Mobile & Desktop quick access) */}
                  <div className="mb-2">
                    <div className="flex items-center gap-1.5 px-1 mb-1.5 text-[10px] font-bold uppercase tracking-wider text-[#787470]">
                      <Palette className="h-3 w-3 text-[#006041]" />
                      <span>Tampilan UI</span>
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      {UI_THEME_OPTIONS.map((opt) => {
                        const active = uiTheme === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => setUiTheme(opt.id)}
                            className={`flex items-center gap-2 px-2.5 py-1.5 rounded-xl border text-left transition-all cursor-pointer ${
                              active
                                ? isVeloHub
                                  ? 'border-[#6c63ff] bg-[#efeeff] text-[#5b52f6] font-bold'
                                  : 'border-[#006041] bg-[#e7f0ee] text-[#006041] font-bold'
                                : 'border-[#e6e2db] bg-white hover:bg-[#f4f2ef] text-[#3d3c42] font-semibold'
                            }`}
                          >
                            <span
                              className="h-2.5 w-2.5 rounded-full shrink-0"
                              style={{ backgroundColor: opt.swatch }}
                            />
                            <span className="text-[11px] truncate">{opt.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="my-2 border-t border-[#efece6]" />

                  {/* 0. Upload Raw Data SAP Action (Admin Only) */}
                  {currentUser?.role === 'admin' && onOpenUpload && (
                    <button
                      type="button"
                      onClick={() => {
                        onOpenUpload();
                        setIsOpenMenu(false);
                      }}
                      className="w-full text-left px-3 py-2 rounded-full flex items-center gap-2 hover:bg-[#e7f0ee] hover:text-[#006041] text-[#222126] font-semibold transition-colors cursor-pointer text-[11.5px] mb-1"
                    >
                      <Upload className="h-3.5 w-3.5 text-[#006041]" strokeWidth={2.2} />
                      <span>Upload Raw Data SAP</span>
                    </button>
                  )}

                  {/* 1. Atur Posisi Card Toggle (Admin Only) */}
                  {currentUser?.role === 'admin' && onToggleCustomizeLayout && (
                    <button
                      type="button"
                      onClick={() => {
                        onToggleCustomizeLayout();
                        setIsOpenMenu(false);
                      }}
                      className={`w-full text-left px-3 py-2 rounded-full flex items-center justify-between transition-colors cursor-pointer mb-1 ${
                        isCustomizingLayout
                          ? 'bg-[#006041] text-white font-bold'
                          : 'hover:bg-[#f4f2ef] text-[#222126] font-semibold'
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <LayoutGrid className={`h-3.5 w-3.5 ${isCustomizingLayout ? 'text-[#d0d784]' : 'text-[#787470]'}`} strokeWidth={2} />
                        <span className="text-[11.5px]">{isCustomizingLayout ? 'Selesai Atur Card' : 'Atur Posisi & Ukuran Card'}</span>
                      </div>
                      {isCustomizingLayout && <Check className="h-3.5 w-3.5 text-[#d0d784]" strokeWidth={2.5} />}
                    </button>
                  )}

                  <div className="my-2 border-t border-[#efece6]" />

                      {/* 2. Mini Calendar Header */}
                      <div className="flex items-center justify-between px-1 py-1 mb-2">
                        <span className="font-extrabold text-[#1a4034] text-xs flex items-center gap-1.5">
                          <CalendarIcon className="h-3.5 w-3.5 text-[#006041]" />
                          {MONTH_NAMES[currentViewDate.getMonth()]} {currentViewDate.getFullYear()}
                        </span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={handlePrevMonth}
                            className="p-1.5 rounded-full hover:bg-[#e7f0ee] text-[#1a4034] transition-colors cursor-pointer"
                            title="Bulan Sebelumnya"
                          >
                            <ChevronLeft className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={handleNextMonth}
                            className="p-1.5 rounded-full hover:bg-[#e7f0ee] text-[#1a4034] transition-colors cursor-pointer"
                            title="Bulan Berikutnya"
                          >
                            <ChevronRight className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>

                      {/* Day Labels */}
                      <div className="grid grid-cols-7 gap-1 text-center text-[10px] font-bold text-[#97a259] mb-1">
                        <span>M</span>
                        <span>S</span>
                        <span>S</span>
                        <span>R</span>
                        <span>K</span>
                        <span>J</span>
                        <span>S</span>
                      </div>

                      {/* Calendar Days Grid */}
                      <div className="grid grid-cols-7 gap-1 text-center font-tabular">
                        {calendarDays.map((item, idx) => {
                          if (!item.isCurrentMonth) {
                            return <div key={`empty-${idx}`} className="h-7 w-7" />;
                          }

                          const isSelected = activeDateString === item.dateStr;
                          const hasData = item.hasData;

                          return (
                            <button
                              key={item.dateStr}
                              type="button"
                              disabled={!hasData}
                              onClick={() => {
                                if (item.snapKey) {
                                  onSelectSnapshot(item.snapKey);
                                  setIsOpenMenu(false);
                                }
                              }}
                              className={`h-7 w-7 rounded-full flex flex-col items-center justify-center text-[11px] transition-all relative ${
                                isSelected
                                  ? 'bg-[#006041] text-white font-bold shadow-2xs'
                                  : hasData
                                  ? 'bg-[#e7f0ee] text-[#006041] hover:bg-[#d4e5e0] border border-[#b2d2c7] font-bold cursor-pointer'
                                  : 'text-[#c9c4bb] hover:bg-transparent cursor-not-allowed font-normal'
                              }`}
                            >
                              <span>{item.day}</span>
                              {hasData && !isSelected && (
                                <span className="absolute bottom-0.5 h-1 w-1 rounded-full bg-[#006041]" />
                              )}
                            </button>
                          );
                        })}
                      </div>

                      {/* Quick select: Data Terkini (Aktif) */}
                      <div className="mt-3 pt-2.5 border-t border-[#efece6]">
                        <button
                          type="button"
                          onClick={() => {
                            onSelectSnapshot('latest');
                            setIsOpenMenu(false);
                          }}
                          className={`w-full text-left px-3 py-2 rounded-full flex items-center justify-between transition-colors cursor-pointer text-[11px] ${
                            selectedSnapshotKey === 'latest'
                              ? 'bg-[#006041] text-white font-bold'
                              : 'bg-[#f4f2ef] hover:bg-[#e7f0ee] text-[#1a4034] border border-[#e6e2db] hover:border-[#006041]/40 font-semibold'
                          }`}
                        >
                          <div className="flex items-center gap-1.5">
                            <History className={`h-3.5 w-3.5 ${selectedSnapshotKey === 'latest' ? 'text-[#d0d784]' : 'text-[#006041]'}`} />
                            <span>{selectedSnapshotKey === 'latest' ? 'Data Terkini (Aktif)' : 'Kembali ke Data Terkini'}</span>
                          </div>
                          <span className={`text-[10px] font-tabular ${selectedSnapshotKey === 'latest' ? 'text-[#e7f0ee]' : 'text-[#787470]'}`}>
                            {formatSnapDateLabel('latest', lastUpdated)}
                          </span>
                        </button>
                      </div>

                      {/* Snapshot History List for Direct Selection */}
                      {snapshots.length > 0 && (
                        <div className="mt-2.5 pt-2.5 border-t border-[#efece6] space-y-1.5">
                          <div className="text-[10px] font-bold text-[#7f8a45] uppercase tracking-[0.12em] px-1 flex items-center justify-between">
                            <span>Riwayat Arsip Tanggal</span>
                            <span className="text-[9.5px] text-[#787470] font-semibold normal-case tracking-normal">{snapshots.length} arsip</span>
                          </div>
                          <div className="max-h-36 overflow-y-auto space-y-1 pr-0.5">
                            {snapshots.map((s, idx) => {
                              const snapDate = s.snapshot_key.replace('snap_', '');
                              const isCurrentActive = (selectedSnapshotKey === 'latest' && idx === 0) || selectedSnapshotKey === s.snapshot_key;
                              const dateLabel = formatSnapDateLabel(snapDate);
                              return (
                                <div
                                  key={s.snapshot_key}
                                  className={`group w-full px-2.5 py-1.5 rounded-xl flex items-center justify-between text-[11px] transition-colors ${
                                    isCurrentActive
                                      ? 'bg-[#e7f0ee] text-[#006041] font-bold border border-[#b2d2c7]'
                                      : 'hover:bg-[#f4f2ef] text-[#3d3c42]'
                                  }`}
                                >
                                  <button
                                    type="button"
                                    onClick={() => {
                                      onSelectSnapshot(s.snapshot_key);
                                      setIsOpenMenu(false);
                                    }}
                                    className="flex items-center gap-1.5 truncate flex-1 text-left cursor-pointer min-w-0 font-tabular"
                                  >
                                    <span className={`h-1.5 w-1.5 rounded-full shrink-0 ${idx === 0 ? 'bg-[#006041]' : 'bg-[#9d9992]'}`} />
                                    <span className="truncate">{dateLabel}</span>
                                    {idx === 0 && (
                                      <span className="text-[9px] bg-[#006041]/12 text-[#006041] px-1.5 py-0.5 rounded-full font-bold shrink-0">
                                        Terbaru
                                      </span>
                                    )}
                                  </button>
                                  <div className="flex items-center gap-1.5 shrink-0 ml-1">
                                    <span className="text-[9.5px] text-[#787470] font-tabular">
                                      {s.last_updated.split(',')[1]?.trim() || ''}
                                    </span>
                                    {currentUser?.role === 'admin' && (
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          setResetTarget({
                                            type: 'date',
                                            key: s.snapshot_key,
                                            label: dateLabel
                                          });
                                          setIsOpenMenu(false);
                                          setResetPassword('');
                                          setResetError('');
                                          setShowResetPassword(false);
                                          setIsResetModalOpen(true);
                                        }}
                                        className="p-1 rounded-full text-[#9d9992] hover:text-rose-600 hover:bg-rose-100/70 transition-colors cursor-pointer"
                                        title={`Reset / Hapus arsip tanggal ${dateLabel}`}
                                      >
                                        <Trash2 className="h-3 w-3" />
                                      </button>
                                    )}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}

                  {/* Option to delete currently viewed archive snapshot */}
                  {currentUser?.role === 'admin' && (selectedSnapshotKey !== 'latest' ? selectedSnapshotKey : (snapshots.length > 0 ? snapshots[0].snapshot_key : null)) && (
                    <div className="mt-2 pt-2 border-t border-[#efece6]">
                      <button
                        type="button"
                        onClick={() => {
                          const targetKey = selectedSnapshotKey !== 'latest' ? selectedSnapshotKey : snapshots[0].snapshot_key;
                          const dateLabel = formatSnapDateLabel(targetKey.replace('snap_', ''));
                          setResetTarget({
                            type: 'date',
                            key: targetKey,
                            label: dateLabel
                          });
                          setIsOpenMenu(false);
                          setResetPassword('');
                          setResetError('');
                          setShowResetPassword(false);
                          setIsResetModalOpen(true);
                        }}
                        className="w-full text-left px-3 py-1.5 rounded-full flex items-center justify-between bg-rose-50/70 hover:bg-rose-100/70 text-rose-800 border border-rose-200/80 transition-colors cursor-pointer text-[11px] font-semibold"
                      >
                        <div className="flex items-center gap-1.5 truncate">
                          <Trash2 className="h-3.5 w-3.5 text-rose-600 shrink-0" />
                          <span className="truncate">Hapus Data Tanggal Ini</span>
                        </div>
                        <span className="text-[9.5px] font-tabular text-rose-700 bg-rose-200/60 px-2 py-0.5 rounded-full shrink-0">
                          {formatSnapDateLabel((selectedSnapshotKey !== 'latest' ? selectedSnapshotKey : snapshots[0].snapshot_key).replace('snap_', ''))}
                        </span>
                      </button>
                    </div>
                  )}

                  {/* Reset Option if custom */}
                  {currentUser?.role === 'admin' && isCustomData && (
                    <div className="mt-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setResetTarget({ type: 'all' });
                          setIsOpenMenu(false);
                          setResetPassword('');
                          setResetError('');
                          setShowResetPassword(false);
                          setIsResetModalOpen(true);
                        }}
                        className="w-full text-left px-3 py-1.5 rounded-full flex items-center gap-1.5 hover:bg-amber-50 text-amber-900 font-semibold transition-colors cursor-pointer text-[11px]"
                      >
                        <RefreshCw className="h-3.5 w-3.5 text-amber-700" />
                        <span>Reset ke Data Awal</span>
                      </button>
                    </div>
                  )}

                  {/* Logout Option */}
                  {onLogout && (
                    <div className="mt-2 pt-2 border-t border-[#efece6]">
                      <button
                        type="button"
                        onClick={() => {
                          onLogout();
                          setIsOpenMenu(false);
                        }}
                        className="w-full text-left px-3 py-2 rounded-full flex items-center gap-1.5 hover:bg-rose-50 text-rose-700 transition-colors cursor-pointer text-[11.5px] font-bold"
                      >
                        <LogOut className="h-3.5 w-3.5 text-rose-600" />
                        <span>Keluar / Ganti Akun</span>
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Modal Password Konfirmasi Reset ke Data Awal (Mounted via Portal) */}
      {mounted && isResetModalOpen && createPortal(
        <div
          className="fixed inset-0 z-[9999] flex items-center justify-center p-4 sm:p-6 bg-[#18191f]/65 backdrop-blur-xs overflow-y-auto animate-in fade-in duration-150"
          onClick={(e) => {
            if (e.target === e.currentTarget && !isVerifyingReset) {
              setIsResetModalOpen(false);
            }
          }}
        >
          <div
            className="relative w-full max-w-[430px] my-auto bg-white rounded-[24px] shadow-2xl border border-[#e6e2db] overflow-hidden transform transition-all animate-in fade-in zoom-in-95 duration-150"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="px-5 sm:px-6 pt-5 pb-4 border-b border-[#efece6] bg-[#faf8f5] flex items-start justify-between">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-full bg-rose-50 border border-rose-200/80 text-rose-600 shrink-0">
                  <ShieldAlert className="h-5 w-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-sm sm:text-base font-extrabold text-[#1a4034] tracking-tight leading-snug">
                      {resetTarget.type === 'date' ? 'Hapus Arsip Tanggal' : 'Reset Data Awal'}
                    </h3>
                    <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-rose-100 text-rose-700 border border-rose-200">
                      {resetTarget.type === 'date' ? 'Arsip Tanggal' : 'Kritis'}
                    </span>
                  </div>
                  <p className="text-[11px] text-[#787470] font-medium mt-0.5">
                    {resetTarget.type === 'date'
                      ? `Konfirmasi otorisasi untuk menghapus arsip snapshot tanggal ${resetTarget.label || ''}`
                      : 'Konfirmasi otorisasi untuk eksekusi reset'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={isVerifyingReset}
                onClick={() => setIsResetModalOpen(false)}
                className="h-8 w-8 rounded-full flex items-center justify-center text-[#787470] hover:text-[#1a4034] hover:bg-[#e7f0ee] transition-colors -mr-1 -mt-1 cursor-pointer disabled:opacity-50"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Form Body */}
            <form onSubmit={handleVerifyAndReset} className="p-5 sm:p-6 space-y-4">
              {/* Warning Callout */}
              <div className="p-3.5 rounded-2xl bg-amber-50/90 border border-amber-200/80 flex items-start gap-3 text-xs leading-relaxed text-amber-900">
                <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                <div>
                  <span className="font-bold text-amber-950 block mb-0.5">
                    {resetTarget.type === 'date' ? 'Peringatan Penghapusan Arsip:' : 'Peringatan Penghapusan:'}
                  </span>
                  {resetTarget.type === 'date' ? (
                    <>
                      Data arsip snapshot tanggal{' '}
                      <strong className="text-rose-700 font-bold underline">{resetTarget.label}</strong> akan
                      dihapus secara permanen dari database. Snapshot data tanggal lain tidak akan terpengaruh.
                    </>
                  ) : (
                    'Seluruh data custom/snapshot yang diunggah akan dihapus dan dikembalikan ke data awal default pabrik. Tindakan ini tidak dapat dibatalkan.'
                  )}
                </div>
              </div>

              {/* Info Akun Otorisasi */}
              <div className="flex items-center justify-between p-3 rounded-2xl bg-[#f4f2ef] border border-[#e6e2db]">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="h-8 w-8 rounded-full bg-[#006041] text-white font-bold flex items-center justify-center text-xs shrink-0">
                    {currentUser?.name ? currentUser.name.charAt(0).toUpperCase() : 'A'}
                  </div>
                  <div className="min-w-0 truncate">
                    <div className="text-xs font-bold text-[#1a4034] truncate">
                      {currentUser?.name || 'Administrator'}
                    </div>
                    <div className="text-[11px] text-[#787470] font-medium flex items-center gap-1">
                      <span>@{currentUser?.username || 'admin'}</span>
                      <span>•</span>
                      <span>{currentUser?.department || 'Warehouse'}</span>
                    </div>
                  </div>
                </div>
                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-[#e7f0ee] text-[#006041] border border-[#cde0d9] uppercase tracking-wider shrink-0">
                  {currentUser?.role || 'admin'}
                </span>
              </div>

              {/* Input Password */}
              <div className="space-y-1.5">
                <label className="block text-xs font-bold text-[#1a4034]">
                  Password Akun
                </label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-[#9d9992]">
                    <Lock className="h-3.5 w-3.5" />
                  </div>
                  <input
                    type={showResetPassword ? 'text' : 'password'}
                    value={resetPassword}
                    onChange={(e) => {
                      setResetPassword(e.target.value);
                      if (resetError) setResetError('');
                    }}
                    placeholder="Masukkan password akun Anda..."
                    autoFocus
                    disabled={isVerifyingReset}
                    className="w-full pl-9 pr-10 py-2.5 text-xs rounded-2xl border border-[#ddd8cf] bg-[#faf8f5] text-[#222126] placeholder:text-[#a6a29a] focus:bg-white focus:outline-none focus:ring-4 focus:ring-[#006041]/10 focus:border-[#006041] transition-all font-medium disabled:opacity-50"
                  />
                  <button
                    type="button"
                    disabled={isVerifyingReset}
                    onClick={() => setShowResetPassword(!showResetPassword)}
                    className="absolute inset-y-0 right-0 pr-3 flex items-center text-[#9d9992] hover:text-[#006041] transition-colors cursor-pointer"
                    tabIndex={-1}
                  >
                    {showResetPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              {/* Error Alert */}
              {resetError && (
                <div className="flex items-center gap-2 p-3 rounded-2xl bg-rose-50 border border-rose-200 text-xs text-rose-800 font-medium animate-in fade-in duration-150">
                  <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" />
                  <span>{resetError}</span>
                </div>
              )}

              {/* Action Buttons */}
              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  disabled={isVerifyingReset}
                  onClick={() => setIsResetModalOpen(false)}
                  className="px-4 py-2 text-xs font-bold text-[#3d3c42] bg-[#f4f2ef] hover:bg-[#e8e4dd] border border-[#e6e2db] rounded-full transition-colors cursor-pointer disabled:opacity-50"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={isVerifyingReset || !resetPassword.trim()}
                  className="flex items-center gap-2 px-5 py-2 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 active:bg-rose-800 rounded-full transition-all shadow-xs hover:shadow-md cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {isVerifyingReset ? (
                    <>
                      <RefreshCw className="h-3.5 w-3.5 animate-spin text-white" />
                      <span>Memverifikasi...</span>
                    </>
                  ) : (
                    <>
                      {resetTarget.type === 'date' ? (
                        <>
                          <Trash2 className="h-3.5 w-3.5 text-rose-200" />
                          <span>Hapus Data Arsip Tanggal</span>
                        </>
                      ) : (
                        <>
                          <RefreshCw className="h-3.5 w-3.5 text-rose-200" />
                          <span>Konfirmasi & Reset Data Awal</span>
                        </>
                      )}
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}
    </header>
  );
};
