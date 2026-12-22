import { useSearchParams } from "react-router-dom";
import { Plus } from "lucide-react";
import { Button, PageHeader } from "../components/UI";
import usePageTab from "../hooks/usePageTab";
import { usePermissionsUI } from "../hooks/usePermissionUI";
import NewReturnCase from "./returns/NewReturnCase";
import ReturnList from "./returns/ReturnList";
import { DamagedStock, Exchanges, Refunds, ReturnSummary } from "./returns/ReturnTables";
import StoreCredits from "./returns/StoreCredits";

const TITLES = {
  records: "Returns",
  create: "New return case",
  refunds: "Refunds",
  exchanges: "Exchanges",
  damaged: "Damaged stock",
  credits: "Store credits",
  reports: "Return summary",
};

export default function ReturnsRefunds() {
  const [params] = useSearchParams();
  const [tab, setTab] = usePageTab(Object.keys(TITLES));
  const { can } = usePermissionsUI();
  return (
    <div className="app-page-shell gap-4">
      <PageHeader title={TITLES[tab]} action={tab !== "create" && can("returns.create") && (
        <Button size="sm" onClick={() => setTab("create")}><Plus size={15} aria-hidden="true" /> New return case</Button>
      )} />
      {tab === "records" && <ReturnList onCreate={() => setTab("create")} />}
      {tab === "create" && <NewReturnCase invoice={params.get("invoice") || ""} onCreated={() => setTab("records")} />}
      {tab === "refunds" && <Refunds />}
      {tab === "exchanges" && <Exchanges />}
      {tab === "damaged" && <DamagedStock />}
      {tab === "credits" && <StoreCredits />}
      {tab === "reports" && <ReturnSummary />}
    </div>
  );
}
