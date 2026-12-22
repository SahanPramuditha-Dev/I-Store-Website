import { useState } from "react";
import { Link } from "react-router-dom";
import AppModal from "./layout/AppModal";
import { Button, EmptyState, ErrorState, Input, Loading, Select } from "./UI";
import { useFeedback } from "./FeedbackProvider";
import { useFetch } from "../hooks/useFetch";
import { formatLkr } from "../config/chartTheme";
import api from "../lib/api";

const keyOf = (group) => String(group.supplier_id ?? "none");

/** Low stock grouped by supplier. One press drafts one purchase order for each supplier ticked. */
export default function OrderSuggestions({ suppliers, onClose, onCreated }) {
  const { toast } = useFeedback();
  const { data, loading, error, refresh } = useFetch("/purchase/suggestions", { staleTime: 0 });
  const [quantities, setQuantities] = useState({});
  const [skipped, setSkipped] = useState({});
  const [chosenSupplier, setChosenSupplier] = useState("");
  const [created, setCreated] = useState([]);
  const [saving, setSaving] = useState(false);

  const groups = (data || []).filter((group) => !created.includes(keyOf(group)));
  const quantity = (item) => quantities[item.item_id] ?? item.quantity;
  const included = (group) => group.items.filter((item) => !skipped[item.item_id]);
  const total = (group) => included(group).reduce((sum, item) => sum + Number(quantity(item) || 0) * item.unit_cost, 0);
  const supplierOf = (group) => group.supplier_id ?? (Number(chosenSupplier) || null);
  const ready = groups.filter((group) => supplierOf(group) && included(group).length);

  const create = async () => {
    if (ready.some((group) => included(group).some((item) => !Number.isInteger(Number(quantity(item))) || Number(quantity(item)) < 1))) {
      return toast("Enter a whole number of at least 1 for each product, or untick it.", "warning");
    }
    setSaving(true);
    const done = [];
    try {
      for (const group of ready) {
        const { data: order } = await api.post("/purchase", {
          supplier_id: supplierOf(group),
          note: "Low stock order",
          items: included(group).map((item) => ({ item_id: item.item_id, quantity: Number(quantity(item)), unit_cost: item.unit_cost })),
        });
        done.push(order);
        setCreated((previous) => [...previous, keyOf(group)]);
      }
      toast(done.length === 1 ? `Order ${done[0].po_number} drafted` : `${done.length} orders drafted, one for each supplier`, "success");
      onClose();
    } catch (failure) {
      const reason = failure.response?.data?.detail || "The order could not be saved.";
      toast(done.length ? `${done.length} drafted, then it stopped: ${reason}` : reason, "error");
    } finally {
      if (done.length) onCreated(done);
      setSaving(false);
    }
  };

  return (
    <AppModal open onClose={() => { if (!saving) onClose(); }} title="Order low stock" panelClassName="max-w-4xl"
      footer={(
        <div className="flex flex-wrap items-center justify-between gap-3">
          <strong>{formatLkr(ready.reduce((sum, group) => sum + total(group), 0))}</strong>
          <div className="flex gap-2">
            <Button variant="secondary" disabled={saving} onClick={onClose}>Cancel</Button>
            <Button disabled={saving || !ready.length} onClick={create}>
              {saving ? "Drafting…" : ready.length < 2 ? "Draft order" : `Draft ${ready.length} orders`}
            </Button>
          </div>
        </div>
      )}>
      <div className="space-y-5 p-5">
        <p className="text-sm text-token-text-secondary">
          Each quantity covers about 30 days of sales plus the low-stock level, less what you have and what is already on order.
        </p>
        {error ? <ErrorState text="The low stock list could not be loaded." action={<Button size="sm" onClick={refresh}>Try again</Button>} />
          : loading && !data ? <Loading text="Checking stock…" />
          : !groups.length ? <EmptyState title="Nothing to order" text="No product is at or below its low-stock level, or enough is already on order." />
          : groups.map((group) => (
            <section key={keyOf(group)} className="es-order">
              <header>
                {group.supplier_id ? <h3>{group.supplier_name}</h3> : (
                  <div>
                    <h3>No supplier set</h3>
                    <Select aria-label="Supplier for these products" value={chosenSupplier} onChange={(event) => setChosenSupplier(event.target.value)}>
                      <option value="">Choose a supplier to order these</option>
                      {(suppliers || []).map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
                    </Select>
                  </div>
                )}
                <strong>{formatLkr(total(group))}</strong>
              </header>
              <div className="es-order-scroll">
                <table className="es-pay">
                  <thead><tr>
                    <th><span className="sr-only">Include</span></th><th>Product</th><th className="es-num">In stock</th>
                    <th className="es-num">Sold in 30 days</th><th className="es-num">On order</th><th className="es-num">Order</th><th className="es-num">Cost each</th>
                  </tr></thead>
                  <tbody>
                    {group.items.map((item) => (
                      <tr key={item.item_id}>
                        <td><input type="checkbox" aria-label={`Order ${item.item_name}`} checked={!skipped[item.item_id]}
                          onChange={(event) => setSkipped({ ...skipped, [item.item_id]: !event.target.checked })} /></td>
                        <td><Link to={`/inventory/products?q=${encodeURIComponent(item.item_name)}`} className="es-link">{item.item_name}</Link>{item.sku && <small className="es-sub">{item.sku}</small>}</td>
                        <td className="es-num">{item.stock}</td>
                        <td className="es-num">{item.sold_30_days}</td>
                        <td className="es-num">{item.on_order}</td>
                        <td className="es-num"><Input type="number" min="1" step="1" aria-label={`Quantity of ${item.item_name}`} disabled={skipped[item.item_id]}
                          value={quantity(item)} onChange={(event) => setQuantities({ ...quantities, [item.item_id]: event.target.value })} /></td>
                        <td className="es-num">{formatLkr(item.unit_cost)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          ))}
      </div>
    </AppModal>
  );
}
