import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Search } from "lucide-react";
import api from "../../lib/api";
import { formatLkr } from "../../config/chartTheme";
import { useFeedback } from "../../components/FeedbackProvider";
import { useFetch } from "../../hooks/useFetch";
import { Button, Select } from "../../components/UI";
import { DataTable, errorText, when, words } from "./shared";

const START = { reason: "", item_condition: "sellable", restock_action: "restock", requested_resolution: "refund", quantity: 1, notes: "" };
const TYPE_OF = { refund: "return", exchange: "exchange", store_credit: "store_credit", warranty_replacement: "warranty_replacement" };
const RESTOCK = {
  restock: "Put back on sale", damaged_stock: "Keep as damaged stock", scrap: "Throw away",
  return_to_supplier: "Send back to the supplier", no_stock_change: "Do not change stock",
};

/** Opens a return that is inspected and approved before anything is paid back. */
export default function NewReturnCase({ invoice, onCreated }) {
  const { toast } = useFeedback();
  const { data: meta } = useFetch("/returns/meta");
  const [text, setText] = useState(invoice || "");
  const [lookup, setLookup] = useState(null);
  const [line, setLine] = useState(null);
  const [form, setForm] = useState(START);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const find = useCallback(async (value) => {
    const wanted = String(value || "").trim();
    if (!wanted) return;
    setBusy(true);
    setError("");
    setLine(null);
    try {
      const { data } = await api.get(`/returns/lookup-invoice/${encodeURIComponent(wanted)}`);
      setLookup(data);
    } catch (err) {
      setLookup(null);
      setError(errorText(err, "That sale could not be found. Check the number and try again."));
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    if (invoice) find(invoice);
  }, [invoice, find]);

  const sale = lookup?.selected_invoice;
  const others = (lookup?.matches || []).filter((match) => match.invoice_id !== sale?.invoice_id);
  const reason = form.reason || meta?.return_reasons?.[0] || "";
  const most = Number(line?.returnable_qty || 0);
  const set = (name) => (event) => setForm((current) => ({ ...current, [name]: event.target.value }));

  const setCondition = (event) => {
    const condition = event.target.value;
    const faulty = ["damaged", "defective", "missing_parts"].includes(condition);
    setForm((current) => ({ ...current, item_condition: condition, restock_action: faulty ? "damaged_stock" : "restock" }));
  };

  const save = async (event) => {
    event.preventDefault();
    const quantity = Number(form.quantity);
    if (!line || busy || !(quantity >= 1 && quantity <= most)) return;
    setBusy(true);
    setError("");
    try {
      const { data } = await api.post("/returns", {
        original_invoice_id: sale.invoice_id,
        customer_id: sale.customer_id,
        return_type: TYPE_OF[form.requested_resolution],
        reason,
        notes: form.notes,
        requested_resolution: form.requested_resolution,
        items: [{
          original_invoice_item_id: line.sale_item_id,
          product_id: line.product_id,
          serial_id: null,
          imei: line.serial_number || null,
          quantity,
          unit_price: Number(line.unit_price || 0),
          item_condition: form.item_condition,
          restock_action: form.restock_action,
          notes: form.notes,
        }],
      });
      toast(`Return ${data?.return_number || ""} opened.`, "success");
      onCreated();
    } catch (err) {
      setError(errorText(err, "The return could not be opened. Try again."));
      setBusy(false);
    }
  };

  return (
    <section className="es-card es-list" aria-label="New return case">
      <p className="text-sm text-token-text-muted">
        Use this when an item must be checked before it is settled. To refund or exchange straight away, use{" "}
        <Link className="es-link" to="/pos">Point of sale</Link>.
      </p>
      <form className="es-filters" onSubmit={(event) => { event.preventDefault(); find(text); }}>
        <span className="es-search">
          <Search size={16} aria-hidden="true" />
          <input type="search" className="field" value={text} onChange={(event) => setText(event.target.value)}
            aria-label="Find the sale" placeholder="Invoice number, customer or phone" />
        </span>
        <Button type="submit" disabled={busy || !text.trim()}>Find sale</Button>
      </form>
      {error && <p role="alert" className="es-alert is-danger">{error}</p>}

      {sale && (
        <>
          <div>
            <strong>{sale.invoice_no}</strong>
            <small className="es-sub">
              {[sale.customer_name || "Walk-in", sale.customer_phone, sale.payment_method && `Paid by ${sale.payment_method}`].filter(Boolean).join(", ")}
            </small>
          </div>
          {others.length > 0 && (
            <label className="es-field max-w-md">Other sales that match
              <Select aria-label="Other sales that match" value="" onChange={(event) => find(event.target.value)}>
                <option value="">Choose another sale</option>
                {others.map((match) => (
                  <option key={match.invoice_id} value={match.invoice_no}>{`${match.invoice_no}, ${when(match.created_at)}, ${formatLkr(match.total)}`}</option>
                ))}
              </Select>
            </label>
          )}
          <DataTable
            label="Items on this sale" rows={sale.items} minWidth={640} emptyTitle="Nothing on this sale can be returned"
            columns={[
              ["Item", (row) => <>{row.product_name}{row.serial_number && <small className="es-sub">{row.serial_number}</small>}</>],
              ["Sold", (row) => row.sold_qty, true],
              ["Returned", (row) => row.already_returned_qty, true],
              ["Can return", (row) => row.returnable_qty, true],
              ["Paid each", (row) => formatLkr(row.paid_unit_price ?? row.unit_price), true],
              ["", (row) => {
                const chosen = line?.sale_item_id === row.sale_item_id;
                return (
                  <Button size="sm" variant={chosen ? "primary" : "secondary"} aria-pressed={chosen} disabled={Number(row.returnable_qty || 0) < 1}
                    onClick={() => { setLine(row); setForm((current) => ({ ...current, quantity: 1 })); }}>
                    {chosen ? "Chosen" : "Choose"}
                  </Button>
                );
              }, true],
            ]}
          />
        </>
      )}

      {line && (
        <form className="grid gap-4 md:grid-cols-2" onSubmit={save}>
          <label className="es-field">Why it came back
            <Select aria-label="Why it came back" value={reason} onChange={set("reason")}>
              {(meta?.return_reasons || []).map((name) => <option key={name} value={name}>{name}</option>)}
            </Select>
          </label>
          <label className="es-field">What the customer wants
            <Select aria-label="What the customer wants" value={form.requested_resolution} onChange={set("requested_resolution")}>
              {Object.keys(TYPE_OF).map((name) => <option key={name} value={name}>{words(name)}</option>)}
            </Select>
          </label>
          <label className="es-field">Condition
            <Select aria-label="Condition" value={form.item_condition} onChange={setCondition}>
              {["sellable", "opened", "damaged", "defective", "missing_parts"].map((name) => <option key={name} value={name}>{words(name)}</option>)}
            </Select>
          </label>
          <label className="es-field">What happens to the item
            <Select aria-label="What happens to the item" value={form.restock_action} onChange={set("restock_action")}>
              {Object.entries(RESTOCK).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </Select>
          </label>
          <label className="es-field">Quantity (up to {most})
            <input type="number" className="field" min="1" max={most} value={form.quantity} onChange={set("quantity")} required />
          </label>
          <label className="es-field">Note (optional)
            <input className="field" value={form.notes} onChange={set("notes")} />
          </label>
          <div className="md:col-span-2"><Button type="submit" disabled={busy}>{busy ? "Saving…" : "Open return"}</Button></div>
        </form>
      )}
    </section>
  );
}
