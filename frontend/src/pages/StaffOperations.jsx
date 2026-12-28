import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery } from "@tanstack/react-query";
import { AppTableShell, Badge, Button, EmptyState, Input, PageHeader, Select, Table } from "../components/UI";
import api from "../lib/api";
import { getAuthValue, hasPermission } from "../lib/rbac";
import { getWorkstationSales, lastWorkstationSaleSync, syncQueue } from "../lib/syncQueue";

const pageSize = 25;
const statuses = { pending: "Pending", in_flight: "Syncing", synced: "Synced", failed: "Failed", dead_letter: "Needs review" };

function time(value) {
  if (!value) return "—";
  const utc = /(?:Z|[+-]\d\d:\d\d)$/.test(value) ? value : value + "Z";
  return new Date(utc).toLocaleString();
}

function money(value) {
  return new Intl.NumberFormat("en-LK", { style: "currency", currency: "LKR" }).format(value);
}

function Records({ title, subtitle, query, children, page, setPage, rowCount }) {
  return (
    <div className="space-y-4 p-4">
      <PageHeader title={title} subtitle={subtitle} action={<Button variant="secondary" disabled={query.isFetching} onClick={() => query.refetch()}>Refresh</Button>} />
      {query.isPending && <p role="status">Loading records…</p>}
      {query.isError && <p role="alert">Could not load records. Refresh to try again.</p>}
      {children}
      {query.isSuccess && rowCount === 0 && <EmptyState title="No records match these filters" text="Change the filters above to see more." />}
      <div className="flex items-center gap-3">
        <Button variant="secondary" disabled={page === 0 || query.isFetching} onClick={() => setPage(page - 1)}>Previous</Button>
        <span>Page {page + 1}</span>
        <Button variant="secondary" disabled={rowCount < pageSize || query.isFetching} onClick={() => setPage(page + 1)}>Next</Button>
      </div>
    </div>
  );
}

export function SyncRecovery() {
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(0);
  const canViewServer = hasPermission("reports.view");
  const local = useQuery({
    queryKey: ["workstation-sales", getAuthValue("session_id")],
    queryFn: getWorkstationSales,
  });
  const refreshLocal = local.refetch;
  useEffect(() => {
    window.addEventListener("estore-sync-updated", refreshLocal);
    return () => window.removeEventListener("estore-sync-updated", refreshLocal);
  }, [refreshLocal]);
  const sync = useMutation({ mutationFn: syncQueue.processQueue, onSettled: () => refreshLocal() });
  const query = useQuery({
    enabled: canViewServer,
    queryKey: ["staff-sync", getAuthValue("session_id"), status, page],
    queryFn: async ({ signal }) => (await api.get("/api/sync/records", { signal, params: { status, limit: pageSize, offset: page * pageSize } })).data,
  });
  const retry = useMutation({
    mutationFn: (id) => api.post("/api/sync/records/" + id + "/retry"),
    onSettled: () => query.refetch(),
  });
  const rows = query.data?.records ?? [];
  const sales = [...(local.data ?? [])].sort((a, b) => a.created_at.localeCompare(b.created_at));
  const localSection = (
    <section className="space-y-2 rounded-xl border p-4" aria-label="Workstation sales">
      <h2 className="font-semibold">Sales on this workstation</h2>
      <p>{sales.length} awaiting sync · Oldest {time(sales[0]?.created_at)} · Last synced {time(lastWorkstationSaleSync())}</p>
      {local.isError && <p role="alert">Could not read sales saved on this workstation.</p>}
      <Button disabled={sync.isPending || !sales.length} onClick={() => sync.mutate()}>Sync sales now</Button>
      {sync.data?.reason === "offline" && <p role="status">Reconnect this workstation to sync sales.</p>}
      {sync.isError && <p role="alert">Sync failed. Review the pending sales and try again.</p>}
      <ul className="space-y-2">{sales.map(sale => <li key={sale.offline_invoice_no}>
        {sale.offline_invoice_no} · {money(sale.total)} · {sale.sync_error || (sale.prefer_online_invoice ? "Checking sale status" : "Awaiting sync")}
      </li>)}</ul>
    </section>
  );
  if (!canViewServer) return <div className="space-y-4 p-4"><PageHeader title="Sync & Recovery" />{localSection}</div>;
  return (
    <Records title="Sync & Recovery" subtitle="Review workstation sales and outgoing branch records." query={query} page={page} setPage={setPage} rowCount={rows.length}>
      {localSection}
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2">Status
          <Select value={status} onChange={(e) => { setStatus(e.target.value); setPage(0); }}>
            <option value="">All statuses</option>
            {Object.entries(statuses).map(([key, label]) => <option key={key} value={key}>{label} ({query.data?.counts[key] ?? 0})</option>)}
          </Select>
        </label>
        <Link className="text-indigo-700 dark:text-indigo-300 hover:underline" to="/settings">Integration settings</Link>
      </div>
      {retry.isSuccess && <p role="status">Retry available to the sync worker.</p>}
      {retry.isError && <p role="alert">Could not move the retry forward. The record may already be processing.</p>}
      {!!rows.length && <AppTableShell minWidth={690}>
        <Table aria-label="Sync records">
          <thead><tr><th>Record</th><th>Status</th><th>Attempts</th><th>Last updated</th><th>Next retry</th><th>Action</th></tr></thead>
          <tbody>{rows.map((row) => (
            <tr key={row.id}>
              <td>{row.type} · {row.reference}</td>
              <td><Badge>{statuses[row.status] ?? row.status}</Badge>{row.reason && <div className="text-xs">{row.reason}</div>}</td>
              <td>{row.attempts}</td><td>{time(row.updated_at)}</td><td>{time(row.next_retry_at)}</td>
              <td>{row.status === "failed" && row.next_retry_at && hasPermission("backup.configure") &&
                <Button size="sm" variant="secondary" disabled={retry.isPending} onClick={() => retry.mutate(row.id)}>Retry sooner</Button>}</td>
            </tr>
          ))}</tbody>
        </Table>
      </AppTableShell>}
    </Records>
  );
}

export function ShiftHistory() {
  const [filters, setFilters] = useState({ cashier: "", from: "", through: "" });
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState(null);
  const [transactionPage, setTransactionPage] = useState(0);
  const transactions = useQuery({
    queryKey: ["shift-transactions", getAuthValue("session_id"), selected?.id, transactionPage],
    enabled: Boolean(selected),
    queryFn: async ({ signal }) => (await api.get(`/shifts/history/${selected.id}/transactions`, {
      signal, params: { limit: pageSize, offset: transactionPage * pageSize },
    })).data,
  });
  const query = useQuery({
    queryKey: ["shift-history", getAuthValue("session_id"), filters, page],
    queryFn: async ({ signal }) => {
      const through = filters.through ? new Date(filters.through + "T00:00:00") : null;
      if (through) through.setDate(through.getDate() + 1);
      return (await api.get("/shifts/history", { signal, params: {
        limit: pageSize, offset: page * pageSize, closed_only: true, cashier: filters.cashier.trim(),
        closed_from: filters.from ? new Date(filters.from + "T00:00:00").toISOString() : undefined,
        closed_before: through?.toISOString(),
      } })).data;
    },
  });
  const rows = query.data ?? [];
  const totals = selected && [
    ["Opening float", selected.opening_float], ["Cash added", selected.cash_ins_total],
    ["Cash removed", selected.cash_drops_total], ["Expected cash", selected.system_cash_total],
    ["Counted cash", selected.counted_cash_total], ["Difference", selected.difference],
    ["Closing float", selected.closing_float],
  ];
  return (
    <Records title="Cashier Shift History" subtitle="Review closed shifts and their recorded cash reconciliation." query={query} page={page} setPage={setPage} rowCount={rows.length}>
      {hasPermission("reports.financial") && <Link className="text-indigo-700 dark:text-indigo-300 hover:underline" to="/financials/exceptions">Review end-of-day exceptions</Link>}
      <form className="flex flex-wrap items-end gap-3" onSubmit={(event) => {
        event.preventDefault();
        setFilters(Object.fromEntries(new FormData(event.currentTarget)));
        setPage(0);
        setSelected(null);
      }}>
        <label>Cashier<Input name="cashier" type="search" /></label>
        <label>Closed from<Input type="date" name="from" /></label>
        <label>Closed through<Input type="date" name="through" /></label>
        <Button type="submit">Apply filters</Button>
      </form>
      {!!rows.length && <AppTableShell minWidth={670}>
        <Table aria-label="Closed cashier shifts">
          <thead><tr><th>Shift</th><th>Cashier</th><th>Closed</th><th>Expected</th><th>Counted</th><th>Difference</th></tr></thead>
          <tbody>{rows.map((row) => <tr key={row.id}>
            <td><button type="button" className="text-indigo-700 dark:text-indigo-300 hover:underline" onClick={() => { setSelected(row); setTransactionPage(0); }}>{row.recon_code}</button></td>
            <td>{row.cashier_name}</td><td>{time(row.closed_at)}</td><td>{money(row.system_cash_total)}</td>
            <td>{money(row.counted_cash_total)}</td><td>{money(row.difference)}</td>
          </tr>)}</tbody>
        </Table>
      </AppTableShell>}
      {selected && <section className="space-y-3 rounded-xl border border-slate-400/30 p-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-semibold">Closing reconciliation {selected.recon_code}</h2>
          <Button variant="secondary" size="sm" onClick={() => setSelected(null)}>Close details</Button>
        </div>
        <p>{selected.cashier_name} · {time(selected.closed_at)}</p>
        <dl className="grid gap-3 sm:grid-cols-3">{totals.map(([label, value]) => <div key={label}><dt>{label}</dt><dd className="font-semibold">{money(value)}</dd></div>)}</dl>
        <p>{selected.z_report_dispatched ? "Closing report dispatched" : "No closing report dispatch recorded"}</p>
        {selected.notes && <p>{selected.notes}</p>}
        <h3 className="font-semibold">Payments and refunds during this shift</h3>
        {transactions.isPending && <p role="status">Loading transactions…</p>}
        {transactions.isError && <p role="alert">Could not load shift transactions.</p>}
        {transactions.isSuccess && ["payments", "refunds"].map(kind => <div key={kind}>
          <h4 className="font-medium capitalize">{kind}</h4>
          {transactions.data[kind].length ? <ul>{transactions.data[kind].map(row => <li key={row.id}>
            {row.invoice_id && hasPermission("pos.view") ? <Link className="text-sky-500 underline" to={`/invoice/${row.invoice_id}`}>{row.reference || "Invoice"}</Link> : row.reference}
            {" · "}{money(row.amount)} · {row.method} · {time(row.at)}
          </li>)}</ul> : <p>No {kind} on this page.</p>}
        </div>)}
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" disabled={!transactionPage || transactions.isFetching} onClick={() => setTransactionPage(value => value - 1)}>Previous transactions</Button>
          <Button size="sm" variant="secondary" disabled={!transactions.isSuccess || Math.max(transactions.data.payments.length, transactions.data.refunds.length) < pageSize} onClick={() => setTransactionPage(value => value + 1)}>Next transactions</Button>
          {hasPermission("reports.view") && <Link className="text-sky-500 underline" to="/sync-recovery">Check unsynced sales</Link>}
        </div>
      </section>}
    </Records>
  );
}
