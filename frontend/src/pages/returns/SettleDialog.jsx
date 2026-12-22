import { useEffect, useState } from "react";
import api from "../../lib/api";
import { formatLkr } from "../../config/chartTheme";
import { useFeedback } from "../../components/FeedbackProvider";
import AppModal from "../../components/layout/AppModal";
import { Button, Select } from "../../components/UI";
import { errorText } from "./shared";

const TITLES = { refund: "Refund", exchange: "Exchange", credit: "Give store credit" };
const METHODS = [["cash", "Cash"], ["card", "Card"], ["bank_transfer", "Bank transfer"], ["store_credit", "Store credit"]];

/** Settles an approved return with money, another product or store credit. */
export default function SettleDialog({ step, row, onClose, onDone }) {
  const { toast } = useFeedback();
  const left = Math.max(0, Number(row.total_return_amount || 0) - Number(row.refund_amount || 0) - Number(row.store_credit_amount || 0));
  const [amount, setAmount] = useState(String(left));
  const [method, setMethod] = useState("cash");
  const [reason, setReason] = useState(row.reason || "");
  const [notes, setNotes] = useState("");
  const [expiry, setExpiry] = useState("");
  const [search, setSearch] = useState("");
  const [found, setFound] = useState([]);
  const [product, setProduct] = useState(null);
  const [quantity, setQuantity] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const text = search.trim();
    if (step !== "exchange" || text.length < 2) {
      setFound([]);
      return undefined;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const { data } = await api.get("/pos/product-search", { params: { q: text, limit: 6 }, signal: controller.signal });
        setFound(Array.isArray(data) ? data : data?.items || []);
      } catch {
        if (!controller.signal.aborted) setFound([]);
      }
    }, 250);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [search, step]);

  const money = Number(amount);
  const badAmount = step !== "exchange" && !(money > 0 && money <= left);
  const stock = Number(product?.stock?.available || 0);
  const blocked = step === "exchange" ? !product || quantity < 1 || quantity > stock : badAmount || (step === "refund" && !reason.trim());

  const submit = async (event) => {
    event.preventDefault();
    if (blocked || busy) return;
    setBusy(true);
    setError("");
    try {
      if (step === "refund") {
        await api.post(`/returns/${row.id}/refund`, { refund_amount: money, refund_method: method, reason: reason.trim(), notes });
        toast("Refund created. Mark it as paid on the Refunds page once the money is handed over.", "success");
      } else if (step === "exchange") {
        await api.post(`/returns/${row.id}/exchange`, { new_product_id: product.id, new_quantity: quantity, notes });
        toast("Exchange saved.", "success");
      } else {
        await api.post(`/returns/${row.id}/store-credit`, {
          amount: money, expiry_date: expiry ? new Date(`${expiry}T23:59:59`).toISOString() : null, notes,
        });
        toast("Store credit given.", "success");
      }
      onDone();
    } catch (err) {
      setError(errorText(err, "This could not be saved. Try again."));
      setBusy(false);
    }
  };

  return (
    <AppModal open onClose={onClose} title={`${TITLES[step]}: ${row.return_number}`} panelClassName="!max-w-lg">
      <form className="grid gap-4 p-5" onSubmit={submit}>
        <p className="text-sm">
          {row.customer_name || "Walk-in"}. Return value {formatLkr(row.total_return_amount)}
          {step !== "exchange" && `, ${formatLkr(left)} left to settle`}.
        </p>

        {step === "exchange" ? (
          <>
            {product ? (
              <div className="flex items-center justify-between gap-3">
                <span><strong>{product.name}</strong><small className="es-sub">{formatLkr(product.sale_price)}, {stock} in stock</small></span>
                <Button size="sm" variant="secondary" onClick={() => setProduct(null)}>Change</Button>
              </div>
            ) : (
              <div>
                <label className="es-field">New item
                  <input className="field" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Name, SKU or barcode" autoComplete="off" />
                </label>
                {found.length > 0 && (
                  <ul className="es-return-results">
                    {found.map((item) => (
                      <li key={item.id}>
                        <button type="button" disabled={Number(item.stock?.available || 0) < 1} onClick={() => { setProduct(item); setQuantity(1); }}>
                          <span>{item.name}<small>{Number(item.stock?.available || 0)} in stock</small></span>
                          <strong>{formatLkr(item.sale_price)}</strong>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
            <label className="es-field">Quantity
              <input type="number" className="field" min="1" max={stock || undefined} value={quantity} onChange={(event) => setQuantity(Number(event.target.value))} />
            </label>
          </>
        ) : (
          <label className="es-field">Amount (LKR)
            <input type="number" className="field" min="0.01" max={left} step="0.01" value={amount} onChange={(event) => setAmount(event.target.value)} />
            {badAmount && <small className="es-sub">Enter an amount up to {formatLkr(left)}.</small>}
          </label>
        )}

        {step === "refund" && (
          <>
            <label className="es-field">Paid back by
              <Select aria-label="Paid back by" value={method} onChange={(event) => setMethod(event.target.value)}>
                {METHODS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
              </Select>
            </label>
            <label className="es-field">Reason
              <input className="field" value={reason} onChange={(event) => setReason(event.target.value)} />
            </label>
          </>
        )}
        {step === "credit" && (
          <label className="es-field">Last day to use it (optional)
            <input type="date" className="field" value={expiry} onChange={(event) => setExpiry(event.target.value)} />
          </label>
        )}
        <label className="es-field">Note (optional)
          <input className="field" value={notes} onChange={(event) => setNotes(event.target.value)} />
        </label>

        {error && <p role="alert" className="es-alert is-danger">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={blocked || busy}>{busy ? "Saving…" : TITLES[step]}</Button>
        </div>
      </form>
    </AppModal>
  );
}
