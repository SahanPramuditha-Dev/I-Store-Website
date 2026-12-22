import React, { useState, useMemo } from "react";
import { 
  DollarSign, CheckCircle2, AlertTriangle, Calculator, Clock, Info,
  Lock, Sparkles, X, ArrowDownRight, ArrowUpRight, Printer, 
  FileText, MessageSquare, ShieldCheck, RefreshCw 
} from "lucide-react";
import AppModal from "./layout/AppModal";
import { Button, Input } from "./UI";
import api from "../lib/api";
import { useFeedback } from "./FeedbackProvider";
import { openPrintCenter } from "../lib/printCenter";
import { useShopRules } from "../hooks/useShopRules";

const DENOMINATIONS = [
  { label: "LKR 5,000", value: 5000 },
  { label: "LKR 1,000", value: 1000 },
  { label: "LKR 500", value: 500 },
  { label: "LKR 100", value: 100 },
  { label: "LKR 50", value: 50 },
  { label: "LKR 20", value: 20 },
  { label: "LKR 10", value: 10 },
  { label: "LKR 5", value: 5 },
  { label: "LKR 2", value: 2 },
  { label: "LKR 1", value: 1 },
];

export function ShiftModal({ open, onClose, currentShift, onShiftUpdated, branchLabel }) {
  const { toast } = useFeedback();
  const [activeTab, setActiveTab] = useState("close"); // 'close' | 'movement' | 'x_report'

  // Open shift state
  const { opening_float: usualFloat } = useShopRules();
  const [typedFloat, setOpeningFloat] = useState(null);
  const openingFloat = typedFloat ?? String(usualFloat);
  const [shiftName, setShiftName] = useState("Main Register");
  const [openNotes, setOpenNotes] = useState("");
  const [showOpenDenoms, setShowOpenDenoms] = useState(false);
  const [openCounts, setOpenCounts] = useState({});
  const [countPending, setCountPending] = useState(false);
  const [showOpeningError, setShowOpeningError] = useState(false);
  const openingAmount = Number(openingFloat);
  const validOpeningAmount = /^(?:\d+(?:\.\d{1,2})?|\.\d{1,2})$/.test(openingFloat)
    && Number.isSafeInteger(Math.round(openingAmount * 100));
  const openingError = showOpeningError && !validOpeningAmount;
  const openCountTotal = Object.entries(openCounts).reduce(
    (sum, [value, quantity]) => sum + Number(value) * quantity,
    0,
  );

  function updateOpeningFloat(value) {
    setOpeningFloat(value);
    setOpenCounts({});
    setCountPending(false);
  }

  function closeOpeningDialog() {
    setOpenCounts({});
    setCountPending(false);
    setShowOpenDenoms(false);
    setShowOpeningError(false);
    onClose();
  }
  const [loading, setLoading] = useState(false);

  // Cash movement state
  const [movementType, setMovementType] = useState("drop");
  const [movementAmount, setMovementAmount] = useState("");
  const [movementReason, setMovementReason] = useState("");

  // Close shift state
  const [counts, setCounts] = useState({
    5000: 0,
    1000: 0,
    500: 0,
    100: 0,
    50: 0,
    20: 0,
    10: 0,
    5: 0,
    2: 0,
    1: 0,
  });
  const [directCounted, setDirectCounted] = useState("");
  const [closingFloat, setClosingFloat] = useState("0");
  const [useDenominations, setUseDenominations] = useState(true);
  const [closeNotes, setCloseNotes] = useState("");
  const [sendWhatsApp, setSendWhatsApp] = useState(true);

  // X-Report preview state
  const [xReportData, setXReportData] = useState(null);
  const [xReportLoading, setXReportLoading] = useState(false);

  const denomTotal = useMemo(() => {
    return Object.entries(counts).reduce((sum, [val, qty]) => {
      return sum + Number(val) * Number(qty || 0);
    }, 0);
  }, [counts]);

  const effectiveCounted = useMemo(() => {
    if (useDenominations) return denomTotal;
    return parseFloat(directCounted) || 0;
  }, [useDenominations, denomTotal, directCounted]);

  const salesSummary = currentShift?.sales_summary || {};
  const expectedTotal = Number(salesSummary.expected_drawer_cash || currentShift?.opening_float || 0);
  const variance = effectiveCounted - expectedTotal;

  const handleOpenShift = async (e) => {
    e.preventDefault();
    if (loading || countPending) return;
    if (!validOpeningAmount) {
      setShowOpeningError(true);
      e.currentTarget.elements.namedItem("openingFloat")?.focus();
      return;
    }
    setLoading(true);
    try {
      const res = await api.post("/shifts/open", {
        opening_float: openingAmount,
        shift_name: shiftName,
        notes: openNotes
      });
      toast(res.data?.message || "Shift opened successfully!", "success");
      onShiftUpdated?.();
      closeOpeningDialog();
    } catch (err) {
      toast(err?.response?.data?.detail || "Failed to open shift", "error");
    } finally {
      setLoading(false);
    }
  };

  const handleCashMovement = async (e) => {
    e.preventDefault();
    if (!movementAmount || parseFloat(movementAmount) <= 0) {
      toast("Please enter a valid cash amount.", "warning");
      return;
    }
    setLoading(true);
    try {
      const res = await api.post("/shifts/cash-movement", {
        movement_type: movementType,
        amount: parseFloat(movementAmount),
        reason: movementReason || (movementType === "drop" ? "Midday cash drop to safe" : "Additional float added")
      });
      toast(res.data?.message || "Cash movement recorded.", "success");
      setMovementAmount("");
      setMovementReason("");
      onShiftUpdated?.();
      setActiveTab("close");
    } catch (err) {
      toast(err?.response?.data?.detail || "Failed to record movement", "error");
    } finally {
      setLoading(false);
    }
  };

  const fetchXReport = async () => {
    setXReportLoading(true);
    try {
      const res = await api.get("/shifts/x-report");
      setXReportData(res.data);
    } catch (err) {
      toast("Could not fetch X-Report", "error");
    } finally {
      setXReportLoading(false);
    }
  };

  const handlePrintXReport = () => {
    if (!xReportData) return;
    openPrintCenter("x_report", {
      ...xReportData,
      title: "Interim Shift X-Report"
    });
  };

  const handleCloseShift = async () => {
    setLoading(true);
    try {
      const res = await api.post("/shifts/close", {
        counted_cash_total: effectiveCounted,
        closing_float: parseFloat(closingFloat) || 0,
        denominations: useDenominations ? counts : undefined,
        notes: closeNotes,
        send_whatsapp_report: sendWhatsApp
      });
      
      const isBalanced = Math.abs(variance) < 1;
      toast({
        title: "Register Shift Closed (Z-Report Generated)",
        description: `Shift #${res.data?.recon_code} closed. Status: ${res.data?.status}.${sendWhatsApp ? " Executive Z-Report sent via WhatsApp." : ""}`,
        tone: isBalanced ? "success" : "warning",
        timeoutMs: 6000
      });

      onShiftUpdated?.();
      onClose();
    } catch (err) {
      toast(err?.response?.data?.detail || "Failed to close shift", "error");
    } finally {
      setLoading(false);
    }
  };

  if (!open) return null;

  // Render Open Shift Modal if no active shift
  if (!currentShift) {
    return (
      <AppModal
        open={open}
        onClose={closeOpeningDialog}
        title={
          <h2 className="flex items-center gap-2 text-base font-semibold leading-tight">
            <DollarSign size={18} aria-hidden="true" className="shrink-0 text-emerald-600 dark:text-emerald-400" />
            <span>Open Cash Register Shift</span>
          </h2>
        }
        panelClassName="max-w-lg"
        headerClassName="items-center !px-5 !py-4"
      >
        <form noValidate onSubmit={handleOpenShift} className="space-y-4 px-5 py-4">
          {branchLabel && (
            <p className="text-xs font-medium text-slate-600 dark:text-slate-300">
              {branchLabel}
            </p>
          )}
          <div className="flex items-start gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 text-[13px] leading-5 text-slate-700 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-300">
            <Info size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-slate-500 dark:text-slate-400" />
            <span>Enter the starting cash float in the drawer before ringing up sales.</span>
          </div>

          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
              <label htmlFor="shift-opening-float" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Opening Cash Float (LKR)
              </label>
              <button
                type="button"
                aria-expanded={showOpenDenoms}
                onClick={() => {
                  if (showOpenDenoms && countPending) {
                    setOpenCounts({});
                    setCountPending(false);
                  }
                  setShowOpenDenoms(!showOpenDenoms);
                }}
                className="inline-flex items-center gap-1 rounded text-xs font-semibold text-emerald-700 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-500 dark:text-emerald-400"
              >
                <Calculator size={12} aria-hidden="true" />
                {showOpenDenoms ? (countPending ? "Discard draft count" : "Hide note counter") : "Count by notes"}
              </button>
            </div>

            <div className="flex h-11 items-center overflow-hidden rounded-xl border border-slate-300 bg-white transition focus-within:border-emerald-500 focus-within:ring-2 focus-within:ring-emerald-500/20 dark:border-slate-700 dark:bg-slate-950">
              <span className="flex h-full items-center border-r border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
                LKR
              </span>
              <div className="group relative h-full min-w-0 flex-1 text-right text-lg font-bold tabular-nums text-slate-900 dark:text-slate-100">
                <input
                  id="shift-opening-float"
                  name="openingFloat"
                  type="number"
                  min="0"
                  step="0.01"
                  inputMode="decimal"
                  value={openingFloat}
                  onChange={(e) => updateOpeningFloat(e.target.value)}
                  onBlur={() => setShowOpeningError(true)}
                  aria-invalid={openingError || undefined}
                  aria-describedby={openingError ? "shift-opening-float-error" : undefined}
                  placeholder="0.00"
                  required
                  autoFocus
                  className={`h-full w-full bg-transparent px-3 text-right outline-none ${openingFloat ? "text-transparent focus:text-inherit" : ""}`}
                />
                {openingFloat && (
                  <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-3 flex max-w-[calc(100%-1.5rem)] items-center overflow-hidden group-focus-within:hidden">
                    {Number(openingFloat).toLocaleString("en-LK", { maximumFractionDigits: 20 })}
                  </span>
                )}
              </div>
            </div>
            {openingError && (
              <p id="shift-opening-float-error" role="alert" className="text-xs text-red-700 dark:text-red-300">
                Enter a non-negative LKR amount with up to two decimal places.
              </p>
            )}

            <div className="grid grid-cols-2 gap-2 min-[360px]:grid-cols-4" role="group" aria-label="Quick float presets">
              {[5000, 10000, 20000, 50000].map((preset) => {
                const active = Number(openingFloat) === preset;
                return (
                  <button
                    key={preset}
                    type="button"
                    aria-pressed={active}
                    onClick={() => updateOpeningFloat(String(preset))}
                    className={`h-9 rounded-lg border px-1 text-xs font-semibold tabular-nums transition ${
                      active
                        ? "border-emerald-500 bg-emerald-50 text-emerald-700 shadow-sm dark:border-emerald-400 dark:bg-emerald-500/20 dark:text-emerald-300"
                        : "border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-300 dark:hover:bg-slate-800"
                    }`}
                  >
                    {preset.toLocaleString()}
                  </button>
                );
              })}
            </div>

            {showOpenDenoms && (
              <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/80 p-3 dark:border-slate-800 dark:bg-slate-900/60">
                <div className="grid grid-cols-1 gap-2 min-[360px]:grid-cols-2 min-[500px]:grid-cols-3">
                  {DENOMINATIONS.slice(0, 6).map((d) => (
                    <label key={d.value} className="flex items-center justify-between gap-1.5 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-[11px] font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300">
                      <span>{d.label}</span>
                      <input
                        type="number"
                        min="0"
                        value={openCounts[d.value] || ""}
                        placeholder="0"
                        onChange={(e) => {
                          const qty = Math.max(0, parseInt(e.target.value || "0", 10) || 0);
                          setOpenCounts((previous) => ({ ...previous, [d.value]: qty }));
                          setCountPending(true);
                        }}
                        className="w-12 rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-right font-bold tabular-nums text-slate-900 outline-none focus:border-emerald-500 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                      />
                    </label>
                  ))}
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-semibold tabular-nums" aria-live="polite">
                    Counted total: LKR {openCountTotal.toLocaleString("en-LK")}
                  </p>
                  <Button
                    variant="secondary"
                    size="sm"
                    type="button"
                    disabled={!countPending}
                    className="!normal-case"
                    onClick={() => {
                      setOpeningFloat(String(openCountTotal));
                      setCountPending(false);
                    }}
                  >
                    Use counted total
                  </Button>
                </div>
                {countPending && (
                  <p className="text-xs text-slate-600 dark:text-slate-300">
                    Apply the counted total before starting the shift.
                  </p>
                )}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2">
            <div>
              <label htmlFor="shift-session-name" className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Shift Session Name
              </label>
              <Input
                id="shift-session-name"
                type="text"
                value={shiftName}
                onChange={(e) => setShiftName(e.target.value)}
                placeholder="e.g. Main Register"
              />
            </div>

            <div>
              <label htmlFor="shift-opening-notes" className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Opening Notes (Optional)
              </label>
              <Input
                id="shift-opening-notes"
                type="text"
                value={openNotes}
                onChange={(e) => setOpenNotes(e.target.value)}
                placeholder="e.g. 5x 1000 notes"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 pt-4 dark:border-white/10">
            <Button variant="secondary" type="button" onClick={closeOpeningDialog} disabled={loading} className="h-10 !rounded-lg !py-0 !text-sm !font-semibold !normal-case">
              Cancel
            </Button>
            <Button
              variant="success"
              type="submit"
              disabled={loading || countPending}
              className="h-10 !rounded-lg !bg-emerald-700 !bg-none !py-0 !text-sm !font-semibold !normal-case hover:!bg-emerald-800"
            >
              <CheckCircle2 size={15} aria-hidden="true" />
              {loading ? "Opening..." : "Start shift"}
            </Button>
          </div>
        </form>
      </AppModal>
    );
  }

  // Render Active Shift Management & Reconciliation Modal
  return (
    <AppModal
      open={open}
      onClose={onClose}
      title={
        <div className="flex items-center gap-2 text-indigo-600 dark:text-indigo-400 font-bold">
          <Lock size={18} />
          <span>Register Shift #{currentShift.recon_code}</span>
        </div>
      }
      panelClassName="max-w-2xl"
    >
      <div className="space-y-4 py-1 text-xs">
        {/* Navigation Tabs */}
        <div className="flex items-center gap-1 border-b border-slate-200 dark:border-white/10 pb-2">
          <button
            type="button"
            onClick={() => setActiveTab("close")}
            className={`px-3 py-1.5 rounded-lg font-bold text-xs transition-colors ${
              activeTab === "close"
                ? "bg-indigo-600 text-white"
                : "text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-white/5"
            }`}
          >
            End-of-Day Z-Close
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("movement")}
            className={`px-3 py-1.5 rounded-lg font-bold text-xs transition-colors ${
              activeTab === "movement"
                ? "bg-indigo-600 text-white"
                : "text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-white/5"
            }`}
          >
            Midday Cash Movement
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab("x_report");
              fetchXReport();
            }}
            className={`px-3 py-1.5 rounded-lg font-bold text-xs transition-colors ${
              activeTab === "x_report"
                ? "bg-indigo-600 text-white"
                : "text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-white/5"
            }`}
          >
            Interim X-Report
          </button>
        </div>

        {/* Shift High-Level Metrics */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-white/5">
            <span className="text-[10px] uppercase font-bold text-slate-500 block">Opening Float</span>
            <span className="text-sm font-bold text-slate-900 dark:text-slate-200 font-mono">
              LKR {Number(currentShift.opening_float || 0).toLocaleString()}
            </span>
          </div>
          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-white/5">
            <span className="text-[10px] uppercase font-bold text-slate-500 block">Cash Sales</span>
            <span className="text-sm font-bold text-emerald-600 dark:text-emerald-400 font-mono">
              + LKR {Number(salesSummary.cash_sales || 0).toLocaleString()}
            </span>
          </div>
          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-white/5">
            <span className="text-[10px] uppercase font-bold text-slate-500 block">Expected in Drawer</span>
            <span className="text-sm font-bold text-sky-600 dark:text-cyan-400 font-mono">
              LKR {expectedTotal.toLocaleString()}
            </span>
          </div>
          <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-white/5">
            <span className="text-[10px] uppercase font-bold text-slate-500 block">Card / Bank</span>
            <span className="text-sm font-bold text-slate-700 dark:text-slate-400 font-mono">
              LKR {(Number(salesSummary.card_sales || 0) + Number(salesSummary.bank_sales || 0)).toLocaleString()}
            </span>
          </div>
        </div>

        {/* TAB 1: CLOSE SHIFT / Z-REPORT */}
        {activeTab === "close" && (
          <div className="space-y-3">
            <div className="p-4 rounded-2xl bg-slate-50/80 dark:bg-black/30 border border-slate-200 dark:border-white/10 space-y-3">
              <div className="flex items-center justify-between border-b border-slate-200 dark:border-white/5 pb-2">
                <div className="flex items-center gap-2 font-bold text-slate-800 dark:text-slate-200">
                  <Calculator size={15} className="text-indigo-600 dark:text-indigo-400" />
                  <span>Physical Cash Drawer Count</span>
                </div>
                <button
                  type="button"
                  onClick={() => setUseDenominations(!useDenominations)}
                  className="text-[11px] text-indigo-600 dark:text-indigo-400 hover:underline font-semibold"
                >
                  {useDenominations ? "Switch to Direct Total" : "Use Denomination Breakdown"}
                </button>
              </div>

              {useDenominations ? (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                  {DENOMINATIONS.map((d) => (
                    <div key={d.value} className="flex items-center justify-between p-2 rounded-xl bg-white dark:bg-slate-900/60 border border-slate-200 dark:border-white/5">
                      <span className="font-semibold text-slate-700 dark:text-slate-300 text-xs">{d.label}</span>
                      <input
                        type="number"
                        min="0"
                        value={counts[d.value] || ""}
                        onChange={(e) => {
                          const val = Math.max(0, parseInt(e.target.value) || 0);
                          setCounts((prev) => ({ ...prev, [d.value]: val }));
                        }}
                        placeholder="0"
                        className="w-16 bg-slate-50 dark:bg-black/40 border border-slate-300 dark:border-white/10 rounded-lg px-2 py-1 text-right text-xs font-mono text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500"
                      />
                    </div>
                  ))}
                </div>
              ) : (
                <div>
                  <label className="text-xs font-semibold text-slate-700 dark:text-slate-400 block mb-1">Total Counted Cash (LKR)</label>
                  <Input
                    type="number"
                    min="0"
                    value={directCounted}
                    onChange={(e) => setDirectCounted(e.target.value)}
                    placeholder="Enter total counted cash in drawer..."
                    className="text-base font-bold font-mono"
                  />
                </div>
              )}

              {/* Live Variance Calculation Banner */}
              <div className={`p-3 rounded-xl border flex items-center justify-between font-mono text-xs ${
                Math.abs(variance) < 1
                  ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-800 dark:text-emerald-300"
                  : variance > 0
                  ? "bg-amber-500/10 border-amber-500/30 text-amber-800 dark:text-amber-300"
                  : "bg-rose-500/10 border-rose-500/30 text-rose-800 dark:text-rose-300"
              }`}>
                <div>
                  <span className="font-sans font-bold block">Actual Counted Cash:</span>
                  <span className="text-sm font-black">LKR {effectiveCounted.toLocaleString()}</span>
                </div>
                <div className="text-right">
                  <span className="font-sans font-bold block">
                    {Math.abs(variance) < 1 ? "Drawer Status:" : variance > 0 ? "Cash Overage (+):" : "Cash Shortage (-):"}
                  </span>
                  <span className="inline-flex items-center justify-end gap-1.5 text-sm font-black">
                    {Math.abs(variance) < 1 ? <><CheckCircle2 size={15} aria-hidden="true" /> Perfectly Balanced</> : `LKR ${Math.abs(variance).toLocaleString()}`}
                  </span>
                </div>
              </div>
            </div>

            {/* Closing Remarks & WhatsApp Dispatch Toggle */}
            <div className="space-y-2">
              <div>
                <label className="text-xs font-semibold text-slate-700 dark:text-slate-400 block mb-1">Float retained for next shift (LKR)</label>
                <Input type="number" min="0" value={closingFloat} onChange={(e) => setClosingFloat(e.target.value)} placeholder="0" />
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-700 dark:text-slate-400 block mb-1">Closing Remarks / Handover Notes</label>
                <Input
                  type="text"
                  value={closeNotes}
                  onChange={(e) => setCloseNotes(e.target.value)}
                  placeholder={Math.abs(variance) >= 1 ? "Required: explain the cash overage or shortage" : "e.g. Evening shift handoff complete"}
                />
              </div>

              <label className="flex items-center gap-2 p-2.5 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-white/10 cursor-pointer">
                <input
                  type="checkbox"
                  checked={sendWhatsApp}
                  onChange={(e) => setSendWhatsApp(e.target.checked)}
                  className="rounded text-indigo-600 focus:ring-indigo-500 h-4 w-4"
                />
                <div className="flex-1">
                  <span className="font-bold text-slate-800 dark:text-slate-200 text-xs block">
                    Auto-Send Executive Z-Report to Owner via WhatsApp
                  </span>
                  <span className="text-[11px] text-slate-500">
                    Dispatches day-end gross turnover, drawer variance, and tax breakdown.
                  </span>
                </div>
              </label>
            </div>

            {/* Actions */}
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-white/10">
              <Button variant="secondary" onClick={onClose} disabled={loading}>Keep Shift Open</Button>
              <Button
                variant="primary"
                onClick={handleCloseShift}
                disabled={loading || (Math.abs(variance) >= 1 && !closeNotes.trim())}
                className="bg-indigo-600 hover:bg-indigo-700 text-white font-bold"
              >
                {loading ? "Closing Shift..." : "Finalize & Close Shift (Z-Report)"}
              </Button>
            </div>
          </div>
        )}

        {/* TAB 2: MIDDAY CASH MOVEMENT */}
        {activeTab === "movement" && (
          <form onSubmit={handleCashMovement} className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-white/10 space-y-3">
            <div className="flex items-center gap-2 font-bold text-slate-800 dark:text-slate-200 border-b border-slate-200 dark:border-white/5 pb-2">
              <ArrowDownRight size={16} className="text-amber-500" />
              <span>Record Midday Cash Drop or Cash In</span>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setMovementType("drop")}
                className={`p-2.5 rounded-xl border text-center font-bold text-xs transition-all ${
                  movementType === "drop"
                    ? "bg-amber-500/15 border-amber-500 text-amber-700 dark:text-amber-300"
                    : "bg-white dark:bg-slate-800 border-slate-200 dark:border-white/10 text-slate-600 dark:text-slate-400"
                }`}
              >
                Cash Drop (Skim to Safe)
              </button>
              <button
                type="button"
                onClick={() => setMovementType("in")}
                className={`p-2.5 rounded-xl border text-center font-bold text-xs transition-all ${
                  movementType === "in"
                    ? "bg-emerald-500/15 border-emerald-500 text-emerald-700 dark:text-emerald-300"
                    : "bg-white dark:bg-slate-800 border-slate-200 dark:border-white/10 text-slate-600 dark:text-slate-400"
                }`}
              >
                Cash In (Add Float/Change)
              </button>
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-700 dark:text-slate-300 block mb-1">Amount (LKR)</label>
              <Input
                type="number"
                min="1"
                value={movementAmount}
                onChange={(e) => setMovementAmount(e.target.value)}
                placeholder="e.g. 50000"
                required
                className="font-mono text-base font-bold"
              />
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-700 dark:text-slate-300 block mb-1">Reason / Note</label>
              <Input
                type="text"
                value={movementReason}
                onChange={(e) => setMovementReason(e.target.value)}
                placeholder={movementType === "drop" ? "e.g. Safe deposit bag #042" : "e.g. Added LKR 100/500 coins and change"}
                required
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button variant="secondary" type="button" onClick={() => setActiveTab("close")}>Back</Button>
              <Button variant="primary" type="submit" disabled={loading} className="bg-amber-600 hover:bg-amber-700 text-white font-bold">
                {loading ? "Recording..." : "Record Cash Movement"}
              </Button>
            </div>
          </form>
        )}

        {/* TAB 3: INTERIM X-REPORT */}
        {activeTab === "x_report" && (
          <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-white/10 space-y-3">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-white/5 pb-2">
              <div className="flex items-center gap-2 font-bold text-slate-800 dark:text-slate-200">
                <FileText size={16} className="text-sky-500" />
                <span>Interim X-Reading Snapshot</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={fetchXReport}
                  className="p-1 text-slate-500 dark:text-slate-400 hover:text-slate-600 dark:hover:text-white"
                  title="Refresh X-Reading"
                >
                  <RefreshCw size={14} className={xReportLoading ? "animate-spin" : ""} />
                </button>
                <Button variant="secondary" onClick={handlePrintXReport} className="flex items-center gap-1 text-xs py-1 px-2.5">
                  <Printer size={13} />
                  <span>Print X-Report</span>
                </Button>
              </div>
            </div>

            {xReportLoading ? (
              <div className="py-8 text-center text-slate-500">Calculating interim metrics...</div>
            ) : xReportData ? (
              <div className="space-y-2.5 font-mono text-xs">
                <div className="p-2.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-white/5 space-y-1">
                  <div className="flex justify-between">
                    <span className="text-slate-500">Gross Sales Turnover:</span>
                    <span className="font-bold">LKR {Number(xReportData.sales_summary?.gross_sales || 0).toLocaleString()}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">Net Sales Turnover:</span>
                    <span className="font-bold text-emerald-600 dark:text-emerald-400">LKR {Number(xReportData.sales_summary?.net_sales || 0).toLocaleString()}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">Discounts &amp; Tax:</span>
                    <span>-LKR {Number(xReportData.sales_summary?.discounts_total || 0).toLocaleString()} / +LKR {Number(xReportData.sales_summary?.tax_total || 0).toLocaleString()}</span>
                  </div>
                </div>

                <div className="p-2.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-white/5 space-y-1">
                  <div className="flex justify-between">
                    <span className="text-slate-500">Opening Float:</span>
                    <span>LKR {Number(xReportData.opening_float || 0).toLocaleString()}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">Cash Sales:</span>
                    <span>+LKR {Number(xReportData.sales_summary?.cash_sales || 0).toLocaleString()}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">Midday Drops / Ins:</span>
                    <span>-LKR {Number(xReportData.cash_drops_total || 0).toLocaleString()} / +LKR {Number(xReportData.cash_ins_total || 0).toLocaleString()}</span>
                  </div>
                  <div className="flex justify-between border-t border-slate-200 dark:border-white/10 pt-1 font-bold">
                    <span className="text-sky-600 dark:text-sky-400">Expected Drawer Cash:</span>
                    <span className="text-sky-600 dark:text-sky-400">LKR {Number(xReportData.expected_drawer_cash || 0).toLocaleString()}</span>
                  </div>
                </div>
              </div>
            ) : null}
          </div>
        )}
      </div>
    </AppModal>
  );
}
