import { Chart as ChartJS, type Chart, type Plugin, type ScriptableContext } from 'chart.js';
import type { UITheme } from '@/components/UIThemeContext';

let activeChartTheme: UITheme = 'fore';
let isPluginRegistered = false;

interface DatasetSnapshot {
  backgroundColor: unknown;
  hoverBackgroundColor: unknown;
  borderColor: unknown;
  borderWidth: unknown;
  borderRadius: unknown;
  borderSkipped: unknown;
  hoverOffset: unknown;
  tension: unknown;
  pointBackgroundColor: unknown;
  pointBorderColor: unknown;
  pointBorderWidth: unknown;
  pointRadius: unknown;
}

interface OptionsSnapshot {
  tooltip: Record<string, unknown> | null;
  legendLabelsColor: unknown;
  legendUsePointStyle: unknown;
  legendPointStyle: unknown;
  scales: Record<
    string,
    {
      gridColor: unknown;
      ticksColor: unknown;
      borderDisplay: unknown;
    }
  >;
}

const datasetSnapshots = new WeakMap<object, DatasetSnapshot>();
const optionsSnapshots = new WeakMap<object, OptionsSnapshot>();

/** Parse common hex or rgb/rgba string into { r, g, b, a } */
function parseColor(color: string): { r: number; g: number; b: number; a: number } | null {
  const s = color.trim().toLowerCase();
  if (s.startsWith('#')) {
    const hex = s.slice(1);
    if (hex.length === 3) {
      return {
        r: parseInt(hex[0] + hex[0], 16),
        g: parseInt(hex[1] + hex[1], 16),
        b: parseInt(hex[2] + hex[2], 16),
        a: 1,
      };
    }
    if (hex.length === 6) {
      return {
        r: parseInt(hex.slice(0, 2), 16),
        g: parseInt(hex.slice(2, 4), 16),
        b: parseInt(hex.slice(4, 6), 16),
        a: 1,
      };
    }
    if (hex.length === 8) {
      return {
        r: parseInt(hex.slice(0, 2), 16),
        g: parseInt(hex.slice(2, 4), 16),
        b: parseInt(hex.slice(4, 6), 16),
        a: parseInt(hex.slice(6, 8), 16) / 255,
      };
    }
    return null;
  }

  const m = s.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/);
  if (!m) return null;
  return {
    r: Math.round(Number(m[1])),
    g: Math.round(Number(m[2])),
    b: Math.round(Number(m[3])),
    a: m[4] !== undefined ? Number(m[4]) : 1,
  };
}

function rgbToHex(r: number, g: number, b: number): string {
  return (
    '#' +
    [r, g, b]
      .map((n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0'))
      .join('')
  );
}

function withAlpha(hex: string, alpha: number): string {
  const parsed = parseColor(hex);
  if (!parsed) return hex;
  const clamped = Math.max(0, Math.min(1, Number(alpha.toFixed(3))));
  return `rgba(${parsed.r}, ${parsed.g}, ${parsed.b}, ${clamped})`;
}

/**
 * Determine whether a chart already uses a distinct blue/indigo/dark-emerald primary series
 * alongside emerald-500 (#10b981), so #10b981 maps to VeloHub Electric Lime (#8ad81f)
 * instead of colliding with VeloHub Periwinkle Violet (#6c63ff).
 */
function chartHasCompanionPrimary(datasets: Array<Record<string, unknown>>): boolean {
  const companionHexes = new Set([
    '#006041',
    '#047857',
    '#059669',
    '#1a4034',
    '#3b82f6',
    '#2563eb',
    '#4f46e5',
    '#6366f1',
    '#6c63ff',
  ]);

  const checkVal = (val: unknown): boolean => {
    if (typeof val === 'string') {
      const parsed = parseColor(val);
      if (!parsed) return false;
      const hex = rgbToHex(parsed.r, parsed.g, parsed.b);
      return companionHexes.has(hex);
    }
    if (Array.isArray(val)) return val.some(checkVal);
    return false;
  };

  let hasEmerald500 = false;
  let hasCompanion = false;

  for (const ds of datasets) {
    const snap = datasetSnapshots.get(ds);
    const bg = snap ? snap.backgroundColor : ds.backgroundColor;
    const border = snap ? snap.borderColor : ds.borderColor;
    if (checkVal(bg) || checkVal(border)) hasCompanion = true;

    const isEm500 = (val: unknown): boolean => {
      if (typeof val === 'string') {
        const parsed = parseColor(val);
        if (!parsed) return false;
        const hex = rgbToHex(parsed.r, parsed.g, parsed.b);
        return hex === '#10b981' || hex === '#22c55e' || hex === '#16a34a';
      }
      if (Array.isArray(val)) return val.some(isEm500);
      return false;
    };
    if (isEm500(bg) || isEm500(border)) hasEmerald500 = true;
  }

  return hasEmerald500 && hasCompanion;
}

/**
 * Map a UI 1 (Fore Emerald) color string into the VeloHub Spatial UI 2 palette.
 * Preserves original alpha channel if rgba.
 */
export function mapColorToVeloHub(color: string, emerald500AsLime: boolean): string {
  const parsed = parseColor(color);
  if (!parsed) return color;

  const hex = rgbToHex(parsed.r, parsed.g, parsed.b);
  let targetHex: string | null = null;

  switch (hex) {
    // Fore Emerald / Deep Green -> VeloHub Electric Periwinkle Violet
    case '#006041':
    case '#047857':
    case '#059669':
    case '#004c33':
    case '#1a4034':
    case '#1e4a3c':
    case '#0a6e4c':
    case '#1b7f5d':
      targetHex = '#6c63ff';
      break;

    // Emerald 500 / Bright Green -> Electric Lime when paired with another primary, else Periwinkle Violet
    case '#10b981':
    case '#22c55e':
    case '#16a34a':
    case '#34d399':
      targetHex = emerald500AsLime ? '#8ad81f' : '#6c63ff';
      break;

    // Fore Seed Olive (e.g., STO Accuracy line) -> VeloHub Electric Lime
    case '#8d9b37':
    case '#97a259':
    case '#d0d784':
      targetHex = '#8ad81f';
      break;

    // Primary Blue / Indigo -> VeloHub Periwinkle Violet
    case '#3b82f6':
    case '#2563eb':
    case '#4f46e5':
    case '#6366f1':
    case '#1d4ed8':
      targetHex = '#6c63ff';
      break;

    // Sky / Secondary Cyan -> Crisp Spatial Cyan
    case '#0284c7':
    case '#0369a1':
    case '#0ea5e9':
    case '#38bdf8':
      targetHex = '#38bdf8';
      break;

    // Amber -> VeloHub Warm Amber-Orange
    case '#d97706':
    case '#f59e0b':
    case '#b45309':
      targetHex = '#ff8a2b';
      break;

    // Bright Yellow (e.g., Grade E distinct from Orange Bahan Repair)
    case '#eab308':
    case '#facc15':
      targetHex = '#f5b800';
      break;

    // Orange -> VeloHub Signal Orange
    case '#ea580c':
    case '#f97316':
    case '#c2410c':
      targetHex = '#ff6b2c';
      break;

    // Red / Rose -> VeloHub Coral Rose
    case '#dc2626':
    case '#ef4444':
    case '#e11d48':
    case '#f43f5e':
    case '#b91c1c':
    case '#be123c':
      targetHex = '#f43f5e';
      break;

    // Warm Linen / Muted Capacity Grays -> Cool Spatial Silver-Frost
    case '#e6e2db':
    case '#d5cfc5':
    case '#d3cec4':
    case '#bfb9ac':
    case '#e2e8f0':
    case '#cbd5e1':
      targetHex = '#d8e0f0';
      break;

    case '#64748b':
    case '#475569':
      targetHex = '#94a3b8';
      break;

    default:
      return color;
  }

  if (parsed.a < 0.999) {
    return withAlpha(targetHex, parsed.a);
  }
  return targetHex;
}

function mapColorValue(val: unknown, emerald500AsLime: boolean): unknown {
  if (typeof val === 'string') return mapColorToVeloHub(val, emerald500AsLime);
  if (Array.isArray(val)) return val.map((item) => (typeof item === 'string' ? mapColorToVeloHub(item, emerald500AsLime) : item));
  return val;
}

function darkenHex(hexColor: string): string {
  const parsed = parseColor(hexColor);
  if (!parsed) return hexColor;
  const r = Math.round(parsed.r * 0.86);
  const g = Math.round(parsed.g * 0.86);
  const b = Math.round(parsed.b * 0.86);
  return parsed.a < 0.999 ? `rgba(${r}, ${g}, ${b}, ${parsed.a})` : rgbToHex(r, g, b);
}

function isMutedCapacityColor(color: string): boolean {
  const parsed = parseColor(color);
  if (!parsed) return false;
  const hex = rgbToHex(parsed.r, parsed.g, parsed.b);
  return hex === '#d8e0f0' || hex === '#e2e8f0' || hex === '#cbd5e1' || hex === '#dce2f0';
}

function buildVeloHubGradient(
  chart: Chart,
  baseColor: string,
  horizontal: boolean,
  stacked: boolean
): string | CanvasGradient {
  const { ctx, chartArea } = chart;
  if (!ctx || !chartArea || chartArea.bottom <= chartArea.top || chartArea.right <= chartArea.left) {
    return baseColor;
  }

  const parsed = parseColor(baseColor);
  if (!parsed) return baseColor;
  const solidHex = rgbToHex(parsed.r, parsed.g, parsed.b);

  const grad = horizontal
    ? ctx.createLinearGradient(chartArea.left, 0, chartArea.right, 0)
    : ctx.createLinearGradient(0, chartArea.top, 0, chartArea.bottom);

  if (isMutedCapacityColor(solidHex)) {
    if (horizontal) {
      grad.addColorStop(0, withAlpha('#dce2f0', 0.55));
      grad.addColorStop(1, withAlpha('#cdd6ea', 0.88));
    } else {
      grad.addColorStop(0, withAlpha('#cfd7ea', 0.82));
      grad.addColorStop(1, withAlpha('#e9eef8', 0.55));
    }
    return grad;
  }

  if (horizontal) {
    grad.addColorStop(0, withAlpha(solidHex, stacked ? 0.78 : 0.42));
    grad.addColorStop(1, withAlpha(solidHex, 0.96));
    return grad;
  }

  // Vertical bars: luminous VeloHub frosted glass gradient (vivid top -> airy pastel bottom)
  if (stacked) {
    grad.addColorStop(0, withAlpha(solidHex, 0.96));
    grad.addColorStop(1, withAlpha(solidHex, 0.78));
  } else {
    grad.addColorStop(0, withAlpha(solidHex, 0.94));
    grad.addColorStop(0.62, withAlpha(solidHex, 0.62));
    grad.addColorStop(1, withAlpha(solidHex, 0.34));
  }
  return grad;
}

function getEffectiveChartType(chart: Chart, ds: Record<string, unknown>): string {
  const dsType = typeof ds.type === 'string' ? ds.type : null;
  if (dsType) return dsType;
  const cfg = chart.config as { type?: string };
  return cfg?.type || 'bar';
}

function isChartStacked(chart: Chart): boolean {
  const scales = (chart.options?.scales || {}) as Record<string, { stacked?: boolean }>;
  return Object.values(scales).some((s) => Boolean(s?.stacked));
}

function captureDatasetSnapshot(ds: Record<string, unknown>): DatasetSnapshot {
  const existing = datasetSnapshots.get(ds);
  if (existing) return existing;
  const snap: DatasetSnapshot = {
    backgroundColor: Array.isArray(ds.backgroundColor) ? [...ds.backgroundColor] : ds.backgroundColor,
    hoverBackgroundColor: Array.isArray(ds.hoverBackgroundColor)
      ? [...ds.hoverBackgroundColor]
      : ds.hoverBackgroundColor,
    borderColor: Array.isArray(ds.borderColor) ? [...ds.borderColor] : ds.borderColor,
    borderWidth: ds.borderWidth,
    borderRadius: ds.borderRadius,
    borderSkipped: ds.borderSkipped,
    hoverOffset: ds.hoverOffset,
    tension: ds.tension,
    pointBackgroundColor: ds.pointBackgroundColor,
    pointBorderColor: ds.pointBorderColor,
    pointBorderWidth: ds.pointBorderWidth,
    pointRadius: ds.pointRadius,
  };
  datasetSnapshots.set(ds, snap);
  return snap;
}

function captureOptionsSnapshot(chart: Chart): OptionsSnapshot {
  const opts = (chart.options || {}) as Record<string, unknown>;
  const existing = optionsSnapshots.get(opts);
  if (existing) return existing;

  const plugins = (opts.plugins || {}) as Record<string, Record<string, unknown>>;
  const tooltip = plugins.tooltip ? { ...plugins.tooltip } : null;
  const legendLabels = (plugins.legend?.labels || {}) as Record<string, unknown>;
  const scalesObj = (opts.scales || {}) as Record<string, Record<string, unknown>>;

  const scales: OptionsSnapshot['scales'] = {};
  for (const [key, scale] of Object.entries(scalesObj)) {
    if (!scale) continue;
    const grid = (scale.grid || {}) as Record<string, unknown>;
    const ticks = (scale.ticks || {}) as Record<string, unknown>;
    const border = (scale.border || {}) as Record<string, unknown>;
    scales[key] = {
      gridColor: grid.color,
      ticksColor: ticks.color,
      borderDisplay: border.display,
    };
  }

  const snap: OptionsSnapshot = {
    tooltip,
    legendLabelsColor: legendLabels.color,
    legendUsePointStyle: legendLabels.usePointStyle,
    legendPointStyle: legendLabels.pointStyle,
    scales,
  };
  optionsSnapshots.set(opts, snap);
  return snap;
}

function restoreChartToFore(chart: Chart) {
  const datasets = (chart.data?.datasets || []) as unknown as Array<Record<string, unknown>>;
  for (const ds of datasets) {
    const snap = datasetSnapshots.get(ds);
    if (!snap) continue;
    ds.backgroundColor = Array.isArray(snap.backgroundColor) ? [...snap.backgroundColor] : snap.backgroundColor;
    ds.hoverBackgroundColor = Array.isArray(snap.hoverBackgroundColor)
      ? [...snap.hoverBackgroundColor]
      : snap.hoverBackgroundColor;
    ds.borderColor = Array.isArray(snap.borderColor) ? [...snap.borderColor] : snap.borderColor;
    ds.borderWidth = snap.borderWidth;
    ds.borderRadius = snap.borderRadius;
    ds.borderSkipped = snap.borderSkipped;
    ds.hoverOffset = snap.hoverOffset;
    ds.tension = snap.tension;
    ds.pointBackgroundColor = snap.pointBackgroundColor;
    ds.pointBorderColor = snap.pointBorderColor;
    ds.pointBorderWidth = snap.pointBorderWidth;
    ds.pointRadius = snap.pointRadius;
  }

  const opts = (chart.options || {}) as Record<string, unknown>;
  const optSnap = optionsSnapshots.get(opts);
  if (!optSnap) return;

  const plugins = (opts.plugins || {}) as Record<string, Record<string, unknown>>;
  if (optSnap.tooltip && plugins.tooltip) {
    Object.assign(plugins.tooltip, optSnap.tooltip);
  }
  if (plugins.legend?.labels) {
    const labels = plugins.legend.labels as Record<string, unknown>;
    labels.color = optSnap.legendLabelsColor;
    labels.usePointStyle = optSnap.legendUsePointStyle;
    labels.pointStyle = optSnap.legendPointStyle;
  }

  const scalesObj = (opts.scales || {}) as Record<string, Record<string, unknown>>;
  for (const [key, saved] of Object.entries(optSnap.scales)) {
    const scale = scalesObj[key];
    if (!scale) continue;
    if (scale.grid) (scale.grid as Record<string, unknown>).color = saved.gridColor;
    if (scale.ticks) (scale.ticks as Record<string, unknown>).color = saved.ticksColor;
    if (scale.border) (scale.border as Record<string, unknown>).display = saved.borderDisplay;
  }
}

function applyVeloHubStyling(chart: Chart) {
  const datasets = (chart.data?.datasets || []) as unknown as Array<Record<string, unknown>>;
  const opts = (chart.options || {}) as Record<string, unknown>;
  const horizontal = opts.indexAxis === 'y';
  const stacked = isChartStacked(chart);

  // Snapshot pristine UI 1 values first
  for (const ds of datasets) {
    captureDatasetSnapshot(ds);
  }
  captureOptionsSnapshot(chart);

  const emerald500AsLime = chartHasCompanionPrimary(datasets);

  for (const ds of datasets) {
    const snap = datasetSnapshots.get(ds);
    if (!snap) continue;
    const type = getEffectiveChartType(chart, ds);

    const mappedBg = mapColorValue(snap.backgroundColor, emerald500AsLime);
    const mappedBorder = mapColorValue(snap.borderColor, emerald500AsLime);
    const mappedHover = mapColorValue(snap.hoverBackgroundColor, emerald500AsLime);

    if (type === 'bar') {
      // Luminous VeloHub frosted glass gradient via scriptable callback
      // (returns solid hex for legend/tooltip swatches before chartArea exists, and CanvasGradient on draw)
      if (typeof mappedBg === 'string') {
        const solidColor = mappedBg;
        ds.backgroundColor = (ctx: ScriptableContext<'bar'>) => {
          if (ctx.type !== 'data' || ctx.dataIndex === undefined) return solidColor;
          return buildVeloHubGradient(ctx.chart, solidColor, horizontal, stacked);
        };
        ds.hoverBackgroundColor = typeof mappedHover === 'string' ? mappedHover : darkenHex(solidColor);
        if (!isMutedCapacityColor(solidColor)) {
          ds.borderColor = solidColor;
          ds.borderWidth = horizontal
            ? { right: 2, top: 0, bottom: 0, left: 0 }
            : stacked
            ? 0
            : { top: 2.5, left: 0, right: 0, bottom: 0 };
        } else {
          ds.borderColor = 'rgba(184, 194, 218, 0.7)';
          ds.borderWidth = horizontal ? { right: 1.5, top: 0, bottom: 0, left: 0 } : { top: 1.5, left: 0, right: 0, bottom: 0 };
        }
      } else if (Array.isArray(mappedBg)) {
        const mappedList = mappedBg.map((c) => (typeof c === 'string' ? c : '#6c63ff'));
        ds.backgroundColor = (ctx: ScriptableContext<'bar'>) => {
          const idx = typeof ctx.dataIndex === 'number' ? ctx.dataIndex : 0;
          const base = mappedList[idx] ?? mappedList[0] ?? '#6c63ff';
          if (ctx.type !== 'data' || ctx.dataIndex === undefined) return base;
          return buildVeloHubGradient(ctx.chart, base, horizontal, stacked);
        };
        ds.hoverBackgroundColor = Array.isArray(mappedHover)
          ? mappedHover
          : mappedList.map((c) => darkenHex(c));
        ds.borderColor = mappedList;
        ds.borderWidth = horizontal
          ? { right: 2, top: 0, bottom: 0, left: 0 }
          : stacked
          ? 0
          : { top: 2.5, left: 0, right: 0, bottom: 0 };
      }

      ds.borderRadius = stacked ? 6 : 10;
      ds.borderSkipped = false;
    } else if (type === 'doughnut' || type === 'pie') {
      if (mappedBg !== undefined) ds.backgroundColor = mappedBg;
      if (mappedHover !== undefined) ds.hoverBackgroundColor = mappedHover;
      ds.borderColor = 'rgba(255, 255, 255, 0.96)';
      ds.borderWidth = 3;
      ds.borderRadius = 8;
      ds.hoverOffset = 7;
    } else if (type === 'line') {
      const lineStroke = typeof mappedBorder === 'string' ? mappedBorder : typeof mappedBg === 'string' ? mappedBg : '#6c63ff';
      ds.borderColor = lineStroke;
      ds.tension = 0.38;
      ds.pointBackgroundColor = '#ffffff';
      ds.pointBorderColor = lineStroke;
      ds.pointBorderWidth = 2.5;
      if (ds.fill) {
        ds.backgroundColor = (ctx: ScriptableContext<'line'>) => {
          const { ctx: canvasCtx, chartArea } = ctx.chart;
          if (!canvasCtx || !chartArea || chartArea.bottom <= chartArea.top) {
            return withAlpha(lineStroke, 0.16);
          }
          const grad = canvasCtx.createLinearGradient(0, chartArea.top, 0, chartArea.bottom);
          grad.addColorStop(0, withAlpha(lineStroke, 0.26));
          grad.addColorStop(1, withAlpha(lineStroke, 0.02));
          return grad;
        };
      } else if (mappedBg !== undefined) {
        ds.backgroundColor = withAlpha(lineStroke, 0.12);
      }
    } else {
      if (mappedBg !== undefined) ds.backgroundColor = mappedBg;
      if (mappedHover !== undefined) ds.hoverBackgroundColor = mappedHover;
      if (mappedBorder !== undefined) ds.borderColor = mappedBorder;
    }
  }

  // Upgrade Tooltip to VeloHub Frosted Spatial Glass Popover
  if (!opts.plugins) opts.plugins = {};
  const plugins = opts.plugins as Record<string, Record<string, unknown>>;
  if (!plugins.tooltip) plugins.tooltip = {};
  Object.assign(plugins.tooltip, {
    backgroundColor: 'rgba(255, 255, 255, 0.96)',
    titleColor: '#121726',
    bodyColor: '#49536d',
    borderColor: 'rgba(108, 99, 255, 0.28)',
    borderWidth: 1.5,
    cornerRadius: 14,
    padding: { top: 10, bottom: 10, left: 14, right: 14 },
    boxPadding: 5,
    usePointStyle: true,
    titleFont: {
      family: '"Plus Jakarta Sans", ui-sans-serif, system-ui, sans-serif',
      size: 12,
      weight: 'bold',
    },
    bodyFont: {
      family: '"Plus Jakarta Sans", ui-sans-serif, system-ui, sans-serif',
      size: 11,
    },
  });

  // Upgrade Legend to clean VeloHub pill style
  if (plugins.legend && plugins.legend.display !== false) {
    if (!plugins.legend.labels) plugins.legend.labels = {};
    const labels = plugins.legend.labels as Record<string, unknown>;
    labels.color = '#49536d';
    labels.usePointStyle = true;
    labels.pointStyle = 'rectRounded';
  }

  // Upgrade Scales / Gridlines to cool airy silver-frost
  const scalesObj = (opts.scales || {}) as Record<string, Record<string, unknown>>;
  for (const scale of Object.values(scalesObj)) {
    if (!scale) continue;
    if (scale.grid && (scale.grid as Record<string, unknown>).display !== false) {
      (scale.grid as Record<string, unknown>).color = 'rgba(198, 207, 228, 0.44)';
    }
    if (scale.ticks) {
      (scale.ticks as Record<string, unknown>).color = '#646f8a';
    }
    if (scale.border) {
      (scale.border as Record<string, unknown>).display = false;
    }
  }
}

function resolveLiveTheme(): UITheme {
  if (typeof document !== 'undefined') {
    const domTheme = document.documentElement.getAttribute('data-ui-theme');
    if (domTheme === 'velohub') return 'velohub';
    if (domTheme === 'fore') return 'fore';
  }
  return activeChartTheme;
}

const veloHubThemePlugin: Plugin = {
  id: 'velohubSpatialTheme',
  beforeUpdate(chart: Chart) {
    if (resolveLiveTheme() === 'velohub') {
      applyVeloHubStyling(chart);
    } else {
      restoreChartToFore(chart);
    }
  },
};

export function registerVeloHubChartPlugin() {
  if (typeof window === 'undefined' || isPluginRegistered) return;
  ChartJS.register(veloHubThemePlugin);
  isPluginRegistered = true;
}

export function syncAllChartsToTheme(theme: UITheme) {
  activeChartTheme = theme;
  registerVeloHubChartPlugin();

  if (typeof window === 'undefined') return;
  const instances = Object.values(ChartJS.instances || {});
  for (const chart of instances) {
    if (!chart || (chart as unknown as { _destroyed?: boolean })._destroyed) continue;
    try {
      chart.update('none');
    } catch {
      // Ignore charts currently unmounting
    }
  }
}
