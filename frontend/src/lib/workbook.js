export async function createWorkbookBlob(header, body, sheetName = "Report") {
  const { default: WorkbookWorker } = await import("./workbook.worker.js?worker&inline");
  const worker = new WorkbookWorker();

  try {
    return await new Promise((resolve, reject) => {
      worker.onmessage = ({ data }) => {
        if (data.error) reject(new Error(data.error));
        else resolve(data.blob);
      };
      worker.onerror = (event) => reject(new Error(event.message || "Unable to generate workbook"));
      worker.onmessageerror = () => reject(new Error("Unable to read the generated workbook"));
      worker.postMessage({ header, body, sheetName });
    });
  } finally {
    worker.terminate();
  }
}
