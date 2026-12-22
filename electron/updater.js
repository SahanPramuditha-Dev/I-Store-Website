/**
 * updater.js – Auto-Update Controller
 * =====================================
 * Manages GitHub Releases auto-update checks, downloads, pre-update DB backups,
 * and restart-and-install flow using electron-updater.
 */

"use strict";

const { autoUpdater } = require("electron-updater");
const { app, ipcMain } = require("electron");
const db = require("./local-db");
const { createBackup } = require("./db-backup");
const fs = require("fs");
const path = require("path");

// Only enable release checks after the release pipeline has published a
// matching latest.yml and blockmap.  This keeps a missing/broken GitHub
// release from disrupting normal desktop use.
const UPDATE_CHECKS_ENABLED = process.env.ISTORE_ENABLE_AUTO_UPDATES !== "false";

let _mainWindow = null;
let initialized = false;
let checkInProgress = false;
let activeCheckSource = "manual";
let operationsState = { active: false, reason: null, route: null };
let getBusyReason = () => null;
let downloadInProgress = false;
let installInProgress = false;
let lastUpdateInfo = null;
let _periodicCheckInterval = null;
let currentUpdaterState = {
  status: "idle",
  version: null,
  releaseNotes: null,
  error: null,
  reason: null,
  count: null,
  route: null,
};

function _isMissingReleaseMetadata(message) {
  const msg = String(message || "");
  return /\b404\b|ERR_UPDATER_CHANNEL_FILE_NOT_FOUND/.test(msg);
}

function _releaseChannelError() {
  return "The E Store release channel is not published correctly (latest.yml or installer assets are missing).";
}

// ── Snooze helpers ──────────────────────────────────────────────────────────
function _getSnoozePrefsPath() {
  try {
    return path.join(app.getPath("userData"), "update-prefs.json");
  } catch (_err) {
    return null;
  }
}

function _readSnoozePrefs() {
  const p = _getSnoozePrefsPath();
  if (!p || !fs.existsSync(p)) return {};
  try {
    return JSON.parse(fs.readFileSync(p, "utf-8"));
  } catch (_err) {
    return {};
  }
}

function _writeSnoozePrefs(prefs) {
  const p = _getSnoozePrefsPath();
  if (!p) return;
  try {
    fs.writeFileSync(p, JSON.stringify(prefs, null, 2), "utf-8");
  } catch (_err) {}
}

function _isSnoozed() {
  const prefs = _readSnoozePrefs();
  if (!prefs.snoozeUntil) return false;
  if (prefs.snoozeUntil === "next-startup") return true; // consumed on startup
  return Date.now() < prefs.snoozeUntil;
}

function _clearSnoozeIfExpired() {
  const prefs = _readSnoozePrefs();
  if (!prefs.snoozeUntil) return;
  if (prefs.snoozeUntil !== "next-startup" && Date.now() >= prefs.snoozeUntil) {
    delete prefs.snoozeUntil;
    _writeSnoozePrefs(prefs);
  }
}

const AUTO_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
const FAILED_CHECK_RETRY_MS = 30 * 60 * 1000;
// Short tick so reminders and due checks run close to the time the user chose.
const SCHEDULER_TICK_MS = 5 * 60 * 1000;
const PRE_INSTALL_BACKUP_TIMEOUT_MS = 60_000;

function _withTimeout(promise, timeoutMs, operation) {
  let timeout;
  const deadline = new Promise((_, reject) => {
    timeout = setTimeout(() => reject(new Error(`${operation} timed out after ${timeoutMs / 1000} seconds.`)), timeoutMs);
  });
  return Promise.race([promise, deadline]).finally(() => clearTimeout(timeout));
}

function _automaticCheckIsDue() {
  const prefs = _readSnoozePrefs();
  const lastCheckAt = Number(prefs.lastAutomaticCheckAt || 0);
  return !lastCheckAt || Date.now() - lastCheckAt >= AUTO_CHECK_INTERVAL_MS;
}

function _markAutomaticCheck(at = Date.now()) {
  const prefs = _readSnoozePrefs();
  prefs.lastAutomaticCheckAt = at;
  _writeSnoozePrefs(prefs);
}

function _runBackgroundCheck() {
  return _runUpdateCheck("background").catch((err) => {
    // A till that was offline should try again soon, not after a full interval.
    _markAutomaticCheck(Date.now() - AUTO_CHECK_INTERVAL_MS + FAILED_CHECK_RETRY_MS);
    _logEvent("background_check_failed", { error: err.message });
  });
}

function _schedulerTick() {
  if (_isSnoozed()) return;
  const reminderIsDue = Boolean(_readSnoozePrefs().snoozeUntil);
  _clearSnoozeIfExpired();
  if (reminderIsDue && currentUpdaterState.status === "available") {
    _logEvent("update_reminder_shown", { version: currentUpdaterState.version });
    _updateState({ reminder: true });
    return;
  }
  if (reminderIsDue || _automaticCheckIsDue()) _runBackgroundCheck();
}

async function _runUpdateCheck(source = "manual") {
  if (installInProgress || downloadInProgress || (currentUpdaterState.status === "ready-to-install" || (currentUpdaterState.status === "blocked" && currentUpdaterState.retryAction === "install"))) return { skipped: true, reason: "update-in-progress" };
  if (checkInProgress) return { checking: true };
  checkInProgress = true;
  activeCheckSource = source;
  if (source === "background") _markAutomaticCheck();
  try {
    return await autoUpdater.checkForUpdates();
  } finally {
    checkInProgress = false;
    activeCheckSource = "manual";
  }
}

function _updateState(state) {
  currentUpdaterState = {
    ...currentUpdaterState,
    ...state,
  };
  if (_mainWindow && !_mainWindow.isDestroyed()) {
    _mainWindow.webContents.send("updater:status", currentUpdaterState);
  }
}

function _logEvent(event, payload = {}) {
  try {
    const logsDir = path.join(app.getPath("userData"), "logs");
    fs.mkdirSync(logsDir, { recursive: true });
    const line = JSON.stringify({ at: new Date().toISOString(), event, ...payload });
    fs.appendFileSync(path.join(logsDir, "update.log"), `${line}\n`, "utf-8");
  } catch (_err) {
  }
}

function initAutoUpdater(win, options = {}) {
  function handle(channel, handler) {
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, options.wrapHandler ? options.wrapHandler(handler) : handler);
  }
  _mainWindow = win;
  getBusyReason = options.getBusyReason || (() => null);

  if (initialized) return;
  initialized = true;

  // Logging configuration
  autoUpdater.logger = console;

  // Use native GitHub provider so electron-updater handles releases and redirects natively
  autoUpdater.setFeedURL({
    provider: "github",
    owner: "SahanPramuditha-Dev",
    repo: "E-Store-Releases",
  });
  // Never trigger another installer without an explicit user action. This
  // avoids an update download being mistaken for a second setup prompt after
  // the initial installation.
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = false;

  // ── Event Handlers ────────────────────────────────────────────────────────
  autoUpdater.on("checking-for-update", () => {
    console.log("[updater] Checking for update...");
    _logEvent("checking_for_update", { source: activeCheckSource });
    if (activeCheckSource === "manual") {
      _updateState({ status: "checking", source: "manual", error: null, reason: null, count: null });
    }
  });

  autoUpdater.on("update-available", (info) => {
    console.log(`[updater] Update available: v${info.version}`);
    lastUpdateInfo = info;
    _logEvent("update_available", { version: info.version });
    _updateState({
      status: "available",
      version: info.version,
      releaseNotes: info.releaseNotes,
      error: null,
      reason: null,
      count: null,
      source: activeCheckSource,
    });
  });

  autoUpdater.on("update-not-available", () => {
    console.log("[updater] App is up to date.");
    lastUpdateInfo = null;
    _logEvent("update_not_available");
    if (activeCheckSource === "manual") {
      _updateState({ status: "not-available", source: "manual", error: null, reason: null, count: null });
    } else {
      currentUpdaterState = { ...currentUpdaterState, status: "idle", source: "background", error: null };
    }
  });

  autoUpdater.on("error", (err) => {
    const msg = String(err?.message || "");
    console.log("[updater] Updater note:", msg);
    _logEvent("update_note", { message: msg });
    installInProgress = false;

    if (activeCheckSource === "background") return;

    if (_isMissingReleaseMetadata(msg)) {
      _updateState({ status: "error", error: _releaseChannelError() });
      return;
    }

    _updateState({ status: "error", error: msg });
  });

  autoUpdater.on("download-progress", (progress) => {
    _logEvent("download_progress", { percent: progress.percent });
    _updateState({ status: "downloading", count: Math.round(progress.percent || 0) });
    _sendToRenderer("updater:progress", {
      percent: progress.percent,
      bytesPerSecond: progress.bytesPerSecond,
      transferred: progress.transferred,
      total: progress.total,
    });
  });

  autoUpdater.on("update-downloaded", async (info) => {
    console.log(`[updater] Update v${info.version} downloaded.`);
    lastUpdateInfo = info;
    _logEvent("update_downloaded", { version: info.version });
    _updateState({ status: "ready-to-install", version: info.version });
  });

  // ── Register IPC Handlers for Updater ────────────────────────────────────
  handle("updater:check", async () => {
    if (!UPDATE_CHECKS_ENABLED) return { skipped: true, reason: "release-metadata-unavailable" };
    if (installInProgress || downloadInProgress || (currentUpdaterState.status === "ready-to-install" || (currentUpdaterState.status === "blocked" && currentUpdaterState.retryAction === "install"))) return { skipped: true, reason: "update-in-progress" };
    if (checkInProgress) return { checking: true };
    try {
      _logEvent("manual_check_requested");
      const res = await _runUpdateCheck("manual");
      
      // When checkForUpdates returns null/undefined or res.updateInfo is missing,
      // it means electron-updater determined the app is up to date (or unpacked mode).
      if (!res || !res.updateInfo) {
        _updateState({ status: "not-available", error: null });
        return { ok: true, upToDate: true };
      }

      if (res.isUpdateAvailable === true) {
        _updateState({ status: "available", version: res.updateInfo.version, releaseNotes: res.updateInfo.releaseNotes, error: null });
        return { ok: true, updateAvailable: true, updateInfo: res.updateInfo };
      }

      _updateState({ status: "not-available", version: res.updateInfo.version, error: null });
      return { ok: true, upToDate: true, updateInfo: res.updateInfo };
    } catch (err) {
      const msg = String(err?.message || "");
      console.log("[updater] Check error:", msg);
      _logEvent("check_error", { message: msg });
      
      if (_isMissingReleaseMetadata(msg)) {
        const error = _releaseChannelError();
        _updateState({ status: "error", error });
        return { ok: false, error };
      }
      
      _updateState({ status: "error", error: msg });
      return { ok: false, error: msg };
    }
  });

  handle("updater:download", async () => {
    if (installInProgress || downloadInProgress) return { ok: false, error: "An update operation is already running." };
    if (checkInProgress) return { ok: false, error: "Wait for the update check to finish." };
    if (operationsState.active) {
      _updateState({ status: "blocked", retryAction: "download", reason: operationsState.reason || "operations-active", route: operationsState.route });
      return { blocked: true, reason: operationsState.reason || "operations-active" };
    }
    try {
      downloadInProgress = true;
      _logEvent("download_requested");
      _updateState({ status: "downloading", error: null });
      const files = await autoUpdater.downloadUpdate();
      return { ok: true, files };
    } catch (err) {
      _logEvent("download_failed", { error: err.message });
      _updateState({ status: "error", error: err.message });
      return { ok: false, error: err.message };
    } finally {
      downloadInProgress = false;
    }
  });

  handle("updater:install", async () => {
    if (installInProgress) return { installing: true };
    if (downloadInProgress || checkInProgress) return { error: "Wait for the update operation to finish before installing." };
    _logEvent("install_requested");
    if (operationsState.active) {
      _logEvent("install_blocked", { reason: operationsState.reason || "operations-active", route: operationsState.route });
      _updateState({ status: "blocked", retryAction: "install", reason: operationsState.reason || "operations-active", route: operationsState.route });
      return { blocked: true, reason: operationsState.reason || "operations-active" };
    }

    const busyReason = getBusyReason();
    if (busyReason) {
      _logEvent("install_blocked", { reason: busyReason });
      _updateState({ status: "blocked", retryAction: "install", reason: busyReason, count: null, route: null });
      return { blocked: true, reason: busyReason };
    }

    try {
      const pending = typeof db.getPendingOutbox === "function" ? db.getPendingOutbox() : [];
      if (Array.isArray(pending) && pending.length > 0) {
        _logEvent("install_blocked", { reason: "pending-outbox", count: pending.length });
        _updateState({ status: "blocked", retryAction: "install", reason: "pending-outbox", count: pending.length });
        return { blocked: true, reason: "pending-outbox", count: pending.length };
      }

      if (!autoUpdater.installerPath || !fs.existsSync(autoUpdater.installerPath)) {
        throw new Error("The downloaded installer is missing. Please download the update again.");
      }
      installInProgress = true;
      _updateState({ status: "installing", error: null });
      _logEvent("pre_install_backup_started");
      const localPath = db.getPath();
      const paths = [localPath, path.join(app.getPath("userData"), "database", "istore.db")];
      for (const databasePath of new Set(paths)) {
        if (databasePath && fs.existsSync(databasePath)) {
          await _withTimeout(
            createBackup(databasePath, databasePath === localPath ? { snapshot: db.writeSnapshot } : {}),
            PRE_INSTALL_BACKUP_TIMEOUT_MS,
            "Pre-update database backup",
          );
        }
      }
      _logEvent("pre_install_backup_completed");
      const remaining = typeof db.getPendingOutbox === "function" ? db.getPendingOutbox() : [];
      const busyAfterBackup = getBusyReason();
      if (operationsState.active || busyAfterBackup || remaining.length > 0) {
        installInProgress = false;
        const reason = operationsState.active ? "operations-active" : busyAfterBackup || "pending-outbox";
        _updateState({ status: "blocked", retryAction: "install", reason, count: remaining.length });
        _logEvent("install_blocked_after_backup", { reason, count: remaining.length });
        return { blocked: true, reason, count: remaining.length };
      }

      // electron-updater launches the installer before quitting the app.
      // Destroying the last window here triggers window-all-closed and can
      // terminate the process before quitAndInstall gets a chance to run.
      _logEvent("quit_and_install");
      autoUpdater.quitAndInstall(false, true);
      if (currentUpdaterState.status === "error") {
        installInProgress = false;
        return { error: currentUpdaterState.error };
      }

      return { installing: true };
    } catch (error) {
      installInProgress = false;
      console.error("[updater] Failed before install:", error);
      _logEvent("pre_install_failed", { error: error.message });
      _updateState({ status: "error", error: error.message });
      return { error: error.message };
    }
  });

  handle("updater:getVersion", () => {
    return { version: app.getVersion() };
  });

  handle("updater:getState", () => {
    return { ...currentUpdaterState, snoozed: _isSnoozed() };
  });

  handle("updater:setOperationsActive", (_e, active, detail = {}) => {
    operationsState = {
      active: Boolean(active),
      reason: detail?.reason || null,
      route: detail?.route || null,
    };
    _logEvent("operations_state", operationsState);
    return operationsState;
  });

  if (UPDATE_CHECKS_ENABLED && process.env.NODE_ENV !== "development" && require("electron").app.isPackaged) {
    // Consume next-startup snooze now (it only blocked the previous session's auto-check)
    const prefs = _readSnoozePrefs();
    const remindNow = prefs.snoozeUntil === "next-startup";
    if (remindNow) {
      delete prefs.snoozeUntil;
      _writeSnoozePrefs(prefs);
    }

    // Startup checks are delayed and persisted across restarts. Reopening or
    // refreshing the renderer must never create another check or UI blocker.
    setTimeout(() => {
      if (!_isSnoozed() && (remindNow || _automaticCheckIsDue())) {
        _runBackgroundCheck();
      } else {
        _logEvent("background_check_skipped", { reason: _isSnoozed() ? "snoozed" : "cooldown" });
      }
    }, 45_000);

    _periodicCheckInterval = setInterval(_schedulerTick, SCHEDULER_TICK_MS);

    app.on("before-quit", () => {
      if (_periodicCheckInterval) {
        clearInterval(_periodicCheckInterval);
        _periodicCheckInterval = null;
      }
    });
  }

  // ── Snooze IPC ────────────────────────────────────────────────────────────
  handle("updater:snooze", (_e, duration) => {
    // duration: number of hours, or 'next-startup'
    const prefs = _readSnoozePrefs();
    if (duration === "next-startup") {
      prefs.snoozeUntil = "next-startup";
    } else {
      const hours = parseFloat(duration) || 4;
      prefs.snoozeUntil = Date.now() + hours * 60 * 60 * 1000;
    }
    _writeSnoozePrefs(prefs);
    _logEvent("update_snoozed", { duration });
    return { snoozed: true, duration };
  });

  // ── Update Log IPC ────────────────────────────────────────────────────────
  handle("updater:getUpdateLog", (_e, maxLines = 50) => {
    try {
      const logPath = path.join(app.getPath("userData"), "logs", "update.log");
      if (!fs.existsSync(logPath)) return { lines: [] };
      const raw = fs.readFileSync(logPath, "utf-8");
      const lines = raw
        .split("\n")
        .filter((l) => l.trim())
        .map((l) => {
          try { return JSON.parse(l); } catch (_err) { return { raw: l }; }
        });
      return { lines: lines.slice(-maxLines) };
    } catch (err) {
      return { lines: [], error: err.message };
    }
  });
}

function _sendToRenderer(channel, data) {
  if (_mainWindow && !_mainWindow.isDestroyed()) {
    _mainWindow.webContents.send(channel, data);
  }
}

module.exports = { initAutoUpdater };
