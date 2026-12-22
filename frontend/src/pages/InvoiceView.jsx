import { useEffect, useRef, useState, useCallback } from "react";
import { Link, useParams, useNavigate, useSearchParams } from "react-router-dom";
import api, { API_BASE_URL } from "../lib/api";
import { MenuItem } from "@mui/material";
import { Badge, Button, Input, Select } from "../components/UI";
import { ActionDropdown } from "../components/Dropdown";
import AppModal from "../components/layout/AppModal";
import { formatLkr } from "../config/chartTheme";
import { formatDate, formatDateTime } from "../lib/dateParser";
import { ArrowLeft, ChevronDown, Copy, Printer, Send } from "lucide-react";
import ReceiptDelivery from "../components/ReceiptDelivery";
import { ReceiptShareModal } from "../components/ReceiptShareModal";

import { usePermissionsUI } from "../hooks/usePermissionUI";
import { useFeedback } from "../components/FeedbackProvider";

export default function InvoiceView() {
  const { id } = useParams();
  const { can } = usePermissionsUI();
  const { toast } = useFeedback();
  const paymentLock = useRef(false);
  const pendingPayment = useRef(null);
  const [submittingPayment, setSubmittingPayment] = useState(false);
  const [paymentAmount, setPaymentAmount] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("cash");
  const [secondAmount, setSecondAmount] = useState("");
  const [secondMethod, setSecondMethod] = useState("card");
  const [previewRevision, setPreviewRevision] = useState(0);
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const iframeRef = useRef(null);
  const [previewHtml, setPreviewHtml] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [invoiceTemplate, setInvoiceTemplate] = useState("");
  const [iframeLoaded, setIframeLoaded] = useState(false);
  const [saleData, setSaleData] = useState(null);
  const [showShareModal, setShowShareModal] = useState(false);
  const [sendAnchor, setSendAnchor] = useState(null);
  const [sendDialog, setSendDialog] = useState(""); // "", "private" or "link"
  const openSend = (choice) => {
    setSendAnchor(null);
    if (choice === "message") setShowShareModal(true);
    else setSendDialog(choice);
  };
  const autoPrint = ["1", "true"].includes(String(searchParams.get("autoprint") || "").toLowerCase());

  useEffect(() => {
    let active = true;
    api
      .get("/settings/section/invoice_receipt_design")
      .then((res) => {
        if (!active) return;
        setInvoiceTemplate(String(res.data?.default_template || "").trim());
      })
      .catch(() => {
        if (!active) return;
        setInvoiceTemplate("");
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!id) {
      setError("Missing invoice id");
      setLoading(false);
      return;
    }

    let mounted = true;
    setLoading(true);
    setError(null);
    setSaleData(null);
    api
      .get("/print-center/render", {
        params: {
          document_type: "invoice",
          reference: id,
          paper: "a4",
          ...(invoiceTemplate ? { template: invoiceTemplate } : {}),
        },
        responseType: "text",
        transformResponse: [(data) => data],
      })
      .then(({ data }) => {
        if (!mounted) return;
        setPreviewHtml(String(data || ""));
      })
      .catch((err) => {
        if (!mounted) return;
        setError(err.response?.data?.detail || err.message || "Failed to load invoice preview");
      })
      .finally(() => {
        if (!mounted) return;
        setLoading(false);
      });

    // Fetch sale metadata for sharing
    api.get(`/pos/sales/${id}`)
      .then(res => {
        if (mounted) setSaleData(res.data);
      })
      .catch(() => {
        // Fallback to basic invoice
        if (mounted) setSaleData(null);
      });

    return () => {
      mounted = false;
    };
  }, [id, invoiceTemplate, previewRevision]);

  const [publicLink, setPublicLink] = useState("");
  const [linkBusy, setLinkBusy] = useState(false);

  useEffect(() => setPublicLink(""), [id]);

  const updatePublicLink = async (revoke) => {
    setLinkBusy(true);
    try {
      const endpoint = `/invoices/${encodeURIComponent(id)}/public-link`;
      if (revoke) {
        await api.delete(endpoint);
        setPublicLink("");
        setSaleData(previous => ({ ...previous, public_link_status: "revoked", public_link_expires_at: null }));
        toast("The link no longer works", "success");
      } else {
        const { data } = await api.post(endpoint);
        const url = new URL(data.path, API_BASE_URL || window.location.origin).href;
        setPublicLink(url);
        setSaleData(previous => ({ ...previous, public_link_status: "active", public_link_expires_at: data.expires_at }));
        toast("Link ready. It works for 7 days.", "success");
      }
    } catch (error) {
      toast(error.response?.data?.detail || "Could not update the public invoice link.", "error");
    } finally {
      setLinkBusy(false);
    }
  };

  const recordPayment = async (event) => {
    event.preventDefault();
    const amount = Number(paymentAmount);
    if (paymentLock.current || !can("pos.checkout") || !saleData) return;
    const extra = can("pos.split_payment") ? Number(secondAmount) : 0;
    if (!Number.isFinite(amount + extra) || amount <= 0 || extra < 0 || Math.round((amount + extra) * 100) > Math.round(Number(saleData.balance_due) * 100)) {
      toast("Enter valid payment amounts within the remaining balance.", "warning");
      return;
    }
    const lines = [{ amount, payment_method: paymentMethod }];
    if (extra > 0) lines.push({ amount: extra, payment_method: secondMethod });
    paymentLock.current = true;
    setSubmittingPayment(true);
    try {
      const signature = JSON.stringify([saleData.id, lines]);
      if (pendingPayment.current?.signature !== signature) {
        pendingPayment.current = { signature, key: crypto.randomUUID() };
      }
      await api.post(extra > 0 ? "/payments/split" : "/payments", {
        invoice_id: saleData.id,
        ...(extra > 0 ? { payments: lines } : lines[0]),
        request_key: pendingPayment.current.key,
      });
      pendingPayment.current = null;
      setPaymentAmount("");
      setSecondAmount("");
      setPreviewRevision((revision) => revision + 1);
      toast("Payment recorded", "success");
    } catch (error) {
      toast(error.response?.data?.detail || "Could not confirm the payment. Check the invoice before retrying.", "error");
      setPreviewRevision((revision) => revision + 1);
    } finally {
      paymentLock.current = false;
      setSubmittingPayment(false);
    }
  };

  const handlePrint = useCallback(() => {
    if (!iframeRef.current?.contentWindow) return;
    iframeRef.current.contentWindow.focus();
    iframeRef.current.contentWindow.print();
  }, []);

  useEffect(() => {
    if (!autoPrint || !iframeLoaded) return;
    handlePrint();
  }, [autoPrint, iframeLoaded, handlePrint]);

  const owed = Number(saleData?.balance_due) || 0;
  const isOpen = Boolean(saleData) && !saleData.is_voided && !saleData.is_return;
  const canLink = can("pos.reprint") && isOpen;
  const isLate = isOpen && owed > 0 && Date.parse(saleData.due_date) < Date.now();
  const linkActive = saleData?.public_link_status === "active";

  if (loading) return <div className="p-4">Loading invoice…</div>;
  if (error) return (
    <div className="p-4">
      <div className="text-rose-300">{error}</div>
      <div className="mt-3 flex gap-2">
        <Button variant="secondary" onClick={() => navigate(-1)}><ArrowLeft size={14} /> Back</Button>
        <Button variant="secondary" onClick={() => window.location.reload()}><Printer size={14} /> Retry</Button>
      </div>
    </div>
  );

  return (
    <div className="p-4">
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between mb-4">
        <div>
          <h1 className="flex flex-wrap items-center gap-3 text-xl font-semibold">
            {saleData?.invoice_no || "Invoice"}
            {saleData && (saleData.is_voided ? <Badge tone="slate">Voided</Badge>
              : saleData.is_return ? <Badge tone="red">Refund</Badge>
              : owed > 0 ? <Badge tone={isLate ? "red" : "amber"}>{isLate ? "Overdue" : "Money owed"}</Badge>
              : <Badge tone="green">Paid</Badge>)}
          </h1>
          {isOpen && owed > 0 && (
            <p className="mt-1 text-sm text-token-text-secondary">
              {formatLkr(owed, { decimals: Math.round(owed * 100) % 100 ? 2 : 0 })} owed, to be paid by {formatDate(saleData.due_date)}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" onClick={() => navigate(-1)}><ArrowLeft size={14} /> Back</Button>
          <Button variant="secondary" aria-haspopup="menu" aria-expanded={Boolean(sendAnchor)} onClick={(event) => setSendAnchor(event.currentTarget)}>
            <Send size={14} aria-hidden="true" /> Send <ChevronDown size={14} aria-hidden="true" />
          </Button>
          <ActionDropdown anchorEl={sendAnchor} open={Boolean(sendAnchor)} onClose={() => setSendAnchor(null)}>
            <MenuItem onClick={() => openSend("message")}>WhatsApp message</MenuItem>
            {saleData?.customer_id && can("pos.view") && <MenuItem onClick={() => openSend("private")}>Private receipt on WhatsApp</MenuItem>}
            {canLink && <MenuItem onClick={() => openSend("link")}>Link that works for 7 days</MenuItem>}
          </ActionDropdown>
          <Button onClick={handlePrint}><Printer size={14} /> Print</Button>
        </div>
      </div>

      {saleData && (
        <nav aria-label="Related invoice records" className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
          {saleData.customer_id && <Link to={`/customers/${saleData.customer_id}`} className="text-indigo-700 dark:text-indigo-300 hover:underline">{saleData.customer_name || "Customer"}</Link>}
          {saleData.repair_ticket_id && <Link to={`/repairs?id=${saleData.repair_ticket_id}`} className="text-indigo-700 dark:text-indigo-300 hover:underline">{saleData.repair_ticket_no || "Repair ticket"}</Link>}
          {saleData.warranty_records?.filter((record) => record.record_id).map((record) => (
            <Link key={record.record_id} to={`/warranty?id=${record.record_id}`} className="text-indigo-700 dark:text-indigo-300 hover:underline">
              {record.warranty_id || "Warranty"}
            </Link>
          ))}
          {!saleData.is_return && !saleData.is_voided && saleData.lines?.some((line) => line.returnable_qty > 0) && (
            <Link to="/pos" state={{ returnInvoice: saleData.invoice_no || String(saleData.id) }} className="text-indigo-700 dark:text-indigo-300 hover:underline">Return or exchange</Link>
          )}
        </nav>
      )}

      {can("pos.checkout") && !saleData?.is_voided && !saleData?.is_return && Number(saleData?.balance_due) > 0 && (
        <form onSubmit={recordPayment} className="mb-4 flex flex-wrap items-end gap-3 rounded-xl border border-slate-300 p-3 dark:border-slate-700">
          <label className="space-y-1 text-sm">
            <span className="block">Payment amount (LKR) · Balance {Number(saleData.balance_due).toFixed(2)}</span>
            <Input type="number" required min="0.01" max={saleData.balance_due} step="0.01" value={paymentAmount} onChange={(event) => setPaymentAmount(event.target.value)} />
          </label>
          <label className="space-y-1 text-sm">
            <span className="block">Payment method</span>
            <Select value={paymentMethod} onChange={(event) => setPaymentMethod(event.target.value)}>
              <option value="cash">Cash</option>
              <option value="card">Card</option>
              <option value="bank_transfer">Bank Transfer</option>
            </Select>
          </label>
          {can("pos.split_payment") && (
            <>
              <label className="space-y-1 text-sm">
                <span className="block">Second amount (optional)</span>
                <Input type="number" min="0.01" max={saleData.balance_due} step="0.01" value={secondAmount} onChange={(event) => setSecondAmount(event.target.value)} />
              </label>
              <label className="space-y-1 text-sm">
                <span className="block">Second payment method</span>
                <Select value={secondMethod} onChange={(event) => setSecondMethod(event.target.value)}>
                  <option value="cash">Cash</option>
                  <option value="card">Card</option>
                  <option value="bank_transfer">Bank Transfer</option>
                </Select>
              </label>
            </>
          )}
          <Button type="submit" disabled={submittingPayment}>{submittingPayment ? "Recording…" : "Record Payment"}</Button>
        </form>
      )}

      <div className="rounded-2xl border border-slate-200 dark:border-white/10 overflow-hidden bg-white" style={{ minHeight: "640px" }}>
        <iframe
          ref={iframeRef}
          title="Invoice Preview"
          srcDoc={previewHtml}
          className="w-full h-[800px] border-0 bg-white"
          sandbox="allow-same-origin allow-scripts allow-popups allow-forms"
          onLoad={() => setIframeLoaded(true)}
        />
      </div>

      {sendDialog === "private" && (
        <AppModal open onClose={() => setSendDialog("")} title="Private receipt on WhatsApp" panelClassName="max-w-xl">
          <div className="p-5">
            <p className="text-sm text-token-text-secondary">The customer gets a WhatsApp message with a private link to this receipt.</p>
            <ReceiptDelivery saleId={id} />
          </div>
        </AppModal>
      )}

      {sendDialog === "link" && canLink && (
        <AppModal open onClose={() => setSendDialog("")} title="Link to this invoice" panelClassName="max-w-lg">
          <div className="space-y-4 p-5">
            <p className="text-sm text-token-text-secondary">Anyone with the link can open this invoice until it ends.</p>
            <p className="text-sm" role="status">
              {linkActive ? `A link is working until ${formatDateTime(saleData.public_link_expires_at)}.`
                : { revoked: "The last link was stopped.", expired: "The last link has ended." }[saleData.public_link_status] || "No link has been made yet."}
              {linkActive && !publicLink && " It was shown when it was made. Make a new one to copy it again."}
            </p>
            {publicLink && (
              <div className="flex gap-2">
                <Input aria-label="Invoice link" value={publicLink} readOnly onFocus={(event) => event.target.select()} />
                <Button variant="secondary" onClick={() => navigator.clipboard.writeText(publicLink).then(() => toast("Link copied", "success"), () => toast("Select the link and copy it", "warning"))}>
                  <Copy size={14} aria-hidden="true" /> Copy
                </Button>
              </div>
            )}
            <div className="flex flex-wrap justify-end gap-2">
              {linkActive && <Button variant="secondary" disabled={linkBusy} onClick={() => updatePublicLink(true)}>Stop the link</Button>}
              <Button disabled={linkBusy} onClick={() => updatePublicLink(false)}>{linkActive ? "Make a new link" : "Make link"}</Button>
            </div>
          </div>
        </AppModal>
      )}

      <ReceiptShareModal
        isOpen={showShareModal}
        onClose={() => setShowShareModal(false)}
        invoice={saleData || { id, invoice_number: id }}
      />
    </div>
  );
}
