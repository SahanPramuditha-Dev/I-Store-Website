import InventoryExport from "./InventoryExport";
import { Link } from "react-router-dom";
import { useEffect, useState } from "react";
import { downloadCsv, downloadPdf, formatLabel } from "../../lib/tableUtils";
import { AppCard, StickyTable } from "../../components/MuiPrimitives";
import api from "../../lib/api";
import { Select } from "../../components/UI";
import { movementLabel } from "../../lib/stockMovements";

const PAGE_SIZE = 20;
const EXPORT_COLUMNS = [
  { label: "Item", value: "item_name" },
  { label: "Type", value: "movement_type" },
  { label: "Quantity", value: "quantity" },
  { label: "Reference Type", value: "reference_type" },
  { label: "Reference ID", value: "reference_id" },
  { label: "Note", value: "note" },
  { label: "Created At", value: "created_at" },
];

export default function InventoryMovements() {
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [typeFilter, setTypeFilter] = useState("All");
  const [page, setPage] = useState(1);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");

  useEffect(() => {
    const timer = setTimeout(() => { setSearch(query.trim()); setPage(1); }, 250);
    return () => clearTimeout(timer);
  }, [query]);

  const filters = new URLSearchParams();
  if (dateFrom) filters.set("date_from", dateFrom);
  if (dateTo) filters.set("date_to", `${dateTo}T23:59:59.999999`);
  if (search) filters.set("q", search);
  if (typeFilter !== "All") filters.set("movement_type", typeFilter);
  const pageUrl = `/inventory/movements?${filters}&page=${page}&page_size=${PAGE_SIZE}&include_metadata=true`;
  const [result, setResult] = useState({ url: null, data: null, error: "" });
  useEffect(() => {
    const controller = new AbortController();
    api.get(pageUrl, { signal: controller.signal })
      .then(({ data }) => {
        if (!controller.signal.aborted) setResult({ url: pageUrl, data, error: "" });
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setResult({ url: pageUrl, data: null, error: err?.userMessage || err.message });
        }
      });
    return () => controller.abort();
  }, [pageUrl]);

  const loading = result.url !== pageUrl;
  const data = loading ? null : result.data;
  const error = loading ? "" : result.error;
  const pageRows = data?.items || [];
  const types = ["All", ...(result.data?.types || (typeFilter === "All" ? [] : [typeFilter]))];
  const totalPages = Math.max(1, Math.ceil((data?.total || 0) / PAGE_SIZE));

  const exportMovements = async (format) => {
    if (exporting) return;
    setExporting(true);
    setExportError("");
    try {
      const rows = [];
      const batchSize = 500;
      let total;
      do {
        const { data: batch } = await api.get("/inventory/movements", {
          params: { ...Object.fromEntries(filters), offset: rows.length, limit: batchSize, include_metadata: true },
        });
        total ??= batch.total;
        rows.push(...batch.items);
        if (batch.items.length < batchSize) break;
      } while (rows.length < total);
      if (format === "CSV") downloadCsv("inventory-movements.csv", EXPORT_COLUMNS, rows);
      else await downloadPdf("inventory-movements", "Inventory Movements Report", EXPORT_COLUMNS, rows);
    } catch (err) {
      setExportError(err?.userMessage || err?.message || "Export failed");
    } finally {
      setExporting(false);
    }
  };

  return (
    <AppCard
      title="Stock movements"
      actions={(
        <InventoryExport disabled={exporting || loading || query.trim() !== search} onCsv={() => exportMovements("CSV")}
          onPdf={() => exportMovements("PDF")} />
      )}
    >
        <div className="mb-3 grid grid-cols-2 gap-2 lg:grid-cols-[1fr_1fr_2fr_1fr]">
          <input type="date" aria-label="Movement start date" className="field" value={dateFrom} onChange={(event) => { setDateFrom(event.target.value); setPage(1); }} />
          <input type="date" aria-label="Movement end date" className="field" value={dateTo} onChange={(event) => { setDateTo(event.target.value); setPage(1); }} />
          <input value={query} maxLength={250} onChange={(e) => setQuery(e.target.value)} placeholder="Search product, note or reference" className="field" />
          <Select value={typeFilter} onChange={(e) => { setTypeFilter(e.target.value); setPage(1); }} className="field">
            {types.map((t) => <option key={t} value={t}>{movementLabel(t)}</option>)}
          </Select>
        </div>
      {exportError && <p role="alert" className="text-xs text-rose-700 dark:text-rose-400">{exportError}</p>}
      <StickyTable
        maxHeight={620}
        rows={pageRows}
        columns={[
          { key: "item_name", label: "Item", render: (r) => <span className="text-token-text-primary">{r.item_name}</span> },
          { key: "movement_type", label: "Type", render: (r) => <span className="text-token-text-secondary">{movementLabel(r.movement_type)}</span> },
          { key: "quantity", label: "Qty", render: (r) => <span className={Number(r.quantity) >= 0 ? "text-emerald-700 dark:text-emerald-300" : "text-rose-700 dark:text-rose-300"}>{Number(r.quantity) >= 0 ? "+" : ""}{r.quantity}</span> },
          { key: "reference", label: "Reference", render: (r) => r.reference_id && ["grn", "grn_cancel", "stock_take_post", "sale"].includes(r.reference_type)
            ? <Link className="text-indigo-700 underline dark:text-indigo-300" to={r.reference_type === "sale" ? `/invoice/${r.reference_id}` : r.reference_type === "stock_take_post" ? `/inventory/stock-take/${r.reference_id}` : `/inventory/grn?receipt=${r.reference_id}`}>{formatLabel(r.reference_type)} {r.reference_id}</Link>
            : <span className="text-token-text-secondary">{formatLabel(r.reference_type) || "-"} {r.reference_id || ""}</span> },
          { key: "note", label: "Note", render: (r) => <span className="text-slate-500">{r.note || "-"}</span> },
          { key: "created_at", label: "Time", render: (r) => <span className="text-slate-500">{r.created_at ? new Date(r.created_at).toLocaleString() : "-"}</span> },
        ]}
      />
      <div className="mt-2 flex items-center justify-between text-xs text-token-text-secondary">
        <span role="status">{exporting ? "Preparing export…" : loading ? "Loading movements…" : error || `${data?.total || 0} movements`}</span>
        <div className="inline-flex items-center gap-1">
          <button disabled={loading || page <= 1} onClick={() => setPage((p) => p - 1)} className="rounded border border-white/10 px-2 py-1 disabled:opacity-40">Prev</button>
          <span>{page} / {totalPages}</span>
          <button disabled={loading || page >= totalPages} onClick={() => setPage((p) => p + 1)} className="rounded border border-white/10 px-2 py-1 disabled:opacity-40">Next</button>
        </div>
      </div>
    </AppCard>
  );
}
