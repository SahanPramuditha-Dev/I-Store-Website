import { Select } from "./Dropdown";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { useState } from "react";
import { Calendar, MessageSquare, RotateCcw } from "lucide-react";
import { Badge, Button } from "./UI";
import AppModal from "./layout/AppModal";
import { usePermissionUI } from "../hooks/usePermissionUI";
import api from "../lib/api";
import { getAuthValue } from "../lib/rbac";

const endpoint = "/portal/staff/requests";

const tones = { pending: "amber", confirmed: "green", declined: "rose", reviewed: "sky", cancelled: "slate" };

function errorMessage(error, fallback) {
  const detail = error?.response?.data?.detail;
  return typeof detail === "string" ? detail : fallback;
}

export function usePortalRequests(enabled = true) {
  const queryKey = ["staff-portal-requests", getAuthValue("session_id"), getAuthValue("username")];
  return useQuery({
    enabled,
    queryKey,
    queryFn: async ({ signal }) => (await api.get(endpoint, { signal })).data.requests,
    retry: false,
    gcTime: 0,
    refetchOnMount: "always",
  });
}

export default function PortalRequestReview({ onClose }) {
  const [filter, setFilter] = useState("pending");
  const [linking, setLinking] = useState(null);
  const [ticket, setTicket] = useState("");
  const canSeeCustomer = usePermissionUI("customers.view").allowed;
  const canReview = usePermissionUI("repairs.edit").allowed;
  const queryClient = useQueryClient();
  const requests = usePortalRequests();
  const queryKey = ["staff-portal-requests", getAuthValue("session_id"), getAuthValue("username")];
  const decision = useMutation({
    retry: false,
    mutationFn: async ({ id, status }) => (await api.patch(endpoint + "/" + id, { status })).data,
    onSuccess: (updated) => {
      queryClient.setQueryData(queryKey, (rows) => rows?.map((row) => (
        row.id === updated.id ? { ...row, ...updated } : row
      )));
      return queryClient.invalidateQueries({ queryKey });
    },
    onError: (error) => {
      if (error?.response?.status === 409) void queryClient.invalidateQueries({ queryKey });
    },
  });

  const tickets = useQuery({
    queryKey: [...queryKey, "repairs", linking],
    enabled: linking !== null,
    queryFn: async ({ signal }) => (await api.get(endpoint + "/" + linking + "/repairs", { signal })).data,
  });
  const linkRepair = useMutation({
    mutationFn: () => api.put(endpoint + "/" + linking + "/repair", { repair_ticket_id: Number(ticket) }),
    onSuccess: () => {
      setLinking(null);
      return queryClient.invalidateQueries({ queryKey });
    },
  });

  const rows = (requests.data ?? []).filter((row) => filter === "all" || row.status === filter);
  const pending = (requests.data ?? []).filter((row) => row.status === "pending").length;

  return (
    <AppModal open onClose={onClose} title="Portal Requests" panelClassName="max-w-3xl">
      <div className="space-y-4 p-4 sm:p-6">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <label className="flex flex-col gap-1 text-sm font-medium">
            Status
            <Select fullWidth={false} minWidth={0} aria-label="Request status"
              data-modal-initial-focus
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
            >
              <option value="pending">Pending ({pending})</option>
              <option value="all">All statuses</option>
            </Select>
          </label>
          <Button size="sm" variant="secondary" disabled={requests.isFetching || decision.isPending} onClick={() => requests.refetch()}>
            <RotateCcw size={14} /> Refresh
          </Button>
        </div>
        {requests.isPending && <p role="status">Loading portal requests…</p>}
        {requests.isError && <p role="alert" className="text-rose-600 dark:text-rose-300">{errorMessage(requests.error, "Could not load portal requests.")}</p>}
        {decision.isError && <p role="alert" className="text-rose-600 dark:text-rose-300">{errorMessage(decision.error, "Could not save the decision.")}</p>}
        {decision.isSuccess && <p role="status" className="text-sm text-emerald-700 dark:text-emerald-300">Decision saved.</p>}
        {requests.isSuccess && !rows.length && <p className="rounded-lg border border-dashed border-slate-300 p-5 text-sm dark:border-slate-700">{filter === "pending" ? "No pending requests." : "No portal requests for this branch."}</p>}
        <ul className="space-y-3">
          {rows.map((row) => {
            const appointment = row.kind === "appointment";
            const actions = appointment ? [["confirmed", "Confirm"], ["declined", "Decline"]] : [["reviewed", "Mark reviewed"]];
            return (
              <li key={row.id} className="space-y-3 rounded-xl border border-slate-200 p-4 dark:border-slate-700">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="flex items-center gap-2 font-semibold">
                    {appointment ? <Calendar size={16} aria-hidden="true" /> : <MessageSquare size={16} aria-hidden="true" />}
                    {appointment ? "Appointment" : "Feedback"} #{row.id}
                  </h3>
                  <Badge tone={tones[row.status] ?? "slate"} className="capitalize">{row.status}</Badge>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  {canSeeCustomer ? <Link to={"/customers/" + row.customerId} onClick={onClose} className="text-sky-500 hover:underline">Customer #{row.customerId}</Link> : <>Customer #{row.customerId}</>}{row.requestedAt ? " · " + new Date(row.requestedAt).toLocaleString() : ""}
                </p>
                <p className="whitespace-pre-wrap break-words text-sm">{row.message}</p>
                {row.repair && (
                  <p className="text-sm">
                    <Link className="text-sky-500 hover:underline" onClick={onClose} to={"/repairs?id=" + row.repair.id}>{row.repair.ticketNumber}</Link>
                    {" · " + row.repair.status}
                  </p>
                )}
                {appointment && canReview && row.status === "confirmed" && !row.repair && (
                  linking === row.id ? (
                    <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => { event.preventDefault(); linkRepair.mutate(); }}>
                      <label className="flex flex-col gap-1 text-sm">Repair ticket
                        <Select minWidth={0} aria-label="Repair ticket" required value={ticket} onChange={(event) => setTicket(event.target.value)}>
                          <option value="">Select a repair ticket</option>
                          {tickets.data?.map((repair) => <option key={repair.id} value={String(repair.id)}>{repair.ticketNumber} · {repair.deviceModel}</option>)}
                        </Select>
                      </label>
                      <Button size="sm" type="submit" disabled={!ticket || linkRepair.isPending}>Save link</Button>
                      <Button size="sm" variant="secondary" type="button" disabled={linkRepair.isPending} onClick={() => setLinking(null)}>Cancel</Button>
                      {tickets.isPending && <p role="status">Loading repairs…</p>}
                      {tickets.isError && <p role="alert">Could not load repair tickets.</p>}
                      {tickets.isSuccess && !tickets.data.length && <p>No repair tickets for this customer in this branch.</p>}
                      {linkRepair.isError && <p role="alert">{errorMessage(linkRepair.error, "Could not link the repair.")}</p>}
                    </form>
                  ) : <Button size="sm" variant="secondary" onClick={() => { setTicket(""); linkRepair.reset(); setLinking(row.id); }}>Link repair ticket</Button>
                )}
                {canReview && row.status === "pending" && (
                  <div className="flex flex-wrap gap-2">
                    {actions.map(([status, label]) => (
                      <Button
                        key={status}
                        size="sm"
                        variant={status === "declined" ? "secondary" : "primary"}
                        disabled={decision.isPending}
                        aria-label={label + " request " + row.id}
                        onClick={() => decision.mutate({ id: row.id, status })}
                      >
                        {label}
                      </Button>
                    ))}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </AppModal>
  );
}
