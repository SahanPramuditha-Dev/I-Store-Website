import { DropdownPanel } from "../components/Dropdown";
import { useEffect, useMemo, useRef, useState, useCallback } from "react";
import api from "../lib/api";
import { runWithApproval } from "../lib/approvalFlow";
import { buildOfflineReceiptHtml, printHtmlDocument } from "../lib/printBridge";
import { useFetch } from "../hooks/useFetch";
import { useStoreProfile } from "../hooks/useStoreProfile";
import { Input, Select } from "../components/UI";
import { Barcode, Clock, CreditCard, ImageOff, PauseCircle, Percent, Printer } from "lucide-react";
import { useFeedback } from "../components/FeedbackProvider";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import AppModal from "../components/layout/AppModal";
import { ShiftModal } from "../components/ShiftModal";
import VariantMatrixModal from "../components/pos/VariantMatrixModal";
import CustomerPicker from "../components/pos/CustomerPicker";
import ReturnExchangePanel from "../components/pos/ReturnExchangePanel";
import SaleScreen from "../components/pos/SaleScreen";
import { HeldSalesDialog, ManualItemDialog, RecentSalesDialog, SaleDoneDialog } from "../components/pos/SaleDialogs";
import { ReceiptShareModal } from "../components/ReceiptShareModal";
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
  const [customerPickerOpen, setCustomerPickerOpen] = useState(false);
  const paymentRefInputRef = useRef(null);
  const repairTicketRef = useRef(null);
  const reservationRef = useRef(null);
  const suspendedCartStorageKey = `pos_suspended_carts:${localStorage.getItem("username") || "anonymous"}`;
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
  const salesFetch = useFetch(`/pos/sales?page_size=500&date_from=${localDateFrom}`);
  const { hasCapability } = useCapabilities();
  // Browser online events do not catch a reachable Wi-Fi router with an
  // unreachable POS service. Confirm the active (normally local) backend so
  // checkout can choose the offline queue before a cashier waits for timeout.
  const { isOnline: backendReachable } = useNetworkStatus({ ping: true, pingInterval: 10_000 });
  const hasRepairs = hasCapability("repairs_management");
  const repairsFetch = useFetch(hasRepairs && mode === "repair" ? '/repairs?page_size=100' : null); // To link tickets
  const reservationsFetch = useFetch(mode === "reservation" ? '/product-reservations' : null);

  const { identity: shop } = useStoreProfile();
  const [activeCategory, setActiveCategory] = useState("All");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedCartIndex, setSelectedCartIndex] = useState(-1);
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
  const [customerId, setCustomerId] = useState(savedDraft.customerId ?? "");
  // "Credit" is paying later. It needs a customer, so it falls away with them.
  const paymentMethod = (chosenMethod === "Credit" && !customerId ? null : chosenMethod) ?? shopRules.default_payment_method;
  const payLater = paymentMethod === "Credit";
  const [customerOwes, setCustomerOwes] = useState(0);
  const [loyalty, setLoyalty] = useState(null);
  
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
  const [shareSale, setShareSale] = useState(null);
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

  // Credits are used in order and stop at the bill total, also when the sale gets smaller afterwards.
  const spendCredits = (rows, chosen, limit, idKey) => {
    let left = roundMoney(limit);
    return rows.flatMap((row) => {
      const amount = roundMoney(Math.max(0, Math.min(Number(chosen[row.id] || 0), Number(row.remaining_amount || 0), left)));
      left = roundMoney(left - amount);
      return amount > 0 ? [{ [idKey]: row.id, amount }] : [];
    });
  };
  const sumOf = (rows) => roundMoney(rows.reduce((sum, row) => sum + row.amount, 0));
  const selectedAdvances = spendCredits(availableAdvances, selectedAdvanceMap, grandTotal, "advance_payment_id");
  const appliedAdvanceTotal = sumOf(selectedAdvances);
  const dueAfterAdvances = Math.max(0, grandTotal - appliedAdvanceTotal);
  const selectedStoreCredits = spendCredits(availableCredits, selectedCreditMap, dueAfterAdvances, "store_credit_id");
  const appliedStoreCreditTotal = sumOf(selectedStoreCredits);

  const dueAfterCredits = useMemo(
    () => Math.max(0, dueAfterAdvances - appliedStoreCreditTotal),
    [dueAfterAdvances, appliedStoreCreditTotal]
  );

  const change = useMemo(() => {
    if (!paid || paymentMethod !== "Cash") return 0;
    return Math.max(0, Number(cashReceived || 0) - dueAfterCredits);
  }, [cashReceived, dueAfterCredits, paid, paymentMethod]);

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
      setQuickAddOpen(false);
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

  // A quotation opened with "Sell it" becomes the sale, at the prices that were promised.
  const quoteParam = searchParams.get("quote");
  const loadedQuoteRef = useRef(null);
  useEffect(() => {
    if (!quoteParam || loadedQuoteRef.current === quoteParam) return;
    loadedQuoteRef.current = quoteParam;
    void (async () => {
      try {
        const { data } = await api.get(`/quotations/${quoteParam}`);
        if (cart.length && !await confirm("Replace this sale?", "The items in the current sale will be removed. Put it on hold first if you still need it.")) return;
        clearCart();
        setMode("sale");
        setCustomerId(data.customer_id ? String(data.customer_id) : "");
        setDiscountMode("amount");
        setDiscountValue(data.discount_amount || 0);
        setCart(data.lines.map((line, index) => ({
          item_id: line.product?.id || `manual-${quoteParam}-${index}`, name: line.name, description: line.name, quote_id: data.id,
          quantity: line.quantity, price: line.price, is_labor: false, unit_of_measure: "pcs",
          ...(line.product ? {
            line_type: String(line.product.category || "").toLowerCase().includes("spare") ? "spare_part" : "product",
            warranty_days: line.product.warranty_days, inventorySnapshot: { ...line.product, quantity: line.product.stock.available },
          } : { line_type: "manual_product", is_manual: true, warranty_days: 0 }),
        })));
        const short = data.lines.filter((line) => line.product && line.quantity > line.product.stock.available).map((line) => line.name);
        if (short.length) toast(`Not enough in stock: ${short.join(", ")}.`, "warning");
      } catch (error) {
        toast(error.userMessage || "The quotation could not be opened.", "error");
      } finally {
        setSearchParams((current) => { const next = new URLSearchParams(current); next.delete("quote"); return next; }, { replace: true });
      }
    })();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quoteParam]);

  function makeQuotation() {
    const customer = (customersFetch.data || []).find((row) => String(row.id) === String(customerId));
    navigate("/quotations", { state: { quote: {
      customer: customer ? { id: customer.id, name: customer.name, phone: customer.phone } : null, discount_amount: discountAmount || "",
      lines: cart.map((line) => ({
        item_id: Number.isInteger(Number(line.item_id)) ? Number(line.item_id) : null, name: line.name, quantity: line.quantity,
        price: roundMoney(line.price - (line.unitDiscount || 0)),
      })),
    } } });
  }

  // Only as many points as this sale needs become store credit.
  const pointsFor = loyalty?.can_use ? Math.max(loyalty.min_points, Math.min(loyalty.points, Math.ceil(dueAfterCredits / loyalty.point_value))) : 0;
  const usePoints = async () => {
    const worth = pointsFor * loyalty.point_value;
    if (!await confirm(`Use ${pointsFor} points?`, `They become LKR ${worth.toLocaleString("en-LK")} of store credit for this customer. This cannot be turned back into points.`)) return;
    try {
      const { data } = await api.post(`/loyalty/${customerId}/use`, { points: pointsFor });
      setLoyalty(data);
      setAvailableCredits((rows) => [...rows, data.store_credit]);
      setSelectedCreditMap((chosen) => ({ ...chosen, [data.store_credit.id]: data.store_credit.remaining_amount }));
    } catch (error) {
      toast(error.userMessage || "The points could not be used.", "error");
    }
  };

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
        setLoyalty(data?.loyalty || null);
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
      if (showNewCustomerModal || customerPickerOpen || itemDiscount || quickAddOpen || showRecentSales || showSaleCompleteModal || shareSale) return;
      if (e.target?.closest?.(".touch-pos-keypad")) return;
      if (e.key === "F2") { e.preventDefault(); barcodeRef.current?.focus(); return; }
      if (e.key === "F3") { e.preventDefault(); setCustomerPickerOpen(true); return; }
      if (e.key === "F4") {
        e.preventDefault();
        if (paymentMethod === "Cash" || paymentMethod === "Mixed") {
          setCashReceived(dueAfterCredits);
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
        if (showSuspendPicker) setShowSuspendPicker(false);
        return;
      }
      if (e.key === "/" && !["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName)) { e.preventDefault(); barcodeRef.current?.focus(); }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b") { e.preventDefault(); barcodeRef.current?.focus(); }
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") { e.preventDefault(); checkout(); }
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
        const activeItem = cart[selectedCartIndex] || cart[cart.length - 1];
        if (activeItem && (e.key === "+" || e.key === "=")) {
          e.preventDefault();
          stepQty(activeItem.item_id, 1);
        }
        if (activeItem && e.key === "-") {
          e.preventDefault();
          stepQty(activeItem.item_id, -1);
        }
        if (cart[selectedCartIndex] && e.key === "Delete") {
          e.preventDefault();
          removeItem(cart[selectedCartIndex].item_id);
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
    quickAddOpen,
    showRecentSales,
    showSaleCompleteModal,
    shareSale,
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
      repairTicketNo, reservationNo, selectedAdvanceMap, selectedCreditMap,
    });
    setPendingSync(!saved);
  }, [draftKey, checkoutSubmitting, cart, customerId, paymentMethod, mode, discountMode,
    discountValue, paid, cashReceived, cardAmount, bankTransferAmount,
    paymentReference, repairTicketNo, reservationNo, selectedAdvanceMap, selectedCreditMap]);

  // Enter in the search box: a barcode or SKU is added at once, a name when it leaves only one product.
  const submitSearch = async () => {
    const code = searchQuery.trim();
    setBarcodeFeedback("");
    if (!code) return;
    const scanInput = barcodeRef.current;
    const finishScan = () => {
      setLastBarcodeReadAt(new Date());
      setSearchQuery((current) => current.trim() === code ? "" : current);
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
    if (loadedCatalogKey === catalogKey && catalogRows.length === 1) {
      addItem(catalogRows[0]);
      finishScan();
      return;
    }
    setBarcodeFeedback(loadedCatalogKey === catalogKey && catalogRows.length ? "Choose the product below."
      : backendReachable ? "No product has this code or name." : "This product isn’t saved on this computer.");
  };

  const addItem = (i, initialQty = null) => {
    // If product has variants and matrix capability is active, open matrix picker
    if (i.variants && i.variants.length > 0 && (hasCapability("variants_matrix") || hasCapability("size_color_variants"))) {
      setMatrixItem(i);
      setIsMatrixOpen(true);
      return;
    }

    setBarcodeFeedback("");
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

  // An emptied or replaced sale starts with every line closed.
  useEffect(() => { if (!cart.length) setSelectedCartIndex(-1); }, [cart.length]);

  const removeItem = (id) => {
    setCart(prev => prev.filter(i => i.item_id !== id));
    setSelectedCartIndex(-1);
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

  const clearCart = () => {
    setCustomerId("");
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
        label: null,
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
      toast("The server cannot be reached. The sale is kept on this computer.", "warning");
    }
    setSuspendedCarts((prev) => [suspended, ...prev.filter((row) => row.token !== suspended.token)]);
    clearCart();
    toast("The sale is on hold. Bring it back with On hold at the top.", "success");
  };

  const resumeSuspendedCart = async (token) => {
    const found = suspendedCarts.find((c) => c.token === token);
    if (!found) return;
    if (cart.length && !await confirm("Replace this sale?", "The items in the current sale will be removed. Put it on hold first if you still need it.")) return;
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
    toast("The sale is back.", "success");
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
    if (payLater && Number(cashReceived || 0) >= dueAfterCredits && dueAfterCredits > 0) {
      return setPaymentError("The customer pays everything now. Choose Cash instead of Later.");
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
        payment_method: payLater && Number(cashReceived) > 0 ? "Cash" : paymentMethod,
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
        cash_amount: paymentMethod === "Mixed" || payLater ? Number(cashReceived || 0) : undefined,
        card_amount: paymentMethod === "Mixed" ? Number(cardAmount || 0) : undefined,
        bank_transfer_amount: paymentMethod === "Mixed" ? (pendingTransfer ? 0 : Number(bankTransferAmount || 0)) : undefined,
        pending_transfer_amount: pendingTransfer && paymentMethod === "Mixed" ? Number(bankTransferAmount) : undefined,
        paid: pendingTransfer || (payLater && dueAfterCredits > 0) ? false : paid,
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
          customer_name: customerId ? (customersFetch.data || []).find((row) => String(row.id) === String(customerId))?.name : undefined,
          awaiting_confirmation: backendReachable,
        };
      }
      setLastSale({ ...sale, pendingTransfer, change: paymentMethod === "Mixed" ? mixedChange : change });
      setShowSaleCompleteModal(true);
      const quotes = [...new Set(cart.map((line) => line.quote_id).filter(Boolean))];
      if (!sale.is_offline) quotes.forEach((id) => api.post(`/quotations/${id}/status`, { status: "sold", sale_id: sale.id || sale.sale_id }).catch(() => toast("The sale is saved, but its quotation is still marked as open.", "warning")));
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

  const creditRow = (rows, used, setChosen, name, number) => rows.map((row) => {
    const spent = used.find((entry) => Object.values(entry)[0] === row.id)?.amount || 0;
    const available = Number(row.remaining_amount || 0);
    return {
      key: `${name}-${row.id}`, label: `${name} ${row[number] || ""}`.trim(), available, used: spent,
      toggle: () => setChosen((chosen) => ({ ...chosen, [row.id]: chosen[row.id] ? "" : available })),
    };
  });
  const customerCredits = [
    ...creditRow(availableAdvances, selectedAdvances, setSelectedAdvanceMap, "Advance", "advance_number"),
    ...creditRow(availableCredits, selectedStoreCredits, setSelectedCreditMap, "Store credit", "credit_number"),
  ].filter((credit) => credit.available > 0);
  if (pointsFor > 0 && dueAfterCredits > 0) customerCredits.push({ key: "points", label: `${loyalty.points} loyalty points`, available: loyalty.worth, used: 0, toggle: usePoints });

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
  const paymentAction = payLater && dueAfterCredits > 0 ? "Save, to be paid later" : dueAfterCredits > 0 && hasCardTender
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
            <p className="text-token-text-muted">Add a receiving account in Settings, Money and tax.</p>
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
            Sale
          </button>
          {hasRepairs && (
            <button
              type="button"
              className={`app-subnav-item${mode === "repair" ? " is-active" : ""}`}
              aria-pressed={mode === "repair"}
              onClick={() => setMode("repair")}
            >
              Repair bill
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
            Return or exchange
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
              <button type="button" onClick={() => setShiftModalOpen(true)} title={currentShiftData ? `Shift ${currentShiftData.recon_code}` : undefined} className="btn btn-secondary btn-sm">
                <span className={`size-2.5 rounded-full ${currentShiftData ? "bg-emerald-500" : "bg-amber-500"}`} aria-hidden="true" />
                {currentShiftData ? "Shift open" : "Open a shift"}
              </button>
            </>
          ) : (
            <>
              <span role="status" className="text-xs">{shiftStatus === "loading" ? "Checking shift…" : "Shift status unavailable"}</span>
              {shiftStatus === "unavailable" && <button type="button" className="btn btn-secondary btn-sm"
                onClick={() => { setShiftStatus("loading"); fetchShiftStatus(); }}>Retry</button>}
            </>
          )}

          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setShowSuspendPicker(true)}>
            <PauseCircle size={15} aria-hidden="true" /> On hold{suspendedCarts.length > 0 && <strong className="rounded-full bg-indigo-600 px-1.5 text-xs text-white">{suspendedCarts.length}</strong>}
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setShowRecentSales(true)}>
            <Clock size={15} aria-hidden="true" /> Sales today
          </button>
          {failedPrints.length > 0 && (
            <button type="button" className="btn btn-secondary btn-sm text-amber-800 dark:text-amber-200" onClick={() => directPrintReceipt(failedPrints[0].sale)}>
              <Printer size={15} aria-hidden="true" /> Print again ({failedPrints.length})
            </button>
          )}

          <details className="relative">
            <summary className="btn btn-secondary btn-sm cursor-pointer list-none">
              This till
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
              <label className="flex items-center gap-2 py-1">
                <input type="checkbox" checked={autoPrint} onChange={(event) => setAutoPrint(event.target.checked)} /> Print every receipt without asking
              </label>
              <p className="text-token-text-muted">F2 search, F3 customer, F4 exact cash, Ctrl+Enter pay</p>
            </DropdownPanel>
          </details>
        </div>
      </div>

      {/* THE SALE */}
      {mode === "return" ? (
        <ReturnExchangePanel initialInvoice={returnInvoice} onComplete={handleReturnComplete} />
      ) : (
        <SaleScreen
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
          paymentMethods={customerId ? [...tillMethods, "Credit"] : tillMethods}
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
          setSearchQuery={(text) => { setBarcodeFeedback(""); setSearchQuery(text); }}
          cartFeedback={cartFeedback}
          barcodeNotice={barcodeNotice}
          paymentNotice={paymentNotice}
          paymentFields={paymentFields}
          paymentAction={paymentAction}
          searchRef={barcodeRef}
          onSearchEnter={submitSearch}
          onAddManualItem={() => setQuickAddOpen(true)}
          onHold={suspendCurrentCart}
          onQuote={mode === "sale" ? makeQuotation : undefined}
          credits={customerCredits}
          customerPickerTrigger={customerPickerTrigger}
          openProductDetail={openProductDetail}
          onNewCustomer={() => setShowNewCustomerModal(true)}
        />
      )}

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

      <HeldSalesDialog open={showSuspendPicker} onClose={() => setShowSuspendPicker(false)} sales={suspendedCarts} onResume={resumeSuspendedCart} />
      <ManualItemDialog
        open={quickAddOpen} onClose={() => setQuickAddOpen(false)} form={quickAddForm} onChange={handleQuickAddChange} onSubmit={submitQuickAdd}
        saving={quickAddLoading} canSave={canSaveManualInventory} categories={quickAddCategoryOptions} nameRef={quickAddDescriptionRef}
      />
      <RecentSalesDialog
        open={showRecentSales} onClose={() => setShowRecentSales(false)} sales={salesFetch.data || []}
        onView={(sale) => navigate(`/invoice/${sale.id}`)}
        onPrint={(sale) => quickReprint(sale.id)}
        onSend={(sale) => { setShowRecentSales(false); setShareSale(sale); }}
        onReturn={(sale) => { setShowRecentSales(false); openReturnModal(sale.id); }}
        onVoid={(sale) => { setShowRecentSales(false); void voidSale(sale); }}
      />
      <SaleDoneDialog
        sale={lastSale} open={showSaleCompleteModal} onClose={closeSaleCompleteModal} onPrint={printReceipt} onView={viewInvoice}
        onSend={() => { closeSaleCompleteModal(); setShareSale(lastSale); }}
        onInstalments={() => navigate(`/instalments?invoice=${lastSale.sale_id || lastSale.id}`)} autoPrint={autoPrint} onAutoPrint={setAutoPrint}
      />
      {shareSale && <ReceiptShareModal isOpen onClose={() => setShareSale(null)} invoice={{ ...shareSale, id: shareSale.id || shareSale.sale_id, customer_name: shareSale.customer_name || shareSale.customer?.name, customer_phone: shareSale.customer_phone || shareSale.customer?.phone }} />}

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
