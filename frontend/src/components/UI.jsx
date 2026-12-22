import { createContext, forwardRef, useContext, useEffect, useLayoutEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { SearchableSelect } from "./Dropdown";
import { Boxes, AlertTriangle, CheckCircle2, Info } from "lucide-react";
import { isOwnerOrAdmin } from "../lib/rbac";

export function PageTitle({ title, subtitle, action, className = "" }) {
  return <div className={cx("flex min-w-0 items-start justify-between gap-3", className)}>
    <div className="min-w-0">
      <h1 className="truncate text-xl font-bold tracking-tight text-slate-900 dark:text-white xl:text-2xl">{title}</h1>
      {subtitle && <p className="mt-1 max-w-3xl text-sm text-slate-500 dark:text-slate-400">{subtitle}</p>}
    </div>
    {action ? <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">{action}</div> : null}
  </div>;
}

export const WorkspaceHeadingContext = createContext(null);
// DOM node in the workspace top bar where page-level actions are portaled on wide screens.
export const WorkspaceActionsContext = createContext(null);

const TOPBAR_ACTIONS_QUERY = "(min-width: 1024px)";

function useMediaQuery(query) {
  const [matches, setMatches] = useState(() =>
    typeof window !== "undefined" && typeof window.matchMedia === "function" ? window.matchMedia(query).matches : false,
  );
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return undefined;
    const mql = window.matchMedia(query);
    const onChange = () => setMatches(mql.matches);
    onChange();
    mql.addEventListener?.("change", onChange);
    return () => mql.removeEventListener?.("change", onChange);
  }, [query]);
  return matches;
}

export function PageHeader({
  eyebrow,
  title,
  subtitle,
  action,
  actions,
  meta,
  className = "",
  compact = false,
  sticky = false,
}) {
  const headerAction = actions || action;
  const setWorkspaceHeading = useContext(WorkspaceHeadingContext);
  const topbarActionsEl = useContext(WorkspaceActionsContext);
  const wideScreen = useMediaQuery(TOPBAR_ACTIONS_QUERY);
  useLayoutEffect(() => {
    if (!setWorkspaceHeading || typeof title !== "string" || !title.trim()) return;
    setWorkspaceHeading(title);
    return () => setWorkspaceHeading("");
  }, [setWorkspaceHeading, title]);

  if (setWorkspaceHeading && typeof title === "string" && title.trim()) {
    if (!headerAction && !meta) return null;
    const portalActions = Boolean(headerAction && topbarActionsEl && wideScreen);
    const portaled = portalActions
      ? createPortal(<div className="workspace-topbar-actions flex items-center gap-2">{headerAction}</div>, topbarActionsEl)
      : null;
    if (portalActions && !meta) return portaled;
    return (
      <>
        {portaled}
        <div
          className={cx(
            "flex min-w-0 shrink-0 flex-wrap items-center gap-2 py-0.5",
            meta ? "justify-between" : "justify-end",
          )}
        >
          {meta && <div className="flex min-w-0 flex-wrap items-center gap-2">{meta}</div>}
          {headerAction && !portalActions && <div className="flex flex-wrap items-center justify-end gap-2">{headerAction}</div>}
        </div>
      </>
    );
  }

  return (
    <header
      className={cx(
        "app-page-header dashboard-hero flex min-w-0 shrink-0 flex-wrap items-end justify-between gap-3 rounded-2xl border p-4 xl:p-5",
        sticky ? "sticky top-0 z-20 rounded-2xl border border-slate-200 bg-white/95 dark:border-white/10 dark:bg-slate-950/85 p-3 backdrop-blur-xl shadow-sm" : "",
        className,
      )}
    >
      <div className="min-w-0">
        <h1 className={cx("truncate font-black tracking-tight text-slate-900 dark:text-white", compact ? "text-lg xl:text-xl" : "text-xl xl:text-2xl")}>{title}</h1>
        {subtitle ? <p className={cx("mt-1 max-w-3xl text-slate-600 dark:text-slate-300", compact ? "text-xs" : "text-xs xl:text-sm")}>{subtitle}</p> : null}
        {meta ? <div className="mt-2 flex flex-wrap gap-2">{meta}</div> : null}
      </div>
      {headerAction ? <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">{headerAction}</div> : null}
    </header>
  );
}

export function PageContainer({
  children,
  className = "",
  compact = false,
  scroll = false,
  padded = false,
  as: Component = "div",
}) {
  return (
    <Component
      className={cx(
        "flex min-h-0 min-w-0 max-w-full flex-col",
        compact ? "gap-3 text-sm" : "gap-4",
        scroll ? "overflow-y-auto overflow-x-hidden custom-scrollbar" : "",
        padded ? "p-3 md:p-4" : "pb-4",
        className,
      )}
    >
      {children}
    </Component>
  );
}

function FilterToolbarGroup({ children, className = "" }) {
  return <div className={cx("flex min-w-[200px] flex-1 flex-wrap items-center gap-2", className)}>{children}</div>;
}

function FilterToolbarActions({ children, className = "" }) {
  return <div className={cx("flex shrink-0 flex-wrap items-center justify-end gap-2", className)}>{children}</div>;
}

function FilterToolbarRoot({
  children,
  right,
  className = "",
  compact = false,
  sticky = false,
  ariaLabel = "Filter toolbar",
}) {
  return (
    <div
      className={cx(
        "app-filter-toolbar rounded-xl border border-slate-200 bg-white dark:border-white/[0.08] dark:bg-surface-card",
        compact ? "p-2" : "p-2.5",
        sticky ? "sticky top-0 z-20 backdrop-blur-md" : "",
        className,
      )}
      role="search"
      aria-label={ariaLabel}
    >
      <div className="flex min-w-[220px] flex-1 flex-wrap items-center gap-2">{children}</div>
      {right ? <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">{right}</div> : null}
    </div>
  );
}

export const FilterToolbar = Object.assign(FilterToolbarRoot, {
  Group: FilterToolbarGroup,
  Actions: FilterToolbarActions,
});

const cardTones = new Map([
  ["success", "green"], ["green", "green"], ["emerald", "green"],
  ["warning", "amber"], ["amber", "amber"],
  ["danger", "red"], ["red", "red"], ["rose", "red"],
  ["brand", "indigo"], ["indigo", "indigo"],
  ["ai", "violet"], ["violet", "violet"], ["purple", "violet"],
  ["info", "sky"], ["sky", "sky"], ["blue", "sky"],
  ["neutral", "neutral"], ["slate", "neutral"], ["white", "neutral"],
]);

export function StatCard({ title, value, tone = "neutral", children }) {
  return (
    <div className={`panel app-stat-card p-4 kpi-${cardTones.get(tone) || "neutral"}`}>
      <p className="text-slate-500 dark:text-slate-400 text-xs font-medium">{title}</p>
      {children ?? <p className="mt-2 text-2xl font-bold tracking-tight tabular-nums text-slate-900 dark:text-white">{value}</p>}
    </div>
  );
}

export function KpiCard({
  title,
  value,
  hint,
  icon,
  tone = "info",
  className = "",
}) {
  return (
    <div className={`app-kpi-card kpi kpi-${cardTones.get(tone) || "sky"} ${className}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{title}</p>
          <p
            className="mt-1.5 min-w-0 break-words text-xl font-bold tracking-tight tabular-nums leading-tight text-slate-900 dark:text-white xl:text-2xl"
            title={typeof value === "string" || typeof value === "number" ? String(value) : undefined}
          >
            {value}
          </p>
          {hint && <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">{hint}</p>}
        </div>
        {icon && (
          <div className="kpi-icon shrink-0" aria-hidden="true">
            {icon}
          </div>
        )}
      </div>
    </div>
  );
}

export function SectionCard({
  title,
  subtitle,
  right,
  children,
  className = "",
  bodyClassName = "",
  headerClassName = "",
  footer = null,
  compact = false,
  noPadding = false,
  role,
  "aria-label": ariaLabel,
}) {
  const paddingClass = noPadding ? "" : compact ? "p-3" : "p-4 xl:p-5";
  return <section className={cx("app-section-card panel min-w-0 overflow-hidden", paddingClass, className)} role={role} aria-label={ariaLabel}>
    {(title || right) && <div className={cx("mb-3 flex min-w-0 items-start justify-between gap-3", headerClassName)}>
      {title ? (
        <div className="min-w-0">
          <h3 className={cx("font-bold leading-tight text-slate-900 dark:text-white", compact ? "text-sm" : "text-base xl:text-lg")}>{title}</h3>
          {subtitle && <p className="text-xs text-slate-500 mt-1">{subtitle}</p>}
        </div>
      ) : <span />}
      {right ? <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">{right}</div> : null}
    </div>}
    <div className={cx("min-h-0 min-w-0 flex-1", bodyClassName)}>{children}</div>
    {footer ? <div className="mt-3 border-t border-white/10 pt-3">{footer}</div> : null}
  </section>;
}

function cx(...parts) {
  return parts.filter(Boolean).join(" ");
}

export function Button({
  children,
  className = "",
  variant = "primary",
  size = "md",
  ...props
}) {
  const variantClass =
    variant === "secondary" ? "btn-secondary"
    : variant === "danger" ? "btn-danger"
    : variant === "warning" ? "btn-warning"
    : variant === "success" ? "btn-success"
    : variant === "approval-required" ? "btn-warning"
    : variant === "disabled-permission" ? "btn-disabled-permission"
    : variant === "ghost" ? "btn-ghost"
    : "btn-primary";

  const sizeClass =
    size === "sm" ? "btn-sm"
    : size === "lg" ? "btn-lg"
    : "btn-md";

  return (
    <button className={cx("btn", variantClass, sizeClass, className)} {...props}>
      {children}
    </button>
  );
}

export const Input = forwardRef(function Input({ className = "", ...props }, ref) {
  return <input ref={ref} className={cx("field", className)} {...props} />;
});

export { ActionDropdown, AppSelect, DropdownPanel, Select, SearchableSelect, SuggestionDropdown } from "./Dropdown";
export { ActionMenu, SegmentedControl } from "./ui/CompoundControls";

export function ProductSelect({
  value,
  onChange,
  products = [],
  placeholder = "-- Select Product / SKU --",
  className = "",
  disabled = false,
  size = "md",
  fullWidth = true,
}) {
  const options = useMemo(() => {
    return (products || []).map((p) => {
      const skuStr = p.sku ? ` (${p.sku})` : "";
      const priceVal = p.sale_price !== undefined && p.sale_price !== null ? Number(p.sale_price) : null;
      const qtyVal = p.quantity !== undefined && p.quantity !== null ? Number(p.quantity) : null;

      return {
        value: String(p.id),
        label: `${p.name || "Unnamed Item"}${skuStr}${priceVal !== null ? ` | LKR ${priceVal.toLocaleString("en-LK")}` : ""}${qtyVal !== null ? ` | Stock: ${qtyVal}` : ""}`,
        subText: `${p.sku || ""} ${p.barcode || ""}`,
        customRender: (
          <div style={{ display: "flex", flexDirection: "column", width: "100%", gap: "3px", py: "3px", boxSizing: "border-box" }}>
            <div style={{ fontWeight: 700, color: "var(--ds-text, #0f172a)", fontSize: "13px", lineHeight: "1.3", wordBreak: "break-word" }}>
              {p.name || "Unnamed Product"}
            </div>
            {p.sku && (
              <div style={{ fontSize: "11px", fontFamily: "monospace", color: "var(--ds-text-muted, #64748b)", fontWeight: 600, letterSpacing: "0.02em" }}>
                {p.sku}
              </div>
            )}
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", marginTop: "2px", fontSize: "12px" }}>
              {priceVal !== null ? (
                <span style={{ color: "var(--ds-success, #16a34a)", fontWeight: 700 }}>
                  LKR {priceVal.toLocaleString("en-LK", { minimumFractionDigits: 2 })}
                </span>
              ) : (
                <span />
              )}
              {qtyVal !== null && (
                <span style={{ color: qtyVal > 0 ? "var(--ds-primary, #4f46e5)" : "var(--ds-danger, #dc2626)", fontWeight: 700, fontSize: "11px" }}>
                  {qtyVal > 0 ? `Stock: ${qtyVal}` : "Out of Stock"}
                </span>
              )}
            </div>
          </div>
        ),
      };
    });
  }, [products]);

  return (
    <SearchableSelect
      value={value}
      onChange={onChange}
      options={options}
      placeholder={placeholder}
      searchPlaceholder="Search product by name, SKU, or barcode..."
      className={className}
      disabled={disabled}
      size={size}
      fullWidth={fullWidth}
    />
  );
}

export function CustomerSelect({
  value,
  onChange,
  customers = [],
  placeholder = "Walk-in Customer",
  searchPlaceholder = "Search customer by name or phone...",
  className = "",
  disabled = false,
  size = "md",
  fullWidth = true,
}) {
  const options = useMemo(() => {
    const list = [
      {
        value: "",
        label: placeholder,
        subText: "walk-in default",
        customRender: (
          <div style={{ py: "2px", color: "var(--ds-text-muted, #64748b)", fontStyle: "italic", fontSize: "13px", fontWeight: 600 }}>
            {placeholder}
          </div>
        ),
      },
    ];

    (customers || []).forEach((c) => {
      const phoneStr = c.phone ? ` (${c.phone})` : "";
      list.push({
        value: String(c.id),
        label: `${c.name || "Customer"}${phoneStr}`,
        subText: `${c.name || ""} ${c.phone || ""} ${c.email || ""}`,
        customRender: (
          <div style={{ display: "flex", flexDirection: "column", width: "100%", gap: "2px", py: "2px", boxSizing: "border-box" }}>
            <div style={{ fontWeight: 700, color: "var(--ds-text, #0f172a)", fontSize: "13px", lineHeight: "1.3", wordBreak: "break-word" }}>
              {c.name || "Unnamed Customer"}
            </div>
            {c.phone && (
              <div style={{ fontSize: "11px", color: "var(--ds-text-muted, #64748b)", fontWeight: 500 }}>
                {c.phone}
              </div>
            )}
          </div>
        ),
      });
    });
    return list;
  }, [customers, placeholder]);

  return (
    <SearchableSelect
      value={value}
      onChange={onChange}
      options={options}
      placeholder={placeholder}
      searchPlaceholder={searchPlaceholder}
      className={className}
      disabled={disabled}
      size={size}
      fullWidth={fullWidth}
    />
  );
}

export function Badge({ children, className = "", tone = "slate" }) {
  const toneClass =
    tone === "success" || tone === "green" ? "badge badge-success"
    : tone === "danger" || tone === "red" ? "badge badge-danger"
    : tone === "warning" || tone === "amber" ? "badge badge-warning"
    : tone === "info" || tone === "sky" ? "badge badge-info"
    : tone === "brand" || tone === "indigo" ? "badge badge-indigo"
    : tone === "ai" || tone === "purple" || tone === "violet" ? "badge badge-ai"
    : "badge badge-slate";
  return <span className={cx(toneClass, className)}>{children}</span>;
}

function normalizeStatusKey(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function titleFromStatus(value) {
  const raw = String(value || "").trim();
  if (!raw) return "Unknown";
  return raw
    .replace(/[_-]+/g, " ")
    .split(/\s+/)
    .map((part) => (part ? part[0].toUpperCase() + part.slice(1) : part))
    .join(" ");
}

const STATUS_BADGE_META = {
  repair: {
    pending: { label: "Pending", tone: "amber" },
    diagnosing: { label: "Diagnosing", tone: "sky" },
    waiting_for_parts: { label: "Waiting for Parts", tone: "amber" },
    repairing: { label: "Repairing", tone: "indigo" },
    quality_checking: { label: "Quality Checking", tone: "sky" },
    completed: { label: "Completed", tone: "green" },
    delivered: { label: "Delivered", tone: "green" },
    cancelled: { label: "Cancelled", tone: "red" },
  },
  payment: {
    unpaid: { label: "Unpaid", tone: "red" },
    partial: { label: "Partial", tone: "amber" },
    paid: { label: "Paid", tone: "green" },
    refunded: { label: "Refunded", tone: "sky" },
    cancelled: { label: "Cancelled", tone: "red" },
  },
  warranty: {
    active: { label: "Active", tone: "green" },
    expiring: { label: "Expiring", tone: "amber" },
    expired: { label: "Expired", tone: "red" },
    claimed: { label: "Claimed", tone: "indigo" },
    rejected: { label: "Rejected", tone: "red" },
    replaced: { label: "Replaced", tone: "indigo" },
    voided: { label: "Voided", tone: "red" },
    pending_inspection: { label: "Pending Inspection", tone: "amber" },
    under_review: { label: "Under Review", tone: "sky" },
    waiting_parts: { label: "Waiting Parts", tone: "indigo" },
    resolved: { label: "Resolved", tone: "green" },
    repaired: { label: "Repaired", tone: "sky" },
  },
  return: {
    pending: { label: "Pending", tone: "amber" },
    inspected: { label: "Inspected", tone: "sky" },
    approved: { label: "Approved", tone: "green" },
    rejected: { label: "Rejected", tone: "red" },
    refunded: { label: "Refunded", tone: "green" },
    exchanged: { label: "Exchanged", tone: "sky" },
    closed: { label: "Closed", tone: "slate" },
    cancelled: { label: "Cancelled", tone: "red" },
  },
  inventory: {
    in_stock: { label: "In Stock", tone: "green" },
    low_stock: { label: "Low Stock", tone: "amber" },
    out_of_stock: { label: "Out of Stock", tone: "red" },
    reserved: { label: "Reserved", tone: "indigo" },
    damaged: { label: "Damaged", tone: "red" },
  },
};

const STATUS_ALIASES = {
  in_progress: "repairing",
  waiting_parts: "waiting_for_parts",
  waiting_for_part: "waiting_for_parts",
  quality_check: "quality_checking",
  canceled: "cancelled",
  complete: "completed",
  partially_paid: "partial",
  part_paid: "partial",
  active_warranty: "active",
  expiring_soon: "expiring",
  pending_review: "under_review",
  out: "out_of_stock",
  low: "low_stock",
  available: "in_stock",
};

const STATUS_TONE_ALIASES = {
  critical: "red",
  high: "red",
  danger: "red",
  error: "red",
  medium: "amber",
  warning: "amber",
  low: "sky",
  info: "sky",
  success: "green",
};

export function getStatusBadgeMeta(status, domain = "generic") {
  const normalizedDomain = normalizeStatusKey(domain || "generic");
  const rawKey = normalizeStatusKey(status);
  const key = STATUS_ALIASES[rawKey] || rawKey;
  const meta = STATUS_BADGE_META[normalizedDomain]?.[key];
  if (meta) return { ...meta, key, domain: normalizedDomain };

  const fallbackDomain = Object.keys(STATUS_BADGE_META).find((domainKey) => STATUS_BADGE_META[domainKey]?.[key]);
  if (fallbackDomain) {
    return { ...STATUS_BADGE_META[fallbackDomain][key], key, domain: fallbackDomain };
  }

  const genericTone =
    key.includes("cancel") || key.includes("reject") || key.includes("void") || key.includes("out") || key.includes("expired")
      ? "red"
      : key.includes("pending") || key.includes("partial") || key.includes("wait") || key.includes("low")
      ? "amber"
      : key.includes("paid") || key.includes("active") || key.includes("complete") || key.includes("approve") || key.includes("delivered")
      ? "green"
      : key.includes("claim") || key.includes("repair") || key.includes("reserved")
      ? "indigo"
      : "slate";

  return {
    key,
    domain: normalizedDomain,
    label: titleFromStatus(status),
    tone: genericTone,
  };
}

export function StatusBadge({ status, domain = "generic", label, tone, className = "", showDot = true }) {
  const meta = getStatusBadgeMeta(status, domain);
  const normalizedTone = normalizeStatusKey(tone);
  const displayTone = STATUS_TONE_ALIASES[normalizedTone] || normalizedTone || meta.tone;
  return (
    <Badge tone={displayTone} className={cx("status-badge", className)}>
      {showDot ? <span className="status-badge-dot" aria-hidden="true" /> : null}
      {label || meta.label}
    </Badge>
  );
}

const SENSITIVE_ACTIONS = {
  approval: { label: "Approval Required", tone: "amber" },
  permission: { label: "Permission Required", tone: "red" },
  period: { label: "Period Locked", tone: "red" },
  audit: { label: "Audit Logged", tone: "sky" },
  owner: { label: "Owner Only", tone: "amber" },
  manager: { label: "Manager Approval Needed", tone: "amber" },
  print: { label: "Print Controlled", tone: "indigo" },
};

export function SensitiveActionBadge({ type = "audit", label, className = "" }) {
  const cfg = SENSITIVE_ACTIONS[type] || SENSITIVE_ACTIONS.audit;
  return <Badge tone={cfg.tone} className={className}>{label || cfg.label}</Badge>;
}

export function SensitiveActionIndicators({ items = ["approval", "audit"], className = "" }) {
  const clean = (items || []).filter(Boolean);
  if (!clean.length) return null;
  return (
    <div className={cx("flex flex-wrap items-center gap-1.5", className)}>
      {clean.map((item) => {
        if (typeof item === "string") return <SensitiveActionBadge key={item} type={item} />;
        return <SensitiveActionBadge key={`${item.type}-${item.label}`} type={item.type} label={item.label} />;
      })}
    </div>
  );
}

export function PeriodLockBanner({
  locked = false,
  periodName = "Current accounting period",
  reason = "",
  className = "",
}) {
  if (!locked) return null;
  return (
    <WorkstationNotice
      tone="red"
      title={`${periodName} is closed`}
      text={reason || "Financial changes, refunds, voids, and stock-value adjustments require dedicated approval before they can continue."}
      right={<SensitiveActionIndicators items={["period", "approval", "audit"]} />}
      className={className}
    />
  );
}

export function Table({ className = "", ...props }) {
  return <table className={cx("table", className)} {...props} />;
}

export function AppTableShell({
  children,
  minWidth = 760,
  className = "",
  innerClassName = "",
  maxHeightClass = "",
  "aria-label": ariaLabel,
}) {
  const width = typeof minWidth === "number" ? `${minWidth}px` : minWidth;
  return (
    <div
      className={cx("app-table-viewport min-h-0 min-w-0 flex-1 overflow-auto overscroll-contain custom-scrollbar", maxHeightClass, className)}
      role="region"
      aria-label={ariaLabel || "Scrollable data table"}
      tabIndex={0}
    >
      <table className={cx("w-full text-left text-xs", innerClassName)} style={{ minWidth: width }}>
        {children}
      </table>
    </div>
  );
}

export function AppTableHead({ children, className = "" }) {
  return (
    <thead className={cx("sticky top-0 z-10 border-b border-slate-300 bg-slate-50/95 text-[10px] uppercase tracking-widest text-slate-600 dark:border-white/10 dark:bg-slate-950/95 dark:text-slate-400 backdrop-blur-md", className)}>
      {children}
    </thead>
  );
}

export function AppTableEmptyRow({ colSpan, title = "No records found", text = "", className = "" }) {
  return (
    <tr>
      <td colSpan={colSpan} className={cx("p-4", className)}>
        <EmptyState title={title} text={text} />
      </td>
    </tr>
  );
}

export function Loading({ text = "Loading…", className = "", compact = false }) {
  return (
    <div
      className={cx("grid place-items-center rounded-xl border border-slate-200 bg-white text-sm text-slate-600 dark:border-white/[0.08] dark:bg-surface-card dark:text-slate-300", compact ? "min-h-[96px]" : "min-h-[180px]", className)}
      role="status"
      aria-busy="true"
    >
      <div className="text-center">
        <div className="mx-auto mb-3 h-7 w-7 animate-spin rounded-full border-2 border-indigo-500 border-t-transparent" />
        <p className="text-xs font-medium">{text}</p>
      </div>
    </div>
  );
}

export function EmptyState({
  title = "No records found",
  text = "There is nothing to show for the current filters.",
  action = null,
  className = "",
  compact = false,
  icon = null,
}) {
  return (
    <div className={cx("app-empty-state rounded-xl border border-dashed border-slate-200 bg-slate-50/70 dark:border-white/[0.08] dark:bg-white/[0.02] px-6 text-center transition-colors", compact ? "py-5" : "py-8", className)}>
      <div className="mx-auto mb-3 grid h-11 w-11 place-items-center rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-surface-elevated text-slate-500 dark:text-slate-400">
        {icon || <Boxes size={20} className="text-slate-500 dark:text-slate-400" aria-hidden="true" />}
      </div>
      <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">{title}</p>
      {text ? <p className="mx-auto mt-1 max-w-sm text-xs text-slate-500 dark:text-slate-400">{text}</p> : null}
      {action ? <div className="mt-4 flex justify-center">{action}</div> : null}
    </div>
  );
}

export function ErrorState({
  title = "Something went wrong",
  text = "Please try again or check the backend connection.",
  action = null,
  className = "",
  compact = false,
}) {
  return (
    <div
      className={cx("rounded-2xl border border-rose-400/30 bg-rose-500/10 px-4 text-sm text-rose-800 dark:text-rose-100", compact ? "py-3" : "py-4", className)}
      role="alert"
    >
      <p className="font-semibold">{title}</p>
      {text ? <p className="mt-1 text-xs leading-5 text-rose-700 dark:text-rose-100/80">{text}</p> : null}
      {action ? <div className="mt-3">{action}</div> : null}
    </div>
  );
}

export function WorkstationNotice({ tone = "amber", title, text, right, className = "", forceShow = false }) {
  if (!forceShow && isOwnerOrAdmin()) {
    return null;
  }

  const toneClass =
    tone === "green" ? "border-emerald-400/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-100"
    : tone === "red" ? "border-rose-400/30 bg-rose-500/10 text-rose-800 dark:text-rose-100"
    : tone === "sky" ? "border-sky-400/30 bg-sky-500/10 text-sky-800 dark:text-sky-100"
    : "border-amber-400/30 bg-amber-500/10 text-amber-800 dark:text-amber-100";
  return (
    <div className={cx("flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3", toneClass, className)}>
      <div className="min-w-0">
        {title ? <p className="text-sm font-bold">{title}</p> : null}
        {text ? <p className="mt-0.5 text-xs opacity-85">{text}</p> : null}
      </div>
      {right}
    </div>
  );
}

export function AppDrawer({ title, subtitle, action, children, onClose, className = "" }) {
  return (
    <aside className={cx("flex h-full min-h-0 flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white dark:border-white/10 dark:bg-slate-950/95 shadow-2xl", className)}>
      <div className="flex shrink-0 items-start justify-between gap-3 border-b border-slate-200 dark:border-white/10 p-4">
        <div className="min-w-0">
          <h3 className="truncate text-base font-black text-slate-900 dark:text-white">{title}</h3>
          {subtitle ? <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{subtitle}</p> : null}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {action}
          {onClose ? (
            <button type="button" onClick={onClose} className="rounded-lg border border-slate-200 dark:border-white/10 px-2 py-1 text-xs font-bold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/5 transition">
              Close
            </button>
          ) : null}
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-4 custom-scrollbar">{children}</div>
    </aside>
  );
}
