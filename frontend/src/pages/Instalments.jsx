import { useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Printer } from "lucide-react";
import api from "../lib/api";
import { printSheet } from "../lib/printBridge";
import { useFetch } from "../hooks/useFetch";
import { usePermissionsUI } from "../hooks/usePermissionUI";
import { useFeedback } from "../components/FeedbackProvider";
import AppModal from "../components/layout/AppModal";
import { Badge, Button, Select } from "../components/UI";
import { day, dayFromNow, Facts, Field, LineTable, RecordsPage, rupees } from "../components/Records";

const STATES = { active: ["On time", "sky"], late: ["Late", "red"], paid: ["Paid", "green"], cancelled: ["Cancelled", "slate"] };
const PART = { paid: ["Paid", "green"], late: ["Late", "red"], waiting: ["Waiting", "slate"] };
const EVERY = { week: "week", two_weeks: "two weeks", month: "month" };

export default function Instalments() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const source = useFetch("/instalments", { staleTime: 0 });
  const { toast, confirm } = useFeedback();
  const { can } = usePermissionsUI();
  const mayEdit = can("pos.checkout");
  const [openId, setOpenId] = useState(null);
  // The invoice page and the till open this page with ?invoice= to start a plan for that invoice.
  const [form, setForm] = useState(() => (params.get("invoice") ? { sale_id: params.get("invoice"), parts: 3, every: "month", first_due: dayFromNow(30), note: "" } : null));
  const [saving, setSaving] = useState(false);
  const owing = useFetch(form ? "/pos/invoices?view=owing&page_size=100" : null, { staleTime: 0 });
  const rows = source.data || [];
  const planned = new Set(rows.filter((row) => ["active", "late"].includes(row.status)).map((row) => row.sale_id));
  const invoices = (owing.data?.items || []).filter((row) => row.customer_name && !planned.has(row.id));
  const invoice = invoices.find((row) => String(row.id) === String(form?.sale_id));
  const row = rows.find((entry) => entry.id === openId);
  const set = (changes) => setForm((current) => ({ ...current, ...changes }));
  const close = () => { setForm(null); setParams({}, { replace: true }); };
  const sum = (state, key) => rows.filter((entry) => state.includes(entry.status)).reduce((total, entry) => total + entry[key], 0);

  const save = async (event) => {
    event.preventDefault();
    setSaving(true);
    try {
      const { data } = await api.post("/instalments", { ...form, sale_id: Number(form.sale_id), parts: Number(form.parts) });
      await source.refresh();
      close();
      setOpenId(data.id);
    } catch (error) {
      toast(error.userMessage || "The plan could not be saved.", "error");
    } finally {
      setSaving(false);
    }
  };
  const cancel = async () => {
    if (!await confirm("End this plan?", "The dates are removed. What is still owed on the invoice stays owed.")) return;
    try {
      await api.post(`/instalments/${row.id}/cancel`);
      await source.refresh();
    } catch (error) {
      toast(error.userMessage || "The plan could not be ended.", "error");
    }
  };
  const print = () => printSheet({
    title: "Instalment plan", reference: row.invoice_no,
    facts: [["Customer", row.customer_name, row.customer_phone], ["Invoice total", rupees(row.total), ""], ["Still to pay", rupees(row.owed), ""]],
    columns: ["Due", "Amount", "Paid", "Left"], rows: row.schedule.map((part) => [day(part.due), rupees(part.amount), rupees(part.paid), rupees(part.left)]),
    sums: [["Still to pay", rupees(row.owed), "total"]], notes: row.note ? [["Notes", row.note]] : [], signatures: ["Customer", "For the shop"],
  }).catch((error) => toast(error.message || "The plan could not be printed.", "error"));

  return (
    <RecordsPage title="Instalments" source={source} createLabel="New plan"
      onCreate={mayEdit ? () => setForm({ sale_id: "", parts: 3, every: "month", first_due: dayFromNow(30), note: "" }) : null}
      facts={[["Still to come", rupees(sum(["active", "late"], "owed"))], ["Late", rupees(sum(["late"], "late_amount"))], ["Customers late", new Set(rows.filter((entry) => entry.status === "late").map((entry) => entry.customer_id)).size]]}
      views={Object.entries(STATES).map(([id, [label]]) => [id, label])} viewOf={(entry) => entry.status}
      searchOf={(entry) => `${entry.invoice_no} ${entry.customer_name} ${entry.customer_phone}`} onOpen={(entry) => setOpenId(entry.id)}
      emptyTitle="No instalment plans yet" emptyText="Sell with Pay later at the till, then spread what is owed over several dates here."
      columns={[
        ["Invoice", (entry) => entry.invoice_no], ["Customer", (entry) => <>{entry.customer_name}<small className="es-sub">{entry.customer_phone}</small></>],
        ["Next payment", (entry) => (entry.next && !["paid", "cancelled"].includes(entry.status) ? <>{rupees(entry.next.left)}<small className={`es-sub${entry.next.state === "late" ? " es-late" : ""}`}>{entry.next.state === "late" ? "Was due" : "Due"} {day(entry.next.due)}</small></> : "-")],
        ["Parts paid", (entry) => `${entry.schedule.filter((part) => part.left <= 0).length} of ${entry.schedule.length}`],
        ["Status", (entry) => <Badge tone={STATES[entry.status][1]}>{STATES[entry.status][0]}</Badge>], ["Still owed", (entry) => <strong>{rupees(entry.owed)}</strong>, true],
      ]}>
      <AppModal open={Boolean(row)} onClose={() => setOpenId(null)} title={row ? `Instalments for ${row.invoice_no}` : ""} panelClassName="!max-w-2xl">
        {row && (
          <div className="space-y-4 p-5">
            <Facts rows={[["Customer", row.customer_name], ["Phone", row.customer_phone], ["Invoice total", rupees(row.total)], ["Still owed", rupees(row.owed)], ["Notes", row.note]]} />
            <LineTable columns={["Due", "Amount", "Paid", "Status"]} rows={row.schedule.map((part) => [day(part.due), rupees(part.amount), rupees(part.paid), <Badge key="s" tone={PART[part.state][1]}>{PART[part.state][0]}</Badge>])} />
            <div className="flex flex-wrap gap-2">
              {["active", "late"].includes(row.status) && <Button onClick={() => navigate(`/invoice/${row.sale_id}`)}>Take a payment</Button>}
              <Button variant="secondary" onClick={print}><Printer size={16} aria-hidden="true" /> Print</Button>
              {mayEdit && ["active", "late"].includes(row.status) && <Button variant="ghost" onClick={cancel}>End the plan</Button>}
            </div>
          </div>
        )}
      </AppModal>
      <AppModal open={Boolean(form)} onClose={close} title="New instalment plan" panelClassName="!max-w-lg">
        {form && (
          <form className="grid gap-4 p-5 sm:grid-cols-2" onSubmit={save}>
            <Field wide label="Invoice with money owed" hint={owing.data && !invoices.length ? "No customer owes money on an invoice without a plan." : invoice ? `${rupees(invoice.balance_due)} is owed.` : ""}>
              <Select aria-label="Invoice" value={form.sale_id} onChange={(event) => set({ sale_id: event.target.value })}>
                <option value="">Choose an invoice</option>
                {invoices.map((entry) => <option key={entry.id} value={entry.id}>{entry.invoice_no}, {entry.customer_name}</option>)}
              </Select>
            </Field>
            <Field label="Number of payments" type="number" required min="1" max="60" value={form.parts} onChange={(event) => set({ parts: event.target.value })} />
            <Field label="One payment every"><Select aria-label="One payment every" value={form.every} onChange={(event) => set({ every: event.target.value })}>
              {Object.entries(EVERY).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </Select></Field>
            <Field label="First payment" type="date" required min={dayFromNow(0)} value={form.first_due} onChange={(event) => set({ first_due: event.target.value })} />
            <Field label="Notes" maxLength={1000} value={form.note} onChange={(event) => set({ note: event.target.value })} />
            <Button type="submit" className="sm:col-span-2" disabled={saving || !invoice}>{saving ? "Saving…" : "Save the plan"}</Button>
          </form>
        )}
      </AppModal>
    </RecordsPage>
  );
}
