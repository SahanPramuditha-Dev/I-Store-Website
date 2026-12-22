import { useEffect, useMemo, useState } from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  Pie,
  PieChart,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  BarChart3,
  Calculator,
  DollarSign,
  HandCoins,
  Percent,
  TrendingUp,
  Wallet,
  Sparkles,
  ArrowUpRight,
  ShieldAlert,
  Loader2,
} from "lucide-react";
import api from "../../../lib/api";
import { toLocalIsoDate } from "../../../lib/dateParser";
import { groupDays, marginOf, monthOf, sumDays } from "../../../lib/profit";
import AppModal from "../../../components/layout/AppModal";
import { Badge, KpiCard, SectionCard, Table, Select } from "../../../components/UI";

const MONEY_LOCALE = "en-LK";
const MONTH_LABEL = new Intl.DateTimeFormat("en-US", { month: "short" });
const MONTH_YEAR_LABEL = new Intl.DateTimeFormat("en-US", { month: "short", year: "2-digit" });
const EXPENSE_COLORS = ["var(--chart-1)", "var(--chart-4)", "var(--chart-2)", "var(--chart-3)"];

function money(value) {
  return `LKR ${Math.round(Number(value || 0)).toLocaleString(MONEY_LOCALE)}`;
}

function toDate(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function toMonthKey(value) {
  const date = toDate(value);
  if (!date) return "";
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function parseDateInput(value, endExclusive = false) {
  if (!value) return null;
  const date = toDate(`${value}T00:00:00`);
  if (!date) return null;
  if (!endExclusive) return date;
  const cloned = new Date(date);
  cloned.setDate(cloned.getDate() + 1);
  return cloned;
}

function endOfDay(dateLike) {
  const date = toDate(dateLike);
  if (!date) return null;
  const cloned = new Date(date);
  cloned.setHours(23, 59, 59, 999);
  return cloned;
}

function startOfMonth(dateLike) {
  const date = toDate(dateLike);
  if (!date) return null;
  return new Date(date.getFullYear(), date.getMonth(), 1);
}

function startOfQuarter(dateLike) {
  const date = toDate(dateLike);
  if (!date) return null;
  const quarterStartMonth = Math.floor(date.getMonth() / 3) * 3;
  return new Date(date.getFullYear(), quarterStartMonth, 1);
}

function startOfYear(dateLike) {
  const date = toDate(dateLike);
  if (!date) return null;
  return new Date(date.getFullYear(), 0, 1);
}

function withinRange(value, start, endExclusive) {
  const date = toDate(value);
  if (!date) return false;
  if (start && date < start) return false;
  if (endExclusive && date >= endExclusive) return false;
  return true;
}

function shiftYear(monthKey, yearOffset) {
  const [year, month] = monthKey.split("-").map(Number);
  return `${year + yearOffset}-${String(month).padStart(2, "0")}`;
}

function classifyExpenseCategory(row) {
  const text = `${row.category || ""} ${row.description || ""} ${row.note || ""} ${row.po_number || ""}`.toLowerCase();
  if (text.includes("rent") || text.includes("lease")) return "Rent";
  if (text.includes("salary") || text.includes("wage") || text.includes("payroll") || text.includes("staff")) return "Salaries";
  if (text.includes("utility") || text.includes("electric") || text.includes("water") || text.includes("internet") || text.includes("phone")) return "Utilities";
  return "Miscellaneous";
}

function monthSpanFromRange(start, end) {
  const startDate = startOfMonth(start);
  const endDate = startOfMonth(end);
  if (!startDate || !endDate || startDate > endDate) return [];
  const rows = [];
  const cursor = new Date(startDate);
  while (cursor <= endDate) {
    rows.push(new Date(cursor));
    cursor.setMonth(cursor.getMonth() + 1);
  }
  return rows;
}

function monthSpanRolling(endDate, count) {
  const endMonth = startOfMonth(endDate);
  if (!endMonth) return [];
  const rows = [];
  for (let i = count - 1; i >= 0; i -= 1) {
    const date = new Date(endMonth.getFullYear(), endMonth.getMonth() - i, 1);
    rows.push(date);
  }
  return rows;
}

function allocationRatios(productRevenue, repairRevenue) {
  const total = Number(productRevenue || 0) + Number(repairRevenue || 0);
  if (total <= 0) return { salesShare: 0.5, repairShare: 0.5 };
  return {
    salesShare: Number(productRevenue || 0) / total,
    repairShare: Number(repairRevenue || 0) / total,
  };
}

function MiniTable({ columns, rows, emptyLabel = "No records found." }) {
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
                  {typeof col.value === "function" ? col.value(row, index) : row[col.value]}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </Table>
    </div>
  );
}

export default function ProfitLossReportsContent({
  salesRows,
  profitDays,
  countedExpenses,
  dateFrom,
  dateTo,
  onPrepared,
}) {
  const [periodPreset, setPeriodPreset] = useState("month");
  const [categoryFilter, setCategoryFilter] = useState("both");
  const [scenarioExpensePct, setScenarioExpensePct] = useState(10);
  const [previousYearCompare, setPreviousYearCompare] = useState(false);

  // AI Financial Forecast & Profit Predictor
  const [showForecastModal, setShowForecastModal] = useState(false);
  const [forecastLoading, setForecastLoading] = useState(false);
  const [forecastData, setForecastData] = useState(null);

  const fetchAIFinancialForecast = async () => {
    setShowForecastModal(true);
    setForecastLoading(true);
    try {
      const res = await api.get("/api/ai/financial-forecast");
      setForecastData(res.data);
    } catch (err) {
      console.error("Failed to generate AI financial forecast:", err);
    } finally {
      setForecastLoading(false);
    }
  };

  const referenceDate = useMemo(() => {
    return toDate(dateTo) || new Date();
  }, [dateTo]);

  const activeRange = useMemo(() => {
    if (periodPreset === "custom") {
      return {
        start: parseDateInput(dateFrom),
        endExclusive: parseDateInput(dateTo, true),
      };
    }
    if (periodPreset === "month") {
      const start = startOfMonth(referenceDate);
      const endExclusive = new Date(referenceDate);
      endExclusive.setDate(endExclusive.getDate() + 1);
      return { start, endExclusive };
    }
    if (periodPreset === "quarter") {
      const start = startOfQuarter(referenceDate);
      const endExclusive = new Date(referenceDate);
      endExclusive.setDate(endExclusive.getDate() + 1);
      return { start, endExclusive };
    }
    const start = startOfYear(referenceDate);
    const endExclusive = new Date(referenceDate);
    endExclusive.setDate(endExclusive.getDate() + 1);
    return { start, endExclusive };
  }, [dateFrom, dateTo, periodPreset, referenceDate]);

  const filteredSales = useMemo(() => {
    return salesRows.filter(
      (sale) =>
        !sale.is_voided &&
        !sale.is_return &&
        withinRange(sale.created_at, activeRange.start, activeRange.endExclusive),
    );
  }, [activeRange.endExclusive, activeRange.start, salesRows]);

  const analytics = useMemo(() => {
    const firstDay = activeRange.start ? toLocalIsoDate(activeRange.start) : "";
    const lastDay = activeRange.endExclusive
      ? toLocalIsoDate(new Date(activeRange.endExclusive.getTime() - 1))
      : "9999";
    const totals = sumDays(profitDays, firstDay, lastDay);
    const productRevenue = totals.product_income;
    const repairRevenue = totals.repair_income;
    // A returned product gives its cost back when it goes on sale again.
    const productCogs = totals.product_cost - totals.cost_returned;
    const repairCogs = totals.repair_cost;

    const expenseBreakdown = countedExpenses.filter((row) => row.date >= firstDay && row.date <= lastDay).reduce(
      (acc, row) => {
        const category = classifyExpenseCategory(row);
        acc[category] += Number(row.amount || 0);
        return acc;
      },
      { Rent: 0, Salaries: 0, Utilities: 0, Miscellaneous: 0 },
    );

    const { income: totalRevenue, cost: totalCogs, gross_profit: grossProfit, expenses: totalExpenses, profit: netProfit } = totals;
    const profitMargin = totalRevenue > 0 ? (netProfit / totalRevenue) * 100 : 0;

    const { salesShare, repairShare } = allocationRatios(productRevenue, repairRevenue);
    const expensesAllocatedSales = totalExpenses * salesShare;
    const expensesAllocatedRepairs = totalExpenses * repairShare;

    const breakEvenPoint = totalRevenue > 0 && grossProfit > 0
      ? totalExpenses / (grossProfit / totalRevenue)
      : 0;

    const monthRow = (key) => {
      const row = months[key] || sumDays([]);
      return {
        monthKey: key,
        monthLabel: MONTH_YEAR_LABEL.format(new Date(`${key}-01T00:00:00`)),
        totalRevenue: row.income,
        totalCogs: row.cost,
        grossProfit: row.gross_profit,
        expenses: row.expenses,
        netProfit: row.profit,
        marginPct: marginOf(row),
      };
    };
    const months = groupDays(profitDays, monthOf);
    const monthlyRows = monthSpanFromRange(activeRange.start, endOfDay(referenceDate)).map((date) => monthRow(toMonthKey(date)));

    const rollingMonths = monthSpanRolling(referenceDate, 12);
    const rollingRows = rollingMonths.map((date) => monthRow(toMonthKey(date)));

    const revenueExpenseRows = rollingRows.map((row) => ({
      month: row.monthLabel,
      revenue: row.totalRevenue || 0,
      expenses: row.expenses || 0,
      prevRevenue: previousYearCompare ? months[shiftYear(row.monthKey, -1)]?.income || 0 : 0,
    }));

    const grossNetRows = rollingRows.map((row) => ({
      month: row.monthLabel,
      gross: row.grossProfit || 0,
      net: row.netProfit || 0,
    }));

    const expensePie = Object.entries(expenseBreakdown).map(([name, value]) => ({
      name,
      value,
    }));

    const productMargins = {};
    filteredSales.forEach((sale) => {
      (sale.lines || []).forEach((line) => {
        const key = line.item_name || `Item #${line.item_id}`;
        if (!productMargins[key]) {
          productMargins[key] = { product: key, revenue: 0, cost: 0, profit: 0 };
        }
        productMargins[key].revenue += Number(line.line_revenue || 0);
        productMargins[key].cost += Number(line.line_cost || 0);
        productMargins[key].profit += Number(line.line_profit || 0);
      });
    });

    const marginDistributionRows = Object.values(productMargins)
      .map((row) => ({
        ...row,
        marginPct: row.revenue > 0 ? (row.profit / row.revenue) * 100 : 0,
      }))
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 25);

    const yearSoFar = sumDays(profitDays, toLocalIsoDate(startOfYear(referenceDate)), toLocalIsoDate(referenceDate));
    const ytdRevenue = yearSoFar.income;
    const ytdNet = yearSoFar.profit;

    const scenarioIncreasedExpenses = totalExpenses * (1 + Number(scenarioExpensePct || 0) / 100);
    const scenarioNetProfit = grossProfit - scenarioIncreasedExpenses;

    const statementRows = [
      { line: "REVENUE", amount: null, kind: "header" },
      { line: "Product Sales", amount: productRevenue },
      { line: "Repairs", amount: repairRevenue },
      { line: "Less Refunds", amount: -totals.refunds },
      ...(totals.points_used ? [{ line: "Less Loyalty Points Used", amount: -totals.points_used }] : []),
      { line: "Less Tax Collected", amount: -totals.tax },
      { line: "Income After Tax", amount: totalRevenue - totals.tax, kind: "total" },
      { line: "COST OF GOODS SOLD", amount: null, kind: "header" },
      { line: "Product Purchase Cost", amount: productCogs },
      { line: "Spare Parts Cost", amount: repairCogs },
      { line: "Total COGS", amount: totalCogs, kind: "total" },
      { line: "Gross Profit", amount: grossProfit, kind: "total" },
      { line: "OPERATING EXPENSES", amount: null, kind: "header" },
      { line: "Rent", amount: expenseBreakdown.Rent },
      { line: "Salaries", amount: expenseBreakdown.Salaries },
      { line: "Utilities", amount: expenseBreakdown.Utilities },
      { line: "Miscellaneous", amount: expenseBreakdown.Miscellaneous },
      { line: "Total Expenses", amount: totalExpenses, kind: "total" },
      { line: "NET PROFIT / (LOSS)", amount: netProfit, kind: "net" },
      ...(totals.pending_expenses > 0 ? [{ line: "Expenses waiting for approval (not counted)", amount: totals.pending_expenses }] : []),
      { line: "Profit Margin", amount: `${profitMargin.toFixed(2)}%`, kind: "net" },
    ];

    const salesView = {
      revenue: productRevenue - totals.refunds, tax: totals.tax * salesShare, cogs: productCogs, expenses: expensesAllocatedSales,
    };
    const repairsView = {
      revenue: repairRevenue, tax: totals.tax * repairShare, cogs: repairCogs, expenses: expensesAllocatedRepairs,
    };
    const categorySplitRows = [
      {
        department: "Sales Department",
        revenue: salesView.revenue,
        cogs: salesView.cogs,
        net: salesView.revenue - salesView.tax - salesView.cogs - salesView.expenses,
      },
      {
        department: "Repairs Department",
        revenue: repairsView.revenue,
        cogs: repairsView.cogs,
        net: repairsView.revenue - repairsView.tax - repairsView.cogs - repairsView.expenses,
      },
    ];

    const everything = { revenue: totalRevenue, tax: totals.tax, cogs: totalCogs, expenses: totalExpenses };
    const selectedView = { sales: salesView, repairs: repairsView }[categoryFilter] || everything;
    const selectedGross = selectedView.revenue - selectedView.tax - selectedView.cogs;
    const selectedNet = selectedGross - selectedView.expenses;
    const selectedMargin = selectedView.revenue > 0 ? (selectedNet / selectedView.revenue) * 100 : 0;

    return {
      productRevenue,
      repairRevenue,
      totalRevenue,
      productCogs,
      repairCogs,
      totalCogs,
      grossProfit,
      totalExpenses,
      netProfit,
      profitMargin,
      breakEvenPoint,
      expenseBreakdown,
      monthlyRows,
      rollingRows,
      revenueExpenseRows,
      grossNetRows,
      expensePie,
      marginDistributionRows,
      statementRows,
      categorySplitRows,
      ytdRevenue,
      ytdNet,
      scenarioIncreasedExpenses,
      scenarioNetProfit,
      selectedView,
      selectedGross,
      selectedNet,
      selectedMargin,
    };
  }, [
    activeRange.endExclusive,
    activeRange.start,
    categoryFilter,
    filteredSales,
    periodPreset,
    previousYearCompare,
    countedExpenses,
    referenceDate,
    profitDays,
    salesRows,
    scenarioExpensePct,
  ]);

  useEffect(() => {
    if (!onPrepared) return;
    onPrepared({
      exportColumns: [
        { label: "Month", value: "monthLabel" },
        { label: "Revenue", value: (row) => Number(row.totalRevenue || 0) },
        { label: "COGS", value: (row) => Number(row.totalCogs || 0) },
        { label: "Gross Profit", value: (row) => Number(row.grossProfit || 0) },
        { label: "Expenses", value: (row) => Number(row.expenses || 0) },
        { label: "Net Profit", value: (row) => Number(row.netProfit || 0) },
        { label: "Margin %", value: (row) => Number((row.marginPct || 0).toFixed(2)) },
      ],
      exportRows: analytics.monthlyRows,
    });
  }, [analytics.monthlyRows, onPrepared]);

  return (
    <>
      <SectionCard 
        title="P&L Filters & Intelligence" 
        subtitle="Date range mode, category scope, and AI predictive CFO models"
        action={
          <button
            type="button"
            onClick={fetchAIFinancialForecast}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-gradient-to-r from-purple-600/30 to-indigo-600/30 border border-purple-500/40 hover:from-purple-600/40 hover:to-indigo-600/40 text-purple-200 text-xs font-bold transition shadow-lg shadow-purple-500/10"
          >
            <Sparkles size={14} className="text-purple-700 dark:text-purple-300 animate-pulse" />
            AI Financial & Margin Forecast
          </button>
        }
      >
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
          <div className="flex flex-wrap gap-2">
            {["month", "quarter", "year", "custom"].map((preset) => (
              <button
                key={preset}
                type="button"
                className={`btn btn-sm ${periodPreset === preset ? "btn-primary" : "btn-secondary"}`}
                onClick={() => setPeriodPreset(preset)}
              >
                {preset === "month"
                  ? "Month"
                  : preset === "quarter"
                    ? "Quarter"
                    : preset === "year"
                      ? "Year"
                      : "Custom"}
              </button>
            ))}
          </div>

          <Select
            value={categoryFilter}
            onChange={(event) => setCategoryFilter(event.target.value)}
            className="field !py-2 !px-3 !text-xs"
          >
            <option value="both">Sales + Repairs</option>
            <option value="sales">Sales Only</option>
            <option value="repairs">Repairs Only</option>
          </Select>

          <button
            type="button"
            className={`btn btn-sm ${previousYearCompare ? "btn-primary" : "btn-secondary"}`}
            onClick={() => setPreviousYearCompare((prev) => !prev)}
          >
            Previous Year Comparison {previousYearCompare ? "On" : "Off"}
          </button>
        </div>
      </SectionCard>

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
        <KpiCard title="Gross Revenue" value={money(analytics.selectedView.revenue)} icon={<DollarSign size={18} />} />
        <KpiCard title="Total Cost Of Goods (COGS)" value={money(analytics.selectedView.cogs)} icon={<HandCoins size={18} />} tone="amber" />
        <KpiCard title="Gross Profit" value={money(analytics.selectedGross)} icon={<TrendingUp size={18} />} tone="indigo" />
        <KpiCard title="Total Expenses" value={money(analytics.selectedView.expenses)} icon={<Wallet size={18} />} tone="red" />
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
        <KpiCard title="Net Profit" value={money(analytics.selectedNet)} icon={<BarChart3 size={18} />} tone={analytics.selectedNet >= 0 ? "green" : "red"} />
        <KpiCard title="Profit Margin %" value={`${analytics.selectedMargin.toFixed(2)}%`} icon={<Percent size={18} />} tone="sky" />
        <KpiCard title="Break-even Point (Monthly)" value={money(analytics.breakEvenPoint)} icon={<Calculator size={18} />} tone="violet" />
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-3">
        <SectionCard className="xl:col-span-8" title="Revenue vs Expenses" subtitle="Both in LKR on one scale">
          <div className="h-[300px]">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={analytics.revenueExpenseRows}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="rgba(148,163,184,0.08)" />
                <XAxis dataKey="month" tick={{ fill: "#94a3b8", fontSize: 11 }} tickLine={false} axisLine={false} />
                <YAxis
                  yAxisId="left"
                  tick={{ fill: "#94a3b8", fontSize: 11 }}
                  tickLine={false}
                  axisLine={false}
                  width={72}
                  tickFormatter={(value) => `${Math.round(value / 1000)}k`}
                />
                <Tooltip formatter={(value) => money(value)} />
                <Line yAxisId="left" type="monotone" dataKey="revenue" stroke="var(--chart-1)" strokeWidth={2.5} dot={false} />
                <Line yAxisId="left" type="monotone" dataKey="expenses" stroke="var(--chart-4)" strokeWidth={2.5} dot={false} />
                {previousYearCompare && (
                  <Line
                    yAxisId="left"
                    type="monotone"
                    dataKey="prevRevenue"
                    stroke="#a78bfa"
                    strokeWidth={2}
                    strokeDasharray="6 4"
                    dot={false}
                  />
                )}
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </SectionCard>

        <SectionCard className="xl:col-span-4" title="Expense Breakdown">
          <div className="h-[240px]">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={analytics.expensePie} dataKey="value" nameKey="name" innerRadius={55} outerRadius={88} stroke="none">
                  {analytics.expensePie.map((entry, index) => (
                    <Cell key={entry.name} fill={EXPENSE_COLORS[index % EXPENSE_COLORS.length]} />
                  ))}
                </Pie>
                <Tooltip formatter={(value) => money(value)} />
              </PieChart>
            </ResponsiveContainer>
          </div>
          <div className="space-y-1.5">
            {analytics.expensePie.map((row, index) => (
              <div key={row.name} className="flex items-center justify-between text-[11px]">
                <div className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
                  <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: EXPENSE_COLORS[index % EXPENSE_COLORS.length] }} />
                  <span>{row.name}</span>
                </div>
                <span className="font-bold text-slate-900 dark:text-white">{money(row.value)}</span>
              </div>
            ))}
          </div>
        </SectionCard>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-3">
        <SectionCard className="xl:col-span-6" title="Gross vs Net Profit" subtitle="Monthly side-by-side comparison">
          <div className="h-[280px]">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={analytics.grossNetRows}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="rgba(148,163,184,0.08)" />
                <XAxis dataKey="month" tick={{ fill: "#94a3b8", fontSize: 11 }} tickLine={false} axisLine={false} />
                <YAxis
                  tick={{ fill: "#94a3b8", fontSize: 11 }}
                  tickLine={false}
                  axisLine={false}
                  width={72}
                  tickFormatter={(value) => `${Math.round(value / 1000)}k`}
                />
                <Tooltip formatter={(value) => money(value)} />
                <Bar dataKey="gross" fill="var(--chart-3)" radius={[8, 8, 0, 0]} />
                <Bar dataKey="net" fill="var(--chart-2)" radius={[8, 8, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </SectionCard>

        <SectionCard className="xl:col-span-6" title="Profit Trend" subtitle="12-month rolling area">
          <div className="h-[280px]">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={analytics.rollingRows.map((row) => ({ month: row.monthLabel, net: row.netProfit || 0 }))}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="rgba(148,163,184,0.08)" />
                <XAxis dataKey="month" tick={{ fill: "#94a3b8", fontSize: 11 }} tickLine={false} axisLine={false} />
                <YAxis
                  tick={{ fill: "#94a3b8", fontSize: 11 }}
                  tickLine={false}
                  axisLine={false}
                  width={72}
                  tickFormatter={(value) => `${Math.round(value / 1000)}k`}
                />
                <Tooltip formatter={(value) => money(value)} />
                <Area type="monotone" dataKey="net" stroke="var(--chart-1)" fill="rgba(56,189,248,0.25)" strokeWidth={2.5} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </SectionCard>
      </div>

      <SectionCard title="Product Margin Distribution" subtitle="Revenue vs margin%">
        <div className="h-[320px]">
          <ResponsiveContainer width="100%" height="100%">
            <ScatterChart margin={{ left: 20, right: 20 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.08)" />
              <XAxis
                type="number"
                dataKey="revenue"
                name="Revenue"
                tick={{ fill: "#94a3b8", fontSize: 11 }}
                tickFormatter={(value) => `${Math.round(value / 1000)}k`}
              />
              <YAxis type="number" dataKey="marginPct" name="Margin %" tick={{ fill: "#94a3b8", fontSize: 11 }} />
              <Tooltip
                cursor={{ strokeDasharray: "3 3" }}
                formatter={(value, name) =>
                  name === "marginPct" ? `${Number(value).toFixed(2)}%` : money(value)
                }
              />
              <Scatter data={analytics.marginDistributionRows} fill="var(--chart-2)" />
            </ScatterChart>
          </ResponsiveContainer>
        </div>
      </SectionCard>

      <SectionCard title="P&L Statement">
        <div className="overflow-x-auto rounded-xl border border-token-border-subtle dark:border-white/10 bg-surface-ground dark:bg-black/20">
          <table className="table w-full">
            <thead>
              <tr>
                <th>Line Item</th>
                <th>Amount</th>
              </tr>
            </thead>
            <tbody>
              {analytics.statementRows.map((row, index) => (
                <tr key={`${row.line}-${index}`}>
                  <td className={row.kind === "header" ? "font-black text-slate-700 dark:text-slate-200" : row.kind ? "font-bold" : ""}>
                    {row.line}
                  </td>
                  <td className={row.kind === "net" ? "font-black" : row.kind === "total" ? "font-bold" : ""}>
                    {typeof row.amount === "number" ? money(row.amount) : row.amount || "-"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </SectionCard>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-3">
        <SectionCard className="xl:col-span-8" title="Monthly P&L Comparison (12 Months)">
          <MiniTable
            columns={[
              { label: "Month", value: "monthLabel" },
              { label: "Revenue", value: (row) => money(row.totalRevenue) },
              { label: "COGS", value: (row) => money(row.totalCogs) },
              { label: "Gross", value: (row) => money(row.grossProfit) },
              { label: "Expenses", value: (row) => money(row.expenses) },
              { label: "Net", value: (row) => money(row.netProfit) },
              { label: "Margin %", value: (row) => `${Number(row.marginPct || 0).toFixed(2)}%` },
            ]}
            rows={analytics.rollingRows}
            emptyLabel="No monthly rows."
          />
        </SectionCard>

        <SectionCard className="xl:col-span-4" title="Category P&L Split">
          <MiniTable
            columns={[
              { label: "Department", value: "department" },
              { label: "Revenue", value: (row) => money(row.revenue) },
              { label: "COGS", value: (row) => money(row.cogs) },
              { label: "Net", value: (row) => money(row.net) },
            ]}
            rows={analytics.categorySplitRows}
            emptyLabel="No split data."
          />
        </SectionCard>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-3">
        <SectionCard className="xl:col-span-6" title="Scenario Calculator" subtitle="What if expenses increase by X%">
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <input
                type="range"
                min="0"
                max="50"
                value={scenarioExpensePct}
                onChange={(event) => setScenarioExpensePct(Number(event.target.value))}
                className="w-full accent-sky-500"
              />
              <Badge tone="indigo">{scenarioExpensePct}%</Badge>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              <div className="rounded-xl border border-token-border-subtle dark:border-white/10 bg-surface-ground dark:bg-black/20 p-3">
                <p className="text-xs text-slate-500 dark:text-slate-400 uppercase tracking-wider">Scenario Expenses</p>
                <p className="mt-1 text-2xl font-black text-slate-900 dark:text-white">{money(analytics.scenarioIncreasedExpenses)}</p>
              </div>
              <div className="rounded-xl border border-token-border-subtle dark:border-white/10 bg-surface-ground dark:bg-black/20 p-3">
                <p className="text-xs text-slate-500 dark:text-slate-400 uppercase tracking-wider">Scenario Net Profit</p>
                <p className={`mt-1 text-2xl font-black ${analytics.scenarioNetProfit >= 0 ? "text-emerald-700 dark:text-emerald-300" : "text-rose-700 dark:text-rose-300"}`}>
                  {money(analytics.scenarioNetProfit)}
                </p>
              </div>
            </div>
          </div>
        </SectionCard>

        <SectionCard className="xl:col-span-3" title="Break-even Widget">
          <div className="space-y-2">
            <p className="text-xs text-slate-500 dark:text-slate-400">Estimated monthly break-even revenue</p>
            <p className="text-2xl font-black text-slate-900 dark:text-white">{money(analytics.breakEvenPoint)}</p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Based on gross contribution in selected period.
            </p>
          </div>
        </SectionCard>

        <SectionCard className="xl:col-span-3" title="YTD Summary">
          <div className="space-y-2">
            <p className="text-xs text-slate-500 dark:text-slate-400">Year-to-date net result</p>
            <p className={`text-2xl font-black ${analytics.ytdNet >= 0 ? "text-emerald-700 dark:text-emerald-300" : "text-rose-700 dark:text-rose-300"}`}>
              {money(analytics.ytdNet)}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">Revenue {money(analytics.ytdRevenue)}</p>
            <p className="text-xs text-slate-500 dark:text-slate-400">Costs, tax and expenses {money(analytics.ytdRevenue - analytics.ytdNet)}</p>
          </div>
        </SectionCard>
      </div>

      {showForecastModal && (
        <AppModal
          open
          onClose={() => setShowForecastModal(false)}
          title={
            <span className="flex items-center gap-2">
              <Sparkles size={18} className="text-purple-700 dark:text-purple-400" />
              AI Financial Trend & Profit Predictor (CFO Agent)
            </span>
          }
          panelClassName="max-w-2xl"
        >
          {forecastLoading ? (
            <div className="flex flex-col items-center justify-center py-12 gap-3">
              <Loader2 size={36} className="animate-spin text-purple-700 dark:text-purple-400" />
              <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">Gemini AI is analyzing 90-day historic ledger data...</p>
              <p className="text-xs text-slate-500 dark:text-slate-400">Evaluating revenue velocity, COGS margins, expense overhead & service yields.</p>
            </div>
          ) : forecastData ? (
            <div className="space-y-4 max-h-[75vh] overflow-y-auto pr-1">
              {/* Executive Summary Card */}
              <div className="p-4 rounded-2xl border border-purple-500/30 bg-purple-950/20 text-xs text-purple-700 dark:text-purple-200 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 font-bold text-sm text-purple-700 dark:text-purple-300">
                    <Sparkles size={16} /> Projected Next Month Trajectory
                  </span>
                  <span className={`px-2.5 py-0.5 rounded-full text-[10px] uppercase font-black tracking-wider ${forecastData.revenue_growth_trend === "positive" ? "bg-emerald-500/20 text-emerald-800 dark:text-emerald-300 border border-emerald-500/40" : forecastData.revenue_growth_trend === "declining" ? "bg-rose-500/20 text-rose-800 dark:text-rose-300 border border-rose-500/40" : "bg-sky-500/20 text-sky-800 dark:text-sky-300 border border-sky-500/40"}`}>
                    {forecastData.revenue_growth_trend} ({forecastData.growth_rate_pct > 0 ? "+" : ""}{forecastData.growth_rate_pct}%)
                  </span>
                </div>
                <p className="text-slate-700 dark:text-slate-300 text-xs leading-relaxed">{forecastData.forecast_summary}</p>
              </div>

              {/* 4 Projected Key Metrics */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                <div className="p-3 rounded-xl border border-token-border-subtle dark:border-white/10 bg-surface-ground dark:bg-slate-900/60">
                  <p className="text-[10px] uppercase font-bold text-slate-500 dark:text-slate-400 tracking-wider">Projected Revenue</p>
                  <p className="text-base font-black text-slate-900 dark:text-white mt-1">LKR {Number(forecastData.projected_revenue_next_month || 0).toLocaleString()}</p>
                </div>
                <div className="p-3 rounded-xl border border-token-border-subtle dark:border-white/10 bg-surface-ground dark:bg-slate-900/60">
                  <p className="text-[10px] uppercase font-bold text-slate-500 dark:text-slate-400 tracking-wider">Projected COGS</p>
                  <p className="text-base font-black text-amber-700 dark:text-amber-300 mt-1">LKR {Number(forecastData.projected_cogs_next_month || 0).toLocaleString()}</p>
                </div>
                <div className="p-3 rounded-xl border border-token-border-subtle dark:border-white/10 bg-surface-ground dark:bg-slate-900/60">
                  <p className="text-[10px] uppercase font-bold text-slate-500 dark:text-slate-400 tracking-wider">Est. Expenses</p>
                  <p className="text-base font-black text-rose-700 dark:text-rose-300 mt-1">LKR {Number(forecastData.projected_expenses_next_month || 0).toLocaleString()}</p>
                </div>
                <div className="p-3 rounded-xl border border-token-border-subtle dark:border-white/10 bg-surface-ground dark:bg-slate-900/60">
                  <p className="text-[10px] uppercase font-bold text-slate-500 dark:text-slate-400 tracking-wider">Projected Net Profit</p>
                  <p className="text-base font-black text-emerald-700 dark:text-emerald-400 mt-1">
                    LKR {Number(forecastData.projected_net_profit_next_month || 0).toLocaleString()}
                    <span className="text-[10px] block font-normal text-emerald-300/80">({forecastData.projected_margin_pct}% margin)</span>
                  </p>
                </div>
              </div>

              {/* High Margin Opportunities */}
              {forecastData.high_margin_opportunities?.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-xs font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5">
                    <ArrowUpRight size={14} /> High-Margin Profit Opportunities
                  </p>
                  <div className="space-y-1">
                    {forecastData.high_margin_opportunities.map((opp, idx) => (
                      <div key={idx} className="p-2.5 rounded-xl border border-emerald-500/20 bg-emerald-950/20 text-xs text-slate-700 dark:text-slate-200 flex items-start gap-2">
                        <span className="text-emerald-700 dark:text-emerald-400 font-bold">•</span>
                        <span>{opp}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Cost Saving Recommendations */}
              {forecastData.cost_saving_recommendations?.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-xs font-bold uppercase tracking-wider text-sky-700 dark:text-sky-400 flex items-center gap-1.5">
                    <Calculator size={14} /> AI Cost-Optimization Recommendations
                  </p>
                  <div className="space-y-1">
                    {forecastData.cost_saving_recommendations.map((rec, idx) => (
                      <div key={idx} className="p-2.5 rounded-xl border border-sky-500/20 bg-sky-950/20 text-xs text-slate-700 dark:text-slate-200 flex items-start gap-2">
                        <span className="text-sky-700 dark:text-sky-400 font-bold">•</span>
                        <span>{rec}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Risk Flags */}
              {forecastData.risk_flags?.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-xs font-bold uppercase tracking-wider text-amber-700 dark:text-amber-400 flex items-center gap-1.5">
                    <ShieldAlert size={14} /> Margin Squeeze & Risk Alerts
                  </p>
                  <div className="space-y-1">
                    {forecastData.risk_flags.map((risk, idx) => (
                      <div key={idx} className="p-2.5 rounded-xl border border-amber-500/20 bg-amber-950/20 text-xs text-amber-700 dark:text-amber-200 flex items-start gap-2">
                        <ShieldAlert size={16} className="shrink-0 text-amber-700 dark:text-amber-400" aria-hidden="true" />
                        <span>{risk}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <p className="text-xs text-red-700 dark:text-red-400">Failed to generate AI financial forecast.</p>
          )}
        </AppModal>
      )}
    </>
  );
}


