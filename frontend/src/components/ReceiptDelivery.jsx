import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Badge, Button } from "./UI";
import api from "../lib/api";
import { getAuthValue, hasPermission } from "../lib/rbac";

function formatTime(value) {
  if (!value) return "—";
  const utc = /(?:Z|[+-]\d\d:\d\d)$/.test(value) ? value : value + "Z";
  return new Date(utc).toLocaleString();
}

export default function ReceiptDelivery({ saleId }) {
  const [reviewId, setReviewId] = useState(null);
  const [note, setNote] = useState("");
  const endpoint = "/portal/staff/invoices/" + saleId + "/receipt-delivery";
  const query = useQuery({
    queryKey: ["receipt-delivery", getAuthValue("session_id"), saleId],
    queryFn: async ({ signal }) => (await api.get(endpoint, { signal })).data,
    refetchInterval: ({ state }) => state.data?.some((entry) =>
      entry.status === "QUEUED" || (entry.status === "PROCESSING" && !entry.can_review)
    ) ? 4000 : false,
    retry: false,
  });
  const action = useMutation({
    mutationFn: (id) => api.post(id ? endpoint + "/" + id + "/retry" : endpoint),
    onSettled: () => query.refetch(),
  });
  const review = useMutation({
    mutationFn: ({ id, outcome }) => api.post(endpoint + "/" + id + "/review", { outcome, note: note.trim() }),
    onSuccess: () => {
      setReviewId(null);
      setNote("");
    },
    onSettled: () => query.refetch(),
  });
  const canSend = hasPermission("notifications.create");
  return (
    <section className="my-4 space-y-2 rounded-xl border border-slate-400/30 p-3" aria-label="Secure WhatsApp receipt delivery">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">Delivery history</h2>
        <div className="flex gap-2">
          {canSend && query.isSuccess && query.data.length === 0 && <Button size="sm" disabled={action.isPending} onClick={() => action.mutate(null)}>Send receipt</Button>}
          <Button size="sm" variant="secondary" disabled={query.isFetching} onClick={() => query.refetch()}>Refresh status</Button>
        </div>
      </div>
      {query.isPending && <p role="status">Checking delivery history…</p>}
      {query.isError && <p role="alert">Secure receipt history is unavailable for this invoice.</p>}
      {action.isError && <p role="alert">{action.error?.response?.data?.detail || "Could not queue receipt delivery."}</p>}
      {review.isError && <p role="alert">{review.error?.response?.status === 409 ? "This delivery no longer needs review." : "Could not save the review."}</p>}
      {query.isSuccess && !query.data.length && <p>Not sent yet.</p>}
      <ul className="space-y-2">
        {query.data?.map((entry) => <li key={entry.id} className="flex flex-wrap items-center gap-3 text-sm">
          <Badge className="capitalize">{entry.can_review ? "Needs review" : entry.status.toLowerCase()}</Badge>
          <span>{formatTime(entry.sent_at || entry.created_at)}</span>
          {entry.reason && <span>{entry.reason}</span>}
          {entry.can_review && canSend && reviewId !== entry.id && (
            <Button size="sm" variant="secondary" disabled={review.isPending} onClick={() => {
              review.reset();
              setNote("");
              setReviewId(entry.id);
            }}>Review delivery</Button>
          )}
          {entry.can_review && canSend && reviewId === entry.id && (
            <div className="w-full space-y-2">
              <label className="block">
                Check the WhatsApp sender’s history and record how you verified the outcome.
                <textarea
                  className="mt-1 block w-full rounded border border-slate-400/50 bg-transparent p-2"
                  value={note} maxLength={300} disabled={review.isPending}
                  onChange={(event) => setNote(event.target.value)}
                />
              </label>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" disabled={!note.trim() || review.isPending} onClick={() => review.mutate({ id: entry.id, outcome: "sent" })}>Confirm sent</Button>
                <Button size="sm" variant="secondary" disabled={!note.trim() || review.isPending} onClick={() => review.mutate({ id: entry.id, outcome: "not_sent" })}>Confirm unsent</Button>
                <Button size="sm" variant="secondary" disabled={review.isPending} onClick={() => {
                  setReviewId(null);
                  setNote("");
                  review.reset();
                }}>Cancel</Button>
              </div>
            </div>
          )}
          {entry.can_retry && canSend && <Button size="sm" variant="secondary" disabled={action.isPending} onClick={() => action.mutate(entry.id)}>Retry delivery</Button>}
        </li>)}
      </ul>
    </section>
  );
}
