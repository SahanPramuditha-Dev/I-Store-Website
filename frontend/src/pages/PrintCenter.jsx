import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  CheckCircle2,
  FileText,
  Download,
  History,
  Printer,
  RotateCcw,
  Save,
  Settings2,
  Store,
} from "lucide-react";
import api from "../lib/api";
import { loadPrinterProfiles, PRINTER_PROFILES_KEY } from "../lib/printCenter";
import { listDesktopPrinters, printHtmlDocument } from "../lib/printBridge";
import { useStoreProfile } from "../hooks/useStoreProfile";
import {
  Badge,
  AppTableHead,
  AppTableShell,
  Button,
  EmptyState,
  ErrorState,
  FilterToolbar,
  Input,
  PageHeader,
  SectionCard,
  Select,
  WorkstationNotice,
} from "../components/UI";
import { usePermissionsUI } from "../hooks/usePermissionUI";

const HISTORY_KEY = "istore.printCenter.history";


const DOCUMENT_TYPES = [
  {
    value: "sales_receipt",
    label: "Sales Receipt",
    permission: ["pos.print", "pos.reprint"],
    referenceLabel: "Invoice ID",
    requiresReference: true,
  },
  {
    value: "invoice",
    label: "Invoice",
    permission: ["pos.print", "pos.reprint"],
    referenceLabel: "Invoice ID",
    requiresReference: true,
  },
  {
    value: "return_receipt",
    label: "Return Receipt",
    permission: "returns.print",
    referenceLabel: "Return ID",
    requiresReference: true,
  },
  {
    value: "refund_receipt",
    label: "Refund Receipt",
    permission: "returns.print",
    referenceLabel: "Return ID",
    requiresReference: true,
  },
  {
    value: "exchange_receipt",
    label: "Exchange Receipt",
    permission: "returns.print",
    referenceLabel: "Return ID",
    requiresReference: true,
  },
  {
    value: "advance_receipt",
    label: "Advance Payment Receipt",
    permission: ["advance.view", "pos.print"],
    referenceLabel: "Advance ID",
    requiresReference: true,
  },
  {
    value: "repair_job_card",
    label: "Repair Job Card",
    permission: "repairs.print_job_card",
    referenceLabel: "Repair ID",
    requiresReference: true,
  },
  {
    value: "repair_delivery_receipt",
    label: "Repair Delivery Receipt",
    permission: "repairs.print_job_card",
    referenceLabel: "Repair ID",
    requiresReference: true,
  },
  {
    value: "warranty_certificate",
    label: "Warranty Certificate",
    permission: "warranty.print",
    referenceLabel: "Warranty Record ID",
    requiresReference: true,
  },
  {
    value: "barcode_sheet",
    label: "Barcode Sheet",
    permission: "labels.print",
    referenceLabel: "Batch/Queue ID",
    requiresReference: false,
  },
  {
    value: "product_label",
    label: "Product Label",
    permission: "labels.print",
    referenceLabel: "Product ID/SKU",
    requiresReference: true,
  },
  {
    value: "payment_receipt",
    label: "Payment Receipt",
    permission: ["pos.print", "advance.view"],
    referenceLabel: "Payment ID",
    requiresReference: true,
  },
];

const PAPER_OPTIONS = [
  { value: "thermal_80", label: "Thermal 80 mm" },
  { value: "thermal_58", label: "Thermal 58 mm" },
  { value: "a4", label: "A4" },
  { value: "label_38x25", label: "Label 38 x 25mm" },
  { value: "label_50x30", label: "Label 50 x 30mm" },
];

function paperOptionsFor(doc) {
  if (doc.value === "warranty_certificate") return PAPER_OPTIONS.filter(({ value }) => value === "a4");
  if (doc.value === "barcode_sheet") return PAPER_OPTIONS.filter(({ value }) => value === "a4" || value.startsWith("label_"));
  if (doc.value === "product_label") return PAPER_OPTIONS.filter(({ value }) => value.startsWith("label_"));
  return PAPER_OPTIONS.filter(({ value }) => value.startsWith("thermal_") || (doc.value !== "sales_receipt" && value === "a4"));
}

function compatiblePaper(doc, preferred) {
  const options = paperOptionsFor(doc);
  return options.find(({ value }) => value === preferred)?.value || options[0].value;
}

function formatDate(value = new Date()) {
  try {
    return new Date(value).toLocaleString();
  } catch {
    return String(value || "");
  }
}

function loadHistory() {
  if (typeof window === "undefined") return [];
  try {
    const parsed = JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]");
    return Array.isArray(parsed) ? parsed.slice(0, 30) : [];
  } catch {
    return [];
  }
}

function saveHistory(rows) {
  if (typeof window === "undefined") return;
  localStorage.setItem(HISTORY_KEY, JSON.stringify(rows.slice(0, 30)));
}

function mergePrinterLists(desktopPrinters, savedPrinters) {
  const byName = new Map();
  const installedNames = new Set((desktopPrinters || []).map((row) => row.name));
  [...(desktopPrinters || []), ...(savedPrinters || [])].forEach((row) => {
    const name = row?.name || row?.printer_name || row?.displayName || "";
    if (!name) return;
    byName.set(name, {
      name,
      displayName: row.displayName || row.label || name,
      status: row.status || (row.isDefault || row.is_default ? "Default" : "Configured"),
      isDefault: Boolean(row.isDefault || row.is_default),
      installed: installedNames.has(name),
      source: installedNames.has(name) ? "Desktop" : "Saved",
    });
  });
  return [...byName.values()].sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.name.localeCompare(b.name));
}

export default function PrintCenter() {
  const [searchParams, setSearchParams] = useSearchParams();
  const { identity, loading: profileLoading } = useStoreProfile();
  const [documentType, setDocumentType] = useState(searchParams.get("type") || "sales_receipt");
  const [reference, setReference] = useState(searchParams.get("ref") || "");
  const [printerProfiles, setPrinterProfiles] = useState(loadPrinterProfiles);
  const profile = printerProfiles[documentType];
  const [preferredPaper, setPaper] = useState(searchParams.get("paper") || profile?.paper || "thermal_80");
  const [printerName, setPrinterName] = useState("");
  const [printers, setPrinters] = useState([]);
  const [silentPrint, setSilentPrint] = useState(profile?.silent === true);
  const nativePrint = window.istore?.terminal?.printDocument;
  const [previewHtml, setPreviewHtml] = useState("");
  const [history, setHistory] = useState(() => loadHistory());
  const [status, setStatus] = useState({ tone: "sky", text: "Choose a document to see it here." });
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");

  const permissionUI = usePermissionsUI();
  const doc = useMemo(() => DOCUMENT_TYPES.find((row) => row.value === documentType) || DOCUMENT_TYPES[0], [documentType]);
  const paper = compatiblePaper(doc, preferredPaper);
  const printPermission = permissionUI.guard(doc.permission, `Your role cannot print ${doc.label}.`);
  const canPrintDocument = printPermission.allowed;
  const profileWarnings = useMemo(() => {
    const missing = [];
    if (!String(identity.shopName || "").trim()) missing.push("shop name");
    if (!String(identity.address || "").trim()) missing.push("address");
    if (!String(identity.phone || "").trim()) missing.push("phone");
    return missing;
  }, [identity]);
  const productionReady = profileWarnings.length === 0;
  useEffect(() => {
    if (profile && typeof profile.printer === "string") {
      setPrinterName(printers.some((row) => row.name === profile.printer && (!profile.silent || row.installed)) ? profile.printer : "");
      return;
    }
    let saved;
    try {
      saved = localStorage.getItem(`istore.printCenter.printer.${paper}`);
    } catch {
      // The browser can deny access to workstation storage.
    }
    const selected = printers.find((row) => row.name === saved) || printers.find((row) => row.isDefault) || printers[0];
    setPrinterName(saved === "" ? "" : selected?.name || "");
  }, [paper, printers, profile]);

  function selectDocument(nextType, nextPaper) {
    const nextProfile = printerProfiles[nextType];
    setDocumentType(nextType);
    setPaper(nextPaper || nextProfile?.paper || "thermal_80");
    setSilentPrint(nextProfile?.silent === true);
  }

  function choosePrinter(name) {
    setPrinterName(name);
    if (!name) setSilentPrint(false);
    if (profile) return;
    try {
      localStorage.setItem(`istore.printCenter.printer.${paper}`, name);
    } catch {
      // The current selection can still be used.
    }
  }

  function savePrinterProfile(remove = false) {
    const next = { ...printerProfiles };
    if (remove) delete next[doc.value];
    else next[doc.value] = { paper, printer: printerName, silent: Boolean(nativePrint && printers.some((row) => row.name === printerName && row.installed) && silentPrint) };
    try {
      localStorage.setItem(PRINTER_PROFILES_KEY, JSON.stringify(next));
      setPrinterProfiles(next);
      if (remove) {
        setPaper("thermal_80");
        setSilentPrint(false);
      }
      setError("");
      setStatus({ tone: "green", text: remove ? `Cleared the ${doc.label} printer profile.` : `Saved the ${doc.label} printer profile on this workstation.` });
    } catch {
      setError("Could not save printer profiles on this workstation.");
    }
  }

  const currentPrinter = printers.find((row) => row.name === printerName);

  useEffect(() => {
    let active = true;
    Promise.all([
      listDesktopPrinters().catch(() => []),
      api.get("/labels/printers").then((res) => res.data || []).catch(() => []),
    ]).then(([desktopRows, savedRows]) => {
      if (!active) return;
      const merged = mergePrinterLists(desktopRows, savedRows);
      setPrinters(merged);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    setSearchParams(
      {
        type: documentType,
        ...(reference ? { ref: reference } : {}),
        paper,
      },
      { replace: true }
    );
  }, [documentType, reference, paper, setSearchParams]);

  useEffect(() => {
    setPreviewHtml("");
    setStatus({ tone: "sky", text: "Preparing the preview." });
  }, [doc, reference, paper]);

  useEffect(() => {
    if (!identity.shopName) return; // Don't render until store profile loaded
    
    const controller = new AbortController();
    const autoRender = async () => {
      setWorking(true);
      setError("");
      try {
        const html = await renderDocumentHtml({ signal: controller.signal });
        if (controller.signal.aborted) return;
        setPreviewHtml(html);
        const isDemo = !String(reference || "").trim();
        const modeText = isDemo ? "sample data" : "your records";
        setStatus({ tone: "green", text: `${doc.label} preview, made from ${modeText}.` });
      } catch (err) {
        if (controller.signal.aborted) return;
        setError(err?.userMessage || err?.message || "Unable to render print preview.");
        setStatus({ tone: "red", text: "No preview. Check the number you entered." });
      } finally {
        if (!controller.signal.aborted) setWorking(false);
      }
    };

    autoRender();
    return () => controller.abort();
  }, [doc, reference, paper, identity.shopName]);

  function addHistory(row) {
    const next = [{ id: `${Date.now()}-${Math.random().toString(16).slice(2)}`, createdAt: new Date().toISOString(), ...row }, ...history].slice(0, 30);
    setHistory(next);
    saveHistory(next);
  }

  async function renderDocumentHtml(override = {}) {
    const activeDoc = override.doc || doc;
    const activeReference = override.reference ?? reference;
    const activePaper = compatiblePaper(activeDoc, override.paper || paper);
    const { data } = await api.get("/print-center/render", {
      params: {
        document_type: activeDoc.value,
        ...(activeReference ? { reference: activeReference } : {}),
        paper: activePaper,
      },
      signal: override.signal,
      responseType: "text",
      transformResponse: [(data) => data],
    });
    return String(data || "");
  }

  async function handlePdfExport() {
    if (!canPrintDocument || !productionReady || !reference.trim()) return;
    const printWindow = nativePrint ? null : window.open("", "_blank");
    setWorking(true);
    setError("");
    try {
      if (!nativePrint && !printWindow) throw new Error("Print window was blocked.");
      const html = await renderDocumentHtml();
      if (nativePrint) {
        const safeName = `${doc.value}-${reference.trim()}`.replace(/[^a-zA-Z0-9_-]/g, "-").slice(0, 120);
        const result = await nativePrint({ html, pdf: { paper, filename: safeName + ".pdf" } });
        if (result?.cancelled) return;
        if (!result?.ok) throw new Error(result?.error || "PDF export failed.");
        setStatus({ tone: "green", text: "PDF saved." });
      } else {
        await printHtmlDocument(html, { win: printWindow });
        setStatus({ tone: "sky", text: "Choose Save as PDF in the print dialog." });
      }
    } catch (err) {
      printWindow?.close();
      setError(err?.userMessage || err?.message || "Unable to export PDF.");
    } finally {
      setWorking(false);
    }
  }

  async function handlePrint({ test = false, retry = null, copy = false } = {}) {
    const targetDoc = retry ? DOCUMENT_TYPES.find((row) => row.value === retry.documentType) || doc : doc;
    const targetReference = test ? "" : retry ? retry.reference || "" : reference;
    const reprint = retry?.reprint ?? copy;
    const targetPaper = compatiblePaper(targetDoc, retry?.paper || paper);
    if (!test && !targetReference.trim()) {
      setError("Enter a document reference, or use Print a sample.");
      return;
    }
    if (!test && !productionReady) {
      setError(`Add ${profileWarnings.join(", ")} in Store details before printing.`);
      setStatus({ tone: "red", text: "Shop details are missing." });
      return;
    }
    if (!test && !permissionUI.can(targetDoc.permission)) {
      setError(`Your current role cannot print ${targetDoc.label}.`);
      setStatus({ tone: "red", text: "You are not allowed to print this." });
      return;
    }
    if (reprint && !permissionUI.can("pos.reprint")) {
      setError("Your current role cannot reprint invoices.");
      return;
    }
    setWorking(true);
    setError("");
    const targetPrinter = retry?.native ? retry.printerName : printerName;
    const useNative = Boolean((retry ? retry.native : nativePrint && currentPrinter?.installed && silentPrint) && targetPrinter);
    const printWindow = useNative ? null : window.open("", "_blank");
    try {
      if (!useNative && !printWindow) throw new Error("Print window was blocked.");
      const html = await renderDocumentHtml({
        doc: targetDoc, reference: targetReference, paper: targetPaper,
      });
      if (reprint) {
        const invoiceReference = targetReference.trim();
        let invoiceId = invoiceReference;
        if (!/^\d+$/.test(invoiceReference)) {
          const { data } = await api.get(`/invoices/number/${encodeURIComponent(invoiceReference)}`);
          invoiceId = data.id;
          if (!invoiceId) throw new Error("Invoice reference could not be resolved.");
        }
        await api.post(`/invoices/${encodeURIComponent(invoiceId)}/reprint`);
      }
      const stamp = test ? "TEST PRINT" : reprint ? "COPY" : "";
      const printableHtml = stamp
        ? html.replace(/<body\b[^>]*>/i, `$&<p style="text-align:center;font-weight:bold">${stamp}</p>`)
        : html;
      if (useNative) {
        if (!nativePrint) throw new Error("Direct printing requires the desktop app.");
        const result = await nativePrint({ html: printableHtml, deviceName: targetPrinter });
        if (!result?.ok) throw new Error(result?.error || "Print submission failed");
      } else {
        await printHtmlDocument(printableHtml, { win: printWindow });
      }
      const row = {
        documentType: targetDoc.value,
        label: targetDoc.label,
        reference: targetReference,
        printerName: useNative ? targetPrinter : "Browser print dialog",
        native: useNative,
        paper: targetPaper,
        reprint,
        status: useNative ? "Submitted" : "Dialog opened",
        message: useNative ? "Job submitted to printer" : test ? "Sample print dialog opened" : reprint ? "Copy print dialog opened" : "Print dialog opened",
      };
      addHistory(row);
      setStatus({ tone: "green", text: `${row.message}.` });
      if (retry) {
        selectDocument(targetDoc.value, targetPaper);
        setReference(targetReference);
      }
    } catch (err) {
      printWindow?.close();
      const message = err?.userMessage || err?.message || "Print failed.";
      addHistory({
        documentType: targetDoc.value,
        label: targetDoc.label,
        reference: targetReference,
        printerName: useNative ? targetPrinter : "Browser print dialog",
        native: useNative,
        paper: targetPaper,
        reprint,
        status: "Failed",
        message,
      });
      setError(message);
      setStatus({ tone: "red", text: "Printing failed. Check the printer and try again." });
    } finally {
      setWorking(false);
    }
  }

  return (
    <div className="flex min-h-0 flex-col gap-3 overflow-y-auto pb-4 w-full">
      <PageHeader
        eyebrow="System"
        title="Print Center"
        subtitle="Print or save any receipt, invoice, job card, certificate or label."
        action={
          <>
            <Button
              variant="secondary" size="sm" onClick={handlePdfExport}
              disabled={working || !productionReady || !reference.trim() || printPermission.disabled}
            >
              <Download size={16} /> {nativePrint ? "Export PDF" : "Save as PDF"}
            </Button>
            <Button variant="secondary" size="sm" onClick={() => handlePrint({ test: true })} disabled={working || printPermission.disabled} title={printPermission.reason || undefined}>
              <Printer size={14} /> Print a sample
            </Button>
            <Button size="sm" onClick={() => handlePrint()} disabled={working || !productionReady || printPermission.disabled} title={printPermission.reason || (!productionReady ? "Fill in Store details first." : undefined)}>
              <Printer size={14} /> Print
            </Button>
            {["invoice", "sales_receipt"].includes(doc.value) && permissionUI.can("pos.reprint") && (
              <Button size="sm" variant="secondary" onClick={() => handlePrint({ copy: true })} disabled={working || !productionReady || !reference.trim()}>
                <Printer size={14} /> Print a copy
              </Button>
            )}
          </>
        }
      />

      <details className="rounded-xl border p-3 text-sm">
        <summary className="cursor-pointer font-semibold">Set up and test this workstation</summary>
        <ol className="mt-2 list-decimal space-y-1 pl-5">
          <li>Select a printer and paper size. Use Print a sample for each installed A4, 58 mm, or 80 mm printer you plan to use.</li>
          <li>Choose a barcode label document, test the label alignment, then scan the label at <Link className="underline" to="/pos">POS</Link>.</li>
          <li>With the assigned receipt printer connected, verify the cash drawer using the drawer controls at POS.</li>
          <li>Check the print history before retrying a job. A submitted job may still be waiting in the Windows print queue.</li>
        </ol>
        {history[0]?.createdAt && <p className="mt-2">Last attempt {new Date(history[0].createdAt).toLocaleString()} · {history[0].status}</p>}
      </details>

      {!productionReady ? (
        <WorkstationNotice
          tone="amber"
          title="Add your shop details before printing"
          text={`Still missing: ${profileWarnings.join(", ")}. You can look at previews, but printing starts once these are filled in.`}
          right={<Link className="text-xs font-black uppercase tracking-wider text-amber-700 dark:text-amber-100 underline" to="/settings">Open Store details</Link>}
        />
      ) : null}

      {error ? <ErrorState text={error} /> : null}

      <FilterToolbar right={<Button size="sm" variant="secondary" component={Link} to="/settings?tab=invoice_receipt_design"><Settings2 size={14} /> Change design</Button>}>
        <Select
          size="sm"
          value={documentType}
          onChange={(event) => selectDocument(event.target.value)}
          options={DOCUMENT_TYPES.map((row) => ({ value: row.value, label: row.label }))}
          minWidth={210}
          fullWidth={false}
        />
        <Input
          className="h-9 max-w-[220px] text-xs"
          value={reference}
          onChange={(event) => setReference(event.target.value)}
          placeholder={doc.referenceLabel}
          aria-label={doc.referenceLabel}
        />
        <Select
          size="sm"
          value={paper}
          onChange={(event) => setPaper(event.target.value)}
          options={paperOptionsFor(doc)}
          minWidth={150}
          fullWidth={false}
        />
        <Select
          size="sm"
          value={printerName}
          onChange={(event) => choosePrinter(event.target.value)}
          options={[{ value: "", label: "Browser preview" }, ...printers.map((row) => ({ value: row.name, label: `${row.displayName}${row.isDefault ? " (Default)" : ""}` }))]}
          minWidth={210}
          fullWidth={false}
        />
        <label className="flex items-center gap-2 rounded-xl border border-token-border-subtle dark:border-white/10 bg-surface-ground dark:bg-black/20 px-3 py-2 text-xs font-semibold text-token-text-secondary dark:text-slate-300">
          {nativePrint ? (
            <><input type="checkbox" checked={Boolean(currentPrinter?.installed && silentPrint)} onChange={(event) => setSilentPrint(event.target.checked)} disabled={!currentPrinter?.installed} /> Print directly to selected printer</>
          ) : "You choose the printer in the print window."}
        </label>
      </FilterToolbar>

      <div className="grid w-full min-w-0 grid-cols-1 gap-4 xl:grid-cols-[minmax(0,2.4fr)_minmax(280px,1fr)]">
        <SectionCard
          title={doc.label}
          subtitle={reference.trim() ? "This is what will be printed." : `A sample. Enter the ${doc.referenceLabel} to see a real one.`}
          right={<FileText size={16} className="text-sky-700 dark:text-sky-300" />}
          className="min-w-0"
        >
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <Badge tone={status.tone}>{status.text}</Badge>
            {working ? <Badge tone="amber">Loading</Badge> : null}
          </div>
          <div className="h-[calc(100vh-300px)] min-h-[480px] overflow-auto rounded-xl border border-token-border bg-white custom-scrollbar">
            {previewHtml && (
              <iframe title="Document preview" srcDoc={previewHtml} sandbox="" className="h-full w-full border-0 bg-white" />
            )}
          </div>
        </SectionCard>

        <div className="space-y-4">
          <SectionCard title="Printer" subtitle={`On this computer, for ${doc.label.toLowerCase()}`} right={<Settings2 size={16} className="text-emerald-700 dark:text-emerald-300" />}>
            {currentPrinter ? (
              <div className="rounded-xl border border-emerald-400/20 bg-emerald-500/10 p-3">
                <div className="flex items-center justify-between gap-3">
                  <p className="min-w-0 truncate text-sm font-bold text-emerald-700 dark:text-emerald-100">{currentPrinter.displayName}</p>
                  <Badge tone="green">{currentPrinter.status || "Ready"}</Badge>
                </div>
                <p className="mt-1 text-xs text-emerald-800 dark:text-emerald-100">{currentPrinter.source === "Desktop" ? "Installed on this computer" : "Saved printer"}</p>
              </div>
            ) : (
              <WorkstationNotice
                tone="amber"
                title="No printer chosen"
                text="The print window will ask which printer to use."
              />
            )}
            {profile?.printer && !printers.some((row) => row.name === profile.printer && (!profile.silent || row.installed)) && (
              <p className="mt-2 text-xs text-amber-700 dark:text-amber-300" role="status">
                Saved printer unavailable: {profile.printer}. Printing will use the browser dialog.
              </p>
            )}
            <div className="mt-3 flex flex-wrap gap-2">
              <Button size="sm" variant="secondary" onClick={() => savePrinterProfile()}>
                <Save size={14} /> Remember for this document
              </Button>
              {profile && (
                <Button size="sm" variant="secondary" onClick={() => savePrinterProfile(true)}>
                  Forget
                </Button>
              )}
            </div>
            <div className="mt-3 space-y-2">
              {printers.slice(0, 5).map((row) => (
                <button
                  type="button"
                  key={row.name}
                  onClick={() => choosePrinter(row.name)}
                  className={`flex w-full items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left text-xs transition ${
                    printerName === row.name ? "border-indigo-400/50 bg-indigo-500/15 text-indigo-800 dark:text-indigo-100" : "border-token-border-subtle dark:border-white/10 bg-surface-ground dark:bg-black/20 text-token-text-secondary dark:text-slate-300 hover:border-white/20"
                  }`}
                >
                  <span className="truncate font-semibold">{row.displayName}</span>
                  {row.isDefault ? <CheckCircle2 size={14} className="text-emerald-700 dark:text-emerald-300" /> : <span className="text-slate-500">{row.status || "Saved"}</span>}
                </button>
              ))}
            </div>
          </SectionCard>

          <SectionCard title="Print history" subtitle="The last prints from this computer" right={<History size={16} className="text-indigo-700 dark:text-indigo-300" />}>
            {history.length === 0 ? (
              <EmptyState title="Nothing printed yet" text="Documents you print from here are listed in this box." />
            ) : (
              <AppTableShell minWidth={520} maxHeightClass="max-h-[360px]" innerClassName="table table-compact table-sticky" aria-label="Local print history">
                  <AppTableHead>
                    <tr>
                      <th>Time</th>
                      <th>Document</th>
                      <th>Status</th>
                      <th></th>
                    </tr>
                  </AppTableHead>
                  <tbody>
                    {history.map((row) => (
                      <tr key={row.id}>
                        <td>{formatDate(row.createdAt)}</td>
                        <td>
                          <p className="font-semibold text-slate-900 dark:text-white">{row.label}</p>
                          <p className="text-[10px] text-slate-500">{row.reference || "No reference"} / {row.printerName}</p>
                        </td>
                        <td><Badge tone={row.status === "Failed" ? "red" : "sky"}>{row.status}</Badge></td>
                        <td>
                          {row.status === "Failed" ? (
                            <Button size="sm" variant="secondary" onClick={() => handlePrint({ retry: row })}>
                              <RotateCcw size={12} /> Retry
                            </Button>
                          ) : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
              </AppTableShell>
            )}
          </SectionCard>

        </div>
      </div>
    </div>
  );
}
