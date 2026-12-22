import { AppTableEmptyRow, AppTableHead, AppTableShell, Badge, Button, ErrorState, Loading } from "../../components/UI";

const NAMES = {
  pending: ["Waiting for a decision", "amber"],
  approved: ["Approved", "blue"],
  rejected: ["Rejected", "red"],
  refunded: ["Refunded", "green"],
  exchanged: ["Exchanged", "green"],
  closed: ["Closed", "slate"],
  cancelled: ["Cancelled", "slate"],
  paid: ["Paid", "green"],
  active: ["Can be used", "green"],
  used: ["Used", "slate"],
  expired: ["Expired", "red"],
  none: ["None", "slate"],
  completed: ["Completed", "green"],
  hold: ["On hold", "amber"],
  repair: ["Being repaired", "blue"],
  scrap: ["Scrapped", "slate"],
  return_to_supplier: ["Back to supplier", "blue"],
};

/** "bank_transfer" becomes "Bank transfer". */
export function words(value) {
  const text = String(value || "").replace(/[_-]+/g, " ").trim();
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : "-";
}

export function State({ value }) {
  const [label, tone] = NAMES[value] || [words(value), "slate"];
  return <Badge tone={tone}>{label}</Badge>;
}

export function errorText(error, fallback) {
  const detail = error?.response?.data?.detail;
  return error?.userMessage || (typeof detail === "string" ? detail : detail?.message) || fallback;
}

const DAY_AND_TIME = { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" };

export const when = (value) => (value ? new Date(value).toLocaleString([], DAY_AND_TIME) : "-");

/** A table with its loading, failed and empty states. Columns are [heading, cell(row), isNumber]. */
export function DataTable({ label, columns, rows, query, minWidth = 860, emptyTitle, emptyText }) {
  if (query?.error && !rows?.length) {
    return <ErrorState text={`${label} could not be loaded.`} action={<Button size="sm" onClick={query.refresh}>Try again</Button>} />;
  }
  if (query?.loading && !query.data) return <Loading text="Loading…" />;
  return (
    <AppTableShell minWidth={minWidth} aria-label={label}>
      <AppTableHead>
        <tr>
          {columns.map(([heading, , number], index) => (
            <th key={heading || index} className={number ? "es-num" : undefined}>
              {heading || <span className="sr-only">Actions</span>}
            </th>
          ))}
        </tr>
      </AppTableHead>
      <tbody>
        {(rows || []).map((row) => (
          <tr key={`${row.source || "row"}-${row.sale_item_id ?? row.id ?? row.date}`}>
            {columns.map(([heading, cell, number], index) => (
              <td key={heading || index} className={number ? "es-num" : undefined}>{cell(row)}</td>
            ))}
          </tr>
        ))}
        {!rows?.length && <AppTableEmptyRow colSpan={columns.length} title={emptyTitle} text={emptyText} />}
      </tbody>
    </AppTableShell>
  );
}
