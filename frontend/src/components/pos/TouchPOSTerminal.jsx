import { Select } from "../Dropdown";
import React, { useState } from "react";
import {
  Banknote,
  Barcode,
  Check,
  Clock,
  CreditCard,
  Landmark,
  Info,
  LayoutGrid,
  List,
  Minus,
  Plus,
  Search,
  ShoppingCart,
  Tag,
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

const PAYMENT_METHOD_ICONS = {
  Cash: Banknote,
  Card: CreditCard,
  "Bank Transfer": Landmark,
  Mixed: Wallet,
};

export default function TouchPOSTerminal({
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
  selectedCartIndex,
  setSelectedCartIndex,
  addItem,
  stepQty,
  updateItem,
  removeItem,
  clearCart,
  subtotal,
  itemDiscountTotal,
  discountAction,
  discountAmount,
  discountMode,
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
  onAddCatalogProduct,
  filteredInventory,
  catalogLoading,
  catalogError,
  catalogActions,
  categoryOptions,
  activeCategory,
  setActiveCategory,
  searchQuery,
  setSearchQuery,
  scanCode,
  setScanCode,
  tryAddByCode,
  barcodeRef,
  cartFeedback,
  barcodeNotice,
  paymentNotice,
  paymentFields,
  paymentAction,
  productSearchRef,
  customerPickerTrigger,
  openProductDetail,
  setShowNewCustomerModal,
}) {
  const [editor, setEditor] = useState(null);
  const [catalogView, setCatalogView] = useState(() => localStorage.getItem("pos_catalog_view") || "grid");
  const selectedCartItem = cart[selectedCartIndex];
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

  const modeDotClass =
    mode === "repair"
      ? "bg-indigo-500 animate-pulse"
      : mode === "reservation"
      ? "bg-cyan-500 animate-pulse"
      : "bg-emerald-500 animate-pulse";

  const orderTitle =
    mode === "repair"
      ? "Repair Billing"
      : mode === "reservation"
      ? "Reservation"
      : "Current Order";

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 text-slate-900 dark:text-slate-100">
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 overflow-y-auto lg:grid-cols-[minmax(0,1.45fr)_minmax(360px,0.95fr)] lg:overflow-hidden">
        {/* ===================================================================== */}
        {/* LEFT COLUMN (~60%): PRODUCT CATALOG & SPECIALIZED MODE WORKSPACE      */}
        {/* ===================================================================== */}
        <div className="flex min-h-0 flex-col gap-3 lg:overflow-hidden">
          {/* SPECIALIZED MODE TOOLBAR: REPAIR / RESERVATION / RETURN */}
          {mode === "repair" && (
            <div className="flex shrink-0 flex-wrap items-center gap-2 rounded-2xl border border-indigo-200 bg-indigo-50/90 p-3 shadow-sm dark:border-indigo-500/40 dark:bg-indigo-950/60">
              <div className="flex min-w-[220px] flex-1 items-center gap-2">
                <Wrench size={16} aria-hidden="true" className="shrink-0 text-indigo-600 dark:text-indigo-400" />
                <input
                  ref={repairTicketRef}
                  className="w-full rounded-xl border border-indigo-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none placeholder:text-token-text-muted focus:border-indigo-500 dark:border-indigo-500/40 dark:bg-slate-950/80 dark:text-white"
                  placeholder="Link Repair Ticket No. (e.g. R-1001)"
                  value={repairTicketNo}
                  onChange={(e) => setRepairTicketNo(e.target.value)}
                />
              </div>
              <button
                type="button"
                onClick={addLaborCharge}
                className="whitespace-nowrap rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-black uppercase tracking-wider text-white shadow-sm transition hover:bg-indigo-500"
              >
                + Add Labor
              </button>
              <button
                type="button"
                onClick={loadRepairTicketToCart}
                className="whitespace-nowrap rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-black uppercase tracking-wider text-slate-800 shadow-sm transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                Pull Ticket
              </button>
            </div>
          )}

          {mode === "reservation" && (
            <div className="flex shrink-0 flex-wrap items-center gap-2 rounded-2xl border border-cyan-200 bg-cyan-50/90 p-3 shadow-sm dark:border-cyan-500/40 dark:bg-cyan-950/60">
              <div className="flex min-w-[220px] flex-1 items-center gap-2">
                <Clock size={16} aria-hidden="true" className="shrink-0 text-cyan-600 dark:text-cyan-400" />
                <input
                  ref={reservationRef}
                  className="w-full rounded-xl border border-cyan-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none placeholder:text-token-text-muted focus:border-cyan-500 dark:border-cyan-500/40 dark:bg-slate-950/80 dark:text-white"
                  placeholder="Reservation No. (e.g. RSV-2026-000001)"
                  value={reservationNo}
                  onChange={(e) => setReservationNo(e.target.value)}
                />
              </div>
              <button
                type="button"
                onClick={loadReservationToCart}
                className="whitespace-nowrap rounded-xl bg-cyan-600 px-4 py-2 text-xs font-black uppercase tracking-wider text-white shadow-sm transition hover:bg-cyan-500"
              >
                Load Reservation
              </button>
              <a
                href="/reservations"
                className="whitespace-nowrap rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-black uppercase tracking-wider text-slate-800 shadow-sm transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                Module
              </a>
            </div>
          )}

              {/* SEARCH, BARCODE & CATEGORY BAR */}
              <div className="shrink-0 space-y-2.5 rounded-2xl border border-slate-200 bg-white p-3 shadow-sm dark:border-white/10 dark:bg-slate-900">
                <div className="flex flex-wrap items-end gap-2.5">
                  <label className="min-w-[200px] flex-[1.2] text-xs font-semibold text-slate-700 dark:text-slate-300">
                    <span className="flex min-h-5 items-center justify-between">
                      <span>Barcode / SKU</span>
                      <kbd className="rounded border border-slate-200 bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold leading-none text-slate-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400">
                        F2
                      </kbd>
                    </span>
                    <span className="relative mt-1 block">
                      <Barcode size={16} aria-hidden="true" className="absolute left-3 top-1/2 -translate-y-1/2 text-indigo-500" />
                      <input
                        ref={barcodeRef}
                        autoFocus={mode === "sale"}
                        className="h-10 w-full rounded-xl border border-indigo-400/80 bg-slate-50 pl-9 pr-3 text-sm text-slate-900 outline-none transition placeholder:text-token-text-muted focus:border-indigo-600 focus:bg-white focus:ring-2 focus:ring-indigo-500/20 dark:border-indigo-500/60 dark:bg-slate-950/80 dark:text-white dark:focus:bg-slate-950"
                        placeholder="Scan barcode or enter code..."
                        value={scanCode}
                        onChange={(e) => setScanCode(e.target.value)}
                        onKeyDown={tryAddByCode}
                      />
                    </span>
                    {barcodeNotice}
                  </label>

                  <label className="min-w-[200px] flex-1 text-xs font-semibold text-slate-700 dark:text-slate-300">
                    <span className="flex min-h-5 items-center justify-between">
                      <span>Product search</span>
                      <span className="text-[10px] font-medium text-slate-500 dark:text-slate-400">Name · SKU · Brand</span>
                    </span>
                    <span className="relative mt-1 block">
                      <Search size={16} aria-hidden="true" className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500 dark:text-slate-400" />
                      <input
                        ref={productSearchRef}
                        className="h-10 w-full rounded-xl border border-slate-300 bg-slate-50 pl-9 pr-8 text-sm text-slate-900 outline-none transition placeholder:text-token-text-muted focus:border-indigo-500 focus:bg-white focus:ring-2 focus:ring-indigo-500/15 dark:border-slate-700 dark:bg-slate-950/80 dark:text-white dark:focus:bg-slate-950"
                        placeholder="Search products..."
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                      />
                      {searchQuery && (
                        <button
                          type="button"
                          onClick={() => setSearchQuery("")}
                          aria-label="Clear product search"
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-slate-500 dark:text-slate-400 hover:bg-slate-200 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                        >
                          <X size={14} />
                        </button>
                      )}
                    </span>
                  </label>

                  {/* Grid / List View Switcher */}
                  <div
                    role="group"
                    aria-label="Catalog layout"
                    className="inline-flex h-10 items-center rounded-xl border border-slate-200 bg-slate-100 p-1 dark:border-slate-700 dark:bg-slate-950"
                  >
                    <button
                      type="button"
                      onClick={() => toggleCatalogView("grid")}
                      aria-pressed={catalogView === "grid"}
                      title="Grid view"
                      aria-label="Grid view"
                      className={`inline-flex h-8 w-8 items-center justify-center rounded-lg transition ${
                        catalogView === "grid"
                          ? "bg-white text-indigo-600 shadow-sm dark:bg-slate-800 dark:text-indigo-300"
                          : "text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white"
                      }`}
                    >
                      <LayoutGrid size={15} />
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleCatalogView("list")}
                      aria-pressed={catalogView === "list"}
                      title="List view"
                      aria-label="List view"
                      className={`inline-flex h-8 w-8 items-center justify-center rounded-lg transition ${
                        catalogView === "list"
                          ? "bg-white text-indigo-600 shadow-sm dark:bg-slate-800 dark:text-indigo-300"
                          : "text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white"
                      }`}
                    >
                      <List size={15} />
                    </button>
                  </div>
                </div>

                {/* Horizontal Category Pills */}
                {categoryOptions.length > 1 && (
                  <div className="flex flex-wrap gap-1.5" role="group" aria-label="Product categories">
                    {categoryOptions.map((cat) => (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setActiveCategory(cat)}
                        aria-pressed={activeCategory === cat}
                        className={`whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-bold tracking-wide transition-all ${
                          activeCategory === cat
                            ? "bg-indigo-600 text-white shadow-sm shadow-indigo-600/25"
                            : "border border-slate-200 bg-slate-50 text-slate-700 hover:border-slate-300 hover:bg-slate-100 dark:border-slate-700/70 dark:bg-slate-800/70 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white"
                        }`}
                      >
                        {cat}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* PRODUCT CATALOG CANVAS */}
              <div className="custom-scrollbar min-h-32 flex-1 overflow-y-auto rounded-2xl border border-slate-200 bg-slate-100/80 p-3 dark:border-white/10 dark:bg-slate-950/60">
                {catalogError ? (
                  <p role="alert" className="p-3 text-sm text-rose-700 dark:text-rose-300">
                    Products could not be loaded.
                  </p>
                ) : catalogLoading ? (
                  <p role="status" className="p-3 text-sm text-slate-600 dark:text-slate-300">
                    Loading products...
                  </p>
                ) : !filteredInventory.length ? (
                  <div className="flex min-h-full flex-col items-center justify-center gap-2.5 px-4 py-10 text-center">
                    <div className="flex size-12 items-center justify-center rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
                      <ShoppingCart size={22} aria-hidden="true" className="text-slate-500 dark:text-slate-400" />
                    </div>
                    <div>
                      <p role="status" className="text-sm font-bold text-slate-800 dark:text-slate-200">
                        {hasCatalogFilter ? "No matching products" : "No products in this branch yet"}
                      </p>
                      <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                        {hasCatalogFilter
                          ? "Try clearing your search or switching categories."
                          : "Add inventory items to start ringing up sales faster."}
                      </p>
                    </div>
                    {hasCatalogFilter ? (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => {
                          setSearchQuery("");
                          setActiveCategory("All");
                        }}
                      >
                        Clear product filters
                      </button>
                    ) : onAddCatalogProduct ? (
                      <button type="button" className="btn btn-primary btn-sm" onClick={onAddCatalogProduct}>
                        <Plus size={14} aria-hidden="true" /> Add product
                      </button>
                    ) : (
                      <p className="text-xs text-slate-500 dark:text-slate-400">Ask a manager to add products.</p>
                    )}
                  </div>
                ) : catalogView === "list" ? (
                  <div className="space-y-1.5">
                    {filteredInventory.map((prod) => {
                      const inCartCount = cart.find((c) => c.item_id === prod.id)?.quantity || 0;
                      const stockVal = prod.quantity ?? prod.stock_qty ?? prod.stock;
                      const hasStockNum = showStock && stockVal !== undefined && stockVal !== null && Number.isFinite(Number(stockVal));
                      const stockNum = Number(stockVal);
                      return (
                        <div key={prod.id} className="relative flex gap-1">
                        <button
                          type="button"
                          onClick={() => addItem(prod)}
                          className="group flex w-full items-center justify-between gap-3 rounded-xl border border-slate-200/90 bg-white px-3 py-2.5 text-left shadow-sm transition hover:border-indigo-400 hover:bg-indigo-50/40 active:scale-[0.99] dark:border-slate-800 dark:bg-slate-900 dark:hover:border-indigo-500/70 dark:hover:bg-indigo-950/30"
                        >
                          <div className="flex min-w-0 items-center gap-3">
                            <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-slate-100 dark:bg-slate-800">
                              <ProductImage
                                imageUrl={showImages ? prod.image_url : ""}
                                className="size-full rounded-lg object-contain"
                                fallback={<Tag size={15} aria-hidden="true" className="text-slate-500 dark:text-slate-400 group-hover:text-indigo-600 dark:group-hover:text-indigo-300" />}
                              />
                            </div>
                            <div className="min-w-0">
                              <div className="truncate text-sm font-bold text-slate-900 dark:text-white">{prod.name}</div>
                              <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                                {prod.sku && <span className="font-mono">{prod.sku}</span>}
                                {hasStockNum && (
                                  <span
                                    className={`font-semibold ${
                                      stockNum <= 0
                                        ? "text-rose-600 dark:text-rose-400"
                                        : stockNum <= 3
                                        ? "text-amber-600 dark:text-amber-400"
                                        : "text-emerald-600 dark:text-emerald-400"
                                    }`}
                                  >
                                    {stockNum <= 0 ? "Out of stock" : `${stockNum} in stock`}
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>
                          <div className="flex shrink-0 items-center gap-2.5">
                            {inCartCount > 0 && (
                              <span className="rounded-full bg-emerald-500 px-2 py-0.5 text-[10px] font-black text-white dark:text-slate-950">
                                {inCartCount} in cart
                              </span>
                            )}
                            <span className="text-sm font-black tabular-nums text-indigo-600 dark:text-indigo-400">
                              LKR {Number(prod.sale_price || 0).toLocaleString()}
                            </span>
                          </div>
                        </button>
                          <button
                            type="button"
                            aria-label={`View details for ${prod.name}`}
                            title="View details"
                            onClick={() => openProductDetail(prod)}
                            className="shrink-0 self-stretch px-2 rounded-lg border border-token-border-subtle bg-surface-ground text-xs font-semibold hover:bg-indigo-100 dark:hover:bg-indigo-950"
                          >
                            Details
                          </button>
                        </div>
                      );
                    })}
                    {catalogActions}
                  </div>
                ) : (
                  <div className="grid grid-cols-[repeat(auto-fill,minmax(128px,1fr))] gap-2.5">
                    {filteredInventory.map((prod) => {
                      const inCartCount = cart.find((c) => c.item_id === prod.id)?.quantity || 0;
                      const stockVal = prod.quantity ?? prod.stock_qty ?? prod.stock;
                      const hasStockNum = showStock && stockVal !== undefined && stockVal !== null && Number.isFinite(Number(stockVal));
                      const stockNum = Number(stockVal);
                      return (
                        <div key={prod.id} className="relative flex gap-1">
                        <button
                          type="button"
                          onClick={() => addItem(prod)}
                          className="group relative flex h-full w-full min-h-[112px] flex-col justify-between rounded-xl border border-slate-200/90 bg-white p-2.5 text-left shadow-sm transition-all hover:border-indigo-400 hover:bg-indigo-50/40 hover:shadow active:scale-95 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-indigo-400 dark:hover:bg-indigo-950/50"
                        >
                          {inCartCount > 0 && (
                            <span className="absolute right-10 top-2 rounded-full bg-emerald-500 px-1.5 py-0.5 text-[10px] font-black text-white shadow dark:text-slate-950">
                              {inCartCount}
                            </span>
                          )}

                          <div className="flex items-start justify-between gap-1">
                            <div className="flex size-11 shrink-0 items-center justify-center rounded-lg bg-slate-100 group-hover:bg-indigo-100 dark:bg-slate-800 dark:group-hover:bg-indigo-600/30">
                              <ProductImage
                                imageUrl={showImages ? prod.image_url : ""}
                                className="size-full rounded-lg object-contain"
                                fallback={<Tag size={16} aria-hidden="true" className="text-slate-500 dark:text-slate-400 group-hover:text-indigo-600 dark:group-hover:text-indigo-300" />}
                              />
                            </div>
                          </div>

                          <div className="mt-2 w-full">
                            <div className="line-clamp-2 text-xs font-bold leading-snug text-slate-800 group-hover:text-slate-950 dark:text-slate-200 dark:group-hover:text-white">
                              {prod.name}
                            </div>
                            <div className="mt-1 flex items-center justify-between gap-1">
                              <span className="text-xs font-black tabular-nums text-indigo-600 dark:text-indigo-400">
                                LKR {Number(prod.sale_price || 0).toLocaleString()}
                              </span>
                              {hasStockNum && (
                                <span
                                  className={`text-[10px] font-bold tabular-nums ${
                                    stockNum <= 0
                                      ? "text-rose-600 dark:text-rose-400"
                                      : stockNum <= 3
                                      ? "text-amber-600 dark:text-amber-400"
                                      : "text-slate-500 dark:text-slate-400"
                                  }`}
                                >
                                  {stockNum <= 0 ? "Out" : `${stockNum}`}
                                </span>
                              )}
                            </div>
                          </div>
                        </button>
                          <button
                            type="button"
                            aria-label={`View details for ${prod.name}`}
                            title="View details"
                            onClick={() => openProductDetail(prod)}
                            className="absolute right-1 top-1 grid size-8 place-items-center rounded-lg border border-token-border-subtle bg-surface-ground text-xs font-semibold hover:bg-indigo-100 dark:hover:bg-indigo-950"
                          >
                            <Info size={16} aria-hidden="true" />
                          </button>
                        </div>
                      );
                    })}
                    {catalogActions}
                  </div>
                )}
              </div>
        </div>

        {/* ===================================================================== */}
        {/* RIGHT COLUMN (~40%): ORDER TICKET + INTEGRATED CHECKOUT DOCK          */}
        {/* ===================================================================== */}
        <div className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-white/10 dark:bg-slate-900">
          {/* Ticket Header */}
          <div className="flex shrink-0 items-center justify-between border-b border-slate-200 bg-slate-50/90 px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-950/60">
            <div>
              <div className="flex items-center gap-2">
                <span className={`size-2.5 rounded-full ${modeDotClass}`} aria-hidden="true" />
                <h2 className="text-sm font-black uppercase tracking-wider text-slate-900 dark:text-white">
                  {orderTitle}
                </h2>
              </div>
              <p className="mt-0.5 text-[11px] font-medium tabular-nums text-slate-500 dark:text-slate-400">
                {cart.length} {cart.length === 1 ? "line item" : "line items"} · {totalUnits} {totalUnits === 1 ? "unit" : "units"}
                {cartFeedback && <span role="status" className="ml-2 font-semibold text-emerald-700 dark:text-emerald-300">{cartFeedback.text}</span>}
              </p>
            </div>
            {cart.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setEditor(null);
                  clearCart();
                }}
                className="flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs font-bold text-rose-700 shadow-sm transition hover:bg-rose-100 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300 dark:hover:bg-rose-500/20"
                title="Clear current cart"
              >
                <Trash2 size={13} aria-hidden="true" /> Clear
              </button>
            )}
          </div>

          {/* Customer Quick Select Bar */}
          <div className="flex shrink-0 items-stretch gap-2 border-b border-slate-200 bg-slate-50/50 px-3.5 py-2 dark:border-slate-800/80 dark:bg-slate-950/40">
            <span className="shrink-0 self-center text-[10px] font-extrabold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Customer
            </span>
            <div className="min-w-0 flex-1">
              {customerPickerTrigger}
            </div>
            <button
              type="button"
              onClick={() => setShowNewCustomerModal(true)}
              className="inline-flex shrink-0 items-center justify-center gap-1 rounded-[10px] bg-indigo-600 px-3 text-xs font-bold text-white shadow-sm transition hover:bg-indigo-500"
            >
              <UserPlus size={13} aria-hidden="true" /> New
            </button>
          </div>

          {/* Scrollable Cart Line Items */}
          <div className="custom-scrollbar min-h-0 flex-1 overflow-y-auto bg-slate-50/40 dark:bg-transparent">
            {cart.length === 0 ? (
              <div className="flex h-full min-h-[160px] flex-col items-center justify-center px-6 py-8 text-center">
                <div className="mb-2.5 flex size-12 items-center justify-center rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-700 dark:bg-slate-800">
                  {mode === "repair" ? (
                    <Wrench size={24} className="text-indigo-500 dark:text-indigo-400" />
                  ) : mode === "reservation" ? (
                    <Clock size={24} className="text-cyan-500 dark:text-cyan-400" />
                  ) : (
                    <ShoppingCart size={24} className="text-slate-500 dark:text-slate-400" />
                  )}
                </div>
                <p className="text-sm font-bold text-slate-700 dark:text-slate-200">
                  {mode === "repair"
                    ? "Pull a Repair Ticket or Add Parts"
                    : mode === "reservation"
                    ? "Load a Reservation to Cart"
                    : "Order is Empty"}
                </p>
                <p className="mt-1 max-w-[240px] text-xs text-slate-500 dark:text-slate-400">
                  {mode === "repair"
                    ? "Scan parts or pull a ticket from the left."
                    : mode === "reservation"
                    ? "Enter a reservation number on the left."
                    : "Scan a barcode or tap a product on the left."}
                </p>
              </div>
            ) : (
              <table className="pos-cart-table w-full border-collapse text-left">
                <thead className="sticky top-0 z-10 border-b border-slate-200 bg-white/95 text-[10px] font-black uppercase tracking-wider text-slate-500 backdrop-blur dark:border-slate-800 dark:bg-slate-950/95 dark:text-slate-400">
                  <tr>
                    <th scope="col" className="px-3 py-2.5">Item</th>
                    <th scope="col" className="w-24 px-2 py-2.5 text-center">Qty</th>
                    <th scope="col" className="pos-cart-discount-column px-2 text-center">Discount</th>
                    <th scope="col" className="w-24 px-3 py-2.5 text-right">Total</th>
                    <th scope="col" className="w-8 px-2 py-2.5"><span className="sr-only">Remove</span></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/80 dark:divide-slate-800/70">
                  {cart.map((item, idx) => {
                    const isSelected = selectedCartIndex === idx;
                    const lineTotal = (item.price - (item.unitDiscount || 0)) * item.quantity;
                    return (
                      <tr
                        key={`${item.item_id}-${idx}`}
                        onClick={() => setSelectedCartIndex(idx)}
                        className={`cursor-pointer select-none transition ${
                          cartFeedback?.id === item.item_id
                            ? "border-l-4 border-emerald-600 bg-emerald-50 dark:border-emerald-400 dark:bg-emerald-950/60"
                            : isSelected
                            ? "border-l-4 border-indigo-600 bg-indigo-50/90 dark:border-indigo-400 dark:bg-indigo-600/20"
                            : "hover:bg-slate-100/70 dark:hover:bg-slate-800/40"
                        }`}
                      >
                        <td className="px-3 py-2.5">
                          <button
                            type="button"
                            className="line-clamp-1 text-left text-sm font-bold leading-snug text-slate-900 hover:text-indigo-600 dark:text-white dark:hover:text-indigo-300"
                            aria-label={`Edit quantity for ${item.name}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              openEditor("quantity", item.quantity, item.item_id);
                            }}
                          >
                            {item.name}
                          </button>
                          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                            {item.is_labor ? (
                              <span className="rounded border border-indigo-300 bg-indigo-100 px-1.5 py-0.5 text-[9px] font-black uppercase text-indigo-800 dark:border-indigo-500/30 dark:bg-indigo-500/20 dark:text-indigo-300">
                                Labor
                              </span>
                            ) : (
                              (item.sku && <span className="font-mono">{item.sku}</span>)
                            )}
                            {(item.sku || item.is_labor) && <span>·</span>}
                            <span className="tabular-nums">LKR {Number(item.price || 0).toLocaleString()}</span>
                          </div>
                          <div className="pos-cart-discount-inline mt-1">{discountAction(item, idx)}</div>
                        </td>
                        <td className="px-2 py-2 text-center" onClick={(e) => e.stopPropagation()}>
                          <div className="inline-flex items-center overflow-hidden rounded-lg border border-slate-300 bg-white shadow-inner dark:border-slate-700 dark:bg-slate-800">
                            <button
                              type="button"
                              aria-label={`Decrease quantity of ${item.name}`}
                              onClick={() => stepQty(item.item_id, -1)}
                              className="px-2 py-1.5 text-slate-600 transition hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-700 dark:hover:text-white"
                            >
                              <Minus size={12} />
                            </button>
                            <button
                              type="button"
                              onClick={() => openEditor("quantity", item.quantity, item.item_id)}
                              className="min-w-[26px] px-1.5 text-center text-xs font-black tabular-nums text-slate-900 dark:text-white"
                            >
                              {item.quantity}
                            </button>
                            <button
                              type="button"
                              aria-label={`Increase quantity of ${item.name}`}
                              onClick={() => stepQty(item.item_id, 1)}
                              className="px-2 py-1.5 text-slate-600 transition hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-700 dark:hover:text-white"
                            >
                              <Plus size={12} />
                            </button>
                          </div>
                        </td>
                        <td className="pos-cart-discount-column px-2 text-center">{discountAction(item, idx)}</td>
                        <td className="px-3 py-2.5 text-right text-sm font-black tabular-nums text-indigo-700 dark:text-indigo-300">
                          {lineTotal.toLocaleString(undefined, { maximumFractionDigits: 2 })}
                        </td>
                        <td className="px-2 py-2.5 text-right">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              removeItem(item.item_id);
                            }}
                            className="inline-grid size-9 place-items-center rounded-lg text-slate-400 transition hover:bg-rose-50 hover:text-rose-600 dark:text-slate-500 dark:hover:bg-rose-500/10 dark:hover:text-rose-400"
                            title="Remove item"
                            aria-label={`Remove ${item.name}`}
                          >
                            <X size={14} />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>

          {/* INTEGRATED CHECKOUT DOCK (Pinned to bottom of Ticket Column) */}
          {mode !== "return" && (
            <footer
              className="pos-ticket-checkout-bar shrink-0 space-y-2.5 border-t border-slate-200 bg-slate-50/90 p-3.5 dark:border-slate-800 dark:bg-slate-950/90"
              aria-label="Checkout"
            >
              {/* Totals Breakdown */}
              <dl className="space-y-1 text-xs">
                {cart.length > 0 && (
                  <div className="flex items-center justify-between text-slate-600 dark:text-slate-400">
                    <dt>Subtotal after item discounts</dt>
                    <dd className="font-semibold tabular-nums">{money.format(subtotal)}</dd>
                  </div>
                )}
                {itemDiscountTotal > 0 && <div className="flex justify-between text-xs"><dt>Item discounts</dt><dd>−{money.format(itemDiscountTotal)}</dd></div>}
                {(cart.length > 0 || discountAmount > 0) && (
                  <div className="flex items-center justify-between text-slate-600 dark:text-slate-400">
                    <dt className="flex items-center gap-1.5">
                      <span>Order discount</span>
                      {cart.length > 0 && (
                        <button
                          type="button"
                          onClick={() => openEditor("discount", discountValue)}
                          className="rounded border border-slate-300 bg-white px-1.5 py-0.5 text-[10px] font-bold text-indigo-600 hover:border-indigo-400 dark:border-slate-700 dark:bg-slate-900 dark:text-indigo-300"
                        >
                          {discountAmount > 0 ? "Edit" : "+ Add"}
                        </button>
                      )}
                    </dt>
                    <dd className="font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                      {discountAmount > 0 ? `-${money.format(discountAmount)}` : money.format(0)}
                    </dd>
                  </div>
                )}
                {taxAmount > 0 && (
                  <div className="flex items-center justify-between text-slate-600 dark:text-slate-400">
                    <dt>{taxLabel}</dt>
                    <dd className="font-semibold tabular-nums">{money.format(taxAmount)}</dd>
                  </div>
                )}
                {creditsApplied && (
                  <div className="flex items-center justify-between text-slate-600 dark:text-slate-400">
                    <dt>Gross total</dt>
                    <dd className="font-semibold tabular-nums">{money.format(grandTotal)}</dd>
                  </div>
                )}
                {appliedAdvanceTotal > 0 && (
                  <div className="flex items-center justify-between text-emerald-700 dark:text-emerald-400">
                    <dt>Advance applied</dt>
                    <dd className="font-semibold tabular-nums">-{money.format(appliedAdvanceTotal)}</dd>
                  </div>
                )}
                {appliedStoreCreditTotal > 0 && (
                  <div className="flex items-center justify-between text-emerald-700 dark:text-emerald-400">
                    <dt>Store credit</dt>
                    <dd className="font-semibold tabular-nums">-{money.format(appliedStoreCreditTotal)}</dd>
                  </div>
                )}
                <div className="flex items-baseline justify-between border-t border-slate-200 pt-2 dark:border-slate-800">
                  <dt className="text-xs font-black uppercase tracking-wider text-slate-700 dark:text-slate-200">
                    Total due
                  </dt>
                  <dd className="text-xl font-black tabular-nums text-slate-950 dark:text-white">
                    {money.format(dueAfterCredits)}
                  </dd>
                </div>
              </dl>

              {/* Payment Method Segmented Pills + Cash/Card Quick Entry */}
              {cart.length > 0 && (
                <div className="space-y-2">
                  <div
                    role="group"
                    aria-label="Payment method"
                    className="grid grid-cols-4 gap-1 rounded-xl border border-slate-200 bg-white p-1 dark:border-slate-800 dark:bg-slate-900"
                  >
                    {allPaymentMethods.map((method) => {
                      const Icon = PAYMENT_METHOD_ICONS[method] || Wallet;
                      const active = paymentMethod === method;
                      return (
                        <button
                          key={method}
                          type="button"
                          aria-pressed={active}
                          onClick={() => {
                            setEditor(null);
                            setPaymentMethod(method);
                          }}
                          className={`flex flex-col items-center justify-center gap-0.5 rounded-lg px-1.5 py-1.5 text-[11px] font-bold transition ${
                            active
                              ? "bg-indigo-600 text-white shadow-sm"
                              : "text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
                          }`}
                        >
                          <Icon size={14} aria-hidden="true" />
                          <span className="truncate max-w-full">{method === "Bank Transfer" ? "Transfer" : method}</span>
                        </button>
                      );
                    })}
                  </div>

                  {["Cash", "Mixed"].includes(paymentMethod) && (
                    <div className={paymentMethod === "Mixed" ? "grid grid-cols-3 gap-1.5" : "flex flex-wrap items-center gap-2"}>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm flex-1 justify-between gap-1 px-2.5 tabular-nums"
                        onClick={() => openEditor("cash", cashReceived)}
                      >
                        <span className="truncate">{paymentMethod === "Mixed" ? "Cash" : "Cash received"}</span>
                        <span className="font-black">
                          {Number(cashReceived) > 0 ? money.format(Number(cashReceived)) : "Enter"}
                        </span>
                      </button>
                      {paymentMethod === "Mixed" && (
                        <>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm justify-between gap-1 px-2.5 tabular-nums"
                            onClick={() => openEditor("card", cardAmount)}
                          >
                            <span className="truncate">Card</span>
                            <span className="font-black">
                              {Number(cardAmount) > 0 ? money.format(Number(cardAmount)) : "Enter"}
                            </span>
                          </button>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm justify-between gap-1 px-2.5 tabular-nums"
                            onClick={() => openEditor("bank_transfer", bankTransferAmount)}
                          >
                            <span className="truncate">Transfer</span>
                            <span className="font-black">
                              {Number(bankTransferAmount) > 0 ? money.format(Number(bankTransferAmount)) : "Enter"}
                            </span>
                          </button>
                        </>
                      )}
                    </div>
                  )}

                  {(paymentMethod === "Mixed" || (paymentMethod === "Mixed" ? mixedChange : change) > 0) && (
                    <div className="flex items-center justify-between rounded-lg bg-slate-100 px-2.5 py-1.5 text-xs dark:bg-slate-900">
                      {paymentMethod === "Mixed" && (
                        <span className="text-slate-600 dark:text-slate-400">
                          Remaining: <strong className="tabular-nums text-slate-900 dark:text-white">{money.format(netRemaining)}</strong>
                        </span>
                      )}
                      {(paymentMethod === "Mixed" ? mixedChange : change) > 0 && (
                        <span className="ml-auto text-emerald-700 dark:text-emerald-400">
                          Change: <strong className="tabular-nums">{money.format(paymentMethod === "Mixed" ? mixedChange : change)}</strong>
                        </span>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Primary Checkout CTA */}
              {paymentFields}
              {paymentNotice}
              <button
                type="button"
                onClick={handlePay}
                disabled={checkoutDisabled}
                className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-black uppercase tracking-wider text-white shadow-sm transition hover:bg-indigo-500 active:scale-[0.99] disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-400 disabled:shadow-none dark:disabled:bg-slate-800 dark:disabled:text-slate-500"
              >
                <Check size={17} aria-hidden="true" />
                {checkoutSubmitting
                  ? "Recording sale..."
                  : paymentAction || (dueAfterCredits > 0
                  ? `Pay ${money.format(dueAfterCredits)}`
                  : "Complete Sale")}
              </button>

              {checkoutHint && (
                <p className="text-center text-xs text-slate-600 dark:text-slate-300">{checkoutHint}</p>
              )}
              {cart.length > 0 && discountError && (
                <p role="alert" className="text-center text-xs font-semibold text-rose-700 dark:text-rose-300">
                  {discountError}
                </p>
              )}
            </footer>
          )}
        </div>
      </div>

      {/* TOUCH KEYPAD MODAL */}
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
