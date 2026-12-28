import { Select } from "../Dropdown";
import { useState } from "react";
import {
  Banknote,
  Check,
  Clock,
  CreditCard,
  FileText,
  Info,
  Landmark,
  LayoutGrid,
  List,
  Minus,
  PackageOpen,
  PauseCircle,
  Plus,
  ScanBarcode,
  ShoppingCart,
  Smartphone,
  Trash2,
  UserPlus,
  Wallet,
  Wrench,
  X,
} from "lucide-react";
import AppModal from "../layout/AppModal";
import ProductImage from "./ProductImage";

const money = new Intl.NumberFormat(undefined, {
  style: "currency",
  currency: "LKR",
  currencyDisplay: "code",
});

const price = (value) => `LKR ${Number(value || 0).toLocaleString("en-LK", { maximumFractionDigits: 2 })}`;

/** The exact amount, then the next sums a customer is likely to hand over. */
function cashSuggestions(due) {
  const rounded = [100, 500, 1000, 5000].map((note) => Math.ceil(due / note) * note).filter((amount) => amount > due);
  return [...new Set(rounded)].slice(0, 3);
}

function stockText(product, showStock) {
  const stock = Number(product.quantity ?? NaN);
  if (!showStock || !Number.isFinite(stock)) return null;
  if (stock <= 0) return { text: "Out of stock", tone: "bg-rose-100 text-rose-800 dark:bg-rose-500/20 dark:text-rose-200" };
  if (stock <= 3) return { text: `${stock} left`, tone: "bg-amber-100 text-amber-900 dark:bg-amber-500/20 dark:text-amber-200" };
  return { text: `${stock} in stock`, tone: "bg-white text-slate-700 ring-1 ring-slate-200 dark:ring-white/10 dark:bg-slate-800 dark:text-slate-300" };
}

const PAYMENT_METHOD_ICONS = {
  Cash: Banknote,
  Card: CreditCard,
  "Bank Transfer": Landmark,
  Mixed: Wallet,
};

export default function SaleScreen({
  mode,
  repairTicketNo,
  setRepairTicketNo,
  repairTicketRef,
  loadRepairTicketToCart,
  addLaborCharge,
  reservationNo,
  setReservationNo,
  reservationRef,
  loadReservationToCart,
  cart,
  addItem,
  stepQty,
  updateItem,
  removeItem,
  clearCart,
  subtotal,
  itemDiscountTotal,
  discountAction,
  discountAmount,
  discountValue,
  updateDiscountValue,
  discountError,
  taxAmount,
  taxLabel,
  paymentMethods,
  showImages,
  showStock,
  grandTotal,
  dueAfterCredits,
  appliedAdvanceTotal,
  appliedStoreCreditTotal,
  paymentMethod,
  setPaymentMethod,
  cashReceived,
  setCashReceived,
  cardAmount,
  setCardAmount,
  bankTransferAmount,
  setBankTransferAmount,
  mixedChange,
  netRemaining,
  checkoutSubmitting,
  change,
  checkout,
  checkoutDisabled,
  checkoutHint,
  filteredInventory,
  catalogLoading,
  catalogError,
  catalogActions,
  categoryOptions,
  activeCategory,
  setActiveCategory,
  searchQuery,
  setSearchQuery,
  cartFeedback,
  barcodeNotice,
  paymentNotice,
  paymentFields,
  paymentAction,
  openProductDetail,
  discountMode,
  selectedCartIndex,
  setSelectedCartIndex,
  onAddCatalogProduct,
  customerPickerTrigger,
  onNewCustomer,
  searchRef,
  onSearchEnter,
  onAddManualItem,
  onHold,
  onQuote,
  credits,
}) {
  const [editor, setEditor] = useState(null);
  const [catalogView, setCatalogView] = useState(() => localStorage.getItem("pos_catalog_view") || "grid");
  const keypad = cart.length ? editor : null;
  const draftValue = keypad?.value ?? "";
  const editingQuantity = keypad?.target === "quantity";
  const editingDiscount = keypad?.target === "discount";
  const exactAmountAvailable = keypad?.target === "cash" && paymentMethod === "Cash";
  const editedItem = editingQuantity ? cart.find((item) => item.item_id === keypad.itemId) : null;
  const validEntry = editingQuantity
    ? Boolean(editedItem && Number(draftValue) >= 1 && Number.isFinite(Number(draftValue)))
    : draftValue === "" || (Number.isFinite(Number(draftValue)) && Number(draftValue) >= 0);
  const allPaymentMethods = paymentMethods.includes(paymentMethod)
    ? paymentMethods
    : [...paymentMethods, paymentMethod];
  const hasCatalogFilter = Boolean(searchQuery.trim()) || activeCategory !== "All";
  const creditsApplied = appliedAdvanceTotal > 0 || appliedStoreCreditTotal > 0;
  const totalUnits = cart.reduce((sum, item) => sum + Number(item.quantity || 1), 0);

  const toggleCatalogView = (view) => {
    setCatalogView(view);
    localStorage.setItem("pos_catalog_view", view);
  };

  const openEditor = (target, value, itemId) => {
    setEditor({ target, value: String(value ?? ""), itemId, unit: discountMode, replaceOnDigit: true });
  };

  const updateEditor = (value) => {
    if (/^\d*(?:\.\d{0,2})?$/.test(value)) {
      setEditor({ ...keypad, value, replaceOnDigit: false });
    }
  };

  const pressKey = (key) => {
    if (key === "Clear") return updateEditor("");
    if (key === "Delete") return updateEditor(draftValue.slice(0, -1));
    const base = keypad.replaceOnDigit ? "" : draftValue;
    updateEditor(base + key);
  };

  const applyEditor = (event) => {
    event.preventDefault();
    if (!validEntry) return;
    const value = Number(draftValue || 0);
    if (editingQuantity) updateItem(editedItem.item_id, "quantity", value);
    else if (editingDiscount) updateDiscountValue(value, keypad.unit);
    else if (keypad.target === "card") setCardAmount(value);
    else if (keypad.target === "bank_transfer") setBankTransferAmount(value);
    else setCashReceived(value);
    setEditor(null);
  };

  const handlePay = () => {
    if (paymentMethod === "Cash" && Math.round(Number(cashReceived || 0) * 100) < Math.round(dueAfterCredits * 100)) {
      openEditor("cash", cashReceived);
      return;
    }
    checkout();
  };

  const cards = catalogView === "grid";
  const cashChoices = [dueAfterCredits, ...cashSuggestions(dueAfterCredits)];
  const typedCash = cashReceived !== "" && !cashChoices.includes(Number(cashReceived));
  const changeDue = paymentMethod === "Mixed" ? mixedChange : paymentMethod === "Cash" ? change : 0;
  const panel = "rounded-2xl border border-token-border-subtle bg-surface-card shadow-sm dark:border-white/10";
  const stepButton = "grid size-9 place-items-center text-token-text-secondary hover:bg-indigo-50 dark:hover:bg-white/10";
  const inputClass = "field mt-1 h-10 w-full text-right tabular-nums";

  const amountButton = (label, target, value) => (
    <button key={target} type="button" onClick={() => openEditor(target, value)}
      className="flex min-h-11 w-full min-w-0 items-center justify-between gap-2 rounded-xl border border-token-border-interactive bg-surface-input px-3 text-sm">
      <span className="truncate text-token-text-secondary">{label}</span>
      <span className="font-semibold tabular-nums text-token-text-primary">{Number(value) > 0 ? price(value) : "Enter"}</span>
    </button>
  );

  return (
    <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 overflow-y-auto lg:grid-cols-[minmax(0,1.5fr)_minmax(370px,1fr)] lg:overflow-hidden">
      <section aria-label="Products" className="flex min-h-[420px] min-w-0 flex-col gap-3 lg:min-h-0">
        {mode === "repair" && (
          <div className={`${panel} flex shrink-0 flex-wrap items-center gap-2 p-3`}>
            <Wrench size={18} aria-hidden="true" className="text-indigo-600 dark:text-indigo-300" />
            <input ref={repairTicketRef} aria-label="Repair ticket number" className="field h-10 min-w-[180px] flex-1" placeholder="Repair ticket number"
              value={repairTicketNo} onChange={(event) => setRepairTicketNo(event.target.value)}
              onKeyDown={(event) => { if (event.key === "Enter") loadRepairTicketToCart(); }} />
            <button type="button" className="btn btn-primary !px-4" onClick={() => loadRepairTicketToCart()}>Load ticket</button>
            <button type="button" className="btn btn-secondary !px-4" onClick={addLaborCharge}>Add labour</button>
          </div>
        )}
        {mode === "reservation" && (
          <div className={`${panel} flex shrink-0 flex-wrap items-center gap-2 p-3`}>
            <Clock size={18} aria-hidden="true" className="text-indigo-600 dark:text-indigo-300" />
            <input ref={reservationRef} aria-label="Reservation number" className="field h-10 min-w-[180px] flex-1" placeholder="Reservation number"
              value={reservationNo} onChange={(event) => setReservationNo(event.target.value)}
              onKeyDown={(event) => { if (event.key === "Enter") loadReservationToCart(); }} />
            <button type="button" className="btn btn-primary !px-4" onClick={() => loadReservationToCart()}>Load reservation</button>
          </div>
        )}

        <div className={`${panel} flex min-h-0 flex-1 flex-col overflow-hidden`}>
          <div className="shrink-0 space-y-3 border-b border-token-border-subtle p-3 dark:border-white/10">
            <div className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
              <div className="relative min-w-0 basis-full sm:flex-1 sm:basis-0">
                <ScanBarcode size={20} aria-hidden="true" className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-indigo-600 dark:text-indigo-300" />
                <input ref={searchRef} autoFocus={mode === "sale"} aria-label="Scan a barcode or search products"
                  className="field h-12 w-full !pl-11 !pr-20 text-base" placeholder="Scan a barcode, or type a product name"
                  value={searchQuery} onChange={(event) => setSearchQuery(event.target.value)}
                  onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); onSearchEnter(); } }} />
                <span className="absolute right-3 top-1/2 flex -translate-y-1/2 items-center gap-2">
                  {searchQuery && <button type="button" aria-label="Clear search" className="rounded p-1 text-token-text-muted hover:text-token-text-primary" onClick={() => setSearchQuery("")}><X size={16} /></button>}
                  <kbd className="rounded border border-token-border-subtle px-1.5 py-0.5 text-[11px] text-token-text-muted dark:border-white/15">F2</kbd>
                </span>
              </div>
              <div role="group" aria-label="Product layout" className="flex shrink-0 rounded-xl border border-token-border-subtle p-1 dark:border-white/10">
                {[["grid", LayoutGrid, "Tiles"], ["list", List, "List"]].map(([view, Icon, label]) => (
                  <button key={view} type="button" aria-label={label} title={label} aria-pressed={catalogView === view} onClick={() => toggleCatalogView(view)}
                    className={`grid size-9 place-items-center rounded-lg ${catalogView === view ? "bg-indigo-600 text-white" : "text-token-text-secondary hover:bg-surface-ground"}`}>
                    <Icon size={17} />
                  </button>
                ))}
              </div>
              <button type="button" className="btn btn-secondary h-11 shrink-0 !px-4" onClick={onAddManualItem}><Plus size={16} aria-hidden="true" /> Other item</button>
            </div>
            {barcodeNotice}
            {categoryOptions.length > 1 && (
              <div role="group" aria-label="Product categories" className="custom-scrollbar flex gap-2 overflow-x-auto pb-0.5">
                {categoryOptions.map((category) => (
                  <button key={category} type="button" aria-pressed={activeCategory === category} onClick={() => setActiveCategory(category)}
                    className={`min-h-9 shrink-0 whitespace-nowrap rounded-full px-4 text-sm font-medium ${activeCategory === category
                      ? "bg-indigo-600 text-white" : "bg-surface-ground text-token-text-secondary hover:bg-indigo-50 dark:hover:bg-white/10"}`}>
                    {category}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="custom-scrollbar min-h-0 flex-1 overflow-y-auto p-3">
            {catalogError && !filteredInventory.length ? (
              <div className="space-y-3 p-3"><p role="alert" className="text-sm text-rose-700 dark:text-rose-300">Products could not be loaded.</p>{catalogActions}</div>
            ) : catalogLoading && !filteredInventory.length ? (
              <p role="status" className="p-3 text-sm text-token-text-secondary">Loading products…</p>
            ) : !filteredInventory.length ? (
              <div className="flex min-h-full flex-col items-center justify-center gap-3 p-8 text-center">
                <span className="es-empty-icon"><PackageOpen size={22} aria-hidden="true" /></span>
                <p role="status" className="font-semibold text-token-text-primary">{hasCatalogFilter ? "No matching products" : "No products in this branch yet"}</p>
                {hasCatalogFilter ? (
                  <div className="flex flex-wrap justify-center gap-2">
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => { setSearchQuery(""); setActiveCategory("All"); }}>Show all products</button>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={onAddManualItem}>Sell it as another item</button>
                  </div>
                ) : onAddCatalogProduct ? (
                  <button type="button" className="btn btn-primary btn-sm" onClick={onAddCatalogProduct}><Plus size={14} aria-hidden="true" /> Add product</button>
                ) : <p className="text-sm text-token-text-secondary">Ask a manager to add products.</p>}
              </div>
            ) : (
              <div className={cards ? "grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-3" : "space-y-2"}>
                {filteredInventory.map((product) => {
                  const inCart = cart.find((line) => line.item_id === product.id)?.quantity || 0;
                  const stock = stockText(product, showStock);
                  return (
                    <div key={product.id} className="group relative">
                      <button type="button" onClick={() => addItem(product)}
                        className={`flex w-full overflow-hidden rounded-xl border bg-surface-card text-left transition-shadow hover:border-indigo-400 hover:shadow-md ${
                          inCart ? "border-indigo-500" : "border-token-border-subtle dark:border-white/10"} ${cards ? "h-full flex-col" : "items-center gap-3 p-2 pr-12"}`}>
                        <span className={`grid shrink-0 place-items-center bg-surface-ground ${cards ? "h-24 w-full" : "size-12 rounded-lg"}`}>
                          <ProductImage imageUrl={showImages ? product.image_url : ""} className="size-full object-contain"
                            fallback={<Smartphone size={cards ? 28 : 20} aria-hidden="true" className="text-token-text-muted opacity-60" />} />
                        </span>
                        <span className={`flex min-w-0 flex-1 ${cards ? "flex-col gap-1.5 p-2.5" : "items-center justify-between gap-3"}`}>
                          <span className="min-w-0">
                            <span className="line-clamp-2 text-sm font-semibold leading-snug text-token-text-primary">{product.name}</span>
                            {!cards && product.sku && <span className="block truncate text-xs text-token-text-muted">{product.sku}</span>}
                          </span>
                          <span className={`flex items-center gap-2 ${cards ? "mt-auto flex-wrap justify-between" : "shrink-0 flex-wrap justify-end"}`}>
                            <span className="text-[15px] font-bold tabular-nums text-token-text-primary">{price(product.sale_price)}</span>
                            {stock && <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium ${stock.tone} ${cards ? "absolute left-2 top-[4.5rem]" : ""}`}>{stock.text}</span>}
                          </span>
                        </span>
                        {inCart > 0 && <span className={`absolute rounded-full bg-indigo-600 px-2 py-0.5 text-xs font-bold text-white ${cards ? "left-2 top-2" : "left-1 top-1"}`} aria-label={`${inCart} in this sale`}>{inCart}</span>}
                      </button>
                      <button type="button" aria-label={`Details of ${product.name}`} title="Details" onClick={() => openProductDetail(product)}
                        className={`absolute grid size-9 place-items-center rounded-lg text-token-text-muted hover:bg-indigo-100 hover:text-indigo-700 dark:hover:bg-indigo-950 ${cards ? "right-1 top-1" : "right-1.5 top-1/2 -translate-y-1/2"}`}>
                        <Info size={17} aria-hidden="true" />
                      </button>
                    </div>
                  );
                })}
                {catalogActions}
              </div>
            )}
          </div>
        </div>
      </section>

      <section aria-label="Sale" className={`${panel} flex min-h-[520px] min-w-0 flex-col overflow-hidden lg:min-h-0`}>
        <div className="shrink-0 space-y-3 border-b border-token-border-subtle p-3 dark:border-white/10">
          <div className="flex min-h-9 items-center justify-between gap-2">
            <h2 className="text-base font-bold text-token-text-primary">
              {mode === "repair" ? "Repair bill" : mode === "reservation" ? "Reservation" : "This sale"}
              {cart.length > 0 && <span className="ml-2 whitespace-nowrap text-sm font-normal text-token-text-muted">{totalUnits} {totalUnits === 1 ? "item" : "items"}</span>}
              <span role="status" className="sr-only">{cartFeedback?.text}</span>
            </h2>
            {cart.length > 0 && (
              <div className="flex gap-1.5">
                <button type="button" className="btn btn-secondary btn-sm" onClick={onHold}><PauseCircle size={15} aria-hidden="true" /> Hold</button>
                {onQuote && <button type="button" className="btn btn-secondary btn-sm" onClick={onQuote}><FileText size={15} aria-hidden="true" /> Quote</button>}
                <button type="button" className="btn btn-secondary btn-sm text-rose-700 dark:text-rose-300" onClick={() => { setEditor(null); clearCart(); }}><Trash2 size={15} aria-hidden="true" /> Clear</button>
              </div>
            )}
          </div>
          <div className="flex items-start gap-2">
            {customerPickerTrigger}
            <button type="button" className="btn btn-secondary btn-sm min-h-9 shrink-0" onClick={onNewCustomer}><UserPlus size={15} aria-hidden="true" /> New</button>
          </div>
        </div>

        <div className="custom-scrollbar min-h-32 flex-1 overflow-y-auto">
          {!cart.length ? (
            <div className="flex h-full min-h-40 flex-col items-center justify-center gap-2 p-6 text-center">
              <span className="es-empty-icon">{mode === "repair" ? <Wrench size={22} aria-hidden="true" /> : mode === "reservation" ? <Clock size={22} aria-hidden="true" /> : <ShoppingCart size={22} aria-hidden="true" />}</span>
              <p className="font-semibold text-token-text-primary">Nothing added yet</p>
              <p className="max-w-[240px] text-sm text-token-text-secondary">
                {mode === "repair" ? "Load a repair ticket, or add parts and labour." : mode === "reservation" ? "Load a reservation by its number." : "Scan a barcode or choose a product."}
              </p>
            </div>
          ) : (
            <ul>
              {cart.map((line, index) => {
                const open = selectedCartIndex === index;
                const manual = line.is_manual || line.line_type === "manual_product";
                const unit = line.price - (line.unitDiscount || 0);
                return (
                  <li key={`${line.item_id}-${index}`} className={`border-b border-token-border-subtle px-3 py-2.5 dark:border-white/10 ${open ? "bg-indigo-50/70 dark:bg-indigo-500/10" : ""}`}>
                    <div className="flex items-center gap-2">
                      <button type="button" aria-expanded={open} className="min-w-0 flex-1 text-left" onClick={() => setSelectedCartIndex(open ? -1 : index)}>
                        <span className="line-clamp-2 text-sm font-semibold leading-snug text-token-text-primary">{line.name}</span>
                        <span className="text-xs tabular-nums text-token-text-secondary">
                          {price(unit)}{line.unitDiscount > 0 && <span className="ml-1.5 text-token-text-muted line-through">{price(line.price)}</span>}
                        </span>
                      </button>
                      <div className="flex shrink-0 items-center overflow-hidden rounded-lg border border-token-border-interactive bg-surface-card">
                        <button type="button" className={stepButton} aria-label={`One less of ${line.name}`} onClick={() => stepQty(line.item_id, -1)}><Minus size={15} /></button>
                        <button type="button" className="min-w-8 px-1 text-center text-sm font-bold tabular-nums text-token-text-primary" aria-label={`Quantity of ${line.name}: ${line.quantity}. Change`}
                          onClick={() => openEditor("quantity", line.quantity, line.item_id)}>{line.quantity}</button>
                        <button type="button" className={stepButton} aria-label={`One more of ${line.name}`} onClick={() => stepQty(line.item_id, 1)}><Plus size={15} /></button>
                      </div>
                      <span className="w-20 shrink-0 text-right text-sm font-bold tabular-nums text-token-text-primary">{(unit * line.quantity).toLocaleString("en-LK", { maximumFractionDigits: 2 })}</span>
                      <button type="button" aria-label={`Remove ${line.name}`} title="Remove" onClick={() => removeItem(line.item_id)}
                        className="grid size-9 shrink-0 place-items-center rounded-lg text-token-text-muted hover:bg-rose-100 hover:text-rose-700 dark:hover:bg-rose-500/20 dark:hover:text-rose-300"><X size={16} /></button>
                    </div>
                    {open && (
                      <div className="mt-2 flex flex-wrap items-end gap-2 text-xs text-token-text-secondary">
                        {manual && (
                          <label className="basis-full">Description
                            <input className="field mt-1 h-10 w-full" maxLength={200} value={line.description ?? line.name}
                              onChange={(event) => { updateItem(line.item_id, "description", event.target.value); updateItem(line.item_id, "name", event.target.value); }} />
                          </label>
                        )}
                        <label className="w-28">Price each
                          <input type="number" min="0" step="0.01" className={inputClass} value={line.price}
                            onChange={(event) => updateItem(line.item_id, "price", Math.max(0, Number(event.target.value)))} />
                        </label>
                        {!line.is_labor && (
                          <label className="w-28">Warranty days
                            <input type="number" min="0" step="1" className={inputClass} value={line.warranty_days}
                              onChange={(event) => updateItem(line.item_id, "warranty_days", Math.max(0, Math.round(Number(event.target.value))))} />
                          </label>
                        )}
                        {discountAction(line, index)}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <footer aria-label="Payment" className="flex min-h-0 shrink flex-col gap-3 border-t border-token-border-subtle bg-surface-ground p-3 dark:border-white/10">
          {/* On a low screen the payment details scroll; the pay button always stays in view. */}
          <div className="custom-scrollbar min-h-0 space-y-3 overflow-y-auto">
          {cart.length > 0 && (
            <>
              {credits.map((credit) => (
                <div key={credit.key} className="flex items-center justify-between gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm text-emerald-900 dark:border-emerald-500/40 dark:bg-emerald-500/10 dark:text-emerald-200">
                  <span className="min-w-0">
                    <span className="font-semibold">{credit.label}</span>
                    <span className="block truncate text-xs">{credit.used > 0 ? `${price(credit.used)} used of ${price(credit.available)}` : `${price(credit.available)} available`}</span>
                  </span>
                  <button type="button" className="btn btn-secondary btn-sm shrink-0" aria-pressed={credit.used > 0} onClick={credit.toggle}>{credit.used > 0 ? "Do not use" : "Use it"}</button>
                </div>
              ))}
              <dl className="space-y-1 text-sm text-token-text-secondary [&>div]:flex [&>div]:items-center [&>div]:justify-between [&_dd]:tabular-nums">
                <div><dt>Subtotal</dt><dd>{money.format(subtotal + itemDiscountTotal)}</dd></div>
                {itemDiscountTotal > 0 && <div><dt>Item discounts</dt><dd>−{money.format(itemDiscountTotal)}</dd></div>}
                <div>
                  <dt>Discount on the bill</dt>
                  <dd><button type="button" className="font-semibold text-indigo-700 hover:underline dark:text-indigo-300" onClick={() => openEditor("discount", discountValue)}>{discountAmount > 0 ? `−${money.format(discountAmount)}` : "Add"}</button></dd>
                </div>
                {taxAmount > 0 && <div><dt>{taxLabel}</dt><dd>{money.format(taxAmount)}</dd></div>}
                {creditsApplied && <div><dt>Total</dt><dd>{money.format(grandTotal)}</dd></div>}
                {appliedAdvanceTotal > 0 && <div><dt>Advance used</dt><dd>−{money.format(appliedAdvanceTotal)}</dd></div>}
                {appliedStoreCreditTotal > 0 && <div><dt>Store credit used</dt><dd>−{money.format(appliedStoreCreditTotal)}</dd></div>}
              </dl>
            </>
          )}
          <div className="flex items-baseline justify-between">
            <span className="text-sm font-semibold text-token-text-primary">To pay</span>
            <span className="text-2xl font-bold tabular-nums text-token-text-primary">{money.format(dueAfterCredits)}</span>
          </div>

          {cart.length > 0 && dueAfterCredits > 0 && (
            <>
              <div role="group" aria-label="Payment method" className="grid auto-cols-fr grid-flow-col gap-1 rounded-xl border border-token-border-subtle bg-surface-card p-1 dark:border-white/10">
                {allPaymentMethods.map((method) => {
                  const Icon = PAYMENT_METHOD_ICONS[method] || Wallet;
                  return (
                    <button key={method} type="button" aria-pressed={paymentMethod === method} onClick={() => { setEditor(null); setPaymentMethod(method); }}
                      className={`flex min-h-11 items-center justify-center gap-1.5 rounded-lg px-1 text-sm font-medium ${paymentMethod === method ? "bg-indigo-600 text-white" : "text-token-text-secondary hover:bg-surface-ground"}`}>
                      <Icon size={16} aria-hidden="true" />{method === "Bank Transfer" ? "Transfer" : method === "Mixed" ? "Split" : method === "Credit" ? "Later" : method}
                    </button>
                  );
                })}
              </div>
              {paymentMethod === "Cash" && (
                  <div role="group" aria-label="Cash received" className="grid auto-cols-fr grid-flow-col gap-2">
                    {cashChoices.map((amount, index) => (
                      <button key={amount} type="button" aria-pressed={Number(cashReceived) === amount} onClick={() => setCashReceived(amount)}
                        className={`min-h-10 rounded-lg border text-sm font-medium tabular-nums ${cashReceived !== "" && Number(cashReceived) === amount
                          ? "border-indigo-600 bg-indigo-50 text-indigo-800 dark:bg-indigo-500/20 dark:text-indigo-200" : "border-token-border-interactive bg-surface-card text-token-text-primary hover:border-indigo-400"}`}>
                        {index ? amount.toLocaleString("en-LK") : "Exact"}
                      </button>
                    ))}
                    <button type="button" onClick={() => openEditor("cash", cashReceived)}
                      className={`min-h-10 rounded-lg border text-sm font-medium tabular-nums ${typedCash ? "border-indigo-600 bg-indigo-50 text-indigo-800 dark:bg-indigo-500/20 dark:text-indigo-200"
                        : "border-token-border-interactive bg-surface-card text-token-text-primary hover:border-indigo-400"}`}>
                      {typedCash ? Number(cashReceived).toLocaleString("en-LK") : "Other"}
                    </button>
                  </div>
              )}
              {paymentMethod === "Mixed" && (
                <div className="space-y-2">
                  {amountButton("Cash", "cash", cashReceived)}
                  {amountButton("Card", "card", cardAmount)}
                  {amountButton("Transfer", "bank_transfer", bankTransferAmount)}
                  {netRemaining > 0 && <p className="flex justify-between text-sm text-amber-800 dark:text-amber-200"><span>Still to split</span><strong className="tabular-nums">{money.format(netRemaining)}</strong></p>}
                </div>
              )}
              {paymentMethod === "Credit" && (
                <div className="space-y-2">
                  {amountButton("Part paid now in cash", "cash", cashReceived)}
                  <p className="flex justify-between text-sm text-amber-800 dark:text-amber-200"><span>Stays on the customer's account</span><strong className="tabular-nums">{money.format(Math.max(0, dueAfterCredits - Number(cashReceived || 0)))}</strong></p>
                </div>
              )}
              {changeDue > 0 && (
                <p role="status" className="flex items-baseline justify-between rounded-xl bg-emerald-100 px-3 py-2 text-emerald-900 dark:bg-emerald-500/20 dark:text-emerald-100">
                  <span className="text-sm font-medium">Change to give</span><strong className="text-xl tabular-nums">{money.format(changeDue)}</strong>
                </p>
              )}
              {paymentFields}
            </>
          )}
          </div>
          {paymentNotice}
          <button type="button" onClick={handlePay} disabled={checkoutDisabled} aria-keyshortcuts="Control+Enter"
            className="flex min-h-14 w-full shrink-0 items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 text-base font-bold text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-600 dark:disabled:bg-slate-800 dark:disabled:text-slate-400">
            {cart.length > 0 && <Check size={19} aria-hidden="true" />}
            {checkoutSubmitting ? "Saving the sale…" : !cart.length ? "Add an item to start"
              : paymentAction || (dueAfterCredits > 0 ? `Take ${money.format(dueAfterCredits)}` : "Finish the sale")}
          </button>
          {cart.length > 0 && checkoutHint && <p className="text-center text-sm text-token-text-secondary">{checkoutHint}</p>}
          {cart.length > 0 && discountError && <p role="alert" className="text-center text-sm text-rose-700 dark:text-rose-300">{discountError}</p>}
        </footer>
      </section>

      <AppModal
        open={Boolean(keypad)}
        onClose={() => setEditor(null)}
        title={
          editingQuantity
            ? "Quantity"
            : editingDiscount
            ? "Discount"
            : keypad?.target === "card"
            ? "Card amount"
            : keypad?.target === "bank_transfer"
            ? "Bank transfer amount"
            : "Cash received"
        }
        className="touch-pos-keypad"
        panelClassName="max-w-sm"
      >
        <form className="space-y-3 p-4" onSubmit={applyEditor}>
          {editingQuantity && <p className="text-sm text-slate-600 dark:text-slate-300">{editedItem?.name}</p>}
          {editingDiscount && (
            <label className="flex items-center justify-between gap-2 text-sm">
              Discount unit
              <Select
                fullWidth={false}
                minWidth={0}
                aria-label="Discount unit"
                value={keypad.unit}
                onChange={(event) => setEditor({ ...keypad, unit: event.target.value, value: "", replaceOnDigit: true })}
              >
                <option value="amount">LKR</option>
                <option value="percent">Percent</option>
              </Select>
            </label>
          )}
          <input
            className="w-full rounded-lg border border-indigo-400 bg-white px-3 py-2 text-right text-xl font-bold tabular-nums dark:bg-slate-950"
            value={draftValue}
            inputMode="decimal"
            aria-label="Keypad value"
            data-modal-initial-focus
            onFocus={(event) => event.target.select()}
            onChange={(event) => updateEditor(event.target.value)}
          />
          <div className="grid grid-cols-4 gap-2">
            {["7", "8", "9", "Clear", "4", "5", "6", "Delete", "1", "2", "3", "00", ".", "0"].map((key) => (
              <button
                key={key}
                type="button"
                className="btn btn-secondary btn-sm min-h-10"
                onClick={() => pressKey(key)}
              >
                {key}
              </button>
            ))}
          </div>
          <div className="flex justify-end gap-2">
            {exactAmountAvailable && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => updateEditor(dueAfterCredits.toFixed(2))}
              >
                Exact amount
              </button>
            )}
            <button type="submit" className="btn btn-primary btn-sm" disabled={!validEntry}>
              Apply
            </button>
          </div>
        </form>
      </AppModal>
    </div>
  );
}
