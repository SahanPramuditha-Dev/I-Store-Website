import { useState } from "react";
import { Printer } from "lucide-react";
import api from "../lib/api";
import { printSheet } from "../lib/printBridge";
import { useFetch } from "../hooks/useFetch";
import { usePermissionsUI } from "../hooks/usePermissionUI";
import { useFeedback } from "../components/FeedbackProvider";
import AppModal from "../components/layout/AppModal";
import { Badge, Button, Select } from "../components/UI";
import { day, Facts, Field, LineTable, RecordsPage, rupees, StockLines, stockLinesOut, stockLinesReady } from "../components/Records";

const STATES = { returned: ["Returned", "green"], cancelled: ["Cancelled", "slate"] };

export default function SupplierReturns() {
  const source = useFetch("/supplier-returns", { staleTime: 0 });
  const { toast, confirm } = useFeedback();
  const { can } = usePermissionsUI();
  const mayEdit = can("purchasing.receive_grn");
  const [form, setForm] = useState(null);
  const [openId, setOpenId] = useState(null);
  const [saving, setSaving] = useState(false);
  const suppliers = useFetch(form ? "/inventory/suppliers" : null);
  const rows = source.data || [];
  const kept = rows.filter((entry) => entry.status === "returned");
  const row = rows.find((entry) => entry.id === openId);

  const save = async (event) => {
    event.preventDefault();
    setSaving(true);
    try {
      const { data } = await api.post("/supplier-returns", { supplier_id: Number(form.supplier_id), reason: form.reason, lines: stockLinesOut(form.lines) });
      await source.refresh();
      setForm(null);
      setOpenId(data.id);
    } catch (error) {
      toast(error.userMessage || "The return could not be saved.", "error");
    } finally {
      setSaving(false);
    }
  };
  const cancel = async () => {
    if (!await confirm("Cancel this return?", "The goods go back into your stock and the supplier's balance goes up again.")) return;
    try {
      await api.post(`/supplier-returns/${row.id}/cancel`);
      await source.refresh();
    } catch (error) {
      toast(error.userMessage || "The return could not be cancelled.", "error");
    }
  };
  const print = () => printSheet({
    title: "Supplier return", reference: row.return_no, facts: [["Supplier", row.supplier_name, ""], ["Date", day(row.created_at), ""]],
    columns: ["Item", "Quantity", "Cost each", "Amount"],
    rows: row.lines.map((line) => [`${line.name}${line.from_damaged ? " (damaged)" : ""}`, String(line.quantity), rupees(line.unit_cost), rupees(line.quantity * line.unit_cost)]),
    sums: [["Total", rupees(row.total), "total"]], notes: row.reason ? [["Reason", row.reason]] : [], signatures: ["Returned by", "Received by supplier"],
  }).catch((error) => toast(error.message || "The return could not be printed.", "error"));

  return (
    <RecordsPage title="Supplier returns" source={source} createLabel="Return goods" onCreate={mayEdit ? () => setForm({ supplier_id: "", reason: "", lines: [] }) : null}
      facts={[["Returns", kept.length], ["Value returned", rupees(kept.reduce((sum, entry) => sum + entry.total, 0))]]}
      views={Object.entries(STATES).map(([id, [label]]) => [id, label])} viewOf={(entry) => entry.status}
      searchOf={(entry) => `${entry.return_no} ${entry.supplier_name} ${entry.lines.map((line) => line.name).join(" ")}`} onOpen={(entry) => setOpenId(entry.id)}
      emptyTitle="No supplier returns yet" emptyText="Send faulty or unsold goods back. Your stock and what you owe the supplier go down."
      columns={[
        ["Return", (entry) => entry.return_no], ["Date", (entry) => day(entry.created_at)], ["Supplier", (entry) => entry.supplier_name],
        ["Items", (entry) => entry.lines.map((line) => line.name).join(", ")], ["Status", (entry) => <Badge tone={STATES[entry.status][1]}>{STATES[entry.status][0]}</Badge>], ["Value", (entry) => <strong>{rupees(entry.total)}</strong>, true],
      ]}>
      <AppModal open={Boolean(row)} onClose={() => setOpenId(null)} title={row?.return_no || ""} panelClassName="!max-w-xl">
        {row && (
          <div className="space-y-4 p-5">
            <Facts rows={[["Supplier", row.supplier_name], ["Date", day(row.created_at)], ["Status", STATES[row.status][0]], ["Reason", row.reason]]} />
            <LineTable columns={["Item", "Quantity", "Cost", "Amount"]} rows={[...row.lines.map((line) => [`${line.name}${line.from_damaged ? " (damaged)" : ""}`, line.quantity, rupees(line.unit_cost), rupees(line.quantity * line.unit_cost)]), [<strong key="t">Total</strong>, "", "", <strong key="v">{rupees(row.total)}</strong>]]} />
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" onClick={print}><Printer size={16} aria-hidden="true" /> Print</Button>
              {mayEdit && row.status === "returned" && <Button variant="ghost" onClick={cancel}>Cancel return</Button>}
            </div>
          </div>
        )}
      </AppModal>
      <AppModal open={Boolean(form)} onClose={() => setForm(null)} title="Return goods to a supplier" panelClassName="!max-w-2xl">
        {form && (
          <form className="space-y-4 p-5" onSubmit={save}>
            <Field label="Supplier"><Select aria-label="Supplier" value={form.supplier_id} onChange={(event) => setForm({ ...form, supplier_id: event.target.value })}>
              <option value="">Choose a supplier</option>{(suppliers.data || []).map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
            </Select></Field>
            <StockLines withCost lines={form.lines} onChange={(lines) => setForm({ ...form, lines })} />
            <Field label="Reason" maxLength={1000} placeholder="Faulty, wrong model, unsold" value={form.reason} onChange={(event) => setForm({ ...form, reason: event.target.value })} />
            <div className="flex items-center justify-between gap-3">
              <strong className="text-lg tabular-nums">{rupees(form.lines.reduce((sum, line) => sum + Number(line.quantity || 0) * Number(line.unit_cost || 0), 0))}</strong>
              <Button type="submit" disabled={saving || !form.supplier_id || !stockLinesReady(form.lines)}>{saving ? "Saving…" : "Return goods"}</Button>
            </div>
          </form>
        )}
      </AppModal>
    </RecordsPage>
  );
}
