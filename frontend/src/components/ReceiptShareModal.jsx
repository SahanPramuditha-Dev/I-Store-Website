import React, { useEffect, useRef, useState } from "react";
import { MessageSquare, Copy, Check, Send, Loader2, XCircle } from "lucide-react";
import { Button } from "./UI";
import { useFeedback } from "./FeedbackProvider";
import api from "../lib/api";
import { useStoreProfile } from "../hooks/useStoreProfile";

export function ReceiptShareModal({ invoice, isOpen, onClose }) {
  const { toast } = useFeedback();
  const { identity: shop } = useStoreProfile();
  const [copied, setCopied]               = useState(false);
  const [sending, setSending]             = useState(false);
  const [phoneNumber, setPhoneNumber]     = useState(invoice?.customer_phone || "");
  const [sendResult, setSendResult]       = useState(null); // null | 'ok' | 'failed' | 'error'
  const [sendDetail, setSendDetail]       = useState("");

  const [portalLink, setPortalLink] = useState(null);
  const deliveryRequest = useRef(null);
  const invoiceId = invoice?.id;
  const invoiceReference = invoice?.invoice_number || invoice?.invoice_no;
  useEffect(() => {
    setPortalLink(null);
    if (!isOpen || !(invoiceId || invoiceReference)) return;
    const controller = new AbortController();
    const url = invoiceId
      ? `/invoices/${encodeURIComponent(invoiceId)}`
      : `/invoices/number/${encodeURIComponent(invoiceReference)}`;
    api.get(url, { signal: controller.signal })
      .then(({ data }) => {
        if (!controller.signal.aborted) setPortalLink(data?.customer_portal_url || null);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [isOpen, invoiceId, invoiceReference]);

  if (!isOpen || !invoice) return null;

  const invoiceNo   = invoice.invoice_number || invoice.invoice_no || `INV-${invoice.id || '0001'}`;
  const custName    = invoice.customer_name || invoice.customer || "there";
  const totalAmt    = Number(invoice.total_amount || invoice.grand_total || invoice.total || 0);
  const paidAmt     = Number(invoice.amount_paid ?? totalAmt);
  const balAmt      = Number(invoice.balance_due || 0);
  const amount      = (value) => `LKR ${value.toLocaleString("en-LK", { minimumFractionDigits: 2 })}`;

  // Shop details come from Settings. A detail that is not filled in leaves its line out.
  const textMessage = [
    /^walk-?in/i.test(custName) ? "Hello," : `Hello ${custName},`,
    `Thank you for shopping${shop.shopName ? ` at *${shop.shopName}*` : " with us"}.`,
    "",
    `Invoice: *${invoiceNo}*`,
    `Date: ${new Date(invoice.created_at || Date.now()).toLocaleString()}`,
    `Total: *${amount(totalAmt)}*`,
    `Paid: ${amount(paidAmt)}${invoice.payment_method ? ` (${String(invoice.payment_method).replaceAll("_", " ")})` : ""}`,
    balAmt > 0 ? `Balance to pay: *${amount(balAmt)}*` : null,
    portalLink ? `\nSee your invoice: ${portalLink}` : null,
    shop.phone ? `\nQuestions? Call ${shop.phone}` : null,
  ].filter((line) => line !== null).join("\n");

  // Normalize phone: 0771234567 → 94771234567
  const normalizePhone = (raw) => {
    const digits = raw.replace(/[^\d]/g, "");
    if (digits.startsWith("94") && digits.length === 11) return digits;
    if (digits.startsWith("0") && digits.length === 10)  return "94" + digits.slice(1);
    if (digits.length === 9 && digits.startsWith("7"))    return "94" + digits;
    return digits;
  };

  const handleCopy = () => {
    navigator.clipboard.writeText(textMessage);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleSendWhatsApp = async () => {
    const cleanPhone = normalizePhone(phoneNumber);
    if (!cleanPhone || cleanPhone.length < 10) {
      setSendResult("error");
      setSendDetail("Please enter a valid phone number.");
      return;
    }

    setSending(true);
    setSendResult(null);
    setSendDetail("");

    try {
      const signature = JSON.stringify([invoiceId, cleanPhone]);
      if (deliveryRequest.current?.signature !== signature) {
        deliveryRequest.current = { signature, key: crypto.randomUUID() };
      }
      const res = await api.post(`/api/whatsapp/invoices/${encodeURIComponent(invoiceId)}/send`, {
        phone: cleanPhone,
        request_key: deliveryRequest.current.key,
      });

      if (res.data?.ok) {
        setSendResult("ok");
        setSendDetail(`Receipt submitted for ${cleanPhone}.`);
        toast({
          title: "WhatsApp Receipt Submitted",
          description: `Official receipt for #${invoiceNo} (LKR ${totalAmt.toLocaleString()}) submitted for delivery.`,
          details: `Recipient: +${cleanPhone} • Message ID: ${res.data?.message_id || "sent"}`,
          tone: "success",
          iconType: "whatsapp",
          timeoutMs: 4500
        });
        setTimeout(onClose, 1800);
      } else {
        setSendResult("failed");
        setSendDetail(res.data?.status === "QUEUED" ? "This request is pending. Check delivery history." : res.data?.detail || res.data?.error || "Send failed.");
      }
    } catch (err) {
      const detail = err.response?.data?.detail || err.message || "Unknown error";
      setSendResult("failed");
      if (detail.toLowerCase().includes("not registered")) {
        setSendDetail("This number is not registered on WhatsApp.");
      } else if (detail.toLowerCase().includes("offline") || detail.toLowerCase().includes("reachable")) {
        setSendDetail("WhatsApp service is offline. Please start it and try again.");
      } else if (detail.toLowerCase().includes("ack_error") || detail.toLowerCase().includes("rejected")) {
        setSendDetail("WhatsApp rejected the message. The account may be rate-limited — wait a few minutes.");
      } else {
        setSendDetail(detail);
      }
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/60 dark:bg-black/75 backdrop-blur-sm flex items-center justify-center z-50 p-4">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-md p-6 text-slate-900 dark:text-slate-100 shadow-2xl">
        <div className="flex items-center justify-between pb-4 border-b border-slate-200 dark:border-slate-800 mb-4">
          <div className="flex items-center gap-2 text-emerald-600 dark:text-emerald-400 font-semibold text-lg">
            <MessageSquare className="w-5 h-5" />
            Send Receipt via WhatsApp
          </div>
          <button onClick={onClose} className="text-slate-500 dark:text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 text-xl font-bold">×</button>
        </div>

        <div className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-400 mb-1">
              Customer Phone Number
            </label>
            <input
              type="text"
              value={phoneNumber}
              onChange={(e) => { setPhoneNumber(e.target.value); setSendResult(null); }}
              placeholder="e.g. 0771234567 or 94771234567"
              className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-lg px-3 py-2 text-slate-900 dark:text-slate-100 text-sm focus:border-emerald-500 focus:outline-none"
            />
            <p className="text-[11px] text-slate-500 mt-1">Local and international formats both accepted.</p>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-400 mb-1">Receipt Message Preview</label>
            <textarea
              readOnly
              rows={5}
              value={textMessage}
              className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-lg px-3 py-2 text-slate-800 dark:text-slate-300 text-xs font-mono focus:outline-none"
            />
          </div>

          {/* Send result feedback */}
          {sendResult && (
            <div className={`flex items-start gap-2 text-xs font-semibold px-3 py-2 rounded-lg ${
              sendResult === "ok"
                ? "bg-emerald-500/10 border border-emerald-500/20 text-emerald-700 dark:text-emerald-300"
                : "bg-rose-500/10 border border-rose-500/20 text-rose-700 dark:text-rose-300"
            }`}>
              {sendResult === "ok"
                ? <Check className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                : <XCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />}
              <span>{sendDetail}</span>
            </div>
          )}

          <div className="flex gap-2 pt-2">
            <Button
              variant="outline"
              onClick={handleCopy}
              className="flex-1 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center gap-2"
            >
              {copied ? <Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400" /> : <Copy className="w-4 h-4" />}
              {copied ? "Copied" : "Copy Text"}
            </Button>
            <button
              onClick={handleSendWhatsApp}
              disabled={sending}
              className="flex-1 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-medium rounded-lg px-4 py-2 text-sm flex items-center justify-center gap-2 transition cursor-pointer"
            >
              {sending
                ? <><Loader2 className="w-4 h-4 animate-spin" /> Sending...</>
                : <><Send className="w-4 h-4" /> Send via WhatsApp</>}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
