import { useEffect, useState } from "react";
import { FileText, ReceiptText, Wrench } from "lucide-react";
import api from "../../lib/api";
import { Input, SectionCard, Select } from "../UI";
import { SettingsSaveBar } from "./SettingsSectionShell";

// The same names and starting values as PRINT_OPTIONS in backend/app/services/print_layout.py.
const DEFAULTS = {
  accent: "#4338ca",
  invoice_title: "Invoice",
  thank_you: "",
  return_policy: "",
  show_logo: true,
  show_address: true,
  show_contact: true,
  show_tax_number: true,
  show_served_by: true,
  show_customer_phone: true,
  show_serials: true,
  show_warranty_days: true,
  show_return_policy: true,
  show_warranty_terms: true,
  show_qr: true,
  job_show_condition: true,
  job_show_accessories: true,
  job_show_technician: true,
  job_show_parts: true,
  job_show_costs: true,
  job_show_barcode: true,
  job_show_signatures: true,
};

const COLOURS = [
  ["#4338ca", "Indigo"], ["#1d4ed8", "Blue"], ["#0f766e", "Teal"], ["#166534", "Green"],
  ["#b45309", "Amber"], ["#be123c", "Red"], ["#7e22ce", "Purple"], ["#1f2937", "Black"],
];

const SHOP_DETAILS = [
  ["show_logo", "Logo"], ["show_address", "Address"], ["show_contact", "Phone and email"], ["show_tax_number", "Tax number"],
];

const INVOICE_DETAILS = [
  ["show_customer_phone", "Customer phone"], ["show_served_by", "Who served the customer"], ["show_serials", "IMEI and serial numbers"],
  ["show_warranty_days", "Warranty for each item"], ["show_return_policy", "Return policy"], ["show_warranty_terms", "Warranty terms"], ["show_qr", "QR code for the online invoice"],
];

const JOB_DETAILS = [
  ["job_show_condition", "Condition when received"], ["job_show_accessories", "What was left with the device"], ["job_show_technician", "Technician"],
  ["job_show_parts", "Parts used, without their cost"], ["job_show_costs", "Estimate, advance and balance"], ["job_show_barcode", "Barcode of the job number"], ["job_show_signatures", "Signature lines"],
];

const DOCUMENTS = [
  { value: "invoice", label: "Invoice", icon: FileText },
  { value: "sales_receipt", label: "Sales receipt", icon: ReceiptText },
  { value: "repair_job_card", label: "Repair job card", icon: Wrench },
  { value: "return_receipt", label: "Return receipt", icon: ReceiptText },
];

const PAPERS = [
  { value: "a4", label: "A4", width: 794 },
  { value: "thermal_80", label: "80 mm roll", width: 302 },
];

function TextOption({ label, name, max, placeholder, options, onChange }) {
  return (
    <label className="block text-sm font-medium text-token-text-primary">
      {label}
      <Input className="mt-1.5 w-full" value={options[name]} maxLength={max} placeholder={placeholder} onChange={(event) => onChange(name, event.target.value)} />
    </label>
  );
}

function Toggles({ rows, options, onChange }) {
  return (
    <div className="grid gap-x-6 sm:grid-cols-2">
      {rows.map(([key, label]) => (
        <label key={key} className="flex cursor-pointer items-center justify-between gap-3 border-b border-token-border-subtle py-2.5 text-sm text-token-text-primary dark:border-white/10">
          {label}
          <input type="checkbox" className="h-4 w-4 accent-indigo-600" checked={options[key] !== false} onChange={(event) => onChange(key, event.target.checked)} />
        </label>
      ))}
    </div>
  );
}

function Preview({ options }) {
  const [documentType, setDocumentType] = useState("invoice");
  const [chosenPaper, setPaper] = useState("a4");
  const [html, setHtml] = useState("");
  const [error, setError] = useState("");
  const [room, setRoom] = useState(0);
  const [frame, setFrame] = useState(null);
  const paper = documentType === "sales_receipt" ? PAPERS[1] : PAPERS.find((row) => row.value === chosenPaper);
  const wanted = JSON.stringify({ document_type: documentType, paper: paper.value, options });

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const { data } = await api.post("/print-center/preview", JSON.parse(wanted), {
          signal: controller.signal, responseType: "text", transformResponse: [(body) => body],
        });
        setHtml(String(data || ""));
        setError("");
      } catch (err) {
        if (!controller.signal.aborted) setError(err?.userMessage || "The preview could not be loaded.");
      }
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [wanted]);

  useEffect(() => {
    if (!frame) return undefined;
    const observer = new ResizeObserver(([entry]) => setRoom(entry.contentRect.width));
    observer.observe(frame);
    return () => observer.disconnect();
  }, [frame]);

  const scale = room ? Math.min(1, room / paper.width) : 1;
  const height = paper.value === "a4" ? 1123 : 820;
  return (
    <SectionCard title="Preview" subtitle="A sample with your shop details. It changes as you choose.">
      <div className="mb-3 grid grid-cols-2 gap-2">
        <Select size="sm" aria-label="Document" value={documentType} onChange={(event) => setDocumentType(event.target.value)} options={DOCUMENTS.map(({ value, label }) => ({ value, label }))} />
        <Select size="sm" aria-label="Paper" value={paper.value} onChange={(event) => setPaper(event.target.value)} disabled={documentType === "sales_receipt"} options={PAPERS.map(({ value, label }) => ({ value, label }))} />
      </div>
      {error ? <p role="alert" className="mb-2 text-sm text-rose-700 dark:text-rose-300">{error}</p> : null}
      <div ref={setFrame} className="overflow-hidden rounded-lg border border-token-border bg-slate-200 dark:bg-slate-800">
        <div className="mx-auto overflow-hidden bg-white" style={{ width: paper.width * scale, height: height * scale }}>
          <iframe title="Print preview" srcDoc={html} sandbox="" style={{ width: paper.width, height, border: 0, transform: `scale(${scale})`, transformOrigin: "0 0" }} />
        </div>
      </div>
    </SectionCard>
  );
}

export default function PrintDesignSettings({ sectionValue, onSectionChange, onSaveSection, saving }) {
  const options = { ...DEFAULTS, ...sectionValue?.print_options };
  const change = (key, value) => onSectionChange({ ...sectionValue, print_options: { ...options, [key]: value } });

  return (
    <div className="space-y-4">
      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <div className="space-y-4">
          <SectionCard title="Look and wording" subtitle="Used on invoices, receipts, job cards, returns, payments and warranty certificates. Invoices already issued keep the design they were issued with.">
            <div className="space-y-4">
              <div>
                <p className="mb-2 text-sm font-medium text-token-text-primary">Colour</p>
                <div className="flex flex-wrap items-center gap-2">
                  {COLOURS.map(([value, name]) => (
                    <button
                      key={value} type="button" title={name} aria-label={name} aria-pressed={options.accent === value} onClick={() => change("accent", value)}
                      className={`h-9 w-9 rounded-full border-2 border-white ring-2 focus-visible:outline-2 focus-visible:outline-offset-4 dark:border-slate-900 ${options.accent === value ? "ring-indigo-500" : "ring-transparent"}`}
                      style={{ backgroundColor: value }}
                    />
                  ))}
                  <label className="ml-2 flex items-center gap-2 text-sm text-token-text-secondary">
                    Your own
                    <input type="color" value={options.accent} onChange={(event) => change("accent", event.target.value)} className="h-9 w-12 cursor-pointer rounded border border-token-border bg-transparent" />
                  </label>
                </div>
              </div>
              <TextOption label="Title on invoices" name="invoice_title" max={30} placeholder="Invoice, or Tax invoice" options={options} onChange={change} />
              <TextOption label="Last line" name="thank_you" max={160} placeholder="Leave empty to use the message in Store details" options={options} onChange={change} />
              <TextOption label="Return policy" name="return_policy" max={400} placeholder="Leave empty to use the policy in Sales and stock" options={options} onChange={change} />
            </div>
          </SectionCard>
          <SectionCard title="Shop details to show" subtitle="The details themselves are in Store details."><Toggles rows={SHOP_DETAILS} options={options} onChange={change} /></SectionCard>
          <SectionCard title="On invoices and receipts"><Toggles rows={INVOICE_DETAILS} options={options} onChange={change} /></SectionCard>
          <SectionCard title="On repair job cards" subtitle="The terms are in Settings, Repairs."><Toggles rows={JOB_DETAILS} options={options} onChange={change} /></SectionCard>
        </div>
        <div className="xl:sticky xl:top-2"><Preview options={options} /></div>
      </div>
      <SettingsSaveBar onSave={onSaveSection} saving={saving} />
    </div>
  );
}
