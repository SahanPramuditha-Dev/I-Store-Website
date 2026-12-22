import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Printer } from "lucide-react";
import api from "../lib/api";
import { printSheet } from "../lib/printBridge";
import { useFetch } from "../hooks/useFetch";
import { usePermissionsUI } from "../hooks/usePermissionUI";
import { useFeedback } from "../components/FeedbackProvider";
import AppModal from "../components/layout/AppModal";
import { Badge, Button, Select } from "../components/UI";
import { CustomerField, day, Facts, Field, RecordsPage, rupees } from "../components/Records";

const CONDITIONS = ["Like new", "Good", "Worn", "Needs repair", "For parts"];
const blank = { customer: null, device_name: "", imei: "", condition: "Good", value: "", sale_price: "", seller_id_number: "", note: "" };
const stateOf = (row) => (row.status === "cancelled" ? "cancelled" : row.credit_left > 0 ? "credit" : "done");
const STATES = { credit: ["Credit not used yet", "sky"], done: ["Done", "green"], cancelled: ["Cancelled", "slate"] };

export default function TradeIns() {
  const navigate = useNavigate();
  const source = useFetch("/trade-ins", { staleTime: 0 });
  const { toast, confirm } = useFeedback();
  const { can } = usePermissionsUI();
  const mayEdit = can("pos.checkout");
  const [form, setForm] = useState(null);
  const [openId, setOpenId] = useState(null);
  const [saving, setSaving] = useState(false);
  const rows = source.data || [];
  const kept = rows.filter((entry) => entry.status !== "cancelled");
  const row = rows.find((entry) => entry.id === openId);
  const set = (changes) => setForm((current) => ({ ...current, ...changes }));
  const text = (name) => ({ value: form[name], onChange: (event) => set({ [name]: event.target.value }) });

  const save = async (event) => {
    event.preventDefault();
    setSaving(true);
    try {
      const { customer, ...rest } = form;
      const { data } = await api.post("/trade-ins", { ...rest, customer_id: customer.id, value: Number(form.value), sale_price: Number(form.sale_price || 0) });
      await source.refresh();
      setForm(null);
      setOpenId(data.id);
      toast(`${data.customer_name} now has ${rupees(data.value)} of store credit.`, "success");
    } catch (error) {
      toast(error.userMessage || "The trade-in could not be saved.", "error");
    } finally {
      setSaving(false);
    }
  };
  const cancel = async () => {
    if (!await confirm("Cancel this trade-in?", "Give the device back first. It leaves your stock and the store credit is taken back.")) return;
    try {
      await api.post(`/trade-ins/${row.id}/cancel`);
      await source.refresh();
    } catch (error) {
      toast(error.userMessage || "The trade-in could not be cancelled.", "error");
    }
  };
  const print = () => printSheet({
    title: "Trade-in receipt", reference: row.trade_no,
    facts: [["Seller", row.customer_name, row.customer_phone], ["ID number", row.seller_id_number, ""], ["Date", day(row.created_at), ""]],
    columns: ["Device", "IMEI or serial", "Condition", "Value"], rows: [[row.device_name, row.imei || "-", row.condition || "-", rupees(row.value)]],
    sums: [["Store credit", rupees(row.value), "total"]],
    notes: [["Declaration", "The seller confirms that the device is theirs to sell and is not reported lost or stolen."], ...(row.note ? [["Notes", row.note]] : [])],
    signatures: ["Seller", "For the shop"],
  }).catch((error) => toast(error.message || "The receipt could not be printed.", "error"));

  return (
    <RecordsPage title="Trade-ins" source={source} createLabel="New trade-in" onCreate={mayEdit ? () => setForm(blank) : null}
      facts={[["Devices taken in", kept.length], ["Paid for them", rupees(kept.reduce((sum, entry) => sum + entry.value, 0))], ["Credit not used yet", rupees(kept.reduce((sum, entry) => sum + entry.credit_left, 0))]]}
      views={Object.entries(STATES).map(([id, [label]]) => [id, label])} viewOf={stateOf}
      searchOf={(entry) => `${entry.trade_no} ${entry.customer_name} ${entry.customer_phone} ${entry.device_name} ${entry.imei}`} onOpen={(entry) => setOpenId(entry.id)}
      emptyTitle="No trade-ins yet" emptyText="Take a used device from a customer. They get store credit and the device goes into your stock."
      columns={[
        ["Trade-in", (entry) => entry.trade_no], ["Date", (entry) => day(entry.created_at)], ["Device", (entry) => <>{entry.device_name}<small className="es-sub">{entry.imei}</small></>],
        ["Customer", (entry) => entry.customer_name], ["Status", (entry) => <Badge tone={STATES[stateOf(entry)][1]}>{STATES[stateOf(entry)][0]}</Badge>], ["Value", (entry) => <strong>{rupees(entry.value)}</strong>, true],
      ]}>
      <AppModal open={Boolean(row)} onClose={() => setOpenId(null)} title={row?.trade_no || ""} panelClassName="!max-w-xl">
        {row && (
          <div className="space-y-5 p-5">
            <Facts rows={[["Device", row.device_name], ["IMEI or serial", row.imei], ["Condition", row.condition], ["Customer", row.customer_name], ["ID number", row.seller_id_number], ["Value", rupees(row.value)],
              ["Selling price", row.sale_price ? rupees(row.sale_price) : "Not set yet"], [`Credit ${row.credit_number || ""}`, row.status === "cancelled" ? "Taken back" : `${rupees(row.credit_left)} left`], ["Notes", row.note]]} />
            <div className="flex flex-wrap gap-2">
              {row.credit_left > 0 && <Button onClick={() => navigate("/pos")}>Go to the till</Button>}
              <Button variant="secondary" onClick={print}><Printer size={16} aria-hidden="true" /> Print receipt</Button>
              {mayEdit && row.status !== "cancelled" && <Button variant="ghost" onClick={cancel}>Cancel trade-in</Button>}
            </div>
          </div>
        )}
      </AppModal>
      <AppModal open={Boolean(form)} onClose={() => setForm(null)} title="New trade-in" panelClassName="!max-w-xl">
        {form && (
          <form className="grid gap-4 p-5 sm:grid-cols-2" onSubmit={save}>
            <CustomerField required customer={form.customer} onSelect={(customer) => set({ customer })} />
            <Field wide label="Device" required minLength={2} maxLength={200} placeholder="Brand, model, storage and colour" {...text("device_name")} />
            <Field label="IMEI or serial" maxLength={60} hint="Checked against your blocked list" {...text("imei")} />
            <Field label="Condition"><Select aria-label="Condition" {...text("condition")}>{CONDITIONS.map((name) => <option key={name}>{name}</option>)}</Select></Field>
            <Field label="Value for the customer (LKR)" type="number" required min="0.01" step="0.01" {...text("value")} />
            <Field label="You will sell it for (LKR)" type="number" min="0" step="0.01" {...text("sale_price")} />
            <Field label="Seller's ID number" maxLength={40} {...text("seller_id_number")} />
            <Field label="Notes" maxLength={1000} {...text("note")} />
            <Button type="submit" className="sm:col-span-2" disabled={saving || !form.customer}>{saving ? "Saving…" : "Take it in and give credit"}</Button>
          </form>
        )}
      </AppModal>
    </RecordsPage>
  );
}
