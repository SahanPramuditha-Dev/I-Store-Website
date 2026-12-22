import { useMemo } from "react";
import { Wrench, ListChecks, Smartphone, Flag, ShieldCheck, FileText, Plus, Trash2, ArrowUp, ArrowDown } from "lucide-react";
import { Button, Input, Select, SectionCard, Table, Badge } from "../../components/UI";
import SettingsSectionShell from "./SettingsSectionShell";

const DEFAULTS = {
  repair_categories: [
    "Screen Replacement",
    "Battery Replacement",
    "Charging Port Repair",
    "Speaker / Mic Repair",
    "Software / Flashing",
    "Water Damage",
  ],
  device_brands: ["Samsung", "Apple", "Redmi", "Huawei", "Oppo", "Vivo", "OnePlus", "Realme", "Nokia", "Sony", "Motorola"],
  repair_notes_terms: {
    default_job_card_terms: "Device not collected within 60 days will not be the responsibility of the shop.",
    show_terms_on_printed_job_card: true,
  },
};

function RowToggle({ label, checked, onChange, hint }) {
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

function NumberField({ label, value, onChange, suffix }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-[10px] font-black uppercase tracking-widest text-slate-500 dark:text-slate-400">{label}</span>
      <div className="flex gap-2">
        <Input type="number" value={Number(value || 0)} onChange={(e) => onChange(Number(e.target.value || 0))} />
        {suffix ? <span className="px-3 py-2 rounded-lg border border-token-border-subtle dark:border-white/10 bg-surface-ground dark:bg-white/5 text-xs text-token-text-secondary dark:text-slate-300 grid place-items-center">{suffix}</span> : null}
      </div>
    </label>
  );
}

function TextField({ label, value, onChange }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-[10px] font-black uppercase tracking-widest text-slate-500 dark:text-slate-400">{label}</span>
      <Input value={value || ""} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}

export default function RepairSettingsPanel({ sectionValue, onSectionChange, onSaveSection, saving, toast, confirm }) {
  const sections = [
    {
      id: "catalogs",
      label: "Categories & Brands",
      icon: Smartphone,
      render: ({ data, updateMany, updatePath }) => (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <SectionCard
            title="Repair Categories"
            right={
              <Button size="sm" variant="secondary" onClick={() => updateMany((next) => next.repair_categories.push("New Issue Type"))}>
                <Plus size={12} /> Add
              </Button>
            }
          >
            <div className="space-y-2">
              {(data.repair_categories || []).map((row, idx) => (
                <div key={`${row}-${idx}`} className="grid grid-cols-12 gap-2">
                  <div className="col-span-11">
                    <Input value={row} onChange={(e) => updatePath(`repair_categories.${idx}`, e.target.value)} />
                  </div>
                  <button
                    type="button"
                    className="col-span-1 grid place-items-center text-rose-700 dark:text-rose-300 hover:text-rose-200"
                    onClick={() => updateMany((next) => next.repair_categories.splice(idx, 1))}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
            </div>
          </SectionCard>

          <SectionCard
            title="Device Brands"
            right={
              <Button size="sm" variant="secondary" onClick={() => updateMany((next) => next.device_brands.push("New Brand"))}>
                <Plus size={12} /> Add
              </Button>
            }
          >
            <div className="space-y-2">
              {(data.device_brands || []).map((row, idx) => (
                <div key={`${row}-${idx}`} className="grid grid-cols-12 gap-2">
                  <div className="col-span-11">
                    <Input value={row} onChange={(e) => updatePath(`device_brands.${idx}`, e.target.value)} />
                  </div>
                  <button
                    type="button"
                    className="col-span-1 grid place-items-center text-rose-700 dark:text-rose-300 hover:text-rose-200"
                    onClick={() => updateMany((next) => next.device_brands.splice(idx, 1))}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
            </div>
          </SectionCard>
        </div>
      ),
    },
    {
      id: "terms",
      label: "Repair Notes & Terms",
      icon: FileText,
      render: ({ data, updatePath }) => (
        <div className="space-y-3">
          <label className="flex flex-col gap-1.5">
            <span className="text-[10px] font-black uppercase tracking-widest text-slate-500 dark:text-slate-400">Default job card terms</span>
            <textarea className="field min-h-[180px]" value={data.repair_notes_terms.default_job_card_terms || ""} onChange={(e) => updatePath("repair_notes_terms.default_job_card_terms", e.target.value)} />
          </label>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
            <RowToggle label="Show on printed job card" checked={data.repair_notes_terms.show_terms_on_printed_job_card} onChange={(v) => updatePath("repair_notes_terms.show_terms_on_printed_job_card", v)} />
          </div>
        </div>
      ),
    },
  ];

  return (
    <SettingsSectionShell
      title="Repair Settings"
      subtitle="Lists used when you book a repair, and the terms printed on the job card."
      sectionValue={sectionValue}
      defaults={DEFAULTS}
      onSectionChange={onSectionChange}
      onSaveSection={onSaveSection}
      saving={saving}
      toast={toast}
      confirm={confirm}
      sections={sections}
    />
  );
}

