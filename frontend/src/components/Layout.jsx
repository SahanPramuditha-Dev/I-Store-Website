import { DropdownPanel } from "./Dropdown";
import SidebarNav from "./SidebarNav";
import { NAV_SECTIONS, findNavPage } from "../config/navigation";
import { Outlet, useLocation, useNavigate } from "react-router-dom";
import {
  Wrench,
  Boxes,
  Settings,
  Database,
  LogOut,
  Bell,
  Search,
  Moon,
  Sun,
  ShieldCheck,
  Shield,
  PanelLeftClose,
  PanelLeftOpen,
  Menu,
  Wallet,
  RefreshCw,
  X,
  CheckCheck,
  ExternalLink,
  Building2,
  Store,
  ChevronDown,
  Zap,
  Check,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useFetch } from "../hooks/useFetch";
import { useCachedQuery } from "../hooks/useCachedQuery";
import { canAccessPath, clearAuthState, getAuthValue, loadPermissions, roleToLabel } from "../lib/rbac";
import { setDateDisplay } from "../lib/dateLocale";
import { normalizeRepairStatus, isRepairDelivered } from "../lib/repairStatus";
import api from "../lib/api";
import { useStoreProfile } from "../hooks/useStoreProfile";
import { useCapabilities } from "../context/CapabilityContext";
import { Button, WorkstationNotice, WorkspaceHeadingContext, WorkspaceActionsContext } from "./UI";
import AIAssistant from "./ai/AIAssistant";
import { switchThemeWithRipple } from "../lib/themeTransition";
import TerminalOnboardingModal from "./TerminalOnboardingModal";

function initials(name) {
  const s = (name || "").trim();
  if (!s) return "IS";
  const parts = s.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return s.slice(0, 2).toUpperCase();
}

function formatRelativeTime(dateStr) {
  if (!dateStr) return "";
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return "";
  const diffSec = Math.max(0, Math.floor((Date.now() - d.getTime()) / 1000));
  if (diffSec < 60) return "just now";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  if (diffSec < 604800) return `${Math.floor(diffSec / 86400)}d ago`;
  return d.toLocaleDateString([], { month: "short", day: "numeric" });
}

function getNotificationCategoryIcon(source, type) {
  const s = String(source || "").toLowerCase();
  const t = String(type || "").toLowerCase();
  if (s === "backup" || t.includes("backup")) return <Database size={13} className="text-purple-700 dark:text-purple-400 shrink-0" />;
  if (s === "inventory" || t.includes("stock")) return <Boxes size={13} className="text-amber-700 dark:text-amber-400 shrink-0" />;
  if (s === "repairs" || t.includes("repair")) return <Wrench size={13} className="text-blue-700 dark:text-blue-400 shrink-0" />;
  if (s === "pos" || t.includes("balance") || t.includes("payment")) return <Wallet size={13} className="text-emerald-700 dark:text-emerald-400 shrink-0" />;
  if (s === "warranty" || t.includes("warranty")) return <Shield size={13} className="text-cyan-700 dark:text-cyan-400 shrink-0" />;
  return <Bell size={13} className="text-slate-500 dark:text-slate-400 shrink-0" />;
}

function getNotificationAction(item) {
  if (item?.action_url && item?.action_label) {
    return { url: item.action_url, label: item.action_label };
  }
  const s = String(item?.source_module || "").toLowerCase();
  const t = String(item?.type || "").toLowerCase();
  if (s === "backup" || t.includes("backup")) return { url: "/settings", label: "Backup Settings" };
  if (s === "inventory" || t.includes("stock")) return { url: "/inventory/products", label: "View Stock" };
  if (s === "repairs" || t.includes("repair")) return { url: "/repairs", label: "View Repair" };
  if (s === "pos" || t.includes("balance") || t.includes("payment")) return { url: "/pos", label: "Open POS" };
  if (s === "warranty" || t.includes("warranty")) return { url: "/warranty", label: "View Warranty" };
  return null;
}

function sanitizeMessage(msg) {
  if (!msg) return "";
  return msg.replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?/g, (isoStr) => {
    const d = new Date(isoStr);
    if (isNaN(d.getTime())) return isoStr;
    return d.toLocaleString([], {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  });
}

export default function Layout() {
  const location = useLocation();
  const workspaceRef = useRef(null);
  const n = useNavigate();
  const [dark, setDark] = useState(() => (localStorage.getItem("theme") ?? "light") === "dark");
  const [lowResource, setLowResource] = useState(() => localStorage.getItem("estore.lowResource") === "true");
  const [collapsed, setCollapsed] = useState(null);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [viewportWidth, setViewportWidth] = useState(() => (typeof window === "undefined" ? 1920 : window.innerWidth));
  const [showNotifications, setShowNotifications] = useState(false);
  const [notificationTab, setNotificationTab] = useState("all"); // "all" | "unread" | "critical"
  const [showCommandPalette, setShowCommandPalette] = useState(false);
  const [commandQuery, setCommandQuery] = useState("");
  const [backendStatus, setBackendStatus] = useState({ available: true });
  const [checkingBackend, setCheckingBackend] = useState(false);
  const [backupStatus, setBackupStatus] = useState("");

  const checkLastBackup = async () => {
    setBackupStatus("Checking backup…");
    try {
      const { data } = await api.get("/backup/last");
      setBackupStatus(data?.last_backup_at ? `Backup ${formatRelativeTime(data.last_backup_at)}` : "No backup recorded");
    } catch {
      setBackupStatus("Backup status unavailable");
    }
  };
  const [tenantContext, setTenantContext] = useState(null);
  const [showBranchDropdown, setShowBranchDropdown] = useState(false);
  const [isSwitchingBranch, setIsSwitchingBranch] = useState(false);
  const { data: repairs } = useCachedQuery("repairs", () => api.get("/repairs").then((res) => res.data), { enabled: !lowResource });
  const { data: dashboardData } = useFetch(location.pathname === "/dashboard" ? "/dashboard" : null);
  const { data: apiNotifications, refresh: refreshNotifications } = useFetch("/notifications", { enabled: !lowResource || showNotifications });
  const { identity } = useStoreProfile();

  useEffect(() => {
    // Let the authenticated workspace finish its initial render before
    // starting Chromium for WhatsApp. This avoids a memory spike exactly at
    // sign-in on busy POS workstations.
    if (lowResource || !window.istore?.whatsapp?.start) return undefined;
    const timer = window.setTimeout(() => {
      window.istore.whatsapp.start().catch(() => {});
    }, 8000);
    return () => window.clearTimeout(timer);
  }, [lowResource]);

  useEffect(() => {
    document.documentElement.classList.toggle("low-resource", lowResource);
    localStorage.setItem("estore.lowResource", String(lowResource));
    return () => document.documentElement.classList.remove("low-resource");
  }, [lowResource]);

  const fetchTenantContext = useCallback(() => {
    api.get("/settings/tenant/context")
      .then((res) => {
        setDateDisplay(res.data);
        setTenantContext(res.data);
      })
      .catch((_err) => {});
  }, []);

  useEffect(() => {
    fetchTenantContext();
    // A new shop name or date format shows at once after saving Settings.
    window.addEventListener("estore:settings-saved", fetchTenantContext);
    return () => window.removeEventListener("estore:settings-saved", fetchTenantContext);
  }, [fetchTenantContext]);

  const handleSwitchBranch = async (branchId) => {
    if (isSwitchingBranch) return;
    setIsSwitchingBranch(true);
    try {
      await api.post(`/settings/tenant/switch-branch/${branchId}`);
      setShowBranchDropdown(false);
      fetchTenantContext();
      window.location.reload();
    } catch (err) {
      console.error("Failed to switch branch:", err);
    } finally {
      setIsSwitchingBranch(false);
    }
  };

  const permissions = useMemo(() => loadPermissions(), [location.pathname]);
  const pendingRepairs = useMemo(() => {
    const rows = Array.isArray(repairs) ? repairs : (repairs?.items || []);
    if (rows.length > 0) {
      return rows.filter((r) => normalizeRepairStatus(r.status) === "pending").length;
    }
    if (location.pathname === "/dashboard" && dashboardData?.repair_stats?.pending !== undefined) {
      return Number(dashboardData.repair_stats.pending || 0);
    }
    return 0;
  }, [repairs, dashboardData, location.pathname]);

  const notifications = useMemo(() => {
    const list = Array.isArray(apiNotifications) ? apiNotifications : [];
    // Ensure strict frontend deduplication so multiple duplicates collapse into a single card
    const seen = new Set();
    const deduped = [];
    for (const item of list) {
      const key = item.entity_type && item.entity_id != null
        ? `${item.source_module || ""}-${item.entity_type}-${item.entity_id}`
        : `${item.source_module || ""}-${item.title}`;
      if (!seen.has(key)) {
        seen.add(key);
        deduped.push({
          ...item,
          message: sanitizeMessage(item.message),
        });
      }
    }
    return deduped;
  }, [apiNotifications]);

  const unreadNotifCount = useMemo(() => {
    return notifications.filter((item) => !item.is_read || !item.is_acknowledged).length;
  }, [notifications]);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    localStorage.setItem("theme", dark ? "dark" : "light");
  }, [dark]);

  const { hasCapability, hasEntitlement } = useCapabilities();

  const canOpenPath = useCallback((to) => {
    const path = String(to || "").split("?")[0];
    const isRepairPath = /^\/(repairs?|r)(?:\/|$)/.test(path);
    if (!canAccessPath(path, permissions)) return false;
    if ((path.startsWith("/pos") || path.startsWith("/sales") || path.startsWith("/invoice")) && !hasEntitlement("core_pos")) return false;
    if ((path.startsWith("/inventory") || path.startsWith("/purchase") || path.startsWith("/barcodes")) && !hasEntitlement("inventory")) return false;
    if ((isRepairPath || path.startsWith("/warranty")) && !hasEntitlement("repairs")) return false;
    if (path.startsWith("/whatsapp") && !hasEntitlement("smart_sms")) return false;
    if (isRepairPath && !hasCapability("repairs_management")) return false;
    if (path.startsWith("/warranty") && !hasCapability("warranty_management")) return false;
    if (path.startsWith("/inventory/serials") && !hasCapability("serial_tracking") && !hasCapability("imei_tracking")) return false;
    if (path.startsWith("/inventory/batches") && !hasCapability("batch_tracking") && !hasCapability("expiry_tracking")) return false;
    return true;
  }, [permissions, hasCapability, hasEntitlement]);

  const visibleNavSections = useMemo(() => {
    const allowed = (page) =>
      canOpenPath(page.to) && (!page.capability || page.capability.some((name) => hasCapability(name)));
    return NAV_SECTIONS
      .map((section) => ({
        ...section,
        items: section.items
          .map((item) => (item.children ? { ...item, children: item.children.filter(allowed) } : item))
          .filter((item) => (item.children ? item.children.length > 0 : allowed(item))),
      }))
      .filter((section) => section.items.length > 0);
  }, [canOpenPath, hasCapability]);
  const [pageHeading, setPageHeading] = useState("");
  const [topbarActionsEl, setTopbarActionsEl] = useState(null);
  const currentPage = findNavPage(location.pathname, location.search);
  const parentTitle = currentPage?.item.children ? currentPage.item.label : "";
  const workspaceTitle = currentPage && location.pathname === currentPage.to.split("?")[0]
    ? currentPage.label
    : pageHeading || currentPage?.label;
  const navigateIfAllowed = useCallback(
    (to) => {
      if (canOpenPath(to)) {
        n(to);
        return true;
      }
      n("/access-denied");
      return false;
    },
    [canOpenPath, n]
  );
  const notificationsAllowed = canOpenPath("/notifications");
  const settingsAllowed = canOpenPath("/settings");

  useEffect(() => {
    workspaceRef.current?.scrollTo({ top: 0, left: 0, behavior: "auto" });
  }, [location.pathname]);
  const activeTenantName = localStorage.getItem("istore_active_tenant");
  const shopName = tenantContext?.organization?.name || (activeTenantName && activeTenantName !== "undefined" ? activeTenantName : null) || identity?.shopName || "E Store";
  const softwareName = identity?.softwareName || "E Store";
  const brandInitials = initials(shopName);
  const displayName = tenantContext?.user?.full_name || getAuthValue("full_name") || getAuthValue("username") || "Signed in";
  const roleLabel = roleToLabel(tenantContext?.user?.role || getAuthValue("login_role") || "staff");
  const commands = useMemo(
    () =>
      [
        { id: "open-pos", label: "Open POS", hint: "F2", to: "/pos" },
        hasCapability("repairs_management") && hasEntitlement("repairs") && { id: "create-repair", label: "Create Repair", hint: "Ctrl+R", to: "/repairs?create=1" },
        hasCapability("imei_tracking") && { id: "search-imei", label: "Search IMEI", hint: "Ctrl+I", to: "/search?focus=imei" },
        { id: "open-customer", label: "Open Customers", hint: "F3", to: "/customers" },
        { id: "open-invoice", label: "Find Invoice", hint: "F4", to: "/search?focus=invoice" },
        { id: "open-advances", label: "Open Advance Payments", hint: "ADV", to: "/advances" },
        { id: "open-notifications", label: "Open Notifications", hint: "ALERT", to: "/notifications" },
        { id: "open-print-center", label: "Open Print Center", hint: "PRINT", to: "/print-center" },
        { id: "search-hub", label: "Open Search Hub", hint: "Ctrl+K", to: "/search" },
        ...visibleNavSections.flatMap((section) => section.items).flatMap((item) =>
          (item.children || [item]).map((page) => ({
            id: `page-${page.to}`, label: page.label, hint: item.children ? item.label : "Page", to: page.to,
          }))),
      ]
        .filter(Boolean)
        .filter((command) => canOpenPath(command.to))
        .map((command) => ({ ...command, action: () => navigateIfAllowed(command.to) })),
    [canOpenPath, navigateIfAllowed, hasCapability, hasEntitlement, visibleNavSections]
  );
  const filteredCommands = useMemo(() => {
    const query = String(commandQuery || "").trim().toLowerCase();
    if (!query) return commands;
    return commands.filter((row) => row.label.toLowerCase().includes(query) || row.hint.toLowerCase().includes(query));
  }, [commands, commandQuery]);
  const connectionIssue = backendStatus?.available === false;
  const refreshBackendStatus = useCallback(async () => {
    setCheckingBackend(true);
    try {
      await api.get("/health", { timeout: 4000 });
      setBackendStatus((current) => ({ ...(current || {}), available: true }));
    } catch (error) {
      setBackendStatus((current) => ({
        ...(current || {}),
        available: false,
        error: error?.message || "Backend unavailable",
      }));
    } finally {
      setCheckingBackend(false);
    }
  }, []);

  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => {
    const onKeyDown = (event) => {
      const key = String(event.key || "");
      const ctrl = event.ctrlKey || event.metaKey;
      if (ctrl && key.toLowerCase() === "k") {
        event.preventDefault();
        if (!document.getElementById("search-hub-query")) setShowCommandPalette(true);
        return;
      }
      if (key === "Escape") {
        setShowCommandPalette(false);
        setShowNotifications(false);
        return;
      }
      // The till has its own keys: F2 search, F3 customer, F4 cash, Ctrl+R repair, Ctrl+I invoice.
      if (location.pathname === "/pos") return;
      if (key === "F2") {
        event.preventDefault();
        navigateIfAllowed("/pos");
      } else if (key === "F3") {
        event.preventDefault();
        navigateIfAllowed("/customers");
      } else if (key === "F4") {
        event.preventDefault();
        navigateIfAllowed("/search?focus=invoice");
      } else if (ctrl && key.toLowerCase() === "r") {
        event.preventDefault();
        if (hasCapability("repairs_management") && hasEntitlement("repairs")) {
          navigateIfAllowed("/repairs?create=1");
        }
      } else if (ctrl && key.toLowerCase() === "i") {
        event.preventDefault();
        if (hasCapability("imei_tracking")) navigateIfAllowed("/search?focus=imei");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [navigateIfAllowed, hasCapability, hasEntitlement, location.pathname]);

  const isMobileShell = viewportWidth < 760;
  const autoCompactSidebar = viewportWidth < 1600;
  const sidebarCollapsed = !isMobileShell && (collapsed ?? (viewportWidth < 1320));
  const sidebarWidthClass = isMobileShell ? "w-[min(286px,86vw)]" : sidebarCollapsed ? "w-[72px]" : autoCompactSidebar ? "w-[236px]" : "w-[264px]";
  const showFullSidebarText = !sidebarCollapsed;

  return (
    <div className="app-shell transition-colors duration-300">
      <div className="flex h-dvh min-h-0 overflow-hidden">
        {isMobileShell && mobileSidebarOpen ? (
          <button
            type="button"
            aria-label="Close navigation"
            className="fixed inset-0 z-40 bg-black/55 backdrop-blur-sm"
            onClick={() => setMobileSidebarOpen(false)}
          />
        ) : null}
        <aside
          id="workspace-sidebar"
          inert={isMobileShell && !mobileSidebarOpen ? "" : undefined}
          className={`dashboard-sidebar ${sidebarWidthClass} ${
            isMobileShell
              ? `fixed inset-y-0 left-0 z-50 ${mobileSidebarOpen ? "translate-x-0" : "-translate-x-full"}`
              : "relative translate-x-0"
          } px-3 py-3.5 flex min-h-0 flex-col h-full shrink-0 transition-all duration-300 ease-in-out`}
        >
          <div className={`dashboard-brand px-1 mb-3.5 pb-3 border-b border-[var(--sidebar-border)] flex items-center ${sidebarCollapsed ? "justify-center" : "justify-between"} gap-2.5`}>
            {showFullSidebarText && (
              <div className="flex min-w-0 items-center gap-2.5">
                <div className="dashboard-brand-mark h-9 w-9 rounded-xl grid place-items-center text-slate-900 dark:text-white font-extrabold text-sm shadow-sm shrink-0">
                  {brandInitials}
                </div>
                <div className="min-w-0">
                  <p className="text-base font-extrabold text-[var(--app-text)] leading-tight truncate">{shopName}</p>
                  <div className="flex items-center gap-1.5 mt-0.5">
                    <img src={`${import.meta.env.BASE_URL}nexusis-icon.svg`} alt="NEXUSIS" className="w-3 h-3 object-contain dark:invert opacity-75 shrink-0" />
                    <span className="text-[9.5px] font-semibold tracking-wider text-slate-500 dark:text-slate-400 uppercase truncate">
                      A NEXUSIS Product
                    </span>
                  </div>
                </div>
              </div>
            )}
            {sidebarCollapsed && (
              <div className="dashboard-brand-mark h-9 w-9 rounded-xl grid place-items-center text-slate-900 dark:text-white font-extrabold text-sm shadow-sm relative" title={`${shopName} — A NEXUSIS Product`}>
                {brandInitials}
                <img src={`${import.meta.env.BASE_URL}nexusis-icon.svg`} alt="NEXUSIS" className="absolute -bottom-1 -right-1 w-3.5 h-3.5 object-contain bg-slate-900 rounded-full p-0.5 border border-slate-700 dark:invert" />
              </div>
            )}
          </div>

          <SidebarNav
            sections={visibleNavSections}
            collapsed={sidebarCollapsed}
            badges={{ repairs: pendingRepairs }}
            onExpand={() => setCollapsed(false)}
            onNavigate={() => {
              if (isMobileShell) setMobileSidebarOpen(false);
            }}
          />

          <div className={`dashboard-user-card mt-2 flex shrink-0 items-center gap-2 rounded-xl border p-1.5 ${sidebarCollapsed ? "flex-col" : ""}`}>
            <div className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-indigo-600 text-xs font-bold text-white" title={sidebarCollapsed ? `${displayName} · ${roleLabel}` : undefined}>
              {initials(displayName)}
            </div>
            {showFullSidebarText && (
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-bold text-[var(--app-text)]">{displayName}</p>
                <p className="truncate text-[11px] text-[var(--sidebar-text)]">{roleLabel}</p>
              </div>
            )}
            <button
              type="button"
              onClick={async () => {
                try {
                  const sessionId = getAuthValue("session_id");
                  await api.post("/auth/logout", { session_id: sessionId || null, logout_all: false });
                } catch {
                  // local logout fallback
                }
                clearAuthState();
                n("/login");
              }}
              className="dashboard-logout-btn inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-medium text-[var(--sidebar-text)]"
              title="Lock POS"
              aria-label="Lock POS"
            >
              <LogOut size={16} aria-hidden="true" />
              {showFullSidebarText && <span>Lock POS</span>}
            </button>
          </div>
        </aside>

        <main className="dashboard-main relative flex h-full min-w-0 min-h-0 flex-1 flex-col overflow-y-auto overflow-x-hidden p-0">
          <div className="dashboard-topbar flex shrink-0 items-center justify-between gap-3">
            <div className="flex min-w-0 flex-1 items-center gap-2.5 overflow-hidden">
              <button
                onClick={() => {
                  if (isMobileShell) {
                    setMobileSidebarOpen(true);
                  } else {
                    setCollapsed(!sidebarCollapsed);
                  }
                }}
                className="dashboard-icon-btn inline-grid"
                aria-controls="workspace-sidebar"
                aria-expanded={isMobileShell ? mobileSidebarOpen : !sidebarCollapsed}
                title={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
                aria-label={isMobileShell ? "Open navigation" : sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
              >
                {isMobileShell ? <Menu size={19} /> : sidebarCollapsed ? <PanelLeftOpen size={19} /> : <PanelLeftClose size={19} />}
              </button>
              <div className="min-w-0 flex-1 flex items-center gap-2.5 overflow-hidden">
                {workspaceTitle && (
                  <h1 className="es-page-title">
                    {parentTitle && <span className="es-page-parent">{parentTitle}</span>}
                    {workspaceTitle}
                  </h1>
                )}

                {/* Organization & Branch Context Pill */}
                {tenantContext && (
                  <div className="relative hidden shrink-0 lg:block">
                    <button
                      type="button"
                      onClick={() => tenantContext.can_switch_branches && setShowBranchDropdown((v) => !v)}
                      disabled={!tenantContext.can_switch_branches}
                      aria-haspopup={tenantContext.can_switch_branches ? "menu" : undefined}
                      aria-expanded={tenantContext.can_switch_branches ? showBranchDropdown : undefined}
                      className={`flex items-center gap-2 px-3 py-1.5 rounded-xl border text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/60 ${
                        tenantContext.can_switch_branches
                          ? "bg-slate-100 hover:bg-slate-200 border-slate-300 text-slate-800 dark:bg-slate-800/80 dark:hover:bg-slate-800 dark:border-slate-700/80 dark:text-slate-200 cursor-pointer shadow-sm active:scale-95"
                          : "bg-slate-100 border-slate-300 text-slate-700 dark:bg-slate-900/60 dark:border-slate-800 dark:text-slate-400 cursor-default"
                      }`}
                      title={tenantContext.can_switch_branches ? "Switch branch" : "Assigned branch"}
                    >
                      <Building2 size={13} className="text-blue-600 dark:text-blue-400 shrink-0" />
                      <span className="max-w-[120px] md:max-w-[160px] truncate">
                        {tenantContext.active_branch?.name || "Main Branch"}
                      </span>
                      {tenantContext.can_switch_branches && (
                        <ChevronDown size={13} aria-hidden="true" className={`shrink-0 text-slate-500 dark:text-slate-400 transition-transform ${showBranchDropdown ? "rotate-180" : ""}`} />
                      )}
                    </button>

                    {/* Branch Switcher Dropdown */}
                    {showBranchDropdown && tenantContext.can_switch_branches && (
                      <>
                        <div className="fixed inset-0 z-40" onClick={() => setShowBranchDropdown(false)} />
                        <DropdownPanel className="absolute left-0 mt-2 w-64 overflow-auto p-2 z-50">
                          <div className="px-2.5 py-1.5 border-b border-slate-200 dark:border-slate-800 mb-1.5">
                            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">Organization</p>
                            <p className="text-xs font-bold text-slate-900 dark:text-white truncate">{tenantContext.organization?.name}</p>
                            <span className="inline-block mt-0.5 text-[9px] font-mono px-1.5 py-0.5 rounded bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20">
                              {tenantContext.organization?.plan}
                            </span>
                          </div>

                          <div className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                            Switch Branch / Outlet
                          </div>

                          <div className="space-y-0.5 max-h-48 overflow-y-auto custom-scrollbar">
                            {tenantContext.available_branches?.map((branch) => {
                              const isCurrent = branch.id === tenantContext.active_branch?.id;
                              return (
                                <button
                                  key={branch.id}
                                  onClick={() => handleSwitchBranch(branch.id)}
                                  disabled={isCurrent || isSwitchingBranch}
                                  className={`w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-xs font-medium text-left transition-colors ${
                                    isCurrent
                                      ? "bg-blue-50 text-blue-600 dark:bg-blue-600/15 dark:text-blue-400 font-semibold"
                                      : "text-slate-700 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white"
                                  }`}
                                >
                                  <div className="flex items-center gap-2 min-w-0">
                                    <Store size={14} className={isCurrent ? "text-blue-600 dark:text-blue-400 shrink-0" : "text-slate-500 dark:text-slate-400 shrink-0"} />
                                    <div className="min-w-0">
                                      <p className="truncate leading-tight font-semibold">{branch.name}</p>
                                      <p className="text-[10px] text-slate-500 font-mono leading-tight">{branch.code}</p>
                                    </div>
                                  </div>
                                  {isCurrent && <Check size={14} className="text-blue-600 dark:text-blue-400 shrink-0 ml-2" />}
                                </button>
                              );
                            })}
                          </div>
                        </DropdownPanel>
                      </>
                    )}
                  </div>
                )}
              </div>
            </div>
            <div className="flex min-w-0 shrink-0 items-center justify-end gap-2 xl:gap-3">
              <div ref={setTopbarActionsEl} className="workspace-topbar-slot hidden lg:flex items-center gap-2" />
              {location.pathname === "/search" ? (
                <Button size="sm" variant="secondary" onClick={() => document.getElementById("search-hub-query")?.focus()} aria-label="Focus Search Hub">
                  <Search size={14} aria-hidden="true" /> Ctrl + K
                </Button>
              ) : (
              <button
                type="button"
                onClick={() => setShowCommandPalette(true)}
                aria-label="Search workspace (Ctrl+K)"
                className="dashboard-search-trigger hidden md:inline-flex items-center justify-between gap-3 h-9 md:w-[210px] lg:w-[200px] xl:w-[220px] 2xl:w-[340px] rounded-xl border border-slate-200 bg-slate-50/80 px-3 text-xs text-slate-500 transition-colors hover:border-slate-300 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/60 dark:border-white/[0.08] dark:bg-surface-input dark:text-slate-400 dark:hover:border-white/[0.16] dark:hover:text-slate-200"
              >
                <span className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden">
                  <Search size={14} className="shrink-0 text-slate-500 dark:text-slate-400" aria-hidden="true" />
                  <span className="truncate">Search workspace…</span>
                </span>
                <kbd className="hidden xl:inline-block shrink-0 rounded-md border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-500 dark:border-white/[0.09] dark:bg-surface-elevated dark:text-slate-400">
                  Ctrl&nbsp;+&nbsp;K
                </kbd>
              </button>
              )}
              {canOpenPath("/backup") && location.pathname === "/pos" && (
                <button
                  type="button"
                  className="dashboard-icon-btn"
                  aria-label="Check last successful backup"
                  title={backupStatus || "Check last successful backup"}
                  onClick={checkLastBackup}
                >
                  <Database size={16} />
                  <span className="sr-only" aria-live="polite">{backupStatus}</span>
                </button>
              )}
              <AIAssistant />
              {notificationsAllowed ? (
                <button
                  type="button"
                  onClick={() => setShowNotifications((v) => !v)}
                  className="dashboard-icon-btn relative"
                  aria-label={unreadNotifCount > 0 ? `Notifications (${unreadNotifCount} unread)` : "Notifications"}
                  aria-expanded={showNotifications}
                  aria-haspopup="dialog"
                  title={unreadNotifCount > 0 ? `${unreadNotifCount} active alert${unreadNotifCount > 1 ? "s" : ""}` : "Notifications"}
                >
                  <Bell size={18} aria-hidden="true" />
                  {unreadNotifCount > 0 && (
                    <span className="absolute -top-1 -right-1 flex h-5 min-w-[1.25rem] items-center justify-center rounded-full bg-rose-500 px-1 text-xs font-bold tabular-nums text-white shadow-sm ring-2 ring-white dark:ring-slate-900">
                      {unreadNotifCount > 99 ? "99+" : unreadNotifCount}
                    </span>
                  )}
                </button>
              ) : null}
              {window.istore?.desktop && (
                <button
                  type="button"
                  className="dashboard-icon-btn"
                  aria-label="Low-resource mode"
                  aria-pressed={lowResource}
                  title="Low-resource mode. Skips WhatsApp auto-start on the next launch."
                  onClick={() => setLowResource((enabled) => !enabled)}
                >
                  <Zap size={18} aria-hidden="true" className={lowResource ? "text-amber-500" : undefined} />
                </button>
              )}
              <button
                type="button"
                className="dashboard-icon-btn"
                aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}
                title={dark ? "Switch to light mode" : "Switch to dark mode"}
                onClick={(event) => switchThemeWithRipple(event.currentTarget, () => setDark((previous) => !previous))}
              >
                {dark ? <Moon size={18} aria-hidden="true" /> : <Sun size={18} aria-hidden="true" />}
              </button>
              <button
                type="button"
                onClick={() => navigateIfAllowed("/settings")}
                aria-label={settingsAllowed ? "Open account settings" : "Settings unavailable for this role"}
                title={settingsAllowed ? "Open account settings" : "Settings unavailable for this role"}
                disabled={!settingsAllowed}
                className="dashboard-avatar-btn"
              >
                {initials(displayName)}
              </button>
            </div>
          </div>

          {showNotifications && (
            <>
              {/* Backdrop for outside-click dismiss */}
              <div
                className="fixed inset-0 z-[9990]"
                onClick={() => setShowNotifications(false)}
              />
              <div
                role="dialog"
                aria-label="Alerts and notifications"
                onKeyDown={(e) => { if (e.key === "Escape") setShowNotifications(false); }}
                className="dashboard-notifications app-modal-panel fixed sm:absolute right-3 sm:right-5 top-16 sm:top-[4.5rem] z-[9995] w-[calc(100vw-1.5rem)] sm:w-[460px] max-h-[calc(100vh-5.5rem)] rounded-2xl p-0 shadow-2xl flex flex-col overflow-hidden border border-slate-200 dark:border-white/10 bg-white dark:bg-[#111520]"
              >
                {/* Header */}
                <div className="px-4 py-3 border-b border-slate-200 dark:border-white/[0.08] flex items-center justify-between gap-2 shrink-0 bg-slate-50/90 dark:bg-white/[0.02]">
                  <div className="flex items-center gap-2">
                    <h4 className="text-sm font-semibold text-slate-900 dark:text-white">Alerts & Notifications</h4>
                    {unreadNotifCount > 0 && (
                      <span className="whitespace-nowrap inline-flex items-center text-[11px] font-semibold tabular-nums px-2 py-0.5 rounded-full bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20 shrink-0">
                        {unreadNotifCount} new
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    {unreadNotifCount > 0 && (
                      <button
                        type="button"
                        onClick={async () => {
                          await api.put("/notifications/read-all").catch(() => {});
                          refreshNotifications?.();
                        }}
                        className="text-xs font-medium text-slate-500 hover:text-indigo-600 dark:hover:text-indigo-300 flex items-center gap-1 transition-colors"
                        title="Mark all as read"
                      >
                        <CheckCheck size={13} aria-hidden="true" /> Mark all read
                      </button>
                    )}
                    {notificationsAllowed ? (
                      <button
                        type="button"
                        onClick={() => {
                          setShowNotifications(false);
                          navigateIfAllowed("/notifications");
                        }}
                        className="text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline flex items-center gap-0.5"
                      >
                        All <ExternalLink size={11} aria-hidden="true" />
                      </button>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => setShowNotifications(false)}
                      aria-label="Close notifications"
                      className="p-1.5 rounded-lg text-slate-500 dark:text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/60"
                      title="Close"
                    >
                      <X size={15} aria-hidden="true" />
                    </button>
                  </div>
                </div>

                {/* Filter Tabs */}
                <div className="flex items-center gap-1 px-3 py-2 border-b border-slate-200/80 dark:border-white/5 bg-slate-100/50 dark:bg-slate-950/30 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setNotificationTab("all")}
                    className={`px-2.5 py-1 rounded-lg font-bold transition ${
                      notificationTab === "all"
                        ? "bg-white dark:bg-white/10 text-indigo-600 dark:text-indigo-300 shadow-sm"
                        : "text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                    }`}
                  >
                    All ({notifications.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setNotificationTab("unread")}
                    className={`px-2.5 py-1 rounded-lg font-bold transition ${
                      notificationTab === "unread"
                        ? "bg-white dark:bg-white/10 text-indigo-600 dark:text-indigo-300 shadow-sm"
                        : "text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                    }`}
                  >
                    Unread ({unreadNotifCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => setNotificationTab("critical")}
                    className={`px-2.5 py-1 rounded-lg font-bold transition ${
                      notificationTab === "critical"
                        ? "bg-white dark:bg-white/10 text-rose-600 dark:text-rose-300 shadow-sm"
                        : "text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                    }`}
                  >
                    Critical (
                    {
                      notifications.filter((n) => {
                        const s = String(n.severity || "").toLowerCase();
                        return s === "critical" || s === "high";
                      }).length
                    }
                    )
                  </button>
                </div>

                {/* Notifications List */}
                <div className="p-3 overflow-y-auto space-y-2.5 flex-1 max-h-[calc(100vh-12rem)]">
                  {notifications
                    .filter((item) => {
                      if (notificationTab === "unread") return !item.is_read || !item.is_acknowledged;
                      if (notificationTab === "critical") {
                        const s = String(item.severity || "").toLowerCase();
                        return s === "critical" || s === "high";
                      }
                      return true;
                    })
                    .sort((a, b) => {
                      const priority = (item) => Number(!item.is_read && ["critical", "danger"].includes(String(item.severity).toLowerCase()));
                      return priority(b) - priority(a);
                    })
                    .map((item) => {
                      const severity = String(item.severity || "info").toLowerCase();
                      const isCritical = severity === "critical" || severity === "danger";
                      const isWarning = severity === "warning" || severity === "high" || severity === "medium";
                      const isUnread = !item.is_read;
                      const relTime = formatRelativeTime(item.created_at);
                      const action = getNotificationAction(item);

                      return (
                        <div
                          key={item.id}
                          className={`group rounded-xl border p-3 transition text-left relative cursor-pointer ${
                            isUnread
                              ? isCritical
                                ? "border-rose-500/30 bg-rose-500/[0.04] dark:bg-rose-950/20 hover:border-rose-500/50"
                                : isWarning
                                ? "border-amber-500/30 bg-amber-500/[0.04] dark:bg-amber-950/20 hover:border-amber-500/50"
                                : "border-indigo-500/30 bg-indigo-500/[0.03] dark:bg-indigo-950/20 hover:border-indigo-500/50"
                              : "border-slate-200 dark:border-white/5 bg-slate-50/50 dark:bg-slate-950/20 hover:border-slate-300 dark:hover:border-white/15 opacity-75 hover:opacity-100"
                          }`}
                          onClick={async () => {
                            if (!item?.id) return;
                            if (isUnread) {
                              await api.put(`/notifications/${item.id}/read`).catch(() => {});
                              refreshNotifications?.();
                            }
                            if (action?.url) {
                              setShowNotifications(false);
                              navigateIfAllowed(action.url);
                            }
                          }}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-center gap-1.5 min-w-0">
                              {getNotificationCategoryIcon(item.source_module, item.type)}
                              <p className="text-xs font-bold text-slate-900 dark:text-white leading-tight break-words">
                                {isCritical && item.source_module === "inventory" ? item.title?.replace(/^Low Stock:/i, "Out of stock:") : item.title}
                              </p>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              {relTime && (
                                <span className="text-[10px] text-slate-500 dark:text-slate-400 font-mono">
                                  {relTime}
                                </span>
                              )}
                              <span
                                className={`text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded shrink-0 ${
                                  isCritical
                                    ? "bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20"
                                    : isWarning
                                    ? "bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20"
                                    : "bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border border-indigo-500/20"
                                }`}
                              >
                                {String(item.severity || "info")}
                              </span>
                            </div>
                          </div>

                          <p className="mt-1.5 text-[11px] text-slate-600 dark:text-slate-300 leading-normal">
                            {item.message}
                          </p>

                          <div className="mt-2.5 flex items-center justify-between gap-2 pt-2 border-t border-slate-200/60 dark:border-white/5">
                            <span className="text-[9px] font-mono font-medium text-slate-500 dark:text-slate-400 uppercase tracking-wider">
                              {item.source_module || "system"}
                            </span>
                            <div className="flex items-center gap-1.5">
                              {action && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setShowNotifications(false);
                                    navigateIfAllowed(action.url);
                                  }}
                                  className="rounded-lg border border-indigo-200 dark:border-indigo-500/30 bg-indigo-50 dark:bg-indigo-500/10 px-2 py-0.5 text-[10px] font-bold text-indigo-600 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-500/20 transition flex items-center gap-1"
                                >
                                  {action.label} <ExternalLink size={10} />
                                </button>
                              )}
                              {!item.is_acknowledged ? (
                                <button
                                  type="button"
                                  onClick={async (event) => {
                                    event.stopPropagation();
                                    await api.put(`/notifications/${item.id}/ack`).catch(() => {});
                                    refreshNotifications?.();
                                  }}
                                  className="rounded-lg border border-slate-300 dark:border-white/10 px-2 py-0.5 text-[10px] font-bold text-slate-700 dark:text-slate-300 bg-white dark:bg-white/5 hover:border-indigo-500/50 hover:bg-slate-50 dark:hover:bg-white/10 transition"
                                >
                                  Acknowledge
                                </button>
                              ) : (
                                <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                                  <Check size={11} aria-hidden="true" /> Acknowledged
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}

                  {notifications.length === 0 && (
                    <div className="py-10 text-center flex flex-col items-center justify-center">
                      <div className="h-10 w-10 rounded-full bg-emerald-500/10 text-emerald-500 flex items-center justify-center mb-2">
                        <ShieldCheck size={20} />
                      </div>
                      <p className="text-xs font-bold text-slate-700 dark:text-slate-300">All Clear!</p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">No active alerts requiring attention.</p>
                    </div>
                  )}
                </div>
              </div>
            </>
          )}

          {showCommandPalette && (
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Command palette"
              className="app-modal-backdrop fixed inset-0 z-[10060] flex items-start justify-center bg-black/60 p-4 sm:pt-24 backdrop-blur-sm"
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  setShowCommandPalette(false);
                  setCommandQuery("");
                }
              }}
              onClick={() => {
                setShowCommandPalette(false);
                setCommandQuery("");
              }}
            >
              <div
                className="app-modal-panel w-full max-w-2xl max-h-[80vh] overflow-hidden rounded-2xl border border-slate-200 bg-white text-slate-900 dark:border-white/10 dark:bg-[#111520] dark:text-slate-100 shadow-2xl"
                onClick={(event) => event.stopPropagation()}
              >
                <div className="border-b border-slate-200 dark:border-white/[0.08] p-3.5 flex items-center gap-2.5">
                  <Search size={17} className="text-slate-500 dark:text-slate-400 shrink-0" aria-hidden="true" />
                  <input
                    autoFocus
                    aria-label="Search commands or pages"
                    name="command-palette-search"
                    autoComplete="off"
                    value={commandQuery}
                    onChange={(event) => setCommandQuery(event.target.value)}
                    placeholder="Type a command or jump to page…"
                    className="w-full bg-transparent text-sm font-medium text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none"
                  />
                  <kbd className="shrink-0 rounded-md border border-slate-200 bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-500 dark:border-white/10 dark:bg-white/[0.06] dark:text-slate-400">
                    ESC
                  </kbd>
                </div>
                <div className="max-h-[calc(80vh-64px)] overflow-y-auto overscroll-contain p-2">
                  {filteredCommands.map((row) => (
                    <button
                      key={row.id}
                      type="button"
                      onClick={() => {
                        row.action();
                        setShowCommandPalette(false);
                        setCommandQuery("");
                      }}
                      className="mb-1 flex w-full items-center justify-between rounded-xl border border-transparent px-3.5 py-2.5 text-left text-sm font-medium text-slate-700 dark:text-slate-200 transition-colors hover:border-indigo-400/35 hover:bg-indigo-50 dark:hover:bg-indigo-500/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/60"
                    >
                      <span className="truncate text-slate-800 dark:text-slate-100">{row.label}</span>
                      <span className="shrink-0 rounded-md border border-slate-200 dark:border-white/10 bg-slate-100 dark:bg-white/[0.05] px-2 py-0.5 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        {row.hint}
                      </span>
                    </button>
                  ))}
                  {filteredCommands.length === 0 && (
                    <p className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">No commands match your search.</p>
                  )}
                </div>
              </div>
            </div>
          )}

          {connectionIssue ? (
            <WorkstationNotice
              tone="amber"
              title="Store service unavailable"
              text="Checkout, saves and printing may fail until the store service reconnects."
              className="mb-2 shrink-0 rounded-xl px-3 py-2"
              right={
                <Button
                  type="button"
                  size="sm"
                  variant="warning"
                  onClick={refreshBackendStatus}
                  disabled={checkingBackend}
                  className="min-h-9 shrink-0"
                >
                  <RefreshCw size={14} className={checkingBackend ? "animate-spin" : ""} />
                  Retry
                </Button>
              }
            />
          ) : null}

          <div ref={workspaceRef} className="app-workspace-host min-h-0 min-w-0 flex-1 w-full max-w-none overflow-x-hidden overflow-y-auto custom-scrollbar px-3 sm:px-4 pb-3 sm:pb-4 pt-2 sm:pt-2.5">
            <WorkspaceHeadingContext.Provider value={setPageHeading}>
              <WorkspaceActionsContext.Provider value={topbarActionsEl}>
                <Outlet context={{ canOpenPath }} />
              </WorkspaceActionsContext.Provider>
            </WorkspaceHeadingContext.Provider>
          </div>
        </main>
        <TerminalOnboardingModal />
      </div>
    </div>
  );
}
