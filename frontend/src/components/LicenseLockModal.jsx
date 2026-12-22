import React, { useState, useEffect, useCallback } from 'react';
import { KeyRound, ShieldCheck, WifiOff, CheckCircle2, RefreshCw, Laptop, X, Clipboard, Check } from 'lucide-react';
import api from '../lib/api';
import { formatDateTime } from '../lib/dateParser';

const OFFLINE_BANNER_DISMISSED_KEY = 'istore_offline_license_banner_dismissed';

/** Strips spaces, uppercases, and auto-inserts hyphens as the user types. */
function normalizeKey(raw) {
  // Remove everything that isn't alphanumeric or hyphen/underscore
  const clean = raw.replace(/[^A-Z0-9_-]/gi, '').toUpperCase();
  return clean;
}

/**
 * Accepts keys of the form:
 *   ESTORE-XXXX-XXXX-XXXX
 *   ISTORE-XXXX-XXXX-XXXX
 *   ISTORE-FOREVER-XXXX-XXXX-XXXX
 *   ISTORE-BUSINESS-XXXX-XXXX-XXXX
 *   ISTORE-BUSINESS_AI-XXXX-XXXX-XXXX
 * i.e. optional package segment (letters, digits, underscore) then 3 x 4-char hex segments.
 */
const KEY_RE = /^(?:ESTORE|ISTORE)(?:-[A-Z][A-Z0-9_]*)?(?:-[A-Z0-9]{4}){3}$/;
const hasKeyFormat = (value) => KEY_RE.test(value.trim().toUpperCase());

/**
 * Returns the 12 character "data" portion of the key (last 3 four-char segments
 * joined without dashes) so the preview squares only show the numeric/hex part.
 */
function keyCharacters(value) {
  const upper = value.trim().toUpperCase();
  const parts = upper.split('-');
  // Last 3 parts are always the 4-char data segments
  const dataParts = parts.slice(-3);
  const chars = dataParts.join('');
  // Pad / trim to exactly 12 for the preview grid
  return chars.substring(0, 12).padEnd(12, '');
}

function wasOfflineBannerDismissed() {
  try {
    return window.sessionStorage.getItem(OFFLINE_BANNER_DISMISSED_KEY) === 'true';
  } catch {
    return false;
  }
}

export default function LicenseLockModal() {
  const [licenseState, setLicenseState] = useState({
    status: 'CHECKING',
    message: '',
    hardware_uuid: 'WEB-POS-TERMINAL-' + (typeof window !== 'undefined' ? (window.navigator?.hardwareConcurrency || 4) : 4) + 'CPU',
    is_offline_fallback: false,
    offline_grace_remaining_hours: null,
  });
  const [licenseKeyInput, setLicenseKeyInput] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isRestarting, setIsRestarting] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const [offlineBannerDismissed, setOfflineBannerDismissed] = useState(wasOfflineBannerDismissed);

  const dismissOfflineBanner = () => {
    setOfflineBannerDismissed(true);
    try {
      window.sessionStorage.setItem(OFFLINE_BANNER_DISMISSED_KEY, 'true');
    } catch {
      // The in-memory dismissal still works when session storage is unavailable.
    }
  };

  const checkLicense = useCallback(async () => {
    // 1. Electron Desktop IPC check
    if (window.istore?.license?.getStatus) {
      try {
        const res = await window.istore.license.getStatus();
        if (res && res.status) {
          if (res.payload) {
            localStorage.setItem('istore_license_token', JSON.stringify({ payload: res.payload }));
            window.dispatchEvent(new CustomEvent('istore_license_updated', { detail: res.payload }));
          }
          setLicenseState(res);
          return;
        }
      } catch (err) {
        console.error('Electron license check error:', err);
      }
    }

    // 2. Query Local ERP Backend License Status API
    try {
      const res = await api.get('/saas/license/status');
      const data = res.data;
      if (data && data.active === true) {
        setLicenseState({
          status: 'ACTIVATED',
          is_offline_fallback: Boolean(data.in_grace_period),
          offline_grace_remaining_hours: data.grace_remaining_hours || null,
          message: data.message || 'License active and verified',
          hardware_uuid: data.payload?.machine_fingerprint || 'WEB-POS-TERMINAL',
          payload: data.payload
        });
        if (data.payload) {
          localStorage.setItem('istore_license_token', JSON.stringify({ payload: data.payload }));
          window.dispatchEvent(new CustomEvent('istore_license_updated', { detail: data.payload }));
        }
        return;
      } else if (data && data.active === false) {
        setLicenseState({
          status: 'UNLICENSED',
          message: data.message || 'POS terminal requires activation with an E Store license key.',
          hardware_uuid: 'WEB-POS-TERMINAL-' + (window.navigator?.hardwareConcurrency || 4) + 'CPU'
        });
        return;
      }
    } catch (apiErr) {
      // If 402 payment required or network error
      if (apiErr.response?.status === 402) {
        setLicenseState({
          status: 'UNLICENSED',
          message: apiErr.response?.data?.message || 'POS terminal requires activation with an E Store license key.',
          hardware_uuid: 'WEB-POS-TERMINAL-' + (window.navigator?.hardwareConcurrency || 4) + 'CPU'
        });
        return;
      }
    }

    // 3. Browser fallback: Check local storage for active signed token
    try {
      const storedToken = localStorage.getItem('istore_license_token');
      if (storedToken) {
        const parsed = JSON.parse(storedToken);
        setLicenseState({
          status: 'ACTIVATED',
          is_offline_fallback: false,
          message: 'Active Browser Terminal License',
          hardware_uuid: parsed.payload?.machine_fingerprint || 'WEB-POS-TERMINAL'
        });
      } else {
        setLicenseState({
          status: 'UNLICENSED',
          message: 'POS terminal requires activation with an E Store license key.',
          hardware_uuid: 'WEB-POS-TERMINAL-' + (window.navigator?.hardwareConcurrency || 4) + 'CPU'
        });
      }
    } catch (_e) {
      setLicenseState({ status: 'UNLICENSED', message: 'License key required.' });
    }
  }, []);

  useEffect(() => {
    checkLicense();
    const interval = setInterval(checkLicense, 60000);

    const handleLockEvent = (e) => {
      setLicenseState({
        status: 'UNLICENSED',
        message: e.detail?.message || 'POS terminal requires activation with an E Store license key.',
        hardware_uuid: 'WEB-POS-TERMINAL-' + (window.navigator?.hardwareConcurrency || 4) + 'CPU'
      });
    };
    window.addEventListener('istore_license_locked', handleLockEvent);

    return () => {
      clearInterval(interval);
      window.removeEventListener('istore_license_locked', handleLockEvent);
    };
  }, [checkLicense]);

  const pasteLicenseKey = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        setLicenseKeyInput(normalizeKey(text));
        setFeedback(null);
      }
    } catch {
      setFeedback({ type: 'error', message: 'Clipboard access unavailable. Paste manually with Ctrl+V.' });
    }
  };

  const handleActivate = async (e) => {
    e.preventDefault();
    const key = licenseKeyInput.trim().toUpperCase();
    if (!key) return;
    setIsSubmitting(true);
    setFeedback(null);

    try {
      // 1. Electron Desktop Activation
      if (window.istore?.license?.activate) {
        const res = await window.istore.license.activate(key);
        if (res.success) {
          setLicenseKeyInput('');
          if (res.restarting) setIsRestarting(true);
          setFeedback({
            type: 'success',
            message: res.restarting
              ? 'Terminal activated. Restarting E Store with the licensed tenant database…'
              : res.message || 'Terminal activated successfully!'
          });
          if (!res.restarting) setTimeout(() => checkLicense(), 800);
          return;
        } else {
          const detail = res.error || 'Activation failed';
          setFeedback({
            type: 'error',
            message: /machine limit|machine is not authorized|different device/i.test(detail)
              ? `${detail} Open Control Center → Licenses → Reset Machine for this license, then activate again.`
              : detail,
          });
          return;
        }
      }

      // 2. Local Backend Activation Endpoint
      const res = await api.post('/saas/license/activate-key', {
        license_key: key,
        machine_fingerprint: licenseState.hardware_uuid || 'WEB-POS-TERMINAL'
      });

      const data = res.data;
      if (data && data.success) {
        if (data.token) {
          localStorage.setItem('istore_license_token', JSON.stringify(data.token));
        }
        localStorage.setItem('istore_active_tenant', data.tenant_name || data.tenant_code || '');
        localStorage.setItem('istore_active_branch', data.shop_name || data.shop_code || '');
        localStorage.setItem('istore_active_industry', data.industry_code || 'MOBILE_RETAIL');
        localStorage.setItem('istore_active_package', data.package_code || 'ENTERPRISE');

        window.dispatchEvent(new CustomEvent('istore_license_updated', { detail: data }));

        setFeedback({ type: 'success', message: data.message || 'Terminal activated successfully!' });
        setTimeout(() => {
          checkLicense();
          window.location.reload();
        }, 600);
      } else {
        setFeedback({ type: 'error', message: data.detail || data.message || 'Activation failed' });
      }
    } catch (err) {
      const errMsg = err.response?.data?.detail || err.response?.data?.message || err.userMessage || err.message || 'Error communicating with license activation server';
      setFeedback({ type: 'error', message: errMsg });
    } finally {
      setIsSubmitting(false);
    }
  };

  // If activated without warning, don't show overlay
  if (licenseState.status === 'ACTIVATED' && !licenseState.is_offline_fallback && !licenseState.temporary_until) {
    return null;
  }

  // License verification is asynchronous on desktop startup. Never present the
  // activation form until the installed cache and backend have both had a chance
  // to report a definitive state.
  if (licenseState.status === 'CHECKING') {
    return (
      <div
        className="fixed inset-0 z-[9999] flex items-center justify-center bg-slate-950"
        role="status"
        aria-live="polite"
        aria-label="Verifying terminal licence"
      >
        <div className="flex flex-col items-center gap-3 text-center text-slate-300">
          <div className="grid h-12 w-12 place-items-center rounded-2xl border border-indigo-400/25 bg-indigo-500/10">
            <RefreshCw className="h-5 w-5 animate-spin text-indigo-300" />
          </div>
          <div>
            <p className="text-sm font-semibold text-slate-100">Starting E Store</p>
            <p className="mt-1 text-xs text-slate-500">Verifying this terminal licence…</p>
          </div>
        </div>
      </div>
    );
  }

  if (isRestarting) {
    return (
      <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-slate-950 p-4" role="status" aria-live="polite">
        <div className="w-full max-w-md rounded-2xl border border-emerald-500/25 bg-slate-900 p-8 text-center text-white shadow-2xl">
          <CheckCircle2 className="mx-auto mb-4 h-12 w-12 text-emerald-400" aria-hidden="true" />
          <h2 className="text-xl font-bold">Terminal activated</h2>
          <p className="mt-2 text-sm text-slate-300">Opening your licensed store and checking its saved accounts…</p>
          <RefreshCw className="mx-auto mt-6 h-5 w-5 animate-spin text-emerald-400" aria-hidden="true" />
        </div>
      </div>
    );
  }

  // Warning Banner for Offline Grace Period
  if (licenseState.status === 'ACTIVATED') {
    if (offlineBannerDismissed) return null;
    return (
      <div className="fixed top-0 left-0 right-0 z-50 bg-amber-500 text-slate-950 px-4 py-2 text-xs font-semibold flex items-center gap-3 shadow-lg" role="status">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {licenseState.temporary_until ? <KeyRound className="w-4 h-4 shrink-0" /> : <WifiOff className="w-4 h-4 shrink-0" />}
          <span className="truncate">{licenseState.temporary_until
            ? `Unlocked with the master key until ${formatDateTime(licenseState.temporary_until)}. This terminal still needs its license.`
            : `Offline License Mode: ${licenseState.offline_grace_remaining_hours}h remaining before online check required.`}</span>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button onClick={checkLicense} className="underline hover:text-white flex items-center gap-1">
            <RefreshCw className="w-3 h-3" /> Retry Connection
          </button>
          <button
            type="button"
            onClick={dismissOfflineBanner}
            className="grid h-7 w-7 place-items-center rounded-md border border-slate-950/20 bg-slate-950/5 transition hover:bg-slate-950/15 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-slate-950"
            aria-label="Dismiss offline license notification"
            title="Dismiss"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>
    );
  }

  // Derived display values
  const validFormat = hasKeyFormat(licenseKeyInput);
  const previewChars = keyCharacters(licenseKeyInput);
  const licenseMessage = (licenseState.message || 'Please enter your E Store license activation key to use this POS terminal.')
    .replace(/\bI[\s-]?Store\b/g, 'E Store');

  // Full Screen Lock Overlay if UNLICENSED, SUSPENDED, REVOKED, or EXPIRED
  return (
    <div className="fixed inset-0 z-[9999] bg-slate-950/95 backdrop-blur-md flex items-center justify-center p-4">
      <div className="max-w-md w-full bg-slate-900 border border-slate-800 rounded-2xl shadow-2xl p-6 text-white text-center">
        <div className="w-16 h-16 rounded-2xl bg-blue-500/10 border border-blue-500/20 text-blue-400 flex items-center justify-center mx-auto mb-4">
          <ShieldCheck className="w-8 h-8" />
        </div>

        <h2 className="text-xl font-bold text-slate-100 mb-1">
          {licenseState.status === 'UNLICENSED' ? 'Terminal Activation Required' : 'POS Terminal Locked'}
        </h2>

        <p className="text-sm text-slate-400 mb-6">
          {licenseMessage}
        </p>

        {feedback && (
          <div className={`p-3 rounded-lg text-xs mb-4 text-left ${feedback.type === 'success' ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20' : 'bg-rose-500/10 text-rose-400 border border-rose-500/20'}`}>
            {feedback.message}
          </div>
        )}

        <form onSubmit={handleActivate} className="space-y-4">
          <div className="text-left">
            <label className="block text-xs font-medium text-slate-400 mb-1">License Key</label>
            <div className="relative">
              <input
                type="text"
                placeholder="ESTORE-XXXX-XXXX-XXXX"
                value={licenseKeyInput}
                onChange={(e) => setLicenseKeyInput(normalizeKey(e.target.value))}
                className={`w-full bg-slate-800/80 border rounded-xl px-4 py-2.5 pl-10 pr-24 text-sm font-mono text-white placeholder-slate-500 focus:outline-none focus:ring-1 ${
                  validFormat
                    ? 'border-emerald-500 focus:border-emerald-400 focus:ring-emerald-500'
                    : 'border-slate-700 focus:border-blue-500 focus:ring-blue-500'
                }`}
                required
                autoComplete="off"
                spellCheck="false"
                aria-invalid={licenseKeyInput.trim().length > 0 && !validFormat}
              />
              <KeyRound className="w-4 h-4 text-slate-500 absolute left-3.5 top-3" />
              {validFormat && (
                <Check
                  className={`h-4 w-4 text-emerald-400 absolute top-3 ${isSubmitting ? 'right-3' : 'right-[5.5rem]'}`}
                  aria-label="Valid license key format"
                />
              )}
              {!isSubmitting && (
                <button
                  type="button"
                  onClick={pasteLicenseKey}
                  className="absolute right-2 top-1.5 inline-flex items-center gap-1 rounded-lg bg-slate-700/80 hover:bg-slate-600 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-400"
                  title="Paste license key from clipboard"
                >
                  <Clipboard className="w-3.5 h-3.5" aria-hidden="true" />
                  Paste
                </button>
              )}
            </div>

            <div className="mt-2 flex items-center justify-center gap-1.5" aria-label="Key character preview">
              {Array.from({ length: 3 }).map((_, groupIndex) => (
                <React.Fragment key={groupIndex}>
                  {groupIndex > 0 && <span className="text-xs text-slate-600" aria-hidden="true">–</span>}
                  <div className="flex gap-1">
                    {Array.from({ length: 4 }).map((__, charIndex) => {
                      const ch = previewChars[groupIndex * 4 + charIndex] || '';
                      const filled = ch !== '';
                      return (
                        <div
                          key={charIndex}
                          className={`w-7 h-7 rounded-md border text-xs font-mono font-semibold flex items-center justify-center transition-colors ${
                            validFormat && filled
                              ? 'border-emerald-500/60 bg-emerald-500/10 text-emerald-300'
                              : filled
                              ? 'border-slate-600 bg-slate-800 text-slate-300'
                              : 'border-slate-700/50 bg-slate-800/40 text-slate-600'
                          }`}
                        >
                          {ch || '·'}
                        </div>
                      );
                    })}
                  </div>
                </React.Fragment>
              ))}
            </div>
            <p className="mt-1.5 text-[11px] text-slate-500 text-center">
              Paste your key; spaces and letter case are normalized.
            </p>
          </div>

          <button
            type="submit"
            disabled={isSubmitting}
            className="w-full bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 active:from-blue-700 active:to-indigo-700 text-white font-medium py-2.5 rounded-xl shadow-lg shadow-indigo-950/30 transition duration-150 flex items-center justify-center gap-2 text-sm disabled:opacity-50"
          >
            {isSubmitting ? <RefreshCw className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
            {isSubmitting ? 'Activating Terminal...' : 'Activate License'}
          </button>
        </form>

        {licenseState.hardware_uuid && (
          <div className="mt-6 pt-4 border-t border-slate-800/60 text-[11px] text-slate-500 flex items-center justify-center gap-1.5 font-mono">
            <Laptop className="w-3.5 h-3.5" />
            <span>Machine ID: {licenseState.hardware_uuid.substring(0, 16)}...</span>
          </div>
        )}
      </div>
    </div>
  );
}
