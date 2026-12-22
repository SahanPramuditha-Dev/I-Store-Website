/**
 * main.js  –  Electron Main Process Entry Point
 * ================================================
 * Phase 4: Offline Engine – Main process bootstrap
 *
 * Integrates:
 *   • local-db.js   → opens encrypted SQLite on startup
 *   • sync-bridge.js → registers IPC handlers + scheduled sync
 *   • preload.js    → exposes contextBridge surface to renderer
 *
 * Environment variables:
 *   VITE_API_URL        – Backend URL (default: http://localhost:8000)
 *   ISTORE_DB_ENCRYPT   – "1" to enable SQLCipher encryption
 *   ISTORE_DB_KEY       – Encryption passphrase (min 16 chars)
 *   NODE_ENV            – "development" enables DevTools & verbose SQL
 */

"use strict";

const { app, BrowserWindow, shell, ipcMain, Menu, Tray, dialog, powerSaveBlocker } = require("electron");
const os = require("os");
const { printDocument } = require("./print-document");
app.disableHardwareAcceleration();
const { spawn } = require("child_process");
const net = require("node:net");
const fs = require("fs");
const path = require("path");
const db   = require("./local-db");
const syncBridge = require("./sync-bridge");
const { initAutoUpdater } = require("./updater");
const { ESTORE_PUBLIC_KEY_B64, getHardwareFingerprint, loadCachedLicense } = require("./license-manager");
const { getLicensedTenantCode, resolveTenantDataRoot } = require("./tenant-data-root");
const { createWhatsAppService } = require("./whatsapp-service");

const isDev = process.env.NODE_ENV === "development";
const { pathToFileURL } = require("node:url");
const rendererEntry = isDev
  ? "http://localhost:5173/"
  : pathToFileURL(path.join(__dirname, "frontend-dist/index.html")).href;

function isRendererUrl(url) {
  try {
    const target = new URL(url);
    if (isDev) return target.origin === new URL(rendererEntry).origin;
    target.hash = "";
    target.search = "";
    return target.href === rendererEntry;
  } catch {
    return false;
  }
}

function trustedHandler(contents, handler) {
  return (event, ...args) => {
    const frame = event.senderFrame;
    if (event.sender !== contents || !frame || frame !== contents.mainFrame || !isRendererUrl(frame.url)) {
      throw new Error("Unauthorized desktop IPC sender");
    }
    return handler(event, ...args);
  };
}
// Select a startup profile from the actual workstation capacity. A 4 GB POS
// PC is a low-end Chromium device once Windows, Electron and the local API
// are running, while a well-equipped terminal should keep the normal profile.
// Support can still explicitly force or disable the low-resource profile.
const totalMemoryBytes = os.totalmem();
const totalMemoryGiB = Math.round((totalMemoryBytes / (1024 ** 3)) * 10) / 10;
const logicalCpuCores = Math.max(1, os.cpus()?.length || 1);
const automaticLowResourceMode = totalMemoryBytes <= 6 * 1024 * 1024 * 1024
  // Older dual-core i3 terminals with 8 GB can also become unresponsive when
  // Windows and a barcode/print workload are active.
  || (totalMemoryBytes <= 8 * 1024 * 1024 * 1024 && logicalCpuCores <= 2);
const lowMemoryMode = process.env.ISTORE_LOW_MEMORY_MODE === "1"
  || (process.env.ISTORE_LOW_MEMORY_MODE !== "0" && automaticLowResourceMode);
const performanceProfile = lowMemoryMode ? "low-resource" : "standard";

if (lowMemoryMode) {
  // These are non-essential Chromium services. Disabling them reduces idle
  // cache/process pressure; the POS remains fully local and offline-capable.
  app.commandLine.appendSwitch("enable-low-end-device-mode");
  app.commandLine.appendSwitch("disable-component-update");
  app.commandLine.appendSwitch("disable-background-networking");
  app.commandLine.appendSwitch("disable-features", [
    "BackForwardCache",
    "MediaRouter",
    "Translate",
    "OptimizationHints",
    "AutofillServerCommunication",
    "CertificateTransparencyComponentUpdater",
  ].join(","));
  // Keep Chromium disk caches bounded. This prevents a long-running cashier
  // session from retaining an unnecessarily large image/HTTP cache.
  app.commandLine.appendSwitch("disk-cache-size", "33554432");
  app.commandLine.appendSwitch("media-cache-size", "8388608");
}
const backendHost = "127.0.0.1";
let backendPort = 8000;
let backendProcess = null;
let backendLogHandle = null;
let mainWindow = null;
let tray = null;
let trayHintShown = false;
let exitGuard = { hasCart: false, pendingSync: false, activeShift: false };
let sleepBlockerId = null;
let shutdownPromise = null;
let shutdownComplete = false;

function updateSleepBlocker() {
  const shouldStayAwake = Boolean(exitGuard.activeShift);
  if (shouldStayAwake && sleepBlockerId === null) {
    sleepBlockerId = powerSaveBlocker.start("prevent-app-suspension");
  } else if (!shouldStayAwake && sleepBlockerId !== null) {
    powerSaveBlocker.stop(sleepBlockerId);
    sleepBlockerId = null;
  }
}

async function requestAppExit() {
  const reasons = [];
  if (exitGuard.hasCart) reasons.push("a sale is still in the cart");
  if (exitGuard.pendingSync) reasons.push("changes are waiting to sync");
  if (exitGuard.activeShift) reasons.push("a shift is still open");

  if (reasons.length) {
    const result = await dialog.showMessageBox(mainWindow, {
      type: "warning",
      title: "Exit E Store?",
      message: "Important POS work is still active.",
      detail: `Before exiting, ${reasons.join(", ")}. You can minimise E Store to keep working.`,
      buttons: ["Cancel", "Exit anyway"],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    });
    if (result.response !== 1) return false;
  }
  app.quit();
  return true;
}

function showMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function createTray() {
  if (tray) return tray;

  // This file is packaged with the renderer, so it is available both from the
  // development checkout and inside app.asar in the installed desktop app.
  tray = new Tray(path.join(__dirname, "frontend-dist", "favicon.ico"));
  tray.setToolTip("E Store POS");
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "Open POS", click: showMainWindow },
    { type: "separator" },
    {
      label: "Exit E Store",
      click: () => {
        // `before-quit` performs the database/backend cleanup.
        requestAppExit();
      },
    },
  ]));
  tray.on("click", showMainWindow);
  return tray;
}

function resolveBaseDataRoot() {
  // Electron has no `localAppData` getPath key. On Windows, asking for it
  // throws and previously sent every installation back to the legacy nested
  // roaming directory. Use Windows' real LOCALAPPDATA location explicitly.
  if (process.platform === "win32" && process.env.LOCALAPPDATA) {
    return path.join(process.env.LOCALAPPDATA, "iStore");
  }
  return path.join(app.getPath("appData"), "iStore");
}

const desktopInstanceId = require("crypto").randomUUID();

function resolveDataRoot() {
  return resolveTenantDataRoot(resolveBaseDataRoot(), loadCachedLicense());
}

function logDesktopRecoveryEvent(event, detail = "") {
  try {
    const logDirectory = path.join(resolveDataRoot(), "logs");
    fs.mkdirSync(logDirectory, { recursive: true });
    fs.appendFileSync(
      path.join(logDirectory, "desktop-recovery.log"),
      `[${new Date().toISOString()}] ${event}${detail ? `: ${detail}` : ""}\n`,
      "utf8"
    );
  } catch (_err) {
    // Never let diagnostics interfere with checkout or application recovery.
  }
}

process.on("uncaughtExceptionMonitor", (error, origin) => {
  logDesktopRecoveryEvent(origin, error.stack || error.message);
});

let backendRestartTimer;
let lastBackendRestart = -Infinity;

function getLicensedTenantMetadata() {
  const cached = loadCachedLicense();
  const payload = cached?.payload || {};
  return {
    tenantCode: getLicensedTenantCode(cached),
    shopCode: String(payload.shop_code || "").trim().toUpperCase(),
    industryCode: String(payload.industry_code || "").trim().toUpperCase(),
    packageCode: String(payload.package_code || "").trim().toUpperCase(),
  };
}

function ensureDataRootMigration(legacyUserData = app.getPath("userData")) {
  const targetUserData = resolveDataRoot();
  if (path.resolve(legacyUserData) === path.resolve(targetUserData)) return;

  try {
    fs.mkdirSync(targetUserData, { recursive: true });
  } catch (_err) {
    return;
  }

  // A licensed tenant always receives a fresh, isolated data root. Never copy
  // an unbound legacy database into it: that can expose a previous store's
  // users and transactions after a new license is activated on the device.
  const tenantCode = getLicensedTenantCode(loadCachedLicense());
  if (tenantCode) {
    const marker = path.join(targetUserData, "tenant.json");
    if (!fs.existsSync(marker)) {
      fs.writeFileSync(marker, JSON.stringify({ tenant_code: tenantCode, created_at: new Date().toISOString() }, null, 2), "utf-8");
    }
    return;
  }

  const migrationMarker = path.join(targetUserData, "migration.json");
  if (fs.existsSync(migrationMarker)) return;

  const candidates = [
    "database",
    "uploads",
    "logs",
    "backups",
    "istore-local.db",
    "license_cache.json",
  ];
  const legacyPaths = [
    legacyUserData,
    path.join(app.getPath("appData"), "istore-electron", "iStore", "iStore"),
    path.join(app.getPath("appData"), "istore-electron", "iStore"),
    path.join(app.getPath("appData"), "istore-electron"),
    path.join(app.getPath("appData"), "iStore"),
  ];

  for (const legacyDir of legacyPaths) {
    if (!fs.existsSync(legacyDir)) continue;

    for (const item of candidates) {
      const src = path.join(legacyDir, item);
      const dest = path.join(targetUserData, item);

      if (!fs.existsSync(src)) continue;

      try {
        if (fs.statSync(src).isDirectory()) {
          if (!fs.existsSync(dest)) {
            fs.mkdirSync(dest, { recursive: true });
          }
          const files = fs.readdirSync(src);
          for (const f of files) {
            const fSrc = path.join(src, f);
            const fDest = path.join(dest, f);
            if (!fs.existsSync(fDest) || f === "istore.db") {
              fs.copyFileSync(fSrc, fDest);
            }
          }
        } else if (!fs.existsSync(dest) || item === "istore.db") {
          fs.copyFileSync(src, dest);
        }
      } catch (_err) {
      }
    }
  }

  try {
    fs.writeFileSync(
      migrationMarker,
      JSON.stringify(
        {
          migrated_at: new Date().toISOString(),
          from: legacyUserData,
          to: targetUserData,
        },
        null,
        2
      ),
      "utf-8"
    );
  } catch (_err) {
  }
}

// ── Local API service ─────────────────────────────────────────────────────
function probeBackendPort(port) {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen({ host: backendHost, port, exclusive: true }, () => {
      const selectedPort = server.address().port;
      server.close((error) => error ? reject(error) : resolve(selectedPort));
    });
  });
}

async function selectBackendPort() {
  try {
    return await probeBackendPort(8000);
  } catch (error) {
    if (!["EADDRINUSE", "EACCES", "EPERM"].includes(error.code)) throw error;
    return probeBackendPort(0);
  }
}

function startBackend() {
  const executable = app.isPackaged
    ? path.join(process.resourcesPath, "backend", "IStoreBackend.exe")
    : path.join(__dirname, "..", ".venv", "Scripts", "python.exe");
  const args = app.isPackaged
    ? []
    : ["-m", "uvicorn", "app.main:app", "--host", backendHost, "--port", String(backendPort)];
  const cwd = app.isPackaged ? path.dirname(executable) : path.join(__dirname, "..");
  const dataDirectory = resolveDataRoot();
  const databaseDirectory = path.join(dataDirectory, "database");
  const backupsDirectory = path.join(dataDirectory, "backups");
  const uploadsDirectory = path.join(dataDirectory, "uploads");
  const logsDirectory = path.join(dataDirectory, "logs");
  const backendLogPath = path.join(dataDirectory, "backend.log");

  // The installed application's resources live under Program Files and are
  // read-only for standard users. Persist backend data outside that folder.
  fs.mkdirSync(databaseDirectory, { recursive: true });
  fs.mkdirSync(backupsDirectory, { recursive: true });
  fs.mkdirSync(uploadsDirectory, { recursive: true });
  fs.mkdirSync(logsDirectory, { recursive: true });

  if (!fs.existsSync(executable)) {
    console.error(`[main] Local backend executable was not found: ${executable}`);
    fs.appendFileSync(backendLogPath, `[${new Date().toISOString()}] Backend executable not found: ${executable}\n`);
    throw new Error("Local backend executable is missing.");
  }

  try {
    backendLogHandle = fs.openSync(backendLogPath, "a");
    fs.writeSync(backendLogHandle, `\n[${new Date().toISOString()}] Starting backend on ${backendHost}:${backendPort}: ${executable}\n`);
  } catch (error) {
    console.error("[main] Failed to open backend log:", error.message);
  }

  const backendEnv = {
    ...process.env,
    PYTHONPATH: app.isPackaged ? process.resourcesPath : path.join(__dirname, "..", "backend"),
    ISTORE_API_HOST: backendHost,
    ISTORE_API_PORT: String(backendPort),
    ISTORE_DESKTOP_INSTANCE_ID: desktopInstanceId,
    ISTORE_UPLOADS_DIR: uploadsDirectory,
    ISTORE_BACKEND_LOG_FILE: path.join(logsDirectory, "backend-api.log"),
    // Explicitly set the data root so the backend EXE always uses the correct
    // user data directory regardless of how LOCALAPPDATA or userData resolves.
    ISTORE_DATA_ROOT: dataDirectory,
    ISTORE_APP_VERSION: app.getVersion(),
    // Schema migration and recovery are deliberately disabled during normal
    // desktop startup.  Running them while SQLite/WAL files are still being
    // opened can select a legacy database and leave the API unusable.
    AUTO_MIGRATE_ENABLED: "false",
    BACKUP_BEFORE_MIGRATE: "false",
    ALLOW_RUNTIME_SCHEMA_SYNC: "true",
    SQLITE_FILE: path.join(databaseDirectory, "istore.db"),
    BACKUP_FOLDER: backupsDirectory,
    // The device-bound license is shared by the application, while business
    // data below is isolated per licensed tenant.
    LICENSE_CACHE_FILE: path.join(resolveBaseDataRoot(), "license_cache.json"),
    ESTORE_PUBLIC_KEY_B64,
    ESTORE_MACHINE_FINGERPRINT: getHardwareFingerprint(),
    ISTORE_TENANT_CODE: getLicensedTenantMetadata().tenantCode,
    ISTORE_SHOP_CODE: getLicensedTenantMetadata().shopCode,
    ISTORE_INDUSTRY_CODE: getLicensedTenantMetadata().industryCode,
    ISTORE_PACKAGE_CODE: getLicensedTenantMetadata().packageCode,
    ESTORE_LICENSE_SERVER_URL: process.env.ESTORE_LICENSE_SERVER_URL || "https://e-store-control-center-backend.vercel.app",
    // Do not set DATABASE_URL here. config.py derives it from SQLITE_FILE,
    // preserving SQLite's Windows path handling in one place.
  };

  const child = spawn(executable, args, {
    cwd,
    windowsHide: true,
    env: backendEnv,
    stdio: ["ignore", backendLogHandle || "ignore", backendLogHandle || "ignore"],
  });
  backendProcess = child;
  child.once("error", (error) => logDesktopRecoveryEvent("backend-process-error", error.message));
  child.once("close", (code, signal) => {
    if (backendProcess !== child) return;
    backendProcess = null;
    stopBackend();
    logDesktopRecoveryEvent("backend-process-closed", String(signal ?? code));
    if (app.isQuitting || !child.pid || Date.now() - lastBackendRestart < 60_000) return;
    lastBackendRestart = Date.now();
    backendRestartTimer = setTimeout(() => {
      if (app.isQuitting) return;
      try {
        logDesktopRecoveryEvent("backend-restart");
        startBackend();
      } catch (error) {
        logDesktopRecoveryEvent("backend-restart-failed", error.message);
      }
    }, 1000);
  });
}

function stopBackend() {
  clearTimeout(backendRestartTimer);
  if (backendProcess) {
    const pid = backendProcess.pid;
    try {
      if (process.platform === "win32" && pid) {
        const { execSync } = require("child_process");
        execSync(`taskkill /F /T /PID ${pid}`, { stdio: "ignore" });
      } else {
        backendProcess.kill("SIGKILL");
      }
    } catch (_err) {
    }
    backendProcess = null;
  }
  if (backendLogHandle) {
    try { fs.closeSync(backendLogHandle); } catch (_e) {}
    backendLogHandle = null;
  }
}

// ── Prevent multiple instances ─────────────────────────────────────────────
// Electron scopes its single-instance lock to userData. Select the licensed
// tenant profile first so stale or differently branded installations cannot
// cause a valid E Store launch to exit silently.
const legacyUserDataRoot = app.getPath("userData");
const baseDataRoot = resolveBaseDataRoot();
if (process.platform === "win32" && !process.argv.includes("--installer-shutdown") &&
    [".setup-backup", ".update-safety"].some((suffix) => fs.existsSync(baseDataRoot + suffix))) {
  dialog.showErrorBox("E Store setup needs to finish",
    "Setup found a business data backup from an interrupted installation. Run the latest E Store setup again before opening E Store.");
  process.exit(1);
}
const startupDataRoot = resolveDataRoot();
fs.mkdirSync(startupDataRoot, { recursive: true });
app.setPath("userData", startupDataRoot);
const whatsappService = createWhatsAppService({ app, baseDataRoot: resolveBaseDataRoot() });

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
  process.exit(0);
}
if (process.argv.includes("--installer-shutdown")) {
  app.quit();
  process.exit(0);
}

// ── Security: disable navigation to external URLs ─────────────────────────
app.on("web-contents-created", (_e, contents) => {
  function openExternal(url) {
    try {
      if (["http:", "https:", "mailto:", "tel:", "sms:"].includes(new URL(url).protocol)) {
        shell.openExternal(url).catch((error) => console.warn("Could not open external link:", error.message));
      }
    } catch {
      // Ignore malformed navigation targets.
    }
  }

  contents.on("will-navigate", (event, url) => {
    if (isRendererUrl(url)) return;
    event.preventDefault();
    openExternal(url);
  });

  contents.setWindowOpenHandler(({ url }) => {
    if (isRendererUrl(contents.getURL())) {
      if (isRendererUrl(url)) return { action: "allow" };
      // Receipt and label printing writes into a blank child window.
      if (url === "about:blank" || url === "") {
        return { action: "allow", overrideBrowserWindowOptions: {
          webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
        } };
      }
    }
    openExternal(url);
    return { action: "deny" };
  });
});

// ── Database bootstrap ─────────────────────────────────────────────────────
async function initDatabase() {
  try {
    await db.open();
    console.log("[main] Local database ready.");
  } catch (err) {
    console.error("[main] Failed to open local database:", err.message);
    // Non-fatal: app can still run in online-only mode
  }
}

// ── Window factory ─────────────────────────────────────────────────────────
function createWindow() {
  const win = new BrowserWindow({
    width:  1400,
    height: 900,
    minWidth:  1024,
    minHeight: 720,
    title: "E Store",
    icon: path.join(__dirname, app.isPackaged ? "frontend-dist/favicon.png" : "../frontend/public/favicon.png"),
    webPreferences: {
      preload:            path.join(__dirname, "preload.js"),
      contextIsolation:   true,
      nodeIntegration:    false,
      sandbox:            true,
      additionalArguments: [`--estore-backend-port=${backendPort}`],
      webSecurity:        true,
      // POS fields are codes, prices and names; Chromium's spell-check
      // dictionaries add memory but provide no useful cashier functionality.
      spellcheck:         false,
    },
    // Show window only when ready to avoid white flash
    show: false,
    backgroundColor: "#0f172a",
  });

  // Register IPC handlers
  syncBridge.register({
    apiBase: `http://${backendHost}:${backendPort}`,
    wrapHandler: (handler) => trustedHandler(win.webContents, handler),
    onLicenseActivated: () => {
      setTimeout(() => {
        stopBackend();
        db.close();
        app.relaunch();
        app.exit(0);
      }, 2200);
    },
  });

  // On entry-level terminals, prioritise checkout responsiveness over frequent
  // background work. Manual sync and reconnect-triggered sync remain instant.
  syncBridge.schedulePeriodicSync(win, lowMemoryMode ? 5 * 60 * 1000 : 2 * 60 * 1000);

  // Load the frontend
  const load = isDev ? win.loadURL("http://localhost:5173") : win.loadFile(path.join(__dirname, "frontend-dist/index.html"));
  load.catch((error) => {
    if (app.isQuitting || win.isDestroyed() || error.code === "ERR_ABORTED") return;
    logDesktopRecoveryEvent("renderer-load-failed", error.message);
    dialog.showErrorBox("E Store could not load", "Close E Store from the notification area and reopen it. If the problem persists, check the desktop recovery log.");
  });
  if (isDev) {
    win.webContents.openDevTools();
  }

  win.once("ready-to-show", () => win.show());

  let rendererUnresponsive = false;
  let hangTimer;
  let recoveryPromptOpen = false;
  const clearHang = () => {
    rendererUnresponsive = false;
    clearTimeout(hangTimer);
  };
  win.on("unresponsive", () => {
    if (rendererUnresponsive || app.isQuitting) return;
    rendererUnresponsive = true;
    logDesktopRecoveryEvent("renderer-unresponsive");
    hangTimer = setTimeout(async () => {
      if (!rendererUnresponsive || recoveryPromptOpen || app.isQuitting ||
          win.isDestroyed() || !win.isVisible()) return;
      recoveryPromptOpen = true;
      try {
        const { response } = await dialog.showMessageBox(win, {
          type: "warning",
          title: "E Store is taking longer than expected",
          message: "The workspace is still unresponsive.",
          detail: "Reloading may discard unsaved changes. You can also keep waiting.",
          buttons: ["Keep waiting", "Reload workspace"],
          defaultId: 0,
          cancelId: 0,
        });
        if (response === 1 && rendererUnresponsive && !app.isQuitting && !win.isDestroyed()) {
          clearHang();
          logDesktopRecoveryEvent("renderer-reload-requested");
          win.reload();
        }
      } catch (error) {
        logDesktopRecoveryEvent("renderer-recovery-prompt-failed", error.message);
      } finally {
        recoveryPromptOpen = false;
      }
    }, 10_000);
  });
  win.on("responsive", () => {
    if (rendererUnresponsive) logDesktopRecoveryEvent("renderer-responsive-again");
    clearHang();
  });
  win.webContents.on("render-process-gone", clearHang);

  // Dedicated tills benefit from a warm renderer and local API: closing the
  // window hides it to the notification area, while the tray's explicit Exit
  // command remains the predictable way to fully close the application.
  win.on("close", (event) => {
    if (!app.isQuitting) {
      event.preventDefault();
      win.hide();
      if (!trayHintShown && tray?.displayBalloon) {
        trayHintShown = true;
        tray.displayBalloon({
          title: "E Store is still running",
          content: "Use the notification-area icon to reopen POS or exit it safely.",
        });
      }
    }
  });

  win.on("closed", () => {
    clearHang();
    if (mainWindow === win) mainWindow = null;
  });

  // Auto-launch on Windows startup IPC handlers
  ipcMain.removeHandler("app:getAutoLaunch");
  ipcMain.removeHandler("app:setAutoLaunch");
  ipcMain.handle("app:getAutoLaunch", trustedHandler(win.webContents, () => {
    return app.getLoginItemSettings().openAtLogin;
  }));

  ipcMain.handle("app:setAutoLaunch", trustedHandler(win.webContents, (_e, openAtLogin) => {
    if (typeof openAtLogin !== "boolean") throw new TypeError("Expected a boolean");
    app.setLoginItemSettings({
      openAtLogin: Boolean(openAtLogin),
      path: app.getPath("exe"),
    });
    return app.getLoginItemSettings().openAtLogin;
  }));

  return win;
}

// ── App lifecycle ──────────────────────────────────────────────────────────
app.whenReady().then(async () => {
  logDesktopRecoveryEvent("desktop-starting", `v${app.getVersion()} (PID ${process.pid})`);
  ensureDataRootMigration(legacyUserDataRoot);
  try {
    backendPort = await selectBackendPort();
    startBackend();
  } catch (error) {
    logDesktopRecoveryEvent("backend-startup-failed", error.message);
  }
  await initDatabase();
  mainWindow = createWindow();
  createTray();
  if (!/^(false|0|no|off)$/i.test(process.env.WHATSAPP_ENABLED || "")) {
    whatsappService.start({ backendUrl: `http://127.0.0.1:${backendPort}` })
      .then((result) => {
        if (result.error) logDesktopRecoveryEvent("whatsapp-service-start-failed", result.error);
      })
      .catch((error) => logDesktopRecoveryEvent("whatsapp-service-start-failed", error.message));
  }
  initAutoUpdater(mainWindow, { stopBackend, getBusyReason: () => (exitGuard.hasCart ? "open-cart" : null), wrapHandler: (handler) => trustedHandler(mainWindow.webContents, handler) });

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      mainWindow = createWindow();
      initAutoUpdater(mainWindow, { stopBackend, getBusyReason: () => (exitGuard.hasCart ? "open-cart" : null), wrapHandler: (handler) => trustedHandler(mainWindow.webContents, handler) });
    } else {
      showMainWindow();
    }
  });

  ipcMain.removeHandler("app:setExitGuard");
  ipcMain.removeHandler("app:getBackendIdentity");
  ipcMain.handle("app:getBackendIdentity", (event) => {
    if (event.sender !== mainWindow?.webContents || !event.senderFrame || event.senderFrame !== event.sender.mainFrame || !isRendererUrl(event.senderFrame.url)) return null;
    return { instanceId: desktopInstanceId, tenantCode: getLicensedTenantMetadata().tenantCode };
  });
  ipcMain.handle("app:setExitGuard", (event, nextGuard = {}) => {
    if (event.sender !== mainWindow?.webContents || !event.senderFrame || event.senderFrame !== event.sender.mainFrame || !isRendererUrl(event.senderFrame.url)) return false;
    exitGuard = {
      hasCart: Boolean(nextGuard.hasCart),
      pendingSync: Boolean(nextGuard.pendingSync),
      activeShift: Boolean(nextGuard.activeShift),
    };
    updateSleepBlocker();
    return true;
  });

  ipcMain.removeHandler("terminal:hardwareStatus");
  ipcMain.handle("terminal:hardwareStatus", async (event) => {
    if (event.sender !== mainWindow?.webContents || !event.senderFrame || event.senderFrame !== event.sender.mainFrame || !isRendererUrl(event.senderFrame.url)) return { available: false, printers: [] };
    try {
      const printers = await event.sender.getPrintersAsync();
      return {
        available: true,
        performance: {
          profile: performanceProfile,
          automatic: process.env.ISTORE_LOW_MEMORY_MODE === undefined,
          totalMemoryGiB,
          logicalCpuCores,
        },
        printers: printers.map((printer) => ({
          name: printer.name,
          isDefault: Boolean(printer.isDefault),
          status: printer.status || 0,
        })),
      };
    } catch (error) {
      return { available: false, printers: [], error: error.message };
    }
  });

  ipcMain.removeHandler("terminal:printDocument");
  ipcMain.handle("terminal:printDocument", (event, job) =>
    printDocument(event, job, { mainWindow, isRendererUrl }),
  );

  ipcMain.removeHandler("whatsapp:start");
  ipcMain.handle("whatsapp:start", async (event) => {
    if (event.sender !== mainWindow?.webContents || !event.senderFrame || event.senderFrame !== event.sender.mainFrame || !isRendererUrl(event.senderFrame.url)) return { started: false, error: "Unauthorized renderer" };
    const result = await whatsappService.start({ backendUrl: `http://127.0.0.1:${backendPort}` });
    if (result.error) logDesktopRecoveryEvent("whatsapp-service-start-failed", result.error);
    return result;
  });
  ipcMain.removeHandler("whatsapp:stop");
  ipcMain.handle("whatsapp:stop", async (event) => {
    if (event.sender !== mainWindow?.webContents || !event.senderFrame || event.senderFrame !== event.sender.mainFrame || !isRendererUrl(event.senderFrame.url)) return false;
    await whatsappService.stop();
    return true;
  });
  ipcMain.removeHandler("whatsapp:status");
  ipcMain.handle("whatsapp:status", async (event) => {
    if (event.sender !== mainWindow?.webContents || !event.senderFrame || event.senderFrame !== event.sender.mainFrame || !isRendererUrl(event.senderFrame.url)) return { online: false };
    return whatsappService.status();
  });
}).catch((error) => {
  logDesktopRecoveryEvent("desktop-startup-failed", error.stack || error.message);
  dialog.showErrorBox("E Store could not start", "Check desktop-recovery.log for the startup error.");
  app.quit();
});

app.on("window-all-closed", () => {
  // A renderer termination can destroy the last BrowserWindow. Keep the POS
  // process and tray alive so the recovery handler can rebuild the window.
  if (process.platform === "darwin" && !app.isQuitting) return;
  if (app.isQuitting) app.quit();
});

app.on("before-quit", (event) => {
  if (shutdownComplete) return;
  event.preventDefault();
  if (shutdownPromise) return;
  logDesktopRecoveryEvent("desktop-shutdown-requested");
  app.isQuitting = true;
  if (sleepBlockerId !== null) {
    powerSaveBlocker.stop(sleepBlockerId);
    sleepBlockerId = null;
  }
  if (tray) {
    tray.destroy();
    tray = null;
  }
  stopBackend();
  db.close();
  shutdownPromise = whatsappService.stop()
    .catch((error) => logDesktopRecoveryEvent("whatsapp-service-stop-failed", error.message))
    .finally(() => {
      shutdownComplete = true;
      app.quit();
    });
});

let lastRendererRecovery = -Infinity;
app.on("render-process-gone", (_event, webContents, details) => {
  logDesktopRecoveryEvent("renderer-process-gone", `${details?.reason || "unknown"} (${details?.exitCode ?? "n/a"})`);
  if (app.isQuitting || webContents !== mainWindow?.webContents) return;
  const recoverable = new Set(["crashed", "killed", "oom", "abnormal-exit", "launch-failed", "integrity-failure", "clean-exit"]);
  if (!recoverable.has(details?.reason)) return;
  if (Date.now() - lastRendererRecovery < 30_000) {
    dialog.showErrorBox("E Store screen stopped again", "Exit E Store from the notification area and reopen it.");
    return;
  }
  lastRendererRecovery = Date.now();
  const failedWindow = mainWindow;
  const wasVisible = !failedWindow.isDestroyed() && failedWindow.isVisible() && !failedWindow.isMinimized();
  setTimeout(() => {
    if (app.isQuitting || (mainWindow && mainWindow !== failedWindow)) return;
    if (!mainWindow || mainWindow.isDestroyed()) {
      mainWindow = createWindow();
      initAutoUpdater(mainWindow, { stopBackend, getBusyReason: () => (exitGuard.hasCart ? "open-cart" : null), wrapHandler: (handler) => trustedHandler(mainWindow.webContents, handler) });
    } else {
      mainWindow.reload();
    }
    if (wasVisible) showMainWindow();
    logDesktopRecoveryEvent("renderer-recovery-started", details?.reason || "unknown");
  }, 900);
});

app.on("child-process-gone", (_event, details) => {
  logDesktopRecoveryEvent("child-process-gone", `${details?.type || "unknown"}: ${details?.reason || "unknown"}`);
});

app.on("second-instance", (_e, argv, _cwd) => {
  if (argv.includes("--installer-shutdown")) {
    if (app.isQuitting) return;
    showMainWindow();
    void requestAppExit();
    return;
  }
  // Focus existing window when user tries to open a second instance
  showMainWindow();
});
