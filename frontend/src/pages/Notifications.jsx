import { useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  AlertTriangle,
  Archive,
  Bell,
  Boxes,
  Check,
  CheckCircle2,
  Clock3,
  Database,
  Filter,
  RefreshCw,
  Search,
  Shield,
  ShieldAlert,
  Wallet,
  Wrench,
} from "lucide-react";
import { usePermissionsUI } from "../hooks/usePermissionUI";
import api from "../lib/api";
import { useFetch } from "../hooks/useFetch";
import { useFeedback } from "../components/FeedbackProvider";
import { Badge, Button, ErrorState, Input, KpiCard, Loading, SectionCard, Select } from "../components/UI";
import PageContainer from "../components/layout/PageContainer";

const SEVERITY_ORDER = { critical: 0, high: 1, medium: 2, low: 3 };

const QUEUE_TYPES = {
  repairs: "Overdue Repair",
  balances: "Pending Balance",
};

function severityTone(severity) {
  const key = String(severity || "").toLowerCase();
  if (key === "critical") return "red";
  if (key === "high") return "amber";
  if (key === "medium") return "indigo";
  return "slate";
}

function getCategoryIcon(source, type, severity) {
  const s = String(source || "").toLowerCase();
  const t = String(type || "").toLowerCase();
  const sev = String(severity || "").toLowerCase();

  if (sev === "critical") return <ShieldAlert size={16} className="text-rose-700 dark:text-rose-400" />;
  if (s === "backup" || t.includes("backup")) return <Database size={16} className="text-purple-700 dark:text-purple-400" />;
  if (s === "inventory" || t.includes("stock")) return <Boxes size={16} className="text-amber-700 dark:text-amber-400" />;
  if (s === "repairs" || t.includes("repair")) return <Wrench size={16} className="text-blue-700 dark:text-blue-400" />;
  if (s === "pos" || t.includes("balance") || t.includes("payment")) return <Wallet size={16} className="text-emerald-700 dark:text-emerald-400" />;
  if (s === "warranty" || t.includes("warranty")) return <Shield size={16} className="text-cyan-700 dark:text-cyan-400" />;
  return <Bell size={16} className="text-slate-500 dark:text-slate-400" />;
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

function formatDateTime(value) {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  return date.toLocaleString([], {
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function rowMatchesQuery(row, query) {
  if (!query.trim()) return true;
  const haystack = [row.title, row.message, row.type, row.source_module, row.entity_type]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  return haystack.includes(query.trim().toLowerCase());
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

export default function Notifications() {
  const navigate = useNavigate();
  const { can } = usePermissionsUI();
  const [params, setParams] = useSearchParams();
  const queue = params.get("queue");
  const { toast, confirm } = useFeedback();
  const { data, loading, error, refresh } = useFetch("/notifications");
  const [query, setQuery] = useState("");
  const [moduleFilter, setModuleFilter] = useState("all");
  const [severityFilter, setSeverityFilter] = useState("all");
  const [stateFilter, setStateFilter] = useState("needs-action");
  const [busy, setBusy] = useState("");

  const rows = useMemo(() => {
    const list = Array.isArray(data) ? data : [];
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
    return deduped.sort((a, b) => {
      const severityDelta = (SEVERITY_ORDER[String(a.severity || "").toLowerCase()] ?? 9) - (SEVERITY_ORDER[String(b.severity || "").toLowerCase()] ?? 9);
      if (severityDelta !== 0) return severityDelta;
      return new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime();
    });
  }, [data]);

  const filteredRows = useMemo(() => {
    return rows.filter((row) => {
      if (QUEUE_TYPES[queue] && row.type !== QUEUE_TYPES[queue]) return false;
      const severity = String(row.severity || "medium").toLowerCase();
      const source = String(row.source_module || "").toLowerCase();
      if (moduleFilter !== "all" && source !== moduleFilter) return false;
      if (severityFilter !== "all" && severity !== severityFilter && !(severityFilter === "critical" && severity === "danger")) return false;
      if (stateFilter === "needs-action" && row.is_acknowledged && source !== "inventory") return false;
      if (stateFilter === "unread" && row.is_read) return false;
      if (stateFilter === "unacknowledged" && row.is_acknowledged) return false;
      if (stateFilter === "acknowledged" && !row.is_acknowledged) return false;
      return rowMatchesQuery(row, query);
    });
  }, [rows, query, moduleFilter, severityFilter, stateFilter, queue]);

  const needsAction = rows.some((row) => !row.is_acknowledged || row.source_module === "inventory");
  const statusLabel = {
    "needs-action": "Needs action",
    open: "All current",
    unread: "Unread",
    unacknowledged: "Needs acknowledgement",
    acknowledged: "Acknowledged",
  }[stateFilter];

  const stats = useMemo(() => {
    const unread = rows.filter((row) => !row.is_read).length;
    const unacknowledged = rows.filter((row) => !row.is_acknowledged).length;
    const critical = rows.filter((row) => String(row.severity || "").toLowerCase() === "critical").length;
    const high = rows.filter((row) => String(row.severity || "").toLowerCase() === "high").length;
    return { unread, unacknowledged, critical, high };
  }, [rows]);

  const runAction = async (label, action, successMessage) => {
    try {
      setBusy(label);
      await action();
      refresh();
      toast(successMessage, "success");
    } catch (err) {
      toast(err?.response?.data?.detail || "Notification action failed", "error");
    } finally {
      setBusy("");
    }
  };

  const refreshNotifications = () =>
    runAction("refresh", () => api.post("/notifications/refresh"), "Notifications refreshed");

  const markRead = (id) =>
    runAction(`read-${id}`, () => api.put(`/notifications/${id}/read`), "Marked as read");

  const acknowledge = (id) =>
    runAction(`ack-${id}`, () => api.put(`/notifications/${id}/ack`), "Notification acknowledged");

  const markAllRead = () =>
    runAction("read-all", () => api.put("/notifications/read-all"), "All notifications marked as read");

  const acknowledgeAll = () =>
    runAction("ack-all", () => api.put("/notifications/ack-all"), "All notifications acknowledged");

  const clearAll = async () => {
    const ok = await confirm("Archive all current alerts?", "This archives every current notification in the queue, including alerts hidden by filters. Inventory and repair records stay open.");
    if (!ok) return;
    runAction("clear-all", () => api.delete("/notifications/clear-all"), "Notifications archived");
  };

  if (loading) return <Loading />;
  if (error) return <ErrorState text={error} />;

  return (
    <PageContainer className="operations-queue space-y-4 pb-4 pr-1">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {[
          { title: "Critical", count: stats.critical, tone: "red", icon: <ShieldAlert size={18} />, severity: "critical", state: "open" },
          { title: "High priority", count: stats.high, tone: "amber", icon: <AlertTriangle size={18} />, severity: "high", state: "open" },
          { title: "Unread", count: stats.unread, tone: "sky", icon: <Bell size={18} />, severity: "all", state: "unread" },
          { title: "Needs acknowledgement", count: stats.unacknowledged, tone: "indigo", icon: <Clock3 size={18} />, severity: "all", state: "unacknowledged" },
        ].map(({ title, count, tone, icon, severity, state }) => (
          <button key={title} type="button" className="queue-metric h-full rounded-xl text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500"
            aria-pressed={stateFilter === state && severityFilter === severity}
            onClick={() => { setStateFilter(state); setSeverityFilter(severity); setModuleFilter("all"); setQuery(""); }}>
            <KpiCard className="h-full min-h-20 !py-3" title={title} value={count.toLocaleString()} tone={tone} icon={icon} />
          </button>
        ))}
      </div>

      <SectionCard aria-label="Alerts">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2" role="group" aria-label="Alert views">
          {[
            [null, "All alerts"],
            ["repairs", "Overdue repairs"],
            ["balances", "Outstanding payments"],
          ].map(([key, label]) => (
            <Button
              key={label}
              size="sm"
              variant={queue === key ? "primary" : "secondary"}
              className="!normal-case"
              aria-pressed={queue === key}
              onClick={() => {
                setParams(key ? { queue: key } : {});
                setQuery("");
                setModuleFilter("all");
                setSeverityFilter("all");
                setStateFilter("open");
              }}
            >
              {label}{key && ` (${rows.filter((row) => row.type === QUEUE_TYPES[key]).length})`}
            </Button>
          ))}
          {can("expenses.view") && (
            <Button size="sm" variant="secondary" onClick={() => navigate("/expenses?status=pending")}>
              Pending expense approvals
            </Button>
          )}
        </div>
      <div role="group" aria-label="Queue actions" className="flex flex-wrap items-center justify-end gap-2">
      <Button size="sm" variant="secondary" onClick={refreshNotifications} disabled={busy === "refresh"}>
        <RefreshCw size={13} /> {busy === "refresh" ? "Refreshing..." : "Refresh"}
      </Button>
      <details className="relative z-20">
        <summary className="btn btn-secondary btn-sm cursor-pointer list-none">Bulk actions</summary>
        <div className="absolute right-0 mt-2 grid min-w-max gap-2 rounded-xl border border-token-border-subtle bg-surface-ground p-2 shadow-xl">
          <Button size="sm" variant="secondary" onClick={markAllRead} disabled={!stats.unread || Boolean(busy)}>
            <Check size={13} /> Mark all as read
          </Button>
          <Button size="sm" variant="secondary" onClick={acknowledgeAll} disabled={!stats.unacknowledged || Boolean(busy)}>
            <CheckCircle2 size={13} /> Acknowledge all
          </Button>
          <Button size="sm" variant="danger" onClick={clearAll} disabled={!rows.length || Boolean(busy)}>
            <Archive size={13} /> Archive all current alerts
          </Button>
        </div>
      </details>
      </div>
        </div>



        <div className="mb-3 grid grid-cols-1 gap-3 rounded-xl border border-token-border-subtle bg-surface-ground p-3 sm:grid-cols-2 xl:grid-cols-[minmax(0,2fr)_repeat(3,minmax(0,1fr))]">
          <div className="min-w-0 space-y-1">
            <p aria-hidden="true" className="text-xs font-medium text-token-text-secondary">Search alerts</p>
            <div className="relative min-w-0">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
            <Input aria-label="Search alerts" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search notifications..." className="!pl-9 !text-xs" />
          </div>
          </div>
          <div className="min-w-0 space-y-1">
            <p aria-hidden="true" className="text-xs font-medium text-token-text-secondary">Module</p>
            <Select aria-label="Module" minWidth={0} value={moduleFilter} onChange={(event) => setModuleFilter(event.target.value)} className="w-full min-w-0 !text-xs">
            <option value="all">All modules</option>
            <option value="inventory">Inventory / Stock</option>
            <option value="repairs">Repairs</option>
            <option value="pos">POS / Billing</option>
            <option value="backup">Backup / System</option>
            <option value="warranty">Warranty</option>
          </Select>
          </div>
          <div className="min-w-0 space-y-1">
            <p aria-hidden="true" className="text-xs font-medium text-token-text-secondary">Severity</p>
            <Select aria-label="Severity" minWidth={0} value={severityFilter} onChange={(event) => setSeverityFilter(event.target.value)} className="w-full min-w-0 !text-xs">
            <option value="all">All severities</option>
            <option value="critical">Critical</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </Select>
          </div>
          <div className="min-w-0 space-y-1">
            <p aria-hidden="true" className="text-xs font-medium text-token-text-secondary">Status</p>
            <Select aria-label="Status" minWidth={0} value={stateFilter} onChange={(event) => setStateFilter(event.target.value)} className="w-full min-w-0 !text-xs">
            <option value="needs-action">Needs action</option>
            <option value="open">All current</option>
            <option value="unread">Unread</option>
            <option value="unacknowledged">Unacknowledged</option>
            <option value="acknowledged">Acknowledged</option>
          </Select>
          </div>
        </div>

        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-slate-600 dark:text-slate-300" aria-live="polite">
            <strong className="mr-2">{statusLabel}</strong>{severityFilter !== "all" && <span className="mr-2 capitalize">· {severityFilter}</span>} · {filteredRows.length.toLocaleString()} of {rows.length.toLocaleString()} alerts
          </p>
          {(query || moduleFilter !== "all" || severityFilter !== "all" || stateFilter !== "needs-action") && (
            <Button size="sm" variant="secondary" className="!normal-case" onClick={() => {
              setQuery(""); setModuleFilter("all"); setSeverityFilter("all"); setStateFilter("needs-action");
            }}>Reset filters</Button>
          )}
          {!needsAction && <Badge tone="green">All clear</Badge>}
        </div>

        <div className="space-y-2.5">
          {filteredRows.map((row) => {
            const severity = String(row.severity || "medium").toLowerCase();
            const isCritical = severity === "critical" || severity === "danger";
            const isWarning = severity === "warning" || severity === "high";
            const relTime = formatRelativeTime(row.created_at);
            const stockTitle = row.source_module === "inventory" && /^(?:low stock|out of stock)\s*:/i.test(row.title || "");
            const stockDetail = stockTitle && row.message?.match(/stock is (-?\d+) \(minimum threshold is (\d+)\)\./i);
            const message = stockTitle
              ? `${isCritical ? "Out of stock" : "Low stock"} · ${stockDetail ? `${stockDetail[1]} available · minimum ${stockDetail[2]}` : row.message || ""}`
              : row.message;

            return (
              <div
                key={row.id}
                className={`queue-alert rounded-xl border border-l-4 px-3 py-2.5 transition ${
                  row.is_acknowledged
                    ? "border-token-border-subtle dark:border-white/10 bg-surface-ground dark:bg-white/[0.02] opacity-80"
                    : isCritical
                    ? "border-rose-400/40 bg-surface-ground"
                    : isWarning
                    ? "border-amber-400/35 bg-surface-ground"
                    : "border-token-border-subtle dark:border-white/10 bg-surface-ground dark:bg-white/[0.04]"
                }`}
              >
                <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-token-border-subtle dark:border-white/10 bg-surface-ground dark:bg-black/20 text-token-text-secondary dark:text-slate-200">
                      {getCategoryIcon(row.source_module, row.type, severity)}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-sm font-semibold text-slate-900 dark:text-white leading-tight">
                          {(stockTitle ? row.title.replace(/^(?:low stock|out of stock)\s*:\s*/i, "") : row.title) || row.type || "Notification"}
                        </h3>
                        <Badge tone={severityTone(severity)}>{severity[0].toUpperCase() + severity.slice(1)}</Badge>
                        {!row.is_read && <span role="img" aria-label="Unread" title="Unread" className="size-2 rounded-full bg-sky-500" />}
                        {row.is_acknowledged ? <Badge tone="green">Acknowledged</Badge> : null}
                        {relTime && (
                          <span className="text-[10px] text-slate-500 dark:text-slate-400 font-mono" title={formatDateTime(row.created_at)}>
                            • {relTime}
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                        {message || "No message provided."}
                      </p>
                      {(!stockTitle || row.due_at) && <div className="mt-1 flex flex-wrap items-center gap-3 text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                        <span className="bg-slate-100 dark:bg-white/5 px-1.5 py-0.5 rounded border border-slate-200 dark:border-white/5">
                          {row.source_module || "system"}
                        </span>
                        {row.due_at ? (
                          <span className="text-amber-800 dark:text-amber-400 font-semibold">
                            Due {formatDateTime(row.due_at)}
                          </span>
                        ) : null}
                      </div>}
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-2 lg:justify-end">
                    {(() => {
                      const action = getNotificationAction(row);
                      if (!action) return null;
                      return (
                        <Button
                          size="sm"
                          variant={isCritical ? "primary" : "secondary"}
                          className="!normal-case min-h-9"
                          onClick={() => navigate(action.url)}
                        >
                          {action.label === "View Stock" ? "View stock" : action.label}
                        </Button>
                      );
                    })()}
                    {!row.is_acknowledged ? (
                      <Button size="sm" variant="secondary" className="!normal-case min-h-9" onClick={() => acknowledge(row.id)} disabled={busy === `ack-${row.id}`}>
                        Acknowledge
                      </Button>
                    ) : null}
                    {!row.is_read ? (
                      <details className="relative">
                        <summary className="btn btn-secondary btn-sm cursor-pointer list-none !normal-case" aria-label="More alert actions">⋯</summary>
                        <div className="absolute right-0 z-10 mt-1 min-w-max rounded-lg border border-token-border-subtle bg-surface-ground p-1 shadow-lg">
                          <Button size="sm" variant="secondary" onClick={() => markRead(row.id)} disabled={busy === `read-${row.id}`}>Mark as read</Button>
                        </div>
                      </details>
                    ) : null}
                  </div>
                </div>
              </div>
            );
          })}

          {!filteredRows.length ? (
            <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 py-12 text-center dark:border-white/10 dark:bg-black/20">
              <Filter size={26} className="mx-auto text-slate-600" />
              <p className="mt-3 text-sm font-semibold text-slate-700 dark:text-slate-300">
                {rows.length ? "No alerts match these filters." : "No current alerts."}
              </p>
            </div>
          ) : null}
        </div>
      </SectionCard>
    </PageContainer>
  );
}

