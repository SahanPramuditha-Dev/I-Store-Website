import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { Save, Undo2, AlertTriangle } from "lucide-react";
import { Button, KpiCard, SectionCard } from "../../components/UI";
import { clone, deepMergeDefaults, hash } from "./utils";

// What the Settings page knows about this section: whether it has unsaved edits, and how to undo them.
// The page keeps edits while you look at another section; this panel alone would forget them.
export const SettingsPageState = createContext(null);

/** The one save bar of a settings page. It shows only while there is something to save. */
export function SettingsSaveBar({ onSave, saving }) {
  const page = useContext(SettingsPageState);
  if (!page?.dirty) return null;
  return (
    <div className="sticky bottom-0 z-20 mt-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-3 shadow-lg dark:border-indigo-400/30 dark:bg-slate-950/95">
        <span className="text-sm font-medium text-token-text-primary">You have unsaved changes.</span>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={page.discard} disabled={saving}><Undo2 size={13} /> Discard</Button>
          <Button onClick={onSave} disabled={saving}><Save size={13} /> {saving ? "Saving…" : "Save changes"}</Button>
        </div>
      </div>
    </div>
  );
}

export default function SettingsSectionShell({
  title,
  subtitle,
  sectionValue,
  defaults,
  onSectionChange,
  onSaveSection,
  saving,
  toast,
  confirm,
  sections = [],
  kpis = [],
  validate,
  beforeSave,
  sidePreview,
  children,
}) {
  const data = useMemo(() => deepMergeDefaults(defaults || {}, sectionValue || {}), [defaults, sectionValue]);
  const [activeSection, setActiveSection] = useState(sections[0]?.id || "main");
  const baselineRef = useRef(clone(data));

  const page = useContext(SettingsPageState);
  const dirty = page ? page.dirty : hash(data) !== hash(baselineRef.current);
  const errors = useMemo(() => (validate ? validate(data) || [] : []), [data, validate]);
  const hasErrors = errors.length > 0;

  useEffect(() => {
    if (!dirty) baselineRef.current = clone(data);
  }, [data, dirty]);

  const apply = (next) => onSectionChange(next);

  const updatePath = (path, value) => {
    const next = clone(data);
    const keys = String(path || "").split(".").filter(Boolean);
    let ptr = next;
    for (let i = 0; i < keys.length - 1; i += 1) {
      const key = keys[i];
      if (!ptr[key] || typeof ptr[key] !== "object") ptr[key] = {};
      ptr = ptr[key];
    }
    ptr[keys[keys.length - 1]] = value;
    apply(next);
  };

  const updateMany = (fn) => {
    const next = clone(data);
    fn(next);
    apply(next);
  };

  const handleSave = async () => {
    if (hasErrors) {
      toast("Please resolve validation issues before saving.", "warning");
      return;
    }
    const payload = beforeSave ? beforeSave(clone(data)) : clone(data);
    apply(payload);
    const ok = await onSaveSection();
    if (ok) baselineRef.current = clone(payload);
  };

  const handleDiscard = async () => {
    if (!dirty) return;
    const ok = await confirm("Discard Changes", "Discard unsaved changes for this settings tab?");
    if (!ok) return;
    if (page) page.discard();
    else apply(clone(baselineRef.current));
    toast("Changes discarded.", "info");
  };

  const activeConfig = sections.find((row) => row.id === activeSection) || sections[0];

  return (
    <div className="space-y-4 overflow-x-clip min-h-0 flex-1 flex flex-col">
      {kpis.length > 0 && (
        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
          {kpis.map((kpi) => (
            <KpiCard key={kpi.title} title={kpi.title} value={kpi.value} tone={kpi.tone} icon={kpi.icon} hint={kpi.hint} />
          ))}
        </div>
      )}

      {children}
      {sections.length > 0 && <div className="grid grid-cols-1 xl:grid-cols-4 gap-4">
        <div className="xl:col-span-1 space-y-4">
          <SectionCard title={title} subtitle={subtitle}>
            <div className="space-y-2">
              {sections.map((section) => {
                const Icon = section.icon;
                return (
                  <button
                    type="button"
                    key={section.id}
                    onClick={() => setActiveSection(section.id)}
                    className={`w-full text-left rounded-lg border px-3 py-2 text-xs font-medium flex items-center gap-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/60 ${
                      activeSection === section.id
                        ? "bg-indigo-500/15 border-indigo-500/35 text-indigo-700 dark:text-indigo-200 font-semibold"
                        : "bg-transparent border-transparent text-token-text-secondary hover:bg-surface-elevated hover:text-token-text-primary"
                    }`}
                  >
                    {Icon ? <Icon size={13} /> : null}
                    {section.label}
                  </button>
                );
              })}
            </div>
          </SectionCard>

          {hasErrors && (
            <SectionCard title="Validation Issues">
              <div className="space-y-1">
                {errors.map((msg, idx) => (
                  <p key={`${msg}-${idx}`} className="text-xs text-rose-700 dark:text-rose-300">
                    {msg}
                  </p>
                ))}
              </div>
            </SectionCard>
          )}

          {sidePreview ? sidePreview({ data, updatePath, updateMany }) : null}
        </div>

        <div className="xl:col-span-3 min-h-0 flex flex-col">
          <SectionCard title={activeConfig?.label || "Editor"}>
            <div className="min-h-0 flex-1 overflow-y-auto p-3 custom-scrollbar">
              {activeConfig?.render ? activeConfig.render({ data, updatePath, updateMany }) : null}
            </div>
          </SectionCard>
        </div>
      </div>}

      {(dirty || hasErrors) && <div className="sticky bottom-0 z-20">
        <div className="rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white/95 dark:bg-surface-card shadow-lg backdrop-blur-md px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-sm">
            {dirty && <span className="font-medium text-token-text-primary">You have unsaved changes.</span>}
            {hasErrors && (
              <span className="inline-flex items-center gap-1 text-rose-700 dark:text-rose-300 text-xs">
                <AlertTriangle size={12} />
                {errors.length} issue{errors.length > 1 ? "s" : ""}
              </span>
            )}
          </div>
          <div className="flex gap-2">
            <Button variant="secondary" onClick={handleDiscard} disabled={!dirty || saving}>
              <Undo2 size={13} /> Discard
            </Button>
            <Button onClick={handleSave} disabled={saving || (!dirty && !hasErrors)}>
              <Save size={13} /> {saving ? "Saving…" : "Save changes"}
            </Button>
          </div>
        </div>
      </div>}
    </div>
  );
}

