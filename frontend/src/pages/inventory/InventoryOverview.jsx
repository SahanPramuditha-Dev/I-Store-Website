import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ArrowRight, Boxes, ClipboardCheck, Layers, PackagePlus, TrendingUp, Truck } from "lucide-react";
import { useFetch } from "../../hooks/useFetch";
import { Button, KpiCard, SegmentedControl } from "../../components/UI";
import {
  ChartCard,
  ChartLegend,
  ChartTooltip,
  HorizontalBarList,
} from "../../components/charts/ChartPrimitives";
import {
  CHART_CURSOR_BAR,
  CHART_GRID_PROPS,
  CHART_THEME,
  CHART_XAXIS_PROPS,
  CHART_YAXIS_PROPS,
  formatCompact,
} from "../../config/chartTheme";
import { toLocalIsoDate } from "../../lib/dateParser";
import { isSold, stockChange } from "../../lib/stockMovements";

const EMPTY = [];
const MOVEMENT_LIMIT = 2000;
const money = new Intl.NumberFormat("en-LK", { maximumFractionDigits: 2 });
const compactMoney = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 2 });

export default function InventoryOverview() {
  const navigate = useNavigate();
  const [period, setPeriod] = useState(7);
  const { data: inventory, loading, error, refresh } = useFetch("/inventory?page_size=5000");
  const { data: movements, loading: movesLoading, error: movesError } = useFetch(`/inventory/movements?page_size=${MOVEMENT_LIMIT}`);
  const { data: stockTakes } = useFetch("/inventory/stock-takes");
  const rows = inventory || EMPTY;
  const moves = movements || EMPTY;
  const openCount = (stockTakes || EMPTY).find((row) => String(row.status).toLowerCase() === "open");
  const products = (presetFilter) => navigate("/inventory/products", { state: { presetFilter } });
  const low = rows.filter((row) => row.quantity > 0 && row.quantity <= (row.low_stock_threshold ?? 5));
  const out = rows.filter((row) => Number(row.quantity || 0) <= 0);
  const attention = [...out, ...low];
  const value = rows.reduce((sum, row) => sum + Number(row.quantity || 0) * Number(row.cost_price || 0), 0);
  const cutoff = Date.now() - 30 * 86400000;
  const recent = rows.filter((row) => new Date(row.created_at).getTime() >= cutoff).length;
  const days = new Map(
    Array.from({ length: 30 }, (_, index) => {
      const day = new Date();
      day.setDate(day.getDate() - 29 + index);
      return [
        toLocalIsoDate(day),
        { day: day.toLocaleDateString("en-LK", { day: "numeric", month: "short" }), incoming: 0, outgoing: 0 },
      ];
    }),
  );
  const sold = new Map();
  for (const movement of moves) {
    const bucket = days.get(toLocalIsoDate(movement.created_at));
    if (!bucket) continue;
    const quantity = stockChange(movement);
    bucket.incoming += Math.max(0, quantity);
    bucket.outgoing += Math.max(0, -quantity);
    if (isSold(movement.movement_type)) {
      const item = sold.get(movement.item_id) || {
        id: movement.item_id,
        name: movement.item_name || `SKU #${movement.item_id}`,
        quantity: 0,
      };
      item.quantity += Math.abs(quantity);
      sold.set(movement.item_id, item);
    }
  }
  const chart = [...days.values()].slice(-period);
  const today = chart.at(-1);
  const hasMovements = chart.some(({ incoming, outgoing }) => incoming || outgoing);
  const leaders = [...sold.values()].sort((a, b) => b.quantity - a.quantity).slice(0, 5);
  const health = [
    { label: "Healthy stock", count: rows.length - low.length - out.length, color: "bg-emerald-500", filter: "In Stock" },
    { label: "Low stock", count: low.length, color: "bg-amber-500", filter: "Low Stock" },
    { label: "Out of stock", count: out.length, color: "bg-rose-500", filter: "Out of Stock" },
  ];
  const openItem = (id) => navigate(`/inventory/products?item=${id}`);

  if (loading) return <p role="status" className="p-4 text-token-text-secondary">Loading inventory overview…</p>;
  if (error) {
    return (
      <div role="alert" className="flex items-center gap-3 p-4">
        Inventory overview could not be loaded. <Button onClick={refresh}>Retry</Button>
      </div>
    );
  }

  return (
    <div className="min-w-0 space-y-4 pb-5 text-token-text-primary">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard className="!min-h-0 !p-4" title="Total SKUs" value={String(rows.length)} icon={<Boxes size={18} />} />
        <KpiCard
          className="!min-h-0 !p-4"
          title="Stock value at cost"
          value={
            <span className="whitespace-nowrap" title={`LKR ${money.format(value)}`}>
              <span className="xl:hidden">LKR {compactMoney.format(value)}</span>
              <span className="hidden xl:inline">LKR {money.format(value)}</span>
            </span>
          }
          tone="indigo"
          icon={<Layers size={18} />}
        />
        <KpiCard className="!min-h-0 !p-4" title="Added in last 30 days" value={String(recent)} tone="violet" icon={<PackagePlus size={18} />} />
        <KpiCard
          className="!min-h-0 !p-4"
          title="Units moved today"
          value={movesLoading || movesError ? "—" : String(today.incoming + today.outgoing)}
          tone="sky"
          icon={<TrendingUp size={18} />}
        />
      </div>
      {rows.length === 5000 && (
        <p className="text-xs text-token-text-secondary">Stock summary covers the first 5,000 SKUs.</p>
      )}

      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={() => navigate("/inventory/grn")}>
          <Truck size={15} /> Receive stock
        </Button>
        <Button size="sm" variant="secondary" onClick={() => navigate(openCount ? `/inventory/stock-take/${openCount.id}` : "/inventory/stock-take")}>
          <ClipboardCheck size={15} /> {openCount ? "Resume stock count" : "Start stock count"}
        </Button>
        <Button size="sm" variant="secondary" onClick={() => products()}>
          Open products <ArrowRight size={15} />
        </Button>
        <Button size="sm" variant="secondary" onClick={() => products("Spare Parts")}>
          Spare parts
        </Button>
      </div>

      <div className="grid items-start gap-4 xl:grid-cols-12">
        <div className="space-y-4 xl:col-span-7">
          <ChartCard title="Stock health" subtitle="Distribution across healthy, low, and depleted SKUs">
            <div aria-hidden="true" className="flex h-2.5 overflow-hidden rounded-full bg-slate-200 dark:bg-white/[0.08]">
              {health.map(({ label, count, color }) => (
                <div key={label} className={color} style={{ flexGrow: count, flexBasis: 0 }} />
              ))}
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              {health.map(({ label, count, color, filter }) => (
                <button
                  key={label}
                  type="button"
                  onClick={() => products(filter)}
                  className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:border-indigo-400/50 hover:bg-indigo-500/10 dark:border-white/[0.08] dark:bg-white/[0.02] dark:text-slate-200"
                >
                  <span className={`size-2 rounded-full ${color}`} />
                  {label} <strong className="tabular-nums">{count}</strong>
                </button>
              ))}
            </div>
          </ChartCard>

          <ChartCard
            title="Stock movement"
            subtitle={`Units in and out${moves.length === MOVEMENT_LIMIT ? ` · Latest ${MOVEMENT_LIMIT.toLocaleString()} records` : ""}`}
            loading={movesLoading}
            empty={!movesLoading && (Boolean(movesError) || !hasMovements)}
            emptyCompact
            emptyTitle={movesError ? "Movements could not be loaded" : "No stock movements in this period"}
            emptyText={movesError ? "Check backend connectivity and try again." : "Stock receipts, sales, and adjustments will appear here."}
            right={
              <SegmentedControl
                ariaLabel="Movement period"
                value={period}
                onChange={setPeriod}
                options={[
                  { value: 7, label: "7 days" },
                  { value: 30, label: "30 days" },
                ]}
              />
            }
            legend={
              hasMovements ? (
                <ChartLegend
                  items={[
                    { label: "Stock in", color: CHART_THEME.success },
                    { label: "Stock out", color: CHART_THEME.primary },
                  ]}
                />
              ) : null
            }
            footer={
              <Button size="sm" variant="secondary" onClick={() => navigate("/inventory/movements")}>
                Movement history
              </Button>
            }
          >
            <div className="h-56 min-w-0">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chart} margin={{ top: 6, left: -12, right: 8, bottom: 0 }}>
                  <CartesianGrid {...CHART_GRID_PROPS} />
                  <XAxis dataKey="day" {...CHART_XAXIS_PROPS} minTickGap={20} />
                  <YAxis {...CHART_YAXIS_PROPS} tickFormatter={formatCompact} allowDecimals={false} />
                  <Tooltip
                    cursor={CHART_CURSOR_BAR}
                    content={<ChartTooltip valueFormatter={(v) => `${Number(v || 0).toLocaleString("en-LK")} units`} />}
                  />
                  <Bar dataKey="incoming" name="Stock in" fill={CHART_THEME.success} radius={[4, 4, 0, 0]} maxBarSize={24} isAnimationActive={false} />
                  <Bar dataKey="outgoing" name="Stock out" fill={CHART_THEME.primary} radius={[4, 4, 0, 0]} maxBarSize={24} isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </ChartCard>
        </div>

        <div className="space-y-4 xl:col-span-5">
          <ChartCard
            title="Needs attention"
            subtitle="Low-stock and out-of-stock SKUs"
            right={
              attention.length > 0 ? (
                <Button size="sm" variant="secondary" onClick={() => products("Needs Reorder")}>
                  Review reorder
                </Button>
              ) : null
            }
            empty={!attention.length}
            emptyCompact
            emptyTitle="All SKUs are healthy"
            emptyText="No low-stock or out-of-stock SKUs need attention."
          >
            <div className="divide-y divide-slate-200/80 dark:divide-white/[0.06]">
              {attention.slice(0, 8).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => openItem(item.id)}
                  className="flex w-full flex-wrap items-center justify-between gap-2 rounded-lg px-2 py-2 text-left transition-colors hover:bg-slate-100/80 dark:hover:bg-white/[0.04]"
                >
                  <span className="text-sm font-medium text-slate-900 dark:text-slate-100">{item.name}</span>
                  <span
                    className={`text-xs font-semibold tabular-nums ${
                      item.quantity > 0 ? "text-amber-700 dark:text-amber-300" : "text-rose-700 dark:text-rose-300"
                    }`}
                  >
                    {item.quantity > 0 ? "Low stock" : "Out of stock"} · {item.quantity ?? 0} / {item.low_stock_threshold ?? 5} min
                  </span>
                </button>
              ))}
            </div>
            {attention.length > 8 && (
              <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                Showing 8 of {attention.length} SKUs
              </p>
            )}
          </ChartCard>

          <ChartCard
            title="Fast-moving SKUs"
            subtitle={`Units sold in the last 30 days${moves.length === MOVEMENT_LIMIT ? " · From recent records" : ""}`}
            loading={movesLoading}
            empty={!movesLoading && !leaders.length}
            emptyCompact
            emptyTitle={movesError ? "Sales movements could not be loaded" : "No sales movements yet"}
            emptyText="Top-selling SKUs will rank here once sales are recorded."
          >
            <HorizontalBarList
              items={leaders.map((item) => ({
                key: item.id,
                label: item.name,
                value: item.quantity,
                color: CHART_THEME.primary,
                onClick: () => openItem(item.id),
              }))}
              formatValue={(v) => `${Number(v || 0).toLocaleString("en-LK")} units`}
              showShare={false}
            />
          </ChartCard>
        </div>
      </div>
    </div>
  );
}
