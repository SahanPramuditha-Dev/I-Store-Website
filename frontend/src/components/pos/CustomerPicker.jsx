import { useEffect, useRef, useState } from "react";
import AppModal from "../layout/AppModal";
import { Button, Input } from "../UI";
import api from "../../lib/api";

async function searchCustomers(term, offset, signal) {
  try {
    const { data } = await api.get("/customers/picker", {
      params: { search: term, offset }, signal,
    });
    return data;
  } catch (error) {
    const { status, data } = error.response || {};
    const issues = data?.meta?.errors ?? data?.detail;
    const legacyRoute = status === 422 && Array.isArray(issues)
      && issues.some((issue) =>
        issue.loc?.[0] === "path" && issue.loc?.[1] === "customer_id");
    if (!legacyRoute && status !== 404) throw error;

    // Older local backends still expose the paginated customer search.
    const legacyTerm = term.replace(/^(?:\+94|0094|0)(?=\d)/, "");
    const { data: rows } = await api.get("/customers", {
      params: { search: legacyTerm, offset, limit: 9 }, signal,
    });
    return { customers: rows.slice(0, 8), has_more: rows.length > 8 };
  }
}

export default function CustomerPicker({ onClose, onSelect, onAdd, selectedId }) {
  const [search, setSearch] = useState("");
  const [offset, setOffset] = useState(0);
  const [result, setResult] = useState(null);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [active, setActive] = useState(-1);
  const options = useRef([]);
  const term = search.trim();
  const rows = result?.customers || [];
  const canAdd = onAdd && /^\+?[\d ().-]+$/.test(term) && term.replace(/\D/g, "").length >= 7;

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const data = await searchCustomers(term, offset, controller.signal);
        if (!controller.signal.aborted) setResult(data);
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      }
    }, term ? 180 : 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [term, offset, retry]);

  function handleSearchKey(event) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const next = active === -1
        ? (event.key === "ArrowDown" ? (rows.length ? 1 : 0) : rows.length)
        : Math.min(rows.length, Math.max(0, active + (event.key === "ArrowDown" ? 1 : -1)));
      setActive(next);
      options.current[next]?.scrollIntoView({ block: "nearest" });
    }
    if (event.key === "Enter") {
      event.preventDefault();
      if (active === 0) onSelect(null);
      else if (result && rows[active > 0 ? active - 1 : 0]) onSelect(rows[active > 0 ? active - 1 : 0]);
    }
  }

  const rowClass = (index, id) => `block w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-slate-100 dark:hover:bg-slate-800 ${
    active === index || String(selectedId) === String(id) ? "bg-indigo-50 dark:bg-indigo-950" : ""
  }`;

  return (
    <AppModal open onClose={onClose} title="Select customer" panelClassName="!max-w-lg" headerClassName="items-center">
      <div className="space-y-3 px-5 py-4">
        <Input
          aria-label="Search customers by name or phone"
          placeholder="Search by name or phone"
          maxLength={100}
          value={search}
          onKeyDown={handleSearchKey}
          onChange={(event) => {
            const value = event.target.value;
            setSearch(value);
            if (value.trim() === term) return;
            setOffset(0);
            setResult(null);
            setFailed(false);
            setActive(-1);
          }}
        />
        <button ref={(element) => { options.current[0] = element; }} type="button" className={rowClass(0, "")} onClick={() => onSelect(null)}>
          Walk-in customer {selectedId === "" && <span aria-label="Selected">✓</span>}
        </button>
        {failed ? (
          <div role="alert" className="flex items-center justify-between gap-2 text-sm">
            Couldn’t search customers.
            <Button size="sm" variant="secondary" onClick={() => { setFailed(false); setRetry(retry + 1); }}>Retry</Button>
          </div>
        ) : !result ? (
          <p role="status" className="text-sm text-token-text-muted">Searching customers…</p>
        ) : rows.length === 0 ? (
          <div className="space-y-2">
            <p role="status" className="text-sm text-token-text-muted">No customers found.</p>
            {canAdd && <Button type="button" onClick={() => onAdd(term)} className="!normal-case">Add customer</Button>}
          </div>
        ) : (
          <>
            {!term && offset === 0 && <p className="text-xs font-medium text-token-text-muted">Recently added</p>}
            <div className="max-h-64 overflow-y-auto">
              {rows.map((customer, index) => (
                <button key={customer.id} ref={(element) => { options.current[index + 1] = element; }} type="button" className={rowClass(index + 1, customer.id)} onClick={() => onSelect(customer)}>
                  <span className="block font-semibold">{customer.name} {String(selectedId) === String(customer.id) && <span aria-label="Selected">✓</span>}</span>
                  {customer.phone && <span className="block text-xs text-token-text-muted">{customer.phone}</span>}
                </button>
              ))}
            </div>
          </>
        )}
        {(offset > 0 || result?.has_more) && (
          <div className="flex justify-end gap-2">
            {offset > 0 && <Button size="sm" variant="secondary" className="!normal-case" onClick={() => { setOffset(offset - 8); setResult(null); setFailed(false); setActive(-1); }}>Previous</Button>}
            {result?.has_more && <Button size="sm" variant="secondary" className="!normal-case" onClick={() => { setOffset(offset + 8); setResult(null); setActive(-1); }}>Load more</Button>}
          </div>
        )}
      </div>
    </AppModal>
  );
}
