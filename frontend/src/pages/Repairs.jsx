import { ActionDropdown, DropdownPanel } from "../components/Dropdown";
import { useMemo, useState, useEffect, useRef } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { useCachedQuery } from "../hooks/useCachedQuery";
import { apiService } from "../lib/apiService";
import api from "../lib/api";
import { openPrintCenter } from "../lib/printCenter";
import { useFeedback } from "../components/FeedbackProvider";
import { AppSelect, AppTableHead, AppTableShell, Badge, Button, Input, Loading, PageTitle, Select, Table } from "../components/UI";
import CustomerPicker from "../components/pos/CustomerPicker";
import RepairPhotos from "../components/RepairPhotos";
import RepairKanban from "../components/RepairKanban";
import AppModal from "../components/layout/AppModal";
import PortalRequestReview, { usePortalRequests } from "../components/PortalRequestReview";
import { usePermissionUI } from "../hooks/usePermissionUI";
import { useShopRules } from "../hooks/useShopRules";
import { MenuItem } from "@mui/material";
import {
  CheckCircle2, Loader2, Wrench, LayoutGrid, List, Search,
  Plus, Filter, Clock, MoreVertical, Bell, AlertTriangle, UserCheck, Phone,
  CheckCheck, X, Sparkles, MessageSquare, Send, Smartphone, User, Mail,
  Calendar, DollarSign, RotateCcw, Printer, Info, Cpu, CreditCard, History,
  AlertCircle, ExternalLink, ShieldCheck, ChevronDown, Trash2, ShoppingCart
} from "lucide-react";
import { isValidLuhnIMEI } from "../lib/tableUtils";
import { toLocalIsoDate, formatDate, formatDateTime } from "../lib/dateParser";

const REPAIR_STATUS_OPTIONS = [
  "pending",
  "diagnosing",
  "waiting_for_approval",
  "waiting_for_parts",
  "repairing",
  "quality_checking",
  "completed",
  "delivered",
  "cancelled",
];

const REPAIR_STATUS_LABELS = {
  pending: "Pending",
  diagnosing: "Diagnosing",
  waiting_for_approval: "Waiting for Approval",
  waiting_for_parts: "Waiting for Parts",
  repairing: "Repairing",
  quality_checking: "Quality Checking",
  completed: "Completed",
  delivered: "Delivered",
  cancelled: "Cancelled",
};

function normalizeStatus(value) {
  const text = String(value || "").trim().toLowerCase();
  const aliases = {
    "waiting for approval": "waiting_for_approval",
    "waiting for parts": "waiting_for_parts",
    "quality checking": "quality_checking",
    "in progress": "repairing",
  };
  return aliases[text] || text;
}

function matchesRepairStage(status, filter) {
  if (filter === "All Status") return true;
  if (filter === "In Progress") {
    return ["diagnosing", "repairing", "waiting_for_parts", "waiting_for_approval", "quality_checking"].includes(status);
  }
  if (filter === "Ready for Pickup") return status === "completed";
  if (filter === "Completed") return status === "delivered";
  return status === normalizeStatus(filter);
}

function statusLabel(value) {
  const normalized = normalizeStatus(value);
  return REPAIR_STATUS_LABELS[normalized] || String(value || "Pending");
}

function statusTone(status) {
  const normalized = normalizeStatus(status);
  if (normalized === "delivered") return "green";
  if (normalized === "completed") return "sky";
  if (["repairing", "waiting_for_parts", "waiting_for_approval", "quality_checking"].includes(normalized)) return "amber";
  if (normalized === "diagnosing") return "indigo";
  return "slate";
}

const REPAIR_COLUMNS = [
  { key: "ticket_no", label: "Ticket #", sortable: true },
  { key: "customer_name", label: "Customer", sortable: true },
  { key: "customer_phone", label: "Phone", sortable: true },
  { key: "device_model", label: "Device", sortable: true },
  { key: "issue", label: "Issue", sortable: false },
  { key: "priority", label: "Priority", sortable: true },
  { key: "sla", label: "SLA", sortable: false },
  { key: "technician", label: "Technician", sortable: true },
  { key: "estimated_cost", label: "Est. Cost", sortable: true },
  { key: "advance_payment", label: "Advance", sortable: false },
  { key: "balance", label: "Balance", sortable: true },
  { key: "status", label: "Status", sortable: true },
  { key: "created_at", label: "Date", sortable: true },
  { key: "parts", label: "Parts", sortable: false },
];

const DEFAULT_VISIBLE_COLUMNS = REPAIR_COLUMNS.reduce((acc, col) => {
  acc[col.key] = true;
  return acc;
}, {});
DEFAULT_VISIBLE_COLUMNS.customer_phone = false;
DEFAULT_VISIBLE_COLUMNS.sla = false;
DEFAULT_VISIBLE_COLUMNS.advance_payment = false;
DEFAULT_VISIBLE_COLUMNS.balance = false;
DEFAULT_VISIBLE_COLUMNS.parts = false;

const fetchRepairsList = () => apiService.repairs.list({ pageSize: 1000 });
const fetchCustomersList = () => apiService.customers.list({ pageSize: 1000 }).then(res => res.items);
const fetchStaffList = () => apiService.staff.list().then(res => res.data);

const EMPTY_REPAIR = {
  customer_id: "", device_model: "", imei: "", issue: "", condition_notes: "", accessories: "", technician: "",
  estimated_completion: "", estimated_cost: 0, advance_payment: 0, notes: "", priority: "Normal",
};

// The server keeps UTC; the date box works in this computer's own time.
function toLocalInput(value) {
  const time = value ? new Date(value) : null;
  if (!time || Number.isNaN(time.getTime())) return "";
  return new Date(time.getTime() - time.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

const fromLocalInput = (value) => (value ? new Date(value).toISOString() : null);

const isLate = (repair) => Boolean(repair.estimated_completion) && Date.parse(repair.estimated_completion) < Date.now()
  && !["completed", "delivered", "cancelled"].includes(normalizeStatus(repair.status));

export default function Repairs() {
  const { repair_categories: repairCategories, device_brands: deviceBrands } = useShopRules();
  const navigate = useNavigate();
  const location = useLocation();
  const dashboardRepairIds = location.state?.dashboardRepairIds;
  const dashboardRepairFilter = useMemo(
    () => Array.isArray(dashboardRepairIds) ? new Set(dashboardRepairIds.map(String)) : null,
    [dashboardRepairIds],
  );
  const [searchParams, setSearchParams] = useSearchParams();
  const { toast, confirm, prompt } = useFeedback();
  const { data: repairsData, loading, error, refetch, setData: setCacheData } = useCachedQuery(
    "repairs",
    fetchRepairsList
  );
  const data = useMemo(() => {
    if (Array.isArray(repairsData)) return repairsData;
    if (Array.isArray(repairsData?.items)) return repairsData.items;
    return [];
  }, [repairsData]);
  const refreshRepairs = refetch;

  const setData = (updater) => {
    setCacheData((prev) => {
      const currentItems = Array.isArray(prev) ? prev : prev?.items || [];
      const newItems = typeof updater === "function" ? updater(currentItems) : (updater?.items ?? updater);
      return {
        ...prev,
        items: newItems,
        total: prev?.total ?? newItems.length
      };
    });
  };

  const customersQuery = useCachedQuery("customers", fetchCustomersList);
  const customers = customersQuery.data || [];
  const customersFetch = {
    data: customers,
    setData: (updater) => {
      customersQuery.setData((currentItems = []) => {
        return typeof updater === "function" ? updater(currentItems) : updater;
      });
    }
  };
  const [query, setQuery] = useState("");
  const [boardToolbar, setBoardToolbar] = useState(null);
  const [view, setView] = useState("table"); // table | kanban
  const [showPortalRequests, setShowPortalRequests] = useState(false);
  const canViewPortalRequests = usePermissionUI("repairs.view").allowed;
  const portalRequests = usePortalRequests(canViewPortalRequests);
  const pendingPortalRequests = portalRequests.data?.filter((request) => request.status === "pending").length ?? 0;
  const [showFilters, setShowFilters] = useState(false);
  const [repairPickerOpen, setRepairPickerOpen] = useState(false);
  const [pickedCustomer, setPickedCustomer] = useState(null);
  const deviceModelRef = useRef(null);
  const customerNameRef = useRef(null);
  const [repairPhotos, setRepairPhotos] = useState([]);
  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState(EMPTY_REPAIR);
  const [imeiIntelligence, setImeiIntelligence] = useState(null);
  const [checkingImei, setCheckingImei] = useState(false);
  const [diagnosingAI, setDiagnosingAI] = useState(false);
  const [aiDiagnosisResult, setAiDiagnosisResult] = useState(null);

  const runAIDiagnose = async () => {
    if (!form.issue.trim()) {
      toast("Please enter an issue description first", "warning");
      return;
    }
    setDiagnosingAI(true);
    try {
      const parts = (form.device_model || "").split(" ");
      const brand = parts[0] || "Unknown";
      const model = parts.slice(1).join(" ") || form.device_model || "Device";

      const res = await api.post("/api/ai/repair-diagnose", {
        device_brand: brand,
        device_model: model,
        issue_description: form.issue,
      });

      const data = res.data;
      setAiDiagnosisResult(data);

      // Auto-fill suggested labor cost if available
      if (data.estimated_cost && Number(data.estimated_cost) > 0) {
        setForm((prev) => ({
          ...prev,
          estimated_cost: Number(data.estimated_cost),
          notes: prev.notes ? `${prev.notes}\n[AI Diagnosis]: ${data.probable_cause}` : `[AI Diagnosis]: ${data.probable_cause}`
        }));
      }

      toast("AI Diagnosis complete!", "success");
    } catch (err) {
      toast("Failed to run AI diagnosis", "error");
    } finally {
      setDiagnosingAI(false);
    }
  };


  useEffect(() => {
    const clean = (form.imei || "").trim();
    if (clean.length < 5) {
      setImeiIntelligence(null);
      return;
    }
    const timer = setTimeout(async () => {
      setCheckingImei(true);
      try {
        const res = await api.get(`/inventory/serials/lookup-imei/${clean}`);
        setImeiIntelligence(res.data);
      } catch (e) {
        setImeiIntelligence(null);
      } finally {
        setCheckingImei(false);
      }
    }, 350);
    return () => clearTimeout(timer);
  }, [form.imei]);
  const [newCustomer, setNewCustomer] = useState({ name: '', phone: '', email: '', address: '' });
  const canEditRepair = usePermissionUI("repairs.edit").allowed;
  const [repairEdit, setRepairEdit] = useState(null);
  const [savingRepairEdit, setSavingRepairEdit] = useState(false);
  const [repairEditError, setRepairEditError] = useState("");
  const [selectedRepair, setSelectedRepair] = useState(null);
  const partsLocked = ["pending", "diagnosing"].includes(normalizeStatus(selectedRepair?.status));
  const [detailsVisible, setDetailsVisible] = useState(false);
  const [detailTab, setDetailTab] = useState("overview");
  const [timeline, setTimeline] = useState([]);
  const [parts, setParts] = useState([]);
  const [repairAdvances, setRepairAdvances] = useState([]);
  const [selectedPart, setSelectedPart] = useState({ item_id: '', quantity: 1 });
  const [partSourceMode, setPartSourceMode] = useState("inventory");
  const usesInventoryParts = detailsVisible && detailTab === "parts" && partSourceMode === "inventory";
  const [partSearchQuery, setPartSearchQuery] = useState("");
  const [isPartDropdownOpen, setIsPartDropdownOpen] = useState(false);
  const [inventoryResult, setInventoryResult] = useState(null);
  const [inventoryRevision, setInventoryRevision] = useState(0);
  const partSearch = partSearchQuery.trim();
  const refreshInventory = () => setInventoryRevision((value) => value + 1);

  useEffect(() => {
    if (!usesInventoryParts || !isPartDropdownOpen) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const { data } = await api.get("/inventory", {
          params: { page_size: 35, search: partSearch || undefined },
          signal: controller.signal,
        });
        if (!controller.signal.aborted) {
          setInventoryResult({ search: partSearch, revision: inventoryRevision, items: data || [] });
        }
      } catch {
        if (!controller.signal.aborted) {
          setInventoryResult({ search: partSearch, revision: inventoryRevision, items: [], error: true });
        }
      }
    }, partSearch ? 250 : 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [usesInventoryParts, isPartDropdownOpen, partSearch, inventoryRevision]);

  const currentInventory = inventoryResult?.search === partSearch && inventoryResult.revision === inventoryRevision
    ? inventoryResult : null;
  const filteredInventoryParts = currentInventory?.items || [];
  const [manualPart, setManualPart] = useState({ name: "", unit_cost: "", quantity: 1 });
  const partDropdownRef = useRef(null);
  const [priorityFilter, setPriorityFilter] = useState("All Priority");
  const [dateFilter, setDateFilter] = useState("All Dates");

  // AI SLA Risk Analyzer
  const [showSlaRiskModal, setShowSlaRiskModal] = useState(false);
  const [slaRiskLoading, setSlaRiskLoading] = useState(false);
  const [slaRiskData, setSlaRiskData] = useState(null);

  const [slaRiskError, setSlaRiskError] = useState("");

  const fetchRepairSlaRisks = async () => {
    setSlaRiskData(null);
    setSlaRiskError("");
    setShowSlaRiskModal(true);
    setSlaRiskLoading(true);
    try {
      const res = await api.get("/api/ai/repair-sla-risks", { params: { use_ai: false } });
      setSlaRiskData(res.data);
    } catch (err) {
      setSlaRiskError(err.userMessage || "Couldn’t load repair SLA risks.");
    } finally {
      setSlaRiskLoading(false);
    }
  };

  const [selectedRows, setSelectedRows] = useState([]);
  const [activeRowIndex, setActiveRowIndex] = useState(0);
  const [tableSortBy, setTableSortBy] = useState("created_at");
  const [tableSortDir, setTableSortDir] = useState("desc");
  const [tablePage, setTablePage] = useState(0);
  const [tableRowsPerPage, setTableRowsPerPage] = useState(25);
  const [visibleColumns, setVisibleColumns] = useState(DEFAULT_VISIBLE_COLUMNS);
  const [columnsMenuAnchor, setColumnsMenuAnchor] = useState(null);
  const [rowMenuAnchor, setRowMenuAnchor] = useState(null);
  const [rowMenuRepair, setRowMenuRepair] = useState(null);
  const [viewportHeight, setViewportHeight] = useState(() => (typeof window !== "undefined" ? window.innerHeight : 900));
  const hydratedFromQuery = useRef(false);
  const searchInputRef = useRef(null);

  useEffect(() => {
    const onResize = () => {
      setViewportHeight(window.innerHeight);
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => {
    const handleClickOutside = (e) => {
      if (partDropdownRef.current && !partDropdownRef.current.contains(e.target)) {
        setIsPartDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const isCompactHeight = viewportHeight <= 900;

  const [detailRevision, setDetailRevision] = useState(0);
  const [detailResult, setDetailResult] = useState(null);
  const detailRepairId = selectedRepair?.id;
  const detailKey = `${detailRepairId}:${detailTab}:${detailRevision}`;
  const tabReady = ["overview", "photos"].includes(detailTab) || (detailResult?.key === detailKey && !detailResult.error);
  const tabError = detailResult?.key === detailKey && detailResult.error;
  const refreshDetailTab = () => setDetailRevision((value) => value + 1);

  useEffect(() => {
    if (!detailsVisible || !detailRepairId || ["overview", "photos"].includes(detailTab)) return;
    const controller = new AbortController();
    const requests = {
      parts: [`/repairs/${detailRepairId}/parts`, setParts],
      financials: [`/advance-payments/repair/${detailRepairId}`, setRepairAdvances],
      timeline: [`/repairs/${detailRepairId}/timeline`, setTimeline],
    };
    const [url, setRows] = requests[detailTab];
    api.get(url, { signal: controller.signal })
      .then(({ data }) => {
        if (controller.signal.aborted) return;
        setRows(Array.isArray(data) ? data : []);
        setDetailResult({ key: detailKey, error: false });
      })
      .catch(() => {
        if (!controller.signal.aborted) setDetailResult({ key: detailKey, error: true });
      });
    return () => controller.abort();
  }, [detailsVisible, detailRepairId, detailTab, detailKey]);

  const showDetails = (repair) => {
    setSelectedRepair(repair);
    setDetailTab("overview");
    setSelectedPart({ item_id: "", quantity: 1 });
    setPartSearchQuery("");
    setIsPartDropdownOpen(false);
    setParts([]);
    setTimeline([]);
    setRepairAdvances([]);
    setDetailResult(null);
    setDetailsVisible(true);
  };

  const addInventoryPart = async () => {
    if (!selectedPart.item_id) return toast("Select a replacement part first", "warning");
    const currentStatus = normalizeStatus(selectedRepair?.status);
    if (currentStatus === "pending" || currentStatus === "diagnosing") {
      return toast("Parts can only be consumed once estimate is approved (In Progress / Repairing)", "warning");
    }
    const item = filteredInventoryParts.find((row) => row.id === selectedPart.item_id);
    if (item && item.quantity < (selectedPart.quantity || 1)) {
      return toast(`Insufficient stock for ${item.name} (${item.quantity} available)`, "warning");
    }
    try {
      const res = await api.post(`/repairs/${selectedRepair.id}/consume-part`, {
        item_id: Number(selectedPart.item_id),
        quantity: Number(selectedPart.quantity || 1)
      });
      const { data: updatedParts } = await api.get(`/repairs/${selectedRepair.id}/parts`);
      setParts(updatedParts);
      if (res.data?.estimated_cost !== undefined) {
        setSelectedRepair(prev => ({
          ...prev,
          estimated_cost: res.data.estimated_cost,
          outstanding_balance: res.data.outstanding_balance
        }));
      }
      setSelectedPart({ item_id: '', quantity: 1 });
      setPartSearchQuery("");
      setIsPartDropdownOpen(false);
      refreshInventory();
      refreshRepairs();
      toast("Part consumed from inventory & estimate updated", "success");
    } catch (err) {
      toast(err?.response?.data?.detail || "Failed to add part (check stock)", "error");
    }
  };

  const addManualPart = async () => {
    if (!manualPart.name.trim()) return toast("Please enter a part or material name", "warning");
    const currentStatus = normalizeStatus(selectedRepair?.status);
    if (currentStatus === "pending" || currentStatus === "diagnosing") {
      return toast("Parts can only be consumed once estimate is approved (In Progress / Repairing)", "warning");
    }
    const cost = parseFloat(manualPart.unit_cost) || 0;
    const qty = Math.max(1, parseInt(manualPart.quantity) || 1);
    try {
      const res = await api.post(`/repairs/${selectedRepair.id}/consume-part`, {
        custom_part_name: manualPart.name.trim(),
        unit_cost: cost,
        quantity: qty
      });
      const { data: updatedParts } = await api.get(`/repairs/${selectedRepair.id}/parts`);
      setParts(updatedParts);
      if (res.data?.estimated_cost !== undefined) {
        setSelectedRepair(prev => ({
          ...prev,
          estimated_cost: res.data.estimated_cost,
          outstanding_balance: res.data.outstanding_balance
        }));
      }
      setManualPart({ name: "", unit_cost: "", quantity: 1 });
      refreshRepairs();
      toast("Manual part added to repair & estimate updated", "success");
    } catch (err) {
      toast(err?.response?.data?.detail || "Failed to add manual part", "error");
    }
  };

  const removePart = async (part) => {
    if (!part || !selectedRepair) return;
    const ok = await confirm("Remove Part?", `Remove "${part.item_name}" from this repair? If it came from inventory, stock will be returned.`);
    if (!ok) return;
    try {
      const res = await api.delete(`/repairs/${selectedRepair.id}/parts/${part.id}`);
      const { data: updatedParts } = await api.get(`/repairs/${selectedRepair.id}/parts`);
      setParts(updatedParts);
      if (res.data?.estimated_cost !== undefined) {
        setSelectedRepair(prev => ({
          ...prev,
          estimated_cost: res.data.estimated_cost,
          outstanding_balance: res.data.outstanding_balance
        }));
      }
      refreshInventory();
      refreshRepairs();
      toast(res.data?.message || "Part removed and stock returned.", "success");
    } catch (err) {
      toast(err?.response?.data?.detail || "Failed to remove part", "error");
    }
  };

  const printTicket = (ticket) => {
    if (!ticket || !ticket.id) {
      return toast("Error: Ticket ID is missing. Refresh and try again.", "error");
    }

    openPrintCenter(navigate, {
      type: "repair",
      ref: ticket.id,
      paper: "a4",
      template: "service",
    });
  };

  const submit = async () => {
    if (!form.device_model.trim() || !form.imei.trim()) {
      return toast("Enter the device model and the IMEI or serial number", "warning");
    }

    try {
      let customerId = null;
      if (form.customer_id === "new") {
        if (!newCustomer.name || !newCustomer.phone) {
          return toast("Please provide the new customer's name and phone number", "warning");
        }
        const { data: customer } = await api.post('/customers', newCustomer);
        customersFetch.setData([...(customersFetch.data || []), customer]);
        customerId = customer.id;
      } else if (form.customer_id) {
        customerId = Number(form.customer_id);
      }

      const payload = {
        ...form,
        customer_id: customerId,
        technician: form.technician || null,
        condition_notes: form.condition_notes.trim() || null,
        accessories: form.accessories.trim() || null,
        estimated_completion: fromLocalInput(form.estimated_completion),
        photos: repairPhotos,
      };

      const { data: newTicket } = await api.post('/repairs', payload);
      
      setRepairPhotos([]);
      // Reset form immediately
      setForm(EMPTY_REPAIR);
      setNewCustomer({ name: '', phone: '', email: '', address: '' });
      
      // Update data
      setData([newTicket, ...(data || [])]);
      
      // Close modal
      setShowCreate(false);
      
      toast("Repair ticket created successfully", "success");
      
      // Wait a moment for modal to close, then ask about printing
      setTimeout(async () => {
        const ok = await confirm("Print Job Card?", `Would you like to print the Job Card for ticket #${newTicket.ticket_no}?`);
        if (ok) {
          console.log("User confirmed printing");
          printTicket(newTicket);
        }
      }, 500);
    } catch (err) {
      console.error("Submit error:", err);
      toast(typeof err.response?.data?.detail === "string" ? err.response.data.detail : err.userMessage || "The ticket could not be created", "error");
    }
  };

  const [statusUpdateRepair, setStatusUpdateRepair] = useState(null);
  const [statusForm, setStatusForm] = useState({ status: "", note: "", notify: true });

  const openStatusModal = (repair) => {
    setStatusUpdateRepair(repair);
    setStatusForm({ status: normalizeStatus(repair.status), note: "", notify: true });
  };

  const executeStatusUpdate = async () => {
    try {
      const { data: res } = await api.put(`/repairs/${statusUpdateRepair.id}/status?status=${encodeURIComponent(statusForm.status)}&note=${encodeURIComponent(statusForm.note)}`);

      if (res?.repair) {
        setData((data || []).map((r) => (r.id === statusUpdateRepair.id ? { ...r, ...res.repair } : r)));
        if (selectedRepair?.id === statusUpdateRepair.id) {
          setSelectedRepair((prev) => ({ ...(prev || {}), ...res.repair }));
          const { data: tl } = await api.get(`/repairs/${statusUpdateRepair.id}/timeline`);
          setTimeline(tl || []);
        }
      } else {
        setData((data || []).map((r) => (r.id === statusUpdateRepair.id ? { ...r, status: statusForm.status } : r)));
      }
      
      setStatusUpdateRepair(null);
      if (statusForm.notify) {
        toast(`Status updated to ${statusLabel(statusForm.status)} and WhatsApp alert dispatched!`, "success");
      } else {
        toast(`Status updated to ${statusLabel(statusForm.status)}`, "success");
      }
    } catch {
      toast("Failed to update status", "error");
    }
  };

  const cancelRepair = async (repair) => {
    if (!repair) return;
    const reasonInput = await prompt("Cancel Repair", `Enter a reason for cancelling ${repair.ticket_no}.`, {
      placeholder: "Reason, minimum 5 characters",
      multiline: true,
    });
    if (reasonInput === null) return;
    const reason = String(reasonInput || "").trim();
    if (reason.length < 5) {
      toast("Cancellation reason must be at least 5 characters", "warning");
      return;
    }
    const ok = await confirm(
      "Cancel Repair",
      `Cancel ticket ${repair.ticket_no}? Delivered repairs cannot be cancelled, and invoiced repairs must be voided first.`
    );
    if (!ok) return;
    try {
      const { data: res } = await api.post(`/repairs/${repair.id}/cancel`, { reason });
      if (res?.repair) {
        setData((data || []).map((r) => (r.id === repair.id ? { ...r, ...res.repair } : r)));
        if (selectedRepair?.id === repair.id) {
          setSelectedRepair((prev) => ({ ...(prev || {}), ...res.repair }));
          const { data: tl } = await api.get(`/repairs/${repair.id}/timeline`);
          setTimeline(tl || []);
        }
      }
      toast("Repair cancelled successfully", "success");
    } catch (err) {
      toast(err?.response?.data?.message || err?.response?.data?.detail || "Failed to cancel repair", "error");
    }
  };

  const reloadRepairDetails = async (repairId) => {
    const target = (data || []).find((row) => row.id === repairId) || selectedRepair;
    if (target) {
      setSelectedRepair(target);
      refreshDetailTab();
    }
  };

  const printAdvanceReceipt = (advanceId) => {
    openPrintCenter(navigate, {
      type: "advance",
      ref: advanceId,
      paper: "thermal_80",
    });
  };

  const collectRepairAdvance = async () => {
    if (!selectedRepair) return;
    const rawAmount = await prompt("Collect Repair Advance", "Enter the advance amount in LKR.", {
      defaultValue: "0",
      placeholder: "0.00",
    });
    if (rawAmount === null) return;
    const amount = Number(rawAmount || 0);
    if (!Number.isFinite(amount) || amount <= 0) {
      toast("Enter a valid advance amount", "warning");
      return;
    }
    try {
      await api.post("/advance-payments", {
        advance_type: "repair",
        customer_id: selectedRepair.customer_id,
        repair_ticket_id: selectedRepair.id,
        amount,
        payment_method: "cash",
        notes: `Collected from repair details (${selectedRepair.ticket_no})`,
      });
      await refreshRepairs();
      await reloadRepairDetails(selectedRepair.id);
      toast("Advance collected", "success");
    } catch (err) {
      toast(err?.response?.data?.message || err?.response?.data?.detail || "Failed to collect advance", "error");
    }
  };

  const refundRepairAdvance = async (refundable) => {
    if (!selectedRepair) return;
    if (!refundable) {
      toast("No refundable advances available", "warning");
      return;
    }
    const rawAmount = await prompt("Refund Repair Advance", `Enter refund amount for ${refundable.advance_number}.`, {
      defaultValue: String(Math.max(0, Number(refundable.amount || 0) - Number(refundable.refunded_amount || 0))),
      placeholder: "0.00",
    });
    if (rawAmount === null) return;
    const amount = Number(rawAmount || 0);
    if (!Number.isFinite(amount) || amount <= 0) {
      toast("Enter a valid refund amount", "warning");
      return;
    }
    const reason = await prompt("Refund Reason", "Enter the reason for this advance refund.", {
      defaultValue: "Customer cancelled repair",
      placeholder: "Reason, minimum 5 characters",
      multiline: true,
    });
    if (reason === null) return;
    if (String(reason).trim().length < 5) {
      toast("Refund reason must be at least 5 characters", "warning");
      return;
    }
    try {
      await api.patch(`/advance-payments/${refundable.id}/refund`, {
        amount,
        reason: String(reason).trim(),
        notes: `Refunded from repair ${selectedRepair.ticket_no}`,
      });
      await refreshRepairs();
      await reloadRepairDetails(selectedRepair.id);
      toast("Advance refunded", "success");
    } catch (err) {
      toast(err?.response?.data?.message || err?.response?.data?.detail || "Failed to refund advance", "error");
    }
  };

  const notify = async (r) => {
    if (!r) return;
    const phone = r.customer_phone || r.phone;
    if (!phone) {
      return toast("No customer phone available for this repair ticket.", "warning");
    }

    const jobNo = r.ticket_no ? `REP-${r.ticket_no}` : `REP-${r.id}`;
    const device = r.device_model || "Device";
    const statusText = statusLabel(r.status);
    const balance = Number(r.outstanding_balance || r.estimated_cost || 0).toLocaleString();

    const msg = `*Repair Status Update - E Store*\n\n` +
      `Hello ${r.customer_name || "Customer"},\n` +
      `Your repair ticket *#${jobNo}* (${device}) status is now: *${statusText}*.\n` +
      `Balance Due: LKR ${balance}\n\n` +
      `Thank you for trusting E Store!`;

    try {
      const res = await api.post("/api/whatsapp/send-direct", {
        phone,
        message: msg,
        repair_no: jobNo,
        customer_id: r.customer_id ? Number(r.customer_id) : undefined,
        category: "repairs"
      });

      toast({
        title: "WhatsApp Repair Alert Dispatched",
        description: `Status update sent to ${r.customer_name || "Customer"} (${device})`,
        details: `Ticket: #${jobNo} • Status: ${statusText}`,
        tone: "success",
        iconType: "whatsapp",
        timeoutMs: 4500
      });
    } catch (err) {
      const detail = err.response?.data?.detail || err.message || "Failed to dispatch WhatsApp notification.";
      toast({
        title: "WhatsApp Dispatch Failed",
        description: detail,
        tone: "error",
        timeoutMs: 5000
      });
    }
  };

  const sendPickupReminder = async (r) => {
    if (!r) return;
    try {
      await api.post(`/api/repairs/${r.id}/send-pickup-reminder`);
      toast({
        title: "Ready for Pickup Alert Dispatched",
        description: `Official collection notification with balance breakdown sent to ${r.customer_name || "Customer"}.`,
        tone: "success",
        iconType: "whatsapp",
        timeoutMs: 4500
      });
    } catch (err) {
      const detail = err.response?.data?.detail || err.message || "Failed to dispatch pickup reminder.";
      toast({
        title: "Dispatch Failed",
        description: detail,
        tone: "error",
        timeoutMs: 5000
      });
    }
  };

  const staffQuery = useCachedQuery("staff", fetchStaffList);
  const technicians = staffQuery.data || [];
  const techniciansFetch = {
    data: technicians
  };
  const discardRepairDraft = async () => {
    const hasDetails = repairPhotos.length > 0 || [form.customer_id, form.device_model, form.imei, form.issue, form.notes, form.technician, form.condition_notes, form.accessories, form.estimated_completion]
      .some((value) => String(value ?? "").trim()) || form.estimated_cost > 0 || form.advance_payment > 0 || form.priority !== "Normal";
    if (hasDetails && !(await confirm("Discard repair draft?", "The details entered for this ticket will be lost."))) return;
    setRepairPhotos([]);
    setShowCreate(false);
    setForm(EMPTY_REPAIR);
    setNewCustomer({ name: "", phone: "", email: "", address: "" });
    setAiDiagnosisResult(null);
  };

  
  const [statusFilter, setStatusFilter] = useState("All Status");
  const [techFilter, setTechFilter] = useState("All Technicians");
  const technicianFilterOptions = useMemo(
    () => [
      { value: "All Technicians", label: "All Technicians" },
      ...technicians.map((t) => ({ value: t.full_name, label: t.full_name })),
    ],
    [technicians],
  );
  const priorityFilterOptions = useMemo(
    () => [
      { value: "All Priority", label: "All Priority" },
      { value: "Low", label: "Low" },
      { value: "Normal", label: "Normal" },
      { value: "High", label: "High" },
      { value: "Urgent", label: "Urgent" },
    ],
    [],
  );
  const dateFilterOptions = useMemo(
    () => [
      { value: "All Dates", label: "All Dates" },
      { value: "Today", label: "Today" },
      { value: "Last 7 days", label: "Last 7 days" },
      { value: "Older than 3 days", label: "Older than 3 days" },
    ],
    [],
  );
  const bulkTechOptions = useMemo(
    () => technicians.map((t) => ({ value: String(t.id), label: t.full_name })),
    [technicians],
  );

  const [attentionFilter, setAttentionFilter] = useState("");
  const hasFilters = Boolean(query || dashboardRepairFilter || attentionFilter ||
    statusFilter !== "All Status" || techFilter !== "All Technicians" ||
    priorityFilter !== "All Priority" || dateFilter !== "All Dates");
  const clearFilters = () => {
    setQuery("");
    setStatusFilter("All Status");
    setTechFilter("All Technicians");
    setPriorityFilter("All Priority");
    setDateFilter("All Dates");
    setAttentionFilter("");
    if (dashboardRepairFilter) navigate(location.pathname + location.search, { replace: true, state: null });
  };

  const filtered = useMemo(() => {
    const now = Date.now();
    return (data || []).filter((r) => {
      const matchesQuery = !query || 
        (r.ticket_no || "").toLowerCase().includes(query.toLowerCase()) ||
        (r.customer_name || "").toLowerCase().includes(query.toLowerCase()) ||
        (r.device_model || "").toLowerCase().includes(query.toLowerCase()) ||
        (r.imei || "").toLowerCase().includes(query.toLowerCase()) ||
        (r.customer_phone || "").toLowerCase().includes(query.toLowerCase());
      
      let matchesStatus = false;
      const normalizedStatus = normalizeStatus(r.status);
      matchesStatus = matchesRepairStage(normalizedStatus, statusFilter);
      const open = !["completed", "delivered", "cancelled"].includes(normalizedStatus);
      const matchesAttention = !attentionFilter || (open && (attentionFilter === "unassigned"
        ? !r.technician && !r.technician_id
        : Boolean(r.estimated_completion) && Date.parse(r.estimated_completion) < now));
      const matchesTech = techFilter === "All Technicians" || r.technician === techFilter;
      const matchesPriority = priorityFilter === "All Priority" || (r.priority || "Normal") === priorityFilter;
      const ageDays = Math.floor((now - new Date(r.created_at).getTime()) / (1000 * 60 * 60 * 24));
      const matchesDate =
        dateFilter === "All Dates" ||
        (dateFilter === "Today" && ageDays === 0) ||
        (dateFilter === "Last 7 days" && ageDays <= 7) ||
        (dateFilter === "Older than 3 days" && ageDays > 3);

      return (!dashboardRepairFilter || dashboardRepairFilter.has(String(r.id))) && matchesAttention && matchesQuery && matchesStatus && matchesTech && matchesPriority && matchesDate;
    });
  }, [data, query, statusFilter, techFilter, priorityFilter, dateFilter, dashboardRepairFilter, attentionFilter]);

  const sortedRepairs = useMemo(() => {
    const rows = [...filtered];
    rows.sort((a, b) => {
      const valueFor = (row) => {
        if (tableSortBy === "ticket_no") return Number(row.ticket_no || 0);
        if (tableSortBy === "customer_name") return String(row.customer_name || "").toLowerCase();
        if (tableSortBy === "device_model") return String(row.device_model || "").toLowerCase();
        if (tableSortBy === "priority") return String(row.priority || "Normal").toLowerCase();
        if (tableSortBy === "status") return String(row.status || "").toLowerCase();
        if (tableSortBy === "technician") return String(row.technician || "").toLowerCase();
        if (tableSortBy === "estimated_cost") return Number(row.estimated_cost || 0);
        if (tableSortBy === "balance") return Math.max(0, Number(row.estimated_cost || 0) - Number(row.advance_payment || 0));
        if (tableSortBy === "created_at") return new Date(row.created_at || 0).getTime();
        return String(row[tableSortBy] || "").toLowerCase();
      };
      const av = valueFor(a);
      const bv = valueFor(b);
      if (av < bv) return tableSortDir === "asc" ? -1 : 1;
      if (av > bv) return tableSortDir === "asc" ? 1 : -1;
      return 0;
    });
    return rows;
  }, [filtered, tableSortBy, tableSortDir]);

  useEffect(() => {
    if (hydratedFromQuery.current) return;
    hydratedFromQuery.current = true;

    const q = searchParams.get("q") || searchParams.get("search");
    const st = searchParams.get("status");
    const tech = searchParams.get("tech");
    const pr = searchParams.get("priority");
    const dt = searchParams.get("date");
    const sortBy = searchParams.get("sortBy");
    const sortDir = searchParams.get("sortDir");
    const page = Number(searchParams.get("page") || "1");
    const rows = Number(searchParams.get("rows") || "25");
    const viewParam = searchParams.get("view");
    const vc = searchParams.get("vc");

    if (q) setQuery(q);
    if (st) setStatusFilter(st);
    if (tech) setTechFilter(tech);
    if (pr) setPriorityFilter(pr);
    if (dt) setDateFilter(dt);
    if (sortBy) setTableSortBy(sortBy);
    if (sortDir === "asc" || sortDir === "desc") setTableSortDir(sortDir);
    if (!Number.isNaN(page) && page > 0) setTablePage(page - 1);
    if ([10, 25, 50, 100].includes(rows)) setTableRowsPerPage(rows);
    if (viewParam === "table" || viewParam === "kanban") setView(viewParam);
    if (vc) {
      const visible = { ...DEFAULT_VISIBLE_COLUMNS };
      Object.keys(visible).forEach((k) => { visible[k] = false; });
      vc.split(",").forEach((k) => {
        if (Object.prototype.hasOwnProperty.call(visible, k)) visible[k] = true;
      });
      setVisibleColumns(visible);
    }
  }, [searchParams]);

  const pagedRepairs = useMemo(() => {
    const start = tablePage * tableRowsPerPage;
    return sortedRepairs.slice(start, start + tableRowsPerPage);
  }, [sortedRepairs, tablePage, tableRowsPerPage]);
  const visibleRepairColumns = useMemo(
    () => REPAIR_COLUMNS.filter((col) => visibleColumns[col.key]),
    [visibleColumns],
  );
  const tablePageCount = Math.max(1, Math.ceil(sortedRepairs.length / tableRowsPerPage));
  const tableRangeStart = sortedRepairs.length === 0 ? 0 : tablePage * tableRowsPerPage + 1;
  const tableRangeEnd = Math.min(sortedRepairs.length, (tablePage + 1) * tableRowsPerPage);

  useEffect(() => {
    const repairId = searchParams.get("id");
    const creating = searchParams.get("create") === "1";
    if (!creating && !repairId) return;
    if (creating) setShowCreate(true);
    if (repairId) {
      api.get("/repairs", { params: { repair_id: repairId, page_size: 1 } })
        .then(({ data: matches }) => {
          const repair = matches[0];
          if (repair) return showDetails(repair);
          toast("Repair ticket could not be found", "warning");
        })
        .catch(() => toast("Could not open repair ticket", "error"));
    }
    const params = new URLSearchParams(searchParams);
    params.delete("create");
    params.delete("id");
    setSearchParams(params, { replace: true });
  }, [searchParams, setSearchParams]);

  useEffect(() => {
    if (!hydratedFromQuery.current) return;
    const params = new URLSearchParams();
    if (query) params.set("q", query);
    if (statusFilter !== "All Status") params.set("status", statusFilter);
    if (techFilter !== "All Technicians") params.set("tech", techFilter);
    if (priorityFilter !== "All Priority") params.set("priority", priorityFilter);
    if (dateFilter !== "All Dates") params.set("date", dateFilter);
    if (tableSortBy !== "created_at") params.set("sortBy", tableSortBy);
    if (tableSortDir !== "desc") params.set("sortDir", tableSortDir);
    if (tablePage > 0) params.set("page", String(tablePage + 1));
    if (tableRowsPerPage !== 25) params.set("rows", String(tableRowsPerPage));
    if (view !== "table") params.set("view", view);
    const visibleKeys = REPAIR_COLUMNS.filter((c) => visibleColumns[c.key]).map((c) => c.key);
    const allVisible = visibleKeys.length === REPAIR_COLUMNS.length;
    if (!allVisible) params.set("vc", visibleKeys.join(","));
    setSearchParams(params, { replace: true });
  }, [
    query,
    statusFilter,
    techFilter,
    priorityFilter,
    dateFilter,
    tableSortBy,
    tableSortDir,
    tablePage,
    tableRowsPerPage,
    view,
    visibleColumns,
    setSearchParams,
  ]);

  useEffect(() => {
    if (!sortedRepairs.length) {
      setActiveRowIndex(0);
      return;
    }
    if (activeRowIndex > sortedRepairs.length - 1) setActiveRowIndex(0);
  }, [sortedRepairs, activeRowIndex]);

  useEffect(() => {
    setTablePage(0);
  }, [filtered]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key.toLowerCase() === "n" && !["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName)) {
        e.preventDefault();
        setShowCreate(true);
      }
      if (e.key === "/" && !["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName)) {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
      if (e.key.toLowerCase() === "j" && sortedRepairs.length) {
        e.preventDefault();
        setActiveRowIndex((i) => Math.min(i + 1, sortedRepairs.length - 1));
      }
      if (e.key.toLowerCase() === "k" && sortedRepairs.length) {
        e.preventDefault();
        setActiveRowIndex((i) => Math.max(i - 1, 0));
      }
      if (e.key === "Enter" && sortedRepairs[activeRowIndex] && !["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName)) {
        e.preventDefault();
        showDetails(sortedRepairs[activeRowIndex]);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [sortedRepairs, activeRowIndex]);

  const handleSort = (key) => {
    if (tableSortBy === key) {
      setTableSortDir((d) => (d === "asc" ? "desc" : "asc"));
      return;
    }
    setTableSortBy(key);
    setTableSortDir(key === "created_at" ? "desc" : "asc");
  };

  const toggleColumn = (key) => {
    setVisibleColumns((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const openRowMenu = (event, repair) => {
    setRowMenuAnchor(event.currentTarget);
    setRowMenuRepair(repair);
  };

  const closeRowMenu = () => {
    setRowMenuAnchor(null);
    setRowMenuRepair(null);
  };

  const cycleStatus = async (repair) => {
    const order = ["pending", "diagnosing", "waiting_for_approval", "waiting_for_parts", "repairing", "quality_checking", "completed", "delivered"];
    const idx = order.indexOf(normalizeStatus(repair.status));
    const next = order[(idx + 1) % order.length];

    if (next === "delivered" && Number(repair.outstanding_balance || 0) > 0) {
      const ok = await confirm(
        "Outstanding Balance Due",
        `Ticket #${repair.ticket_no || repair.id} has an unpaid balance of LKR ${Number(repair.outstanding_balance).toLocaleString()}.\n\nDeliveries require payment settlement. Would you like to open POS to collect payment now?`
      );
      if (ok) {
        navigate(`/pos?mode=repair&ticket=${encodeURIComponent(repair.ticket_no || repair.id)}`);
      }
      return;
    }

    try {
      await api.put(`/repairs/${repair.id}/status`, null, { params: { status: next, note: "Status updated from quick action" }, timeout: 35000 });
      setData((rows) => rows.map((r) => (r.id === repair.id ? { ...r, status: next } : r)));
      toast(`Moved to ${statusLabel(next)}`, "success");
    } catch (err) {
      const detail = err.userMessage || "Failed to update status";
      toast(detail, "error");
    }
  };

  const bulkStatusUpdate = async (targetStatus) => {
    if (!selectedRows.length) return toast("Select at least one ticket", "warning");
    const ok = await confirm("Bulk Update", `Update ${selectedRows.length} tickets to ${targetStatus}?`);
    if (!ok) return;
    try {
      await Promise.all(selectedRows.map((id) =>
        api.put(`/repairs/${id}/status?status=${encodeURIComponent(targetStatus)}&note=${encodeURIComponent("Bulk status update")}`)
      ));
      setData((data || []).map((r) => (selectedRows.includes(r.id) ? { ...r, status: targetStatus } : r)));
      setSelectedRows([]);
      toast(`Updated ${selectedRows.length} tickets`, "success");
    } catch {
      toast("Bulk update failed", "error");
    }
  };

  const assignTechnicianBulk = async (technicianUserId) => {
    if (!selectedRows.length) return toast("Select at least one ticket", "warning");
    const technician = technicians.find((t) => String(t.id) === String(technicianUserId));
    try {
      const { data: res } = await api.post("/repairs/assign-technician/bulk", {
        repair_ids: selectedRows,
        technician_user_id: Number(technicianUserId),
      });
      const updatedIds = new Set(res?.updated_ids || selectedRows);
      setData((data || []).map((r) => (
        updatedIds.has(r.id)
          ? { ...r, technician: technician?.full_name || r.technician, assigned_technician_user_id: Number(technicianUserId) }
          : r
      )));
      toast(`Assigned technician to ${updatedIds.size} repair(s)`, "success");
      setSelectedRows([]);
    } catch (err) {
      toast(err?.response?.data?.detail || "Failed to assign technician", "error");
    }
  };

  const handedOverToday = useMemo(() => {
    const today = toLocalIsoDate(new Date());
    return (data || []).filter((row) => normalizeStatus(row.status) === "delivered"
      && row.delivered_at && toLocalIsoDate(row.delivered_at) === today).length;
  }, [data]);

  const selectedPartsTotal = useMemo(
    () => (parts || []).reduce((sum, part) => sum + Number(part.quantity || 0) * Number(part.unit_cost || 0), 0),
    [parts]
  );
  const selectedLabor = Number(selectedRepair?.estimated_cost || 0);
  const selectedDeposit = Number(selectedRepair?.advance_payment || 0);
  const selectedEstimateTotal = selectedLabor + selectedPartsTotal;
  const selectedBalanceDue = Math.max(0, selectedEstimateTotal - selectedDeposit);

  const statusPillCounts = useMemo(() => {
    const rows = data || [];
    return [
      { label: "All", count: rows.length, filterValue: "All Status", tone: "all" },
      { label: "Pending", count: rows.filter((r) => normalizeStatus(r.status) === "pending").length, filterValue: "Pending", tone: "pending" },
      {
        label: "In Progress",
        count: rows.filter((r) => ["diagnosing", "repairing", "waiting_for_parts", "waiting_for_approval", "quality_checking"].includes(normalizeStatus(r.status))).length,
        filterValue: "In Progress",
        tone: "inprogress",
      },
      { label: "Ready for Pickup", count: rows.filter((r) => normalizeStatus(r.status) === "completed").length, filterValue: "Ready for Pickup", tone: "ready" },
      { label: "Handed Over", count: rows.filter((r) => normalizeStatus(r.status) === "delivered").length, filterValue: "Completed", tone: "completed" },
      { label: "Cancelled", count: rows.filter((r) => normalizeStatus(r.status) === "cancelled").length, filterValue: "Cancelled", tone: "cancelled" },
    ];
  }, [data]);

  const firstUse = !data?.length && !hasFilters;
  const advancedFilters = [
    { label: "Technician", value: techFilter, defaultValue: "All Technicians", setValue: setTechFilter, options: technicianFilterOptions },
    { label: "Priority", value: priorityFilter, defaultValue: "All Priority", setValue: setPriorityFilter, options: priorityFilterOptions },
    { label: "Date", value: dateFilter, defaultValue: "All Dates", setValue: setDateFilter, options: dateFilterOptions },
  ];
  const activeAdvancedFilters = advancedFilters.filter(({ value, defaultValue }) => value !== defaultValue);
  const attentionCounts = { overdue: 0, unassigned: 0 };
  for (const repair of data || []) {
    if (["completed", "delivered", "cancelled"].includes(normalizeStatus(repair.status))) continue;
    if (!repair.technician && !repair.technician_id) attentionCounts.unassigned += 1;
    if (repair.estimated_completion && Date.parse(repair.estimated_completion) < Date.now()) attentionCounts.overdue += 1;
  }

  if (loading) return <Loading text="Loading repairs..." />;
  if (error) return <div className="text-rose-800 dark:text-rose-400 p-8 flex items-center gap-3 bg-rose-500/10 rounded-2xl border border-rose-500/20"><MoreVertical className="rotate-90" /> {error}</div>;

  return (
    <div className="min-h-0 pb-4 pr-1">
    <div className={`repairs-management-page min-h-0 flex flex-col gap-5 animate-in fade-in duration-700 ${isCompactHeight ? "is-compact-height" : ""}`}>
      {dashboardRepairFilter && (
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-indigo-200 px-3 py-2 text-sm dark:border-indigo-400/25">
          <span>{location.state?.dashboardRepairLabel || "Dashboard repairs"}</span>
          <button type="button" className="font-semibold underline" onClick={() => navigate(location.pathname + location.search, { replace: true, state: null })}>Clear dashboard filter</button>
        </div>
      )}
      {showPortalRequests && <PortalRequestReview onClose={() => setShowPortalRequests(false)} />}

      <div className="repairs-workspace-grid min-h-0 flex-1 grid grid-cols-12 gap-4">
      <div className="col-span-12 repairs-jobs-panel min-h-0 bg-white dark:bg-slate-900 border border-token-border-subtle rounded-xl overflow-hidden shadow-sm flex flex-col">
        {firstUse && canViewPortalRequests && <div className="flex justify-end p-3">
          {canViewPortalRequests && (
          <Button size="sm" variant="secondary" onClick={() => setShowPortalRequests(true)}>
            <MessageSquare size={16} /> Portal requests
            {pendingPortalRequests > 0 && <span className="rounded-md bg-amber-100 px-1.5 text-amber-900 dark:bg-amber-900 dark:text-amber-100" aria-label={`${pendingPortalRequests} pending`}>{pendingPortalRequests}</span>}
          </Button>
        )}

        </div>}
        {!firstUse && <div className={`repairs-jobs-toolbar border-b border-token-border-subtle dark:border-white/5 bg-surface-ground dark:bg-white/[0.01] ${isCompactHeight ? "p-4 space-y-3" : "p-4 space-y-3"}`}>
          <div className="repairs-jobs-title-row flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3"><h3 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">Repair Jobs</h3>

            </div>
            <div role="group" aria-label="Repair actions" className="flex flex-wrap items-center gap-2">
              {canViewPortalRequests && (
          <Button size="sm" variant="secondary" onClick={() => setShowPortalRequests(true)}>
            <MessageSquare size={16} /> Portal requests
            {pendingPortalRequests > 0 && <span className="rounded-md bg-amber-100 px-1.5 text-amber-900 dark:bg-amber-900 dark:text-amber-100" aria-label={`${pendingPortalRequests} pending`}>{pendingPortalRequests}</span>}
          </Button>
        )}
        <Button size="sm" onClick={() => setShowCreate(true)} className="repairs-primary-action flex items-center gap-2"><Plus size={16} /> Create repair job</Button>
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="repairs-status-strip flex flex-nowrap xl:flex-wrap overflow-x-auto xl:overflow-visible items-center gap-2 text-[11px] font-bold text-slate-500 dark:text-slate-400 pb-1">
              {statusPillCounts.map((pill) => (
                <button
                  key={pill.label}
                  type="button"
                  aria-pressed={statusFilter === pill.filterValue}
                  onClick={() => setStatusFilter(pill.filterValue)}
                  className={`repair-status-filter tone-${pill.tone} inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 transition ${statusFilter === pill.filterValue ? "is-active" : ""}`}
                >
                  <span>{pill.label}</span>
                  <span className="rounded-md bg-surface-ground dark:bg-white/10 px-1.5 py-0.5 text-[10px] text-token-text-secondary dark:text-slate-200">{pill.count}</span>
                </button>
              ))}
            </div>

            {handedOverToday > 0 && <p className="text-xs text-token-text-secondary">Handed over today <strong className="ml-1 tabular-nums">{handedOverToday}</strong></p>}
          </div>

          <div className="repairs-toolbar-row flex flex-wrap items-center justify-between gap-3">
            <div className="relative group flex-1 min-w-[220px] xl:min-w-[280px] w-full xl:max-w-[620px]">
              <Search className="absolute left-4 top-3.5 text-slate-500 group-focus-within:text-indigo-400 transition-colors" size={18} />
              <input 
                ref={searchInputRef}
                className={`w-full bg-[#0f172a] border border-white/10 rounded-xl pl-12 pr-4 text-sm text-white focus:outline-none focus:border-indigo-500/50 focus:ring-2 focus:ring-indigo-500/15 transition-all ${isCompactHeight ? "py-2.5" : "py-3"}`}
                placeholder="Search ticket, customer, device..."
                value={query}
                onChange={e => setQuery(e.target.value)}
              />
            </div>
            <div className="repairs-filter-row flex flex-wrap items-center gap-2">
              <Button size="sm" variant="secondary" aria-expanded={showFilters} aria-controls="repair-advanced-filters"
                onClick={() => setShowFilters((open) => !open)}><Filter size={14} /> Filters</Button>
              {hasFilters && <Button size="sm" variant="secondary" onClick={clearFilters}>Clear filters</Button>}
              <Button size="sm" variant="secondary" onClick={fetchRepairSlaRisks}><Sparkles size={14} /> SLA Risk Alerts</Button>
              {view === "kanban" && <div ref={setBoardToolbar} />}
            <div role="group" aria-label="Repair view" className="flex items-center p-1 bg-slate-100 dark:bg-white/5 rounded-xl border border-slate-200 dark:border-white/10">
              <button type="button" aria-label="List view" aria-pressed={view === "table"} onClick={() => setView("table")} className={`p-2 rounded-lg transition-all ${view === 'table' ? 'bg-indigo-600 text-white shadow-md' : 'text-slate-600 dark:text-slate-400 hover:text-slate-950 dark:hover:text-white'}`}><List size={18} /></button>
              <button type="button" aria-label="Board view" aria-pressed={view === "kanban"} onClick={() => setView("kanban")} className={`p-2 rounded-lg transition-all ${view === 'kanban' ? 'bg-indigo-600 text-white shadow-md' : 'text-slate-600 dark:text-slate-400 hover:text-slate-950 dark:hover:text-white'}`}><LayoutGrid size={18} /></button>
            </div>
              {view === "table" && <Button size="sm" variant="secondary" onClick={(event) => setColumnsMenuAnchor(event.currentTarget)}>Table options</Button>}
            </div>
          </div>
          {showFilters && (
            <div id="repair-advanced-filters" className="flex flex-wrap gap-3 rounded-lg border border-token-border-subtle p-3">
              <div className="flex w-full flex-wrap gap-2" role="group" aria-label="Repair attention filters">
              {["overdue", "unassigned"].map((filter) => (
                <Button key={filter} size="sm" variant="secondary" aria-pressed={attentionFilter === filter}
                  onClick={() => setAttentionFilter((current) => current === filter ? "" : filter)}>
                  {filter === "overdue" ? "Overdue" : "Unassigned"}{attentionCounts[filter] > 0 && ` (${attentionCounts[filter]})`}
                </Button>
              ))}
              </div>
              {advancedFilters.map(({ label, value, setValue, options }) => (
                <div key={label} className="min-w-[140px]">
                  <p className="mb-1 text-xs font-medium text-token-text-secondary">{label}</p>
                  <AppSelect aria-label={label} value={value} onChange={(event) => setValue(event.target.value)} options={options} />
                </div>
              ))}
            </div>
          )}
          {(activeAdvancedFilters.length > 0 || attentionFilter) && (
            <div className="flex flex-wrap gap-2">
              {attentionFilter && <button type="button" onClick={() => setAttentionFilter("")} aria-label="Remove attention filter"
                className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2.5 py-1 text-sm text-indigo-800 dark:bg-indigo-950 dark:text-indigo-200">
                {attentionFilter === "overdue" ? "Overdue" : "Unassigned"} <X size={12} />
              </button>}
              {activeAdvancedFilters.map(({ label, value, setValue, defaultValue }) => (
                <button key={label} type="button" aria-label={`Remove ${label} filter`}
                  onClick={() => setValue(defaultValue)} className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2.5 py-1 text-sm text-indigo-800 dark:bg-indigo-950 dark:text-indigo-200">
                  {label} · {value}<X size={12} />
                </button>
              ))}
            </div>
          )}
          {view === "table" && selectedRows.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 rounded-lg bg-indigo-50 p-2 dark:bg-indigo-950/50">
              <span className="px-2 text-sm font-semibold">{selectedRows.length} selected</span>
               <button onClick={() => bulkStatusUpdate("repairing")} className="px-3 h-9 rounded-lg bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-800 dark:text-indigo-200 text-[11px] font-bold transition">Mark repairing</button>
               <button onClick={() => bulkStatusUpdate("completed")} className="px-3 h-9 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-800 dark:text-emerald-200 text-[11px] font-bold transition">Mark ready</button>
              <AppSelect
                 className="repair-select h-10 min-w-[150px] max-w-[220px] !w-auto"
                 value=""
                 onChange={(e) => e.target.value && assignTechnicianBulk(e.target.value)}
                 options={bulkTechOptions}
                 placeholder="Assign technician"
                 minWidth={150}
                 maxWidth={220}
               />
            </div>
          )}
        </div>}

        <div className="min-h-0 flex-1">
        {filtered.length === 0 ? (
          <div className="grid justify-items-center gap-2 px-4 py-10 text-center">
            <h4 className="font-semibold">{hasFilters ? "No matching repair jobs" : "No repair jobs yet"}</h4>
            <p className="text-sm text-token-text-secondary">{hasFilters ? "Clear filters to see more jobs." : "Create a job to start tracking a customer's repair."}</p>
            <Button size="sm" variant={hasFilters ? "secondary" : undefined} onClick={hasFilters ? clearFilters : () => setShowCreate(true)}>
              {hasFilters ? "Clear filters" : "Create Repair Job"}
            </Button>
          </div>
        ) : view === "kanban" ? (
          <div className="h-full min-w-0 overflow-y-auto p-3 sm:p-4">
             <RepairKanban
               repairs={filtered}
               toolbar={boardToolbar}
               stages={REPAIR_STATUS_OPTIONS.filter((status) => matchesRepairStage(status, statusFilter)).map((key) => ({
                 key,
                 label: key === "completed" ? "Ready for pickup" : key === "delivered" ? "Handed over" : statusLabel(key),
               }))}
               normalizeStatus={normalizeStatus}
               onStartDiagnosis={cycleStatus}
               onMoreActions={openRowMenu}
               onStatusChange={async (id, status) => {
               try {
                 await api.put(`/repairs/${id}/status?status=${encodeURIComponent(status)}&note=${encodeURIComponent("Moved in board view")}`);
                 setData((rows) => rows.map((r) => (r.id === id ? { ...r, status: normalizeStatus(status) } : r)));
                 toast(`Moved to ${statusLabel(status)}`, "success");
               } catch (error) {
                 toast(error.userMessage || "Failed to move ticket", "error");
               }
             }} onViewDetails={showDetails} />
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <div className="repairs-table-shell flex min-h-0 flex-1 flex-col overflow-hidden">
              <AppTableShell minWidth={1120} className="rounded-none border-0">
                <AppTableHead>
                  <tr>
                    <th className="w-12 px-3 py-3">
                      <input
                        type="checkbox"
                        className="h-4 w-4 rounded border-token-border-subtle dark:border-white/20 bg-surface-ground dark:bg-black/30 accent-indigo-500"
                        checked={sortedRepairs.length > 0 && selectedRows.length === sortedRepairs.length}
                        onChange={(e) => setSelectedRows(e.target.checked ? sortedRepairs.map((r) => r.id) : [])}
                        aria-label="Select all repair tickets"
                      />
                    </th>
                    {visibleRepairColumns.map(({ key, label, sortable }) => (
                      <th key={key} className={`px-3 py-3 ${key === "estimated_cost" ? "text-right" : "text-left"}`}>
                        {!sortable ? label : (
                          <button
                            type="button"
                            onClick={() => handleSort(key)}
                            className="inline-flex items-center gap-1 font-black uppercase tracking-widest text-slate-600 hover:text-indigo-700 dark:text-slate-400 dark:hover:text-slate-200"
                          >
                            {label}
                            {tableSortBy === key ? <span className="text-[9px] text-indigo-700 dark:text-indigo-300">{tableSortDir === "asc" ? "Asc" : "Desc"}</span> : null}
                          </button>
                        )}
                      </th>
                    ))}
                    <th className="px-3 py-3 text-right">Actions</th>
                  </tr>
                </AppTableHead>
                <tbody className="divide-y divide-white/5">
                  {pagedRepairs.map((r, idx) => {
                    const createdDays = Math.floor((Date.now() - new Date(r.created_at).getTime()) / (1000 * 60 * 60 * 24));
                    const overdue = !["completed", "delivered", "cancelled"].includes(normalizeStatus(r.status)) && createdDays > 3;
                    const balance = Math.max(0, (r.estimated_cost || 0) - (r.advance_payment || 0));
                    const rowGlobalIndex = tablePage * tableRowsPerPage + idx;
                    return (
                      <tr key={r.id} className={`${rowGlobalIndex === activeRowIndex ? "bg-indigo-500/10" : ""} hover:bg-slate-100 dark:hover:bg-white/[0.03]`}>
                        <td className="px-3 py-3">
                          <input
                            type="checkbox"
                            className="h-4 w-4 rounded border-token-border-subtle dark:border-white/20 bg-surface-ground dark:bg-black/30 accent-indigo-500"
                            checked={selectedRows.includes(r.id)}
                            onChange={(e) => setSelectedRows(e.target.checked ? [...selectedRows, r.id] : selectedRows.filter(id => id !== r.id))}
                            aria-label={`Select repair ticket ${r.ticket_no}`}
                          />
                        </td>
                        {visibleColumns.ticket_no && <td className="px-3 py-3"><button type="button" className="rounded font-semibold text-indigo-700 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 dark:text-indigo-300" onClick={() => showDetails(r)}>#{r.ticket_no}</button></td>}
                        {visibleColumns.customer_name && <td className="px-3 py-3 font-bold text-slate-900 dark:text-slate-100">{r.customer_name || "-"}</td>}
                        {visibleColumns.customer_phone && <td className="px-3 py-3 text-slate-600 dark:text-slate-400">{r.customer_phone || "—"}</td>}
                        {visibleColumns.device_model && <td className="px-3 py-3 font-bold text-slate-900 dark:text-violet-200">{r.device_model}</td>}
                        {visibleColumns.issue && <td className="max-w-[180px] truncate px-3 py-3 text-slate-700 dark:text-slate-300">{r.issue?.trim() || "—"}</td>}
                        {visibleColumns.priority && (
                          <td className="px-3 py-3">
                            <Badge tone={r.priority === "Urgent" ? "red" : r.priority === "High" ? "amber" : r.priority === "Low" ? "sky" : "slate"}>{(r.priority || "Normal").toUpperCase()}</Badge>
                          </td>
                        )}
                        {visibleColumns.sla && <td className="px-3 py-3">{overdue ? <span className="inline-flex items-center gap-1 text-[11px] font-black text-rose-700 dark:text-rose-400"><AlertTriangle size={12} />Overdue {createdDays}d</span> : <span className="text-[11px] font-bold text-emerald-700 dark:text-emerald-400">Due in {Math.max(0, 3 - createdDays)}</span>}</td>}
                        {visibleColumns.technician && <td className="px-3 py-3 font-semibold text-slate-800 dark:text-slate-200">{r.technician || "-"}</td>}
                        {visibleColumns.estimated_cost && <td className="px-3 py-3 text-right font-semibold tabular-nums text-slate-900 dark:text-slate-100">LKR {(r.estimated_cost || 0).toLocaleString()}</td>}
                        {visibleColumns.advance_payment && <td className="px-3 py-3 font-bold text-indigo-700 dark:text-indigo-300">LKR {(r.advance_payment || 0).toLocaleString()}</td>}
                        {visibleColumns.balance && <td className="px-3 py-3 font-black text-rose-700 dark:text-rose-300">LKR {balance.toLocaleString()}</td>}
                        {visibleColumns.status && (
                          <td className="px-3 py-3">
                            <button type="button" onClick={() => openStatusModal(r)}>
                              <Badge tone={statusTone(r.status)}>{statusLabel(r.status)}</Badge>
                            </button>
                          </td>
                        )}
                        {visibleColumns.created_at && <td className="px-3 py-3 font-medium text-slate-600 dark:text-slate-400">{formatDate(r.created_at)}</td>}
                        {visibleColumns.parts && <td className="px-3 py-3">{normalizeStatus(r.status) === "waiting_for_parts" ? <Badge tone="amber">Waiting Parts</Badge> : <Badge tone="green">Parts Ready</Badge>}</td>}
                        <td className="px-3 py-3 text-right">
                          <div className="flex items-center justify-end gap-1 whitespace-nowrap">
                            <button type="button" onClick={() => cycleStatus(r)} className="grid h-8 w-8 place-items-center rounded-lg text-indigo-700 dark:text-indigo-300 hover:bg-indigo-500/15" title="Move to next repair status" aria-label={`Move ticket ${r.ticket_no} to next repair status`}>
                              <CheckCheck size={14} />
                            </button>
                            <button type="button" onClick={(e) => openRowMenu(e, r)} className="grid h-8 w-8 place-items-center rounded-lg text-slate-600 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-white/10 hover:text-token-text-primary" title="Actions">
                              <MoreVertical size={14} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </AppTableShell>

              <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-white/10 px-4 py-3 text-xs text-slate-500 dark:text-slate-400">
                <div>
                  {tablePageCount === 1
                    ? `${sortedRepairs.length} repair ${sortedRepairs.length === 1 ? "job" : "jobs"}`
                    : `Showing ${tableRangeStart}–${tableRangeEnd} of ${sortedRepairs.length} repair jobs`}
                </div>
                {tablePageCount > 1 && (<div className="flex items-center gap-2">
                  <span>Rows</span>
                  <Select fullWidth={false} minWidth={0} aria-label="Rows per page"
                    value={tableRowsPerPage}
                    onChange={(e) => {
                      setTableRowsPerPage(parseInt(e.target.value, 10));
                      setTablePage(0);
                    }}
                  >
                    {[10, 25, 50, 100].map((size) => <option key={size} value={size}>{size}</option>)}
                  </Select>
                  <button type="button" onClick={() => setTablePage((value) => Math.max(0, value - 1))} disabled={tablePage === 0} className="rounded-lg border border-token-border-subtle dark:border-white/10 px-3 py-1.5 font-bold text-token-text-secondary dark:text-slate-300 disabled:cursor-not-allowed disabled:opacity-40 hover:bg-slate-200 dark:hover:bg-white/10">
                    Previous
                  </button>
                  <span className="min-w-16 text-center font-bold text-slate-700 dark:text-slate-300">{tablePage + 1} / {tablePageCount}</span>
                  <button type="button" onClick={() => setTablePage((value) => Math.min(tablePageCount - 1, value + 1))} disabled={tablePage >= tablePageCount - 1} className="rounded-lg border border-token-border-subtle dark:border-white/10 px-3 py-1.5 font-bold text-token-text-secondary dark:text-slate-300 disabled:cursor-not-allowed disabled:opacity-40 hover:bg-slate-200 dark:hover:bg-white/10">
                    Next
                  </button>
                </div>)}
              </div>
            </div>

            <ActionDropdown
              anchorEl={columnsMenuAnchor}
              open={Boolean(columnsMenuAnchor)}
              onClose={() => setColumnsMenuAnchor(null)}
            >
              <MenuItem disabled={!filtered.length} onClick={() => {
                    const csv = [
                      ["Ticket", "Customer", "Phone", "Device", "Issue", "Technician", "Cost", "Status", "Date"].join(","),
                      ...filtered.map(r => [r.ticket_no, r.customer_name, r.customer_phone, r.device_model, r.issue, r.technician, r.estimated_cost, r.status, r.created_at].join(","))
                    ].join("\n");
                    const blob = new Blob([csv], { type: 'text/csv' });
                    const url = window.URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = `repairs_export_${new Date().toISOString().split('T')[0]}.csv`;
                    a.click();
                    setColumnsMenuAnchor(null);
                    setTimeout(() => window.URL.revokeObjectURL(url), 1000);
                  }}>Export CSV</MenuItem>
              {REPAIR_COLUMNS.map((col) => (
                <MenuItem key={col.key} onClick={() => toggleColumn(col.key)} sx={{ gap: 1 }}>
                  <input
                    type="checkbox"
                    checked={Boolean(visibleColumns[col.key])}
                    readOnly
                    className="h-4 w-4 rounded border-token-border-subtle dark:border-white/20 bg-surface-ground dark:bg-black/30 accent-indigo-500"
                  />
                  {col.label}
                </MenuItem>
              ))}
            </ActionDropdown>

          </div>
        )}
            <ActionDropdown
              anchorEl={rowMenuAnchor}
              open={Boolean(rowMenuAnchor)}
              onClose={closeRowMenu}
            >
              <MenuItem onClick={() => { if (rowMenuRepair) showDetails(rowMenuRepair); closeRowMenu(); }}>View Details</MenuItem>
              <MenuItem onClick={() => { if (rowMenuRepair) { navigate(`/pos?mode=repair&ticket=${encodeURIComponent(rowMenuRepair.ticket_no || rowMenuRepair.id)}`); } closeRowMenu(); }}>
                Settle & Pay in POS
              </MenuItem>
              <MenuItem onClick={() => { if (rowMenuRepair) openStatusModal(rowMenuRepair); closeRowMenu(); }}>Update Status</MenuItem>
              <MenuItem onClick={() => { if (rowMenuRepair) sendPickupReminder(rowMenuRepair); closeRowMenu(); }}>Send Pickup Alert (WhatsApp)</MenuItem>
              <MenuItem onClick={() => { if (rowMenuRepair) notify(rowMenuRepair); closeRowMenu(); }}>Send Custom WhatsApp Alert</MenuItem>
              <MenuItem onClick={() => { if (rowMenuRepair) cancelRepair(rowMenuRepair); closeRowMenu(); }}>Cancel Repair</MenuItem>
              <MenuItem onClick={() => { if (rowMenuRepair) printTicket(rowMenuRepair); closeRowMenu(); }}>Print Job Card</MenuItem>
            </ActionDropdown>
        </div>
      </div>
    </div>

      {repairEdit && <AppModal open title="Edit repair details" onClose={() => { if (!savingRepairEdit) setRepairEdit(null); }}>
        <form id="repair-edit-form" className="space-y-4 p-5" onSubmit={async (event) => {
          event.preventDefault();
          if (savingRepairEdit) return;
          setSavingRepairEdit(true);
          setRepairEditError("");
          try {
            const { data: updated } = await api.patch(`/repairs/${selectedRepair.id}/details`, {
              ...repairEdit, estimated_completion: fromLocalInput(repairEdit.estimated_completion),
            });
            setSelectedRepair((current) => ({ ...current, ...updated }));
            setData((data || []).map((row) => row.id === updated.id ? { ...row, ...updated } : row));
            setRepairEdit(null);
            toast("Repair details saved", "success");
          } catch (error) {
            setRepairEditError(error.userMessage || "Couldn’t save repair details.");
          } finally {
            setSavingRepairEdit(false);
          }
        }}>
          <label className="block text-sm">Device model
            <Input required maxLength={200} value={repairEdit.device_model} onChange={(e) => setRepairEdit({ ...repairEdit, device_model: e.target.value })} />
          </label>
          <label className="block text-sm">IMEI or serial
            <Input maxLength={100} value={repairEdit.imei} onChange={(e) => setRepairEdit({ ...repairEdit, imei: e.target.value })} />
          </label>
          <label className="block text-sm">Reported issue
            <textarea className="mt-1 min-h-24 w-full rounded-xl border border-token-border-subtle bg-surface-input p-3" maxLength={4000}
              value={repairEdit.issue} onChange={(e) => setRepairEdit({ ...repairEdit, issue: e.target.value })} />
          </label>
          <label className="block text-sm">Priority
            <Select value={repairEdit.priority} onChange={(e) => setRepairEdit({ ...repairEdit, priority: e.target.value })}>
              {["Low", "Normal", "High", "Urgent"].map((priority) => <option key={priority}>{priority}</option>)}
            </Select>
          </label>
          <label className="block text-sm">Promised to the customer for
            <Input type="datetime-local" value={repairEdit.estimated_completion} onChange={(e) => setRepairEdit({ ...repairEdit, estimated_completion: e.target.value })} />
          </label>
          <label className="block text-sm">Condition when received
            <textarea className="mt-1 min-h-16 w-full rounded-xl border border-token-border-subtle bg-surface-input p-3" maxLength={2000}
              value={repairEdit.condition_notes} onChange={(e) => setRepairEdit({ ...repairEdit, condition_notes: e.target.value })} />
          </label>
          <label className="block text-sm">Accessories left with the device
            <Input maxLength={500} value={repairEdit.accessories} onChange={(e) => setRepairEdit({ ...repairEdit, accessories: e.target.value })} />
          </label>
          {repairEditError && <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">{repairEditError}</p>}
        </form>
        <div className="px-5 pb-5">
          <p className="mb-2 text-sm text-token-text-secondary">Use Save photos to attach images to this ticket. Save changes updates the repair details.</p>
          <RepairPhotos key={selectedRepair.id} repairId={selectedRepair.id} />
        </div>
        <div className="flex justify-end gap-2 border-t border-token-border-subtle p-5">
          <Button type="button" variant="secondary" disabled={savingRepairEdit} onClick={() => setRepairEdit(null)}>Cancel</Button>
          <Button type="submit" form="repair-edit-form" disabled={savingRepairEdit}>{savingRepairEdit ? "Saving…" : "Save changes"}</Button>
        </div>
      </AppModal>}

      {/* ─── Centered Repair Details Modal Popup ─── */}
      <AppModal
        open={Boolean(selectedRepair && detailsVisible && !repairEdit)}
        onClose={() => {
          setSelectedRepair(null);
          setDetailsVisible(false);
        }}
        panelClassName="max-w-4xl bg-white dark: dark:border-white/10 shadow-2xl"
        headerClassName="flex-wrap items-start"
        title={
          selectedRepair ? (
            <div className="space-y-2 py-1">
              <h2 className="text-xl sm:text-2xl font-black tracking-tight text-slate-900 dark:text-white">
                {selectedRepair.device_model}
              </h2>
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-400/30 bg-indigo-500/15 px-2.5 py-1 font-mono text-xs font-black text-indigo-800 dark:text-indigo-300">
                  <Wrench size={13} /> #{selectedRepair.ticket_no || `JOB-${selectedRepair.id}`}
                </span>
                <Badge tone={statusTone(selectedRepair.status)} className="px-2.5 py-1 text-[11px] font-black uppercase tracking-wider">
                  {statusLabel(selectedRepair.status)}
                </Badge>
                {selectedRepair.priority && (
                  <span className="rounded-md border border-token-border-subtle dark:border-white/10 bg-surface-ground dark:bg-white/5 px-2 py-0.5 text-[11px] font-bold uppercase text-token-text-secondary dark:text-slate-300">
                    {selectedRepair.priority} Priority
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400 flex-wrap font-medium">
                <span>Registered: <strong className="text-slate-700 dark:text-slate-300">{formatDate(selectedRepair.created_at)}</strong></span>
              </div>
            </div>
          ) : null
        }
        headerActions={
          selectedRepair ? (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => openStatusModal(selectedRepair)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-400/30 bg-indigo-500/20 px-3 py-1.5 text-xs font-bold text-indigo-800 dark:text-indigo-200 transition hover:bg-indigo-500/30 cursor-pointer"
                title="Update status of this job"
              >
                <CheckCheck size={14} /> <span>Change status</span>
              </button>
          {canEditRepair && <Button type="button" size="sm" variant="secondary" className="!normal-case" onClick={() => {
            setRepairEditError("");
            setRepairEdit({
              device_model: selectedRepair.device_model || "",
              imei: selectedRepair.imei || "",
              issue: selectedRepair.issue || "",
              priority: selectedRepair.priority || "Normal",
              condition_notes: selectedRepair.condition_notes || "",
              accessories: selectedRepair.accessories || "",
              estimated_completion: toLocalInput(selectedRepair.estimated_completion),
            });
          }}>Edit details</Button>}
              <details className="relative">
                <summary className="cursor-pointer rounded-lg border border-token-border-subtle px-3 py-2 text-xs font-semibold">More</summary>
                <div className="absolute right-0 z-20 mt-1 flex w-40 flex-col gap-1 rounded-lg border border-token-border-subtle bg-white p-2 shadow-lg dark:bg-slate-900">
                  <Button size="sm" variant="secondary" onClick={(event) => { event.currentTarget.closest("details").open = false; printTicket(selectedRepair); }}>Print job card</Button>
                  {normalizeStatus(selectedRepair.status) !== "cancelled" && (
                    <Button size="sm" variant="secondary" onClick={(event) => { event.currentTarget.closest("details").open = false; cancelRepair(selectedRepair); }}>Cancel ticket</Button>
                  )}
                </div>
              </details>
            </div>
          ) : null
        }
        footer={
          selectedRepair ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="text-xs font-semibold text-slate-600 dark:text-slate-400 uppercase tracking-wider">Total Balance Due</span>
                <span className="rounded-lg border border-indigo-500/30 bg-indigo-500/15 px-3 py-1 font-mono text-sm font-black text-indigo-800 dark:text-indigo-300">
                  LKR {selectedBalanceDue.toLocaleString()}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  onClick={() => {
                    setSelectedRepair(null);
                    setDetailsVisible(false);
                  }}
                  variant="secondary"
                  className="px-5 h-9 text-xs font-bold"
                >
                  Close
                </Button>
              </div>
            </div>
          ) : null
        }
      >

        {selectedRepair && (
          <div className="space-y-4 p-4 sm:p-5">
            {/* Segmented Navigation Tabs */}
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5 p-1 bg-surface-ground dark:bg-black/40 border border-token-border-subtle dark:border-white/10 rounded-xl">
              {[
                { id: "overview", label: "Overview", icon: Info },
                { id: "photos", label: "Photos", icon: Smartphone },
                { id: "parts", label: "Parts", icon: Cpu },
                { id: "financials", label: "Financials", icon: CreditCard },
                { id: "timeline", label: "Activity", icon: History },
              ].map((tab) => {
                const Icon = tab.icon;
                const active = detailTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setDetailTab(tab.id)}
                    className={`flex items-center justify-center gap-2 px-3 py-2 text-xs font-bold rounded-lg transition cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500 ${
                      active
                        ? "bg-indigo-600 text-white shadow-md shadow-indigo-600/30 border border-indigo-400/40"
                        : "text-slate-700 hover:bg-indigo-50 hover:text-indigo-800 dark:text-slate-300 dark:hover:bg-indigo-500/15 dark:hover:text-indigo-200"
                    }`}
                  >
                    <Icon size={14} />
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </div>

            {!tabReady && (
              tabError ? (
                <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">
                  Could not load this tab.{" "}
                  <button type="button" className="underline" onClick={refreshDetailTab}>Retry</button>
                </p>
              ) : <p role="status" className="text-sm text-slate-600 dark:text-slate-400">Loading repair details…</p>
            )}

            {/* Tab 1: Overview */}
            {detailTab === "overview" && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                {/* Problem Description Card */}
                <div className="col-span-1 md:col-span-2 rounded-2xl border border-token-border-subtle bg-surface-ground dark:bg-[#121929]/80 p-4 space-y-2 shadow-sm">
                  <div className="flex items-center gap-2 text-xs font-black uppercase tracking-[0.14em] text-slate-600 dark:text-slate-400">
                    <AlertCircle size={15} className="text-amber-700 dark:text-amber-400" />
                    <span>Reported issue</span>
                  </div>
                  <div className="rounded-xl border border-token-border-subtle dark:border-token-border-subtle bg-surface-ground dark:bg-black/30 p-3 whitespace-pre-wrap break-words text-sm font-medium leading-relaxed text-token-text-secondary dark:text-slate-200">
                    {selectedRepair.issue || "No issue description provided during intake."}
                  </div>
                </div>
                {/* Customer Profile Card */}
                <div className="rounded-2xl border border-token-border-subtle bg-surface-ground dark:bg-[#121929]/80 p-4 space-y-3 shadow-sm">
                  <div className="flex items-center justify-between border-b border-token-border-subtle pb-3">
                    <div className="flex items-center gap-2 text-xs font-black uppercase tracking-[0.14em] text-slate-600 dark:text-slate-400">
                      <User size={15} className="text-indigo-700 dark:text-indigo-400" />
                      <span>Customer Profile</span>
                    </div>
                  </div>
                  <div className="space-y-2">
                    <p className="text-base font-bold text-slate-900 dark:text-white">{selectedRepair.customer_name || "Walk-in Customer"}</p>
                    <p className="flex items-center gap-2 text-xs font-mono text-indigo-700 dark:text-indigo-300">
                      <Phone size={13} className="text-indigo-700 dark:text-indigo-400 shrink-0" />
                      <span>{selectedRepair.customer_phone || "No phone registered"}</span>
                    </p>
                    <p className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
                      <Mail size={13} className="text-slate-500 shrink-0" />
                      <span>{selectedRepair.customer_email || "No email provided"}</span>
                    </p>
                  </div>
                  <div className="grid grid-cols-3 gap-2 pt-2 border-t border-token-border-subtle">
                    <button
                      type="button"
                      onClick={() => selectedRepair.customer_phone && window.open(`tel:${selectedRepair.customer_phone}`, "_self")}
                      className="flex items-center justify-center gap-1.5 rounded-xl border border-token-border-subtle dark:border-white/10 bg-surface-ground dark:bg-white/5 py-2 px-2 text-center text-xs font-bold text-token-text-secondary dark:text-slate-200 transition hover:border-sky-400/40 hover:bg-sky-500/10 cursor-pointer"
                    >
                      <Phone size={13} className="text-sky-700 dark:text-sky-400" />
                      <span>Call</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => selectedRepair.customer_phone && window.open(`sms:${selectedRepair.customer_phone}`, "_self")}
                      className="flex items-center justify-center gap-1.5 rounded-xl border border-token-border-subtle dark:border-white/10 bg-surface-ground dark:bg-white/5 py-2 px-2 text-center text-xs font-bold text-token-text-secondary dark:text-slate-200 transition hover:border-amber-400/40 hover:bg-amber-500/10 cursor-pointer"
                    >
                      <MessageSquare size={13} className="text-amber-700 dark:text-amber-400" />
                      <span>SMS</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => notify(selectedRepair)}
                      className="flex items-center justify-center gap-1.5 rounded-xl border border-emerald-500/30 bg-emerald-500/15 py-2 px-2 text-center text-xs font-bold text-emerald-800 dark:text-emerald-300 transition hover:bg-emerald-500/25 cursor-pointer"
                    >
                      <Send size={13} className="text-emerald-700 dark:text-emerald-400" />
                      <span>WhatsApp</span>
                    </button>
                  </div>
                </div>

                {/* Device & Hardware Info Card */}
                <div className="rounded-2xl border border-token-border-subtle bg-surface-ground dark:bg-[#121929]/80 p-4 space-y-3 shadow-sm">
                  <div className="flex items-center justify-between border-b border-token-border-subtle pb-3">
                    <div className="flex items-center gap-2 text-xs font-black uppercase tracking-[0.14em] text-slate-600 dark:text-slate-400">
                      <Smartphone size={15} className="text-indigo-700 dark:text-indigo-400" />
                      <span>Device & Hardware</span>
                    </div>
                  </div>
                  <div className="space-y-2.5 text-xs">
                    <div className="flex items-center justify-between border-b border-token-border-subtle pb-2">
                      <span className="text-slate-600 dark:text-slate-400">Device Model</span>
                      <span className="font-bold text-slate-900 dark:text-white">{selectedRepair.device_model}</span>
                    </div>
                    <div className="flex items-center justify-between border-b border-token-border-subtle pb-2">
                      <span className="text-slate-600 dark:text-slate-400">IMEI / Serial</span>
                      <span className="font-mono font-bold text-token-text-secondary dark:text-slate-200 bg-surface-ground dark:bg-white/5 px-2 py-0.5 rounded border border-token-border-subtle dark:border-token-border-subtle">{selectedRepair.imei || "N/A"}</span>
                    </div>
                    <div className="flex items-center justify-between border-b border-token-border-subtle pb-2">
                      <span className="text-slate-600 dark:text-slate-400">Technician</span>
                      <span className="font-bold text-indigo-700 dark:text-indigo-300 flex items-center gap-1.5">
                        <UserCheck size={13} /> {selectedRepair.technician || "No technician yet"}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-4 border-b border-token-border-subtle pb-2">
                      <span className="shrink-0 text-slate-600 dark:text-slate-400">Promised for</span>
                      <span className={`text-right font-bold ${isLate(selectedRepair) ? "text-rose-700 dark:text-rose-300" : "text-slate-900 dark:text-white"}`}>
                        {selectedRepair.estimated_completion ? formatDateTime(selectedRepair.estimated_completion) : "No date given"}{isLate(selectedRepair) && " (late)"}
                      </span>
                    </div>
                    <div className="flex items-start justify-between gap-4 border-b border-token-border-subtle pb-2">
                      <span className="shrink-0 text-slate-600 dark:text-slate-400">Condition</span>
                      <span className="whitespace-pre-line text-right font-medium text-slate-900 dark:text-white">{selectedRepair.condition_notes || "Not recorded"}</span>
                    </div>
                    <div className="flex items-start justify-between gap-4">
                      <span className="shrink-0 text-slate-600 dark:text-slate-400">Accessories</span>
                      <span className="text-right font-medium text-slate-900 dark:text-white">{selectedRepair.accessories || "None recorded"}</span>
                    </div>
                  </div>
                </div>


              </div>
            )}

            {detailTab === "photos" && (
              <RepairPhotos key={selectedRepair.id} repairId={selectedRepair.id} readOnly={!canEditRepair} />
            )}

            {/* Tab 2: Parts */}
            {tabReady && detailTab === "parts" && (
              <div className="space-y-5">
                <div className="rounded-2xl border border-token-border-subtle bg-surface-ground dark:bg-[#121929]/80 p-4 space-y-4 shadow-sm">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-token-border-subtle pb-3">
                    <div className="flex items-center gap-2 text-xs font-black uppercase tracking-[0.14em] text-slate-600 dark:text-slate-400">
                      <Cpu size={15} className="text-indigo-700 dark:text-indigo-400" />
                      <span>Parts and materials</span>
                    </div>

                    {!partsLocked && <div className="inline-flex rounded-xl bg-surface-ground dark:bg-black/40 p-1 border border-token-border-subtle dark:border-white/10">
                      <button
                        type="button"
                        onClick={() => setPartSourceMode("inventory")}
                        className={`flex items-center gap-1.5 px-3 py-1 text-xs font-bold rounded-lg transition ${
                          partSourceMode === "inventory"
                            ? "bg-indigo-600 text-white shadow"
                            : "text-slate-700 hover:bg-indigo-50 hover:text-indigo-800 dark:text-slate-300 dark:hover:bg-indigo-500/15 dark:hover:text-indigo-200"
                        }`}
                      >
                        <Cpu size={13} />
                        <span>Inventory</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setPartSourceMode("manual")}
                        className={`flex items-center gap-1.5 px-3 py-1 text-xs font-bold rounded-lg transition ${
                          partSourceMode === "manual"
                            ? "bg-indigo-600 text-white shadow"
                            : "text-slate-700 hover:bg-indigo-50 hover:text-indigo-800 dark:text-slate-300 dark:hover:bg-indigo-500/15 dark:hover:text-indigo-200"
                        }`}
                      >
                        <Plus size={13} />
                        <span>Custom part</span>
                      </button>
                    </div>}
                  </div>

                  {partsLocked && (
                    <div className="flex items-center gap-2 text-xs text-amber-800 dark:text-amber-300 font-medium bg-amber-500/10 border border-amber-500/20 p-3 rounded-xl">
                      <AlertCircle size={14} className="shrink-0 text-amber-700 dark:text-amber-400" />
                      <span className="flex-1">{parts.length === 0 && "No parts added yet. "}Parts can be added once the repair is in progress.</span>
                    </div>
                  )}

                  {/* Mode 1: Searchable Dropdown from Inventory */}
                  {!partsLocked && partSourceMode === "inventory" && (
                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
                      {/* Searchable Select Combobox */}
                      <div className="relative flex-1 min-w-0" ref={partDropdownRef}>
                        <div
                          onClick={() => {
                            if (!["pending", "diagnosing"].includes(normalizeStatus(selectedRepair?.status))) {
                              setIsPartDropdownOpen(true);
                            }
                          }}
                          className={`flex items-center justify-between gap-2 h-10 px-3.5 rounded-xl border bg-black/40 text-xs font-medium cursor-pointer transition ${
                            isPartDropdownOpen
                              ? "border-indigo-500 ring-2 ring-indigo-500/20"
                              : "border-white/10 hover:border-white/20"
                          } ${
                            ["pending", "diagnosing"].includes(normalizeStatus(selectedRepair?.status))
                              ? "opacity-50 cursor-not-allowed"
                              : ""
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0 flex-1">
                            <Search size={14} className="text-slate-600 dark:text-slate-400 shrink-0" />
                            {selectedPart.item_id ? (
                              (() => {
                                const sel = selectedPart.item;
                                return sel ? (
                                  <div className="flex items-center gap-2 truncate">
                                    <span className="font-bold text-slate-900 dark:text-white truncate">{sel.name}</span>
                                    <span className="text-[11px] text-emerald-700 dark:text-emerald-400 font-mono">
                                      (LKR {Number(sel.sale_price || sel.cost_price || 0).toLocaleString()})
                                    </span>
                                  </div>
                                ) : (
                                  <span className="text-slate-600 dark:text-slate-400">Select replacement part...</span>
                                );
                              })()
                            ) : (
                              <span className="text-slate-600 dark:text-slate-400">Search replacement part from inventory...</span>
                            )}
                          </div>
                          {selectedPart.item_id ? (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedPart({ item_id: "", quantity: 1 });
                                setPartSearchQuery("");
                              }}
                              className="text-slate-600 dark:text-slate-400 hover:text-white p-0.5 rounded"
                            >
                              <X size={14} />
                            </button>
                          ) : (
                            <ChevronDown size={14} className="text-slate-600 dark:text-slate-400 shrink-0" />
                          )}
                        </div>

                        {/* Dropdown Floating Menu */}
                        {isPartDropdownOpen && (
                          <DropdownPanel className="absolute left-0 right-0 top-full mt-1.5 z-50 overflow-auto">
                            <div className="p-2 border-b border-[var(--border-default)] bg-[var(--surface-input)] flex items-center gap-2">
                              <Search size={13} className="text-indigo-700 dark:text-indigo-400 shrink-0 ml-1" />
                              <input
                                type="text"
                                autoFocus
                                placeholder="Type part name, SKU, or category to filter..."
                                value={partSearchQuery}
                                onChange={(e) => setPartSearchQuery(e.target.value)}
                                className="w-full bg-transparent text-xs text-[var(--text-primary)] placeholder:text-token-text-muted focus:outline-none"
                              />
                              {partSearchQuery && (
                                <button
                                  type="button"
                                  onClick={() => setPartSearchQuery("")}
                                  className="text-slate-600 dark:text-slate-400 hover:text-white"
                                >
                                  <X size={12} />
                                </button>
                              )}
                            </div>

                            <div className="max-h-60 overflow-y-auto custom-scrollbar divide-y divide-white/5">
                              {filteredInventoryParts.map((item) => {
                                const isSelected = String(selectedPart.item_id) === String(item.id);
                                const stock = item.quantity || 0;
                                return (
                                  <div
                                    key={item.id}
                                    onClick={() => {
                                      setSelectedPart({ ...selectedPart, item_id: item.id, item });
                                      setIsPartDropdownOpen(false);
                                    }}
                                    className={`flex items-center justify-between p-3 cursor-pointer transition text-xs ${
                                      isSelected ? "bg-[var(--brand-subtle)]" : "hover:bg-[var(--surface-ground)]"
                                    }`}
                                  >
                                    <div className="min-w-0 pr-2">
                                      <p className="font-bold text-[var(--text-primary)] truncate">{item.name}</p>
                                      <p className="text-[11px] text-slate-600 dark:text-slate-400 font-mono">
                                        {item.sku ? `SKU: ${item.sku} • ` : ""}
                                        {item.category || "General"}
                                      </p>
                                    </div>
                                    <div className="flex items-center gap-3 shrink-0">
                                      <span
                                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                          stock > 5
                                            ? "bg-emerald-500/20 text-emerald-800 dark:text-emerald-300 border border-emerald-500/30"
                                            : stock > 0
                                            ? "bg-amber-500/20 text-amber-800 dark:text-amber-300 border border-amber-500/30"
                                            : "bg-rose-500/20 text-rose-800 dark:text-rose-300 border border-rose-500/30"
                                        }`}
                                      >
                                        {stock} in stock
                                      </span>
                                      <span className="font-mono font-bold text-indigo-700 dark:text-indigo-300">
                                        LKR {Number(item.sale_price || item.cost_price || 0).toLocaleString()}
                                      </span>
                                    </div>
                                  </div>
                                );
                              })}

                              {(!currentInventory) && (
                                <p role="status" className="p-4 text-center text-xs text-slate-600 dark:text-slate-400">Loading inventory parts…</p>
                              )}
                              {currentInventory?.error && (
                                <div role="alert" className="p-4 text-center text-xs text-rose-700 dark:text-rose-300">
                                  Inventory parts could not be loaded.{" "}
                                  <button type="button" className="underline" onClick={() => refreshInventory()}>Retry</button>
                                </div>
                              )}
                              {currentInventory && !currentInventory.error && !filteredInventoryParts.length && (
                                <div className="p-4 text-center text-xs text-slate-600 dark:text-slate-400 space-y-2">
                                  <p>No inventory parts match "{partSearchQuery}"</p>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setPartSourceMode("manual");
                                      setManualPart({ ...manualPart, name: partSearchQuery });
                                      setIsPartDropdownOpen(false);
                                    }}
                                    className="text-xs font-bold text-indigo-700 dark:text-indigo-400 hover:text-indigo-300 underline"
                                  >
                                    + Add as Manual / Custom Part instead
                                  </button>
                                </div>
                              )}
                            </div>

                            <div className="p-2 border-t border-token-border-subtle dark:border-white/10 bg-surface-ground dark:bg-black/40 flex justify-between items-center text-[11px]">
                              <span className="text-slate-600 dark:text-slate-400">Showing {filteredInventoryParts.length} parts</span>
                              <button
                                type="button"
                                onClick={() => {
                                  setPartSourceMode("manual");
                                  setIsPartDropdownOpen(false);
                                }}
                                className="text-indigo-700 dark:text-indigo-400 hover:text-indigo-300 font-bold flex items-center gap-1 cursor-pointer"
                              >
                                <Plus size={12} /> Add custom part
                              </button>
                            </div>
                          </DropdownPanel>
                        )}
                      </div>

                      <div className="flex items-center gap-2">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400">Qty:</span>
                          <Input
                            type="number"
                            min="1"
                            className="h-10 w-20 text-center font-bold"
                            value={selectedPart.quantity}
                            onChange={(e) => setSelectedPart({ ...selectedPart, quantity: Math.max(1, Number(e.target.value)) })}
                            disabled={["pending", "diagnosing"].includes(normalizeStatus(selectedRepair?.status))}
                          />
                        </div>
                        <Button
                          className="h-10 px-4 flex items-center gap-1.5 bg-indigo-600 hover:bg-indigo-500 shrink-0"
                          onClick={addInventoryPart}
                          disabled={["pending", "diagnosing"].includes(normalizeStatus(selectedRepair?.status))}
                        >
                          <Plus size={14} /> <span>Add Part</span>
                        </Button>
                      </div>
                    </div>
                  )}

                  {/* Mode 2: Manual / Custom Part Entry */}
                  {!partsLocked && partSourceMode === "manual" && (
                    <div className="rounded-xl border border-indigo-500/20 bg-indigo-50 dark:bg-indigo-950/20 p-3.5 space-y-3">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-bold text-indigo-700 dark:text-indigo-300 flex items-center gap-1.5">
                          <Plus size={14} /> Manual / Custom Part Entry
                        </span>
                        <span className="text-[11px] text-slate-600 dark:text-slate-400">Non-inventory items & third-party materials</span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                        <div className="sm:col-span-6">
                          <Input
                            placeholder="Part / Material Name (e.g. OLED Screen Replacement)"
                            value={manualPart.name}
                            onChange={(e) => setManualPart({ ...manualPart, name: e.target.value })}
                            disabled={["pending", "diagnosing"].includes(normalizeStatus(selectedRepair?.status))}
                          />
                        </div>
                        <div className="sm:col-span-3">
                          <Input
                            type="number"
                            placeholder="Unit Price (LKR)"
                            value={manualPart.unit_cost}
                            onChange={(e) => setManualPart({ ...manualPart, unit_cost: e.target.value })}
                            disabled={["pending", "diagnosing"].includes(normalizeStatus(selectedRepair?.status))}
                          />
                        </div>
                        <div className="sm:col-span-1">
                          <Input
                            type="number"
                            min="1"
                            className="text-center font-bold"
                            value={manualPart.quantity}
                            onChange={(e) => setManualPart({ ...manualPart, quantity: Math.max(1, Number(e.target.value)) })}
                            disabled={["pending", "diagnosing"].includes(normalizeStatus(selectedRepair?.status))}
                          />
                        </div>
                        <div className="sm:col-span-2">
                          <Button
                            className="w-full h-10 flex items-center justify-center gap-1.5 bg-emerald-600 hover:bg-emerald-500 text-white font-bold"
                            onClick={addManualPart}
                            disabled={["pending", "diagnosing"].includes(normalizeStatus(selectedRepair?.status))}
                          >
                            <Plus size={14} /> <span>Add</span>
                          </Button>
                        </div>
                      </div>
                    </div>
                  )}



                  {parts.length ? <div className="overflow-x-auto rounded-xl border border-token-border-subtle dark:border-white/10 bg-surface-ground dark:bg-black/25">
                    <Table className="table-sm w-full">
                      <thead>
                        <tr>
                          <th>Part / Material</th>
                          <th className="text-right">Quantity</th>
                          <th className="text-right">Unit Price</th>
                          <th className="text-right">Total</th>
                          <th className="text-center w-12">Action</th>
                        </tr>
                      </thead>
                      <tbody>
                        {parts.map((part, index) => (
                          <tr key={`${part.item_name}-${index}`}>
                            <td className="text-xs font-medium text-slate-900 dark:text-slate-200">
                              <div className="flex items-center gap-2">
                                <span>{part.item_name}</span>
                                {part.is_manual && (
                                  <span className="rounded bg-indigo-500/20 px-1.5 py-0.5 text-[10px] font-bold text-indigo-800 dark:text-indigo-300 border border-indigo-500/30">
                                    Manual
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="text-center text-xs text-slate-600 dark:text-slate-400">{part.quantity}</td>
                            <td className="text-right text-xs text-slate-600 dark:text-slate-400">LKR {Number(part.unit_cost || 0).toLocaleString()}</td>
                            <td className="text-right text-xs font-bold text-slate-700 dark:text-slate-100">
                              LKR {(Number(part.quantity || 0) * Number(part.unit_cost || 0)).toLocaleString()}
                            </td>
                            <td className="text-center">
                              <button
                                type="button"
                                onClick={() => removePart(part)}
                                className="p-1 rounded-lg text-slate-600 dark:text-slate-400 hover:text-rose-400 hover:bg-rose-500/10 transition"
                                title="Remove part & return to stock"
                              >
                                <Trash2 size={13} />
                              </button>
                            </td>
                          </tr>
                        ))}

                      </tbody>
                    </Table>
                  </div> : !partsLocked && (
                    <p className="rounded-xl border border-dashed border-token-border-subtle px-4 py-5 text-center text-sm text-token-text-secondary">No parts added yet.</p>
                  )}
                </div>
              </div>
            )}

            {/* Tab 3: Financials */}
            {tabReady && detailTab === "financials" && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                {/* Financial Breakdown Card */}
                <div className="rounded-2xl border border-token-border-subtle bg-surface-ground dark:bg-[#121929]/80 p-4 space-y-4 shadow-sm">
                  <div className="flex items-center justify-between border-b border-token-border-subtle pb-3">
                    <div className="flex items-center gap-2 text-xs font-black uppercase tracking-[0.14em] text-slate-600 dark:text-slate-400">
                      <DollarSign size={15} className="text-emerald-700 dark:text-emerald-400" />
                      <span>Charges & Cost Breakdown</span>
                    </div>
                  </div>
                  <div className="space-y-2.5 text-sm">
                    <div className="flex items-center justify-between text-slate-600 dark:text-slate-400">
                      <span>Labor & Service Charge</span>
                      <span className="font-semibold text-slate-900 dark:text-slate-200 font-mono">LKR {selectedLabor.toLocaleString()}</span>
                    </div>
                    <div className="flex items-center justify-between text-slate-600 dark:text-slate-400">
                      <span>Parts & Materials</span>
                      <span className="font-semibold text-slate-900 dark:text-slate-200 font-mono">LKR {selectedPartsTotal.toLocaleString()}</span>
                    </div>
                    <div className="flex items-center justify-between text-slate-600 dark:text-slate-400">
                      <span>Advance Payments Paid</span>
                      <span className="font-semibold text-emerald-700 dark:text-emerald-400 font-mono">- LKR {selectedDeposit.toLocaleString()}</span>
                    </div>
                    <div className="h-px bg-slate-200 dark:bg-white/10 my-2" />
                    <div className="flex items-center justify-between text-lg font-black text-indigo-700 dark:text-indigo-300">
                      <span>Balance due</span>
                      <span className="font-mono">LKR {selectedBalanceDue.toLocaleString()}</span>
                    </div>
                  </div>
                  <div className="pt-3 flex flex-wrap gap-2.5 border-t border-token-border-subtle">
                    {selectedBalanceDue > 0 && (
                      <Button
                        className="h-9 px-4 text-xs font-bold flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-500 text-white shadow-sm"
                        onClick={() => {
                          setDetailsVisible(false);
                          navigate(`/pos?mode=repair&ticket=${encodeURIComponent(selectedRepair.ticket_no || selectedRepair.id)}`);
                        }}
                      >
                        <CreditCard size={14} /> <span>Settle in POS</span>
                      </Button>
                    )}
                    <Button variant="secondary" className="h-9 !normal-case" onClick={collectRepairAdvance}>
                      <DollarSign size={14} /> <span>Collect advance</span>
                    </Button>
                  </div>
                </div>

                {/* Advance Payments History */}
                <div className="rounded-2xl border border-token-border-subtle bg-surface-ground dark:bg-[#121929]/80 p-4 space-y-4 shadow-sm">
                  <div className="flex items-center justify-between border-b border-token-border-subtle pb-3">
                    <div className="flex items-center gap-2 text-xs font-black uppercase tracking-[0.14em] text-slate-600 dark:text-slate-400">
                      <CreditCard size={15} className="text-sky-700 dark:text-sky-400" />
                      <span>Advance Receipt History</span>
                    </div>
                  </div>
                  {repairAdvances.length > 0 ? (
                    <div className="space-y-2.5 max-h-56 overflow-y-auto custom-scrollbar pr-1">
                      {repairAdvances.map((row) => (
                        <div key={row.id} className="rounded-xl border border-token-border-subtle dark:border-token-border-subtle bg-surface-ground dark:bg-black/30 p-3 flex flex-wrap items-start justify-between gap-3">
                          <div className="space-y-0.5">
                            <p className="text-xs font-bold text-sky-700 dark:text-sky-300 font-mono">{row.advance_number}</p>
                            <p className="text-xs text-slate-900 dark:text-slate-200 font-medium">LKR {Number(row.amount || 0).toLocaleString()} • <span className="text-slate-600 dark:text-slate-400">{row.payment_method}</span></p>
                            <p className="text-[10px] text-slate-500">{formatDate(row.payment_date || row.created_at)}</p>
                          </div>
                          <details className="shrink-0">
                            <summary className="cursor-pointer rounded-lg border border-token-border-subtle px-3 py-2 text-xs font-semibold">Actions</summary>
                            <div className="mt-2 flex flex-wrap gap-1">
                              <Button size="sm" variant="secondary" onClick={(event) => { event.currentTarget.closest("details").open = false; printAdvanceReceipt(row.id); }}>Print receipt</Button>
                              {Number(row.amount || 0) > Number(row.refunded_amount || 0) &&
                                !["cancelled", "refunded"].includes(String(row.status || "").toLowerCase()) && (
                                  <Button size="sm" variant="secondary" onClick={(event) => { event.currentTarget.closest("details").open = false; refundRepairAdvance(row); }}>Refund advance</Button>
                                )}
                            </div>
                          </details>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-slate-500 py-10 text-center">No advance payments recorded for this job.</p>
                  )}
                </div>
              </div>
            )}

            {/* Tab 4: Timeline */}
            {tabReady && detailTab === "timeline" && (
              <div className="rounded-2xl border border-token-border-subtle bg-surface-ground dark:bg-[#121929]/80 p-4 space-y-4 shadow-sm">
                <div className="flex items-center justify-between border-b border-token-border-subtle pb-3">
                  <div className="flex items-center gap-2 text-xs font-black uppercase tracking-[0.14em] text-slate-600 dark:text-slate-400">
                    <History size={15} className="text-indigo-700 dark:text-indigo-400" />
                    <span>Activity history</span>
                  </div>
                </div>
                {timeline.length > 0 ? (
                  <div className="space-y-3 border-l-2 border-indigo-500/30 pl-3">
                    {[...timeline].sort((a, b) => new Date(b.created_at) - new Date(a.created_at)).map((event, index) => (
                      <div key={`${event.created_at}-${index}`} className="rounded-xl border border-token-border-subtle dark:border-token-border-subtle bg-surface-ground dark:bg-black/30 px-3 py-2 flex flex-wrap items-start justify-between gap-2">
                        <div className="space-y-1">
                          <span className="inline-block rounded-md border border-indigo-400/20 bg-indigo-500/10 px-2 py-0.5 text-xs font-bold text-indigo-800 dark:text-indigo-300">
                            {statusLabel(event.status)}
                          </span>
                          {event.note && <p className="text-xs text-slate-900 dark:text-slate-200 mt-1 leading-relaxed">{event.note}</p>}
                        </div>
                        <time dateTime={event.created_at} className="text-xs text-token-text-secondary">{formatDateTime(event.created_at)}</time>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-slate-500 py-10 text-center">No activity history recorded yet.</p>
                )}
              </div>
            )}
          </div>
        )}
      </AppModal>

      <AppModal
        open={!!statusUpdateRepair}
        onClose={() => setStatusUpdateRepair(null)}
        title="Update Status"
        panelClassName="max-w-md"
      >
        {statusUpdateRepair && (
          <>
            <div className="border-b border-token-border-subtle dark:border-white/10 bg-surface-ground dark:bg-white/[0.02] px-4 py-3 text-xs text-slate-500">
              Ticket #{statusUpdateRepair.ticket_no} - {statusUpdateRepair.device_model}
            </div>
            <div className="space-y-6 p-6">
              <div className="space-y-2">
                <p className="text-[10px] font-black uppercase tracking-widest text-slate-500">New Status</p>
                <Select
                  value={statusForm.status}
                  onChange={e => setStatusForm({...statusForm, status: e.target.value})}
                  className="h-12"
                >
                  {REPAIR_STATUS_OPTIONS.map((s) => <option key={s} value={s}>{statusLabel(s)}</option>)}
                </Select>
              </div>
              <div className="space-y-2">
                <p className="text-[10px] font-black uppercase tracking-widest text-slate-500">Progress Note</p>
                <textarea
                  className="w-full bg-[#0f172a] border border-white/10 rounded-2xl p-4 text-sm text-white focus:outline-none focus:border-indigo-500/50 min-h-[100px] resize-none"
                  placeholder="What's happening with this repair?"
                  value={statusForm.note}
                  onChange={e => setStatusForm({...statusForm, note: e.target.value})}
                />
              </div>
              <label className="flex items-center gap-3 cursor-pointer group">
                <input
                  type="checkbox"
                  className="w-5 h-5 rounded-lg border-token-border-subtle dark:border-white/10 bg-surface-ground dark:bg-white/5 text-indigo-500 focus:ring-indigo-500/20"
                  checked={statusForm.notify}
                  onChange={e => setStatusForm({...statusForm, notify: e.target.checked})}
                />
                <span className="text-sm font-bold text-slate-700 dark:text-slate-300 group-hover:text-white transition">Notify Customer via WhatsApp</span>
              </label>
            </div>
            <div className="flex gap-3 border-t border-token-border-subtle dark:border-white/10 bg-surface-ground dark:bg-white/[0.02] p-4">
              <Button variant="secondary" onClick={() => setStatusUpdateRepair(null)} className="flex-1">Cancel</Button>
              <Button onClick={executeStatusUpdate} className="flex-1 bg-indigo-500 shadow-lg shadow-indigo-500/20">Update Repair</Button>
            </div>
          </>
        )}
      </AppModal>



      {showCreate && repairPickerOpen && (
        <CustomerPicker
          selectedId={String(form.customer_id || "")}
          onClose={() => setRepairPickerOpen(false)}
          onSelect={(customer) => {
            setPickedCustomer(customer);
            setForm((draft) => ({ ...draft, customer_id: customer ? String(customer.id) : "" }));
            setRepairPickerOpen(false);
            requestAnimationFrame(() => deviceModelRef.current?.focus());
          }}
          onAdd={(phone) => {
            setNewCustomer((draft) => ({ ...draft, phone }));
            setForm((draft) => ({ ...draft, customer_id: "new" }));
            setRepairPickerOpen(false);
            requestAnimationFrame(() => customerNameRef.current?.focus());
          }}
        />
      )}
      <AppModal
        open={showCreate && !repairPickerOpen}
        onClose={discardRepairDraft}
        title="Create repair ticket"
        panelClassName="max-w-2xl"
        footer={<div className="flex flex-wrap justify-end gap-2 border-t border-token-border-subtle bg-surface-ground px-5 py-3">
              <Button variant="secondary" className="!normal-case" onClick={discardRepairDraft}>Cancel</Button>
              <Button className="!normal-case" onClick={submit}>Create ticket</Button>
            </div>}
      >
            <div className="grid grid-cols-1 gap-x-5 gap-y-4 p-5 sm:p-6 md:grid-cols-2">
              <div className="space-y-2">
                <p className="text-sm font-medium text-slate-700 dark:text-slate-300">Customer</p>
                <Button type="button" variant="secondary" className="w-full justify-between !normal-case" aria-haspopup="dialog" onClick={() => setRepairPickerOpen(true)}>
                  <span className="truncate">{form.customer_id === "new" ? "New customer" : form.customer_id
                    ? (pickedCustomer?.id === Number(form.customer_id) ? pickedCustomer.name : customers.find((customer) => String(customer.id) === String(form.customer_id))?.name) || "Selected customer"
                    : "Walk-in / No customer"}</span>
                  <span className="shrink-0">Change</span>
                </Button>
                {form.customer_id !== "new" && <Button type="button" variant="secondary" size="sm" className="!normal-case" onClick={() => {
                  setForm((draft) => ({ ...draft, customer_id: "new" }));
                  requestAnimationFrame(() => customerNameRef.current?.focus());
                }}>Add new customer</Button>}
              </div>
              {form.customer_id === 'new' && (
                <div className="md:col-span-2 grid grid-cols-1 md:grid-cols-2 gap-4 p-4 rounded-3xl bg-surface-ground dark:bg-white/5 border border-token-border-subtle dark:border-white/10">
                  <div className="space-y-2">
                    <p className="text-sm font-medium text-slate-700 dark:text-slate-300">Customer Name</p>
                    <Input ref={customerNameRef} placeholder="Customer name" value={newCustomer.name} onChange={e => setNewCustomer({...newCustomer, name: e.target.value})} />
                  </div>
                  <div className="space-y-2">
                    <p className="text-sm font-medium text-slate-700 dark:text-slate-300">Phone</p>
                    <Input placeholder="Phone number" value={newCustomer.phone} onChange={e => setNewCustomer({...newCustomer, phone: e.target.value})} />
                  </div>
                  <div className="space-y-2">
                    <p className="text-sm font-medium text-slate-700 dark:text-slate-300">Email</p>
                    <Input placeholder="Email (optional)" value={newCustomer.email} onChange={e => setNewCustomer({...newCustomer, email: e.target.value})} />
                  </div>
                  <div className="space-y-2">
                    <p className="text-sm font-medium text-slate-700 dark:text-slate-300">Address</p>
                    <Input placeholder="Address (optional)" value={newCustomer.address} onChange={e => setNewCustomer({...newCustomer, address: e.target.value})} />
                  </div>
                </div>
              )}
              <div className="space-y-2">
                <p className="text-sm font-medium text-slate-700 dark:text-slate-300">Device Model</p>
                <Input ref={deviceModelRef} list="repair-device-brands" placeholder="e.g. iPhone 15 Pro" value={form.device_model} onChange={e => setForm({...form, device_model: e.target.value})} />
                <datalist id="repair-device-brands">{deviceBrands.map((name) => <option key={name} value={`${name} `} />)}</datalist>
              </div>
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <p className="text-sm font-medium text-slate-700 dark:text-slate-300">IMEI / Serial</p>
                  {form.imei && (
                    <span className={`inline-flex items-center gap-1 text-[10px] font-bold ${isValidLuhnIMEI(form.imei) ? "text-emerald-700 dark:text-emerald-400" : "text-amber-700 dark:text-amber-400"}`}>
                      {isValidLuhnIMEI(form.imei) ? <CheckCircle2 size={12} aria-hidden="true" /> : form.imei.length === 15 ? <AlertTriangle size={12} aria-hidden="true" /> : null}
                      <span>{isValidLuhnIMEI(form.imei) ? "Valid Luhn IMEI" : form.imei.length === 15 ? "Invalid Luhn Checksum" : `${form.imei.length}/15 digits`}</span>
                    </span>
                  )}
                </div>
                <Input placeholder="15-digit IMEI or SN" value={form.imei} onChange={e => setForm({...form, imei: e.target.value})} />
                
                {checkingImei && (
                  <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                    <Loader2 size={12} className="animate-spin text-indigo-700 dark:text-indigo-400" />
                    <span>Checking device history...</span>
                  </div>
                )}

                {imeiIntelligence && (imeiIntelligence.is_blacklisted || imeiIntelligence.sale || imeiIntelligence.warranty || imeiIntelligence.repair_count > 0) && (
                  <div className="rounded-xl border border-indigo-500/30 bg-surface-ground dark:bg-gradient-to-r dark:from-indigo-950/40 dark:via-purple-950/20 dark:to-black/40 p-3 text-xs space-y-1.5 shadow-inner">
                    {imeiIntelligence.is_blacklisted && (
                      <div className="rounded-lg border border-rose-500/50 bg-rose-950/80 p-2.5 text-rose-700 dark:text-rose-200 font-bold flex items-center gap-2 animate-pulse shadow-lg">
                        <AlertTriangle className="text-rose-700 dark:text-rose-400 shrink-0" size={18} />
                        <div>
                          <div className="text-xs uppercase tracking-wider text-rose-700 dark:text-rose-100 font-black">Stolen / blacklisted device detected</div>
                          <div className="text-[11px] font-normal text-rose-700 dark:text-rose-300">
                            Reason: {imeiIntelligence.blacklist_info?.reason || "Reported lost or stolen"} (By: {imeiIntelligence.blacklist_info?.reported_by || "System Admin"})
                          </div>
                        </div>
                      </div>
                    )}

                    <div className="flex items-center justify-between font-bold text-indigo-700 dark:text-indigo-200">
                      <span className="inline-flex items-center gap-1.5"><Smartphone size={13} aria-hidden="true" /> Device Intelligence</span>
                      {imeiIntelligence.item_name && <span className="text-[11px] text-slate-700 dark:text-slate-300">{imeiIntelligence.item_name}</span>}
                    </div>

                    {imeiIntelligence.sale && (
                      <div className="flex items-center gap-1.5 text-slate-700 dark:text-slate-300">
                        <ShoppingCart size={13} className="shrink-0" aria-hidden="true" />
                        <span>Sold on <strong className="text-slate-900 dark:text-white">{imeiIntelligence.sale.sold_at?.slice(0, 10)}</strong> to <span className="text-indigo-700 dark:text-indigo-300">{imeiIntelligence.sale.customer_name}</span> ({imeiIntelligence.sale.invoice_number})</span>
                      </div>
                    )}

                    {imeiIntelligence.warranty && (
                      <div className="flex items-center gap-1.5">
                        <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold inline-flex items-center gap-1 ${imeiIntelligence.warranty.is_active ? "bg-emerald-500/20 text-emerald-800 dark:text-emerald-300 border border-emerald-500/30" : "bg-rose-500/20 text-rose-800 dark:text-rose-300"}`}>
                          {imeiIntelligence.warranty.is_active ? (
                            <>
                              <CheckCircle2 size={11} /> Warranty Active ({imeiIntelligence.warranty.days_remaining} days left)
                            </>
                          ) : (
                            "Expired Warranty"
                          )}
                        </span>
                      </div>
                    )}

                    {imeiIntelligence.repair_count > 0 && (
                      <div className="text-amber-700 dark:text-amber-300 font-medium flex items-start gap-1.5">
                        <AlertTriangle size={14} className="text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
                        <div>
                          <strong>{imeiIntelligence.repair_count} Previous Repair(s)</strong> logged for this IMEI!
                          {imeiIntelligence.past_repairs[0] && (
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                              Last repair: {imeiIntelligence.past_repairs[0].ticket_number} ({imeiIntelligence.past_repairs[0].status}) - {imeiIntelligence.past_repairs[0].problem}
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
              <div className="space-y-2">
                <p className="text-sm font-medium text-slate-700 dark:text-slate-300">Technician</p>
                <Select value={form.technician} onChange={e => setForm({...form, technician: e.target.value})}>
                  <option value="">No technician yet</option>
                  {technicians.map(t => (
                    <option key={t.id} value={t.full_name}>{t.full_name}</option>
                  ))}
                </Select>
                {!form.technician && <p className="text-sm text-amber-700 dark:text-amber-300">Nobody will be working on this until you choose a technician.</p>}
              </div>
              <div className="md:col-span-2 space-y-2">
                <div className="flex items-center justify-between">
                  <p className="text-sm font-medium text-slate-700 dark:text-slate-300">Reported issue</p>
                  <button
                    type="button"
                    onClick={runAIDiagnose}
                    disabled={diagnosingAI || !form.issue.trim()}
                    className="px-2.5 py-1 rounded-lg bg-gradient-to-r from-purple-600/30 to-indigo-600/30 border border-purple-500/40 hover:from-purple-600/40 hover:to-indigo-600/40 text-purple-800 dark:text-purple-200 text-xs font-bold transition flex items-center gap-1 shadow-md shadow-purple-500/10 disabled:opacity-50"
                  >
                    <Sparkles size={12} className={`text-purple-700 dark:text-purple-300 ${diagnosingAI ? "animate-spin" : ""}`} />
                    {diagnosingAI ? "Diagnosing..." : "Suggest possible causes"}
                  </button>
                </div>
                {repairCategories.length > 0 && (
                  <div className="flex flex-wrap gap-1.5" aria-label="Common issues">
                    {repairCategories.map((name) => (
                      <button
                        key={name}
                        type="button"
                        onClick={() => setForm({ ...form, issue: form.issue.trim() ? `${form.issue.trim()}, ${name}` : name })}
                        disabled={form.issue.includes(name)}
                        className="rounded-full border border-token-border-subtle bg-surface-ground px-3 py-1.5 text-xs font-semibold text-token-text-secondary hover:border-indigo-400 hover:text-token-text-primary disabled:opacity-50"
                      >
                        {name}
                      </button>
                    ))}
                  </div>
                )}
                <textarea 
                  aria-label="Reported issue"
                  className="min-h-24 w-full rounded-xl border border-token-border-subtle bg-surface-input p-3 text-sm text-token-text-primary placeholder:text-token-text-muted focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  placeholder="Describe the problem..."
                  value={form.issue}
                  onChange={e => setForm({...form, issue: e.target.value})}
                />
                {aiDiagnosisResult && (
                  <div className="p-3.5 rounded-2xl border border-purple-500/30 bg-purple-50 dark:bg-purple-950/30 space-y-2 text-xs">
                    <div className="flex items-center justify-between font-bold text-purple-800 dark:text-purple-300">
                      <span className="flex items-center gap-1.5"><Sparkles size={14} /> AI Diagnostic Suggestion</span>
                      <span className="text-[10px] uppercase font-extrabold px-2 py-0.5 rounded bg-purple-500/20 text-purple-800 dark:text-purple-200 border border-purple-500/30">
                        {aiDiagnosisResult.urgency || "Normal"} Priority
                      </span>
                    </div>
                    <p className="text-slate-700 dark:text-slate-300"><strong className="text-slate-900 dark:text-white">Probable Cause:</strong> {aiDiagnosisResult.probable_cause}</p>
                    <p className="text-slate-700 dark:text-slate-300"><strong className="text-slate-900 dark:text-white">Recommended Action:</strong> {aiDiagnosisResult.suggested_action}</p>
                    {aiDiagnosisResult.recommended_parts?.length > 0 && (
                      <p className="text-slate-700 dark:text-slate-300"><strong className="text-slate-900 dark:text-white">Parts Needed:</strong> {aiDiagnosisResult.recommended_parts.join(", ")}</p>
                    )}
                    {aiDiagnosisResult.estimated_cost && (
                      <p className="text-emerald-700 dark:text-emerald-400 font-semibold">Suggested labour: LKR {Number(aiDiagnosisResult.estimated_cost).toLocaleString("en-LK")} (filled in below)</p>
                    )}
                  </div>
                )}
              </div>
              <div className="space-y-2 md:col-span-2">
                <label htmlFor="repair-condition" className="text-sm font-medium text-slate-700 dark:text-slate-300">Condition when received</label>
                <textarea id="repair-condition" className="field min-h-[72px] resize-y" maxLength={2000} placeholder="Scratches, cracks, dents, does it turn on"
                  value={form.condition_notes} onChange={e => setForm({...form, condition_notes: e.target.value})} />
              </div>
              <div className="space-y-2">
                <label htmlFor="repair-accessories" className="text-sm font-medium text-slate-700 dark:text-slate-300">Accessories left with the device</label>
                <Input id="repair-accessories" maxLength={500} placeholder="SIM, case, charger" value={form.accessories} onChange={e => setForm({...form, accessories: e.target.value})} />
              </div>
              <div className="space-y-2">
                <label htmlFor="repair-promised" className="text-sm font-medium text-slate-700 dark:text-slate-300">Promised to the customer for</label>
                <Input id="repair-promised" type="datetime-local" value={form.estimated_completion} onChange={e => setForm({...form, estimated_completion: e.target.value})} />
                <p className="text-sm text-token-text-secondary">Left empty, the usual repair time from Settings is used.</p>
              </div>
              <RepairPhotos photos={repairPhotos} onChange={setRepairPhotos} />
              <div className="space-y-2">
                <p className="text-sm font-medium text-slate-700 dark:text-slate-300">Priority</p>
                <Select value={form.priority} onChange={e => setForm({...form, priority: e.target.value})}>
                  {["Low", "Normal", "High", "Urgent"].map(p => <option key={p} value={p}>{p}</option>)}
                </Select>
              </div>
              <div className="space-y-2">
                <p className="text-sm font-medium text-slate-700 dark:text-slate-300">Estimated labor cost (LKR)</p>
                <Input type="number" placeholder="0.00" value={form.estimated_cost} onChange={e => setForm({...form, estimated_cost: Number(e.target.value)})} />
              </div>
              <div className="space-y-2">
                <p className="text-sm font-medium text-slate-700 dark:text-slate-300">Deposit received (LKR)</p>
                <Input type="number" placeholder="0.00" value={form.advance_payment || ''} onChange={e => setForm({...form, advance_payment: Number(e.target.value)})} className="border-indigo-500/50 focus:border-indigo-400 bg-indigo-500/10" />
              </div>

            </div>

      </AppModal>

      {showSlaRiskModal && (
        <AppModal
          open
          onClose={() => setShowSlaRiskModal(false)}
          title={
            <span className="flex items-center gap-2">
              <Sparkles size={18} className="text-purple-700 dark:text-purple-400" />
              Repair SLA Risk Alerts
            </span>
          }
          panelClassName="max-w-2xl"
        >
          {slaRiskLoading ? (
            <div className="flex flex-col items-center justify-center py-12 gap-3">
              <Loader2 size={36} className="animate-spin text-purple-700 dark:text-purple-400" />
              <p className="text-sm font-semibold text-token-text-primary">Checking active repair tickets…</p>
            </div>
          ) : slaRiskData ? (
            <div className="space-y-4 max-h-[75vh] overflow-y-auto pr-1">
              {/* Queue Health Summary */}
              <div className="p-4 rounded-2xl border border-purple-500/30 bg-purple-950/20 text-xs text-purple-700 dark:text-purple-200 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 font-bold text-sm text-purple-700 dark:text-purple-300">
                    <Sparkles size={16} /> Queue Health Score: {slaRiskData.sla_health_score}/100
                  </span>
                  <span className="text-slate-500 dark:text-slate-400">
                    {slaRiskData.total_active_jobs} Active Jobs ({slaRiskData.critical_risk_count} Critical Risks)
                  </span>
                </div>
                <p className="text-slate-700 dark:text-slate-300 text-xs leading-relaxed">{slaRiskData.summary}</p>
              </div>

              {/* Action Recommendations */}
              {slaRiskData.action_recommendations?.length > 0 && (
                <div className="p-3.5 rounded-2xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-slate-900/60 space-y-1.5">
                  <p className="text-xs font-bold uppercase tracking-wider text-sky-700 dark:text-sky-300">Recommended actions</p>
                  <ul className="space-y-1 text-xs text-slate-700 dark:text-slate-300">
                    {slaRiskData.action_recommendations.map((rec, i) => (
                      <li key={i} className="flex items-start gap-2">
                        <span className="text-sky-600 dark:text-sky-400 font-bold">•</span>
                        <span>{rec}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Risk Tickets Table / Cards */}
              <div className="space-y-2">
                <p className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">Flagged Risk Tickets</p>
                {slaRiskData.risk_tickets?.length === 0 ? (
                  <div className="flex items-center justify-center gap-2 p-6 rounded-2xl border border-emerald-300 dark:border-emerald-500/20 bg-emerald-50 dark:bg-emerald-950/10 text-center text-xs text-emerald-800 dark:text-emerald-300">
                    <CheckCircle2 size={16} aria-hidden="true" />
                    <span>All active repair jobs are within SLA thresholds. No bottleneck risks detected.</span>
                  </div>
                ) : (
                  slaRiskData.risk_tickets.map((t, idx) => (
                    <div key={idx} className="p-3.5 rounded-2xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-slate-900/80 space-y-1.5 text-xs">
                      <div className="flex items-center justify-between font-bold">
                        <span className="text-slate-900 dark:text-white flex items-center gap-2">
                          <span className="font-mono text-indigo-700 dark:text-indigo-300">#{t.ticket_no}</span>
                          <span>{t.device}</span>
                        </span>
                        <span className={`px-2 py-0.5 rounded text-[10px] uppercase tracking-wider font-extrabold ${t.risk_level === "Critical" ? "bg-red-100 dark:bg-red-500/20 text-red-800 dark:text-red-300 border border-red-300 dark:border-red-500/40" : t.risk_level === "High" ? "bg-amber-100 dark:bg-amber-500/20 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-500/40" : "bg-sky-100 dark:bg-sky-500/20 text-sky-800 dark:text-sky-300 border border-sky-300 dark:border-sky-500/40"}`}>
                          {t.risk_level} Risk
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-slate-500 dark:text-slate-400 text-[11px]">
                        <span>Status: <strong className="text-slate-800 dark:text-slate-200 uppercase">{t.status.replace(/_/g, " ")}</strong></span>
                        <span>Technician: <strong className="text-slate-800 dark:text-slate-200">{t.technician}</strong></span>
                      </div>
                      <p className="flex items-start gap-1.5 text-amber-800 dark:text-amber-300/90 text-xs font-medium mt-1">
                        <AlertTriangle size={13} className="mt-0.5 shrink-0" aria-hidden="true" />
                        <span>{t.reason}</span>
                      </p>
                      <p className="text-slate-700 dark:text-slate-300 text-[11px]"><strong className="text-purple-700 dark:text-purple-300">Action:</strong> {t.recommended_action}</p>
                    </div>
                  ))
                )}
              </div>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-4 p-5" role="alert">
              <p className="text-sm text-token-text-primary">{slaRiskError}</p>
              <Button onClick={fetchRepairSlaRisks}>Try again</Button>
            </div>
          )}
        </AppModal>
      )}

    </div>
    </div>
  );
}
