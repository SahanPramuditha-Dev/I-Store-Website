import { useEffect, useState } from "react";
import api from "../lib/api";
import { getAuthValue } from "../lib/rbac";

const STORE_KEY = "estore_shop_rules";
export const DEFAULT_SHOP_RULES = {
  payment_methods: { cash: true, card: true, bank_transfer: true },
  split_payments: true,
  default_payment_method: "Cash",
  opening_float: 5000,
  tax: { charge_at_till: false, name: "Tax", rate_percent: 0, products: true, repairs: true },
  low_stock_default: 5,
  slow_stock_days: 90,
  receipt_reference_above: 0,
  expense_categories: [],
  repair_categories: [],
  device_brands: [],
  dashboard_range: "7d",
  show_product_images: true,
  show_stock: true,
  show_customer_balance: true,
};

const merge = (rules) => ({ ...DEFAULT_SHOP_RULES, ...rules });

function readSaved() {
  try {
    return merge(JSON.parse(localStorage.getItem(STORE_KEY)));
  } catch {
    return DEFAULT_SHOP_RULES;
  }
}

/** The choices from Settings that screens need. The last copy is kept, so the till follows them offline too. */
export function useShopRules() {
  const [rules, setRules] = useState(readSaved);
  useEffect(() => {
    if (!getAuthValue("token")) return undefined;
    let active = true;
    api.get("/settings/shop-rules").then(({ data }) => {
      localStorage.setItem(STORE_KEY, JSON.stringify(data));
      if (active) setRules(merge(data));
    }).catch(() => {});
    return () => { active = false; };
  }, []);
  return rules;
}

const PRODUCT_LINES = new Set(["product", "manual_product", "part", "accessory"]);

/** Tax added on top of the sale. An order discount is shared over all lines, so it lowers the taxed amount too. */
export function saleTax(tax, lines, subtotal, discount) {
  if (!tax.charge_at_till || !(tax.rate_percent > 0) || !(subtotal > 0)) return 0;
  const taxable = lines.reduce((sum, line) => {
    const type = line.line_type || (line.is_labor ? "labor" : "product");
    return (PRODUCT_LINES.has(type) ? tax.products : tax.repairs)
      ? sum + line.quantity * (line.price - (line.unitDiscount || 0)) : sum;
  }, 0);
  const share = Math.max(0, (subtotal - discount) / subtotal);
  return Math.round((taxable * share * tax.rate_percent) / 100 * 100) / 100;
}
