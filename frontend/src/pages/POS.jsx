import { DropdownPanel } from "../components/Dropdown";
import { useEffect, useMemo, useRef, useState, useCallback } from "react";
import api from "../lib/api";
import { runWithApproval } from "../lib/approvalFlow";
import { openPrintCenter } from "../lib/printCenter";
import { buildOfflineReceiptHtml, printHtmlDocument } from "../lib/printBridge";
import { useFetch } from "../hooks/useFetch";
import { useStoreProfile } from "../hooks/useStoreProfile";
import { Input, Select, SearchableSelect, ProductSelect } from "../components/UI";
import { Barcode, ShoppingBasket, Search, Printer, Trash2, Plus, Minus, User, Wrench, Clock, CornerUpLeft, X, RefreshCw, Save, FolderOpen, Mail, MessageCircle, MessageSquare, Share2, CreditCard, Banknote, Wallet, Percent, Info, ImageOff, AlertCircle, Check, Eye, Tag, ShoppingCart, Boxes, PackageOpen, Landmark, Layers, ShoppingBag } from "lucide-react";
import { useFeedback } from "../components/FeedbackProvider";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import AppModal from "../components/layout/AppModal";
import { ShiftModal } from "../components/ShiftModal";
import VariantMatrixModal from "../components/pos/VariantMatrixModal";
import CustomerPicker from "../components/pos/CustomerPicker";
import ReturnExchangePanel from "../components/pos/ReturnExchangePanel";
import TouchPOSTerminal from "../components/pos/TouchPOSTerminal";
import ProductImage from "../components/pos/ProductImage";
import { useCapabilities } from "../context/CapabilityContext";
import { syncQueue, offlineStorage, generateOfflineInvoiceNo, checkoutScope, checkoutTerminal, makeCheckoutReference, trackCheckout, getWorkstationSales } from "../lib/syncQueue";
import { useNetworkStatus } from "../hooks/useNetworkStatus";
import { saleTax, useShopRules } from "../hooks/useShopRules";
import { readPosStorage, writePosStorage, readProductCache, writeProductCache, canUseProductCache } from "../lib/posStorage.js";
import { hasPermission } from "../lib/rbac";

const CARD_BRAND_MARKS = {
  Visa: <span className="text-[11px] font-black italic leading-none tracking-tight text-[#1434CB]">VISA</span>,
  Mastercard: (
    <span className="relative block h-3.5 w-6">
      <span className="absolute inset-y-0 left-0 w-3.5 rounded-full bg-[#EB001B]" />
      <span className="absolute inset-y-0 right-0 w-3.5 rounded-full bg-[#F79E1B] mix-blend-multiply" />
    </span>
  ),
  "American Express": (
    <span className="rounded-sm bg-[#006FCF] px-0.5 text-center text-[5px] font-black leading-[6px] text-white">
      AMERICAN<br />EXPRESS
    </span>
  ),
  Other: <CreditCard className="h-4 w-4 text-slate-600" />,
};

const CARD_BRAND_OPTIONS = Object.entries(CARD_BRAND_MARKS).map(([brand, mark]) => ({
  value: brand,
  label: (
    <span className="inline-flex items-center gap-2 align-middle">
      <span aria-hidden="true" className="inline-flex h-5 w-8 shrink-0 items-center justify-center rounded bg-white ring-1 ring-slate-300">
        {mark}
      </span>
      {brand}
    </span>
  ),
}));

function detectCardBrand(prefix) {
  if (!/^[0-9]{4}$/.test(prefix)) return "";
  if (prefix.startsWith("4")) return "Visa";
  if (/^3[47]/.test(prefix)) return "American Express";
  if (/^5[1-5]/.test(prefix) || (Number(prefix) >= 2221 && Number(prefix) <= 2720)) {
    return "Mastercard";
  }
  return "Other";
}

function ButtonForCatalog({ label, onClick, disabled }) {
  return (
    <button type="button" disabled={disabled} onClick={onClick}
      className="col-span-full rounded-lg border border-slate-500/30 px-3 py-2 text-xs font-semibold disabled:opacity-50">
      {label}
    </button>
  );
}

const COMPLETED_LABELS = {
  refund: { title: "Refund completed", text: "Refund saved and stock updated", amount: "Refunded" },
  store_credit: { title: "Store credit issued", text: "Store credit saved for the customer", amount: "Credit" },
  exchange: { title: "Exchange completed", text: "Return and new invoice saved together", amount: "New invoice total" },
};

export default function POS() {
  const scope = checkoutScope();
  const storageScope = scope && JSON.stringify([
    api.defaults.baseURL, scope.organization_id, scope.branch_id, scope.cashier_id,
  ]);
  return <Cashier key={storageScope} storageScope={storageScope} />;
}

function Cashier({ storageScope }) {
  const draftKey = storageScope && `estore:pos:draft:${storageScope}`;
  const productCacheKey = storageScope && `estore:pos:products:${storageScope}`;
  const [savedDraft] = useState(() => {
    const draft = readPosStorage(draftKey);
    return Array.isArray(draft?.cart) ? draft : {};
  });
  const checkoutReference = useRef(savedDraft.checkoutReference || null);
  const { toast, confirm, prompt } = useFeedback();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const barcodeRef = useRef(null);
  const productSearchRef = useRef(null);
  const [customerPickerOpen, setCustomerPickerOpen] = useState(false);
  const cashInputRef = useRef(null);
  const paymentRefInputRef = useRef(null);
  const repairTicketRef = useRef(null);
  const reservationRef = useRef(null);
  const suspendedCartStorageKey = `pos_suspended_carts:${localStorage.getItem("username") || "anonymous"}`;
  const longPressTimerRef = useRef(null);
  const longPressTriggeredRef = useRef(false);
  const [mode, setMode] = useState(savedDraft.mode ?? "sale"); // sale | repair | reservation
  // The POS catalogue below provides paged product cards, avoiding a second
  // general-inventory collection at cashier startup.
  const categoriesFetch = useFetch('/inventory/categories');
  const suppliersFetch = useFetch('/inventory/suppliers');
  const customersFetch = useFetch('/customers?limit=100');
  // The cashier summary and recent-sale panel only need today's sales. Build
  // this in local-store time rather than UTC so late-night sales are retained.
  const localToday = new Date();
  const localDateFrom = `${localToday.getFullYear()}-${String(localToday.getMonth() + 1).padStart(2, "0")}-${String(localToday.getDate()).padStart(2, "0")}`;
  const salesFetch = useFetch(`/pos/sales?page_size=50&date_from=${localDateFrom}`);
  const { hasCapability } = useCapabilities();
  // Browser online events do not catch a reachable Wi-Fi router with an
  // unreachable POS service. Confirm the active (normally local) backend so
  // checkout can choose the offline queue before a cashier waits for timeout.
  const { isOnline: backendReachable } = useNetworkStatus({ ping: true, pingInterval: 10_000 });
  const hasRepairs = hasCapability("repairs_management");
  const repairsFetch = useFetch(hasRepairs && mode === "repair" ? '/repairs?page_size=100' : null); // To link tickets
  const reservationsFetch = useFetch(mode === "reservation" ? '/product-reservations' : null);

  const [isTouchMode, setIsTouchMode] = useState(() => localStorage.getItem("pos_touch_mode") !== "false");
  const [touchPadTarget, setTouchPadTarget] = useState("cash"); // "cash" | "qty" | "discount"
  const { identity: shop } = useStoreProfile();
  const [touchPadBuffer, setTouchPadBuffer] = useState("");
  const [activeCategory, setActiveCategory] = useState("All");
  const [searchQuery, setSearchQuery] = useState("");
  const [scanCode, setScanCode] = useState("");
  const [selectedCartIndex, setSelectedCartIndex] = useState(0);
  const [matrixItem, setMatrixItem] = useState(null);
  const [isMatrixOpen, setIsMatrixOpen] = useState(false);
  
  const [itemDiscount, setItemDiscount] = useState(null);
  const [cart, setCart] = useState(savedDraft.cart ?? []);
  const [cartFeedback, setCartFeedback] = useState(null);
  const [barcodeFeedback, setBarcodeFeedback] = useState("");
  const [paymentError, setPaymentError] = useState("");
  const [queuedSales, setQueuedSales] = useState(0);
  const previousCart = useRef(cart);

  useEffect(() => {
    const before = previousCart.current;
    previousCart.current = cart;
    const prior = new Map(before.map((item) => [item.item_id, item.quantity]));
    const changed = cart.filter((item) => prior.get(item.item_id) !== item.quantity);
    if (changed.length === 1) {
      const item = changed[0];
      setCartFeedback({
        id: item.item_id,
        text: prior.has(item.item_id) ? `${item.name} · Qty ${item.quantity}` : `Added ${item.name}`,
      });
    } else if (!cart.length || changed.length > 1) {
      setCartFeedback(null);
    }
  }, [cart]);

  useEffect(() => {
    if (!cartFeedback) return;
    const timer = setTimeout(() => setCartFeedback(null), 1600);
    return () => clearTimeout(timer);
  }, [cartFeedback]);

  useEffect(() => {
    let active = true;
    const update = async () => {
      const sales = await getWorkstationSales();
      if (active) setQueuedSales(sales.length);
    };
    void update();
    window.addEventListener("estore-sync-updated", update);
    return () => {
      active = false;
      window.removeEventListener("estore-sync-updated", update);
    };
  }, []);

  const shopRules = useShopRules();
  const tillMethods = [["cash", "Cash"], ["card", "Card"], ["bank_transfer", "Bank Transfer"]]
    .filter(([key]) => shopRules.payment_methods[key]).map(([, name]) => name);
  if (shopRules.split_payments && tillMethods.length > 1) tillMethods.push("Mixed");
  const [chosenMethod, setPaymentMethod] = useState(savedDraft.paymentMethod ?? null);
  const paymentMethod = chosenMethod ?? shopRules.default_payment_method;
  const [customerOwes, setCustomerOwes] = useState(0);
  const [customerId, setCustomerId] = useState(savedDraft.customerId ?? "");
  
  const [discountMode, setDiscountMode] = useState(savedDraft.discountMode ?? "amount");
  const [discountValue, setDiscountValue] = useState(savedDraft.discountValue ?? 0);
  const [discountError, setDiscountError] = useState("");
  
  const [paid, setPaid] = useState(savedDraft.paid ?? true);
  const [autoPrint, setAutoPrint] = useState(() => localStorage.getItem("pos_auto_print") === "true");
  const [cashReceived, setCashReceived] = useState(savedDraft.cashReceived ?? "");
  const [cardAmount, setCardAmount] = useState(savedDraft.cardAmount ?? "");
  const [bankTransferAmount, setBankTransferAmount] = useState(savedDraft.bankTransferAmount ?? "");
  const [paymentReference, setPaymentReference] = useState(savedDraft.paymentReference ?? "");
  const [paymentDetails, setPaymentDetails] = useState({});
  const detectedCardBrand = detectCardBrand(paymentDetails.card_prefix || "");
  const cardBrand = paymentDetails.card_brand ?? detectedCardBrand;
  const hasCardTender = dueForMethod("Card", cardAmount);
  const hasTransferTender = dueForMethod("Bank Transfer", bankTransferAmount);
  const cardPaymentSettings = useFetch(hasCardTender ? "/pos/card-payment-settings" : null);
  const requireCardReference = Boolean(cardPaymentSettings.data?.require_reference);
  const receivingAccounts = useFetch(hasTransferTender ? "/pos/receiving-accounts" : null);
  const receivingAccount = (receivingAccounts.data || []).find((account) => account.id === paymentDetails.transfer_account_id);


  function dueForMethod(method, mixedAmount) {
    return paymentMethod === method || (paymentMethod === "Mixed" && Number(mixedAmount) > 0);
  }
  const [repairTicketNo, setRepairTicketNo] = useState(savedDraft.repairTicketNo ?? "");
  const [reservationNo, setReservationNo] = useState(savedDraft.reservationNo ?? "");
  const [suspendedCarts, setSuspendedCarts] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem(suspendedCartStorageKey) || "[]");
    } catch {
      return [];
    }
  });
  const [showSuspendPicker, setShowSuspendPicker] = useState(false);
  const [showNewCustomerModal, setShowNewCustomerModal] = useState(false);
  const [newCustomer, setNewCustomer] = useState({ name: "", phone: "", email: "", address: "" });
  const [quickCustomerError, setQuickCustomerError] = useState("");
  const [matchingCustomers, setMatchingCustomers] = useState([]);
  const [creatingCustomer, setCreatingCustomer] = useState(false);
  const creatingCustomerRef = useRef(false);
  const [showSaleCompleteModal, setShowSaleCompleteModal] = useState(false);
  const saleCompleteAutoCloseTimerRef = useRef(null);
  const [productDetail, setProductDetail] = useState(null);
  const [catalogCursor, setCatalogCursor] = useState(null);
  const [catalogHasMore, setCatalogHasMore] = useState(false);
  const [catalogError, setCatalogError] = useState(false);
  const [catalogRetry, setCatalogRetry] = useState(0);
  const [loadedCatalogKey, setLoadedCatalogKey] = useState("");
  const [catalogRows, setCatalogRows] = useState([]);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogRevision, setCatalogRevision] = useState(0);
  const [availableAdvances, setAvailableAdvances] = useState([]);
  const [selectedAdvanceMap, setSelectedAdvanceMap] = useState(savedDraft.selectedAdvanceMap ?? {});
  const [availableCredits, setAvailableCredits] = useState([]);
  const [selectedCreditMap, setSelectedCreditMap] = useState(savedDraft.selectedCreditMap ?? {});
  const [showRecentSales, setShowRecentSales] = useState(false);
  const [shiftModalOpen, setShiftModalOpen] = useState(false);
  const [currentShiftData, setCurrentShiftData] = useState(null);
  const shiftBranchId = checkoutScope()?.branch_id;
  const shiftTenant = useFetch(shiftModalOpen && !currentShiftData ? "/settings/tenant/context" : null);
  const activeShiftBranch = shiftTenant.data?.active_branch;
  const shiftBranchLabel = activeShiftBranch?.id === shiftBranchId
    ? activeShiftBranch?.name
    : shiftBranchId != null ? `Branch #${shiftBranchId}` : undefined;
  const [shiftStatus, setShiftStatus] = useState("loading");
  const [hardwareStatus, setHardwareStatus] = useState(null);
  const [lastBarcodeReadAt, setLastBarcodeReadAt] = useState(null);

  useEffect(() => {
    let active = true;
    window.istore?.terminal?.getHardwareStatus?.()
      .then((status) => active && setHardwareStatus(status))
      .catch(() => active && setHardwareStatus({ available: false, printers: [] }));
    return () => { active = false; };
  }, []);

  const fetchShiftStatus = useCallback(async () => {
    try {
      const res = await api.get("/shifts/current");
      setShiftStatus("ready");
      if (res.data?.has_active_shift) {
        setCurrentShiftData(res.data.shift);
      } else {
        setCurrentShiftData(null);
      }
    } catch {
      setCurrentShiftData(null);
      setShiftStatus("unavailable");
    }
  }, []);

  useEffect(() => {
    fetchShiftStatus();
  }, [fetchShiftStatus]);
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [quickAddLoading, setQuickAddLoading] = useState(false);
  const quickAddDescriptionRef = useRef(null);
  const quickAddSaving = useRef(false);
  const canSaveManualInventory = hasPermission("inventory.manage");
  const [quickAddForm, setQuickAddForm] = useState({
    name: "",
    sale_price: "",
    quantity: "1",
    sku: "",
    category: "Uncategorized",
    description: "",
    cost_price: "",
    tax_rate: "",
    discount: "",
  });
  const [returnInvoice, setReturnInvoice] = useState("");

  const roundMoney = (value) => Math.round((value + Number.EPSILON) * 100) / 100;
  const itemDiscountTotal = cart.reduce((sum, line) => sum + roundMoney(line.quantity * (line.unitDiscount || 0)), 0);
  const subtotal = roundMoney(cart.reduce((sum, line) => sum + roundMoney(line.quantity * (line.price - (line.unitDiscount || 0))), 0));
  
  const discountAmount = useMemo(() => {
    const val = Number(discountValue || 0);
    if (!subtotal) return 0;
    if (discountMode === "percent") return Math.max(0, Math.min(subtotal, (subtotal * val) / 100));
    return Math.max(0, Math.min(subtotal, val));
  }, [discountMode, discountValue, subtotal]);

  const taxAmount = saleTax(shopRules.tax, cart, subtotal, discountAmount);
  const grandTotal = useMemo(() => {
    const t = subtotal - discountAmount + Number(taxAmount || 0);
    return Math.max(0, t);
  }, [discountAmount, subtotal, taxAmount]);

  const linkedRepairForForm = useMemo(() => {
    if (mode !== "repair") return null;
    const code = String(repairTicketNo || "").trim().toLowerCase();
    if (!code) return null;
    return (repairsFetch.data || []).find((r) => String(r.ticket_no || "").toLowerCase() === code) || null;
  }, [mode, repairTicketNo, repairsFetch.data]);

  const linkedReservationForForm = useMemo(() => {
    if (mode !== "reservation") return null;
    const code = String(reservationNo || "").trim().toLowerCase();
    if (!code) return null;
    return (reservationsFetch.data || []).find((r) => String(r.reservation_number || "").toLowerCase() === code) || null;
  }, [mode, reservationNo, reservationsFetch.data]);

  const selectedAdvances = useMemo(() => (
    (availableAdvances || [])
      .map((row) => {
        const requested = Number(selectedAdvanceMap[row.id] || 0);
        const remaining = Number(row.remaining_amount || 0);
        const amount = Math.max(0, Math.min(requested, remaining));
        return {
          advance_payment_id: row.id,
          amount,
          remaining_amount: remaining,
          advance_number: row.advance_number,
        };
      })
      .filter((row) => row.amount > 0)
  ), [availableAdvances, selectedAdvanceMap]);

  const appliedAdvanceTotal = useMemo(
    () => selectedAdvances.reduce((sum, row) => sum + Number(row.amount || 0), 0),
    [selectedAdvances]
  );

  const selectedStoreCredits = useMemo(() => (
    (availableCredits || [])
      .map((row) => {
        const requested = Number(selectedCreditMap[row.id] || 0);
        const remaining = Number(row.remaining_amount || 0);
        const amount = Math.max(0, Math.min(requested, remaining));
        return {
          store_credit_id: row.id,
          amount,
          remaining_amount: remaining,
          credit_number: row.credit_number,
        };
      })
      .filter((row) => row.amount > 0)
  ), [availableCredits, selectedCreditMap]);

  const appliedStoreCreditTotal = useMemo(
    () => selectedStoreCredits.reduce((sum, row) => sum + Number(row.amount || 0), 0),
    [selectedStoreCredits]
  );

  const dueAfterAdvances = useMemo(
    () => Math.max(0, grandTotal - appliedAdvanceTotal),
    [grandTotal, appliedAdvanceTotal]
  );

  const dueAfterCredits = useMemo(
    () => Math.max(0, dueAfterAdvances - appliedStoreCreditTotal),
    [dueAfterAdvances, appliedStoreCreditTotal]
  );

  const change = useMemo(() => {
    if (!paid || paymentMethod !== "Cash") return 0;
    return Math.max(0, Number(cashReceived || 0) - dueAfterCredits);
  }, [cashReceived, dueAfterCredits, paid, paymentMethod]);

  const signedChange = useMemo(() => {
    // Positive = customer gave more than due (change to return)
    // Negative = customer gave less than due (balance remaining)
    return Number(cashReceived || 0) - dueAfterCredits;
  }, [cashReceived, dueAfterCredits]);

  const [lastSale, setLastSale] = useState(null);
  const pendingReference = lastSale?.checkout_reference;
  useEffect(() => {
    if (!showSaleCompleteModal || !pendingReference || !backendReachable) return;
    const controller = new AbortController();
    let checking = false;
    async function checkSale() {
      if (checking) return;
      checking = true;
      try {
        const { data } = await api.get(`/pos/checkout/status/${pendingReference}`, { signal: controller.signal });
        if (!controller.signal.aborted && data.sale) {
          setLastSale(data.sale);
          void salesFetch.refresh();
        }
      } catch {
        // Keep the receipt pending while the backend is unreachable.
      } finally {
        checking = false;
      }
    }
    void checkSale();
    const timer = window.setInterval(checkSale, 5000);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [showSaleCompleteModal, pendingReference, backendReachable]);
  const failedPrintStorageKey = `pos_failed_prints:${localStorage.getItem("username") || "anonymous"}`;
  const [failedPrints, setFailedPrints] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(failedPrintStorageKey) || "[]");
      return Array.isArray(saved) ? saved : [];
    } catch {
      return [];
    }
  });
  const [draftLabel, setDraftLabel] = useState(savedDraft.draftLabel ?? "");
  const [showDraftSaveModal, setShowDraftSaveModal] = useState(false);
  const [pendingSync, setPendingSync] = useState(false);
  const [usingCachedCatalog, setUsingCachedCatalog] = useState(false);

  // Keep the desktop shell informed about work that should not be discarded.
  // The main process uses this for its safe-exit dialog and to keep an active
  // till awake while a shift is open.
  useEffect(() => {
    const terminal = window.istore?.terminal;
    terminal?.setExitGuard({
      hasCart: cart.length > 0,
      pendingSync,
      activeShift: Boolean(currentShiftData),
    }).catch(() => {});
    return () => {
      terminal?.setExitGuard({ hasCart: false, pendingSync: false, activeShift: false }).catch(() => {});
    };
  }, [cart.length, pendingSync, currentShiftData]);

  useEffect(() => {
    localStorage.setItem(failedPrintStorageKey, JSON.stringify(failedPrints.slice(0, 10)));
  }, [failedPrints, failedPrintStorageKey]);

  useEffect(() => {
    if (saleCompleteAutoCloseTimerRef.current) {
      window.clearTimeout(saleCompleteAutoCloseTimerRef.current);
    }
  }, [showSaleCompleteModal]);
  
  const netRemaining = useMemo(() => {
    if (paymentMethod !== "Mixed") return dueAfterCredits;
    return Math.max(0, dueAfterCredits - Number(cashReceived || 0) - Number(cardAmount || 0) - Number(bankTransferAmount || 0));
  }, [paymentMethod, dueAfterCredits, cashReceived, cardAmount, bankTransferAmount]);
  const mixedTendered = Number(cashReceived || 0) + Number(cardAmount || 0) + Number(bankTransferAmount || 0);
  const mixedChange = Math.max(0, mixedTendered - dueAfterCredits);

  const catalogById = useMemo(() => new Map(catalogRows.map((item) => [item.id, item])), [catalogRows]);

  // Validation helpers
  const cartStockByItem = useMemo(() => {
    const quantities = new Map();
    for (const line of cart) {
      if (line.is_labor) continue;
      quantities.set(line.item_id, (quantities.get(line.item_id) || 0) + Number(line.quantity || 0));
    }
    return quantities;
  }, [cart]);

  const itemDiscountLimit = (line) => {
    const product = catalogById.get(line.item_id) || line.inventorySnapshot || {};
    const gross = line.quantity * line.price;
    const amount = Number(product.max_discount_amount || product.max_discount || 0);
    const percent = Number(product.max_discount_percent || 0);
    const minimum = Number(product.min_allowed_price || 0);
    const limit = amount > 0 ? amount : percent > 0 ? gross * percent / 100
      : minimum > 0 ? gross - minimum * line.quantity : gross * 0.35;
    return Math.max(0, Math.min(limit, gross - Math.max(minimum, Number(product.cost_price || 0)) * line.quantity));
  };
  const maxDiscountAllowed = Math.max(0, cart.reduce((sum, line) => sum + itemDiscountLimit(line), 0) - itemDiscountTotal);
  const discountLine = itemDiscount ? cart[itemDiscount.index] : null;
  const previewUnit = discountLine ? roundMoney(itemDiscount.percent
    ? discountLine.price * Number(itemDiscount.value) / 100 : Number(itemDiscount.value)) : 0;
  const previewSavings = discountLine ? roundMoney(discountLine.quantity * previewUnit) : 0;
  const invalidDiscount = discountLine && (!Number.isFinite(previewUnit) || previewUnit < 0
    || previewSavings > itemDiscountLimit(discountLine) + 0.001);
  const discountAction = (line, index) => Number.isInteger(line.item_id) && !line.is_manual
    && !line.is_labor && line.line_type !== "manual_product" && (
      <button type="button" className="inline-flex min-h-11 min-w-24 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 text-xs font-semibold text-indigo-800 hover:bg-indigo-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500 dark:border-indigo-400/40 dark:bg-indigo-500/15 dark:text-indigo-200 dark:hover:bg-indigo-500/25"
        aria-label={`Discount for ${line.name}`}
        onClick={(event) => {
          event.stopPropagation();
          setItemDiscount({ index, percent: false, value: String(line.unitDiscount || "") });
        }}>
        <Percent size={14} aria-hidden="true" />
        {line.unitDiscount ? `− LKR ${roundMoney(line.unitDiscount * line.quantity).toLocaleString()}` : "Discount"}
      </button>
    );
  const applyItemDiscount = (unitDiscount) => {
    setCart((lines) => lines.map((line, index) => index === itemDiscount.index ? { ...line, unitDiscount } : line));
    setItemDiscount(null);
  };

  const maxDiscountPercentAllowed = useMemo(() => {
    if (!subtotal) return 0;
    return (maxDiscountAllowed / subtotal) * 100;
  }, [maxDiscountAllowed, subtotal]);
  const minSellingPrice = useMemo(() => {
    return cart.map(c => {
      const inv = catalogById.get(c.item_id) || c.inventorySnapshot;
      if (!inv || c.is_labor) return null;
      return { item_id: c.item_id, cost: inv.cost_price || 0 };
    }).filter(Boolean);
  }, [cart, catalogById]);

  const hasNegativeMargin = useMemo(() => {
    return minSellingPrice.some(item => {
      const cartItem = cart.find(c => c.item_id === item.item_id);
      return cartItem && cartItem.price < item.cost;
    });
  }, [cart, minSellingPrice]);

  const checkoutInFlight = useRef(false);
  const [checkoutSubmitting, setCheckoutSubmitting] = useState(false);
  const missingManualDescription = cart.some((item) =>
    (item.is_manual || item.line_type === "manual_product") && !String(item.description || item.name || "").trim());
  const checkoutDisabled = checkoutSubmitting || mode === "return" || cart.length === 0 || hasNegativeMargin || missingManualDescription;
  const checkoutHint = !cart.length ? "Add an item to continue."
    : hasNegativeMargin ? "Fix negative margins before checkout."
    : missingManualDescription ? "Enter a description for each manual item." : "";
  const addCatalogProduct = canSaveManualInventory
    ? () => navigate("/inventory/products", { state: { openAddProduct: true } })
    : undefined;

  const cashierSummary = useMemo(() => {
    const dayKey = (value) => {
      const date = new Date(value);
      return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
    };
    const today = dayKey(new Date());
    const todaysSales = (salesFetch.data || []).filter((s) => dayKey(s.created_at) === today && !s.is_return && !s.is_voided);
    const total = todaysSales.reduce((sum, s) => sum + Number(s.total || 0), 0);
    return { count: todaysSales.length, total };
  }, [salesFetch.data]);

  const inventoryAlerts = useMemo(() => {
    const rows = catalogRows;
    const out = rows.filter((row) => Number(row.quantity || 0) <= 0).slice(0, 8);
    const low = rows.filter((row) => Number(row.quantity || 0) > 0 && Number(row.quantity || 0) <= 5).slice(0, 8);
    return { out, low };
  }, [catalogRows]);

  const categoryOptions = useMemo(() => {
    const names = (categoriesFetch.data || [])
      .filter((row) => row?.is_active !== false)
      .map((row) => String(row?.name || "").trim())
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b));
    return ["All", ...Array.from(new Set(names))];
  }, [categoriesFetch.data]);

  const quickAddCategoryOptions = useMemo(() => {
    const names = (categoriesFetch.data || [])
      .filter((row) => row?.is_active !== false)
      .map((row) => String(row?.name || "").trim())
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b));
    return ["Uncategorized", ...Array.from(new Set(names))];
  }, [categoriesFetch.data]);

  const resetQuickAdd = useCallback(() => {
    setQuickAddForm({
      name: "",
      sale_price: "",
      quantity: "1",
      sku: "",
      category: "Uncategorized",
      description: "",
      cost_price: "",
      tax_rate: "",
      discount: "",
    });
  }, []);

  const handleQuickAddChange = useCallback((e) => {
    const { name, value } = e.target;
    setQuickAddForm((prev) => ({ ...prev, [name]: value }));
  }, []);

  const submitQuickAdd = async (actionType) => {
    if (mode === "return" || quickAddSaving.current) return;
    if (actionType !== "temporary" && !canSaveManualInventory) return;
    const name = quickAddForm.name.trim();
    const price = Number(quickAddForm.sale_price);
    const quantity = Number(quickAddForm.quantity);
    if (!name || !quickAddForm.sale_price.trim() || !Number.isFinite(price) || price < 0
        || !Number.isSafeInteger(quantity) || quantity < 1) {
      toast("Enter a description, a whole quantity of at least 1, and a valid unit price.", "warning");
      return;
    }

    const payload = {
      ...quickAddForm,
      name,
      sale_price: price,
      quantity,
      cost_price: Number(quickAddForm.cost_price || 0),
      tax_rate: Number(quickAddForm.tax_rate || 0),
      discount: Number(quickAddForm.discount || 0),
      action_type: actionType,
    };

    if (actionType === "temporary") {
      handleQuickAddTemporary(payload);
      resetQuickAdd();
      quickAddDescriptionRef.current?.focus();
      return;
    }

    try {
      quickAddSaving.current = true;
      setQuickAddLoading(true);
      await api.post("/pos/quick-add-item", payload);
      setCatalogRevision((value) => value + 1);
      toast(`Item saved to ${actionType === "draft" ? "drafts" : "inventory"}`, "success");
      resetQuickAdd();
      quickAddDescriptionRef.current?.focus();
    } catch (err) {
      toast(err.response?.data?.detail || "Failed to save item", "error");
    } finally {
      quickAddSaving.current = false;
      setQuickAddLoading(false);
    }
  };



  useEffect(() => {
    const raw = searchParams.get("sale_id");
    const saleId = Number(raw || 0);
    if (!saleId) return;
    let mounted = true;
    api
      .get(`/pos/sales/${saleId}`)
      .then(({ data }) => {
        if (!mounted) return;
        setLastSale(data);
        toast(`Loaded ${data?.invoice_no || `sale #${saleId}`}`, "info");
      })
      .catch(() => {
        if (!mounted) return;
        toast("Unable to open invoice from search", "warning");
      })
      .finally(() => {
        if (!mounted) return;
        const next = new URLSearchParams(searchParams);
        next.delete("sale_id");
        setSearchParams(next, { replace: true });
      });
    return () => {
      mounted = false;
    };
  }, [searchParams, setSearchParams, toast]);

  const lastHandledTicketRef = useRef(null);

  useEffect(() => {
    const targetMode = searchParams.get("mode");
    const ticketParam = searchParams.get("ticket");
    if (targetMode === "repair") {
      setMode("repair");
      if (ticketParam && lastHandledTicketRef.current !== ticketParam) {
        lastHandledTicketRef.current = ticketParam;
        setRepairTicketNo(ticketParam);
        loadRepairTicketToCart(ticketParam);
        const next = new URLSearchParams(searchParams);
        next.delete("mode");
        next.delete("ticket");
        setSearchParams(next, { replace: true });
      }
    }
  }, [searchParams, setSearchParams]);

  useEffect(() => {
    const cid = Number(customerId || 0);
    if (!cid) {
      setAvailableAdvances([]);
      setSelectedAdvanceMap({});
      setAvailableCredits([]);
      setSelectedCreditMap({});
      setCustomerOwes(0);
      return;
    }
    let active = true;
    const params = { customer_id: cid };
    if (linkedRepairForForm?.id) params.repair_ticket_id = linkedRepairForForm.id;
    if (linkedReservationForForm?.id) params.reservation_id = linkedReservationForForm.id;
    api.get("/pos/available-advances", { params })
      .then(({ data }) => {
        if (!active) return;
        const rows = Array.isArray(data) ? data : [];
        setAvailableAdvances(rows);
        setSelectedAdvanceMap((prev) => {
          const next = {};
          rows.forEach((row) => {
            if (prev[row.id]) next[row.id] = Math.min(Number(prev[row.id] || 0), Number(row.remaining_amount || 0));
          });
          return next;
        });
      })
      .catch(() => {
        if (!active) return;
        setAvailableAdvances([]);
        setSelectedAdvanceMap({});
      });
    api.get(`/pos/customer/${cid}/available-credits`)
      .then(({ data }) => {
        if (!active) return;
        const rows = Array.isArray(data?.rows) ? data.rows : [];
        setAvailableCredits(rows);
        setCustomerOwes(Number(data?.outstanding_balance || 0));
        setSelectedCreditMap((prev) => {
          const next = {};
          rows.forEach((row) => {
            if (prev[row.id]) next[row.id] = Math.min(Number(prev[row.id] || 0), Number(row.remaining_amount || 0));
          });
          return next;
        });
      })
      .catch(() => {
        if (!active) return;
        setAvailableCredits([]);
        setSelectedCreditMap({});
        setCustomerOwes(0);
      });
    return () => {
      active = false;
    };
  }, [customerId, linkedRepairForForm?.id, linkedReservationForForm?.id]);

  const catalogKey = JSON.stringify([searchQuery.trim(), activeCategory, catalogRevision, backendReachable]);
  const catalogOffset = catalogCursor?.key === catalogKey ? catalogCursor.offset : 0;
  const catalogPageSize = 40;

  useEffect(() => {
    const controller = new AbortController();
    const entry = JSON.stringify(["search", searchQuery.trim(), activeCategory, catalogOffset]);
    setCatalogLoading(true);
    setCatalogError(false);
    if (!catalogOffset) {
      setCatalogHasMore(false);
      setUsingCachedCatalog(false);
    }
    const showRows = (rows, cached) => {
      const items = rows.slice(0, catalogPageSize).map((row) => ({
        ...row,
        quantity: Number(row.stock?.available ?? row.quantity ?? 0),
        total_stock: Number(row.stock?.on_hand ?? row.quantity ?? 0),
        reserved_stock: Number(row.stock?.reserved ?? 0),
      }));
      setCatalogRows((current) => {
        if (!catalogOffset) return items;
        const loadedIds = new Set(current.map((row) => row.id));
        return [...current, ...items.filter((row) => !loadedIds.has(row.id))];
      });
      setLoadedCatalogKey(catalogKey);
      setUsingCachedCatalog((previous) => cached || (catalogOffset > 0 && previous));
      setCatalogHasMore(rows.length > catalogPageSize);
    };
    const timer = setTimeout(async () => {
      try {
        const cached = !backendReachable && readProductCache(productCacheKey, entry);
        if (Array.isArray(cached)) {
          showRows(cached, true);
          return;
        }
        const { data } = await api.get("/pos/product-search", {
          params: {
            q: searchQuery.trim(),
            category: activeCategory !== "All" ? activeCategory : undefined,
            limit: catalogPageSize + 1,
            offset: catalogOffset,
          },
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        const rows = Array.isArray(data) ? data : [];
        writeProductCache(productCacheKey, entry, rows);
        showRows(rows, false);
      } catch (error) {
        if (controller.signal.aborted) return;
        const cached = canUseProductCache(error) && readProductCache(productCacheKey, entry);
        if (Array.isArray(cached)) showRows(cached, true);
        else {
          if (!catalogOffset) setCatalogRows([]);
          setCatalogError(true);
        }
      } finally {
        if (!controller.signal.aborted) setCatalogLoading(false);
      }
    }, catalogOffset ? 0 : 220);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [searchQuery, activeCategory, catalogKey, catalogOffset, catalogRetry, productCacheKey, backendReachable]);

  useEffect(() => {
    const handleKeyDown = async (e) => {
      if (showNewCustomerModal || customerPickerOpen || itemDiscount) return;
      if (e.target?.closest?.(".touch-pos-keypad")) return;
      if (e.key === "F2") { e.preventDefault(); productSearchRef.current?.focus(); return; }
      if (e.key === "F3") { e.preventDefault(); setCustomerPickerOpen(true); return; }
      if (e.key === "F4") {
        e.preventDefault();
        if (paymentMethod === "Cash" || paymentMethod === "Mixed") {
          setCashReceived(dueAfterCredits);
          setTimeout(() => cashInputRef.current?.focus(), 60);
        } else {
          setTimeout(() => paymentRefInputRef.current?.focus(), 60);
        }
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "r") {
        e.preventDefault();
        setMode("repair");
        setTimeout(() => repairTicketRef.current?.focus(), 80);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "i") {
        e.preventDefault();
        const invoiceNo = await prompt("Invoice Lookup", "Enter the invoice number to load into the receipt panel.", {
          placeholder: "INV-2026-00001",
        });
        if (!invoiceNo) return;
        api.get(`/invoices/number/${encodeURIComponent(String(invoiceNo).trim())}`)
          .then(({ data }) => {
            if (!data?.id) {
              toast("Invoice not found", "warning");
              return;
            }
            return api.get(`/pos/sales/${data.id}`).then(({ data: sale }) => {
              setLastSale(sale);
              toast(`Loaded ${sale?.invoice_no || invoiceNo}`, "success");
            });
          })
          .catch(() => toast("Invoice lookup failed", "error"));
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "p") {
        e.preventDefault();
        printReceipt();
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        if (productDetail) return;
        if (showSuspendPicker) { setShowSuspendPicker(false); return; }
        return;
      }
      if (e.key === "/" && !["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName)) { e.preventDefault(); productSearchRef.current?.focus(); }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b") { e.preventDefault(); barcodeRef.current?.focus(); }
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") { e.preventDefault(); checkout(); }
      if (e.key === "Enter" && document.activeElement === productSearchRef.current) {
        e.preventDefault();
        if (filteredInventory.length > 0) addItem(filteredInventory[0]);
      }
      if ((e.ctrlKey || e.metaKey) && e.key === "Backspace") { 
        e.preventDefault(); 
        if (selectedCartIndex >= 0 && cart[selectedCartIndex]) {
          removeItem(cart[selectedCartIndex].item_id);
        }
      }
      if (cart.length && !["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName)) {
        if (e.key === "ArrowDown") {
          e.preventDefault();
          setSelectedCartIndex((i) => Math.min(i + 1, cart.length - 1));
        }
        if (e.key === "ArrowUp") {
          e.preventDefault();
          setSelectedCartIndex((i) => Math.max(i - 1, 0));
        }
        const activeItem = cart[selectedCartIndex];
        if (activeItem && (e.key === "+" || e.key === "=")) {
          e.preventDefault();
          stepQty(activeItem.item_id, 1);
        }
        if (activeItem && e.key === "-") {
          e.preventDefault();
          stepQty(activeItem.item_id, -1);
        }
        if (activeItem && e.key === "Delete") {
          e.preventDefault();
          removeItem(activeItem.item_id);
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    cart,
    selectedCartIndex,
    paymentMethod,
    mode,
    dueAfterCredits,
    lastSale,
    productDetail,
    showSuspendPicker,
    showNewCustomerModal,
    customerPickerOpen,
    itemDiscount,
    catalogRows,
  ]);

  useEffect(() => {
    localStorage.setItem(suspendedCartStorageKey, JSON.stringify(suspendedCarts));
  }, [suspendedCarts, suspendedCartStorageKey]);

  const loadSuspendedCarts = useCallback(async () => {
    try {
      const response = await api.get("/pos/suspended-carts");
      const serverRows = Array.isArray(response.data) ? response.data : [];
      setSuspendedCarts((localRows) => {
        const localOnly = localRows.filter((row) => !row.server_backed);
        const serverTokens = new Set(serverRows.map((row) => row.token));
        return [...serverRows, ...localOnly.filter((row) => !serverTokens.has(row.token))];
      });
    } catch {
      // Keep locally cached carts available while the backend is unavailable.
    }
  }, []);

  useEffect(() => {
    loadSuspendedCarts();
  }, [loadSuspendedCarts]);

  useEffect(() => {
    localStorage.setItem("pos_auto_print", autoPrint);
  }, [autoPrint]);


  useEffect(() => {
    if (checkoutSubmitting) return;
    if (!cart.length) {
      writePosStorage(draftKey, null);
      setPendingSync(false);
      return;
    }
    checkoutReference.current ||= makeCheckoutReference();
    const saved = writePosStorage(draftKey, {
      checkoutReference: checkoutReference.current,
      cart, customerId, paymentMethod, mode, discountMode, discountValue,
      paid, cashReceived, cardAmount, bankTransferAmount, paymentReference,
      repairTicketNo, reservationNo, selectedAdvanceMap, selectedCreditMap, draftLabel,
    });
    setPendingSync(!saved);
  }, [draftKey, checkoutSubmitting, cart, customerId, paymentMethod, mode, discountMode,
    discountValue, paid, cashReceived, cardAmount, bankTransferAmount,
    paymentReference, repairTicketNo, reservationNo, selectedAdvanceMap, selectedCreditMap, draftLabel]);

  const tryAddByCode = async (e) => {
    if (e && e.key !== "Enter") return;
    const code = (scanCode || "").trim();
    setBarcodeFeedback("");
    if (!code) return;
    const scanInput = barcodeRef.current;
    const finishScan = () => {
      setLastBarcodeReadAt(new Date());
      setScanCode((current) => current.trim() === code ? "" : current);
      if (barcodeRef.current === scanInput && document.activeElement === document.body) {
        scanInput?.focus();
      }
    };

    // Scale Embedded Barcode Support (EAN-13: 20-29 prefix for weight / price)
    // Format: 20 + 5-digit PLU + 5-digit weight in grams + 1 check digit (e.g. 2000105012503 -> PLU 105, Weight 1.250kg)
    let searchCode = code;
    let extractedWeight = null;
    if (code.length === 13 && (code.startsWith("20") || code.startsWith("21") || code.startsWith("22"))) {
      const plu = code.substring(2, 7).replace(/^0+/, "");
      const weightGrams = parseInt(code.substring(7, 12), 10);
      if (!isNaN(weightGrams) && weightGrams > 0) {
        extractedWeight = weightGrams / 1000.0;
        searchCode = plu;
      }
    }

    for (const candidate of new Set([searchCode, code])) {
      const entry = JSON.stringify(["barcode", candidate]);
      let data = !backendReachable ? readProductCache(productCacheKey, entry) : null;
      let cached = Boolean(data);
      try {
        if (!data) {
          ({ data } = await api.get(`/pos/barcode/${encodeURIComponent(candidate)}`));
          writeProductCache(productCacheKey, entry, data);
        }
      } catch (error) {
        if (canUseProductCache(error)) {
          data = readProductCache(productCacheKey, entry);
          cached = Boolean(data);
        } else if (error.response?.status === 404) {
          writeProductCache(productCacheKey, entry, null);
        } else {
          setBarcodeFeedback("Couldn’t look up the barcode. Try scanning again.");
          return;
        }
      }
      if (!data) continue;
      addItem({
        ...data,
        quantity: Number(data.stock?.available ?? data.quantity ?? 0),
        total_stock: Number(data.stock?.on_hand ?? data.quantity ?? 0),
        reserved_stock: Number(data.stock?.reserved ?? 0),
      }, candidate === searchCode ? extractedWeight : null);
      if (cached) setBarcodeFeedback("Using saved product details. Price and stock may have changed.");
      finishScan();
      return;
    }
    setBarcodeFeedback(backendReachable ? "No product matches this barcode." : "This barcode isn’t in the saved catalog.");
  };

  const addItem = (i, initialQty = null) => {
    // If product has variants and matrix capability is active, open matrix picker
    if (i.variants && i.variants.length > 0 && (hasCapability("variants_matrix") || hasCapability("size_color_variants"))) {
      setMatrixItem(i);
      setIsMatrixOpen(true);
      return;
    }

    if (i.quantity <= 0 && !i.is_labor) return setBarcodeFeedback(`${i.name} is out of stock.`);
    const resolvedLineType = i.is_labor
      ? (i.line_type || "labor")
      : (String(i.product_type || "").toLowerCase().includes("spare") ? "spare_part" : "product");
    const inventorySnapshot = i.is_labor ? undefined : {
      quantity: i.quantity,
      cost_price: i.cost_price,
      max_discount_amount: i.max_discount_amount || i.max_discount,
      max_discount_percent: i.max_discount_percent,
      min_allowed_price: i.min_allowed_price,
    };
    const qtyToAdd = initialQty !== null ? initialQty : 1;
    setCart((prev) => {
      const existing = prev.find((p) => p.item_id === i.id && p.line_type === resolvedLineType);
      if (existing) {
        if (!i.is_labor && existing.quantity + qtyToAdd > i.quantity) { setBarcodeFeedback(`Only ${i.quantity} available for ${i.name}.`); return prev; }
        return prev.map((p) => p.item_id === i.id ? { ...p, quantity: p.quantity + qtyToAdd, inventorySnapshot } : p);
      }
      return [
        ...prev,
        {
          item_id: i.id || Date.now(),
          inventorySnapshot,
          name: i.name,
          quantity: qtyToAdd,
          unit_of_measure: i.unit_of_measure || "pcs",
          allow_decimal_qty: Boolean(i.allow_decimal_qty || i.is_weighted || initialQty !== null),
          price: i.sale_price || 0,
          warranty_days: Number(i.shop_warranty_days || i.warranty_days || 0),
          is_labor: Boolean(i.is_labor),
          line_type: resolvedLineType,
          description: i.description || i.name,
        },
      ];
    });
  };

  const addLaborCharge = () => {
    addItem({ id: `labor-${Date.now()}`, name: "Repair Labor Charge", sale_price: 1500, quantity: 999, is_labor: true, line_type: "labor" });
  };

  function handleQuickAddTemporary(payload) {
    const item = {
      item_id: `manual-${makeCheckoutReference()}`,
      name: payload.name,
      quantity: payload.quantity,
      price: payload.sale_price,
      warranty_days: 0,
      is_labor: false,
      line_type: "manual_product",
      description: payload.description || payload.name,
      is_manual: true,
    };
    setCart(prev => [...prev, item]);
  }

  const removeItem = (id) => {
    setCart(prev => prev.filter(i => i.item_id !== id));
    if (selectedCartIndex > 0) setSelectedCartIndex(selectedCartIndex - 1);
  };
  
  const updateItem = (id, field, value) => {
    setCart(prev => prev.map(i => i.item_id === id ? { ...i, [field]: value } : i));
  };

  const updateDiscountValue = (val, unit = discountMode) => {
    setDiscountMode(unit);
    const numVal = Number(val || 0);
    if (unit === "percent") {
      const pctAllowed = Math.max(0, Math.floor(maxDiscountPercentAllowed || 0));
      if (numVal > pctAllowed) {
        toast(`Max discount: ${pctAllowed}%`, "warning");
        setDiscountValue(pctAllowed);
        setDiscountError(`Max discount is ${pctAllowed}%.`);
        return;
      }
    }
    if (unit === "amount") {
      const amountAllowed = Number(maxDiscountAllowed || 0);
      if (numVal > amountAllowed) {
        toast(`Max discount: LKR ${Math.round(amountAllowed)}`, "warning");
        setDiscountValue(amountAllowed);
        setDiscountError(`Max discount is LKR ${Math.round(amountAllowed)}.`);
        return;
      }
    }
    setDiscountValue(numVal);
    setDiscountError("");
  };

  const stepQty = (itemId, delta) => {
    const item = cart.find(i => i.item_id === itemId);
    if (!item) return;
    if (String(item.item_id).startsWith("repair-") || item.repair_ticket_id) {
      if (delta > 0) {
        toast("Repair service ticket quantity is locked to 1", "info");
        return;
      }
    }
    if (item.is_labor) {
      updateItem(itemId, 'quantity', Math.max(1, item.quantity + delta));
      return;
    }
    const inv = catalogById.get(itemId) || item.inventorySnapshot;
    const max = inv?.quantity ?? Infinity;
    const next = Math.max(1, Math.min(max, item.quantity + delta));
    updateItem(itemId, 'quantity', next);
  };

  const handleNumpadPress = (key) => {
    if (touchPadTarget === "cash") {
      let currentVal = String(cashReceived || "");
      if (key === "C") {
        setCashReceived("");
      } else if (key === "DEL") {
        setCashReceived(currentVal.slice(0, -1));
      } else if (key === ".") {
        if (!currentVal.includes(".")) setCashReceived(currentVal + ".");
      } else if (key === "00") {
        if (currentVal && currentVal !== "0") setCashReceived(currentVal + "00");
      } else {
        setCashReceived(currentVal === "0" ? String(key) : currentVal + String(key));
      }
    } else if (touchPadTarget === "qty") {
      const selectedItem = cart[selectedCartIndex];
      if (!selectedItem) {
        toast("Select an item in cart first", "info");
        return;
      }
      let currentQty = String(touchPadBuffer || "");
      if (key === "C") {
        setTouchPadBuffer("");
      } else if (key === "DEL") {
        const next = currentQty.slice(0, -1);
        setTouchPadBuffer(next);
        if (next) updateItem(selectedItem.item_id, 'quantity', Math.max(1, Number(next)));
      } else if (key === ".") {
        if (!currentQty.includes(".")) {
          const next = currentQty + ".";
          setTouchPadBuffer(next);
        }
      } else if (key === "00") {
        const next = currentQty ? currentQty + "00" : "0";
        setTouchPadBuffer(next);
        updateItem(selectedItem.item_id, 'quantity', Math.max(1, Number(next)));
      } else {
        const next = currentQty === "0" ? String(key) : currentQty + String(key);
        setTouchPadBuffer(next);
        updateItem(selectedItem.item_id, 'quantity', Math.max(1, Number(next)));
      }
    } else if (touchPadTarget === "discount") {
      let currentDisc = String(discountValue || "");
      if (key === "C") {
        updateDiscountValue(0);
      } else if (key === "DEL") {
        const next = currentDisc.slice(0, -1);
        updateDiscountValue(next || 0);
      } else if (key === ".") {
        if (!currentDisc.includes(".")) updateDiscountValue(currentDisc + ".");
      } else if (key === "00") {
        if (currentDisc && currentDisc !== "0") updateDiscountValue(currentDisc + "00");
      } else {
        const next = currentDisc === "0" ? String(key) : currentDisc + String(key);
        updateDiscountValue(next);
      }
    }
  };

  const toggleTouchMode = () => {
    setIsTouchMode(prev => {
      const next = !prev;
      localStorage.setItem("pos_touch_mode", String(next));
      toast(next ? "Touch Terminal View enabled" : "Classic View enabled", "info");
      return next;
    });
  };

  const clearCart = () => {
    setPaymentError("");
    checkoutReference.current = null;
    writePosStorage(draftKey, null);
    setCart([]);
    setDiscountValue(0);
    setPaymentMethod(null);
    setPaid(true);
    setCashReceived("");
    setCardAmount("");
    setBankTransferAmount("");
    setPaymentReference("");
    setPaymentDetails({});
    setRepairTicketNo("");
    setReservationNo("");
    setSelectedAdvanceMap({});
    setSelectedCreditMap({});
    setTouchPadBuffer("");
  };

  const suspendCurrentCart = async () => {
    if (!cart.length) return toast("Cart is empty", "warning");
    const cartPayload = {
      customerId,
      paymentMethod,
      mode,
      discountMode,
      discountValue,
      cashReceived,
      cardAmount,
      paymentReference,
      repairTicketNo,
      reservationNo,
      selectedCreditMap,
      selectedAdvanceMap,
      cart,
    };
    let suspended;
    try {
      const response = await api.post("/pos/suspended-carts", {
        label: draftLabel || null,
        payload: cartPayload,
      });
      suspended = response.data;
    } catch {
      suspended = {
        ...cartPayload,
        token: `LOCAL-${Date.now().toString(36).toUpperCase()}`,
        created_at: new Date().toISOString(),
        server_backed: false,
      };
      toast("Server unavailable. Cart was secured on this terminal.", "warning");
    }
    setSuspendedCarts((prev) => [suspended, ...prev.filter((row) => row.token !== suspended.token)]);
    clearCart();
    toast(`Cart suspended as ${suspended.token}`, "success");
  };

  const resumeSuspendedCart = async (token) => {
    const found = suspendedCarts.find((c) => c.token === token);
    if (!found) return;
    if (found.server_backed && found.id) {
      try {
        await api.delete(`/pos/suspended-carts/${found.id}`);
      } catch (error) {
        toast(error.response?.data?.detail || "Could not claim this cart from the server", "error");
        return;
      }
    }
    setCart(found.cart || []);
    setCustomerId(found.customerId || "");
    setPaymentMethod(found.paymentMethod || "Cash");
    setMode(found.mode || "sale");
    setDiscountMode(found.discountMode || "amount");
    setDiscountValue(found.discountValue || 0);
    setCashReceived(found.cashReceived || "");
    setCardAmount(found.cardAmount || "");
    setPaymentReference(found.paymentReference || "");
    setPaymentDetails({});
    setRepairTicketNo(found.repairTicketNo || "");
    setReservationNo(found.reservationNo || "");
    setSelectedCreditMap(found.selectedCreditMap || {});
    setSelectedAdvanceMap(found.selectedAdvanceMap || {});
    setSuspendedCarts((prev) => prev.filter((c) => c.token !== token));
    setShowSuspendPicker(false);
    toast(`Resumed ${token}`, "success");
  };

  const loadRepairTicketToCart = async (targetCode) => {
    const raw = (typeof targetCode === "string" ? targetCode : repairTicketNo) || "";
    const cleanCode = raw.trim().replace(/^#+/, "").toLowerCase();
    if (!cleanCode) return toast("Enter repair ticket no", "warning");

    const localList = Array.isArray(repairsFetch.data) ? repairsFetch.data : (repairsFetch.data?.items || []);
    let hit = localList.find((r) => {
      const tNo = String(r.ticket_no || "").trim().replace(/^#+/, "").toLowerCase();
      return tNo === cleanCode || String(r.id) === cleanCode;
    });

    if (!hit) {
      try {
        const res = await api.get(`/repairs?search=${encodeURIComponent(cleanCode)}`);
        const fetched = Array.isArray(res.data) ? res.data : (res.data?.items || []);
        hit = fetched.find((r) => {
          const tNo = String(r.ticket_no || "").trim().replace(/^#+/, "").toLowerCase();
          return tNo === cleanCode || String(r.id) === cleanCode;
        }) || fetched[0];
      } catch (err) {
        hit = null;
      }
    }

    if (!hit) return toast("Repair ticket not found", "error");

    setRepairTicketNo(hit.ticket_no || `JOB-${hit.id}`);
    if (hit.customer_id) {
      setCustomerId(String(hit.customer_id));
    }

    const laborAmount = Math.max(0, Number(hit.estimated_cost || 0) - Number(hit.advance_payment || 0));
    if (laborAmount > 0) {
      setCart((prev) => {
        const existingIndex = prev.findIndex((p) => String(p.item_id) === `repair-${hit.id}`);
        const lineItem = {
          item_id: `repair-${hit.id}`,
          name: `Repair #${hit.ticket_no || hit.id} - ${hit.device_model || "Service"}`,
          price: laborAmount,
          quantity: 1,
          warranty_days: 0,
          is_labor: true,
          line_type: "service",
          description: `Repair settlement for #${hit.ticket_no || hit.id} (${hit.issue_description || hit.device_model || "Service"})`,
          repair_ticket_id: hit.id,
        };
        if (existingIndex >= 0) {
          const updated = [...prev];
          updated[existingIndex] = lineItem;
          return updated;
        }
        return [...prev, lineItem];
      });
      toast(`Loaded #${hit.ticket_no || hit.id} (LKR ${laborAmount.toLocaleString()}) to cart`, "success");
    } else {
      toast(`Ticket #${hit.ticket_no} has 0 balance due`, "info");
    }
  };

  const loadReservationToCart = async () => {
    const code = (reservationNo || "").trim().toLowerCase();
    if (!code) return toast("Enter reservation number", "warning");
    const hit = (reservationsFetch.data || []).find((r) => String(r.reservation_number || "").toLowerCase() === code);
    if (!hit) return toast("Reservation not found", "error");
    if (!hit.product_id) {
      setCustomerId(String(hit.customer_id || ""));
      toast("Reservation loaded. Add the final product to cart for settlement.", "info");
      return;
    }
    setCustomerId(String(hit.customer_id || ""));
    let item = (catalogRows || []).find((row) => Number(row.id) === Number(hit.product_id))
      || catalogRows.find((row) => Number(row.id) === Number(hit.product_id));
    if (!item) {
      try {
        const { data } = await api.get(`/pos/product-search`, { params: { q: String(hit.product_name || hit.requested_product_name || hit.product_id), limit: 40 } });
        item = (Array.isArray(data) ? data : []).find((row) => Number(row.id) === Number(hit.product_id));
      } catch {
        item = null;
      }
    }
    if (!item) {
      toast("Linked product not found in catalog", "error");
      return;
    }
    const qty = Math.max(1, Number(hit.quantity || 1));
    const unitPrice = Number(hit.estimated_total || 0) > 0 ? (Number(hit.estimated_total || 0) / qty) : Number(item.sale_price || 0);
    setCart((prev) => {
      const existingIndex = prev.findIndex((row) => Number(row.item_id) === Number(item.id));
      if (existingIndex >= 0) {
        const next = [...prev];
        next[existingIndex] = {
          ...next[existingIndex],
          quantity: qty,
          price: unitPrice,
          line_type: "product",
        };
        return next;
      }
      return [
        ...prev,
        {
          item_id: item.id,
          name: item.name || hit.product_name || hit.requested_product_name || "Reserved Product",
          quantity: qty,
          price: unitPrice,
          warranty_days: 0,
          is_labor: false,
          line_type: "product",
          description: `Reservation ${hit.reservation_number}`,
        },
      ];
    });
    toast(`Loaded reservation ${hit.reservation_number}`, "success");
  };

  const closeQuickCustomer = () => {
    if (creatingCustomerRef.current) return;
    setShowNewCustomerModal(false);
    setQuickCustomerError("");
    setMatchingCustomers([]);
  };

  const rememberCustomer = (customer) => {
    const current = customersFetch.data || [];
    if (!current.some((entry) => entry.id === customer.id)) {
      customersFetch.setData([customer, ...current]);
    }
  };

  const attachQuickCustomer = (customer) => {
    rememberCustomer(customer);
    setCustomerId(String(customer.id));
    setShowNewCustomerModal(false);
    setNewCustomer({ name: "", phone: "", email: "", address: "" });
    setQuickCustomerError("");
    setMatchingCustomers([]);
    requestAnimationFrame(() => barcodeRef.current?.focus());
  };

  const customerPickerTrigger = (
    <div className="min-w-0 flex-1">
    <button
      type="button"
      onClick={() => setCustomerPickerOpen(true)}
      aria-haspopup="dialog"
      aria-keyshortcuts="F3"
      className="flex min-h-9 w-full min-w-0 flex-1 items-center justify-between gap-2 rounded-lg border border-token-border-interactive bg-surface-input px-3 text-left text-xs font-semibold"
    >
      <span className="truncate">{customerId ? (customersFetch.data || []).find((customer) => String(customer.id) === customerId)?.name || `Customer #${customerId}` : "Walk-in customer"}</span>
      <kbd className="text-token-text-muted">F3</kbd>
    </button>
      {shopRules.show_customer_balance && customerId && customerOwes > 0 && (
        <p className="mt-1 text-xs font-semibold text-amber-800 dark:text-amber-300">Already owes LKR {customerOwes.toLocaleString("en-LK", { minimumFractionDigits: 2 })}</p>
      )}
    </div>
  );

  const createCustomerQuick = async (event) => {
    event.preventDefault();
    if (creatingCustomerRef.current || matchingCustomers.length) return;
    const payload = Object.fromEntries(Object.entries(newCustomer).map(([key, value]) => [key, value.trim()]));
    const phoneDigits = payload.phone.replace(/\D/g, "");
    if (!payload.name || !/^\+?[\d ().-]+$/.test(payload.phone) || phoneDigits.length < 7 || phoneDigits.length > 18) {
      setQuickCustomerError(!payload.name ? "Enter the customer’s name." : "Enter a valid phone number.");
      event.currentTarget.elements.namedItem(!payload.name ? "name" : "phone")?.focus();
      return;
    }
    creatingCustomerRef.current = true;
    setCreatingCustomer(true);
    setQuickCustomerError("");
    try {
      const { data } = await api.post("/customers", payload, { params: { check_phone: true } });
      attachQuickCustomer(data);
    } catch (error) {
      const detail = error.response?.data?.detail;
      if (detail?.code === "customer_phone_match" && detail.customers?.length) {
        setMatchingCustomers(detail.customers);
      } else {
        setQuickCustomerError(typeof detail === "string" ? detail : "Couldn’t create the customer. Try again.");
      }
    } finally {
      creatingCustomerRef.current = false;
      setCreatingCustomer(false);
    }
  };

  const checkout = async () => {
    if (checkoutInFlight.current || mode === "return") return;
    setPaymentError("");
    if (cart.some((line) => roundMoney(line.quantity * (line.unitDiscount || 0)) > itemDiscountLimit(line) + 0.001)
        || discountAmount > maxDiscountAllowed + 0.001) {
      return setPaymentError("Review the item and order discounts. They exceed the allowed limits.");
    }
    if (missingManualDescription) return setPaymentError("Enter a description for each manual item.");
    if (cart.length === 0) return setPaymentError("Cart is empty");
    
    // Validation guards
    if (hasNegativeMargin) {
      setPaymentError("Cannot checkout: negative margin detected. Review prices.");
      return;
    }
    
    if (paymentMethod === "Mixed") {
      const totalTendered = Number(cashReceived || 0) + Number(cardAmount || 0) + Number(bankTransferAmount || 0);
      if ((hasCardTender || hasTransferTender) && Math.round(totalTendered * 100) > Math.round(dueAfterCredits * 100)) {
        return setPaymentError("Card and transfer splits cannot exceed the amount due.");
      }
      if (pendingTransfer && Math.round(totalTendered * 100) !== Math.round(dueAfterCredits * 100)) {
        return setPaymentError("Confirmed amounts and the pending transfer must add up to the amount due.");
      }
      if (paid && Math.round(totalTendered * 100) < Math.round(dueAfterCredits * 100)) {
        setPaymentError("Enter the remaining amount or select partial settlement.");
        return;
      }
      if (totalTendered > dueAfterCredits * 1.05) {
        setPaymentError("Overpayment detected. Adjust amounts.");
      }
    }
    
    if (paymentMethod === "Cash" && Math.round(Number(cashReceived || 0) * 100) < Math.round(dueAfterCredits * 100)) {
      setPaymentError("Insufficient cash received");
      return;
    }
    if (paymentMethod === "Store Credit" && appliedStoreCreditTotal <= 0) {
      setPaymentError("Select store credit amounts before settlement");
      return;
    }

    if (dueAfterCredits > 0 && hasCardTender && requireCardReference && !paymentReference.trim()) {
      paymentRefInputRef.current?.focus();
      return setPaymentError("Enter the receipt reference or approval code from the card terminal.");
    }
    if (dueAfterCredits > 0 && hasTransferTender && (!paymentDetails.transfer_reference?.trim() || !receivingAccount)) {
      return setPaymentError("Enter the bank reference and receiving business account.");
    }
    if ((hasCardTender && paymentDetails.card_last_four && !/^[0-9]{4}$/.test(paymentDetails.card_last_four))
        || (hasTransferTender && paymentDetails.transfer_sender_last_four && !/^[0-9]{4}$/.test(paymentDetails.transfer_sender_last_four))) {
      return setPaymentError("Enter exactly four digits or leave the optional field blank.");
    }
    const linkedRepair = linkedRepairForForm;
    if (mode === "repair" && !linkedRepair) {
      return setPaymentError("Select a valid repair ticket before settlement");
    }
    const linkedReservation = linkedReservationForForm;
    if (mode === "reservation" && !linkedReservation) {
      return setPaymentError("Select a valid reservation before settlement");
    }

    checkoutInFlight.current = true;
    setCheckoutSubmitting(true);
    let pendingInvoice;
    try {
      const payload = {
        checkout_reference: checkoutReference.current ||= makeCheckoutReference(),
        lines: cart.map((c) => ({
          item_id: (() => {
            // Handle non-inventory items (labor, manual, etc.)
            const itemIdStr = String(c.item_id);
            if (itemIdStr.startsWith("labor") || itemIdStr.startsWith("manual")) {
              return null;
            }
            // Convert to number if it's a valid integer
            const num = Number(c.item_id);
            return !isNaN(num) && Number.isInteger(num) ? num : null;
          })(),
          line_type: c.line_type || (c.is_labor ? "labor" : "product"),
          description: c.description || c.name,
          quantity: c.quantity,
          price: c.unitDiscount ? roundMoney(c.price - c.unitDiscount) : c.price,
          unit_discount: c.unitDiscount || 0,
          warranty_days: c.warranty_days,
        })),
        repair_ticket_id: mode === "repair" ? (linkedRepair?.id || null) : null,
        reservation_id: mode === "reservation" ? (linkedReservation?.id || null) : null,
        payment_method: paymentMethod,
        payment_reference: hasCardTender ? paymentReference.trim() : paymentDetails.transfer_reference?.trim(),
        card_reference: hasCardTender ? paymentReference.trim() : undefined,
        card_terminal: hasCardTender ? paymentDetails.card_terminal?.trim() : undefined,
        card_brand: hasCardTender ? cardBrand || undefined : undefined,
        card_last_four: hasCardTender ? paymentDetails.card_last_four || undefined : undefined,
        card_approved: hasCardTender ? true : undefined,
        transfer_reference: hasTransferTender ? paymentDetails.transfer_reference?.trim() : undefined,
        transfer_account_id: hasTransferTender ? receivingAccount?.id : undefined,
        transfer_sender: hasTransferTender ? paymentDetails.transfer_sender?.trim() || undefined : undefined,
        transfer_sender_last_four: hasTransferTender ? paymentDetails.transfer_sender_last_four || undefined : undefined,
        transfer_verified: hasTransferTender ? Boolean(paymentDetails.transfer_verified) : undefined,
        cash_amount: paymentMethod === "Mixed" ? Number(cashReceived || 0) : undefined,
        card_amount: paymentMethod === "Mixed" ? Number(cardAmount || 0) : undefined,
        bank_transfer_amount: paymentMethod === "Mixed" ? (pendingTransfer ? 0 : Number(bankTransferAmount || 0)) : undefined,
        pending_transfer_amount: pendingTransfer && paymentMethod === "Mixed" ? Number(bankTransferAmount) : undefined,
        paid: pendingTransfer ? false : paid,
        customer_id: customerId ? Number(customerId) : null,
        discount_amount: Number(discountAmount || 0),
        tax_amount: Number(taxAmount || 0),
        auto_apply_advances: false,
        applied_advances: selectedAdvances.map((row) => ({
          advance_payment_id: row.advance_payment_id,
          amount: Number(row.amount || 0),
        })),
        applied_store_credits: selectedStoreCredits.map((row) => ({
          store_credit_id: row.store_credit_id,
          amount: Number(row.amount || 0),
        })),
        note: mode === "repair"
          ? `Repair Ticket: ${repairTicketNo}`
          : mode === "reservation"
            ? `Reservation: ${reservationNo}`
            : ""
      };
      if (mode === "return") {
        setPaymentError("Return mode does not support standard checkout. Use the return workflow instead.");
        return;
      }
      const endpoint = mode === "repair" ? "/pos/checkout/repair" : mode === "reservation" ? "/pos/checkout/reservation" : "/pos/checkout";
      
      const scope = checkoutScope();
      if (!scope) throw new Error("Sign in again before completing this sale.");
      const terminalId = await checkoutTerminal();
      payload.checkout_terminal_id = terminalId;
      const checkoutRecord = {
        ...scope,
        offline_invoice_no: generateOfflineInvoiceNo(String(scope.branch_id ?? "ORG"), terminalId),
        payload,
        created_at: new Date().toISOString(),
        terminal_id: terminalId,
        prefer_online_invoice: backendReachable,
        total: Number(grandTotal.toFixed(2)),
      };
      pendingInvoice = checkoutRecord.offline_invoice_no;
      trackCheckout(pendingInvoice, true);
      if (!await offlineStorage.saveOfflineSale(checkoutRecord)) {
        throw new Error("This sale could not be secured on the workstation. The cart is still open.");
      }
      writePosStorage(draftKey, null);

      let sale;
      if (backendReachable) {
        try {
          ({ data: sale } = await api.post(endpoint, payload));
          await offlineStorage.removeOfflineSale(pendingInvoice);
        } catch (error) {
          const status = error.response?.status;
          if (status >= 400 && status < 500 && ![408, 429].includes(status)) {
            if (await offlineStorage.removeOfflineSale(pendingInvoice)) throw error;
          }
        }
      }
      if (!sale) {
        sale = {
          id: pendingInvoice,
          checkout_reference: payload.checkout_reference,
          invoice_no: pendingInvoice,
          total: checkoutRecord.total,
          subtotal: Number(subtotal.toFixed(2)),
          payment_method: paymentMethod,
          items: cart.map(item => ({
            item_name: item.name,
            quantity: item.quantity,
            unit_price: item.price - (item.unitDiscount || 0),
            original_unit_price: item.price,
            discount_amount: roundMoney(item.quantity * (item.unitDiscount || 0)),
            total: roundMoney(item.quantity * (item.price - (item.unitDiscount || 0))),
          })),
          created_at: checkoutRecord.created_at,
          is_offline: true,
          awaiting_confirmation: backendReachable,
        };
      }
      setLastSale({ ...sale, pendingTransfer });
      setShowSaleCompleteModal(true);
      if (autoPrint && !pendingTransfer && !sale.awaiting_confirmation) void directPrintReceipt(sale);
      clearCart();
      setSelectedAdvanceMap({});
      setAvailableAdvances([]);
      setSelectedCreditMap({});
      setAvailableCredits([]);
      if (!sale.is_offline) {
        void salesFetch.refresh();
        setCatalogRevision(value => value + 1);
      }
    } catch (error) {
      const detail = error.response?.data?.detail;
      setPaymentError(typeof detail === "string" ? detail : error.message || "Checkout failed");
    } finally {
      if (pendingInvoice) trackCheckout(pendingInvoice, false);
      checkoutInFlight.current = false;
      setCheckoutSubmitting(false);
    }
  };

  const openReturnModal = (saleId) => {
    const sale = (salesFetch.data || []).find((row) => Number(row.id) === Number(saleId));
    if (sale?.is_voided) {
      toast("Cannot return a voided sale", "warning");
      return;
    }
    const invoiceRef = sale?.invoice_no || saleId;
    setMode("return");
    setReturnInvoice(String(invoiceRef));
  };

  // "Return" on the invoice list opens the same screen with the invoice filled in.
  const requestedReturn = useLocation().state?.returnInvoice;
  useEffect(() => {
    if (!requestedReturn) return;
    setMode("return");
    setReturnInvoice(String(requestedReturn));
  }, [requestedReturn]);

  const handleReturnComplete = (sale) => {
    setReturnInvoice("");
    setLastSale(sale);
    setShowSaleCompleteModal(true);
    void salesFetch.refresh();
    setCatalogRevision((value) => value + 1);
  };

  const openSalePrint = useCallback(
    (sale = lastSale) => {
      const saleId = sale?.id || sale?.sale_id;
      if (!saleId) {
        toast("No recent sale to print", "warning");
        return;
      }

      if (sale && sale !== lastSale) setLastSale(sale);
      openPrintCenter(navigate, {
        type: "receipt",
        ref: saleId,
        paper: "thermal_80",
      });
    },
    [lastSale, navigate, toast],
  );

  // Direct print function - prints receipt without navigation
  const directPrintReceipt = useCallback(async (sale = lastSale) => {
    const saleId = sale?.id || sale?.sale_id;
    if (!saleId) {
      toast("No recent sale to print", "warning");
      return;
    }

    const popup = window.open("", "_blank");
    try {
      if (!popup) throw new Error("Print window blocked. Allow pop-ups and retry.");
      const offline = sale.is_offline || String(saleId).startsWith("OFF-");
      const html = offline ? buildOfflineReceiptHtml(sale, shop) : (await api.get("/print-center/render", {
        params: {
          document_type: "sales_receipt",
          reference: saleId,
          paper: "thermal_80",
        },
        responseType: "text",
        transformResponse: [(data) => data],
      })).data;
      await printHtmlDocument(html, { win: popup });
      setFailedPrints((jobs) => jobs.filter((job) => String(job.sale?.id || job.sale?.sale_id) !== String(saleId)));
      toast("Receipt print dialog opened", "success");
    } catch (err) {
      if (popup && !popup.closed) popup.close();
      setFailedPrints((jobs) => {
        const rest = jobs.filter((job) => String(job.sale?.id || job.sale?.sale_id) !== String(saleId));
        return [{ sale, failed_at: new Date().toISOString(), reason: err?.message || "Print failed" }, ...rest].slice(0, 10);
      });
      toast(err?.message || "Failed to print receipt", "error");
    }
  }, [lastSale, shop, toast]);

  const printReceipt = useCallback(() => {
    directPrintReceipt(lastSale);
  }, [lastSale, directPrintReceipt]);

  const quickReprint = async (saleId) => {
    try {
      const { data } = await api.get(`/pos/sales/${saleId}`);
      directPrintReceipt(data);
    } catch {
      toast("Unable to reprint invoice", "error");
    }
  };

  const voidSale = async (sale) => {
    if (!sale || sale.is_voided || sale.is_return) return;
    const reasonInput = await prompt("Void Invoice", `Enter a reason for voiding ${sale.invoice_no}.`, {
      placeholder: "Reason, minimum 5 characters",
      multiline: true,
      confirmText: "Continue",
    });
    if (reasonInput === null) return;
    const reason = String(reasonInput || "").trim();
    if (reason.length < 5) {
      toast("Void reason must be at least 5 characters", "warning");
      return;
    }
    const ok = await confirm(
      "Void Invoice",
      `Void ${sale.invoice_no}? This will reverse stock for inventory lines.`
    );
    if (!ok) return;
    try {
      await runWithApproval({
        confirm,
        prompt,
        toast,
        approval: {
          module: "pos",
          action: "void",
          target_type: "Sale",
          target_id: sale.id,
          reason,
          payload: { amount: Number(sale.total || 0) },
        },
        execute: (approvalCode) => api.post(`/pos/sales/${sale.id}/void`, {
          reason,
          approval_request_code: approvalCode || null,
        }),
      });
      toast("Invoice voided successfully", "success");
      salesFetch.refresh();
      setCatalogRevision((value) => value + 1);
    } catch (err) {
      if (err.approvalCancelled) return;
      toast(err.response?.data?.message || err.response?.data?.detail || "Failed to void invoice", "error");
    }
  };

  const sendReceiptWhatsApp = async () => {
    if (!lastSale) return toast("No recent sale", "warning");
    window.clearTimeout(saleCompleteAutoCloseTimerRef.current);
    
    const saleId = lastSale.id || lastSale.sale_id;
    if (!saleId || lastSale.is_offline || lastSale.awaiting_confirmation) {
      return toast("Wait for the sale to sync before sending the receipt", "warning");
    }

    try {
      const { data } = await api.post(`/portal/staff/invoices/${saleId}/receipt-delivery`);
      if (data.status === "sent") {
        toast("WhatsApp receipt already sent", "success");
      } else if (data.status === "queued" || data.status === "processing") {
        toast("Receipt queued. Check delivery status on the invoice.", "info");
      } else {
        toast("Open the invoice to review WhatsApp delivery", "warning");
      }
    } catch (err) {
      toast(err.response?.data?.detail || "Could not queue the WhatsApp receipt", "error");
    }
  };

  const shareOnWhatsAppWeb = () => {
    if (!lastSale) return toast("No recent sale", "warning");
    window.clearTimeout(saleCompleteAutoCloseTimerRef.current);

    const rawPhone = lastSale.customer?.phone || lastSale.customer_phone || "";
    let cleanedPhone = rawPhone.replace(/[^\d]/g, "");
    if (cleanedPhone.startsWith("0")) {
      cleanedPhone = "94" + cleanedPhone.slice(1);
    }

    const saleId = lastSale.id || lastSale.sale_id;
    const invNo = lastSale.invoice_no || lastSale.invoice_number || `INV-${saleId}`;
    const custName = lastSale.customer?.name || lastSale.customer_name || "Valued Customer";
    const totalAmt = Number(lastSale.grand_total || lastSale.total || lastSale.total_amount || 0);
    const subtotalAmt = Number(lastSale.subtotal || totalAmt);
    const discountAmt = Number(lastSale.discount_amount || lastSale.discount || 0);
    const paidAmt = Number(lastSale.amount_paid || totalAmt);
    const balAmt = Number(lastSale.balance_due || 0);
    const payMethod = String(lastSale.payment_method || "Cash");
    const dateStr = new Date(lastSale.created_at || Date.now()).toLocaleString();

    const s = `${invNo}istore_secure_salt_2026`;
    let hashVal = 0;
    for (let i = 0; i < s.length; i++) {
      hashVal = (hashVal << 5) - hashVal + s.charCodeAt(i);
      hashVal = (hashVal + 2**31) % 2**32 - 2**31;
    }
    const token = `sec_${Math.abs(hashVal).toString(16).padStart(8, '0')}`.slice(0, 12);

    const firstItemObj = (lastSale.items || lastSale.lines || [])[0] || {};
    const firstItem = firstItemObj?.item_name || firstItemObj?.description || "Device / Retail Product";
    const firstItemWarrantyDays = Number(firstItemObj?.warranty_days ?? firstItemObj?.warrantyDays ?? 0);
    const firstItemWarrantyMonths = firstItemWarrantyDays > 0 ? Math.round(firstItemWarrantyDays / 30) : 0;
    const portalBase = "https://i-store-customer-portal-one.vercel.app";
    const billUrl = lastSale.customer_portal_url || (lastSale.customer_portal_cloudflare ? "https://i-store-customer-portal-api.sahan-dev-tech.workers.dev" : `${portalBase}/invoice/${invNo}?token=${token}`);

    const message = `🧾 *OFFICIAL DIGITAL RECEIPT*\n━━━━━━━━━━━━━━━━━━━━\n👋 Hello *${custName}*,\n\nThank you for shopping with *${shop.shopName}*! Your transaction has been confirmed:\n\n📋 *Invoice No:* #${invNo}\n📅 *Date:* ${dateStr}\n💳 *Payment Method:* ${payMethod}\n\n💰 *Payment Breakdown:*\n• Subtotal: LKR ${subtotalAmt.toLocaleString()}\n• Discount: LKR ${discountAmt.toLocaleString()}\n• *Grand Total: LKR ${totalAmt.toLocaleString()}*\n• Amount Paid: LKR ${paidAmt.toLocaleString()}\n• *Balance Due: LKR ${balAmt.toLocaleString()}*\n\n📄 *View & Download Digital Bill:*\n${billUrl}\n\n🛡️ *Warranty & Digital Records:*\nYour warranty coverage and device serial numbers are digitally registered with your bill.\n\n📞 *Support Hotline:* +94 77 123 4567\n━━━━━━━━━━━━━━━━━━━━\n_Thank you for choosing E Store! Have a wonderful day!_`;
    const whatsappUrl = cleanedPhone ? `https://wa.me/${cleanedPhone}?text=${encodeURIComponent(message)}` : `https://wa.me/?text=${encodeURIComponent(message)}`;
    window.open(whatsappUrl, "_blank");
    toast("Opening WhatsApp Web link...", "info");
  };

  const shareRecentSaleWhatsApp = (sale) => {
    if (!sale) return;
    const rawPhone = sale.customer?.phone || sale.customer_phone || "";
    let cleanedPhone = rawPhone.replace(/[^\d]/g, "");
    if (cleanedPhone.startsWith("0")) {
      cleanedPhone = "94" + cleanedPhone.slice(1);
    }

    const invNo = sale.invoice_no || `INV-${sale.id}`;
    const custName = sale.customer?.name || sale.customer_name || "Valued Customer";
    const totalAmt = Number(sale.grand_total || sale.total || sale.total_amount || 0);
    const subtotalAmt = Number(sale.subtotal || totalAmt);
    const discountAmt = Number(sale.discount_amount || sale.discount || 0);
    const paidAmt = Number(sale.amount_paid || totalAmt);
    const balAmt = Number(sale.balance_due || 0);
    const payMethod = String(sale.payment_method || "Cash");
    const dateStr = new Date(sale.created_at || Date.now()).toLocaleString();

    // Deterministic signature matching backend
    const s = `${invNo}istore_secure_salt_2026`;
    let hashVal = 0;
    for (let i = 0; i < s.length; i++) {
      hashVal = (hashVal << 5) - hashVal + s.charCodeAt(i);
      hashVal = (hashVal + 2**31) % 2**32 - 2**31;
    }
    const token = `sec_${Math.abs(hashVal).toString(16).padStart(8, '0')}`.slice(0, 12);

    const firstItemObj = (sale.items || sale.lines || [])[0] || {};
    const firstItem = firstItemObj?.item_name || firstItemObj?.description || "Device / Retail Product";
    const firstItemWarrantyDays = Number(firstItemObj?.warranty_days ?? firstItemObj?.warrantyDays ?? 0);
    const firstItemWarrantyMonths = firstItemWarrantyDays > 0 ? Math.round(firstItemWarrantyDays / 30) : 0;
    const portalBase = "https://i-store-customer-portal-one.vercel.app";
    const billUrl = sale.customer_portal_url || (sale.customer_portal_cloudflare ? "https://i-store-customer-portal-api.sahan-dev-tech.workers.dev" : `${portalBase}/invoice/${invNo}?token=${token}`);

    const message = `🧾 *OFFICIAL DIGITAL RECEIPT*\n━━━━━━━━━━━━━━━━━━━━\n👋 Hello *${custName}*,\n\nThank you for shopping with *${shop.shopName}*! Your transaction has been confirmed:\n\n📋 *Invoice No:* #${invNo}\n📅 *Date:* ${dateStr}\n💳 *Payment Method:* ${payMethod}\n\n💰 *Payment Breakdown:*\n• Subtotal: LKR ${subtotalAmt.toLocaleString()}\n• Discount: LKR ${discountAmt.toLocaleString()}\n• *Grand Total: LKR ${totalAmt.toLocaleString()}*\n• Amount Paid: LKR ${paidAmt.toLocaleString()}\n• *Balance Due: LKR ${balAmt.toLocaleString()}*\n\n📄 *View & Download Digital Bill:*\n${billUrl}\n\n🛡️ *Warranty & Digital Records:*\nYour warranty coverage and device serial numbers are digitally registered with your bill.\n\n📞 *Support Hotline:* +94 77 123 4567\n━━━━━━━━━━━━━━━━━━━━\n_Thank you for choosing E Store! Have a wonderful day!_`;

    const whatsappUrl = cleanedPhone ? `https://wa.me/${cleanedPhone}?text=${encodeURIComponent(message)}` : `https://wa.me/?text=${encodeURIComponent(message)}`;
    window.open(whatsappUrl, "_blank");
    toast("Opening WhatsApp Web...", "info");
  };


  const sendReceiptEmail = () => {
    if (!lastSale) return toast("No recent sale", "warning");
    window.clearTimeout(saleCompleteAutoCloseTimerRef.current);
    toast("Email send prepared (connect SMTP/mail API)", "info");
  };

  const closeSaleCompleteModal = () => {
    window.clearTimeout(saleCompleteAutoCloseTimerRef.current);
    setShowSaleCompleteModal(false);
  };

  const viewInvoice = () => {
    if (!lastSale) return toast("No recent sale", "warning");
    window.clearTimeout(saleCompleteAutoCloseTimerRef.current);
    setShowSaleCompleteModal(false);
    navigate(`/invoice/${lastSale.id || lastSale.sale_id}`);
  };

  const lastBill = lastSale || (salesFetch.data || []).find((sale) => !sale.is_voided && !sale.is_return);
  const lastBillId = !lastBill?.is_offline && !lastBill?.awaiting_confirmation
    ? lastBill?.id || lastBill?.sale_id
    : null;

  const getSupplierName = (item) => {
    const supplier = (suppliersFetch.data || []).find((s) => s.id === item?.supplier_id);
    return supplier?.name || "Direct / Unassigned";
  };

  const detailAvailable = Math.max(0, Number(productDetail?.quantity ?? productDetail?.stock_qty ?? 0)
    - (cartStockByItem.get(productDetail?.id) || 0));
  const detailHasVariants = Boolean(productDetail?.variants?.length)
    && (hasCapability("variants_matrix") || hasCapability("size_color_variants"));

  const closeProductDetail = (focusScanner = true) => {
    setProductDetail(null);
    if (focusScanner) requestAnimationFrame(() => barcodeRef.current?.focus());
  };

  const openProductDetail = (item) => {
    if (!item) return;
    setProductDetail({ ...item });
  };

  const startLongPress = (item) => {
    longPressTriggeredRef.current = false;
    clearTimeout(longPressTimerRef.current);
    longPressTimerRef.current = setTimeout(() => {
      longPressTriggeredRef.current = true;
      openProductDetail(item);
    }, 550);
  };

  const cancelLongPress = () => {
    clearTimeout(longPressTimerRef.current);
  };

  const filteredInventory = loadedCatalogKey === catalogKey ? catalogRows : [];

  const catalogActions = (
    <>
            {usingCachedCatalog && loadedCatalogKey === catalogKey && (
              <p role="status" className="col-span-full p-2 text-xs text-token-text-secondary">
                Showing saved products. Prices and stock may have changed.
              </p>
            )}
            {catalogError && (
              <ButtonForCatalog label="Retry loading products" onClick={() => setCatalogRetry((value) => value + 1)} />
            )}
            {!catalogError && loadedCatalogKey === catalogKey && catalogHasMore && (
              <ButtonForCatalog
                label="Load more products"
                disabled={catalogLoading}
                onClick={() => setCatalogCursor({ key: catalogKey, offset: catalogOffset + catalogPageSize })}
              />
            )}
    </>
  );

  const defaultPrinter = useMemo(() => {
    const printers = hardwareStatus?.printers || [];
    return printers.find((printer) => printer.isDefault) || printers[0] || null;
  }, [hardwareStatus]);

  const barcodeNotice = barcodeFeedback && (
    <span role="status" className="mt-1 block text-xs font-medium text-amber-800 dark:text-amber-200">{barcodeFeedback}</span>
  );
  const pendingTransfer = dueAfterCredits > 0 && hasTransferTender && !paymentDetails.transfer_verified;
  useEffect(() => {
    setPaymentDetails((details) => details.transfer_verified
      ? { ...details, transfer_verified: false }
      : details);
  }, [dueAfterCredits, paymentMethod, cardAmount, bankTransferAmount]);
  const paymentAction = dueAfterCredits > 0 && hasCardTender
    ? (pendingTransfer ? "Record approved card & save pending transfer" : "Record approved payment")
    : pendingTransfer ? "Save pending transfer"
    : dueAfterCredits > 0 && paymentMethod === "Bank Transfer" ? "Record bank transfer" : "";
  const updatePaymentDetail = (key, value) => setPaymentDetails((details) => ({ ...details, [key]: value }));
  const paymentFields = dueAfterCredits > 0 && (hasCardTender || hasTransferTender) && (
    <div className="space-y-3 rounded-xl border border-token-border-subtle p-3 text-xs">
      {hasCardTender && (
        <div className="space-y-2">
          <p className="font-semibold">Card · LKR {Number(paymentMethod === "Mixed" ? cardAmount : dueAfterCredits).toLocaleString("en-LK")}</p>
          <div className="grid items-end gap-2 [grid-template-columns:repeat(auto-fit,minmax(min(100%,9rem),1fr))]">
            <label className="block">Terminal reference {requireCardReference ? "(required)" : "(optional)"}
              <Input ref={paymentRefInputRef} maxLength={100} placeholder="Receipt reference or approval code"
                value={paymentReference} onChange={(event) => setPaymentReference(event.target.value)} />
            </label>
            <label className="block">Card brand (optional)
              <Select
                aria-label="Card brand"
                size="sm"
                minWidth={0}
                value={cardBrand}
                placeholder={detectedCardBrand ? "Use detected brand" : "Select or auto-detect"}
                options={CARD_BRAND_OPTIONS}
                onChange={(event) => updatePaymentDetail("card_brand", event.target.value || undefined)}
              />
            </label>
          </div>
          <div className="grid gap-2 [grid-template-columns:repeat(auto-fit,minmax(min(100%,9rem),1fr))]">
            <label className="block">First 4 digits
              <Input inputMode="numeric" autoComplete="off" placeholder="First 4 digits"
                value={paymentDetails.card_prefix || ""}
                onChange={(event) => {
                  const prefix = event.target.value;
                  if (/^[0-9]{0,4}$/.test(prefix)) updatePaymentDetail("card_prefix", prefix);
                }} />
            </label>
            <label className="block">Last 4 digits
              <span className="relative mt-1 block">
                <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-3 flex items-center whitespace-nowrap font-mono text-token-text-muted">
                  ••••
                </span>
                <Input inputMode="numeric" autoComplete="off" maxLength={4} placeholder="1234"
                  className="!pl-12 font-mono" value={paymentDetails.card_last_four || ""}
                  onChange={(event) => {
                    if (/^[0-9]{0,4}$/.test(event.target.value)) updatePaymentDetail("card_last_four", event.target.value);
                  }}
                  onPaste={(event) => {
                    if (!/^[0-9]{4}$/.test(event.clipboardData.getData("text").trim())) event.preventDefault();
                  }} />
              </span>
            </label>
          </div>
          <details>
            <summary className="cursor-pointer py-1 font-medium text-token-text-muted">More options</summary>
            <label className="mt-1 block">Terminal ID
              <Input maxLength={100} value={paymentDetails.card_terminal || ""} onChange={(event) => updatePaymentDetail("card_terminal", event.target.value)} />
            </label>
          </details>
        </div>
      )}
      {hasTransferTender && (
        <div className="space-y-2">
          <p className="font-medium">Transfer · LKR {Number(paymentMethod === "Mixed" ? bankTransferAmount : dueAfterCredits).toLocaleString("en-LK")}</p>
          <label className="block">Receiving business account
            <Select value={paymentDetails.transfer_account_id || ""} onChange={(event) => setPaymentDetails((details) => ({ ...details, transfer_account_id: event.target.value, transfer_verified: false }))}>
              <option value="">{receivingAccounts.loading ? "Loading accounts…" : "Select an account"}</option>
              {(receivingAccounts.data || []).map((account) => (
                <option key={account.id} value={account.id}>{account.name} · ••••{account.last_four}</option>
              ))}
            </Select>
          </label>
          {receivingAccounts.error ? (
            <button type="button" className="underline" onClick={() => receivingAccounts.refresh()}>Retry loading receiving accounts</button>
          ) : !receivingAccounts.loading && !receivingAccounts.data?.length && (
            <p className="text-token-text-muted">Add a receiving account in Settings → Business Ops → Sales / POS Rules.</p>
          )}
          <label className="block">Bank transaction reference
            <Input ref={!hasCardTender ? paymentRefInputRef : undefined} maxLength={100} value={paymentDetails.transfer_reference || ""} onChange={(event) => setPaymentDetails((details) => ({ ...details, transfer_reference: event.target.value, transfer_verified: false }))} />
          </label>
          <label className="block">Sender name (optional)
            <Input maxLength={80} value={paymentDetails.transfer_sender || ""} onChange={(event) => updatePaymentDetail("transfer_sender", event.target.value)} />
          </label>
          <label className="block">Sender account last four digits (optional)
            <Input inputMode="numeric" maxLength={4} value={paymentDetails.transfer_sender_last_four || ""} onChange={(event) => updatePaymentDetail("transfer_sender_last_four", event.target.value)} />
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={Boolean(paymentDetails.transfer_verified)} onChange={(event) => updatePaymentDetail("transfer_verified", event.target.checked)} />
            Funds verified in the receiving account
          </label>
          {pendingTransfer && <p className="text-amber-800 dark:text-amber-200">Awaiting verification. The transfer amount will remain due.</p>}
        </div>
      )}
    </div>
  );
  const paymentNotice = paymentError && (
    <p role="alert" className="basis-full rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-800 dark:bg-rose-950/60 dark:text-rose-200">{paymentError}</p>
  );

  return (
    <div className="pos-workspace h-full min-h-0 flex flex-col gap-3 text-slate-900 dark:text-slate-200 overflow-hidden">
      
      {/* TOP COMPACT STATUS BAR */}
      <div className="relative z-20 flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white p-2 shadow-sm dark:border-white/10 dark:bg-slate-900">
        <div role="group" aria-label="Transaction type" className="app-subnav !p-1">
          <button
            type="button"
            className={`app-subnav-item${mode === "sale" ? " is-active" : ""}`}
            aria-pressed={mode === "sale"}
            onClick={() => setMode("sale")}
          >
            Product Sale
          </button>
          {hasRepairs && (
            <button
              type="button"
              className={`app-subnav-item${mode === "repair" ? " is-active" : ""}`}
              aria-pressed={mode === "repair"}
              onClick={() => setMode("repair")}
            >
              Repair Billing
            </button>
          )}
          <button
            type="button"
            className={`app-subnav-item${mode === "reservation" ? " is-active" : ""}`}
            aria-pressed={mode === "reservation"}
            onClick={() => setMode("reservation")}
          >
            Reservation
          </button>
          <button
            type="button"
            aria-pressed={mode === "return"}
            onClick={() => setMode("return")}
            className={`app-subnav-item is-danger${mode === "return" ? " is-active" : ""}`}
          >
            Return / Exchange
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {(!backendReachable || queuedSales > 0) && (
            <span role="status" className="rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-900 dark:bg-amber-500/15 dark:text-amber-200">
              {!backendReachable ? "Offline" : "Sync pending"}{queuedSales > 0 && ` · ${queuedSales} queued`}
            </span>
          )}
          {shiftStatus === "ready" ? (
            <>
              <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold ${
                currentShiftData
                  ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300"
                  : "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300"
              }`}>
                <span className={`size-2 rounded-full ${currentShiftData ? "bg-emerald-500 animate-pulse" : "bg-amber-500"}`} aria-hidden="true" />
                {currentShiftData ? `Shift open · #${currentShiftData.recon_code}` : "Shift closed"}
              </span>
            <button
              type="button"
              onClick={() => setShiftModalOpen(true)}
              className="btn btn-secondary btn-sm"
            >
              {currentShiftData ? "Manage shift" : "Open shift"}
            </button>
            </>
          ) : (
            <>
              <span role="status" className="text-xs">{shiftStatus === "loading" ? "Checking shift…" : "Shift status unavailable"}</span>
              {shiftStatus === "unavailable" && <button type="button" className="btn btn-secondary btn-sm"
                onClick={() => { setShiftStatus("loading"); fetchShiftStatus(); }}>Retry</button>}
            </>
          )}

          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={!lastBillId}
            onClick={() => navigate(`/invoice/${lastBillId}`)}
          >
            <Eye size={14} aria-hidden="true" /> Last bill
          </button>

          <details className="relative">
            <summary className="btn btn-secondary btn-sm cursor-pointer list-none">
              Terminal
            </summary>
            <DropdownPanel className="absolute right-0 z-30 mt-1 w-60 space-y-2 p-3 text-xs">
              <button
                type="button"
                className="btn btn-secondary btn-sm w-full"
                disabled={mode === "return"}
                onClick={(event) => {
                  event.currentTarget.closest("details").open = false;
                  barcodeRef.current?.focus();
                }}
              >
                <Barcode size={14} aria-hidden="true" /> Test scanner
              </button>
              {lastBarcodeReadAt && <p>Last barcode read {lastBarcodeReadAt.toLocaleTimeString()}</p>}
              <p className="flex items-center gap-2" role="status">
                <Printer size={14} aria-hidden="true" />
                {!window.istore?.terminal?.getHardwareStatus
                  ? "Printer managed by the browser"
                  : hardwareStatus === null
                    ? "Checking printer..."
                    : defaultPrinter?.name || "No Windows printer detected"}
              </p>
              <button type="button" className="btn btn-secondary btn-sm w-full" onClick={printReceipt} disabled={!lastSale}>
                Print last receipt
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm w-full"
                onClick={(event) => { event.currentTarget.closest("details").open = false; toggleTouchMode(); }}
              >
                {isTouchMode ? "Switch to classic mode" : "Switch to touch mode"}
              </button>
            </DropdownPanel>
          </details>
        </div>
      </div>

      {/* MAIN VIEW: TOUCH POS TERMINAL OR CLASSIC DESKTOP WORKSPACE */}
      {mode === "return" ? (
        <ReturnExchangePanel initialInvoice={returnInvoice} onComplete={handleReturnComplete} />
      ) : isTouchMode ? (
        <TouchPOSTerminal
          key={mode}
          mode={mode}
          repairTicketNo={repairTicketNo}
          setRepairTicketNo={setRepairTicketNo}
          repairTicketRef={repairTicketRef}
          loadRepairTicketToCart={loadRepairTicketToCart}
          addLaborCharge={addLaborCharge}
          reservationNo={reservationNo}
          setReservationNo={setReservationNo}
          reservationRef={reservationRef}
          loadReservationToCart={loadReservationToCart}
          cart={cart}
          selectedCartIndex={selectedCartIndex}
          setSelectedCartIndex={setSelectedCartIndex}
          addItem={addItem}
          stepQty={stepQty}
          updateItem={updateItem}
          removeItem={removeItem}
          clearCart={clearCart}
          subtotal={subtotal}
          itemDiscountTotal={itemDiscountTotal}
          discountAction={discountAction}
          discountAmount={discountAmount}
          discountMode={discountMode}
          discountValue={discountValue}
          updateDiscountValue={updateDiscountValue}
          discountError={discountError}
          taxAmount={taxAmount}
          taxLabel={`${shopRules.tax.name} ${shopRules.tax.rate_percent}%`}
          paymentMethods={tillMethods}
          showImages={shopRules.show_product_images}
          showStock={shopRules.show_stock}
          grandTotal={grandTotal}
          dueAfterCredits={dueAfterCredits}
          appliedAdvanceTotal={appliedAdvanceTotal}
          appliedStoreCreditTotal={appliedStoreCreditTotal}
          paymentMethod={paymentMethod}
          setPaymentMethod={setPaymentMethod}
          cashReceived={cashReceived}
          setCashReceived={setCashReceived}
          change={change}
          cardAmount={cardAmount}
          setCardAmount={setCardAmount}
          bankTransferAmount={bankTransferAmount}
          setBankTransferAmount={setBankTransferAmount}
          mixedChange={mixedChange}
          netRemaining={netRemaining}
          checkoutSubmitting={checkoutSubmitting}
          checkout={checkout}
          checkoutDisabled={checkoutDisabled}
          checkoutHint={checkoutHint}
          onAddCatalogProduct={addCatalogProduct}
          filteredInventory={filteredInventory}
          catalogLoading={catalogLoading || (!catalogError && loadedCatalogKey !== catalogKey)}
          catalogError={catalogError}
          catalogActions={catalogActions}
          categoryOptions={categoryOptions}
          activeCategory={activeCategory}
          setActiveCategory={setActiveCategory}
          searchQuery={searchQuery}
          setSearchQuery={setSearchQuery}
          scanCode={scanCode}
          setScanCode={setScanCode}
          tryAddByCode={tryAddByCode}
          barcodeRef={barcodeRef}
          cartFeedback={cartFeedback}
          barcodeNotice={barcodeNotice}
          paymentNotice={paymentNotice}
          paymentFields={paymentFields}
          paymentAction={paymentAction}
          productSearchRef={productSearchRef}
          customerPickerTrigger={customerPickerTrigger}
          openProductDetail={openProductDetail}
          setShowNewCustomerModal={setShowNewCustomerModal}
        />
      ) : (
        <div className="grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)_auto] gap-y-2 lg:grid-cols-[minmax(210px,0.85fr)_minmax(0,1.3fr)_minmax(245px,0.9fr)] lg:gap-x-3 lg:gap-y-0">
        <div className="grid min-h-0 grid-cols-1 content-start gap-3 overflow-y-auto lg:contents">

          {/* LEFT PANEL: PRODUCT EXPLORER (30%) */}
          <div className="min-h-56 lg:row-span-2 lg:min-h-0 flex flex-col bg-white dark:bg-slate-900/40 border border-slate-200 dark:border-white/5 rounded-2xl overflow-y-auto shadow-sm">
          <div className="p-3 border-b border-slate-200 dark:border-white/5 bg-slate-50 dark:bg-slate-900/50 space-y-2 shrink-0">
            <h2 className="text-sm font-bold">Catalog</h2>
            <label htmlFor="pos-barcode" className="block text-xs font-semibold">Barcode</label>
            <div className="relative">
              <Barcode size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500 dark:text-slate-400" />
              <input 
                ref={barcodeRef}
                id="pos-barcode"
                autoFocus
                className="w-full bg-white dark:bg-black/40 border border-slate-300 dark:border-white/10 rounded-xl py-2 pl-9 pr-4 text-sm text-slate-900 dark:text-white placeholder:text-token-text-muted focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500"
                aria-label="Scan barcode"
                placeholder="Scan barcode or enter code"
                value={scanCode}
                onChange={e => setScanCode(e.target.value)}
                onKeyDown={tryAddByCode}
              />
            </div>
            {barcodeNotice}
            <label htmlFor="pos-product-search" className="block text-xs font-semibold">Product search</label>
            <div className="relative">
              <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500 dark:text-slate-400" />
              <input 
                ref={productSearchRef}
                id="pos-product-search"
                className="w-full bg-white dark:bg-black/20 border border-slate-300 dark:border-white/5 rounded-xl py-2 pl-9 pr-4 text-sm text-slate-900 dark:text-white placeholder:text-token-text-muted focus:outline-none focus:border-indigo-500"
                aria-label="Search products"
                placeholder="Search products..."
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
              />
            </div>

            {categoryOptions.length > 1 && (
              <div className="flex flex-wrap gap-2">
                {categoryOptions.map((category) => (
                  <button
                    key={category}
                    type="button"
                    aria-pressed={activeCategory === category}
                    onClick={() => setActiveCategory(category)}
                    className={`rounded-full border px-3 py-1 text-xs font-semibold ${activeCategory === category
                      ? "border-indigo-600 bg-indigo-600 text-white"
                      : "border-slate-300 dark:border-slate-700"}`}
                  >
                    {category}
                  </button>
                ))}
              </div>
            )}
            {mode !== "return" && (
              <button
                type="button"
                aria-expanded={quickAddOpen}
                aria-controls={quickAddOpen ? "classic-manual-item" : undefined}
                onClick={() => setQuickAddOpen((open) => !open)}
                className="btn btn-secondary btn-sm"
              >
                {quickAddOpen ? <X size={14} aria-hidden="true" /> : <Plus size={14} aria-hidden="true" />}
                {quickAddOpen ? "Close manual entry" : "Add manual item"}
              </button>
            )}
          </div>

          {quickAddOpen && mode !== "return" && (
            <form
              id="classic-manual-item"
              className="shrink-0 space-y-3 border-b border-slate-200 p-3 dark:border-white/10"
              onSubmit={(event) => { event.preventDefault(); void submitQuickAdd("temporary"); }}
            >
              <label className="block space-y-1 text-xs font-semibold">
                <span>Item description</span>
                <input className="field w-full" ref={quickAddDescriptionRef} autoFocus required maxLength={200}
                  name="name" value={quickAddForm.name} onChange={handleQuickAddChange} />
              </label>
              <div className="grid grid-cols-2 gap-2">
                <label className="min-w-0 space-y-1 text-xs font-semibold">
                  <span>Quantity</span>
                  <input className="field w-full" type="number" required min="1" step="1"
                    name="quantity" value={quickAddForm.quantity} onChange={handleQuickAddChange} />
                </label>
                <label className="min-w-0 space-y-1 text-xs font-semibold">
                  <span>Unit price (LKR)</span>
                  <input className="field w-full" type="number" required min="0" step="0.01"
                    name="sale_price" value={quickAddForm.sale_price} onChange={handleQuickAddChange} />
                </label>
              </div>
              <button className="btn btn-primary btn-sm w-full" type="submit" disabled={quickAddLoading}>Add to cart</button>

              {canSaveManualInventory && (
                <details className="rounded-lg border border-slate-200 p-2 dark:border-white/10">
                  <summary className="cursor-pointer text-xs font-semibold">Inventory options</summary>
                  <div className="mt-2 space-y-2">
                    <label className="block space-y-1 text-xs font-semibold">
                      <span>Category</span>
                      <Select minWidth={0} aria-label="Category" name="category" value={quickAddForm.category} onChange={handleQuickAddChange}>
                        {quickAddCategoryOptions.map((category) => <option key={category}>{category}</option>)}
                      </Select>
                    </label>
                    <label className="block space-y-1 text-xs font-semibold">
                      <span>SKU</span>
                      <input className="field w-full" name="sku" value={quickAddForm.sku} onChange={handleQuickAddChange} />
                    </label>
                    <label className="block space-y-1 text-xs font-semibold">
                      <span>Unit cost (LKR)</span>
                      <input className="field w-full" type="number" min="0" step="0.01" name="cost_price"
                        value={quickAddForm.cost_price} onChange={handleQuickAddChange} />
                    </label>
                    <div className="flex flex-wrap gap-2">
                      <button type="button" className="btn btn-secondary btn-sm" disabled={quickAddLoading}
                        onClick={(event) => { if (event.currentTarget.form.reportValidity()) void submitQuickAdd("draft"); }}>
                        Save as draft
                      </button>
                      <button type="button" className="btn btn-secondary btn-sm" disabled={quickAddLoading}
                        onClick={(event) => { if (event.currentTarget.form.reportValidity()) void submitQuickAdd("inventory"); }}>
                        Save to inventory
                      </button>
                    </div>
                  </div>
                </details>
              )}
            </form>
          )}

          <div className="min-h-24 flex-1 overflow-y-auto custom-scrollbar p-2 grid grid-cols-1 2xl:grid-cols-2 gap-2 content-start">
            {catalogError ? (
              <p role="alert" className="col-span-full p-3 text-xs text-rose-700 dark:text-rose-300">Products could not be loaded.</p>
            ) : (catalogLoading || loadedCatalogKey !== catalogKey) && (
              <p role="status" className="col-span-full p-3 text-xs text-slate-500 dark:text-slate-400">Loading products...</p>
            )}
            {filteredInventory.map(i => {
              const margin = i.sale_price - i.cost_price;
              const marginPercent = i.cost_price > 0 ? ((margin / i.cost_price) * 100).toFixed(0) : 0;
              const reservedQty = Number(i.reserved_stock || 0);
              const cartReservedQty = cartStockByItem.get(i.id) || 0;
              const availableQty = Math.max(0, Number(i.quantity || 0) - cartReservedQty);
              const stockLabel = availableQty <= 0 ? "Out of Stock" : availableQty <= 5 ? "Low Stock" : "Available";
              return (
              <div 
                key={i.id} 
                onClick={() => {
                  if (longPressTriggeredRef.current) {
                    longPressTriggeredRef.current = false;
                    return;
                  }
                  addItem(i);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    addItem(i);
                  }
                }}
                onMouseDown={() => startLongPress(i)}
                onMouseUp={cancelLongPress}
                onMouseLeave={cancelLongPress}
                onTouchStart={() => startLongPress(i)}
                onTouchEnd={cancelLongPress}
                onContextMenu={(e) => {
                  e.preventDefault();
                  openProductDetail(i);
                }}
                role="button"
                tabIndex={0}
                className="cursor-pointer bg-slate-50 hover:bg-indigo-50/40 dark:bg-black/20 dark:hover:bg-indigo-500/10 border border-slate-200 dark:border-white/5 hover:border-indigo-400 dark:hover:border-indigo-500/50 transition-all p-3 rounded-xl flex flex-col text-left group shadow-sm"
              >
                <div className="flex items-start justify-between gap-1.5">
                  <div className="font-bold text-slate-900 dark:text-slate-100 line-clamp-1 leading-tight group-hover:text-indigo-600 dark:group-hover:text-white text-xs">{i.name}</div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      openProductDetail(i);
                    }}
                    className="shrink-0 p-1 rounded-md border border-slate-200 dark:border-white/10 bg-white dark:bg-white/5 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                    title="View details"
                    aria-label={`View details for ${i.name}`}
                    onKeyDown={(event) => event.stopPropagation()}
                  >
                    <Info size={12} />
                  </button>
                </div>
                <div className="flex items-center justify-between mt-1 text-[10px]">
                  <span className="font-mono text-slate-500 truncate max-w-[100px]">{i.sku || 'No SKU'}</span>
                  <span className={`px-1.5 py-0.2 rounded font-bold text-[9px] ${stockLabel === "Available" ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300" : stockLabel === "Low Stock" ? "bg-amber-50 text-amber-800 dark:bg-amber-500/10 dark:text-amber-300" : "bg-rose-50 text-rose-700 dark:bg-rose-500/10 dark:text-rose-300"}`}>
                    {availableQty} in stock
                  </span>
                </div>
                <div className="mt-2 pt-1 border-t border-slate-200 dark:border-white/5 flex items-center justify-between">
                  <span className="text-xs font-black text-indigo-600 dark:text-indigo-400">LKR {i.sale_price.toLocaleString()}</span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      addItem(i);
                    }}
                    className="px-2 py-0.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-[10px] transition active:scale-95 shadow-sm"
                  >
                    + Add
                  </button>
                </div>
              </div>
            );
            })}
            {catalogActions}
            {filteredInventory.length === 0 && loadedCatalogKey === catalogKey && !catalogLoading && !catalogError && (
              <div className="col-span-2 flex flex-col items-center justify-center py-12 px-4 text-center">
                <PackageOpen size={24} className="text-slate-500 dark:text-slate-400 mb-1" />
                <div className="text-xs font-bold text-slate-700 dark:text-slate-300" role="status">{searchQuery.trim() || activeCategory !== "All" ? "No matching products" : "No products in this branch yet"}</div>
                {!searchQuery.trim() && activeCategory === "All" && (addCatalogProduct ? (
                  <button type="button" className="btn btn-secondary btn-sm mt-2" onClick={addCatalogProduct}>Add product</button>
                ) : <p className="mt-2 text-xs text-slate-600 dark:text-slate-300">Ask a manager to add products.</p>)}
              </div>
            )}
          </div>
        </div>

        {/* CENTER PANEL: BILLING WORKSPACE (50%) */}
        <div className="relative flex min-h-0 min-w-0 flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-white/10 dark:bg-slate-900/60 lg:row-span-2">
          <h2 className="shrink-0 border-b border-slate-200 px-3 py-2.5 text-sm font-bold dark:border-white/10">Cart{cartFeedback && <span role="status" className="ml-3 text-xs font-medium text-emerald-700 dark:text-emerald-300">{cartFeedback.text}</span>}</h2>

          {mode === "repair" && (
            <div className="p-3 bg-indigo-50 border-b border-indigo-200 dark:bg-indigo-900/20 dark:border-indigo-500/20 flex flex-wrap gap-2 items-center shrink-0">
               <Wrench size={16} className="text-indigo-600 dark:text-indigo-400" />
               <input 
                 ref={repairTicketRef}
                 className="min-w-[220px] bg-white border border-indigo-300 rounded-lg px-3 py-1.5 text-sm text-slate-900 placeholder:text-token-text-muted outline-none focus:border-indigo-500 dark:bg-black/40 dark:border-indigo-500/30 dark:text-white flex-1 shadow-sm"
                 placeholder="Link Repair Ticket No. (e.g. R-1001)"
                 value={repairTicketNo}
                 onChange={e => setRepairTicketNo(e.target.value)}
               />
               <button onClick={addLaborCharge} className="bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold px-4 py-2 rounded-lg transition-colors shadow-sm">
                 + Add Labor
               </button>
                <button onClick={loadRepairTicketToCart} className="bg-white hover:bg-slate-100 text-slate-700 text-xs font-bold px-3 py-2 rounded-lg transition-colors border border-slate-300 shadow-sm dark:bg-white/10 dark:hover:bg-white/20 dark:text-slate-200 dark:border-white/10">
                  Pull Ticket
                </button>
             </div>
          )}
          {mode === "reservation" && (
            <div className="p-3 bg-cyan-50 border-b border-cyan-200 dark:bg-cyan-900/20 dark:border-cyan-500/20 flex flex-wrap gap-2 items-center shrink-0">
               <Clock size={16} className="text-cyan-600 dark:text-cyan-300" />
               <input
                 ref={reservationRef}
                 className="min-w-[240px] bg-white border border-cyan-300 rounded-lg px-3 py-1.5 text-sm text-slate-900 placeholder:text-token-text-muted outline-none focus:border-cyan-500 dark:bg-black/40 dark:border-cyan-500/30 dark:text-white flex-1 shadow-sm"
                 placeholder="Reservation No. (e.g. RSV-2026-000001)"
                 value={reservationNo}
                 onChange={e => setReservationNo(e.target.value)}
               />
               <button onClick={loadReservationToCart} className="bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold px-4 py-2 rounded-lg transition-colors shadow-sm">
                 Load Reservation
               </button>
               <a href="/reservations" className="bg-white hover:bg-slate-100 text-slate-700 text-xs font-bold px-3 py-2 rounded-lg transition-colors border border-slate-300 shadow-sm dark:bg-white/10 dark:hover:bg-white/20 dark:text-slate-200 dark:border-white/10 inline-flex items-center">
                 Open Reservations
               </a>
            </div>
          )}
          {/* Cart Table Area */}
          <div className="min-h-40 flex-1 overflow-auto custom-scrollbar lg:min-h-0">
             {hasNegativeMargin && (
               <div className="sticky top-0 z-20 bg-rose-500/20 border-b-2 border-rose-500/50 p-2 flex items-center gap-2 text-rose-800 dark:text-rose-400 text-xs font-bold">
                 <AlertCircle size={14} /> Negative margin detected on one or more items
               </div>
             )}
             {cart.length > 0 && <div className="min-w-[465px]">
                <table className="w-full text-left border-collapse">
                   <thead className="sticky top-0 bg-slate-100 dark:bg-slate-950/80 backdrop-blur z-10 text-[10px] uppercase tracking-widest text-slate-500 border-b border-slate-200 dark:border-white/5">
                     <tr>
                       <th className="p-3 font-bold">Item Name</th>
                       <th className="p-3 font-bold text-center w-24">Qty</th>
                       <th className="p-3 font-bold text-right w-24">Price</th>
                       <th className="p-3 font-bold text-center w-24">Warranty</th>
                       <th scope="col" className="p-2 text-center font-bold">Discount</th>
                       <th className="p-3 font-bold text-right w-28">Total</th>
                       <th className="p-3 w-10"></th>
                     </tr>
                   </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-white/5">
                    {cart.map((c, idx) => {
                    const inv = catalogById.get(c.item_id) || c.inventorySnapshot;
                    const margin = inv ? (c.price - inv.cost_price) : 0;
                    const isNegativeMargin = !c.is_labor && margin < 0;
                    return (
                    <tr key={`${c.item_id}-${idx}`} onClick={() => { setSelectedCartIndex(idx); setTouchPadBuffer(String(c.quantity || "1")); }} className={`${cartFeedback?.id === c.item_id ? "bg-emerald-50 dark:bg-emerald-950/60" : ""} hover:bg-slate-100 dark:hover:bg-white/5 transition-colors group cursor-pointer ${selectedCartIndex === idx ? "bg-indigo-50/90 dark:bg-indigo-500/15 border-l-4 border-indigo-600 dark:border-indigo-400" : ""} ${isNegativeMargin ? "bg-rose-500/5" : ""} ${isTouchMode ? "py-3" : ""}`}>
                       <td className={`${isTouchMode ? "p-3.5" : "p-3"}`}>
                         <div className={`font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2 ${isTouchMode ? "text-base" : "text-sm"}`}>
                           {c.line_type === "manual_product" || c.is_manual ? (
                             <input
                               aria-label="Manual item description"
                               className="w-full min-w-20 rounded border border-slate-300 bg-transparent px-1 py-1 dark:border-white/15"
                               maxLength={200}
                               value={c.description ?? c.name}
                               onChange={(event) => {
                                 const description = event.target.value;
                                 setCart((lines) => lines.map((line) => line.item_id === c.item_id
                                   ? { ...line, name: description, description }
                                   : line));
                               }}
                             />
                           ) : c.name}
                           {isNegativeMargin && <AlertCircle size={16} className="text-rose-500 shrink-0" />}
                         </div>
                         <span className="mt-1 inline-block text-xs font-semibold text-slate-600 dark:text-slate-400">
                           {c.line_type === "manual_product" || c.is_manual ? "Manual" : String(c.line_type || "product").replaceAll("_", " ")}
                         </span>
                       </td>
                       <td className={`${isTouchMode ? "p-3.5" : "p-3"}`}>
                         <div className={`flex items-center justify-center bg-slate-100 dark:bg-black/40 border border-slate-300 dark:border-white/10 rounded-xl overflow-hidden shadow-sm ${isTouchMode ? "h-11" : ""}`}>
                           <button type="button" onClick={(e) => { e.stopPropagation(); stepQty(c.item_id, -1); }} className={`${isTouchMode ? "px-3.5 py-2 text-base" : "px-2 py-1.5"} text-slate-600 dark:text-slate-400 hover:text-slate-950 dark:hover:text-white hover:bg-slate-200 dark:hover:bg-white/10 transition active:scale-95`}><Minus size={isTouchMode ? 16 : 12}/></button>
                          <input 
                            type="number" 
                            className={`${isTouchMode ? "w-12 text-base" : "w-8 text-sm"} bg-transparent text-center font-black text-slate-900 dark:text-white outline-none no-spinners`} 
                            aria-label="Item quantity"
                            value={c.quantity}
                            onChange={(e) => updateItem(c.item_id, 'quantity', Math.max(1, Number(e.target.value)))}
                          />
                          <button type="button" onClick={(e) => { e.stopPropagation(); stepQty(c.item_id, 1); }} className={`${isTouchMode ? "px-3.5 py-2 text-base" : "px-2 py-1.5"} text-slate-600 dark:text-slate-400 hover:text-slate-950 dark:hover:text-white hover:bg-slate-200 dark:hover:bg-white/10 transition active:scale-95`}><Plus size={isTouchMode ? 16 : 12}/></button>
                        </div>
                      </td>
                      <td className={`${isTouchMode ? "p-3.5" : "p-3"}`}>
                        <input 
                          type="number" 
                          className={`w-full bg-transparent text-right font-black outline-none focus:bg-slate-100 dark:focus:bg-white/5 border border-transparent focus:border-slate-300 dark:focus:border-white/10 rounded-lg px-2 text-slate-900 dark:text-white ${isTouchMode ? "text-base py-1.5" : "text-sm"} ${isNegativeMargin ? "text-rose-600 dark:text-rose-400" : ""}`}
                          aria-label="Item unit price"
                          value={c.price}
                          onChange={(e) => updateItem(c.item_id, 'price', Math.max(0, Number(e.target.value)))}
                        />
                      </td>
                      <td className={`${isTouchMode ? "p-3.5" : "p-3"} text-center`}>
                        {c.is_labor ? (
                          <span className="text-xs text-slate-500">-</span>
                        ) : (
                          <div className={`inline-flex items-center gap-1 bg-slate-100 dark:bg-black/30 border border-slate-300 dark:border-white/10 rounded-lg px-2 py-1 ${isTouchMode ? "h-9" : ""}`}>
                            <input
                              type="number"
                              className={`bg-transparent ${isTouchMode ? "text-xs w-12" : "text-[10px] w-10"} text-center font-bold text-slate-800 dark:text-slate-200 outline-none`}
                              value={c.warranty_days}
                              onChange={(e) => updateItem(c.item_id, 'warranty_days', Number(e.target.value))}
                              title="Warranty in days"
                            />
                            <span className="text-[10px] text-slate-500 font-bold">d</span>
                          </div>
                        )}
                      </td>
                      <td className="p-2 text-center">{discountAction(c, idx)}</td>
                      <td className={`${isTouchMode ? "p-3.5 text-base" : "p-3 text-sm"} text-right tabular-nums font-black text-indigo-600 dark:text-indigo-300`}>
                        {roundMoney((c.price - (c.unitDiscount || 0)) * c.quantity).toLocaleString()}
                      </td>
                      <td className={`${isTouchMode ? "p-3.5" : "p-3"} text-right`}>
                        <button type="button" onClick={(e) => { e.stopPropagation(); removeItem(c.item_id); }} className="text-rose-500/60 hover:text-rose-600 dark:hover:text-rose-400 transition-colors p-2 rounded-xl hover:bg-rose-500/10 active:scale-95" title="Remove item">
                          <Trash2 size={isTouchMode ? 18 : 16} />
                        </button>
                      </td>
                    </tr>
                    );
                    })}
                  </tbody>
                </table>
              </div>}
              {cart.length === 0 && (
                <div className="h-full flex flex-col items-center justify-center px-6 pb-10 text-center">
                  <div className="mb-4 grid h-16 w-16 place-items-center rounded-2xl border border-indigo-400/20 bg-indigo-500/10 text-indigo-600 dark:text-indigo-300 shadow-lg shadow-indigo-500/10 dark:shadow-indigo-950/30">
                    <ShoppingBasket size={32} />
                  </div>
                  <p className="text-base font-bold text-slate-900 dark:text-slate-200">Cart is empty</p>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Scan a barcode, search products, or add a manual item.</p>
                  <div className="mt-4 flex flex-wrap justify-center gap-2 text-[10px] font-semibold text-slate-600 dark:text-slate-400">
                    <span className="rounded-full border border-slate-200 dark:border-white/10 bg-slate-100 dark:bg-white/5 px-2.5 py-1">F2 Search</span>
                    <span className="rounded-full border border-slate-200 dark:border-white/10 bg-slate-100 dark:bg-white/5 px-2.5 py-1">Enter Add item</span>
                  </div>
                </div>
              )}
           </div>

          {false && (
          <div className="shrink-0 bg-surface-ground dark:bg-slate-950 border-t border-token-border-subtle dark:border-white/10 p-4 shadow-[0_-10px_40px_rgba(0,0,0,0.5)]">
            <div className="grid grid-cols-1 2xl:grid-cols-2 gap-3 mb-4">
              
              <div className="space-y-3 min-w-0">
                <div className="flex items-center gap-2">
                  <User size={16} className="text-slate-500 shrink-0" />
                  {customerPickerTrigger}
                  <button onClick={() => setShowNewCustomerModal(true)} className="px-2.5 py-2 rounded-lg bg-surface-ground dark:bg-white/10 border border-token-border-subtle dark:border-white/10 text-[11px] font-bold hover:bg-slate-200 dark:hover:bg-white/20 whitespace-nowrap shrink-0">+New</button>
                </div>
                {customerId && (
                  <div className="rounded-lg border border-token-border-subtle dark:border-white/10 bg-surface-ground dark:bg-black/20 p-2">
                    <div className="flex items-center justify-between">
                      <p className="text-[10px] font-black uppercase tracking-widest text-slate-500">Available Advances</p>
                      <span className="text-[10px] font-bold text-emerald-700 dark:text-emerald-300">Applied: LKR {Math.round(appliedAdvanceTotal).toLocaleString()}</span>
                    </div>
                    {availableAdvances.length === 0 && (
                      <p className="text-[11px] text-slate-500 mt-2">No available advances.</p>
                    )}
                    {availableAdvances.length > 0 && (
                      <div className="space-y-1.5 mt-2 max-h-28 overflow-y-auto pr-1 custom-scrollbar">
                        {availableAdvances.map((row) => (
                          <div key={row.id} className="grid grid-cols-[1fr,72px,72px] gap-1 items-center">
                            <div className="min-w-0">
                              <div className="text-[10px] text-sky-700 dark:text-sky-300 font-bold truncate">{row.advance_number}</div>
                              <div className="text-[10px] text-slate-500 truncate">
                                Remaining: LKR {Math.round(Number(row.remaining_amount || 0)).toLocaleString()}
                              </div>
                            </div>
                            <input
                              type="number"
                              className="bg-surface-input border border-token-border-interactive rounded px-2 py-1 text-[11px] text-right"
                              min={0}
                              max={Number(row.remaining_amount || 0)}
                              value={selectedAdvanceMap[row.id] || ""}
                              onChange={(e) => {
                                const raw = Number(e.target.value || 0);
                                const value = Math.max(0, Math.min(raw, Number(row.remaining_amount || 0)));
                                setSelectedAdvanceMap((prev) => ({ ...prev, [row.id]: value || "" }));
                              }}
                            />
                            <button
                              className="rounded border border-token-border-subtle dark:border-white/10 bg-surface-ground dark:bg-white/5 py-1 text-[10px] font-bold text-token-text-secondary dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-white/10"
                              onClick={() => {
                                const maxAmount = Number(row.remaining_amount || 0);
                                setSelectedAdvanceMap((prev) => ({ ...prev, [row.id]: maxAmount }));
                              }}
                            >
                              Full
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
                {customerId && (
                  <div className="rounded-lg border border-cyan-500/20 bg-cyan-900/10 p-2">
                    <div className="flex items-center justify-between">
                      <p className="text-[10px] font-black uppercase tracking-widest text-cyan-200/80">Store Credits</p>
                      <span className="text-[10px] font-bold text-cyan-700 dark:text-cyan-300">Applied: LKR {Math.round(appliedStoreCreditTotal).toLocaleString()}</span>
                    </div>
                    {availableCredits.length === 0 && (
                      <p className="text-[11px] text-slate-500 mt-2">No available store credits.</p>
                    )}
                    {availableCredits.length > 0 && (
                      <div className="space-y-1.5 mt-2 max-h-24 overflow-y-auto pr-1 custom-scrollbar">
                        {availableCredits.map((row) => (
                          <div key={row.id} className="grid grid-cols-[1fr,68px,64px] gap-1 items-center">
                            <div className="min-w-0">
                              <div className="text-[10px] text-cyan-700 dark:text-cyan-300 font-bold truncate">{row.credit_number}</div>
                              <div className="text-[10px] text-slate-500 truncate">
                                Rem: LKR {Math.round(Number(row.remaining_amount || 0)).toLocaleString()}
                              </div>
                            </div>
                            <input
                              type="number"
                              className="bg-surface-input border border-cyan-500/20 rounded px-2 py-1 text-[11px] text-right"
                              min={0}
                              max={Number(row.remaining_amount || 0)}
                              value={selectedCreditMap[row.id] || ""}
                              onChange={(e) => {
                                const raw = Number(e.target.value || 0);
                                const value = Math.max(0, Math.min(raw, Number(row.remaining_amount || 0)));
                                setSelectedCreditMap((prev) => ({ ...prev, [row.id]: value || "" }));
                              }}
                            />
                            <button
                              className="rounded border border-cyan-400/20 bg-cyan-500/10 py-1 text-[10px] font-bold text-cyan-800 dark:text-cyan-200 hover:bg-cyan-500/20"
                              onClick={() => {
                                const maxAmount = Number(row.remaining_amount || 0);
                                setSelectedCreditMap((prev) => ({ ...prev, [row.id]: maxAmount }));
                              }}
                            >
                              Full
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {[...new Set([...tillMethods, "Store Credit", paymentMethod])].map(m => (
                    <button 
                      key={m}
                      onClick={() => setPaymentMethod(m)}
                      className={`py-2 rounded-lg text-[10px] font-bold uppercase tracking-wider border transition-all ${paymentMethod === m ? "bg-indigo-600/20 border-indigo-500 text-indigo-800 dark:text-indigo-300" : "bg-surface-ground dark:bg-black/20 border-token-border-subtle dark:border-white/10 text-slate-500 hover:text-slate-300 hover:border-white/20"}`}
                    >
                      {m === "Bank Transfer" ? "Bank" : m === "Store Credit" ? "Credit" : m}
                    </button>
                  ))}
                </div>
                  {paymentMethod === "Cash" && (
                  <div className="flex gap-2">
                    {[dueAfterCredits, 1000, 1500].map((amt, i) => (
                      <button
                        key={i}
                        onClick={() => setCashReceived(i === 0 ? Math.round(dueAfterCredits) : Math.round(amt))}
                        className="flex-1 rounded-md border border-token-border-subtle dark:border-white/10 bg-surface-ground dark:bg-white/5 py-1 text-[10px] font-bold text-token-text-secondary dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-white/10"
                      >
                        {i === 0 ? "Exact" : `${amt}`}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="space-y-2 min-w-0">
                <div className="bg-surface-ground dark:bg-black/20 border border-token-border-subtle dark:border-white/5 rounded-lg p-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Percent size={14} className="text-indigo-700 dark:text-indigo-300" />
                      <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">Discount</span>
                    </div>
                    <div className="flex items-center gap-1 rounded-md bg-white/5 p-0.5">
                      <button type="button" onClick={() => setDiscountMode('amount')} className={`px-2 py-0.5 text-[11px] font-bold rounded ${discountMode === 'amount' ? 'bg-indigo-500 text-white' : 'text-slate-700 dark:text-slate-300'}`}>
                        LKR
                      </button>
                      <button type="button" onClick={() => setDiscountMode('percent')} className={`px-2 py-0.5 text-[11px] font-bold rounded ${discountMode === 'percent' ? 'bg-indigo-500 text-white' : 'text-slate-700 dark:text-slate-300'}`}>
                        %
                      </button>
                    </div>
                  </div>
                  <div className="mt-2 flex items-center gap-2">
                    <input
                      aria-label={discountMode === 'percent' ? 'Discount percentage' : 'Discount amount in LKR'}
                      type="number"
                      className="flex-1 bg-transparent text-right text-sm font-bold outline-none"
                      placeholder={discountMode === 'percent' ? 'Enter % (max 35)' : 'Enter amount (LKR)'}
                      value={discountValue}
                      onChange={e => updateDiscountValue(e.target.value)}
                    />
                    {discountMode === 'percent' ? <span className="text-xs text-slate-500 dark:text-slate-400">%</span> : <span className="text-xs text-slate-500 dark:text-slate-400">LKR</span>}
                  </div>
                  <div className="mt-1 text-[11px]">
                    {discountError ? (
                      <span className="text-rose-700 dark:text-rose-400">{discountError}</span>
                    ) : (
                      <span className="text-slate-500">
                        {discountMode === 'percent' ? `Max discount ${Math.max(0, Math.floor(maxDiscountPercentAllowed))}%` : `Max discount LKR ${Math.round(maxDiscountAllowed)}`}
                      </span>
                    )}
                  </div>
                </div>
                {paymentMethod === "Cash" && (
                  <div className="flex items-center justify-between bg-surface-ground dark:bg-black/20 border border-token-border-subtle dark:border-white/5 rounded-lg px-3 py-1.5 focus-within:border-emerald-500/50">
                    <span className="text-xs text-slate-500 dark:text-slate-400 font-medium flex items-center gap-2"><Banknote size={12} /> <span className="font-semibold">Cash Given</span></span>
                    <input aria-label="Cash given amount" ref={cashInputRef} type="number" className="w-36 bg-transparent text-right text-sm font-bold text-emerald-700 dark:text-emerald-400 outline-none" placeholder="Enter amount or use quick buttons" value={cashReceived} onChange={e => setCashReceived(e.target.value)} />
                  </div>
                )}
                {paymentMethod === "Mixed" && (
                  <>
                    <div className="flex items-center justify-between bg-surface-ground dark:bg-black/20 border border-token-border-subtle dark:border-white/5 rounded-lg px-3 py-1.5">
                      <span className="text-xs text-slate-500 dark:text-slate-400 font-medium flex items-center gap-1"><Banknote size={12}/> Cash</span>
                      <input ref={cashInputRef} type="number" className="w-28 bg-transparent text-right text-sm font-bold text-emerald-700 dark:text-emerald-400 outline-none" placeholder="0" value={cashReceived} onChange={e => setCashReceived(e.target.value)} />
                    </div>
                    <div className="flex items-center justify-between bg-surface-ground dark:bg-black/20 border border-token-border-subtle dark:border-white/5 rounded-lg px-3 py-1.5">
                      <span className="text-xs text-slate-500 dark:text-slate-400 font-medium flex items-center gap-1"><CreditCard size={12}/> Card</span>
                      <input type="number" className="w-28 bg-transparent text-right text-sm font-bold text-sky-700 dark:text-sky-400 outline-none" placeholder="0" value={cardAmount} onChange={e => setCardAmount(e.target.value)} />
                    </div>
                    <div className={`text-right text-xs font-bold ${netRemaining <= 0 ? "text-emerald-700 dark:text-emerald-300" : "text-amber-700 dark:text-amber-300"}`}>
                      Remaining: LKR {Math.round(Math.max(0, netRemaining)).toLocaleString()}
                    </div>
                  </>
                )}
                {paymentFields}
                {paymentMethod === "Store Credit" && (
                  <div className="text-right text-xs font-bold text-cyan-700 dark:text-cyan-300">
                    Credit Applied: LKR {Math.round(appliedStoreCreditTotal).toLocaleString()} | Remaining Due: LKR {Math.round(dueAfterCredits).toLocaleString()}
                  </div>
                )}
              </div>
            </div>

            <div className="flex flex-wrap gap-2.5">
              <button onClick={clearCart} className="p-3 bg-rose-500/10 text-rose-800 dark:text-rose-400 hover:bg-rose-500/20 rounded-xl transition-colors shrink-0" title="Clear Cart (ESC)">
                <Trash2 size={20} />
              </button>
              <button onClick={printReceipt} disabled={!lastSale} className={`p-3 rounded-xl transition-colors shrink-0 ${lastSale ? 'bg-indigo-500/10 text-indigo-800 dark:text-indigo-400 hover:bg-indigo-500/20' : 'bg-white/5 text-slate-500 cursor-not-allowed'}`} title="Print Last Receipt (Ctrl+P)">
                <Printer size={20} />
              </button>
              {failedPrints.length > 0 && (
                <button
                  onClick={() => directPrintReceipt(failedPrints[0].sale)}
                  className="relative p-3 rounded-xl bg-amber-500/10 text-amber-800 dark:text-amber-300 hover:bg-amber-500/20 transition-colors shrink-0"
                  title={`Retry ${failedPrints.length} failed receipt print${failedPrints.length === 1 ? "" : "s"}`}
                >
                  <RefreshCw size={20} />
                  <span className="absolute -right-1 -top-1 min-w-4 rounded-full bg-amber-500 px-1 text-[10px] font-black text-slate-950">{failedPrints.length}</span>
                </button>
              )}
              <button onClick={suspendCurrentCart} className="p-3 rounded-xl transition-colors shrink-0 bg-surface-ground dark:bg-white/5 text-token-text-secondary dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-white/10 relative" title="Suspend Cart">
                <Save size={20} />
                {pendingSync && <span className="absolute top-1 right-1 w-2 h-2 bg-amber-400 rounded-full animate-pulse" title="Cart could not be saved on this device" />}
              </button>
              <button onClick={() => setShowSuspendPicker(true)} className="p-3 rounded-xl transition-colors shrink-0 bg-surface-ground dark:bg-white/5 text-token-text-secondary dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-white/10" title="Resume Cart">
                <FolderOpen size={20} />
              </button>
              <button 
                onClick={checkout} 
                disabled={checkoutDisabled}
                className={`w-full sm:flex-1 sm:min-w-[220px] font-black text-lg uppercase tracking-widest rounded-xl shadow-lg transition-all active:scale-[0.98] flex items-center justify-center gap-2 ${hasNegativeMargin ? "bg-slate-600/50 text-slate-500 dark:text-slate-400 cursor-not-allowed opacity-50" : "bg-gradient-to-r from-indigo-600 to-indigo-500 hover:from-indigo-500 hover:to-indigo-400 text-white shadow-indigo-900/50"}`}
                title={hasNegativeMargin ? "Fix negative margins before checkout" : "Complete Sale"}
              >
                {checkoutSubmitting ? "Recording sale…" : paymentAction || "Complete Sale"}
              </button>
            </div>
            {paymentMethod === "Cash" && cashReceived !== "" && (
              signedChange >= 0 ? (
                <div className="text-center mt-3 p-2 rounded-lg bg-emerald-500/10 border border-emerald-500/20">
                  <div className="text-xs text-emerald-300/70 font-medium mb-1">CHANGE TO RETURN</div>
                  <div className="text-lg font-black text-emerald-700 dark:text-emerald-400">LKR {change.toLocaleString()}</div>
                </div>
              ) : (
                <div className="text-center mt-3 p-2 rounded-lg bg-amber-600/10 border border-amber-600/20">
                  <div className="text-xs text-amber-300/70 font-medium mb-1">BALANCE DUE</div>
                  <div className="text-lg font-black text-amber-700 dark:text-amber-300">LKR {Math.abs(signedChange).toLocaleString()}</div>
                </div>
              )
            )}
            <div className="text-center mt-2 text-[9px] text-slate-500/70 space-y-1">
              <div>F2: Product Search | F3: Customer | F4: Payment | Ctrl+R: Repair | Ctrl+I: Invoice | Ctrl+P: Print</div>
              <div>Enter: Add first result | Ctrl+Enter: Checkout | Ctrl+Backspace/Delete: Remove line | Esc: Close modal</div>
            </div>
          </div>
          )}
        </div>

        {/* RIGHT PANEL: CHECKOUT RAIL + QUICK ACTIONS */}
        <div className="custom-scrollbar flex min-h-0 min-w-0 flex-col gap-3 lg:col-start-3 lg:row-start-1 lg:overflow-y-auto lg:rounded-t-2xl lg:border lg:border-b-0 lg:border-slate-200 lg:bg-white lg:dark:border-white/10 lg:dark:bg-slate-950">
          <div className="rounded-2xl border border-slate-200 dark:border-indigo-500/20 bg-white dark:bg-slate-950/95 p-3.5 space-y-4 lg:rounded-none lg:border-0 lg:bg-transparent lg:dark:bg-transparent">
            
            <h2 className="text-sm font-bold">Checkout</h2>
            <div className="space-y-3.5">

                {/* 1. CUSTOMER SELECTION */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[10px] uppercase font-bold tracking-widest text-slate-500 dark:text-slate-400">
                    <span className="flex items-center gap-1.5"><User size={12} className="text-indigo-600 dark:text-indigo-400" /> Customer</span>
                    {customerId && <span className="text-emerald-600 dark:text-emerald-400 text-[10px] lowercase font-medium">customer selected</span>}
                  </div>
                  <div className="flex items-center gap-2">
                    {customerPickerTrigger}
                    <button
                      type="button"
                      onClick={() => setShowNewCustomerModal(true)}
                      className="shrink-0 rounded-xl border border-indigo-200 dark:border-indigo-400/30 bg-indigo-50 dark:bg-indigo-500/10 px-2.5 py-2 text-[11px] font-bold text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-500/20 transition flex items-center gap-1"
                      title="Add new customer (Alt+N)"
                    >
                      +New <span className="text-[8px] opacity-70 bg-indigo-100 dark:bg-indigo-950 text-indigo-800 dark:text-indigo-300 px-1 py-0.5 rounded border border-indigo-300 dark:border-indigo-400/20">Alt+N</span>
                    </button>
                  </div>

                  {/* Customer Advances & Store Credits */}
                  {customerId && cart.length > 0 && (
                    <div className="grid grid-cols-1 gap-2 pt-1">
                      {/* Advances Card */}
                      <div className="rounded-xl border border-emerald-200 dark:border-emerald-500/20 bg-emerald-50 dark:bg-emerald-950/20 p-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-[10px] font-black uppercase tracking-widest text-emerald-800 dark:text-emerald-300">Advances</p>
                          <span className="text-[10px] font-bold text-emerald-800 dark:text-emerald-200 bg-emerald-100 dark:bg-emerald-500/20 px-2 py-0.5 rounded-full border border-emerald-300 dark:border-emerald-500/30">Applied: LKR {Math.round(appliedAdvanceTotal).toLocaleString()}</span>
                        </div>
                        {availableAdvances.length === 0 ? (
                          <p className="mt-1 text-[10px] text-slate-500">No available advances for this customer.</p>
                        ) : (
                          <div className="mt-2 max-h-24 space-y-1.5 overflow-y-auto pr-1 custom-scrollbar">
                            {availableAdvances.map((row) => (
                              <div key={row.id} className="grid grid-cols-[1fr,64px,52px] items-center gap-1">
                                <div className="min-w-0">
                                  <div className="truncate text-[10px] font-bold text-emerald-900 dark:text-emerald-200">{row.advance_number}</div>
                                  <div className="truncate text-[10px] text-slate-500 dark:text-slate-400">Rem: LKR {Math.round(Number(row.remaining_amount || 0)).toLocaleString()}</div>
                                </div>
                                <input
                                  type="number"
                                  className="rounded-lg border border-slate-300 dark:border-white/10 bg-white dark:bg-black/40 px-2 py-1 text-right text-[11px] text-slate-900 dark:text-white outline-none focus:border-emerald-400"
                                  min={0}
                                  max={Number(row.remaining_amount || 0)}
                                  value={selectedAdvanceMap[row.id] || ""}
                                  onChange={(e) => {
                                    const raw = Number(e.target.value || 0);
                                    const value = Math.max(0, Math.min(raw, Number(row.remaining_amount || 0)));
                                    setSelectedAdvanceMap((prev) => ({ ...prev, [row.id]: value || "" }));
                                  }}
                                />
                                <button
                                  type="button"
                                  className="rounded-lg border border-emerald-300 dark:border-emerald-400/30 bg-emerald-100 dark:bg-emerald-500/20 py-1 text-[10px] font-bold text-emerald-800 dark:text-emerald-200 hover:bg-emerald-200 dark:hover:bg-emerald-500/30 transition"
                                  onClick={() => {
                                    const maxAmount = Number(row.remaining_amount || 0);
                                    setSelectedAdvanceMap((prev) => ({ ...prev, [row.id]: maxAmount }));
                                  }}
                                >
                                  Full
                                </button>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      {/* Store Credits Card */}
                      <div className="rounded-xl border border-cyan-200 dark:border-cyan-500/20 bg-cyan-50 dark:bg-cyan-950/20 p-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-[10px] font-black uppercase tracking-widest text-cyan-800 dark:text-cyan-300">Store Credits</p>
                          <span className="text-[10px] font-bold text-cyan-800 dark:text-cyan-200 bg-cyan-100 dark:bg-cyan-500/20 px-2 py-0.5 rounded-full border border-cyan-300 dark:border-cyan-500/30">Applied: LKR {Math.round(appliedStoreCreditTotal).toLocaleString()}</span>
                        </div>
                        {availableCredits.length === 0 ? (
                          <p className="mt-1 text-[10px] text-slate-500">No available store credits.</p>
                        ) : (
                          <div className="mt-2 max-h-24 space-y-1.5 overflow-y-auto pr-1 custom-scrollbar">
                            {availableCredits.map((row) => (
                              <div key={row.id} className="grid grid-cols-[1fr,64px,52px] items-center gap-1">
                                <div className="min-w-0">
                                  <div className="truncate text-[10px] font-bold text-cyan-900 dark:text-cyan-200">{row.credit_number}</div>
                                  <div className="truncate text-[10px] text-slate-500 dark:text-slate-400">Rem: LKR {Math.round(Number(row.remaining_amount || 0)).toLocaleString()}</div>
                                </div>
                                <input
                                  type="number"
                                  className="rounded-lg border border-slate-300 dark:border-cyan-500/30 bg-white dark:bg-black/40 px-2 py-1 text-right text-[11px] text-slate-900 dark:text-white outline-none focus:border-cyan-400"
                                  min={0}
                                  max={Number(row.remaining_amount || 0)}
                                  value={selectedCreditMap[row.id] || ""}
                                  onChange={(e) => {
                                    const raw = Number(e.target.value || 0);
                                    const value = Math.max(0, Math.min(raw, Number(row.remaining_amount || 0)));
                                    setSelectedCreditMap((prev) => ({ ...prev, [row.id]: value || "" }));
                                  }}
                                />
                                <button
                                  type="button"
                                  className="rounded-lg border border-cyan-300 dark:border-cyan-400/30 bg-cyan-100 dark:bg-cyan-500/20 py-1 text-[10px] font-bold text-cyan-800 dark:text-cyan-200 hover:bg-cyan-200 dark:hover:bg-cyan-500/30 transition"
                                  onClick={() => {
                                    const maxAmount = Number(row.remaining_amount || 0);
                                    setSelectedCreditMap((prev) => ({ ...prev, [row.id]: maxAmount }));
                                  }}
                                >
                                  Full
                                </button>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>

                {cart.length > 0 && <>
                {/* 2. UNIFIED ORDER SUMMARY, DISCOUNT & DUE NOW CARD (COMPACT VIEWPORT) */}
                <div className="rounded-2xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-slate-900/60 p-3 shadow-sm space-y-2">
                  <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-400">
                    <span>Subtotal ({cart.reduce((sum, item) => sum + Number(item.quantity || 1), 0)} items)</span>
                    <span className="font-bold text-slate-900 dark:text-slate-200">LKR {subtotal.toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                  </div>

                  {/* Inline Discount Control */}
                  <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-200 dark:border-white/5">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-slate-700 dark:text-slate-300">
                      <Percent size={12} className="text-indigo-600 dark:text-indigo-400" />
                      <span>Discount</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <div className="flex items-center gap-0.5 rounded-lg bg-slate-200 dark:bg-black/50 p-0.5 border border-slate-300 dark:border-white/10">
                        <button
                          type="button"
                          onClick={() => setDiscountMode('percent')}
                          className={`px-1.5 py-0.5 text-[9px] font-black rounded transition ${discountMode === 'percent' ? 'bg-indigo-600 text-white shadow' : 'text-slate-600 dark:text-slate-400'}`}
                        >
                          %
                        </button>
                        <button
                          type="button"
                          onClick={() => setDiscountMode('amount')}
                          className={`px-1.5 py-0.5 text-[9px] font-black rounded transition ${discountMode === 'amount' ? 'bg-indigo-600 text-white shadow' : 'text-slate-600 dark:text-slate-400'}`}
                        >
                          LKR
                        </button>
                      </div>
                      <input
                        aria-label={discountMode === 'percent' ? 'Discount percentage' : 'Discount amount in LKR'}
                        type="number"
                        className="w-20 bg-white dark:bg-black/40 border border-slate-300 dark:border-white/10 rounded-lg px-2 py-0.5 text-right text-xs font-bold text-slate-900 dark:text-white outline-none focus:border-indigo-500"
                        placeholder={discountMode === 'percent' ? '0 %' : '0 LKR'}
                        value={discountValue}
                        onChange={e => updateDiscountValue(e.target.value)}
                      />
                    </div>
                  </div>

                  {itemDiscountTotal > 0 && <p className="text-xs">Item discounts: − LKR {itemDiscountTotal.toLocaleString()}</p>}
                  {discountAmount > 0 && (
                    <div className="flex items-center justify-between text-xs text-rose-600 dark:text-rose-400 font-semibold">
                      <span>Discount Applied</span>
                      <span>- LKR {discountAmount.toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                    </div>
                  )}

                  {Number(taxAmount || 0) > 0 && (
                    <div className="flex items-center justify-between text-xs text-sky-600 dark:text-sky-400 font-semibold">
                      <span>{shopRules.tax.name} {shopRules.tax.rate_percent}%</span>
                      <span>+ LKR {Number(taxAmount).toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                    </div>
                  )}

                  {(appliedAdvanceTotal > 0 || appliedStoreCreditTotal > 0) && (
                    <div className="grid grid-cols-2 gap-1.5 pt-1 text-[10px]">
                      {appliedAdvanceTotal > 0 && (
                        <div className="rounded-lg bg-emerald-50 dark:bg-black/40 px-2 py-1 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-500/20 flex justify-between">
                          <span>Advance:</span>
                          <strong>-LKR {Math.round(appliedAdvanceTotal).toLocaleString()}</strong>
                        </div>
                      )}
                      {appliedStoreCreditTotal > 0 && (
                        <div className="rounded-lg bg-cyan-50 dark:bg-black/40 px-2 py-1 text-cyan-800 dark:text-cyan-300 border border-cyan-200 dark:border-cyan-500/20 flex justify-between">
                          <span>Credit:</span>
                          <strong>-LKR {Math.round(appliedStoreCreditTotal).toLocaleString()}</strong>
                        </div>
                      )}
                    </div>
                  )}

                  {(appliedAdvanceTotal > 0 || appliedStoreCreditTotal > 0) && (
                    <div className="flex justify-between border-t border-slate-200 pt-2 text-xs dark:border-white/10">
                      <span>Total before credits and advances</span>
                      <strong>{grandTotal.toLocaleString("en-LK", { style: "currency", currency: "LKR" })}</strong>
                    </div>
                  )}
                </div>

                {/* 4. PAYMENT METHOD SELECTOR */}
                <div className="space-y-2">
                  <div className="text-[10px] uppercase font-bold tracking-widest text-slate-500 dark:text-slate-400 flex items-center justify-between">
                    <span>Payment Method</span>
                  </div>

                    <div className="grid grid-cols-3 sm:grid-cols-5 gap-1.5">
                      {[
                        { id: "Cash", label: "Cash", icon: Banknote, key: "F4" },
                        { id: "Card", label: "Card", icon: CreditCard, key: "F5" },
                        { id: "Bank Transfer", label: "Bank", icon: Landmark, key: "F6" },
                        { id: "Store Credit", label: "Credit", icon: Wallet, key: "F7" },
                        { id: "Mixed", label: "Mixed", icon: Layers, key: "F8" },
                      ].filter((item) => item.id === "Store Credit" || item.id === paymentMethod || tillMethods.includes(item.id)).map((item) => {
                        const IconComponent = item.icon;
                        const isActive = paymentMethod === item.id;
                        return (
                          <button
                            key={`rail-${item.id}`}
                            aria-pressed={isActive}
                            type="button"
                            onClick={() => setPaymentMethod(item.id)}
                            className={`flex items-center justify-center gap-1.5 rounded-xl border px-2 py-2 text-xs font-black transition-all shadow-sm ${
                              isActive
                                ? "border-indigo-500 bg-indigo-600 text-white shadow-lg shadow-indigo-600/30 ring-2 ring-indigo-400/40"
                                : "border-slate-300 dark:border-slate-800 bg-white dark:bg-slate-900/90 text-slate-700 dark:text-slate-200 hover:border-indigo-400 hover:text-indigo-600 dark:hover:text-white hover:bg-slate-50 dark:hover:bg-slate-850"
                            }`}
                          >
                            <IconComponent size={14} className={`stroke-[2.5] ${isActive ? "text-slate-900 dark:text-white" : "text-slate-500 dark:text-slate-400"}`} />
                            <span>{item.label}</span>
                          </button>
                        );
                      })}
                    </div>

                  {/* TOUCH NUMPAD & QUICK TENDER (VISIBLE IN TOUCH MODE) */}
                  {isTouchMode && (
                    <div className="rounded-2xl border border-indigo-200 dark:border-indigo-500/30 bg-slate-50 dark:bg-black/40 p-3 space-y-2.5 shadow-sm">
                      {/* Numpad Target Switcher */}
                      <div className="flex items-center justify-between gap-1 bg-slate-200/80 dark:bg-black/60 p-1 rounded-xl">
                        <button
                          type="button"
                          onClick={() => setTouchPadTarget("cash")}
                          className={`flex-1 py-1.5 px-2 rounded-lg text-xs font-black uppercase tracking-wider transition-all ${
                            touchPadTarget === "cash"
                              ? "bg-emerald-600 text-white shadow-md"
                              : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                          }`}
                        >
                          Cash In
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setTouchPadTarget("qty");
                            const cur = cart[selectedCartIndex];
                            if (cur) setTouchPadBuffer(String(cur.quantity || "1"));
                          }}
                          className={`flex-1 py-1.5 px-2 rounded-lg text-xs font-black uppercase tracking-wider transition-all ${
                            touchPadTarget === "qty"
                              ? "bg-indigo-600 text-white shadow-md"
                              : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                          }`}
                        >
                          Qty
                        </button>
                        <button
                          type="button"
                          onClick={() => setTouchPadTarget("discount")}
                          className={`flex-1 py-1.5 px-2 rounded-lg text-xs font-black uppercase tracking-wider transition-all ${
                            touchPadTarget === "discount"
                              ? "bg-rose-600 text-white shadow-md"
                              : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                          }`}
                        >
                          Disc
                        </button>
                      </div>

                      {/* Display readout of what's currently being typed */}
                      <div className="flex items-center justify-between px-3 py-2 rounded-xl bg-white dark:bg-black/60 border border-slate-200 dark:border-white/10 shadow-inner">
                        <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                          {touchPadTarget === "cash" ? "Cash Given" : touchPadTarget === "qty" ? `Qty (Item #${selectedCartIndex + 1})` : "Discount Value"}
                        </span>
                        <span className="text-xl font-black text-slate-900 dark:text-white">
                          {touchPadTarget === "cash"
                            ? (cashReceived !== "" ? `LKR ${Number(cashReceived).toLocaleString()}` : "0.00")
                            : touchPadTarget === "qty"
                            ? (touchPadBuffer || (cart[selectedCartIndex]?.quantity || 1))
                            : `${discountValue} ${discountMode === 'percent' ? '%' : 'LKR'}`}
                        </span>
                      </div>

                      {/* 4x4 Grid Numeric Keypad */}
                      <div className="grid grid-cols-4 gap-1.5">
                        {[
                          "7", "8", "9", "C",
                          "4", "5", "6", "DEL",
                          "1", "2", "3", "00",
                          ".", "0", "EXACT", "ENTER"
                        ].map((btnKey) => {
                          const isSpecial = btnKey === "C" || btnKey === "DEL";
                          return (
                            <button
                              key={`touch-pad-${btnKey}`}
                              type="button"
                              onClick={() => {
                                if (btnKey === "EXACT") {
                                  setCashReceived(Math.round(dueAfterCredits));
                                  setPaymentMethod("Cash");
                                } else if (btnKey === "ENTER") {
                                  if (touchPadTarget === "cash" && !checkoutDisabled && !hasCardTender) {
                                    checkout();
                                  } else {
                                    setTouchPadTarget("cash");
                                  }
                                } else {
                                  handleNumpadPress(btnKey);
                                }
                              }}
                              className={`h-11 rounded-xl font-black text-sm flex items-center justify-center transition-all active:scale-95 shadow-sm select-none ${
                                btnKey === "ENTER"
                                  ? "bg-indigo-600 hover:bg-indigo-500 text-white shadow-indigo-600/30 font-extrabold"
                                  : btnKey === "EXACT"
                                  ? "bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-extrabold"
                                  : isSpecial
                                  ? "bg-rose-100 hover:bg-rose-200 text-rose-700 dark:bg-rose-950/40 dark:hover:bg-rose-900/60 dark:text-rose-300"
                                  : "bg-white hover:bg-slate-100 dark:bg-slate-800/80 dark:hover:bg-slate-700 text-slate-900 dark:text-white border border-slate-200 dark:border-white/10 text-base"
                              }`}
                            >
                              {btnKey}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* DYNAMIC PAYMENT INPUTS */}
                  {paymentMethod === "Cash" && (
                    <div className="rounded-xl border border-emerald-200 dark:border-emerald-500/30 bg-emerald-50 dark:bg-emerald-950/20 p-3 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-emerald-800 dark:text-emerald-300 flex items-center gap-1.5 shrink-0">
                          <Banknote size={14} className="text-emerald-600 dark:text-emerald-400" /> Cash Received
                        </span>
                        <div className="relative">
                          <input
                            aria-label="Cash given amount"
                            ref={cashInputRef}
                            type="number"
                            className="w-32 bg-white dark:bg-black/60 border border-emerald-300 dark:border-emerald-500/40 rounded-lg px-2.5 py-1 text-right text-base font-black text-emerald-800 dark:text-emerald-300 outline-none focus:border-emerald-400 placeholder:text-token-text-muted "
                            placeholder="0.00"
                            value={cashReceived}
                            onChange={e => setCashReceived(e.target.value)}
                          />
                        </div>
                      </div>

                      {/* Quick Presets */}
                      <div className="grid grid-cols-3 gap-1.5 pt-1">
                        {(() => {
                          const exact = Number(dueAfterCredits.toFixed(2));
                          let presets = [exact];
                          if (exact > 0) {
                            let p1 = exact <= 500 ? 500 : exact <= 1000 ? 1000 : exact <= 2000 ? 2000 : Math.ceil(exact / 1000) * 1000;
                            let p2 = exact <= 1000 ? 2000 : exact <= 5000 ? 5000 : Math.ceil(exact / 5000) * 5000;
                            if (p1 <= exact) p1 = Math.ceil(exact / 500) * 500 + 500;
                            if (p2 <= p1) p2 = p1 + 1000;
                            presets = [exact, p1, p2];
                          } else {
                            presets = [0, 1000, 5000];
                          }
                          return presets.map((amt, i) => (
                            <button
                              key={`rail-cash-${i}`}
                              type="button"
                              onClick={() => setCashReceived(amt)}
                              className="rounded-lg border border-emerald-300 dark:border-emerald-500/25 bg-white dark:bg-emerald-500/10 py-1.5 text-[10px] font-bold text-emerald-800 dark:text-emerald-200 hover:bg-emerald-100 dark:hover:bg-emerald-500/25 transition shadow-sm"
                            >
                              {i === 0 ? "EXACT" : `LKR ${amt.toLocaleString()}`}
                            </button>
                          ));
                        })()}
                      </div>

                      {/* Change / Balance Banner */}
                      {cashReceived !== "" && (
                        signedChange >= 0 ? (
                          <div className="mt-2 rounded-lg border border-emerald-300 dark:border-emerald-500/40 bg-emerald-100/80 dark:bg-emerald-500/20 px-3 py-2 text-center shadow-inner">
                            <div className="text-[10px] font-black uppercase tracking-wider text-emerald-800 dark:text-emerald-300">CHANGE TO RETURN</div>
                            <div className="text-xl font-black text-emerald-900 dark:text-emerald-200 mt-0.5">LKR {change.toLocaleString()}</div>
                          </div>
                        ) : (
                          <div className="mt-2 rounded-lg border border-amber-300 dark:border-amber-500/40 bg-amber-100/80 dark:bg-amber-500/20 px-3 py-2 text-center shadow-inner">
                            <div className="text-[10px] font-black uppercase tracking-wider text-amber-800 dark:text-amber-300">BALANCE DUE</div>
                            <div className="text-xl font-black text-amber-900 dark:text-amber-200 mt-0.5">LKR {Math.abs(signedChange).toLocaleString()}</div>
                          </div>
                        )
                      )}
                    </div>
                  )}

                  {paymentMethod === "Mixed" && (
                    <div className="rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-black/40 p-3 space-y-2">
                      <div className="grid grid-cols-2 gap-2">
                        <label className="block space-y-1">
                          <span className="text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400">Cash Amount</span>
                          <input ref={cashInputRef} type="number" className="w-full rounded-lg border border-emerald-300 dark:border-emerald-500/30 bg-white dark:bg-black/50 px-2.5 py-1 text-sm font-bold text-emerald-800 dark:text-emerald-300 outline-none focus:border-emerald-400" value={cashReceived} onChange={e => setCashReceived(e.target.value)} />
                        </label>
                        <label className="block space-y-1">
                          <span className="text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400">Card Amount</span>
                          <input type="number" className="w-full rounded-lg border border-sky-300 dark:border-sky-500/30 bg-white dark:bg-black/50 px-2.5 py-1 text-sm font-bold text-sky-800 dark:text-sky-300 outline-none focus:border-sky-400" value={cardAmount} onChange={e => setCardAmount(e.target.value)} />
                        </label>
                      </div>
                      <div className={`text-right text-xs font-bold pt-1 ${netRemaining <= 0 ? "text-emerald-700 dark:text-emerald-300" : "text-amber-700 dark:text-amber-300"}`}>
                        {netRemaining <= 0 ? "Fully paid" : `Remaining due ${netRemaining.toLocaleString("en-LK", { style: "currency", currency: "LKR" })}`}
                        {mixedChange > 0 && (
                          <p>Change {mixedChange.toLocaleString("en-LK", { style: "currency", currency: "LKR" })}</p>
                        )}
                      </div>
                    </div>
                  )}

                  {paymentFields}

                </div>

                </>}

                {/* 6. SECONDARY QUICK ACTIONS TOOLBAR */}
                <div className="flex items-center justify-between gap-2 pt-1">
                  <div className="grid grid-cols-4 gap-2 flex-1">
                    <button
                      type="button"
                      onClick={clearCart}
                      className="py-2 px-2.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-300 dark:bg-rose-950/40 dark:hover:bg-rose-900/60 dark:text-rose-300 dark:border-rose-800/40 transition-colors shadow-sm flex items-center justify-center"
                      disabled={!cart.length}
                      title="Clear cart"
                      aria-label="Clear cart"
                    >
                      <Trash2 size={16} className="stroke-[2.5]" />
                    </button>
                    <button
                      type="button"
                      onClick={printReceipt}
                      disabled={!lastSale}
                      className={`py-2 px-2.5 rounded-xl border transition-colors shadow-sm flex items-center justify-center ${
                        lastSale
                          ? 'bg-indigo-50 border-indigo-300 text-indigo-700 hover:bg-indigo-100 dark:bg-indigo-950/40 dark:border-indigo-500/40 dark:text-indigo-300 dark:hover:bg-indigo-900/60'
                          : 'bg-slate-100 border-slate-200 text-slate-400 dark:bg-white/5 dark:border-white/10 dark:text-slate-500 cursor-not-allowed'
                      }`}
                      title="Print Last Receipt (Ctrl+P)"
                    >
                      <Printer size={16} className="stroke-[2.5]" />
                    </button>
                    <button
                      type="button"
                      onClick={suspendCurrentCart}
                      className="relative py-2 px-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-300 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 dark:border-white/10 transition-colors shadow-sm flex items-center justify-center"
                      title="Suspend Cart"
                    >
                      <Save size={16} className="stroke-[2.5]" />
                      {pendingSync && <span className="absolute top-1 right-1 w-2 h-2 bg-amber-400 rounded-full animate-pulse" title="Cart could not be saved on this device" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowSuspendPicker(true)}
                      className="py-2 px-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-300 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 dark:border-white/10 transition-colors shadow-sm flex items-center justify-center"
                      title="Resume Cart"
                    >
                      <FolderOpen size={16} className="stroke-[2.5]" />
                    </button>
                  </div>
                </div>

                {/* Keyboard Shortcut Summary */}
                <div className="text-center text-[9px] font-medium text-slate-400/80 pt-1 space-y-0.5">
                  <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-0.5">
                    <span><strong className="text-slate-700 dark:text-slate-300">F2</strong> Search</span>
                    <span>•</span>
                    <span><strong className="text-slate-700 dark:text-slate-300">F3</strong> Customer</span>
                    <span>•</span>
                    <span><strong className="text-slate-700 dark:text-slate-300">F4-F8</strong> Payments</span>
                    <span>•</span>
                    <span><strong className="text-slate-700 dark:text-slate-300">Ctrl+Enter</strong> Checkout</span>
                  </div>
                </div>

              </div>
          </div>

          {mode === "repair" && <div className="bg-white dark:bg-slate-900/40 backdrop-blur-md border border-slate-200 dark:border-white/5 rounded-2xl p-4 shadow-sm shrink-0">
            <h3 className="text-[10px] font-black uppercase tracking-widest text-slate-500 mb-3 flex items-center gap-2"><Wrench size={12}/> Repair Actions</h3>
            <div className="grid grid-cols-1 gap-2">
              <Link to="/repairs" className="bg-slate-100 hover:bg-slate-200 dark:bg-white/5 dark:hover:bg-white/10 border border-slate-200 dark:border-white/5 text-slate-800 dark:text-slate-200 rounded-lg p-2.5 text-xs font-semibold text-center transition-colors">New Repair Ticket</Link>
              <button onClick={() => setMode("repair")} className="bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-500/20 border border-indigo-200 dark:border-indigo-500/30 text-indigo-700 dark:text-indigo-300 rounded-lg p-2.5 text-xs font-semibold text-center transition-colors">Process Repair Payment</button>
            </div>
          </div>}

          {mode === "reservation" && <div className="bg-white dark:bg-slate-900/40 backdrop-blur-md border border-slate-200 dark:border-white/5 rounded-2xl p-4 shadow-sm shrink-0">
            <h3 className="text-[10px] font-black uppercase tracking-widest text-slate-500 mb-3 flex items-center gap-2"><Clock size={12}/> Reservation Tools</h3>
            <div className="grid grid-cols-1 gap-2">
              <button onClick={() => setMode("reservation")} className="bg-cyan-50 hover:bg-cyan-100 dark:bg-cyan-500/20 border border-cyan-200 dark:border-cyan-500/30 text-cyan-800 dark:text-cyan-200 rounded-lg p-2.5 text-xs font-semibold text-center transition-colors">Reservation Settlement</button>
              <Link to="/reservations" className="bg-slate-100 hover:bg-slate-200 dark:bg-white/5 dark:hover:bg-white/10 border border-slate-200 dark:border-white/5 text-slate-800 dark:text-slate-200 rounded-lg p-2.5 text-xs font-semibold text-center transition-colors">Open Reservations Module</Link>
              <Link to="/returns" className="bg-rose-50 hover:bg-rose-100 dark:bg-rose-500/20 border border-rose-200 dark:border-rose-500/30 text-rose-800 dark:text-rose-200 rounded-lg p-2.5 text-xs font-semibold text-center transition-colors">Returns / Exchanges</Link>
            </div>
          </div>}

          {mode !== "sale" && <div className="bg-white dark:bg-slate-900/40 backdrop-blur-md border border-slate-200 dark:border-white/5 rounded-2xl p-4 shadow-sm shrink-0">
            <h3 className="text-[10px] font-black uppercase tracking-widest text-slate-500 mb-3 flex items-center gap-2"><User size={12}/> Customer Actions</h3>
            <div className="grid grid-cols-1 gap-2">
              <Link to="/customers" className="bg-slate-100 hover:bg-slate-200 dark:bg-white/5 dark:hover:bg-white/10 border border-slate-200 dark:border-white/5 text-slate-800 dark:text-slate-200 rounded-lg p-2.5 text-xs font-semibold text-center transition-colors">Add New Customer</Link>
              <button onClick={() => setShowNewCustomerModal(true)} className="bg-slate-100 hover:bg-slate-200 dark:bg-white/5 dark:hover:bg-white/10 border border-slate-200 dark:border-white/5 text-slate-800 dark:text-slate-200 rounded-lg p-2.5 text-xs font-semibold text-center transition-colors">Quick Create Customer</button>
            </div>
          </div>}

          {lastSale && <div className="bg-white dark:bg-slate-900/40 backdrop-blur-md border border-slate-200 dark:border-white/5 rounded-2xl p-4 shadow-sm shrink-0">
            <h3 className="text-[10px] font-black uppercase tracking-widest text-slate-500 mb-3 flex items-center gap-2"><Printer size={12}/> Receipt Actions</h3>
            <div className="grid grid-cols-1 gap-2">
              <button onClick={printReceipt} className="bg-slate-100 hover:bg-slate-200 dark:bg-white/5 dark:hover:bg-white/10 border border-slate-200 dark:border-white/5 text-slate-800 dark:text-slate-200 rounded-lg p-2.5 text-xs font-semibold text-center transition-colors">Print Receipt</button>
              <button onClick={sendReceiptWhatsApp} className="bg-slate-100 hover:bg-slate-200 dark:bg-white/5 dark:hover:bg-white/10 border border-slate-200 dark:border-white/5 text-slate-800 dark:text-slate-200 rounded-lg p-2.5 text-xs font-semibold text-center transition-colors flex items-center justify-center gap-1"><MessageCircle size={12}/> WhatsApp</button>
              <button onClick={sendReceiptEmail} className="bg-slate-100 hover:bg-slate-200 dark:bg-white/5 dark:hover:bg-white/10 border border-slate-200 dark:border-white/5 text-slate-800 dark:text-slate-200 rounded-lg p-2.5 text-xs font-semibold text-center transition-colors flex items-center justify-center gap-1"><Mail size={12}/> Email</button>
            </div>
          </div>}

          <div className="bg-white dark:bg-slate-900/40 backdrop-blur-md border border-slate-200 dark:border-white/5 rounded-2xl p-4 shadow-sm shrink-0">
            <h3 className="text-[10px] font-black uppercase tracking-widest text-slate-500 mb-3 flex items-center gap-2"><Wallet size={12}/> Shift Snapshot</h3>
            <div className="space-y-2">
              <div className="flex justify-between text-xs"><span className="text-slate-500">Today's Sales</span><span className="font-bold text-slate-900 dark:text-slate-200">{cashierSummary.count}</span></div>
              <div className="flex justify-between text-xs"><span className="text-slate-500">Today's Revenue</span><span className="font-bold text-emerald-600 dark:text-emerald-300">LKR {Math.round(cashierSummary.total).toLocaleString()}</span></div>
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900/40 backdrop-blur-md border border-slate-200 dark:border-white/5 rounded-2xl p-4 shadow-sm shrink-0">
            <h3 className="text-[10px] font-black uppercase tracking-widest text-slate-500 mb-3 flex items-center gap-2"><AlertCircle size={12}/> Inventory Alerts</h3>
            <div className="space-y-2">
              <div className="flex justify-between text-xs">
                <span className="text-slate-500">Low Stock</span>
                <span className="font-bold text-amber-600 dark:text-amber-300">{inventoryAlerts.low.length}</span>
              </div>
              <div className="flex justify-between text-xs">
                <span className="text-slate-500">Out of Stock</span>
                <span className="font-bold text-rose-600 dark:text-rose-300">{inventoryAlerts.out.length}</span>
              </div>
              <div className="max-h-20 overflow-y-auto custom-scrollbar space-y-1 pr-1">
                {inventoryAlerts.low.slice(0, 3).map((row) => (
                  <div key={`low-${row.id}`} className="text-[10px] text-amber-700 dark:text-amber-200 truncate">{row.name} ({row.quantity})</div>
                ))}
                {inventoryAlerts.out.slice(0, 2).map((row) => (
                  <div key={`out-${row.id}`} className="text-[10px] text-rose-700 dark:text-rose-200 truncate">{row.name} (0)</div>
                ))}
                {inventoryAlerts.low.length === 0 && inventoryAlerts.out.length === 0 && (
                  <div className="text-[10px] text-slate-500">No critical alerts</div>
                )}
              </div>
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900/40 backdrop-blur-md border border-slate-200 dark:border-white/5 rounded-2xl p-3 shadow-sm shrink-0">
            <button
              type="button"
              onClick={() => setShowRecentSales((value) => !value)}
              className="flex w-full items-center justify-between gap-2 text-left"
            >
              <h3 className="text-[10px] font-black uppercase tracking-widest text-slate-500 flex items-center gap-2"><Clock size={12}/> Recent Sales</h3>
              <span className="rounded-md border border-slate-200 dark:border-white/10 bg-slate-100 dark:bg-white/5 px-2 py-1 text-[10px] font-bold text-slate-700 dark:text-slate-300">
                {showRecentSales ? "Hide" : "Show"}
              </span>
            </button>
            {showRecentSales && (
            <div className="mt-3 max-h-[280px] overflow-y-auto space-y-2 pr-1 custom-scrollbar">
              {(salesFetch.data || []).slice(0,10).map((s) => (
                <div key={s.id} className="bg-slate-50 dark:bg-black/20 border border-slate-200 dark:border-white/5 rounded-lg p-2.5 hover:bg-slate-100 dark:hover:bg-white/5 transition-colors cursor-default">
                  <div className="flex justify-between items-center mb-1">
                    <span className="text-xs font-bold text-slate-800 dark:text-slate-300">{s.invoice_no}</span>
                    <span className="text-xs font-black text-emerald-600 dark:text-emerald-400">{s.total.toLocaleString()}</span>
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="text-[10px] text-slate-500">{new Date(s.created_at).toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'})}</span>
                    <span className={`text-[9px] px-1.5 py-0.5 rounded font-bold uppercase ${s.payment_method === 'Cash' ? 'bg-emerald-50 dark:bg-green-500/10 text-emerald-700 dark:text-green-400 border border-emerald-200 dark:border-transparent' : 'bg-sky-50 dark:bg-sky-500/10 text-sky-700 dark:text-sky-400 border border-sky-200 dark:border-transparent'}`}>
                      {s.payment_method}
                    </span>
                  </div>
                  {!s.is_voided && !s.is_return && (
                    <div className="mt-2 grid grid-cols-4 gap-1">
                      <button onClick={(e) => { e.stopPropagation(); openReturnModal(s.id); }} className="w-full flex items-center justify-center gap-0.5 py-1 rounded bg-rose-50 hover:bg-rose-100 dark:bg-rose-500/10 dark:hover:bg-rose-500/20 text-rose-700 dark:text-rose-400 text-[9px] font-bold transition-colors border border-rose-200 dark:border-transparent">
                        <CornerUpLeft size={10} /> Return
                      </button>
                      <button onClick={(e) => { e.stopPropagation(); quickReprint(s.id); }} className="w-full flex items-center justify-center gap-0.5 py-1 rounded bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-500/10 dark:hover:bg-indigo-500/20 text-indigo-700 dark:text-indigo-300 text-[9px] font-bold transition-colors border border-indigo-200 dark:border-transparent">
                        <Printer size={10} /> Print
                      </button>
                      <button onClick={(e) => { e.stopPropagation(); shareRecentSaleWhatsApp(s); }} className="w-full flex items-center justify-center gap-0.5 py-1 rounded bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-500/10 dark:hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 text-[9px] font-bold transition-colors border border-emerald-200 dark:border-transparent">
                        <Share2 size={10} /> Share
                      </button>
                      <button onClick={(e) => { e.stopPropagation(); voidSale(s); }} className="w-full flex items-center justify-center gap-0.5 py-1 rounded bg-amber-50 hover:bg-amber-100 dark:bg-amber-500/10 dark:hover:bg-amber-500/20 text-amber-800 dark:text-amber-300 text-[9px] font-bold transition-colors border border-amber-200 dark:border-transparent">
                        Void
                      </button>
                    </div>
                  )}
                  {s.is_voided && <div className="mt-2 text-center text-[9px] font-bold text-amber-700 dark:text-amber-400 uppercase">Voided</div>}
                  {s.is_return && <div className="mt-2 text-center text-[9px] font-bold text-rose-500 uppercase">Refunded</div>}
                </div>
              ))}
            </div>
            )}
          </div>

        </div>

      </div>
        {mode !== "return" && (
          <footer aria-label="Checkout actions" className="pos-checkout-bar flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white p-3 dark:border-white/10 dark:bg-slate-950 lg:col-start-3 lg:row-start-2 lg:flex-col lg:items-stretch lg:rounded-t-none lg:bg-indigo-50 lg:dark:bg-indigo-950">
            {cart.length > 0 && (
              <div className="flex grow items-baseline justify-between gap-2 text-sm font-semibold">
                <span>{appliedAdvanceTotal > 0 || appliedStoreCreditTotal > 0 ? "Due now" : "Total"}</span>
                <strong className="tabular-nums">{dueAfterCredits.toLocaleString("en-LK", { style: "currency", currency: "LKR" })}</strong>
              </div>
            )}
            {paymentNotice}
            {checkoutHint && <span className="text-xs text-slate-700 dark:text-slate-300">{checkoutHint}</span>}
            <button className="btn btn-primary min-h-10 w-full sm:w-auto lg:w-full" type="button" onClick={checkout} disabled={checkoutDisabled}>
              <ShoppingCart size={16} aria-hidden="true" />
              {checkoutSubmitting ? "Recording sale..." : !cart.length ? "Add items to begin"
                : paymentAction || (dueAfterCredits > 0 ? `Pay ${dueAfterCredits.toLocaleString("en-LK", { style: "currency", currency: "LKR" })}`
                : "Complete sale")}
            </button>
          </footer>
        )}
        </div>
      )}

      {/* RETURN MODAL */}
      <AppModal open={Boolean(discountLine)} onClose={() => setItemDiscount(null)} title="Item discount" panelClassName="!max-w-sm">
        {discountLine && (
          <form className="space-y-3 p-5" onSubmit={(event) => {
            event.preventDefault();
            if (!invalidDiscount) applyItemDiscount(previewUnit);
          }}>
            <p className="font-semibold">{discountLine.name}</p>
            <label className="block text-sm">Discount type
              <Select value={itemDiscount.percent ? "percent" : "amount"}
                onChange={(event) => setItemDiscount({ ...itemDiscount, percent: event.target.value === "percent", value: "" })}>
                <option value="amount">LKR per unit</option>
                <option value="percent">Percentage</option>
              </Select>
            </label>
            <label className="block text-sm">Discount value
              <Input type="number" min="0" max={itemDiscount.percent ? 100 : undefined} step="0.01" value={itemDiscount.value}
                onChange={(event) => setItemDiscount({ ...itemDiscount, value: event.target.value })} />
            </label>
            <p role="status" className="text-sm">LKR {roundMoney(discountLine.price - previewUnit).toLocaleString()} each · LKR {previewSavings.toLocaleString()} savings</p>
            {invalidDiscount && <p role="alert" className="text-xs text-rose-700 dark:text-rose-300">This line allows up to LKR {itemDiscountLimit(discountLine).toLocaleString()} off.</p>}
            <div className="flex justify-end gap-2">
              {discountLine.unitDiscount > 0 && <button type="button" className="btn btn-secondary btn-sm" onClick={() => applyItemDiscount(0)}>Remove discount</button>}
              <button type="submit" className="btn btn-primary btn-sm" disabled={invalidDiscount}>Apply discount</button>
            </div>
          </form>
        )}
      </AppModal>

      <AppModal
        open={!!productDetail}
        onClose={() => closeProductDetail()}
        title="Product Details"
        panelClassName="!max-w-lg"
      >
        {productDetail && (
          <>
            <div className="min-h-0 flex-1 overflow-y-auto custom-scrollbar p-4 grid grid-cols-1 sm:grid-cols-[120px_1fr] gap-4">
              <div className="h-[120px] rounded-xl border border-token-border-subtle dark:border-white/10 bg-surface-ground dark:bg-black/30 grid place-items-center overflow-hidden">
                <ProductImage
                  imageUrl={productDetail.image_url}
                  className="h-full w-full object-contain"
                  fallback={
                    <div className="flex flex-col items-center text-slate-500">
                      <ImageOff size={26} aria-hidden="true" />
                      <span className="mt-1 text-[10px]">No image available</span>
                    </div>
                  }
                />
              </div>
              <div className="space-y-2">
                <p className="text-base font-bold leading-tight">{productDetail.name || "Unnamed Product"}</p>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <MetaItem label="Category" value={productDetail.category || "-"} />
                  <MetaItem label="Supplier" value={getSupplierName(productDetail)} />
                  <MetaItem label="SKU" value={productDetail.sku || "-"} mono />
                  <MetaItem label="Barcode" value={productDetail.barcode || "-"} mono />
                  <MetaItem label="Available stock" value={String(detailAvailable)} />
                  <MetaItem label="Shop warranty" value={Number(productDetail.shop_warranty_days || productDetail.warranty_days) > 0 ? `${productDetail.shop_warranty_days || productDetail.warranty_days} days` : "No warranty listed"} />
                  <MetaItem label="Serial Tracking" value={productDetail.has_serials ? "Enabled" : "Disabled"} />
                </div>
                <div className="grid grid-cols-2 gap-2 pt-1">
                  <div className="rounded-lg border border-token-border-subtle dark:border-white/10 bg-surface-ground dark:bg-black/30 px-3 py-2">
                    <p className="text-[10px] uppercase tracking-wider text-slate-500">Cost Price</p>
                    <p className="text-sm font-bold text-token-text-primary">LKR {Number(productDetail.cost_price || 0).toLocaleString()}</p>
                  </div>
                  <div className="rounded-lg border border-indigo-500/30 bg-indigo-500/10 px-3 py-2">
                    <p className="text-[10px] uppercase tracking-wider text-indigo-700 dark:text-indigo-300">Selling Price</p>
                    <p className="text-sm font-black text-indigo-700 dark:text-indigo-300">LKR {Number(productDetail.sale_price || 0).toLocaleString()}</p>
                  </div>
                </div>
                <div className={`rounded-lg border px-3 py-2 ${(productDetail.sale_price - productDetail.cost_price) < 0 ? "border-rose-500/30 bg-rose-500/10" : "border-emerald-500/30 bg-emerald-500/10"}`}>
                  <p className="text-[10px] uppercase tracking-wider text-slate-600 dark:text-slate-300">Margin</p>
                  <p className={`text-base font-black ${(productDetail.sale_price - productDetail.cost_price) < 0 ? "text-rose-700 dark:text-rose-400" : "text-emerald-700 dark:text-emerald-400"}`}>
                    LKR {(productDetail.sale_price - productDetail.cost_price).toLocaleString()} ({productDetail.cost_price > 0 ? (((productDetail.sale_price - productDetail.cost_price) / productDetail.cost_price) * 100).toFixed(1) : 0}%)
                  </p>
                </div>
              </div>
            </div>
            <div className="p-4 border-t border-token-border-subtle dark:border-white/10 bg-surface-ground dark:bg-black/20 flex gap-2">
              <button
                onClick={() => {
                  addItem(productDetail);
                  closeProductDetail(!detailHasVariants);
                }}
                disabled={!detailHasVariants && detailAvailable <= 0}
                className="flex-1 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold py-2.5 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {detailHasVariants ? "Select variant" : detailAvailable <= 0 ? "Out of stock" : "Add to cart"}
              </button>
              <button onClick={() => closeProductDetail()} className="px-4 rounded-xl bg-surface-ground dark:bg-white/5 hover:bg-slate-200 dark:hover:bg-white/10 text-token-text-secondary dark:text-slate-200 font-bold py-2.5">
                Close
              </button>
            </div>
          </>
        )}
      </AppModal>

      <AppModal
        open={showSuspendPicker}
        onClose={() => setShowSuspendPicker(false)}
        title="Suspended Carts"
        panelClassName="max-w-lg"
      >
            <div className="flex-1 overflow-y-auto custom-scrollbar p-3 space-y-2">
              {!suspendedCarts.length && <p className="text-sm text-slate-500 text-center py-8">No suspended carts</p>}
              {suspendedCarts.map((s) => (
                <button key={s.token} onClick={() => resumeSuspendedCart(s.token)} className="w-full text-left rounded-xl border border-token-border-subtle dark:border-white/10 bg-surface-ground dark:bg-white/[0.03] p-3 hover:bg-slate-200 dark:hover:bg-white/[0.06]">
                  <div className="flex justify-between text-sm font-bold text-slate-700 dark:text-slate-200">
                    <span>{s.label || s.token}</span>
                    <span>{s.cart.length} items</span>
                  </div>
                  <div className="flex justify-between text-xs text-slate-500 mt-1">
                    <span>{new Date(s.created_at).toLocaleString()}</span>
                    <span>{s.server_backed ? "Synced" : "This terminal"}</span>
                  </div>
                </button>
              ))}
            </div>
      </AppModal>

      <AppModal
        open={showSaleCompleteModal}
        onClose={closeSaleCompleteModal}
        title={lastSale?.awaiting_confirmation ? "Checking sale status" : lastSale?.is_offline ? "Sale saved on this workstation" : lastSale?.pendingTransfer ? "Transfer awaiting verification" : (COMPLETED_LABELS[lastSale?.completed]?.title || "Sale completed")}
        panelClassName="max-w-md border-indigo-400/40"
        footer={
          <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
            <button
              type="button"
              onClick={closeSaleCompleteModal}
              className="w-full rounded-xl bg-surface-ground dark:bg-white/5 px-4 py-2 text-sm font-bold text-token-text-secondary dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-white/10 transition-colors"
            >
              Done
            </button>
          </div>
        }
      >
        <div className="space-y-4 p-4">
          <div className="rounded-3xl border border-emerald-300 dark:border-emerald-500/20 bg-emerald-50 dark:bg-emerald-500/10 p-4 text-center">
            <div className="mx-auto mb-2 h-12 w-12 rounded-full bg-emerald-100 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 grid place-items-center">
              <Check size={24} />
            </div>
            <p className="text-sm font-bold uppercase tracking-[0.24em] text-emerald-800 dark:text-emerald-300">{lastSale?.is_offline ? "Sync pending" : (COMPLETED_LABELS[lastSale?.completed]?.title || "Sale recorded")}</p>
            <p className="mt-2 text-lg font-black text-slate-900 dark:text-white">{lastSale?.awaiting_confirmation ? "The server response was interrupted. Do not take payment again." : lastSale?.is_offline ? "This sale will sync when the server is reachable." : lastSale?.pendingTransfer ? "Transfer saved. Verify the funds before recording it as received." : (COMPLETED_LABELS[lastSale?.completed]?.text || "Sale completed successfully")}</p>
          </div>

          <div className="rounded-2xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-slate-950/80 p-4">
            <div className="grid gap-2 text-sm text-slate-700 dark:text-slate-300">
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500">Invoice No</span>
                <span className="font-semibold text-slate-900 dark:text-white">{lastSale?.invoice_no || lastSale?.sale_id || lastSale?.id}</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500">Customer</span>
                <span className="font-semibold text-slate-900 dark:text-white">{lastSale?.customer_name || lastSale?.customer?.name || "Walk-in Customer"}</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500">{COMPLETED_LABELS[lastSale?.completed]?.amount || "Total"}</span>
                <span className="font-semibold text-slate-900 dark:text-white">LKR {Math.round(lastSale?.total || lastSale?.grand_total || 0).toLocaleString()}</span>
              </div>
            </div>
          </div>

          {lastSale?.is_offline ? (
            <div className="flex flex-wrap gap-2">
              <Link className="rounded-xl border px-3 py-2" to="/sync-recovery">Check sync status</Link>
              {!lastSale.awaiting_confirmation && <button type="button" className="rounded-xl border px-3 py-2" onClick={printReceipt}>Print offline receipt</button>}
            </div>
          ) : <>
          {lastSale?.customer?.phone || lastSale?.customer_phone ? (
            <div className="rounded-2xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-black/20 p-3 text-sm text-slate-700 dark:text-slate-300">
              <p className="font-semibold text-slate-800 dark:text-slate-200">Send invoice to:</p>
              <p className="mt-1 text-sm font-medium text-slate-900 dark:text-white">{lastSale?.customer?.phone || lastSale?.customer_phone}</p>
            </div>
          ) : (
            <div className="rounded-2xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-black/20 p-3 text-sm text-slate-700 dark:text-slate-300">
              <p className="font-semibold text-slate-800 dark:text-slate-200">No customer contact available.</p>
              <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">You can print the bill or add the customer for later digital delivery.</p>
            </div>
          )}

          <div className="grid gap-2">
            {(lastSale?.customer?.phone || lastSale?.customer_phone) ? (
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={sendReceiptWhatsApp}
                  className="flex items-center justify-center gap-2 rounded-2xl bg-emerald-500 px-3 py-3 text-xs font-black uppercase tracking-wider text-slate-900 shadow-lg shadow-emerald-500/10 transition hover:bg-emerald-400"
                >
                  <MessageCircle size={15} /> Send secure receipt
                </button>
                <button
                  type="button"
                  onClick={shareOnWhatsAppWeb}
                  className="flex items-center justify-center gap-2 rounded-2xl bg-emerald-500/20 border border-emerald-500/40 px-3 py-3 text-xs font-black uppercase tracking-wider text-emerald-800 dark:text-emerald-300 transition hover:bg-emerald-500/30"
                >
                  <Share2 size={15} /> Share Web
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={shareOnWhatsAppWeb}
                className="flex items-center justify-center gap-2 rounded-2xl bg-emerald-500/20 border border-emerald-500/40 px-4 py-3 text-xs font-black uppercase tracking-wider text-emerald-800 dark:text-emerald-300 transition hover:bg-emerald-500/30"
              >
                <Share2 size={15} /> Share on WhatsApp Web
              </button>
            )}
            <button
              type="button"
              onClick={printReceipt}
              disabled={!lastSale}
              className="flex items-center justify-center gap-2 rounded-2xl bg-surface-ground dark:bg-white/5 px-4 py-3 text-sm font-black uppercase tracking-[0.12em] text-token-text-secondary dark:text-slate-100 transition hover:bg-slate-200 dark:hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Printer size={16} /> Print Invoice
            </button>
            <button
              type="button"
              onClick={sendReceiptEmail}
              disabled={!lastSale}
              className="flex items-center justify-center gap-2 rounded-2xl bg-sky-500/10 px-4 py-3 text-sm font-black uppercase tracking-[0.12em] text-sky-800 dark:text-sky-200 transition hover:bg-sky-500/20 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Mail size={16} /> Email Invoice
            </button>
            <button
              type="button"
              onClick={viewInvoice}
              className="flex items-center justify-center gap-2 rounded-2xl bg-surface-ground dark:bg-white/5 px-4 py-3 text-sm font-black uppercase tracking-[0.12em] text-token-text-secondary dark:text-slate-100 transition hover:bg-slate-200 dark:hover:bg-white/10"
            >
              <Eye size={16} /> View Invoice
            </button>
            {!lastSale?.customer?.phone && (
              <button
                type="button"
                onClick={() => {
                  setShowNewCustomerModal(true);
                  closeSaleCompleteModal();
                }}
                className="flex items-center justify-center gap-2 rounded-2xl bg-amber-500/10 px-4 py-3 text-sm font-black uppercase tracking-[0.12em] text-amber-800 dark:text-amber-200 transition hover:bg-amber-500/20"
              >
                <Plus size={16} /> Add Customer
              </button>
            )}
          </div>
          </>}

        </div>
      </AppModal>

      {customerPickerOpen && (
        <CustomerPicker
          selectedId={customerId}
          onClose={() => setCustomerPickerOpen(false)}
          onSelect={(customer) => {
            if (customer) rememberCustomer(customer);
            setCustomerId(customer ? String(customer.id) : "");
            setCustomerPickerOpen(false);
            requestAnimationFrame(() => barcodeRef.current?.focus());
          }}
          onAdd={hasPermission("customers.create") ? (phone) => {
            setNewCustomer((draft) => ({ ...draft, phone }));
            setCustomerPickerOpen(false);
            setShowNewCustomerModal(true);
          } : undefined}
        />
      )}

      <AppModal
        open={showNewCustomerModal}
        onClose={closeQuickCustomer}
        closeOnEscape={!creatingCustomer}
        title="Add customer"
        panelClassName="!max-w-[440px]"
        headerClassName="items-center !px-5"
      >
        <form onSubmit={createCustomerQuick} className="px-5 py-4">
          <div className="space-y-3">
            {[
              { name: "name", label: "Name", required: true, autoComplete: "name" },
              { name: "phone", label: "Phone", required: true, type: "tel", autoComplete: "tel", placeholder: "077 123 4567 or +94 77 123 4567" },
              { name: "email", label: "Email", type: "email", autoComplete: "email" },
              { name: "address", label: "Address", autoComplete: "street-address" },
            ].map(({ name, label, required, ...inputProps }) => (
              <div key={name}>
                <label htmlFor={`pos-customer-${name}`} className="mb-1.5 block text-sm font-medium">
                  {label} {!required && <span className="text-xs font-normal text-token-text-muted">(optional)</span>}
                </label>
                <Input
                  {...inputProps}
                  id={`pos-customer-${name}`}
                  name={name}
                  required={required}
                  disabled={creatingCustomer}
                  className="min-h-10"
                  value={newCustomer[name]}
                  onChange={(event) => {
                    const value = event.target.value;
                    setNewCustomer((current) => ({ ...current, [name]: value }));
                    if (name === "phone") setMatchingCustomers([]);
                    setQuickCustomerError("");
                  }}
                />
              </div>
            ))}
          </div>
          {quickCustomerError && (
            <p role="alert" className="mt-3 text-sm text-rose-700 dark:text-rose-300">{quickCustomerError}</p>
          )}
          {matchingCustomers.length > 0 && (
            <div className="mt-4 space-y-2 rounded-xl border border-indigo-200 p-3 dark:border-indigo-500/40">
              <p role="status" className="text-sm font-semibold">This phone number belongs to an existing customer.</p>
              {matchingCustomers.map((customer) => (
                <button
                  key={customer.id}
                  type="button"
                  onClick={() => attachQuickCustomer(customer)}
                  className="w-full rounded-lg border border-token-border-interactive px-3 py-2 text-left text-sm hover:bg-slate-100 dark:hover:bg-white/10"
                >
                  <span className="block font-semibold">{customer.name}</span>
                  <span className="block text-xs text-token-text-muted">{customer.phone} · Attach existing customer</span>
                </button>
              ))}
            </div>
          )}
          <div className="mt-4 flex flex-wrap justify-end gap-2 border-t border-token-border-subtle pt-4">
            <button type="button" onClick={closeQuickCustomer} disabled={creatingCustomer} className="btn btn-secondary btn-md h-10 !py-0 !normal-case">
              Cancel
            </button>
            <button type="submit" disabled={creatingCustomer || matchingCustomers.length > 0} className="btn btn-primary btn-md h-10 !py-0 !normal-case">
              {creatingCustomer ? "Creating customer…" : "Create & attach"}
            </button>
          </div>
        </form>
      </AppModal>

      {/* CASHIER SHIFT & DRAWER FLOAT RECONCILIATION MODAL */}
      <ShiftModal
        open={shiftModalOpen}
        branchLabel={shiftBranchLabel}
        onClose={() => setShiftModalOpen(false)}
        currentShift={currentShiftData}
        onShiftUpdated={fetchShiftStatus}
      />

      {/* FASHION SIZE x COLOR MATRIX VARIANT SELECTOR */}
      <VariantMatrixModal
        isOpen={isMatrixOpen}
        onClose={() => setIsMatrixOpen(false)}
        masterItem={matrixItem}
        onSelectVariant={(variantItem) => {
          addItem(variantItem);
          setIsMatrixOpen(false);
        }}
      />

    </div>
  );
}

function MetaItem({ label, value, mono = false }) {
  return (
    <div className="rounded-lg border border-token-border-subtle dark:border-white/10 bg-surface-ground dark:bg-black/20 px-2.5 py-2">
      <p className="text-[10px] uppercase tracking-wider text-slate-500">{label}</p>
      <p className={`mt-0.5 text-xs text-slate-700 dark:text-slate-200 ${mono ? "font-mono" : ""}`}>{value}</p>
    </div>
  );
}
