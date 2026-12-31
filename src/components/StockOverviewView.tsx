'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Chart as ChartJS, registerables } from 'chart.js';
import { Bar, Doughnut, Line } from 'react-chartjs-2';
import {
  Boxes,
  Layers,
  Package,
  PieChart,
  BarChart3,
  TrendingUp,
  Table2,
  ShieldCheck,
  Warehouse,
  RotateCcw,
  RefreshCw,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  Hash,
} from 'lucide-react';
import type {
  WarehousePipeCapacity,
  CoilStripArea,
  PipeNCWarehouse,
  PipeNCItem,
  LooComparisonItem,
  UnfifoPipeItem,
  UnfifoCoilItem,
} from '@/types/warehouse';
import { formatTon, formatQty, formatPercent, cn } from '@/lib/utils';
import { tooltipStyle } from '@/lib/chartTheme';
import {
  MenuBanner,
  BannerSelect,
  SURFACE_SEGMENT_WRAP,
  SURFACE_SEGMENT_BTN,
  SURFACE_RESET_BTN,
} from './MenuBanner';
import { MetricCard } from './MetricCard';
import { CustomizableCard } from './CustomizableCard';
import { useRegisterHeaderExport } from './HeaderExportContext';
import { useUITheme } from './UIThemeContext';
import {
  classifyMaterialFamily,
  MATERIAL_FAMILY_META,
  type MaterialFamilyKey,
  type StockOverviewTrendResponse,
  buildEmptyMonthlyTrend,
} from '@/lib/stockOverviewUtils';

ChartJS.register(...registerables);

type StockScope = 'pipe' | 'all' | 'coil';
type SortKey = 'gudang' | 'wipTon' | 'fgTon' | 'coilTon' | 'totalTon' | 'contributionPct' | 'pcs' | 'skuCount';

interface StockOverviewViewProps {
  pipeCapacities: WarehousePipeCapacity[];
  coilStripData: CoilStripArea[];
  ncWarehouseData: PipeNCWarehouse[];
  ncItems: PipeNCItem[];
  looSTData: LooComparisonItem[];
  looLTData: LooComparisonItem[];
  unfifoPipeData: UnfifoPipeItem[];
  unfifoCoilData: UnfifoCoilItem[];
  lastUpdated?: string;
}

interface GudangRow {
  gudang: string;
  wipTon: number;
  wipLt: number;
  wipSt: number;
  fgTon: number;
  fgLt: number;
  fgSt: number;
  pipeTon: number;
  coilTon: number;
  totalTon: number;
  contributionPct: number;
  pcs: number;
  coilRollQty: number;
  skuCount: number;
  kapasitas: number;
  unrestrictedTon: number;
  qualityInspectionTon: number;
  blockedTon: number;
}

export const StockOverviewView: React.FC<StockOverviewViewProps> = ({
  pipeCapacities,
  coilStripData,
  ncWarehouseData,
  ncItems,
  looSTData,
  looLTData,
  unfifoPipeData,
  unfifoCoilData,
  lastUpdated,
}) => {
  const { isVeloHub } = useUITheme();
  const [scope, setScope] = useState<StockScope>('pipe');
  const [selectedGudang, setSelectedGudang] = useState<string>('ALL');
  const [materialMetric, setMaterialMetric] = useState<'ton' | 'sku'>('ton');
  const [sortKey, setSortKey] = useState<SortKey>('totalTon');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');
  const [isExporting, setIsExporting] = useState(false);

  const [trendData, setTrendData] = useState<StockOverviewTrendResponse>({
    months: buildEmptyMonthlyTrend(),
    snapshotCount2026: 0,
    snapshotCount2027: 0,
    source: 'empty',
  });
  const [isLoadingTrend, setIsLoadingTrend] = useState(true);

  const loadTrend = useCallback(async (forceRefresh = false) => {
    setIsLoadingTrend(true);
    try {
      const url = forceRefresh ? '/api/stock-overview-trend?refresh=1' : '/api/stock-overview-trend';
      const res = await fetch(url, { cache: 'no-store' });
      const json = await res.json().catch(() => null);
      if (res.ok && json?.success && Array.isArray(json.months)) {
        setTrendData({
          months: json.months,
          snapshotCount2026: Number(json.snapshotCount2026) || 0,
          snapshotCount2027: Number(json.snapshotCount2027) || 0,
          source: json.source || 'sqlite',
        });
      }
    } catch (err) {
      console.error('Failed to load stock overview trend:', err);
    } finally {
      setIsLoadingTrend(false);
    }
  }, []);

  useEffect(() => {
    loadTrend(false);
  }, [loadTrend]);

  // -------------------------------------------------------------------------
  // 1. Deduplicated SKU & Material Family Aggregation (Pipe + Coil)
  // -------------------------------------------------------------------------
  const skuCatalog = useMemo(() => {
    // Key: `${kind}|${gudang}|${kodeMaterial}` -> { gudang, code, family, tonase, qty, kind }
    const entries = new Map<
      string,
      {
        gudang: string;
        code: string;
        family: MaterialFamilyKey;
        tonase: number;
        qty: number;
        kind: 'pipe' | 'coil';
      }
    >();

    const upsertEntry = (
      kind: 'pipe' | 'coil',
      gudang: string,
      rawCode: string,
      tonase: number,
      qty: number,
      spec?: string,
      mode: 'add' | 'max' = 'max'
    ) => {
      const code = String(rawCode || '').trim().toUpperCase();
      if (!code || code === 'N/A' || code === '-') return;
      const g = gudang || 'Lainnya';
      const key = `${kind}|${g}|${code}`;
      const existing = entries.get(key);
      if (existing) {
        existing.tonase = mode === 'add' ? existing.tonase + tonase : Math.max(existing.tonase, tonase);
        existing.qty = mode === 'add' ? existing.qty + qty : Math.max(existing.qty, qty);
      } else {
        entries.set(key, {
          gudang: g,
          code,
          family: classifyMaterialFamily(code, spec),
          tonase,
          qty,
          kind,
        });
      }
    };

    // Pipe SKU dari LOO ST & LOO LT (per gudang breakdown)
    const addLooList = (list: LooComparisonItem[]) => {
      for (const item of list) {
        if (item.gudangBreakdown && Object.keys(item.gudangBreakdown).length > 0) {
          for (const [g, br] of Object.entries(item.gudangBreakdown)) {
            upsertEntry(
              'pipe',
              g,
              item.kodeMaterial,
              Number(br.totalStockTon) || 0,
              Number(br.totalStockQty ?? br.totalQty) || 0,
              undefined,
              'max'
            );
          }
        } else if (item.gudang) {
          upsertEntry(
            'pipe',
            item.gudang,
            item.kodeMaterial,
            Number(item.totalStockTon) || 0,
            Number(item.totalQty) || 0,
            undefined,
            'max'
          );
        }
      }
    };

    addLooList(looSTData);
    addLooList(looLTData);

    // Tambahan Pipe SKU dari unfifoPipeData (sum per gudang+kode terlebih dahulu)
    const unfifoPipeAgg = new Map<string, { gudang: string; code: string; tonase: number; qty: number }>();
    for (const item of unfifoPipeData) {
      const code = String(item.kodeMaterial || '').trim().toUpperCase();
      if (!code || code === 'N/A' || code === '-') continue;
      const g = item.gudang || 'Lainnya';
      const k = `${g}|${code}`;
      const prev = unfifoPipeAgg.get(k);
      if (prev) {
        prev.tonase += Number(item.tonase) || 0;
        prev.qty += Number(item.qtyBtg) || 0;
      } else {
        unfifoPipeAgg.set(k, {
          gudang: g,
          code,
          tonase: Number(item.tonase) || 0,
          qty: Number(item.qtyBtg) || 0,
        });
      }
    }
    for (const agg of unfifoPipeAgg.values()) {
      upsertEntry('pipe', agg.gudang, agg.code, agg.tonase, agg.qty, undefined, 'max');
    }

    // Tambahan Pipe SKU dari ncItems
    for (const item of ncItems) {
      upsertEntry('pipe', item.gudang, item.kodeMaterial, Number(item.totalTon) || 0, Number(item.qty) || 0, undefined, 'max');
    }

    // Coil & Strip SKU dari unfifoCoilData
    const coilAgg = new Map<string, { gudang: string; code: string; spec: string; tonase: number; qty: number }>();
    for (const item of unfifoCoilData) {
      const code = String(item.kodeMaterial || '').trim().toUpperCase();
      if (!code || code === 'N/A' || code === '-') continue;
      const g = item.gudang || 'Lainnya';
      const k = `${g}|${code}`;
      const prev = coilAgg.get(k);
      if (prev) {
        prev.tonase += Number(item.tonase) || 0;
        prev.qty += Number(item.qtyRoll) || 0;
      } else {
        coilAgg.set(k, {
          gudang: g,
          code,
          spec: item.specification || '',
          tonase: Number(item.tonase) || 0,
          qty: Number(item.qtyRoll) || 0,
        });
      }
    }
    for (const agg of coilAgg.values()) {
      upsertEntry('coil', agg.gudang, agg.code, agg.tonase, agg.qty, agg.spec, 'max');
    }

    return Array.from(entries.values());
  }, [looSTData, looLTData, unfifoPipeData, ncItems, unfifoCoilData]);

  // -------------------------------------------------------------------------
  // 2. Per-Warehouse Master Aggregation
  // -------------------------------------------------------------------------
  const allGudangRows = useMemo<GudangRow[]>(() => {
    const map = new Map<string, GudangRow>();
    const ensure = (g: string): GudangRow => {
      let row = map.get(g);
      if (!row) {
        row = {
          gudang: g,
          wipTon: 0,
          wipLt: 0,
          wipSt: 0,
          fgTon: 0,
          fgLt: 0,
          fgSt: 0,
          pipeTon: 0,
          coilTon: 0,
          totalTon: 0,
          contributionPct: 0,
          pcs: 0,
          coilRollQty: 0,
          skuCount: 0,
          kapasitas: 0,
          unrestrictedTon: 0,
          qualityInspectionTon: 0,
          blockedTon: 0,
        };
        map.set(g, row);
      }
      return row;
    };

    if (scope === 'pipe' || scope === 'all') {
      for (const p of pipeCapacities) {
        const row = ensure(p.gudang);
        row.wipLt += Number(p.wipLt) || 0;
        row.wipSt += Number(p.wipSt) || 0;
        row.wipTon += (Number(p.wipLt) || 0) + (Number(p.wipSt) || 0);
        row.fgLt += Number(p.fgLt) || 0;
        row.fgSt += Number(p.fgSt) || 0;
        row.fgTon += (Number(p.fgLt) || 0) + (Number(p.fgSt) || 0);
        row.pipeTon += Number(p.stock) || 0;
        row.kapasitas += Number(p.kapasitas) || 0;
      }

      // Qty batang & status SAP (Unrestricted = Prime, Quality Inspection = Grade C, Blocked = Grade E)
      for (const nc of ncWarehouseData) {
        const row = ensure(nc.gudang);
        const qtyVal = Number(nc.qty) || (Number(nc.qtyLt) || 0) + (Number(nc.qtySt) || 0);
        row.pcs += qtyVal;
        row.unrestrictedTon += Number(nc.prime) || 0;
        row.qualityInspectionTon += Number(nc.gradeC) || 0;
        row.blockedTon += Number(nc.gradeE) || 0;
      }

      // Fallback qty batang jika ncWarehouseData.qty masih 0 pada snapshot lama
      const unfifoQtyByGudang = new Map<string, number>();
      for (const item of unfifoPipeData) {
        unfifoQtyByGudang.set(
          item.gudang,
          (unfifoQtyByGudang.get(item.gudang) || 0) + (Number(item.qtyBtg) || 0)
        );
      }
      for (const row of map.values()) {
        if (row.pcs === 0 && unfifoQtyByGudang.has(row.gudang)) {
          row.pcs = unfifoQtyByGudang.get(row.gudang) || 0;
        }
        // Pastikan status SAP menyamai pipeTon secara konsisten (selisih non-NC masuk Unrestricted)
        const accountedStatus = row.unrestrictedTon + row.qualityInspectionTon + row.blockedTon;
        if (row.pipeTon > accountedStatus + 0.01) {
          row.unrestrictedTon += row.pipeTon - accountedStatus;
        }
      }
    }

    if (scope === 'coil' || scope === 'all') {
      for (const c of coilStripData) {
        const row = ensure(c.gudang);
        const cTon = Number(c.totalTon) || 0;
        row.coilTon += cTon;
        row.coilRollQty += Number(c.totalQty) || 0;
        row.unrestrictedTon += cTon;
        if (scope === 'coil') {
          row.kapasitas += Number(c.kapasitas) || 0;
        }
      }
    }

    // SKU unik per gudang sesuai scope
    const skuByGudang = new Map<string, Set<string>>();
    for (const entry of skuCatalog) {
      if (scope === 'pipe' && entry.kind !== 'pipe') continue;
      if (scope === 'coil' && entry.kind !== 'coil') continue;
      let set = skuByGudang.get(entry.gudang);
      if (!set) {
        set = new Set<string>();
        skuByGudang.set(entry.gudang, set);
      }
      set.add(entry.code);
    }

    const rows = Array.from(map.values())
      .map((r) => {
        const totalTon = scope === 'pipe' ? r.pipeTon : scope === 'coil' ? r.coilTon : r.pipeTon + r.coilTon;
        return {
          ...r,
          totalTon,
          skuCount: skuByGudang.get(r.gudang)?.size || 0,
        };
      })
      .filter((r) => r.totalTon > 0 || r.kapasitas > 0);

    const grandTotal = rows.reduce((acc, r) => acc + r.totalTon, 0);
    return rows.map((r) => ({
      ...r,
      contributionPct: grandTotal > 0 ? (r.totalTon / grandTotal) * 100 : 0,
    }));
  }, [scope, pipeCapacities, coilStripData, ncWarehouseData, unfifoPipeData, skuCatalog]);

  const gudangOptions = useMemo(
    () => [
      { value: 'ALL', label: `Semua Gudang (${allGudangRows.length})` },
      ...[...allGudangRows]
        .sort((a, b) => a.gudang.localeCompare(b.gudang, undefined, { numeric: true }))
        .map((r) => ({ value: r.gudang, label: r.gudang })),
    ],
    [allGudangRows]
  );

  // Reset selectedGudang if switching scope removes that gudang
  useEffect(() => {
    if (selectedGudang !== 'ALL' && !allGudangRows.some((r) => r.gudang === selectedGudang)) {
      setSelectedGudang('ALL');
    }
  }, [selectedGudang, allGudangRows]);

  const filteredRows = useMemo(() => {
    const base =
      selectedGudang === 'ALL'
        ? allGudangRows
        : allGudangRows.filter((r) => r.gudang === selectedGudang);
    const subtotal = base.reduce((acc, r) => acc + r.totalTon, 0);
    return base.map((r) => ({
      ...r,
      contributionPct: subtotal > 0 ? (r.totalTon / subtotal) * 100 : 0,
    }));
  }, [allGudangRows, selectedGudang]);

  const sortedRows = useMemo(() => {
    return [...filteredRows].sort((a, b) => {
      if (sortKey === 'gudang') {
        const cmp = a.gudang.localeCompare(b.gudang, undefined, { numeric: true });
        return sortOrder === 'asc' ? cmp : -cmp;
      }
      const diff = (a[sortKey] as number) - (b[sortKey] as number);
      return sortOrder === 'asc' ? diff : -diff;
    });
  }, [filteredRows, sortKey, sortOrder]);

  // -------------------------------------------------------------------------
  // 3. Aggregated KPIs, Material Family Breakdown, & SAP Stock Status
  // -------------------------------------------------------------------------
  const totals = useMemo(() => {
    const totalTon = filteredRows.reduce((s, r) => s + r.totalTon, 0);
    const pipeTon = filteredRows.reduce((s, r) => s + r.pipeTon, 0);
    const coilTon = filteredRows.reduce((s, r) => s + r.coilTon, 0);
    const wipTon = filteredRows.reduce((s, r) => s + r.wipTon, 0);
    const wipLt = filteredRows.reduce((s, r) => s + r.wipLt, 0);
    const wipSt = filteredRows.reduce((s, r) => s + r.wipSt, 0);
    const fgTon = filteredRows.reduce((s, r) => s + r.fgTon, 0);
    const fgLt = filteredRows.reduce((s, r) => s + r.fgLt, 0);
    const fgSt = filteredRows.reduce((s, r) => s + r.fgSt, 0);
    const pcs = filteredRows.reduce((s, r) => s + r.pcs, 0);
    const coilRollQty = filteredRows.reduce((s, r) => s + r.coilRollQty, 0);
    const kapasitas = filteredRows.reduce((s, r) => s + r.kapasitas, 0);
    const unrestrictedTon = filteredRows.reduce((s, r) => s + r.unrestrictedTon, 0);
    const qualityInspectionTon = filteredRows.reduce((s, r) => s + r.qualityInspectionTon, 0);
    const blockedTon = filteredRows.reduce((s, r) => s + r.blockedTon, 0);

    // Unique SKU count across filtered gudangs & active scope
    const uniqueSkus = new Set<string>();
    for (const entry of skuCatalog) {
      if (scope === 'pipe' && entry.kind !== 'pipe') continue;
      if (scope === 'coil' && entry.kind !== 'coil') continue;
      if (selectedGudang !== 'ALL' && entry.gudang !== selectedGudang) continue;
      uniqueSkus.add(entry.code);
    }

    const wipFgBase = wipTon + fgTon;
    const wipPct = wipFgBase > 0 ? (wipTon / wipFgBase) * 100 : 0;
    const fgPct = wipFgBase > 0 ? (fgTon / wipFgBase) * 100 : 0;
    const statusBase = Math.max(unrestrictedTon + qualityInspectionTon + blockedTon, 0.0001);

    return {
      totalTon,
      pipeTon,
      coilTon,
      wipTon,
      wipLt,
      wipSt,
      fgTon,
      fgLt,
      fgSt,
      pcs,
      coilRollQty,
      kapasitas,
      utilPct: kapasitas > 0 ? (totalTon / kapasitas) * 100 : 0,
      uniqueSkuCount: uniqueSkus.size,
      wipPct,
      fgPct,
      unrestrictedTon,
      unrestrictedPct: (unrestrictedTon / statusBase) * 100,
      qualityInspectionTon,
      qualityInspectionPct: (qualityInspectionTon / statusBase) * 100,
      blockedTon,
      blockedPct: (blockedTon / statusBase) * 100,
    };
  }, [filteredRows, skuCatalog, scope, selectedGudang]);

  // Material family breakdown (CR, HR, Galvanis, Pipa Hitam, Stainless, Lainnya)
  const materialBreakdown = useMemo(() => {
    const familyTon = new Map<MaterialFamilyKey, number>();
    const familySkus = new Map<MaterialFamilyKey, Set<string>>();

    for (const entry of skuCatalog) {
      if (scope === 'pipe' && entry.kind !== 'pipe') continue;
      if (scope === 'coil' && entry.kind !== 'coil') continue;
      if (selectedGudang !== 'ALL' && entry.gudang !== selectedGudang) continue;
      familyTon.set(entry.family, (familyTon.get(entry.family) || 0) + entry.tonase);
      let set = familySkus.get(entry.family);
      if (!set) {
        set = new Set<string>();
        familySkus.set(entry.family, set);
      }
      set.add(entry.code);
    }

    const keys: MaterialFamilyKey[] = ['CR', 'HR', 'Galvanis', 'Pipa Hitam', 'Stainless', 'Lainnya'];
    const rawItems = keys
      .map((k) => ({
        ...MATERIAL_FAMILY_META[k],
        ton: familyTon.get(k) || 0,
        skuCount: familySkus.get(k)?.size || 0,
      }))
      .filter((item) => item.ton > 0 || item.skuCount > 0)
      .sort((a, b) => (materialMetric === 'ton' ? b.ton - a.ton : b.skuCount - a.skuCount));

    const totalMatTon = rawItems.reduce((s, i) => s + i.ton, 0);
    const totalMatSku = rawItems.reduce((s, i) => s + i.skuCount, 0);

    return rawItems.map((i) => ({
      ...i,
      tonPct: totalMatTon > 0 ? (i.ton / totalMatTon) * 100 : 0,
      skuPct: totalMatSku > 0 ? (i.skuCount / totalMatSku) * 100 : 0,
    }));
  }, [skuCatalog, scope, selectedGudang, materialMetric]);

  // -------------------------------------------------------------------------
  // 4. Chart Datasets (automatically transformed by velohubChartPlugin in UI 2)
  // -------------------------------------------------------------------------
  const warehouseBarData = useMemo(() => {
    const ordered = [...filteredRows].sort((a, b) => b.totalTon - a.totalTon);
    const datasets: any[] = [];
    if (scope === 'pipe' || scope === 'all') {
      datasets.push(
        {
          label: 'WIP (Ton)',
          data: ordered.map((r) => Number(r.wipTon.toFixed(2))),
          backgroundColor: '#059669',
          hoverBackgroundColor: '#047857',
          borderRadius: 6,
          barPercentage: 0.72,
          categoryPercentage: 0.78,
        },
        {
          label: 'FG (Ton)',
          data: ordered.map((r) => Number(r.fgTon.toFixed(2))),
          backgroundColor: '#10b981',
          hoverBackgroundColor: '#059669',
          borderRadius: 6,
          barPercentage: 0.72,
          categoryPercentage: 0.78,
        }
      );
    }
    if (scope === 'coil' || scope === 'all') {
      datasets.push({
        label: 'Coil & Strip (Ton)',
        data: ordered.map((r) => Number(r.coilTon.toFixed(2))),
        backgroundColor: '#d97706',
        hoverBackgroundColor: '#b45309',
        borderRadius: 6,
        barPercentage: 0.72,
        categoryPercentage: 0.78,
      });
    }
    return {
      labels: ordered.map((r) => r.gudang),
      datasets,
    };
  }, [filteredRows, scope]);

  const wipFgDonutData = useMemo(() => {
    if (scope === 'coil') {
      const coilSum = coilStripData
        .filter((c) => selectedGudang === 'ALL' || c.gudang === selectedGudang)
        .reduce((s, c) => s + (Number(c.coilTon) || 0), 0);
      const stripSum = coilStripData
        .filter((c) => selectedGudang === 'ALL' || c.gudang === selectedGudang)
        .reduce((s, c) => s + (Number(c.stripTon) || 0), 0);
      return {
        labels: ['Coil (Ton)', 'Strip (Ton)'],
        datasets: [
          {
            data: [Number(coilSum.toFixed(2)), Number(stripSum.toFixed(2))],
            backgroundColor: ['#059669', '#d97706'],
            hoverBackgroundColor: ['#047857', '#b45309'],
            borderColor: '#ffffff',
            borderWidth: 2,
          },
        ],
      };
    }

    return {
      labels: ['WIP (Ton)', 'FG (Ton)'],
      datasets: [
        {
          data: [Number(totals.wipTon.toFixed(2)), Number(totals.fgTon.toFixed(2))],
          backgroundColor: ['#059669', '#10b981'],
          hoverBackgroundColor: ['#047857', '#059669'],
          borderColor: '#ffffff',
          borderWidth: 2,
        },
      ],
    };
  }, [scope, coilStripData, selectedGudang, totals.wipTon, totals.fgTon]);

  const materialChartData = useMemo(() => {
    return {
      labels: materialBreakdown.map((m) => m.label),
      datasets: [
        {
          label: materialMetric === 'ton' ? 'Tonase (Ton)' : 'Jumlah SKU',
          data: materialBreakdown.map((m) =>
            materialMetric === 'ton' ? Number(m.ton.toFixed(2)) : m.skuCount
          ),
          backgroundColor: materialBreakdown.map((m) => m.colorFore),
          borderRadius: 8,
          barThickness: 20,
        },
      ],
    };
  }, [materialBreakdown, materialMetric]);

  const trendChartData = useMemo(() => {
    const pickVal = (snap: { pipeTon: number; coilTon: number; totalTon: number } | null) => {
      if (!snap) return null;
      if (scope === 'pipe') return snap.pipeTon;
      if (scope === 'coil') return snap.coilTon;
      return snap.totalTon;
    };

    const series2026 = trendData.months.map((m) => pickVal(m.y2026));
    const series2027 = trendData.months.map((m) => pickVal(m.y2027));

    return {
      labels: trendData.months.map((m) => m.label),
      datasets: [
        {
          label: 'Stock 2026 (Ton)',
          data: series2026,
          borderColor: '#059669',
          backgroundColor: 'rgba(5, 150, 105, 0.14)',
          fill: true,
          tension: 0.35,
          borderWidth: 2.5,
          pointRadius: 4,
          pointHoverRadius: 6,
          pointBackgroundColor: '#ffffff',
          pointBorderColor: '#059669',
          pointBorderWidth: 2.5,
          spanGaps: true,
        },
        {
          label: 'Stock 2027 (Ton)',
          data: series2027,
          borderColor: '#d97706',
          backgroundColor: 'rgba(217, 119, 6, 0.12)',
          fill: true,
          tension: 0.35,
          borderWidth: 2.5,
          borderDash: [5, 4],
          pointRadius: 4,
          pointHoverRadius: 6,
          pointBackgroundColor: '#ffffff',
          pointBorderColor: '#d97706',
          pointBorderWidth: 2.5,
          spanGaps: true,
        },
      ],
    };
  }, [trendData.months, scope]);

  const trendSummary = useMemo(() => {
    const pickVal = (snap: { pipeTon: number; coilTon: number; totalTon: number } | null) => {
      if (!snap) return null;
      if (scope === 'pipe') return snap.pipeTon;
      if (scope === 'coil') return snap.coilTon;
      return snap.totalTon;
    };
    const vals2026 = trendData.months.map((m) => pickVal(m.y2026)).filter((v): v is number => v !== null && v > 0);
    const vals2027 = trendData.months.map((m) => pickVal(m.y2027)).filter((v): v is number => v !== null && v > 0);
    const avg2026 = vals2026.length > 0 ? vals2026.reduce((a, b) => a + b, 0) / vals2026.length : 0;
    const avg2027 = vals2027.length > 0 ? vals2027.reduce((a, b) => a + b, 0) / vals2027.length : 0;
    return {
      months2026: vals2026.length,
      months2027: vals2027.length,
      avg2026,
      avg2027,
    };
  }, [trendData.months, scope]);

  // -------------------------------------------------------------------------
  // 5. Header Export Excel (Dynamic Import xlsx)
  // -------------------------------------------------------------------------
  const handleExportExcel = useCallback(async () => {
    if (isExporting) return;
    setIsExporting(true);
    try {
      const XLSX = await import('xlsx');
      const wb = XLSX.utils.book_new();

      const gudangSheetRows = [
        ...sortedRows.map((r) => ({
          Warehouse: r.gudang,
          'WIP (Ton)': Number(r.wipTon.toFixed(2)),
          'FG (Ton)': Number(r.fgTon.toFixed(2)),
          ...(scope !== 'pipe' ? { 'Coil & Strip (Ton)': Number(r.coilTon.toFixed(2)) } : {}),
          'Total (Ton)': Number(r.totalTon.toFixed(2)),
          'Kontribusi (%)': Number(r.contributionPct.toFixed(2)),
          'Total (Pcs)': Math.round(r.pcs),
          'Total SKU': r.skuCount,
          'Unrestricted (Ton)': Number(r.unrestrictedTon.toFixed(2)),
          'Quality Inspection (Ton)': Number(r.qualityInspectionTon.toFixed(2)),
          'Blocked (Ton)': Number(r.blockedTon.toFixed(2)),
        })),
        {
          Warehouse: 'Total',
          'WIP (Ton)': Number(totals.wipTon.toFixed(2)),
          'FG (Ton)': Number(totals.fgTon.toFixed(2)),
          ...(scope !== 'pipe' ? { 'Coil & Strip (Ton)': Number(totals.coilTon.toFixed(2)) } : {}),
          'Total (Ton)': Number(totals.totalTon.toFixed(2)),
          'Kontribusi (%)': 100,
          'Total (Pcs)': Math.round(totals.pcs),
          'Total SKU': totals.uniqueSkuCount,
          'Unrestricted (Ton)': Number(totals.unrestrictedTon.toFixed(2)),
          'Quality Inspection (Ton)': Number(totals.qualityInspectionTon.toFixed(2)),
          'Blocked (Ton)': Number(totals.blockedTon.toFixed(2)),
        },
      ];
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(gudangSheetRows), 'Stock Per Gudang');

      const matSheetRows = materialBreakdown.map((m) => ({
        'Jenis Material': m.label,
        Spesifikasi: m.shortDesc,
        'Tonase (Ton)': Number(m.ton.toFixed(2)),
        'Kontribusi Ton (%)': Number(m.tonPct.toFixed(2)),
        'Jumlah SKU': m.skuCount,
      }));
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(matSheetRows), 'Jenis Material');

      const trendSheetRows = trendData.months.map((m) => ({
        Bulan: m.label,
        '2026 Pipa (Ton)': m.y2026?.pipeTon ?? '',
        '2026 Coil (Ton)': m.y2026?.coilTon ?? '',
        '2026 Total (Ton)': m.y2026?.totalTon ?? '',
        '2027 Pipa (Ton)': m.y2027?.pipeTon ?? '',
        '2027 Coil (Ton)': m.y2027?.coilTon ?? '',
        '2027 Total (Ton)': m.y2027?.totalTon ?? '',
      }));
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(trendSheetRows), 'Trend 2026 vs 2027');

      const dateSlug = (lastUpdated || new Date().toISOString().slice(0, 10)).replace(/[^0-9A-Za-z_-]/g, '_');
      XLSX.writeFile(wb, `SPINDO_Stock_Overview_${dateSlug}.xlsx`);
    } catch (err) {
      console.error('Failed to export Stock Overview Excel:', err);
    } finally {
      setIsExporting(false);
    }
  }, [isExporting, sortedRows, scope, totals, materialBreakdown, trendData.months, lastUpdated]);

  useRegisterHeaderExport(
    useMemo(
      () => ({
        onExport: handleExportExcel,
        loading: isExporting,
        label: 'Export Excel',
        title: 'Unduh laporan Stock Overview (.xlsx)',
      }),
      [handleExportExcel, isExporting]
    )
  );

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortOrder(key === 'gudang' ? 'asc' : 'desc');
    }
  };

  const renderSortIcon = (key: SortKey) => {
    if (sortKey !== key) return <ArrowUpDown className="h-3 w-3 opacity-40" />;
    return sortOrder === 'asc' ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />;
  };

  const hasActiveFilter = scope !== 'pipe' || selectedGudang !== 'ALL';

  return (
    <div className="space-y-6">
      <MenuBanner
        title="Stock Overview"
        icon={Boxes}
        watermark="overview"
        filterLabel="Filter"
        filterBar={
          <div className="flex flex-wrap items-center justify-between gap-2 w-full">
            <div className="flex flex-wrap items-center gap-2">
              <div className={SURFACE_SEGMENT_WRAP} role="group" aria-label="Pilih cakupan stock">
                <button
                  type="button"
                  onClick={() => setScope('pipe')}
                  className={SURFACE_SEGMENT_BTN(scope === 'pipe')}
                >
                  Stock Pipa
                </button>
                <button
                  type="button"
                  onClick={() => setScope('all')}
                  className={SURFACE_SEGMENT_BTN(scope === 'all')}
                >
                  Semua (+ Coil)
                </button>
                <button
                  type="button"
                  onClick={() => setScope('coil')}
                  className={SURFACE_SEGMENT_BTN(scope === 'coil')}
                >
                  Coil &amp; Strip
                </button>
              </div>

              <BannerSelect
                value={selectedGudang}
                onChange={setSelectedGudang}
                options={gudangOptions}
                icon={Warehouse}
                variant="surface"
                ariaLabel="Filter gudang"
              />

              {hasActiveFilter && (
                <button
                  type="button"
                  onClick={() => {
                    setScope('pipe');
                    setSelectedGudang('ALL');
                  }}
                  className={SURFACE_RESET_BTN}
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>Reset</span>
                </button>
              )}
            </div>

            <div className="text-[11px] font-semibold text-[#787470] font-tabular">
              {filteredRows.length} Gudang aktif • {formatQty(totals.uniqueSkuCount)} SKU terdata
            </div>
          </div>
        }
      />

      {/* =====================================================================
          ROW 1: 4 MAIN KPI CARDS (Ton, Pcs, SKU/Material, WIP vs FG)
          ===================================================================== */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <MetricCard
          title="Total Stock (Ton)"
          value={`${formatTon(totals.totalTon, { decimals: 1 })} T`}
          subValue={totals.kapasitas > 0 ? `/ ${formatTon(totals.kapasitas, { decimals: 0 })} T` : undefined}
          description={
            scope === 'all'
              ? `Pipa ${formatTon(totals.pipeTon, { decimals: 0 })} T • Coil ${formatTon(totals.coilTon, { decimals: 0 })} T`
              : scope === 'coil'
              ? `${formatQty(totals.coilRollQty)} Roll / Strip`
              : `Utilisasi ${formatPercent(totals.utilPct)} kapasitas`
          }
          badge={totals.kapasitas > 0 ? formatPercent(totals.utilPct) : undefined}
          icon={Boxes}
          variant="blue"
        />

        <MetricCard
          title={scope === 'coil' ? 'Total Stock (Roll)' : 'Total Stock (Pcs)'}
          value={
            scope === 'coil'
              ? `${formatQty(totals.coilRollQty)} Roll`
              : `${formatQty(totals.pcs)} Pcs`
          }
          subValue={scope === 'all' && totals.coilRollQty > 0 ? `+ ${formatQty(totals.coilRollQty)} Roll` : undefined}
          description={
            scope === 'coil'
              ? 'Total roll induk & strip'
              : 'Batang seluruh grade & kategori'
          }
          badge={`${filteredRows.length} Gudang`}
          icon={Package}
          variant="default"
        />

        <MetricCard
          title="Total SKU / Material"
          value={`${formatQty(totals.uniqueSkuCount)}`}
          subValue="SKU Unik"
          description={`${materialBreakdown.length} kelompok jenis material aktif`}
          badge={materialBreakdown[0] ? `Top: ${materialBreakdown[0].key}` : undefined}
          icon={Hash}
          variant="blue"
        />

        <MetricCard
          title="Kategori WIP vs FG"
          value={scope === 'coil' ? 'Raw Material' : `${formatPercent(totals.wipPct, 1)} / ${formatPercent(totals.fgPct, 1)}`}
          description={
            scope === 'coil'
              ? `Coil & Strip • ${formatTon(totals.coilTon, { decimals: 1 })} T`
              : `WIP ${formatTon(totals.wipTon, { decimals: 1 })} T • FG ${formatTon(totals.fgTon, { decimals: 1 })} T`
          }
          badge={scope === 'coil' ? 'BB Induk' : 'WIP / FG'}
          icon={Layers}
          variant={totals.wipPct > 65 ? 'warning' : 'default'}
        />
      </div>

      {/* =====================================================================
          ROW 2: STOCK PER GUDANG + KATEGORI WIP/FG + STATUS SAP (UNR/QI/BLK)
          ===================================================================== */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Stock Per Gudang Stacked Bar */}
        <CustomizableCard
          id="overview-warehouse-bar"
          title="Stock per Gudang"
          subtitle="Distribusi tonase WIP & FG per gudang"
          icon={BarChart3}
          width="col-span-4"
          badge={
            <span className="fore-dashed-pill text-[10px] font-bold px-2.5 py-0.5">
              {filteredRows.length} Gudang
            </span>
          }
        >
          {(expanded) => (
            <div className={cn('w-full pt-1', expanded ? 'h-96' : 'h-64')}>
              <Bar
                data={warehouseBarData}
                options={{
                  responsive: true,
                  maintainAspectRatio: false,
                  plugins: {
                    legend: {
                      position: 'bottom',
                      labels: {
                        usePointStyle: true,
                        boxWidth: 8,
                        font: { size: 11, weight: 600 },
                        color: '#59575c',
                      },
                    },
                    tooltip: {
                      ...tooltipStyle,
                      callbacks: {
                        label: (ctx) => ` ${ctx.dataset.label}: ${formatTon(Number(ctx.parsed.y) || 0)} Ton`,
                      },
                    },
                  },
                  scales: {
                    x: {
                      stacked: true,
                      grid: { display: false },
                      ticks: { font: { size: 11, weight: 600 }, color: '#59575c' },
                    },
                    y: {
                      stacked: true,
                      grid: { color: 'rgba(148, 163, 184, 0.16)' },
                      ticks: { font: { size: 10 }, color: '#787470' },
                    },
                  },
                }}
              />
            </div>
          )}
        </CustomizableCard>

        {/* Kategori WIP vs FG Donut */}
        <CustomizableCard
          id="overview-wip-fg"
          title={scope === 'coil' ? 'Komposisi Coil vs Strip' : 'Kategori WIP & FG'}
          subtitle={scope === 'coil' ? 'Proporsi coil induk vs strip' : 'Proporsi WIP vs Finished Goods'}
          icon={PieChart}
          width="col-span-4"
        >
          {(expanded) => (
            <div className="flex flex-col justify-between h-full gap-3">
              <div className={cn('relative flex items-center justify-center my-auto', expanded ? 'h-72' : 'h-44')}>
                <Doughnut
                  data={wipFgDonutData}
                  options={{
                    responsive: true,
                    maintainAspectRatio: false,
                    cutout: '72%',
                    plugins: {
                      legend: { display: false },
                      tooltip: {
                        ...tooltipStyle,
                        callbacks: {
                          label: (ctx) => ` ${ctx.label}: ${formatTon(Number(ctx.parsed) || 0)} Ton`,
                        },
                      },
                    },
                  }}
                />
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
                  <span className="text-xl font-extrabold font-tabular text-[#1a4034] tracking-tight">
                    {formatTon(scope === 'coil' ? totals.coilTon : totals.wipTon + totals.fgTon, { decimals: 1 })}
                  </span>
                  <span className="text-[10px] font-bold uppercase tracking-widest text-[#787470]">
                    TOTAL TON
                  </span>
                </div>
              </div>

              {scope !== 'coil' ? (
                <div className="space-y-2 pt-2.5 border-t border-[#efece6] text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className={cn('h-2.5 w-2.5 rounded-full shrink-0', isVeloHub ? 'bg-[#6c63ff]' : 'bg-[#059669]')} />
                      <span className="font-semibold text-[#59575c]">WIP</span>
                      <span className="text-[10px] text-[#787470] font-tabular">
                        (LT {formatTon(totals.wipLt, { decimals: 0 })} / ST {formatTon(totals.wipSt, { decimals: 0 })})
                      </span>
                    </div>
                    <span className="font-tabular font-extrabold text-[#1a4034] whitespace-nowrap">
                      {formatTon(totals.wipTon, { decimals: 1 })} T ({formatPercent(totals.wipPct, 0)})
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className={cn('h-2.5 w-2.5 rounded-full shrink-0', isVeloHub ? 'bg-[#8ad81f]' : 'bg-[#10b981]')} />
                      <span className="font-semibold text-[#59575c]">FG</span>
                      <span className="text-[10px] text-[#787470] font-tabular">
                        (LT {formatTon(totals.fgLt, { decimals: 0 })} / ST {formatTon(totals.fgSt, { decimals: 0 })})
                      </span>
                    </div>
                    <span className="font-tabular font-extrabold text-[#1a4034] whitespace-nowrap">
                      {formatTon(totals.fgTon, { decimals: 1 })} T ({formatPercent(totals.fgPct, 0)})
                    </span>
                  </div>
                </div>
              ) : (
                <div className="pt-2.5 border-t border-[#efece6] text-xs text-[#787470] text-center font-medium">
                  Total {formatQty(totals.coilRollQty)} Roll / Strip di {filteredRows.length} Gudang
                </div>
              )}
            </div>
          )}
        </CustomizableCard>

        {/* Status Unrestricted, Quality Inspection, & Blocked */}
        <CustomizableCard
          id="overview-sap-status"
          title="Status Stock SAP"
          subtitle="Unrestricted, Quality Inspection & Blocked"
          icon={ShieldCheck}
          width="col-span-4"
        >
          {() => {
            const statusItems = [
              {
                key: 'unrestricted',
                label: 'Unrestricted',
                sub: 'Stock Prime siap pakai / kirim',
                ton: totals.unrestrictedTon,
                pct: totals.unrestrictedPct,
                barCls: isVeloHub ? 'bg-[#6c63ff]' : 'bg-[#006041]',
                dotCls: isVeloHub ? 'bg-[#6c63ff]' : 'bg-[#006041]',
                pillCls: isVeloHub
                  ? 'bg-[#efeeff] text-[#5b52f6] border-[#d4d0ff]'
                  : 'bg-[#e7f0ee] text-[#006041] border-[#cde0d9]',
              },
              {
                key: 'qi',
                label: 'Quality Inspection',
                sub: 'NC Grade C (proses inspeksi & repair)',
                ton: totals.qualityInspectionTon,
                pct: totals.qualityInspectionPct,
                barCls: isVeloHub ? 'bg-[#ff8a2b]' : 'bg-amber-500',
                dotCls: isVeloHub ? 'bg-[#ff8a2b]' : 'bg-amber-500',
                pillCls: 'bg-amber-50 text-amber-800 border-amber-200',
              },
              {
                key: 'blocked',
                label: 'Blocked',
                sub: 'NC Grade E (karantina / downgrade)',
                ton: totals.blockedTon,
                pct: totals.blockedPct,
                barCls: isVeloHub ? 'bg-[#f43f5e]' : 'bg-rose-600',
                dotCls: isVeloHub ? 'bg-[#f43f5e]' : 'bg-rose-600',
                pillCls: 'bg-rose-50 text-rose-700 border-rose-200',
              },
            ];

            return (
              <div className="flex flex-col justify-between h-full gap-4">
                {/* Segmented Composition Bar */}
                <div className="space-y-2">
                  <div className="flex h-3.5 w-full gap-1 overflow-hidden rounded-full bg-[#efece6] p-0.5">
                    {statusItems.map((s) =>
                      s.pct > 0 ? (
                        <div
                          key={s.key}
                          className={cn('h-full rounded-full transition-all duration-500', s.barCls)}
                          style={{ width: `${Math.max(s.pct, 2)}%` }}
                          title={`${s.label}: ${formatTon(s.ton)} Ton (${formatPercent(s.pct)})`}
                        />
                      ) : null
                    )}
                  </div>
                </div>

                {/* 3 Detailed Status Strips */}
                <div className="space-y-2.5">
                  {statusItems.map((s) => (
                    <div
                      key={s.key}
                      className={cn(
                        'rounded-xl border p-3 transition-colors',
                        isVeloHub
                          ? 'velohub-subtile'
                          : 'bg-[#faf8f5] border-[#e6e2db]'
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className={cn('h-2.5 w-2.5 rounded-full shrink-0', s.dotCls)} />
                          <div className="min-w-0">
                            <div className="text-xs font-extrabold text-[#1a4034] truncate">{s.label}</div>
                            <div className="text-[10.5px] text-[#787470] truncate">{s.sub}</div>
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <div className="text-xs font-extrabold font-tabular text-[#1a4034]">
                            {formatTon(s.ton, { decimals: 1 })} T
                          </div>
                          <span
                            className={cn(
                              'inline-block mt-0.5 text-[10px] font-bold px-1.5 py-0.2 rounded-full border font-tabular',
                              s.pillCls
                            )}
                          >
                            {formatPercent(s.pct)}
                          </span>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            );
          }}
        </CustomizableCard>
      </div>

      {/* =====================================================================
          ROW 3: JENIS MATERIAL (CR, HR, GALVANIS, DLL) + TREND BULANAN 2026 VS 2027
          ===================================================================== */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Jenis Material Breakdown */}
        <CustomizableCard
          id="overview-material-family"
          title="Stock Berdasarkan Jenis Material"
          subtitle="CR, HR, Galvanis, Pipa Hitam & lainnya"
          icon={Layers}
          width="col-span-5"
          badge={
            <div className="inline-flex items-center rounded-lg border border-[#e6e2db] bg-[#f4f2ef] p-0.5 text-[10.5px]">
              <button
                type="button"
                onClick={() => setMaterialMetric('ton')}
                className={cn(
                  'px-2 py-0.5 rounded-md font-bold transition-all cursor-pointer',
                  materialMetric === 'ton' ? 'bg-[#006041] text-white' : 'text-[#59575c]'
                )}
              >
                Ton
              </button>
              <button
                type="button"
                onClick={() => setMaterialMetric('sku')}
                className={cn(
                  'px-2 py-0.5 rounded-md font-bold transition-all cursor-pointer',
                  materialMetric === 'sku' ? 'bg-[#006041] text-white' : 'text-[#59575c]'
                )}
              >
                SKU
              </button>
            </div>
          }
        >
          {(expanded) =>
            materialBreakdown.length === 0 ? (
              <div className="h-56 flex items-center justify-center text-xs text-[#787470] font-medium">
                Belum ada detail kode material pada snapshot ini.
              </div>
            ) : (
              <div className="space-y-4">
                <div className={cn('w-full', expanded ? 'h-80' : 'h-48')}>
                  <Bar
                    data={materialChartData}
                    options={{
                      indexAxis: 'y',
                      responsive: true,
                      maintainAspectRatio: false,
                      plugins: {
                        legend: { display: false },
                        tooltip: {
                          ...tooltipStyle,
                          callbacks: {
                            label: (ctx) =>
                              materialMetric === 'ton'
                                ? ` ${formatTon(Number(ctx.parsed.x) || 0)} Ton`
                                : ` ${formatQty(Number(ctx.parsed.x) || 0)} SKU`,
                          },
                        },
                      },
                      scales: {
                        x: {
                          grid: { color: 'rgba(148, 163, 184, 0.16)' },
                          ticks: { font: { size: 10 }, color: '#787470' },
                        },
                        y: {
                          grid: { display: false },
                          ticks: { font: { size: 11, weight: 600 }, color: '#3d3c42' },
                        },
                      },
                    }}
                  />
                </div>

                {/* Compact Material Legend Chips */}
                <div className="grid grid-cols-2 gap-2 pt-2 border-t border-[#efece6]">
                  {materialBreakdown.map((m) => (
                    <div
                      key={m.key}
                      className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[#faf8f5] border border-[#e6e2db] text-[11px]"
                      title={`${m.label}: ${m.shortDesc}`}
                    >
                      <div className="min-w-0">
                        <div className="font-bold text-[#1a4034] truncate">{m.key}</div>
                        <div className="text-[10px] text-[#787470] font-tabular">{formatQty(m.skuCount)} SKU</div>
                      </div>
                      <div className="text-right shrink-0 font-tabular">
                        <div className="font-extrabold text-[#1a4034]">{formatTon(m.ton, { decimals: 1 })} T</div>
                        <div className="text-[10px] text-[#006041] font-bold">{formatPercent(m.tonPct, 1)}</div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )
          }
        </CustomizableCard>

        {/* Trend Stock Bulanan 2026 vs 2027 */}
        <CustomizableCard
          id="overview-monthly-trend"
          title="Trend Stock Bulanan 2026 vs 2027"
          subtitle="Perbandingan posisi stock akhir bulan berdasarkan arsip snapshot historis (Ton)"
          icon={TrendingUp}
          width="col-span-7"
          badge={
            <button
              type="button"
              onClick={() => loadTrend(true)}
              disabled={isLoadingTrend}
              className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-1 rounded-lg border border-[#e6e2db] bg-white hover:bg-[#f4f2ef] text-[#59575c] transition-colors cursor-pointer disabled:opacity-50"
              title="Muat ulang data trend bulanan"
            >
              <RefreshCw className={cn('h-3 w-3', isLoadingTrend && 'animate-spin')} />
              <span className="hidden sm:inline">Refresh</span>
            </button>
          }
        >
          {(expanded) => (
            <div className="flex flex-col justify-between h-full gap-3">
              {/* Mini Summary Row */}
              <div className="grid grid-cols-3 gap-2 text-xs">
                <div className="rounded-xl bg-[#faf8f5] border border-[#e6e2db] px-3 py-2">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-[#787470]">Rata-rata 2026</div>
                  <div className="text-sm font-extrabold font-tabular text-[#1a4034] mt-0.5">
                    {trendSummary.months2026 > 0 ? `${formatTon(trendSummary.avg2026, { decimals: 1 })} T` : '-'}
                  </div>
                  <div className="text-[10px] text-[#787470]">{trendSummary.months2026} bulan terdata</div>
                </div>
                <div className="rounded-xl bg-[#faf8f5] border border-[#e6e2db] px-3 py-2">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-[#787470]">Rata-rata 2027</div>
                  <div className="text-sm font-extrabold font-tabular text-[#1a4034] mt-0.5">
                    {trendSummary.months2027 > 0 ? `${formatTon(trendSummary.avg2027, { decimals: 1 })} T` : 'Belum ada'}
                  </div>
                  <div className="text-[10px] text-[#787470]">
                    {trendSummary.months2027 > 0 ? `${trendSummary.months2027} bulan terdata` : 'Menunggu snapshot 2027'}
                  </div>
                </div>
                <div className="rounded-xl bg-[#faf8f5] border border-[#e6e2db] px-3 py-2">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-[#787470]">Posisi Terkini</div>
                  <div className="text-sm font-extrabold font-tabular text-[#006041] mt-0.5">
                    {formatTon(totals.totalTon, { decimals: 1 })} T
                  </div>
                  <div className="text-[10px] text-[#787470] truncate">{lastUpdated || 'Snapshot aktif'}</div>
                </div>
              </div>

              <div className={cn('w-full', expanded ? 'h-96' : 'h-60')}>
                {isLoadingTrend ? (
                  <div className="h-full flex items-center justify-center text-xs text-[#787470] gap-2">
                    <RefreshCw className="h-4 w-4 animate-spin text-[#006041]" />
                    <span>Memuat data trend bulanan 2026 vs 2027...</span>
                  </div>
                ) : (
                  <Line
                    data={trendChartData}
                    options={{
                      responsive: true,
                      maintainAspectRatio: false,
                      interaction: { mode: 'index', intersect: false },
                      plugins: {
                        legend: {
                          position: 'bottom',
                          labels: {
                            usePointStyle: true,
                            boxWidth: 8,
                            font: { size: 11, weight: 600 },
                            color: '#59575c',
                          },
                        },
                        tooltip: {
                          ...tooltipStyle,
                          callbacks: {
                            label: (ctx) =>
                              ctx.parsed.y !== null
                                ? ` ${ctx.dataset.label}: ${formatTon(Number(ctx.parsed.y))} Ton`
                                : ` ${ctx.dataset.label}: Belum ada data`,
                          },
                        },
                      },
                      scales: {
                        x: {
                          grid: { display: false },
                          ticks: { font: { size: 11, weight: 600 }, color: '#59575c' },
                        },
                        y: {
                          beginAtZero: true,
                          grid: { color: 'rgba(148, 163, 184, 0.16)' },
                          ticks: { font: { size: 10 }, color: '#787470' },
                        },
                      },
                    }}
                  />
                )}
              </div>
            </div>
          )}
        </CustomizableCard>
      </div>

      {/* =====================================================================
          ROW 4: TABEL RINGKASAN STOCK PER GUDANG (WIP, FG, TOTAL, KONTRIBUSI)
          ===================================================================== */}
      <CustomizableCard
        id="overview-warehouse-table"
        title="Ringkasan Stock & Kontribusi per Gudang"
        subtitle="Perbandingan WIP (Ton), FG (Ton), Total (Ton), Kontribusi (%), Total (Pcs), dan SKU per gudang"
        icon={Table2}
        width="col-span-12"
        badge={
          <span className="fore-dashed-pill text-[10px] font-bold px-2.5 py-0.5 font-tabular">
            Total {formatTon(totals.totalTon, { decimals: 1 })} Ton • 100%
          </span>
        }
      >
        {(expanded) => (
          <div className={cn('overflow-x-auto rounded-xl border border-[#e6e2db] bg-white', expanded && 'max-h-none')}>
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-[#e6e2db] bg-[#faf8f5] text-[#59575c] text-[11px] font-bold uppercase tracking-wider select-none">
                  <th className="py-3 px-4">
                    <button
                      type="button"
                      onClick={() => toggleSort('gudang')}
                      className="inline-flex items-center gap-1 cursor-pointer hover:text-[#006041]"
                    >
                      <span>Warehouse</span>
                      {renderSortIcon('gudang')}
                    </button>
                  </th>
                  {scope !== 'coil' && (
                    <>
                      <th className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => toggleSort('wipTon')}
                          className="inline-flex items-center gap-1 cursor-pointer hover:text-[#006041]"
                        >
                          <span>WIP (Ton)</span>
                          {renderSortIcon('wipTon')}
                        </button>
                      </th>
                      <th className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => toggleSort('fgTon')}
                          className="inline-flex items-center gap-1 cursor-pointer hover:text-[#006041]"
                        >
                          <span>FG (Ton)</span>
                          {renderSortIcon('fgTon')}
                        </button>
                      </th>
                    </>
                  )}
                  {scope !== 'pipe' && (
                    <th className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => toggleSort('coilTon')}
                        className="inline-flex items-center gap-1 cursor-pointer hover:text-[#006041]"
                      >
                        <span>Coil &amp; Strip (Ton)</span>
                        {renderSortIcon('coilTon')}
                      </button>
                    </th>
                  )}
                  <th className="py-3 px-4 text-right">
                    <button
                      type="button"
                      onClick={() => toggleSort('totalTon')}
                      className="inline-flex items-center gap-1 cursor-pointer hover:text-[#006041]"
                    >
                      <span>Total (Ton)</span>
                      {renderSortIcon('totalTon')}
                    </button>
                  </th>
                  <th className="py-3 px-4 text-right min-w-[150px]">
                    <button
                      type="button"
                      onClick={() => toggleSort('contributionPct')}
                      className="inline-flex items-center gap-1 cursor-pointer hover:text-[#006041]"
                    >
                      <span>Kontribusi</span>
                      {renderSortIcon('contributionPct')}
                    </button>
                  </th>
                  <th className="py-3 px-4 text-right">
                    <button
                      type="button"
                      onClick={() => toggleSort('pcs')}
                      className="inline-flex items-center gap-1 cursor-pointer hover:text-[#006041]"
                    >
                      <span>{scope === 'coil' ? 'Roll' : 'Pcs'}</span>
                      {renderSortIcon('pcs')}
                    </button>
                  </th>
                  <th className="py-3 px-4 text-right">
                    <button
                      type="button"
                      onClick={() => toggleSort('skuCount')}
                      className="inline-flex items-center gap-1 cursor-pointer hover:text-[#006041]"
                    >
                      <span>SKU</span>
                      {renderSortIcon('skuCount')}
                    </button>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#efece6]">
                {sortedRows.map((row) => {
                  const isFocused = selectedGudang === row.gudang;
                  return (
                    <tr
                      key={row.gudang}
                      onClick={() => setSelectedGudang((prev) => (prev === row.gudang ? 'ALL' : row.gudang))}
                      className={cn(
                        'transition-colors cursor-pointer',
                        isFocused ? 'bg-[#e7f0ee]/60' : 'hover:bg-[#faf8f5]'
                      )}
                      title={`Klik untuk ${isFocused ? 'tampilkan semua gudang' : `filter ${row.gudang}`}`}
                    >
                      <td className="py-3 px-4 font-extrabold text-[#1a4034] whitespace-nowrap">
                        {row.gudang}
                      </td>
                      {scope !== 'coil' && (
                        <>
                          <td className="py-3 px-4 text-right font-tabular font-semibold text-[#3d3c42]">
                            {formatTon(row.wipTon, { decimals: 1 })}
                          </td>
                          <td className="py-3 px-4 text-right font-tabular font-semibold text-[#3d3c42]">
                            {formatTon(row.fgTon, { decimals: 1 })}
                          </td>
                        </>
                      )}
                      {scope !== 'pipe' && (
                        <td className="py-3 px-4 text-right font-tabular font-semibold text-[#3d3c42]">
                          {formatTon(row.coilTon, { decimals: 1 })}
                        </td>
                      )}
                      <td className="py-3 px-4 text-right font-tabular font-extrabold text-[#1a4034]">
                        {formatTon(row.totalTon, { decimals: 1 })}
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex items-center justify-end gap-2.5">
                          <div className="w-20 h-2 rounded-full bg-[#efece6] overflow-hidden shrink-0">
                            <div
                              className={cn(
                                'h-full rounded-full transition-all duration-500',
                                isVeloHub ? 'bg-[#6c63ff]' : 'bg-[#006041]'
                              )}
                              style={{ width: `${Math.min(100, Math.max(2, row.contributionPct))}%` }}
                            />
                          </div>
                          <span className="font-tabular font-bold text-[#006041] w-12 text-right">
                            {formatPercent(row.contributionPct, 1)}
                          </span>
                        </div>
                      </td>
                      <td className="py-3 px-4 text-right font-tabular text-[#59575c]">
                        {formatQty(scope === 'coil' ? row.coilRollQty : row.pcs)}
                      </td>
                      <td className="py-3 px-4 text-right font-tabular font-semibold text-[#59575c]">
                        {formatQty(row.skuCount)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-[#e6e2db] bg-[#f4f2ef] font-extrabold text-[#1a4034]">
                  <td className="py-3 px-4">Total</td>
                  {scope !== 'coil' && (
                    <>
                      <td className="py-3 px-4 text-right font-tabular">
                        {formatTon(totals.wipTon, { decimals: 1 })}
                      </td>
                      <td className="py-3 px-4 text-right font-tabular">
                        {formatTon(totals.fgTon, { decimals: 1 })}
                      </td>
                    </>
                  )}
                  {scope !== 'pipe' && (
                    <td className="py-3 px-4 text-right font-tabular">
                      {formatTon(totals.coilTon, { decimals: 1 })}
                    </td>
                  )}
                  <td className="py-3 px-4 text-right font-tabular">
                    {formatTon(totals.totalTon, { decimals: 1 })}
                  </td>
                  <td className="py-3 px-4 text-right font-tabular text-[#006041]">100%</td>
                  <td className="py-3 px-4 text-right font-tabular">
                    {formatQty(scope === 'coil' ? totals.coilRollQty : totals.pcs)}
                  </td>
                  <td className="py-3 px-4 text-right font-tabular">
                    {formatQty(totals.uniqueSkuCount)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </CustomizableCard>
    </div>
  );
};
