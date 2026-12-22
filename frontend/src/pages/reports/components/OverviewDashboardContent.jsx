import { useEffect, useMemo, useState } from "react";
import { groupDays, monthOf, sumDays } from "../../../lib/profit";
import { useNavigate } from "react-router-dom";
import {
  ArrowDownRight,
  ArrowUpRight,
  Boxes,
  Clock3,
  HandCoins,
  Receipt,
  ShoppingCart,
  TrendingUp,
  Wallet,
  Wrench,
} from "lucide-react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Badge, Button, KpiCard, SectionCard, Table } from "../../../components/UI";
import { isReturned, isSold } from "../../../lib/stockMovements";
import {
  ChartCard,
  ChartGradientDefs,
  ChartLegend,
  ChartTooltip,
  HorizontalBarList,
} from "../../../components/charts/ChartPrimitives";
import {
  CHART_CURSOR_BAR,
  CHART_CURSOR_LINE,
  CHART_GRID_PROPS,
  CHART_THEME,
  CHART_XAXIS_PROPS,
  CHART_YAXIS_PROPS,
  formatCompact,
} from "../../../config/chartTheme";

const MONEY_LOCALE = "en-LK";
const MONTH_LABEL = new Intl.DateTimeFormat("en-US", { month: "short" });
const DAY_LABEL = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });
const PIE_COLORS = CHART_THEME.palette;

function money(value) {
  return `LKR ${Math.round(Number(value || 0)).toLocaleString(MONEY_LOCALE)}`;
}

function toDate(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function toDayKey(value) {
  const date = toDate(value);
  if (!date) return "";
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(
    date.getDate(),
  ).padStart(2, "0")}`;
}

function toMonthKey(value) {
  const date = toDate(value);
  if (!date) return "";
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function addDays(dateLike, days) {
  const date = toDate(dateLike);
  if (!date) return null;
  const cloned = new Date(date);
  cloned.setDate(cloned.getDate() + days);
  return cloned;
}

function pctChange(current, previous) {
  const curr = Number(current || 0);
  const prev = Number(previous || 0);
  if (prev === 0) return curr === 0 ? 0 : 100;
  return ((curr - prev) / Math.abs(prev)) * 100;
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function isCompletedRepair(status) {
  const value = String(status || "").toLowerCase();
  return value === "completed" || value === "delivered";
}

function compareTone(value, invert = false) {
  if (value === 0) return "text-slate-500 dark:text-slate-400";
  const positive = value > 0;
  const success = invert ? !positive : positive;
  return success ? "text-emerald-600 dark:text-emerald-300" : "text-rose-600 dark:text-rose-300";
}

function compareLabel(current, previous, compareToLabel, invert = false) {
  const delta = pctChange(current, previous);
  const prefix = delta >= 0 ? "+" : "-";
  return {
    text: `${prefix}${Math.abs(delta).toFixed(1)}% vs ${compareToLabel}`,
    className: compareTone(delta, invert),
  };
}

function MetricHint({ hint, className = "" }) {
  return <span className={`inline-flex items-center gap-1 ${className}`}>{hint}</span>;
}

function CompactTable({ columns, rows, emptyLabel = "No records found." }) {
  return (
    <div className="overflow-x-auto rounded-xl border border-token-border-subtle dark:border-white/10 bg-surface-ground dark:bg-black/20">
      <Table>
        <thead>
          <tr>
            {columns.map((col) => (
              <th key={col.label}>{col.label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && (
            <tr>
              <td colSpan={columns.length} className="py-6 text-slate-500 dark:text-slate-400">
                {emptyLabel}
              </td>
            </tr>
          )}
          {rows.map((row, index) => (
            <tr key={row.id || row.key || index}>
              {columns.map((col) => (
                <td key={`${row.id || index}-${col.label}`}>
                  {typeof col.value === "function" ? col.value(row) : row[col.value]}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </Table>
    </div>
  );
}

function daySeries(count) {
  const rows = [];
  const today = new Date();
  for (let i = count - 1; i >= 0; i -= 1) {
    const date = addDays(today, -i);
    rows.push({
      dayKey: toDayKey(date),
      label: DAY_LABEL.format(date),
      revenue: 0,
      compare: 0,
    });
  }
  return rows;
}

export default function OverviewDashboardContent({
  salesRows,
  repairRows,
  repairTicketRows,
  inventoryRows,
  purchaseRows,
  movementRows,
  notificationsRows,
  summary,
  profitDays,
  onOverviewComputed,
}) {
  const navigate = useNavigate();
  const [comparisonMode, setComparisonMode] = useState(false);
  const [clockNow, setClockNow] = useState(() => new Date());
  const [lastUpdated, setLastUpdated] = useState(() => new Date());

  useEffect(() => {
    const timer = window.setInterval(() => setClockNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    setLastUpdated(new Date());
  }, [salesRows, repairRows, repairTicketRows, inventoryRows, purchaseRows, movementRows, notificationsRows]);

  const analytics = useMemo(() => {
    const cleanSales = salesRows.filter((sale) => !sale.is_voided);
    const postedSales = cleanSales.filter((sale) => !sale.is_return);
    const completedRepairs = repairRows.filter((repair) => isCompletedRepair(repair.status));

    const today = new Date();
    const todayKey = toDayKey(today);
    const yesterdayKey = toDayKey(addDays(today, -1));

    const currentMonthKey = toMonthKey(today);
    const lastMonthKey = toMonthKey(addDays(new Date(today.getFullYear(), today.getMonth(), 1), -1));

    const months = groupDays(profitDays, monthOf);
    const dailyRevenue = Object.fromEntries((profitDays || []).map((day) => [day.date, day.income]));
    const paymentBreakdownMap = {};

    postedSales.forEach((sale) => {
      const total = Number(sale.total || 0);
      const method = sale.payment_method || "Unknown";
      paymentBreakdownMap[method] = (paymentBreakdownMap[method] || 0) + total;
    });

    // Money owed is the open balance of invoices. A repair estimate is not owed until it is billed.
    const creditSales = salesRows.filter(
      (sale) => !sale.is_voided && !sale.is_return && Number(sale.credit_amount || 0) > 0,
    );

    const outstandingValue = creditSales.reduce((acc, sale) => acc + Number(sale.credit_amount || 0), 0);

    const outstandingCustomers = new Set([
      ...creditSales.map((sale) => `sale-${sale.customer_id || "walk-in"}`),
    ]).size;

    const thisMonth = months[currentMonthKey] || sumDays([]);
    const monthRevenue = thisMonth.income;
    const lastMonthRevenue = months[lastMonthKey]?.income || 0;
    const monthExpenses = thisMonth.expenses;
    const monthNet = thisMonth.profit;
    const monthMargin = monthRevenue > 0 ? (monthNet / monthRevenue) * 100 : 0;

    const inventoryValue = inventoryRows.reduce(
      (acc, item) =>
        acc + Number(item.total_value || Number(item.cost_price || 0) * Number(item.quantity || 0)),
      0,
    );

    const lowStockItems = inventoryRows.filter((item) => {
      const qty = Number(item.quantity || 0);
      const threshold = Number(item.low_stock_threshold || 5);
      return qty <= threshold;
    });
    const outOfStockItems = inventoryRows.filter((item) => Number(item.quantity || 0) <= 0);

    const totalRevenue = Number(summary?.summary?.total_revenue || 0);
    const grossProfit = Number(summary?.summary?.gross_profit || 0);

    const totalBilled =
      postedSales.reduce((acc, sale) => acc + Number(sale.total || 0), 0) +
      completedRepairs.reduce((acc, repair) => acc + Number(repair.invoice_amount ?? repair.estimated_cost ?? 0), 0);
    const collectionRate = totalBilled > 0 ? clamp((totalBilled - outstandingValue) / totalBilled, 0, 1) : 1;

    const stockHealthyRatio =
      inventoryRows.length > 0
        ? clamp((inventoryRows.length - lowStockItems.length) / inventoryRows.length, 0, 1)
        : 1;
    const marginRatio = totalRevenue > 0 ? clamp(grossProfit / totalRevenue, 0, 1) : 0;

    const healthScore = Math.round(clamp(marginRatio * 35 + stockHealthyRatio * 30 + collectionRate * 35, 0, 100));
    const monthlyTarget = Math.max(lastMonthRevenue * 1.12, 250000);
    const goalProgress = monthlyTarget > 0 ? clamp((monthRevenue / monthlyTarget) * 100, 0, 160) : 0;

    const todayRevenue = dailyRevenue[todayKey] || 0;
    const yesterdayRevenue = dailyRevenue[yesterdayKey] || 0;

    const salesTrend = daySeries(30);
    for (let i = 0; i < salesTrend.length; i += 1) {
      salesTrend[i].revenue = Number(dailyRevenue[salesTrend[i].dayKey] || 0);
      const compareDay = addDays(new Date(`${salesTrend[i].dayKey}T00:00:00`), -30);
      salesTrend[i].compare = Number(dailyRevenue[toDayKey(compareDay)] || 0);
    }

    const monthKeysForBars = [];
    for (let i = 5; i >= 0; i -= 1) {
      const date = new Date(today.getFullYear(), today.getMonth() - i, 1);
      const key = toMonthKey(date);
      if (!monthKeysForBars.includes(key)) monthKeysForBars.push(key);
    }

    const repairVsProductData = monthKeysForBars.map((key) => {
      const [year, month] = key.split("-").map(Number);
      return {
        month: MONTH_LABEL.format(new Date(year, month - 1, 1)),
        product: Number(months[key]?.product_income || 0),
        repair: Number(months[key]?.repair_income || 0),
      };
    });

    const paymentBreakdown = Object.entries(paymentBreakdownMap)
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value);

    const topProducts = Object.values(
      movementRows.reduce((acc, movement) => {
        const sold = isSold(movement.movement_type);
        if (!sold && !isReturned(movement.movement_type)) return acc;
        const name = movement.item_name || `Item #${movement.item_id}`;
        if (!acc[name]) acc[name] = { name, units: 0 };
        const qty = Math.abs(Number(movement.quantity || 0));
        acc[name].units += sold ? qty : -qty;
        return acc;
      }, {}),
    )
      .filter((row) => row.units > 0)
      .sort((a, b) => b.units - a.units)
      .slice(0, 5);

    const monthStart = new Date(today.getFullYear(), today.getMonth(), 1);
    const daysInMonth = new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate();
    const heatmapCells = [];
    let maxIncome = 0;
    for (let day = 1; day <= daysInMonth; day += 1) {
      const date = new Date(today.getFullYear(), today.getMonth(), day);
      const value = Number(dailyRevenue[toDayKey(date)] || 0);
      if (value > maxIncome) maxIncome = value;
      heatmapCells.push({ day, value });
    }

    const currentYear = today.getFullYear();
    const prevYear = currentYear - 1;
    const monthlyGrowthData = Array.from({ length: 12 }, (_, index) => {
      const monthIndex = index + 1;
      const currentKey = `${currentYear}-${String(monthIndex).padStart(2, "0")}`;
      const previousKey = `${prevYear}-${String(monthIndex).padStart(2, "0")}`;
      return {
        month: MONTH_LABEL.format(new Date(currentYear, index, 1)),
        current: months[currentKey]?.income || 0,
        previous: months[previousKey]?.income || 0,
      };
    });

    const todayTransactions = salesRows
      .filter((sale) => toDayKey(sale.created_at) === todayKey)
      .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
      .slice(0, 10)
      .map((sale) => ({
        id: sale.id,
        invoice: sale.invoice_no || `INV-${String(sale.id).padStart(5, "0")}`,
        type: sale.is_return ? "Return" : "Sale",
        amount: Number(sale.total || 0),
        cashier: sale.cashier || "-",
      }));

    const pendingRepairsToday = (repairTicketRows.length ? repairTicketRows : repairRows)
      .filter((repair) => toDayKey(repair.created_at) === todayKey && !isCompletedRepair(repair.status))
      .slice(0, 10)
      .map((repair) => ({
        id: repair.id,
        device: repair.device || repair.device_model || "Unknown",
        technician: repair.technician || "Unassigned",
        status: repair.status || "Pending",
        eta: repair.estimated_completion ? DAY_LABEL.format(new Date(repair.estimated_completion)) : "Not set",
      }));

    const lowStockAlerts = lowStockItems
      .sort((a, b) => Number(a.quantity || 0) - Number(b.quantity || 0))
      .slice(0, 10)
      .map((item) => ({
        id: item.id,
        product: item.name,
        qty: Number(item.quantity || 0),
        threshold: Number(item.low_stock_threshold || 5),
      }));

    const delayedRepairsCount = repairRows.filter((repair) => {
      if (isCompletedRepair(repair.status)) return false;
      if (repair.estimated_completion) {
        const eta = new Date(repair.estimated_completion);
        return !Number.isNaN(eta.getTime()) && eta < today;
      }
      const created = toDate(repair.created_at);
      if (!created) return false;
      return (today - created) / (1000 * 60 * 60 * 24) > 3;
    }).length;

    const systemAlerts = [
      {
        id: "payments",
        title: "Overdue Payments",
        message: `${money(outstandingValue)} pending across ${outstandingCustomers} customers`,
        tone: outstandingValue > 0 ? "amber" : "green",
      },
      {
        id: "stock",
        title: "Out-of-Stock Items",
        message: `${outOfStockItems.length} products require immediate restock`,
        tone: outOfStockItems.length > 0 ? "red" : "green",
      },
      {
        id: "repairs",
        title: "Delayed Repairs",
        message: `${delayedRepairsCount} tickets are beyond ETA or aging`,
        tone: delayedRepairsCount > 0 ? "amber" : "green",
      },
    ];

    const notificationAlerts = [...notificationsRows]
      .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
      .slice(0, 4)
      .map((alert) => ({
        id: `n-${alert.id}`,
        title: alert.title || "System Notification",
        message: alert.message || "",
        tone: alert.is_read ? "slate" : "amber",
      }));

    return {
      totalRevenue,
      monthRevenue,
      monthNet,
      grossProfit,
      todayRevenue,
      yesterdayRevenue,
      lastMonthRevenue,
      monthMargin,
      outstandingValue,
      outstandingCustomers,
      monthProduct: thisMonth.product_income,
      monthRepair: thisMonth.repair_income,
      monthExpenses,
      inventoryValue,
      inventorySkuCount: inventoryRows.length,
      repairsDoneMonth: completedRepairs.filter(
        (repair) => toMonthKey(repair.delivered_at || repair.created_at) === currentMonthKey,
      ).length,
      invoicesMonth: postedSales.filter((sale) => toMonthKey(sale.created_at) === currentMonthKey).length,
      lowStockCount: lowStockItems.length,
      healthScore,
      marginRatio,
      stockHealthyRatio,
      collectionRate,
      monthlyTarget,
      goalProgress,
      salesTrend,
      repairVsProductData,
      paymentBreakdown,
      topProducts,
      heatmapCells,
      maxIncome,
      monthStart,
      monthlyGrowthData,
      todayTransactions,
      pendingRepairsToday,
      lowStockAlerts,
      systemAlerts,
      notificationAlerts,
      delayedRepairsCount,
    };
  }, [inventoryRows, movementRows, notificationsRows, purchaseRows, repairRows, repairTicketRows, salesRows, summary]);

  useEffect(() => {
    if (!onOverviewComputed) return;
    onOverviewComputed({
      totalRevenue: analytics.totalRevenue,
      monthRevenue: analytics.monthRevenue,
      monthNet: analytics.monthNet,
      outstandingValue: analytics.outstandingValue,
      healthScore: analytics.healthScore,
      lowStockCount: analytics.lowStockCount,
      delayedRepairsCount: analytics.delayedRepairsCount,
      goalProgress: analytics.goalProgress,
    });
  }, [analytics, onOverviewComputed]);

  const todayTrend = compareLabel(analytics.todayRevenue, analytics.yesterdayRevenue, "yesterday");
  const monthTrend = compareLabel(analytics.monthRevenue, analytics.lastMonthRevenue, "last month");

  return (
    <>
      <SectionCard
        title="Overview Controls"
        subtitle="Live analytics health and comparison settings"
        right={
          <div className="flex items-center gap-2">
            <Badge tone="sky">
              <Clock3 size={12} />{" "}
              {clockNow.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
            </Badge>
            <Badge tone="slate">
              Last updated {lastUpdated.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
            </Badge>
          </div>
        }
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            className={`btn btn-sm ${comparisonMode ? "btn-primary" : "btn-secondary"}`}
            onClick={() => setComparisonMode((prev) => !prev)}
          >
            Comparison Mode {comparisonMode ? "On" : "Off"}
          </button>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => navigate("/pos")}>
              <ShoppingCart size={14} /> New Sale
            </Button>
            <Button size="sm" variant="secondary" onClick={() => navigate("/repairs")}>
              <Wrench size={14} /> New Repair
            </Button>
            <Button size="sm" variant="secondary" onClick={() => navigate("/financials")}>
              <Wallet size={14} /> Add Expense
            </Button>
          </div>
        </div>
      </SectionCard>

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
        <KpiCard
          title="Total Revenue Today"
          value={money(analytics.todayRevenue)}
          icon={<TrendingUp size={18} />}
          hint={<MetricHint hint={todayTrend.text} className={todayTrend.className} />}
        />
        <KpiCard
          title="Total Revenue This Month"
          value={money(analytics.monthRevenue)}
          icon={<Receipt size={18} />}
          tone="green"
          hint={<MetricHint hint={monthTrend.text} className={monthTrend.className} />}
        />
        <KpiCard
          title="Net Profit (Month)"
          value={money(analytics.monthNet)}
          icon={<ArrowUpRight size={18} />}
          tone="indigo"
          hint={`${analytics.monthMargin.toFixed(1)}% margin`}
        />
        <KpiCard
          title="Outstanding Balances"
          value={money(analytics.outstandingValue)}
          icon={<HandCoins size={18} />}
          tone="amber"
          hint={`${analytics.outstandingCustomers} customers`}
        />
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
        <KpiCard
          title="Repair Revenue (Month)"
          value={money(analytics.monthRepair)}
          icon={<Wrench size={18} />}
          tone="sky"
          hint={`${analytics.repairsDoneMonth} repairs done`}
        />
        <KpiCard
          title="Product Sales Revenue"
          value={money(analytics.monthProduct)}
          icon={<ShoppingCart size={18} />}
          tone="green"
          hint={`${analytics.invoicesMonth} invoices`}
        />
        <KpiCard
          title="Total Expenses (Month)"
          value={money(analytics.monthExpenses)}
          icon={<ArrowDownRight size={18} />}
          tone="red"
          hint="Recorded expenses"
        />
        <KpiCard
          title="Inventory Value"
          value={money(analytics.inventoryValue)}
          icon={<Boxes size={18} />}
          tone="indigo"
          hint={`${analytics.inventorySkuCount} SKUs`}
        />
      </div>

      <ChartCard
        title="Sales Trend (30 Days)"
        subtitle="Combined product + repair revenue"
        empty={!analytics.salesTrend.some((row) => row.revenue > 0 || (comparisonMode && row.compare > 0))}
        emptyTitle="No sales recorded in the last 30 days"
        emptyText="Completed POS invoices and delivered repairs will populate this trend."
        legend={
          <ChartLegend
            items={[
              { label: "Current 30 days", color: CHART_THEME.primary },
              ...(comparisonMode ? [{ label: "Previous 30 days", color: CHART_THEME.slate, dashed: true }] : []),
            ]}
          />
        }
      >
        <div className="h-[300px] min-w-0">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={analytics.salesTrend} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
              <ChartGradientDefs
                gradients={[
                  { id: "overviewSalesGrad", color: CHART_THEME.primary, topOpacity: 0.28, bottomOpacity: 0.01 },
                ]}
              />
              <CartesianGrid {...CHART_GRID_PROPS} />
              <XAxis dataKey="label" {...CHART_XAXIS_PROPS} minTickGap={22} />
              <YAxis {...CHART_YAXIS_PROPS} width={64} tickFormatter={formatCompact} />
              <Tooltip
                cursor={CHART_CURSOR_LINE}
                content={<ChartTooltip valueFormatter={money} />}
              />
              {comparisonMode && (
                <Area
                  type="monotone"
                  dataKey="compare"
                  stroke={CHART_THEME.slate}
                  fill="none"
                  strokeWidth={1.75}
                  strokeDasharray="4 4"
                  dot={false}
                  name="Previous 30 days"
                  isAnimationActive={false}
                />
              )}
              <Area
                type="monotone"
                dataKey="revenue"
                stroke={CHART_THEME.primary}
                fill="url(#overviewSalesGrad)"
                strokeWidth={2.5}
                dot={false}
                activeDot={{ r: 5, fill: CHART_THEME.primary, strokeWidth: 2, stroke: "var(--surface-card)" }}
                name="Current 30 days"
                isAnimationActive={false}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </ChartCard>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-3">
        <ChartCard
          className="xl:col-span-8"
          title="Repair vs Product Revenue"
          subtitle="Monthly split (stacked)"
          empty={!analytics.repairVsProductData.some((row) => row.product > 0 || row.repair > 0)}
          emptyTitle="No monthly revenue breakdown yet"
          emptyText="Product sales and repair revenue will stack here month by month."
          legend={
            <ChartLegend
              items={[
                { label: "Product", color: CHART_THEME.primary },
                { label: "Repair", color: CHART_THEME.success },
              ]}
            />
          }
        >
          <div className="h-[280px] min-w-0">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={analytics.repairVsProductData} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
                <CartesianGrid {...CHART_GRID_PROPS} />
                <XAxis dataKey="month" {...CHART_XAXIS_PROPS} />
                <YAxis {...CHART_YAXIS_PROPS} width={64} tickFormatter={formatCompact} />
                <Tooltip cursor={CHART_CURSOR_BAR} content={<ChartTooltip valueFormatter={money} showTotal />} />
                <Bar dataKey="product" stackId="rev" fill={CHART_THEME.primary} radius={[0, 0, 0, 0]} maxBarSize={32} name="Product" isAnimationActive={false} />
                <Bar dataKey="repair" stackId="rev" fill={CHART_THEME.success} radius={[5, 5, 0, 0]} maxBarSize={32} name="Repair" isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </ChartCard>

        <ChartCard
          className="xl:col-span-4"
          title="Payment Method Breakdown"
          subtitle="Cash / Card / Credit and others"
          empty={!analytics.paymentBreakdown.some((row) => row.value > 0)}
          emptyCompact
          emptyTitle="No payment breakdown"
          emptyText="Payment mix will appear once invoices are recorded."
        >
          <div className="space-y-4">
            <div className="h-[190px] min-w-0">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={analytics.paymentBreakdown}
                    dataKey="value"
                    nameKey="name"
                    innerRadius={54}
                    outerRadius={80}
                    paddingAngle={2}
                    stroke="none"
                    isAnimationActive={false}
                  >
                    {analytics.paymentBreakdown.map((entry, index) => (
                      <Cell key={entry.name} fill={PIE_COLORS[index % PIE_COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip content={<ChartTooltip valueFormatter={money} />} />
                </PieChart>
              </ResponsiveContainer>
            </div>
            <HorizontalBarList
              items={analytics.paymentBreakdown.slice(0, 5).map((row, index) => ({
                label: row.name,
                value: row.value,
                color: PIE_COLORS[index % PIE_COLORS.length],
              }))}
              formatValue={money}
            />
          </div>
        </ChartCard>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-3">
        <ChartCard
          className="xl:col-span-5"
          title="Top 5 Products"
          subtitle="By sold units"
          empty={!analytics.topProducts.some((row) => row.units > 0)}
          emptyCompact
          emptyTitle="No product sales yet"
          emptyText="Top-selling products by unit volume will rank here."
        >
          <HorizontalBarList
            items={analytics.topProducts.map((row, index) => ({
              label: row.name,
              value: row.units,
              color: PIE_COLORS[index % PIE_COLORS.length],
            }))}
            formatValue={(value) => `${Number(value || 0).toLocaleString()} units`}
            showShare={false}
          />
        </ChartCard>

        <ChartCard className="xl:col-span-7" title="Daily Income Heatmap" subtitle="Calendar view for the current month">
          <div className="grid grid-cols-7 gap-1.5">
            {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((name) => (
              <p key={name} className="text-[10px] font-semibold text-slate-500 dark:text-slate-400 text-center uppercase tracking-wide">
                {name}
              </p>
            ))}
            {Array.from({ length: analytics.monthStart.getDay() }).map((_, index) => (
              <div key={`gap-${index}`} className="h-14 rounded-lg border border-transparent" />
            ))}
            {analytics.heatmapCells.map((cell) => {
              const intensity = analytics.maxIncome > 0 ? cell.value / analytics.maxIncome : 0;
              const bg = cell.value > 0
                ? `rgba(99, 102, 241, ${0.14 + intensity * 0.52})`
                : "transparent";
              return (
                <div
                  key={`cell-${cell.day}`}
                  className="h-14 rounded-lg border border-slate-200/80 bg-slate-50/60 p-1.5 dark:border-white/[0.08] dark:bg-white/[0.02]"
                  style={cell.value > 0 ? { backgroundColor: bg } : undefined}
                  title={`${cell.day}: ${money(cell.value)}`}
                >
                  <p className="text-[11px] font-semibold tabular-nums text-slate-800 dark:text-slate-100">{cell.day}</p>
                  <p className="text-[10px] tabular-nums text-slate-900 dark:text-white truncate">{cell.value > 0 ? formatCompact(cell.value) : "—"}</p>
                </div>
              );
            })}
          </div>
        </ChartCard>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-3">
        <ChartCard
          className="xl:col-span-8"
          title="Monthly Growth"
          subtitle="Current year vs previous year overlay"
          empty={!analytics.monthlyGrowthData.some((row) => row.current > 0 || row.previous > 0)}
          emptyTitle="No yearly growth data yet"
          emptyText="Monthly revenue comparison across years will appear here."
          legend={
            <ChartLegend
              items={[
                { label: "Current Year", color: CHART_THEME.success },
                { label: "Previous Year", color: CHART_THEME.ai, dashed: true },
              ]}
            />
          }
        >
          <div className="h-[260px] min-w-0">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={analytics.monthlyGrowthData} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
                <CartesianGrid {...CHART_GRID_PROPS} />
                <XAxis dataKey="month" {...CHART_XAXIS_PROPS} />
                <YAxis {...CHART_YAXIS_PROPS} width={64} tickFormatter={formatCompact} />
                <Tooltip cursor={CHART_CURSOR_LINE} content={<ChartTooltip valueFormatter={money} />} />
                <Line type="monotone" dataKey="current" stroke={CHART_THEME.success} strokeWidth={2.4} dot={false} activeDot={{ r: 5 }} name="Current Year" isAnimationActive={false} />
                <Line
                  type="monotone"
                  dataKey="previous"
                  stroke={CHART_THEME.ai}
                  strokeWidth={2}
                  strokeDasharray="4 4"
                  dot={false}
                  activeDot={{ r: 4 }}
                  name="Previous Year"
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </ChartCard>

        <SectionCard className="xl:col-span-4" title="Business Health Score" subtitle="Profit margin, stock levels, payment collection">
          <div className="space-y-3">
            <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3 dark:border-white/[0.08] dark:bg-white/[0.03]">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Health Index</p>
              <p className="mt-1 text-3xl font-bold tabular-nums text-slate-900 dark:text-white">{analytics.healthScore}<span className="text-base font-medium text-slate-500 dark:text-slate-400">/100</span></p>
            </div>

            {[
              { label: "Profit Margin", value: analytics.marginRatio * 100, color: CHART_THEME.primary },
              { label: "Stock Health", value: analytics.stockHealthyRatio * 100, color: CHART_THEME.success },
              { label: "Collection Rate", value: analytics.collectionRate * 100, color: CHART_THEME.info },
            ].map((item) => (
              <div key={item.label}>
                <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-300">
                  <span>{item.label}</span>
                  <span className="font-semibold tabular-nums text-slate-900 dark:text-white">{item.value.toFixed(1)}%</span>
                </div>
                <div className="mt-1.5 h-2 rounded-full bg-slate-200 dark:bg-white/[0.08]">
                  <div className="h-2 rounded-full transition-[width] duration-300" style={{ width: `${clamp(item.value, 0, 100)}%`, backgroundColor: item.color }} />
                </div>
              </div>
            ))}
          </div>
        </SectionCard>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-3">
        <SectionCard className="xl:col-span-6" title="Goal Tracker" subtitle="Monthly revenue target vs actual">
          <div className="space-y-2.5">
            <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-300">
              <span>Target <strong className="tabular-nums text-slate-900 dark:text-white">{money(analytics.monthlyTarget)}</strong></span>
              <span className="font-semibold tabular-nums text-slate-900 dark:text-white">{clamp(analytics.goalProgress, 0, 100).toFixed(1)}%</span>
            </div>
            <div className="h-2.5 rounded-full bg-slate-200 dark:bg-white/[0.08] overflow-hidden">
              <div
                className="h-2.5 rounded-full bg-indigo-500 transition-[width] duration-300"
                style={{ width: `${clamp(analytics.goalProgress, 0, 100)}%` }}
              />
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Actual this month: <span className="font-semibold tabular-nums text-slate-900 dark:text-white">{money(analytics.monthRevenue)}</span>
            </p>
          </div>
        </SectionCard>

        <SectionCard className="xl:col-span-6" title="Announcements & Alerts" subtitle="Overdue payments, stock risk, and repair delays">
          <div className="space-y-2">
            {[...analytics.systemAlerts, ...analytics.notificationAlerts].slice(0, 7).map((alert) => (
              <div key={alert.id} className="rounded-xl border border-slate-200/80 bg-slate-50/60 px-3 py-2.5 dark:border-white/[0.07] dark:bg-white/[0.02]">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">{alert.title}</p>
                  <Badge tone={alert.tone || "slate"}>{alert.tone === "red" ? "Critical" : "Info"}</Badge>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">{alert.message}</p>
              </div>
            ))}
          </div>
        </SectionCard>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-3">
        <SectionCard title="Today's Transactions" subtitle="Last 10 invoices">
          <CompactTable
            columns={[
              { label: "ID", value: "invoice" },
              { label: "Type", value: "type" },
              { label: "Amount", value: (row) => money(row.amount) },
              { label: "Cashier", value: "cashier" },
            ]}
            rows={analytics.todayTransactions}
            emptyLabel="No invoices for today."
          />
        </SectionCard>

        <SectionCard title="Pending Repairs (Today)" subtitle="Device, technician, status, ETA">
          <CompactTable
            columns={[
              { label: "Device", value: "device" },
              { label: "Tech", value: "technician" },
              {
                label: "Status",
                value: (row) => (
                  <Badge
                    tone={
                      String(row.status || "").toLowerCase().includes("waiting")
                        ? "amber"
                        : String(row.status || "").toLowerCase().includes("diagn")
                          ? "indigo"
                          : "sky"
                    }
                  >
                    {row.status}
                  </Badge>
                ),
              },
              { label: "ETA", value: "eta" },
            ]}
            rows={analytics.pendingRepairsToday}
            emptyLabel="No pending repairs created today."
          />
        </SectionCard>

        <SectionCard title="Low Stock Alerts" subtitle="Qty remaining vs threshold">
          <CompactTable
            columns={[
              { label: "Product", value: "product" },
              { label: "Qty", value: (row) => row.qty.toLocaleString() },
              { label: "Threshold", value: (row) => row.threshold.toLocaleString() },
            ]}
            rows={analytics.lowStockAlerts}
            emptyLabel="No low stock items."
          />
        </SectionCard>
      </div>
    </>
  );
}


