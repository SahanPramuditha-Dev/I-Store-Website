import { useState } from "react";
import { Link } from "react-router-dom";
import api from "../../lib/api";
import { formatLkr } from "../../config/chartTheme";
import { formatDate } from "../../lib/dateParser";
import { useFeedback } from "../../components/FeedbackProvider";
import { useFetch } from "../../hooks/useFetch";
import { usePermissionsUI } from "../../hooks/usePermissionUI";
import { Button, Select } from "../../components/UI";
import { DataTable, State, errorText, when, words } from "./shared";

function useDates() {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const request = new URLSearchParams([["date_from", from], ["date_to", to]].filter(([, value]) => value));
  const fields = (
    <>
      <label className="es-date">From <input type="date" className="field" value={from} max={to || undefined} onChange={(event) => setFrom(event.target.value)} /></label>
      <label className="es-date">To <input type="date" className="field" value={to} min={from || undefined} onChange={(event) => setTo(event.target.value)} /></label>
      {(from || to) && <Button size="sm" variant="ghost" onClick={() => { setFrom(""); setTo(""); }}>Clear</Button>}
    </>
  );
  return [request, fields];
}

const returnCell = (row) => (
  <><strong>{row.return_number || "-"}</strong><small className="es-sub">{row.source === "till" ? "At the till" : "Opened here"}</small></>
);

export function Refunds() {
  const { toast, prompt } = useFeedback();
  const { can } = usePermissionsUI();
  const [dates, dateFields] = useDates();
  const [method, setMethod] = useState("");
  const [busy, setBusy] = useState(false);
  if (method) dates.set("method", method);
  const query = useFetch(`/returns/reports/refunds?${dates}`, { staleTime: 0 });
  const rows = query.data?.rows || [];
  const waiting = rows.filter((row) => ["pending", "approved"].includes(row.refund_status));

  const change = async (row, step) => {
    let payload = {};
    if (step === "cancel") {
      const reason = await prompt(`Cancel ${row.refund_number}`, "Write the reason. It is kept with the refund.", {
        placeholder: "Reason", multiline: true, confirmText: "Cancel refund",
      });
      if (!reason?.trim()) return;
      payload = { reason: reason.trim() };
    }
    setBusy(true);
    try {
      await api.patch(`/refunds/${row.id}/${step}`, payload);
      toast(`${row.refund_number} updated.`, "success");
      query.refresh();
    } catch (error) {
      toast(errorText(error, "The refund could not be updated."), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <dl className="es-facts" aria-label="Totals for the refunds listed">
        <div><dt>Paid back</dt><dd>{formatLkr(query.data?.total_refunds)}</dd></div>
        <div><dt>Waiting to be paid</dt><dd>{formatLkr(waiting.reduce((sum, row) => sum + row.refund_amount, 0))}</dd></div>
        <div><dt>Refunds</dt><dd>{rows.length.toLocaleString("en-LK")}</dd></div>
      </dl>
      <section className="es-card es-list" aria-label="Refunds">
        <div className="es-filters">
          <span className="es-pick"><Select aria-label="Paid back by" value={method} onChange={(event) => setMethod(event.target.value)}>
            <option value="">Any method</option>
            {["cash", "card", "bank_transfer", "store_credit"].map((name) => <option key={name} value={name}>{words(name)}</option>)}
          </Select></span>
          {dateFields}
        </div>
        <DataTable
          label="Refunds" query={query} rows={rows} emptyTitle="No refunds" emptyText="Money paid back for a return appears here."
          columns={[
            ["Return", returnCell],
            ["Date", (row) => when(row.created_at)],
            ["Customer", (row) => row.customer_name || "Walk-in"],
            ["Paid back by", (row) => words(row.refund_method)],
            ["Status", (row) => <State value={row.refund_status} />],
            ["Amount", (row) => <strong>{formatLkr(row.refund_amount)}</strong>, true],
            ["", (row) => (row.source === "case" && ["pending", "approved"].includes(row.refund_status) ? (
              <span className="inline-flex gap-1">
                {row.refund_status === "pending" && can("returns.approve") && <Button size="sm" variant="secondary" disabled={busy} onClick={() => change(row, "approve")}>Approve</Button>}
                {row.refund_status === "approved" && can("returns.refund") && <Button size="sm" disabled={busy} onClick={() => change(row, "mark-paid")}>Mark as paid</Button>}
                {can("returns.cancel") && <Button size="sm" variant="ghost" disabled={busy} onClick={() => change(row, "cancel")}>Cancel</Button>}
              </span>
            ) : null), true],
          ]}
        />
      </section>
    </>
  );
}

export function Exchanges() {
  const [dates, dateFields] = useDates();
  const query = useFetch(`/returns/reports/exchanges?${dates}`, { staleTime: 0 });
  const difference = (row) => {
    if (row.price_difference === null || row.price_difference === undefined) return "-";
    if (row.price_difference === 0) return "Even";
    return `${formatLkr(Math.abs(row.price_difference))} ${row.price_difference > 0 ? "paid by customer" : "given back"}`;
  };
  return (
    <section className="es-card es-list" aria-label="Exchanges">
      <div className="es-filters">{dateFields}</div>
      <DataTable
        label="Exchanges" query={query} rows={query.data?.rows} emptyTitle="No exchanges" emptyText="Items swapped for another product appear here."
        columns={[
          ["Return", returnCell],
          ["Date", (row) => when(row.created_at)],
          ["Invoice", (row) => (row.original_invoice_id ? <Link className="es-link" to={`/invoice/${row.original_invoice_id}`}>{row.original_invoice_number}</Link> : "-")],
          ["Came back", (row) => row.old_product_name || "-"],
          ["Went out", (row) => row.new_product_name || "Not recorded"],
          ["Difference", difference, true],
        ]}
      />
    </section>
  );
}

const DAMAGED = ["hold", "repair", "scrap", "return_to_supplier"];

export function DamagedStock() {
  const { toast } = useFeedback();
  const { can } = usePermissionsUI();
  const [dates, dateFields] = useDates();
  const query = useFetch(`/damaged-stock?${dates}`, { staleTime: 0 });
  const rows = Array.isArray(query.data) ? query.data : [];

  const change = async (row, action) => {
    try {
      await api.patch(`/damaged-stock/${row.id}/action`, { action });
      toast("Damaged stock updated.", "success");
      query.refresh();
    } catch (error) {
      toast(errorText(error, "This could not be updated."), "error");
    }
  };

  return (
    <section className="es-card es-list" aria-label="Damaged stock">
      <div className="es-filters">{dateFields}</div>
      <DataTable
        label="Damaged stock" query={query} rows={rows} emptyTitle="No damaged stock" emptyText="Returned items that cannot go back on sale appear here."
        columns={[
          ["Item", (row) => <strong>{row.product_name || "-"}</strong>],
          ["Return", returnCell],
          ["Date", (row) => when(row.created_at)],
          ["Reason", (row) => words(row.damage_reason)],
          ["Quantity", (row) => row.quantity, true],
          ["What happens to it", (row) => (row.source === "case" && can("returns.approve") ? (
            <Select aria-label={`What happens to ${row.product_name || "this item"}`} value={row.action} onChange={(event) => change(row, event.target.value)}>
              {DAMAGED.map((name) => <option key={name} value={name}>{words(name)}</option>)}
            </Select>
          ) : <State value={row.action} />)],
        ]}
      />
    </section>
  );
}

export function ReturnSummary() {
  const [dates, dateFields] = useDates();
  const query = useFetch(`/returns/reports/summary?${dates}`, { staleTime: 0 });
  const { data: meta } = useFetch("/returns/meta");
  const totals = query.data?.summary || {};
  const reasons = query.data?.returns_by_reason || [];
  const most = Math.max(1, ...reasons.map((row) => row.return_count));
  const rules = meta?.rules || {};
  return (
    <>
      <div className="es-filters">{dateFields}</div>
      <dl className="es-facts" aria-label="Return totals">
        <div><dt>Returns</dt><dd>{totals.total_returns ?? 0}</dd></div>
        <div><dt>Value returned</dt><dd>{formatLkr(totals.total_return_value)}</dd></div>
        <div><dt>Paid back</dt><dd>{formatLkr(totals.total_refunds)}</dd></div>
        <div><dt>Exchanges</dt><dd>{totals.total_exchanges ?? 0}</dd></div>
        <div><dt>Damaged items</dt><dd>{totals.damaged_item_count ?? 0}</dd></div>
      </dl>
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="es-card">
          <h2>Why items came back</h2>
          {reasons.length ? (
            <ol className="es-ranked">
              {reasons.slice(0, 8).map((row) => (
                <li key={row.reason}>
                  <div className="es-ranked-head"><span>{row.reason}</span><strong>{row.return_count}</strong></div>
                  <span className="es-ranked-bar" style={{ width: `${(row.return_count / most) * 100}%` }} />
                  <small>{formatLkr(row.total_return_value)}</small>
                </li>
              ))}
            </ol>
          ) : <p className="text-sm text-token-text-muted">No returns in these dates.</p>}
        </section>
        <section className="es-card">
          <h2>Return rules</h2>
          <dl className="es-return-totals">
            <div><dt>Days to return an item</dt><dd>{rules.return_period_days ?? "-"}</dd></div>
            <div><dt>Refunds that need approval</dt><dd>Above {formatLkr(rules.refund_approval_threshold)}</dd></div>
            <div><dt>Check the item before a refund</dt><dd>{rules.require_inspection_before_refund ? "Yes" : "No"}</dd></div>
            <div><dt>Returns without an invoice</dt><dd>{rules.allow_returns_without_invoice ? "Allowed" : "Not allowed"}</dd></div>
          </dl>
          <p className="mt-3 text-sm"><Link className="es-link" to="/settings?tab=business_ops">Change the rules</Link></p>
        </section>
      </div>
      <section className="es-card es-list" aria-label="Returns by day">
        <DataTable
          label="Returns by day" query={query} rows={query.data?.returns_by_date} minWidth={420} emptyTitle="No returns in these dates"
          columns={[
            ["Day", (row) => formatDate(row.date, row.date)],
            ["Returns", (row) => row.return_count, true],
            ["Value", (row) => formatLkr(row.total_return_value), true],
          ]}
        />
      </section>
    </>
  );
}
