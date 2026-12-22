import { useMemo } from "react";
import { Palette, LayoutDashboard, ShoppingCart, Table2, CalendarDays, Sparkles } from "lucide-react";
import { Input, Select, SectionCard, Badge } from "../../components/UI";
import SettingsSectionShell from "./SettingsSectionShell";

const DEFAULTS = {
  theme: {
    color_theme: "Dark",
    compact_mode: true,
  },
  dashboard_display: {
    default_date_range_on_load: "Today",
  },
  pos_display: {
    show_product_images_in_pos: true,
    show_stock_qty_in_pos: true,
    show_customer_balance_at_checkout: true,
  },
  number_date_display: {
    date_format: "DD/MM/YYYY",
    time_format: "12-hour",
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

function validate(data) {
  const errors = [];
  return errors;
}

export default function AppearanceSettingsPanel({ sectionValue, onSectionChange, onSaveSection, saving, toast, confirm }) {
  const sections = [
    {
      id: "dashboard",
      label: "Dashboard Display",
      icon: LayoutDashboard,
      render: ({ data, updatePath }) => (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <label className="flex flex-col gap-1.5">
            <span className="text-[10px] font-black uppercase tracking-widest text-slate-500 dark:text-slate-400">Default date range</span>
            <Select value={{ "Today": "Last 7 days", "This Week": "Last 7 days", "This Month": "Last 30 days" }[data.dashboard_display.default_date_range_on_load] || data.dashboard_display.default_date_range_on_load || "Last 7 days"} onChange={(e) => updatePath("dashboard_display.default_date_range_on_load", e.target.value)}>
              <option value="Today only">Today</option>
              <option>Last 7 days</option>
              <option>Last 30 days</option>
              <option>Last 12 months</option>
            </Select>
          </label>
        </div>
      ),
    },
    {
      id: "pos",
      label: "POS Display",
      icon: ShoppingCart,
      render: ({ data, updatePath }) => (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <RowToggle label="Show product images" checked={data.pos_display.show_product_images_in_pos} onChange={(v) => updatePath("pos_display.show_product_images_in_pos", v)} />
          <RowToggle label="Show stock qty in POS" checked={data.pos_display.show_stock_qty_in_pos} onChange={(v) => updatePath("pos_display.show_stock_qty_in_pos", v)} />
          <RowToggle label="Show customer balance at checkout" checked={data.pos_display.show_customer_balance_at_checkout} onChange={(v) => updatePath("pos_display.show_customer_balance_at_checkout", v)} />
        </div>
      ),
    },
    {
      id: "number_date",
      label: "Number & Date Display",
      icon: CalendarDays,
      render: ({ data, updatePath }) => (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <label className="flex flex-col gap-1.5">
            <span className="text-[10px] font-black uppercase tracking-widest text-slate-500 dark:text-slate-400">Date format</span>
            <Select value={data.number_date_display.date_format || "DD/MM/YYYY"} onChange={(e) => updatePath("number_date_display.date_format", e.target.value)}>
              <option>DD/MM/YYYY</option>
              <option>YYYY-MM-DD</option>
              <option>MM/DD/YYYY</option>
            </Select>
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-[10px] font-black uppercase tracking-widest text-slate-500 dark:text-slate-400">Time format</span>
            <Select value={data.number_date_display.time_format || "12-hour"} onChange={(e) => updatePath("number_date_display.time_format", e.target.value)}>
              <option>12-hour</option>
              <option>24-hour</option>
            </Select>
          </label>
        </div>
      ),
    },
  ];

  return (
    <SettingsSectionShell
      title="Appearance & Display"
      subtitle="What the dashboard and the till show, and how dates are written."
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

