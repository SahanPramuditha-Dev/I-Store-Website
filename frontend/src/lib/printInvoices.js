import api from "./api";

const renderInvoice = (id, template) => api.get("/print-center/render", {
  params: { document_type: "invoice", reference: id, paper: "a4", ...(template && { template }) },
  responseType: "text",
  transformResponse: [(data) => data],
}).then(({ data }) => new DOMParser().parseFromString(String(data || ""), "text/html"));

/** Prints several A4 invoices in one go, each starting on a new page. */
export async function printInvoices(ids) {
  // The same design as the invoice page shows.
  const design = await api.get("/settings/section/invoice_receipt_design").catch(() => null);
  const template = String(design?.data?.default_template || "").trim();
  const pages = await Promise.all(ids.map((id) => renderInvoice(id, template)));
  // Older invoices keep the design they were made with, so each page carries its own styles, sealed off from the others.
  const sheets = pages.map((page, index) => {
    page.querySelectorAll("script").forEach((node) => node.remove());
    const styles = [...page.querySelectorAll("style")].map((node) => {
      const css = node.textContent.replace(/(^|[\s,{}])(?:html|body|:root)(?=[\s,{])/g, "$1.sheet");
      node.remove();
      return css;
    }).join("\n");
    return `<div${index ? ' style="break-before:page"' : ""}><template shadowrootmode="open"><style>${styles}</style><div class="sheet">${page.body.innerHTML}</div></template></div>`;
  });

  const frame = document.createElement("iframe");
  frame.title = "Invoices to print";
  frame.style.cssText = "position:fixed;left:-10000px;width:210mm;height:297mm;border:0;";
  const loaded = new Promise((resolve) => { frame.onload = resolve; });
  frame.srcdoc = `<!doctype html><meta charset="utf-8"><title>Invoices</title><style>@page { size: A4; margin: 10mm; } body { margin: 0; }</style>${sheets.join("")}`;
  document.body.append(frame);
  await loaded;
  frame.contentWindow.onafterprint = () => window.setTimeout(() => frame.remove(), 0);
  frame.contentWindow.focus();
  frame.contentWindow.print();
}
