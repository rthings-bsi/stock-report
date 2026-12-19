'use client';

import React, { useState, useMemo, useEffect, useRef } from 'react';
import {
  Chart as ChartJS,
  registerables
} from 'chart.js';
import { Bar, Doughnut } from 'react-chartjs-2';
import {
  StockOpnameItem,
  STODifferenceStatus,
  STOMaterialCategoryFilter,
  StockOpnameSummary,
  StockOpnamePeriodSummary
} from '../types/warehouse';
import {
  calculateSTOSummary,
  calculateSTOGudangRecap,
  calculateSTOSLocRecap,
  calculateSTOPeriodSummary,
  isCoilOrStripSTOItem,
  isSubcontSTOItem,
  normalizeStockOpnameItem
} from '@/lib/parseStockOpname';
import { exportStockOpnameToExcel } from '@/lib/exportStockOpnameExcel';
import { formatTon, formatQty, formatPercent, cn } from '@/lib/utils';
import {
  ClipboardCheck,
  CheckCircle2,
  AlertTriangle,
  MinusCircle,
  PlusCircle,
  Search,
  Filter,
  Download,
  RotateCcw,
  BarChart3,
  PieChart,
  Table2,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  Building2,
  Factory,
  MapPin,
  Maximize2,
  Minimize2,
  Calendar,
  Hash,
  Scale,
  ChevronDown,
  History
} from 'lucide-react';
import { CustomizableCard, CardWidth } from './CustomizableCard';
import { tooltipStyleStrong, tooltipStyle } from '@/lib/chartTheme';
import { moveCard, resizeCard } from '@/lib/cardLayout';
import {
  MenuBanner,
  BannerSelect,
  SURFACE_SEGMENT_WRAP,
  SURFACE_SEGMENT_BTN,
  SURFACE_RESET_BTN,
} from './MenuBanner';
import { useRegisterHeaderExport } from './HeaderExportContext';
import { VarianceKpiGrid } from './VarianceKpiGrid';

ChartJS.register(...registerables);

interface StockOpnameViewProps {
  data?: StockOpnameItem[];
  isCustomizing?: boolean;
  onDataUpdate?: (newData: StockOpnameItem[]) => void;
  targetDate?: string;
}

interface CardState {
  id: string;
  width: CardWidth;
}

const DEFAULT_CARDS: CardState[] = [
  { id: 'chart-sto-variance-bar', width: 'col-span-6' },
  { id: 'chart-sto-compare-bar', width: 'col-span-6' },
  { id: 'chart-sto-sloc-bar', width: 'col-span-8' },
  { id: 'chart-sto-donut', width: 'col-span-4' },
  { id: 'chart-sto-period-trend', width: 'col-span-12' },
  { id: 'table-sto-detail', width: 'col-span-12' },
];

export const StockOpnameView: React.FC<StockOpnameViewProps> = ({
  data = [],
  isCustomizing = false,
  onDataUpdate,
  targetDate,
}) => {
  const normalizedData = useMemo(() => {
    if (!Array.isArray(data)) return [];
    return data.map(normalizeStockOpnameItem);
  }, [data]);

  const [items, setItems] = useState<StockOpnameItem[]>(normalizedData);
  const [cards, setCards] = useState<CardState[]>(DEFAULT_CARDS);
  const [isMounted, setIsMounted] = useState(false);

  useEffect(() => {
    setItems(normalizedData);
  }, [normalizedData]);

  // Layout persistence
  useEffect(() => {
    setIsMounted(true);
    try {
      const saved = localStorage.getItem('spindo_layout_stock_opname_v4');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length === DEFAULT_CARDS.length) {
          setCards(parsed);
          return;
        }
      }
    } catch {}
    setCards(DEFAULT_CARDS);
  }, []);

  useEffect(() => {
    if (!isMounted) return;
    try {
      localStorage.setItem('spindo_layout_stock_opname_v4', JSON.stringify(cards));
    } catch {}
  }, [cards, isMounted]);

  const handleWidthChange = (id: string, newWidth: CardWidth) => {
    setCards((prev) => resizeCard(prev, id, newWidth));
  };

  const handleMove = (index: number, direction: 'left' | 'right') => {
    setCards((prev) => moveCard(prev, index, direction));
  };

  // Filter & Search States
  const [locationScope, setLocationScope] = useState<'gudang' | 'subcont'>('gudang');
  const [materialFilter, setMaterialFilter] = useState<STOMaterialCategoryFilter>('ALL');
  const [activeTab, setActiveTab] = useState<'ALL' | 'SESUAI' | 'SELISIH_MINUS' | 'SELISIH_PLUS'>('ALL');
  const [selectedGudang, setSelectedGudang] = useState<string>('ALL');
  const [selectedSubcont, setSelectedSubcont] = useState<string>('ALL');
  const [selectedSLoc, setSelectedSLoc] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');

  const qtyUnit = materialFilter === 'COIL_STRIP' ? 'Roll' : materialFilter === 'PIPE' ? 'Btg' : 'Pcs';
  const qtyUnitRef = useRef(qtyUnit);
  useEffect(() => {
    qtyUnitRef.current = qtyUnit;
  }, [qtyUnit]);

  // Toggles for chart view metrics
  const [accuracyMetric, setAccuracyMetric] = useState<'item' | 'ton'>('item');
  const [compareMetric, setCompareMetric] = useState<'all' | 'ton' | 'qty' | 'item'>('all');
  const [slocGudangFilter, setSlocGudangFilter] = useState<string>('ALL');
  const [slocMetric, setSlocMetric] = useState<'ton' | 'qty' | 'percent'>('ton');
  const [slocDiffOnly, setSlocDiffOnly] = useState<boolean>(false);
  const [slocFilterMode, setSlocFilterMode] = useState<'all' | 'minus' | 'plus'>('all');

  // STO Period Comparison States
  const [periodMetric, setPeriodMetric] = useState<'all' | 'ton' | 'qty' | 'accuracy' | 'item'>('all');
  const [stoPeriods, setStoPeriods] = useState<StockOpnamePeriodSummary[]>([]);
  const [isLoadingPeriods, setIsLoadingPeriods] = useState<boolean>(false);

  // Fetch STO periods history from API & merge with active uploaded items
  useEffect(() => {
    let active = true;
    const fetchHistory = async () => {
      setIsLoadingPeriods(true);
      try {
        const res = await fetch('/api/warehouse?sto_history=true');
        const json = await res.json();
        if (active && json?.success && Array.isArray(json.periods)) {
          let list: StockOpnamePeriodSummary[] = [...json.periods];

          if (items.length > 0) {
            const currentPeriodKey = targetDate ? `snap_${targetDate}` : 'snap_current';
            const existingIdx = list.findIndex(
              (p) => p.periodKey === currentPeriodKey || (targetDate && p.lastUpdated === targetDate)
            );

            const currentSummary = calculateSTOPeriodSummary(
              items,
              currentPeriodKey,
              targetDate || new Date().toISOString().slice(0, 10),
              targetDate ? undefined : 'Sesi Aktif'
            );

            if (existingIdx >= 0) {
              list[existingIdx] = currentSummary;
            } else {
              list.push(currentSummary);
            }
          }

          const getPeriodSortKey = (p: StockOpnamePeriodSummary): string => {
            const keyMatch = p.periodKey?.match(/snap_(\d{4}-\d{2}-\d{2})/);
            if (keyMatch) return keyMatch[1];
            const dmyMatch = p.lastUpdated?.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/);
            if (dmyMatch) {
              const [, d, m, y] = dmyMatch;
              return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
            }
            return p.lastUpdated || p.periodKey || '';
          };
          list.sort((a, b) => getPeriodSortKey(a).localeCompare(getPeriodSortKey(b)));
          setStoPeriods(list);
        }
      } catch (err) {
        console.warn('Gagal memuat riwayat STO:', err);
      } finally {
        if (active) setIsLoadingPeriods(false);
      }
    };

    fetchHistory();
    return () => {
      active = false;
    };
  }, [items, targetDate]);

  // Sinkronisasi filter gudang per SLoc dengan filter gudang global bila berubah
  useEffect(() => {
    if (selectedGudang !== 'ALL') {
      setSlocGudangFilter(selectedGudang);
    }
  }, [selectedGudang]);

  // Table Sorting & Pagination
  const [sortField, setSortField] = useState<string>('differencesFinalQty');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [currentPage, setCurrentPage] = useState<number>(1);
  const pageSize = 25;

  // Pisahkan data Gudang internal vs Subcont secara ketat
  const locationCounts = useMemo(() => {
    let gudang = 0;
    let subcont = 0;
    for (const item of items) {
      if (isSubcontSTOItem(item)) subcont++;
      else gudang++;
    }
    return { gudang, subcont };
  }, [items]);

  const locationItems = useMemo(() => {
    return items.filter((item) =>
      locationScope === 'subcont' ? isSubcontSTOItem(item) : !isSubcontSTOItem(item)
    );
  }, [items, locationScope]);

  // Hitung jumlah & subset item berdasarkan kategori (Pipa vs Coil & Strip) dalam scope lokasi aktif
  const categoryCounts = useMemo(() => {
    let pipe = 0;
    let coilStrip = 0;
    for (const item of locationItems) {
      if (isCoilOrStripSTOItem(item)) coilStrip++;
      else pipe++;
    }
    return { all: locationItems.length, pipe, coilStrip };
  }, [locationItems]);

  const categoryItems = useMemo(() => {
    if (materialFilter === 'ALL') return locationItems;
    if (materialFilter === 'COIL_STRIP') return locationItems.filter(isCoilOrStripSTOItem);
    return locationItems.filter((item) => !isCoilOrStripSTOItem(item));
  }, [locationItems, materialFilter]);

  const getSubcontLabel = (item: StockOpnameItem): string =>
    (item.subcontName || item.gudang.replace(/^subcont\s*[-:]?\s*/i, '') || 'Subcont').trim();

  // Daftar opsi Gudang internal / Subcont / SLoc sesuai locationScope aktif
  const availableGudangs = useMemo(() => {
    if (locationScope !== 'gudang') return [];
    const set = new Set<string>();
    categoryItems.forEach((i) => {
      if (i.gudang) set.add(i.gudang);
    });
    return Array.from(set).sort();
  }, [categoryItems, locationScope]);

  const availableSubconts = useMemo(() => {
    if (locationScope !== 'subcont') return [];
    const set = new Set<string>();
    categoryItems.forEach((i) => {
      set.add(getSubcontLabel(i));
    });
    return Array.from(set).sort();
  }, [categoryItems, locationScope]);

  const availableSLocs = useMemo(() => {
    if (locationScope !== 'gudang') return [];
    const set = new Set<string>();
    categoryItems.forEach((i) => {
      if (selectedGudang !== 'ALL' && i.gudang !== selectedGudang) return;
      if (i.sloc) set.add(i.sloc);
    });
    return Array.from(set).sort();
  }, [categoryItems, locationScope, selectedGudang]);

  // Reset sub-filter saat scope lokasi atau kategori berubah
  useEffect(() => {
    setSelectedGudang('ALL');
    setSelectedSubcont('ALL');
    setSelectedSLoc('ALL');
    setSlocGudangFilter('ALL');
  }, [locationScope]);

  useEffect(() => {
    if (selectedGudang !== 'ALL' && !availableGudangs.includes(selectedGudang)) {
      setSelectedGudang('ALL');
    }
  }, [materialFilter, availableGudangs, selectedGudang]);

  useEffect(() => {
    if (selectedSubcont !== 'ALL' && !availableSubconts.includes(selectedSubcont)) {
      setSelectedSubcont('ALL');
    }
  }, [materialFilter, availableSubconts, selectedSubcont]);

  useEffect(() => {
    if (selectedSLoc !== 'ALL' && !availableSLocs.includes(selectedSLoc)) {
      setSelectedSLoc('ALL');
    }
  }, [selectedGudang, availableSLocs, selectedSLoc]);

  // Filter items berdasarkan Scope Lokasi, Kategori, Gudang/Subcont, SLoc, Tab, dan Search
  const filteredItems = useMemo(() => {
    return categoryItems.filter((item) => {
      if (locationScope === 'gudang') {
        if (selectedGudang !== 'ALL' && item.gudang !== selectedGudang) return false;
        if (selectedSLoc !== 'ALL' && item.sloc !== selectedSLoc) return false;
      } else {
        if (selectedSubcont !== 'ALL' && getSubcontLabel(item) !== selectedSubcont) return false;
      }

      if (activeTab === 'SESUAI' && item.status !== 'SESUAI') return false;
      if (activeTab === 'SELISIH_MINUS' && item.status !== 'SELISIH_MINUS') return false;
      if (activeTab === 'SELISIH_PLUS' && item.status !== 'SELISIH_PLUS') return false;

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const mat = (item.material || '').toLowerCase();
        const desc = (item.materialDescription || '').toLowerCase();
        const batch = (item.batch || '').toLowerCase();
        const lbl = (item.labelId || '').toLowerCase();
        const sloc = (item.sloc || '').toLowerCase();
        const gd = (item.gudang || '').toLowerCase();
        const uk = (item.ukuran || '').toLowerCase();

        return (
          mat.includes(q) ||
          desc.includes(q) ||
          batch.includes(q) ||
          lbl.includes(q) ||
          sloc.includes(q) ||
          gd.includes(q) ||
          uk.includes(q)
        );
      }

      return true;
    });
  }, [categoryItems, locationScope, selectedGudang, selectedSubcont, selectedSLoc, activeTab, searchQuery]);

  // Total terhitung untuk baris footer tabel terfilter
  const filteredTotals = useMemo(() => {
    let sapQty = 0;
    let actualQty = 0;
    let varianceQty = 0;
    let varianceTon = 0;
    let matchingCount = 0;
    for (const i of filteredItems) {
      sapQty += i.sapInitialQty;
      actualQty += i.qtySTO;
      varianceQty += i.differencesFinalQty;
      varianceTon += (i.tonDiffFinal || 0);
      if (i.status === 'SESUAI') matchingCount++;
    }
    const accuracy = filteredItems.length > 0 ? (matchingCount / filteredItems.length) * 100 : 0;
    return { sapQty, actualQty, varianceQty, varianceTon, accuracy };
  }, [filteredItems]);

  // Sorting
  const sortedItems = useMemo(() => {
    return [...filteredItems].sort((a, b) => {
      let valA: any = (a as any)[sortField];
      let valB: any = (b as any)[sortField];

      if (typeof valA === 'string') valA = valA.toLowerCase();
      if (typeof valB === 'string') valB = valB.toLowerCase();

      if (valA < valB) return sortDir === 'asc' ? -1 : 1;
      if (valA > valB) return sortDir === 'asc' ? 1 : -1;
      return 0;
    });
  }, [filteredItems, sortField, sortDir]);

  // Paginasi
  const totalPages = Math.max(1, Math.ceil(sortedItems.length / pageSize));
  const paginatedItems = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return sortedItems.slice(start, start + pageSize);
  }, [sortedItems, currentPage, pageSize]);

  // Reset page jika filter berubah
  useEffect(() => {
    setCurrentPage(1);
  }, [locationScope, materialFilter, activeTab, selectedGudang, selectedSubcont, selectedSLoc, searchQuery]);

  // Ringkasan KPI dan Rekap
  const summary: StockOpnameSummary = useMemo(() => {
    return calculateSTOSummary(filteredItems);
  }, [filteredItems]);

  const allSummary: StockOpnameSummary = useMemo(() => {
    return calculateSTOSummary(categoryItems);
  }, [categoryItems]);

  const gudangRecap = useMemo(() => {
    return calculateSTOGudangRecap(
      categoryItems.filter((i) => {
        if (selectedSLoc !== 'ALL' && i.sloc !== selectedSLoc) return false;
        return true;
      })
    );
  }, [categoryItems, selectedSLoc]);

  const slocRecap = useMemo(() => {
    return calculateSTOSLocRecap(
      categoryItems.filter((i) => {
        if (slocGudangFilter !== 'ALL' && i.gudang !== slocGudangFilter) return false;
        return true;
      })
    );
  }, [categoryItems, slocGudangFilter]);

  const handleSort = (field: string) => {
    if (sortField === field) {
      setSortDir(sortDir === 'asc' ? 'desc' : 'asc');
    } else {
      setSortField(field);
      setSortDir('asc');
    }
  };

  const handleExport = () => {
    const suffix =
      materialFilter === 'COIL_STRIP'
        ? 'Coil_Strip'
        : materialFilter === 'PIPE'
        ? 'Pipa'
        : 'Semua';
    const filename = `Report_STO_${suffix}_Spindo_${new Date().toISOString().slice(0, 10)}.xlsx`;
    exportStockOpnameToExcel(filteredItems, summary, gudangRecap, filename);
  };

  useRegisterHeaderExport({
    label: 'Export Excel',
    title: 'Ekspor data Stock Opname ke Excel',
    onExport: handleExport,
  });

  // ==========================================
  // CHART 1: AKURASI STO PER GUDANG (BAR)
  // Menampilkan persentase akurasi (%) per gudang
  // ==========================================
  const activeGudangs = useMemo(() => {
    return gudangRecap.filter((g) => g.itemCount > 0);
  }, [gudangRecap]);

  const accuracyChartData = useMemo(() => {
    const labels = activeGudangs.map((g) => g.gudang);

    const values = activeGudangs.map((g) => {
      if (accuracyMetric === 'item') {
        return Number((g.accuracyRate || 0).toFixed(1));
      }
      // Tonase accuracy: persentase kesesuaian berat terhadap total Stock SAP
      const baseTon = g.sapTon > 0 ? g.sapTon : g.actualTon;
      if (baseTon <= 0) return 100;
      const rate = Math.max(0, Math.min(100, (1 - Math.abs(g.varianceTon) / baseTon) * 100));
      return Number(rate.toFixed(1));
    });

    const backgroundColors = activeGudangs.map((g, idx) => {
      const val = values[idx];
      const isSelected = selectedGudang === g.gudang;
      const isAnySelected = selectedGudang !== 'ALL';

      // Tier: >=95% Emerald, 85-94.9% Amber, <85% Rose
      if (val >= 95) {
        return isAnySelected && !isSelected ? 'rgba(16, 185, 129, 0.25)' : '#10b981';
      }
      if (val >= 85) {
        return isAnySelected && !isSelected ? 'rgba(245, 158, 11, 0.25)' : '#f59e0b';
      }
      return isAnySelected && !isSelected ? 'rgba(239, 68, 68, 0.25)' : '#ef4444';
    });

    const borderColors = activeGudangs.map((g, idx) => {
      const isSelected = selectedGudang === g.gudang;
      if (isSelected) return '#0f172a'; // Highlight border tebal untuk gudang terpilih

      const val = values[idx];
      if (val >= 95) return '#059669';
      if (val >= 85) return '#d97706';
      return '#dc2626';
    });

    const borderWidths = activeGudangs.map((g) => {
      return selectedGudang === g.gudang ? 2 : 1;
    });

    const hoverColors = activeGudangs.map((_, idx) => {
      const val = values[idx];
      if (val >= 95) return '#059669';
      if (val >= 85) return '#d97706';
      return '#dc2626';
    });

    return {
      labels,
      datasets: [
        {
          label: accuracyMetric === 'item' ? 'Akurasi Item (%)' : 'Akurasi Tonase (%)',
          data: values,
          backgroundColor: backgroundColors,
          hoverBackgroundColor: hoverColors,
          borderColor: borderColors,
          borderWidth: borderWidths,
          borderRadius: 6,
          borderSkipped: false,
          maxBarThickness: selectedGudang !== 'ALL' ? 48 : 36,
          barPercentage: 0.65,
          categoryPercentage: 0.8,
        },
      ],
    };
  }, [activeGudangs, accuracyMetric, selectedGudang]);

  // Plugin inline untuk menampilkan label persentase akurasi tepat di atas setiap batang
  const accuracyDataLabelsPlugin = useMemo(() => ({
    id: 'accuracyDataLabels',
    afterDatasetsDraw(chart: any) {
      const { ctx } = chart;
      chart.data.datasets.forEach((dataset: any, datasetIndex: number) => {
        const meta = chart.getDatasetMeta(datasetIndex);
        if (!meta || meta.hidden) return;
        meta.data.forEach((element: any, index: number) => {
          const val = dataset.data[index];
          if (element && typeof val === 'number') {
            const text = `${val.toFixed(1)}%`;
            ctx.save();
            ctx.font = 'bold 10px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';
            ctx.fillStyle = val >= 95 ? '#047857' : val >= 85 ? '#b45309' : '#b91c1c';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'bottom';
            ctx.fillText(text, element.x, Math.max(element.y - 4, 12));
            ctx.restore();
          }
        });
      });
    },
  }), []);

  const accuracyChartOptions = useMemo(() => {
    return {
      responsive: true,
      maintainAspectRatio: false,
      layout: {
        padding: {
          top: 20, // Ruang untuk label persentase di atas batang
        },
      },
      onClick: (_event: any, elements: any[]) => {
        if (!elements || elements.length === 0) return;
        const index = elements[0].index;
        const clickedGudang = activeGudangs[index]?.gudang;
        if (!clickedGudang) return;

        if (selectedGudang === clickedGudang) {
          setSelectedGudang('ALL');
        } else {
          setSelectedGudang(clickedGudang);
          const tableEl = document.getElementById('table-sto-detail');
          if (tableEl) {
            tableEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }
        }
      },
      onHover: (event: any, chartElement: any[]) => {
        if (event.native?.target) {
          event.native.target.style.cursor = chartElement.length ? 'pointer' : 'default';
        }
      },
      plugins: {
        legend: { display: false },
        tooltip: {
          ...tooltipStyleStrong,
          callbacks: {
            title: (items: any[]) => {
              if (!items.length) return '';
              const gName = items[0].label;
              return `Gudang ${gName} • Status Akurasi`;
            },
            label: (context: any) => {
              const val = context.parsed.y || 0;
              const typeLabel = accuracyMetric === 'item' ? 'Akurasi Item' : 'Akurasi Tonase';
              return ` ${typeLabel}: ${Number(val).toFixed(1)}%`;
            },
            afterBody: (context: any) => {
              const idx = context[0]?.dataIndex;
              const g = activeGudangs[idx];
              if (!g) return [];
              return [
                `• Item Sesuai: ${g.matchingCount} / ${g.itemCount} item (${g.matchingTon.toFixed(2)} T)`,
                `• Selisih (-): ${g.minusCount} item (${g.minusTon.toFixed(2)} T)`,
                `• Selisih (+): ${g.plusCount} item (${g.plusTon.toFixed(2)} T)`,
                `• Stock SAP: ${g.sapTon.toFixed(2)} T | Actual: ${g.actualTon.toFixed(2)} T`,
              ];
            },
          },
        },
      },
      scales: {
        x: {
          grid: { display: false },
          ticks: {
            color: '#475569',
            font: { family: 'ui-monospace, monospace', size: 11, weight: 'bold' as const },
          },
        },
        y: {
          beginAtZero: true,
          min: 0,
          max: 105,
          grid: { color: '#f1f5f9' },
          ticks: {
            color: '#94a3b8',
            font: { family: 'ui-monospace, monospace', size: 10 },
            stepSize: 25,
            callback: (val: any) => (val <= 100 ? `${val}%` : ''),
          },
        },
      },
    };
  }, [activeGudangs, accuracyMetric, selectedGudang]);

  // ==========================================
  // CHART 2: PERBANDINGAN SAP VS ACTUAL (BAR)
  // Menampilkan 3 bar langsung: Item - Qty - Tonase (%) atau detail per metrik
  // ==========================================
  const compareChartData = useMemo(() => {
    const activeGudangs = gudangRecap.filter((g) => g.sapTon > 0 || g.actualTon > 0 || g.itemCount > 0);
    const labels = activeGudangs.map((g) => g.gudang);

    // MODE 1: LANGSUNG 3 BAR (Item - Qty - Tonase)
    if (compareMetric === 'all') {
      const itemValues = activeGudangs.map((g) => {
        const base = g.sapItemCount && g.sapItemCount > 0 ? g.sapItemCount : g.itemCount;
        if (base <= 0) return 100;
        const rate = ((g.actualItemCount ?? 0) / base) * 100;
        return Number(Math.min(100, Math.max(0, rate)).toFixed(1));
      });

      const qtyValues = activeGudangs.map((g) => {
        if (g.sapQty <= 0) return 100;
        const rate = (g.actualQty / g.sapQty) * 100;
        return Number(Math.min(100, Math.max(0, rate)).toFixed(1));
      });

      const tonValues = activeGudangs.map((g) => {
        if (g.sapTon <= 0) return 100;
        const rate = (g.actualTon / g.sapTon) * 100;
        return Number(Math.min(100, Math.max(0, rate)).toFixed(1));
      });

      return {
        labels,
        datasets: [
          {
            label: 'Item (%)',
            data: itemValues,
            backgroundColor: 'rgba(99, 102, 241, 0.85)', // Indigo
            borderColor: '#4f46e5',
            borderWidth: 1,
            borderRadius: 4,
            maxBarThickness: selectedGudang !== 'ALL' ? 44 : 34,
            barPercentage: 0.9,
            categoryPercentage: 0.88,
          },
          {
            label: `Qty ${qtyUnit} (%)`,
            data: qtyValues,
            backgroundColor: 'rgba(16, 185, 129, 0.85)', // Emerald
            borderColor: '#059669',
            borderWidth: 1,
            borderRadius: 4,
            maxBarThickness: selectedGudang !== 'ALL' ? 44 : 34,
            barPercentage: 0.9,
            categoryPercentage: 0.88,
          },
          {
            label: 'Tonase (%)',
            data: tonValues,
            backgroundColor: 'rgba(14, 165, 233, 0.85)', // Sky
            borderColor: '#0284c7',
            borderWidth: 1,
            borderRadius: 4,
            maxBarThickness: selectedGudang !== 'ALL' ? 44 : 34,
            barPercentage: 0.9,
            categoryPercentage: 0.88,
          },
        ],
      };
    }

    // MODE 2: DETAIL SINGLE METRIC (Stock SAP vs Actual)
    const sapValues = activeGudangs.map((g) => {
      if (compareMetric === 'ton') return Number(g.sapTon.toFixed(2));
      if (compareMetric === 'qty') return g.sapQty;
      return g.sapItemCount ?? 0;
    });
    const actualValues = activeGudangs.map((g) => {
      if (compareMetric === 'ton') return Number(g.actualTon.toFixed(2));
      if (compareMetric === 'qty') return g.actualQty;
      return g.actualItemCount ?? 0;
    });

    const getMetricLabel = (entity: 'Stock SAP' | 'Actual') => {
      if (compareMetric === 'ton') return `${entity} (Ton)`;
      if (compareMetric === 'qty') return `${entity} (${qtyUnit})`;
      return `${entity} (Item)`;
    };

    return {
      labels,
      datasets: [
        {
          label: getMetricLabel('Stock SAP'),
          data: sapValues,
          backgroundColor: 'rgba(100, 116, 139, 0.85)',
          borderColor: '#475569',
          borderWidth: 1,
          borderRadius: 4,
          maxBarThickness: selectedGudang !== 'ALL' ? 48 : 36,
          barPercentage: 0.8,
          categoryPercentage: 0.8,
        },
        {
          label: getMetricLabel('Actual'),
          data: actualValues,
          backgroundColor: 'rgba(16, 185, 129, 0.85)',
          borderColor: '#059669',
          borderWidth: 1,
          borderRadius: 4,
          maxBarThickness: selectedGudang !== 'ALL' ? 48 : 36,
          barPercentage: 0.8,
          categoryPercentage: 0.8,
        },
      ],
    };
  }, [gudangRecap, compareMetric, selectedGudang, qtyUnit]);

  // Keep references to current compareMetric to prevent stale closure in Chart.js inline plugins
  const compareMetricRef = useRef(compareMetric);
  useEffect(() => {
    compareMetricRef.current = compareMetric;
  }, [compareMetric]);

  // Plugin label di atas bar: persentase untuk mode 'all', atau satuan (T, Pcs, Item) untuk mode spesifik
  const compareDataLabelsPlugin = useMemo(
    () => ({
      id: 'compareDataLabels',
      afterDatasetsDraw(chart: any) {
        const currentMetric = compareMetricRef.current;
        const { ctx } = chart;
        chart.data.datasets.forEach((dataset: any, datasetIndex: number) => {
          const meta = chart.getDatasetMeta(datasetIndex);
          if (!meta || meta.hidden) return;
          meta.data.forEach((element: any, index: number) => {
            const val = dataset.data[index];
            if (element && typeof val === 'number') {
              let text = '';
              let fillStyle = '#475569';

              if (currentMetric === 'all') {
                text = `${val.toFixed(1)}%`;
                fillStyle = datasetIndex === 0 ? '#4338ca' : datasetIndex === 1 ? '#047857' : '#0369a1';
              } else if (currentMetric === 'ton') {
                text = `${val.toLocaleString('id-ID', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} T`;
                fillStyle = datasetIndex === 0 ? '#475569' : '#047857';
              } else if (currentMetric === 'qty') {
                const u = qtyUnitRef.current;
                text = val >= 1000 ? `${(val / 1000).toFixed(0)}k ${u}` : `${Math.round(val).toLocaleString('id-ID')} ${u}`;
                fillStyle = datasetIndex === 0 ? '#475569' : '#047857';
              } else if (currentMetric === 'item') {
                text = `${Math.round(val).toLocaleString('id-ID')} Item`;
                fillStyle = datasetIndex === 0 ? '#475569' : '#047857';
              }

              ctx.save();
              ctx.font = 'bold 9px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
              ctx.fillStyle = fillStyle;
              ctx.textAlign = 'center';
              ctx.textBaseline = 'bottom';
              ctx.fillText(text, element.x, Math.max(element.y - 4, 12));
              ctx.restore();
            }
          });
        });
      },
    }),
    []
  );

  const compareChartOptions = useMemo(() => {
    return {
      responsive: true,
      maintainAspectRatio: false,
      layout: {
        padding: {
          top: 24,
        },
      },
      onClick: (_event: any, elements: any[]) => {
        if (!elements || elements.length === 0) return;
        const index = elements[0].index;
        const clickedGudang = activeGudangs[index]?.gudang;
        if (!clickedGudang) return;

        if (selectedGudang === clickedGudang) {
          setSelectedGudang('ALL');
        } else {
          setSelectedGudang(clickedGudang);
          const tableEl = document.getElementById('table-sto-detail');
          if (tableEl) {
            tableEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }
        }
      },
      onHover: (event: any, chartElement: any[]) => {
        if (event.native?.target) {
          event.native.target.style.cursor = chartElement.length ? 'pointer' : 'default';
        }
      },
      plugins: {
        legend: {
          display: false,
        },
        tooltip: {
          ...tooltipStyle,
          callbacks: {
            title: (items: any[]) => {
              if (!items.length) return '';
              const gName = items[0].label;
              if (compareMetric === 'all') {
                return `Gudang ${gName} • Komparasi Item, Qty, Tonase`;
              }
              const metricLabel =
                compareMetric === 'ton' ? 'Tonase' : compareMetric === 'qty' ? `Kuantitas (${qtyUnit})` : 'Jumlah Item';
              return `Gudang ${gName} • Komparasi ${metricLabel}`;
            },
            label: (context: any) => {
              const val = context.raw;
              if (compareMetric === 'all') {
                return ` ${context.dataset.label}: ${val}% kesesuaian`;
              }
              const unit = compareMetric === 'ton' ? 'Ton' : compareMetric === 'qty' ? qtyUnit : 'Item';
              return ` ${context.dataset.label}: ${Number(val).toLocaleString('id-ID')} ${unit}`;
            },
            afterBody: (context: any) => {
              const idx = context[0]?.dataIndex;
              const g = activeGudangs[idx];
              if (!g) return [];
              if (compareMetric === 'all') {
                const sapItems = g.sapItemCount ?? 0;
                const actItems = g.actualItemCount ?? 0;
                const diffItems = actItems - sapItems;
                const diffQty = g.actualQty - g.sapQty;
                const diffTon = g.actualTon - g.sapTon;
                return [
                  `• Item: Actual ${actItems.toLocaleString('id-ID')} / SAP ${sapItems.toLocaleString('id-ID')} (${((actItems / (sapItems || 1)) * 100).toFixed(1)}% | ${diffItems >= 0 ? '+' : ''}${diffItems} item)`,
                  `• Qty: Actual ${g.actualQty.toLocaleString('id-ID')} / SAP ${g.sapQty.toLocaleString('id-ID')} ${qtyUnit} (${((g.actualQty / (g.sapQty || 1)) * 100).toFixed(1)}% | ${diffQty >= 0 ? '+' : ''}${diffQty.toLocaleString('id-ID')} ${qtyUnit})`,
                  `• Tonase: Actual ${g.actualTon.toFixed(2)} / SAP ${g.sapTon.toFixed(2)} Ton (${((g.actualTon / (g.sapTon || 1)) * 100).toFixed(1)}% | ${diffTon >= 0 ? '+' : ''}${diffTon.toFixed(2)} Ton)`,
                ];
              }
              if (compareMetric === 'item') {
                const sapItems = g.sapItemCount ?? 0;
                const actItems = g.actualItemCount ?? 0;
                const diffItems = actItems - sapItems;
                return [
                  `• Total Baris Item: ${g.itemCount.toLocaleString('id-ID')} item`,
                  `• Selisih Item: ${diffItems >= 0 ? '+' : ''}${diffItems.toLocaleString('id-ID')} item`,
                  `• Item Sesuai (0): ${g.matchingCount.toLocaleString('id-ID')} item`,
                  `• Item Selisih (-): ${g.minusCount.toLocaleString('id-ID')} item`,
                  `• Item Selisih (+): ${g.plusCount.toLocaleString('id-ID')} item`,
                ];
              }
              if (compareMetric === 'qty') {
                return [
                  `• Selisih ${qtyUnit}: ${g.varianceQty >= 0 ? '+' : ''}${g.varianceQty.toLocaleString('id-ID')} ${qtyUnit}`,
                  `• Akurasi Item: ${(g.accuracyRate || 0).toFixed(1)}%`,
                ];
              }
              return [
                `• Selisih Ton: ${g.varianceTon >= 0 ? '+' : ''}${g.varianceTon.toFixed(2)} Ton`,
                `• Akurasi Item: ${(g.accuracyRate || 0).toFixed(1)}%`,
              ];
            },
          },
        },
      },
      scales: {
        x: {
          grid: { display: false },
          ticks: {
            color: '#64748b',
            font: { family: 'ui-monospace, monospace', size: 11, weight: 'bold' as const },
          },
        },
        y: {
          beginAtZero: true,
          min: 0,
          max: compareMetric === 'all' ? 108 : undefined,
          grace: compareMetric === 'all' ? undefined : '14%',
          grid: { color: '#f1f5f9' },
          ticks: {
            color: '#94a3b8',
            font: { family: 'ui-monospace, monospace', size: 10 },
            callback: (val: any) => {
              if (compareMetric === 'all') return val <= 100 ? `${val}%` : '';
              if (compareMetric === 'ton') return `${val} T`;
              if (compareMetric === 'qty') return val >= 1000 ? `${(val / 1000).toFixed(0)}k` : `${val} ${qtyUnit}`;
              return `${val} Item`;
            },
          },
        },
      },
    };
  }, [compareMetric, activeGudangs, selectedGudang, qtyUnit]);

  // ==========================================
  // CHART 3: DEVIASI SELISIH & AKURASI PER SLOC (BAR)
  // Menampilkan deviasi tonase/kuantitas (Selisih Minus vs Plus) atau akurasi (%) per SLoc
  // ==========================================
  const sortedSLocs = useMemo(() => {
    return [...slocRecap].sort((a, b) => {
      if (slocMetric === 'percent') {
        // Urutkan dari akurasi terendah (paling kritis) ke tertinggi
        return (a.accuracyRate || 0) - (b.accuracyRate || 0);
      }
      const valA = slocMetric === 'ton' ? (a.minusTon + a.plusTon) : (a.minusQty + a.plusQty);
      const valB = slocMetric === 'ton' ? (b.minusTon + b.plusTon) : (b.minusQty + b.plusQty);
      return valB - valA;
    });
  }, [slocRecap, slocMetric]);

  const diffSLocsCount = useMemo(() => {
    return slocRecap.filter((s) => s.minusCount > 0 || s.plusCount > 0).length;
  }, [slocRecap]);

  const minusSLocsCount = useMemo(() => {
    return slocRecap.filter((s) => s.minusCount > 0 || s.minusTon > 0 || s.minusQty > 0).length;
  }, [slocRecap]);

  const plusSLocsCount = useMemo(() => {
    return slocRecap.filter((s) => s.plusCount > 0 || s.plusTon > 0 || s.plusQty > 0).length;
  }, [slocRecap]);

  const displaySLocs = useMemo(() => {
    if (slocMetric === 'percent') {
      if (slocDiffOnly) {
        return sortedSLocs.filter((s) => s.minusCount > 0 || s.plusCount > 0);
      }
      return sortedSLocs;
    }

    if (slocFilterMode === 'minus') {
      return [...slocRecap]
        .filter((s) => s.minusCount > 0 || s.minusTon > 0 || s.minusQty > 0)
        .sort((a, b) => {
          const valA = slocMetric === 'ton' ? a.minusTon : a.minusQty;
          const valB = slocMetric === 'ton' ? b.minusTon : b.minusQty;
          return valB - valA;
        });
    }

    if (slocFilterMode === 'plus') {
      return [...slocRecap]
        .filter((s) => s.plusCount > 0 || s.plusTon > 0 || s.plusQty > 0)
        .sort((a, b) => {
          const valA = slocMetric === 'ton' ? a.plusTon : a.plusQty;
          const valB = slocMetric === 'ton' ? b.plusTon : b.plusQty;
          return valB - valA;
        });
    }

    if (slocDiffOnly) {
      return sortedSLocs.filter((s) => s.minusCount > 0 || s.plusCount > 0);
    }
    return sortedSLocs;
  }, [sortedSLocs, slocRecap, slocFilterMode, slocMetric, slocDiffOnly]);

  const slocChartData = useMemo(() => {
    const labels = displaySLocs.map((s) =>
      slocGudangFilter === 'ALL' ? `${s.sloc} (${s.gudang})` : s.sloc
    );

    const isAnySelected = selectedSLoc !== 'ALL';

    if (slocMetric === 'percent') {
      const dataValues = displaySLocs.map((s) => Number((s.accuracyRate || 0).toFixed(1)));
      const backgroundColors = displaySLocs.map((s) => {
        const isSelected = selectedSLoc === s.sloc;
        const v = s.accuracyRate || 0;
        if (v >= 95) return isAnySelected && !isSelected ? 'rgba(16, 185, 129, 0.25)' : '#10b981';
        if (v >= 85) return isAnySelected && !isSelected ? 'rgba(245, 158, 11, 0.25)' : '#f59e0b';
        return isAnySelected && !isSelected ? 'rgba(239, 68, 68, 0.25)' : '#ef4444';
      });

      const borderColors = displaySLocs.map((s) => {
        const isSelected = selectedSLoc === s.sloc;
        if (isSelected) return '#0f172a';
        const v = s.accuracyRate || 0;
        if (v >= 95) return '#059669';
        if (v >= 85) return '#d97706';
        return '#dc2626';
      });

      const borderWidths = displaySLocs.map((s) => (selectedSLoc === s.sloc ? 2.5 : 1.5));

      const hoverColors = displaySLocs.map((s) => {
        const v = s.accuracyRate || 0;
        if (v >= 95) return '#059669';
        if (v >= 85) return '#d97706';
        return '#dc2626';
      });

      return {
        labels,
        datasets: [
          {
            label: 'Akurasi SLoc (%)',
            data: dataValues,
            backgroundColor: backgroundColors,
            hoverBackgroundColor: hoverColors,
            borderColor: borderColors,
            borderWidth: borderWidths,
            borderRadius: {
              topLeft: 6,
              topRight: 6,
              bottomLeft: 0,
              bottomRight: 0,
            },
            borderSkipped: 'bottom' as const,
            maxBarThickness: selectedSLoc !== 'ALL' ? 44 : 36,
            barPercentage: 0.68,
            categoryPercentage: 0.74,
          },
        ],
      };
    }

    // Mode Tonase / Qty: Grouped Bar (Minus & Plus) atau Isolated Bar (Hanya Minus / Hanya Plus)
    const minusData = displaySLocs.map((s) =>
      slocMetric === 'ton' ? Number(s.minusTon.toFixed(2)) : s.minusQty
    );
    const plusData = displaySLocs.map((s) =>
      slocMetric === 'ton' ? Number(s.plusTon.toFixed(2)) : s.plusQty
    );

    const minusDataset = {
      label: slocMetric === 'ton' ? 'Selisih Minus (Ton)' : `Selisih Minus (${qtyUnit})`,
      data: minusData,
      backgroundColor: displaySLocs.map((s) => {
        const isSelected = selectedSLoc === s.sloc;
        return isAnySelected && !isSelected ? 'rgba(244, 63, 94, 0.25)' : 'rgba(244, 63, 94, 0.85)';
      }),
      hoverBackgroundColor: '#e11d48',
      borderColor: displaySLocs.map((s) => (selectedSLoc === s.sloc ? '#0f172a' : '#e11d48')),
      borderWidth: displaySLocs.map((s) => (selectedSLoc === s.sloc ? 2.5 : 1)),
      borderRadius: {
        topLeft: 4,
        topRight: 4,
        bottomLeft: 0,
        bottomRight: 0,
      },
      borderSkipped: 'bottom' as const,
      maxBarThickness: slocFilterMode === 'minus' ? (selectedSLoc !== 'ALL' ? 40 : 30) : (selectedSLoc !== 'ALL' ? 28 : 22),
      barPercentage: slocFilterMode === 'minus' ? 0.72 : 0.85,
      categoryPercentage: slocFilterMode === 'minus' ? 0.78 : 0.76,
    };

    const plusDataset = {
      label: slocMetric === 'ton' ? 'Selisih Plus (Ton)' : `Selisih Plus (${qtyUnit})`,
      data: plusData,
      backgroundColor: displaySLocs.map((s) => {
        const isSelected = selectedSLoc === s.sloc;
        return isAnySelected && !isSelected ? 'rgba(245, 158, 11, 0.25)' : 'rgba(245, 158, 11, 0.85)';
      }),
      hoverBackgroundColor: '#d97706',
      borderColor: displaySLocs.map((s) => (selectedSLoc === s.sloc ? '#0f172a' : '#d97706')),
      borderWidth: displaySLocs.map((s) => (selectedSLoc === s.sloc ? 2.5 : 1)),
      borderRadius: {
        topLeft: 4,
        topRight: 4,
        bottomLeft: 0,
        bottomRight: 0,
      },
      borderSkipped: 'bottom' as const,
      maxBarThickness: slocFilterMode === 'plus' ? (selectedSLoc !== 'ALL' ? 40 : 30) : (selectedSLoc !== 'ALL' ? 28 : 22),
      barPercentage: slocFilterMode === 'plus' ? 0.72 : 0.85,
      categoryPercentage: slocFilterMode === 'plus' ? 0.78 : 0.76,
    };

    let datasets: any[] = [];
    if (slocFilterMode === 'minus') {
      datasets = [minusDataset];
    } else if (slocFilterMode === 'plus') {
      datasets = [plusDataset];
    } else {
      datasets = [minusDataset, plusDataset];
    }

    return {
      labels,
      datasets,
    };
  }, [displaySLocs, slocMetric, slocFilterMode, slocGudangFilter, selectedSLoc, qtyUnit]);

  // Keep references to current state to prevent stale closure in Chart.js inline plugins
  const slocMetricRef = useRef(slocMetric);
  useEffect(() => {
    slocMetricRef.current = slocMetric;
  }, [slocMetric]);

  const displaySLocsRef = useRef(displaySLocs);
  useEffect(() => {
    displaySLocsRef.current = displaySLocs;
  }, [displaySLocs]);

  const slocFilterModeRef = useRef(slocFilterMode);
  useEffect(() => {
    slocFilterModeRef.current = slocFilterMode;
  }, [slocFilterMode]);

  // Plugin inline untuk menampilkan label nilai deviasi tepat di atas setiap batang
  const slocDataLabelsPlugin = useMemo(() => ({
    id: 'slocDataLabels',
    afterDatasetsDraw(chart: any) {
      const { ctx } = chart;
      const currentMetric = slocMetricRef.current;
      const currentSLocs = displaySLocsRef.current;
      const currentMode = slocFilterModeRef.current;

      chart.data.datasets.forEach((dataset: any, datasetIndex: number) => {
        const meta = chart.getDatasetMeta(datasetIndex);
        if (!meta || meta.hidden) return;

        meta.data.forEach((element: any, index: number) => {
          const val = dataset.data[index];
          if (!element || typeof val !== 'number') return;
          if (currentMetric !== 'percent' && val <= 0) return;

          ctx.save();
          ctx.textAlign = 'center';
          ctx.textBaseline = 'bottom';

          if (currentMetric === 'percent') {
            const text = `${val.toFixed(1)}%`;
            ctx.font = 'bold 9px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';
            ctx.fillStyle = val >= 95 ? '#047857' : val >= 85 ? '#b45309' : '#b91c1c';
            ctx.fillText(text, element.x, Math.max(element.y - 4, 12));
          } else {
            const unit = currentMetric === 'ton' ? 'T' : qtyUnitRef.current;
            const isMinus = dataset.label?.includes('Minus') || (currentMode === 'all' && datasetIndex === 0);
            const sign = isMinus ? '-' : '+';
            const valFormatted =
              currentMetric === 'ton'
                ? val.toFixed(1)
                : Math.round(val).toLocaleString('id-ID');
            const text = `${sign}${valFormatted} ${unit}`;

            let yOffset = -4;
            // Jika ada kedua batang minus & plus berdampingan pada SLoc yang sama dengan selisih tinggi tipis, beri jarak offset agar tidak bertabrakan
            if (currentMode === 'all' && datasetIndex === 1 && chart.data.datasets.length > 1) {
              const minusVal = chart.data.datasets[0]?.data?.[index];
              const minusMeta = chart.getDatasetMeta(0);
              const minusEl = minusMeta?.data?.[index];
              if (minusEl && typeof minusVal === 'number' && minusVal > 0) {
                const diffY = Math.abs(element.y - minusEl.y);
                if (diffY < 24) {
                  yOffset = -17;
                }
              }
            }

            ctx.font = 'bold 8.5px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';
            ctx.fillStyle = isMinus ? '#e11d48' : '#d97706';
            ctx.fillText(text, element.x, Math.max(element.y + yOffset, 12));
          }

          ctx.restore();
        });
      });
    },
  }), []);

  const slocChartOptions = useMemo(() => {
    return {
      responsive: true,
      maintainAspectRatio: false,
      layout: {
        padding: {
          top: 24,
          bottom: 6,
          left: 4,
          right: 4,
        },
      },
      onClick: (_event: any, elements: any[]) => {
        if (!elements || elements.length === 0) return;
        const index = elements[0].index;
        const clickedSLoc = displaySLocs[index]?.sloc;
        if (!clickedSLoc) return;

        if (selectedSLoc === clickedSLoc) {
          setSelectedSLoc('ALL');
        } else {
          setSelectedSLoc(clickedSLoc);
          const tableEl = document.getElementById('table-sto-detail');
          if (tableEl) {
            tableEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }
        }
      },
      onHover: (event: any, chartElement: any[]) => {
        if (event.native?.target) {
          event.native.target.style.cursor = chartElement.length ? 'pointer' : 'default';
        }
      },
      plugins: {
        legend: { display: false },
        tooltip: {
          ...tooltipStyleStrong,
          callbacks: {
            title: (items: any[]) => {
              if (!items.length) return '';
              const idx = items[0].dataIndex;
              const s = displaySLocs[idx];
              return `SLoc ${s?.sloc || items[0].label} • Gudang ${s?.gudang || ''}`;
            },
            label: (context: any) => {
              const idx = context.dataIndex;
              const s = displaySLocs[idx];
              if (!s) return '';
              if (slocMetric === 'percent') {
                return ` Akurasi SLoc: ${s.accuracyRate.toFixed(1)}% (${s.matchingCount}/${s.itemCount} item sesuai)`;
              }
              const isMinus = context.dataset.label?.includes('Minus') || (slocFilterMode === 'all' && context.datasetIndex === 0);
              const unit = slocMetric === 'ton' ? 'Ton' : qtyUnit;
              if (isMinus) {
                const val = slocMetric === 'ton' ? s.minusTon.toFixed(2) : Math.round(s.minusQty).toLocaleString('id-ID');
                return ` Selisih Minus (-): -${val} ${unit} (${s.minusCount} item)`;
              } else {
                const val = slocMetric === 'ton' ? s.plusTon.toFixed(2) : Math.round(s.plusQty).toLocaleString('id-ID');
                return ` Selisih Plus (+): +${val} ${unit} (${s.plusCount} item)`;
              }
            },
            afterBody: (context: any) => {
              const idx = context[0]?.dataIndex;
              const s = displaySLocs[idx];
              if (!s) return [];
              const netVal = slocMetric === 'ton' ? s.varianceTon : s.varianceQty;
              const netStr = slocMetric === 'ton'
                ? `${netVal > 0 ? '+' : ''}${netVal.toFixed(2)} T`
                : `${netVal > 0 ? '+' : ''}${Math.round(netVal).toLocaleString('id-ID')} ${qtyUnit}`;
              return [
                `• Akurasi SLoc: ${s.accuracyRate.toFixed(1)}%`,
                `• Sesuai: ${s.matchingCount} item`,
                `• Net Deviasi: ${netStr}`,
                `• Total Item: ${s.itemCount} item`,
              ];
            },
          },
        },
      },
      scales: {
        x: {
          grid: { display: false },
          border: {
            color: '#cbd5e1',
            width: 1,
          },
          ticks: {
            color: '#475569',
            font: { family: 'ui-monospace, monospace', size: 10, weight: 'bold' as const },
            padding: 6,
            autoSkip: false,
          },
        },
        y: {
          beginAtZero: true,
          min: 0,
          max: slocMetric === 'percent' ? 105 : undefined,
          grace: slocMetric === 'percent' ? undefined : '18%',
          grid: { color: '#f1f5f9' },
          border: {
            dash: [4, 4],
            display: false,
          },
          ticks: {
            color: '#94a3b8',
            font: { family: 'ui-monospace, monospace', size: 10 },
            stepSize: slocMetric === 'percent' ? 25 : undefined,
            callback: (val: any) => {
              if (slocMetric === 'percent') {
                return val <= 100 ? `${val}%` : '';
              }
              return `${val} ${slocMetric === 'ton' ? 'T' : qtyUnit}`;
            },
          },
        },
      },
    };
  }, [displaySLocs, slocMetric, slocFilterMode, selectedSLoc, qtyUnit]);

  // ==========================================
  // CHART 4: DOUGHNUT STATUS PROPORSI
  // ==========================================
  const donutChartData = useMemo(() => {
    return {
      labels: ['Sesuai (0)', 'Selisih Minus (-)', 'Selisih Plus (+)'],
      datasets: [
        {
          data: [summary.matchingItems, summary.minusItems, summary.plusItems],
          backgroundColor: [
            '#10b981', // Emerald 500
            '#f43f5e', // Rose 500
            '#f59e0b', // Amber 500
          ],
          hoverBackgroundColor: [
            '#059669',
            '#e11d48',
            '#d97706',
          ],
          borderWidth: 2,
          borderColor: '#ffffff',
        },
      ],
    };
  }, [summary]);

  const donutChartOptions = useMemo(() => {
    return {
      responsive: true,
      maintainAspectRatio: false,
      cutout: '72%',
      plugins: {
        legend: {
          display: false,
        },
        tooltip: {
          ...tooltipStyle,
          callbacks: {
            label: (context: any) => {
              const label = context.label || '';
              const value = context.raw || 0;
              const total = summary.totalItems;
              const pct = total > 0 ? ((value / total) * 100).toFixed(1) : '0.0';
              return ` ${label}: ${value} item (${pct}%)`;
            },
          },
        },
      },
    };
  }, [summary]);

  // ==========================================
  // CHART 5: PERBANDINGAN STO PER PERIODE
  // ==========================================
  const periodStatsList = useMemo(() => {
    return stoPeriods.map((p) => {
      const catMetrics =
        materialFilter !== 'ALL' ? p.byCategory?.[materialFilter] : undefined;
      const base = catMetrics ?? p;
      const source =
        selectedGudang !== 'ALL' && base.gudangBreakdown?.[selectedGudang]
          ? {
              accuracy: base.gudangBreakdown[selectedGudang].accuracyRate,
              sapTon: base.gudangBreakdown[selectedGudang].sapTon,
              actualTon: base.gudangBreakdown[selectedGudang].actualTon,
              varianceTon: base.gudangBreakdown[selectedGudang].varianceTon,
              sapQty: base.gudangBreakdown[selectedGudang].sapQty,
              actualQty: base.gudangBreakdown[selectedGudang].actualQty,
              itemCount: base.gudangBreakdown[selectedGudang].itemCount,
              matchingCount: base.gudangBreakdown[selectedGudang].matchingCount,
            }
          : {
              accuracy: base.accuracyRate,
              sapTon: base.sapTon,
              actualTon: base.actualTon,
              varianceTon: base.varianceTon,
              sapQty: base.sapQty,
              actualQty: base.actualQty,
              itemCount: base.totalItems,
              matchingCount: base.matchingCount,
            };

      return {
        periodKey: p.periodKey,
        label: p.label || p.lastUpdated,
        accuracy: Number((source.accuracy || 0).toFixed(1)),
        sapTon: Number((source.sapTon || 0).toFixed(2)),
        actualTon: Number((source.actualTon || 0).toFixed(2)),
        varianceTon: Number((source.varianceTon || 0).toFixed(2)),
        sapQty: source.sapQty || 0,
        actualQty: source.actualQty || 0,
        itemCount: source.itemCount || 0,
        matchingCount: source.matchingCount || 0,
      };
    });
  }, [stoPeriods, selectedGudang, materialFilter]);

  const accuracyAxisMin = useMemo(() => {
    if (periodStatsList.length === 0) return 85;
    const minAcc = Math.min(...periodStatsList.map((v) => v.accuracy));
    return Math.min(90, Math.max(0, Math.floor((minAcc - 4) / 5) * 5));
  }, [periodStatsList]);

  const periodChartData = useMemo(() => {
    if (periodStatsList.length === 0) {
      return { labels: [], datasets: [] };
    }

    const labels = periodStatsList.map((v) => v.label);
    const barGeometry = {
      type: 'bar' as const,
      borderWidth: 1,
      borderRadius: 8,
      borderSkipped: 'bottom' as const,
      barPercentage: 0.72,
      categoryPercentage: periodStatsList.length <= 3 ? 0.42 : 0.62,
      maxBarThickness: 46,
      yAxisID: 'y',
    };

    const sapBarTheme = {
      ...barGeometry,
      backgroundColor: 'rgba(148, 144, 136, 0.82)',
      borderColor: '#787470',
    };

    const actualBarTheme = {
      ...barGeometry,
      backgroundColor: 'rgba(0, 96, 65, 0.88)',
      borderColor: '#004931',
    };

    const accuracyLineTheme = {
      type: 'line' as const,
      label: 'Akurasi STO (%)',
      data: periodStatsList.map((v) => v.accuracy),
      borderColor: '#879434',
      backgroundColor: 'rgba(151, 162, 89, 0.14)',
      pointBackgroundColor: '#879434',
      pointBorderColor: '#ffffff',
      pointBorderWidth: 2,
      pointRadius: 5,
      pointHoverRadius: 7,
      borderWidth: 2.5,
      tension: 0.28,
    };

    if (periodMetric === 'all') {
      return {
        labels,
        datasets: [
          { ...sapBarTheme, label: 'Stock SAP (Ton)', data: periodStatsList.map((v) => v.sapTon), order: 2 },
          { ...actualBarTheme, label: 'Actual (Ton)', data: periodStatsList.map((v) => v.actualTon), order: 2 },
          { ...accuracyLineTheme, yAxisID: 'y1', order: 1 },
        ],
      };
    }

    if (periodMetric === 'ton') {
      return {
        labels,
        datasets: [
          { ...sapBarTheme, label: 'Stock SAP (Ton)', data: periodStatsList.map((v) => v.sapTon) },
          { ...actualBarTheme, label: 'Actual (Ton)', data: periodStatsList.map((v) => v.actualTon) },
        ],
      };
    }

    if (periodMetric === 'qty') {
      return {
        labels,
        datasets: [
          { ...sapBarTheme, label: `Stock SAP (${qtyUnit})`, data: periodStatsList.map((v) => v.sapQty) },
          { ...actualBarTheme, label: `Actual (${qtyUnit})`, data: periodStatsList.map((v) => v.actualQty) },
        ],
      };
    }

    if (periodMetric === 'accuracy') {
      return {
        labels,
        datasets: [{ ...accuracyLineTheme, fill: true, yAxisID: 'y' }],
      };
    }

    return {
      labels,
      datasets: [
        { ...sapBarTheme, label: 'Total Item Sensus', data: periodStatsList.map((v) => v.itemCount) },
        { ...actualBarTheme, label: 'Item Sesuai (Akurat)', data: periodStatsList.map((v) => v.matchingCount) },
      ],
    };
  }, [periodStatsList, periodMetric, qtyUnit]);

  const periodMetricRef = useRef(periodMetric);
  useEffect(() => {
    periodMetricRef.current = periodMetric;
  }, [periodMetric]);

  const periodDataLabelsPlugin = useMemo(
    () => ({
      id: 'periodDataLabels',
      afterDatasetsDraw(chart: any) {
        const currentMetric = periodMetricRef.current;
        const { ctx } = chart;
        chart.data.datasets.forEach((dataset: any, datasetIndex: number) => {
          const meta = chart.getDatasetMeta(datasetIndex);
          if (!meta || meta.hidden) return;
          meta.data.forEach((element: any, index: number) => {
            const val = dataset.data[index];
            if (element && typeof val === 'number') {
              let text = '';
              let fillStyle = '#59575c';
              let yOffset = -9;

              if (currentMetric === 'all') {
                if (dataset.type === 'line') {
                  text = `${val.toFixed(1)}%`;
                  fillStyle = '#5f6c1e';
                  yOffset = -14;
                } else {
                  text = `${val.toLocaleString('id-ID', { maximumFractionDigits: 1 })} T`;
                  fillStyle = datasetIndex === 0 ? '#59575c' : '#006041';
                }
              } else if (currentMetric === 'ton') {
                text = `${val.toLocaleString('id-ID', { maximumFractionDigits: 1 })} T`;
                fillStyle = datasetIndex === 0 ? '#59575c' : '#006041';
              } else if (currentMetric === 'qty') {
                const u = qtyUnitRef.current;
                text = val >= 1000 ? `${(val / 1000).toFixed(0)}k ${u}` : `${Math.round(val).toLocaleString('id-ID')} ${u}`;
                fillStyle = datasetIndex === 0 ? '#59575c' : '#006041';
              } else if (currentMetric === 'accuracy') {
                text = `${val.toFixed(1)}%`;
                fillStyle = '#5f6c1e';
                yOffset = -14;
              } else if (currentMetric === 'item') {
                text = `${Math.round(val).toLocaleString('id-ID')} item`;
                fillStyle = datasetIndex === 0 ? '#59575c' : '#006041';
              }

              ctx.save();
              ctx.font = '700 10px "Plus Jakarta Sans", system-ui, sans-serif';
              ctx.fillStyle = fillStyle;
              ctx.textAlign = 'center';
              ctx.textBaseline = 'middle';
              ctx.fillText(text, element.x, element.y + yOffset);
              ctx.restore();
            }
          });
        });
      },
    }),
    []
  );

  const periodChartOptions = useMemo(() => {
    const isCombo = periodMetric === 'all';
    const isAccuracyOnly = periodMetric === 'accuracy';
    return {
      responsive: true,
      maintainAspectRatio: false,
      layout: {
        padding: {
          top: 28,
          right: 6,
          left: 2,
        },
      },
      interaction: {
        mode: 'index' as const,
        intersect: false,
      },
      plugins: {
        legend: {
          display: false,
        },
        tooltip: {
          ...tooltipStyleStrong,
          callbacks: {
            label(context: any) {
              const val = context.raw;
              const label = context.dataset.label || '';
              if (label.includes('%')) {
                return ` ${label}: ${Number(val).toFixed(1)}%`;
              }
              if (label.includes('Ton')) {
                return ` ${label}: ${Number(val).toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} T`;
              }
              if (label.includes('Pcs') || label.includes('Roll') || label.includes('Btg')) {
                return ` ${label}: ${Number(val).toLocaleString('id-ID')} ${qtyUnitRef.current}`;
              }
              return ` ${label}: ${Number(val).toLocaleString('id-ID')}`;
            },
          },
        },
      },
      scales: {
        x: {
          grid: { display: false },
          border: { color: '#e6e2db' },
          ticks: {
            font: { family: '"Plus Jakarta Sans", system-ui, sans-serif', size: 11.5, weight: 700 },
            color: '#222126',
          },
        },
        y: {
          type: 'linear' as const,
          display: true,
          position: 'left' as const,
          beginAtZero: !isAccuracyOnly,
          ...(isAccuracyOnly ? { min: accuracyAxisMin, max: 100 } : { grace: '18%' }),
          border: { display: false },
          grid: { color: '#efece6' },
          ticks: {
            font: { family: '"Plus Jakarta Sans", system-ui, sans-serif', size: 10.5, weight: 600 },
            color: isAccuracyOnly ? '#5f6c1e' : '#787470',
            callback: (v: any) => {
              if (periodMetric === 'all' || periodMetric === 'ton') {
                return `${v} T`;
              }
              if (periodMetric === 'qty') {
                return v >= 1000 ? `${v / 1000}k` : v;
              }
              if (periodMetric === 'accuracy') {
                return `${v}%`;
              }
              return v;
            },
          },
        },
        ...(isCombo
          ? {
              y1: {
                type: 'linear' as const,
                display: true,
                position: 'right' as const,
                min: accuracyAxisMin,
                max: 100,
                border: { display: false },
                grid: { drawOnChartArea: false },
                ticks: {
                  font: { family: '"Plus Jakarta Sans", system-ui, sans-serif', size: 10.5, weight: 600 },
                  color: '#5f6c1e',
                  callback: (v: any) => `${v}%`,
                },
              },
            }
          : {}),
      },
    };
  }, [periodMetric, accuracyAxisMin]);

  // Helper render sort icon pada header tabel
  const renderSortIcon = (field: string) => {
    if (sortField !== field) {
      return <ArrowUpDown className="h-3 w-3 text-slate-300 group-hover:text-slate-500 transition-colors" />;
    }
    return sortDir === 'asc' ? (
      <ArrowUp className="h-3 w-3 text-emerald-600 font-bold" />
    ) : (
      <ArrowDown className="h-3 w-3 text-emerald-600 font-bold" />
    );
  };

  return (
    <div className="space-y-4 font-sans text-slate-800 animate-in fade-in duration-200">
      <MenuBanner
        title="Stock Opname (STO) & Rekonsiliasi Actual vs SAP"
        icon={ClipboardCheck}
        watermark="stock opname"
        className="z-40"
        filterBar={
          <>
            <div className="flex flex-wrap items-center gap-2">
              {/* Toggle 2 arah: Gudang internal vs Subcont */}
              <div className={SURFACE_SEGMENT_WRAP}>
                {(
                  [
                    { id: 'gudang', label: 'Gudang', count: locationCounts.gudang },
                    { id: 'subcont', label: 'Subcont', count: locationCounts.subcont },
                  ] as const
                ).map((opt) => {
                  const isActive = locationScope === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setLocationScope(opt.id)}
                      className={cn(
                        SURFACE_SEGMENT_BTN(isActive),
                        'inline-flex items-center gap-1.5'
                      )}
                    >
                      <span>{opt.label}</span>
                      <span
                        className={cn(
                          'px-1.5 py-0.2 rounded-full text-[10px] font-tabular',
                          isActive
                            ? 'bg-white/20 text-white font-bold'
                            : 'bg-white text-[#59575c] border border-[#e6e2db]'
                        )}
                      >
                        {formatQty(opt.count)}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Segmented Filter Kategori: Semua / STO Pipa / STO Coil & Strip */}
              <div className={SURFACE_SEGMENT_WRAP}>
                {(
                  [
                    { id: 'ALL', label: 'Semua', count: categoryCounts.all },
                    { id: 'PIPE', label: 'STO Pipa', count: categoryCounts.pipe },
                    { id: 'COIL_STRIP', label: 'STO Coil & Strip', count: categoryCounts.coilStrip },
                  ] as const
                ).map((opt) => {
                  const isActive = materialFilter === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setMaterialFilter(opt.id)}
                      className={cn(
                        SURFACE_SEGMENT_BTN(isActive),
                        'inline-flex items-center gap-1.5'
                      )}
                    >
                      <span>{opt.label}</span>
                      <span
                        className={cn(
                          'px-1.5 py-0.2 rounded-full text-[10px] font-tabular',
                          isActive
                            ? 'bg-white/20 text-white font-bold'
                            : 'bg-white text-[#59575c] border border-[#e6e2db]'
                        )}
                      >
                        {formatQty(opt.count)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Search, Dropdown Lokasi (Gudang atau Subcont), SLoc (khusus Gudang) & Reset */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative min-w-[180px] sm:w-52">
                <Search className="h-3.5 w-3.5 text-[#787470] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  placeholder="Cari Material, Batch, Label..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="h-9 w-full pl-9 pr-7 rounded-full border border-[#e6e2db] bg-[#faf8f5] hover:bg-white hover:border-[#006041]/35 text-xs text-[#1a4034] placeholder:text-[#8c8882] focus:bg-white focus:outline-none focus:border-[#006041] focus:ring-2 focus:ring-[#006041]/15 transition-all shadow-2xs"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 h-4 w-4 rounded-full bg-[#e6e2db] hover:bg-[#d5cfc5] text-[#59575c] flex items-center justify-center text-xs transition-colors cursor-pointer"
                    title="Hapus pencarian"
                  >
                    ×
                  </button>
                )}
              </div>

              {locationScope === 'gudang' ? (
                <>
                  <BannerSelect
                    variant="surface"
                    align="right"
                    value={selectedGudang}
                    onChange={setSelectedGudang}
                    icon={Building2}
                    title="Filter Gudang"
                    options={[
                      { value: 'ALL', label: `Semua Gudang (${availableGudangs.length})` },
                      ...availableGudangs.map((g) => ({ value: g, label: g })),
                    ]}
                  />

                  <BannerSelect
                    variant="surface"
                    align="right"
                    value={selectedSLoc}
                    onChange={setSelectedSLoc}
                    icon={MapPin}
                    title="Filter SLoc"
                    options={[
                      { value: 'ALL', label: `Semua SLoc (${availableSLocs.length})` },
                      ...availableSLocs.map((sloc) => ({ value: sloc, label: sloc })),
                    ]}
                  />
                </>
              ) : (
                <BannerSelect
                  variant="surface"
                  align="right"
                  value={selectedSubcont}
                  onChange={setSelectedSubcont}
                  icon={Factory}
                  title="Filter Subcont"
                  options={[
                    { value: 'ALL', label: `Semua Subcont (${availableSubconts.length})` },
                    ...availableSubconts.map((s) => ({ value: s, label: s })),
                  ]}
                />
              )}

              {(materialFilter !== 'ALL' || selectedGudang !== 'ALL' || selectedSubcont !== 'ALL' || selectedSLoc !== 'ALL' || searchQuery || activeTab !== 'ALL') && (
                <button
                  type="button"
                  onClick={() => {
                    setMaterialFilter('ALL');
                    setSelectedGudang('ALL');
                    setSelectedSubcont('ALL');
                    setSelectedSLoc('ALL');
                    setSlocGudangFilter('ALL');
                    setSearchQuery('');
                    setActiveTab('ALL');
                  }}
                  className={SURFACE_RESET_BTN}
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>Reset</span>
                </button>
              )}
            </div>
          </>
        }
      />

      {/* 2. KPI Stat Cards */}
      <VarianceKpiGrid
        summary={summary}
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        totalLabel={
          materialFilter === 'COIL_STRIP'
            ? 'Total Item Coil & Strip'
            : materialFilter === 'PIPE'
            ? 'Total Item STO Pipa'
            : 'Total Item STO'
        }
        totalDescription="Record opname SAP"
        pcsUnit={qtyUnit}
      />

      {/* 4. Customizable Grid Container for 4 Charts */}
      <div className="grid grid-cols-12 gap-3.5">
        {/* CARD 1: AKURASI STO PER GUDANG */}
        <CustomizableCard
          id="chart-sto-variance-bar"
          title="Akurasi STO per Gudang"
          subtitle="Persentase kesesuaian actual vs Stock SAP per gudang penyimpanan"
          icon={BarChart3}
          width={cards.find((c) => c.id === 'chart-sto-variance-bar')?.width || 'col-span-6'}
          isCustomizing={isCustomizing}
          onWidthChange={(w) => handleWidthChange('chart-sto-variance-bar', w)}
          canMoveLeft={false}
          canMoveRight={true}
          onMoveRight={() => handleMove(0, 'right')}
          badge={
            <span className="text-[10px] font-mono bg-emerald-50 text-emerald-800 font-bold px-2.5 py-0.5 rounded-full border border-emerald-300/80 shadow-2xs">
              Target: ≥95%
            </span>
          }
          headerAction={
            <div className="flex items-center gap-1 bg-slate-100/80 p-1 rounded-xl border border-slate-200/60 text-[11px] font-mono">
              <button
                type="button"
                onClick={() => setAccuracyMetric('item')}
                className={cn(
                  'px-2.5 py-1 rounded-lg font-bold transition-all duration-200 cursor-pointer',
                  accuracyMetric === 'item'
                    ? 'bg-white text-emerald-700 shadow-2xs'
                    : 'text-slate-500 hover:text-slate-800'
                )}
              >
                Item (%)
              </button>
              <button
                type="button"
                onClick={() => setAccuracyMetric('ton')}
                className={cn(
                  'px-2.5 py-1 rounded-lg font-bold transition-all duration-200 cursor-pointer',
                  accuracyMetric === 'ton'
                    ? 'bg-white text-emerald-700 shadow-2xs'
                    : 'text-slate-500 hover:text-slate-800'
                )}
              >
                Tonase (%)
              </button>
            </div>
          }
        >
          {(expanded) => (
            <div className="flex flex-col justify-between h-full w-full">
              <div>
                {/* Performance Tier Legend */}
                <div className="flex flex-wrap items-center gap-3.5 mb-2.5">
                  <div className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600">
                    <span className="h-2.5 w-2.5 rounded-full bg-emerald-500 shadow-xs shadow-emerald-500/30 shrink-0" />
                    <span>Tinggi (≥ 95%)</span>
                  </div>
                  <div className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600">
                    <span className="h-2.5 w-2.5 rounded-full bg-amber-500 shadow-xs shadow-amber-500/30 shrink-0" />
                    <span>Sedang (85 - 94%)</span>
                  </div>
                  <div className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600">
                    <span className="h-2.5 w-2.5 rounded-full bg-rose-500 shadow-xs shadow-rose-500/30 shrink-0" />
                    <span>Deviasi (&lt; 85%)</span>
                  </div>
                </div>
              </div>

              <div className={cn("w-full pt-1", expanded ? "flex-1 min-h-[440px]" : "h-56 sm:h-64")}>
                {activeGudangs.length === 0 ? (
                  <div className="flex flex-col items-center justify-center h-full text-slate-400 py-10">
                    <BarChart3 className="h-7 w-7 text-slate-300 mb-1.5 stroke-1" />
                    <p className="text-xs font-medium text-slate-500">
                      Belum ada data akurasi gudang
                    </p>
                  </div>
                ) : (
                  <Bar
                    data={accuracyChartData}
                    options={accuracyChartOptions}
                    plugins={[accuracyDataLabelsPlugin]}
                  />
                )}
              </div>
            </div>
          )}
        </CustomizableCard>

        {/* CARD 2: PERBANDINGAN STOCK SAP VS ACTUAL */}
        <CustomizableCard
          id="chart-sto-compare-bar"
          title="Perbandingan Stock SAP vs Actual"
          subtitle={
            compareMetric === 'all'
              ? `Komparasi langsung 3 metrik: Item, Kuantitas (${qtyUnit}), dan Tonase`
              : 'Komparasi total saldo Stock SAP terhadap actual sensus'
          }
          icon={Scale}
          width={cards.find((c) => c.id === 'chart-sto-compare-bar')?.width || 'col-span-6'}
          isCustomizing={isCustomizing}
          onWidthChange={(w) => handleWidthChange('chart-sto-compare-bar', w)}
          canMoveLeft={true}
          canMoveRight={true}
          onMoveLeft={() => handleMove(1, 'left')}
          onMoveRight={() => handleMove(1, 'right')}
          headerAction={
            <div className="flex items-center gap-1 bg-slate-100/80 p-1 rounded-xl border border-slate-200/60 text-[11px] font-mono">
              <button
                type="button"
                onClick={() => setCompareMetric('all')}
                className={cn(
                  'px-2.5 py-1 rounded-lg font-bold transition-all duration-200 cursor-pointer',
                  compareMetric === 'all'
                    ? 'bg-white text-indigo-700 shadow-2xs ring-1 ring-indigo-200/60'
                    : 'text-slate-500 hover:text-slate-800'
                )}
                title="Semua Metrik: Item, Qty, Tonase"
              >
                All
              </button>
              <button
                type="button"
                onClick={() => setCompareMetric('ton')}
                className={cn(
                  'px-2.5 py-1 rounded-lg font-bold transition-all duration-200 cursor-pointer',
                  compareMetric === 'ton'
                    ? 'bg-white text-emerald-700 shadow-2xs'
                    : 'text-slate-500 hover:text-slate-800'
                )}
              >
                Tonase
              </button>
              <button
                type="button"
                onClick={() => setCompareMetric('qty')}
                className={cn(
                  'px-2.5 py-1 rounded-lg font-bold transition-all duration-200 cursor-pointer',
                  compareMetric === 'qty'
                    ? 'bg-white text-emerald-700 shadow-2xs'
                    : 'text-slate-500 hover:text-slate-800'
                )}
              >
                Qty {qtyUnit}
              </button>
              <button
                type="button"
                onClick={() => setCompareMetric('item')}
                className={cn(
                  'px-2.5 py-1 rounded-lg font-bold transition-all duration-200 cursor-pointer',
                  compareMetric === 'item'
                    ? 'bg-white text-emerald-700 shadow-2xs'
                    : 'text-slate-500 hover:text-slate-800'
                )}
              >
                Item
              </button>
            </div>
          }
        >
          {(expanded) => (
            <div className="flex flex-col justify-between h-full w-full">
              <div>
                {/* Custom Clean Legend */}
                {compareMetric === 'all' ? (
                  <div className="flex flex-wrap items-center gap-4 mb-2.5">
                    <div className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600">
                      <span className="h-2.5 w-2.5 rounded-full bg-indigo-600 shadow-xs shadow-indigo-600/30 shrink-0" />
                      <span>Item (%)</span>
                    </div>
                    <div className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600">
                      <span className="h-2.5 w-2.5 rounded-full bg-emerald-600 shadow-xs shadow-emerald-600/30 shrink-0" />
                      <span>Qty {qtyUnit} (%)</span>
                    </div>
                    <div className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600">
                      <span className="h-2.5 w-2.5 rounded-full bg-sky-500 shadow-xs shadow-sky-500/30 shrink-0" />
                      <span>Tonase (%)</span>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-4 mb-2.5">
                    <div className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600">
                      <span className="h-2.5 w-2.5 rounded-full bg-slate-500 shadow-xs shadow-slate-500/30 shrink-0" />
                      <span>Stock SAP</span>
                    </div>
                    <div className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600">
                      <span className="h-2.5 w-2.5 rounded-full bg-emerald-500 shadow-xs shadow-emerald-500/30 shrink-0" />
                      <span>Actual</span>
                    </div>
                  </div>
                )}
              </div>

              <div className="w-full flex-1 overflow-x-auto min-h-0">
                <div className={cn("w-full pt-1", expanded ? "h-full min-h-[500px] min-w-[1050px]" : compareChartData.labels.length > 0 ? "h-64 sm:h-72 min-w-[550px]" : "h-64 sm:h-72")}>
                  {compareChartData.labels.length === 0 ? (
                    <div className="flex flex-col items-center justify-center h-full text-slate-400 py-10">
                      <Scale className="h-7 w-7 text-slate-300 mb-1.5 stroke-1" />
                      <p className="text-xs font-medium text-slate-500">
                        Belum ada data perbandingan
                      </p>
                    </div>
                  ) : (
                    <Bar
                      data={compareChartData}
                      options={compareChartOptions}
                      plugins={[compareDataLabelsPlugin]}
                    />
                  )}
                </div>
              </div>
            </div>
          )}
        </CustomizableCard>

        {/* CARD 3: HASIL STO PER SLOC */}
        <CustomizableCard
          id="chart-sto-sloc-bar"
          title="Hasil STO Per Sloc"
          subtitle={
            slocMetric === 'percent'
              ? `Deviasi akurasi per SLoc di ${slocGudangFilter !== 'ALL' ? slocGudangFilter : 'semua gudang'} (${displaySLocs.length} SLoc${slocDiffOnly ? ' berselisih' : ''})`
              : `Perbandingan Selisih Minus (-) vs Plus (+) per SLoc di ${slocGudangFilter !== 'ALL' ? slocGudangFilter : 'semua gudang'} (${displaySLocs.length} SLoc${slocDiffOnly ? ' berselisih' : ''})`
          }
          icon={MapPin}
          width={cards.find((c) => c.id === 'chart-sto-sloc-bar')?.width || 'col-span-8'}
          isCustomizing={isCustomizing}
          onWidthChange={(w) => handleWidthChange('chart-sto-sloc-bar', w)}
          canMoveLeft={true}
          canMoveRight={true}
          onMoveLeft={() => handleMove(2, 'left')}
          onMoveRight={() => handleMove(2, 'right')}
          badge={
            <span className="text-[10px] font-mono bg-slate-100 text-slate-700 font-bold px-2.5 py-0.5 rounded-full border border-slate-200 shadow-2xs">
              {slocGudangFilter !== 'ALL' ? slocGudangFilter : 'Semua Gudang'}
            </span>
          }
          headerAction={
            <div className="flex items-center gap-1.5">
              {/* Filter Gudang per SLoc */}
              <div className="relative flex items-center gap-1 text-xs bg-white border border-slate-200/90 rounded-xl px-2.5 py-1 shadow-2xs">
                <Building2 className="h-3 w-3 text-slate-400 shrink-0" />
                <span className="text-[10px] text-slate-500 font-bold uppercase hidden sm:inline">Gudang:</span>
                <select
                  value={slocGudangFilter}
                  onChange={(e) => setSlocGudangFilter(e.target.value)}
                  className="bg-transparent font-bold text-slate-800 focus:outline-none cursor-pointer text-xs pr-4 appearance-none"
                >
                  <option value="ALL">Semua Gudang</option>
                  {availableGudangs.map((g) => (
                    <option key={g} value={g}>
                      {g}
                    </option>
                  ))}
                </select>
                <ChevronDown className="h-2.5 w-2.5 text-slate-400 pointer-events-none absolute right-2" />
              </div>

              {/* Metric Toggle */}
              <div className="inline-flex items-center rounded-xl bg-slate-100/80 p-1 border border-slate-200/60 text-xs">
                <button
                  type="button"
                  onClick={() => setSlocMetric('ton')}
                  className={cn(
                    'px-2.5 py-1 rounded-lg font-bold transition-all duration-200 cursor-pointer text-[11px]',
                    slocMetric === 'ton'
                      ? 'bg-white text-emerald-700 shadow-2xs'
                      : 'text-slate-500 hover:text-slate-800'
                  )}
                >
                  Tonase
                </button>
                <button
                  type="button"
                  onClick={() => setSlocMetric('qty')}
                  className={cn(
                    'px-2.5 py-1 rounded-lg font-bold transition-all duration-200 cursor-pointer text-[11px]',
                    slocMetric === 'qty'
                      ? 'bg-white text-emerald-700 shadow-2xs'
                      : 'text-slate-500 hover:text-slate-800'
                  )}
                >
                  Qty {qtyUnit}
                </button>
                <button
                  type="button"
                  onClick={() => setSlocMetric('percent')}
                  className={cn(
                    'px-2.5 py-1 rounded-lg font-bold transition-all duration-200 cursor-pointer text-[11px]',
                    slocMetric === 'percent'
                      ? 'bg-white text-emerald-700 shadow-2xs'
                      : 'text-slate-500 hover:text-slate-800'
                  )}
                >
                  Akurasi (%)
                </button>
              </div>
            </div>
          }
        >
          {(expanded) => (
            <div className="flex flex-col justify-between h-full w-full">
              <div>
                {/* Custom Clean Interactive Buttons & Legend */}
                <div className="flex flex-wrap items-center justify-between gap-2.5 mb-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    {slocMetric === 'percent' ? (
                      <div className="flex flex-wrap items-center gap-3">
                        <div className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600">
                          <span className="h-2.5 w-2.5 rounded-full bg-emerald-500 shadow-xs shadow-emerald-500/30 shrink-0" />
                          <span>Tinggi (≥ 95%)</span>
                        </div>
                        <div className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600">
                          <span className="h-2.5 w-2.5 rounded-full bg-amber-500 shadow-xs shadow-amber-500/30 shrink-0" />
                          <span>Sedang (85 - 94%)</span>
                        </div>
                        <div className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600">
                          <span className="h-2.5 w-2.5 rounded-full bg-rose-500 shadow-xs shadow-rose-500/30 shrink-0" />
                          <span>Kritis (&lt; 85%)</span>
                        </div>
                      </div>
                    ) : (
                      /* Interactive Filter Buttons: Semua, Selisih Minus (-), Selisih Plus (+) */
                      <div className="inline-flex items-center rounded-xl bg-slate-100/90 p-1 border border-slate-200/80 text-xs shadow-2xs">
                        {/* Button: Semua */}
                        <button
                          type="button"
                          onClick={() => setSlocFilterMode('all')}
                          className={cn(
                            "px-2.5 py-1 rounded-lg font-bold transition-all cursor-pointer text-[11px]",
                            slocFilterMode === 'all'
                              ? "bg-white text-slate-800 shadow-2xs"
                              : "text-slate-500 hover:text-slate-800"
                          )}
                          title="Tampilkan semua selisih minus dan plus berdampingan"
                        >
                          Semua ({diffSLocsCount})
                        </button>

                        {/* Button: Selisih Minus (-) */}
                        <button
                          type="button"
                          onClick={() => setSlocFilterMode(slocFilterMode === 'minus' ? 'all' : 'minus')}
                          className={cn(
                            "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg font-bold transition-all cursor-pointer text-[11px]",
                            slocFilterMode === 'minus'
                              ? "bg-rose-600 text-white shadow-2xs shadow-rose-600/25"
                              : "text-rose-700 hover:bg-rose-50/80"
                          )}
                          title={
                            slocFilterMode === 'minus'
                              ? "Klik untuk kembali ke semua selisih"
                              : "Hanya tampilkan SLoc dengan Selisih Minus (Defisit Stok)"
                          }
                        >
                          <span
                            className={cn(
                              "h-2 w-2 rounded-full shrink-0",
                              slocFilterMode === 'minus' ? "bg-white" : "bg-rose-500"
                            )}
                          />
                          <span>Selisih Minus (-) ({minusSLocsCount})</span>
                        </button>

                        {/* Button: Selisih Plus (+) */}
                        <button
                          type="button"
                          onClick={() => setSlocFilterMode(slocFilterMode === 'plus' ? 'all' : 'plus')}
                          className={cn(
                            "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg font-bold transition-all cursor-pointer text-[11px]",
                            slocFilterMode === 'plus'
                              ? "bg-amber-600 text-white shadow-2xs shadow-amber-600/25"
                              : "text-amber-700 hover:bg-amber-50/80"
                          )}
                          title={
                            slocFilterMode === 'plus'
                              ? "Klik untuk kembali ke semua selisih"
                              : "Hanya tampilkan SLoc dengan Selisih Plus (Surplus Stok)"
                          }
                        >
                          <span
                            className={cn(
                              "h-2 w-2 rounded-full shrink-0",
                              slocFilterMode === 'plus' ? "bg-white" : "bg-amber-500"
                            )}
                          />
                          <span>Selisih Plus (+) ({plusSLocsCount})</span>
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    {/* Toggle Hanya Selisih vs Semua SLoc (Aktif di mode 'all' atau 'percent') */}
                    {(slocFilterMode === 'all' || slocMetric === 'percent') && (
                      <button
                        type="button"
                        onClick={() => setSlocDiffOnly(!slocDiffOnly)}
                        className={cn(
                          "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-all cursor-pointer",
                          slocDiffOnly
                            ? "bg-slate-800 text-white border-slate-800 shadow-2xs"
                            : "bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100"
                        )}
                        title={slocDiffOnly ? "Tampilkan semua SLoc" : "Hanya tampilkan SLoc yang memiliki selisih"}
                      >
                        <span className={cn("h-1.5 w-1.5 rounded-full", slocDiffOnly ? "bg-emerald-400" : "bg-slate-400")} />
                        <span>{slocDiffOnly ? `Hanya Selisih (${diffSLocsCount})` : `Semua SLoc (${slocRecap.length})`}</span>
                      </button>
                    )}

                    {selectedSLoc !== 'ALL' && (
                      <button
                        type="button"
                        onClick={() => setSelectedSLoc('ALL')}
                        className="text-[11px] font-semibold text-emerald-700 hover:text-emerald-800 underline underline-offset-2 cursor-pointer transition-colors"
                      >
                        Reset SLoc ({selectedSLoc})
                      </button>
                    )}
                  </div>
                </div>
              </div>

              <div className={cn("w-full pt-1 overflow-x-auto", expanded ? "flex-1 min-h-[440px]" : "h-56 sm:h-64")}>
                {slocChartData.labels.length === 0 ? (
                  <div className="flex flex-col items-center justify-center h-full text-slate-400 py-10">
                    <MapPin className="h-7 w-7 text-slate-300 mb-1.5 stroke-1" />
                    <p className="text-xs font-medium text-slate-500">
                      Tidak ada data SLoc untuk {slocGudangFilter}
                    </p>
                  </div>
                ) : (
                  <div
                    className="h-full w-full"
                    style={{
                      minWidth:
                        displaySLocs.length > 10
                          ? `${displaySLocs.length * (slocMetric === 'percent' ? 44 : slocFilterMode === 'all' ? 70 : 48)}px`
                          : '100%',
                    }}
                  >
                    <Bar
                      key={`sloc-chart-${slocMetric}-${slocFilterMode}-${slocGudangFilter}-${selectedSLoc}-${displaySLocs.length}-${slocDiffOnly}`}
                      data={slocChartData}
                      options={slocChartOptions}
                      plugins={[slocDataLabelsPlugin]}
                    />
                  </div>
                )}
              </div>
            </div>
          )}
        </CustomizableCard>

        {/* CARD 4: HASIL STO ALL (DOUGHNUT) */}
        <CustomizableCard
          id="chart-sto-donut"
          title="Hasil Sto All"
          subtitle="Persentase akurasi & status selisih"
          icon={PieChart}
          width={cards.find((c) => c.id === 'chart-sto-donut')?.width || 'col-span-4'}
          isCustomizing={isCustomizing}
          onWidthChange={(w) => handleWidthChange('chart-sto-donut', w)}
          canMoveLeft={true}
          canMoveRight={true}
          onMoveLeft={() => handleMove(3, 'left')}
          onMoveRight={() => handleMove(3, 'right')}
        >
          {(expanded) => (
            <div className="flex flex-col justify-between h-full w-full">
              <div className={cn("flex items-center justify-center relative my-auto", expanded ? "h-64 sm:h-72" : "h-40 sm:h-44")}>
                {summary.totalItems === 0 ? (
                  <div className="flex flex-col items-center justify-center h-full text-slate-400 py-6">
                    <PieChart className="h-7 w-7 text-slate-300 mb-1.5 stroke-1" />
                    <p className="text-xs font-medium text-slate-500">
                      Belum ada data hasil STO
                    </p>
                  </div>
                ) : (
                  <>
                    <Doughnut data={donutChartData} options={donutChartOptions} />
                    <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                      <span className="text-xl sm:text-2xl font-extrabold font-tabular text-[#1a4034] tracking-tight">
                        {summary.accuracyRate.toFixed(1)}%
                      </span>
                      <span className="text-[10px] font-bold text-[#787470] uppercase tracking-widest mt-0.5">
                        AKURASI
                      </span>
                    </div>
                  </>
                )}
              </div>

              {/* Clean Flat 3-Column Breakdown Strip */}
              <div className="grid grid-cols-3 divide-x divide-[#efece6] pt-3.5 border-t border-[#efece6] mt-2">
                <div className="flex flex-col items-center justify-center px-2">
                  <div className="flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-[#006041] shrink-0" />
                    <span className="text-[11px] font-semibold text-[#59575c] truncate">Sesuai</span>
                  </div>
                  <span className="text-sm font-extrabold font-tabular text-[#006041] mt-0.5">
                    {formatQty(summary.matchingItems)}
                  </span>
                </div>

                <div className="flex flex-col items-center justify-center px-2">
                  <div className="flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-rose-500 shrink-0" />
                    <span className="text-[11px] font-semibold text-[#59575c] truncate">Minus (-)</span>
                  </div>
                  <span className="text-sm font-extrabold font-tabular text-rose-600 mt-0.5">
                    {formatQty(summary.minusItems)}
                  </span>
                </div>

                <div className="flex flex-col items-center justify-center px-2">
                  <div className="flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-amber-500 shrink-0" />
                    <span className="text-[11px] font-semibold text-[#59575c] truncate">Plus (+)</span>
                  </div>
                  <span className="text-sm font-extrabold font-tabular text-amber-700 mt-0.5">
                    {formatQty(summary.plusItems)}
                  </span>
                </div>
              </div>
            </div>
          )}
        </CustomizableCard>

        {/* CARD 5: PERBANDINGAN STO PER PERIODE */}
        <CustomizableCard
          id="chart-sto-period-trend"
          title="Perbandingan STO per Periode"
          subtitle={
            selectedGudang !== 'ALL'
              ? `Tren komparasi hasil STO antar periode untuk ${selectedGudang}`
              : 'Tren komparasi hasil sensus fisik antar periode STO yang telah di-upload'
          }
          icon={History}
          width={cards.find((c) => c.id === 'chart-sto-period-trend')?.width || 'col-span-12'}
          isCustomizing={isCustomizing}
          onWidthChange={(w) => handleWidthChange('chart-sto-period-trend', w)}
          canMoveLeft={true}
          canMoveRight={true}
          onMoveLeft={() => handleMove(4, 'left')}
          onMoveRight={() => handleMove(4, 'right')}
          badge={
            <span className="text-[10.5px] font-tabular bg-[#e7f0ee] text-[#006041] font-bold px-2.5 py-0.5 rounded-full border border-[#006041]/20">
              {stoPeriods.length} Periode
            </span>
          }
          headerAction={
            <div className="flex flex-wrap items-center gap-1 bg-[#f4f2ef] p-1 rounded-full border border-[#e6e2db] text-[11px]">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'ton', label: 'Tonase' },
                  { id: 'qty', label: `Qty ${qtyUnit}` },
                  { id: 'accuracy', label: 'Akurasi (%)' },
                  { id: 'item', label: 'Item' },
                ] as const
              ).map((tab) => {
                const isActive = periodMetric === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setPeriodMetric(tab.id)}
                    className={cn(
                      'px-3 py-1 rounded-full font-bold transition-all duration-150 cursor-pointer whitespace-nowrap',
                      isActive
                        ? 'bg-[#006041] text-white shadow-xs'
                        : 'text-[#59575c] hover:text-[#1a4034] hover:bg-white/75'
                    )}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
          }
        >
          {(expanded) => {
            const legendItems =
              periodMetric === 'accuracy'
                ? [{ label: 'Tren Persentase Akurasi STO (%)', dot: 'rounded-full h-2 w-3.5 bg-[#879434]', text: 'text-[#5f6c1e]' }]
                : [
                    {
                      label:
                        periodMetric === 'qty'
                          ? `Stock SAP (${qtyUnit})`
                          : periodMetric === 'item'
                          ? 'Total Item Disensus'
                          : 'Stock SAP (Ton)',
                      dot: 'rounded-sm h-2.5 w-2.5 bg-[#949088]',
                      text: 'text-[#59575c]',
                    },
                    {
                      label:
                        periodMetric === 'qty'
                          ? `Actual Sensus (${qtyUnit})`
                          : periodMetric === 'item'
                          ? 'Item Sesuai (Akurat)'
                          : 'Actual Sensus (Ton)',
                      dot: 'rounded-sm h-2.5 w-2.5 bg-[#006041]',
                      text: 'text-[#006041]',
                    },
                    ...(periodMetric === 'all'
                      ? [{ label: 'Akurasi STO (%)', dot: 'rounded-full h-2 w-3.5 bg-[#879434]', text: 'text-[#5f6c1e]' }]
                      : []),
                  ];

            const periodGridCols =
              periodStatsList.length === 1
                ? 'grid-cols-1 max-w-md'
                : periodStatsList.length === 2
                ? 'grid-cols-1 sm:grid-cols-2'
                : periodStatsList.length === 3
                ? 'grid-cols-1 sm:grid-cols-3'
                : 'grid-cols-1 sm:grid-cols-2 xl:grid-cols-4';

            return (
              <div className="flex flex-col justify-between h-full w-full">
                {/* Single Clean Top Sub-legend */}
                <div className="flex flex-wrap items-center justify-between gap-3 mb-2">
                  <div className="flex flex-wrap items-center gap-4">
                    {legendItems.map((item) => (
                      <div key={item.label} className={cn('inline-flex items-center gap-1.5 text-xs font-semibold', item.text)}>
                        <span className={cn('shrink-0', item.dot)} />
                        <span>{item.label}</span>
                      </div>
                    ))}
                  </div>

                  {selectedGudang !== 'ALL' && (
                    <div className="inline-flex items-center gap-1 text-[11px] font-tabular font-semibold text-[#006041] bg-[#e7f0ee] px-2.5 py-0.5 rounded-full border border-[#006041]/20">
                      <span>Filter Gudang:</span>
                      <span className="font-bold">{selectedGudang}</span>
                    </div>
                  )}
                </div>

                {/* Chart container */}
                <div className={cn('w-full', expanded ? 'flex-1 min-h-[420px]' : 'h-64 sm:h-72')}>
                  {isLoadingPeriods ? (
                    <div className="flex flex-col items-center justify-center h-full text-[#787470] py-10">
                      <div className="h-6 w-6 border-2 border-[#006041] border-t-transparent rounded-full animate-spin mb-2" />
                      <p className="text-xs font-medium text-[#59575c]">
                        Memuat riwayat data STO per periode...
                      </p>
                    </div>
                  ) : periodStatsList.length === 0 ? (
                    <div className="flex flex-col items-center justify-center h-full text-[#787470] py-10">
                      <History className="h-7 w-7 text-[#c5c0b8] mb-1.5 stroke-1" />
                      <p className="text-xs font-medium text-[#59575c]">
                        Belum ada riwayat periode STO
                      </p>
                    </div>
                  ) : (
                    <Bar
                      key={`period-chart-${periodMetric}-${selectedGudang}-${periodStatsList.length}`}
                      data={periodChartData as any}
                      options={periodChartOptions as any}
                      plugins={[periodDataLabelsPlugin]}
                    />
                  )}
                </div>

                {/* Clean Period Summary Cards Strip */}
                {periodStatsList.length > 0 && (
                  <div className={cn('grid gap-3 pt-4 border-t border-[#efece6] mt-3', periodGridCols)}>
                    {periodStatsList.map((stats) => {
                      const isHigh = stats.accuracy >= 95;
                      const isMed = stats.accuracy >= 85 && stats.accuracy < 95;

                      return (
                        <div
                          key={stats.periodKey}
                          className="rounded-[16px] bg-[#faf8f5] border border-[#e6e2db] p-3.5 hover:border-[#006041]/35 transition-colors"
                        >
                          <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-[#efece6]">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <Calendar className="h-3.5 w-3.5 text-[#006041] shrink-0" />
                              <span className="text-xs font-bold text-[#1a4034] truncate">
                                {stats.label}
                              </span>
                            </div>
                            <span
                              className={cn(
                                'text-[10.5px] font-tabular font-bold px-2.5 py-0.5 rounded-full border shrink-0',
                                isHigh
                                  ? 'bg-[#e7f0ee] text-[#006041] border-[#006041]/20'
                                  : isMed
                                  ? 'bg-amber-50 text-amber-800 border-amber-200/80'
                                  : 'bg-rose-50 text-rose-700 border-rose-200/80'
                              )}
                            >
                              {stats.accuracy.toFixed(1)}%
                            </span>
                          </div>

                          <div className="grid grid-cols-3 gap-2 pt-2.5">
                            <div className="min-w-0">
                              <span className="text-[10px] font-medium text-[#787470] block">Stock SAP</span>
                              <span className="text-xs font-bold font-tabular text-[#222126] whitespace-nowrap">
                                {formatTon(stats.sapTon)} T
                              </span>
                            </div>
                            <div className="min-w-0">
                              <span className="text-[10px] font-medium text-[#787470] block">Actual</span>
                              <span className="text-xs font-bold font-tabular text-[#006041] whitespace-nowrap">
                                {formatTon(stats.actualTon)} T
                              </span>
                            </div>
                            <div className="min-w-0 text-right">
                              <span className="text-[10px] font-medium text-[#787470] block">Selisih</span>
                              <span
                                className={cn(
                                  'text-xs font-bold font-tabular whitespace-nowrap',
                                  stats.varianceTon < 0
                                    ? 'text-rose-600'
                                    : stats.varianceTon > 0
                                    ? 'text-amber-700'
                                    : 'text-[#006041]'
                                )}
                              >
                                {stats.varianceTon > 0 ? '+' : ''}
                                {formatTon(stats.varianceTon, { decimals: 2 })} T
                              </span>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          }}
        </CustomizableCard>

        {/* CARD 6: TABEL DETAIL HASIL REKONSILIASI STO (MULTI-TAB) */}
        <CustomizableCard
          id="table-sto-detail"
          title="Detail Hasil Rekonsiliasi Stock Opname"
          icon={Table2}
          width={cards.find((c) => c.id === 'table-sto-detail')?.width || 'col-span-12'}
          isCustomizing={isCustomizing}
          onWidthChange={(w) => handleWidthChange('table-sto-detail', w)}
          canMoveLeft={true}
          canMoveRight={false}
          onMoveLeft={() => handleMove(5, 'left')}
          headerAction={
            <div className="flex items-center gap-1.5">
              <span className="text-xs text-slate-500 font-mono font-medium bg-slate-100/80 px-2.5 py-1 rounded-xl border border-slate-200/60 shadow-2xs">
                Menampilkan {paginatedItems.length} dari {filteredItems.length} baris
              </span>
            </div>
          }
        >
          {(expanded) => (
            <div className={cn('flex flex-col space-y-3', expanded && 'flex-1 h-full')}>
              {/* 4 Interactive Sub-Tabs */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 pb-2">
                <div className="flex items-center gap-1.5 p-1 bg-slate-100/90 border border-slate-200/70 rounded-xl shadow-2xs">
                  {/* Tab 1: Semua Data */}
                  <button
                    type="button"
                    onClick={() => setActiveTab('ALL')}
                    className={cn(
                      'flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all duration-200 cursor-pointer',
                      activeTab === 'ALL'
                        ? 'bg-white text-slate-900 shadow-xs ring-1 ring-slate-200/60 font-bold'
                        : 'text-slate-600 hover:text-slate-900'
                    )}
                  >
                    <span>Semua Data</span>
                    <span
                      className={cn(
                        'px-1.5 py-0.2 rounded-full text-[10px] font-mono',
                        activeTab === 'ALL'
                          ? 'bg-slate-900 text-white'
                          : 'bg-slate-200/70 text-slate-600'
                      )}
                    >
                      {categoryItems.length}
                    </span>
                  </button>

                  {/* Tab 2: Sesuai */}
                  <button
                    type="button"
                    onClick={() => setActiveTab('SESUAI')}
                    className={cn(
                      'flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all duration-200 cursor-pointer',
                      activeTab === 'SESUAI'
                        ? 'bg-white text-emerald-700 shadow-xs ring-1 ring-emerald-200/60 font-bold'
                        : 'text-slate-600 hover:text-emerald-700'
                    )}
                  >
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                    <span>Sesuai</span>
                    <span
                      className={cn(
                        'px-1.5 py-0.2 rounded-full text-[10px] font-mono font-bold',
                        activeTab === 'SESUAI'
                          ? 'bg-emerald-600 text-white'
                          : 'bg-emerald-100 text-emerald-800'
                      )}
                    >
                      {allSummary.matchingItems}
                    </span>
                  </button>

                  {/* Tab 3: Selisih Minus */}
                  <button
                    type="button"
                    onClick={() => setActiveTab('SELISIH_MINUS')}
                    className={cn(
                      'flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all duration-200 cursor-pointer',
                      activeTab === 'SELISIH_MINUS'
                        ? 'bg-white text-rose-700 shadow-xs ring-1 ring-rose-200/60 font-bold'
                        : 'text-slate-600 hover:text-rose-700'
                    )}
                  >
                    <MinusCircle className="h-3.5 w-3.5 text-rose-600" />
                    <span>Selisih Minus (-)</span>
                    <span
                      className={cn(
                        'px-1.5 py-0.2 rounded-full text-[10px] font-mono font-bold',
                        activeTab === 'SELISIH_MINUS'
                          ? 'bg-rose-600 text-white'
                          : 'bg-rose-100 text-rose-800'
                      )}
                    >
                      {allSummary.minusItems}
                    </span>
                  </button>

                  {/* Tab 4: Selisih Plus */}
                  <button
                    type="button"
                    onClick={() => setActiveTab('SELISIH_PLUS')}
                    className={cn(
                      'flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all duration-200 cursor-pointer',
                      activeTab === 'SELISIH_PLUS'
                        ? 'bg-white text-amber-800 shadow-xs ring-1 ring-amber-200/60 font-bold'
                        : 'text-slate-600 hover:text-amber-800'
                    )}
                  >
                    <PlusCircle className="h-3.5 w-3.5 text-amber-600" />
                    <span>Selisih Plus (+)</span>
                    <span
                      className={cn(
                        'px-1.5 py-0.2 rounded-full text-[10px] font-mono font-bold',
                        activeTab === 'SELISIH_PLUS'
                          ? 'bg-amber-600 text-white'
                          : 'bg-amber-100 text-amber-800'
                      )}
                    >
                      {allSummary.plusItems}
                    </span>
                  </button>
                </div>
              </div>

              {/* Table Container */}
              <div
                className={cn(
                  'rounded-2xl border border-slate-200/90 overflow-auto bg-white shadow-xs',
                  expanded ? 'flex-1 max-h-none' : 'max-h-[520px]'
                )}
              >
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-slate-50/95 backdrop-blur-xs sticky top-0 z-10 border-b border-slate-200 text-slate-600 font-semibold uppercase text-[10.5px] tracking-wider font-mono select-none">
                    <tr>
                      <th className="py-2.5 px-3 text-center w-12">No</th>
                      <th
                        className="py-2.5 px-3 cursor-pointer hover:bg-slate-100 transition-colors group"
                        onClick={() => handleSort('sloc')}
                      >
                        <div className="flex items-center gap-1">
                          <span>SLoc</span>
                          {renderSortIcon('sloc')}
                        </div>
                      </th>
                      <th
                        className="py-2.5 px-3 cursor-pointer hover:bg-slate-100 transition-colors group"
                        onClick={() => handleSort('material')}
                      >
                        <div className="flex items-center gap-1">
                          <span>Material</span>
                          {renderSortIcon('material')}
                        </div>
                      </th>
                      <th
                        className="py-2.5 px-3 cursor-pointer hover:bg-slate-100 transition-colors group"
                        onClick={() => handleSort('batch')}
                      >
                        <div className="flex items-center gap-1">
                          <span>Batch</span>
                          {renderSortIcon('batch')}
                        </div>
                      </th>
                      <th
                        className="py-2.5 px-3 text-right cursor-pointer hover:bg-slate-100 transition-colors group"
                        onClick={() => handleSort('sapInitialQty')}
                      >
                        <div className="flex items-center justify-end gap-1">
                          <span>SAP</span>
                          {renderSortIcon('sapInitialQty')}
                        </div>
                      </th>
                      <th
                        className="py-2.5 px-3 text-right cursor-pointer hover:bg-slate-100 transition-colors group"
                        onClick={() => handleSort('qtySTO')}
                      >
                        <div className="flex items-center justify-end gap-1">
                          <span>STO</span>
                          {renderSortIcon('qtySTO')}
                        </div>
                      </th>
                      <th
                        className="py-2.5 px-3 text-right cursor-pointer hover:bg-slate-100 transition-colors font-bold group"
                        onClick={() => handleSort('differencesFinalQty')}
                      >
                        <div className="flex items-center justify-end gap-1">
                          <span>Selisih Qty</span>
                          {renderSortIcon('differencesFinalQty')}
                        </div>
                      </th>
                      <th
                        className="py-2.5 px-3 text-right cursor-pointer hover:bg-slate-100 transition-colors group"
                        onClick={() => handleSort('tonDiffFinal')}
                      >
                        <div className="flex items-center justify-end gap-1">
                          <span>Selisih Ton</span>
                          {renderSortIcon('tonDiffFinal')}
                        </div>
                      </th>
                      <th className="py-2.5 px-3 text-center">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-mono">
                    {paginatedItems.length === 0 ? (
                      <tr>
                        <td colSpan={9} className="py-12 text-center text-slate-400 font-sans">
                          <ClipboardCheck className="h-9 w-9 mx-auto mb-2 text-slate-300 stroke-[1.5]" />
                          <p className="font-semibold text-slate-600">
                            {materialFilter === 'COIL_STRIP'
                              ? 'Tidak ada data STO Coil & Strip'
                              : materialFilter === 'PIPE'
                              ? 'Tidak ada data STO Pipa'
                              : 'Tidak ada data stock opname'}
                          </p>
                          <p className="text-xs text-slate-400 mt-0.5">
                            Coba sesuaikan kata kunci pencarian atau ubah filter kategori / gudang / tab status
                          </p>
                        </td>
                      </tr>
                    ) : (
                      paginatedItems.map((item, idx) => {
                        const isMinus = item.status === 'SELISIH_MINUS';
                        const isPlus = item.status === 'SELISIH_PLUS';
                        const isZero = item.status === 'SESUAI';

                        return (
                          <tr
                            key={item.id || `${item.labelId}-${idx}`}
                            className={cn(
                              'hover:bg-slate-50/80 transition-colors duration-150',
                              isMinus && 'bg-rose-50/25 hover:bg-rose-50/50',
                              isPlus && 'bg-amber-50/25 hover:bg-amber-50/50'
                            )}
                          >
                            <td className="py-2 px-3 text-center text-slate-400 text-[11px]">
                              {(currentPage - 1) * pageSize + idx + 1}
                            </td>
                            <td className="py-2 px-3 whitespace-nowrap font-bold text-slate-800 text-xs">
                              {item.sloc}
                            </td>
                            <td className="py-2 px-3 whitespace-nowrap font-bold text-slate-900 text-xs tracking-tight">
                              <div className="flex items-center gap-1.5">
                                <span>{item.material}</span>
                                <span
                                  className={cn(
                                    'px-1.5 py-0.2 rounded-full text-[9.5px] font-bold font-sans shrink-0 border',
                                    item.materialType === 'COIL'
                                      ? 'bg-amber-50 text-amber-800 border-amber-200/80'
                                      : item.materialType === 'STRIP'
                                      ? 'bg-sky-50 text-sky-800 border-sky-200/80'
                                      : 'bg-[#e7f0ee] text-[#006041] border-[#cde0d9]'
                                  )}
                                >
                                  {item.materialType === 'COIL'
                                    ? 'Coil'
                                    : item.materialType === 'STRIP'
                                    ? 'Strip'
                                    : 'Pipa'}
                                </span>
                              </div>
                            </td>
                            <td className="py-2 px-3 font-semibold text-slate-700 whitespace-nowrap text-[11px]">
                              {item.batch}
                            </td>
                            <td className="py-2 px-3 text-right text-slate-600 tabular-nums">
                              {formatQty(item.sapInitialQty)}
                            </td>
                            <td className="py-2 px-3 text-right text-slate-700 font-medium tabular-nums">
                              {formatQty(item.qtySTO)}
                            </td>
                            <td
                              className={cn(
                                'py-2 px-3 text-right font-bold whitespace-nowrap tabular-nums',
                                isMinus && 'text-rose-600 font-bold',
                                isPlus && 'text-amber-700 font-bold',
                                isZero && 'text-emerald-700'
                              )}
                            >
                              {item.differencesFinalQty > 0 ? `+${formatQty(item.differencesFinalQty)}` : formatQty(item.differencesFinalQty)}
                            </td>
                            <td
                              className={cn(
                                'py-2 px-3 text-right font-mono text-[11px] whitespace-nowrap tabular-nums',
                                isMinus && 'text-rose-600',
                                isPlus && 'text-amber-700',
                                isZero && 'text-emerald-600'
                              )}
                            >
                              {item.tonDiffFinal !== 0 ? (
                                <span>
                                  {item.tonDiffFinal > 0 ? '+' : ''}
                                  {formatTon(item.tonDiffFinal)} T
                                </span>
                              ) : (
                                <span className="text-slate-300">0.00 T</span>
                              )}
                            </td>
                            <td className="py-2 px-3 text-center whitespace-nowrap">
                              {isZero && (
                                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold font-sans bg-emerald-50 text-emerald-700 border border-emerald-200/90 shadow-2xs">
                                  <CheckCircle2 className="h-3 w-3 text-emerald-600" />
                                  Sesuai
                                </span>
                              )}
                              {isMinus && (
                                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold font-sans bg-rose-50 text-rose-700 border border-rose-200/90 shadow-2xs">
                                  <MinusCircle className="h-3 w-3 text-rose-600" />
                                  Selisih (-)
                                </span>
                              )}
                              {isPlus && (
                                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold font-sans bg-amber-50 text-amber-800 border border-amber-200/90 shadow-2xs">
                                  <PlusCircle className="h-3 w-3 text-amber-600" />
                                  Selisih (+)
                                </span>
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                  {/* Summary Row */}
                  {filteredItems.length > 0 && (
                    <tfoot className="bg-slate-100/95 backdrop-blur-xs font-bold border-t-2 border-slate-300 font-mono text-[11px] text-slate-900 sticky bottom-0 z-10 shadow-sm">
                      <tr>
                        <td colSpan={4} className="py-2.5 px-3 text-right uppercase tracking-wider font-sans">
                          Total Halaman Terfilter ({filteredItems.length} Item):
                        </td>
                        <td className="py-2.5 px-3 text-right text-slate-700 tabular-nums">
                          {formatQty(filteredTotals.sapQty)}
                        </td>
                        <td className="py-2.5 px-3 text-right text-slate-700 tabular-nums">
                          {formatQty(filteredTotals.actualQty)}
                        </td>
                        <td
                          className={cn(
                            'py-2.5 px-3 text-right font-bold tabular-nums',
                            filteredTotals.varianceQty < 0 ? 'text-rose-600' : filteredTotals.varianceQty > 0 ? 'text-amber-700' : 'text-emerald-700'
                          )}
                        >
                          {filteredTotals.varianceQty > 0 ? '+' : ''}
                          {formatQty(filteredTotals.varianceQty)}
                        </td>
                        <td
                          className={cn(
                            'py-2.5 px-3 text-right font-bold tabular-nums',
                            filteredTotals.varianceTon < 0 ? 'text-rose-600' : filteredTotals.varianceTon > 0 ? 'text-amber-700' : 'text-emerald-700'
                          )}
                        >
                          {filteredTotals.varianceTon > 0 ? '+' : ''}
                          {formatTon(filteredTotals.varianceTon)} T
                        </td>
                        <td className="py-2.5 px-3 text-center text-[10px] text-slate-500 font-sans">
                          {filteredTotals.accuracy.toFixed(1)}% Akurat
                        </td>
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>

              {/* Pagination Controls */}
              {totalPages > 1 && (
                <div className="flex items-center justify-between px-2 pt-1 border-t border-slate-100 text-xs font-mono">
                  <div className="text-slate-500">
                    Halaman {currentPage} dari {totalPages}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={currentPage === 1}
                      onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                      className="px-3 py-1.5 rounded-xl border border-slate-200/90 bg-white text-slate-700 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-slate-50 cursor-pointer font-sans text-xs shadow-2xs hover:shadow-xs active:scale-95 transition-all"
                    >
                      Sebelumnya
                    </button>
                    <div className="flex items-center gap-1 px-1">
                      {Array.from({ length: Math.min(5, totalPages) }, (_, i) => {
                        let pageNum = i + 1;
                        if (totalPages > 5 && currentPage > 3) {
                          pageNum = currentPage - 3 + i;
                          if (pageNum > totalPages) pageNum = totalPages - (4 - i);
                        }
                        return (
                          <button
                            key={pageNum}
                            type="button"
                            onClick={() => setCurrentPage(pageNum)}
                            className={cn(
                              'w-7 h-7 rounded-xl text-xs flex items-center justify-center cursor-pointer transition-all duration-150',
                              currentPage === pageNum
                                ? 'bg-emerald-600 text-white font-bold shadow-xs shadow-emerald-600/30'
                                : 'bg-white border border-slate-200/90 text-slate-600 hover:bg-slate-50 shadow-2xs'
                            )}
                          >
                            {pageNum}
                          </button>
                        );
                      })}
                    </div>
                    <button
                      type="button"
                      disabled={currentPage === totalPages}
                      onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                      className="px-3 py-1.5 rounded-xl border border-slate-200/90 bg-white text-slate-700 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-slate-50 cursor-pointer font-sans text-xs shadow-2xs hover:shadow-xs active:scale-95 transition-all"
                    >
                      Selanjutnya
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </CustomizableCard>
      </div>
    </div>
  );
};

export default StockOpnameView;
