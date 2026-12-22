import {
  BadgeCheck, BarChart3, Bell, Boxes, CalendarCheck, ClipboardList, DatabaseBackup, LayoutDashboard, MessageCircle,
  Receipt, RotateCcw, ScrollText, Settings, ShieldCheck, ShoppingCart, SlidersHorizontal, Tag, Users, Wallet, Wrench,
} from "lucide-react";

/**
 * The side panel. A page with `children` opens its subpages underneath it.
 * `capability` hides an entry unless the store has one of the listed features.
 */
export const NAV_SECTIONS = [
  {
    id: "daily",
    items: [
      { id: "dashboard", to: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
      { id: "pos", to: "/pos", label: "Point of sale", icon: ShoppingCart },
      {
        id: "sales", label: "Sales", icon: ScrollText, children: [
          { to: "/sales", label: "Invoices", also: ["/invoice"] },
          { to: "/quotations", label: "Quotations" },
          { to: "/instalments", label: "Instalments" },
          { to: "/trade-ins", label: "Trade-ins", capability: ["trade_ins"] },
          { to: "/reservations", label: "Reservations" },
          { to: "/advances", label: "Advance payments" },
        ],
      },
      { id: "repairs", to: "/repairs", label: "Repairs", icon: Wrench },
      {
        id: "returns", label: "Returns", icon: RotateCcw, children: [
          { to: "/returns", label: "All returns" },
          { to: "/returns?tab=create", label: "New return case" },
          { to: "/returns?tab=refunds", label: "Refunds" },
          { to: "/returns?tab=exchanges", label: "Exchanges" },
          { to: "/returns?tab=damaged", label: "Damaged stock" },
          { to: "/returns?tab=credits", label: "Store credits" },
          { to: "/returns?tab=reports", label: "Return summary" },
        ],
      },
      {
        id: "warranty", label: "Warranty", icon: BadgeCheck, children: [
          { to: "/warranty", label: "Overview" },
          { to: "/warranty?tab=records", label: "All warranties" },
          { to: "/warranty?tab=claims", label: "Claims" },
          { to: "/warranty?tab=rules", label: "Warranty rules" },
          { to: "/warranty?tab=conditions", label: "What is covered" },
          { to: "/warranty?tab=reports", label: "Warranty reports" },
        ],
      },
      { id: "customers", to: "/customers", label: "Customers", icon: Users },
      {
        id: "whatsapp", label: "WhatsApp", icon: MessageCircle, children: [
          { to: "/whatsapp", label: "Overview" },
          { to: "/whatsapp?tab=inbox", label: "Inbox" },
          { to: "/whatsapp?tab=messenger", label: "Write a message" },
          { to: "/whatsapp?tab=logs", label: "Sent messages" },
          { to: "/whatsapp?tab=campaigns", label: "Campaigns" },
          { to: "/whatsapp?tab=follow_ups", label: "Follow-ups" },
          { to: "/whatsapp?tab=automation", label: "Automatic messages" },
          { to: "/whatsapp?tab=templates", label: "Message templates" },
          { to: "/whatsapp?tab=bot_builder", label: "Bot and away replies" },
          { to: "/whatsapp?tab=knowledge_base", label: "Bot answers" },
          { to: "/whatsapp?tab=diagnostics", label: "Connection" },
        ],
      },
    ],
  },
  {
    id: "stock", label: "Stock", items: [
      {
        id: "products", label: "Products", icon: Boxes, children: [
          { to: "/inventory/products", label: "All products" },
          { to: "/inventory/overview", label: "Stock overview" },
          { to: "/inventory/master-products", label: "Product models" },
          { to: "/inventory/product-types", label: "Product types" },
          { to: "/inventory/categories", label: "Categories" },
          { to: "/inventory/brands", label: "Brands" },
          { to: "/inventory/variants", label: "Variants", capability: ["variants_matrix", "size_color_variants"] },
          { to: "/inventory/serials", label: "IMEI and serials" },
          { to: "/inventory/batches", label: "Batches and expiry" },
          { to: "/inventory/price-adjustments", label: "Price changes" },
          { to: "/inventory/discounts", label: "Discounts" },
          { to: "/inventory/movements", label: "Stock history" },
          { to: "/inventory/stock-take", label: "Stock count" },
          { to: "/stock-transfers", label: "Branch transfers" },
        ],
      },
      {
        id: "labels", label: "Labels", icon: Tag, children: [
          { to: "/barcodes", label: "Overview" },
          { to: "/barcodes?tab=products", label: "Product labels" },
          { to: "/barcodes?tab=repairs", label: "Repair labels" },
          { to: "/barcodes?tab=spares", label: "Spare part labels" },
          { to: "/barcodes?tab=assets", label: "Shop asset labels" },
          { to: "/barcodes?tab=designer", label: "Label design" },
          { to: "/barcodes?tab=queue", label: "Print queue" },
          { to: "/barcodes?tab=history", label: "Print history" },
          { to: "/barcodes?tab=scanner", label: "Scanner" },
        ],
      },
      {
        id: "purchasing", label: "Purchasing", icon: ClipboardList, children: [
          { to: "/purchase", label: "Purchase orders" },
          { to: "/inventory/grn", label: "Goods receiving" },
          { to: "/supplier-returns", label: "Supplier returns" },
          { to: "/inventory/suppliers", label: "Suppliers" },
          { to: "/inventory/supplier-ledger", label: "Supplier balances" },
        ],
      },
    ],
  },
  {
    id: "business", label: "Business", items: [
      { id: "cash", to: "/shift-history", label: "Shifts and cash", icon: Wallet },
      {
        id: "closing", label: "Period closing", icon: CalendarCheck, children: [
          { to: "/financials", label: "Summary" },
          { to: "/financials?tab=cash", label: "Cash count" },
          { to: "/financials?tab=closing", label: "Close the day" },
          { to: "/financials/exceptions", label: "Closing exceptions" },
          { to: "/financials?tab=transactions", label: "Invoice check" },
          { to: "/financials?tab=payments", label: "Payment check" },
          { to: "/financials?tab=outstanding", label: "Money owed" },
          { to: "/financials?tab=discounts", label: "Discounts given" },
          { to: "/financials?tab=voids", label: "Voids and deletions" },
          { to: "/financials?tab=expenses", label: "Expense check" },
          { to: "/financials?tab=stock", label: "Stock against sales" },
          { to: "/financials?tab=technician", label: "Technician billing" },
          { to: "/financials?tab=flags", label: "Warnings" },
        ],
      },
      { id: "expenses", to: "/expenses", label: "Expenses", icon: Receipt },
      { id: "queue", to: "/notifications", label: "Alerts and approvals", icon: Bell },
      {
        id: "reports", label: "Reports", icon: BarChart3, children: [
          { to: "/reports/overview", label: "Overview" },
          { to: "/reports/operational-insights", label: "Business insights" },
          { to: "/reports/sales", label: "Sales" },
          { to: "/reports/product-performance", label: "Products sold" },
          { to: "/reports/customer-reports", label: "Customers" },
          { to: "/reports/refunds-returns", label: "Refunds" },
          { to: "/reports/profit-loss", label: "Profit and loss" },
          { to: "/reports/expenses", label: "Expenses" },
          { to: "/reports/outstanding-payments", label: "Owed to you" },
          { to: "/reports/tax-financial", label: "Tax" },
          { to: "/reports/inventory", label: "Stock value" },
          { to: "/inventory/reports", label: "Stock reports" },
          { to: "/reports/supplier-reports", label: "Suppliers" },
          { to: "/reports/repairs", label: "Repairs", capability: ["repairs_management"] },
          { to: "/reports/technician-performance", label: "Technicians", capability: ["repairs_management"] },
          { to: "/reports/audit", label: "Audit" },
          { to: "/reports/export-center", label: "Exports" },
        ],
      },
      {
        id: "settings", label: "Settings", icon: Settings, children: [
          { to: "/settings?tab=store_profile", label: "Store details" },
          { to: "/settings?tab=business_ops", label: "Selling and stock rules" },
          { to: "/settings?tab=financial_settings", label: "Money and tax" },
          { to: "/settings?tab=repair_settings", label: "Repairs" },
          { to: "/settings?tab=invoice_receipt_design", label: "Invoices and receipts" },
          { to: "/settings?tab=customer_portal", label: "Customer portal" },
          { to: "/settings?tab=notifications_alerts", label: "Notifications" },
          { to: "/settings?tab=appearance_display", label: "Appearance" },
          { to: "/settings?tab=access_control", label: "Staff accounts" },
          { to: "/settings?tab=system_apis", label: "Devices and connections" },
          { to: "/settings?tab=backup_data", label: "Backup settings" },
          { to: "/settings?tab=software_updates", label: "Software updates" },
        ],
      },
      {
        id: "permissions", label: "Staff permissions", icon: ShieldCheck, children: [
          { to: "/permissions", label: "Roles" },
          { to: "/permissions?tab=overrides", label: "Changes for one person" },
          { to: "/permissions?tab=sessions", label: "Signed in now" },
          { to: "/permissions?tab=history", label: "Permission history" },
        ],
      },
      {
        id: "backup", label: "Backups", icon: DatabaseBackup, children: [
          { to: "/backup", label: "Backup files" },
          { to: "/backup?tab=cloud", label: "Cloud backups" },
          { to: "/backup?tab=restore", label: "Restore" },
          { to: "/backup?tab=policy", label: "Backup schedule" },
          { to: "/backup?tab=diagnostics", label: "Backup health" },
          { to: "/backup?tab=danger", label: "Clear old data" },
        ],
      },
      {
        id: "tools", label: "Tools", icon: SlidersHorizontal, children: [
          { to: "/print-center", label: "Print centre" },
          { to: "/sync-recovery", label: "Sync and recovery" },
          { to: "/audit", label: "Activity log" },
        ],
      },
    ],
  },
];

export const NAV_ITEMS = NAV_SECTIONS.flatMap((section) => section.items);

const NAV_PAGES = NAV_ITEMS.flatMap((item) =>
  (item.children || [item]).map((page) => ({ ...page, item })),
);

/**
 * The side panel entry for the current address. The longest path wins, then a matching `?tab=`.
 * An unknown tab falls back to the entry without one, as the pages themselves do.
 */
export function findNavPage(pathname, search = "") {
  const tab = new URLSearchParams(search).get("tab");
  let best = null;
  let bestScore = -1;
  for (const page of NAV_PAGES) {
    const [path, query] = page.to.split("?");
    const wanted = query && new URLSearchParams(query).get("tab");
    // "reports-active" belongs to the entry for "reports".
    if (wanted && tab !== wanted && !tab?.startsWith(`${wanted}-`)) continue;
    for (const base of [path, ...(page.also || [])]) {
      const score = base.length * 2 + (query ? 1 : 0);
      if ((pathname === base || pathname.startsWith(`${base}/`)) && score > bestScore) {
        best = page;
        bestScore = score;
      }
    }
  }
  return best;
}
