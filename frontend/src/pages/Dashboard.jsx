import { DropdownPanel } from "../components/Dropdown";
import { useFetch } from "../hooks/useFetch";
import { useShopRules } from "../hooks/useShopRules";
import { AppTableEmptyRow, EmptyState, ErrorState, KpiCard, SectionCard, SegmentedControl, Table, Badge, Button } from "../components/UI";
import {
  BadgeDollarSign,
  Wrench,
  Boxes,
  Users,
  Receipt,
  ArrowRight,
  Clock,
  CalendarDays,
  RefreshCw,
  WalletCards,
  Sparkles,
  Printer,
  MessageCircle,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate, useOutletContext, useSearchParams } from "react-router-dom";
import { BusyHours, CollectionsChart, MetricBars, PaymentActivity, RankedSalesChart, SalesHours, SalesRange, SalesTrend, TopProducts } from "../components/DashboardCharts";
import AppModal from "../components/layout/AppModal";
import PageContainer from "../components/layout/PageContainer";
import { useFeedback } from "../components/FeedbackProvider";
import { useCapabilities } from "../context/CapabilityContext";
import { AlertTriangle, ChevronDown } from "lucide-react";
import api from "../lib/api";
import { getAuthValue, hasPermission, loadPermissions } from "../lib/rbac";

function formatTransactionDate(dateVal, timezone, businessDate) {
  const date = dateVal ? new Date(dateVal) : null;
  if (!date || Number.isNaN(date.getTime())) return { dateLabel: "", timeStr: "-" };
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, dateStyle: "short" }).format(date);
  const isToday = day === businessDate;
  return {
    isToday,
    timeStr: date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", timeZone: timezone }),
    dateLabel: isToday ? "Today" : date.toLocaleDateString([], { month: "short", day: "numeric", timeZone: timezone }),
  };
}

const coverTone = (days) => (days <= 7 ? "is-out" : days <= 21 ? "is-low" : "is-ok");

/** Stock value, how much of the range is healthy, and what runs out first. */
function InventoryHealth({ total, low, out, worth, runningLow, analysisPath }) {
  const parts = [
    ["Healthy", Math.max(0, total - low - out), "is-ok"],
    ["Low", low, "is-low"],
    ["Out of stock", out, "is-out"],
  ];
  const longest = Math.max(1, ...runningLow.map((item) => item.days_cover));

  return (
    <div className="es-stock">
      <p className="es-stock-value">
        <span>Stock value at cost</span>
        <strong>LKR {worth.toLocaleString("en-LK", { maximumFractionDigits: 2 })}</strong>
      </p>
      <div className="es-stock-bar" aria-hidden="true">
        {parts.map(([label, count, tone]) => count > 0 && <span key={label} className={tone} style={{ flexGrow: count }} />)}
      </div>
      <dl className="es-stock-parts">
        {parts.map(([label, count, tone]) => (
          <div key={label}>
            <dt><i className={tone} aria-hidden="true" />{label}</dt>
            <dd>{count.toLocaleString("en-LK")}</dd>
          </div>
        ))}
      </dl>
      <h4>Runs out first</h4>
      {runningLow.length ? (
        <ol className="es-stock-list">
          {runningLow.map((item) => (
            <li key={item.id}>
              <Link to={`/inventory/products?item=${item.id}`}>
                <span className="truncate">{item.name}</span>
                <strong className={coverTone(item.days_cover)}>{item.days_cover > 0 ? `${item.days_cover} days` : "Out now"}</strong>
                <span className="es-stock-cover" aria-hidden="true">
                  <span className={coverTone(item.days_cover)} style={{ width: `${Math.max(2, (100 * item.days_cover) / longest)}%` }} />
                </span>
              </Link>
            </li>
          ))}
        </ol>
      ) : (
        <EmptyState compact title="No estimates yet" text="Sell a few products and this shows how many days your stock will last." />
      )}
      {analysisPath && <Link className="es-link text-xs" to={analysisPath}>See cover, ageing and sell-through</Link>}
    </div>
  );
}

function DashboardSkeleton() {
  return (
    <PageContainer className="dashboard-page pb-4 pr-1">
      <div className="space-y-2.5">
        <div className="skeleton-shimmer h-9 w-full rounded-xl" />
        <div className="dashboard-metrics-grid">
          {[1, 2, 3, 4, 5, 6].map((i) => (
            <div key={i} className="skeleton-shimmer h-24 rounded-xl" />
          ))}
        </div>

        <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
          <div className="skeleton-shimmer xl:col-span-7 h-[230px] rounded-xl" />
          <div className="skeleton-shimmer xl:col-span-5 h-[230px] rounded-xl" />
          <div className="skeleton-shimmer xl:col-span-6 h-[280px] rounded-xl" />
          <div className="skeleton-shimmer xl:col-span-6 h-[280px] rounded-xl" />
        </div>
      </div>
    </PageContainer>
  );
}

export default function Dashboard({ insights = false }) {
  const { toast, prompt } = useFeedback();
  const navigate = useNavigate();
  const { canOpenPath } = useOutletContext();
  const canSendZReport = canOpenPath("/whatsapp") && hasPermission("notifications.create", loadPermissions());
  const [showLowStockModal, setShowLowStockModal] = useState(false);
  const [sendingZReport, setSendingZReport] = useState(false);
  const [searchParams] = useSearchParams();
  const { hash } = useLocation();
  const { dashboard_range: usualRange } = useShopRules();
  const [salesRange, setSalesRange] = useState(() => {
    const requested = searchParams.get("range");
    return ["today", "7d", "30d", "12m"].includes(requested) ? requested : usualRange;
  });

  const [transactionView, setTransactionView] = useState("invoices");

  const handleSendZReport = async () => {
    setSendingZReport(true);
    try {
      const res = await api.post("/api/whatsapp/send-daily-summary");
      toast({
        title: "Daily Closing Summary Dispatched",
        description: res.data?.message || "Z-Report successfully sent to Owner's WhatsApp.",
        tone: "success",
        iconType: "whatsapp",
        timeoutMs: 4500
      });
    } catch (err) {
      const detail = err.response?.data?.detail || err.message || "Failed to dispatch Daily Summary.";
      toast({
        title: "Dispatch Failed",
        description: detail,
        tone: "error",
        timeoutMs: 5000
      });
    } finally {
      setSendingZReport(false);
    }
  };
  const [requestVersion, setRequestVersion] = useState(0);
  const [snapshot, setSnapshot] = useState({ data: null, loading: true, error: null });
  const { data, loading, error } = snapshot;
  const hasDashboardData = data != null;
  useEffect(() => {
    if (insights && hash && hasDashboardData) {
      document.getElementById(hash.slice(1))?.scrollIntoView();
    }
  }, [insights, hash, hasDashboardData]);
  const refresh = () => setRequestVersion((version) => version + 1);
  useEffect(() => {
    const controller = new AbortController();
    setSnapshot((previous) => ({ ...previous, loading: true, error: null }));
    api.get("/dashboard", { params: { range: salesRange, insights }, signal: controller.signal })
      .then(({ data: result }) => {
        if (!controller.signal.aborted) setSnapshot({ data: result, loading: false, error: null });
      })
      .catch((failure) => {
        if (!controller.signal.aborted) {
          setSnapshot((previous) => ({
            ...previous, loading: false, error: failure.userMessage || failure.message,
          }));
        }
      });
    return () => controller.abort();
  }, [salesRange, requestVersion, insights]);
  const { data: backupHealth } = useFetch("/backup/scheduler/status", { staleTime: 60_000 });
  const role = String(getAuthValue("login_role") || "").toLowerCase();

  const permissions = loadPermissions();
  const canCheckout = canOpenPath("/pos") && hasPermission("pos.checkout", permissions);
  const canSeeRefunds = canOpenPath("/returns");
  const { data: register, error: registerError, refresh: refreshRegister } = useFetch(!insights && canCheckout ? "/shifts/current" : null, { staleTime: 0 });
  const { data: closedShifts } = useFetch(!insights && canCheckout && hasPermission("financial_audit.view", permissions) ? "/shifts/history?closed_only=true&limit=1" : null);
  const tx = data?.recent_transactions || [];
  const recentPayments = data?.recent_payments || [];
  const recentRefunds = data?.recent_refunds || [];
  const repairPriorities = data?.repair_priorities || {};
  const repairStages = (data?.charts?.repair_status || []).filter(({ status }) =>
    ["pending", "diagnosing", "waiting_for_approval", "waiting_for_parts", "repairing", "quality_checking", "completed"].includes(status)
  );
  const technician = role.includes("technician");
  const overdueRepairs = repairPriorities.overdue?.length || 0;
  const repairsDueToday = repairPriorities.due_today?.length || 0;
  const cashier = role.includes("cashier") || role === "staff";

  const pendingRepairs = data?.daily_metrics?.at(-1)?.pending ?? 0;
  const inventoryCount = data?.inventory_stats?.total_items ?? 0;
  const outOfStockCount = data?.inventory_stats?.out_of_stock_count ?? 0;
  const lowStockCount = data?.inventory_stats?.low_stock_count ?? 0;
  const supplierCount = data?.suppliers_summary?.count ?? 0;
  // The API reports "upload_failed" when it cannot find a remote backup.
  const cloudBackupUnverified = backupHealth?.cloud_backup_status === "upload_failed";


  const { hasCapability } = useCapabilities();

  const history = data?.daily_metrics || [];
  const kpiHint = (key, currency = true) => {
    if (history.length < 2) return "History unavailable";
    const values = history.map((day) => Number(day[key] || 0));
    const last = values.at(-1);
    const previous = values.at(-2);
    const low = Math.min(...values);
    const high = Math.max(...values);
    const hasTrend = high > low;
    const spread = high - low || 1;
    const at = values.map((v, i) => [4 + (i * 126) / (values.length - 1), 44 - ((v - low) * 36) / spread]);
    const curve = at.map(([x, y], i) => {
      if (!i) return `M${x},${y}`;
      const middle = (x + at[i - 1][0]) / 2;
      return `C${middle},${at[i - 1][1]} ${middle},${y} ${x},${y}`;
    }).join(" ");
    const tone = { sales: 1, profit: 3, aov: 2, items: 4, balance: 5, pending: 1 }[key];
    const delta = previous ? ((last - previous) / Math.abs(previous)) * 100 : null;
    const fmt = (v) => (currency ? "LKR " : "") + v.toLocaleString("en-LK", { maximumFractionDigits: 2 });
    const zeroLabel =
      key === "pending"
        ? "No pending jobs"
        : key === "balance"
          ? "No outstanding balance"
          : history.at(-1)?.count
            ? "Zero today"
            : "No sales yet today";

    return (
      <span className="flex flex-col gap-1">
        {hasTrend && (
          <svg
            viewBox="0 0 136 54"
            className={`es-spark is-${tone}`}
            role="img"
            aria-label={`Seven daily values: ${values.map(fmt).join(", ")}`}
          >
            <defs>
              <linearGradient id={`spark-${key}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--spark)" stopOpacity="0.38" />
                <stop offset="100%" stopColor="var(--spark)" stopOpacity="0" />
              </linearGradient>
            </defs>
            <path d={`${curve} V54 H4 Z`} fill={`url(#spark-${key})`} stroke="none" />
            <path d={curve} />
            <circle cx={at.at(-1)[0]} cy={at.at(-1)[1]} r="4.5" />
          </svg>
        )}
        <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs">
          {delta != null ? (
            <span className={last > previous ? "font-medium text-emerald-600 dark:text-emerald-400" : last < previous ? "font-medium text-rose-600 dark:text-rose-400" : "text-slate-500 dark:text-slate-400"}>
              {last > previous ? "▲" : last < previous ? "▼" : "→"} {Math.abs(delta).toFixed(1)}% vs yesterday
            </span>
          ) : (
            <span className="text-slate-500 dark:text-slate-400">
              {last === 0 ? zeroLabel : `Yesterday: ${fmt(previous)}`}
            </span>
          )}
          {["sales", "profit", "aov"].includes(key) && (
            <span className="text-slate-500 dark:text-slate-400">{key === "profit" ? "· After refunds" : "· Before refunds"}</span>
          )}
        </span>
      </span>
    );
  };
  const executiveKpis = [
    {
      title: "Today's sales",
      value: `LKR ${(data?.daily_revenue || 0).toLocaleString()}`,
      hint: kpiHint("sales"),
      tone: "indigo",
      icon: <BadgeDollarSign size={18} />,
      to: "/reports/sales",
    },
    {
      title: "Today's gross profit",
      value: `LKR ${(data?.today_profit || 0).toLocaleString()}`,
      hint: kpiHint("profit"),
      tone: data?.today_profit < 0 ? "red" : "green",
      icon: <Sparkles size={18} />,
      to: "/reports/sales",
    },
    ...[["Average order value", "aov"], ["Items per sale", "items"]].map(([title,key]) => ({
      title, value: (key === "aov" ? "LKR " : "") + (history.at(-1)?.[key] ?? 0).toLocaleString("en-LK",{maximumFractionDigits:2}),
      hint: kpiHint(key,key === "aov"), tone: "indigo", icon: <Receipt size={18}/>, to: "/reports/sales"
    })),
    {
      title: "Inventory value",
      secondary: true,
      value: `LKR ${(data?.inventory_stats?.worth_cost || 0).toLocaleString()}`,
      hint: inventoryCount
        ? `${inventoryCount} ${inventoryCount === 1 ? "product" : "products"}${outOfStockCount > 0 ? ` · ${outOfStockCount} out of stock` : ""} · ${data?.inventory_stats?.low_stock_count ?? 0} low stock`
        : "No products yet",
      tone: "amber",
      icon: <Boxes size={18} />,
      to: "/inventory/products",
    },
    {
      title: "Outstanding receivables",
      value: `LKR ${(data?.outstanding_balance || 0).toLocaleString()}`,
      hint: kpiHint("balance"),
      tone: "sky",
      icon: <Receipt size={18} />,
      to: "/customers",
    },
    hasCapability("repairs_management") ? {
      title: "Pending repairs",
      value: technician ? repairPriorities.assigned?.length || 0 : pendingRepairs,
      hint: technician ? "Assigned to you" : history.length ? kpiHint("pending", false) : pendingRepairs === 0 ? "No pending repairs" : (
        <span className="inline-flex flex-wrap items-center gap-1">
          {overdueRepairs > 0 ? <Badge tone="red">{overdueRepairs} overdue</Badge> : "0 overdue"}
          <span aria-hidden="true">·</span>
          {repairsDueToday > 0 ? <Badge tone="amber">{repairsDueToday} due today</Badge> : "0 due today"}
        </span>
      ),
      tone: "violet",
      icon: <Wrench size={18} />,
      to: "/repairs",
    } : {
      title: "Expiring batches",
      value: `${data?.action_center?.expiring_batches || 0} Expiring Soon`,
      hint: `Perishable stock monitoring (Next 30d)`,
      tone: "violet",
      icon: <Clock size={18} />,
      to: "/inventory/products",
    },
    {
      title: "Supplier payables",
      secondary: true,
      value: `LKR ${(data?.suppliers_summary?.pending_payables || 0).toLocaleString()}`,
      hint: supplierCount ? `${supplierCount} active ${supplierCount === 1 ? "supplier" : "suppliers"}` : "No active suppliers",
      tone: "indigo",
      icon: <Users size={18} />,
      to: "/inventory/suppliers",
    },
  ];
  const roleMetrics = role.includes("technician")
    ? ["Pending repairs", "Inventory value"]
    : role.includes("cashier") || role.includes("staff")
      ? ["Today's sales", "Inventory value"]
      : executiveKpis.filter((card) => !role.includes("manager") || card.title !== "Supplier payables").map((card) => card.title);
  const visibleMetrics = executiveKpis.filter((card) => roleMetrics.includes(card.title));
  const primaryMetrics = visibleMetrics.filter((card) => !card.secondary);
  const secondaryMetrics = primaryMetrics.length ? visibleMetrics.filter((card) => card.secondary) : [];

  const renderMetric = (metric) => canOpenPath(metric.to) ? (
    <button
      key={metric.title}
      type="button"
      onClick={() => navigate(metric.to)}
      className="dashboard-kpi-button min-w-0 rounded-xl text-left"
    >
      <KpiCard {...metric} className="h-full" />
    </button>
  ) : <KpiCard key={metric.title} {...metric} className="h-full min-w-0" />;

  if (loading) return <DashboardSkeleton />;
  if (error) return <PageContainer><ErrorState text={error} /><Button onClick={refresh}>Retry</Button></PageContainer>;

  const firstSale = Boolean(data && tx.length === 0);
  const reportUrl = (group) => {
    const page = group === "Repair Services" && canOpenPath("/reports/repairs") ? "repairs" : "sales";
    const params = new URLSearchParams({ from: data.period_from || "", to: data.period_to || "" });
    if (group === "Product Sales") params.set("group", "product");
    if (group === "Spare Parts") params.set("group", "spare_part");
    return `/reports/${page}?${params}`;
  };
  const dateLabel = data?.business_date
    ? new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone: "UTC" }).format(new Date(data.business_date))
    : null;
  const updateStatus = loading ? "Updating dashboard…" : error ? "Update failed. Showing the last available figures."
    : data?.updated_at ? `Updated ${new Date(data.updated_at).toLocaleTimeString([], { timeZone: data.business_timezone, hour: "2-digit", minute: "2-digit" })}`
    : "";

  const actionCenter = data?.action_center || {};
  const attentionItems = [
    hasCapability("repairs_management") && Number(actionCenter.overdue_repairs || 0) > 0
      ? { label: "overdue repairs", count: Number(actionCenter.overdue_repairs), tone: "rose", to: "/repairs", action: () => navigate("/repairs", { state: { dashboardRepairIds: repairPriorities.overdue, dashboardRepairLabel: "Overdue repairs" } }) }
      : null,
    register?.shift?.status === "Pending Count"
      ? { label: "Shift count pending", count: null, tone: "rose", to: "/pos" }
      : null,
    Number(actionCenter.low_stock_items || 0) > 0
      ? { label: "Low stock", count: Number(actionCenter.low_stock_items), tone: "amber", action: () => setShowLowStockModal(true) }
      : null,
    Number(actionCenter.out_of_stock_items || 0) > 0
      ? { label: "Out of stock", count: Number(actionCenter.out_of_stock_items), tone: "rose", action: () => navigate("/inventory/products", { state: { presetFilter: "Out of Stock" } }) }
      : null,
    cloudBackupUnverified
      ? { inlineLabel: "Cloud backup unverified", actionLabel: "Review", label: "Cloud backup unverified", count: null, tone: "amber", to: "/settings?tab=backup_data" }
      : null,
    hasCapability("expiry_tracking") && Number(actionCenter.expiring_batches || 0) > 0
      ? { label: "batches expiring soon", count: Number(actionCenter.expiring_batches), tone: "rose", to: "/inventory/products" }
      : null,
    hasCapability("warranty_management") && Number(actionCenter.expiring_warranties || 0) > 0
      ? { label: "warranties expiring soon", count: Number(actionCenter.expiring_warranties), tone: "amber", to: "/warranty" }
      : null,
    backupHealth?.enabled === false
      ? { inlineLabel: "Backups off", actionLabel: "Configure", label: "Automatic backups are off", count: null, tone: "amber", to: "/settings?tab=backup_data" }
      : null,
  ].filter((item) => item && canOpenPath(item.to?.split("?")[0] || "/inventory/products"))
    .sort((a, b) => Number(b.tone === "rose") - Number(a.tone === "rose"));
  const systemBackupAlert = attentionItems.length === 1 && attentionItems[0].inlineLabel
    ? attentionItems[0]
    : null;
  const stockOnlyAlert = attentionItems.every(({ label }) => label === "Low stock" || label === "Out of stock");
  const shift = register?.shift;
  const drawer = shift || closedShifts?.[0];
  const shiftLabel = registerError ? "Shift status unavailable" : !register ? "Checking shift…" : !shift ? "No shift open"
    : shift.status === "Pending Count" ? "Shift count pending"
    : shift.opened_at ? `Shift open since ${new Date(`${shift.opened_at.replace(/Z$/, "")}Z`).toLocaleTimeString([], { hour: "numeric", minute: "2-digit", timeZone: data?.business_timezone })}` : "Shift open";
  const canSeeReports = canOpenPath("/reports");
  const canSeeSales = canOpenPath("/reports/sales");
  const showDashboardTrend = !cashier && !technician;
  let firstSaleAction;
  if (!insights && firstSale) {
    if (inventoryCount === 0 && canOpenPath("/inventory/products")) {
      firstSaleAction = { label: "Add products", onClick: () => navigate("/inventory/products", { state: { openAddProduct: true } }) };
    } else if (inventoryCount > 0 && canCheckout) {
      firstSaleAction = { label: "Open POS", onClick: () => navigate("/pos") };
    }
  }
  const insightsPath = !insights && canSeeReports ? `/reports/operational-insights?range=${salesRange}` : undefined;
  const rangeControl = <SalesRange range={salesRange} onRangeChange={setSalesRange} />;
  const canSetTarget = hasPermission("settings.edit", permissions);
  const setSalesTarget = async () => {
    const current = Number(data?.daily_sales_target || 0);
    const answer = await prompt("Daily sales target", "How much do you want to sell each day, in LKR? Enter 0 to remove the target.", {
      defaultValue: current ? String(current) : "", placeholder: "50000", confirmText: "Save target",
    });
    if (answer == null || answer === false) return;
    const amount = Number(String(answer).replace(/[,\s]/g, ""));
    if (!String(answer).trim() || !Number.isFinite(amount) || amount < 0) {
      toast("Enter the target as a number, for example 50000.", "warning");
      return;
    }
    try {
      await api.put("/dashboard/sales-target", { daily_target: amount });
      toast(amount ? "Daily target saved" : "Daily target removed", "success");
      refresh();
    } catch (failure) {
      toast(failure.response?.data?.detail || "The target could not be saved.", "error");
    }
  };
  const chart = <SalesTrend data={data} loading={loading} range={salesRange}
    onSetTarget={!insights && canSetTarget ? setSalesTarget : undefined}
    firstSale={firstSale} firstSaleAction={firstSaleAction}
    reportPath={canSeeSales ? reportUrl("") : undefined}
    pointPath={canSeeSales ? (from, to) => {
      const params = new URLSearchParams({ from: from || data.period_from, to: to || from || data.period_to });
      return `/reports/sales?${params}`;
    } : undefined} />;

  if (insights) {
    if (!canSeeReports) return <ErrorState text="Reports access is required." />;
    return (
      <PageContainer className="dashboard-page space-y-4 pb-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-xl font-bold">Operational insights</h1>
          <Link className="btn btn-secondary btn-sm" to="/reports/overview">All reports</Link>
        </div>
        {error && <div role="status" className="flex items-center gap-2 text-sm">Showing the last available figures. <Button size="sm" onClick={refresh}>Retry</Button></div>}
        {rangeControl}
        {chart}
        <div id="payment-activity" tabIndex={-1} className="scroll-mt-4" aria-label="Payment activity">
          <PaymentActivity rows={data?.payment_activity || []} period={data?.sales_period_label} timezone={data?.business_timezone} />
        </div>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <RankedSalesChart title="Sales mix" subtitle={data?.sales_period_label} rows={data?.charts?.sales_breakdown || []} linkFor={reportUrl} />
          <RankedSalesChart linkFor={() => reportUrl("")} title="Top selling items" subtitle="Sales value from invoice lines" rows={(data?.top_products || []).map(({ name, sales }) => ({ name, value: sales }))} color="#0891b2" />
          <RankedSalesChart linkFor={() => reportUrl("")} title="Payment methods" subtitle="Recorded invoice payments by channel" rows={(data?.payment_methods || []).map(({ name, amount }) => ({ name, value: amount }))} color="#078560" />
          <SalesHours counts={data?.hourly_counts} period={data?.sales_period_label} timezone={data?.business_timezone} />
          <RankedSalesChart title="Stock age" subtitle="Stock at cost · days since last sale or first stocked" rows={data?.dead_stock_ages || []} color="#b45309" linkFor={() => "/reports/inventory?tab=dead-stock"} />
          <div id="stock-analysis"><MetricBars title="Inventory ABC" subtitle="Product line revenue · A to 80%, B to 95%, C remaining" rows={data.inventory_analysis?.abc?.filter(r=>r.value)} unit="LKR" stacked to="/reports/inventory" /></div>
          <MetricBars title="Gross margin by category" subtitle="Product line revenue less recorded cost · before refunds" rows={data.inventory_analysis?.margins} unit="%" to="/reports/sales" />
          <SectionCard title="Sell-through" subtitle={data.sales_period_label}><strong>{data.inventory_analysis?.received ? (100*data.inventory_analysis.sold/data.inventory_analysis.received).toFixed(1)+"%" : "No units received"}</strong><p className="text-sm">{data.inventory_analysis?.sold} sold / {data.inventory_analysis?.received} received</p><Link className="text-xs underline" to="/reports/inventory">Inventory report</Link></SectionCard>
          <SectionCard title="Reorder priorities" subtitle="Five lowest days of cover · based on 90 days of completed sales">
            <div className="overflow-x-auto">
              <Table><thead><tr><th>Item</th><th>On hand</th><th>Days of cover</th></tr></thead>
                <tbody>
                  {(data?.reorder_priorities || []).map((item) => <tr key={item.id}>
                    <td><Link className="underline" to={`/inventory/products?item=${item.id}`}>{item.name}</Link></td>
                    <td>{item.quantity}</td><td>{item.days_cover}</td>
                  </tr>)}
                  {!data?.reorder_priorities?.length && <tr><td colSpan={3}>No products have recorded sales in the past 90 days.</td></tr>}
                </tbody>
              </Table>
            </div>
            <p className="mt-2 text-xs text-slate-600 dark:text-slate-300">Days of cover uses on-hand stock. Check open purchase orders before reordering.</p>
          </SectionCard>
          {[
            ["Sales by staff","staff","LKR","/reports/sales","Invoice totals before refunds"],
            ["Receivables ageing","ageing","LKR","/customers","Current unpaid balance by invoice age"],
            ["Customer mix","customers","","/customers","Identified shoppers · first purchase in this period or earlier"],
            ["Top customers","top_customers","LKR","/customers","Spend before refunds"],
            ["Warranty expiries","expiries","","/warranty","Next 30 local calendar days"],
            ["Returns by reason","returns","","/returns","Return requests excluding cancellations"],
          ].filter(([,key,,to]) => data.operations?.[key] && canOpenPath(to)).map(([title,key,unit,to,subtitle]) => <MetricBars key={key} title={title} subtitle={subtitle} rows={data.operations[key].filter(r=>r.value !== 0)} stacked={key==="ageing"} unit={unit} to={to}/>)}
          {hasCapability("repairs_management") && <SectionCard title="Repair pipeline" subtitle="Current jobs by stage" right={<Link className="text-xs underline" to="/reports/repairs">Repair report</Link>}>
            <ol className="flex flex-wrap gap-2">{[["Received",["pending"]],["Diagnosing / workshop",["diagnosing","waiting_for_approval","repairing","quality_checking"]],["Waiting parts",["waiting_for_parts"]],["Ready",["completed"]],["Collected",["delivered"]]].map(([label,states])=><li key={label} className="rounded-lg border p-2 text-xs">{label}<strong className="block text-lg">{data.charts.repair_status.filter(r=>states.includes(r.status)).reduce((n,r)=>n+r.value,0)}</strong></li>)}</ol>
            <p className="my-3 text-sm">{data.operations?.turnaround == null ? "No collections in this period" : `Average turnaround · ${data.operations.turnaround} days`}</p>
            <h3 className="text-sm font-semibold">Oldest overdue jobs</h3>{data.operations?.overdue?.length ? <ul>{data.operations.overdue.map(r=><li className="text-sm" key={r.id}><Link className="underline" to="/repairs" state={{dashboardRepairIds:[r.id],dashboardRepairLabel:r.name}}>{r.name} · {r.device}</Link></li>)}</ul> : <p className="text-sm">No overdue jobs.</p>}
          </SectionCard>}
        </div>
      </PageContainer>
    );
  }

  return (
    <PageContainer className="dashboard-page dashboard-home pb-3 pr-1">
      <div className="space-y-2.5">
        <div className="dashboard-overview-toolbar">
          <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
            <h2 className="text-xl font-semibold leading-tight tracking-tight">Today’s overview</h2>
            {dateLabel && <time dateTime={data.business_date} className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300">
              <CalendarDays size={13} aria-hidden="true" />
              {dateLabel}
            </time>}
            {updateStatus && <span className="text-xs text-slate-600 dark:text-slate-300" role="status">{updateStatus}</span>}
          </div>
          <div className="dashboard-overview-actions">
            <Button type="button" size="sm" variant="secondary" className={error ? "" : "!px-2.5"}
              aria-label={error ? "Retry dashboard update" : "Refresh dashboard"}
              title={error ? "Retry dashboard update" : "Refresh dashboard"}
              onClick={() => { refresh(); if (canCheckout) refreshRegister(); }} disabled={loading}>
              {error ? "Retry" : <RefreshCw size={14} aria-hidden="true" />}
            </Button>
            {(canCheckout || canSendZReport) && (
              <details className="relative z-10" onKeyDown={(event) => {
                if (event.key !== "Escape" || !event.currentTarget.open) return;
                event.currentTarget.open = false;
                event.currentTarget.querySelector("summary")?.focus();
              }}>
                <summary className="btn btn-secondary btn-sm cursor-pointer list-none">
                  <WalletCards size={14} aria-hidden="true" />
                  {canCheckout ? shiftLabel : "Shift actions"}
                  <ChevronDown size={13} aria-hidden="true" />
                </summary>
                <DropdownPanel className="dashboard-shift-menu absolute right-0 mt-1.5 w-56 p-1.5">
                  {canCheckout && <Link to="/pos" className="btn btn-ghost btn-sm w-full justify-start">
                    {register && !shift ? "Open shift in POS" : "Manage shift in POS"}
                  </Link>}
                  {canSendZReport && <Button type="button" variant="ghost" size="sm" onClick={handleSendZReport} disabled={sendingZReport} className="w-full justify-start">
                    <MessageCircle size={14} aria-hidden="true" />
                    {sendingZReport ? "Sending…" : "Send Z-report via WhatsApp"}
                  </Button>}
                </DropdownPanel>
              </details>
            )}
            {canOpenPath("/pos") && (
              <Button variant="primary" size="sm" onClick={() => navigate("/pos")}>
                Open POS <ArrowRight size={14} aria-hidden="true" />
              </Button>
            )}
          </div>
        </div>

        {(attentionItems.length > 0 && !systemBackupAlert) && (
          <section className="rounded-2xl border border-slate-200 bg-white p-4 text-slate-900 shadow-sm sm:p-5 dark:border-white/10 dark:bg-slate-900 dark:text-slate-100" aria-label="Operational priorities">
            <div className="mb-3 flex items-center gap-2">
              <AlertTriangle size={18} className="text-amber-700 dark:text-amber-300" aria-hidden="true" />
              <h2 className="text-lg font-bold">{stockOnlyAlert ? "Stock needs attention" : "Needs attention"}</h2>
            </div>
            <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
              {attentionItems.map((item) => (
                <li key={item.label}>
                  <button type="button" className="flex h-full w-full items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-left hover:border-indigo-300 hover:bg-indigo-50 focus-visible:outline-indigo-500 dark:border-white/15 dark:bg-white/5 dark:hover:bg-white/10 focus-visible:outline focus-visible:outline-2"
                    onClick={item.action || (() => navigate(item.to))}>
                    <span className={`text-3xl font-bold tabular-nums ${item.tone === "rose" ? "text-rose-700 dark:text-rose-300" : "text-amber-700 dark:text-amber-300"}`}>{item.count ?? "!"}</span>
                    <span className="text-sm font-semibold first-letter:uppercase">{item.count === 1 && item.label === "overdue repairs" ? "Overdue repair" : item.label}</span>
                    <ArrowRight className="ml-auto shrink-0" size={15} aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section aria-label="Key metrics" className="dashboard-kpi-grid dashboard-metrics-grid dashboard-overview-metrics">
          {(primaryMetrics.length ? primaryMetrics : visibleMetrics).map(renderMetric)}
        </section>

        {canCheckout && drawer && <details className="rounded-xl border p-3 text-sm"><summary className="cursor-pointer font-semibold">Cash drawer · {shift ? "Current shift" : "Last closed shift"}</summary><dl className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {[["Opening cash",drawer.opening_float],["Cash sales",shift ? shift.sales_summary?.cash_sales : drawer.system_cash_total],["Expected cash",shift ? shift.sales_summary?.expected_drawer_cash : drawer.counted_cash_total - drawer.difference],["Counted cash",drawer.counted_cash_total]].map(([label,value])=><div key={label}><dt>{label}</dt><dd className="font-semibold">{value == null ? "Awaiting count" : `LKR ${value.toLocaleString("en-LK")}`}</dd></div>)}</dl><Link className="underline" to="/pos">Open register</Link></details>}

        {!showDashboardTrend && firstSaleAction && (
          <section aria-label="First sale" className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-slate-200 bg-white px-3 py-2 dark:border-white/10 dark:bg-slate-900">
            <h2 className="text-sm font-semibold">Ready for your first sale?</h2>
            <Button size="sm" variant="secondary" onClick={firstSaleAction.onClick}>{firstSaleAction.label}</Button>
          </section>
        )}
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
          {showDashboardTrend && (
            <div className="min-w-0 xl:col-span-12" aria-busy={loading}>
              <div className="mb-2.5 mt-1.5 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="dashboard-period-label">Reporting period</span>
                  {rangeControl}

                </div>
                {insightsPath && <Link className="btn btn-secondary btn-sm" to={insightsPath}>
                  Operational insights <ArrowRight size={14} aria-hidden="true" />
                </Link>}
              </div>
              <div className="dashboard-sales-layout">
                {chart}
                <TopProducts products={data?.top_products} period={data?.sales_period_label} comparison={data?.comparison_label}
                  loading={loading} emptyAction={firstSaleAction ? (
                    <Button size="sm" variant="secondary" onClick={firstSaleAction.onClick}>{firstSaleAction.label}</Button>
                  ) : null} />
              </div>
            </div>
          )}
          {data?.inventory_stats && canOpenPath("/inventory/products") && (
            <SectionCard
              title="Inventory"
              subtitle="Stock at cost and availability"
              right={<Link className="es-link text-xs" to="/inventory/products">All products</Link>}
              className={showDashboardTrend ? "xl:col-span-4" : "xl:col-span-12"}
            >
              <InventoryHealth
                total={inventoryCount}
                low={lowStockCount}
                out={outOfStockCount}
                worth={Number(data.inventory_stats.worth_cost ?? 0)}
                runningLow={data.reorder_priorities || []}
                analysisPath={insightsPath && `${insightsPath}#stock-analysis`}
              />
            </SectionCard>
          )}
          {showDashboardTrend && (
            <div className="min-w-0 xl:col-span-4">
              <BusyHours counts={data?.hourly_counts} period={data?.sales_period_label} loading={loading} />
            </div>
          )}
          {showDashboardTrend && (
            <div className="dashboard-breakdown flex min-w-0 flex-col gap-4 xl:col-span-4">
                  <RankedSalesChart title="Sales mix" subtitle={`${data?.sales_period_label || "Selected period"} · Before refunds`}
                    rows={data?.charts?.sales_breakdown || []} linkFor={canSeeSales ? reportUrl : undefined}
                    compactSingleCategory emptyMessage="No sales in this period" />
                  <CollectionsChart subtitle={`${data?.sales_period_label || "Selected period"} · By payment date`} rows={data?.collections_by_method || []}
                    footer={(insightsPath || (canSeeRefunds && data?.period_recorded_refunds != null)) && (
                      <div className="space-y-2 text-xs">
                        {canSeeRefunds && data?.period_recorded_refunds != null && <div className="flex justify-between gap-3">
                          <span>Recorded refunds</span>
                          <strong>LKR {Number(data.period_recorded_refunds).toLocaleString("en-LK")}</strong>
                        </div>}
                        {insightsPath && <Link className="font-semibold text-indigo-700 dark:text-indigo-300" to={`${insightsPath}#payment-activity`}>
                          View daily payment activity
                        </Link>}
                      </div>
                    )} />
            </div>
          )}
          {!technician && (
          <SectionCard
            title="Recent Transactions"
            subtitle={transactionView === "invoices" ? "Latest completed sales · excludes returns" : transactionView === "refunds" ? "Recorded paid refunds" : "Recorded invoice payments"}
            className="dashboard-table-card min-w-0 overflow-hidden xl:col-span-12"
            right={
              <SegmentedControl
                ariaLabel="Transaction type"
                value={transactionView}
                onChange={setTransactionView}
                options={[
                  { value: "invoices", label: "Invoices" },
                  { value: "payments", label: "Payments" },
                  ...(canSeeRefunds ? [{ value: "refunds", label: "Refunds" }] : []),
                ]}
              />
            }
          >
            {transactionView !== "invoices" ? (
              <div className="overflow-x-auto">
                <Table>
                  <thead><tr><th>Reference</th><th>Date</th><th>Method</th><th>Amount</th></tr></thead>
                  <tbody>
                    {(transactionView === "refunds" ? recentRefunds : recentPayments).map((row) => (
                      <tr key={row.id}>
                        <td>{row.invoice_id ? <Link className="underline" to={`/invoice/${row.invoice_id}`}>{row.reference || `Invoice ${row.invoice_id}`}</Link> : row.reference || "—"}</td>
                        <td>{row.date ? new Date(row.date).toLocaleString([], { timeZone: data?.business_timezone }) : "—"}</td>
                        <td>{row.payment_method}</td>
                        <td>LKR {Number(row.total || 0).toLocaleString()}</td>
                      </tr>
                    ))}
                    {(transactionView === "refunds" ? recentRefunds : recentPayments).length === 0 && <AppTableEmptyRow colSpan={4} title={`No ${transactionView} recorded yet`} />}
                  </tbody>
                </Table>
              </div>
            ) : tx.length === 0 ? (
              <EmptyState
                compact
                icon={<Receipt size={18} aria-hidden="true" />}
                title="No completed invoices yet"
                text="Completed POS sales and receipts will appear here."
                action={
                  canCheckout ? (
                    <Button size="sm" variant="secondary" onClick={() => navigate("/pos")}>
                      Open POS
                    </Button>
                  ) : null
                }
              />
            ) : <div className="w-full overflow-x-auto" tabIndex={0} role="region" aria-label="Recent transactions table">
              <Table className="table-base w-full min-w-[680px] whitespace-nowrap">
                <thead>
                  <tr>
                    <th>Invoice</th>
                    <th>Customer</th>
                    <th>Date / Time</th>
                    <th className="text-right">Total</th>
                    <th>Method</th>
                    <th className="text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {tx.slice(0, 6).map((t, idx) => (
                    <tr key={t.id || idx}>
                      <td className="font-mono text-xs"><Link className="text-indigo-700 underline dark:text-indigo-300" to={`/invoice/${t.id}`}>{t.invoice_no || t.id}</Link></td>
                      <td className="font-bold text-slate-800 dark:text-slate-200">
                        <div>{t.customer || "Walk-in"}</div>
                        {t.customer_phone && <div className="text-xs text-slate-600 dark:text-slate-300 font-normal">{t.customer_phone}</div>}
                      </td>
                      <td className="text-xs font-mono">
                        {(() => {
                          const { isToday, dateLabel, timeStr } = formatTransactionDate(t.date || t.created_at || t.timestamp, data?.business_timezone, data?.business_date);
                          if (timeStr === "-") return <span className="text-slate-600 dark:text-slate-300">-</span>;
                          return (
                            <div className="flex flex-col gap-0.5">
                              <span className="text-slate-800 dark:text-slate-200 font-medium">{timeStr}</span>
                              <span className={`text-xs font-semibold tracking-wide ${isToday ? "text-emerald-700 dark:text-emerald-400" : "text-slate-600 dark:text-slate-300"}`}>
                                {dateLabel}
                              </span>
                            </div>
                          );
                        })()}
                      </td>
                      <td className="text-right tabular-nums font-semibold text-emerald-700 dark:text-emerald-300">LKR {(t.total || 0).toLocaleString()}</td>
                      <td>
                        <Badge tone="indigo" className="text-xs px-2 py-0.5">
                          {t.payment_method || "Cash"}
                        </Badge>
                      </td>
                      <td className="text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => navigate(`/invoice/${t.id}`)}
                            className="dashboard-invoice-action rounded-lg p-1.5"
                            title="View Invoice" aria-label="View Invoice"
                          >
                            <span className="inline-flex items-center gap-1.5 whitespace-nowrap font-semibold"><Receipt size={14} aria-hidden="true" /> View invoice</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const printUrl = window.location.protocol === "file:"
                                ? `/#/invoice/${t.id}?autoprint=1`
                                : `/invoice/${t.id}?autoprint=1`;
                              const printWindow = window.open(printUrl, "_blank");
                              if (printWindow) printWindow.focus();
                            }}
                            className="dashboard-invoice-action rounded-lg p-1.5"
                            title="Print Invoice" aria-label="Print Invoice"
                          >
                            <Printer size={13} />
                          </button>
                          {t.customer_phone && (
                            <button
                              type="button"
                              onClick={async () => {
                                let phone = (t.customer_phone || "").replace(/[^\d]/g, "");
                                if (phone.startsWith("0")) phone = "94" + phone.slice(1);
                                if (!phone) return;

                                const portalBase = "https://i-store-customer-portal-one.vercel.app";
                                const s = `${t.invoice_no}istore_secure_salt_2026`;
                                let hashVal = 0;
                                for (let i = 0; i < s.length; i++) {
                                  hashVal = (hashVal << 5) - hashVal + s.charCodeAt(i);
                                  hashVal |= 0;
                                }
                                const token = `sec_${Math.abs(hashVal).toString(16).padStart(8, '0')}`.slice(0, 12);
                                const billUrl = `${portalBase}/invoice/${t.invoice_no}?token=${token}`;
                                const msg = `*Receipt from E Store*\n\nHello ${t.customer || "Customer"},\nThank you for your purchase!\n\n*Invoice No:* ${t.invoice_no}\n*Total:* LKR ${(t.total || 0).toLocaleString()}\n\n*View & Download Digital Bill:* ${billUrl}\n\nHave a great day!`;

                                // Use the configured api client — routes to backend (:8000) with auth and error mapping
                                try {
                                  const res = await api.post("/api/whatsapp/send-direct", {
                                    phone,
                                    message: msg
                                  });
                                  if (res.data?.ok) {
                                    toast({
                                      title: "WhatsApp Invoice Dispatched",
                                      description: `Invoice #${t.invoice_no} (LKR ${(t.total || 0).toLocaleString()}) sent to ${t.customer || "Customer"}`,
                                      details: `Recipient: +${phone} • Message ID: ${res.data?.message_id || "sent"}`,
                                      tone: "success",
                                      iconType: "whatsapp",
                                      timeoutMs: 4500
                                    });
                                  } else {
                                    const detail = res.data?.detail || res.data?.error || "Unknown error";
                                    toast({
                                      title: "WhatsApp Dispatch Failed",
                                      description: detail,
                                      details: `Recipient: +${phone}`,
                                      tone: "error",
                                      iconType: "whatsapp",
                                      timeoutMs: 4500
                                    });
                                  }
                                } catch (err) {
                                  const detail = err.response?.data?.detail || err.userMessage || err.message || "Unknown error";
                                  if (typeof detail === "string" && (detail.toLowerCase().includes("not registered") || detail.includes("422"))) {
                                    toast({
                                      title: "Recipient Not On WhatsApp",
                                      description: `The number +${phone} is not registered with an active WhatsApp account.`,
                                      details: `Customer: ${t.customer || "Unknown"}`,
                                      tone: "warning",
                                      iconType: "whatsapp",
                                      timeoutMs: 4500
                                    });
                                  } else if (typeof detail === "string" && (detail.toLowerCase().includes("not reachable") || detail.toLowerCase().includes("offline"))) {
                                    toast({
                                      title: "WhatsApp Microservice Offline",
                                      description: "The background WhatsApp service is not responding. Please ensure node server.js is running.",
                                      tone: "error",
                                      timeoutMs: 5000
                                    });
                                  } else if (typeof detail === "string" && (detail.toLowerCase().includes("ack_error") || detail.toLowerCase().includes("rejected"))) {
                                    toast({
                                      title: "WhatsApp Message Rejected",
                                      description: "WhatsApp server rejected the dispatch. The account may be rate-limited from multiple rapid sends.",
                                      details: "Please wait a few minutes before trying again.",
                                      tone: "warning",
                                      iconType: "whatsapp",
                                      timeoutMs: 5000
                                    });
                                  } else {
                                    toast({
                                      title: "WhatsApp Send Failed",
                                      description: String(detail),
                                      tone: "error",
                                      timeoutMs: 4500
                                    });
                                  }
                                }
                              }}
                              className="dashboard-invoice-action dashboard-invoice-whatsapp rounded-lg p-1.5"
                              title="Send WhatsApp Invoice Directly" aria-label="Send WhatsApp Invoice Directly"
                            >
                              <MessageCircle size={13} />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </div>}
          </SectionCard>
          )}
        {secondaryMetrics.length > 0 && (
          <section aria-label="Inventory and suppliers" className="dashboard-secondary-metrics xl:col-span-12">
            {secondaryMetrics.map(({ title, value, hint, to }) => {
              const accessible = canOpenPath(to);
              const Item = accessible ? Link : "div";
              return (
                <Item key={title} to={accessible ? to : undefined} className="dashboard-summary-item">
                  <span className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5 text-xs">
                    <span className="font-semibold">{title}</span>
                    <span className="text-slate-600 dark:text-slate-300">{hint}</span>
                  </span>
                  <span className="flex shrink-0 items-center gap-2 whitespace-nowrap">
                    <strong className="text-sm tabular-nums">{value}</strong>
                    {accessible && <ArrowRight size={13} aria-hidden="true" />}
                  </span>
                </Item>
              );
            })}
          </section>
        )}

          {hasCapability("repairs_management") && canOpenPath("/repairs") && !cashier &&
            (technician || repairStages.length > 0) && (
            <SectionCard title={technician ? "Repair priorities" : "Repair pipeline"} className="xl:col-span-12">
              {!technician && (repairStages.some(({ value }) => Number(value) > 0) ? (
                <ul className="mb-3 grid grid-cols-2 gap-2 md:grid-cols-4 2xl:grid-cols-7">
                  {repairStages.map(({ status, name, value }) => (
                    <li key={status} className="min-w-0">
                      <Link to={`/repairs?status=${status}`} className="block h-full rounded-lg border border-slate-200 p-2.5 text-xs hover:border-indigo-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 dark:border-white/15">
                        <span className="block">{status === "completed" ? "Ready for pickup" : name}</span>
                        <strong className="mt-1 block text-lg tabular-nums">{value}</strong>
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
                  <span>No active repairs</span>
                  <Link to="/repairs" className="font-semibold text-indigo-700 dark:text-indigo-300">Open repair queue</Link>
                </div>
              ))}
              <div className="flex flex-wrap gap-2">
                {(technician ? [["assigned", "Assigned to you"]] : [["overdue", "Overdue"], ["due_today", "Due today"]].filter(([key]) => repairPriorities[key]?.length)).map(([key, label]) => (
                  <Button key={key} size="sm" variant="secondary" onClick={() => navigate("/repairs", { state: { dashboardRepairIds: repairPriorities[key] || [], dashboardRepairLabel: label } })}>
                    {label} <strong>{repairPriorities[key]?.length || 0}</strong>
                  </Button>
                ))}
              </div>
            </SectionCard>
          )}


        </div>

        <AppModal
          open={showLowStockModal}
          onClose={() => setShowLowStockModal(false)}
          title="Low stock"
          footer={<Button size="sm" onClick={() => {
            setShowLowStockModal(false);
            navigate("/inventory/products", { state: { presetFilter: "Low Stock" } });
          }}>View all low-stock items</Button>}
        >
          <div className="p-4">
            <p className="mb-3 text-sm text-slate-600 dark:text-slate-300">
              Showing {(data?.low_stock_items || []).filter((item) => item.quantity > 0).length} of {actionCenter.low_stock_items || 0} low-stock items
            </p>
            <ul className="divide-y divide-slate-200 dark:divide-white/10">
              {(data?.low_stock_items || []).filter((item) => item.quantity > 0).map((item) => (
                <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                  <span>{item.name}</span><span>{item.quantity} left</span>
                  <Button size="sm" variant="ghost" aria-label={`Manage ${item.name}`} onClick={() => {
                    setShowLowStockModal(false);
                    navigate(`/inventory/products?item=${item.id}`);
                  }}>Manage</Button>
                </li>
              ))}
            </ul>
          </div>
        </AppModal>
      </div>
      {systemBackupAlert && (
        <div className="mt-3">
          <Link to={systemBackupAlert.to} className="dashboard-inline-backup" aria-label={`${systemBackupAlert.label}. ${systemBackupAlert.actionLabel} backup settings.`}>
            <AlertTriangle size={14} aria-hidden="true" />
            <span>{systemBackupAlert.inlineLabel}</span>
            <span className="dashboard-inline-backup-action">{systemBackupAlert.actionLabel}</span>
            <ArrowRight size={12} aria-hidden="true" />
          </Link>
        </div>
      )}
    </PageContainer>
  );
}

