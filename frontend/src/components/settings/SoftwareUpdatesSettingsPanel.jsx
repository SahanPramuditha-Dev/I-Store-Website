import { version as frontendVersion } from "../../../package.json";
import { formatReleaseNotes } from "../../utils/releaseNotes";
import { useEffect, useState } from "react";
import { RefreshCw, Download, CheckCircle2, ShieldCheck, Cpu, HardDrive, Sparkles, Activity, FileText, Lock, ChevronDown, Clock, ScrollText } from "lucide-react";
import { MenuItem } from "@mui/material";
import { ActionDropdown } from "../Dropdown";
import { Button, SectionCard, Badge } from "../UI";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import api from "../../lib/api";
import { canAccessPath, getAuthValue, hasPermission } from "../../lib/rbac";
import { checkoutScope, checkoutTerminal, lastWorkstationSaleSync } from "../../lib/syncQueue";

function displayDate(value) {
  return value ? new Date(value).toLocaleString() : "Unavailable";
}

export default function SoftwareUpdatesSettingsPanel({ toast }) {
  const [appVersion, setAppVersion] = useState(`v${frontendVersion}`);
  const scope = checkoutScope();
  const workstation = useQuery({
    queryKey: ["workstation-health", getAuthValue("session_id")],
    queryFn: async () => {
      const [terminalId, hardware, backup] = await Promise.all([
        checkoutTerminal(),
        window.istore?.terminal?.getHardwareStatus?.().catch(() => null),
        hasPermission("backup.view") ? api.get("/backup/last").then(response => response.data).catch(() => null) : null,
      ]);
      return { terminalId, hardware, backup };
    },
  });
  const [checking, setChecking] = useState(false);
  const [updaterStatus, setUpdaterStatus] = useState("idle"); // 'idle' | 'checking' | 'available' | 'downloading' | 'ready-to-install' | 'up-to-date' | 'error' | 'blocked'
  const [progress, setProgress] = useState(0);
  const [releaseNotes, setReleaseNotes] = useState("");
  const [latestVersion, setLatestVersion] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [retryAction, setRetryAction] = useState("download");
  const [blockedReason, setBlockedReason] = useState("");
  const [updateLog, setUpdateLog] = useState([]);
  const [logExpanded, setLogExpanded] = useState(false);
  const [snoozeAnchor, setSnoozeAnchor] = useState(null);

  useEffect(() => {
    if (window.istore?.updater?.getVersion) {
      window.istore.updater.getVersion().then((res) => {
        if (res?.version) setAppVersion(`v${res.version}`);
      }).catch(() => {});
    }

    if (window.istore?.updater?.getState) {
      window.istore.updater.getState().then((data) => {
        if (data?.status === "checking") {
          setUpdaterStatus("checking");
        } else if (data?.status === "downloading") {
          setUpdaterStatus("downloading");
          setProgress(Math.min(100, Math.max(0, Number(data.count) || 0)));
        } else if (data?.status === "installing") {
          setUpdaterStatus("installing");
        } else if (data?.status === "available") {
          setUpdaterStatus("available");
          if (data.version) setLatestVersion(data.version);
          if (data.releaseNotes) setReleaseNotes(data.releaseNotes);
        } else if (data?.status === "not-available") {
          setUpdaterStatus("up-to-date");
        } else if (data?.status === "downloaded" || data?.status === "ready-to-install") {
          setUpdaterStatus("ready-to-install");
          if (data.version) setLatestVersion(data.version);
        } else if (data?.status === "blocked") {
          setRetryAction(data.retryAction);
          setUpdaterStatus("blocked");
          const reasonMap = {
            "open-cart":         "A sale is still in the cart. Finish or clear it, then try again.",
            "pending-outbox":    `${data.count ?? "Some"} offline changes are still syncing.`,
            "operations-active": "A critical operation is in progress.",
          };
          setBlockedReason(reasonMap[data.reason] || "Update is temporarily blocked.");
        } else if (data?.status === "error" || data?.status === "backup-failed") {
          setUpdaterStatus("error");
          setErrorMessage(data?.error || "Update error occurred");
        }
      }).catch(() => {});
    }

    if (window.istore?.updater?.onStatus) {
      const unsubStatus = window.istore.updater.onStatus((data) => {
        if (data.status === "checking") {
          setUpdaterStatus("checking");
        } else if (data.status === "installing") {
          setUpdaterStatus("installing");
        } else if (data.status === "available") {
          setUpdaterStatus("available");
          if (data.version) setLatestVersion(data.version);
          if (data.releaseNotes) setReleaseNotes(data.releaseNotes);
          toast?.(`New version v${data.version || ''} is available for download!`, "info");
        } else if (data.status === "not-available") {
          setUpdaterStatus("up-to-date");
          toast?.("You are using the latest version of E Store!", "success");
        } else if (data.status === "downloaded" || data.status === "ready-to-install") {
          setUpdaterStatus("ready-to-install");
          if (data.version) setLatestVersion(data.version);
          toast?.("Update package ready! Click Restart to apply.", "success");
        } else if (data.status === "blocked") {
          setRetryAction(data.retryAction);
          setUpdaterStatus("blocked");
          const reasonMap = {
            "open-cart":         "A sale is still in the cart. Finish or clear it, then try again.",
            "pending-outbox":    `${data.count ?? "Some"} offline changes are still syncing. Please wait before updating.`,
            "operations-active": "A critical operation is in progress. Finish it before updating.",
          };
          setBlockedReason(reasonMap[data.reason] || "Update is temporarily blocked.");
          toast?.("Update is temporarily blocked. Finish active operations first.", "warning");
        } else if (data.status === "error" || data.status === "backup-failed") {
          setUpdaterStatus("error");
          setErrorMessage(data.error || "Update error occurred");
          toast?.(`Update check failed: ${data.error || 'Network error'}`, "error");
        }
      });

      const unsubProgress = window.istore.updater.onProgress((data) => {
        setUpdaterStatus("downloading");
        setProgress(Math.round(data.percent || 0));
      });

      return () => {
        unsubStatus?.();
        unsubProgress?.();
      };
    }
  }, [toast]);

  // Load update log when log section is expanded
  useEffect(() => {
    if (!logExpanded || !window.istore?.updater?.getUpdateLog) return;
    window.istore.updater.getUpdateLog(30).then((res) => {
      if (res?.lines) setUpdateLog([...res.lines].reverse());
    }).catch(() => {});
  }, [logExpanded]);

  const handleCheckUpdates = async () => {
    if (!window.istore?.updater) {
      toast?.("Updates can be checked only inside the installed desktop application.", "info");
      return;
    }
    setChecking(true);
    setUpdaterStatus("checking");
    try {
      const result = await window.istore.updater.checkForUpdates();
      if (result?.skipped) {
        toast?.("An update is already downloading or ready to install.", "info");
        const state = await window.istore.updater.getState?.();
        setUpdaterStatus(state?.status || "idle");
      } else if (result?.upToDate) {
        setUpdaterStatus("up-to-date");
        toast?.("You are using the latest version of E Store!", "success");
      } else if (result?.error) {
        setUpdaterStatus("error");
        setErrorMessage(result.error);
        toast?.(`Update check failed: ${result.error}`, "error");
      }
    } catch (err) {
      console.error("[Update Check Error]", err);
      const msg = err?.message || String(err) || "Failed to check for updates";
      setUpdaterStatus("error");
      setErrorMessage(msg);
      toast?.(`Failed to check for updates: ${msg}`, "error");
    } finally {
      setChecking(false);
    }
  };

  const handleDownload = async () => {
    if (!window.istore?.updater) return;
    try {
      setRetryAction("download");
      setUpdaterStatus("downloading");
      const result = await window.istore.updater.downloadUpdate();
      if (result?.blocked) {
        setUpdaterStatus("blocked");
        setBlockedReason(result.reason === "pending-outbox"
          ? `${result.count ?? "Some"} offline changes are still syncing.`
          : result.reason === "open-cart"
            ? "A sale is still in the cart. Finish or clear it, then try again."
            : "A critical operation is in progress.");
      } else if (result?.ok === false || result?.error) {
        throw new Error(result.error || "Download failed");
      }
    } catch (err) {
      const message = err?.message || "Download failed";
      toast?.(`Download failed: ${message}`, "error");
      setUpdaterStatus("error");
      setErrorMessage(message);
    }
  };

  const handleInstall = async () => {
    if (!window.istore?.updater || updaterStatus === "installing") return;
    setRetryAction("install");
    setUpdaterStatus("installing");
    try {
      const result = await window.istore.updater.installUpdate();
      if (result?.blocked) {
        setUpdaterStatus("blocked");
        setBlockedReason(result.reason === "pending-outbox"
          ? `${result.count ?? "Some"} offline changes are still syncing.`
          : result.reason === "open-cart"
            ? "A sale is still in the cart. Finish or clear it, then try again."
            : "A critical operation is in progress.");
      } else if (result?.error) {
        throw new Error(result.error);
      }
    } catch (err) {
      const message = err?.message || "Installation trigger failed";
      setUpdaterStatus("error");
      setErrorMessage(message);
      toast?.(`Installation failed: ${message}`, "error");
    }
  };

  const handleSnooze = async (duration) => {
    setSnoozeAnchor(null);
    try {
      await window.istore.updater.snooze?.(duration);
      toast?.("Update reminder set. We'll notify you later.", "info");
    } catch (_err) {}
    setUpdaterStatus("idle");
  };

  const formatLogEntry = (entry) => {
    if (entry.raw) return entry.raw;
    const time = entry.at ? new Date(entry.at).toLocaleTimeString() : "";
    const eventMap = {
      checking_for_update:     "Checking for update",
      update_available:        `Update available${entry.version ? ` (v${entry.version})` : ""}`,
      update_not_available:    "Already up to date",
      update_downloaded:       `Downloaded${entry.version ? ` v${entry.version}` : ""}`,
      download_progress:       `Downloading… ${entry.percent ? Math.round(entry.percent) + "%" : ""}`,
      pre_install_backup_started:   "Starting pre-install backup",
      pre_install_backup_completed: "Backup completed",
      quit_and_install:        "Installing update and restarting",
      update_snoozed:          `Snoozed (${entry.duration})`,
      manual_check_requested:  "Manual check requested",
      periodic_check_started:  "Periodic background check",
      background_check_snoozed:"Background check skipped (snoozed)",
      install_blocked:         `Install blocked: ${entry.reason || ""}`,
      check_error:             `Check error: ${entry.message || ""}`,
      update_note:             entry.message || "Update note",
    };
    return `${time ? `[${time}]` : ""} ${eventMap[entry.event] || entry.event || ""}`.trim();
  };

  return (
    <div className="space-y-6">
      <section className="space-y-1 rounded-xl border p-4" aria-label="About E Store">
        <h2 className="font-semibold">About E Store</h2>
        <p className="text-sm text-[var(--text-muted)]">Installed version {appVersion}</p>
        <p className="text-xs text-[var(--text-muted)]">&copy; {new Date().getFullYear()} NEXUSIS. All rights reserved.</p>
      </section>
      <section className="space-y-3 rounded-xl border p-4" aria-label="Workstation health">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">Workstation health</h2>
          <Button size="sm" variant="secondary" disabled={workstation.isFetching} onClick={() => workstation.refetch()}>Refresh checks</Button>
        </div>
        <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
          <div><dt>Active branch</dt><dd>{scope?.branch_id ?? "Organization-wide"}</dd></div>
          <div><dt>Terminal ID</dt><dd>{workstation.data?.terminalId?.slice(0, 8) || "Unavailable"}</dd></div>
          <div><dt>Last sale sync</dt><dd>{displayDate(lastWorkstationSaleSync())}</dd></div>
          <div><dt>Last backup</dt><dd>{displayDate(workstation.data?.backup?.last_backup_at)}</dd></div>
          <div><dt>Printers</dt><dd>{workstation.data?.hardware ? `${workstation.data.hardware.printers?.length ?? 0} detected` : "Unavailable"}</dd></div>
        </dl>
        <nav aria-label="Workstation tools" className="flex flex-wrap gap-3 text-sm">
          {[["/sync-recovery", "Sync & Recovery"], ["/backup", "Backups"], ["/print-center", "Print Center"]].filter(([path]) => canAccessPath(path)).map(([path, label]) =>
            <Link key={path} className="underline" to={path}>{label}</Link>)}
        </nav>
      </section>
      {/* Top Banner Hero */}
      <div className="rounded-2xl border border-indigo-500/30 bg-surface-card p-6 relative overflow-hidden">
        <div className="relative z-10 flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 rounded-full border border-indigo-500/30 bg-indigo-500/10 px-3 py-1 text-xs font-semibold text-indigo-800 dark:text-indigo-300">
              <Sparkles size={13} className="text-cyan-700 dark:text-cyan-400" />
              <span>Official Release Channel</span>
            </div>
            <h2 className="text-2xl font-black tracking-tight text-slate-900 dark:text-white flex items-center gap-3">
              E Store Software Updates
              <Badge tone="cyan" className="text-xs font-bold">{appVersion}</Badge>
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-xl">
              Automatic update manager for E Store. Checks for new releases, backs up your data, and restarts to install the update.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <Button
              size="md"
              variant="secondary"
              onClick={handleCheckUpdates}
              disabled={checking || updaterStatus === "downloading" || updaterStatus === "installing"}
              className="font-bold border-indigo-500/40 hover:bg-indigo-500/20 text-indigo-700 dark:text-indigo-200"
            >
              <RefreshCw size={15} className={checking ? "animate-spin text-cyan-700 dark:text-cyan-400" : ""} />
              {checking ? "Checking..." : "Check for Updates"}
            </Button>

            {updaterStatus === "available" && (
              <Button size="md" onClick={handleDownload} className="bg-cyan-600 hover:bg-cyan-500 text-white font-bold">
                <Download size={15} />
                Download v{latestVersion}
              </Button>
            )}

            {updaterStatus === "ready-to-install" && (
              <Button size="md" onClick={handleInstall} className="bg-emerald-600 hover:bg-emerald-500 text-white font-bold">
                <ShieldCheck size={15} />
                Restart &amp; Apply Update
              </Button>
            )}
          </div>
        </div>
      </div>

      {/* Main Grid Section */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        {/* Status Card */}
        <div className="xl:col-span-2 space-y-4">
          <SectionCard title="Update status" subtitle="Real-time status of your workstation installation and update manager">
            <div className="p-4 rounded-xl border border-token-border-subtle dark:border-white/10 bg-surface-ground dark:bg-slate-950/60 space-y-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">Current Installed Build</span>
                <span className="text-sm font-bold text-slate-700 dark:text-slate-100">{appVersion}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">Update Server URL</span>
                <span className="text-xs font-mono text-cyan-700 dark:text-cyan-400">github.com/SahanPramuditha-Dev/E-Store-Releases</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">Backup before every update</span>
                <span className="text-xs font-bold text-emerald-700 dark:text-emerald-400 flex items-center gap-1">
                  <CheckCircle2 size={13} /> Always on
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">Background Check Schedule</span>
                <span className="text-xs font-bold text-indigo-700 dark:text-indigo-300">Every 6 hours</span>
              </div>

              {/* Dynamic Status Display */}
              <div className="pt-3 border-t border-white/10">
                {updaterStatus === "checking" && (
                  <div className="flex items-center gap-3 p-3 rounded-lg bg-indigo-500/10 border border-indigo-500/20 text-indigo-800 dark:text-indigo-300 text-xs font-semibold">
                    <RefreshCw size={15} className="animate-spin text-cyan-700 dark:text-cyan-400" />
                    <span>Connecting to release servers and comparing versions...</span>
                  </div>
                )}

                {updaterStatus === "up-to-date" && (
                  <div className="flex items-center gap-3 p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-emerald-800 dark:text-emerald-300 text-xs font-semibold">
                    <CheckCircle2 size={16} className="text-emerald-700 dark:text-emerald-400" />
                    <span>Your workstation is completely up to date with the latest E Store release!</span>
                  </div>
                )}

                {updaterStatus === "available" && (
                  <div className="p-4 rounded-xl bg-cyan-500/10 border border-cyan-500/30 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-bold text-cyan-700 dark:text-cyan-200">New Release Ready: v{latestVersion}</span>
                      <Badge tone="cyan">Available Now</Badge>
                    </div>
                    <p className="text-xs text-slate-700 dark:text-slate-300">
                      Click Download below to begin downloading the verified update package. Your application will remain fully usable during download.
                    </p>

                    {/* Release Notes */}
                    {releaseNotes && (
                      <div className="rounded-xl bg-surface-ground dark:bg-slate-950/60 border border-token-border-subtle dark:border-white/5 p-3 max-h-28 overflow-y-auto">
                        <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 mb-1.5">What's New</p>
                        <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-line">{formatReleaseNotes(releaseNotes)}</p>
                      </div>
                    )}

                    <div className="flex items-center gap-2">
                      <Button size="sm" onClick={handleDownload} className="bg-cyan-600 hover:bg-cyan-500 font-bold">
                        <Download size={13} /> Start Download
                      </Button>

                      <Button
                        size="sm"
                        variant="secondary"
                        type="button"
                        onClick={(event) => setSnoozeAnchor(event.currentTarget)}
                        aria-haspopup="menu"
                        aria-expanded={Boolean(snoozeAnchor)}
                      >
                        <Clock size={12} />
                        Remind Later
                        <ChevronDown size={12} aria-hidden="true" />
                      </Button>
                      <ActionDropdown anchorEl={snoozeAnchor} open={Boolean(snoozeAnchor)} onClose={() => setSnoozeAnchor(null)}>
                        <MenuItem onClick={() => handleSnooze(1)}>1 hour</MenuItem>
                        <MenuItem onClick={() => handleSnooze(4)}>4 hours</MenuItem>
                        <MenuItem onClick={() => handleSnooze("next-startup")}>Next startup</MenuItem>
                      </ActionDropdown>
                    </div>
                  </div>
                )}

                {updaterStatus === "downloading" && (
                  <div className="p-4 rounded-xl bg-surface-ground border border-indigo-500/30 space-y-2">
                    <div className="flex justify-between text-xs font-bold text-slate-700 dark:text-slate-200">
                      <span>Downloading Update Package...</span>
                      <span className="text-cyan-700 dark:text-cyan-400">{progress}%</span>
                    </div>
                    <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                      <div className="h-full bg-gradient-to-r from-cyan-500 to-indigo-500 transition-all duration-300" style={{ width: `${progress}%` }} />
                    </div>
                  </div>
                )}

                {updaterStatus === "installing" && <p role="status" className="p-4 text-sm text-slate-700 dark:text-slate-300">Backing up your data and opening the installer. Please keep E Store open.</p>}
                {updaterStatus === "ready-to-install" && (
                  <div className="p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/30 space-y-3">
                    <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-300 font-bold text-sm">
                      <CheckCircle2 size={18} />
                      <span>Release Downloaded &amp; Verified!</span>
                    </div>
                    <p className="text-xs text-slate-700 dark:text-slate-300">
                      E Store will back up your data before restarting to install the update.
                    </p>
                    <Button size="sm" onClick={handleInstall} className="bg-emerald-600 hover:bg-emerald-500 font-bold">
                      Restart &amp; Install Now
                    </Button>
                  </div>
                )}

                {updaterStatus === "blocked" && (
                  <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 space-y-2">
                    <div className="flex items-center gap-2 text-amber-700 dark:text-amber-300 font-bold text-sm">
                      <Lock size={16} />
                      <span>Update Temporarily Blocked</span>
                    </div>
                    <p className="text-xs text-amber-700 dark:text-amber-200">{blockedReason}</p>
                    <Button size="sm" onClick={retryAction === "install" ? handleInstall : handleDownload}>
                      {retryAction === "install" ? "Retry installation" : "Retry download"}
                    </Button>
                  </div>
                )}

                {updaterStatus === "error" && (
                  <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/20 text-rose-800 dark:text-rose-300 text-xs">
                    <p className="font-bold mb-1">Update Failed</p>
                    <p>{errorMessage || "Unable to reach update server or download update package."}</p>
                  </div>
                )}
              </div>
            </div>
          </SectionCard>

          {/* Update History Log */}
          <SectionCard title="Update History" subtitle="Recent update activity log from this workstation">
            <div className="rounded-xl border border-white/10 overflow-hidden">
              <button
                className="w-full flex items-center justify-between px-4 py-3 text-xs font-semibold text-token-text-secondary dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-white/5 transition-colors"
                onClick={() => setLogExpanded((v) => !v)}
              >
                <span className="flex items-center gap-2">
                  <ScrollText size={14} className="text-indigo-700 dark:text-indigo-400" />
                  View Update Activity Log
                </span>
                <ChevronDown size={14} className={`transition-transform text-slate-500 ${logExpanded ? "rotate-180" : ""}`} />
              </button>

              {logExpanded && (
                <div className="bg-surface-ground dark:bg-slate-950/60 border-t border-token-border-subtle dark:border-white/5 max-h-56 overflow-y-auto p-3 space-y-1">
                  {updateLog.length === 0 ? (
                    <p className="text-[11px] text-slate-500 text-center py-4">No update activity recorded yet.</p>
                  ) : (
                    updateLog.map((entry, i) => (
                      <div key={i} className="text-[11px] text-slate-500 dark:text-slate-400 font-mono leading-relaxed">
                        {formatLogEntry(entry)}
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          </SectionCard>
        </div>

        {/* Info & Diagnostics Sidebar */}
        <div className="space-y-4">
          <SectionCard title="System Diagnostics" subtitle="Workstation environment detail">
            <div className="space-y-3 text-xs">
              <div className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
                <Cpu size={14} className="text-indigo-700 dark:text-indigo-400" />
                <span className="text-slate-500 dark:text-slate-400">Platform:</span>
                <span className="font-semibold text-slate-700 dark:text-slate-200">Windows x64 (NSIS Electron)</span>
              </div>
              <div className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
                <HardDrive size={14} className="text-cyan-700 dark:text-cyan-400" />
                <span className="text-slate-500 dark:text-slate-400">Database Engine:</span>
                <span className="font-semibold text-slate-700 dark:text-slate-200">SQLite Offline-First DB</span>
              </div>
              <div className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
                <Activity size={14} className="text-emerald-700 dark:text-emerald-400" />
                <span className="text-slate-500 dark:text-slate-400">Background Services:</span>
                <span className="font-semibold text-emerald-700 dark:text-emerald-400">FastAPI Server Online</span>
              </div>

              <div className="pt-3 border-t border-white/10">
                <Button
                  size="sm"
                  variant="secondary"
                  className="w-full text-xs font-semibold justify-center"
                  onClick={() => {
                    window.open("/api/v1/settings/support-bundle", "_blank");
                    toast?.("Downloading diagnostic support bundle...", "info");
                  }}
                >
                  <FileText size={13} /> Export System Diagnostics Bundle
                </Button>
              </div>
            </div>
          </SectionCard>
        </div>
      </div>
    </div>
  );
}
