'use client';

import React, { useMemo, useState } from 'react';
import { WarehousePipeCapacity } from '@/types/warehouse';
import { formatTon, formatPercent, cn } from '@/lib/utils';
import { AlertTriangle, Plus, Minus, ArrowRight, RotateCcw } from 'lucide-react';

interface VeloHubSpatialHeroProps {
  data: WarehousePipeCapacity[];
  slowMovingTon?: number;
  slowMovingPct?: number;
  totalNCTon?: number;
  totalCoilStripTon?: number;
  onSelectGudang?: (gudang: string) => void;
  onNavigateTab?: (tab: string) => void;
}

const VeloProgressBar: React.FC<{
  percent: number;
  color: 'orange' | 'lime' | 'violet';
  className?: string;
}> = ({ percent, color, className }) => {
  const clamped = Math.max(2, Math.min(100, percent));
  const fillClass =
    color === 'orange'
      ? 'bg-gradient-to-r from-[#ff9457] to-[#ff6b2c]'
      : color === 'lime'
      ? 'bg-gradient-to-r from-[#a3e635] to-[#84cc16]'
      : 'bg-gradient-to-r from-[#9e98ff] to-[#6c63ff]';
  const capColor =
    color === 'orange'
      ? 'bg-[#ff6b2c]'
      : color === 'lime'
      ? 'bg-[#65a30d]'
      : 'bg-[#5b52f6]';

  return (
    <div className={cn('relative h-2.5 w-full rounded-full bg-[#e2e6f2] overflow-visible', className)}>
      <div
        className={cn('h-full rounded-full transition-all duration-500', fillClass)}
        style={{ width: `${clamped}%` }}
      />
      <span
        className={cn(
          'absolute top-1/2 -translate-y-1/2 -translate-x-1/2 h-4 w-[3px] rounded-full ring-2 ring-white shadow-xs transition-all duration-500',
          capColor
        )}
        style={{ left: `${clamped}%` }}
      />
    </div>
  );
};

export const VeloHubSpatialHero: React.FC<VeloHubSpatialHeroProps> = ({
  data,
  slowMovingTon = 0,
  slowMovingPct = 0,
  totalNCTon = 0,
  onSelectGudang,
  onNavigateTab,
}) => {
  const [zoom, setZoom] = useState<number>(1.04);
  const [focusedGudang, setFocusedGudang] = useState<string | null>(null);

  const summary = useMemo(() => {
    const totalStock = data.reduce((s, d) => s + d.stock, 0);
    const totalCap = data.reduce((s, d) => s + d.kapasitas, 0);
    const utilPct = totalCap > 0 ? (totalStock / totalCap) * 100 : 0;
    const remainingCap = Math.max(0, totalCap - totalStock);
    const availablePct = totalCap > 0 ? Math.max(0, 100 - utilPct) : 0;

    const sortedByUtil = [...data].sort((a, b) => b.persenTerisi - a.persenTerisi);
    const sortedByStock = [...data].sort((a, b) => b.stock - a.stock);
    const overList = sortedByUtil.filter((d) => d.persenTerisi > 90);
    const warnList = sortedByUtil.filter((d) => d.persenTerisi > 80 && d.persenTerisi <= 90);
    const safeList = sortedByUtil.filter((d) => d.persenTerisi <= 80);

    const overTon = overList.reduce((s, d) => s + d.stock, 0);
    const warnTon = warnList.reduce((s, d) => s + d.stock, 0);
    const safeTon = safeList.reduce((s, d) => s + d.stock, 0);

    const fastMovingRatio = totalStock > 0 ? Math.max(0, Math.min(100, 100 - slowMovingPct)) : 100;
    const fastMovingTon = Math.max(0, totalStock - slowMovingTon);

    const alerts: Array<{
      id: string;
      code: string;
      tag: string;
      tab?: string;
    }> = [
      ...overList.slice(0, 2).map((w) => ({
        id: `alert-${w.gudang}`,
        code: w.gudang,
        tag: formatPercent(w.persenTerisi),
      })),
    ];

    if (slowMovingTon > 0 && alerts.length < 3) {
      alerts.push({
        id: 'alert-slow',
        code: 'Slow Mv.',
        tag: `${formatTon(slowMovingTon, { decimals: 0 })} T`,
        tab: 'fastslow',
      });
    }
    if (totalNCTon > 0 && alerts.length < 3) {
      alerts.push({
        id: 'alert-nc',
        code: 'Stock NC',
        tag: `${formatTon(totalNCTon, { decimals: 0 })} T`,
        tab: 'nc',
      });
    }
    if (alerts.length < 3 && warnList.length > 0) {
      const w = warnList[0];
      alerts.push({
        id: `alert-${w.gudang}`,
        code: w.gudang,
        tag: formatPercent(w.persenTerisi),
      });
    }

    return {
      totalStock,
      totalCap,
      utilPct,
      remainingCap,
      availablePct,
      sortedByUtil,
      sortedByStock,
      overList,
      warnList,
      safeList,
      overTon,
      warnTon,
      safeTon,
      fastMovingRatio,
      fastMovingTon,
      alerts,
    };
  }, [data, slowMovingPct, slowMovingTon, totalNCTon]);

  const activeFocusItem =
    summary.sortedByUtil.find((d) => d.gudang === focusedGudang) ?? summary.sortedByUtil[0] ?? null;

  const zoomPercent = Math.round(((zoom - 0.95) / (1.4 - 0.95)) * 100);
  const handleZoomIn = () => setZoom((z) => Math.min(1.4, Number((z + 0.08).toFixed(2))));
  const handleZoomOut = () => setZoom((z) => Math.max(0.95, Number((z - 0.08).toFixed(2))));

  const top4Forecast = summary.sortedByStock.slice(0, 4);
  const maxForecastStock = Math.max(...top4Forecast.map((w) => w.stock), 1);

  const segmentBase = Math.max(summary.totalCap, summary.totalStock, 1);
  const segOverPct = Math.max(summary.overTon > 0 ? 8 : 0, (summary.overTon / segmentBase) * 100);
  const segWarnPct = Math.max(summary.warnTon > 0 ? 8 : 0, (summary.warnTon / segmentBase) * 100);
  const segSafePct = Math.max(summary.safeTon > 0 ? 12 : 0, (summary.safeTon / segmentBase) * 100);
  const segRemPct = Math.max(summary.remainingCap > 0 ? 12 : 0, (summary.remainingCap / segmentBase) * 100);

  return (
    <section className="space-y-4">
      {/* =====================================================================
          STAGE 1: 3D ISOMETRIC SPATIAL WAREHOUSE VIEWPORT + FLOATING HUD CARDS
          ===================================================================== */}
      <div className="relative rounded-[24px] overflow-hidden border-[1.5px] border-white/95 shadow-[0_20px_50px_-20px_rgba(38,48,88,0.22)] bg-[#eaeef7] min-h-[380px] lg:min-h-[430px]">
        {/* Interactive Zoomable 3D Warehouse Backdrop */}
        <div
          className="absolute inset-0 transition-transform duration-500 ease-out will-change-transform"
          style={{ transform: `scale(${zoom})`, transformOrigin: '52% 48%' }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/velohub-warehouse-3d.jpg"
            alt="SPINDO Unit 5 3D Isometric Warehouse"
            className="h-full w-full object-cover object-center select-none pointer-events-none"
          />
        </div>

        {/* Soft atmospheric edge sheen */}
        <div
          className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#eef1f9]/35 via-transparent to-[#eef1f9]/35"
          aria-hidden="true"
        />

        {/* Pulsing Spatial Callout Pins on 3D Warehouse */}
        <div
          className="pointer-events-none hidden lg:flex items-center absolute left-[35.5%] top-[34%] z-10"
          aria-hidden="true"
        >
          <span className="h-3.5 w-3.5 rounded-full bg-[#ff6b2c] ring-4 ring-white shadow-[0_0_0_8px_rgba(255,107,44,0.22)] animate-pulse" />
          <span className="h-[2px] w-10 bg-white/90 shadow-xs -ml-14" />
        </div>

        <div
          className="pointer-events-none hidden lg:flex items-center absolute left-[63.5%] top-[32%] z-10"
          aria-hidden="true"
        >
          <span className="h-3.5 w-3.5 rounded-full bg-[#8ad81f] ring-4 ring-white shadow-[0_0_0_8px_rgba(138,216,31,0.24)] animate-pulse" />
          <span className="h-[2px] w-12 bg-white/90 shadow-xs" />
        </div>

        {/* LEFT FLOATING GLASS HUD CARD (Mirrors VeloHub "Active Fleet") */}
        <div className="relative lg:absolute lg:left-4 lg:top-4 lg:bottom-4 z-20 m-3 lg:m-0 lg:w-[276px] velohub-glass rounded-[20px] p-4 flex flex-col justify-between gap-3">
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-[#121726]">Utilisasi Gudang Aktif</span>
              {focusedGudang ? (
                <button
                  type="button"
                  onClick={() => {
                    setFocusedGudang(null);
                    onSelectGudang?.('ALL');
                  }}
                  className="inline-flex items-center gap-1 text-[10px] font-bold text-[#6c63ff] hover:underline cursor-pointer"
                  title="Reset fokus gudang"
                >
                  <RotateCcw className="h-2.5 w-2.5" />
                  Reset
                </button>
              ) : (
                <span className="h-2.5 w-2.5 rounded-full bg-[#e2e6f2] border border-white" />
              )}
            </div>

            <div className="flex items-baseline gap-1.5 flex-wrap">
              <span className="text-[26px] font-extrabold tracking-tight text-[#121726] font-tabular leading-none">
                {formatTon(summary.totalStock, { decimals: 1 })}
              </span>
              <span className="text-[11px] font-semibold text-[#646f8a] font-tabular">
                / {formatTon(summary.totalCap, { decimals: 0 })} Ton
              </span>
            </div>

            <VeloProgressBar percent={summary.utilPct} color="orange" />

            <p className="text-[11px] font-medium text-[#646f8a]">
              {summary.overList.length > 0
                ? `${summary.overList.length} gudang >90% • Sisa ${formatTon(summary.remainingCap, { decimals: 0 })} T`
                : `Semua gudang aman • Sisa ${formatTon(summary.remainingCap, { decimals: 0 })} T`}
            </p>
          </div>

          {/* 4 Recessed White Sector Rows */}
          <div className="space-y-1.5">
            {summary.sortedByUtil.slice(0, 4).map((w) => {
              const isSelected = focusedGudang === w.gudang;
              const dotCls =
                w.persenTerisi > 90
                  ? 'bg-[#ff6b2c]'
                  : w.persenTerisi > 80
                  ? 'bg-[#f59e0b]'
                  : 'bg-[#6c63ff]';
              return (
                <button
                  key={w.gudang}
                  type="button"
                  onClick={() => {
                    const next = isSelected ? null : w.gudang;
                    setFocusedGudang(next);
                    onSelectGudang?.(next ?? 'ALL');
                  }}
                  className={cn(
                    'w-full velohub-subtile rounded-xl px-3 py-2 flex items-center justify-between gap-2 text-xs transition-all cursor-pointer text-left',
                    isSelected
                      ? 'ring-2 ring-[#6c63ff]/50 bg-white border-[#6c63ff]/40'
                      : 'hover:bg-white hover:border-[#d4d0ff]'
                  )}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className={cn('h-2.5 w-2.5 rounded-[4px] shrink-0', dotCls)} />
                    <span className="font-bold text-[#121726] truncate">{w.gudang}</span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0 font-tabular">
                    <span className="text-[11px] text-[#646f8a] font-medium">
                      {formatTon(w.stock, { decimals: 0 })} T
                    </span>
                    <span
                      className={cn(
                        'text-[11px] font-extrabold',
                        w.persenTerisi > 90
                          ? 'text-[#ff6b2c]'
                          : w.persenTerisi > 80
                          ? 'text-[#d97706]'
                          : 'text-[#5b52f6]'
                      )}
                    >
                      {formatPercent(w.persenTerisi, 0)}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* RIGHT FLOATING GLASS HUD CARD (Mirrors VeloHub "Sorting Efficiency") */}
        <div className="hidden lg:flex flex-col gap-2.5 absolute right-16 top-6 z-20 w-[244px] velohub-glass rounded-[20px] p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-[#121726]">Efisiensi Fast Moving</span>
            <span className="h-2.5 w-2.5 rounded-full bg-[#e2e6f2] border border-white" />
          </div>

          <div className="space-y-0.5">
            <div className="text-[28px] font-extrabold tracking-tight text-[#121726] font-tabular leading-none">
              {formatPercent(summary.fastMovingRatio)}
            </div>
            <div className="text-[11px] font-medium text-[#646f8a] font-tabular">
              {formatTon(summary.fastMovingTon, { decimals: 1 })} T Prime • {formatTon(slowMovingTon, { decimals: 1 })} T Slow
            </div>
          </div>

          <VeloProgressBar percent={summary.fastMovingRatio} color="lime" />

          {activeFocusItem && (
            <div className="pt-2 border-t border-white/80 flex items-center justify-between text-[10.5px]">
              <span className="text-[#646f8a] font-medium truncate">
                Fokus: <strong className="text-[#121726]">{activeFocusItem.gudang}</strong>
              </span>
              <span className="font-tabular font-bold text-[#5b52f6]">
                {formatPercent(activeFocusItem.persenTerisi)}
              </span>
            </div>
          )}
        </div>

        {/* RIGHT-EDGE VERTICAL VIOLET ZOOM SLIDER + +/- BUTTONS (Exact VeloHub Control) */}
        <div className="hidden sm:flex flex-col items-center gap-2 absolute right-3.5 top-1/2 -translate-y-1/2 z-20">
          <div className="relative h-28 w-2.5 rounded-full bg-white/90 border border-white shadow-sm flex items-end justify-center p-0.5">
            <div
              className="w-full rounded-full bg-gradient-to-t from-[#5b52f6] to-[#8f86ff] transition-all duration-300"
              style={{ height: `${Math.max(15, Math.min(100, zoomPercent))}%` }}
            />
            <span
              className="absolute left-1/2 -translate-x-1/2 w-4 h-1.5 rounded-full bg-[#6c63ff] ring-2 ring-white shadow-xs transition-all duration-300"
              style={{ bottom: `calc(${Math.max(12, Math.min(92, zoomPercent))}% - 3px)` }}
            />
          </div>
          <button
            type="button"
            onClick={handleZoomIn}
            disabled={zoom >= 1.4}
            className="h-8 w-8 rounded-full bg-white/92 border border-white text-[#121726] hover:text-[#6c63ff] shadow-md flex items-center justify-center transition-all cursor-pointer disabled:opacity-45"
            title="Perbesar tampilan 3D"
            aria-label="Zoom in"
          >
            <Plus className="h-4 w-4" strokeWidth={2.2} />
          </button>
          <button
            type="button"
            onClick={handleZoomOut}
            disabled={zoom <= 0.95}
            className="h-8 w-8 rounded-full bg-white/92 border border-white text-[#121726] hover:text-[#6c63ff] shadow-md flex items-center justify-center transition-all cursor-pointer disabled:opacity-45"
            title="Perkecil tampilan 3D"
            aria-label="Zoom out"
          >
            <Minus className="h-4 w-4" strokeWidth={2.2} />
          </button>
        </div>
      </div>

      {/* =====================================================================
          STAGE 2: VELOHUB 4-COLUMN FROSTED GLASS BENTO COMMAND STRIP
          ===================================================================== */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-[minmax(0,2.7fr)_minmax(0,3.9fr)_minmax(0,2.9fr)_minmax(0,2.5fr)] gap-4">
        {/* COL 1: Status Kapasitas + Top 4 Distribusi Forecast */}
        <div className="flex flex-col gap-4">
          {/* Status Overview */}
          <div className="velohub-glass rounded-[20px] p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-[#121726]">Status Kapasitas</span>
              <span className="velohub-subtile px-2 py-0.5 rounded-lg text-[11px] font-extrabold text-[#121726] font-tabular">
                {formatTon(summary.totalStock, { decimals: 0 })} T
              </span>
            </div>

            <div className="flex items-center gap-1 h-3 w-full">
              {segOverPct > 0 && (
                <div
                  className="h-full rounded-md bg-[#ff6b2c]"
                  style={{ width: `${segOverPct}%` }}
                  title={`Overcapacity (>90%): ${formatTon(summary.overTon)} T`}
                />
              )}
              {segWarnPct > 0 && (
                <div
                  className="h-full rounded-md bg-[#f59e0b]"
                  style={{ width: `${segWarnPct}%` }}
                  title={`Waspada (80-90%): ${formatTon(summary.warnTon)} T`}
                />
              )}
              {segSafePct > 0 && (
                <div
                  className="h-full rounded-md bg-[#6c63ff]"
                  style={{ width: `${segSafePct}%` }}
                  title={`Optimal (<80%): ${formatTon(summary.safeTon)} T`}
                />
              )}
              {segRemPct > 0 && (
                <div
                  className="h-full rounded-md bg-[#8ad81f]"
                  style={{ width: `${segRemPct}%` }}
                  title={`Sisa Ruang: ${formatTon(summary.remainingCap)} T`}
                />
              )}
            </div>

            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10.5px] text-[#646f8a] font-medium">
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-[3px] bg-[#ff6b2c]" />
                Over ({summary.overList.length})
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-[3px] bg-[#f59e0b]" />
                Waspada ({summary.warnList.length})
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-[3px] bg-[#6c63ff]" />
                Optimal ({summary.safeList.length})
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-[3px] bg-[#8ad81f]" />
                Sisa Ruang
              </span>
            </div>
          </div>

          {/* Top 4 Tonase Gudang (Mirrors VeloHub "Shipping forecast") */}
          <div className="velohub-glass rounded-[20px] p-4 flex-1 flex flex-col justify-between gap-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-[#121726]">Puncak Beban Gudang</span>
              <span className="text-[10px] font-semibold text-[#646f8a]">Top 4 Tonase</span>
            </div>

            <div className="grid grid-cols-4 gap-2 items-end h-28 pt-5">
              {top4Forecast.map((w, idx) => {
                const hPct = Math.max(24, Math.round((w.stock / maxForecastStock) * 100));
                const isPeak = idx === 0;
                return (
                  <div key={w.gudang} className="flex flex-col items-center justify-end h-full relative">
                    {isPeak && (
                      <span className="absolute -top-5 px-1.5 py-0.5 rounded-md bg-white border border-white shadow-xs text-[9.5px] font-extrabold text-[#121726] font-tabular whitespace-nowrap">
                        {formatTon(w.stock, { decimals: 0 })} T
                      </span>
                    )}
                    <div
                      className={cn(
                        'w-full rounded-t-xl rounded-b-lg flex items-end justify-center pb-1.5 transition-all duration-500 border-t-2',
                        isPeak
                          ? 'bg-gradient-to-b from-[#7b74ff]/45 to-[#efeeff]/85 border-[#6c63ff] text-[#4a41d8]'
                          : 'bg-gradient-to-b from-[#d8dfef]/75 to-[#eef1f8]/90 border-[#b8c2da] text-[#646f8a]'
                      )}
                      style={{ height: `${hPct}%` }}
                      title={`${w.gudang}: ${formatTon(w.stock)} Ton (${formatPercent(w.persenTerisi)})`}
                    >
                      <span className="text-[10px] font-bold truncate px-0.5">{w.gudang}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* COL 2: Monitoring Gudang Realtime (Mirrors VeloHub "Realtime Shipping") */}
        <div className="velohub-glass rounded-[20px] p-4 flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-[#121726]">Monitoring Gudang Realtime</span>
            <button
              type="button"
              onClick={() => {
                const el = document.getElementById('spindo-capacity-table');
                el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
              }}
              className="text-[11px] font-bold text-[#6c63ff] hover:underline cursor-pointer"
            >
              Lihat semua
            </button>
          </div>

          <div className="space-y-2 flex-1">
            {summary.sortedByUtil.slice(0, 5).map((w, idx) => {
              const statusDot =
                w.persenTerisi > 100
                  ? 'bg-[#ef4444]'
                  : w.persenTerisi > 90
                  ? 'bg-[#ff6b2c]'
                  : w.persenTerisi > 80
                  ? 'bg-[#f59e0b]'
                  : 'bg-[#6c63ff]';
              const statusLabel =
                w.persenTerisi > 100
                  ? 'Over'
                  : w.persenTerisi > 90
                  ? 'Kritis'
                  : w.persenTerisi > 80
                  ? 'Waspada'
                  : 'Optimal';

              return (
                <div
                  key={w.gudang}
                  className="velohub-subtile rounded-xl px-2.5 py-2 flex items-center justify-between gap-2 text-xs hover:bg-white transition-colors"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="h-5 w-5 rounded-md bg-[#eef1f8] text-[#49536d] font-bold text-[10.5px] flex items-center justify-center shrink-0 font-tabular">
                      {idx + 1}
                    </span>
                    <span className="font-extrabold text-[#121726] shrink-0">{w.gudang}</span>
                    <span className="text-[10.5px] text-[#646f8a] font-tabular whitespace-nowrap flex items-center gap-1">
                      <span>{formatTon(w.stock, { decimals: 0 })} T</span>
                      <ArrowRight className="h-2.5 w-2.5 text-[#949eb8] shrink-0" />
                      <span>{formatTon(w.kapasitas, { decimals: 0 })} T</span>
                    </span>
                  </div>

                  <div className="inline-flex items-center gap-1.5 shrink-0">
                    <span className={cn('h-2 w-2 rounded-[3px]', statusDot)} />
                    <span className="text-[11px] font-bold text-[#333b52] whitespace-nowrap font-tabular">
                      {statusLabel}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* COL 3: Warehouse Health (Mirrors VeloHub "System Health") */}
        <div className="velohub-glass rounded-[20px] p-4 flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-[#121726]">Warehouse Health</span>
            <span className="h-2.5 w-2.5 rounded-full bg-[#e2e6f2] border border-white" />
          </div>

          <div className="grid grid-cols-3 gap-1.5">
            <div className="velohub-subtile rounded-xl px-1.5 py-2 text-center">
              <div className="text-[13px] font-extrabold text-[#121726] font-tabular">
                {formatPercent(summary.utilPct, 0)}
              </div>
              <div className="text-[9.5px] font-medium text-[#646f8a]">Terisi</div>
            </div>
            <div className="velohub-subtile rounded-xl px-1.5 py-2 text-center">
              <div className="text-[13px] font-extrabold text-[#121726] font-tabular">
                {formatPercent(summary.fastMovingRatio, 1)}
              </div>
              <div className="text-[9.5px] font-medium text-[#646f8a]">Fast %</div>
            </div>
            <div className="velohub-subtile rounded-xl px-1.5 py-2 text-center">
              <div className="text-[13px] font-extrabold text-[#121726] font-tabular">
                {summary.safeList.length}/{data.length}
              </div>
              <div className="text-[9.5px] font-medium text-[#646f8a]">Aman</div>
            </div>
          </div>

          <div className="space-y-3 pt-1">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[#646f8a] font-medium">Utilisasi Kapasitas</span>
                <span className="font-extrabold text-[#121726] font-tabular">
                  {formatPercent(summary.utilPct)}
                </span>
              </div>
              <VeloProgressBar percent={summary.utilPct} color="violet" />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[#646f8a] font-medium">Kesehatan Stock Prime</span>
                <span className="font-extrabold text-[#121726] font-tabular">
                  {formatPercent(summary.fastMovingRatio)}
                </span>
              </div>
              <VeloProgressBar percent={summary.fastMovingRatio} color="lime" />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[#646f8a] font-medium">Ruang Tersedia</span>
                <span className="font-extrabold text-[#121726] font-tabular">
                  {formatPercent(summary.availablePct)}
                </span>
              </div>
              <VeloProgressBar percent={summary.availablePct} color="violet" />
            </div>
          </div>
        </div>

        {/* COL 4: Warehouse Alerts + Mini 3D Bay Utilization Card */}
        <div className="flex flex-col gap-4">
          <div className="velohub-glass rounded-[20px] p-4 flex-1 flex flex-col justify-between gap-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-[#121726]">Alerts Gudang</span>
              <span className="h-2 w-2 rounded-full bg-[#ff6b2c]" />
            </div>

            <div className="space-y-1.5">
              {summary.alerts.length > 0 ? (
                summary.alerts.map((al) => (
                  <button
                    key={al.id}
                    type="button"
                    onClick={() => {
                      if (al.tab) onNavigateTab?.(al.tab);
                    }}
                    className="w-full velohub-subtile rounded-xl px-2.5 py-2 flex items-center justify-between gap-1.5 text-left hover:bg-white transition-colors cursor-pointer"
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <AlertTriangle className="h-3.5 w-3.5 text-[#ff6b2c] fill-[#ff6b2c]/15 shrink-0" />
                      <span className="text-[11px] font-bold text-[#121726] truncate">{al.code}</span>
                    </div>
                    <span className="text-[10px] font-semibold text-[#646f8a] font-tabular shrink-0">
                      {al.tag}
                    </span>
                  </button>
                ))
              ) : (
                <div className="velohub-subtile rounded-xl px-2.5 py-3 text-center text-[11px] font-semibold text-[#65a30d]">
                  Semua gudang optimal
                </div>
              )}
            </div>
          </div>

          {/* Mini 3D Utilization Tile (Mirrors VeloHub bottom-right "80%" miniature building card) */}
          <div className="velohub-glass rounded-[20px] p-1.5 relative overflow-hidden h-24">
            <div className="relative h-full w-full rounded-[14px] overflow-hidden">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/velohub-warehouse-3d.jpg"
                alt="Ringkasan Utilisasi Gudang"
                className="h-full w-full object-cover object-[24%_46%] scale-125 select-none pointer-events-none"
              />
              <div className="absolute inset-0 bg-[#6c63ff]/12 flex items-center justify-center">
                <div className="px-3.5 py-1 rounded-full bg-white/90 backdrop-blur-md border border-[#6c63ff]/40 shadow-sm text-xs font-extrabold text-[#121726] font-tabular">
                  {formatPercent(summary.utilPct, 0)}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
