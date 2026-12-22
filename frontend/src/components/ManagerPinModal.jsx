import React, { useState } from "react";
import { ShieldAlert, KeyRound } from "lucide-react";
import api from "../lib/api";
import AppModal from "./layout/AppModal";
import { Button } from "./UI";

export function ManagerPinModal({ isOpen, actionLabel, onApproved, onClose }) {
  const [pin, setPin] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!pin || pin.length < 4) {
      setError("Please enter a valid 4-digit manager PIN.");
      return;
    }

    setLoading(true);
    setError("");

    try {
      const res = await api.post("/access/verify-manager-pin", {
        pin: pin.trim(),
        action: actionLabel || "pos_override",
      });

      if (res.data?.verified) {
        onApproved(res.data);
        setPin("");
        onClose();
      } else {
        setError("Manager PIN verification failed.");
      }
    } catch (err) {
      setError(err.response?.data?.detail || "Invalid manager PIN.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <AppModal
      open={Boolean(isOpen)}
      onClose={onClose}
      panelClassName="max-w-sm"
      title={
        <div className="flex items-center gap-3">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-amber-500/25 bg-amber-500/10 text-amber-500" aria-hidden="true">
            <ShieldAlert size={18} />
          </span>
          <div className="min-w-0">
            <h3 className="text-sm font-semibold tracking-tight text-slate-900 dark:text-white">Manager Authorization</h3>
            <p className="truncate text-xs font-normal text-slate-500 dark:text-slate-400">
              {actionLabel || "Sensitive POS Operation"}
            </p>
          </div>
        </div>
      }
    >
      <form onSubmit={handleSubmit} className="space-y-4 p-5">
        <div>
          <label htmlFor="manager-pin-input" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-2">
            Enter Manager Security PIN
          </label>
          <div className="relative">
            <KeyRound size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-500 dark:text-slate-400" aria-hidden="true" />
            <input
              id="manager-pin-input"
              type="password"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={8}
              value={pin}
              onChange={(e) => {
                setPin(e.target.value.replace(/[^0-9]/g, ""));
                setError("");
              }}
              placeholder="••••"
              data-modal-initial-focus
              className="field pl-10 pr-4 text-center text-lg font-mono tracking-[0.35em]"
            />
          </div>
          {error && <p className="mt-2 text-xs font-medium text-rose-500" role="alert">{error}</p>}
        </div>

        <div className="flex gap-2 pt-1">
          <Button type="button" variant="secondary" onClick={onClose} className="flex-1">
            Cancel
          </Button>
          <Button type="submit" variant="warning" disabled={loading || pin.length < 4} className="flex-1">
            {loading ? "Verifying…" : "Authorize"}
          </Button>
        </div>
      </form>
    </AppModal>
  );
}
