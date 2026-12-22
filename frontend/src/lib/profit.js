/**
 * Helpers for the rows of `/reports/profit`. The server works out income, cost and
 * profit for each shop day; screens only add days together, so every report agrees.
 */
const EMPTY = {
  product_income: 0, repair_income: 0, refunds: 0, points_used: 0, income: 0, tax: 0,
  product_cost: 0, repair_cost: 0, cost_returned: 0, cost: 0,
  gross_profit: 0, expenses: 0, pending_expenses: 0, profit: 0,
};
const NAMES = Object.keys(EMPTY);

const add = (total, day) => {
  NAMES.forEach((name) => { total[name] += Number(day[name] || 0); });
  return total;
};

/** Adds up the days from `from` to `to`, both included. Dates are "2026-12-22" text. */
export function sumDays(days, from = "", to = "9999") {
  return (days || []).filter((day) => day.date >= from && day.date <= to).reduce(add, { ...EMPTY });
}

/** Totals keyed by whatever `keyOf` returns for a day, for example its month. */
export function groupDays(days, keyOf) {
  const groups = {};
  (days || []).forEach((day) => {
    const key = keyOf(day.date);
    groups[key] = add(groups[key] || { ...EMPTY }, day);
  });
  return groups;
}

export const monthOf = (date) => date.slice(0, 7);

export const marginOf = (row) => (row.income > 0 ? (row.profit / row.income) * 100 : 0);
