import InventoryExport from "./InventoryExport";
import { toLocalIsoDate } from "../../lib/dateParser";
import AppModal from "../../components/layout/AppModal";
import { useMemo, useState } from "react";
import api from "../../lib/api";
import { useFetch } from "../../hooks/useFetch";
import { downloadCsv, downloadPdf, paginateRows } from "../../lib/tableUtils";
import { AppCard, StickyTable } from "../../components/MuiPrimitives";
import { Select, ProductSelect } from "../../components/UI";

function offerStatus(offer, today) {
  if (!offer.is_active) return "Inactive";
  if (offer.end_date && offer.end_date.slice(0, 10) < today) return "Expired";
  if (offer.start_date && offer.start_date.slice(0, 10) > today) return "Scheduled";
  return "Active";
}

export default function InventoryDiscounts() {
  const { data: items } = useFetch("/inventory");
  const { data, setData } = useFetch("/inventory/discounts");
  const rows = data || [];
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("All");
  const [page, setPage] = useState(1);
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState({ item_id: "", discount_type: "percentage", value: 0, start_date: "", end_date: "", note: "" });

  const today = toLocalIsoDate(new Date());
  const item = (items || []).find((row) => row.id === Number(form.item_id));
  const value = Number(form.value);
  const price = Number(item?.sale_price || 0);
  const validDates = !form.start_date || !form.end_date || form.start_date <= form.end_date;
  const validValue = value > 0 && (form.discount_type !== "percentage" || value <= 100);
  const finalPrice = Math.max(0, price - (form.discount_type === "percentage" ? price * value / 100 : value));
  const overlaps = rows.some((row) => row.is_active && Number(row.item_id) === Number(form.item_id)
    && (!form.end_date || !row.start_date || row.start_date.slice(0, 10) <= form.end_date)
    && (!form.start_date || !row.end_date || row.end_date.slice(0, 10) >= form.start_date));

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => {
      const matchQ = !q || String(r.item_name || "").toLowerCase().includes(q);
      const matchStatus = statusFilter === "All" || statusFilter === offerStatus(r, today);
      return matchQ && matchStatus;
    });
  }, [rows, query, statusFilter, today]);
  const { pageRows, totalPages } = paginateRows(filtered, page, 20);

  const add = async () => {
    if (!item || !validValue || !validDates) return;
    const payload = {
      item_id: Number(form.item_id),
      discount_type: form.discount_type,
      value: Number(form.value),
      start_date: form.start_date || null,
      end_date: form.end_date || null,
      note: form.note || null,
      is_active: true,
    };
    const res = await api.post("/inventory/discounts", payload);
    setFormOpen(false);
    const item = (items || []).find((i) => i.id === payload.item_id);
    setData([{ ...res.data, item_name: item?.name || "" }, ...rows]);
    setForm({ item_id: "", discount_type: "percentage", value: 0, start_date: "", end_date: "", note: "" });
  };

  return (
    <div className="space-y-3">
      <AppModal open={formOpen} onClose={() => setFormOpen(false)} title="Create Discount Offer">
        <div className="grid grid-cols-1 gap-2 md:grid-cols-6">
          <ProductSelect
            value={form.item_id}
            products={items || []}
            placeholder="-- Select product --"
            onChange={(e) => setForm({ ...form, item_id: e.target.value })}
          />
          <Select className="rounded-lg border border-token-border-interactive bg-surface-input px-3 py-2 text-sm text-token-text-primary" value={form.discount_type} onChange={(e) => setForm({ ...form, discount_type: e.target.value })}>
            <option value="percentage">Percentage</option>
            <option value="fixed">Fixed</option>
          </Select>
          <input type="number" min="0" className="rounded-lg border border-token-border-interactive bg-surface-input px-3 py-2 text-sm text-token-text-primary" placeholder="Value" value={form.value} onChange={(e) => setForm({ ...form, value: e.target.value })} />
          <input type="date" className="rounded-lg border border-token-border-interactive bg-surface-input px-3 py-2 text-sm text-token-text-primary" value={form.start_date} onChange={(e) => setForm({ ...form, start_date: e.target.value })} />
          <input type="date" className="rounded-lg border border-token-border-interactive bg-surface-input px-3 py-2 text-sm text-token-text-primary" value={form.end_date} onChange={(e) => setForm({ ...form, end_date: e.target.value })} />
          <button disabled={!item || !validValue || !validDates} onClick={add} className="rounded-lg bg-indigo-600 px-3 py-2 text-xs font-bold text-white disabled:opacity-50">Save Discount</button>
        </div>
        {item && validValue && <p className="mt-3 text-sm text-token-text-primary">Offer price <strong>LKR {finalPrice.toLocaleString(undefined, { maximumFractionDigits: 2 })}</strong></p>}
        {!validDates && <p role="alert" className="mt-2 text-sm text-rose-700 dark:text-rose-300">End date must be on or after the start date.</p>}
        {overlaps && <p role="status" className="mt-2 text-sm text-amber-800 dark:text-amber-300">Another offer for this product overlaps these dates.</p>}
      </AppModal>

      <AppCard
        title="Discount List"
        actions={(
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="rounded-lg bg-indigo-600 px-3 py-2 text-xs font-bold text-white hover:bg-indigo-500" onClick={() => { setFormOpen(true); }}>New Offer</button>
            <input value={query} onChange={(e) => { setQuery(e.target.value); setPage(1); }} placeholder="Search product..." className="rounded-lg border border-token-border-interactive bg-surface-input px-3 py-1.5 text-xs text-token-text-primary" />
            <Select value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }} className="rounded-lg border border-token-border-interactive bg-surface-input px-3 py-1.5 text-xs text-token-text-primary">
              <option value="All">All</option>
              <option value="Active">Active</option>
              <option value="Scheduled">Scheduled</option>
              <option value="Expired">Expired</option>
              <option value="Inactive">Inactive</option>
            </Select>
            <InventoryExport onCsv={() => downloadCsv("inventory-discounts.csv", [
              { label: "Product", value: "item_name" },
              { label: "Type", value: "discount_type" },
              { label: "Value", value: "value" },
              { label: "Start Date", value: "start_date" },
              { label: "End Date", value: "end_date" },
              { label: "Active", value: (r) => r.is_active ? "Yes" : "No" },
            ], filtered)}
              onPdf={async () => downloadPdf("inventory-discounts", "Inventory Discounts Report", [
              { label: "Product", value: "item_name" },
              { label: "Type", value: "discount_type" },
              { label: "Value", value: "value" },
              { label: "Start Date", value: "start_date" },
              { label: "End Date", value: "end_date" },
              { label: "Active", value: (r) => r.is_active ? "Yes" : "No" },
            ], filtered)} />
          </div>
        )}
      >
        <StickyTable
          maxHeight={560}
          rows={pageRows}
          columns={[
            { key: "item_name", label: "Product", render: (r) => <span className="text-token-text-primary">{r.item_name}</span> },
            { key: "discount_type", label: "Type", render: (r) => <span className="text-token-text-secondary">{r.discount_type}</span> },
            { key: "value", label: "Value", render: (r) => <span className="text-token-text-secondary">{r.discount_type === "percentage" ? `${r.value}%` : `LKR ${Number(r.value || 0).toLocaleString()}`}</span> },
            { key: "period", label: "Period", render: (r) => <span className="text-slate-500">{r.start_date ? new Date(r.start_date).toLocaleDateString() : "-"} to {r.end_date ? new Date(r.end_date).toLocaleDateString() : "-"}</span> },
            { key: "is_active", label: "Status", render: (r) => <span className={`text-xs ${offerStatus(r, today) === "Active" ? "text-emerald-700 dark:text-emerald-300" : "text-token-text-secondary"}`}>{offerStatus(r, today)}</span> },
          ]}
        />
        <div className="mt-2 flex items-center justify-between text-xs text-token-text-secondary">
          <span>{filtered.length} discount records</span>
          <div className="inline-flex items-center gap-1">
            <button disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="rounded border border-white/10 px-2 py-1 disabled:opacity-40">Prev</button>
            <span>{page} / {totalPages}</span>
            <button disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)} className="rounded border border-white/10 px-2 py-1 disabled:opacity-40">Next</button>
          </div>
        </div>
      </AppCard>
    </div>
  );
}
