import { useState } from "react";
import { Link } from "react-router-dom";
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  LabelList,
  Pie,
  PieChart,
  ReferenceLine,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Button, SegmentedControl } from "./UI";
import {
  ChartCard,
  ChartEmptyState,
  ChartFrame,
  ChartLegend,
  ChartTooltip,
  HorizontalBarList,
  ProgressRing,
} from "./charts/ChartPrimitives";
import {
  CHART_CURSOR_BAR,
  CHART_GRID_PROPS,
  CHART_THEME,
  CHART_XAXIS_PROPS,
  CHART_YAXIS_PROPS,
  formatCompact,
  formatLkr,
  formatNumber,
} from "../config/chartTheme";

const RANGE_OPTIONS = [
  { value: "today", label: "Today vs yesterday" },
  { value: "7d", label: "7 days" },
  { value: "30d", label: "30 days" },
  { value: "12m", label: "12 months" },
];

const money = (value) => formatLkr(value);
const paymentColors = CHART_THEME.palette;

function AmountTable({ rows }) {
  return (
    <details className="mt-3 text-xs text-slate-600 dark:text-slate-400">
      <summary className="cursor-pointer font-medium hover:text-slate-900 dark:hover:text-slate-200">
        View chart data
      </summary>
      <table className="table-base mt-2">
        <thead>
          <tr>
            <th>Group</th>
            <th>Amount</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ name, value }) => (
            <tr key={name}>
              <th scope="row">{name}</th>
              <td className="tabular-nums">{money(value)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}

export function SalesRange({ range, onRangeChange }) {
  return (
    <SegmentedControl
      ariaLabel="Reporting period"
      value={range}
      onChange={onRangeChange}
      options={RANGE_OPTIONS}
    />
  );
}

const percent = (value) =>
  new Intl.NumberFormat("en-LK", { style: "percent", maximumFractionDigits: 0 }).format(Math.abs(value));

/** The next tidy axis maximum, so grid lines land on readable amounts. */
function roundUp(value) {
  if (value <= 4) return Math.max(1, Math.ceil(value));
  const step = 10 ** Math.floor(Math.log10(value));
  return ([1.2, 1.6, 2, 2.4, 3.2, 4, 6, 8].find((multiple) => multiple * step >= value) || 10) * step;
}

/** The part of a sales bar that is profit. A loss leaves the whole bar as sales; the figures table shows it. */
const profitPart = (row) => Math.min(Math.max(Number(row.profit || 0), 0), Number(row.value || 0));

/** One sentence a shop owner can act on, built from the points on the chart. */
function salesTakeaway(rows, metric, format, comparison) {
  const done = rows.filter((row) => row[metric] != null);
  const best = done.reduce((top, row) => (Number(row[metric]) > Number(top?.[metric] || 0) ? row : top), null);
  if (!best) return "";
  const total = done.reduce((sum, row) => sum + Number(row[metric] || 0), 0);
  const previousKey = metric === "value" ? "previous_value" : "previous_invoices";
  const before = done.reduce((sum, row) => sum + Number(row[previousKey] || 0), 0);
  const change = before > 0 ? (total - before) / before : null;
  const compared = change == null
    ? ""
    : Math.abs(change) < 0.005
      ? ` About the same as the ${comparison.toLowerCase()}.`
      : ` ${percent(change)} ${change > 0 ? "more" : "less"} than the ${comparison.toLowerCase()}.`;
  return `Best was ${best.name} with ${format(best[metric])}.${compared}`;
}

export function SalesTrend({ data, loading, firstSale, firstSaleAction, reportPath, pointPath, range, onSetTarget }) {
  const [metric, setMetric] = useState("value");
  const isMoney = metric === "value";
  const rows = data?.charts?.revenue_overview || [];
  const comparison = data?.comparison_label || "Previous period";
  const previous = isMoney ? "previous_value" : "previous_invoices";
  const metricLabel = isMoney ? "Sales" : "Invoices";
  const format = isMoney ? formatLkr : formatNumber;
  const hasData = rows.some((point) => point[metric] || point[previous]);
  const sum = (key) => rows.reduce((total, point) => total + Number(point[key] || 0), 0);
  const total = sum(metric);
  const previousTotal = sum(previous);
  const change = previousTotal > 0 ? (total - previousTotal) / previousTotal : null;

  // The target is a daily figure, so it only lines up with charts that have one bar per day.
  const target = Number(data?.daily_sales_target || 0);
  const daily = range === "7d" || range === "30d";
  const showTarget = isMoney && daily && target > 0;
  const daysOnTarget = showTarget ? rows.filter((row) => Number(row.value) >= target).length : 0;
  const best = rows.reduce((top, row) => (Number(row[metric] || 0) > Number(top?.[metric] || 0) ? row : top), null);
  const rings = [
    ...(isMoney && total > 0 && sum("profit") >= 0 ? [["Profit margin", sum("profit") / total, CHART_THEME.success]] : []),
    ...(previousTotal > 0 ? [["Of previous", total / previousTotal, CHART_THEME.primary]] : []),
    ...(showTarget && rows.length ? [["Days on target", daysOnTarget / rows.length, CHART_THEME.warning]] : []),
  ];
  const takeaway = hasData ? salesTakeaway(rows, metric, format, comparison) : "";

  const facts = [
    [data?.sales_period_label || "This period", format(total)],
    [comparison, format(previousTotal)],
    ...(isMoney ? [["Gross profit", formatLkr(sum("profit"))]] : []),
    ...(showTarget ? [["Days on target", `${daysOnTarget} of ${rows.length}`]] : []),
  ];

  return (
    <ChartCard
      title="Sales"
      subtitle={`${data?.sales_period_label || "Selected period"}, before refunds`}
      className="dashboard-chart-card min-w-0 xl:col-span-12"
      loading={loading}
      right={
        <>
          {isMoney && daily && onSetTarget && (
            <Button size="sm" variant="ghost" onClick={onSetTarget}>
              {target > 0 ? "Change daily target" : "Set a daily target"}
            </Button>
          )}
          <SegmentedControl
            ariaLabel="Sales chart measure"
            value={metric}
            onChange={setMetric}
            options={[{ value: "value", label: "Money" }, { value: "invoices", label: "Invoices" }]}
          />
        </>
      }
      summary={hasData ? (
        <dl className="es-chart-facts">
          {facts.map(([label, value], index) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>
                {value}
                {index === 0 && change != null && (
                  <span className={`es-change ${change < 0 ? "is-down" : "is-up"}`}>
                    {change < 0 ? "▼" : "▲"} {percent(change)}
                  </span>
                )}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
      legend={hasData ? (
        <ChartLegend
          items={[
            { label: isMoney ? "Rest of sales" : metricLabel, color: CHART_THEME.primary },
            { label: comparison, color: "var(--chart-before)", dashed: true },
            ...(isMoney ? [{ label: "Gross profit", color: CHART_THEME.success }] : []),
            ...(showTarget ? [{ label: `Target ${formatLkr(target)}`, color: "var(--text-primary)", dashed: true }] : []),
          ]}
        />
      ) : null}
      footer={rows.length > 0 || reportPath ? (
        <div className="flex flex-wrap items-start justify-between gap-2 text-xs">
          {rows.length > 0 ? (
            <details className="min-w-0">
              <summary className="cursor-pointer font-medium">Show the figures</summary>
              <table className="mt-2 table-base">
                <thead>
                  <tr>
                    <th>Period</th>
                    <th>{metricLabel}</th>
                    {isMoney && <th>Gross profit</th>}
                    <th>{comparison}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((point) => (
                    <tr key={point.name}>
                      <td>
                        {pointPath ? (
                          <Link className="underline" to={pointPath(point.date, point.end_date)}>{point.name}</Link>
                        ) : point.name}
                      </td>
                      <td className="tabular-nums">{point[metric] == null ? "-" : format(point[metric])}</td>
                      {isMoney && <td className="tabular-nums">{point.profit == null ? "-" : formatLkr(point.profit)}</td>}
                      <td className="tabular-nums">{point[previous] == null ? "-" : format(point[previous])}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          ) : <span />}
          {reportPath && <Link className="es-link" to={reportPath}>Open sales report</Link>}
        </div>
      ) : null}
    >
      {hasData ? (
        <>
          <div className="es-sales-plot">
          {rings.length > 0 && <div className="es-rings">{rings.map(([label, value, color]) => <ProgressRing key={label} label={label} value={value} color={color} />)}</div>}
          <div className="dashboard-trend-plot h-72 min-w-0" role="group" aria-label={`${metricLabel} compared with ${comparison.toLowerCase()}`}>
            <ChartFrame legend={false}>
              <ComposedChart data={rows} margin={{ top: 28, right: 20, bottom: 4, left: 0 }}>
                <CartesianGrid />
                <XAxis dataKey="name" />
                <YAxis
                  tickFormatter={formatCompact}
                  allowDecimals={isMoney}
                  domain={[(low) => Math.min(0, low), (high) => roundUp(showTarget ? Math.max(high, target) : high)]}
                />
                <Tooltip cursor={CHART_CURSOR_BAR} content={<ChartTooltip valueFormatter={format} labelFormatter={(label, items) => `${label}: ${format(items[0]?.payload?.[metric])}`} />} />
                {isMoney && (
                  <Bar dataKey={(row) => (row[metric] == null ? null : profitPart(row))} name="Gross profit" stackId="sales" fill={CHART_THEME.success} />
                )}
                <Bar dataKey={(row) => (row[metric] == null ? null : row[metric] - (isMoney ? profitPart(row) : 0))}
                  name={isMoney ? "Rest of sales" : "Invoices"} stackId="sales" fill={CHART_THEME.primary}>
                  <LabelList dataKey={metric} position="top" offset={10} className="es-chart-label is-strong"
                    formatter={(value) => (value && value === best?.[metric] ? format(value).replaceAll(" ", "\u00a0") : "")} />
                </Bar>
                <Area type="monotone" dataKey={previous} name={comparison} stroke="var(--chart-before)" strokeDasharray="5 5" />
                {showTarget && <ReferenceLine y={target} stroke="var(--text-primary)" strokeDasharray="5 4" strokeWidth={1.5} />}
              </ComposedChart>
            </ChartFrame>
          </div>
          </div>
          {takeaway && <p className="es-takeaway">{takeaway}</p>}
        </>
      ) : (
        <ChartEmptyState
          className="min-h-[18rem]"
          title={firstSale ? "Ready for your first sale?" : "No sales in this period"}
          text={firstSale ? "Complete a sale to see sales and invoice counts here." : "Choose another period to view earlier sales."}
          action={firstSaleAction && <Button size="sm" variant="secondary" onClick={firstSaleAction.onClick}>{firstSaleAction.label}</Button>}
        />
      )}
    </ChartCard>
  );
}

/** Best sellers, each compared with the same length of time before. */
export function TopProducts({ products = [], period, comparison = "previous period", loading, emptyAction }) {
  const rows = products.slice(0, 5);
  const highest = Math.max(1, ...rows.flatMap((row) => [Number(row.sales || 0), Number(row.previous_sales || 0)]));
  const rising = rows
    .filter((row) => row.previous_sales > 0 && row.sales > row.previous_sales)
    .sort((a, b) => b.sales / b.previous_sales - a.sales / a.previous_sales)[0];

  return (
    <ChartCard
      title="Best sellers"
      subtitle={period}
      className="dashboard-product-card min-w-0"
      loading={loading}
      empty={!loading && !rows.length}
      emptyArt="ranked"
      emptyTitle="No product sales in this period"
      emptyText="Best sellers rank here once sales are recorded."
      emptyAction={emptyAction}
      legend={rows.length ? (
        <ChartLegend items={[{ label: "This period", color: CHART_THEME.primary }, { label: comparison, color: CHART_THEME.primarySoft }]} />
      ) : null}
    >
      <ol className="es-ranked">
        {rows.map((row) => {
          const before = Number(row.previous_sales || 0);
          const change = before > 0 ? (row.sales - before) / before : null;
          return (
            <li key={row.name}>
              <div className="es-ranked-head">
                <span>{row.name}</span>
                <strong>{formatLkr(row.sales)}</strong>
              </div>
              <span className="es-ranked-bar" style={{ width: `${(100 * Math.max(row.sales, 0)) / highest}%` }} aria-hidden="true" />
              <span className="es-ranked-bar is-before" style={{ width: `${(100 * Math.max(before, 0)) / highest}%` }} aria-hidden="true" />
              <small>
                {row.qty.toLocaleString("en-LK")} sold
                {change == null ? ", none in the period before" : row.sales === before ? ", same as before" : `, ${change < 0 ? "down" : "up"} ${percent(change)} from ${formatLkr(before)}`}
              </small>
            </li>
          );
        })}
      </ol>
      {rising && <p className="es-takeaway">{rising.name} is growing fastest, up {percent((rising.sales - rising.previous_sales) / rising.previous_sales)}.</p>}
    </ChartCard>
  );
}

const hourLabel = (hour) => `${hour % 12 || 12} ${hour < 12 ? "AM" : "PM"}`;

/** Invoices by hour of day, trimmed to the hours the shop actually sells in. */
export function BusyHours({ counts, period, loading }) {
  const totals = Array.from({ length: 24 }, (_, hour) => ({
    hour,
    label: hourLabel(hour),
    count: (counts || []).reduce((sum, day) => sum + Number(day[hour] || 0), 0),
  }));
  const active = totals.filter((row) => row.count > 0);
  const first = Math.max(0, (active[0]?.hour ?? 0) - 1);
  const last = Math.min(23, (active.at(-1)?.hour ?? 23) + 1);
  const rows = totals.slice(first, last + 1);
  const peak = active.reduce((top, row) => (row.count > (top?.count || 0) ? row : top), null);
  const all = active.reduce((sum, row) => sum + row.count, 0);

  return (
    <ChartCard
      title="Busy hours"
      subtitle={`Invoices by hour, ${String(period || "this period").toLowerCase()}`}
      className="h-full min-w-0"
      loading={loading}
      empty={!loading && !peak}
      emptyTitle="No sales in this period"
      emptyText="Your busiest hours show here once sales are recorded."
      summary={peak ? (
        <dl className="es-chart-facts">
          <div><dt>Busiest hour</dt><dd>{hourLabel(peak.hour)} to {hourLabel((peak.hour + 1) % 24)}</dd></div>
          <div><dt>Share of invoices</dt><dd>{percent(peak.count / all)}</dd></div>
        </dl>
      ) : null}
      bodyClassName="flex flex-col"
    >
      <div className="h-48 max-h-[27rem] min-w-0 flex-1" role="group" aria-label="Invoices by hour of day">
        <ChartFrame>
          <BarChart data={rows} margin={{ top: 8, right: 4, bottom: 4, left: 4 }}>
            <XAxis dataKey="label" />
            <YAxis hide domain={[0, "dataMax"]} />
            <Tooltip cursor={CHART_CURSOR_BAR} content={<ChartTooltip />} />
            <Bar dataKey="count" name="Invoices">
              {rows.map((row) => (
                <Cell key={row.hour} fill={row.count === peak?.count ? CHART_THEME.warning : "var(--chart-warm)"} />
              ))}
            </Bar>
          </BarChart>
        </ChartFrame>
      </div>
    </ChartCard>
  );
}

export function RankedSalesChart({
  title,
  subtitle,
  rows,
  linkFor,
  color = CHART_THEME.primary,
  right,
  compactSingleCategory = false,
  emptyMessage = "Nothing recorded in this period",
}) {
  const sorted = [...rows].filter(({ value }) => Number(value) > 0).sort((a, b) => b.value - a.value);
  const total = sorted.reduce((sum, row) => sum + Number(row.value), 0);

  return (
    <ChartCard title={title} subtitle={subtitle} right={right} className="min-w-0">
      {compactSingleCategory && sorted.length > 1 ? (
        <div className="flex flex-wrap items-center gap-x-6 gap-y-4 py-1">
          <div className="relative size-32 shrink-0" aria-hidden="true">
            <PieChart width={128} height={128}>
              <Pie
                data={sorted}
                dataKey={(row) => Number(row.value)}
                innerRadius={44}
                outerRadius={60}
                paddingAngle={2}
                stroke="none"
                isAnimationActive={false}
              >
                {sorted.map(({ name }, i) => (
                  <Cell key={name} fill={paymentColors[i % paymentColors.length]} />
                ))}
              </Pie>
            </PieChart>
            <div className="pointer-events-none absolute inset-0 grid content-center text-center">
              <strong className="text-lg font-bold tabular-nums text-slate-900 dark:text-white">
                {formatCompact(total)}
              </strong>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">LKR</span>
            </div>
          </div>
          <div className="min-w-40 flex-1">
            <HorizontalBarList
              items={sorted.map(({ name, value }, idx) => ({
                label: name,
                value,
                to: linkFor ? linkFor(name) : undefined,
                color: paymentColors[idx % paymentColors.length],
              }))}
              formatValue={money}
            />
          </div>
        </div>
      ) : sorted.length === 1 ? (
        <div className="flex items-center gap-5">
          <ProgressRing value={1} label="Of sales" color={color} />
          <p className="es-stock-value">
            <span>{linkFor ? <Link className="es-link" to={linkFor(sorted[0].name)}>{sorted[0].name}</Link> : sorted[0].name}</span>
            <strong>{money(sorted[0].value)}</strong>
          </p>
        </div>
      ) : sorted.length > 1 ? (
        <HorizontalBarList
          items={sorted.map(({ name, value }) => ({
            label: name,
            value,
            to: linkFor ? linkFor(name) : undefined,
            color,
          }))}
          formatValue={money}
        />
      ) : (
        <ChartEmptyState compact art="ranked" title={emptyMessage} text="The ranking appears once there is something to compare." />
      )}
      {sorted.length > 0 && <AmountTable rows={sorted} />}
    </ChartCard>
  );
}

export function CollectionsChart({ rows, subtitle, right, footer }) {
  const methods = [...rows].filter(({ value }) => value > 0).sort((a, b) => b.value - a.value);
  const total = methods.reduce((sum, { value }) => sum + value, 0);

  return (
    <ChartCard title="Collections" subtitle={subtitle} right={right} footer={footer}>
      {total > 0 ? (
        <div className="space-y-4">
          <p className="es-stock-value">
            <span>Total collected</span>
            <strong>{money(total)}</strong>
          </p>
          {methods.length <= 4 ? (
            <div className="es-rings is-row">
              {methods.map(({ name, value }, index) => (
                <ProgressRing key={name} label={name} value={value / total} note={money(value)} color={paymentColors[index % paymentColors.length]} />
              ))}
            </div>
          ) : (
            <HorizontalBarList
              items={methods.map(({ name, value }, index) => ({
                label: name,
                value,
                color: paymentColors[index % paymentColors.length],
              }))}
              formatValue={money}
            />
          )}
        </div>
      ) : (
        <ChartEmptyState compact art="donut" title="No payments collected in this period" text="Cash, card and transfer totals show here." />
      )}
    </ChartCard>
  );
}

export function PaymentActivity({ rows, period, timezone }) {
  const includesRefunds = rows.some(({ refunded }) => refunded != null);
  const series = rows.map((row) => ({ ...row, refundOutflow: row.refunded ? -row.refunded : 0 }));
  const hasData = rows.some(({ collected, refunded }) => collected || refunded);

  return (
    <ChartCard
      right={
        <Link className="text-xs font-semibold text-indigo-600 hover:underline dark:text-indigo-300" to="/reports/sales">
          Sales report
        </Link>
      }
      title={includesRefunds ? "Payments and refunds" : "Daily collections"}
      subtitle={`${period || "Selected period"} · ${timezone || "Store time"} · Recorded payment dates`}
      className="lg:col-span-2"
      legend={
        hasData ? (
          <ChartLegend
            items={[
              { label: "Collected", color: CHART_THEME.success },
              ...(includesRefunds ? [{ label: "Refunded", color: CHART_THEME.danger }] : []),
            ]}
          />
        ) : null
      }
    >
      {hasData ? (
        <>
          <div className="h-56 min-w-0">
            <ChartFrame legend={false}>
              <BarChart data={series} stackOffset="sign" accessibilityLayer>
                <CartesianGrid {...CHART_GRID_PROPS} />
                <XAxis dataKey="label" {...CHART_XAXIS_PROPS} minTickGap={20} />
                <YAxis {...CHART_YAXIS_PROPS} tickFormatter={formatCompact} />
                <ReferenceLine y={0} stroke="var(--border-strong)" />
                <Tooltip
                  cursor={CHART_CURSOR_BAR}
                  content={<ChartTooltip valueFormatter={(v) => money(Math.abs(v))} />}
                />
                <Bar
                  dataKey="collected"
                  name="Collected"
                  stackId="activity"
                  fill={CHART_THEME.success}
                  radius={[7, 7, 0, 0]}
                  maxBarSize={44}
                  isAnimationActive={false}
                />
                {includesRefunds && (
                  <Bar
                    dataKey="refundOutflow"
                    name="Refunded"
                    stackId="activity"
                    fill={CHART_THEME.danger}
                    radius={[7, 7, 0, 0]}
                    maxBarSize={44}
                    isAnimationActive={false}
                  />
                )}
              </BarChart>
            </ChartFrame>
          </div>
          <details className="mt-3 text-xs text-slate-600 dark:text-slate-400">
            <summary className="cursor-pointer font-medium hover:text-slate-900 dark:hover:text-slate-200">
              View daily amounts
            </summary>
            <table className="table-base mt-2">
              <thead>
                <tr>
                  <th scope="col">Date</th>
                  <th scope="col">Collected</th>
                  {includesRefunds && <th scope="col">Refunded</th>}
                </tr>
              </thead>
              <tbody>
                {rows.map(({ date, collected, refunded }) => (
                  <tr key={date}>
                    <td>{date}</td>
                    <td className="tabular-nums">{money(collected)}</td>
                    {includesRefunds && <td className="tabular-nums">{money(refunded)}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        </>
      ) : (
        <ChartEmptyState
          compact
          title={includesRefunds ? "No payments or refunds in this period" : "No collections in this period"}
          text="Daily amounts show here once money is recorded."
        />
      )}
    </ChartCard>
  );
}

export function SalesHours({ counts, period, timezone }) {
  const days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const hours = Array.from({ length: 24 }, (_, index) => String(index).padStart(2, "0"));
  const totals = hours.map((hour, index) => ({
    hour,
    count: (counts || []).reduce((sum, row) => sum + row[index], 0),
  }));
  const max = Math.max(0, ...(counts || []).flat());
  const hasWeek = counts?.length === 7;

  return (
    <ChartCard
      right={
        <Link className="text-xs font-semibold text-indigo-600 hover:underline dark:text-indigo-300" to="/reports/sales">
          Sales report
        </Link>
      }
      title="Peak sales hours"
      subtitle={`${period || "Selected period"} · ${timezone || "Store time"} · completed invoices`}
      className="min-w-0 lg:col-span-2"
    >
      {!max ? (
        <ChartEmptyState compact title="No completed invoices in this period" text="Your busiest hours show here once sales are recorded." />
      ) : hasWeek ? (
        <div className="overflow-x-auto" role="region" tabIndex={0} aria-label="Invoice counts by weekday and hour">
          <table className="w-full min-w-[690px] table-fixed border-separate border-spacing-0.5 text-center text-xs">
            <thead>
              <tr className="text-slate-500 dark:text-slate-400">
                <th scope="col" className="text-left font-medium">Day</th>
                {hours.map((hour) => (
                  <th key={hour} scope="col" className="font-mono text-[10px] font-medium">
                    {hour}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {counts.map((row, day) => (
                <tr key={days[day]}>
                  <th scope="row" className="text-left font-medium text-slate-700 dark:text-slate-300">
                    {days[day]}
                  </th>
                  {row.map((count, hour) => (
                    <td
                      key={hour}
                      className="rounded px-0.5 py-1 tabular-nums text-slate-800 dark:text-slate-100"
                      style={{
                        backgroundColor: `color-mix(in srgb, var(--chart-1) ${Math.round(count ? 14 + (count / max) * 46 : 4)}%, transparent)`,
                      }}
                    >
                      {count || "·"}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <>
          <div className="h-48">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={totals} accessibilityLayer>
                <CartesianGrid {...CHART_GRID_PROPS} />
                <XAxis dataKey="hour" {...CHART_XAXIS_PROPS} minTickGap={12} />
                <YAxis {...CHART_YAXIS_PROPS} allowDecimals={false} />
                <Tooltip cursor={CHART_CURSOR_BAR} content={<ChartTooltip />} />
                <Bar
                  dataKey="count"
                  name="Invoices"
                  fill={CHART_THEME.primary}
                  radius={[4, 4, 0, 0]}
                  isAnimationActive={false}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <details className="mt-2 text-xs text-slate-600 dark:text-slate-400">
            <summary className="cursor-pointer font-medium">View hourly counts</summary>
            <ul className="mt-2 grid grid-cols-2 gap-1 tabular-nums sm:grid-cols-4">
              {totals.map(({ hour, count }) => (
                <li key={hour}>
                  {hour}:00 · {count}
                </li>
              ))}
            </ul>
          </details>
        </>
      )}
    </ChartCard>
  );
}

export function MetricBars({ title, subtitle, rows = [], unit = "", to, stacked = false }) {
  const fmt = (n) =>
    (unit === "LKR" ? "LKR " : "") +
    Number(n).toLocaleString("en-LK", { maximumFractionDigits: 2 }) +
    (unit === "%" ? "%" : "");
  const total = rows.reduce((sum, r) => sum + Math.abs(r.value), 0);

  return (
    <ChartCard
      title={title}
      subtitle={subtitle}
      className="min-w-0"
      right={
        to ? (
          <Link className="text-xs font-semibold text-indigo-600 hover:underline dark:text-indigo-300" to={to}>
            Details
          </Link>
        ) : null
      }
      empty={!rows.length}
      emptyCompact
      emptyArt="ranked"
      emptyTitle="No matching records"
      emptyText="Data will appear here once transactions are recorded."
    >
      <div className="space-y-3">
        {stacked && total > 0 && (
          <div className="flex h-2.5 overflow-hidden rounded-full bg-slate-200 dark:bg-white/[0.08]" aria-hidden="true">
            {rows.map((r, i) => (
              <span
                key={r.name}
                style={{
                  width: `${(100 * Math.abs(r.value)) / total}%`,
                  background: paymentColors[i % paymentColors.length],
                }}
              />
            ))}
          </div>
        )}
        <HorizontalBarList
          items={rows.map((r, i) => ({
            label: r.name,
            value: r.value,
            color: paymentColors[i % paymentColors.length],
          }))}
          formatValue={fmt}
          showShare={stacked}
        />
      </div>
    </ChartCard>
  );
}
