import api from "./api";
import { printSheet } from "./printBridge";
import { createWorkbookBlob } from "./workbook";
export { parseUtcIso, parseLocalDate, formatDateTime, formatDate, formatTime } from "./dateParser";

export function formatLabel(value) {
  if (!value) return "";
  const str = String(value);
  return str
    .replace(/_/g, " ")
    .replace(/-/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function isValidLuhnIMEI(imei) {
  const clean = String(imei || "").replace(/\D/g, "");
  if (clean.length !== 15) return false;
  let sum = 0;
  for (let i = 0; i < 15; i++) {
    let digit = parseInt(clean.charAt(i), 10);
    if (i % 2 === 1) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
  }
  return sum % 10 === 0;
}

export function formatIMEI(imei) {
  const clean = String(imei || "").replace(/\D/g, "").slice(0, 15);
  if (clean.length === 15) {
    return `${clean.slice(0, 2)}-${clean.slice(2, 8)}-${clean.slice(8, 14)}-${clean.slice(14)}`;
  }
  return clean;
}

export function parseDualIMEI(input) {
  const str = String(input || "").trim();
  if (!str) return { imei1: "", imei2: "" };

  const matches = str.match(/\b\d{15}\b/g) || [];
  if (matches.length >= 2) {
    return { imei1: matches[0], imei2: matches[1] };
  } else if (matches.length === 1) {
    return { imei1: matches[0], imei2: "" };
  }

  const parts = str.split(/[\/\,\s\:\;\-]+/).map((p) => p.replace(/\D/g, "")).filter((p) => p.length >= 10);
  return {
    imei1: parts[0] || str,
    imei2: parts[1] || "",
  };
}

function resolveValue(column, row) {
  return typeof column.value === "function" ? column.value(row) : row[column.value];
}

function escapeCsv(value) {
  let str = value;
  if (str !== null && typeof str === "object") {
    try {
      str = JSON.stringify(str);
    } catch {
      str = String(str);
    }
  }
  return `"${String(str ?? "").replace(/"/g, '""')}"`;
}

export function toTabularRows(columns, rows) {
  return (rows || []).map((row) => columns.map((column) => resolveValue(column, row)));
}

export function toCsvString(columns, rows) {
  const header = columns.map((column) => escapeCsv(column.label)).join(",");
  const body = toTabularRows(columns, rows)
    .map((row) => row.map((value) => escapeCsv(value)).join(","))
    .join("\n");
  return `${header}\n${body}`;
}

function triggerDownloadBlob(filename, blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function paginateRows(rows, page, pageSize) {
  const safeSize = Math.max(1, Number(pageSize || 10));
  const totalPages = Math.max(1, Math.ceil((rows?.length || 0) / safeSize));
  const safePage = Math.min(Math.max(1, Number(page || 1)), totalPages);
  const start = (safePage - 1) * safeSize;
  return {
    page: safePage,
    totalPages,
    pageRows: (rows || []).slice(start, start + safeSize),
  };
}

export function downloadCsv(filename, columns, rows) {
  const csv = toCsvString(columns, rows);
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  triggerDownloadBlob(filename, blob);
  return blob.size;
}

export async function downloadXlsx(filename, columns, rows, sheetName = "Report") {
  const header = columns.map((column) => column.label);
  const body = toTabularRows(columns, rows);
  const blob = await createWorkbookBlob(header, body, sheetName);
  triggerDownloadBlob(filename, blob);
  return blob.size;
}

export async function downloadZipBundle(filename, files) {
  const { default: JSZip } = await import("jszip");
  const zip = new JSZip();
  for (const file of files || []) {
    if (!file?.name || !file?.content) continue;
    zip.file(file.name, file.content);
  }
  const blob = await zip.generateAsync({ type: "blob" });
  triggerDownloadBlob(filename, blob);
  return blob.size;
}

/** Prints a list on A4 with the shop's own heading. */
export function openPrintView(title, columns, rows) {
  return printSheet({
    title,
    facts: [["Printed", new Date().toLocaleString(), ""], ["Rows", String((rows || []).length), ""]],
    columns: columns.map((column) => String(column.label ?? "")),
    rows: (rows || []).map((row) => columns.map((column) => String(resolveValue(column, row) ?? ""))),
  });
}

export async function downloadPdf(filenameBase, title, columns, rows, options = {}) {
  const payload = {
    title,
    columns: columns.map((c) => ({ label: c.label })),
    rows: (rows || []).map((row) => columns.map((c) => (typeof c.value === "function" ? c.value(row) : row[c.value]))),
    branding: options.branding || null,
    watermark: options.watermark || null,
    confidential_stamp: Boolean(options.confidentialStamp),
  };
  const res = await api.post("/reports/export-pdf", payload, { responseType: "blob" });
  const blob = new Blob([res.data], { type: "application/pdf" });
  triggerDownloadBlob(`${filenameBase}.pdf`, blob);
  return blob.size;
}
