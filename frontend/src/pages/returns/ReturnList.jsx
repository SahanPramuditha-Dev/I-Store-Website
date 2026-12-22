import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { MenuItem } from "@mui/material";
import { MoreHorizontal, Search } from "lucide-react";
import api from "../../lib/api";
import { formatLkr } from "../../config/chartTheme";
import { openPrintCenter } from "../../lib/printCenter";
import { useFeedback } from "../../components/FeedbackProvider";
import { useFetch } from "../../hooks/useFetch";
import { usePermissionsUI } from "../../hooks/usePermissionUI";
import { ActionDropdown, Button, Select } from "../../components/UI";
import { DataTable, State, errorText, when, words } from "./shared";
import SettleDialog from "./SettleDialog";

const EMPTY = { q: "", return_type: "", decision_status: "", date_from: "", date_to: "" };
const STATUSES = ["pending", "approved", "refunded", "exchanged", "rejected", "closed", "cancelled"];
const TYPES = ["return", "refund", "exchange", "warranty_replacement", "store_credit"];

/** The steps this return can take next, for someone with these permissions. */
function nextSteps(row, can) {
  if (row.source === "till") return [];
  const state = row.decision_status;
  const open = state === "pending" || state === "approved";
  const inspected = row.inspection_status !== "pending_inspection";
  const left = Number(row.total_return_amount || 0) - Number(row.refund_amount || 0) - Number(row.store_credit_amount || 0);
  const canSettle = (open || state === "refunded") && left > 0 && row.customer_id;
  return [
    state === "pending" && !inspected && can("returns.inspect") && ["inspect", "Mark as inspected"],
    state === "pending" && can("returns.approve") && ["approve", "Approve"],
    canSettle && inspected && can("returns.refund") && ["refund", "Refund"],
    open && can("returns.exchange") && ["exchange", "Exchange"],
    canSettle && can("returns.store_credit") && ["credit", "Give store credit"],
    state === "pending" && can("returns.reject") && ["reject", "Reject"],
    !["closed", "cancelled", "pending"].includes(state) && can("returns.approve") && ["close", "Close"],
    open && can("returns.cancel") && ["cancel", "Cancel this return"],
  ].filter(Boolean);
}

export default function ReturnList({ onCreate }) {
  const navigate = useNavigate();
  const { toast, prompt } = useFeedback();
  const { can } = usePermissionsUI();
  const [filters, setFilters] = useState(EMPTY);
  const [text, setText] = useState("");
  const [menu, setMenu] = useState(null);
  const [dialog, setDialog] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => setFilters((current) => (current.q === text.trim() ? current : { ...current, q: text.trim() })), 300);
    return () => window.clearTimeout(timer);
  }, [text]);

  const request = new URLSearchParams(Object.entries(filters).filter(([, value]) => value));
  const query = useFetch(`/returns?${request}`, { staleTime: 0 });
  const rows = Array.isArray(query.data) ? query.data : [];
  const filtered = Boolean(request.size);
  const sum = (name) => rows.reduce((total, row) => total + Number(row[name] || 0), 0);
  const set = (name) => (event) => setFilters((current) => ({ ...current, [name]: event.target.value }));

  const run = async (step, row) => {
    setMenu(null);
    if (["refund", "exchange", "credit"].includes(step)) {
      setDialog({ step, row });
      return;
    }
    let payload = {};
    if (step === "inspect") payload = { inspection_status: "inspected" };
    if (step === "reject" || step === "cancel") {
      const reason = await prompt(
        step === "reject" ? `Reject ${row.return_number}` : `Cancel ${row.return_number}`,
        "Write the reason. It is kept with the return.",
        { placeholder: "Reason", multiline: true, confirmText: step === "reject" ? "Reject return" : "Cancel return" },
      );
      if (reason === null) return;
      if (!reason.trim()) {
        toast("A reason is needed.", "warning");
        return;
      }
      payload = step === "reject" ? { rejection_reason: reason.trim() } : { reason: reason.trim() };
    }
    setBusy(true);
    try {
      await api.patch(`/returns/${row.id}/${step}`, payload);
      toast(`${row.return_number} updated.`, "success");
      query.refresh();
    } catch (error) {
      toast(errorText(error, "The return could not be updated."), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <dl className="es-facts" aria-label="Totals for the returns listed">
        <div><dt>Returns</dt><dd>{rows.length.toLocaleString("en-LK")}</dd></div>
        <div><dt>Waiting for a decision</dt><dd>{rows.filter((row) => row.decision_status === "pending").length}</dd></div>
        <div><dt>Refunded</dt><dd>{formatLkr(sum("refund_amount"))}</dd></div>
        <div><dt>Exchanges</dt><dd>{rows.filter((row) => row.decision_status === "exchanged").length}</dd></div>
      </dl>

      <section className="es-card es-list" aria-label="Return list">
        <div className="es-filters">
          <span className="es-search">
            <Search size={16} aria-hidden="true" />
            <input type="search" className="field" value={text} onChange={(event) => setText(event.target.value)}
              aria-label="Search returns" placeholder="Return or invoice number, customer or phone" />
          </span>
          <span className="es-pick"><Select aria-label="Status" value={filters.decision_status} onChange={set("decision_status")}>
            <option value="">Any status</option>
            {STATUSES.map((name) => <option key={name} value={name}>{words(name)}</option>)}
          </Select></span>
          <span className="es-pick"><Select aria-label="Type" value={filters.return_type} onChange={set("return_type")}>
            <option value="">Any type</option>
            {TYPES.map((name) => <option key={name} value={name}>{words(name)}</option>)}
          </Select></span>
          <label className="es-date">From <input type="date" className="field" value={filters.date_from} max={filters.date_to || undefined} onChange={set("date_from")} /></label>
          <label className="es-date">To <input type="date" className="field" value={filters.date_to} min={filters.date_from || undefined} onChange={set("date_to")} /></label>
          {filtered && <Button size="sm" variant="ghost" onClick={() => { setText(""); setFilters(EMPTY); }}>Clear</Button>}
        </div>

        <DataTable
          label="Returns" query={query} rows={rows} minWidth={1040}
          emptyTitle={filtered ? "No returns match" : "No returns yet"}
          emptyText={filtered ? "Change or clear the filters to see more." : "Returns made at Point of sale and returns opened here both appear in this list."}
          columns={[
            ["Return", (row) => <><strong>{row.return_number}</strong><small className="es-sub">{row.source === "till" ? "At the till" : "Opened here"}</small></>],
            ["Date", (row) => when(row.created_at)],
            ["Invoice", (row) => row.original_invoice_id
              ? <Link className="es-link" to={`/invoice/${row.original_invoice_id}`}>{row.original_invoice_number}</Link> : "-"],
            ["Customer", (row) => <>{row.customer_name || "Walk-in"}{row.customer_phone && <small className="es-sub">{row.customer_phone}</small>}</>],
            ["Item", (row) => <>{row.product_name || "-"}{row.quantity > 1 && ` x ${row.quantity}`}<small className="es-sub">{row.reason || words(row.return_type)}</small></>],
            ["Status", (row) => <State value={row.decision_status} />],
            ["Value", (row) => <strong>{formatLkr(row.total_return_amount)}</strong>, true],
            ["Refunded", (row) => (row.refund_amount > 0 ? formatLkr(row.refund_amount) : "-"), true],
            ["", (row) => (row.source === "case" ? (
              <Button size="sm" variant="ghost" disabled={busy} aria-haspopup="menu" aria-label={`Actions for ${row.return_number}`}
                onClick={(event) => setMenu({ anchor: event.currentTarget, row })}>
                <MoreHorizontal size={16} aria-hidden="true" />
              </Button>
            ) : null), true],
          ]}
        />
        {!rows.length && !filtered && !query.loading && !query.error && can("returns.create") && (
          <div><Button size="sm" onClick={onCreate}>New return case</Button></div>
        )}
      </section>

      <ActionDropdown anchorEl={menu?.anchor} open={Boolean(menu)} onClose={() => setMenu(null)}>
        {menu && nextSteps(menu.row, can).map(([step, label]) => (
          <MenuItem key={step} onClick={() => run(step, menu.row)}>{label}</MenuItem>
        ))}
        {menu && can("returns.print") && (
          <MenuItem onClick={() => openPrintCenter(navigate, { type: "return", ref: menu.row.id, paper: "thermal_80", template: "receipt" })}>
            Print receipt
          </MenuItem>
        )}
      </ActionDropdown>

      {dialog && (
        <SettleDialog {...dialog} onClose={() => setDialog(null)} onDone={() => { setDialog(null); query.refresh(); }} />
      )}
    </>
  );
}
