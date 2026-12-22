import api from "./api";

export async function printHtmlDocument(html, options = {}) {
  const { win = null } = options;
  const printWindow = win ?? window.open("", "_blank");
  if (!printWindow) throw new Error("Print window was blocked");

  const fullDoc = html.includes("<!DOCTYPE") || html.includes("<html")
    ? html
    : `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Print Preview</title></head><body style="margin:0;padding:0;">${html}</body></html>`;

  printWindow.document.open();
  printWindow.document.write(fullDoc);
  printWindow.document.close();

  // Wait for resources/styles to settle before triggering print dialog
  await new Promise((resolve) => setTimeout(resolve, 350));
  printWindow.focus();
  printWindow.print();

  return { ok: true, preview: true };
}

export async function listDesktopPrinters() {
  const hardware = await window.istore?.terminal?.getHardwareStatus?.();
  return (hardware?.printers || []).map((printer) => ({
    name: printer.name,
    displayName: printer.name,
    isDefault: printer.isDefault,
  }));
}

/** The till's own receipt while the server cannot be reached, in the same layout as the server's. */
export function buildOfflineReceiptHtml(sale, shop = {}) {
  const escape = (value) => String(value ?? "").replace(/[&<>"']/g, (character) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[character]
  ));
  const money = (value) => Number(value || 0).toLocaleString("en-LK", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const pair = (name, value) => (value ? `<div class="pair"><span>${escape(name)}</span><b>${escape(value)}</b></div>` : "");
  const rows = (sale.items || []).map((item) => (
    `<div class="line"><b>${escape(item.item_name)}</b>${item.discount_amount > 0 ? `<small>Was LKR ${money(item.original_unit_price)} each, discount LKR ${money(item.discount_amount)}</small>` : ""}<div class="pair"><span>Qty ${escape(item.quantity)}</span><span>${money(item.total)}</span></div></div>`
  )).join("");
  const contact = [shop.phone, shop.email].filter(Boolean).join(" · ");
  const method = String(sale.payment_method || "").replaceAll("_", " ");
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Receipt ${escape(sale.invoice_no)}</title>
<style>
@page{margin:0} *{box-sizing:border-box} body{margin:0 auto;padding:4mm;width:80mm;max-width:100%;color:#000;background:#fff;font:12px/1.4 Figtree,'Segoe UI','Noto Sans Sinhala','Noto Sans Tamil',Arial,sans-serif}
header{text-align:center;padding-bottom:8px;border-bottom:1px solid} h1{font-size:17px;margin:0} h2{font-size:14px;margin:0;padding:6px 0;text-align:center;border-bottom:1px solid}
.pair{display:flex;justify-content:space-between;gap:12px} .pair b{text-align:right;overflow-wrap:anywhere} .block{padding:8px 0;border-bottom:1px dashed}
.line{padding:6px 0;border-bottom:1px dotted;overflow-wrap:anywhere} small{display:block} .total{font-size:17px;font-weight:700;border-block:1px solid;margin:6px 0;padding:4px 0} footer{text-align:center;padding-top:8px}
</style></head><body>
<header>${shop.shopName ? `<h1>${escape(shop.shopName)}</h1>` : ""}${shop.address ? `<div>${escape(shop.address)}</div>` : ""}${contact ? `<div>${escape(contact)}</div>` : ""}</header>
<h2>Receipt</h2>
<div class="block">${pair("No.", sale.invoice_no)}${pair("Date", sale.created_at ? new Date(sale.created_at).toLocaleString() : "")}${pair("Payment", method.charAt(0).toUpperCase() + method.slice(1))}</div>
${rows}
<div class="pair" style="padding-top:6px"><span>Subtotal</span><span>${money(sale.subtotal)}</span></div>
<div class="pair total"><span>Total</span><span>LKR ${money(sale.total)}</span></div>
<footer>Saved offline. The shop can give you a full invoice later.</footer>
</body></html>`;
}

/** Prints an A4 page in the shop's own design, for figures the open screen already shows. */
export async function printSheet(sheet) {
  // Opened before the request, because browsers block a window that opens long after the click.
  const win = window.open("", "_blank");
  if (!win) throw new Error("The print window was blocked. Allow pop-ups and try again.");
  try {
    const { data } = await api.post("/print-center/sheet", sheet, { responseType: "text", transformResponse: [(body) => body] });
    return await printHtmlDocument(String(data || ""), { win });
  } catch (error) {
    win.close();
    throw error;
  }
}
