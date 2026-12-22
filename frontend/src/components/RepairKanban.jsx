import { createPortal } from "react-dom";
import { useRef, useState } from "react";
import { Badge, Button } from "./UI";

const DROP_STAGES = {
  pending: ["diagnosing", "cancelled"],
  diagnosing: ["waiting_for_approval", "waiting_for_parts", "repairing", "cancelled"],
  waiting_for_approval: ["waiting_for_parts", "repairing", "cancelled"],
  waiting_for_parts: ["waiting_for_approval", "repairing", "cancelled"],
  repairing: ["quality_checking", "waiting_for_parts", "cancelled"],
  quality_checking: ["completed", "repairing", "waiting_for_parts", "cancelled"],
  completed: ["delivered", "repairing", "quality_checking"],
};

const STAGE_TONES = {
  diagnosing: "sky", repairing: "sky", quality_checking: "sky",
  waiting_for_approval: "amber", waiting_for_parts: "amber",
  completed: "green", delivered: "green", cancelled: "red",
};

export default function RepairKanban({
  repairs, stages, normalizeStatus, onStatusChange, onViewDetails, onStartDiagnosis, onMoreActions, toolbar,
}) {
  const [starting, setStarting] = useState(null);
  const [hideEmpty, setHideEmpty] = useState(false);
  const [dragStage, setDragStage] = useState(null);
  const lanes = useRef(new Map());
  const ticketsByStage = new Map(stages.map(({ key }) => [key, []]));
  for (const repair of repairs) {
    ticketsByStage.get(normalizeStatus(repair.status))?.push(repair);
  }

  const visibleStages = hideEmpty && !dragStage
    ? stages.filter(({ key }) => ticketsByStage.get(key).length)
    : stages;

  return (
    <>
      {toolbar && createPortal(
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Jump to stage"
            className="rounded-lg border border-token-border-subtle bg-surface-ground px-2 py-2 text-xs text-token-text-primary"
            value=""
            onChange={(event) => lanes.current.get(event.target.value)?.scrollIntoView({ block: "nearest", inline: "start" })}
          >
            <option value="" disabled>Jump to stage</option>
            {visibleStages.map(({ key, label }) => (
              <option key={key} value={key}>{label} ({ticketsByStage.get(key).length})</option>
            ))}
          </select>
          <label className="inline-flex items-center gap-1.5 text-xs text-token-text-secondary">
            <input type="checkbox" checked={hideEmpty} onChange={(event) => setHideEmpty(event.target.checked)} />
            Hide empty stages
          </label>
        </div>,
        toolbar,
      )}
      <div className="flex min-w-0 gap-3 overflow-x-auto pb-3 custom-scrollbar">
        {visibleStages.map(({ key, label }) => {
          const tickets = ticketsByStage.get(key);
          const canDrop = DROP_STAGES[dragStage]?.includes(key);
          return (
            <section
              key={key}
              aria-label={label}
              ref={(node) => {
                if (node) lanes.current.set(key, node);
                else lanes.current.delete(key);
              }}
              className={`w-60 max-w-[85vw] shrink-0 space-y-2 rounded-xl border p-2 ${canDrop ? "border-indigo-500 bg-indigo-50 dark:bg-indigo-950/40" : "border-token-border-subtle bg-slate-50 dark:bg-white/5"}`}
              onDragOver={(event) => { if (canDrop) event.preventDefault(); }}
              onDrop={(event) => {
                const id = Number(event.dataTransfer.getData("ticket_id"));
                const repair = repairs.find((ticket) => Number(ticket.id) === id);
                setDragStage(null);
                if (repair && DROP_STAGES[normalizeStatus(repair.status)]?.includes(key)) onStatusChange(id, key);
              }}
            >
              <header className="flex min-h-10 items-center justify-between gap-2 px-1">
                <h3 className="text-sm font-semibold text-token-text-primary">{label}</h3>
                <Badge tone={STAGE_TONES[key] || "slate"}>{tickets.length}</Badge>
              </header>
              {tickets.length === 0 && (
                <p className="rounded-lg border border-dashed border-token-border-subtle py-4 text-center text-xs text-token-text-secondary">No jobs</p>
              )}
              {tickets.map((repair) => {
                const priority = repair.priority || "Normal";
                const priorityTone = { Urgent: "red", High: "amber", Low: "sky" }[priority] || "slate";
                return (
                  <article
                    key={repair.id}
                    draggable
                    onDragStart={(event) => {
                      event.dataTransfer.setData("ticket_id", String(repair.id));
                      setDragStage(key);
                    }}
                    onDragEnd={() => setDragStage(null)}
                    className="space-y-3 rounded-lg border border-token-border-subtle bg-white p-3 text-token-text-primary shadow-sm transition-colors hover:border-indigo-500/60 dark:bg-slate-900"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1">
                      <span className="font-mono text-xs text-indigo-700 dark:text-indigo-300">{repair.ticket_no}</span>
                      <Badge tone={priorityTone}>{priority}</Badge>
                    </div>
                    <div className="break-words">
                      <h4><button type="button" onClick={() => onViewDetails(repair)} className="text-left text-sm font-semibold text-indigo-700 hover:underline dark:text-indigo-300">{repair.device_model || "Unknown device"}</button></h4>
                      <p className="text-xs text-token-text-secondary">{repair.customer_name || "Walk-in customer"}</p>
                    </div>
                    <div className="flex flex-wrap justify-between gap-1 border-t border-token-border-subtle pt-2 text-xs">
                      <span className="break-words text-token-text-secondary">{repair.technician || "Unassigned"}</span>
                      <span className="font-semibold tabular-nums">Estimate · LKR {(repair.estimated_cost || 0).toLocaleString()}</span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {key === "pending" && <Button size="sm" className="!normal-case" disabled={starting !== null} onClick={async () => {
                        setStarting(repair.id);
                        try { await onStartDiagnosis(repair); } finally { setStarting(null); }
                      }}>{starting === repair.id ? "Starting…" : "Start diagnosis"}</Button>}
                      <Button size="sm" variant="secondary" className="!normal-case" aria-haspopup="menu" aria-label={`More actions for ${repair.ticket_no || repair.id}`} onClick={(event) => onMoreActions(event, repair)}>More</Button>
                    </div>
                  </article>
                );
              })}
            </section>
          );
        })}
      </div>
    </>
  );
}
