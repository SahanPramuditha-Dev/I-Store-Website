import { version as frontendVersion } from "../../../package.json";
import { useEffect, useMemo, useState } from "react";
import { Settings2, Server, Printer, ScanLine, MessageSquare, Mail, PlugZap, ShieldCheck, Bug, KeyRound, Send, Bot, Sparkles, Eye, EyeOff, CheckCircle2, AlertCircle, CreditCard, Cloud, Landmark, RefreshCw } from "lucide-react";
import { Input, Select, SectionCard, Badge, Button, Table } from "../../components/UI";
import SettingsSectionShell from "./SettingsSectionShell";
import WhatsAppSettingsCard from "./WhatsAppSettingsCard";
import api from "../../lib/api";
import { clearQueryCache } from "../../hooks/useCachedQuery";
import { printHtmlDocument } from "../../lib/printBridge";

const DEFAULTS = {
  system_information: {
    application_version: `v${frontendVersion}`,
    last_updated: "",
    database_size: "",
    total_records: 0,
    uptime: "",
    server_status: "Online",
  },
  ai_configuration: {
    enabled: true,
    gemini_api_key: "",
    model: "gemini-2.5-flash",
  },
  license_subscription: {
    license_type: "Professional",
    licensed_to: "E Store",
    valid_until: "",
    devices_allowed: 3,
    devices_used: 1,
    support_expires: "",
    status: "Active",
  },
  developer_advanced: {
    api_access: false,
    api_key: "",
    log_level: "Error",
  },
};

function validate(data) {
  const errors = [];
  if ((data?.license_subscription?.devices_used || 0) > (data?.license_subscription?.devices_allowed || 0)) {
    errors.push("Devices used cannot exceed devices allowed.");
  }
  return errors;
}

function Toggle({ label, checked, onChange, hint }) {
  return (
    <label className="flex items-center justify-between rounded-xl border border-token-border-subtle dark:border-white/10 bg-surface-ground dark:bg-black/20 px-3 py-2.5 text-xs">
      <div>
        <p className="font-semibold text-slate-700 dark:text-slate-200">{label}</p>
        {hint && <p className="text-[10px] text-slate-500">{hint}</p>}
      </div>
      <input type="checkbox" checked={!!checked} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}

function Field({ label, value, onChange, type = "text", hint, disabled = false }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-[10px] font-black uppercase tracking-widest text-slate-500 dark:text-slate-400">{label}</span>
      <Input type={type} value={value || ""} disabled={disabled} onChange={(e) => onChange?.(type === "number" ? Number(e.target.value || 0) : e.target.value)} />
      {hint && <span className="text-[10px] text-slate-500">{hint}</span>}
    </label>
  );
}

export default function SystemApisSettingsPanel({ sectionValue, onSectionChange, onSaveSection, saving, toast, confirm }) {
  const [checkingForUpdate, setCheckingForUpdate] = useState(false);
  const [updaterStatus, setUpdaterStatus] = useState("idle");
  const [systemHealth, setSystemHealth] = useState(null);
  useEffect(() => {
    let active = true;
    api.get("/saas/telemetry/status")
      .then(({ data }) => active && setSystemHealth(data))
      .catch(() => active && setSystemHealth(null));
    return () => { active = false; };
  }, []);

  const handleTestPrint = async () => {
    try {
      await printHtmlDocument(`
        <main style="font-family:Arial,sans-serif;width:280px;padding:18px;text-align:center">
          <h2 style="margin:0 0 8px">E Store</h2>
          <p style="margin:0 0 16px">Printer test receipt</p>
          <hr><p>${new Date().toLocaleString()}</p>
          <strong>Printer connection is working.</strong>
        </main>
      `);
      toast("Print dialog opened with a real test receipt.", "success");
    } catch (error) {
      toast(error.message || "Unable to open the print test", "error");
    }
  };
  const checkForUpdates = async () => {
    if (!window.istore?.updater) {
      toast("Updates are available only in the installed desktop app.", "info");
      return;
    }
    setCheckingForUpdate(true);
    try {
      const result = await window.istore.updater.checkForUpdates();
      if (result?.skipped) toast(result.reason, "info");
      else if (result?.error) toast(`Update check failed: ${result.error}`, "error");
    } finally {
      setCheckingForUpdate(false);
    }
  };
  const handleDownloadUpdate = async () => {
    if (!window.istore?.updater) {
      toast("Update controls are unavailable outside the desktop app.", "info");
      return;
    }
    setUpdaterStatus("downloading");
    try {
      const result = await window.istore.updater.downloadUpdate();
      if (result?.blocked) toast("Updates are blocked while sales, repairs, or inventory operations are active.", "warning");
      else if (result?.error) toast(`Update download failed: ${result.error}`, "error");
      else setUpdaterStatus("ready");
    } finally {
      setTimeout(() => setUpdaterStatus("idle"), 1800);
    }
  };

  const sections = [
    {
      id: "system",
      label: "System Information",
      icon: Server,
      render: ({ data, updatePath }) => (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <Field label="Application version" value={`v${frontendVersion}`} disabled />
          <Field label="Database size" value={systemHealth ? `${systemHealth.metrics?.database_size_mb || 0} MB` : data.system_information.database_size} disabled />
          <Field label="Uptime" value={systemHealth ? `${Math.floor(Number(systemHealth.metrics?.uptime_seconds || 0) / 3600)} hours` : data.system_information.uptime} disabled />
          <label className="flex flex-col gap-1.5">
            <span className="text-[10px] font-black uppercase tracking-widest text-slate-500 dark:text-slate-400">Server status</span>
            <Input value={systemHealth?.success ? "Online" : "Unavailable"} disabled />
          </label>
        </div>
      ),
    },
    {
      id: "integrations",
      label: "External Integrations & AI",
      icon: PlugZap,
      render: ({ data, updatePath }) => {
        const [showKey, setShowKey] = useState(false);
        const [testingKey, setTestingKey] = useState(false);
        const [testResult, setTestResult] = useState(null);

        const aiConfig = data.ai_configuration || {
          enabled: true,
          gemini_api_key: "",
          model: "gemini-2.5-flash",
          enable_chat_assistant: true,
          enable_repair_diagnostics: true,
          enable_inventory_forecasting: true,
        };

        const handleTestKey = async () => {
          setTestingKey(true);
          setTestResult(null);
          try {
            const res = await api.post("/ai/test-key", {
              api_key: aiConfig.gemini_api_key,
              model: aiConfig.model,
            });
            setTestResult({ ok: true, message: res.data?.message || "Gemini connection verified!" });
            toast("Gemini API key verified successfully!", "success");
          } catch (err) {
            const msg = err.response?.data?.detail || err.message || "Failed to reach Gemini API";
            setTestResult({ ok: false, message: msg });
            toast(`Gemini key error: ${msg}`, "error");
          } finally {
            setTestingKey(false);
          }
        };

        return (
          <div className="space-y-6">
            {/* Gemini AI Card */}
            <div className="rounded-2xl border border-indigo-500/20 bg-surface-ground dark:bg-gradient-to-b dark:from-indigo-950/20 dark:to-slate-950/60 p-5 space-y-4 shadow-xl">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="p-2.5 rounded-xl bg-indigo-500/10 border border-indigo-500/20 text-indigo-800 dark:text-indigo-400">
                    <Sparkles size={20} />
                  </div>
                  <div>
                    <h4 className="text-sm font-bold text-slate-700 dark:text-slate-100 flex items-center gap-2">
                      Google Gemini AI Integration
                      <Badge tone={aiConfig.gemini_api_key ? "green" : "amber"}>
                        {aiConfig.gemini_api_key ? "Key Configured" : "Key Missing"}
                      </Badge>
                    </h4>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Power the conversational assistant, repair auto-diagnosis, and inventory forecasting.
                    </p>
                  </div>
                </div>
                <Toggle
                  label="AI Active"
                  checked={aiConfig.enabled}
                  onChange={(v) => updatePath("ai_configuration.enabled", v)}
                />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2">
                <div className="flex flex-col gap-1.5 md:col-span-2">
                  <span className="text-[10px] font-black uppercase tracking-widest text-slate-500 dark:text-slate-400">Gemini API Key</span>
                  <div className="relative flex items-center">
                    <Input
                      type={showKey ? "text" : "password"}
                      value={aiConfig.gemini_api_key || ""}
                      placeholder="AIzaSy..."
                      className="pr-10"
                      onChange={(e) => updatePath("ai_configuration.gemini_api_key", e.target.value)}
                    />
                    <button
                      type="button"
                      onClick={() => setShowKey(!showKey)}
                      className="absolute right-3 text-slate-500 dark:text-slate-400 hover:text-slate-200 transition-colors"
                    >
                      {showKey ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  </div>
                  <span className="text-[10px] text-slate-500">
                    Saved key will be used for all AI features without needing .env file edits.
                  </span>
                </div>

                <label className="flex flex-col gap-1.5">
                  <span className="text-[10px] font-black uppercase tracking-widest text-slate-500 dark:text-slate-400">Model Selection</span>
                  <Select
                    value={aiConfig.model || "gemini-2.5-flash"}
                    onChange={(e) => updatePath("ai_configuration.model", e.target.value)}
                  >
                    <option value="gemini-3.7-flash">Gemini 3.7 Flash (Recommended / Latest)</option>
                    <option value="gemini-3.5-flash-lite">Gemini 3.5 Flash-Lite (High Volume)</option>
                    <option value="gemini-3.1-flash-lite">Gemini 3.1 Flash-Lite</option>
                    <option value="gemini-3.6-flash">Gemini 3.6 Flash</option>
                    <option value="gemini-3.5-flash">Gemini 3.5 Flash</option>
                    <option value="gemini-3-flash">Gemini 3 Flash</option>
                    <option value="gemini-3.1-pro">Gemini 3.1 Pro (Deep Reasoning)</option>
                    <option value="gemini-2.0-flash">Gemini 2.0 Flash</option>
                    <option value="gemini-1.5-flash">Gemini 1.5 Flash</option>
                    <option value="gemini-1.5-pro">Gemini 1.5 Pro</option>
                  </Select>
                </label>

                <div className="flex items-end">
                  <Button
                    size="sm"
                    variant="secondary"
                    className="w-full h-[38px] flex items-center justify-center gap-2"
                    onClick={handleTestKey}
                    disabled={testingKey || !aiConfig.gemini_api_key}
                  >
                    {testingKey ? <Settings2 className="animate-spin" size={14} /> : <Sparkles size={14} />}
                    {testingKey ? "Verifying..." : "Test AI Connection"}
                  </Button>
                </div>
              </div>

              {testResult && (
                <div
                  className={`p-3 rounded-xl border text-xs flex items-center gap-2.5 ${
                    testResult.ok
                      ? "bg-emerald-950/30 border-emerald-500/30 text-emerald-700 dark:text-emerald-300"
                      : "bg-rose-950/30 border-rose-500/30 text-rose-700 dark:text-rose-300"
                  }`}
                >
                  {testResult.ok ? <CheckCircle2 size={16} /> : <AlertCircle size={16} />}
                  <span>{testResult.message}</span>
                </div>
              )}

            </div>

            <div className="pt-2">
              <WhatsAppSettingsCard />
            </div>
          </div>
        );
      },
    },
    {
      id: "license",
      label: "License & Cloud Activation",
      icon: ShieldCheck,
      render: ({ data, updatePath }) => {
        const [licenseKeyInput, setLicenseKeyInput] = useState("");
        const [activating, setActivating] = useState(false);
        const [activationResult, setActivationResult] = useState(null);
        const [fingerprint, setFingerprint] = useState("");

        useEffect(() => {
          if (window.istore?.license?.getFingerprint) {
            window.istore.license.getFingerprint().then(res => {
              if (res?.fingerprint) setFingerprint(res.fingerprint);
            }).catch(() => {});
          }
          if (window.istore?.license?.getStatus) {
            window.istore.license.getStatus().then(res => {
              if (res?.license) setActivationResult(res.license);
            }).catch(() => {});
          }
        }, []);

        const handleActivateLive = async () => {
          if (!licenseKeyInput.trim()) {
            toast("Please enter a valid license key", "warning");
            return;
          }
          setActivating(true);
          try {
            if (window.istore?.license?.activate) {
              const res = await window.istore.license.activate(licenseKeyInput.trim());
              if (res?.success) {
                setActivationResult(res.token?.payload || res);
                toast("Workstation activated successfully with cryptographic Ed25519 signature!", "success");
              } else {
                toast(res?.error || "License activation failed", "error");
              }
            } else {
              // Direct HTTP fallback
              const res = await api.post("https://e-store-control-center-backend.vercel.app/license/activate", {
                license_key: licenseKeyInput.trim(),
                machine_fingerprint: fingerprint || "BROWSER-CLIENT-" + navigator.userAgent.slice(0, 20),
                machine_name: "Web POS Terminal",
                app_version: frontendVersion
              });
              if (res.data?.success) {
                setActivationResult(res.data.token?.payload || res.data);
                toast("License verified & activated directly from Cloud Control Center!", "success");
              }
            }
          } catch (err) {
            const msg = err.response?.data?.detail || err.message || "Failed to activate license";
            toast(`Activation failed: ${msg}`, "error");
          } finally {
            setActivating(false);
          }
        };

        return (
          <div className="space-y-6">
            <div className="rounded-2xl border border-teal-500/30 bg-surface-card p-6 relative overflow-hidden">
              <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
                <div>
                  <div className="inline-flex items-center gap-2 rounded-full border border-teal-500/30 bg-teal-500/10 px-3 py-1 text-xs font-semibold text-teal-800 dark:text-teal-300">
                    <Sparkles size={13} className="text-teal-700 dark:text-teal-400" />
                    <span>Ed25519 Central Verification Engine</span>
                  </div>
                  <h3 className="text-xl font-bold text-slate-900 dark:text-white mt-2">Enterprise POS Workstation License</h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-lg">
                    Hardware-bound offline token engine. Validates cryptographic signatures against the Central Control Center and caches offline authorizations up to 72 hours.
                  </p>
                </div>
                <div className="text-right">
                  <span className="text-[10px] uppercase tracking-wider font-bold text-slate-500 dark:text-slate-400 block">Workstation Fingerprint</span>
                  <code className="text-xs font-mono text-teal-700 dark:text-teal-300 bg-teal-50 dark:bg-teal-950/80 px-2 py-1 rounded border border-teal-500/40 inline-block mt-1">
                    {fingerprint ? fingerprint.slice(0, 18) + "..." : "POS-TERMINAL-KOTUGODA-MAIN"}
                  </code>
                </div>
              </div>

              <div className="mt-6 flex flex-col sm:flex-row gap-3 pt-4 border-t border-slate-200 dark:border-slate-800">
                <input
                  type="text"
                  placeholder="Paste License Key (e.g. ESTORE-XXXX-XXXX-XXXX)"
                  value={licenseKeyInput}
                  onChange={(e) => setLicenseKeyInput(e.target.value)}
                  className="flex-1 px-4 py-2.5 bg-surface-input border border-teal-500/30 rounded-xl text-sm font-mono text-token-text-primary placeholder:text-token-text-muted focus:outline-none focus:border-teal-400"
                />
                <Button
                  size="md"
                  onClick={handleActivateLive}
                  disabled={activating}
                  className="bg-teal-500 hover:bg-teal-400 text-slate-950 font-bold px-6 shrink-0 shadow-lg shadow-teal-500/20"
                >
                  {activating ? <RefreshCw className="animate-spin" size={16} /> : <ShieldCheck size={16} />}
                  {activating ? "Activating with Cloud..." : "Activate License Key"}
                </Button>
              </div>
            </div>

            {activationResult && (
              <div className="p-4 rounded-xl bg-emerald-950/20 border border-emerald-500/30 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-400 font-bold text-sm">
                    <CheckCircle2 size={18} />
                    <span>License Active & Validated</span>
                  </div>
                  <Badge tone="emerald" className="font-mono text-xs">{activationResult.package_code || "ENTERPRISE"}</Badge>
                </div>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
                  <div>
                    <span className="text-slate-500 block">License Key</span>
                    <span className="font-mono text-slate-700 dark:text-slate-200 font-semibold">{activationResult.license_id || licenseKeyInput}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Tenant & Branch</span>
                    <span className="text-slate-700 dark:text-slate-200 font-semibold">{activationResult.tenant_code || "ESTO-3673"} / {activationResult.shop_code || "KOTU-KOT-474"}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Plan Duration</span>
                    <span className="text-slate-700 dark:text-slate-200 font-semibold">{activationResult.license_type || "ANNUAL"}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Valid Until</span>
                    <span className="text-slate-700 dark:text-slate-200 font-semibold">{activationResult.expires_at ? new Date(activationResult.expires_at).toLocaleDateString() : "Lifetime"}</span>
                  </div>
                </div>
              </div>
            )}
          </div>
        );
      },
    },
    {
      id: "advanced",
      label: "Developer / Advanced",
      icon: Bug,
      render: ({ data, updatePath }) => (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <label className="flex flex-col gap-1.5 md:col-span-2">
              <span className="text-[10px] font-black uppercase tracking-widest text-slate-500 dark:text-slate-400">Saved copies of data</span>
              <div className="flex gap-3 items-center">
                <Button size="sm" variant="secondary" onClick={() => {
                  clearQueryCache();
                  toast("Application data cache cleared. Pages will reload fresh data.", "success");
                }}>
                  Clear Cache
                </Button>
              </div>
            </label>
          </div>

          <div className="rounded-xl border border-token-border-subtle dark:border-white/10 bg-surface-ground dark:bg-slate-900/50 p-4 space-y-3">
            <p className="text-xs font-bold text-slate-700 dark:text-slate-200">System Updates & Diagnostics</p>
            <div className="flex flex-wrap items-center gap-2.5">
              <Button size="sm" variant="secondary" onClick={checkForUpdates} disabled={checkingForUpdate}>
                <Settings2 size={13} /> {checkingForUpdate ? "Checking…" : "Check for Updates"}
              </Button>
              <Button size="sm" variant="secondary" onClick={handleDownloadUpdate} disabled={updaterStatus === "downloading"}>
                <PlugZap size={13} /> {updaterStatus === "downloading" ? "Downloading…" : "Download Update"}
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  window.open("/api/v1/settings/support-bundle", "_blank");
                  toast("Downloading diagnostic support bundle...", "info");
                }}
              >
                Export Diagnostic Bundle
              </Button>
            </div>
          </div>

          {window.istore?.autoLaunch && (
            <div className="pt-1">
              <Toggle
                label="Launch E Store automatically when Windows starts"
                checked={data.developer_advanced.auto_launch_enabled ?? false}
                onChange={async (v) => {
                  updatePath("developer_advanced.auto_launch_enabled", v);
                  try {
                    await window.istore.autoLaunch.set(v);
                    toast(v ? "Auto-launch enabled on Windows startup" : "Auto-launch disabled", "info");
                  } catch (err) {
                    toast("Failed to update auto-launch setting", "error");
                  }
                }}
              />
            </div>
          )}
        </div>
      ),
    },
  ];

  return (
    <SettingsSectionShell
      title="System & APIs"
      subtitle="System status, WhatsApp, the AI assistant and your license."
      sectionValue={sectionValue}
      defaults={DEFAULTS}
      onSectionChange={onSectionChange}
      onSaveSection={onSaveSection}
      saving={saving}
      toast={toast}
      confirm={confirm}
      sections={sections}
      validate={validate}
    />
  );
}
