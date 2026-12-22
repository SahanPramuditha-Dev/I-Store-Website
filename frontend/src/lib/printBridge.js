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

export function buildOfflineReceiptHtml(sale) {
  const escape = (value) => String(value ?? "").replace(/[&<>"']/g, (character) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[character]
  ));
  const money = (value) => Number(value || 0).toFixed(2);
  const rows = (sale.items || []).map((item) => (
    `<tr><td>${escape(item.item_name)}${item.discount_amount > 0 ? `<br><small>Original LKR ${money(item.original_unit_price)}/unit · Discount LKR ${money(item.discount_amount)}</small>` : ""}</td><td>${escape(item.quantity)}</td><td>${money(item.total)}</td></tr>`
  )).join("");
  const date = sale.created_at ? new Date(sale.created_at).toLocaleString() : "";
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Offline receipt</title>
<style>
@page{margin:4mm} body{font:12px monospace;width:70mm;max-width:100%;margin:auto;color:#000}
h1{font-size:16px;margin:0} table{width:100%;border-collapse:collapse} th,td{padding:4px 0;text-align:right}
td:first-child,th:first-child{text-align:left;overflow-wrap:anywhere} thead{border-bottom:1px solid}
.totals{text-align:right;border-top:1px solid}
</style></head><body>
<h1>Offline receipt</h1><p>${escape(sale.invoice_no)}<br>${escape(date)}<br>Saved offline</p>
<table><thead><tr><th>Item</th><th>Qty</th><th>LKR</th></tr></thead><tbody>${rows}</tbody></table>
<p class="totals">Subtotal LKR ${money(sale.subtotal)}<br><strong>Total LKR ${money(sale.total)}</strong></p>
<p>Payment method: ${escape(sale.payment_method)}</p>
</body></html>`;
}
