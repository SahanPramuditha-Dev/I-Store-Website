import { apiService } from "./apiService";
import { getAuthValue } from "./rbac";
import api from "./api";

const QUEUE_KEY = "istore_sync_events_queue";
const OFFLINE_SALES_KEY = "istore_offline_sales_queue";
const PRODUCTS_CACHE_KEY = "istore_products_offline_cache";
const TERMINAL_KEY = "estore_checkout_terminal";
const activeCheckouts = new Set();

export function checkoutScope() {
  try {
    const token = getAuthValue("token");
    const claims = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
    if (!Number.isInteger(claims.uid)) return null;
    return { organization_id: claims.org_id || 1, branch_id: claims.branch_id ?? null, cashier_id: claims.uid };
  } catch {
    return null;
  }
}

export async function checkoutTerminal() {
  const enrolled = await window.istore?.license?.getFingerprint?.().catch(() => null);
  if (enrolled) return String(enrolled);
  let id = localStorage.getItem(TERMINAL_KEY);
  if (!id) {
    id = makeCheckoutReference();
    localStorage.setItem(TERMINAL_KEY, id);
  }
  return id;
}

export function makeCheckoutReference() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, "0")).join("");
}

export function trackCheckout(invoice, active) {
  if (active) activeCheckouts.add(invoice);
  else {
    activeCheckouts.delete(invoice);
    window.dispatchEvent(new Event("estore-sync-updated"));
  }
}

export async function getWorkstationSales() {
  const scope = checkoutScope();
  if (!scope) return [];
  return (await offlineStorage.getPendingOfflineSales()).filter(sale =>
    (!sale.payload?.checkout_reference && sale.organization_id == null) ||
    (sale.organization_id === scope.organization_id && sale.branch_id === scope.branch_id && sale.cashier_id === scope.cashier_id)
  );
}

function lastSaleSyncKey(scope) {
  return `estore_last_sale_sync:${scope.organization_id}:${scope.branch_id ?? "org"}:${scope.cashier_id}`;
}

export function lastWorkstationSaleSync() {
  const scope = checkoutScope();
  return scope ? localStorage.getItem(lastSaleSyncKey(scope)) : null;
}

/**
 * Generates a receipt reference for an offline checkout.
 */
export const generateOfflineInvoiceNo = (branchCode = "BR01", deviceId = "POS01") => {
  const cleanBranch = (branchCode || "BR01").replace(/[^A-Z0-9]/gi, "").toUpperCase().slice(0, 4);
  const cleanDevice = (deviceId || "REG").replace(/[^A-Z0-9]/gi, "").toUpperCase().slice(0, 4);
  const timeCode = Date.now().toString(36).toUpperCase();
  const randCode = makeCheckoutReference().toUpperCase();
  return `INV-OFF-${cleanBranch}-${cleanDevice}-${timeCode}-${randCode}`;
};

/**
 * IndexedDB Wrapper for high-volume offline storage with localStorage fallback
 */
class OfflineStorageEngine {
  constructor() {
    this.dbName = "istore_offline_db";
    this.dbVersion = 1;
    this.db = null;
    this._initPromise = this._initDb();
  }

  async _initDb() {
    if (typeof window === "undefined" || !window.indexedDB) return null;
    return new Promise((resolve) => {
      const request = indexedDB.open(this.dbName, this.dbVersion);
      request.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains("offline_sales")) {
          db.createObjectStore("offline_sales", { keyPath: "offline_invoice_no" });
        }
        if (!db.objectStoreNames.contains("products_cache")) {
          db.createObjectStore("products_cache", { keyPath: "id" });
        }
      };
      request.onsuccess = (e) => {
        this.db = e.target.result;
        resolve(this.db);
      };
      request.onerror = () => resolve(null);
    });
  }

  async saveOfflineSale(sale) {
    await this._initPromise;
    if (this.db) {
      return new Promise((resolve) => {
        try {
          const tx = this.db.transaction("offline_sales", "readwrite");
          const store = tx.objectStore("offline_sales");
          store.put(sale);
          tx.oncomplete = () => resolve(true);
          tx.onerror = () => resolve(false);
          tx.onabort = () => resolve(false);
        } catch {
          resolve(false);
        }
      });
    } else {
      // LocalStorage Fallback
      try {
        const queue = JSON.parse(localStorage.getItem(OFFLINE_SALES_KEY)) || [];
        const index = queue.findIndex((row) => row.offline_invoice_no === sale.offline_invoice_no);
        if (index < 0) queue.push(sale);
        else queue[index] = sale;
        localStorage.setItem(OFFLINE_SALES_KEY, JSON.stringify(queue));
        return true;
      } catch {
        return false;
      }
    }
  }

  async getPendingOfflineSales() {
    await this._initPromise;
    if (this.db) {
      return new Promise((resolve) => {
        try {
          const tx = this.db.transaction("offline_sales", "readonly");
          const store = tx.objectStore("offline_sales");
          const request = store.getAll();
          request.onsuccess = () => resolve(request.result || []);
          request.onerror = () => resolve([]);
        } catch {
          resolve([]);
        }
      });
    } else {
      try {
        return JSON.parse(localStorage.getItem(OFFLINE_SALES_KEY)) || [];
      } catch {
        return [];
      }
    }
  }

  async removeOfflineSale(invoiceNo) {
    await this._initPromise;
    if (this.db) {
      return new Promise((resolve) => {
        try {
          const tx = this.db.transaction("offline_sales", "readwrite");
          const store = tx.objectStore("offline_sales");
          store.delete(invoiceNo);
          tx.oncomplete = () => resolve(true);
          tx.onerror = () => resolve(false);
          tx.onabort = () => resolve(false);
        } catch {
          resolve(false);
        }
      });
    } else {
      try {
        let queue = JSON.parse(localStorage.getItem(OFFLINE_SALES_KEY)) || [];
        queue = queue.filter((s) => s.offline_invoice_no !== invoiceNo);
        localStorage.setItem(OFFLINE_SALES_KEY, JSON.stringify(queue));
        return true;
      } catch {
        return false;
      }
    }
  }

  async cacheProducts(products) {
    if (!Array.isArray(products)) return;
    try {
      localStorage.setItem(PRODUCTS_CACHE_KEY, JSON.stringify(products.slice(0, 1000)));
    } catch {
      // Ignore quota exceeded
    }
  }

  getCachedProducts() {
    try {
      return JSON.parse(localStorage.getItem(PRODUCTS_CACHE_KEY)) || [];
    } catch {
      return [];
    }
  }
}

export const offlineStorage = new OfflineStorageEngine();

let inFlightSync;

export const syncQueue = {
  getQueue: () => {
    try {
      return JSON.parse(localStorage.getItem(QUEUE_KEY)) || [];
    } catch {
      return [];
    }
  },

  saveQueue: (queue) => {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(queue));
  },

  enqueue: (eventType, payload) => {
    const queue = syncQueue.getQueue();
    const event = {
      id: `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
      type: eventType,
      payload,
      timestamp: new Date().toISOString(),
      attempts: 0,
    };
    queue.push(event);
    syncQueue.saveQueue(queue);

    if (navigator.onLine) {
      syncQueue.processQueue();
    }
  },

  processQueue: () => {
    if (!inFlightSync) {
      inFlightSync = processPendingSync().finally(() => {
        inFlightSync = undefined;
        window.dispatchEvent(new Event("estore-sync-updated"));
      });
    }
    return inFlightSync;
  },
};

async function processPendingSync() {
  if (!navigator.onLine) return { success: false, reason: "offline" };
  if (!getAuthValue("token")) return { success: false, reason: "signed_out", syncedCount: 0 };
  let totalSynced = 0;
  let attemptedFailures = 0;
  const scope = checkoutScope();
  const pendingSales = (await getWorkstationSales()).filter(sale => !activeCheckouts.has(sale.offline_invoice_no));

  for (let offset = 0; offset < pendingSales.length; offset += 100) {
    const batch = pendingSales.slice(offset, offset + 100);
    const byInvoice = new Map(batch.map((sale) => [sale.offline_invoice_no, sale]));
    try {
      const { data } = await api.post("/pos/checkout/batch-sync", {
        sales: batch.map((sale) => ({
          offline_invoice_no: sale.offline_invoice_no,
          checkout_payload: sale.payload,
          offline_created_at: sale.created_at,
          terminal_id: sale.terminal_id,
          organization_id: sale.organization_id,
          branch_id: sale.branch_id,
          cashier_id: sale.cashier_id,
          prefer_online_invoice: sale.prefer_online_invoice,
        })),
      });
      for (const result of data?.results || []) {
        const sale = byInvoice.get(result.offline_invoice_no);
        if (!sale) continue;
        byInvoice.delete(result.offline_invoice_no);
        if (result.status === "synced" || result.status === "already_synced") {
          if (await offlineStorage.removeOfflineSale(result.offline_invoice_no)) {
            totalSynced += 1;
            if (scope) localStorage.setItem(lastSaleSyncKey(scope), new Date().toISOString());
          }
          else attemptedFailures += 1;
        } else {
          await offlineStorage.saveOfflineSale({ ...sale, sync_error: result.error || "Checkout could not be synced" });
          attemptedFailures += 1;
        }
      }
      attemptedFailures += byInvoice.size;
    } catch (error) {
      const message = error.userMessage || error.message || "Sync request failed";
      for (const sale of batch) {
        await offlineStorage.saveOfflineSale({ ...sale, sync_error: message });
      }
      attemptedFailures += batch.length;
      break;
    }
  }

  // 2. Process General CRUD Events
  const queue = syncQueue.getQueue();
  if (queue.length === 0) return { success: attemptedFailures === 0, syncedCount: totalSynced };

  const remaining = [];
  for (const event of queue) {
    if (event.requires_review) {
      remaining.push(event);
      continue;
    }
    event.attempts = Number(event.attempts || 0) + 1;
    let success = false;
    try {
      if (event.type === "sale_created") {
        const endpoint = event.payload.endpoint || "/pos/checkout";
        await api.post(endpoint, event.payload.payload);
        success = true;
      } else if (event.type === "inventory_created") {
        await apiService.inventory.create(event.payload);
        success = true;
      } else if (event.type === "inventory_updated") {
        await apiService.inventory.update(event.payload.id, event.payload.data);
        success = true;
      } else if (event.type === "repair_created") {
        await apiService.repairs.create(event.payload);
        success = true;
      } else if (event.type === "repair_updated") {
        await apiService.repairs.update(event.payload.id, event.payload.data);
        success = true;
      } else if (event.type === "customer_created") {
        await apiService.customers.create(event.payload);
        success = true;
      }
    } catch (err) {
      const status = err?.response?.status;
      event.sync_error = err.userMessage || err.message || "Sync request failed";
      event.requires_review = status === 400 || status === 403 || event.attempts > 5;
    }

    if (success) {
      totalSynced += 1;
    } else {
      remaining.push(event);
    }
  }

  const processedIds = new Set(queue.map((event) => event.id));
  const added = syncQueue.getQueue().filter((event) => !processedIds.has(event.id));
  syncQueue.saveQueue([...remaining, ...added]);
  return { success: attemptedFailures === 0 && remaining.length === 0, syncedCount: totalSynced };
}

// Periodic Background Sync Worker (every 60 seconds when online)
if (typeof window !== "undefined" && !window.__istore_sync_worker_started) {
  window.__istore_sync_worker_started = true;
  setInterval(() => {
    if (navigator.onLine) {
      syncQueue.processQueue();
    }
  }, 60 * 1000);

  window.addEventListener("online", () => {
    syncQueue.processQueue();
  });
}
