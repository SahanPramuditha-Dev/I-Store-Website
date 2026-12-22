import { useState } from "react";
import { Printer } from "lucide-react";
import api from "../lib/api";
import { printSheet } from "../lib/printBridge";
import { useFetch } from "../hooks/useFetch";
import { usePermissionsUI } from "../hooks/usePermissionUI";
import { useFeedback } from "../components/FeedbackProvider";
import AppModal from "../components/layout/AppModal";
import { Badge, Button, Select } from "../components/UI";
import { day, Facts, Field, LineTable, RecordsPage, rupees, StockLines, stockLinesOut, stockLinesReady } from "../components/Records";

const STATES = { arriving: ["Arriving here", "amber"], sent: ["On the way", "sky"], received: ["Received", "green"], cancelled: ["Cancelled", "slate"] };
const stateOf = (row) => (row.status === "sent" && row.incoming ? "arriving" : row.status);

export default function StockTransfers() {
  const fetched = useFetch("/stock-transfers", { staleTime: 0 });
  const { toast, confirm } = useFeedback();
  const { can } = usePermissionsUI();
  const mayEdit = can("inventory.adjust_stock");
  const [form, setForm] = useState(null);
  const [openId, setOpenId] = useState(null);
  const [saving, setSaving] = useState(false);
  const rows = fetched.data?.items || [];
  const branches = fetched.data?.branches || [];
  const row = rows.find((entry) => entry.id === openId);
  const count = (state) => rows.filter((entry) => stateOf(entry) === state).length;

  const save = async (event) => {
    event.preventDefault();
    setSaving(true);
    try {
      const { data } = await api.post("/stock-transfers", { to_branch_id: Number(form.to_branch_id), note: form.note, lines: stockLinesOut(form.lines) });
      await fetched.refresh();
      setForm(null);
      setOpenId(data.id);
    } catch (error) {
      toast(error.userMessage || "The transfer could not be saved.", "error");
    } finally {
      setSaving(false);
    }
  };
  const finish = async (step) => {
    const question = step === "receive" ? ["Everything arrived?", "The stock is added to the receiving branch."] : ["Cancel this transfer?", "The stock goes back to the branch that sent it."];
    if (!await confirm(...question)) return;
    try {
      await api.post(`/stock-transfers/${row.id}/${step}`);
      await fetched.refresh();
    } catch (error) {
      toast(error.userMessage || "The transfer could not be changed.", "error");
    }
  };
  const print = () => printSheet({
    title: "Stock transfer", reference: row.transfer_no, facts: [["From", row.from_branch, ""], ["To", row.to_branch, ""], ["Sent", day(row.created_at), ""]],
    columns: ["Item", "SKU", "Quantity"], rows: row.lines.map((line) => [line.name, line.sku || "-", String(line.quantity)]),
    sums: [["Pieces", String(row.pieces), "total"]], notes: row.note ? [["Notes", row.note]] : [], signatures: ["Sent by", "Carried by", "Received by"],
  }).catch((error) => toast(error.message || "The transfer could not be printed.", "error"));

  return (
    <RecordsPage title="Stock transfers" source={{ ...fetched, data: fetched.data?.items }} createLabel="Send stock"
      onCreate={mayEdit && branches.length ? () => setForm({ to_branch_id: branches.length === 1 ? String(branches[0].id) : "", note: "", lines: [] }) : null}
      facts={[["Arriving here", count("arriving")], ["On the way", count("sent")], ["Received", count("received")]]}
      views={Object.entries(STATES).map(([id, [label]]) => [id, label])} viewOf={stateOf}
      searchOf={(entry) => `${entry.transfer_no} ${entry.from_branch} ${entry.to_branch} ${entry.lines.map((line) => line.name).join(" ")}`} onOpen={(entry) => setOpenId(entry.id)}
      emptyTitle={branches.length ? "No transfers yet" : "This shop has one branch"} emptyText={branches.length ? "Send stock to another branch. It is added there when they confirm it arrived." : "Transfers move stock between branches, so they start when a second branch is added."}
      columns={[
        ["Transfer", (entry) => entry.transfer_no], ["Sent", (entry) => day(entry.created_at)], ["From", (entry) => entry.from_branch], ["To", (entry) => entry.to_branch],
        ["Status", (entry) => <Badge tone={STATES[stateOf(entry)][1]}>{STATES[stateOf(entry)][0]}</Badge>], ["Pieces", (entry) => <strong>{entry.pieces}</strong>, true],
      ]}>
      <AppModal open={Boolean(row)} onClose={() => setOpenId(null)} title={row?.transfer_no || ""} panelClassName="!max-w-xl">
        {row && (
          <div className="space-y-4 p-5">
            <Facts rows={[["From", row.from_branch], ["To", row.to_branch], ["Sent", day(row.created_at)], ["Status", STATES[stateOf(row)][0]], ["Notes", row.note]]} />
            <LineTable columns={["Item", "Quantity"]} rows={row.lines.map((line) => [<>{line.name}<small className="es-sub">{line.sku}</small></>, line.quantity])} />
            <div className="flex flex-wrap gap-2">
              {mayEdit && stateOf(row) === "arriving" && <Button onClick={() => finish("receive")}>It arrived</Button>}
              <Button variant="secondary" onClick={print}><Printer size={16} aria-hidden="true" /> Print</Button>
              {mayEdit && stateOf(row) === "sent" && <Button variant="ghost" onClick={() => finish("cancel")}>Cancel transfer</Button>}
            </div>
          </div>
        )}
      </AppModal>
      <AppModal open={Boolean(form)} onClose={() => setForm(null)} title="Send stock to a branch" panelClassName="!max-w-2xl">
        {form && (
          <form className="space-y-4 p-5" onSubmit={save}>
            <Field label={`From ${fetched.data?.here || "this branch"} to`}><Select aria-label="To branch" value={form.to_branch_id} onChange={(event) => setForm({ ...form, to_branch_id: event.target.value })}>
              <option value="">Choose a branch</option>{branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
            </Select></Field>
            <StockLines lines={form.lines} onChange={(lines) => setForm({ ...form, lines })} />
            <Field label="Notes" maxLength={1000} value={form.note} onChange={(event) => setForm({ ...form, note: event.target.value })} />
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm text-token-text-secondary">At cost {rupees(form.lines.reduce((sum, line) => sum + Number(line.quantity || 0) * line.unit_cost, 0))}</span>
              <Button type="submit" disabled={saving || !form.to_branch_id || !stockLinesReady(form.lines)}>{saving ? "Saving…" : "Send stock"}</Button>
            </div>
          </form>
        )}
      </AppModal>
    </RecordsPage>
  );
}
