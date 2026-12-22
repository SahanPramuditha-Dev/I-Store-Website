import { Outlet, useLocation } from "react-router-dom";
import { PageHeader } from "../../components/UI";
import { findNavPage } from "../../config/navigation";
import "./inventory.css";

export default function InventoryModuleLayout() {
  const { pathname } = useLocation();
  return (
    <div className="inventory-module flex min-w-0 flex-col gap-3">
      <PageHeader title={findNavPage(pathname)?.label || "Products"} />
      <div className="min-w-0">
        <Outlet />
      </div>
    </div>
  );
}
