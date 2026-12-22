import InventoryExport from "./InventoryExport";
import { MenuItem } from "@mui/material";
import { ActionDropdown } from "../../components/Dropdown";
import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useFetch } from "../../hooks/useFetch";
import api from "../../lib/api";
import { downloadCsv, downloadPdf, paginateRows } from "../../lib/tableUtils";
import { AppCard, StickyTable } from "../../components/MuiPrimitives";
import AppDrawer from "../../components/layout/AppDrawer";
import AppModal from "../../components/layout/AppModal";
import { Layers, Eye, MoreHorizontal, Package, Hash, CheckCircle, Tag } from "lucide-react";

const currency = (n) => `LKR ${Number(n || 0).toLocaleString()}`;

export default function InventoryVariants() {
  const navigate = useNavigate();
  const { data, refresh } = useFetch("/inventory/variants");
  const rows = data || [];

  const [actionsMenu, setActionsMenu] = useState(null);
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);

  // Drawer state for drill-down items
  const [selectedVariant, setSelectedVariant] = useState(null);
  const [itemsLoading, setItemsLoading] = useState(false);
  const [variantItems, setVariantItems] = useState([]);

  // Bulk Price Modal state
  const [priceModalVariant, setPriceModalVariant] = useState(null);
  const [newPrice, setNewPrice] = useState("");
  const [priceSubmitting, setPriceSubmitting] = useState(false);
  const [priceError, setPriceError] = useState("");

  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    const matching = !s ? rows : rows.filter((row) =>
      [row.brand, row.model, row.storage, row.color, row.condition, row.category].some((value) =>
        String(value || "").toLowerCase().includes(s)
      )
    );
    return [...matching].sort((a, b) => `${a.brand || ""} ${a.model || ""}`.localeCompare(`${b.brand || ""} ${b.model || ""}`));
  }, [rows, q]);

  const { pageRows, totalPages } = paginateRows(filtered, page, 20);

  // Open drill-down drawer
  const handleOpenDrawer = async (variant) => {
    setSelectedVariant(variant);
    setItemsLoading(true);
    try {
      const queryParams = new URLSearchParams({
        brand: variant.brand || "",
        model: variant.model || "",
        storage: variant.storage || "",
        color: variant.color || "",
        condition: variant.condition || "",
        category: variant.category || "",
      }).toString();

      const res = await api.get(`/inventory/variants/items?${queryParams}`);
      setVariantItems(res.data || []);
    } catch (err) {
      console.error("Failed to load variant items", err);
      setVariantItems([]);
    } finally {
      setItemsLoading(false);
    }
  };

  // Open price edit modal
  const handleOpenPriceModal = (variant) => {
    setPriceModalVariant(variant);
    setNewPrice(variant.avg_sale_price || "");
    setPriceError("");
  };

  // Submit bulk price update
  const handleBulkPriceSubmit = async (e) => {
    e.preventDefault();
    if (!priceModalVariant) return;
    const priceVal = parseFloat(newPrice);
    if (isNaN(priceVal) || priceVal <= 0) {
      setPriceError("Please enter a valid price greater than 0");
      return;
    }

    setPriceSubmitting(true);
    setPriceError("");
    try {
      await api.post("/inventory/variants/bulk-price", {
        brand: priceModalVariant.brand || "",
        model: priceModalVariant.model || "",
        storage: priceModalVariant.storage || "",
        color: priceModalVariant.color || "",
        condition: priceModalVariant.condition || "",
        category: priceModalVariant.category || "",
        new_sale_price: priceVal,
      });
      setPriceModalVariant(null);
      refresh();
    } catch (err) {
      setPriceError(err.message || "Failed to update price");
    } finally {
      setPriceSubmitting(false);
    }
  };

  // Quick ingest / add item for variant
  const handleCreateForVariant = (variant) => {
    navigate("/inventory/products", {
      state: {
        openAddProduct: true,
        prefill: {
          brand: variant.brand || "",
          model: variant.model || "",
          storage: variant.storage || "",
          color: variant.color || "",
          condition: variant.condition || "",
          category: variant.category || "",
        },
      },
    });
  };

  return (
    <>
      <AppCard
        title="Variant Catalog Matrix"
        subtitle="Aggregated stock, pricing, and serialized items grouped by spec combination."
        actions={
          <div className="flex flex-wrap items-center gap-2">
      <ActionDropdown anchorEl={actionsMenu?.anchor} open={Boolean(actionsMenu)} onClose={() => setActionsMenu(null)}>
        <MenuItem onClick={() => { handleOpenPriceModal(actionsMenu.row); setActionsMenu(null); }}>Adjust Price</MenuItem>
        <MenuItem onClick={() => { handleCreateForVariant(actionsMenu.row); setActionsMenu(null); }}>Add Stock</MenuItem>
      </ActionDropdown>
            <input
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setPage(1);
              }}
              placeholder="Search specs, brand, model..."
              className="w-64 rounded-lg border border-token-border-interactive bg-surface-input px-3 py-2 text-sm text-token-text-primary placeholder:text-token-text-muted focus:border-indigo-500 focus:outline-none"
            />
            <InventoryExport onCsv={() =>
                downloadCsv(
                  "inventory-variants.csv",
                  [
                    { label: "Brand", value: "brand" },
                    { label: "Model", value: "model" },
                    { label: "Storage", value: "storage" },
                    { label: "Color", value: "color" },
                    { label: "Condition", value: "condition" },
                    { label: "Category", value: "category" },
                    { label: "Quantity", value: "quantity" },
                    { label: "Product Batches", value: "product_count" },
                    { label: "Avg Sale Price", value: "avg_sale_price" },
                  ],
                  filtered
                )} onPdf={async () =>
                downloadPdf(
                  "inventory-variants",
                  "Inventory Variants Report",
                  [
                    { label: "Brand", value: "brand" },
                    { label: "Model", value: "model" },
                    { label: "Storage", value: "storage" },
                    { label: "Color", value: "color" },
                    { label: "Condition", value: "condition" },
                    { label: "Category", value: "category" },
                    { label: "Quantity", value: "quantity" },
                    { label: "Product Batches", value: "product_count" },
                    { label: "Avg Sale Price", value: "avg_sale_price" },
                  ],
                  filtered
                )} />
          </div>
        }
      >
        <StickyTable
          maxHeight={560}
          rows={pageRows}
          rowKey={(_, i) => i}
          columns={[
            {
              key: "model",
              label: "Model and options",
              render: (row) => (
                <div>
                  <div className="font-semibold text-token-text-primary">{[row.brand, row.model].filter(Boolean).join(" ") || "Unspecified model"}</div>
                  <div className="text-xs text-token-text-secondary">{[row.storage, row.color, row.condition].filter(Boolean).join(" · ") || "—"}</div>
                </div>
              ),
            },
            {
              key: "category",
              label: "Category",
              render: (r) => (
                <span className="text-token-text-secondary">{r.category || "-"}</span>
              ),
            },
            {
              key: "quantity",
              label: "Stock Qty",
              align: "right",
              render: (r) => (
                <span className={`font-bold ${r.quantity > 0 ? "text-emerald-700 dark:text-emerald-400" : "text-rose-700 dark:text-rose-400"}`}>
                  {r.quantity}
                </span>
              ),
            },
            {
              key: "avg_sale_price",
              label: "Avg Sale",
              align: "right",
              render: (r) => (
                <span className="font-mono text-indigo-700 dark:text-indigo-300">
                  {currency(r.avg_sale_price)}
                </span>
              ),
            },
            {
              key: "actions",
              label: "Actions",
              align: "center",
              render: (r) => (
                <div className="flex items-center justify-center gap-1">
                  <button
                    title="View Stock Items & Serials"
                    onClick={() => handleOpenDrawer(r)}
                    className="inline-flex items-center gap-1 rounded-md bg-indigo-600/20 border border-indigo-500/30 px-2 py-1 text-xs font-semibold text-indigo-800 dark:text-indigo-200 hover:bg-indigo-600/40"
                  >
                    <Eye size={13} /> View Items
                  </button>
                  <button type="button" aria-label="Variant actions" aria-haspopup="menu" aria-expanded={actionsMenu?.row === r}
                    className="rounded-md border border-token-border-subtle bg-surface-ground p-1 text-token-text-primary"
                    onClick={(event) => setActionsMenu({ anchor: event.currentTarget, row: r })}>
                    <MoreHorizontal size={16} />
                  </button>
                </div>
              ),
            },
          ]}
        />
        <div className="mt-3 flex items-center justify-between text-xs text-token-text-secondary">
          <span>
            Total <strong className="text-token-text-primary">{filtered.length}</strong> unique variant specifications
          </span>
          <div className="inline-flex items-center gap-1">
            <button
              disabled={page <= 1}
              onClick={() => setPage((p) => p - 1)}
              className="rounded border border-token-border-subtle dark:border-white/10 bg-surface-ground dark:bg-white/5 px-2.5 py-1 font-semibold hover:bg-slate-200 dark:hover:bg-white/10 disabled:opacity-40"
            >
              Prev
            </button>
            <span className="px-2">
              Page {page} of {totalPages || 1}
            </span>
            <button
              disabled={page >= totalPages}
              onClick={() => setPage((p) => p + 1)}
              className="rounded border border-token-border-subtle dark:border-white/10 bg-surface-ground dark:bg-white/5 px-2.5 py-1 font-semibold hover:bg-slate-200 dark:hover:bg-white/10 disabled:opacity-40"
            >
              Next
            </button>
          </div>
        </div>
      </AppCard>

      {/* Drill-Down Side Drawer */}
      <AppDrawer
        open={Boolean(selectedVariant)}
        onClose={() => setSelectedVariant(null)}
        side="right"
        panelClassName="max-w-2xl"
        title={
          selectedVariant
            ? `${selectedVariant.brand || ""} ${selectedVariant.model || ""}`.trim() || "Variant Stock Items"
            : "Variant Stock Items"
        }
        subtitle={
          selectedVariant
            ? `${selectedVariant.storage || ""} | ${selectedVariant.color || ""} | ${selectedVariant.condition || ""}`
            : ""
        }
      >
        {itemsLoading ? (
          <div className="flex h-64 items-center justify-center text-sm text-token-text-muted">
            Loading matching inventory items & serial numbers...
          </div>
        ) : variantItems.length === 0 ? (
          <div className="flex h-64 flex-col items-center justify-center gap-2 text-token-text-muted">
            <Package size={32} className="opacity-40" />
            <p className="text-sm">No active inventory items found for this spec variant.</p>
          </div>
        ) : (
          <div className="space-y-4 pr-1">
            {variantItems.map((item) => (
              <div
                key={item.id}
                className="rounded-xl border border-token-border-subtle dark:border-white/10 bg-surface-ground dark:bg-slate-900/60 p-4 space-y-3"
              >
                <div className="flex items-start justify-between">
                  <div>
                    <h4 className="font-bold text-token-text-muted text-sm">{item.name}</h4>
                    <p className="text-xs text-token-text-muted flex items-center gap-2 mt-0.5">
                      <span>SKU: {item.sku || "N/A"}</span>
                      <span>•</span>
                      <span>Category: {item.category || "Unassigned"}</span>
                    </p>
                  </div>
                  <div className="text-right">
                    <div className="text-xs font-semibold text-token-text-muted">Stock Qty</div>
                    <div className="text-base font-extrabold text-emerald-700 dark:text-emerald-400">{item.quantity}</div>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 text-xs rounded-lg bg-surface-ground dark:bg-black/30 p-2.5 border border-token-border-subtle dark:border-white/5">
                  <div>
                    <span className="text-token-text-muted block">Unit Cost:</span>
                    <span className="font-mono text-token-text-muted">{currency(item.cost_price)}</span>
                  </div>
                  <div>
                    <span className="text-token-text-muted block">Unit Sale Price:</span>
                    <span className="font-mono text-indigo-700 dark:text-indigo-300">{currency(item.sale_price)}</span>
                  </div>
                </div>

                {/* Serials List */}
                <div>
                  <div className="flex items-center gap-1 text-xs font-bold text-token-text-muted mb-2">
                    <Hash size={13} className="text-indigo-700 dark:text-indigo-400" />
                    Tracking Serials & IMEIs ({item.serials?.length || 0})
                  </div>
                  {item.serials?.length === 0 ? (
                    <p className="text-xs text-token-text-muted italic">No individual serial numbers tracked for this batch.</p>
                  ) : (
                    <div className="max-h-40 overflow-y-auto space-y-1 pr-1">
                      {item.serials.map((s) => (
                        <div
                          key={s.id}
                          className="flex items-center justify-between rounded bg-surface-ground dark:bg-white/5 px-2.5 py-1.5 text-xs border border-token-border-subtle dark:border-white/5"
                        >
                          <span className="font-mono text-token-text-muted">{s.serial_number}</span>
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                              s.status === "available"
                                ? "bg-emerald-500/20 text-emerald-800 dark:text-emerald-300 border border-emerald-500/30"
                                : s.status === "sold"
                                ? "bg-slate-700 text-token-text-secondary"
                                : "bg-amber-500/20 text-amber-800 dark:text-amber-300 border border-amber-500/30"
                            }`}
                          >
                            {s.status}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </AppDrawer>

      {/* Bulk Price Adjustment Modal */}
      <AppModal
        open={Boolean(priceModalVariant)}
        onClose={() => setPriceModalVariant(null)}
        title="Bulk Price Adjustment for Variant"
        maxWidth="sm"
      >
        {priceModalVariant && (
          <form onSubmit={handleBulkPriceSubmit} className="space-y-4">
            <div className="rounded-lg bg-surface-ground dark:bg-slate-900 p-3 text-xs space-y-1 border border-token-border-subtle dark:border-white/10">
              <div className="text-token-text-secondary">Target Variant Specification:</div>
              <div className="font-bold text-token-text-primary text-sm">
                {priceModalVariant.brand} {priceModalVariant.model}
              </div>
              <div className="text-indigo-700 dark:text-indigo-300">
                {priceModalVariant.storage || "N/A"} | {priceModalVariant.color || "N/A"} | {priceModalVariant.condition || "N/A"}
              </div>
              <div className="text-token-text-secondary pt-1">
                Current Avg Sale Price: <strong className="text-token-text-primary">{currency(priceModalVariant.avg_sale_price)}</strong>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-token-text-secondary mb-1">
                New Sale Price (LKR)
              </label>
              <input
                type="number"
                step="0.01"
                min="1"
                required
                value={newPrice}
                onChange={(e) => setNewPrice(e.target.value)}
                placeholder="Enter new sale price"
                className="w-full rounded-lg border border-token-border-interactive bg-surface-input px-3 py-2 text-sm text-token-text-primary placeholder:text-token-text-muted focus:border-indigo-500 focus:outline-none font-mono"
              />
            </div>

            {priceError && (
              <div className="rounded bg-rose-500/10 border border-rose-500/20 px-3 py-2 text-xs text-rose-800 dark:text-rose-300">
                {priceError}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2 border-t border-white/10">
              <button
                type="button"
                onClick={() => setPriceModalVariant(null)}
                className="rounded-lg border border-token-border-subtle dark:border-white/10 bg-surface-ground dark:bg-white/5 px-4 py-2 text-xs font-bold text-token-text-secondary dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-white/10"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={priceSubmitting}
                className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-500 disabled:opacity-50"
              >
                {priceSubmitting ? "Updating..." : "Apply New Price"}
              </button>
            </div>
          </form>
        )}
      </AppModal>
    </>
  );
}
