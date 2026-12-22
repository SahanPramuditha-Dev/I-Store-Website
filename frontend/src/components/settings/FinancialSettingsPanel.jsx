import { useMemo } from "react";
import { Coins, Globe2, Landmark, Percent, Wallet, CalendarClock, Trophy, Plus, Trash2 } from "lucide-react";
import { Input, Select, Button, SectionCard, Badge } from "../../components/UI";
import SettingsSectionShell from "./SettingsSectionShell";

const DEFAULTS = {
  currency_locale: {
    currency: "LKR",
    date_format: "DD/MM/YYYY",
    time_format: "12-hour",
  },
  tax_configuration: {
    charge_at_till: false,
    tax_name: "VAT",
    tax_rate_percent: 0,
    apply_tax_to: { products: true, repairs: true, accessories: true },
  },
  payment_methods: {
    cash: true,
    card: true,
    bank_transfer: true,
    credit: true,
    custom_methods: [],
  },
  cash_drawer: {
    opening_float_amount: 5000,
  },
  advance_payment_settings: {
    enable_repair_advance: true,
    enable_product_reservation_advance: true,
    require_advance_above_amount: 10000,
    default_minimum_advance_percentage: 30,
    allow_advance_greater_than_estimate: false,
    manager_approval_required_for_refund: true,
    manager_approval_required_for_cancellation: true,
    auto_apply_advance_to_final_invoice: true,
    reservation_expiry_days: 14,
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

function NumberField({ label, value, onChange, min = 0, suffix }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-[10px] font-black uppercase tracking-widest text-slate-500 dark:text-slate-400">{label}</span>
      <div className="flex gap-2">
        <Input type="number" min={min} value={Number(value || 0)} onChange={(e) => onChange(Number(e.target.value || 0))} />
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

function validate(data) {
  const errors = [];
  const tax = Number(data?.tax_configuration?.tax_rate_percent || 0);
  const floatAmt = Number(data?.cash_drawer?.opening_float_amount || 0);

  if (tax < 0 || tax > 100) errors.push("Tax rate must be between 0% and 100%.");
  if (floatAmt < 0) errors.push("Opening float amount cannot be negative.");
  if (!data?.currency_locale?.currency) errors.push("Currency is required.");
  return errors;
}

export default function FinancialSettingsPanel({ sectionValue, onSectionChange, onSaveSection, saving, toast, confirm }) {
  const sections = [
    {
      id: "currency",
      label: "Currency & Locale",
      icon: Globe2,
      render: ({ data, updatePath }) => (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <TextField label="Currency code" value={data.currency_locale.currency} onChange={(v) => updatePath("currency_locale.currency", v)} />
          <label className="flex flex-col gap-1.5">
            <span className="text-[10px] font-black uppercase tracking-widest text-slate-500 dark:text-slate-400">Date format</span>
            <Select value={data.currency_locale.date_format || "DD/MM/YYYY"} onChange={(e) => updatePath("currency_locale.date_format", e.target.value)}>
              <option>DD/MM/YYYY</option>
              <option>YYYY-MM-DD</option>
              <option>MM/DD/YYYY</option>
            </Select>
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-[10px] font-black uppercase tracking-widest text-slate-500 dark:text-slate-400">Time format</span>
            <Select value={data.currency_locale.time_format || "12-hour"} onChange={(e) => updatePath("currency_locale.time_format", e.target.value)}>
              <option>12-hour</option>
              <option>24-hour</option>
            </Select>
          </label>
        </div>
      ),
    },
    {
      id: "tax",
      label: "Tax Configuration",
      icon: Percent,
      render: ({ data, updatePath }) => (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <RowToggle label="Add tax to sales at the till" hint="The rate below is added on top of your prices, after discounts." checked={data.tax_configuration.charge_at_till} onChange={(v) => updatePath("tax_configuration.charge_at_till", v)} />
          <TextField label="Tax name" value={data.tax_configuration.tax_name} onChange={(v) => updatePath("tax_configuration.tax_name", v)} />
          <NumberField label="Tax rate" value={data.tax_configuration.tax_rate_percent} onChange={(v) => updatePath("tax_configuration.tax_rate_percent", v)} suffix="%" />
          <div className="md:col-span-2 grid grid-cols-1 md:grid-cols-3 gap-2">
            <RowToggle label="Apply tax to products" checked={data.tax_configuration.apply_tax_to.products} onChange={(v) => updatePath("tax_configuration.apply_tax_to.products", v)} />
            <RowToggle label="Apply tax to repairs" checked={data.tax_configuration.apply_tax_to.repairs} onChange={(v) => updatePath("tax_configuration.apply_tax_to.repairs", v)} />
          </div>
        </div>
      ),
    },
    {
      id: "payment",
      label: "Payment Methods",
      icon: Wallet,
      render: ({ data, updatePath, updateMany }) => (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
            <RowToggle label="Cash" checked={data.payment_methods.cash} onChange={(v) => updatePath("payment_methods.cash", v)} />
            <RowToggle label="Card" checked={data.payment_methods.card} onChange={(v) => updatePath("payment_methods.card", v)} />
            <RowToggle label="Bank Transfer" checked={data.payment_methods.bank_transfer} onChange={(v) => updatePath("payment_methods.bank_transfer", v)} />
          </div>
        </div>
      ),
    },
    {
      id: "advance",
      label: "Advance Payment Settings",
      icon: Wallet,
      render: ({ data, updatePath }) => (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <RowToggle label="Enable repair advance" checked={data.advance_payment_settings.enable_repair_advance} onChange={(v) => updatePath("advance_payment_settings.enable_repair_advance", v)} />
          <RowToggle label="Enable product reservation advance" checked={data.advance_payment_settings.enable_product_reservation_advance} onChange={(v) => updatePath("advance_payment_settings.enable_product_reservation_advance", v)} />
          <NumberField label="Require advance above amount" value={data.advance_payment_settings.require_advance_above_amount} onChange={(v) => updatePath("advance_payment_settings.require_advance_above_amount", v)} suffix="LKR" />
          <NumberField label="Default minimum advance %" value={data.advance_payment_settings.default_minimum_advance_percentage} onChange={(v) => updatePath("advance_payment_settings.default_minimum_advance_percentage", v)} suffix="%" />
          <RowToggle label="Allow advance greater than estimate" checked={data.advance_payment_settings.allow_advance_greater_than_estimate} onChange={(v) => updatePath("advance_payment_settings.allow_advance_greater_than_estimate", v)} />
          <RowToggle label="Auto-apply advance to final invoice" checked={data.advance_payment_settings.auto_apply_advance_to_final_invoice} onChange={(v) => updatePath("advance_payment_settings.auto_apply_advance_to_final_invoice", v)} />
          <RowToggle label="Manager approval required for refund" checked={data.advance_payment_settings.manager_approval_required_for_refund} onChange={(v) => updatePath("advance_payment_settings.manager_approval_required_for_refund", v)} />
          <RowToggle label="Manager approval required for cancellation" checked={data.advance_payment_settings.manager_approval_required_for_cancellation} onChange={(v) => updatePath("advance_payment_settings.manager_approval_required_for_cancellation", v)} />
          <NumberField label="Reservation expiry (days)" value={data.advance_payment_settings.reservation_expiry_days} onChange={(v) => updatePath("advance_payment_settings.reservation_expiry_days", v)} suffix="days" />
        </div>
      ),
    },
    {
      id: "cash_drawer",
      label: "Cash Drawer",
      icon: Landmark,
      render: ({ data, updatePath }) => (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <NumberField label="Opening float amount" value={data.cash_drawer.opening_float_amount} onChange={(v) => updatePath("cash_drawer.opening_float_amount", v)} suffix="LKR" />
        </div>
      ),
    },
  ];

  return (
    <SettingsSectionShell
      title="Financial Settings"
      subtitle="Dates, tax, payment methods, advances and the cash drawer."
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
