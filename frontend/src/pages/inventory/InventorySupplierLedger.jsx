import { toLocalIsoDate } from "../../lib/dateParser";
import { useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import api from "../../lib/api";
import { useFetch } from "../../hooks/useFetch";
import { AppCard, StickyTable } from "../../components/MuiPrimitives";
import { Select, KpiCard } from "../../components/UI";

export default function InventorySupplierLedger() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { data: suppliers } = useFetch("/inventory/suppliers");
  const supplierId = searchParams.get("supplier") || "";
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [account, setAccount] = useState(null);
  const [payment, setPayment] = useState({ amount: "", note: "" });
  const [note, setNote] = useState("");

  const supplierOptions = suppliers || [];

  const loadAccount = async (id, signal) => {
    if (!id) {
      setAccount(null);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const res = await api.get(`/inventory/suppliers/${id}/account`, { signal });
      if (!signal?.aborted) setAccount(res.data);
    } catch (err) {
      if (!signal?.aborted) setError(err.userMessage || "Could not load supplier account.");
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  };

  useEffect(() => {
    if (!supplierId) return undefined;
    const controller = new AbortController();
    loadAccount(supplierId, controller.signal);
    return () => controller.abort();
  }, [supplierId]);

  const submitPayment = async () => {
    const amount = Number(payment.amount || 0);
    if (!supplierId || amount <= 0) return;
    await api.post(`/inventory/suppliers/${supplierId}/payments`, {
      amount,
      note: payment.note || null,
    });
    setPayment({ amount: "", note: "" });
    await loadAccount(supplierId);
  };

  const submitNote = async () => {
    const text = String(note || "").trim();
    if (!supplierId || text.length < 2) return;
    await api.post(`/inventory/suppliers/${supplierId}/notes`, { note: text });
    setNote("");
    await loadAccount(supplierId);
  };

  const currentAccount = String(account?.supplier?.id) === supplierId ? account : null;
  const summary = currentAccount?.summary || {};
  const ledgerEntries = currentAccount?.ledger_entries || [];
  const poRows = currentAccount?.purchase_orders || [];
  const grnRows = currentAccount?.grns || [];
  const outstanding = Number(summary.outstanding_balance || 0);
  const outstandingTone = outstanding > 0 ? "warning" : "success";

  const historyMayBeIncomplete = ledgerEntries.length >= 400 || grnRows.length >= 250;
  const ledgerGrnIds = new Set(ledgerEntries.filter((entry) => String(entry.direction).toLowerCase() === "debit" && String(entry.reference_type).toLowerCase() === "grn")
    .map((entry) => Number(entry.reference_id)));
  const legacyReceipts = grnRows.filter((row) => !ledgerGrnIds.has(Number(row.id))).map((row) => ({
    id: `grn-${row.id}`, direction: "debit", entry_type: "Legacy receipt", reference_type: "GRN",
    reference_id: row.id, created_at: row.created_at, signed_amount: Number(row.grn_total || 0), amount: Number(row.grn_total || 0),
  }));
  const chronologicalEntries = [...ledgerEntries, ...legacyReceipts].sort((a, b) =>
    new Date(a.created_at) - new Date(b.created_at) || String(a.id).localeCompare(String(b.id), undefined, { numeric: true }));
  let runningBalance = Number(summary.opening_balance || 0);
  let periodOpening = runningBalance;
  const datedEntries = chronologicalEntries.flatMap((entry) => {
    const date = toLocalIsoDate(entry.created_at);
    if (dateTo && date > dateTo) return [];
    runningBalance += Number(entry.signed_amount || 0);
    if (dateFrom && date < dateFrom) {
      periodOpening = runningBalance;
      return [];
    }
    return [{ ...entry, runningBalance }];
  }).reverse();

  const latestMemo = useMemo(
    () => ledgerEntries.find((row) => String(row.direction || "").toLowerCase() === "memo"),
    [ledgerEntries]
  );

  return (
    <div className="space-y-3">
      <AppCard title="Supplier Ledger">
        <div className="grid grid-cols-1 gap-2 md:grid-cols-5">
          <Select
            value={supplierId}
            onChange={(e) => setSearchParams(e.target.value ? { supplier: e.target.value } : {})}
            className="rounded-lg border border-token-border-interactive bg-surface-input px-3 py-2 text-sm text-token-text-primary"
          >
            <option value="">Select supplier</option>
            {supplierOptions.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
          <button
            onClick={() => supplierId && loadAccount(supplierId)}
            className="rounded-lg border border-token-border-subtle dark:border-white/10 bg-surface-ground dark:bg-white/5 px-3 py-2 text-xs font-bold text-token-text-secondary dark:text-slate-200"
          >
            Refresh
          </button>
          <button
            onClick={() => supplierId && navigate(`/inventory/suppliers?supplier=${supplierId}`)}
            className="rounded-lg border border-token-border-subtle dark:border-white/10 bg-surface-ground dark:bg-white/5 px-3 py-2 text-xs font-bold text-token-text-secondary dark:text-slate-200"
          >
            Open Supplier Master
          </button>
          <input type="date" aria-label="Ledger start date" className="field" value={dateFrom} max={dateTo || undefined} onChange={(event) => setDateFrom(event.target.value)} />
          <input type="date" aria-label="Ledger end date" className="field" value={dateTo} min={dateFrom || undefined} onChange={(event) => setDateTo(event.target.value)} />
        </div>
      </AppCard>

      {error && supplierId && <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">{error}</p>}
      {loading && supplierId && (
        <AppCard title="Loading">
          <p className="text-sm text-token-text-secondary">Loading supplier account...</p>
        </AppCard>
      )}

      {currentAccount && (
        <>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
            <KpiCard title="Opening balance" tone="neutral" value={"LKR " + Number(summary.opening_balance || 0).toLocaleString()} />
            <KpiCard title="Purchase debits" tone="info" value={"LKR " + Number(summary.total_debits || 0).toLocaleString()} />
            <KpiCard title="Payments" tone="success" value={"LKR " + Number(summary.total_credits || 0).toLocaleString()} />
            <KpiCard title="Outstanding" tone={outstandingTone} value={"LKR " + outstanding.toLocaleString()} />
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <AppCard title="Record Payment">
              <div className="grid grid-cols-1 gap-2 md:grid-cols-3">
                <input
                  type="number"
                  min="0"
                  value={payment.amount}
                  onChange={(e) => setPayment({ ...payment, amount: e.target.value })}
                  placeholder="Amount"
                  className="rounded-lg border border-token-border-interactive bg-surface-input px-3 py-2 text-sm text-token-text-primary"
                />
                <input
                  value={payment.note}
                  onChange={(e) => setPayment({ ...payment, note: e.target.value })}
                  placeholder="Payment note"
                  className="rounded-lg border border-token-border-interactive bg-surface-input px-3 py-2 text-sm text-token-text-primary"
                />
                <button onClick={submitPayment} className="rounded-lg bg-emerald-600 px-3 py-2 text-xs font-bold text-white">
                  Post Payment
                </button>
              </div>
            </AppCard>
            <AppCard title="Add Account Note">
              <div className="grid grid-cols-1 gap-2 md:grid-cols-3">
                <input
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Write note..."
                  className="rounded-lg border border-token-border-interactive bg-surface-input px-3 py-2 text-sm text-token-text-primary md:col-span-2"
                />
                <button onClick={submitNote} className="rounded-lg bg-indigo-600 px-3 py-2 text-xs font-bold text-white">
                  Save Note
                </button>
              </div>
              {latestMemo && (
                <p className="mt-2 text-xs text-token-text-secondary">
                  Latest note: <span className="text-token-text-primary">{latestMemo.note}</span>
                </p>
              )}
            </AppCard>
          </div>

          <AppCard title="Supplier Ledger Timeline">
            {historyMayBeIncomplete ? (
              <p className="mb-2 text-sm text-token-text-secondary">This account reached the history limit. Period balances require complete transaction history.</p>
            ) : (
              <p className="mb-2 text-sm font-semibold text-token-text-primary">Opening LKR {periodOpening.toLocaleString()} · Closing LKR {runningBalance.toLocaleString()}</p>
            )}
            <StickyTable
              maxHeight={420}
              rows={datedEntries}
              columns={[
                { key: "created_at", label: "Date", render: (r) => <span className="text-token-text-secondary">{r.created_at ? new Date(r.created_at).toLocaleString() : "-"}</span> },
                { key: "entry_type", label: "Type", render: (r) => <span className="text-token-text-primary uppercase text-xs">{r.entry_type}</span> },
                { key: "direction", label: "Direction", render: (r) => <span className="text-token-text-secondary uppercase text-xs">{r.direction}</span> },
                {
                  key: "amount",
                  label: "Amount",
                  align: "right",
                  render: (r) => (
                    <span className={Number(r.signed_amount || 0) >= 0 ? "text-rose-700 dark:text-rose-300" : "text-emerald-700 dark:text-emerald-300"}>
                      {Number(r.amount || 0).toLocaleString()}
                    </span>
                  ),
                },
                { key: "runningBalance", label: "Balance", align: "right", render: (entry) => historyMayBeIncomplete ? "—" : `LKR ${entry.runningBalance.toLocaleString()}` },
                { key: "reference", label: "Reference", render: (r) => <span className="text-slate-500">{r.reference_type || "-"} {r.reference_id ? `#${r.reference_id}` : ""}</span> },
                { key: "note", label: "Note", render: (r) => <span className="text-token-text-secondary">{r.note || "-"}</span> },
              ]}
            />
          </AppCard>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <AppCard title="Purchase Order History">
              <StickyTable
                maxHeight={320}
                rows={poRows}
                columns={[
                  { key: "po_number", label: "PO", render: (r) => <span className="text-indigo-700 dark:text-indigo-300">{r.po_number}</span> },
                  { key: "status", label: "Status", render: (r) => <span className="text-token-text-secondary">{r.status}</span> },
                  { key: "total_cost", label: "Value", align: "right", render: (r) => <span className="text-token-text-primary">{Number(r.total_cost || 0).toLocaleString()}</span> },
                  { key: "created_at", label: "Date", render: (r) => <span className="text-slate-500">{r.created_at ? new Date(r.created_at).toLocaleDateString() : "-"}</span> },
                ]}
              />
            </AppCard>
            <AppCard title="GRN History">
              <StickyTable
                maxHeight={320}
                rows={grnRows}
                columns={[
                  { key: "grn_no", label: "GRN", render: (r) => <span className="text-indigo-700 dark:text-indigo-300">{r.grn_no}</span> },
                  { key: "po_id", label: "Linked PO", render: (r) => <span className="text-token-text-secondary">{r.po_id ? `PO #${r.po_id}` : "-"}</span> },
                  { key: "grn_total", label: "Value", align: "right", render: (r) => <span className="text-token-text-primary">{Number(r.grn_total || 0).toLocaleString()}</span> },
                  { key: "created_at", label: "Date", render: (r) => <span className="text-slate-500">{r.created_at ? new Date(r.created_at).toLocaleDateString() : "-"}</span> },
                ]}
              />
            </AppCard>
          </div>
        </>
      )}
    </div>
  );
}
