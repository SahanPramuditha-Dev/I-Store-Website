import { useState } from "react";
import { Button, Input } from "../UI";
import { useFetch } from "../../hooks/useFetch";
import api from "../../lib/api";

export function CardPaymentSettings() {
  const settings = useFetch("/pos/card-payment-settings");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");

  async function save(requireReference) {
    setSaving(true);
    setMessage("");
    try {
      const { data } = await api.put("/pos/card-payment-settings", { require_reference: requireReference });
      settings.setData(data);
      setMessage("Card payment settings saved.");
    } catch (error) {
      setMessage(error.userMessage || "Couldn’t save card payment settings.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="space-y-2 rounded-xl border border-token-border-subtle p-4">
      <h3 className="text-sm font-semibold">Card payments</h3>
      <label className="flex items-center gap-2 text-xs">
        <input type="checkbox" checked={Boolean(settings.data?.require_reference)}
          disabled={saving || settings.loading || !settings.data || Boolean(settings.error)}
          onChange={(event) => save(event.target.checked)} />
        Require a terminal receipt reference or approval code
      </label>
      {settings.error && <Button type="button" size="sm" onClick={() => settings.refresh()}>Retry loading card settings</Button>}
      {message && <p role="status" className="text-xs">{message}</p>}
    </section>
  );
}

export default function ReceivingAccounts() {
  const accounts = useFetch("/pos/receiving-accounts");
  const [draft, setDraft] = useState(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const rows = draft ?? accounts.data ?? [];
  const update = (id, fields) => setDraft(rows.map((row) => row.id === id ? { ...row, ...fields } : row));

  async function save(event) {
    event.preventDefault();
    setSaving(true);
    setMessage("");
    try {
      const { data } = await api.put("/pos/receiving-accounts", rows);
      accounts.setData(data);
      setDraft(null);
      setMessage("Receiving accounts saved.");
    } catch (error) {
      setMessage(error.userMessage || "Couldn’t save receiving accounts.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={save} className="space-y-3 rounded-xl border border-token-border-subtle p-4">
      <h3 className="text-sm font-semibold">Receiving business accounts</h3>
      {accounts.loading && <p role="status" className="text-xs">Loading accounts…</p>}
      {accounts.error && <Button type="button" size="sm" onClick={() => accounts.refresh()}>Retry loading accounts</Button>}
      {!rows.length && !accounts.loading && !accounts.error && <p className="text-xs">Add the business accounts that receive POS transfers.</p>}
      {rows.map((account) => (
        <div key={account.id} className="grid items-end gap-2 sm:grid-cols-[minmax(0,1fr)_8rem_auto]">
          <label className="text-xs">Bank or account name
            <Input required maxLength={60} value={account.name} disabled={saving} onChange={(event) => update(account.id, { name: event.target.value })} />
          </label>
          <label className="text-xs">Last four digits
            <Input required inputMode="numeric" pattern="[0-9]{4}" maxLength={4} value={account.last_four} disabled={saving} onChange={(event) => update(account.id, { last_four: event.target.value })} />
          </label>
          <Button type="button" size="sm" variant="secondary" disabled={saving} onClick={() => setDraft(rows.filter((row) => row.id !== account.id))}>Remove</Button>
        </div>
      ))}
      {message && <p role="status" className="text-xs">{message}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="secondary" disabled={saving || accounts.loading || Boolean(accounts.error)} onClick={() => setDraft([...rows, { id: crypto.randomUUID().replaceAll("-", ""), name: "", last_four: "" }])}>Add account</Button>
        <Button type="submit" size="sm" disabled={saving || !draft || Boolean(accounts.error)}>{saving ? "Saving…" : "Save receiving accounts"}</Button>
      </div>
    </form>
  );
}
