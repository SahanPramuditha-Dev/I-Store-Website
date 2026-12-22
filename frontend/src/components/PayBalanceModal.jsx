import { useRef, useState } from "react";
import AppModal from "./layout/AppModal";
import { Button, Input, Select } from "./UI";
import { useFeedback } from "./FeedbackProvider";
import { formatLkr as lkr } from "../config/chartTheme";
import { formatDate } from "../lib/dateParser";
import api from "../lib/api";

const formatLkr = (value) => lkr(value, { decimals: Math.round(Number(value) * 100) % 100 ? 2 : 0 });
const cents = (value) => Math.round(Number(value || 0) * 100);

/** One payment for everything a customer owes. `invoices` are the open ones, oldest first. */
export default function PayBalanceModal({ customer, invoices, onClose, onPaid }) {
  const { toast } = useFeedback();
  const owed = invoices.reduce((sum, row) => sum + cents(row.balance_due), 0);
  const [amount, setAmount] = useState((owed / 100).toFixed(2));
  const [method, setMethod] = useState("cash");
  const [reference, setReference] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const pending = useRef(null);

  const paying = cents(amount);
  let left = paying;
  const rows = invoices.map((row) => {
    const part = Math.max(0, Math.min(left, cents(row.balance_due)));
    left -= part;
    return { ...row, part };
  });

  const submit = async (event) => {
    event.preventDefault();
    if (saving) return;
    if (!(paying > 0) || paying > owed) {
      setError(`Enter an amount up to ${formatLkr(owed / 100)}.`);
      return;
    }
    setSaving(true);
    setError("");
    const body = { amount: paying / 100, payment_method: method, reference_number: reference.trim() || null };
    // The same key goes out again if the answer was lost, so the money is never recorded twice.
    const signature = JSON.stringify(body);
    if (pending.current?.signature !== signature) pending.current = { signature, key: crypto.randomUUID() };
    try {
      const { data } = await api.post(`/payments/customer/${customer.id}`, { ...body, request_key: pending.current.key });
      toast(data.still_owed > 0 ? `Payment recorded. ${formatLkr(data.still_owed)} is still owed.` : "Payment recorded. Nothing is owed now.", "success");
      onPaid();
      onClose();
    } catch (failure) {
      setError(failure.response?.data?.detail || "The payment could not be confirmed. Try again; it will not be recorded twice.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <AppModal open onClose={() => { if (!saving) onClose(); }} title={`Take payment from ${customer.name}`} panelClassName="max-w-lg"
      footer={(
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" disabled={saving} onClick={onClose}>Cancel</Button>
          <Button type="submit" form="pay-balance" disabled={saving}>{saving ? "Recording…" : `Record ${formatLkr(Math.max(0, paying) / 100)}`}</Button>
        </div>
      )}>
      <form id="pay-balance" onSubmit={submit} className="space-y-4 p-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block space-y-1 text-sm">Amount (LKR)
            <Input type="number" min="0.01" step="0.01" max={owed / 100} required value={amount} onChange={(event) => setAmount(event.target.value)} />
          </label>
          <label className="block space-y-1 text-sm">Paid by
            <Select value={method} onChange={(event) => setMethod(event.target.value)}>
              <option value="cash">Cash</option>
              <option value="card">Card</option>
              <option value="bank_transfer">Bank transfer</option>
            </Select>
          </label>
        </div>
        {method !== "cash" && (
          <label className="block space-y-1 text-sm">Reference number (optional)
            <Input maxLength={100} value={reference} onChange={(event) => setReference(event.target.value)} />
          </label>
        )}
        <div>
          <p className="mb-2 text-sm text-token-text-secondary">The oldest invoice is paid first.</p>
          <table className="es-pay">
            <thead><tr><th>Invoice</th><th>Date</th><th className="es-num">Owed</th><th className="es-num">Paying now</th></tr></thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id}>
                  <td>{row.invoice_no || row.invoice_number || `#${row.id}`}</td>
                  <td>{formatDate(row.created_at)}</td>
                  <td className="es-num">{formatLkr(row.balance_due)}</td>
                  <td className="es-num"><strong>{formatLkr(row.part / 100)}</strong></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {error && <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">{error}</p>}
      </form>
    </AppModal>
  );
}
