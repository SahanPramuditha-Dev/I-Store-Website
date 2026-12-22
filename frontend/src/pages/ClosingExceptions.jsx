import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import api from "../lib/api";
import { PageHeader, Button } from "../components/UI";
import { buildPrintCenterPath } from "../lib/printCenter";
import { canAccessPath, hasPermission } from "../lib/rbac";
import { offlineStorage, syncQueue } from "../lib/syncQueue";

function readLocalRows(key) {
  try {
    const rows = JSON.parse(localStorage.getItem(key) || "[]");
    return Array.isArray(rows) ? rows : [];
  } catch {
    return [];
  }
}

function unresolvedPrints() {
  const history = readLocalRows("istore.printCenter.history");
  const latest = new Map();
  for (const row of history) {
    if (!row.reference || !["invoice", "sales_receipt"].includes(row.documentType)) continue;
    const key = `${row.documentType}:${row.reference}`;
    if (!latest.has(key)) latest.set(key, row);
  }
  const jobs = [...latest.values()].filter((row) => row.status === "Failed").map((row) => ({
    id: `center:${row.id}`, reference: row.reference, type: row.documentType,
    saleId: /^\d+$/.test(String(row.reference)) ? row.reference : null,
    time: row.createdAt, reason: row.message,
  }));

  const username = localStorage.getItem("username") || "anonymous";
  for (const job of readLocalRows(`pos_failed_prints:${username}`)) {
    const sale = job.sale || {};
    const id = sale.id || sale.sale_id;
    const ref = sale.invoice_no || id;
    if (!ref) continue;
    const matchingAttempt = history.find((row) =>
      ["invoice", "sales_receipt"].includes(row.documentType)
      && [String(ref), String(id)].includes(String(row.reference))
    );
    if (matchingAttempt?.status === "Submitted" && matchingAttempt.createdAt >= job.failed_at) continue;
    if (jobs.some((row) => [String(ref), String(id)].includes(String(row.reference)))) continue;
    jobs.push({
      id: `pos:${ref}`, reference: String(ref), saleId: /^\d+$/.test(String(id)) ? id : null,
      type: "sales_receipt", time: job.failed_at, reason: job.reason,
      localReceipt: String(id).startsWith("OFF-"),
    });
  }
  return jobs.sort((a, b) => String(b.time).localeCompare(String(a.time)));
}

function timestamp(value) {
  return value ? new Date(value).toLocaleString() : "—";
}

export default function ClosingExceptions() {
  const navigate = useNavigate();
  const [records, setRecords] = useState(null);
  const [syncing, setSyncing] = useState(false);
  const [message, setMessage] = useState("");
  const refresh = useCallback(async () => {
    const sales = await offlineStorage.getPendingOfflineSales();
    setRecords({ sales, events: syncQueue.getQueue(), prints: unresolvedPrints() });
  }, []);

  useEffect(() => {
    refresh();
    for (const name of ["focus", "storage", "estore-sync-updated"]) window.addEventListener(name, refresh);
    return () => {
      for (const name of ["focus", "storage", "estore-sync-updated"]) window.removeEventListener(name, refresh);
    };
  }, [refresh]);

  async function syncNow() {
    setSyncing(true);
    setMessage("");
    try {
      const result = await syncQueue.processQueue();
      await refresh();
      setMessage(result.reason === "offline" ? "This workstation is offline."
        : result.reason === "signed_out" ? "Sign in to sync sales."
        : result.success ? `Sync complete. ${result.syncedCount} records synced.`
        : `${result.syncedCount} records synced. Review the remaining entries below.`);
    } catch (error) {
      setMessage(error.userMessage || error.message || "Could not start sync.");
    } finally {
      setSyncing(false);
    }
  }

  async function openInvoice(reference) {
    try {
      const { data } = await api.get(`/invoices/number/${encodeURIComponent(reference)}`);
      if (data?.id) navigate(`/invoice/${data.id}`);
      else setMessage("An invoice is available here after the sale syncs.");
    } catch (error) {
      setMessage(error.response?.status === 404 ? "An invoice is available here after the sale syncs."
        : error.userMessage || error.message || "Could not look up the sale.");
    }
  }

  const linkClass = "font-semibold text-indigo-700 dark:text-indigo-400 underline underline-offset-2";
  return (
    <div className="space-y-5 pb-5">
      <PageHeader
        eyebrow="Financial Audit"
        title="End-of-Day Exceptions"
        subtitle="Unresolved receipts and sync entries on this workstation, including earlier shifts."
        action={<>
          <Link className="text-sm font-semibold text-indigo-700 dark:text-indigo-400 underline" to="/financials">Financial Audit</Link>
          <Button variant="secondary" onClick={refresh}>Refresh</Button>
          {hasPermission("pos.checkout") && <Button disabled={syncing} onClick={syncNow}>{syncing ? "Syncing…" : "Sync now"}</Button>}
        </>}
      />
      {message && <p role="status" className="text-sm">{message}</p>}
      {!records ? <p role="status">Loading exceptions…</p> : (
        <>
          <section className="space-y-3 rounded-xl border border-slate-500/30 p-4">
            <h2 className="font-semibold">Receipt print failures ({records.prints.length})</h2>
            {!records.prints.length && <p className="text-sm text-slate-500">No unresolved receipt failures.</p>}
            {records.prints.map((job) => (
              <article key={job.id} className="flex flex-wrap justify-between gap-3 border-t border-slate-500/20 pt-3 text-sm">
                <div>
                  <p className="font-medium">{job.reference}</p>
                  <p>{job.reason || "Print submission failed"}</p>
                  <p className="text-xs text-slate-500">{timestamp(job.time)}</p>
                </div>
                <div className="flex gap-3">
                  {job.saleId && canAccessPath("/invoice/1") && <Link className={linkClass} to={`/invoice/${job.saleId}`}>Open sale</Link>}
                  {job.localReceipt
                    ? canAccessPath("/pos") && <Link className={linkClass} to="/pos">Open POS receipt queue</Link>
                    : canAccessPath("/print-center") && <Link className={linkClass}
                      to={buildPrintCenterPath({ type: job.type, ref: job.saleId || job.reference })}>Open Print Center</Link>}
                </div>
              </article>
            ))}
          </section>
          <section className="space-y-3 rounded-xl border border-slate-500/30 p-4">
            <h2 className="font-semibold">Offline sales awaiting sync ({records.sales.length})</h2>
            {!records.sales.length && <p className="text-sm text-slate-500">No offline sales awaiting sync.</p>}
            {records.sales.map((sale) => (
              <article key={sale.offline_invoice_no} className="flex flex-wrap justify-between gap-3 border-t border-slate-500/20 pt-3 text-sm">
                <div>
                  <p className="font-medium">{sale.offline_invoice_no}</p>
                  <p>{sale.sync_error || "Waiting to sync"}</p>
                  <p className="text-xs text-slate-500">{timestamp(sale.created_at)}</p>
                </div>
                {canAccessPath("/invoice/1") && <button className={linkClass} type="button" onClick={() => openInvoice(sale.offline_invoice_no)}>Find sale</button>}
              </article>
            ))}
          </section>
          <section className="space-y-3 rounded-xl border border-slate-500/30 p-4">
            <h2 className="font-semibold">Other sync entries ({records.events.length})</h2>
            {!records.events.length && <p className="text-sm text-slate-500">No other sync entries.</p>}
            {records.events.map((entry) => (
              <article key={entry.id} className="border-t border-slate-500/20 pt-3 text-sm">
                <p className="font-medium capitalize">{String(entry.type || "Sync event").replaceAll("_", " ")}</p>
                <p>{entry.requires_review ? "Needs review" : "Waiting to sync"}{entry.sync_error ? ` · ${entry.sync_error}` : ""}</p>
                <p className="text-xs text-slate-500">{timestamp(entry.timestamp)}</p>
              </article>
            ))}
          </section>
        </>
      )}
    </div>
  );
}
