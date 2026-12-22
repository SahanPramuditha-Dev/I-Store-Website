const PRODUCT_CACHE_MAX_AGE = 24 * 60 * 60 * 1000;
const PRODUCT_CACHE_MAX_ENTRIES = 60;
const PRODUCT_CACHE_MAX_LENGTH = 750_000;

export function readPosStorage(key) {
  if (!key) return null;
  try {
    return JSON.parse(localStorage.getItem(key));
  } catch {
    return null;
  }
}

export function writePosStorage(key, value) {
  if (!key) return false;
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

function productEntries(key) {
  const entries = readPosStorage(key);
  if (!Array.isArray(entries)) return [];
  const oldest = Date.now() - PRODUCT_CACHE_MAX_AGE;
  return entries.filter((entry) => entry?.savedAt >= oldest);
}

export function readProductCache(key, entryKey) {
  return productEntries(key).find((entry) => entry.key === entryKey)?.value ?? null;
}

export function writeProductCache(key, entryKey, value) {
  if (!key) return;
  const entries = productEntries(key).filter((entry) => entry.key !== entryKey);
  if (value != null) entries.unshift({ key: entryKey, savedAt: Date.now(), value });
  entries.length = Math.min(entries.length, PRODUCT_CACHE_MAX_ENTRIES);
  while (entries.length && JSON.stringify(entries).length > PRODUCT_CACHE_MAX_LENGTH) {
    entries.pop();
  }
  writePosStorage(key, entries);
}

export function canUseProductCache(error) {
  const status = error.response?.status;
  return error.code === "ERR_NETWORK" || error.code === "ECONNABORTED" ||
    status === 408 || status >= 500;
}
