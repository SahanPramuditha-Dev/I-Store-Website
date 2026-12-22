import { formatDateTime } from "../../lib/dateParser";
import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import api from "../../lib/api";
import { KpiCard } from "../../components/UI";
import { AppCard, StickyTable } from "../../components/MuiPrimitives";

export default function InventorySerialDetail() {
  const navigate = useNavigate();
  const { serialId } = useParams();
  const [loading, setLoading] = useState(false);
  const [detail, setDetail] = useState(null);

  const load = async () => {
    if (!serialId) return;
    setLoading(true);
    try {
      const res = await api.get(`/inventory/serials/${serialId}/detail`);
      setDetail(res.data);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [serialId]);

  const serial = detail?.serial || {};
  const sales = detail?.sales_history || [];
  const warranties = detail?.warranty_links || [];
  const returns = detail?.return_history || [];
  const movements = detail?.stock_movements || [];

  return (
    <div className="space-y-3">
      <AppCard title="Serial / IMEI Detail">
        <div className="flex flex-wrap items-center gap-2">
          <button onClick={() => navigate("/inventory/serials")} className="rounded-lg border border-token-border-subtle dark:border-white/10 bg-surface-ground dark:bg-white/5 px-3 py-2 text-xs font-bold text-token-text-secondary dark:text-slate-200">
            Back
          </button>
          <div className="rounded-lg border border-token-border-subtle dark:border-white/10 bg-surface-ground dark:bg-black/20 px-3 py-2 text-xs text-token-text-secondary dark:text-slate-300">
            Serial: <span className="font-mono text-token-text-primary">{serial.serial_number || `#${serialId}`}</span>
          </div>
          <div className="rounded-lg border border-token-border-subtle dark:border-white/10 bg-surface-ground dark:bg-black/20 px-3 py-2 text-xs text-token-text-secondary dark:text-slate-400">
            Product: {serial.item_name || "-"} ({serial.sku || "-"})
          </div>
          <div className="rounded-lg border border-token-border-subtle dark:border-white/10 bg-surface-ground dark:bg-black/20 px-3 py-2 text-xs text-token-text-secondary dark:text-slate-400">
            Status: {serial.status || "-"}
          </div>
        </div>
      </AppCard>

      {loading && (
        <AppCard title="Loading">
          <p className="text-sm text-token-text-secondary">Loading serial detail...</p>
        </AppCard>
      )}

      {!loading && detail && (
        <>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
            <KpiCard title="Sales Hits" tone="brand" value={sales.length} />
            <KpiCard title="Warranty Links" tone="info" value={warranties.length} />
            <KpiCard title="Return Records" tone="neutral" value={returns.length} />
            <KpiCard title="Movements (Item)" tone="neutral" value={movements.length} />
          </div>

          {(sales[0] || movements[0]) && <AppCard title="Latest Activity">
            <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm text-token-text-primary">
              {sales[0] && <span><strong>Last sale</strong> {sales[0].invoice_no || "Invoice"} · {formatDateTime(sales[0].created_at)}</span>}
              {movements[0] && <span><strong>Last item movement</strong> {movements[0].movement_type} · {formatDateTime(movements[0].created_at)}</span>}
            </div>
          </AppCard>}
          <AppCard title="Sales History">
            <StickyTable
              maxHeight={360}
              rows={sales}
              columns={[
                { key: "invoice_no", label: "Invoice", render: (r) => <span className="text-indigo-700 dark:text-indigo-300">{r.invoice_no}</span> },
                { key: "customer_name", label: "Customer", render: (r) => <span className="text-token-text-primary">{r.customer_name || "Walk-in"}</span> },
                { key: "quantity", label: "Qty", align: "right", render: (r) => <span className="text-token-text-secondary">{Number(r.quantity || 0)}</span> },
                { key: "unit_price", label: "Unit Price", align: "right", render: (r) => <span className="text-token-text-secondary">{Number(r.unit_price || 0).toLocaleString()}</span> },
                { key: "payment_method", label: "Payment", render: (r) => <span className="text-slate-500">{r.payment_method || "-"}</span> },
                { key: "created_at", label: "Date", render: (r) => <span className="text-slate-500">{r.created_at ? new Date(r.created_at).toLocaleString() : "-"}</span> },
              ]}
            />
          </AppCard>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <AppCard title="Warranty Linkage">
              <StickyTable
                maxHeight={300}
                rows={warranties}
                columns={[
                  { key: "warranty_code", label: "Warranty ID", render: (r) => <span className="text-indigo-700 dark:text-indigo-300">{r.warranty_code}</span> },
                  { key: "status", label: "Status", render: (r) => <span className="text-token-text-secondary">{r.status}</span> },
                  { key: "customer_name", label: "Customer", render: (r) => <span className="text-token-text-secondary">{r.customer_name || "-"}</span> },
                  { key: "end_date", label: "Expiry", render: (r) => <span className="text-slate-500">{r.end_date ? new Date(r.end_date).toLocaleDateString() : "-"}</span> },
                ]}
              />
            </AppCard>
            <AppCard title="Return History">
              <StickyTable
                maxHeight={300}
                rows={returns}
                columns={[
                  { key: "return_code", label: "Return ID", render: (r) => <span className="text-indigo-700 dark:text-indigo-300">{r.return_code}</span> },
                  { key: "return_type", label: "Type", render: (r) => <span className="text-token-text-secondary">{r.return_type}</span> },
                  { key: "decision_status", label: "Status", render: (r) => <span className="text-token-text-secondary">{r.decision_status}</span> },
                  { key: "quantity", label: "Qty", align: "right", render: (r) => <span className="text-token-text-secondary">{Number(r.quantity || 0)}</span> },
                  { key: "created_at", label: "Date", render: (r) => <span className="text-slate-500">{r.created_at ? new Date(r.created_at).toLocaleDateString() : "-"}</span> },
                ]}
              />
            </AppCard>
          </div>

          <AppCard title="Related Stock Movements">
            <StickyTable
              maxHeight={320}
              rows={movements}
              columns={[
                { key: "movement_type", label: "Type", render: (r) => <span className="text-token-text-primary">{r.movement_type}</span> },
                { key: "quantity", label: "Qty", align: "right", render: (r) => <span className="text-token-text-secondary">{Number(r.quantity || 0)}</span> },
                { key: "reference_type", label: "Ref", render: (r) => <span className="text-token-text-secondary">{r.reference_type || "-"}</span> },
                { key: "reference_id", label: "Ref ID", render: (r) => <span className="text-slate-500">{r.reference_id || "-"}</span> },
                { key: "note", label: "Note", render: (r) => <span className="text-slate-500">{r.note || "-"}</span> },
                { key: "created_at", label: "Date", render: (r) => <span className="text-slate-500">{r.created_at ? new Date(r.created_at).toLocaleString() : "-"}</span> },
              ]}
            />
          </AppCard>
        </>
      )}
    </div>
  );
}
