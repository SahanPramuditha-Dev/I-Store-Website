"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { app } = require("electron");

async function verifyPdfOutput() {
  const archive = path.resolve(__dirname, "../../dist-electron/win-unpacked/resources/app.asar");
  const { printDocument } = require(path.join(archive, "print-document.js"));
  const output = await fs.mkdtemp(path.join(os.tmpdir(), "estore-pdf-"));
  try {
    const frame = { url: "file:///estore/index.html" };
    const sender = { mainFrame: frame };
    const event = { sender, senderFrame: frame };
    const html = "<!doctype html><html><head><title>Test receipt</title></head><body><h1>E Store</h1><p>Sale total LKR 1,250.00</p></body></html>";
    const sizes = [["a4", 210, 297], ["thermal_58", 58, 200], ["thermal_80", 80, 200]];

    for (const [paper, width, height] of sizes) {
      const filename = `${paper}.pdf`;
      const filePath = path.join(output, filename);
      const result = await printDocument(event, { html, pdf: { paper, filename } }, {
        mainWindow: { webContents: sender },
        isRendererUrl: url => url === frame.url,
        selectPdfPath: async () => ({ canceled: false, filePath }),
      });
      assert.equal(result.ok, true, result.error);

      const pdf = await fs.readFile(filePath, "latin1");
      assert.ok(pdf.startsWith("%PDF-"), `${paper} output must be a PDF`);
      const box = pdf.match(/\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/);
      assert.ok(box, `${paper} page dimensions are missing`);
      const widthMm = Number(box[1]) * 25.4 / 72;
      const heightMm = Number(box[2]) * 25.4 / 72;
      assert.ok(Math.abs(widthMm - width) < 1 && Math.abs(heightMm - height) < 1,
        `${paper} expected ${width} × ${height} mm, got ${widthMm.toFixed(1)} × ${heightMm.toFixed(1)} mm`);
      console.log(`${paper}: page size verified`);
    }
  } finally {
    for (const file of ["a4.pdf", "thermal_58.pdf", "thermal_80.pdf"]) {
      await fs.rm(path.join(output, file), { force: true });
    }
    await fs.rmdir(output);
  }
}

app.disableHardwareAcceleration();
// Each print job closes its hidden window. Keep the test alive for every size.
app.on("window-all-closed", () => {});
const deadline = setTimeout(() => {
  console.error("Packaged PDF smoke test timed out");
  app.exit(1);
}, 45_000);
app.whenReady().then(verifyPdfOutput).then(() => {
  clearTimeout(deadline);
  app.exit(0);
}).catch(error => {
  clearTimeout(deadline);
  console.error(error);
  app.exit(1);
});
