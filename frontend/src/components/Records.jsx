import { useEffect, useId, useState } from "react";
import { Plus, Search, UserRound, X } from "lucide-react";
import api from "../lib/api";
import { formatLkr } from "../config/chartTheme";
import { AppTableEmptyRow, AppTableHead, AppTableShell, Button, ErrorState, Input, Loading, PageHeader } from "./UI";
import CustomerPicker from "./pos/CustomerPicker";

const PAGE_SIZE = 25;

/** A page with one list: totals, a state switch, search and a table. `columns` are [heading, cell(row), isNumber]. */
export function RecordsPage({ title, createLabel, onCreate, facts, views, viewOf, searchOf, source, columns, onOpen, emptyTitle, emptyText, children }) {
  const { data: rows, loading, error, refresh } = source;
  const [view, setView] = useState("all");
  const [text, setText] = useState("");
  const [page, setPage] = useState(1);
  const wanted = text.trim().toLowerCase();
  const found = (rows || []).filter((row) => !wanted || searchOf(row).toLowerCase().includes(wanted));
  const shown = found.filter((row) => view === "all" || viewOf(row) === view);
  const lastPage = Math.max(1, Math.ceil(shown.length / PAGE_SIZE));
  const current = Math.min(page, lastPage);

  return (
    <div className="app-page-shell gap-4">
      <PageHeader title={title} action={onCreate && <Button size="sm" onClick={onCreate}><Plus size={15} aria-hidden="true" /> {createLabel}</Button>} />
      <dl className="es-facts">{facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      <section className="es-card es-list" aria-label={title}>
        <div className="es-filters">
          <div className="es-segment" role="group" aria-label="Show">
            {[["all", "All"], ...views].map(([id, label]) => (
              <button key={id} type="button" aria-pressed={view === id} onClick={() => { setView(id); setPage(1); }}>
                {label} <small>{id === "all" ? found.length : found.filter((row) => viewOf(row) === id).length}</small>
              </button>
            ))}
          </div>
          <span className="es-search">
            <Search size={16} aria-hidden="true" />
            <input type="search" className="field" value={text} onChange={(event) => { setText(event.target.value); setPage(1); }} aria-label="Search" placeholder="Number, name or phone" />
          </span>
        </div>
        {error ? <ErrorState text="The list could not be loaded." action={<Button size="sm" onClick={refresh}>Try again</Button>} />
          : loading && !rows ? <Loading /> : (
            <AppTableShell minWidth={820} aria-label={title}>
              <AppTableHead><tr>{columns.map(([label, , number]) => <th key={label} className={number ? "es-num" : ""}>{label}</th>)}</tr></AppTableHead>
              <tbody>
                {shown.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE).map((row) => (
                  <tr key={row.id}>
                    {columns.map(([label, cell, number], index) => (
                      <td key={label} className={number ? "es-num" : ""}>
                        {index ? cell(row) : <button type="button" className="es-link" onClick={() => onOpen(row)}>{cell(row)}</button>}
                      </td>
                    ))}
                  </tr>
                ))}
                {!shown.length && <AppTableEmptyRow colSpan={columns.length} title={rows?.length ? "Nothing matches" : emptyTitle} text={rows?.length ? "Change the search or the filter." : emptyText} />}
              </tbody>
            </AppTableShell>
          )}
        {shown.length > PAGE_SIZE && (
          <nav className="es-pager" aria-label="Pages">
            <span>{(current - 1) * PAGE_SIZE + 1} to {Math.min(current * PAGE_SIZE, shown.length)} of {shown.length}</span>
            <Button size="sm" variant="secondary" disabled={current <= 1} onClick={() => setPage(current - 1)}>Previous</Button>
            <Button size="sm" variant="secondary" disabled={current >= lastPage} onClick={() => setPage(current + 1)}>Next</Button>
          </nav>
        )}
      </section>
      {children}
    </div>
  );
}

/** A labelled input. Pass children to use something other than a text box. */
export function Field({ label, hint, wide, children, ...input }) {
  return (
    <label className={`block min-w-0 text-sm font-medium text-token-text-primary${wide ? " sm:col-span-2" : ""}`}>
      {label}
      <span className="mt-1.5 block">{children || <Input className="w-full" {...input} />}</span>
      {hint && <span className="mt-1 block text-xs font-normal text-token-text-secondary">{hint}</span>}
    </label>
  );
}

/** The facts of one record, in a detail window. */
export function Facts({ rows }) {
  return (
    <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
      {rows.filter(([, value]) => value).map(([label, value]) => (
        <div key={label} className="min-w-0"><dt className="text-token-text-secondary">{label}</dt><dd className="mt-0.5 break-words font-medium text-token-text-primary">{value}</dd></div>
      ))}
    </dl>
  );
}

export function LineTable({ columns, rows }) {
  return (
    <div className="overflow-x-auto rounded-xl border border-token-border-subtle dark:border-white/10">
      <table className="w-full text-sm [&_td]:px-3 [&_td]:py-2 [&_th]:px-3 [&_th]:py-2 [&_tr+tr]:border-t [&_tr]:border-token-border-subtle dark:[&_tr]:border-white/10">
        <thead className="bg-surface-ground text-token-text-secondary"><tr>{columns.map((name, index) => <th key={name} className={`font-medium ${index ? "text-right" : "text-left"}`}>{name}</th>)}</tr></thead>
        <tbody>{rows.map((row, index) => <tr key={index}>{row.map((cell, place) => <td key={place} className={place ? "whitespace-nowrap text-right tabular-nums" : ""}>{cell}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

export function CustomerField({ customer, onSelect, required }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="text-sm font-medium text-token-text-primary sm:col-span-2">
      Customer{required ? "" : " (optional)"}
      <span className="mt-1.5 flex items-center gap-2">
        <button type="button" className="field flex min-h-10 flex-1 items-center gap-2 text-left font-normal" onClick={() => setOpen(true)}>
          <UserRound size={16} aria-hidden="true" /> {customer ? `${customer.name}${customer.phone ? `, ${customer.phone}` : ""}` : "Choose a customer"}
        </button>
        {customer && <Button type="button" size="sm" variant="ghost" aria-label="Remove the customer" onClick={() => onSelect(null)}><X size={15} /></Button>}
      </span>
      {open && <CustomerPicker selectedId={customer ? String(customer.id) : ""} onClose={() => setOpen(false)}
        onSelect={(row) => { onSelect(row?.id ? row : null); setOpen(false); }} />}
    </div>
  );
}

/** Finds a product by name, SKU or barcode. Enter takes the only match, so a scanner works too. */
export function ProductSearch({ url, onPick, describe, disabled }) {
  const [text, setText] = useState("");
  const [rows, setRows] = useState(null);
  const listId = useId();
  const term = text.trim();
  useEffect(() => {
    if (!term) return undefined;
    let active = true;
    const timer = setTimeout(() => {
      api.get(url, { params: { q: term } }).then(({ data }) => active && setRows(data.slice(0, 12))).catch(() => active && setRows([]));
    }, 180);
    return () => { active = false; clearTimeout(timer); };
  }, [term, url]);
  const pick = (row) => { onPick(row); setText(""); setRows(null); };
  return (
    <div className="relative">
      <Input className="w-full" type="search" role="combobox" aria-expanded={Boolean(term && rows)} aria-controls={listId} aria-label="Add a product"
        placeholder="Add a product: scan it, or type its name" disabled={disabled} value={text}
        onChange={(event) => { setText(event.target.value); setRows(null); }}
        onKeyDown={async (event) => {
          if (event.key !== "Enter" || !term) return;
          event.preventDefault();
          const { data } = rows ? { data: rows } : await api.get(url, { params: { q: term } }).catch(() => ({ data: [] }));
          if (data.length === 1) pick(data[0]); else setRows(data);
        }} />
      {term && rows && (
        <ul id={listId} className="absolute inset-x-0 z-20 mt-1 max-h-64 overflow-y-auto rounded-xl border border-token-border-subtle bg-surface-card p-1 shadow-lg dark:border-white/10">
          {rows.map((row) => (
            <li key={row.id}><button type="button" className="flex w-full justify-between gap-3 rounded-lg px-3 py-2 text-left text-sm hover:bg-indigo-50 dark:hover:bg-white/10" onClick={() => pick(row)}>
              <span className="min-w-0"><span className="block truncate font-medium text-token-text-primary">{row.name}</span><span className="text-xs text-token-text-secondary">{row.sku}</span></span>
              <span className="shrink-0 text-token-text-secondary">{describe(row)}</span>
            </button></li>
          ))}
          {!rows.length && <li className="px-3 py-2 text-sm text-token-text-secondary">No product found.</li>}
        </ul>
      )}
    </div>
  );
}

const freeOf = (line) => (line.from_damaged ? line.product.damaged : line.product.free);

/** Products and quantities that leave the branch. `withCost` adds the cost and a choice for damaged goods. */
export function StockLines({ lines, onChange, withCost = false }) {
  const update = (index, changes) => onChange(lines.map((line, place) => (place === index ? { ...line, ...changes } : line)));
  const add = (product) => {
    if (lines.some((line) => line.product.id === product.id)) return;
    onChange([...lines, { product, quantity: 1, unit_cost: product.cost_price, from_damaged: withCost && !product.free && product.damaged > 0, serial_ids: [] }]);
  };
  return (
    <div className="space-y-3">
      <ProductSearch url="/stock-out/products" onPick={add} describe={(row) => `${row.free} in stock${withCost && row.damaged ? `, ${row.damaged} damaged` : ""}`} />
      {lines.map((line, index) => {
        const serials = line.product.serials.filter((row) => row.status === (line.from_damaged ? "damaged" : "in_stock"));
        return (
          <div key={line.product.id} className="rounded-xl border border-token-border-subtle p-3 text-sm dark:border-white/10">
            <div className="flex flex-wrap items-center gap-2">
              <span className="min-w-[140px] flex-1"><strong className="block text-token-text-primary">{line.product.name}</strong><span className="text-token-text-secondary">{freeOf(line)} {line.from_damaged ? "damaged" : "in stock"}</span></span>
              {withCost && line.product.damaged > 0 && (
                <label className="flex items-center gap-1.5"><input type="checkbox" checked={line.from_damaged} onChange={(event) => update(index, { from_damaged: event.target.checked, serial_ids: [], quantity: 1 })} /> Damaged</label>
              )}
              <label className="w-24">Quantity<Input className="mt-1 w-full" type="number" min="0" step="any" max={freeOf(line)} disabled={serials.length > 0} value={line.quantity} onChange={(event) => update(index, { quantity: event.target.value })} /></label>
              {withCost && <label className="w-32">Cost each<Input className="mt-1 w-full" type="number" min="0" step="0.01" value={line.unit_cost} onChange={(event) => update(index, { unit_cost: event.target.value })} /></label>}
              <Button type="button" size="sm" variant="ghost" aria-label={`Remove ${line.product.name}`} onClick={() => onChange(lines.filter((_, place) => place !== index))}><X size={16} /></Button>
            </div>
            {serials.length > 0 && (
              <fieldset className="mt-2">
                <legend className="mb-1 text-token-text-secondary">Tick the ones that leave</legend>
                <div className="flex max-h-36 flex-wrap gap-2 overflow-y-auto">
                  {serials.map((row) => {
                    const ticked = line.serial_ids.includes(row.id);
                    return (
                      <label key={row.id} className={`flex items-center gap-1.5 rounded-lg border px-2 py-1 ${ticked ? "border-indigo-500" : "border-token-border-subtle dark:border-white/10"}`}>
                        <input type="checkbox" checked={ticked} onChange={() => {
                          const ids = ticked ? line.serial_ids.filter((id) => id !== row.id) : [...line.serial_ids, row.id];
                          update(index, { serial_ids: ids, quantity: ids.length });
                        }} /> {row.number}
                      </label>
                    );
                  })}
                </div>
              </fieldset>
            )}
          </div>
        );
      })}
    </div>
  );
}

export const stockLinesOut = (lines) => lines.map(({ product, quantity, unit_cost, from_damaged, serial_ids }) => ({
  item_id: product.id, quantity: Number(quantity), unit_cost: Number(unit_cost), from_damaged, serial_ids,
}));
export const stockLinesReady = (lines) => lines.length > 0 && lines.every((line) => Number(line.quantity) > 0);
export const rupees = (value) => formatLkr(value, { decimals: 2 });
export const day = (value) => (value ? new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00` : value).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" }) : "");
/** A date for a date box, `days` from today, in this computer's own calendar. */
export const dayFromNow = (days) => {
  const when = new Date();
  when.setDate(when.getDate() + days);
  return `${when.getFullYear()}-${String(when.getMonth() + 1).padStart(2, "0")}-${String(when.getDate()).padStart(2, "0")}`;
};
