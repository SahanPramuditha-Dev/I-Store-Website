import { Children, Fragment, cloneElement, memo, useId } from "react";
import { Link } from "react-router-dom";
import { Area, AreaChart, Bar, ComposedChart, Label, LabelList, Legend, Rectangle, ResponsiveContainer } from "recharts";
import {
  CHART_CURSOR_BAR,
  CHART_CURSOR_LINE,
  CHART_GRID_PROPS,
  CHART_THEME,
  CHART_VERTICAL_GRID_PROPS,
  CHART_XAXIS_PROPS,
  CHART_YAXIS_PROPS,
  formatCompact,
  formatLkr,
  formatNumber,
  formatPercent,
} from "../../config/chartTheme";

function cx(...parts) {
  return parts.filter(Boolean).join(" ");
}

/** Turns a raw field name such as "refundValue" into "Refund value"; real labels pass through. */
function seriesLabel(name) {
  const text = String(name);
  if (!/^[a-z][A-Za-z0-9_]*$/.test(text)) return text;
  const words = text.replace(/_/g, " ").replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();
  return words[0].toUpperCase() + words.slice(1);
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
                <span className="truncate">{seriesLabel(seriesName)}</span>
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

const EMPTY_ART = {
  bars: [18, 30, 24, 42, 34].map((height, i) => <rect key={i} x={12 + i * 20} y={52 - height} width="12" height={height} rx="3" className={i === 3 ? "is-strong" : ""} />),
  ranked: [84, 62, 40].map((width, i) => <rect key={i} x="14" y={8 + i * 16} width={width} height="9" rx="3" className={i === 0 ? "is-strong" : ""} />),
  trend: <><path d="M12 44 L34 30 L56 36 L78 16 L104 22 V52 H12 Z" /><path d="M12 44 L34 30 L56 36 L78 16 L104 22" className="is-line" /></>,
  donut: <><circle cx="58" cy="29" r="19" className="is-ring" /><path d="M58 10 a19 19 0 0 1 19 19" className="is-ring is-strong" /></>,
};

/**
 * The one empty state for charts: a small drawing, a plain message and room for an action.
 */
export function ChartEmptyState({
  title = "No data for this period",
  text = "Activity will appear here once records are recorded.",
  action = null,
  art = "bars",
  compact = false,
  className = "",
}) {
  return (
    <div className={cx("es-empty h-full", compact ? "min-h-[150px]" : "min-h-[200px]", className)}>
      <svg className="es-empty-art" viewBox="0 0 116 58" aria-hidden="true">
        {EMPTY_ART[art]}
        {art !== "donut" && art !== "ranked" && <path d="M6 53.5 H110" className="is-axis" />}
      </svg>
      <p className="es-empty-title">{title}</p>
      {text && <p className="es-empty-text">{text}</p>}
      {action && <div className="mt-3">{action}</div>}
    </div>
  );
}

const SERIES = ["Bar", "Line", "Area", "Pie", "Scatter"];
const kind = (node) => node?.type?.displayName;
const flatten = (children) =>
  Children.toArray(children).flatMap((node) => (node.type === Fragment ? flatten(node.props.children) : [node]));

/** Every number a chart would draw. Scatter points count as drawn whatever their value. */
function plottedValues(chart) {
  return flatten(chart.props.children)
    .filter((node) => SERIES.includes(kind(node)))
    .flatMap((node) => {
      // Recharts gives Bar and Line an empty data array of their own by default.
      const rows = (node.props.data?.length ? node.props.data : chart.props.data) || [];
      if (kind(node) === "Scatter") return rows.map(() => 1);
      const { dataKey } = node.props;
      return rows.map((row) => Number(typeof dataKey === "function" ? dataKey(row) : row?.[dataKey]) || 0);
    });
}

/** A percentage ring with its label and, when given, the amount behind it. */
export function ProgressRing({ value, label, note, color = CHART_THEME.primary }) {
  const share = Math.max(0, Math.min(1, value));
  const length = 2 * Math.PI * 33;
  return (
    <div className="es-ring">
      <svg viewBox="0 0 80 80" role="img" aria-label={`${label}: ${Math.round(value * 100)}%`}>
        <circle cx="40" cy="40" r="33" />
        {share > 0 && <circle cx="40" cy="40" r="33" stroke={color} strokeDasharray={`${share * length} ${length}`} transform="rotate(-90 40 40)" className="is-value" />}
        <text x="40" y="45.5" textAnchor="middle">{Math.round(value * 100)}%</text>
      </svg>
      <span>{label}</span>
      {note && <strong>{note}</strong>}
    </div>
  );
}

/** A bar that fades towards its base. The tint lies on top, so tooltips and legends keep the plain colour. */
function ShadedBar({ shade, ...bar }) {
  return (
    <g>
      <Rectangle {...bar} />
      <Rectangle {...bar} fill={shade} stroke="none" />
    </g>
  );
}

function DonutTotal({ viewBox, total }) {
  return (
    <text x={viewBox?.cx} y={viewBox?.cy} textAnchor="middle" className="es-donut-total">
      <tspan x={viewBox?.cx} dy="0.05em">{formatCompact(total)}</tspan>
      <tspan x={viewBox?.cx} dy="1.7em" className="is-caption">Total</tspan>
    </text>
  );
}

/**
 * Sizes a Recharts chart and gives it the shop's look: filled trends, shaded bars with their
 * values, rings with a total in the middle, short axis numbers and the shared tooltip. With nothing to draw it
 * shows the empty state instead of bare axes. Two or more series get a legend unless the
 * card already has one (legend={false}).
 */
export function ChartFrame({ emptyTitle = "Nothing to show for this period", emptyText = "This chart fills in as records are added.", legend = true, children }) {
  const id = useId().replaceAll(":", "");
  const chart = Children.only(children);
  const values = plottedValues(chart);
  const chartKind = kind(chart);
  const sideways = chart.props.layout === "vertical";
  if (!values.some((value) => value !== 0)) {
    const art = chartKind === "PieChart" ? "donut" : sideways ? "ranked" : /Line|Area/.test(chartKind) ? "trend" : "bars";
    return <ChartEmptyState compact art={art} title={emptyTitle} text={emptyText} />;
  }

  const rows = chart.props.data || [];
  const trend = /Line|Area/.test(chartKind) || (chartKind === "ComposedChart" && !sideways);
  // A line through a single point is invisible, so one period is drawn as a bar instead.
  const nodes = flatten(chart.props.children).map((node) => {
    if (!trend || !["Line", "Area"].includes(kind(node))) return node;
    const { type, dot, activeDot, fill, stroke, ...props } = node.props;
    return rows.length === 1
      ? <Bar key={node.key} {...props} fill={stroke} />
      : <Area key={node.key} {...props} type={type} stroke={stroke} fill={fill === "none" ? "none" : stroke} />;
  });
  const series = nodes.filter((node) => ["Bar", "Area"].includes(kind(node)));
  const stacked = series.some((node) => node.props.stackId);
  const bars = series.filter((node) => kind(node) === "Bar");
  const roomForLabels = bars.length === 1 && series.length === 1 && rows.length <= 12;
  const total = values.reduce((sum, value) => sum + value, 0);
  const hasLegend = nodes.some((node) => kind(node) === "Legend");
  if (legend && !hasLegend && (series.length > 1 || chartKind === "PieChart")) nodes.push(<Legend key="legend" />);

  const wholeNumbers = values.every(Number.isInteger);
  const restyle = (node, index) => {
    const type = kind(node);
    const { props } = node;
    if (type === "CartesianGrid") {
      const grid = sideways ? CHART_VERTICAL_GRID_PROPS : CHART_GRID_PROPS;
      return cloneElement(node, { horizontal: true, vertical: true, ...grid });
    }
    if (type === "XAxis" || type === "YAxis") {
      const { width, ...axis } = type === "XAxis" ? CHART_XAXIS_PROPS : CHART_YAXIS_PROPS;
      const numeric = props.type === "number" ? { tickFormatter: props.tickFormatter || formatCompact, allowDecimals: !wholeNumbers } : {};
      return cloneElement(node, { ...axis, ...numeric, minTickGap: 16 });
    }
    if (type === "Tooltip" && !props.content) {
      const { formatter, labelFormatter } = props;
      const format = formatter && ((value, name, item) => [formatter(value, name, item)].flat()[0]);
      return cloneElement(node, {
        cursor: trend && !bars.length ? CHART_CURSOR_LINE : CHART_CURSOR_BAR,
        content: <ChartTooltip valueFormatter={format} labelFormatter={labelFormatter} />,
      });
    }
    if (type === "Legend") {
      const share = (name, entry) => `${seriesLabel(name)}  ${formatPercent(entry?.payload?.percent)}`;
      return cloneElement(node, { iconType: "circle", iconSize: 8, formatter: props.formatter || (chartKind === "PieChart" ? share : seriesLabel) });
    }
    if (type === "Bar") {
      const label = roomForLabels && (
        <LabelList key="value" dataKey={props.dataKey} position={sideways ? "right" : "top"} offset={8} className="es-chart-label"
          formatter={(value) => (Number(value) ? formatCompact(value) : "")} />
      );
      return cloneElement(node, {
        radius: stacked ? 6 : sideways ? [0, 7, 7, 0] : [7, 7, 0, 0],
        // A thin gap keeps stacked parts apart without relying on colour.
        ...(stacked && { stroke: "var(--surface-card)", strokeWidth: 2 }),
        shape: <ShadedBar shade={`url(#${id}-${sideways ? "across" : "down"})`} />,
        background: bars.length === 1 && series.length === 1 && !sideways && rows.length <= 24 ? { fill: "var(--chart-track)" } : false,
        isAnimationActive: false,
      }, ...Children.toArray(props.children), label);
    }
    if (type === "Area") {
      const dot = { r: 3.5, fill: props.stroke, fillOpacity: 1, stroke: "var(--surface-card)", strokeWidth: 2, strokeDasharray: "none" };
      const dashed = Boolean(props.strokeDasharray);
      return cloneElement(node, {
        fill: dashed || props.fill === "none" ? "none" : `url(#${id}-area-${index})`,
        fillOpacity: 1,
        strokeWidth: dashed ? 2 : 2.75,
        strokeLinecap: "round",
        dot: !dashed && !stacked && rows.length <= 14 ? dot : false,
        activeDot: dashed ? false : { ...dot, r: 6 },
        isAnimationActive: false,
      });
    }
    if (type === "Pie") {
      const several = values.filter(Boolean).length > 1;
      return cloneElement(node, {
        innerRadius: "70%", outerRadius: "98%", startAngle: 90, endAngle: -270,
        cornerRadius: several ? 6 : 0, paddingAngle: several ? 3 : 0, minAngle: several ? 6 : 0, isAnimationActive: false,
      }, ...Children.toArray(props.children), <Label key="total" position="center" content={<DonutTotal total={total} />} />);
    }
    return SERIES.includes(type) ? cloneElement(node, { isAnimationActive: false }) : node;
  };

  const margin = {
    ...chart.props.margin,
    top: Math.max(chart.props.margin?.top || 0, roomForLabels ? 22 : 10),
    right: Math.max(chart.props.margin?.right || 0, sideways && roomForLabels ? 52 : 12),
  };
  const shades = (
    <defs key="shades">
      {[["down", { x1: 0, y1: 0, x2: 0, y2: 1 }], ["across", { x1: 1, y1: 0, x2: 0, y2: 0 }]].map(([name, line]) => (
        <linearGradient key={name} id={`${id}-${name}`} {...line}>
          <stop offset="0%" stopColor="var(--surface-card)" stopOpacity={0} />
          <stop offset="100%" stopColor="var(--surface-card)" stopOpacity={0.22} />
        </linearGradient>
      ))}
      {nodes.map((node, index) => kind(node) === "Area" && (
        <linearGradient key={index} id={`${id}-area-${index}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={node.props.stroke} stopOpacity={0.34} />
          <stop offset="100%" stopColor={node.props.stroke} stopOpacity={stacked ? 0.12 : 0.01} />
        </linearGradient>
      ))}
    </defs>
  );
  const look = { accessibilityLayer: true, maxBarSize: sideways ? 20 : bars.length > 1 ? 28 : 40 };
  const content = [shades, ...nodes.map(restyle)];

  return (
    <ResponsiveContainer width="100%" height="100%">
      {chartKind === "PieChart"
        ? cloneElement(chart, look, ...content)
        : trend
          ? <ComposedChart {...chart.props} {...look} margin={margin}>{content}</ComposedChart>
          : cloneElement(chart, { ...look, margin }, ...content)}
    </ResponsiveContainer>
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
  emptyArt,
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
            art={emptyArt}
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
    return <ChartEmptyState compact art="ranked" title={emptyTitle} text={emptyText} />;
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
            <div className="es-meter">
              <div
                className="es-meter-fill"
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
