import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, ArrowRight, Minus, Plus, RotateCcw, Search, Trash2 } from "lucide-react";
import api from "../../lib/api";
import { runWithApproval } from "../../lib/approvalFlow";
import { hasPermission } from "../../lib/rbac";
import { useFeedback } from "../FeedbackProvider";
import { Button, Input, Select } from "../UI";

const CONDITIONS = [
  ["sellable", "Good, sell again"],
  ["opened", "Opened, sell again"],
  ["damaged", "Damaged"],
  ["defective", "Faulty"],
  ["missing_parts", "Parts missing"],
];
const KEEP_OFF_SALE = new Set(["damaged", "defective", "missing_parts"]);

const ACTIONS = [
  ["refund", "Refund"],
  ["exchange", "Exchange"],
  ["store_credit", "Store credit"],
];

const round = (value) => Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100;
const lkr = (value) =>
  `LKR ${Number(value || 0).toLocaleString("en-LK", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;

function errorText(error, fallback) {
  const detail = error?.response?.data?.detail;
  return typeof detail === "string" ? detail : fallback;
}

function Stepper({ value, min = 0, max, onChange, label }) {
  return (
    <span className="es-stepper">
      <button type="button" onClick={() => onChange(value - 1)} disabled={value <= min} aria-label={`Fewer ${label}`}>
        <Minus size={15} aria-hidden="true" />
      </button>
      <output aria-label={`Quantity of ${label}`}>{value}</output>
      <button type="button" onClick={() => onChange(value + 1)} disabled={value >= max} aria-label={`More ${label}`}>
        <Plus size={15} aria-hidden="true" />
      </button>
    </span>
  );
}

/**
 * Refund, exchange or store credit for one sale, on one screen.
 * The amounts shown are a preview: the backend works out the final refund from the sale.
 */
export default function ReturnExchangePanel({ initialInvoice = "", onComplete }) {
  const { toast, confirm, prompt } = useFeedback();
  const [query, setQuery] = useState(initialInvoice);
  const [lookup, setLookup] = useState(null);
  const [searching, setSearching] = useState(false);
  const [lookupError, setLookupError] = useState("");
  const [reasons, setReasons] = useState([]);
  const [lines, setLines] = useState({});
  const [reason, setReason] = useState("");
  const [action, setAction] = useState("refund");
  const [method, setMethod] = useState("Cash");
  const [note, setNote] = useState("");
  const [reference, setReference] = useState("");
  const [allowLate, setAllowLate] = useState(false);
  const [productQuery, setProductQuery] = useState("");
  const [products, setProducts] = useState([]);
  const [newLines, setNewLines] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const productRequest = useRef(0);

  const sale = lookup?.selected_invoice || null;
  const canRefund = hasPermission("pos.refund");

  useEffect(() => {
    api
      .get("/returns/meta")
      .then(({ data }) => setReasons(data?.return_reasons || []))
      .catch(() => setReasons([]));
  }, []);

  const reset = useCallback(() => {
    setLines({});
    setReason("");
    setAction("refund");
    setNote("");
    setReference("");
    setAllowLate(false);
    setNewLines([]);
    setProductQuery("");
    setProducts([]);
    setError("");
  }, []);

  const findSale = useCallback(
    async (value) => {
      const text = String(value || "").trim();
      if (!text) return;
      setSearching(true);
      setLookupError("");
      reset();
      try {
        const { data } = await api.get(`/returns/lookup-invoice/${encodeURIComponent(text)}`);
        setLookup(data);
        const paidBy = data?.selected_invoice?.payment_method;
        setMethod(["Cash", "Card", "Bank Transfer"].includes(paidBy) ? paidBy : "Cash");
      } catch (err) {
        setLookup(null);
        setLookupError(errorText(err, "Could not find that sale. Check the number and try again."));
      } finally {
        setSearching(false);
      }
    },
    [reset]
  );

  useEffect(() => {
    if (!initialInvoice) return;
    setQuery(String(initialInvoice));
    findSale(initialInvoice);
  }, [initialInvoice, findSale]);

  useEffect(() => {
    const text = productQuery.trim();
    const request = ++productRequest.current;
    if (action !== "exchange" || text.length < 2) {
      setProducts([]);
      return undefined;
    }
    const timer = window.setTimeout(async () => {
      try {
        const { data } = await api.get("/pos/product-search", { params: { q: text, limit: 6 } });
        if (request === productRequest.current) setProducts(Array.isArray(data) ? data : data?.items || []);
      } catch {
        if (request === productRequest.current) setProducts([]);
      }
    }, 250);
    return () => window.clearTimeout(timer);
  }, [productQuery, action]);

  const picked = useMemo(
    () => (sale?.items || []).filter((row) => Number(lines[row.sale_item_id]?.quantity || 0) > 0),
    [sale, lines]
  );
  const refundTotal = round(
    picked.reduce(
      (sum, row) => sum + Number(row.paid_unit_price ?? row.unit_price ?? 0) * lines[row.sale_item_id].quantity,
      0
    )
  );
  const newTotal = round(newLines.reduce((sum, row) => sum + row.price * row.quantity, 0));
  const difference = round(newTotal - refundTotal);
  const isExchange = action === "exchange";
  const needsReference = isExchange && difference > 0 && method !== "Cash";

  // An item returned as faulty should not go back on sale unless the cashier says so.
  const usualCondition = /defect|fault|damag/i.test(reason) ? "defective" : "sellable";
  const conditionOf = (id) => lines[id]?.condition || usualCondition;

  const setLine = (row, change) =>
    setLines((current) => ({
      ...current,
      [row.sale_item_id]: { quantity: 0, ...current[row.sale_item_id], ...change },
    }));

  const addProduct = (product) => {
    setNewLines((current) => {
      const existing = current.find((row) => row.id === product.id);
      if (existing) {
        return current.map((row) =>
          row.id === product.id ? { ...row, quantity: Math.min(row.stock, row.quantity + 1) } : row
        );
      }
      return [
        ...current,
        {
          id: product.id,
          name: product.name,
          price: Number(product.sale_price || 0),
          stock: Number(product.stock?.available || 0),
          quantity: 1,
        },
      ];
    });
    setProductQuery("");
  };

  let blocked = "";
  if (!picked.length) blocked = "Choose at least one item to return.";
  else if (!reason) blocked = "Choose why the items came back.";
  else if (action === "store_credit" && !sale?.customer_id) blocked = "Store credit needs a customer on the sale.";
  else if (isExchange && !newLines.length) blocked = "Add the new item.";
  else if (needsReference && !reference.trim()) blocked = `Enter the ${method.toLowerCase()} reference.`;
  else if (sale?.late_message && !allowLate) blocked = "Allow the late return to continue.";

  const submit = async () => {
    if (blocked || busy) return;
    setBusy(true);
    setError("");
    const payload = {
      sale_id: Number(sale.invoice_id),
      reason,
      note: note.trim(),
      allow_late_return: allowLate,
      refund_method: action === "store_credit" ? "Store Credit" : method,
      lines: picked.map((row) => ({
        sale_item_id: Number(row.sale_item_id),
        quantity: lines[row.sale_item_id].quantity,
        condition: conditionOf(row.sale_item_id),
      })),
      ...(isExchange && {
        payment_reference: reference.trim() || null,
        new_lines: newLines.map((row) => ({ item_id: row.id, quantity: row.quantity, price: row.price })),
      }),
    };
    try {
      const { data } = await runWithApproval({
        execute: (code) =>
          api.post(isExchange ? "/pos/exchange" : "/pos/return", { ...payload, approval_request_code: code || null }),
        approval: {
          module: "pos",
          action: "refund",
          target_type: "Sale",
          target_id: payload.sale_id,
          reason: note.trim() || reason,
          payload: { amount: refundTotal },
        },
        confirm,
        toast,
        prompt,
      });
      toast(
        isExchange
          ? `Exchange saved. New invoice ${data.new_sale?.invoice_no || ""}`
          : action === "store_credit"
            ? `Store credit ${data.store_credit?.credit_number} for ${lkr(data.refund_amount)} saved`
            : `Refunded ${lkr(data.refund_amount)} by ${data.refund_method}`,
        "success"
      );
      setLookup(null);
      setQuery("");
      reset();
      const customer = { customer_id: sale.customer_id, customer_name: sale.customer_name, customer_phone: sale.customer_phone };
      onComplete?.(isExchange
        ? { ...customer, id: data.new_sale?.id || data.new_sale?.sale_id, invoice_no: data.new_sale?.invoice_no, total: newTotal, completed: "exchange" }
        : { ...customer, id: data.return_sale_id, invoice_no: data.invoice_no, total: data.refund_amount,
            completed: action === "store_credit" ? "store_credit" : "refund" });
    } catch (err) {
      if (!err?.approvalCancelled) setError(errorText(err, "Nothing was saved. Try again."));
    } finally {
      setBusy(false);
    }
  };

  const actionLabel = isExchange
    ? difference > 0
      ? `Take ${lkr(difference)} and exchange`
      : difference < 0
        ? `Give back ${lkr(-difference)} and exchange`
        : "Exchange items"
    : action === "store_credit"
      ? `Give ${lkr(refundTotal)} store credit`
      : `Refund ${lkr(refundTotal)}`;

  return (
    <div className="es-return">
      <form
        className="es-return-search"
        role="search"
        onSubmit={(event) => {
          event.preventDefault();
          findSale(query);
        }}
      >
        <label className="es-field">
          <span>Find the sale</span>
          <span className="es-search">
            <Search size={17} aria-hidden="true" />
            <Input
              autoFocus
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Invoice number, customer name or phone"
            />
          </span>
        </label>
        <Button type="submit" disabled={searching || !query.trim()}>
          {searching ? "Searching" : "Find sale"}
        </Button>
      </form>

      {lookupError && (
        <p className="es-alert is-danger" role="alert">
          {lookupError}
        </p>
      )}

      {!sale && !lookupError && (
        <div className="es-return-empty">
          <span className="es-empty-icon"><RotateCcw size={22} aria-hidden="true" /></span>
          <strong>Find a sale to start a return</strong>
          <p>Scan the receipt or search by phone number. You can return several items at once.</p>
        </div>
      )}

      {sale && (
        <div className="es-return-grid">
          <div className="es-return-main">
            <section className="es-card">
              <header className="es-return-sale">
                <div>
                  <h2>{sale.invoice_no}</h2>
                  <p>
                    {sale.customer_name || "Walk-in"}
                    {sale.customer_phone ? `, ${sale.customer_phone}` : ""}
                  </p>
                </div>
                <div>
                  <strong>{lkr(sale.total)}</strong>
                  <p>
                    {sale.created_at ? new Date(sale.created_at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : ""}
                    {sale.payment_method ? `, ${sale.payment_method}` : ""}
                  </p>
                </div>
              </header>
              {(lookup.matches || []).length > 1 && (
                <label className="es-field es-return-other">
                  <span>{lookup.matches.length} sales match</span>
                  <Select value={String(sale.invoice_id)} onChange={(event) => findSale(event.target.value)} minWidth={0}>
                    {lookup.matches.map((row) => (
                      <option key={row.invoice_id} value={String(row.invoice_id)}>
                        {`${row.invoice_no}, ${row.created_at ? `${new Date(row.created_at).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}, ` : ""}${lkr(row.total)}`}
                      </option>
                    ))}
                  </Select>
                </label>
              )}
              {sale.late_message && (
                <div className="es-alert is-warning" role="status">
                  <AlertTriangle size={18} aria-hidden="true" />
                  <div>
                    <p>{sale.late_message}</p>
                    <label className="es-check">
                      <input type="checkbox" checked={allowLate} onChange={(event) => setAllowLate(event.target.checked)} />
                      Allow this late return (a manager must approve)
                    </label>
                  </div>
                </div>
              )}

              <ul className="es-return-items">
                {(sale.items || []).map((row) => {
                  const line = lines[row.sale_item_id] || { quantity: 0 };
                  const condition = conditionOf(row.sale_item_id);
                  const left = Number(row.returnable_qty || 0);
                  return (
                    <li key={row.sale_item_id} data-selected={line.quantity > 0 || undefined} data-done={left <= 0 || undefined}>
                      <label className="es-check">
                        <input
                          type="checkbox"
                          disabled={left <= 0}
                          checked={line.quantity > 0}
                          onChange={(event) => setLine(row, { quantity: event.target.checked ? 1 : 0 })}
                        />
                        <span>
                          <strong>{row.product_name}</strong>
                          <small>
                            {left <= 0
                              ? "Already returned"
                              : `${lkr(row.paid_unit_price ?? row.unit_price)} paid each, ${left} of ${row.sold_qty} can be returned`}
                            {row.serial_number ? `, IMEI ${row.serial_number}` : ""}
                          </small>
                        </span>
                      </label>
                      {line.quantity > 0 && (
                        <div className="es-return-line">
                          <Stepper
                            value={line.quantity}
                            min={1}
                            max={left}
                            label={row.product_name}
                            onChange={(quantity) => setLine(row, { quantity })}
                          />
                          <span className="es-return-condition"><Select
                            aria-label={`Condition of ${row.product_name}`}
                            value={condition}
                            onChange={(event) => setLine(row, { condition: event.target.value })}
                            minWidth={0}
                          >
                            {CONDITIONS.map(([value, label]) => (
                              <option key={value} value={value}>{label}</option>
                            ))}
                          </Select></span>
                          {KEEP_OFF_SALE.has(condition) && <small className="es-return-hold">Goes to damaged stock</small>}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>

            {isExchange && (
              <section className="es-card">
                <h2>New items</h2>
                <label className="es-field">
                  <span>Add a product</span>
                  <span className="es-search">
                    <Search size={17} aria-hidden="true" />
                    <Input
                      value={productQuery}
                      onChange={(event) => setProductQuery(event.target.value)}
                      placeholder="Name, SKU or barcode"
                    />
                  </span>
                </label>
                {products.length > 0 && (
                  <ul className="es-return-results">
                    {products.map((product) => {
                      const stock = Number(product.stock?.available || 0);
                      return (
                        <li key={product.id}>
                          <button type="button" disabled={stock <= 0} onClick={() => addProduct(product)}>
                            <span>
                              <strong>{product.name}</strong>
                              <small>{stock > 0 ? `${stock} in stock` : "Out of stock"}</small>
                            </span>
                            {lkr(product.sale_price)}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
                <ul className="es-return-new">
                  {newLines.map((row) => (
                    <li key={row.id}>
                      <span>
                        <strong>{row.name}</strong>
                        <small>{lkr(row.price)} each</small>
                      </span>
                      <Stepper
                        value={row.quantity}
                        min={1}
                        max={row.stock}
                        label={row.name}
                        onChange={(quantity) =>
                          setNewLines((current) => current.map((item) => (item.id === row.id ? { ...item, quantity } : item)))
                        }
                      />
                      <button
                        type="button"
                        className="es-icon-button"
                        aria-label={`Remove ${row.name}`}
                        onClick={() => setNewLines((current) => current.filter((item) => item.id !== row.id))}
                      >
                        <Trash2 size={17} aria-hidden="true" />
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>

          <aside className="es-card es-return-summary">
            <div className="es-segment" role="group" aria-label="What the customer gets">
              {ACTIONS.map(([value, label]) => (
                <button key={value} type="button" aria-pressed={action === value} onClick={() => setAction(value)}>
                  {label}
                </button>
              ))}
            </div>

            <label className="es-field">
              <span>Why did it come back?</span>
              <Select value={reason} onChange={(event) => setReason(event.target.value)} minWidth={0}>
                <option value="">Choose a reason</option>
                {reasons.map((row) => (
                  <option key={row} value={row}>{row}</option>
                ))}
              </Select>
            </label>

            {action !== "store_credit" && (
              <label className="es-field">
                <span>{isExchange ? "Settle the difference by" : "Refund by"}</span>
                <Select value={method} onChange={(event) => setMethod(event.target.value)} minWidth={0}>
                  <option value="Cash">Cash</option>
                  <option value="Card">Card</option>
                  <option value="Bank Transfer">Bank transfer</option>
                </Select>
              </label>
            )}
            {needsReference && (
              <label className="es-field">
                <span>{method === "Card" ? "Card approval code" : "Transfer reference"}</span>
                <Input value={reference} onChange={(event) => setReference(event.target.value)} maxLength={100} />
              </label>
            )}
            <label className="es-field">
              <span>Note (optional)</span>
              <Input value={note} onChange={(event) => setNote(event.target.value)} maxLength={300} />
            </label>

            <dl className="es-return-totals">
              <div>
                <dt>Returned items</dt>
                <dd>{lkr(refundTotal)}</dd>
              </div>
              {isExchange && (
                <div>
                  <dt>New items</dt>
                  <dd>{lkr(newTotal)}</dd>
                </div>
              )}
              <div className="is-total">
                <dt>{isExchange && difference > 0 ? "Customer pays" : action === "store_credit" ? "Store credit" : "Customer gets"}</dt>
                <dd>{lkr(isExchange ? Math.abs(difference) : refundTotal)}</dd>
              </div>
            </dl>

            {error && <p className="es-alert is-danger" role="alert">{error}</p>}
            <Button type="button" size="lg" disabled={Boolean(blocked) || busy || !canRefund} onClick={submit}>
              {busy ? "Saving" : actionLabel}
              {!busy && <ArrowRight size={17} aria-hidden="true" />}
            </Button>
            <p className="es-return-hint" aria-live="polite">
              {canRefund ? blocked : "You do not have permission to refund sales."}
            </p>
          </aside>
        </div>
      )}
    </div>
  );
}
