import PhotoCamera from "../components/PhotoCamera";
import { ActionDropdown } from "../components/Dropdown";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import api, { API_BASE_URL } from "../lib/api";
import { isApprovalRequiredError, runWithApproval } from "../lib/approvalFlow";
import { openPrintCenter } from "../lib/printCenter";
import { useCachedQuery } from "../hooks/useCachedQuery";
import { useShopRules } from "../hooks/useShopRules";
import { apiService } from "../lib/apiService";
import { AppTableEmptyRow, AppTableHead, AppTableShell, Badge, Button, ErrorState, KpiCard, Loading, Select, SearchableSelect, StatusBadge } from "../components/UI";
import AppDrawer from "../components/layout/AppDrawer";
import AppModal from "../components/layout/AppModal";
import { downloadCsv, downloadPdf } from "../lib/tableUtils";
import { MenuItem } from "@mui/material";
import {
  AlertTriangle,
  Barcode,
  Boxes,
  Edit2,
  Eye,
  Grid3X3,
  Layers,
  List,
  MoreHorizontal,
  Package,
  Plus,
  Printer,
  Search,
  ShieldCheck,
  Trash2,
  Wand2,
  Sparkles,
  ChevronDown,
} from "lucide-react";
import { useFeedback } from "../components/FeedbackProvider";
import { useCapabilities } from "../context/CapabilityContext";
import { isUsed, movementLabel } from "../lib/stockMovements";

const BarcodeStickerModal = lazy(() =>
  import("../components/BarcodeStickerModal").then(({ BarcodeStickerModal }) => ({ default: BarcodeStickerModal }))
);

const LOW_STOCK_THRESHOLD = 5;
const RECENT_DAYS = 30;
const QUICK_FILTERS = ["Low Stock", "Out of Stock", "Spare Parts", "Fast Moving", "Recently Added"];

const currency = (value) => `LKR ${Number(value || 0).toLocaleString()}`;
const parseDate = (value) => {
  const dt = new Date(value || "");
  return Number.isNaN(dt.getTime()) ? null : dt;
};

const isRecent = (value, days = RECENT_DAYS) => {
  const dt = parseDate(value);
  if (!dt) return false;
  return Date.now() - dt.getTime() <= days * 24 * 60 * 60 * 1000;
};

export default function Inventory() {
  const location = useLocation();
  const navigate = useNavigate();
  const { toast, confirm, prompt } = useFeedback();
  const { hasCapability } = useCapabilities();

  const [query, setQuery] = useState("");
  const [quickFilter, setQuickFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("All");
  const [categoryFilter, setCategoryFilter] = useState("All");
  const [supplierFilter, setSupplierFilter] = useState("All");
  const [productTypeFilter, setProductTypeFilter] = useState("All");
  const [sortBy, setSortBy] = useState("updated");
  const [savedViews, setSavedViews] = useState(() => {
    try {
      const views = JSON.parse(localStorage.getItem("estore.inventory.views") || "[]");
      return Array.isArray(views) ? views : [];
    } catch {
      return [];
    }
  });
  const [showAdvancedFilters, setShowAdvancedFilters] = useState(false);
  const [showAIRestockModal, setShowAIRestockModal] = useState(false);
  const [aiRestockPlan, setAiRestockPlan] = useState(null);
  const [loadingAIRestock, setLoadingAIRestock] = useState(false);

  const fetchAIRestockPlan = async () => {
    setLoadingAIRestock(true);
    setShowAIRestockModal(true);
    try {
      const res = await api.get("/api/ai/inventory-forecast");
      setAiRestockPlan(res.data);
    } catch (err) {
      toast("Failed to generate AI restock plan", "error");
    } finally {
      setLoadingAIRestock(false);
    }
  };

  const [viewMode, setViewMode] = useState("list");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const searchRef = useRef(null);

  const routeFilters = new URLSearchParams(location.search);
  const brandFilter = routeFilters.get("brand");
  const masterFilter = routeFilters.get("master");

  const [inventoryItems, setInventoryItems] = useState([]);
  const [totalCount, setTotalCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const [showAddModal, setShowAddModal] = useState(false);

  const [detailsDrawer, setDetailsDrawer] = useState(false);

  const { data: movementsData, refetch: refreshMovements } = useCachedQuery(
    "inventory-movements",
    () => api.get("/inventory/movements?limit=100").then((res) => res.data || []),
    { enabled: detailsDrawer || quickFilter === "Fast Moving" }
  );

  const movements = movementsData || [];
  const getFastMovingItemIds = useMemo(() => {
    const consumed = {};
    for (const row of movements) {
      if (isUsed(row.movement_type)) {
        consumed[row.item_id] = (consumed[row.item_id] || 0) + Math.abs(Number(row.quantity || 0));
      }
    }
    return new Set(
      Object.entries(consumed)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 6)
        .map(([id]) => Number(id))
    );
  }, [movements]);

  const fastMovingIds = quickFilter === "Fast Moving" ? [...getFastMovingItemIds].join(",") : "";

  const fetchInventory = useCallback(async (signal) => {
    setLoading(true);
    setError(null);
    try {
      const q = new URLSearchParams({
        page: String(page),
        page_size: String(pageSize),
      });
      q.set("sort", sortBy);
      if (brandFilter) q.set("brand", brandFilter);
      if (masterFilter) q.set("master_product_id", masterFilter);
      if (productTypeFilter !== "All") q.set("product_type", productTypeFilter);
      if (quickFilter === "Spare Parts") q.set("product_type", "Spare Parts");
      if (quickFilter === "Recently Added") q.set("recent_days", String(RECENT_DAYS));
      if (quickFilter === "Fast Moving") q.set("item_ids", fastMovingIds || "0");
      if (query.trim()) q.append("search", query.trim());
      if (categoryFilter && categoryFilter !== "All") q.append("category", categoryFilter);
      if (supplierFilter && supplierFilter !== "All") q.append("supplier_id", supplierFilter);

      const stockStatus = statusFilter !== "All" ? statusFilter : quickFilter;
      if (["Low Stock", "Out of Stock", "In Stock", "Needs Reorder"].includes(stockStatus)) q.set("stock_status", stockStatus);

      const res = await api.get(`/inventory?${q.toString()}`, { timeout: 10000, __retryCount: 2, signal });
      if (signal?.aborted) return;
      setInventoryItems(res.data || []);
      setTotalCount(parseInt(res.headers["x-total-count"] || res.headers["X-Total-Count"] || "0", 10));
    } catch (err) {
      if (!signal?.aborted) setError(err.userMessage || err.message || "Failed to load inventory");
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [page, pageSize, query, categoryFilter, supplierFilter, statusFilter, quickFilter, sortBy, productTypeFilter, brandFilter, masterFilter, fastMovingIds]);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => fetchInventory(controller.signal), query.trim() ? 200 : 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [fetchInventory, query]);

  const { data: masterProductsData, loading: loadingMasterProducts } = useCachedQuery(
    "catalog-master-products",
    () => api.get("/catalog/products").then((res) => res.data || [])
  );

  const { data: productTypesData } = useCachedQuery(
    "catalog-product-types",
    () => api.get("/catalog/product-types").then((res) => res.data || []),
    { enabled: showAddModal }
  );

  const { data: categoriesData } = useCachedQuery(
    "inventory-categories",
    () => api.get("/inventory/categories").then((res) => res.data || []),
    { enabled: showAddModal || showAdvancedFilters }
  );

  const { data: brandsData } = useCachedQuery(
    "inventory-brands",
    () => api.get("/inventory/brands").then((res) => res.data || []),
    { enabled: showAddModal }
  );

  const { data: suppliersData } = useCachedQuery(
    "inventory-suppliers",
    () => api.get("/inventory/suppliers").then((res) => res.data || [])
  );

  const masterProductsList = masterProductsData || [];
  const productTypesList = productTypesData || [];

  const suppliers = suppliersData || [];
  const categoryOptions = useMemo(() => {
    const names = (categoriesData || [])
      .map((row) => String(row?.name || "").trim())
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b));
    return Array.from(new Set(names));
  }, [categoriesData]);
  const brandOptions = useMemo(() => {
    const names = (brandsData || [])
      .map((row) => String(row?.name || "").trim())
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b));
    return Array.from(new Set(names));
  }, [brandsData]);
  const inventoryData = useMemo(() => ({ items: inventoryItems, total: totalCount }), [inventoryItems, totalCount]);
  const data = inventoryItems;

  const setCacheData = (updater) => {
    setInventoryItems((prev) => (typeof updater === "function" ? updater(prev) : (updater?.items ?? updater)));
  };
  const setData = setCacheData;

  const [editingProductId, setEditingProductId] = useState(null);
  const [selectedItem, setSelectedItem] = useState(null);
  const [selectedProductRows, setSelectedProductRows] = useState([]);
  const [exportAnchor, setExportAnchor] = useState(null);

  const [adjustModal, setAdjustModal] = useState(null);
  const [serialModal, setSerialModal] = useState(null);

  const { low_stock_default: lowStockDefault } = useShopRules();
  const [form, setForm] = useState({
    master_product_id: "",
    selected_variant_id: "",
    name: "",
    category: "",
    brand: "",
    model: "",
    storage: "",
    color: "",
    condition: "New",
    product_type: "",
    location: "",
    image_url: "",
    warranty_days: 0,
    shop_warranty_days: 0,
    supplier_warranty_days: 0,
    sku: "",
    quantity: 0,
    cost_price: 0,
    sale_price: 0,
    wholesale_price: 0,
    min_allowed_price: 0,
    low_stock_threshold: 5,
    barcode: "",
    supplier_id: "",
    has_serials: false,
    unit_of_measure: "pcs",
    is_weighted: false,
    allow_decimal_qty: false,
    batch_number: "",
    expiry_date: "",
  });
  const [adjustForm, setAdjustForm] = useState({ direction: "add", qty: "", reason: "", note: "" });
  const [adjustSaving, setAdjustSaving] = useState(false);
  const [adjustError, setAdjustError] = useState("");
  const [approvalRequiredForChange, setApprovalRequiredForChange] = useState(null);
  const [serialForm, setSerialForm] = useState("");
  const [selectedSerials, setSelectedSerials] = useState([]);
  const [serialsLoading, setSerialsLoading] = useState(false);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [stickerModalItem, setStickerModalItem] = useState(null);
  const [selectedSerialDetail, setSelectedSerialDetail] = useState(null);

  const emptyProductForm = {
    master_product_id: "",
    selected_variant_id: "",
    name: "",
    category: "",
    brand: "",
    model: "",
    storage: "",
    color: "",
    condition: "New",
    product_type: "",
    location: "",
    image_url: "",
    warranty_days: 0,
    shop_warranty_days: 0,
    supplier_warranty_days: 0,
    sku: "",
    quantity: 0,
    cost_price: 0,
    sale_price: 0,
    wholesale_price: 0,
    min_allowed_price: 0,
    low_stock_threshold: 5,
    barcode: "",
    supplier_id: "",
    has_serials: false,
    unit_of_measure: "pcs",
    is_weighted: false,
    allow_decimal_qty: false,
    batch_number: "",
    expiry_date: "",
  };

  const [showMoreDetails, setShowMoreDetails] = useState(false);
  const resetProductForm = () => {
    setEditingProductId(null);
    setShowMoreDetails(false);
    setForm({ ...emptyProductForm, low_stock_threshold: lowStockDefault });
  };

  useEffect(() => {
    if (!showAddModal) return;
    if (!form.category) return;
    if (categoryOptions.includes(form.category)) return;
    setForm((prev) => ({ ...prev, category: "" }));
  }, [categoryOptions, form.category, showAddModal]);

  const categoryFieldOptions = useMemo(() => {
    if (!form.category) return categoryOptions;
    return categoryOptions.includes(form.category) ? categoryOptions : [form.category, ...categoryOptions];
  }, [categoryOptions, form.category]);

  const brandFieldOptions = useMemo(() => {
    if (!form.brand) return brandOptions;
    return brandOptions.includes(form.brand) ? brandOptions : [form.brand, ...brandOptions];
  }, [brandOptions, form.brand]);

  useEffect(() => {
    const onKeyDown = (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        searchRef.current?.focus();
      }
      if (event.key === "/" && !["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName)) {
        event.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    const mediaQuery = window.matchMedia("(max-width: 1024px)");
    const syncMode = () => setViewMode(mediaQuery.matches ? "grid" : "list");
    syncMode();
    mediaQuery.addEventListener("change", syncMode);
    return () => mediaQuery.removeEventListener("change", syncMode);
  }, []);

  useEffect(() => {
    const preset = location.state?.presetFilter;
    const prefetchedSearch = location.state?.search || new URLSearchParams(location.search).get("q") || "";
    if (["In Stock", "Low Stock", "Out of Stock", "Needs Reorder", "Spare Parts"].includes(preset)) {
      setQuickFilter("");
      setStatusFilter(preset === "Spare Parts" ? "All" : preset);
      setProductTypeFilter(preset === "Spare Parts" ? preset : "All");
      setCategoryFilter("All");
      setSupplierFilter("All");
      setQuery("");
      setPage(1);
    }
    if (prefetchedSearch) {
      setQuery(String(prefetchedSearch));
      setPage(1);
    }
  }, [location.search, location.state]);

  useEffect(() => {
    if (!location.state?.openAddProduct) return;
    setShowAddModal(true);
    navigate(location.pathname, { replace: true, state: {} });
  }, [location.pathname, location.state, navigate]);

  const getItemThreshold = (item) => Number(item?.low_stock_threshold ?? LOW_STOCK_THRESHOLD);

  const getStockStatus = (item) => {
    const quantity = Number(item?.quantity || 0);
    const threshold = getItemThreshold(item);
    if (quantity <= 0) return "Out of Stock";
    if (quantity <= threshold) return "Low Stock";
    return "In Stock";
  };

  const getProductType = (item) => {
    if (["spare parts", "displays", "batteries", "charging ports", "ic components", "repair tools"].includes(String(item.category || "").trim().toLowerCase())) {
      return "Spare Parts";
    }
    if (item.category === "Repair Services") return "Service";
    return item.product_type || "Retail";
  };

  const stats = useMemo(() => {
    const rows = data || [];
    const low = rows.filter((i) => getStockStatus(i) === "Low Stock").length;
    const out = rows.filter((i) => Number(i.quantity || 0) <= 0).length;
    const value = rows.reduce((sum, i) => sum + Number(i.quantity || 0) * Number(i.cost_price || 0), 0);
    const spareParts = rows.filter((i) => getProductType(i) === "Spare Parts").length;
    return {
      totalProducts: rows.length,
      low,
      out,
      value,
      spareParts,
    };
  }, [data]);

  const quickFilterCounts = useMemo(() => {
    const rows = data || [];
    return {
      "Low Stock": rows.filter((i) => getStockStatus(i) === "Low Stock").length,
      "Out of Stock": rows.filter((i) => getStockStatus(i) === "Out of Stock").length,
      "Spare Parts": rows.filter((i) => getProductType(i) === "Spare Parts").length,
      "Fast Moving": rows.filter((i) => getFastMovingItemIds.has(i.id)).length,
      "Recently Added": rows.filter((i) => isRecent(i.created_at)).length,
    };
  }, [data, getFastMovingItemIds]);

  const clearFilters = () => {
    setQuery("");
    setQuickFilter("");
    setStatusFilter("All");
    setCategoryFilter("All");
    setSupplierFilter("All");
    setProductTypeFilter("All");
    setSortBy("updated");
    setPage(1);
  };

  const bulkRestock = async () => {
    if (!selectedProductRows.length) return toast("Select at least one product", "warning");
    const approved = await confirm("Bulk Restock", `Adjust ${selectedProductRows.length} selected product(s) to one unit above their minimum stock level?`);
    if (!approved) return;
    const selected = (data || []).filter((row) => selectedProductRows.includes(row.id));
    const changes = selected.map((row) => ({
      item_id: row.id,
      quantity_change: Math.max(0, Math.ceil(Number(row.low_stock_threshold || LOW_STOCK_THRESHOLD) + 1 - Number(row.quantity || 0))),
      note: "Bulk restock to minimum stock level",
    })).filter((row) => row.quantity_change > 0);
    if (!changes.length) return toast("Selected products are already above minimum stock", "info");
    const results = await Promise.allSettled(changes.map((payload) => api.post("/inventory/adjust", payload)));
    const completed = results.filter((result) => result.status === "fulfilled").length;
    const failed = results.length - completed;
    await fetchInventory();
    if (completed) toast(`Restocked ${completed} product${completed === 1 ? "" : "s"}`, "success");
    if (failed) toast(`${failed} adjustment${failed === 1 ? "" : "s"} require review or approval`, "warning");
    if (!failed) setSelectedProductRows([]);
  };

  const bulkMarkOutOfStock = async () => {
    if (!selectedProductRows.length) return toast("Select at least one product", "warning");
    const approved = await confirm("Mark Products Out of Stock", `Set the recorded quantity of ${selectedProductRows.length} selected product(s) to zero? This creates audited stock adjustments.`);
    if (!approved) return;
    const selected = (data || []).filter((row) => selectedProductRows.includes(row.id) && Number(row.quantity || 0) > 0);
    const results = await Promise.allSettled(selected.map((row) => api.post("/inventory/adjust", {
      item_id: row.id,
      quantity_change: -Number(row.quantity || 0),
      note: "Bulk mark out of stock after physical verification",
    })));
    const completed = results.filter((result) => result.status === "fulfilled").length;
    const failed = results.length - completed;
    await fetchInventory();
    if (completed) toast(`Marked ${completed} product${completed === 1 ? "" : "s"} out of stock`, "success");
    if (failed) toast(`${failed} adjustment${failed === 1 ? "" : "s"} require review or approval`, "warning");
    if (!failed) setSelectedProductRows([]);
  };

  const assignSupplierBulk = async (supplierId) => {
    if (!supplierId) return;
    if (!selectedProductRows.length) return toast("Select at least one product", "warning");
    const selected = (data || []).filter((row) => selectedProductRows.includes(row.id));
    const fields = ["master_product_id", "variant_id", "name", "category", "brand", "model", "storage", "color", "condition", "product_type", "location", "image_url", "warranty_days", "sku", "barcode", "quantity", "cost_price", "sale_price", "wholesale_price", "min_allowed_price", "max_discount_amount", "max_discount_percent", "low_stock_threshold", "shop_warranty_days", "supplier_warranty_days", "has_serials", "unit_of_measure", "is_weighted", "allow_decimal_qty", "batch_number", "expiry_date"];
    const results = await Promise.allSettled(selected.map((row) => {
      const payload = Object.fromEntries(fields.map((field) => [field, row[field]]));
      payload.supplier_id = Number(supplierId);
      return api.put(`/inventory/${row.id}`, payload);
    }));
    const completed = results.filter((result) => result.status === "fulfilled").length;
    const failed = results.length - completed;
    await fetchInventory();
    if (completed) toast(`Supplier assigned to ${completed} product${completed === 1 ? "" : "s"}`, "success");
    if (failed) toast(`Failed to update ${failed} product${failed === 1 ? "" : "s"}`, "error");
    if (!failed) setSelectedProductRows([]);
  };

  const filtered = useMemo(() => {
    return data;
  }, [data]);

  const selectedResolved = useMemo(() => {
    if (!selectedItem) return null;
    return (data || []).find((row) => row.id === selectedItem.id) || null;
  }, [data, selectedItem]);

  const [stockBreakdown, setStockBreakdown] = useState(null);
  const detailItemId = selectedResolved?.id;
  useEffect(() => {
    if (!detailsDrawer || !detailItemId) return;
    const controller = new AbortController();
    setStockBreakdown(null);
    api.get(`/inventory/${detailItemId}/stock-breakdown`, { signal: controller.signal })
      .then(({ data }) => {
        if (!controller.signal.aborted) setStockBreakdown({ itemId: detailItemId, ...data });
      })
      .catch(() => {
        if (!controller.signal.aborted) setStockBreakdown({ itemId: detailItemId, failed: true });
      });
    return () => controller.abort();
  }, [detailsDrawer, detailItemId]);

  const selectedHistory = useMemo(() => {
    if (!selectedResolved) return [];
    return movements.filter((m) => m.item_id === selectedResolved.id).slice(0, 20);
  }, [movements, selectedResolved]);

  const gridRows = data;
  const gridTotalPages = Math.ceil((inventoryData?.total || 0) / pageSize) || 1;

  useEffect(() => {
    const loadSerials = async () => {
      if (!selectedResolved || !selectedResolved.has_serials || !detailsDrawer) {
        setSelectedSerials([]);
        return;
      }
      try {
        setSerialsLoading(true);
        const res = await api.get(`/inventory/${selectedResolved.id}/serials`);
        setSelectedSerials(res.data || []);
      } catch {
        setSelectedSerials([]);
      } finally {
        setSerialsLoading(false);
      }
    };
    loadSerials();
  }, [selectedResolved, detailsDrawer]);

  const saveProduct = async () => {
    if (!String(form.name || "").trim()) {
      toast("Enter a product name first", "error");
      return;
    }
    try {
      // Strip UI-only fields and sanitize types before sending to API
      const { selected_variant_id, ...formData } = form;
      const payload = {
        ...formData,
        master_product_id: formData.master_product_id ? Number(formData.master_product_id) : null,
        supplier_id: formData.supplier_id ? Number(formData.supplier_id) : null,
        warranty_days: Number(formData.shop_warranty_days || formData.warranty_days || 0),
        shop_warranty_days: Number(formData.shop_warranty_days || 0),
        supplier_warranty_days: Number(formData.supplier_warranty_days || 0),
        quantity: Number(formData.quantity || 0),
        cost_price: Number(formData.cost_price || 0),
        sale_price: Number(formData.sale_price || 0),
        wholesale_price: Number(formData.wholesale_price || 0),
        min_allowed_price: Number(formData.min_allowed_price || 0),
        low_stock_threshold: Number(formData.low_stock_threshold ?? lowStockDefault),
      };
      if (editingProductId) {
        const r = await api.put(`/inventory/${editingProductId}`, payload);
        setData((data || []).map((row) => (row.id === editingProductId ? r.data : row)));
        toast("Product updated successfully", "success");
      } else {
        const r = await api.post("/inventory", payload);
        setData([...(data || []), r.data]);
        toast("Product added successfully", "success");
      }
      setShowAddModal(false);
      resetProductForm();
    } catch (err) {
      const serverMsg = err?.response?.data?.detail || err?.response?.data?.message;
      toast(serverMsg || (editingProductId ? "Failed to update product" : "Failed to add product"), "error");
      console.error(err?.response?.data || err);
    }
  };

  const deleteItem = async (item) => {
    const confirmed = await confirm("Archive Product", `Archive "${item.name}" from inventory?`);
    if (!confirmed) return;
    try {
      await runWithApproval({
        confirm,
        prompt,
        toast,
        approval: {
          module: "inventory",
          action: "archive_product",
          target_type: "InventoryItem",
          target_id: item.id,
          reason: `Archive inventory item ${item.name}`,
          payload: { sku: item.sku },
        },
        execute: (approvalCode) => api.delete(`/inventory/${item.id}`, { params: approvalCode ? { approval_request_code: approvalCode } : {} }),
      });
      setData((data || []).filter((i) => i.id !== item.id));
      if (selectedResolved?.id === item.id) setDetailsDrawer(false);
      toast("Item deleted", "success");
    } catch (error) {
      if (error.approvalCancelled) return;
      toast(error.response?.data?.detail || "Failed to delete item", "error");
    }
  };

  const openAdjustment = (item) => {
    setAdjustForm({ direction: "add", qty: "", reason: "", note: "" });
    setAdjustError("");
    setApprovalRequiredForChange(null);
    setAdjustModal(item);
  };

  const currentStock = Number(adjustModal?.quantity ?? 0);
  const adjustmentAmount = Number(adjustForm.qty);
  const quantityChange = adjustForm.direction === "remove" ? -adjustmentAmount : adjustmentAmount;
  const nextStock = currentStock + quantityChange;
  const fractionalStock = Boolean(adjustModal?.allow_decimal_qty || adjustModal?.is_weighted);
  const validAmount = Number.isFinite(adjustmentAmount) && adjustmentAmount > 0 &&
    (fractionalStock || Number.isInteger(adjustmentAmount));
  const validReason = Boolean(adjustForm.reason) && (adjustForm.reason !== "Other" || adjustForm.note.trim().length >= 5);
  const canSaveAdjustment = validAmount && Number.isFinite(nextStock) && nextStock >= 0 && validReason;

  const adjustStock = async (event) => {
    event.preventDefault();
    if (!adjustModal || adjustSaving || !canSaveAdjustment) return;
    const note = adjustForm.reason === "Other"
      ? adjustForm.note.trim()
      : [adjustForm.reason, adjustForm.note.trim()].filter(Boolean).join(" — ");
    setAdjustSaving(true);
    setAdjustError("");
    try {
      const { data: result } = await runWithApproval({
        confirm,
        prompt,
        toast,
        approval: {
          module: "inventory",
          action: "stock_adjustment",
          target_type: "InventoryItem",
          target_id: adjustModal.id,
          reason: note,
          payload: { quantity_change: quantityChange },
        },
        execute: (approvalCode) => api.post("/inventory/adjust", {
          item_id: adjustModal.id,
          quantity_change: quantityChange,
          note,
          approval_request_code: approvalCode || null,
        }).catch((error) => {
          if (isApprovalRequiredError(error)) setApprovalRequiredForChange(quantityChange);
          throw error;
        }),
      });
      setInventoryItems((rows) => rows.map((row) => row.id === adjustModal.id ? { ...row, quantity: result.new_quantity } : row));
      setAdjustModal(null);
      toast("Stock adjusted", "success");
      void fetchInventory();
      if (detailsDrawer || quickFilter === "Fast Moving") void refreshMovements();
    } catch (error) {
      if (!error.approvalCancelled) setAdjustError(error.userMessage || "Couldn’t save the stock adjustment. Try again.");
    } finally {
      setAdjustSaving(false);
    }
  };

  const manageSerials = async () => {
    if (!serialModal || !serialForm) return;
    try {
      await api.post(`/inventory/${serialModal.id}/serials?serial_number=${encodeURIComponent(serialForm)}`);
      await fetchInventory();
      if (detailsDrawer || quickFilter === "Fast Moving") void refreshMovements();
      setSerialForm("");
      toast("Serial added", "success");
    } catch (e) {
      toast(e.response?.data?.detail || "Failed to add serial", "error");
    }
  };

  const openDetails = (item) => {
    setSelectedItem(item);
    setDetailsDrawer(true);
  };

  const linkedItemId = new URLSearchParams(location.search).get("item");
  useEffect(() => {
    if (!linkedItemId || !/^[1-9][0-9]*$/.test(linkedItemId)) return;
    const controller = new AbortController();
    api.get("/inventory", { params: { item_id: linkedItemId, page_size: 1 }, signal: controller.signal })
      .then(({ data }) => {
        if (controller.signal.aborted) return;
        if (!data?.[0]) return toast("Inventory item could not be found", "warning");
        setSelectedItem(data[0]);
        setDetailsDrawer(true);
      })
      .catch(() => {
        if (!controller.signal.aborted) toast("Could not open inventory item", "error");
      });
    return () => controller.abort();
  }, [linkedItemId, location.key, toast]);

  const printLabel = (item) => {
    if (!item) return;
    setStickerModalItem(item);
  };

  const generateSku = () => {
    const brandCode = (form.brand || "IST").substring(0, 3).toUpperCase().replace(/[^A-Z0-9]/g, "X");
    const modelCode = (form.model || "PRD").substring(0, 4).toUpperCase().replace(/[^A-Z0-9]/g, "X");
    const storageCode = (form.storage || "").replace(/\s+/g, "").toUpperCase();
    const colorCode = (form.color || "").substring(0, 3).toUpperCase().replace(/[^A-Z0-9]/g, "");
    const randomSuffix = Math.floor(1000 + Math.random() * 9000);
    
    let parts = [brandCode, modelCode];
    if (storageCode) parts.push(storageCode);
    if (colorCode) parts.push(colorCode);
    parts.push(randomSuffix);

    const generated = parts.join("-");
    setForm((prev) => ({ ...prev, sku: generated }));
  };

  const generateBarcode = () => {
    const seed = `${form.sku || "IST"}${Date.now().toString().slice(-6)}`.toUpperCase().replace(/\s+/g, "");
    setForm((prev) => ({ ...prev, barcode: seed }));
  };

  const getImageUrl = (value) => {
    if (!value) return "";
    if (String(value).startsWith("http://") || String(value).startsWith("https://")) return value;
    return `${API_BASE_URL}${value}`;
  };

  const uploadImage = async (file) => {
    if (!file) return;
    const fd = new FormData();
    fd.append("file", file);
    try {
      setUploadingImage(true);
      const res = await api.post("/inventory/upload-image", fd, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      setForm((prev) => ({ ...prev, image_url: res.data?.url || "" }));
      toast("Image uploaded", "success");
    } catch (e) {
      toast(e.response?.data?.detail || "Image upload failed", "error");
    } finally {
      setUploadingImage(false);
    }
  };

  const saveInventoryView = async () => {
    const name = (await prompt("Save inventory view", "Name this filter and sort combination"))?.trim();
    if (!name) return;
    const view = { name, query, quickFilter, statusFilter, supplierFilter, categoryFilter, productTypeFilter, sortBy, viewMode };
    const next = [...savedViews.filter((item) => item.name !== name), view];
    try {
      localStorage.setItem("estore.inventory.views", JSON.stringify(next));
      setSavedViews(next);
      toast("Inventory view saved on this device", "success");
    } catch {
      toast("Couldn’t save the view on this device", "error");
    }
  };

  const applyInventoryView = (name) => {
    const view = savedViews.find((item) => item.name === name);
    if (!view) return;
    setQuery(view.query);
    setQuickFilter(view.quickFilter);
    setStatusFilter(view.statusFilter);
    setSupplierFilter(view.supplierFilter);
    setCategoryFilter(view.categoryFilter);
    setProductTypeFilter(view.productTypeFilter);
    setSortBy(view.sortBy);
    setViewMode(view.viewMode);
    setPage(1);
  };

  const draftReorder = () => {
    const items = filtered.filter((item) => selectedProductRows.includes(item.id) && getStockStatus(item) !== "In Stock");
    if (!items.length) return toast("Select low-stock or out-of-stock SKUs first.", "warning");
    const supplierId = items[0].supplier_id;
    if (!supplierId || items.some((item) => item.supplier_id !== supplierId)) {
      return toast("Select SKUs assigned to the same supplier.", "warning");
    }
    navigate("/purchase", { state: { reorderDraft: {
      supplier_id: String(supplierId),
      note: "",
      items: items.map((item) => ({
        item_id: item.id,
        item_name: item.name,
        quantity: Math.max(1, Math.ceil(getItemThreshold(item) + 1 - Number(item.quantity || 0))),
        unit_cost: Number(item.cost_price || 0),
      })),
    } } });
  };

  const exportProducts = (format, selectedOnly = false) => {
    setExportAnchor(null);
    const columns = [
      { label: "Name", value: "name" },
      { label: "SKU", value: "sku" },
      { label: "Barcode", value: "barcode" },
      { label: "Category", value: "category" },
      { label: "Quantity", value: "quantity" },
      { label: "Cost Price", value: "cost_price" },
      { label: "Sale Price", value: "sale_price" },
      { label: "Supplier ID", value: "supplier_id" },
    ];
    const rows = selectedOnly ? filtered.filter((item) => selectedProductRows.includes(item.id)) : filtered;
    if (format === "csv") return downloadCsv("inventory-products.csv", columns, rows);
    return downloadPdf("inventory-products", "Inventory Products Report", columns, rows);
  };

  if (loading && inventoryItems.length === 0) return <Loading text="Loading inventory..." />;
  if (error && inventoryItems.length === 0) {
    return (
      <ErrorState
        title="Inventory unavailable"
        text={error}
        action={<Button onClick={fetchInventory}>Retry</Button>}
      />
    );
  }

  return (
    <div className="flex min-w-0 max-w-full flex-col gap-4 pb-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-extrabold text-token-text-primary">Products (SKUs)</h2>
        <Button onClick={() => { resetProductForm(); setShowAddModal(true); }}><Plus size={16} /> Add Product</Button>
      </div>
      <section className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
        <KpiCard className="!min-h-0 !p-3" title="SKUs on this page" value={String(stats.totalProducts)} tone="sky" icon={<Boxes size={18} />} />
        <KpiCard className="!min-h-0 !p-3" title="Low stock on this page" value={String(stats.low)} tone="amber" icon={<AlertTriangle size={18} />} />
        <KpiCard className="!min-h-0 !p-3" title="Page stock value at cost" value={currency(stats.value)} tone="indigo" icon={<Layers size={18} />} />
        <KpiCard className="!min-h-0 !p-3" title="Spare parts on this page" value={String(stats.spareParts)} tone="green" icon={<Wand2 size={18} />} />
      </section>

      <div className="min-h-0 flex-1">
        <section className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-slate-900/60 shadow-sm dark:shadow-none">
          <div className="p-3 sm:p-4 border-b border-slate-200 dark:border-white/5 space-y-2 bg-slate-50/50 dark:bg-white/[0.01]">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="relative group flex-1 min-w-[220px] xl:min-w-[280px]">
                <Search size={18} className="absolute left-4 top-3.5 text-token-text-secondary dark:text-slate-500 group-focus-within:text-indigo-600 dark:group-focus-within:text-indigo-400 transition-colors" />
                <input
                  ref={searchRef}
                  value={query}
                  onChange={(e) => { setQuery(e.target.value); setPage(1); }}
                  placeholder="Search by product, SKU, barcode, category"
                  className="w-full bg-white dark:bg-[#0f172a] border border-slate-300 dark:border-white/10 rounded-xl py-3 pl-12 pr-4 text-sm text-slate-900 dark:text-white placeholder:text-token-text-muted focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15 transition-all"
                />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Select value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); setQuickFilter(""); setPage(1); }} className="repair-select h-11 min-w-[130px] max-w-[180px] !w-auto bg-white dark:bg-[#0f172a] border border-slate-300 dark:border-white/10 text-slate-900 dark:text-white text-xs">
                  <option value="All">All Status</option>
                  <option value="In Stock">In Stock</option>
                  <option value="Low Stock">Low Stock</option>
                  <option value="Out of Stock">Out of Stock</option>
                  <option value="Needs Reorder">Needs reorder</option>
                </Select>
                <Select value={sortBy} onChange={(e) => { setSortBy(e.target.value); setPage(1); }} className="repair-select h-11 min-w-[130px] max-w-[180px] !w-auto bg-white dark:bg-[#0f172a] border border-slate-300 dark:border-white/10 text-slate-900 dark:text-white text-xs">
                  <option value="updated">Newest First</option>
                  <option value="name">Name A-Z</option>
                  <option value="qty_asc">Lowest Qty First</option>
                  <option value="qty_desc">Highest Qty First</option>
                  <option value="value">Highest Value First</option>
                </Select>
                <Button size="sm" variant="secondary" aria-expanded={showAdvancedFilters} onClick={() => setShowAdvancedFilters((open) => !open)}>
                  Filters ({[supplierFilter, productTypeFilter, categoryFilter].filter((value) => value !== "All").length})
                </Button>
              </div>
            </div>

            {showAdvancedFilters && <div className="flex flex-wrap items-center gap-2 rounded-lg border border-token-border-subtle p-2">
                <Select aria-label="Saved inventory views" value="" onChange={(e) => applyInventoryView(e.target.value)} className="!w-auto min-w-32">
                  <option value="">Saved views</option>
                  {savedViews.map(({ name }) => <option key={name} value={name}>{name}</option>)}
                </Select>
                <Button variant="secondary" size="sm" onClick={saveInventoryView}>Save current view</Button>
                <Select value={supplierFilter} onChange={(e) => { setSupplierFilter(e.target.value); setPage(1); }} className="repair-select h-11 min-w-[130px] max-w-[180px] !w-auto bg-white dark:bg-[#0f172a] border border-slate-300 dark:border-white/10 text-slate-900 dark:text-white text-xs">
                  <option value="All">All Suppliers</option>
                  {suppliers.map((s) => <option key={s.id} value={String(s.id)}>{s.name}</option>)}
                </Select>
                <Select value={productTypeFilter} onChange={(e) => { setProductTypeFilter(e.target.value); setPage(1); }} className="repair-select h-11 min-w-[120px] max-w-[165px] !w-auto bg-white dark:bg-[#0f172a] border border-slate-300 dark:border-white/10 text-slate-900 dark:text-white text-xs">
                  <option value="All">All types</option>
                  <option value="Retail">Retail</option>
                  <option value="Spare Parts">Spare Parts</option>
                  <option value="Service">Service</option>
                </Select>
                <Select value={categoryFilter} onChange={(e) => { setCategoryFilter(e.target.value); setPage(1); }} className="repair-select h-11 min-w-[130px] max-w-[190px] !w-auto bg-white dark:bg-[#0f172a] border border-slate-300 dark:border-white/10 text-slate-900 dark:text-white text-xs">
                  <option value="All">All Categories</option>
                  {categoryOptions.map((cat) => <option key={cat} value={cat}>{cat}</option>)}
                </Select>
            </div>}

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                {(query || quickFilter || statusFilter !== "All" || supplierFilter !== "All" || productTypeFilter !== "All" || categoryFilter !== "All") && <Button variant="ghost" size="sm" onClick={clearFilters}>Clear filters</Button>}
                {QUICK_FILTERS.map((pill) => (
                  <button
                    key={pill}
                    aria-pressed={quickFilter === pill || statusFilter === pill}
                    onClick={() => {
                      const isStockFilter = pill === "Low Stock" || pill === "Out of Stock";
                      setStatusFilter(isStockFilter && statusFilter !== pill ? pill : "All");
                      setQuickFilter(!isStockFilter && quickFilter !== pill ? pill : "");
                      setPage(1);
                    }}
                    className={`px-3 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-wider transition ${
                      (quickFilter === pill || statusFilter === pill)
                        ? "bg-indigo-50 text-indigo-700 border border-indigo-300 dark:bg-indigo-500/30 dark:text-indigo-200 dark:border-indigo-400/40" 
                        : "bg-slate-100 dark:bg-white/5 text-slate-600 dark:text-slate-400 border border-slate-200 dark:border-white/10 hover:text-slate-950 dark:hover:text-white"
                    }`}
                  >
                    {pill}{(pill !== "Fast Moving" || movementsData) && ` (${quickFilterCounts[pill] || 0})`}
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="secondary" size="sm" aria-haspopup="menu" aria-expanded={Boolean(exportAnchor)} onClick={(event) => setExportAnchor(event.currentTarget)}>Export</Button>
                <ActionDropdown anchorEl={exportAnchor} open={Boolean(exportAnchor)} onClose={() => setExportAnchor(null)}>
                  <MenuItem onClick={() => exportProducts("csv")}>CSV</MenuItem>
                  <MenuItem onClick={() => exportProducts("pdf")}>PDF</MenuItem>
                  {selectedProductRows.length > 0 && <MenuItem onClick={() => exportProducts("csv", true)}>Export selected as CSV</MenuItem>}
                </ActionDropdown>
                {filtered.length > 0 && <button type="button" onClick={fetchAIRestockPlan} className="px-3 h-9 rounded-lg bg-purple-50 hover:bg-purple-100 dark:bg-purple-500/15 dark:hover:bg-purple-500/25 border border-purple-200 dark:border-purple-500/35 text-purple-700 dark:text-purple-200 text-xs font-semibold transition-colors flex items-center gap-1.5">
                  <Sparkles size={14} className="text-purple-600 dark:text-purple-300" aria-hidden="true" />
                  AI Restock Plan
                </button>}
                {viewMode === "list" && selectedProductRows.length > 0 && <>
                <span aria-live="polite" className="text-xs font-semibold text-token-text-primary">{selectedProductRows.length} selected</span>
                <Button size="sm" variant="secondary" onClick={draftReorder}>Draft reorder</Button>
                <button onClick={bulkRestock} className="px-3 h-9 rounded-lg bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-500/15 dark:hover:bg-indigo-500/25 text-indigo-700 dark:text-indigo-200 border border-indigo-200 dark:border-transparent text-[11px] font-bold transition">Bulk Restock</button>
                <button onClick={bulkMarkOutOfStock} className="px-3 h-9 rounded-lg bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-500/15 dark:hover:bg-emerald-500/25 text-emerald-700 dark:text-emerald-200 border border-emerald-200 dark:border-transparent text-[11px] font-bold transition">Bulk Out Of Stock</button>
                <Select className="repair-select h-9 min-w-[150px] max-w-[220px] !w-auto bg-white dark:bg-[#0f172a] border border-slate-300 dark:border-white/10 text-slate-900 dark:text-white text-xs" onChange={(e) => assignSupplierBulk(e.target.value)}>
                  <option value="">Assign Supplier (bulk)</option>
                  {suppliers.map((s) => <option key={s.id} value={String(s.id)}>{s.name}</option>)}
                </Select>
                </>}
                <div className="h-7 w-[1px] bg-slate-200 dark:bg-white/10 mx-1 hidden lg:block" />
                <div className="flex items-center p-1 bg-slate-100 dark:bg-[#0f172a] rounded-xl border border-slate-200 dark:border-white/5">
                  <button aria-label="List view" aria-pressed={viewMode === "list"} onClick={() => setViewMode("list")} className={`p-1.5 rounded-lg transition-all ${viewMode === "list" ? "bg-indigo-600 text-white shadow-md" : "text-slate-600 dark:text-slate-400 hover:text-slate-950 dark:hover:text-white"}`}><List size={17} /></button>
                  <button aria-label="Grid view" aria-pressed={viewMode === "grid"} onClick={() => setViewMode("grid")} className={`p-1.5 rounded-lg transition-all ${viewMode === "grid" ? "bg-indigo-600 text-white shadow-md" : "text-slate-600 dark:text-slate-400 hover:text-slate-950 dark:hover:text-white"}`}><Grid3X3 size={17} /></button>
                </div>
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-token-text-secondary">
              <span role="status">{loading ? "Loading products…" : `Showing ${gridRows.length} of ${inventoryData?.total || 0} products`}</span>
              {(brandFilter || masterFilter) && (
                <Button variant="ghost" size="sm" onClick={() => { setPage(1); navigate("/inventory/products"); }}>
                  Clear {brandFilter || "master catalog"} filter
                </Button>
              )}
              {gridTotalPages > 1 || pageSize !== 25 ? (
                <div className="inline-flex items-center gap-2">
                  <Select value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }} className="repair-select rounded-lg border border-token-border-interactive bg-surface-input px-2 py-1 text-xs text-token-text-primary">
                    <option value={10}>10 / page</option>
                    <option value={25}>25 / page</option>
                    <option value={50}>50 / page</option>
                  </Select>
                  <button disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="rounded border border-white/10 px-2 py-1 disabled:opacity-40">Prev</button>
                  <span>{page} / {gridTotalPages}</span>
                  <button disabled={page >= gridTotalPages} onClick={() => setPage((p) => p + 1)} className="rounded border border-white/10 px-2 py-1 disabled:opacity-40">Next</button>
                </div>
              ) : null}
            </div>
          </div>

          <div className="flex min-h-0 flex-1 flex-col overflow-hidden p-2">
            {viewMode === "list" ? (
              <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
                <InventoryTable
                  rows={filtered}
                  suppliers={suppliers}
                  masterProductsList={masterProductsList}
                  getProductType={getProductType}
                  getItemThreshold={getItemThreshold}
                  getStockStatus={getStockStatus}
                  selectedRows={selectedProductRows}
                  setSelectedRows={setSelectedProductRows}
                  onEdit={(item) => {
                    setEditingProductId(item.id);
                    setForm({
                      master_product_id: item.master_product_id ? String(item.master_product_id) : "",
                      selected_variant_id: item.variant_id ? String(item.variant_id) : "",
                      name: item.name,
                      category: item.category || "",
                      brand: item.brand || "",
                      model: item.model || "",
                      storage: item.storage || "",
                      color: item.color || "",
                      condition: item.condition || "New",
                      product_type: item.product_type || "",
                      location: item.location || "",
                      image_url: item.image_url || "",
                      warranty_days: Number(item.warranty_days || 0),
                      shop_warranty_days: Number(item.shop_warranty_days || item.warranty_days || 0),
                      supplier_warranty_days: Number(item.supplier_warranty_days || 0),
                      sku: item.sku,
                      quantity: item.quantity,
                      cost_price: item.cost_price || 0,
                      sale_price: item.sale_price || 0,
                      wholesale_price: item.wholesale_price || 0,
                      min_allowed_price: item.min_allowed_price || 0,
                      low_stock_threshold: item.low_stock_threshold ?? 5,
                      barcode: item.barcode || "",
                      supplier_id: item.supplier_id ? String(item.supplier_id) : "",
                      has_serials: Boolean(item.has_serials),
                      unit_of_measure: item.unit_of_measure || "pcs",
                      is_weighted: Boolean(item.is_weighted),
                      allow_decimal_qty: Boolean(item.allow_decimal_qty),
                      batch_number: item.batch_number || "",
                      expiry_date: item.expiry_date ? String(item.expiry_date).slice(0, 10) : "",
                    });
                    setShowAddModal(true);
                  }}
                  onAdjust={openAdjustment}
                  onView={openDetails}
                  onPrint={printLabel}
                  onDelete={deleteItem}
                />
              </div>
            ) : (
              <div className="min-h-0 flex-1 overflow-auto custom-scrollbar">
                <InventoryGrid
                  rows={gridRows}
                  getStockStatus={getStockStatus}
                  onView={openDetails}
                  onAdjust={openAdjustment}
                  onPrint={printLabel}
                />
              </div>
            )}
          </div>
        </section>
      </div>

      <AppDrawer
        open={detailsDrawer && !!selectedResolved}
        onClose={() => setDetailsDrawer(false)}
        title="Product Details"
        subtitle={selectedResolved?.name || "Inventory item"}
        panelClassName="sm:max-w-md"
      >
        {selectedResolved && (
          <div className="flex min-h-full flex-col p-4">
            <div className="space-y-3 pr-1">
              <InfoRow label="Product" value={selectedResolved.name} />
              <InfoRow label="Brand / Model" value={`${selectedResolved.brand || "-"} ${selectedResolved.model || ""}`.trim()} />
              <InfoRow label="Variant" value={`${selectedResolved.storage || "-"} / ${selectedResolved.color || "-"}`} />
              <InfoRow label="SKU" value={selectedResolved.sku} mono />
              <InfoRow label="Barcode" value={selectedResolved.barcode || "Not assigned"} mono />
              <InfoRow label="Category" value={selectedResolved.category} />
              <InfoRow label="Type" value={getProductType(selectedResolved)} />
              <InfoRow label="Condition" value={selectedResolved.condition || "-"} />
              <InfoRow label="Location" value={selectedResolved.location || "-"} />
              {selectedResolved.image_url && (
                <div className="rounded-xl border border-token-border-subtle dark:border-white/10 bg-surface-ground dark:bg-black/20 p-2">
                  <img src={getImageUrl(selectedResolved.image_url)} alt={selectedResolved.name} className="h-40 w-full rounded-lg object-cover" />
                </div>
              )}
              <InfoRow label="Warranty" value={`${Number(selectedResolved.warranty_days || 0)} days`} />
              <InfoRow label="Supplier" value={suppliers.find((s) => s.id === selectedResolved.supplier_id)?.name || "Direct"} />
              <InfoRow label="On hand" value={selectedResolved.quantity} />
              {stockBreakdown?.itemId === selectedResolved.id && (stockBreakdown.failed
                ? <p className="text-xs text-token-text-secondary">Reserved and available quantities could not be loaded.</p>
                : <>
                    <InfoRow label="Reserved" value={stockBreakdown.reserved} />
                    <InfoRow label="Available" value={stockBreakdown.available} />
                  </>)}
              <InfoRow label="Low Stock Threshold" value={getItemThreshold(selectedResolved)} />
              <InfoRow label="Cost Price" value={currency(selectedResolved.cost_price)} />
              <InfoRow label="Selling Price" value={currency(selectedResolved.sale_price)} />
              <InfoRow label="Status" value={getStockStatus(selectedResolved)} />
              {selectedResolved.has_serials && (
                <div className="rounded-xl border border-token-border-subtle dark:border-white/10 bg-surface-ground dark:bg-black/20 p-3">
                  <p className="text-xs font-semibold uppercase tracking-wide text-token-text-muted">IMEI / Serial Numbers</p>
                  <div className="mt-2 space-y-1 max-h-28 overflow-y-auto custom-scrollbar pr-1">
                    {serialsLoading && <p className="text-xs text-token-text-muted">Loading serials...</p>}
                    {!serialsLoading && selectedSerials.length === 0 && <p className="text-xs text-token-text-muted">No serials added yet.</p>}
                    {!serialsLoading && selectedSerials.map((s) => (
                      <div 
                        key={s.id} 
                        className="flex items-center justify-between rounded bg-white/[0.03] px-2 py-1 cursor-pointer hover:bg-white/10"
                        onClick={() => setSelectedSerialDetail(s)}
                      >
                        <span className="font-mono text-xs text-token-text-muted">{s.serial_number}</span>
                        <span className="text-[10px] uppercase text-token-text-muted">{s.status}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="rounded-xl border border-token-border-subtle dark:border-white/10 bg-surface-ground dark:bg-black/20 p-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-token-text-muted">Stock Movement Logs</p>
                <div className="mt-2 space-y-1">
                  {selectedHistory.length === 0 && <p className="text-xs text-token-text-muted">No movement history yet.</p>}
                  {selectedHistory.map((row) => (
                    <div key={row.id} className="flex items-center justify-between text-xs">
                      <span className="text-token-text-muted">{row.movement_type}</span>
                      <span className={Number(row.quantity) >= 0 ? "text-emerald-700 dark:text-emerald-300" : "text-rose-700 dark:text-rose-300"}>
                        {Number(row.quantity) >= 0 ? "+" : ""}{row.quantity}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}
      </AppDrawer>

      {showAddModal && (
        <Modal
          title={editingProductId ? "Edit product" : "Add product"}
          panelClassName="max-w-3xl"
          onClose={() => { setShowAddModal(false); resetProductForm(); }}
        >
          <div className="space-y-4">
            {/* What most products need. Everything else is under "More details". */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <FieldInput label="Product name" value={form.name} onChange={(value) => setForm({ ...form, name: value })} />
              <FieldSelect label="Category" value={form.category} onChange={(value) => setForm({ ...form, category: value })} options={categoryFieldOptions} />
              <div>
                <label className="mb-1 block text-[10px] font-black uppercase tracking-widest text-slate-500">Barcode</label>
                <div className="flex gap-2">
                  <input className="w-full rounded-xl border border-token-border-interactive bg-surface-input p-2.5 text-sm text-token-text-primary font-mono" value={form.barcode} onChange={(e) => setForm({ ...form, barcode: e.target.value })} />
                  <button type="button" onClick={generateBarcode} title="Auto-generate Barcode" className="rounded-lg border border-token-border-subtle dark:border-white/10 bg-surface-ground dark:bg-white/5 px-2.5 text-token-text-secondary dark:text-slate-100 hover:bg-slate-200 dark:hover:bg-white/10"><Barcode size={14} /></button>
                </div>
              </div>
              <FieldInput label="Cost price (LKR)" type="number" value={form.cost_price} onChange={(value) => setForm({ ...form, cost_price: Number(value) })} />
              <FieldInput label="Selling price (LKR)" type="number" value={form.sale_price} onChange={(value) => setForm({ ...form, sale_price: Number(value) })} />
              <FieldInput label="Quantity in stock" type="number" value={form.quantity} onChange={(value) => setForm({ ...form, quantity: Number(value) })} />
            </div>

            <details className="group rounded-xl border border-token-border-subtle" open={showMoreDetails} onToggle={(e) => setShowMoreDetails(e.currentTarget.open)}>
              <summary className="flex min-h-[44px] cursor-pointer items-center justify-between gap-3 px-4 text-sm font-semibold text-token-text-primary">
                <span>More details <span className="font-normal text-token-text-muted">Brand, variants, warranty, supplier, wholesale price, photo</span></span>
                <ChevronDown size={16} aria-hidden="true" className="shrink-0 transition-transform group-open:rotate-180" />
              </summary>
              <div className="space-y-4 border-t border-token-border-subtle p-4">
            {/* Step 1: Master Product & Variant Preset Selection Banner */}
            <div className="rounded-xl border border-indigo-500/30 bg-surface-ground dark:bg-indigo-950/40 p-3.5 space-y-3">
              <div>
                <label className="mb-1 block text-xs font-bold uppercase tracking-wider text-indigo-700 dark:text-indigo-300">
                  1. Master Product Family (Optional Link)
                </label>
                <SearchableSelect
                  value={form.master_product_id}
                  placeholder="-- No Master Product (Standalone SKU) --"
                  searchPlaceholder="Search master products..."
                  onChange={(e) => {
                    const mpId = e.target.value;
                    const selectedMp = masterProductsList.find((mp) => String(mp.id) === String(mpId));
                    if (selectedMp) {
                      setForm((prev) => ({
                        ...prev,
                        master_product_id: mpId,
                        selected_variant_id: "",
                        name: selectedMp.name,
                        brand: selectedMp.brand || prev.brand,
                        category: selectedMp.category || prev.category,
                        storage: "",
                        color: "",
                        image_url: selectedMp.master_image_url || prev.image_url || "",
                      }));
                    } else {
                      setForm((prev) => ({ ...prev, master_product_id: "", selected_variant_id: "", storage: "", color: "" }));
                    }
                  }}
                  className="w-full"
                  options={masterProductsList.map((mp) => {
                    const vCount = mp.variants?.length || 0;
                    return {
                      value: String(mp.id),
                      label: `${mp.name}${mp.brand ? ` (${mp.brand})` : ""} - ${vCount} variant${vCount === 1 ? "" : "s"}`,
                    };
                  })}
                />
                {(!masterProductsList.length && !loadingMasterProducts) && (
                  <p className="mt-2 text-xs text-token-text-secondary">No master products have been created yet.</p>
                )}
                {loadingMasterProducts && (
                  <p className="mt-2 text-xs text-token-text-secondary">Loading master products...</p>
                )}
              </div>

              {Boolean(form.master_product_id) && (() => {
                const selectedMp = masterProductsList.find((mp) => String(mp.id) === String(form.master_product_id));
                const mpVariants = selectedMp?.variants || [];
                if (mpVariants.length === 0) return null;
                return (
                  <div className="pt-2.5 border-t border-indigo-500/20">
                    <label className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-300">
                      2. Pick Variant Preset SKU
                    </label>
                    <SearchableSelect
                      value={form.selected_variant_id}
                      placeholder="-- Select Variant Preset --"
                      searchPlaceholder="Search variant presets..."
                      onChange={(e) => {
                        const varId = e.target.value;
                        const v = mpVariants.find((varItem) => String(varItem.id) === String(varId));
                        if (v) {
                          const attrs = v.attributes || {};
                          const attrStr = Object.entries(attrs).map(([k, val]) => `${k}: ${val}`).join(" | ");
                          setForm((prev) => ({
                            ...prev,
                            selected_variant_id: varId,
                            name: v.display_name || prev.name,
                            brand: selectedMp?.brand || prev.brand,
                            category: selectedMp?.category || prev.category,
                            storage: attrs.Storage || attrs.Length || attrs["Case Size"] || prev.storage,
                            color: attrs.Color || attrs["Band Color"] || prev.color,
                            sku: v.sku || prev.sku,
                            barcode: v.barcode || prev.barcode,
                            cost_price: v.default_cost_price ?? prev.cost_price,
                            sale_price: v.default_selling_price ?? prev.sale_price,
                            wholesale_price: v.default_wholesale_price ?? prev.wholesale_price,
                            min_allowed_price: v.min_allowed_price ?? prev.min_allowed_price,
                            shop_warranty_days: v.shop_warranty_days ?? prev.shop_warranty_days,
                            warranty_days: v.shop_warranty_days ?? prev.warranty_days,
                            supplier_warranty_days: v.supplier_warranty_days ?? prev.supplier_warranty_days,
                          }));
                          toast(`Loaded variant: ${v.display_name || v.sku} ${attrStr ? `(${attrStr})` : ""}`, "info");
                        } else {
                          setForm((prev) => ({ ...prev, selected_variant_id: "" }));
                        }
                      }}
                      className="w-full font-mono text-amber-700 dark:text-amber-200"
                      options={mpVariants.map((v) => {
                        const attrs = v.attributes || {};
                        const attrStr = Object.entries(attrs).map(([k, val]) => `${k}: ${val}`).join(", ");
                        return {
                          value: String(v.id),
                          label: `${v.display_name || v.sku} ${attrStr ? `[${attrStr}]` : ""} (SKU: ${v.sku} | LKR ${v.default_selling_price})`,
                        };
                      })}
                    />
                  </div>
                );
              })()}
            </div>

            {/* Smart Specification Banner if Master Product Selected */}
            {Boolean(form.master_product_id) && (
              <div className="rounded-xl border border-indigo-500/20 bg-indigo-500/5 p-3 flex items-center justify-between">
                <div className="flex items-center gap-2 text-xs text-indigo-700 dark:text-indigo-200">
                  <Sparkles size={16} className="text-indigo-700 dark:text-indigo-400" />
                  <span>
                    Linked to Master Family: <strong className="text-slate-900 dark:text-white">{form.name}</strong>
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  {form.category && <span className="rounded-full bg-surface-ground dark:bg-slate-800 px-2.5 py-0.5 text-[10px] font-bold text-token-text-secondary dark:text-slate-300">{form.category}</span>}
                  {form.brand && <span className="rounded-full bg-indigo-500/20 px-2.5 py-0.5 text-[10px] font-bold text-indigo-800 dark:text-indigo-300 border border-indigo-500/30">{form.brand}</span>}
                </div>
              </div>
            )}

            {/* Form Fields: Smart Dynamic Layout */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {/* Brand */}
              <FieldSelect label="Brand" value={form.brand} onChange={(value) => setForm({ ...form, brand: value })} options={brandFieldOptions} />

              {/* Show Custom Specifications Inputs ONLY if NOT linked to a Master Product */}
              {!form.master_product_id && (
                <>
                  <FieldInput 
                    label={hasCapability("size_color_variants") ? "Size / Dimension" : "Specification / Size"} 
                    value={form.storage} 
                    onChange={(value) => setForm({ ...form, storage: value })} 
                    placeholder={hasCapability("size_color_variants") ? "e.g. S, M, L, XL, 32, 42" : "e.g. 128GB, 2 Meter, 45mm"} 
                  />
                  <FieldInput 
                    label={hasCapability("size_color_variants") ? "Color / Pattern" : "Color / Finish"} 
                    value={form.color} 
                    onChange={(value) => setForm({ ...form, color: value })} 
                    placeholder={hasCapability("size_color_variants") ? "e.g. Navy Blue, Floral, Black" : "e.g. Black, Silver"} 
                  />
                  {hasCapability("season_management") && (
                    <FieldInput 
                      label="Season / Collection" 
                      value={form.model || ""} 
                      onChange={(value) => setForm({ ...form, model: value })} 
                      placeholder="e.g. Summer 2026, Festive Edition" 
                    />
                  )}
                  {!hasCapability("season_management") && (
                    <FieldInput label="Model / Sub-Variant" value={form.model} onChange={(value) => setForm({ ...form, model: value })} placeholder="e.g. Pro, Slim, 2M" />
                  )}
                </>
              )}

              {/* System & Stock Behavior Fields */}
              <FieldSelect label="Condition" value={form.condition} onChange={(value) => setForm({ ...form, condition: value })} options={["New", "Used", "Refurbished"]} />
              <FieldSelect
                label="Product Type"
                value={form.product_type}
                onChange={(value) => setForm({ ...form, product_type: value })}
                options={productTypesList.length > 0 ? productTypesList.map((pt) => pt.name) : ["Mobile Phone", "Accessory", "Spare Part", "Service"]}
              />
              <FieldInput label="Shelf / Bin Location" value={form.location} onChange={(value) => setForm({ ...form, location: value })} placeholder="Shelf A-02" />

              {/* Stock Quantities & Financial Prices */}



              <FieldInput label="Wholesale Price (LKR)" type="number" value={form.wholesale_price} onChange={(value) => setForm({ ...form, wholesale_price: Number(value) })} placeholder="B2B Dealer Price" />
              <FieldInput label="Min Allowed Price (Floor Guard)" type="number" value={form.min_allowed_price} onChange={(value) => setForm({ ...form, min_allowed_price: Number(value) })} placeholder="Minimum checkout price" />
              <FieldInput label="Low Stock Threshold Alert" type="number" value={form.low_stock_threshold} onChange={(value) => setForm({ ...form, low_stock_threshold: Number(value) })} />

              {/* Identifiers (SKU & Barcode) */}
              <div>
                <label className="mb-1 block text-[10px] font-black uppercase tracking-widest text-slate-500">SKU Code</label>
                <div className="flex gap-2">
                  <input className="w-full rounded-xl border border-token-border-interactive bg-surface-input p-2.5 text-sm text-token-text-primary font-mono placeholder:text-token-text-muted" value={form.sku} onChange={(e) => setForm({ ...form, sku: e.target.value })} placeholder="e.g. APP-IP15-128-9842" />
                  {!form.master_product_id && (
                    <button type="button" onClick={generateSku} title="Auto-generate SKU" className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-500/30 bg-indigo-600/20 px-3 text-xs font-semibold text-indigo-800 dark:text-indigo-300 hover:bg-indigo-600/40">
                      <Wand2 size={14} /> Auto
                    </button>
                  )}
                </div>
              </div>
              {/* Multi-Industry Additive Fields */}
              {hasCapability("batch_tracking") && (
                <FieldInput label="Batch / Lot Number" value={form.batch_number || ""} onChange={(value) => setForm({ ...form, batch_number: value })} placeholder="e.g. BATCH-2026-X" />
              )}
              {hasCapability("expiry_tracking") && (
                <FieldInput label="Expiry Date" type="date" value={form.expiry_date || ""} onChange={(value) => setForm({ ...form, expiry_date: value })} />
              )}
              {hasCapability("unit_conversions") && (
                <FieldSelect label="Unit of Measure" value={form.unit_of_measure || "pcs"} onChange={(value) => setForm({ ...form, unit_of_measure: value })} options={["pcs", "kg", "g", "l", "ml", "m", "pair", "box"]} />
              )}

              {/* Supplier & Warranty Breakdown */}
              <FieldSelect label="Supplier" value={form.supplier_id} onChange={(value) => setForm({ ...form, supplier_id: value })} options={["", ...suppliers.map((s) => String(s.id))]} optionLabels={["No Supplier", ...suppliers.map((s) => s.name)]} />
              
              {hasCapability("warranty_management") && (
                <>
                  <FieldInput label="Shop Warranty (Days)" type="number" value={form.shop_warranty_days || form.warranty_days} onChange={(value) => setForm({ ...form, shop_warranty_days: Number(value), warranty_days: Number(value) })} />
                  <FieldInput label="Supplier / Brand Warranty (Days)" type="number" value={form.supplier_warranty_days} onChange={(value) => setForm({ ...form, supplier_warranty_days: Number(value) })} />
                </>
              )}

              {/* Image Input */}
              <div>
                <label className="mb-1 block text-[10px] font-black uppercase tracking-widest text-slate-500">Upload Image</label>
                <div className="flex flex-wrap items-center gap-2">
                  <input aria-label="Select product photo" disabled={uploadingImage} type="file" accept="image/png,image/jpeg,image/jpg,image/webp" onChange={(e) => uploadImage(e.target.files?.[0])} className="w-full rounded-xl border border-token-border-interactive bg-surface-input p-2 text-xs text-token-text-primary" />
                  <PhotoCamera disabled={uploadingImage} onCapture={uploadImage} />
                  {uploadingImage && <span className="text-xs text-token-text-secondary">Uploading...</span>}
                </div>
              </div>
            </div>
              </div>
            </details>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-3">
              <div className="flex flex-wrap items-center gap-4">
                {(hasCapability("imei_tracking") || hasCapability("serial_tracking")) && (
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" className="h-4 w-4 rounded border-token-border-subtle dark:border-white/20 bg-surface-ground dark:bg-slate-900 text-indigo-600 focus:ring-indigo-500/30" checked={form.has_serials} onChange={(e) => setForm({ ...form, has_serials: e.target.checked })} />
                    <span className="text-xs font-semibold text-token-text-secondary">Serial / IMEI tracking</span>
                  </label>
                )}
                {hasCapability("weighted_products") && (
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" className="h-4 w-4 rounded border-token-border-subtle dark:border-white/20 bg-surface-ground dark:bg-slate-900 text-indigo-600 focus:ring-indigo-500/30" checked={form.is_weighted} onChange={(e) => setForm({ ...form, is_weighted: e.target.checked })} />
                    <span className="text-xs font-semibold text-token-text-secondary">Weighted Product</span>
                  </label>
                )}
                {hasCapability("decimal_quantities") && (
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" className="h-4 w-4 rounded border-token-border-subtle dark:border-white/20 bg-surface-ground dark:bg-slate-900 text-indigo-600 focus:ring-indigo-500/30" checked={form.allow_decimal_qty} onChange={(e) => setForm({ ...form, allow_decimal_qty: e.target.checked })} />
                    <span className="text-xs font-semibold text-token-text-secondary">Allow Decimal Qty</span>
                  </label>
                )}
              </div>

              <div className="flex gap-2">
                <button type="button" onClick={() => { setShowAddModal(false); resetProductForm(); }} className="rounded-xl border border-token-border-subtle dark:border-white/10 bg-surface-ground dark:bg-slate-900 px-4 py-2 text-xs font-bold text-token-text-secondary dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-white/5">
                  Cancel
                </button>
                <button onClick={saveProduct} className="rounded-xl bg-indigo-600 px-6 py-2 text-xs font-bold text-white hover:bg-indigo-500">
                  {editingProductId ? "Save changes" : "Add product"}
                </button>
              </div>
            </div>
          </div>
        </Modal>
      )}

      {adjustModal && (
        <AppModal open title="Adjust stock" onClose={() => { if (!adjustSaving) setAdjustModal(null); }} panelClassName="max-w-lg"
          footer={<div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" disabled={adjustSaving} onClick={() => setAdjustModal(null)}>Cancel</Button>
            <Button type="submit" form="inventory-stock-adjustment" disabled={adjustSaving || !canSaveAdjustment}>
              {adjustSaving ? "Saving…" : approvalRequiredForChange === quantityChange ? "Request approval" : "Save adjustment"}
            </Button>
          </div>}>
          <form id="inventory-stock-adjustment" onSubmit={adjustStock} className="space-y-4 p-4 sm:p-5">
            <div>
              <p className="break-words font-semibold">{adjustModal.name}</p>
              {adjustModal.sku && <p className="text-xs text-token-text-secondary">{adjustModal.sku}</p>}
            </div>
            <div role="group" aria-label="Adjustment direction" className="grid grid-cols-2 gap-2">
              {[["add", "Add stock"], ["remove", "Remove stock"]].map(([direction, label]) => (
                <Button key={direction} type="button" size="sm" variant={adjustForm.direction === direction ? "primary" : "secondary"}
                  aria-pressed={adjustForm.direction === direction} disabled={adjustSaving}
                  onClick={() => setAdjustForm((form) => ({ ...form, direction }))}>{label}</Button>
              ))}
            </div>
            <label className="block space-y-1 text-sm">
              <span>Quantity</span>
              <input type="number" min={fractionalStock ? undefined : 1} step={fractionalStock ? "any" : 1} required placeholder="Enter quantity"
                value={adjustForm.qty} disabled={adjustSaving} onChange={(event) => setAdjustForm((form) => ({ ...form, qty: event.target.value }))}
                className="w-full rounded-lg border border-token-border-interactive bg-surface-input p-2 text-token-text-primary" />
            </label>
            <div aria-live="polite" className="grid grid-cols-2 gap-3 rounded-lg border border-token-border-subtle bg-surface-ground p-3 text-sm">
              <div>Current stock <strong className="block tabular-nums">{currentStock}</strong></div>
              <div>After adjustment <strong className={`block tabular-nums ${validAmount && nextStock <= getItemThreshold(adjustModal) ? "text-amber-800 dark:text-amber-300" : ""}`}>{validAmount ? Number(nextStock.toFixed(10)) : "—"}</strong></div>
            </div>
            {validAmount && nextStock < 0 && <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">You can remove up to {currentStock} units.</p>}
            <label className="block space-y-1 text-sm">
              <span>Reason</span>
              <Select value={adjustForm.reason} disabled={adjustSaving} onChange={(event) => setAdjustForm((form) => ({ ...form, reason: event.target.value }))}>
                <option value="">Select a reason</option>
                {["Count correction", "Damage", "Missing stock", "Other"].map((reason) => <option key={reason}>{reason}</option>)}
              </Select>
            </label>
            <label className="block space-y-1 text-sm">
              <span>{adjustForm.reason === "Other" ? "Explanation (at least 5 characters)" : "Note (optional)"}</span>
              <textarea rows={2} disabled={adjustSaving} value={adjustForm.note}
                onChange={(event) => setAdjustForm((form) => ({ ...form, note: event.target.value }))}
                className="w-full rounded-lg border border-token-border-interactive bg-surface-input p-2 text-token-text-primary" />
            </label>
            {adjustError && <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">{adjustError}</p>}
          </form>
        </AppModal>
      )}

      {serialModal && (
        <Modal title={`Add Serial: ${serialModal.name}`} onClose={() => setSerialModal(null)}>
          <FieldInput label="Serial / IMEI" value={serialForm} onChange={setSerialForm} mono />
          <button onClick={manageSerials} className="mt-3 w-full rounded-xl bg-cyan-600 py-2 text-sm font-semibold text-white">Save Serial</button>
        </Modal>
      )}

      {showAIRestockModal && (
        <Modal title="AI Inventory Restock Plan" onClose={() => setShowAIRestockModal(false)}>
          {loadingAIRestock ? (
            <div className="flex flex-col items-center justify-center py-10 gap-3">
              <Sparkles size={32} className="animate-spin text-purple-700 dark:text-purple-400" />
              <p className="text-sm text-token-text-secondary">Gemini AI is analyzing inventory sales trends and stock levels...</p>
            </div>
          ) : aiRestockPlan ? (
            <div className="space-y-4 max-h-[70vh] overflow-y-auto pr-1">
              <div className="p-3.5 rounded-xl border border-purple-500/30 bg-purple-500/10 text-xs text-purple-800 dark:text-purple-200">
                <div className="flex items-center gap-2 font-bold mb-1">
                  <Sparkles size={14} className="text-purple-700 dark:text-purple-400" />
                  <span>Executive AI Summary</span>
                </div>
                <p>{aiRestockPlan.summary}</p>
                {aiRestockPlan.total_estimated_restock_cost && (
                  <p className="mt-2 text-xs font-semibold text-purple-700 dark:text-purple-300">
                    Estimated Total Restock Cost: <span className="text-emerald-700 dark:text-emerald-400 font-mono">${aiRestockPlan.total_estimated_restock_cost.toFixed(2)}</span>
                  </p>
                )}
              </div>

              <div className="space-y-2">
                <p className="text-xs font-bold uppercase tracking-wider text-token-text-secondary">Recommended Action Items</p>
                {aiRestockPlan.action_items?.length === 0 ? (
                  <p className="text-xs text-slate-500 italic">No low-stock items requiring restock currently.</p>
                ) : (
                  aiRestockPlan.action_items?.map((item, idx) => (
                    <div key={idx} className="p-3 rounded-xl border border-token-border-subtle dark:border-white/10 bg-surface-ground dark:bg-slate-900/80 flex flex-col gap-1 text-xs">
                      <div className="flex items-center justify-between font-bold text-token-text-primary">
                        <span className="text-slate-900 dark:text-white">{item.item_name} <span className="text-slate-500 font-mono text-[10px]">({item.sku})</span></span>
                        <span className={`px-2 py-0.5 rounded text-[10px] uppercase tracking-wider font-extrabold ${item.priority === "Critical" ? "bg-red-500/20 text-red-800 dark:text-red-300 border border-red-500/30" : item.priority === "High" ? "bg-amber-500/20 text-amber-800 dark:text-amber-300 border border-amber-500/30" : "bg-slate-500/20 text-token-text-secondary"}`}>
                          {item.priority}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-token-text-secondary mt-1">
                        <span>Suggested Order: <strong className="text-emerald-700 dark:text-emerald-300 font-mono">{item.suggested_order_qty} units</strong></span>
                        {item.estimated_cost && <span>Est. Cost: <strong className="text-token-text-primary font-mono">${Number(item.estimated_cost).toFixed(2)}</strong></span>}
                      </div>
                      <p className="text-[11px] text-token-text-secondary italic mt-0.5">{item.reason}</p>
                    </div>
                  ))
                )}
              </div>
            </div>
          ) : (
            <p className="text-xs text-red-700 dark:text-red-400">Failed to load AI restock forecast.</p>
          )}
        </Modal>
      )}

      {selectedSerialDetail && (
        <SerialMovementHistoryModal 
          serial={selectedSerialDetail} 
          onClose={() => setSelectedSerialDetail(null)} 
        />
      )}

      {/* 1-CLICK THERMAL BARCODE & PRICE TAG STICKER MODAL */}
      {stickerModalItem && (
        <Suspense fallback={<p role="status" className="p-3 text-sm">Loading label preview…</p>}>
          <BarcodeStickerModal open onClose={() => setStickerModalItem(null)} item={stickerModalItem} />
        </Suspense>
      )}
    </div>
  );
}

function InventoryTable({ rows, suppliers, masterProductsList = [], getProductType, getItemThreshold, getStockStatus, selectedRows, setSelectedRows, onEdit, onAdjust, onView, onPrint, onDelete }) {
  const [sortBy, setSortBy] = useState(null);
  const [sortDir, setSortDir] = useState("desc");
  const [columnsMenuAnchor, setColumnsMenuAnchor] = useState(null);
  const [rowMenuAnchor, setRowMenuAnchor] = useState(null);
  const [rowMenuItem, setRowMenuItem] = useState(null);
  const [visibleColumns, setVisibleColumns] = useState({
    image: false,
    name: true,
    sku: false,
    barcode: false,
    category: false,
    cost: false,
    selling: true,
    stock: true,
    threshold: false,
    supplier: false,
    status: true,
  });

  const getImageUrl = (value) => {
    if (!value) return "";
    if (String(value).startsWith("http://") || String(value).startsWith("https://")) return value;
    return `${API_BASE_URL}${value}`;
  };

  useEffect(() => {
    setSelectedRows([]);
  }, [rows]);

  const openRowMenu = (event, item) => {
    setRowMenuAnchor(event.currentTarget);
    setRowMenuItem(item);
  };

  const closeRowMenu = () => {
    setRowMenuAnchor(null);
    setRowMenuItem(null);
  };

  const supplierName = (item) => suppliers.find((s) => s.id === item.supplier_id)?.name || "Direct";

  const sortValue = (item, key) => {
    switch (key) {
      case "name":
        return String(item.name || "").toLowerCase();
      case "sku":
        return String(item.sku || "").toLowerCase();
      case "barcode":
        return String(item.barcode || "").toLowerCase();
      case "category":
        return String(item.category || "").toLowerCase();
      case "cost_price":
        return Number(item.cost_price || 0);
      case "sale_price":
        return Number(item.sale_price || 0);
      case "quantity":
        return Number(item.quantity || 0);
      case "supplier":
        return supplierName(item).toLowerCase();
      case "status":
        return String(getStockStatus(item) || "");
      case "id":
      default:
        return Number(item.id || 0);
    }
  };

  const sortedRows = useMemo(() => {
    if (!sortBy) return rows;
    const list = [...rows];
    list.sort((a, b) => {
      const av = sortValue(a, sortBy);
      const bv = sortValue(b, sortBy);
      if (av < bv) return sortDir === "asc" ? -1 : 1;
      if (av > bv) return sortDir === "asc" ? 1 : -1;
      return 0;
    });
    return list;
  }, [rows, sortBy, sortDir]);

  const handleSort = (key) => {
    if (sortBy === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
      return;
    }
    setSortBy(key);
    setSortDir(key === "id" ? "desc" : "asc");
  };

  const HeaderCell = ({ label, sortKey, align = "left" }) => (
    <th className={`px-3 py-3 ${align === "right" ? "text-right" : align === "center" ? "text-center" : "text-left"}`}>
      {sortKey ? (
        <button
          type="button"
          onClick={() => handleSort(sortKey)}
          className={`inline-flex items-center gap-1 font-black uppercase tracking-widest text-slate-500 hover:text-slate-300 ${align === "right" ? "justify-end" : align === "center" ? "justify-center" : ""}`}
        >
          {label}
          {sortBy === sortKey ? <span className="text-[9px] text-indigo-700 dark:text-indigo-300">{sortDir === "asc" ? "Asc" : "Desc"}</span> : null}
        </button>
      ) : (
        label
      )}
    </th>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#12182a]/60 shadow-sm dark:shadow-none">
      <div className="flex items-center justify-between border-b border-slate-200 dark:border-white/5 bg-slate-50/70 dark:bg-transparent px-3 py-2">
        <div className="text-[11px] font-black uppercase tracking-[0.16em] text-slate-600 dark:text-slate-400">Inventory list</div>
        <button
          onClick={(e) => setColumnsMenuAnchor(e.currentTarget)}
          className="rounded-lg border border-slate-200 dark:border-white/10 bg-slate-100 dark:bg-white/5 px-3 py-1.5 text-[11px] font-bold text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-white/10"
        >
          Columns
        </button>
      </div>
      <AppTableShell minWidth={760} className="rounded-none border-0 bg-surface-card !overflow-x-auto !overflow-y-hidden !overscroll-auto" aria-label="Product inventory grid">
          <AppTableHead className="!static !backdrop-blur-none">
            <tr>
              <th className="w-12 px-3 py-3">
                <input
                  type="checkbox"
                  className="h-4 w-4 rounded border-token-border-subtle dark:border-white/20 bg-surface-ground dark:bg-black/30 accent-indigo-500"
                  checked={sortedRows.length > 0 && selectedRows.length === sortedRows.length}
                  onChange={(e) => setSelectedRows(e.target.checked ? sortedRows.map((r) => r.id) : [])}
                  aria-label="Select all products"
                />
              </th>
              {visibleColumns.image && <HeaderCell label="Image" />}
              {visibleColumns.name && <HeaderCell label="Product Name" sortKey="name" />}
              {visibleColumns.sku && <HeaderCell label="SKU" sortKey="sku" />}
              {visibleColumns.barcode && <HeaderCell label="Barcode" sortKey="barcode" />}
              {visibleColumns.category && <HeaderCell label="Category" sortKey="category" />}
              {visibleColumns.cost && <HeaderCell label="Cost" sortKey="cost_price" align="right" />}
              {visibleColumns.selling && <HeaderCell label="Selling Price" sortKey="sale_price" align="right" />}
              {visibleColumns.stock && <HeaderCell label="Stock" sortKey="quantity" align="center" />}
              {visibleColumns.threshold && <HeaderCell label="Threshold" align="center" />}
              {visibleColumns.supplier && <HeaderCell label="Supplier" sortKey="supplier" />}
              {visibleColumns.status && <HeaderCell label="Status" sortKey="status" />}
              <HeaderCell label="Actions" align="right" />
            </tr>
          </AppTableHead>
          <tbody className="divide-y divide-white/5">
            {sortedRows.length === 0 && (
              <AppTableEmptyRow colSpan={Object.values(visibleColumns).filter(Boolean).length + 2} title="No products found" text="Change filters or add a new product to the inventory." />
            )}
            {sortedRows.map((item, idx) => (
              <tr
                key={item.id ?? idx}
                className={`${selectedRows.includes(item.id) ? "bg-indigo-500/10" : ""} hover:bg-indigo-500/10`}
              >
                <td className="px-3 py-3">
                  <input
                    type="checkbox"
                    className="h-4 w-4 rounded border-token-border-subtle dark:border-white/20 bg-surface-ground dark:bg-black/30 accent-indigo-500"
                    checked={selectedRows.includes(item.id)}
                    onChange={(e) => setSelectedRows(e.target.checked ? [...selectedRows, item.id] : selectedRows.filter((id) => id !== item.id))}
                    aria-label={`Select ${item.name}`}
                  />
                </td>
                {visibleColumns.image && <td className="px-3 py-3">
                  <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-token-border-subtle dark:border-white/10 bg-surface-ground dark:bg-white/[0.04]">
                    {item.image_url ? <img src={getImageUrl(item.image_url)} alt={item.name} className="h-full w-full rounded-lg object-cover" /> : <Package size={13} className="text-token-text-secondary" />}
                  </div>
                </td>}
                {visibleColumns.name && <td className="px-3 py-3">
                  <div>
                    <button type="button" className="text-left font-semibold text-token-text-primary hover:underline" onClick={() => onView(item)}>{item.name}</button>
                    <div className="flex items-center gap-1.5 mt-0.5">
                      <span className="text-[11px] text-token-text-secondary">{!visibleColumns.sku && item.sku ? `${item.sku} · ` : ""}{getProductType(item)}</span>
                      {item.master_product_id && (
                        <span className="rounded-full bg-indigo-500/10 px-2 py-0.5 text-[10px] font-bold text-indigo-800 dark:text-indigo-300 border border-indigo-500/20">
                          {masterProductsList.find((mp) => mp.id === item.master_product_id)?.name || `Master #${item.master_product_id}`}
                        </span>
                      )}
                    </div>
                  </div>
                </td>}
                {visibleColumns.sku && <td className="px-3 py-3"><span className="font-mono text-xs text-token-text-secondary">{item.sku}</span></td>}
                {visibleColumns.barcode && <td className="px-3 py-3"><span className="font-mono text-xs text-slate-500">{item.barcode || "-"}</span></td>}
                {visibleColumns.category && <td className="px-3 py-3">
                  <Badge tone={item.category === "Smartphones" ? "sky" : item.category === "Displays" ? "amber" : "indigo"}>{item.category || "-"}</Badge>
                </td>}
                {visibleColumns.cost && <td className="px-3 py-3 text-right"><span className="font-medium text-token-text-secondary">{currency(item.cost_price)}</span></td>}
                {visibleColumns.selling && <td className="px-3 py-3 text-right"><span className="font-semibold text-token-text-primary">{currency(item.sale_price)}</span></td>}
                {visibleColumns.stock && <td className="px-3 py-3 text-right"><span className="font-semibold tabular-nums text-token-text-primary">{item.quantity}</span></td>}
                {visibleColumns.threshold && <td className="px-3 py-3 text-center"><span className="text-xs text-token-text-secondary">{getItemThreshold(item)}</span></td>}
                {visibleColumns.supplier && <td className="px-3 py-3"><span className="text-token-text-secondary">{supplierName(item)}</span></td>}
                {visibleColumns.status && <td className="px-3 py-3">
                  {(() => {
                    const status = getStockStatus(item);
                    const normalized = status === "In Stock" ? "in_stock" : status === "Low Stock" ? "low_stock" : "out_of_stock";
                    return <StatusBadge status={normalized} label={status} />;
                  })()}
                </td>}
                <td className="px-3 py-3 text-right">
                  <div className="flex items-center justify-end gap-1 whitespace-nowrap">
                    <button type="button" onClick={() => onAdjust(item)} className="grid h-8 w-8 place-items-center rounded-lg text-indigo-700 dark:text-indigo-300 hover:bg-indigo-500/15" title="Adjust stock" aria-label={`Adjust stock for ${item.name}`}>
                      <Layers size={14} />
                    </button>
                    <button type="button" onClick={(e) => openRowMenu(e, item)} className="grid h-8 w-8 place-items-center rounded-lg text-token-text-secondary dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-white/10 hover:text-token-text-primary" title="Actions">
                      <MoreHorizontal size={14} />
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
      </AppTableShell>
      <ActionDropdown
        anchorEl={columnsMenuAnchor}
        open={Boolean(columnsMenuAnchor)}
        onClose={() => setColumnsMenuAnchor(null)}
      >
        {Object.entries(visibleColumns).map(([key, value]) => (
          <MenuItem key={key} onClick={() => setVisibleColumns((prev) => ({ ...prev, [key]: !prev[key] }))} sx={{ gap: 1 }}>
            <input
              type="checkbox"
              checked={value}
              readOnly
              className="h-4 w-4 rounded border-token-border-subtle dark:border-white/20 bg-surface-ground dark:bg-black/30 accent-indigo-500"
            />
            {key === "name" ? "Product Name" : key.charAt(0).toUpperCase() + key.slice(1)}
          </MenuItem>
        ))}
      </ActionDropdown>
      <ActionDropdown
        anchorEl={rowMenuAnchor}
        open={Boolean(rowMenuAnchor)}
        onClose={closeRowMenu}
      >
        <MenuItem onClick={() => { if (rowMenuItem) onView(rowMenuItem); closeRowMenu(); }}>View Details</MenuItem>
        <MenuItem onClick={() => { if (rowMenuItem) onEdit(rowMenuItem); closeRowMenu(); }}>Edit Product</MenuItem>
        <MenuItem onClick={() => { if (rowMenuItem) onPrint(rowMenuItem); closeRowMenu(); }}>Print Label</MenuItem>
        <MenuItem onClick={() => { if (rowMenuItem) onDelete(rowMenuItem); closeRowMenu(); }}>Delete</MenuItem>
      </ActionDropdown>
    </div>
  );
}

function InventoryGrid({ rows, getStockStatus, onView, onAdjust, onPrint }) {
  const getImageUrl = (value) => {
    if (!value) return "";
    if (String(value).startsWith("http://") || String(value).startsWith("https://")) return value;
    return `${API_BASE_URL}${value}`;
  };
  return (
    <div className="grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
      {rows.map((item) => {
        const status = getStockStatus(item);
        return (
          <div key={item.id} className="rounded-xl border border-token-border-subtle dark:border-white/10 bg-surface-ground dark:bg-white/[0.02] p-3">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-token-border-subtle dark:border-white/10 bg-surface-ground dark:bg-black/25">
                  {item.image_url ? (
                    <img src={getImageUrl(item.image_url)} alt={item.name} className="h-full w-full rounded-lg object-cover" />
                  ) : (
                    <Package size={14} className="text-token-text-primary" />
                  )}
                </div>
                <div>
                  <p className="text-sm font-semibold text-token-text-primary">{item.name}</p>
                  <p className="text-xs font-mono text-slate-500">{item.sku}</p>
                </div>
              </div>
              <StatusBadge status={status === "In Stock" ? "in_stock" : status === "Low Stock" ? "low_stock" : "out_of_stock"} label={status} />
            </div>
            <div className="mt-2 grid grid-cols-2 gap-1 text-xs">
              <p className="text-slate-500">Selling</p><p className="text-right text-token-text-primary">{currency(item.sale_price)}</p>
              <p className="text-slate-500">Stock</p><p className="text-right text-token-text-primary">{item.quantity}</p>
            </div>
            <div className="mt-2 flex gap-1">
              <SmallBtn label="Details" onClick={() => onView(item)} />
              <SmallBtn label="Adjust" onClick={() => onAdjust(item)} />
              <SmallBtn label="Print" onClick={() => onPrint(item)} />
            </div>
          </div>
        );
      })}
    </div>
  );
}

function IconBtn({ children, onClick, title, danger = false }) {
  return (
    <button
      title={title}
      onClick={onClick}
      className={`rounded-md border p-1.5 transition-colors ${danger ? "border-rose-500/30 bg-rose-500/10 text-rose-800 dark:text-rose-300 hover:bg-rose-500/20" : "border-token-border-subtle dark:border-white/10 bg-surface-ground dark:bg-white/[0.04] text-token-text-secondary dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-white/[0.1]"}`}
    >
      {children}
    </button>
  );
}

function SmallBtn({ label, onClick }) {
  return <button onClick={onClick} className="rounded-md border border-token-border-subtle dark:border-white/10 bg-surface-ground dark:bg-white/5 px-2 py-1 text-xs text-token-text-secondary dark:text-slate-200">{label}</button>;
}

function InfoRow({ label, value, mono = false }) {
  return (
    <div className="rounded-lg border border-token-border-subtle dark:border-white/10 bg-surface-ground dark:bg-white/[0.02] px-2.5 py-2">
      <p className="text-[10px] uppercase tracking-wide text-slate-500">{label}</p>
      <p className={`text-sm text-token-text-primary ${mono ? "font-mono" : ""}`}>{value}</p>
    </div>
  );
}

function Modal({ title, onClose, children, panelClassName = "max-w-xl" }) {
  return (
    <AppModal
      open
      onClose={onClose}
      title={title}
      panelClassName={panelClassName}
    >
      <div className="p-4">{children}</div>
    </AppModal>
  );
}

function FieldInput({ label, value, onChange, type = "text", mono = false, placeholder = "" }) {
  return (
    <div>
      <label className="mb-1 block text-[10px] font-black uppercase tracking-widest text-slate-500">{label}</label>
      <input type={type} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} className={`w-full rounded-xl border border-token-border-interactive bg-surface-input p-2.5 text-sm text-token-text-primary ${mono ? "font-mono" : ""}`} />
    </div>
  );
}

function FieldSelect({ label, value, onChange, options, optionLabels }) {
  return (
    <div>
      <label className="mb-1 block text-[10px] font-black uppercase tracking-widest text-slate-500">{label}</label>
      <Select value={value} onChange={(e) => onChange(e.target.value)} className="repair-select w-full rounded-xl border border-token-border-interactive bg-surface-input p-2.5 text-sm text-token-text-primary">
        {options.map((valueOpt, idx) => (
          <option key={`${valueOpt}-${idx}`} value={valueOpt}>
            {optionLabels ? optionLabels[idx] : valueOpt}
          </option>
        ))}
      </Select>
    </div>
  );
}

function SerialMovementHistoryModal({ serial, onClose }) {
  const [movements, setMovements] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    const fetchMovements = async () => {
      setLoading(true);
      try {
        const res = await api.get(`/inventory/serials/${serial.id}/movements`);
        if (active) setMovements(res.data || []);
      } catch (err) {
        // Ignored or handled via global error handling
      } finally {
        if (active) setLoading(false);
      }
    };
    fetchMovements();
    return () => { active = false; };
  }, [serial.id]);

  return (
    <Modal title={`Movement History: ${serial.serial_number}`} onClose={onClose} panelClassName="max-w-xl">
      {loading ? (
        <div className="flex flex-col items-center py-8">
          <div className="h-6 w-6 animate-spin rounded-full border-b-2 border-indigo-500"></div>
          <p className="mt-2 text-xs text-token-text-secondary">Loading movement history...</p>
        </div>
      ) : movements.length === 0 ? (
        <div className="py-8 text-center text-sm text-token-text-secondary">
          No movement history recorded.
        </div>
      ) : (
        <div className="relative border-l border-white/10 ml-3 pl-4 space-y-4 max-h-[60vh] overflow-y-auto custom-scrollbar">
          {movements.map((mov, i) => {
            const isOut = Number(mov.quantity || 0) < 0 || isUsed(mov.movement_type);
            const dt = new Date(mov.created_at);
            return (
              <div key={mov.id || i} className="relative">
                <div className={`absolute -left-6 top-1 h-3 w-3 rounded-full border-2 border-[#0f172a] ${isOut ? "bg-rose-400" : "bg-emerald-400"}`}></div>
                <div className="rounded-lg bg-surface-ground dark:bg-white/[0.02] border border-token-border-subtle dark:border-white/5 p-3">
                  <div className="flex justify-between items-start mb-1">
                    <span className="text-[11px] font-bold text-token-text-secondary ">{movementLabel(mov.movement_type)}</span>
                    <span className="text-[10px] text-slate-500">
                      {dt.toLocaleDateString()} {dt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </div>
                  <div className="text-xs text-token-text-secondary mt-1">
                    {mov.note || (mov.reference_type ? `${mov.reference_type} #${mov.reference_id}` : 'Manual Adjustment')}
                  </div>
                  {mov.created_by_name && (
                    <div className="text-[10px] text-slate-500 mt-1.5 flex items-center gap-1">
                      <span className="text-slate-600">By:</span> {mov.created_by_name}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </Modal>
  );
}

