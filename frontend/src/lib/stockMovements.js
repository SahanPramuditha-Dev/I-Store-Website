/**
 * What each kind of stock movement means. Every screen that counts sales, repair use or
 * returns reads it from here, so a new kind only has to be added once.
 * "SALE", "OUT" and "REPAIR_CONSUME" are older names that can still be in a store's history.
 */
const LABELS = {
  SALE_OUT: "Sale", SALE: "Sale", OUT: "Sale", EXCHANGE_OUT: "Exchanged out",
  REPAIR_PART_USED: "Used in a repair", REPAIR_CONSUME: "Used in a repair", REPAIR_PART_RETURNED: "Back from a repair",
  IN: "Received", GRN: "Received", PURCHASE: "Received", GRN_CANCEL: "Receipt cancelled", OPENING_STOCK: "Opening stock",
  ADJUSTMENT: "Adjustment", VOID_REVERSAL: "Voided invoice", VOID_RETURN: "Voided invoice",
  RETURN_RESTOCK: "Returned to stock", RETURN: "Returned to stock", RETURN_DAMAGED: "Damaged return",
  TRANSFER_OUT: "Sent to a branch", TRANSFER_IN: "From a branch", TRADE_IN: "Trade-in",
  SUPPLIER_RETURN: "Returned to supplier", SUPPLIER_RETURN_DAMAGED: "Damaged, returned to supplier",
  RETURN_NO_STOCK_CHANGE: "Return, stock unchanged",
};
const SOLD = new Set(["SALE_OUT", "SALE", "OUT", "EXCHANGE_OUT"]);
const REPAIR_USE = new Set(["REPAIR_PART_USED", "REPAIR_CONSUME"]);
const RETURNS = new Set(["RETURN_RESTOCK", "RETURN", "RETURN_DAMAGED", "VOID_REVERSAL", "VOID_RETURN"]);

const kindOf = (type) => String(type || "").toUpperCase();

export const isSold = (type) => SOLD.has(kindOf(type));
/** Sold to a customer or used in a repair. */
export const isUsed = (type) => isSold(type) || REPAIR_USE.has(kindOf(type));
/** Came back from a customer, or its invoice was voided. */
export const isReturned = (type) => RETURNS.has(kindOf(type));
export const movementLabel = (type) => LABELS[kindOf(type)] || String(type || "Unknown");
/** How much the shelf quantity changed. A damaged return is recorded but never goes back on the shelf. */
export const stockChange = (row) => (["RETURN_DAMAGED", "SUPPLIER_RETURN_DAMAGED"].includes(kindOf(row.movement_type)) ? 0 : Number(row.quantity || 0));
