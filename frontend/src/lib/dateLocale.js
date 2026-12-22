// Makes every date and time in the app follow the store's own format.
// Pages call toLocaleDateString() and friends without a language, which would
// otherwise use whatever language the browser happens to be set to.
// Loaded first in main.jsx.

const KEY = "estore.dateDisplay";
const LOCALES = { "DD/MM/YYYY": "en-GB", "MM/DD/YYYY": "en-US", "YYYY-MM-DD": "en-CA" };

function read() {
  try {
    return JSON.parse(localStorage.getItem(KEY)) || {};
  } catch {
    return {};
  }
}

let display = read();

/** Saves the store's date and time format. Returns true when it changed. */
export function setDateDisplay({ date_format, time_format } = {}) {
  const next = { date_format: date_format || "DD/MM/YYYY", time_format: time_format || "12-hour" };
  const changed = next.date_format !== (display.date_format || "DD/MM/YYYY") || next.time_format !== (display.time_format || "12-hour");
  display = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // Private windows can refuse storage; the format still applies until the page closes.
  }
  return changed;
}

export const dateLocale = () => LOCALES[display.date_format] || "en-GB";

const noLanguage = (locales) => locales === undefined || (Array.isArray(locales) && locales.length === 0);

for (const name of ["toLocaleString", "toLocaleDateString", "toLocaleTimeString"]) {
  const original = Date.prototype[name];
  Date.prototype[name] = function storeFormat(locales, options) {
    if (!noLanguage(locales)) return original.call(this, locales, options);
    const showsTime = name === "toLocaleTimeString" || options?.hour || options?.timeStyle || (name === "toLocaleString" && !options);
    const settings = showsTime ? { hourCycle: display.time_format === "24-hour" ? "h23" : "h12", ...options } : options;
    return original.call(this, dateLocale(), settings);
  };
}
