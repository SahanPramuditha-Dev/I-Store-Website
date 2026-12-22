import { useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Copy, Pencil, Printer, ShoppingCart, X } from "lucide-react";
import api from "../lib/api";
import { printSheet } from "../lib/printBridge";
import { useFetch } from "../hooks/useFetch";
import { usePermissionsUI } from "../hooks/usePermissionUI";
import { useStoreProfile } from "../hooks/useStoreProfile";
import { useFeedback } from "../components/FeedbackProvider";
import AppModal from "../components/layout/AppModal";
import { Badge, Button, Input } from "../components/UI";
import { CustomerField, day, dayFromNow, Facts, Field, LineTable, ProductSearch, RecordsPage, rupees } from "../components/Records";

const STATES = { open: ["Open", "sky"], expired: ["Expired", "amber"], sold: ["Sold", "green"], declined: ["Declined", "slate"] };
const plain = (value) => Number(value || 0).toLocaleString("en-LK", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const blank = () => ({ customer: null, customer_name: "", customer_phone: "", lines: [], discount_amount: "", valid_until: dayFromNow(14), note: "" });

/** The cart the till hands over with "Quote". */
const fromTill = (sale) => (sale ? { ...blank(), ...sale } : null);

export default function Quotations() {
  const navigate = useNavigate();
  const location = useLocation();
  const source = useFetch("/quotations", { staleTime: 0 });
  const { toast, confirm } = useFeedback();
  const { can } = usePermissionsUI();
  const { identity: shop } = useStoreProfile();
  const [form, setForm] = useState(() => fromTill(location.state?.quote));
  const [openId, setOpenId] = useState(null);
  const [saving, setSaving] = useState(false);
  const rows = source.data || [];
  const row = rows.find((entry) => entry.id === openId);
  const mayEdit = can("pos.checkout");
  const set = (changes) => setForm((current) => ({ ...current, ...changes }));
  const setLine = (index, changes) => set({ lines: form.lines.map((line, place) => (place === index ? { ...line, ...changes } : line)) });
  const subtotal = (form?.lines || []).reduce((sum, line) => sum + Number(line.quantity || 0) * Number(line.price || 0), 0);

  const save = async (event) => {
    event.preventDefault();
    setSaving(true);
    try {
      const body = {
        customer_id: form.customer?.id || null, customer_name: form.customer_name, customer_phone: form.customer_phone,
        lines: form.lines.map((line) => ({ item_id: line.item_id || null, name: line.name, quantity: Number(line.quantity), price: Number(line.price) })),
        discount_amount: Number(form.discount_amount || 0), valid_until: form.valid_until || null, note: form.note,
      };
      const { data } = form.id ? await api.put(`/quotations/${form.id}`, body) : await api.post("/quotations", body);
      await source.refresh();
      setForm(null);
      setOpenId(data.id);
    } catch (error) {
      toast(error.userMessage || "The quotation could not be saved.", "error");
    } finally {
      setSaving(false);
    }
  };

  const edit = () => {
    setForm({ ...row, customer: row.customer_id ? { id: row.customer_id, name: row.customer_name, phone: row.customer_phone } : null, discount_amount: row.discount_amount || "", valid_until: row.valid_until || "" });
    setOpenId(null);
  };
  const decline = async () => {
    if (!await confirm("Mark as declined?", "You can open it again by editing it.")) return;
    try {
      await api.post(`/quotations/${row.id}/status`, { status: "declined" });
      await source.refresh();
    } catch (error) {
      toast(error.userMessage || "The quotation could not be changed.", "error");
    }
  };
  const print = () => printSheet({
    title: "Quotation", reference: row.quote_no,
    facts: [["Customer", row.customer_name || "Customer", row.customer_phone], ["Date", day(row.created_at), ""], ["Valid until", day(row.valid_until), ""]],
    columns: ["Item", "Quantity", "Price each", "Amount"],
    rows: row.lines.map((line) => [line.name, String(line.quantity), plain(line.price), plain(line.quantity * line.price)]),
    sums: [...(row.discount_amount ? [["Discount", `-${plain(row.discount_amount)}`, ""]] : []), ["Total", rupees(row.total), "total"]],
    notes: row.note ? [["Notes", row.note]] : [], signatures: ["Prepared by", "Accepted by customer"],
  }).catch((error) => toast(error.message || "The quotation could not be printed.", "error"));
  const copy = async () => {
    const text = [
      `Hello${row.customer_name ? ` ${row.customer_name}` : ""},`, `Quotation *${row.quote_no}*${shop.shopName ? ` from *${shop.shopName}*` : ""}`, "",
      ...row.lines.map((line) => `${line.quantity} x ${line.name}: ${rupees(line.quantity * line.price)}`),
      row.discount_amount ? `Discount: ${rupees(row.discount_amount)}` : null, `Total: *${rupees(row.total)}*`,
      row.valid_until ? `Valid until ${day(row.valid_until)}` : null, row.note || null,
    ].filter((line) => line !== null).join("\n");
    try {
      await navigator.clipboard.writeText(text);
      toast("Copied. Paste it into WhatsApp or an email.", "success");
    } catch {
      toast("The message could not be copied.", "error");
    }
  };

  return (
    <RecordsPage title="Quotations" source={source} createLabel="New quotation" onCreate={mayEdit ? () => setForm(blank()) : null}
      facts={[["Open", rows.filter((entry) => entry.status === "open").length], ["Open value", rupees(rows.filter((entry) => entry.status === "open").reduce((sum, entry) => sum + entry.total, 0))], ["Sold", rows.filter((entry) => entry.status === "sold").length]]}
      views={Object.entries(STATES).map(([id, [label]]) => [id, label])} viewOf={(entry) => entry.status}
      searchOf={(entry) => `${entry.quote_no} ${entry.customer_name} ${entry.customer_phone}`} onOpen={(entry) => setOpenId(entry.id)}
      emptyTitle="No quotations yet" emptyText="Give a customer a price that you can turn into a sale later."
      columns={[
        ["Quotation", (entry) => entry.quote_no], ["Date", (entry) => day(entry.created_at)], ["Customer", (entry) => entry.customer_name || "Not named"],
        ["Valid until", (entry) => day(entry.valid_until) || "No limit"], ["Status", (entry) => <Badge tone={STATES[entry.status][1]}>{STATES[entry.status][0]}</Badge>],
        ["Total", (entry) => <strong>{rupees(entry.total)}</strong>, true],
      ]}>
      <AppModal open={Boolean(row)} onClose={() => setOpenId(null)} title={row?.quote_no || ""} panelClassName="!max-w-2xl">
        {row && (
          <div className="space-y-4 p-5">
            <Facts rows={[["Customer", row.customer_name || "Not named"], ["Phone", row.customer_phone], ["Valid until", day(row.valid_until)], ["Status", STATES[row.status][0]], ["Notes", row.note]]} />
            <LineTable columns={["Item", "Quantity", "Price", "Amount"]} rows={[
              ...row.lines.map((line) => [line.name, line.quantity, plain(line.price), plain(line.quantity * line.price)]),
              ...(row.discount_amount ? [["Discount", "", "", `-${plain(row.discount_amount)}`]] : []), [<strong key="t">Total</strong>, "", "", <strong key="v">{rupees(row.total)}</strong>],
            ]} />
            <div className="flex flex-wrap gap-2">
              {mayEdit && ["open", "expired"].includes(row.status) && <Button onClick={() => navigate(`/pos?quote=${row.id}`)}><ShoppingCart size={16} aria-hidden="true" /> Sell it</Button>}
              {row.status === "sold" && row.sale_id && <Button onClick={() => navigate(`/invoice/${row.sale_id}`)}>Open the invoice</Button>}
              <Button variant="secondary" onClick={print}><Printer size={16} aria-hidden="true" /> Print</Button>
              <Button variant="secondary" onClick={copy}><Copy size={16} aria-hidden="true" /> Copy message</Button>
              {mayEdit && row.status !== "sold" && <Button variant="secondary" onClick={edit}><Pencil size={16} aria-hidden="true" /> Edit</Button>}
              {mayEdit && row.status === "open" && <Button variant="ghost" onClick={decline}>Customer declined</Button>}
            </div>
          </div>
        )}
      </AppModal>
      <AppModal open={Boolean(form)} onClose={() => setForm(null)} title={form?.id ? `Edit ${form.quote_no}` : "New quotation"} panelClassName="!max-w-3xl">
        {form && (
          <form className="space-y-4 p-5" onSubmit={save}>
            <div className="grid gap-4 sm:grid-cols-2">
              <CustomerField customer={form.customer} onSelect={(customer) => set({ customer })} />
              {!form.customer && <>
                <Field label="Or just a name" maxLength={120} value={form.customer_name} onChange={(event) => set({ customer_name: event.target.value })} />
                <Field label="Phone" maxLength={40} value={form.customer_phone} onChange={(event) => set({ customer_phone: event.target.value })} />
              </>}
            </div>
            <div className="space-y-2">
              <div className="flex gap-2">
                <div className="min-w-0 flex-1"><ProductSearch url="/pos/product-search" describe={(item) => rupees(item.sale_price)}
                  onPick={(item) => set({ lines: [...form.lines, { item_id: item.id, name: item.name, quantity: 1, price: item.sale_price }] })} /></div>
                <Button type="button" variant="secondary" onClick={() => set({ lines: [...form.lines, { item_id: null, name: "", quantity: 1, price: "" }] })}>Other item</Button>
              </div>
              {form.lines.map((line, index) => (
                <div key={index} className="flex flex-wrap items-center gap-2">
                  <Input aria-label="Item" className="min-w-[180px] flex-1" required maxLength={200} value={line.name} onChange={(event) => setLine(index, { name: event.target.value })} />
                  <Input aria-label="Quantity" className="!w-20" type="number" required min="0.001" step="any" value={line.quantity} onChange={(event) => setLine(index, { quantity: event.target.value })} />
                  <Input aria-label="Price each" className="!w-32" type="number" required min="0" step="0.01" value={line.price} onChange={(event) => setLine(index, { price: event.target.value })} />
                  <Button type="button" size="sm" variant="ghost" aria-label={`Remove ${line.name || "line"}`} onClick={() => set({ lines: form.lines.filter((_, place) => place !== index) })}><X size={16} /></Button>
                </div>
              ))}
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Discount (LKR)" type="number" min="0" step="0.01" max={subtotal} value={form.discount_amount} onChange={(event) => set({ discount_amount: event.target.value })} />
              <Field label="Valid until" type="date" value={form.valid_until} onChange={(event) => set({ valid_until: event.target.value })} />
              <Field wide label="Notes for the customer"><textarea className="field min-h-20 w-full" maxLength={2000} value={form.note} onChange={(event) => set({ note: event.target.value })} /></Field>
            </div>
            <div className="flex items-center justify-between gap-3">
              <strong className="text-lg tabular-nums">{rupees(subtotal - Number(form.discount_amount || 0))}</strong>
              <Button type="submit" disabled={saving || !form.lines.length}>{saving ? "Saving…" : "Save quotation"}</Button>
            </div>
          </form>
        )}
      </AppModal>
    </RecordsPage>
  );
}
