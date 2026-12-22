import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { CheckCircle2, Printer, RefreshCw, ScanBarcode, WalletCards, HardDrive, Store } from "lucide-react";
import api from "../lib/api";
import { canAccessPath } from "../lib/rbac";
import AppModal from "./layout/AppModal";
import { Button, Input } from "./UI";

const ONBOARDING_KEY = "istore_terminal_onboarding_v1";
const CHECKS_KEY = "istore_terminal_onboarding_checks_v1";
export const OPEN_TERMINAL_SETUP = "estore:open-terminal-setup";

function getInitialOpenState() {
  try {
    const state = localStorage.getItem(ONBOARDING_KEY);
    return state !== "complete" && state !== "dismissed";
  } catch {
    return true;
  }
}

function readHardwareChecks() {
  try {
    return JSON.parse(localStorage.getItem(CHECKS_KEY)) || {};
  } catch {
    return {};
  }
}

function save(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Current-session progress remains available in React state.
  }
}

function Step({ icon: Icon, title, status, ready, action, children }) {
  return (
    <li className="rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-3 dark:border-white/[0.08] dark:bg-white/[0.025] transition-colors">
      <div className="flex flex-wrap items-center gap-3">
        <span
          className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg border ${
            ready
              ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
              : "border-indigo-500/20 bg-indigo-500/10 text-indigo-600 dark:text-indigo-400"
          }`}
          aria-hidden="true"
        >
          <Icon size={16} />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white leading-snug">{title}</h3>
          <p className={`mt-0.5 flex items-center gap-1.5 text-xs ${ready ? "text-emerald-700 dark:text-emerald-400" : "text-slate-500 dark:text-slate-400"}`} role="status">
            {ready && <CheckCircle2 size={13} aria-hidden="true" />}{status}
          </p>
        </div>
        {action}
      </div>
      {children && <div className="ml-11 mt-2">{children}</div>}
    </li>
  );
}

function SkipHardware({ checked, onChange }) {
  return (
    <label className="inline-flex cursor-pointer items-center gap-2 py-1 text-xs text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200">
      <input
        type="checkbox"
        className="h-3.5 w-3.5 rounded border-slate-300 dark:border-white/20 accent-indigo-500"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
      />
      Not used on this workstation
    </label>
  );
}

export default function TerminalOnboardingModal() {
  const [open, setOpen] = useState(getInitialOpenState);
  const [loading, setLoading] = useState(true);
  const [storeReady, setStoreReady] = useState(false);
  const [backupReady, setBackupReady] = useState(false);
  const [printerCount, setPrinterCount] = useState(0);
  const [printerAvailable, setPrinterAvailable] = useState(false);
  const [scannerTest, setScannerTest] = useState("");
  const [scannerOpen, setScannerOpen] = useState(false);
  const [hardware, setHardware] = useState(readHardwareChecks);

  const refreshChecks = async () => {
    setLoading(true);
    const [profile, backup, printers] = await Promise.all([
      api.get("/settings/section/store_profile").catch(() => ({ data: {} })),
      api.get("/settings/section/backup_data").catch(() => ({ data: {} })),
      window.istore?.terminal?.getHardwareStatus?.().catch(() => null),
    ]);
    const identity = profile.data?.business_identity || {};
    const contact = profile.data?.contact_information || {};
    const autoBackup = backup.data?.auto_backup || {};
    setStoreReady(Boolean(identity.shop_name && (contact.primary_phone || contact.email_address || identity.business_type)));
    setBackupReady(Boolean(autoBackup.enable_automatic_backup && autoBackup.local_backup_path));
    setPrinterAvailable(Boolean(printers?.available));
    setPrinterCount(printers?.printers?.length || 0);
    setLoading(false);
  };

  useEffect(() => {
    const reopen = () => setOpen(true);
    window.addEventListener(OPEN_TERMINAL_SETUP, reopen);
    return () => window.removeEventListener(OPEN_TERMINAL_SETUP, reopen);
  }, []);
  useEffect(() => {
    if (open) refreshChecks();
  }, [open]);
  useEffect(() => {
    save(CHECKS_KEY, JSON.stringify(hardware));
  }, [hardware]);

  const updateHardware = (key, checked) => setHardware((previous) => ({ ...previous, [key]: checked }));
  const close = (status) => {
    save(ONBOARDING_KEY, status);
    setScannerTest("");
    setScannerOpen(false);
    setOpen(false);
  };
  const finishLater = () => close("dismissed");
  const completed = [storeReady, backupReady, printerCount > 0 || hardware.skipPrinter, hardware.scanner || hardware.skipScanner, hardware.drawer || hardware.skipDrawer].filter(Boolean).length;
  const allReady = !loading && completed === 5;
  const printerUnavailable = window.istore?.terminal?.getHardwareStatus
    ? "Could not check installed printers"
    : "Printer detection requires the desktop app";
  const settingsAction = (tab, label) => canAccessPath("/settings") && (
    <Link className="btn btn-secondary btn-sm" to={`/settings?tab=${tab}`} onClick={finishLater}>{label}</Link>
  );

  return (
    <AppModal
      open={open}
      onClose={finishLater}
      title={
        <div>
          <h2 className="text-base font-semibold tracking-tight text-slate-900 dark:text-white">Set up this POS workstation</h2>
          <div className="mt-1.5 flex items-center gap-2.5">
            <div className="h-1.5 w-24 overflow-hidden rounded-full bg-slate-200 dark:bg-white/10" aria-hidden="true">
              <div
                className="h-full rounded-full bg-indigo-500 transition-transform duration-200 origin-left"
                style={{ transform: `scaleX(${completed / 5})` }}
              />
            </div>
            <p className="text-xs font-normal text-slate-500 dark:text-slate-400 tabular-nums" role="status">
              {completed} of 5 checks complete or skipped
            </p>
          </div>
        </div>
      }
      panelClassName="max-w-xl"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs text-slate-500 dark:text-slate-400">Progress is saved on this workstation.</span>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={finishLater}>Finish later</Button>
            <Button onClick={() => close("complete")} disabled={!allReady}>Complete setup</Button>
          </div>
        </div>
      }
    >
      <ul className="space-y-2.5 p-5 focus:outline-none" tabIndex={-1} data-modal-initial-focus>
        <Step icon={Printer} title="Receipt printer" ready={!hardware.skipPrinter && printerCount > 0}
          status={hardware.skipPrinter ? "Skipped" : loading ? "Checking printers…" : printerCount > 0 ? `${printerCount} installed` : printerAvailable ? "No printer detected" : printerUnavailable}
          action={!hardware.skipPrinter && <Button size="sm" variant="secondary" onClick={refreshChecks} disabled={loading}><RefreshCw size={14} aria-hidden="true" />Refresh</Button>}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <SkipHardware checked={Boolean(hardware.skipPrinter)} onChange={(checked) => updateHardware("skipPrinter", checked)} />
            {!hardware.skipPrinter && printerCount > 0 && canAccessPath("/print-center") && (
              <Link className="btn btn-secondary btn-sm" to="/print-center?type=sales_receipt" onClick={finishLater}>Open test printing</Link>
            )}
          </div>
        </Step>
        <Step icon={ScanBarcode} title="Barcode scanner" ready={!hardware.skipScanner && hardware.scanner}
          status={hardware.skipScanner ? "Skipped" : hardware.scanner ? "Barcode received" : "Scan a barcode to check input"}
          action={!hardware.skipScanner && !scannerOpen && <Button size="sm" variant="secondary" onClick={() => setScannerOpen(true)}>{hardware.scanner ? "Test again" : "Test scanner"}</Button>}>
          {scannerOpen && !hardware.skipScanner && (
            <form className="mb-2 flex flex-wrap gap-2" onSubmit={(event) => {
              event.preventDefault();
              if (!scannerTest.trim()) return;
              updateHardware("scanner", true);
              setScannerTest("");
              setScannerOpen(false);
            }}>
              <Input className="min-w-0 flex-1" autoFocus autoComplete="off" aria-label="Test barcode" value={scannerTest} onChange={(event) => setScannerTest(event.target.value)} placeholder="Scan a barcode, then press Enter" />
              <Button size="sm" variant="secondary" type="submit" disabled={!scannerTest.trim()}>Check</Button>
            </form>
          )}
          <SkipHardware checked={Boolean(hardware.skipScanner)} onChange={(checked) => {
            setScannerOpen(false);
            setScannerTest("");
            updateHardware("skipScanner", checked);
          }} />
        </Step>
        <Step icon={WalletCards} title="Cash drawer" ready={!hardware.skipDrawer && hardware.drawer}
          status={hardware.skipDrawer ? "Skipped" : hardware.drawer ? "Manually tested" : "Check that it opens and closes securely"}>
          <div className="flex flex-wrap gap-x-4">
            {!hardware.skipDrawer && <label className="inline-flex items-center gap-2 py-1 text-xs font-medium">
              <input type="checkbox" checked={Boolean(hardware.drawer)} onChange={(event) => updateHardware("drawer", event.target.checked)} />I tested the cash drawer
            </label>}
            <SkipHardware checked={Boolean(hardware.skipDrawer)} onChange={(checked) => updateHardware("skipDrawer", checked)} />
          </div>
        </Step>
        <Step icon={Store} title="Store profile" status={loading ? "Checking…" : storeReady ? "Configured" : "Add your business name and store details"} ready={storeReady}
          action={!loading && !storeReady && settingsAction("store_profile", "Open Store Settings")} />
        <Step icon={HardDrive} title="Backup location" status={loading ? "Checking…" : backupReady ? "Automatic backup configured" : "Set up automatic local backups"} ready={backupReady}
          action={!loading && !backupReady && settingsAction("backup_data", "Open Backup Settings")} />
      </ul>
    </AppModal>
  );
}
