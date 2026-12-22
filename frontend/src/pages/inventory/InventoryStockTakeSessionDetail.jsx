import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import api from "../../lib/api";
import { useFetch } from "../../hooks/useFetch";
import { AppCard, StickyTable } from "../../components/MuiPrimitives";
import { Select, ProductSelect, KpiCard } from "../../components/UI";
import { Smartphone } from "lucide-react";

export default function InventoryStockTakeSessionDetail() {
  const navigate = useNavigate();
  const { sessionId } = useParams();
  const { data: items } = useFetch("/inventory");
  const [loading, setLoading] = useState(false);
  const [detail, setDetail] = useState(null);
  const [line, setLine] = useState({ item_id: "", physical_qty: 0 });

  const load = async () => {
    if (!sessionId) return;
    setLoading(true);
    try {
      const res = await api.get(`/inventory/stock-takes/${sessionId}`);
      setDetail(res.data);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [sessionId]);

  const submitLine = async () => {
    if (!sessionId || !line.item_id) return;
    await api.post(`/inventory/stock-takes/${sessionId}/lines`, {
      item_id: Number(line.item_id),
      physical_qty: Number(line.physical_qty || 0),
    });
    setLine({ item_id: "", physical_qty: 0 });
    await load();
  };

  const closeSession = async () => {
    if (!sessionId) return;
    await api.post(`/inventory/stock-takes/${sessionId}/close`);
    await load();
  };

  const session = detail?.session;
  const summary = detail?.summary || {};
  const rows = detail?.lines || [];
  const isClosed = String(session?.status || "").toLowerCase() === "closed";

  const [scanImei, setScanImei] = useState("");
  const [scanning, setScanning] = useState(false);

  const handleImeiScan = async (e) => {
    if (e.key !== "Enter") return;
    const clean = scanImei.trim();
    if (!clean || !sessionId) return;
    setScanning(true);
    try {
      const lookup = await api.get(`/inventory/serials/lookup-imei/${clean}`);
      if (lookup.data && lookup.data.item_name) {
        // Find matching item by name or serial lookup
        const matchedItem = (items || []).find((i) => i.name?.toLowerCase() === lookup.data.item_name?.toLowerCase());
        if (matchedItem) {
          const existingLine = rows.find((r) => Number(r.item_id) === Number(matchedItem.id));
          const currentQty = existingLine ? Number(existingLine.physical_qty || 0) : 0;
          await api.post(`/inventory/stock-takes/${sessionId}/lines`, {
            item_id: Number(matchedItem.id),
            physical_qty: currentQty + 1,
          });
          setScanImei("");
          await load();
        }
      }
    } catch (err) {
      // quiet catch
    } finally {
      setScanning(false);
    }
  };

  return (
    <div className="space-y-3">
      <AppCard title="Stock Take Session Detail">
        <div className="flex flex-wrap items-center gap-2">
          <button onClick={() => navigate("/inventory/stock-take")} className="rounded-lg border border-token-border-subtle dark:border-white/10 bg-surface-ground dark:bg-white/5 px-3 py-2 text-xs font-bold text-token-text-secondary dark:text-slate-200">
            Back
          </button>
          <div className="rounded-lg border border-token-border-subtle dark:border-white/10 bg-surface-ground dark:bg-black/20 px-3 py-2 text-xs text-token-text-secondary dark:text-slate-300">
            Session: <span className="font-bold text-token-text-primary">{session?.name || `#${sessionId}`}</span> ({session?.status || "..."})
          </div>
          <div className="rounded-lg border border-token-border-subtle dark:border-white/10 bg-surface-ground dark:bg-black/20 px-3 py-2 text-xs text-token-text-secondary dark:text-slate-400">
            Created: {session?.created_at ? new Date(session.created_at).toLocaleString() : "-"}
          </div>
          <button
            onClick={closeSession}
            disabled={isClosed}
            className="rounded-lg bg-amber-600 px-3 py-2 text-xs font-bold text-white disabled:opacity-40"
          >
            {isClosed ? "Session Closed" : "Finalize / Close"}
          </button>
        </div>
      </AppCard>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
        <KpiCard title="Counted Lines" tone="brand" value={Number(summary.line_count || 0)} />
        <KpiCard title="Increase Units" tone="info" value={Number(summary.variance_increase_units || 0)} />
        <KpiCard title="Decrease Units" tone="warning" value={Number(summary.variance_decrease_units || 0)} />
        <KpiCard title="Net Variance" tone="neutral" value={Number(summary.net_variance_units || 0)} />
      </div>

      <AppCard title="Submit Line Count & IMEI Scanner">
        <div className="space-y-3">
          {/* Direct IMEI Audit Scanner Box */}
          <div className="flex items-center gap-2 rounded-xl border border-indigo-500/30 bg-indigo-950/20 p-3">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-indigo-700 dark:text-indigo-300 shrink-0"><Smartphone size={13} aria-hidden="true" /> Scan Physical IMEI Barcode:</span>
            <input
              value={scanImei}
              onChange={(e) => setScanImei(e.target.value)}
              onKeyDown={handleImeiScan}
              placeholder="Scan 15-digit IMEI & press Enter to auto-count..."
              className="flex-1 rounded-lg border border-token-border-interactive bg-surface-input px-3 py-1.5 text-xs text-token-text-primary font-mono"
              disabled={isClosed || scanning}
            />
            {scanning && <span className="text-xs text-indigo-700 dark:text-indigo-400 font-semibold animate-pulse">Reconciling...</span>}
          </div>

          <div className="grid grid-cols-1 gap-2 md:grid-cols-4">
            <ProductSelect
              value={line.item_id}
              products={items || []}
              placeholder="-- Select product --"
              onChange={(e) => setLine({ ...line, item_id: e.target.value })}
              disabled={isClosed}
            />
            <input
              type="number"
              min="0"
              value={line.physical_qty}
              onChange={(e) => setLine({ ...line, physical_qty: e.target.value })}
              className="rounded-lg border border-token-border-interactive bg-surface-input px-3 py-2 text-sm text-token-text-primary"
              placeholder="Physical qty"
              disabled={isClosed}
            />
            <button onClick={submitLine} disabled={isClosed} className="rounded-lg bg-emerald-600 px-3 py-2 text-xs font-bold text-white disabled:opacity-40">
              Submit Count
            </button>
            <div className="rounded-lg border border-token-border-subtle dark:border-white/10 bg-surface-ground dark:bg-black/20 px-3 py-2 text-xs text-token-text-secondary dark:text-slate-400">
              One count per item per session is enforced.
            </div>
          </div>
        </div>
      </AppCard>

      <AppCard title="Session Lines">
        {!isClosed && <p className="mb-2 text-sm text-token-text-secondary">
          {rows.filter((row) => Number(row.difference || 0) !== 0).length} counted lines differ from recorded stock.
        </p>}
        {loading && <p className="mb-2 text-sm text-token-text-secondary">Loading...</p>}
        <StickyTable
          maxHeight={540}
          rows={rows}
          columns={[
            { key: "item_name", label: "Product", render: (r) => <span className="text-token-text-primary">{r.item_name}</span> },
            { key: "sku", label: "SKU", render: (r) => <span className="text-slate-500">{r.sku || "-"}</span> },
            { key: "system_qty", label: "System", align: "right", render: (r) => <span className="text-token-text-secondary">{Number(r.system_qty || 0)}</span> },
            { key: "physical_qty", label: "Physical", align: "right", render: (r) => <span className="text-token-text-primary">{Number(r.physical_qty || 0)}</span> },
            {
              key: "difference",
              label: "Variance",
              align: "right",
              render: (r) => {
                const diff = Number(r.difference || 0);
                const tone = diff > 0 ? "text-emerald-700 dark:text-emerald-300" : diff < 0 ? "text-rose-700 dark:text-rose-300" : "text-token-text-secondary";
                return <span className={tone}>{diff}</span>;
              },
            },
          ]}
        />
      </AppCard>
    </div>
  );
}
