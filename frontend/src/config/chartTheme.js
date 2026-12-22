/**
 * E Store Central Chart Theme & Recharts Defaults
 * Synchronized with dark & light design tokens in design-system.css
 */

export const CHART_THEME = {
  primary: "var(--chart-1)",
  primarySoft: "var(--chart-soft)",
  success: "var(--chart-3)",
  warning: "var(--chart-4)",
  danger: "#f43f5e",
  info: "#0ea5e9",
  ai: "#a855f7",
  teal: "#14b8a6",
  slate: "#64748b",

  // Fixed order, defined for light and dark in styles/estore.css
  palette: [
    "var(--chart-1)",
    "var(--chart-2)",
    "var(--chart-3)",
    "var(--chart-4)",
    "var(--chart-5)",
    "#64748b",
  ],

  // Semantic CSS-variable-backed tokens (auto-adapt dark & light)
  grid: "var(--border-default)",
  axisText: "var(--text-muted)",
  surface: "var(--surface-card)",
  textPrimary: "var(--text-primary)",
  textSecondary: "var(--text-secondary)",

  // Legacy aliases kept for backwards compatibility
  gridDark: "rgba(255, 255, 255, 0.08)",
  gridLight: "#e2e8f0",
  textDark: "#94a3b8",
  textLight: "#64748b",
  tooltipDark: {
    backgroundColor: "rgba(17, 21, 32, 0.96)",
    borderColor: "rgba(255, 255, 255, 0.1)",
    color: "#f8fafc",
    borderRadius: "12px",
    boxShadow: "0 12px 32px rgba(0, 0, 0, 0.42)",
  },
  tooltipLight: {
    backgroundColor: "rgba(255, 255, 255, 0.98)",
    borderColor: "#e2e8f0",
    color: "#0f172a",
    borderRadius: "12px",
    boxShadow: "0 12px 32px rgba(15, 23, 42, 0.12)",
  },
};

export const CHART_GRID_PROPS = {
  vertical: false,
  stroke: "var(--border-default)",
  strokeOpacity: 0.6,
  strokeDasharray: "3 4",
};

export const CHART_VERTICAL_GRID_PROPS = {
  horizontal: false,
  stroke: "var(--border-default)",
  strokeOpacity: 0.6,
  strokeDasharray: "3 4",
};

export const CHART_AXIS_TICK = {
  fill: "var(--text-muted)",
  fontSize: 12,
};

export const CHART_XAXIS_PROPS = {
  tick: CHART_AXIS_TICK,
  tickLine: false,
  axisLine: false,
  dy: 6,
};

export const CHART_YAXIS_PROPS = {
  tick: CHART_AXIS_TICK,
  tickLine: false,
  axisLine: false,
  width: 56,
};

export const CHART_CURSOR_LINE = {
  stroke: "var(--border-strong)",
  strokeWidth: 1,
  strokeDasharray: "3 4",
};

export const CHART_CURSOR_BAR = {
  fill: "var(--brand-subtle)",
  fillOpacity: 0.45,
};

const COMPACT_FMT = new Intl.NumberFormat("en-LK", {
  notation: "compact",
  maximumFractionDigits: 1,
});

const NUMBER_FMT = new Intl.NumberFormat("en-LK", {
  maximumFractionDigits: 2,
});

const PERCENT_FMT = new Intl.NumberFormat("en-LK", {
  style: "percent",
  maximumFractionDigits: 1,
});

export function formatCompact(value) {
  const n = Number(value || 0);
  if (!Number.isFinite(n)) return "0";
  return COMPACT_FMT.format(n);
}

export function formatLkr(value, { decimals = 0 } = {}) {
  const n = Number(value || 0);
  if (!Number.isFinite(n)) return "LKR 0";
  if (decimals === 0) {
    return `LKR ${Math.round(n).toLocaleString("en-LK")}`;
  }
  return `LKR ${n.toLocaleString("en-LK", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}`;
}

export function formatLkrCompact(value) {
  const n = Number(value || 0);
  if (!Number.isFinite(n)) return "LKR 0";
  if (Math.abs(n) < 1000) return `LKR ${Math.round(n)}`;
  return `LKR ${COMPACT_FMT.format(n)}`;
}

export function formatNumber(value) {
  const n = Number(value || 0);
  if (!Number.isFinite(n)) return "0";
  return NUMBER_FMT.format(n);
}

export function formatPercent(ratio) {
  const n = Number(ratio || 0);
  if (!Number.isFinite(n)) return "0%";
  return PERCENT_FMT.format(n);
}
