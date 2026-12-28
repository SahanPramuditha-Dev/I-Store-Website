import { useMemo, useState } from "react";
import { Download, FileSpreadsheet, FileText } from "lucide-react";
import { useFetch } from "../../hooks/useFetch";
import { downloadCsv, downloadPdf } from "../../lib/tableUtils";
import { ActionMenu, Button, KpiCard, SegmentedControl, StatusBadge } from "../../components/UI";
import { AppCard, StickyTable } from "../../components/MuiPrimitives";
import { ChartCard, HorizontalBarList } from "../../components/charts/ChartPrimitives";
import { CHART_THEME, formatLkr } from "../../config/chartTheme";
import { useShopRules } from "../../hooks/useShopRules";
import { isUsed } from "../../lib/stockMovements";

const money = (n) => formatLkr(n);

export default function InventoryReports() {
  const { data: items } = useFetch("/inventory");
  const { data: moves } = useFetch("/inventory/movements");
  const { slow_stock_days: slowDays } = useShopRules();
  const [period, setPeriod] = useState("90");
  const { data: analyticsRaw } = useFetch(`/inventory/reports/analytics?period_days=${period}&dead_days=${slowDays}`);

  const rows = Array.isArray(items) ? items : [];
  const movements = Array.isArray(moves) ? moves : [];
  const analytics = analyticsRaw || {};

  const deadStockRows = Array.isArray(analytics?.dead_stock?.rows) ? analytics.dead_stock.rows : [];
  const supplierPurchaseRows = Array.isArray(analytics?.supplier_purchases?.rows) ? analytics.supplier_purchases.rows : [];
  const repairUsageRows = Array.isArray(analytics?.repair_parts_usage?.rows) ? analytics.repair_parts_usage.rows : [];

  const report = useMemo(() => {
    const low = rows.filter(
      (r) => Number(r.quantity || 0) > 0 && Number(r.quantity || 0) <= Number(r.low_stock_threshold ?? 5),
    );
    const out = rows.filter((r) => Number(r.quantity || 0) <= 0);
    const value = rows.reduce((sum, r) => sum + Number(r.quantity || 0) * Number(r.cost_price || 0), 0);
    const usageMap = {};
    movements.forEach((m) => {
      if (isUsed(m.movement_type)) {
        usageMap[m.item_name] = (usageMap[m.item_name] || 0) + Math.abs(Number(m.quantity || 0));
      }
    });
    const fastMoving = Object.entries(usageMap)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8);
    return { low, out, value, fastMoving };
  }, [rows, movements]);

  const stockValueBars = useMemo(
    () =>
      [...deadStockRows]
        .filter((row) => Number(row.stock_value) > 0)
        .sort((a, b) => b.stock_value - a.stock_value)
        .slice(0, 6)
        .map((row) => ({
          key: row.item_id || row.sku || row.name,
          label: row.name,
          value: Number(row.stock_value || 0),
          color: CHART_THEME.warning,
          to: `/inventory/products?q=${encodeURIComponent(row.sku || row.name)}`,
        })),
    [deadStockRows],
  );

  const fastMovingBars = useMemo(
    () =>
      report.fastMoving.map(([name, qty]) => ({
        key: name,
        label: name,
        value: qty,
        color: CHART_THEME.success,
      })),
    [report.fastMoving],
  );

  const lowOutRows = [...report.out, ...report.low];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900 dark:text-white">Inventory Analytics</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Valuation, dead stock exposure, supplier receipts, and repair consumption
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Period</span>
          <SegmentedControl
            ariaLabel="Analytics period"
            value={period}
            onChange={setPeriod}
            options={[
              { value: "30", label: "30 days" },
              { value: "90", label: "90 days" },
              { value: "180", label: "180 days" },
            ]}
          />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <KpiCard title="Inventory value" tone="brand" value={money(report.value)} />
        <KpiCard
          title="Dead stock value"
          tone="warning"
          value={money(analytics?.dead_stock?.summary?.total_value || 0)}
          hint={`${analytics?.dead_stock?.summary?.item_count || 0} items idle for ${analytics?.dead_stock?.days_threshold || 90}+ days`}
        />
        <KpiCard
          title="Supplier purchases"
          tone="info"
          value={money(analytics?.supplier_purchases?.summary?.period_received_total || 0)}
          hint={`Last ${analytics?.supplier_purchases?.period_days || 90} days`}
        />
      </div>

      <div className="grid min-h-0 grid-cols-1 items-start gap-3 xl:grid-cols-12">
        <div className="min-w-0 xl:col-span-8">
          <AppCard
            title="Low / Out of Stock"
            actions={
              <ActionMenu
                label="Export"
                icon={<Download size={14} />}
                items={[
                  {
                    label: "Export CSV",
                    icon: <FileSpreadsheet size={14} />,
                    onClick: () =>
                      downloadCsv(
                        "inventory-low-out-report.csv",
                        [
                          { label: "Product", value: "name" },
                          { label: "SKU", value: "sku" },
                          { label: "Quantity", value: "quantity" },
                          { label: "Threshold", value: "low_stock_threshold" },
                          { label: "Status", value: (r) => (Number(r.quantity || 0) <= 0 ? "Out of Stock" : "Low Stock") },
                        ],
                        lowOutRows,
                      ),
                  },
                  {
                    label: "Export PDF",
                    icon: <FileText size={14} />,
                    onClick: async () =>
                      downloadPdf(
                        "inventory-low-out-report",
                        "Inventory Low / Out of Stock Report",
                        [
                          { label: "Product", value: "name" },
                          { label: "SKU", value: "sku" },
                          { label: "Quantity", value: "quantity" },
                          { label: "Threshold", value: "low_stock_threshold" },
                          { label: "Status", value: (r) => (Number(r.quantity || 0) <= 0 ? "Out of Stock" : "Low Stock") },
                        ],
                        lowOutRows,
                      ),
                  },
                ]}
              />
            }
          >
            <StickyTable
              maxHeight={420}
              rows={lowOutRows}
              columns={[
                { key: "name", label: "Product", render: (r) => <span className="font-medium text-slate-900 dark:text-slate-100">{r.name}</span> },
                { key: "sku", label: "SKU", render: (r) => <span className="font-mono text-slate-500 dark:text-slate-400">{r.sku}</span> },
                { key: "quantity", label: "Qty", render: (r) => <span className="tabular-nums text-slate-900 dark:text-slate-100">{r.quantity}</span> },
                { key: "low_stock_threshold", label: "Threshold", render: (r) => <span className="tabular-nums text-slate-500 dark:text-slate-400">{r.low_stock_threshold ?? 5}</span> },
                {
                  key: "status",
                  label: "Status",
                  render: (r) => (
                    <StatusBadge
                      domain="inventory"
                      status={Number(r.quantity || 0) <= 0 ? "out_of_stock" : "low_stock"}
                    />
                  ),
                },
              ]}
            />
          </AppCard>
        </div>

        <div className="min-w-0 xl:col-span-4">
          <ChartCard
            title="Fast Moving Products"
            subtitle="Highest outbound unit velocity"
            empty={!fastMovingBars.length}
            emptyCompact
            emptyTitle="No usage data found"
            emptyText="Sales and repair part consumption will appear here."
          >
            <HorizontalBarList
              items={fastMovingBars}
              formatValue={(v) => `${Number(v || 0).toLocaleString("en-LK")} units`}
              showShare={false}
            />
          </ChartCard>
        </div>
      </div>

      <div className="grid min-h-0 grid-cols-1 gap-3 2xl:grid-cols-3">
        <AppCard
          title="Dead Stock Analytics"
          subtitle={`Threshold: ${analytics?.dead_stock?.days_threshold || 90} days`}
          actions={
            <Button
              size="sm"
              variant="secondary"
              onClick={() =>
                downloadCsv(
                  "inventory-dead-stock.csv",
                  [
                    { label: "Product", value: "name" },
                    { label: "SKU", value: "sku" },
                    { label: "Category", value: "category" },
                    { label: "Brand", value: "brand" },
                    { label: "Qty", value: "quantity" },
                    { label: "Stock Value", value: "stock_value" },
                    { label: "Last Outbound", value: "last_outbound_at" },
                    { label: "Days Since Outbound", value: "days_since_outbound" },
                  ],
                  deadStockRows,
                )
              }
            >
              Export CSV
            </Button>
          }
        >
          {stockValueBars.length > 0 && (
            <div className="mb-4">
              <HorizontalBarList items={stockValueBars} formatValue={money} showShare={false} />
            </div>
          )}
          <StickyTable
            maxHeight={360}
            rows={deadStockRows}
            columns={[
              { key: "name", label: "Product", render: (row) => <span className="font-medium text-slate-900 dark:text-slate-100">{row.name}</span> },
              { key: "sku", label: "SKU", render: (row) => <span className="font-mono text-slate-500 dark:text-slate-400">{row.sku || "-"}</span> },
              { key: "quantity", label: "Qty", render: (row) => <span className="tabular-nums text-slate-900 dark:text-slate-100">{Number(row.quantity || 0).toLocaleString()}</span> },
              { key: "stock_value", label: "Value", render: (row) => <span className="whitespace-nowrap font-semibold tabular-nums text-rose-600 dark:text-rose-300">{money(row.stock_value)}</span> },
              { key: "days_since_outbound", label: "Days", render: (row) => <span className="tabular-nums text-slate-500 dark:text-slate-400">{row.days_since_outbound ?? "Never"}</span> },
            ]}
          />
        </AppCard>

        <AppCard
          title="Supplier Purchase Analytics"
          subtitle={`${analytics?.supplier_purchases?.period_days || 90}-day purchasing view`}
          actions={
            <Button
              size="sm"
              variant="secondary"
              onClick={() =>
                downloadCsv(
                  "inventory-supplier-purchases.csv",
                  [
                    { label: "Supplier", value: "supplier_name" },
                    { label: "PO Count", value: "period_po_count" },
                    { label: "PO Value", value: "period_po_value" },
                    { label: "GRN Count", value: "period_grn_count" },
                    { label: "Received Value", value: "period_received_value" },
                    { label: "Outstanding", value: "outstanding_balance" },
                    { label: "Last Purchase", value: "last_purchase_at" },
                  ],
                  supplierPurchaseRows,
                )
              }
            >
              Export CSV
            </Button>
          }
        >
          <StickyTable
            maxHeight={360}
            rows={supplierPurchaseRows}
            columns={[
              { key: "supplier_name", label: "Supplier", render: (row) => <span className="font-medium text-slate-900 dark:text-slate-100">{row.supplier_name}</span> },
              { key: "period_po_count", label: "PO", render: (row) => <span className="tabular-nums text-slate-500 dark:text-slate-400">{Number(row.period_po_count || 0)}</span> },
              { key: "period_grn_count", label: "GRN", render: (row) => <span className="tabular-nums text-slate-500 dark:text-slate-400">{Number(row.period_grn_count || 0)}</span> },
              { key: "period_received_value", label: "Received", render: (row) => <span className="font-semibold tabular-nums text-emerald-600 dark:text-emerald-300">{money(row.period_received_value)}</span> },
              { key: "outstanding_balance", label: "Outstanding", render: (row) => <span className="font-semibold tabular-nums text-amber-600 dark:text-amber-300">{money(row.outstanding_balance)}</span> },
            ]}
          />
        </AppCard>

        <AppCard
          title="Repair Part Usage"
          subtitle={`${analytics?.repair_parts_usage?.period_days || 90}-day usage`}
          actions={
            <Button
              size="sm"
              variant="secondary"
              onClick={() =>
                downloadCsv(
                  "inventory-repair-part-usage.csv",
                  [
                    { label: "Part", value: "item_name" },
                    { label: "SKU", value: "sku" },
                    { label: "Quantity Used", value: "quantity_used" },
                    { label: "Usage Value", value: "usage_value" },
                    { label: "Usage Events", value: "usage_events" },
                    { label: "Last Used", value: "last_used_at" },
                  ],
                  repairUsageRows,
                )
              }
            >
              Export CSV
            </Button>
          }
        >
          <StickyTable
            maxHeight={360}
            rows={repairUsageRows}
            columns={[
              { key: "item_name", label: "Part", render: (row) => <span className="font-medium text-slate-900 dark:text-slate-100">{row.item_name}</span> },
              { key: "sku", label: "SKU", render: (row) => <span className="font-mono text-slate-500 dark:text-slate-400">{row.sku || "-"}</span> },
              { key: "quantity_used", label: "Qty Used", render: (row) => <span className="tabular-nums text-slate-900 dark:text-slate-100">{Number(row.quantity_used || 0).toLocaleString()}</span> },
              { key: "usage_value", label: "Usage Value", render: (row) => <span className="font-semibold tabular-nums text-sky-600 dark:text-cyan-300">{money(row.usage_value)}</span> },
              { key: "usage_events", label: "Events", render: (row) => <span className="tabular-nums text-slate-500 dark:text-slate-400">{Number(row.usage_events || 0)}</span> },
            ]}
          />
        </AppCard>
      </div>
    </div>
  );
}
