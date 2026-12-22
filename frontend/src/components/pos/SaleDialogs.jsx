import { useState } from "react";
import { Link } from "react-router-dom";
import { CheckCircle2, Clock, CornerUpLeft, Eye, MessageCircle, Printer, XCircle } from "lucide-react";
import AppModal from "../layout/AppModal";
import { Input, Select } from "../UI";

const amount = (value) => `LKR ${Number(value || 0).toLocaleString("en-LK", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Sells something that is not in the product list, and can save it there too. */
export function ManualItemDialog({ open, onClose, form, onChange, onSubmit, saving, canSave, categories, nameRef }) {
  const field = (name, label, props) => (
    <label className="block min-w-0 text-sm font-medium text-token-text-primary">{label}
      <Input className="mt-1.5 w-full" name={name} value={form[name]} onChange={onChange} {...props} />
    </label>
  );
  return (
    <AppModal open={open} onClose={onClose} title="Sell another item" panelClassName="!max-w-md">
      <form className="space-y-4 p-5" onSubmit={(event) => { event.preventDefault(); onSubmit("temporary"); }}>
        {field("name", "What is it?", { ref: nameRef, "data-modal-initial-focus": true, required: true, maxLength: 200 })}
        <div className="grid grid-cols-2 gap-3">
          {field("sale_price", "Price each (LKR)", { type: "number", required: true, min: 0, step: "0.01" })}
          {field("quantity", "Quantity", { type: "number", required: true, min: 1, step: 1 })}
        </div>
        {canSave && (
          <details className="rounded-xl border border-token-border-subtle p-3 dark:border-white/10">
            <summary className="cursor-pointer text-sm font-medium">Also keep it as a product</summary>
            <div className="mt-3 space-y-3">
              <label className="block text-sm font-medium text-token-text-primary">Category
                <Select aria-label="Category" name="category" value={form.category} onChange={onChange}>
                  {categories.map((category) => <option key={category}>{category}</option>)}
                </Select>
              </label>
              <div className="grid grid-cols-2 gap-3">
                {field("sku", "SKU")}
                {field("cost_price", "Cost each (LKR)", { type: "number", min: 0, step: "0.01" })}
              </div>
              <div className="flex flex-wrap gap-2">
                <button type="button" className="btn btn-secondary btn-sm" disabled={saving} onClick={(event) => { if (event.currentTarget.form.reportValidity()) onSubmit("inventory"); }}>Save as a product</button>
                <button type="button" className="btn btn-secondary btn-sm" disabled={saving} onClick={(event) => { if (event.currentTarget.form.reportValidity()) onSubmit("draft"); }}>Save as a draft</button>
              </div>
            </div>
          </details>
        )}
        <button type="submit" className="btn btn-primary min-h-11 w-full" disabled={saving}>Add to the sale</button>
      </form>
    </AppModal>
  );
}

export function HeldSalesDialog({ open, onClose, sales, onResume }) {
  return (
    <AppModal open={open} onClose={onClose} title="Sales on hold" panelClassName="!max-w-lg">
      <div className="max-h-[60vh] space-y-2 overflow-y-auto p-4">
        {!sales.length && <p className="py-8 text-center text-sm text-token-text-secondary">No sales on hold. Use Hold to put a sale aside and serve the next customer.</p>}
        {sales.map((sale) => {
          const lines = sale.cart || [];
          const total = lines.reduce((sum, line) => sum + (Number(line.price || 0) - Number(line.unitDiscount || 0)) * Number(line.quantity || 0), 0);
          return (
            <button key={sale.token} type="button" onClick={() => onResume(sale.token)} className="block w-full rounded-xl border border-token-border-subtle p-3 text-left hover:border-indigo-400 dark:border-white/10">
              <span className="flex justify-between gap-3 font-semibold text-token-text-primary"><span className="truncate">{sale.label || lines.map((line) => line.name).join(", ") || sale.token}</span><span className="shrink-0 tabular-nums">{amount(total)}</span></span>
              <span className="mt-1 block text-sm text-token-text-secondary">{new Date(sale.created_at).toLocaleString()}{sale.server_backed ? "" : ", kept on this computer only"}</span>
            </button>
          );
        })}
      </div>
    </AppModal>
  );
}

export function RecentSalesDialog({ open, onClose, sales, onView, onPrint, onSend, onReturn, onVoid }) {
  const [search, setSearch] = useState("");
  const wanted = search.trim().toLowerCase();
  const rows = sales.filter((sale) => !wanted || `${sale.invoice_no} ${sale.customer?.name || sale.customer_name || ""}`.toLowerCase().includes(wanted));
  const sum = (returned) => sales.filter((sale) => !sale.is_voided && Boolean(sale.is_return) === returned).reduce((all, sale) => all + Math.abs(Number(sale.total || 0)), 0);
  const actions = [["Open", Eye, onView], ["Print", Printer, onPrint], ["Send", MessageCircle, onSend], ["Return", CornerUpLeft, onReturn], ["Void", XCircle, onVoid]];
  return (
    <AppModal open={open} onClose={onClose} title="Sales today" panelClassName="!max-w-2xl">
      <div className="space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Input className="min-w-[200px] flex-1" aria-label="Find a sale from today" placeholder="Invoice number or customer" value={search} onChange={(event) => setSearch(event.target.value)} />
          <p className="text-sm text-token-text-secondary">Sold <strong className="tabular-nums text-token-text-primary">{amount(sum(false))}</strong>{sum(true) > 0 && <>, returned <strong className="tabular-nums text-token-text-primary">{amount(sum(true))}</strong></>}</p>
        </div>
        <ul className="max-h-[55vh] divide-y divide-token-border-subtle overflow-y-auto dark:divide-white/10">
          {!rows.length && <li className="py-8 text-center text-sm text-token-text-secondary">{wanted ? "No sale matches." : "No sales yet today."}</li>}
          {rows.map((sale) => (
            <li key={sale.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
              <span className="min-w-0">
                <span className="block font-semibold text-token-text-primary">{sale.invoice_no}</span>
                <span className="text-sm text-token-text-secondary">{new Date(sale.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}, {sale.customer?.name || sale.customer_name || "Walk-in customer"}, {sale.payment_method}</span>
              </span>
              <span className="ml-auto font-semibold tabular-nums text-token-text-primary">{amount(sale.total)}</span>
              {sale.is_voided || sale.is_return ? (
                <span className="rounded-full bg-surface-ground px-3 py-1 text-sm text-token-text-secondary">{sale.is_voided ? "Voided" : "Return"}</span>
              ) : (
                <span className="flex">
                  {actions.map(([label, Icon, run]) => (
                    <button key={label} type="button" title={label} aria-label={`${label} ${sale.invoice_no}`} onClick={() => run(sale)} className="grid size-10 place-items-center rounded-lg text-token-text-secondary hover:bg-indigo-50 hover:text-indigo-700 dark:hover:bg-white/10 dark:hover:text-indigo-200"><Icon size={17} /></button>
                  ))}
                </span>
              )}
            </li>
          ))}
        </ul>
      </div>
    </AppModal>
  );
}

const DONE = {
  refund: ["Refund saved", "The stock is updated.", "Refunded"],
  store_credit: ["Store credit given", "It is saved for the customer.", "Credit"],
  exchange: ["Exchange saved", "The return and the new invoice are saved together.", "New invoice"],
};

export function SaleDoneDialog({ sale, open, onClose, onPrint, onSend, onView, onInstalments, autoPrint, onAutoPrint }) {
  if (!sale) return null;
  const waiting = sale.is_offline || sale.awaiting_confirmation || sale.pendingTransfer;
  const [title, text, totalLabel] = sale.awaiting_confirmation ? ["Checking the sale", "The answer from the server was cut off. Do not take the payment again.", "Total"]
    : sale.is_offline ? ["Saved on this computer", "It is sent when the server can be reached.", "Total"]
      : sale.pendingTransfer ? ["Waiting for the transfer", "Check that the money has arrived before you mark it as received.", "Total"]
        : DONE[sale.completed] || ["Sale completed", "", "Total"];
  const Icon = waiting ? Clock : CheckCircle2;
  return (
    <AppModal open={open} onClose={onClose} title={title} panelClassName="!max-w-md"
      footer={<button type="button" className="btn btn-primary min-h-12 w-full" data-modal-initial-focus onClick={onClose}>New sale</button>}>
      <div className="space-y-4 p-5">
        <div className="text-center">
          <Icon size={44} aria-hidden="true" className={`mx-auto ${waiting ? "text-amber-600 dark:text-amber-300" : "text-emerald-600 dark:text-emerald-300"}`} />
          {text && <p className="mt-2 text-sm text-token-text-secondary">{text}</p>}
          {sale.change > 0 ? (
            <>
              <p className="mt-3 text-sm text-token-text-secondary">Change to give</p>
              <p className="text-3xl font-bold tabular-nums text-token-text-primary">{amount(sale.change)}</p>
            </>
          ) : null}
        </div>
        <dl className="divide-y divide-token-border-subtle rounded-xl border border-token-border-subtle px-3 text-sm dark:divide-white/10 dark:border-white/10 [&>div]:flex [&>div]:justify-between [&>div]:gap-3 [&>div]:py-2.5 [&_dd]:text-right [&_dd]:font-semibold [&_dd]:text-token-text-primary [&_dt]:text-token-text-secondary">
          <div><dt>Invoice</dt><dd>{sale.invoice_no || sale.sale_id || sale.id}</dd></div>
          <div><dt>Customer</dt><dd>{sale.customer_name || sale.customer?.name || "Walk-in customer"}</dd></div>
          <div><dt>{totalLabel}</dt><dd className="tabular-nums">{amount(sale.total ?? sale.grand_total)}</dd></div>
        </dl>
        {sale.is_offline ? (
          <div className="flex flex-wrap gap-2">
            {!sale.awaiting_confirmation && <button type="button" className="btn btn-secondary min-h-11 flex-1" onClick={onPrint}><Printer size={16} /> Print</button>}
            <Link className="btn btn-secondary min-h-11 flex-1" to="/sync-recovery">Check waiting sales</Link>
          </div>
        ) : (
          <div className="grid grid-cols-3 gap-2">
            <button type="button" className="btn btn-secondary min-h-11" onClick={onPrint}><Printer size={16} aria-hidden="true" /> Print</button>
            <button type="button" className="btn btn-secondary min-h-11" onClick={onSend}><MessageCircle size={16} aria-hidden="true" /> Send</button>
            <button type="button" className="btn btn-secondary min-h-11" onClick={onView}><Eye size={16} aria-hidden="true" /> Open</button>
          </div>
        )}
        {sale.balance_due > 0 && !waiting && (
          <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-center text-sm text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-100">
            <strong className="tabular-nums">{amount(sale.balance_due)}</strong> is still owed.
            <button type="button" className="btn btn-secondary btn-sm ml-2" onClick={onInstalments}>Plan instalments</button>
          </div>
        )}
        <label className="flex items-center justify-center gap-2 text-sm text-token-text-secondary">
          <input type="checkbox" checked={autoPrint} onChange={(event) => onAutoPrint(event.target.checked)} /> Print every receipt without asking
        </label>
      </div>
    </AppModal>
  );
}
