const ROUTE_PERMISSION_MAP = [
  { prefix: "/dashboard", permission: "dashboard.view" },
  { prefix: "/search", permission: "search.view" },
  { prefix: "/repairs", permission: "repairs.view" },
  { prefix: "/reservations", permission: "reservation.view" },
  { prefix: "/inventory", permission: "inventory.view" },
  { prefix: "/purchase", permission: "purchasing.view" },
  { prefix: "/expenses", permission: "expenses.view" },
  { prefix: "/pos", permission: "pos.view" },
  { prefix: "/sales", permission: "pos.view" },
  { prefix: "/quotations", permission: "pos.view" },
  { prefix: "/instalments", permission: "pos.view" },
  { prefix: "/trade-ins", permission: "pos.view" },
  { prefix: "/stock-transfers", permission: "inventory.view" },
  { prefix: "/supplier-returns", permission: "purchasing.view" },
  { prefix: "/customers", permission: "customers.view" },
  { prefix: "/warranty", permission: "warranty.view" },
  { prefix: "/returns", permission: "returns.view" },
  { prefix: "/advances", permission: "advance.view" },
  { prefix: "/reports", permission: "reports.view" },
  { prefix: "/barcodes", permission: "labels.view" },
  { prefix: "/print-center", permission: ["settings.view", "pos.print", "pos.reprint", "returns.print", "warranty.print", "repairs.print_job_card", "labels.print", "advance.view"] },
  { prefix: "/sync-recovery", permission: ["reports.view", "pos.view"] },
  { prefix: "/shift-history", permission: "financial_audit.view" },
  { prefix: "/backup", permission: "backup.view" },
  { prefix: "/settings", permission: "settings.view" },
  { prefix: "/notifications", permission: "notifications.view" },
  { prefix: "/permissions", permission: "access.view" },
  { prefix: "/audit", permission: "audit.view" },
  { prefix: "/financials", permission: "financial_audit.view" },
];

export const AUTH_STORAGE_KEYS = ["token", "username", "permissions", "session_id", "login_role", "login_role_label", "full_name"];
const SESSION_AUTH_KEYS = ["token", "session_id", "permissions"];

function uniqueStrings(values) {
  return [...new Set((values || []).map((v) => String(v || "").trim()).filter(Boolean))];
}

export function getRoutePermission(pathname) {
  const path = String(pathname || "");
  const match = ROUTE_PERMISSION_MAP.find((row) => path.startsWith(row.prefix));
  return match?.permission || null;
}

export function clearAuthState() {
  AUTH_STORAGE_KEYS.forEach((key) => localStorage.removeItem(key));
  SESSION_AUTH_KEYS.forEach((key) => sessionStorage.removeItem(key));
}

export function roleToLabel(role) {
  const raw = String(role || "").trim();
  if (!raw) return "Staff";
  return raw
    .split("_")
    .map((part) => (part ? part[0].toUpperCase() + part.slice(1) : part))
    .join(" ");
}

export function getAuthValue(key) {
  return sessionStorage.getItem(key) || localStorage.getItem(key);
}

export function setSessionAuthValue(key, value, persist = false) {
  const storage = persist ? localStorage : sessionStorage;
  const otherStorage = persist ? sessionStorage : localStorage;
  storage.setItem(key, value);
  otherStorage.removeItem(key);
}

export function loadPermissions() {
  try {
    const raw = getAuthValue("permissions");
    const parsed = raw ? JSON.parse(raw) : [];
    return uniqueStrings(Array.isArray(parsed) ? parsed : []);
  } catch {
    return [];
  }
}

export function savePermissions(permissions) {
  const clean = uniqueStrings(Array.isArray(permissions) ? permissions : []);
  setSessionAuthValue("permissions", JSON.stringify(clean));
  return clean;
}

export async function bootstrapPermissions(apiClient) {
  const token = getAuthValue("token");
  if (!token) return [];

  let permissions = loadPermissions();
  if (permissions.length > 0) return permissions;

  if (!apiClient) return [];
  const res = await apiClient.get("/auth/me/permissions");
  permissions = savePermissions(res?.data?.permissions || []);
  return permissions;
}

export function hasPermission(permission, permissions = null) {
  if (!permission) return true;
  if (Array.isArray(permission)) {
    return permission.some((item) => hasPermission(item, permissions));
  }
  const list = Array.isArray(permissions) ? uniqueStrings(permissions) : loadPermissions();
  if (!Array.isArray(list) || list.length === 0) return false;
  if (list.includes("*")) return true;
  if (list.includes(permission)) return true;

  const [module] = String(permission).split(".");
  if (module && (list.includes(`${module}.*`) || list.includes(`${module}.all`))) {
    return true;
  }

  return false;
}

export function canAccessPath(pathname, permissions = null) {
  const required = getRoutePermission(pathname);
  return hasPermission(required, permissions);
}

export const NAV_PERMISSION_MAP = {
  "/dashboard": "dashboard.view",
  "/search": "search.view",
  "/repairs": "repairs.view",
  "/reservations": "reservation.view",
  "/warranty": "warranty.view",
  "/returns": "returns.view",
  "/advances": "advance.view",
  "/inventory/products": "inventory.view",
  "/purchase": "purchasing.view",
  "/expenses": "expenses.view",
  "/pos": "pos.view",
  "/customers": "customers.view",
  "/reports": "reports.view",
  "/financials": "financial_audit.view",
  "/barcodes": "labels.view",
  "/print-center": ["settings.view", "pos.print", "pos.reprint", "returns.print", "warranty.print", "repairs.print_job_card", "labels.print", "advance.view"],
  "/audit": "audit.view",
  "/backup": "backup.view",
  "/sync-recovery": "reports.view",
  "/shift-history": "financial_audit.view",
  "/settings": "settings.view",
  "/notifications": "notifications.view",
  "/permissions": "access.view",
};

export function isOwnerOrAdmin() {
  try {
    const role = String(getAuthValue("login_role") || getAuthValue("role") || "").toLowerCase();
    const label = String(getAuthValue("login_role_label") || "").toLowerCase();
    const permissions = loadPermissions();

    if (permissions.includes("*") || permissions.includes("settings.all") || permissions.includes("access.manage_permissions")) return true;
    const privilegedRoles = new Set(["owner", "admin", "system_admin", "super_admin"]);
    if (privilegedRoles.has(role) || privilegedRoles.has(label.replaceAll(" ", "_"))) return true;
    return false;
  } catch {
    return false;
  }
}
