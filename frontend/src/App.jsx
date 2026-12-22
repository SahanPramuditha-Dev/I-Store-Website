import { BrowserRouter, HashRouter, Navigate, Route, Routes, useLocation, useParams } from "react-router-dom";
import Layout from "./components/Layout";
import UpdateNotification from "./components/UpdateNotification";
import LicenseLockModal from "./components/LicenseLockModal";
import { bootstrapPermissions, canAccessPath, clearAuthState, getAuthValue, hasPermission, loadPermissions, NAV_PERMISSION_MAP } from "./lib/rbac";

import { Component, lazy, Suspense, useEffect, useState } from "react";
import api from "./lib/api";

function RepairRedirect() {
  const { id } = useParams();
  const searchParam = new URLSearchParams(window.location.search);
  const qVal = id || searchParam.get("search") || searchParam.get("q") || "";
  return <Navigate to={`/repairs?search=${encodeURIComponent(qVal)}`} replace />;
}

const Login = lazy(() => import("./pages/Login"));
const InvoiceView = lazy(() => import("./pages/InvoiceView"));
const Dashboard = lazy(() => import("./pages/Dashboard"));
const Repairs = lazy(() => import("./pages/Repairs"));
const Sales = lazy(() => import("./pages/Sales"));
const Quotations = lazy(() => import("./pages/Quotations"));
const Instalments = lazy(() => import("./pages/Instalments"));
const TradeIns = lazy(() => import("./pages/TradeIns"));
const StockTransfers = lazy(() => import("./pages/StockTransfers"));
const SupplierReturns = lazy(() => import("./pages/SupplierReturns"));
const ProductReservations = lazy(() => import("./pages/ProductReservations"));
const Inventory = lazy(() => import("./pages/Inventory"));
const InventoryModuleLayout = lazy(() => import("./pages/inventory/InventoryModuleLayout"));
const InventoryOverview = lazy(() => import("./pages/inventory/InventoryOverview"));
const MasterProducts = lazy(() => import("./pages/inventory/MasterProducts"));
const ProductTypes = lazy(() => import("./pages/inventory/ProductTypes"));
const InventoryVariants = lazy(() => import("./pages/inventory/InventoryVariants"));
const InventorySerials = lazy(() => import("./pages/inventory/InventorySerials"));
const InventoryMovements = lazy(() => import("./pages/inventory/InventoryMovements"));
const InventorySuppliers = lazy(() => import("./pages/inventory/InventorySuppliers"));
const InventorySupplierLedger = lazy(() => import("./pages/inventory/InventorySupplierLedger"));
const InventoryCategories = lazy(() => import("./pages/inventory/InventoryCategories"));
const InventoryBrands = lazy(() => import("./pages/inventory/InventoryBrands"));
const InventoryGrn = lazy(() => import("./pages/inventory/InventoryGrn"));
const InventoryDiscounts = lazy(() => import("./pages/inventory/InventoryDiscounts"));
const InventoryPriceAdjustments = lazy(() => import("./pages/inventory/InventoryPriceAdjustments"));
const InventoryStockTake = lazy(() => import("./pages/inventory/InventoryStockTake"));
const InventoryStockTakeSessionDetail = lazy(() => import("./pages/inventory/InventoryStockTakeSessionDetail"));
const InventorySerialDetail = lazy(() => import("./pages/inventory/InventorySerialDetail"));
const InventoryReports = lazy(() => import("./pages/inventory/InventoryReports"));
const BatchesExpiryPage = lazy(() => import("./pages/BatchesExpiryPage"));
const POS = lazy(() => import("./pages/POS"));
const Customers = lazy(() => import("./pages/Customers"));
const Warranty = lazy(() => import("./pages/Warranty"));
const ReturnsRefunds = lazy(() => import("./pages/ReturnsRefunds"));
const AdvancePayments = lazy(() => import("./pages/AdvancePayments"));
const ReportsModuleLayout = lazy(() => import("./pages/reports/ReportsModuleLayout"));
const OverviewDashboardPage = lazy(() => import("./pages/reports/subpages/OverviewDashboardPage"));
const SalesReportsPage = lazy(() => import("./pages/reports/subpages/SalesReportsPage"));
const RepairReportsPage = lazy(() => import("./pages/reports/subpages/RepairReportsPage"));
const ProfitLossReportsPage = lazy(() => import("./pages/reports/subpages/ProfitLossReportsPage"));
const ExpenseReportsPage = lazy(() => import("./pages/reports/subpages/ExpenseReportsPage"));
const InventoryReportsPage = lazy(() => import("./pages/reports/subpages/InventoryReportsPage"));
const OutstandingPaymentsPage = lazy(() => import("./pages/reports/subpages/OutstandingPaymentsPage"));
const TechnicianPerformancePage = lazy(() => import("./pages/reports/subpages/TechnicianPerformancePage"));
const ProductPerformancePage = lazy(() => import("./pages/reports/subpages/ProductPerformancePage"));
const CustomerReportsPage = lazy(() => import("./pages/reports/subpages/CustomerReportsPage"));
const SupplierReportsPage = lazy(() => import("./pages/reports/subpages/SupplierReportsPage"));
const TaxFinancialReportsPage = lazy(() => import("./pages/reports/subpages/TaxFinancialReportsPage"));
const RefundsReturnsPage = lazy(() => import("./pages/reports/subpages/RefundsReturnsPage"));
const AuditReportsPage = lazy(() => import("./pages/reports/subpages/AuditReportsPage"));
const ExportCenterPage = lazy(() => import("./pages/reports/subpages/ExportCenterPage"));
const SyncRecovery = lazy(() => import("./pages/StaffOperations").then((module) => ({ default: module.SyncRecovery })));
const ShiftHistory = lazy(() => import("./pages/StaffOperations").then((module) => ({ default: module.ShiftHistory })));
const Backup = lazy(() => import("./pages/Backup"));
const CustomerDetail = lazy(() => import("./pages/CustomerDetail"));
const PurchaseOrders = lazy(() => import("./pages/PurchaseOrders"));
const Expenses = lazy(() => import("./pages/Expenses"));
const Barcodes = lazy(() => import("./pages/Barcodes"));
const PrintCenter = lazy(() => import("./pages/PrintCenter"));
const Settings = lazy(() => import("./pages/Settings"));
const Search = lazy(() => import("./pages/Search"));
const ActivityLog = lazy(() => import("./pages/ActivityLog"));
const ClosingExceptions = lazy(() => import("./pages/ClosingExceptions"));
const FinancialControl = lazy(() => import("./pages/FinancialControl"));
const AccessDenied = lazy(() => import("./pages/AccessDenied"));
const PermissionManagement = lazy(() => import("./pages/PermissionManagement"));
const Notifications = lazy(() => import("./pages/Notifications"));
const WhatsAppManager = lazy(() => import("./pages/WhatsAppManager").then(m => ({ default: m.WhatsAppManager })));

import { CapabilityProvider, useCapabilities } from "./context/CapabilityContext";

const ROUTE_CAPABILITY_MAP = {
  "/repairs": "repairs_management",
  "/repair": "repairs_management",
  "/r": "repairs_management",
  "/warranty": "warranty_management",
  "/inventory/serials": ["serial_tracking", "imei_tracking"],
  "/inventory/batches": ["batch_tracking", "expiry_tracking"],
  "/reports/repairs": "repairs_management",
  "/reports/technician-performance": "repairs_management",
};

const ROUTE_ENTITLEMENT_MAP = {
  "/pos": "core_pos",
  "/invoice": "core_pos",
  "/inventory": "inventory",
  "/purchase": "inventory",
  "/barcodes": "inventory",
  "/repairs": "repairs",
  "/repair": "repairs",
  "/r": "repairs",
  "/warranty": "repairs",
  "/whatsapp": "smart_sms",
};

function hasRequiredCapability(requiredCapability, hasCapability) {
  const required = Array.isArray(requiredCapability) ? requiredCapability : [requiredCapability];
  return required.some((capability) => hasCapability(capability));
}

function RouteFallback() {
  return <div className="h-dvh grid place-items-center text-slate-500 dark:text-slate-400">Loading workspace...</div>;
}

class WorkspaceErrorBoundary extends Component {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error, info) {
    console.error("E Store workspace failed to render", error, info.componentStack);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="min-h-dvh grid place-items-center p-6">
        <div className="max-w-md space-y-3 text-center" role="alert">
          <h1 className="text-xl font-semibold">This page couldn’t open</h1>
          <p>Reload the workspace to try again. Unsaved changes may be lost.</p>
          <button type="button" className="rounded bg-slate-800 px-4 py-2 text-white"
            onClick={() => window.location.reload()}>
            Reload workspace
          </button>
        </div>
      </main>
    );
  }
}

function Guard({ children }) {
  const location = useLocation();
  const token = getAuthValue("token");
  const { hasCapability, hasEntitlement, isLoading } = useCapabilities();
  const [permissionsReady, setPermissionsReady] = useState(() => loadPermissions().length > 0);
  const [backendVerified, setBackendVerified] = useState(false);

  useEffect(() => {
    let active = true;
    if (!token) return () => { active = false; };
    (async () => {
      try {
        const identity = await window.istore?.desktop?.getBackendIdentity?.();
        if (identity) {
          const response = await api.get("/auth/bootstrap/status");
          const reported = response?.data || {};
          if (reported.desktop_instance_id !== identity.instanceId || String(reported.tenant_code || "") !== String(identity.tenantCode || "")) {
            throw new Error("Local backend identity does not match this desktop session");
          }
        }
        if (active) setBackendVerified(true);
      } catch {
        if (active) {
          clearAuthState();
          setBackendVerified(false);
          window.location.replace("#/login");
        }
      }
    })();
    return () => { active = false; };
  }, [token]);

  useEffect(() => {
    let active = true;
    if (!token) {
      setPermissionsReady(false);
      return () => { active = false; };
    }

    setPermissionsReady(loadPermissions().length > 0);
    bootstrapPermissions(api)
      .catch(() => [])
      .finally(() => {
        if (active) setPermissionsReady(true);
      });
    return () => { active = false; };
  }, [token]);

  if (!token) {
    clearAuthState();
    return <Navigate to="/login" replace />;
  }

  if (isLoading || !permissionsReady || !backendVerified) return <RouteFallback />;

  const permissions = loadPermissions();
  const allowed = location.pathname === "/access-denied" ? true : canAccessPath(location.pathname, permissions);

  if (!allowed && location.pathname !== "/access-denied") {
    return <Navigate to="/access-denied" replace />;
  }

  const matchedEntry = Object.entries(ROUTE_CAPABILITY_MAP).find(([prefix]) =>
    location.pathname === prefix || location.pathname.startsWith(prefix + "/")
  );
  if (matchedEntry) {
    const requiredCapability = matchedEntry[1];
    if (!hasRequiredCapability(requiredCapability, hasCapability) && location.pathname !== "/access-denied") {
      return <Navigate to="/access-denied" replace />;
    }
  }

  const entitlementEntry = Object.entries(ROUTE_ENTITLEMENT_MAP).find(([prefix]) =>
    location.pathname === prefix || location.pathname.startsWith(prefix + "/")
  );
  if (entitlementEntry && !hasEntitlement(entitlementEntry[1])) {
    return <Navigate to="/access-denied" replace />;
  }

  return children;
}

function DesktopLanding() {
  const { hasEntitlement } = useCapabilities();
  const permissions = loadPermissions();
  const preferPos = localStorage.getItem("estore.lowResource") === "true";
  if (preferPos && hasEntitlement("core_pos") && canAccessPath("/pos", permissions)) {
    return <Navigate to="/pos" replace />;
  }
  const firstAllowed = Object.entries(NAV_PERMISSION_MAP).find(
    ([path, permission]) => hasPermission(permission, permissions)
      && (path !== "/pos" || hasEntitlement("core_pos"))
  );
  return <Navigate to={firstAllowed?.[0] ?? "/access-denied"} replace />;
}

export default function App() {
  const Router = window.location.protocol === "file:" ? HashRouter : BrowserRouter;

  return <CapabilityProvider>
    <Router future={{ v7_relativeSplatPath: true, v7_startTransition: true }}>
      <LicenseLockModal />
      <UpdateNotification />
      <WorkspaceErrorBoundary>
      <Suspense fallback={<RouteFallback />}>
      <Routes>
        {window.istore?.desktop && <Route path="/" element={<Guard><DesktopLanding /></Guard>} />}
        <Route path="/login" element={<Login/>} />
        <Route element={<Guard><Layout/></Guard>}>
          <Route path="/access-denied" element={<AccessDenied/>} />
          <Route path="/dashboard" element={<Dashboard/>} />
          <Route path="/repairs" element={<Repairs/>} />
          <Route path="/repair/:id" element={<RepairRedirect/>} />
          <Route path="/repairs/:id" element={<RepairRedirect/>} />
          <Route path="/r/:id" element={<RepairRedirect/>} />
          <Route path="/sales" element={<Sales/>} />
          <Route path="/quotations" element={<Quotations/>} />
          <Route path="/instalments" element={<Instalments/>} />
          <Route path="/trade-ins" element={<TradeIns/>} />
          <Route path="/stock-transfers" element={<StockTransfers/>} />
          <Route path="/supplier-returns" element={<SupplierReturns/>} />
          <Route path="/reservations" element={<ProductReservations/>} />
          <Route path="/inventory" element={<Navigate to="/inventory/overview" replace />} />
          <Route path="/inventory/*" element={<InventoryModuleLayout/>}>
            <Route path="overview" element={<InventoryOverview/>} />
            <Route path="master-products" element={<MasterProducts/>} />
            <Route path="products" element={<Inventory/>} />
            <Route path="product-types" element={<ProductTypes/>} />
            <Route path="categories" element={<InventoryCategories/>} />
            <Route path="brands" element={<InventoryBrands/>} />
            <Route path="variants" element={<InventoryVariants/>} />
            <Route path="serials" element={<InventorySerials/>} />
            <Route path="serials/:serialId" element={<InventorySerialDetail/>} />
            <Route path="movements" element={<InventoryMovements/>} />
            <Route path="grn" element={<InventoryGrn/>} />
            <Route path="stock-take" element={<InventoryStockTake/>} />
            <Route path="stock-take/:sessionId" element={<InventoryStockTakeSessionDetail/>} />
            <Route path="price-adjustments" element={<InventoryPriceAdjustments/>} />
            <Route path="discounts" element={<InventoryDiscounts/>} />
            <Route path="reports" element={<InventoryReports/>} />
            <Route path="batches" element={<BatchesExpiryPage/>} />
            <Route path="suppliers" element={<InventorySuppliers/>} />
            <Route path="supplier-ledger" element={<InventorySupplierLedger/>} />
          </Route>
          <Route path="/purchase" element={<PurchaseOrders/>} />
          <Route path="/expenses" element={<Expenses/>} />
          <Route path="/pos" element={<POS/>} />
          <Route path="/invoice/:id" element={<InvoiceView/>} />
          <Route path="/customers" element={<Customers/>} />
          <Route path="/warranty" element={<Warranty/>} />
          <Route path="/returns" element={<ReturnsRefunds/>} />
          <Route path="/advances" element={<AdvancePayments/>} />
          <Route path="/customers/:id" element={<CustomerDetail/>} />
          <Route path="/whatsapp" element={<WhatsAppManager/>} />
          <Route path="/reports/operational-insights" element={<Dashboard insights />} />
          <Route path="/reports" element={<Navigate to="/reports/overview" replace />} />
          <Route path="/reports/*" element={<ReportsModuleLayout/>}>
            <Route path="overview" element={<OverviewDashboardPage />} />
            <Route path="sales" element={<SalesReportsPage />} />
            <Route path="repairs" element={<RepairReportsPage />} />
            <Route path="profit-loss" element={<ProfitLossReportsPage />} />
            <Route path="expenses" element={<ExpenseReportsPage />} />
            <Route path="inventory" element={<InventoryReportsPage />} />
            <Route path="outstanding-payments" element={<OutstandingPaymentsPage />} />
            <Route path="technician-performance" element={<TechnicianPerformancePage />} />
            <Route path="product-performance" element={<ProductPerformancePage />} />
            <Route path="customer-reports" element={<CustomerReportsPage />} />
            <Route path="supplier-reports" element={<SupplierReportsPage />} />
            <Route path="tax-financial" element={<TaxFinancialReportsPage />} />
            <Route path="refunds-returns" element={<RefundsReturnsPage />} />
            <Route path="audit" element={<AuditReportsPage />} />
            <Route path="export-center" element={<ExportCenterPage />} />
          </Route>
          <Route path="/barcodes" element={<Barcodes/>} />
          <Route path="/print-center" element={<PrintCenter/>} />
          <Route path="/sync-recovery" element={<SyncRecovery/>} />
          <Route path="/shift-history" element={<ShiftHistory/>} />
          <Route path="/backup" element={<Backup/>} />
          <Route path="/search" element={<Search/>} />
          <Route path="/audit" element={<ActivityLog/>} />
          <Route path="/financials/exceptions" element={<ClosingExceptions />} />
          <Route path="/financials" element={<FinancialControl/>} />
          <Route path="/permissions" element={<PermissionManagement/>} />
          <Route path="/notifications" element={<Notifications/>} />
          <Route path="/settings" element={<Settings/>} />
        </Route>
        <Route path="*" element={<Navigate to="/dashboard"/>} />
      </Routes>
    </Suspense>
    </WorkspaceErrorBoundary>
  </Router>
  </CapabilityProvider>;
}
