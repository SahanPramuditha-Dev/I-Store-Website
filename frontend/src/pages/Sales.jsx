import { useEffect, useState } from "react";
import { Link, useNavigate, useOutletContext, useSearchParams } from "react-router-dom";
import { CornerUpLeft, Plus, Printer, Search } from "lucide-react";
import { AppTableEmptyRow, AppTableHead, AppTableShell, Badge, Button, ErrorState, Loading, PageHeader, Select } from "../components/UI";
import { useFetch } from "../hooks/useFetch";
import { formatLkr } from "../config/chartTheme";
import { useFeedback } from "../components/FeedbackProvider";
import { usePermissionsUI } from "../hooks/usePermissionUI";
import { formatDate } from "../lib/dateParser";
import { printInvoices } from "../lib/printInvoices";

const VIEWS = [
  ["all", "All"], ["paid", "Paid"], ["owing", "Money owed"], ["overdue", "Overdue"], ["refunds", "Refunds"], ["voided", "Voided"],
];
const PAGE_SIZE = 25;

function invoiceState(row) {
  if (row.is_voided) return ["Voided", "slate"];
  if (row.is_return) return ["Refund", "red"];
  if (row.invoice_status === "refunded") return ["Refunded", "red"];
  if (row.invoice_status === "partially_refunded") return ["Part refunded", "amber"];
  if (row.balance_due > 0) return [`${formatLkr(row.balance_due)} due`, row.is_overdue ? "red" : "amber"];
  return ["Paid", "green"];
}

export default function Sales() {
  const navigate = useNavigate();
  const { canOpenPath } = useOutletContext();
  const [params, setParams] = useSearchParams();
  const value = (name, fallback = "") => params.get(name) || fallback;
  const view = value("view", "all");
  const page = Math.max(1, Number(params.get("page")) || 1);
  const [text, setText] = useState(value("q"));
  const { toast } = useFeedback();
  const { can } = usePermissionsUI();
  const [picked, setPicked] = useState([]);
  const [printing, setPrinting] = useState(false);

  const setFilters = (changes) =>
    setParams((current) => {
      const next = new URLSearchParams(current);
      Object.entries({ page: "", ...changes }).forEach(([name, entry]) => (entry ? next.set(name, entry) : next.delete(name)));
      return next;
    }, { replace: true });

  useEffect(() => {
    if (text.trim() === value("q")) return undefined;
    const timer = window.setTimeout(() => setFilters({ q: text.trim() }), 300);
    return () => window.clearTimeout(timer);
  });

  const request = new URLSearchParams({ view, page: String(page), page_size: String(PAGE_SIZE) });
  const filters = { q: value("q"), payment_method: value("method"), date_from: value("from"), date_to: value("to") };
  Object.entries(filters).forEach(([name, entry]) => entry && request.set(name, entry));
  const { data, loading, error, refresh } = useFetch(`/pos/invoices?${request}`, { staleTime: 0 });

  const rows = data?.items || [];
  // Only what is on screen can be ticked, so what prints is what you see.
  const chosen = rows.filter((row) => picked.includes(row.id));
  const canPrint = can("pos.reprint");
  const printChosen = async () => {
    setPrinting(true);
    try {
      await printInvoices(chosen.map((row) => row.id));
    } catch {
      toast("The invoices could not be prepared for printing.", "error");
    } finally {
      setPrinting(false);
    }
  };
  const total = data?.total || 0;
  const lastPage = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const filtered = Object.values(filters).some(Boolean) || view !== "all";

  return (
    <div className="app-page-shell gap-4">
      <PageHeader title="Invoices" action={canOpenPath("/pos") && (
        <Button size="sm" onClick={() => navigate("/pos")}><Plus size={15} aria-hidden="true" /> New sale</Button>
      )} />

      <dl className="es-facts" aria-label="Totals for the invoices listed">
        <div><dt>Sold</dt><dd>{formatLkr(data?.summary?.sold)}</dd></div>
        <div><dt>Refunded</dt><dd>{formatLkr(data?.summary?.refunded)}</dd></div>
        <div><dt>Still owed</dt><dd>{formatLkr(data?.summary?.owing)}</dd></div>
        <div><dt>Invoices</dt><dd>{total.toLocaleString("en-LK")}</dd></div>
      </dl>

      <section className="es-card es-list" aria-label="Invoice list">
        <div className="es-filters">
          <div className="es-segment" role="group" aria-label="Show">
            {VIEWS.map(([id, label]) => (
              <button key={id} type="button" aria-pressed={view === id} onClick={() => setFilters({ view: id === "all" ? "" : id })}>
                {label} {data?.counts && <small>{data.counts[id]}</small>}
              </button>
            ))}
          </div>
          <span className="es-search">
            <Search size={16} aria-hidden="true" />
            <input type="search" className="field" value={text} onChange={(event) => setText(event.target.value)}
              aria-label="Search invoices" placeholder="Invoice number, customer or phone" />
          </span>
          <span className="es-pick"><Select aria-label="Payment method" value={value("method")} onChange={(event) => setFilters({ method: event.target.value })}>
            <option value="">Any payment</option>
            {["Cash", "Card", "Bank Transfer", "Credit", "Multiple"].map((name) => <option key={name}>{name}</option>)}
          </Select></span>
          <label className="es-date">From <input type="date" className="field" value={value("from")} max={value("to") || undefined}
            onChange={(event) => setFilters({ from: event.target.value })} /></label>
          <label className="es-date">To <input type="date" className="field" value={value("to")} min={value("from") || undefined}
            onChange={(event) => setFilters({ to: event.target.value })} /></label>
          {filtered && <Button size="sm" variant="ghost" onClick={() => { setText(""); setParams({}, { replace: true }); }}>Clear</Button>}
        </div>

        {chosen.length > 0 && (
          <div className="es-filters" role="group" aria-label="Ticked invoices">
            <strong>{chosen.length} ticked</strong>
            <Button size="sm" disabled={printing} onClick={printChosen}>
              <Printer size={14} aria-hidden="true" /> {printing ? "Preparing…" : chosen.length === 1 ? "Print invoice" : `Print ${chosen.length} invoices`}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setPicked([])}>Untick all</Button>
          </div>
        )}

        {error ? (
          <ErrorState text="The invoices could not be loaded." action={<Button size="sm" onClick={refresh}>Try again</Button>} />
        ) : loading && !data ? (
          <Loading text="Loading invoices…" />
        ) : (
          <AppTableShell minWidth={900} aria-label="Invoices">
            <AppTableHead>
              <tr>
                {canPrint && (
                  <th><input type="checkbox" aria-label="Tick every invoice on this page" checked={rows.length > 0 && chosen.length === rows.length}
                    onChange={(event) => setPicked(event.target.checked ? rows.map((row) => row.id) : [])} /></th>
                )}
                <th>Invoice</th><th>Date</th><th>Customer</th><th>Items</th><th>Payment</th><th>Served by</th>
                <th>Status</th><th className="es-num">Total</th><th><span className="sr-only">Actions</span></th>
              </tr>
            </AppTableHead>
            <tbody>
              {rows.map((row) => {
                const [label, tone] = invoiceState(row);
                const canReturn = !row.is_return && !row.is_voided && row.invoice_status !== "refunded" && canOpenPath("/pos");
                return (
                  <tr key={row.id}>
                    {canPrint && (
                      <td><input type="checkbox" aria-label={`Tick ${row.invoice_no}`} checked={picked.includes(row.id)}
                        onChange={(event) => setPicked((current) => (event.target.checked ? [...current, row.id] : current.filter((id) => id !== row.id)))} /></td>
                    )}
                    <td><Link to={`/invoice/${row.id}`} className="es-link">{row.invoice_no}</Link></td>
                    <td>{new Date(row.created_at).toLocaleString([], { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}</td>
                    <td>{row.customer_name || "Walk-in"}{row.customer_phone && <small className="es-sub">{row.customer_phone}</small>}</td>
                    <td>{row.item_count}</td>
                    <td>{row.payment_method}</td>
                    <td>{row.staff || "-"}</td>
                    <td>
                      <Badge tone={tone}>{label}</Badge>
                      {row.balance_due > 0 && !row.is_voided && !row.is_return && (
                        <small className={`es-sub${row.is_overdue ? " es-late" : ""}`}>{row.is_overdue ? "Overdue since" : "Pay by"} {formatDate(row.due_date)}</small>
                      )}
                    </td>
                    <td className="es-num"><strong>{formatLkr(row.total)}</strong></td>
                    <td className="es-num">
                      {canReturn && (
                        <Button size="sm" variant="ghost" aria-label={`Return or exchange ${row.invoice_no}`}
                          onClick={() => navigate("/pos", { state: { returnInvoice: row.invoice_no } })}>
                          <CornerUpLeft size={14} aria-hidden="true" /> Return
                        </Button>
                      )}
                    </td>
                  </tr>
                );
              })}
              {!rows.length && (
                <AppTableEmptyRow colSpan={canPrint ? 10 : 9} title={filtered ? "No invoices match" : "No invoices yet"}
                  text={filtered ? "Change or clear the filters to see more." : "Sales made in Point of sale appear here."} />
              )}
            </tbody>
          </AppTableShell>
        )}

        {total > PAGE_SIZE && (
          <nav className="es-pager" aria-label="Pages">
            <span>{(page - 1) * PAGE_SIZE + 1} to {Math.min(page * PAGE_SIZE, total)} of {total.toLocaleString("en-LK")}</span>
            <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => setFilters({ page: String(page - 1) })}>Previous</Button>
            <Button size="sm" variant="secondary" disabled={page >= lastPage} onClick={() => setFilters({ page: String(page + 1) })}>Next</Button>
          </nav>
        )}
      </section>
    </div>
  );
}
