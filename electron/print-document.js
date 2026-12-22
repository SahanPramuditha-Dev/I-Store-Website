"use strict";

const { BrowserWindow, dialog } = require("electron");
const fs = require("node:fs/promises");

async function printDocument(event, job, { mainWindow, isRendererUrl, selectPdfPath = dialog.showSaveDialog }) {
  if (event.sender !== mainWindow?.webContents || !event.senderFrame || event.senderFrame !== event.sender.mainFrame || !isRendererUrl(event.senderFrame.url)) {
    return { ok: false, error: "Unauthorized renderer" };
  }
  const { html, deviceName, pdf } = job || {};
  const pdfSizes = {
    a4: "A4",
    thermal_58: { width: 58 / 25.4, height: 200 / 25.4 },
    thermal_80: { width: 80 / 25.4, height: 200 / 25.4 },
    label_38x25: { width: 38 / 25.4, height: 25 / 25.4 },
    label_50x30: { width: 50 / 25.4, height: 30 / 25.4 },
  };
  const validDestination = pdf
    ? Object.hasOwn(pdfSizes, pdf.paper) && typeof pdf.filename === "string" && /^[a-zA-Z0-9_-]{1,120}\.pdf$/.test(pdf.filename)
    : typeof deviceName === "string" && Boolean(deviceName);
  if (typeof html !== "string" || !html || html.length > 4_000_000 || !validDestination) {
    return { ok: false, error: "Invalid print job" };
  }
  let printWindow;
  try {
    if (!pdf) {
      const printers = await event.sender.getPrintersAsync();
      if (!printers.some((printer) => printer.name === deviceName)) {
        return { ok: false, error: "Selected printer is unavailable" };
      }
    }
    printWindow = new BrowserWindow({
      show: false,
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false },
    });
    const contents = printWindow.webContents;
    contents.setWindowOpenHandler(() => ({ action: "deny" }));
    contents.on("will-navigate", (navigation) => navigation.preventDefault());
    const policy = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">`;
    const safeDocument = /<head\b[^>]*>/i.test(html)
      ? html.replace(/<head\b[^>]*>/i, `$&${policy}`)
      : `<!doctype html><head>${policy}</head>${html}`;
    await printWindow.loadURL(`data:text/html;base64,${Buffer.from(safeDocument, "utf8").toString("base64")}`);
    if (pdf) {
      const target = await selectPdfPath(mainWindow, {
        defaultPath: pdf.filename,
        filters: [{ name: "PDF document", extensions: ["pdf"] }],
      });
      if (target.canceled || !target.filePath) return { ok: false, cancelled: true };
      const data = await contents.printToPDF({
        pageSize: pdfSizes[pdf.paper],
        preferCSSPageSize: true,
        printBackground: true,
        margins: { top: 0, bottom: 0, left: 0, right: 0 },
      });
      await fs.writeFile(target.filePath, data);
      return { ok: true };
    }
    return await new Promise((resolve) => {
      contents.print({ silent: true, deviceName, printBackground: true }, (success, reason) => {
        resolve(success ? { ok: true } : { ok: false, error: reason || "Print submission failed" });
      });
    });
  } catch (error) {
    return { ok: false, error: error.message };
  } finally {
    if (printWindow && !printWindow.isDestroyed()) printWindow.destroy();
  }
}

module.exports = { printDocument };
