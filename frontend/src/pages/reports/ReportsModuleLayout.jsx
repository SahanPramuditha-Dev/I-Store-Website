import { Outlet, useLocation } from "react-router-dom";
import { useEffect, useMemo, useState } from "react";
import { Search } from "lucide-react";
import { useFetch } from "../../hooks/useFetch";
import { REPORT_SECTION_MAP } from "./reportsConfig";
import { PageHeader, SegmentedControl } from "../../components/UI";

import { useCapabilities } from "../../context/CapabilityContext";
import { toLocalIsoDate, parseUtcIso, parseLocalDate } from "../../lib/dateParser";

function getPresetRange(preset) {
  const now = new Date();
  const today = toLocalIsoDate(now);
  if (preset === "today") return { from: today, to: today };
  if (preset === "week") {
    const day = now.getDay();
    const diff = (day + 6) % 7;
    const monday = new Date(now);
    monday.setDate(now.getDate() - diff);
    return { from: toLocalIsoDate(monday), to: today };
  }
  const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
  return { from: toLocalIsoDate(startOfMonth), to: today };
}

function safeArray(value) {
  return Array.isArray(value) ? value : [];
}

export default function ReportsModuleLayout() {
  const location = useLocation();
  const { hasCapability } = useCapabilities();
  const defaultRange = getPresetRange("month");
  const [datePreset, setDatePreset] = useState("month");
  const [dateFrom, setDateFrom] = useState(defaultRange.from);
  const [dateTo, setDateTo] = useState(defaultRange.to);
  const [query, setQuery] = useState("");

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const from = params.get("from");
    const to = params.get("to");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from || "") || !/^\d{4}-\d{2}-\d{2}$/.test(to || "") || from > to) return;
    setDateFrom(from);
    setDateTo(to);
    setDatePreset("custom");
  }, [location.search]);

  const hasRange = Boolean(dateFrom) && Boolean(dateTo);
  const queryRange = hasRange ? `?date_from=${encodeURIComponent(dateFrom)}&date_to=${encodeURIComponent(dateTo)}` : "";
  const activeSlug = location.pathname.split("/").filter(Boolean).at(-1) || "overview";
  const shouldFetch = (...slugs) => activeSlug === "export-center" || slugs.includes(activeSlug);

  const hasRepairs = hasCapability("repairs_management");

  const { data: salesRaw, loading: salesLoading } = useFetch(shouldFetch("overview", "sales", "profit-loss", "outstanding-payments", "product-performance", "customer-reports", "tax-financial", "refunds-returns") ? `/reports/sales${queryRange}` : null);
  const { data: repairsRaw, loading: repairsLoading } = useFetch(hasRepairs && shouldFetch("overview", "repairs", "customer-reports", "refunds-returns") ? `/reports/repairs${queryRange}` : null);
  const { data: summaryRaw, loading: summaryLoading } = useFetch(shouldFetch("overview", "sales", "profit-loss", "tax-financial") ? `/reports/summary${queryRange}` : null);
  // Two years of days, so trends and last-year comparisons do not depend on the chosen dates.
  const historyStart = (() => {
    const end = parseLocalDate(dateTo) || new Date();
    const first = toLocalIsoDate(new Date(end.getFullYear(), end.getMonth() - 23, 1));
    return dateFrom && dateFrom < first ? dateFrom : first;
  })();
  const { data: profitRaw, loading: profitLoading } = useFetch(shouldFetch("overview", "profit-loss", "tax-financial", "expenses") ? `/reports/profit?date_from=${historyStart}&date_to=${dateTo || toLocalIsoDate(new Date())}` : null);
  const { data: inventoryRaw, loading: inventoryLoading } = useFetch(shouldFetch("overview", "inventory", "profit-loss", "product-performance", "supplier-reports") ? "/reports/inventory" : null);
  const { data: repairTicketsRaw, loading: repairTicketsLoading } = useFetch(hasRepairs && shouldFetch("repairs", "outstanding-payments", "technician-performance", "customer-reports") ? "/repairs" : null);
  const { data: customersRaw, loading: customersLoading } = useFetch(shouldFetch("sales", "outstanding-payments", "customer-reports") ? "/customers" : null);
  const { data: suppliersRaw, loading: suppliersLoading } = useFetch(shouldFetch("supplier-reports") ? "/inventory/suppliers" : null);
  const { data: purchaseRaw, loading: purchaseLoading } = useFetch(shouldFetch("profit-loss", "supplier-reports") ? "/purchase" : null);
  const { data: expensesRaw, loading: expensesLoading } = useFetch(shouldFetch("expenses", "profit-loss", "tax-financial") ? `/reports/expenses${queryRange}` : null);
  const { data: movementsRaw, loading: movementsLoading } = useFetch(shouldFetch("inventory", "product-performance") ? "/inventory/movements" : null);
  const { data: dashboardRaw, loading: dashboardLoading } = useFetch(shouldFetch("overview") ? "/dashboard" : null);
  const { data: notificationsRaw, loading: notificationsLoading } = useFetch(shouldFetch("overview") ? "/notifications" : null);
  const { data: auditActivityRaw, loading: auditActivityLoading } = useFetch(shouldFetch("audit") ? `/reports/audit-activity${queryRange}` : null);
  const { data: auditRepairHistoryRaw, loading: auditRepairHistoryLoading } = useFetch(hasRepairs && shouldFetch("audit") ? `/reports/audit-repair-history${queryRange}` : null);
  const { data: priceAdjustmentsRaw, loading: priceAdjustmentsLoading } = useFetch(shouldFetch("inventory") ? "/inventory/price-adjustments" : null);
  const { data: discountsRaw, loading: discountsLoading } = useFetch(shouldFetch("inventory") ? "/inventory/discounts" : null);
  const { data: backupsRaw, loading: backupsLoading } = useFetch(shouldFetch("audit") ? "/backup" : null);
  const { data: employeesRaw, loading: employeesLoading } = useFetch(shouldFetch("technician-performance", "audit") ? "/settings/employees" : null);

  const inRange = (iso) => {
    if (!iso) return false;
    const value = parseUtcIso(iso);
    if (!value) return false;
    if (dateFrom) {
      const start = parseLocalDate(dateFrom);
      if (start && value < start) return false;
    }
    if (dateTo) {
      const end = parseLocalDate(dateTo);
      if (end) {
        end.setDate(end.getDate() + 1);
        if (value >= end) return false;
      }
    }
    return true;
  };

  const salesRows = useMemo(() => safeArray(salesRaw), [salesRaw]);
  const repairRows = useMemo(() => safeArray(repairsRaw), [repairsRaw]);
  const inventoryRows = useMemo(() => safeArray(inventoryRaw), [inventoryRaw]);
  const repairTicketRows = useMemo(
    () => safeArray(repairTicketsRaw).filter((row) => inRange(row.created_at)),
    [repairTicketsRaw, dateFrom, dateTo],
  );
  const customersRows = useMemo(() => safeArray(customersRaw), [customersRaw]);
  const suppliersRows = useMemo(() => safeArray(suppliersRaw), [suppliersRaw]);
  const purchaseRows = useMemo(
    () => safeArray(purchaseRaw).filter((row) => inRange(row.created_at)),
    [purchaseRaw, dateFrom, dateTo],
  );
  const expenseRows = useMemo(
    () => safeArray(expensesRaw).filter((row) => inRange(row.expense_date || row.created_at)),
    [expensesRaw, dateFrom, dateTo],
  );
  const movementRows = useMemo(
    () => safeArray(movementsRaw).filter((row) => inRange(row.created_at)),
    [movementsRaw, dateFrom, dateTo],
  );
  const notificationsRows = useMemo(
    () => safeArray(notificationsRaw).filter((row) => inRange(row.created_at)),
    [notificationsRaw, dateFrom, dateTo],
  );
  const auditActivityRows = useMemo(
    () => safeArray(auditActivityRaw).filter((row) => inRange(row.timestamp || row.created_at)),
    [auditActivityRaw, dateFrom, dateTo],
  );
  const auditRepairHistoryRows = useMemo(
    () => safeArray(auditRepairHistoryRaw).filter((row) => inRange(row.timestamp || row.created_at)),
    [auditRepairHistoryRaw, dateFrom, dateTo],
  );
  const priceAdjustmentRows = useMemo(
    () => safeArray(priceAdjustmentsRaw).filter((row) => inRange(row.created_at)),
    [priceAdjustmentsRaw, dateFrom, dateTo],
  );
  const discountsRows = useMemo(
    () =>
      safeArray(discountsRaw).filter((row) => {
        const when = row.created_at || row.start_date || row.end_date;
        return !when || inRange(when);
      }),
    [discountsRaw, dateFrom, dateTo],
  );
  const backupRows = useMemo(() => safeArray(backupsRaw), [backupsRaw]);
  const employeesRows = useMemo(() => safeArray(employeesRaw), [employeesRaw]);

  const loading =
    salesLoading ||
    repairsLoading ||
    summaryLoading ||
    profitLoading ||
    inventoryLoading ||
    repairTicketsLoading ||
    customersLoading ||
    suppliersLoading ||
    purchaseLoading ||
    expensesLoading ||
    movementsLoading ||
    dashboardLoading ||
    notificationsLoading ||
    auditActivityLoading ||
    auditRepairHistoryLoading ||
    priceAdjustmentsLoading ||
    discountsLoading ||
    backupsLoading ||
    employeesLoading;

  const applyPreset = (preset) => {
    setDatePreset(preset);
    if (preset === "custom") return;
    const range = getPresetRange(preset);
    setDateFrom(range.from);
    setDateTo(range.to);
  };

  const outletContext = useMemo(
    () => ({
      query,
      setQuery,
      dateFrom,
      dateTo,
      datePreset,
      setDatePreset,
      setDateFrom,
      setDateTo,
      applyPreset,
      loading,
      datasets: {
        salesRows,
        repairRows,
        inventoryRows,
        repairTicketRows,
        customersRows,
        suppliersRows,
        purchaseRows,
        expenseRows,
        movementRows,
        notificationsRows,
        auditActivityRows,
        auditRepairHistoryRows,
        priceAdjustmentRows,
        discountsRows,
        backupRows,
        employeesRows,
        profitDays: safeArray(profitRaw?.days),
        countedExpenses: safeArray(profitRaw?.expenses),
        summary: summaryRaw || {},
        dashboard: dashboardRaw || {},
      },
    }),
    [
      query,
      dateFrom,
      dateTo,
      datePreset,
      loading,
      salesRows,
      repairRows,
      inventoryRows,
      repairTicketRows,
      customersRows,
      suppliersRows,
      purchaseRows,
      expenseRows,
      movementRows,
      notificationsRows,
      auditActivityRows,
      auditRepairHistoryRows,
      priceAdjustmentRows,
      discountsRows,
      backupRows,
      employeesRows,
      summaryRaw,
      profitRaw,
      dashboardRaw,
    ],
  );

  return (
    <div className="app-page-shell gap-3">
      <PageHeader title={REPORT_SECTION_MAP[activeSlug]?.title || "Reports"} />

        <div className="flex flex-wrap items-center gap-2">
          <SegmentedControl
            ariaLabel="Report date range"
            value={datePreset}
            onChange={applyPreset}
            options={[
              { value: "today", label: "Today" },
              { value: "week", label: "This Week" },
              { value: "month", label: "This Month" },
              { value: "custom", label: "Custom" },
            ]}
          />
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="date"
              aria-label="Start date"
              value={dateFrom}
              onChange={(event) => {
                setDatePreset("custom");
                setDateFrom(event.target.value);
              }}
              className="field !h-9 !w-[144px] !py-1.5 !px-2.5 !text-xs"
            />
            <input
              type="date"
              aria-label="End date"
              value={dateTo}
              onChange={(event) => {
                setDatePreset("custom");
                setDateTo(event.target.value);
              }}
              className="field !h-9 !w-[144px] !py-1.5 !px-2.5 !text-xs"
            />
          </div>
          <div className="relative min-w-[200px] flex-1">
            <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-500 dark:text-slate-400" aria-hidden="true" />
            <input
              value={query}
              aria-label="Search reports"
              onChange={(event) => setQuery(event.target.value)}
              className="field !h-9 !py-1.5 !pl-9 !pr-3 !text-xs w-full"
              placeholder="Search reports…"
            />
          </div>
        </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <Outlet context={outletContext} />
      </div>
    </div>
  );
}
