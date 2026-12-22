import { memo, useId } from "react";
import { Link } from "react-router-dom";
import { BarChart3 } from "lucide-react";
import { Area, AreaChart, ResponsiveContainer } from "recharts";
import { CHART_THEME, formatLkr, formatNumber, formatPercent } from "../../config/chartTheme";

function cx(...parts) {
  return parts.filter(Boolean).join(" ");
}

/**
 * Custom Recharts tooltip with crisp glass surface, colored series dots,
 * tabular-nums alignment, and full dark/light mode support.
 */
export const ChartTooltip = memo(function ChartTooltip({
  active,
  payload,
  label,
  valueFormatter,
  labelFormatter,
  showTotal = false,
  totalLabel = "Total",
}) {
  if (!active || !Array.isArray(payload) || payload.length === 0) return null;

  const entries = payload.filter((item) => item && item.value !== undefined && item.value !== null);
  if (entries.length === 0) return null;

  const formattedLabel = labelFormatter ? labelFormatter(label, entries) : label;
  const formatVal = (val, name, item) => {
    if (typeof valueFormatter === "function") {
      return valueFormatter(val, name, item);
    }
    return formatNumber(val);
  };

  const total = showTotal
    ? entries.reduce((sum, item) => sum + Number(item.value || 0), 0)
    : null;

  return (
    <div className="chart-tooltip min-w-[168px] max-w-[260px] rounded-xl border border-slate-200/90 bg-white/95 px-3 py-2.5 text-xs shadow-xl backdrop-blur-md dark:border-white/[0.1] dark:bg-[#111520]/95">
      {formattedLabel !== undefined && formattedLabel !== null && formattedLabel !== "" && (
        <p className="mb-1.5 border-b border-slate-200/80 pb-1.5 font-semibold text-slate-900 dark:border-white/[0.08] dark:text-slate-100">
          {formattedLabel}
        </p>
      )}
      <div className="space-y-1.5">
        {entries.map((entry, idx) => {
          const swatch = entry.color || entry.stroke || entry.fill || CHART_THEME.palette[idx % CHART_THEME.palette.length];
          const seriesName = entry.name ?? entry.dataKey ?? `Series ${idx + 1}`;
          return (
            <div key={`${seriesName}-${idx}`} className="flex items-center justify-between gap-4">
              <span className="flex min-w-0 items-center gap-2 text-slate-600 dark:text-slate-300">
                <span
                  className="h-2 w-2 shrink-0 rounded-full"
                  style={{ backgroundColor: swatch }}
                  aria-hidden="true"
                />
                <span className="truncate">{seriesName}</span>
              </span>
              <span className="shrink-0 font-semibold tabular-nums text-slate-900 dark:text-white">
                {formatVal(entry.value, seriesName, entry)}
              </span>
            </div>
          );
        })}
      </div>
      {showTotal && entries.length > 1 && (
        <div className="mt-2 flex items-center justify-between gap-4 border-t border-slate-200/80 pt-1.5 font-semibold text-slate-900 dark:border-white/[0.08] dark:text-white">
          <span className="text-slate-500 dark:text-slate-400">{totalLabel}</span>
          <span className="tabular-nums">{formatVal(total, totalLabel)}</span>
        </div>
      )}
    </div>
  );
});

/**
 * Convenience Recharts tooltip renderer for LKR currency series.
 */
export function LkrChartTooltip(props) {
  return <ChartTooltip {...props} valueFormatter={(v) => formatLkr(v)} />;
}

/**
 * Reusable SVG linear gradient <defs> for area charts.
 */
export function ChartGradientDefs({ gradients = [] }) {
  return (
    <defs>
      {gradients.map(({ id, color, topOpacity = 0.24, bottomOpacity = 0.01 }) => (
        <linearGradient key={id} id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity={topOpacity} />
          <stop offset="100%" stopColor={color} stopOpacity={bottomOpacity} />
        </linearGradient>
      ))}
    </defs>
  );
}

/**
 * Clean inline legend for ChartCard headers or footers.
 */
export function ChartLegend({ items = [], className = "" }) {
  if (!items.length) return null;
  return (
    <div className={cx("flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-slate-600 dark:text-slate-300", className)}>
      {items.map((item) => (
        <span key={item.label} className="inline-flex items-center gap-1.5">
          {item.dashed ? (
            <span
              className="inline-block h-0 w-3.5 border-t-2 border-dashed"
              style={{ borderColor: item.color }}
              aria-hidden="true"
            />
          ) : (
            <span
              className="h-2 w-2 shrink-0 rounded-full"
              style={{ backgroundColor: item.color }}
              aria-hidden="true"
            />
          )}
          <span>{item.label}</span>
          {item.value !== undefined && item.value !== null && (
            <strong className="font-semibold tabular-nums text-slate-900 dark:text-white">
              {item.value}
            </strong>
          )}
        </span>
      ))}
    </div>
  );
}

/**
 * Clean empty state for chart containers (no blank axis grids or empty rings).
 */
export function ChartEmptyState({
  title = "No data for this period",
  text = "Activity will appear here once records are recorded.",
  action = null,
  icon = null,
  compact = false,
  className = "",
}) {
  return (
    <div
      className={cx(
        "flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 bg-slate-50/70 px-5 text-center dark:border-white/[0.08] dark:bg-white/[0.02]",
        compact ? "min-h-[140px] py-5" : "min-h-[200px] py-8",
        className,
      )}
    >
      <div className="mb-2.5 grid h-10 w-10 place-items-center rounded-xl border border-slate-200 bg-white text-slate-500 dark:border-white/[0.08] dark:bg-surface-elevated dark:text-slate-400">
        {icon || <BarChart3 size={18} aria-hidden="true" />}
      </div>
      <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">{title}</p>
      {text && (
        <p className="mt-1 max-w-xs text-xs text-slate-500 dark:text-slate-400">{text}</p>
      )}
      {action && <div className="mt-3.5">{action}</div>}
    </div>
  );
}

/**
 * Shared <ChartCard> compound component.
 * Provides consistent Linear/Stripe-grade surface, header, legend, loading, empty state, and footer.
 */
function ChartCardRoot({
  title,
  subtitle,
  right,
  legend,
  summary,
  footer,
  loading = false,
  empty = false,
  emptyTitle,
  emptyText,
  emptyAction,
  emptyCompact = false,
  heightClass = "",
  className = "",
  bodyClassName = "",
  children,
}) {
  return (
    <section
      className={cx(
        "app-section-card panel flex min-w-0 flex-col overflow-hidden p-4 xl:p-5",
        className,
      )}
    >
      {(title || right) && (
        <header className="mb-3 flex min-w-0 flex-wrap items-start justify-between gap-3">
          {title ? (
            <div className="min-w-0">
              <h3 className="text-sm font-semibold leading-tight text-slate-900 dark:text-white xl:text-[15px]">
                {title}
              </h3>
              {subtitle && (
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{subtitle}</p>
              )}
            </div>
          ) : (
            <span />
          )}
          {right && (
            <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
              {right}
            </div>
          )}
        </header>
      )}

      {summary && <div className="mb-3">{summary}</div>}
      {legend && <div className="mb-2.5">{legend}</div>}

      <div className={cx("min-h-0 min-w-0 flex-1", heightClass, bodyClassName)} aria-busy={loading}>
        {loading ? (
          <div className="grid min-h-[180px] place-items-center rounded-xl border border-slate-200/70 bg-slate-50/50 dark:border-white/[0.06] dark:bg-white/[0.02]">
            <div className="flex items-center gap-2.5 text-xs font-medium text-slate-500 dark:text-slate-400">
              <span className="h-4 w-4 animate-spin rounded-full border-2 border-indigo-500 border-t-transparent" />
              Loading chart…
            </div>
          </div>
        ) : empty ? (
          <ChartEmptyState
            title={emptyTitle}
            text={emptyText}
            action={emptyAction}
            compact={emptyCompact}
          />
        ) : (
          children
        )}
      </div>

      {footer && (
        <footer className="mt-3 border-t border-slate-200/80 pt-3 dark:border-white/[0.07]">
          {footer}
        </footer>
      )}
    </section>
  );
}

/**
 * High-signal horizontal breakdown bars (preferred over bloated donuts or plain lists).
 */
export function HorizontalBarList({
  items = [],
  formatValue = formatNumber,
  showShare = true,
  maxItems,
  emptyTitle = "No breakdown data",
  emptyText = "No records found for this view.",
  className = "",
}) {
  const clean = (items || []).filter((item) => Number(item?.value || 0) > 0);
  const visible = maxItems ? clean.slice(0, maxItems) : clean;
  if (!visible.length) {
    return <ChartEmptyState compact title={emptyTitle} text={emptyText} />;
  }

  const total = clean.reduce((sum, item) => sum + Math.abs(Number(item.value || 0)), 0);
  const maxVal = Math.max(1, ...visible.map((item) => Math.abs(Number(item.value || 0))));

  return (
    <ul className={cx("space-y-2.5", className)}>
      {visible.map((item, idx) => {
        const value = Math.abs(Number(item.value || 0));
        const pctWidth = Math.max(2, (value / maxVal) * 100);
        const shareRatio = total > 0 ? value / total : 0;
        const barColor = item.color || CHART_THEME.palette[idx % CHART_THEME.palette.length];

        const content = (
          <div className="group space-y-1.5">
            <div className="flex items-baseline justify-between gap-3 text-xs">
              <span className="flex min-w-0 items-center gap-2 font-medium text-slate-800 dark:text-slate-200">
                <span
                  className="h-2 w-2 shrink-0 rounded-full"
                  style={{ backgroundColor: barColor }}
                  aria-hidden="true"
                />
                <span className="truncate">{item.label}</span>
              </span>
              <span className="flex shrink-0 items-baseline gap-2 tabular-nums">
                <strong className="font-semibold text-slate-900 dark:text-white">
                  {formatValue(item.value, item)}
                </strong>
                {showShare && total > 0 && (
                  <span className="w-10 text-right text-[11px] text-slate-500 dark:text-slate-400">
                    {formatPercent(shareRatio)}
                  </span>
                )}
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200/80 dark:bg-white/[0.08]">
              <div
                className="h-full rounded-full transition-[width] duration-300"
                style={{ width: `${pctWidth}%`, backgroundColor: barColor }}
              />
            </div>
          </div>
        );

        return (
          <li key={item.key || item.label}>
            {item.to ? (
              <Link
                to={item.to}
                className="block rounded-lg px-1.5 py-1 -mx-1.5 transition-colors hover:bg-slate-100/80 dark:hover:bg-white/[0.04]"
              >
                {content}
              </Link>
            ) : item.onClick ? (
              <button
                type="button"
                onClick={item.onClick}
                className="block w-full rounded-lg px-1.5 py-1 -mx-1.5 text-left transition-colors hover:bg-slate-100/80 dark:hover:bg-white/[0.04]"
              >
                {content}
              </button>
            ) : (
              content
            )}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Compact KPI sparkline — renders ONLY when there are at least 2 points and non-zero variation.
 */
export const KpiSparkline = memo(function KpiSparkline({
  data = [],
  dataKey = "value",
  color = CHART_THEME.primary,
  height = 36,
  className = "",
}) {
  const gradId = useId().replaceAll(":", "");
  if (!Array.isArray(data) || data.length < 2) return null;
  const values = data.map((d) => Number(typeof d === "number" ? d : d?.[dataKey] || 0));
  const hasSignal = values.some((v) => v !== 0);
  if (!hasSignal) return null;

  const series = data.map((d, idx) =>
    typeof d === "number" ? { idx, value: d } : { idx, ...d, value: Number(d?.[dataKey] || 0) },
  );

  return (
    <div className={cx("w-full min-w-0", className)} style={{ height }} aria-hidden="true">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={series} margin={{ top: 2, right: 2, bottom: 2, left: 2 }}>
          <defs>
            <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity={0.28} />
              <stop offset="100%" stopColor={color} stopOpacity={0.02} />
            </linearGradient>
          </defs>
          <Area
            type="monotone"
            dataKey="value"
            stroke={color}
            strokeWidth={1.75}
            fill={`url(#${gradId})`}
            dot={false}
            isAnimationActive={false}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
});

export const ChartCard = Object.assign(ChartCardRoot, {
  Legend: ChartLegend,
  Empty: ChartEmptyState,
  Tooltip: ChartTooltip,
  Gradients: ChartGradientDefs,
  Bars: HorizontalBarList,
  Sparkline: KpiSparkline,
});

export default ChartCard;
