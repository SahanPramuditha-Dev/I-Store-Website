import { useEffect, useState } from "react";
import { Search } from "lucide-react";
import api from "../../lib/api";
import { formatLkr } from "../../config/chartTheme";
import { formatDate } from "../../lib/dateParser";
import { useFeedback } from "../../components/FeedbackProvider";
import { useFetch } from "../../hooks/useFetch";
import { usePermissionsUI } from "../../hooks/usePermissionUI";
import AppModal from "../../components/layout/AppModal";
import { Button, Select } from "../../components/UI";
import { DataTable, State, errorText } from "./shared";

function UseCreditDialog({ credit, onClose, onDone }) {
  const { toast } = useFeedback();
  const [amount, setAmount] = useState(String(credit.remaining_amount));
  const [invoice, setInvoice] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { data } = useFetch(`/pos/invoices?view=owing&page_size=100&q=${encodeURIComponent(credit.customer_name || "")}`, { staleTime: 0 });
  const owing = (data?.items || []).filter((row) => row.customer_name === credit.customer_name);
  const chosen = owing.find((row) => String(row.id) === invoice);
  const most = Math.min(credit.remaining_amount, chosen ? chosen.balance_due : Infinity);
  const blocked = !(Number(amount) > 0 && Number(amount) <= most);

  const save = async (event) => {
    event.preventDefault();
    if (blocked || busy) return;
    setBusy(true);
    setError("");
    try {
      await api.patch(`/store-credits/${credit.id}/use`, { amount: Number(amount), invoice_id: chosen?.id || null });
      toast("Store credit used.", "success");
      onDone();
    } catch (err) {
      setError(errorText(err, "The credit could not be used. Try again."));
      setBusy(false);
    }
  };

  return (
    <AppModal open onClose={onClose} title={`Use ${credit.credit_number}`} panelClassName="!max-w-lg">
      <form className="grid gap-4 p-5" onSubmit={save}>
        <p className="text-sm">{credit.customer_name} has {formatLkr(credit.remaining_amount)} left on this credit.</p>
        <label className="es-field">Pay towards
          <Select aria-label="Pay towards" value={invoice} onChange={(event) => {
            const next = owing.find((row) => String(row.id) === event.target.value);
            setInvoice(event.target.value);
            setAmount(String(Math.min(credit.remaining_amount, next ? next.balance_due : Infinity)));
          }}>
            <option value="">No invoice, just reduce the credit</option>
            {owing.map((row) => <option key={row.id} value={String(row.id)}>{`${row.invoice_no}, ${formatLkr(row.balance_due)} due`}</option>)}
          </Select>
        </label>
        <label className="es-field">Amount (LKR)
          <input type="number" className="field" min="0.01" max={most} step="0.01" value={amount} onChange={(event) => setAmount(event.target.value)} />
          {blocked && <small className="es-sub">Enter an amount up to {formatLkr(most)}.</small>}
        </label>
        {error && <p role="alert" className="es-alert is-danger">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={blocked || busy}>{busy ? "Saving…" : "Use credit"}</Button>
        </div>
      </form>
    </AppModal>
  );
}

export default function StoreCredits() {
  const { can } = usePermissionsUI();
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  const [openOnly, setOpenOnly] = useState(true);
  const [credit, setCredit] = useState(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setQ(text.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [text]);

  const query = useFetch(`/store-credits?open_only=${openOnly}&q=${encodeURIComponent(q)}`, { staleTime: 0 });
  const rows = Array.isArray(query.data) ? query.data : [];
  const usable = rows.filter((row) => row.status === "active");

  return (
    <>
      <dl className="es-facts" aria-label="Totals for the credits listed">
        <div><dt>Customers can still spend</dt><dd>{formatLkr(usable.reduce((sum, row) => sum + row.remaining_amount, 0))}</dd></div>
        <div><dt>Credits that can be used</dt><dd>{usable.length}</dd></div>
      </dl>
      <section className="es-card es-list" aria-label="Store credits">
        <div className="es-filters">
          <span className="es-search">
            <Search size={16} aria-hidden="true" />
            <input type="search" className="field" value={text} onChange={(event) => setText(event.target.value)}
              aria-label="Search store credits" placeholder="Customer, phone or credit number" />
          </span>
          <label className="es-check"><input type="checkbox" checked={!openOnly} onChange={(event) => setOpenOnly(!event.target.checked)} /> Include used and expired</label>
        </div>
        <DataTable
          label="Store credits" query={query} rows={rows} minWidth={760}
          emptyTitle={q ? "No credits match" : "No store credits"} emptyText="Store credit given on a return appears here."
          columns={[
            ["Credit", (row) => <strong>{row.credit_number}</strong>],
            ["Customer", (row) => row.customer_name || "-"],
            ["Given", (row) => formatDate(row.created_at, "-")],
            ["Use by", (row) => formatDate(row.expiry_date, "No end date")],
            ["Status", (row) => <State value={row.status} />],
            ["Given amount", (row) => formatLkr(row.amount), true],
            ["Left", (row) => <strong>{formatLkr(row.remaining_amount)}</strong>, true],
            ["", (row) => (row.status === "active" && row.remaining_amount > 0 && can("returns.store_credit")
              ? <Button size="sm" variant="secondary" onClick={() => setCredit(row)}>Use</Button> : null), true],
          ]}
        />
      </section>
      {credit && <UseCreditDialog credit={credit} onClose={() => setCredit(null)} onDone={() => { setCredit(null); query.refresh(); }} />}
    </>
  );
}
