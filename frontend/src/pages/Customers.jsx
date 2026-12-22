import { ActionDropdown, Select } from "../components/Dropdown";
import { useMemo, useState, useEffect } from "react";
import { NavLink } from "react-router-dom";
import api from "../lib/api";
import { AppTableEmptyRow, AppTableHead, AppTableShell, Badge, Button, Input, KpiCard, PageHeader, SegmentedControl } from "../components/UI";
import AppModal from "../components/layout/AppModal";
import { MenuItem } from "@mui/material";
import {
  Mail,
  Users,
  Search,
  Plus,
  ExternalLink,
  DollarSign,
  Shield,
  FileText,
  UserCheck,
  MoreVertical,
  Edit2,
  Trash2,
  AlertTriangle,
  Filter,
  Sparkles,
} from "lucide-react";
import { useFeedback } from "../components/FeedbackProvider";

const CUSTOMER_COLUMNS = [
  { key: "name", label: "Customer Name", sortable: true },
  { key: "phone", label: "Phone", sortable: true },
  { key: "email", label: "Email", sortable: false },
  { key: "address", label: "Address", sortable: false },
  { key: "total_spent", label: "Total Spent", sortable: true },
  { key: "loyalty_points", label: "Loyalty Points", sortable: true },
  { key: "outstanding_balance", label: "Outstanding Balance", sortable: true },
  { key: "repairs_count", label: "Repairs", sortable: true },
  { key: "last_visit", label: "Last Visit", sortable: true },
  { key: "warranty_items", label: "Active Warranties", sortable: false },
];

const DEFAULT_VISIBLE_COLUMNS = CUSTOMER_COLUMNS.reduce((acc, col) => {
  acc[col.key] = true;
  return acc;
}, {});

const QUICK_FILTERS = [
  { key: "all", label: "All" },
  { key: "vip", label: "VIP" },
  { key: "outstanding", label: "Outstanding" },
  { key: "recent", label: "Visited 30d" },
];

const EMPTY_CUSTOMER = { name: "", phone: "", email: "", address: "", birthday: "", notes: "" };

export default function Customers() {
  const { toast, confirm } = useFeedback();

  const [searchQuery, setSearchQuery] = useState("");
  const [quickFilter, setQuickFilter] = useState("all");
  const [showAddModal, setShowAddModal] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [editCustomerId, setEditCustomerId] = useState(null);
  const [form, setForm] = useState(EMPTY_CUSTOMER);
  const [selectedRows, setSelectedRows] = useState([]);
  const [tableSortBy, setTableSortBy] = useState("name");
  const [tableSortDir, setTableSortDir] = useState("asc");
  const [tablePage, setTablePage] = useState(0);
  const [tableRowsPerPage, setTableRowsPerPage] = useState(25);
  const [visibleColumns, setVisibleColumns] = useState(DEFAULT_VISIBLE_COLUMNS);
  const [columnsMenuAnchor, setColumnsMenuAnchor] = useState(null);
  const [rowMenuAnchor, setRowMenuAnchor] = useState(null);
  const [rowMenuCustomer, setRowMenuCustomer] = useState(null);
  const [showWalkInModal, setShowWalkInModal] = useState(false);
  const [walkInForm, setWalkInForm] = useState({ name: "", phone: "" });

  const [showMessageModal, setShowMessageModal] = useState(false);
  const [messageCustomer, setMessageCustomer] = useState(null);
  const [loadingMessageDraft, setLoadingMessageDraft] = useState(false);
  const [draftResult, setDraftResult] = useState(null);

  const openDraftMessageModal = async (cust) => {
    setMessageCustomer(cust);
    setShowMessageModal(true);
    setLoadingMessageDraft(true);
    try {
      const type = cust.outstanding_balance > 0 ? "payment_reminder" : "customer_update";
      const res = await api.post("/api/ai/draft-message", {
        message_type: type,
        customer_name: cust.name,
        details: {
          outstanding_balance: cust.outstanding_balance,
          total_spent: cust.total_spent,
          repairs_count: cust.repairs_count
        }
      });
      setDraftResult(res.data);
    } catch (err) {
      toast("Failed to generate AI message draft", "error");
    } finally {
      setLoadingMessageDraft(false);
    }
  };


  const [search, setSearch] = useState("");
  const [directory, setDirectory] = useState(null);
  const [directoryError, setDirectoryError] = useState("");
  const [directoryLoading, setDirectoryLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const refreshCustomers = () => setRevision((value) => value + 1);

  useEffect(() => {
    const timer = setTimeout(() => {
      setTablePage(0);
      setSearch(searchQuery.trim());
    }, 250);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  useEffect(() => {
    const controller = new AbortController();
    setDirectoryLoading(true);
    setDirectoryError("");
    setSelectedRows([]);
    api.get("/customers/directory", {
      params: {
        search, quick_filter: quickFilter, sort: tableSortBy, direction: tableSortDir,
        offset: tablePage * tableRowsPerPage, limit: tableRowsPerPage,
      },
      signal: controller.signal,
    }).then(({ data }) => {
      if (controller.signal.aborted) return;
      setDirectory(data);
      const lastPage = Math.max(0, Math.ceil(data.total / tableRowsPerPage) - 1);
      if (tablePage > lastPage) setTablePage(lastPage);
    }).catch((error) => {
      if (!controller.signal.aborted) setDirectoryError(error.userMessage || error.message || "Failed to load customers");
    }).finally(() => {
      if (!controller.signal.aborted) setDirectoryLoading(false);
    });
    return () => controller.abort();
  }, [search, quickFilter, tableSortBy, tableSortDir, tablePage, tableRowsPerPage, revision]);

  const pagedCustomers = useMemo(() => (directory?.items || []).map((customer) => ({
    ...customer,
    loyalty_points: Math.floor(customer.total_spent / 1000),
    last_visit: customer.last_visit ? new Date(customer.last_visit) : null,
    warranty_items: Number(customer.active_warranty_count || 0),
  })), [directory]);
  const filteredCount = directory?.total || 0;

  const visibleCustomerColumns = useMemo(
    () => CUSTOMER_COLUMNS.filter((col) => visibleColumns[col.key]),
    [visibleColumns],
  );
  const tablePageCount = Math.max(1, Math.ceil(filteredCount / tableRowsPerPage));
  const tableRangeStart = pagedCustomers.length ? tablePage * tableRowsPerPage + 1 : 0;
  const tableRangeEnd = tableRangeStart ? tableRangeStart + pagedCustomers.length - 1 : 0;

  const handleSort = (column) => {
    setTablePage(0);
    if (tableSortBy === column) {
      setTableSortDir(tableSortDir === "asc" ? "desc" : "asc");
    } else {
      setTableSortBy(column);
      setTableSortDir("asc");
    }
  };

  const openRowMenu = (event, customer) => {
    setRowMenuAnchor(event.currentTarget);
    setRowMenuCustomer(customer);
  };

  const openEditModal = (customer) => {
    setEditCustomerId(customer.id);
    setForm({
      name: customer.name || "",
      phone: customer.phone || "",
      email: customer.email || "",
      address: customer.address || "",
      birthday: customer.birthday || "",
      notes: customer.notes || "",
    });
    setShowEditModal(true);
  };

  const add = async () => {
    if (!form.name.trim() || !form.phone.trim()) return toast("Name and Phone are required", "warning");
    try {
      await api.post("/customers", {
        name: form.name.trim(),
        phone: form.phone.trim(),
        email: form.email.trim() || null,
        address: form.address.trim() || null,
        birthday: form.birthday || null,
        notes: form.notes.trim() || null,
      });
      refreshCustomers();
      setForm(EMPTY_CUSTOMER);
      setShowAddModal(false);
      toast("Customer profile created", "success");
    } catch {
      toast("Failed to create customer", "error");
    }
  };

  const saveEdit = async () => {
    if (!form.name.trim() || !form.phone.trim()) return toast("Name and Phone are required", "warning");
    try {
      await api.put(`/customers/${editCustomerId}`, {
        name: form.name.trim(),
        phone: form.phone.trim(),
        email: form.email.trim() || null,
        address: form.address.trim() || null,
        birthday: form.birthday || null,
        notes: form.notes.trim() || null,
      });
      refreshCustomers();
      setShowEditModal(false);
      setEditCustomerId(null);
      setForm(EMPTY_CUSTOMER);
      toast("Customer profile updated", "success");
    } catch {
      toast("Failed to update customer", "error");
    }
  };

  const addWalkIn = async () => {
    if (!walkInForm.name.trim() || !walkInForm.phone.trim()) return toast("Name and Phone are required", "warning");
    try {
      await api.post("/customers", { name: walkInForm.name.trim(), phone: walkInForm.phone.trim(), address: "Walk-in Customer" });
      refreshCustomers();
      setWalkInForm({ name: "", phone: "" });
      setShowWalkInModal(false);
      toast("Walk-in customer added", "success");
    } catch {
      toast("Failed to add walk-in customer", "error");
    }
  };

  const deleteCustomer = async (customer) => {
    const ok = await confirm("Delete Customer", `Are you sure you want to delete ${customer.name}? This cannot be undone.`);
    if (!ok) return;
    try {
      await api.delete(`/customers/${customer.id}`);
      refreshCustomers();
      setSelectedRows((prev) => prev.filter((id) => id !== customer.id));
      toast("Customer deleted", "success");
    } catch {
      toast("Failed to delete customer", "error");
    }
  };

  const deleteSelected = async () => {
    if (selectedRows.length === 0) return;
    const ok = await confirm("Delete Selected Customers", `Delete ${selectedRows.length} selected customer(s)? This cannot be undone.`);
    if (!ok) return;

    try {
      await Promise.all(selectedRows.map((id) => api.delete(`/customers/${id}`)));
      refreshCustomers();
      setSelectedRows([]);
      toast("Selected customers deleted", "success");
    } catch {
      refreshCustomers();
      toast("Failed to delete one or more customers", "error");
    }
  };

  const stats = directory?.stats || { total: 0, withEmail: 0, withOutstanding: 0, totalOutstanding: 0, vipCustomers: 0 };

  return (
    <div className="flex min-h-0 flex-col gap-4 overflow-y-auto pb-4 xl:h-full overflow-y-auto">
      {directoryError && (
        <p role="alert" className="text-sm text-rose-700 dark:text-rose-400">
          {directoryError}{" "}<button type="button" className="underline" onClick={refreshCustomers}>Retry</button>
        </p>
      )}
      {directoryLoading && <p role="status" className="text-xs text-token-text-muted">Loading customers…</p>}
      <PageHeader
        eyebrow="People & CRM"
        title="Customer Management"
        subtitle="Manage customer profiles, history, and relationships"
        action={
          <>
            <Button size="sm" variant="secondary" onClick={() => setShowWalkInModal(true)}>
              <UserCheck size={14} /> Walk-in Customer
            </Button>
            <Button size="sm" onClick={() => setShowAddModal(true)}>
              <Plus size={14} /> Add Customer
            </Button>
          </>
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 shrink-0">
        <KpiCard tone="sky" title="Total Customers" value={String(stats.total)} hint={`${stats.withEmail} with email`} icon={<Users size={17} />} />
        <KpiCard tone="amber" title="VIP Customers" value={String(stats.vipCustomers)} hint="Priority tier" icon={<Shield size={17} />} />
        <KpiCard tone="green" title="With Outstanding" value={String(stats.withOutstanding)} hint="Open balances" icon={<DollarSign size={17} />} />
        <KpiCard tone="red" title="Total Outstanding" value={`LKR ${stats.totalOutstanding.toLocaleString()}`} hint="Receivable total" icon={<AlertTriangle size={17} />} />
      </div>

      <div className="flex-1 bg-white dark:bg-surface-card border border-slate-200 dark:border-white/[0.08] rounded-2xl flex flex-col overflow-hidden">
        <div className="p-3.5 border-b border-slate-200 dark:border-white/[0.07] bg-slate-50/70 dark:bg-white/[0.02] flex flex-wrap justify-between items-center gap-3 shrink-0">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Customer Directory</h2>
            <Badge tone="slate">{filteredCount.toLocaleString()}</Badge>
          </div>
          <div className="flex items-center gap-2 flex-wrap justify-end">
            <div className="relative w-full sm:w-72">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500 dark:text-slate-400" />
              <input
                type="search"
                name="customer-directory-search"
                autoComplete="off"
                aria-label="Search customer directory"
                placeholder="Search by name, phone, email, or address..."
                className="field !h-9 !pl-9 !pr-3 !text-xs w-full"
                value={searchQuery}
                maxLength={250}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </div>
            <SegmentedControl
              ariaLabel="Customer segment filter"
              value={quickFilter}
              onChange={(next) => {
                setQuickFilter(next);
                setTablePage(0);
              }}
              options={QUICK_FILTERS.map((f) => ({ value: f.key, label: f.label }))}
            />
            <button
              type="button"
              onClick={(e) => setColumnsMenuAnchor(e.currentTarget)}
              className="grid h-9 w-9 place-items-center rounded-lg border border-slate-200 dark:border-white/10 bg-slate-100 dark:bg-black/20 text-slate-600 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-white/10 hover:text-slate-900 dark:hover:text-white"
              aria-label="Choose visible columns"
            >
              <FileText size={14} />
            </button>
          </div>
        </div>

        {selectedRows.length > 0 && (
          <div className="px-4 py-2 border-b border-white/10 bg-rose-950/30 flex items-center justify-between">
            <span className="text-xs text-token-text-secondary font-bold">{selectedRows.length} selected</span>
            <button
              onClick={deleteSelected}
              className="px-3 py-1.5 rounded-lg text-[11px] font-bold bg-rose-500/15 hover:bg-rose-500/25 text-rose-800 dark:text-rose-300 border border-rose-500/30"
            >
              Delete Selected
            </button>
          </div>
        )}

        <div className="min-h-0 flex-1">
          <AppTableShell minWidth={700} className="h-full rounded-none border-0" aria-label="Customer directory">
            <AppTableHead>
              <tr>
                <th className="w-12 px-4 py-3">
                  <input
                    type="checkbox"
                    className="h-4 w-4 rounded border-token-border-subtle dark:border-white/20 bg-surface-ground dark:bg-black/30 accent-indigo-500"
                    checked={pagedCustomers.length > 0 && selectedRows.length === pagedCustomers.length}
                    onChange={(e) => setSelectedRows(e.target.checked ? pagedCustomers.map((c) => c.id) : [])}
                    aria-label="Select customers on this page"
                  />
                </th>
                {visibleCustomerColumns.map(({ key, label, sortable }) => (
                  <th key={key} className="px-4 py-3">
                    {sortable ? (
                      <button
                        type="button"
                        onClick={() => handleSort(key)}
                        className="inline-flex items-center gap-1 text-left font-black uppercase tracking-widest text-token-text-muted hover:text-token-text-primary"
                      >
                        {label}
                        {tableSortBy === key ? <span className="text-[9px] text-indigo-700 dark:text-indigo-300">{tableSortDir === "asc" ? "Asc" : "Desc"}</span> : null}
                      </button>
                    ) : (
                      label
                    )}
                  </th>
                ))}
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </AppTableHead>
            <tbody className="divide-y divide-token-border-subtle">
              {!directoryLoading && !directoryError && pagedCustomers.map((c) => (
                <tr key={c.id} className="hover:bg-surface-ground dark:hover:bg-white/[0.03]">
                  <td className="px-4 py-3">
                    <input
                      type="checkbox"
                      className="h-4 w-4 rounded border-token-border-subtle dark:border-white/20 bg-surface-ground dark:bg-black/30 accent-indigo-500"
                      checked={selectedRows.includes(c.id)}
                      onChange={(e) =>
                        setSelectedRows(e.target.checked ? [...selectedRows, c.id] : selectedRows.filter((id) => id !== c.id))
                      }
                      aria-label={`Select ${c.name}`}
                    />
                  </td>
                  {visibleColumns.name && (
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-3">
                        <div className="flex h-8 w-8 items-center justify-center rounded-full border border-indigo-500/20 bg-indigo-500/20 text-sm font-black uppercase text-indigo-800 dark:text-indigo-300">
                          {c.name.charAt(0)}
                        </div>
                        <div className="min-w-0">
                          <div className="truncate font-bold text-token-text-primary">{c.name}</div>
                          {c.total_spent > 100000 ? (
                            <Badge tone="amber" className="mt-1 text-[9px]">
                              VIP
                            </Badge>
                          ) : null}
                        </div>
                      </div>
                    </td>
                  )}
                  {visibleColumns.phone && <td className="px-4 py-3 text-token-text-muted">{c.phone}</td>}
                  {visibleColumns.email && <td className="px-4 py-3 text-token-text-muted">{c.email || "-"}</td>}
                  {visibleColumns.address && <td className="max-w-[170px] truncate px-4 py-3 text-token-text-muted">{c.address || "-"}</td>}
                  {visibleColumns.total_spent && <td className="px-4 py-3 font-bold text-semantic-success-text">LKR {c.total_spent.toLocaleString()}</td>}
                  {visibleColumns.loyalty_points && (
                    <td className="px-4 py-3">
                      <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-mono font-bold bg-purple-500/15 text-purple-800 dark:text-purple-300 border border-purple-500/25">
                        {c.loyalty_points} PTS
                      </span>
                    </td>
                  )}
                  {visibleColumns.outstanding_balance && (
                    <td className={`px-4 py-3 font-bold ${c.outstanding_balance > 0 ? "text-semantic-danger-text" : "text-semantic-success-text"}`}>
                      LKR {c.outstanding_balance.toLocaleString()}
                    </td>
                  )}
                  {visibleColumns.repairs_count && <td className="px-4 py-3 font-semibold text-token-text-primary">{c.repairs_count}</td>}
                  {visibleColumns.last_visit && <td className="px-4 py-3 text-token-text-muted">{c.last_visit ? c.last_visit.toLocaleDateString() : "Never"}</td>}
                  {visibleColumns.warranty_items && (
                    <td className="px-4 py-3">
                      {c.warranty_items > 0 ? <Badge tone="green">{c.warranty_items} active</Badge> : <span className="text-slate-500">-</span>}
                    </td>
                  )}
                  <td className="px-4 py-3 text-right">
                    <div className="flex items-center justify-end gap-1 whitespace-nowrap">
                      <NavLink
                        to={`/customers/${c.id}`}
                        className="inline-flex items-center gap-1.5 rounded bg-surface-ground dark:bg-white/5 px-3 py-1.5 text-xs font-bold text-token-text-secondary dark:text-slate-300 transition-colors hover:bg-indigo-500/20 hover:text-indigo-700 dark:hover:text-indigo-300"
                      >
                        Profile <ExternalLink size={12} />
                      </NavLink>
                      <button
                        type="button"
                        onClick={(e) => openRowMenu(e, c)}
                        className="grid h-8 w-8 place-items-center rounded-lg text-token-text-secondary dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-white/10 hover:text-token-text-primary"
                        aria-label={`Open actions for ${c.name}`}
                      >
                        <MoreVertical size={14} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {!directoryLoading && !directoryError && pagedCustomers.length === 0 ? (
                <AppTableEmptyRow
                  colSpan={visibleCustomerColumns.length + 2}
                  title={searchQuery || quickFilter !== "all" ? "No customers match" : "No customers yet"}
                  text={searchQuery || quickFilter !== "all" ? "Change the search or filter to see more customers." : "Add your first customer profile to start tracking repairs, sales, and warranties."}
                />
              ) : null}
            </tbody>
          </AppTableShell>
        </div>

        {filteredCount > 0 ? <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-token-border-subtle px-4 py-3 pr-16 text-xs text-token-text-muted">
          <div>
            Showing <span className="font-bold text-token-text-primary">{tableRangeStart}</span>-<span className="font-bold text-token-text-primary">{tableRangeEnd}</span> of <span className="font-bold text-token-text-primary">{filteredCount}</span>
          </div>
          <div className="flex items-center gap-2">
            <span>Rows</span>
            <Select fullWidth={false} minWidth={0} aria-label="Rows per page"
              value={tableRowsPerPage}
              onChange={(e) => {
                setTableRowsPerPage(parseInt(e.target.value, 10));
                setTablePage(0);
              }}
            >
              {[10, 25, 50, 100].map((size) => (
                <option key={size} value={size}>{size}</option>
              ))}
            </Select>
            <button
              type="button"
              onClick={() => setTablePage((page) => Math.max(0, page - 1))}
              disabled={directoryLoading || tablePage === 0}
              className="rounded-lg border border-token-border-subtle dark:border-white/10 px-3 py-1.5 font-bold text-token-text-secondary dark:text-slate-300 disabled:cursor-not-allowed disabled:opacity-40 hover:bg-slate-200 dark:hover:bg-white/10"
            >
              Previous
            </button>
            <span className="min-w-16 text-center font-bold text-token-text-secondary">{tablePage + 1} / {tablePageCount}</span>
            <button
              type="button"
              onClick={() => setTablePage((page) => Math.min(tablePageCount - 1, page + 1))}
              disabled={directoryLoading || tablePage >= tablePageCount - 1}
              className="rounded-lg border border-token-border-subtle dark:border-white/10 px-3 py-1.5 font-bold text-token-text-secondary dark:text-slate-300 disabled:cursor-not-allowed disabled:opacity-40 hover:bg-slate-200 dark:hover:bg-white/10"
            >
              Next
            </button>
          </div>
        </div> : null}

        <ActionDropdown
          anchorEl={columnsMenuAnchor}
          open={Boolean(columnsMenuAnchor)}
          onClose={() => setColumnsMenuAnchor(null)}
        >
          {CUSTOMER_COLUMNS.map((col) => (
            <MenuItem key={col.key} onClick={() => setVisibleColumns({ ...visibleColumns, [col.key]: !visibleColumns[col.key] })}>
              <input
                type="checkbox"
                checked={visibleColumns[col.key]}
                readOnly
                className="mr-3 h-4 w-4 rounded border-token-border-subtle dark:border-white/20 bg-surface-ground dark:bg-black/30 accent-indigo-500"
              />
              {col.label}
            </MenuItem>
          ))}
        </ActionDropdown>

        <ActionDropdown
          anchorEl={rowMenuAnchor}
          open={Boolean(rowMenuAnchor)}
          onClose={() => setRowMenuAnchor(null)}
        >
          <MenuItem
            onClick={() => {
              if (rowMenuCustomer) openEditModal(rowMenuCustomer);
              setRowMenuAnchor(null);
            }}
          >
            <Edit2 size={14} className="mr-2" /> Edit Customer
          </MenuItem>
          <MenuItem
            onClick={() => {
              if (rowMenuCustomer) openDraftMessageModal(rowMenuCustomer);
              setRowMenuAnchor(null);
            }}
          >
            <Sparkles size={14} className="mr-2 text-purple-700 dark:text-purple-400" /> Draft AI Message
          </MenuItem>
          <MenuItem
            onClick={() => {
              if (rowMenuCustomer) deleteCustomer(rowMenuCustomer);
              setRowMenuAnchor(null);
            }}
            sx={{ color: "#ef4444" }}
          >
            <Trash2 size={14} className="mr-2" /> Delete Customer
          </MenuItem>
        </ActionDropdown>
      </div>

      {showMessageModal && (
        <AppModal
          open
          onClose={() => setShowMessageModal(false)}
          title={<span className="flex items-center gap-2"><Sparkles size={18} className="text-purple-700 dark:text-purple-400" /> Draft Customer Message — {messageCustomer?.name}</span>}
          panelClassName="max-w-md"
        >
          {loadingMessageDraft ? (
            <div className="flex flex-col items-center justify-center py-8 gap-3">
              <Sparkles size={28} className="animate-spin text-purple-700 dark:text-purple-400" />
              <p className="text-xs text-token-text-muted">Gemini AI is drafting personalized customer message...</p>
            </div>
          ) : draftResult ? (
            <div className="space-y-4">
              <div className="space-y-1.5">
                <p className="text-[10px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400">SMS Version (Under 160 chars)</p>
                <div className="p-3 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-slate-900 font-mono text-xs text-slate-800 dark:text-slate-200 select-all">
                  {draftResult.sms_draft}
                </div>
                <button
                  onClick={() => { navigator.clipboard.writeText(draftResult.sms_draft); toast("Copied SMS draft to clipboard", "success"); }}
                  className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-white/5 hover:bg-slate-200 dark:hover:bg-white/10 text-[10px] text-slate-700 dark:text-slate-300 font-semibold"
                >
                  Copy SMS
                </button>
              </div>

              <div className="space-y-1.5">
                <p className="text-[10px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400">WhatsApp / Email Version</p>
                <div className="p-3 rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-slate-900 text-xs text-slate-800 dark:text-slate-200 whitespace-pre-wrap select-all">
                  {draftResult.whatsapp_draft}
                </div>
                <button
                  onClick={() => { navigator.clipboard.writeText(draftResult.whatsapp_draft); toast("Copied WhatsApp draft to clipboard", "success"); }}
                  className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-white/5 hover:bg-slate-200 dark:hover:bg-white/10 text-[10px] text-slate-700 dark:text-slate-300 font-semibold"
                >
                  Copy WhatsApp Message
                </button>
              </div>
            </div>
          ) : (
            <p className="text-xs text-semantic-danger-text">Could not generate message draft.</p>
          )}
        </AppModal>
      )}

      <AppModal
        open={showAddModal}
        onClose={() => setShowAddModal(false)}
        title={<span className="flex items-center gap-2"><Users size={18} className="text-indigo-700 dark:text-indigo-400" /> New Customer Profile</span>}
        panelClassName="max-w-lg"
        footer={
          <div className="flex gap-3">
            <Button type="button" variant="secondary" className="flex-1" onClick={() => setShowAddModal(false)}>
              Cancel
            </Button>
            <Button type="button" className="flex-1" onClick={add}>
              Create Profile
            </Button>
          </div>
        }
      >
        <div className="grid grid-cols-2 gap-5 p-5">
          <div className="col-span-2">
            <label htmlFor="new-customer-name" className="mb-1 block text-xs font-semibold text-[var(--text-secondary)]">Full Name</label>
            <Input id="new-customer-name"
              autoFocus
              placeholder="e.g. Kasun Perera"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </div>
          <div className="col-span-2 md:col-span-1">
            <label htmlFor="new-customer-phone" className="mb-1 block text-xs font-semibold text-[var(--text-secondary)]">Phone Number</label>
            <Input id="new-customer-phone"
              placeholder="07XXXXXXXX"
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
            />
          </div>
          <div className="col-span-2 md:col-span-1">
            <label htmlFor="new-customer-email" className="mb-1 block text-xs font-semibold text-[var(--text-secondary)]">Email Address</label>
            <Input id="new-customer-email"
              type="email"
              placeholder="kasun@example.com"
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
            />
          </div>
          <div className="col-span-2 md:col-span-1">
            <label htmlFor="new-customer-birthday" className="mb-1 block text-xs font-semibold text-[var(--text-secondary)]">Birthday</label>
            <Input id="new-customer-birthday" type="date"
              value={form.birthday}
              onChange={(e) => setForm({ ...form, birthday: e.target.value })}
            />
          </div>
          <div className="col-span-2">
            <label htmlFor="new-customer-address" className="mb-1 block text-xs font-semibold text-[var(--text-secondary)]">Physical Address</label>
            <Input id="new-customer-address"
              placeholder="City / Area"
              value={form.address}
              onChange={(e) => setForm({ ...form, address: e.target.value })}
            />
          </div>
          <div className="col-span-2">
            <label htmlFor="new-customer-notes" className="mb-1 block text-xs font-semibold text-[var(--text-secondary)]">Notes</label>
            <textarea id="new-customer-notes" className="field min-h-[80px] resize-y"
              placeholder="Customer notes, preferences, reminders..."
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
            />
          </div>
        </div>
      </AppModal>

      <AppModal
        open={showEditModal}
        onClose={() => setShowEditModal(false)}
        title={<span className="flex items-center gap-2"><Edit2 size={18} className="text-indigo-700 dark:text-indigo-400" /> Edit Customer</span>}
        panelClassName="max-w-lg"
        footer={
          <div className="flex gap-3">
            <Button type="button" variant="secondary" className="flex-1" onClick={() => setShowEditModal(false)}>
              Cancel
            </Button>
            <Button type="button" className="flex-1" onClick={saveEdit}>
              Save Changes
            </Button>
          </div>
        }
      >
        <div className="grid grid-cols-2 gap-5 p-5">
          <div className="col-span-2">
            <label htmlFor="edit-customer-name" className="mb-1 block text-xs font-semibold text-[var(--text-secondary)]">Full Name</label>
            <Input id="edit-customer-name"
              autoFocus
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </div>
          <div className="col-span-2 md:col-span-1">
            <label htmlFor="edit-customer-phone" className="mb-1 block text-xs font-semibold text-[var(--text-secondary)]">Phone Number</label>
            <Input id="edit-customer-phone"
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
            />
          </div>
          <div className="col-span-2 md:col-span-1">
            <label htmlFor="edit-customer-email" className="mb-1 block text-xs font-semibold text-[var(--text-secondary)]">Email Address</label>
            <Input id="edit-customer-email"
              type="email"
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
            />
          </div>
          <div className="col-span-2 md:col-span-1">
            <label htmlFor="edit-customer-birthday" className="mb-1 block text-xs font-semibold text-[var(--text-secondary)]">Birthday</label>
            <Input id="edit-customer-birthday" type="date"
              value={form.birthday}
              onChange={(e) => setForm({ ...form, birthday: e.target.value })}
            />
          </div>
          <div className="col-span-2">
            <label htmlFor="edit-customer-address" className="mb-1 block text-xs font-semibold text-[var(--text-secondary)]">Physical Address</label>
            <Input id="edit-customer-address"
              value={form.address}
              onChange={(e) => setForm({ ...form, address: e.target.value })}
            />
          </div>
          <div className="col-span-2">
            <label htmlFor="edit-customer-notes" className="mb-1 block text-xs font-semibold text-[var(--text-secondary)]">Notes</label>
            <textarea id="edit-customer-notes" className="field min-h-[80px] resize-y"
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
            />
          </div>
        </div>
      </AppModal>

      <AppModal
        open={showWalkInModal}
        onClose={() => setShowWalkInModal(false)}
        title={<span className="flex items-center gap-2"><UserCheck size={18} className="text-amber-700 dark:text-amber-400" /> Quick Walk-in Customer</span>}
        panelClassName="max-w-md"
        footer={
          <div className="flex gap-3">
            <Button type="button" variant="secondary" className="flex-1" onClick={() => setShowWalkInModal(false)}>
              Cancel
            </Button>
            <Button type="button" variant="warning" className="flex-1" onClick={addWalkIn}>
              Add Walk-in
            </Button>
          </div>
        }
      >
        <div className="grid grid-cols-1 gap-5 p-5">
          <div>
            <label htmlFor="walk-in-customer-name" className="mb-1 block text-xs font-semibold text-[var(--text-secondary)]">Customer Name</label>
            <Input id="walk-in-customer-name"
              autoFocus
              placeholder="Enter customer name"
              value={walkInForm.name}
              onChange={(e) => setWalkInForm({ ...walkInForm, name: e.target.value })}
            />
          </div>
          <div>
            <label htmlFor="walk-in-customer-phone" className="mb-1 block text-xs font-semibold text-[var(--text-secondary)]">Phone Number</label>
            <Input id="walk-in-customer-phone"
              placeholder="07XXXXXXXX"
              value={walkInForm.phone}
              onChange={(e) => setWalkInForm({ ...walkInForm, phone: e.target.value })}
            />
          </div>
        </div>
      </AppModal>
    </div>
  );
}
