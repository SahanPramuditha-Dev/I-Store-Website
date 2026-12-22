"""
whatsapp_helper.py
==================
E Store ERP — Enterprise WhatsApp Notification Engine & Provider Layer.

Features:
  - Provider Abstraction Layer (BaseWhatsAppProvider, LocalWebWhatsAppProvider)
  - Pipeline Tracer (Visual step-by-step audit tracing)
  - Multi-Category Template & Variable Substitution Engine (25+ ERP placeholders)
  - Database Queue & Exponential Backoff Retry Engine
  - Opt-in & Customer Consent Enforcement
"""

import os
import re
import json
import uuid
import logging
import httpx
from abc import ABC, abstractmethod
from datetime import datetime, timedelta
from typing import Optional, Dict, Any, List
from sqlalchemy.orm import Session
from sqlalchemy import or_

from app.database import SessionLocal
from app.models import WhatsAppTemplate, WhatsAppMessageLog, WhatsAppQueue, Customer, SecuritySetting, WhatsAppAutomationRule

logger = logging.getLogger("whatsapp_engine")

WHATSAPP_SERVICE_URL    = os.getenv("WHATSAPP_SERVICE_URL", "http://127.0.0.1:3001")
WHATSAPP_SERVICE_SECRET = os.getenv("WHATSAPP_SERVICE_SECRET", "").strip()


# ─── Template Catalog & Metadata ──────────────────────────────────────────────

DEFAULT_TEMPLATES = {
    # Sales
    "pos_receipt": (
        "*Digital receipt · #{{invoice_number}}*\n"
        "{{store_name}}\n"
        "\n"
        "Hi {{customer_name}}, thank you for your purchase.\n"
        "\n"
        "Date: {{invoice_date}}\n"
        "Payment method: {{payment_method}}\n"
        "\n"
        "Subtotal: LKR {{subtotal}}\n"
        "Discount: LKR {{discount_amount}}\n"
        "*Total: LKR {{invoice_total}}*\n"
        "Amount paid: LKR {{paid_amount}}\n"
        "Balance due: LKR {{balance_due}}\n"
        "\n"
        "*View or download your bill*\n"
        "{{smart_bill_url}}\n"
        "\n"
        "Keep your bill as proof of purchase and for any applicable warranty claims.\n"
        "\n"
        "Need help? Call {{store_phone}}."
    ),
    "invoice_created": (
        "*Invoice #{{invoice_number}}*\n"
        "\n"
        "Hi {{customer_name}}, your invoice from {{store_name}} is ready.\n"
        "\n"
        "Total: LKR {{invoice_total}}\n"
        "Amount paid: LKR {{paid_amount}}\n"
        "*Balance due: LKR {{balance_due}}*\n"
        "\n"
        "*View your invoice*\n"
        "{{smart_bill_url}}"
    ),
    "payment_receipt": (
        "*Payment received*\n"
        "\n"
        "Hi {{customer_name}}, we received LKR {{payment_amount}} via {{payment_method}} for invoice #{{invoice_number}}.\n"
        "*Remaining balance: LKR {{balance_due}}*\n"
        "\n"
        "*View your updated bill*\n"
        "{{smart_bill_url}}"
    ),
    "payment_reminder": (
        "*Payment reminder · Invoice #{{invoice_number}}*\n"
        "\n"
        "Hi {{customer_name}}, your invoice from {{store_name}} has an outstanding balance of *LKR {{balance_due}}*.\n"
        "\n"
        "*Review your invoice*\n"
        "{{smart_bill_url}}\n"
        "\n"
        "If you have already paid, thank you."
    ),
    "refund_processed": (
        "*Refund confirmation*\n"
        "\n"
        "Hi {{customer_name}}, {{store_name}} has processed your refund for invoice #{{invoice_number}}.\n"
        "\n"
        "*Refund amount: LKR {{refund_amount}}*\n"
        "Refund method: {{refund_method}}"
    ),

    # Repairs
    "repair_intake": (
        "*Repair check-in #{{job_number}}*\n"
        "\n"
        "Hi {{customer_name}}, {{store_name}} has received your device.\n"
        "\n"
        "Device: {{device_model}}\n"
        "Reported issue: {{reported_issue}}\n"
        "Advance paid: LKR {{advance_paid}}\n"
        "Status: {{repair_status}}\n"
        "\n"
        "*Track your repair*\n"
        "{{repair_tracking_url}}\n"
        "\n"
        "Need help? Call {{store_phone}}."
    ),
    "repair_estimate": (
        "*Repair estimate #{{job_number}}*\n"
        "\n"
        "Hi {{customer_name}}, {{store_name}} has prepared an estimate for your {{device_model}}.\n"
        "\n"
        "Findings: {{technician_notes}}\n"
        "*Estimated total: LKR {{estimate_amount}}*\n"
        "Advance paid: LKR {{advance_paid}}\n"
        "Estimated balance: LKR {{balance_due}}\n"
        "\n"
        "*Review the estimate*\n"
        "{{repair_tracking_url}}\n"
        "\n"
        "Contact {{store_name}} to confirm whether you would like to proceed."
    ),
    "repair_status": (
        "*Repair update #{{job_number}}*\n"
        "\n"
        "Hi {{customer_name}}, here is the latest update from {{store_name}}.\n"
        "\n"
        "Device: {{device_model}}\n"
        "Reported issue: {{reported_issue}}\n"
        "*Status: {{repair_status}}*\n"
        "Note: {{status_note}}\n"
        "\n"
        "Estimated cost: LKR {{estimated_cost}}\n"
        "Advance paid: LKR {{advance_paid}}\n"
        "Balance due: LKR {{balance_due}}\n"
        "\n"
        "*Track your repair*\n"
        "{{repair_tracking_url}}\n"
        "\n"
        "Need help? Call {{store_phone}}."
    ),
    "repair_completed": (
        "*Ready for pickup · Repair #{{job_number}}*\n"
        "\n"
        "Hi {{customer_name}}, your {{device_model}} is ready to collect from {{store_name}}.\n"
        "\n"
        "*Pickup location:* {{store_address}}\n"
        "*Balance due at pickup: LKR {{balance_due}}*\n"
        "Total: LKR {{estimated_cost}}\n"
        "Advance paid: LKR {{advance_paid}}\n"
        "\n"
        "Reported issue: {{reported_issue}}\n"
        "Technician note: {{status_note}}\n"
        "\n"
        "Please bring this message or your repair ticket. For collection hours or questions, call {{store_phone}}."
    ),
    "repair_collected": (
        "*Repair handover #{{job_number}}*\n"
        "\n"
        "Hi {{customer_name}}, thank you for collecting your {{device_model}} from {{store_name}}.\n"
        "\n"
        "Service warranty: {{warranty_period}}\n"
        "\n"
        "*View your repair record*\n"
        "{{repair_tracking_url}}\n"
        "\n"
        "Need help? Call {{store_phone}}."
    ),

    # Warranty
    "warranty_registered": (
        "*Warranty registered*\n"
        "\n"
        "Hi {{customer_name}}, {{store_name}} has registered your warranty.\n"
        "\n"
        "Product: {{product_name}}\n"
        "Serial number: {{serial_number}}\n"
        "*Coverage ends: {{expiry_date}}*\n"
        "\n"
        "Keep this message for your records."
    ),
    "warranty_expiring": (
        "*Warranty expiry reminder*\n"
        "\n"
        "Hi {{customer_name}}, your warranty ends on *{{expiry_date}}*.\n"
        "\n"
        "Product: {{product_name}}\n"
        "Serial number: {{serial_number}}\n"
        "\n"
        "For service or coverage questions, call {{store_name}} at {{store_phone}}."
    ),
    "warranty_claim_approved": (
        "*Warranty claim approved · #{{claim_number}}*\n"
        "\n"
        "Hi {{customer_name}}, {{store_name}} has approved your claim.\n"
        "\n"
        "Product: {{product_name}}\n"
        "Serial number: {{serial_number}}\n"
        "Resolution: {{resolution_type}}\n"
        "Note: {{decision_note}}\n"
        "\n"
        "*View claim details*\n"
        "{{claim_tracking_url}}\n"
        "\n"
        "Need help? Call {{store_phone}}."
    ),
    "warranty_claim_replaced": (
        "*Warranty replacement issued · #{{claim_number}}*\n"
        "\n"
        "Hi {{customer_name}}, {{store_name}} has issued a replacement for your warranty claim.\n"
        "\n"
        "Original product: {{product_name}}\n"
        "Original serial: {{serial_number}}\n"
        "Replacement: {{replacement_product_name}}\n"
        "Replacement serial: {{replacement_serial_number}}\n"
        "New warranty reference: {{new_warranty_code}}\n"
        "\n"
        "Store: {{store_address}}\n"
        "Need help? Call {{store_phone}}."
    ),
    "warranty_claim_rejected": (
        "*Warranty claim decision · #{{claim_number}}*\n"
        "\n"
        "Hi {{customer_name}}, {{store_name}} reviewed your claim for {{product_name}} (serial {{serial_number}}). The claim was declined.\n"
        "\n"
        "Reason: {{rejection_reason}}\n"
        "Inspection notes: {{inspection_notes}}\n"
        "\n"
        "For questions or repair options, call {{store_phone}}."
    ),
    "warranty_claim_resolved": (
        "*Warranty claim closed · #{{claim_number}}*\n"
        "\n"
        "Hi {{customer_name}}, {{store_name}} has closed your claim for {{product_name}}.\n"
        "\n"
        "Resolution: {{resolution_type}}\n"
        "Closing note: {{closing_note}}\n"
        "\n"
        "For questions, call {{store_phone}} and quote your claim number."
    ),

    # Customer & Alerts
    "customer_welcome": (
        "*Welcome to {{store_name}}*\n"
        "\n"
        "Hi {{customer_name}}, thanks for registering with us.\n"
        "\n"
        "*Visit our website*\n"
        "{{store_website}}\n"
        "\n"
        "Need help? Call {{store_phone}}."
    ),
    "security_alert": (
        "*Manager override · Transaction #{{transaction_id}}*\n"
        "\n"
        "Date: {{current_date}}\n"
        "Time: {{current_time}}\n"
        "Staff member: {{staff_name}}\n"
        "Reason: {{override_reason}}"
    ),

    # 2-Way Self-Service Chatbot
    "bot_greeting": (
        "*{{store_name}} support*\n"
        "\n"
        "Hi {{customer_name}}, reply with a number to get started.\n"
        "\n"
        "*1* Latest bill\n"
        "*2* Repair status\n"
        "*3* Warranty details\n"
        "*4* Store location and contact details"
    ),
    "bot_bill_lookup": (
        "*Latest bill · #{{invoice_number}}*\n"
        "{{store_name}}\n"
        "\n"
        "Hi {{customer_name}}, here are your bill details.\n"
        "\n"
        "Date: {{invoice_date}}\n"
        "Payment method: {{payment_method}}\n"
        "*Total: LKR {{invoice_total}}*\n"
        "Amount paid: LKR {{paid_amount}}\n"
        "Balance due: LKR {{balance_due}}\n"
        "\n"
        "*View your bill*\n"
        "{{smart_bill_url}}"
    ),
    "bot_repair_status": (
        "*Repair status · #{{job_number}}*\n"
        "{{store_name}}\n"
        "\n"
        "Hi {{customer_name}}, here is your repair update.\n"
        "\n"
        "Device: {{device_model}}\n"
        "*Status: {{repair_status}}*\n"
        "Technician note: {{status_note}}\n"
        "Advance paid: LKR {{advance_paid}}\n"
        "Balance due: LKR {{balance_due}}\n"
        "\n"
        "*Track your repair*\n"
        "{{repair_tracking_url}}"
    ),
    "bot_warranty_check": (
        "*Warranty details*\n"
        "{{store_name}}\n"
        "\n"
        "Hi {{customer_name}}, here are your warranty details.\n"
        "\n"
        "Product: {{product_name}}\n"
        "Serial number: {{serial_number}}\n"
        "*Coverage ends: {{expiry_date}}*\n"
        "\n"
        "Keep this reference for any warranty enquiries."
    ),
    "bot_store_info": (
        "*Store location and contact details*\n"
        "\n"
        "Address: {{store_address}}\n"
        "Phone: {{store_phone}}\n"
        "Opening hours: {{store_hours}}\n"
        "\n"
        "*Visit our website*\n"
        "{{store_website}}\n"
        "\n"
        "Please call to confirm opening hours before visiting."
    ),
}

TEMPLATE_METADATA = {
    "pos_receipt": {
        "name": "POS Sales Receipt",
        "category": "sales",
        "variables": ["customer_name", "store_name", "invoice_number", "invoice_date", "invoice_total", "subtotal", "discount_amount", "paid_amount", "balance_due", "payment_method", "smart_bill_url", "store_phone"],
        "description": "Triggered when a point-of-sale checkout is completed."
    },
    "invoice_created": {
        "name": "Invoice Created & Smart Bill",
        "category": "sales",
        "variables": ["customer_name", "store_name", "invoice_number", "invoice_date", "invoice_total", "paid_amount", "balance_due", "smart_bill_url", "store_phone"],
        "description": "Triggered when any commercial invoice is created."
    },
    "payment_receipt": {
        "name": "Payment Receipt Confirmation",
        "category": "payments",
        "variables": ["customer_name", "store_name", "invoice_number", "payment_amount", "payment_method", "balance_due", "smart_bill_url", "store_phone"],
        "description": "Triggered when invoice payment is recorded."
    },
    "payment_reminder": {
        "name": "Outstanding Payment Reminder",
        "category": "payments",
        "variables": ["customer_name", "store_name", "invoice_number", "balance_due", "smart_bill_url", "store_phone"],
        "description": "Sent for overdue or credit sales."
    },
    "refund_processed": {
        "name": "Refund Confirmation",
        "category": "sales",
        "variables": ["customer_name", "store_name", "invoice_number", "refund_amount", "refund_method", "store_phone"],
        "description": "Triggered upon product return or refund."
    },
    "repair_intake": {
        "name": "Repair Intake Registration",
        "category": "repairs",
        "variables": ["customer_name", "store_name", "job_number", "device_model", "reported_issue", "advance_paid", "repair_status", "repair_tracking_url", "store_phone"],
        "description": "Sent immediately upon receiving a device."
    },
    "repair_estimate": {
        "name": "Repair Cost Estimate",
        "category": "repairs",
        "variables": ["customer_name", "store_name", "job_number", "device_model", "estimate_amount", "advance_paid", "balance_due", "technician_notes", "repair_tracking_url", "store_phone"],
        "description": "Sent when technician completes diagnostic."
    },
    "repair_status": {
        "name": "Repair Status Change",
        "category": "repairs",
        "variables": ["customer_name", "store_name", "job_number", "device_model", "reported_issue", "repair_status", "status_note", "estimated_cost", "advance_paid", "balance_due", "repair_tracking_url", "store_phone"],
        "description": "Triggered on any repair ticket status change."
    },
    "repair_completed": {
        "name": "Repair Ready for Pickup",
        "category": "repairs",
        "variables": ["customer_name", "store_name", "job_number", "device_model", "reported_issue", "status_note", "estimated_cost", "advance_paid", "balance_due", "store_address", "store_phone"],
        "description": "Triggered when repair status changes to Ready for Pickup."
    },
    "repair_collected": {
        "name": "Repair Collected / Handover",
        "category": "repairs",
        "variables": ["customer_name", "store_name", "job_number", "device_model", "warranty_period", "repair_tracking_url", "store_phone"],
        "description": "Triggered when customer collects their repaired device."
    },
    "warranty_registered": {
        "name": "Warranty Registration",
        "category": "warranty",
        "variables": ["customer_name", "store_name", "product_name", "serial_number", "expiry_date", "store_phone"],
        "description": "Sent when a serialized product warranty is registered."
    },
    "warranty_expiring": {
        "name": "Warranty Expiry Reminder",
        "category": "warranty",
        "variables": ["customer_name", "store_name", "product_name", "serial_number", "expiry_date", "store_phone"],
        "description": "Automated reminder sent 30 days before expiration."
    },
    "warranty_claim_approved": {
        "name": "Warranty Claim Approval",
        "category": "warranty",
        "variables": ["customer_name", "store_name", "claim_number", "product_name", "serial_number", "resolution_type", "decision_note", "claim_tracking_url", "store_phone"],
        "description": "Sent immediately when a manager approves a warranty claim."
    },
    "warranty_claim_replaced": {
        "name": "Warranty Replacement Confirmation",
        "category": "warranty",
        "variables": ["customer_name", "store_name", "claim_number", "product_name", "serial_number", "replacement_product_name", "replacement_serial_number", "new_warranty_code", "store_address", "store_phone"],
        "description": "Sent when a replacement product unit is issued to the customer."
    },
    "warranty_claim_rejected": {
        "name": "Warranty Claim Rejection Notice",
        "category": "warranty",
        "variables": ["customer_name", "store_name", "claim_number", "product_name", "serial_number", "rejection_reason", "inspection_notes", "store_phone"],
        "description": "Sent when a warranty claim is declined based on inspection findings."
    },
    "warranty_claim_resolved": {
        "name": "Warranty Claim Settlement & Closure",
        "category": "warranty",
        "variables": ["customer_name", "store_name", "claim_number", "product_name", "resolution_type", "closing_note", "store_phone"],
        "description": "Sent when a warranty claim lifecycle is completed and resolved."
    },
    "customer_welcome": {
        "name": "Customer Welcome",
        "category": "customer",
        "variables": ["customer_name", "store_name", "store_phone", "store_website"],
        "description": "Sent upon creating a new customer profile."
    },
    "security_alert": {
        "name": "Manager Security Override Alert",
        "category": "system",
        "variables": ["transaction_id", "current_date", "current_time", "staff_name", "override_reason"],
        "description": "Internal security alert sent to store manager."
    },
    "bot_greeting": {
        "name": "Bot Menu: Welcome & Options",
        "category": "chatbot",
        "variables": ["customer_name", "store_name", "store_phone"],
        "description": "Automated self-service menu sent when customers text Hi, Menu, Help, etc."
    },
    "bot_bill_lookup": {
        "name": "Bot Reply: Option 1 (Digital Bill)",
        "category": "chatbot",
        "variables": ["customer_name", "store_name", "invoice_number", "invoice_date", "invoice_total", "paid_amount", "balance_due", "payment_method", "smart_bill_url", "store_phone"],
        "description": "Automated response sent when customer requests Option 1 (Bill/Invoice)."
    },
    "bot_repair_status": {
        "name": "Bot Reply: Option 2 (Repair Tracker)",
        "category": "chatbot",
        "variables": ["customer_name", "store_name", "job_number", "device_model", "repair_status", "status_note", "advance_paid", "balance_due", "repair_tracking_url", "store_phone"],
        "description": "Automated response sent when customer requests Option 2 (Repair Status)."
    },
    "bot_warranty_check": {
        "name": "Bot Reply: Option 3 (Warranty Check)",
        "category": "chatbot",
        "variables": ["customer_name", "store_name", "product_name", "serial_number", "expiry_date", "store_phone"],
        "description": "Automated response sent when customer requests Option 3 (Device Warranty)."
    },
    "bot_store_info": {
        "name": "Bot Reply: Option 4 (Store & Hours)",
        "category": "chatbot",
        "variables": ["store_name", "store_address", "store_phone", "store_hours", "store_map", "store_website"],
        "description": "Automated response sent when customer requests Option 4 (Store Location/Hours)."
    }
}


# ─── Phone Normalization ──────────────────────────────────────────────────────

def normalize_sri_lankan_phone(phone: str, default_cc: str = "94") -> str:
    """
    Normalizes any Sri Lankan or international phone number:
      0764158980       → 94764158980
      +94764158980     → 94764158980
      94764158980      → 94764158980
      764158980        → 94764158980
      +193398820618326 → 193398820618326
    """
    if not phone:
        return ""
    digits = re.sub(r"[^\d]", "", str(phone))
    if not digits:
        return ""
    if digits.startswith("0") and len(digits) == 10:
        return default_cc + digits[1:]
    if len(digits) == 9 and digits.startswith("7"):
        return default_cc + digits
    if len(digits) >= 7 and len(digits) <= 18:
        return digits
    return ""


# ─── Pipeline Tracer Helper ───────────────────────────────────────────────────

class PipelineTracer:
    """Utility to maintain structured step-by-step diagnostic records for each message."""
    @staticmethod
    def create_trace(initial_step: str = "TRIGGER_RECEIVED", detail: str = "") -> List[Dict[str, Any]]:
        return [{
            "step": initial_step,
            "status": "OK",
            "time": datetime.utcnow().isoformat(),
            "detail": detail
        }]

    @staticmethod
    def append_step(trace_json: Optional[str], step: str, status: str = "OK", detail: str = "") -> str:
        trace = []
        if trace_json:
            try:
                trace = json.loads(trace_json)
                if not isinstance(trace, list):
                    trace = []
            except Exception:
                trace = []
        trace.append({
            "step": step,
            "status": status,
            "time": datetime.utcnow().isoformat(),
            "detail": detail
        })
        return json.dumps(trace)


# ─── Provider Abstraction Layer ───────────────────────────────────────────────

class BaseWhatsAppProvider(ABC):
    @abstractmethod
    async def send_text(self, phone: str, message: str) -> Dict[str, Any]:
        pass

    @abstractmethod
    async def send_media(self, phone: str, media_url: str, caption: str = "", filename: str = "receipt_qr.png") -> Dict[str, Any]:
        pass

    @abstractmethod
    async def check_number(self, phone: str) -> Dict[str, Any]:
        pass

    @abstractmethod
    async def get_service_status(self) -> Dict[str, Any]:
        pass


class LocalWebWhatsAppProvider(BaseWhatsAppProvider):
    """Communicates with the Node.js whatsapp-web.js microservice."""

    def __init__(self, service_url: str = WHATSAPP_SERVICE_URL, secret: Optional[str] = WHATSAPP_SERVICE_SECRET):
        self.service_url = service_url
        self.secret = secret

    def _get_headers(self) -> Dict[str, str]:
        headers = {"Content-Type": "application/json"}
        if self.secret:
            headers["X-Internal-Secret"] = self.secret
        return headers

    async def send_text(self, phone: str, message: str) -> Dict[str, Any]:
        url = f"{self.service_url}/api/send-message"
        payload = {"phone": phone, "message": message}
        try:
            async with httpx.AsyncClient(timeout=18.0) as client:
                res = await client.post(url, json=payload, headers=self._get_headers())
                return res.json()
        except httpx.ConnectError:
            return {"success": False, "status": "OFFLINE", "error": "WhatsApp microservice is offline or unreachable."}
        except httpx.TimeoutException:
            return {"success": False, "status": "TIMEOUT", "error": "WhatsApp microservice request timed out."}
        except Exception as e:
            return {"success": False, "status": "ERROR", "error": str(e)}

    async def send_media(
        self,
        phone: str,
        media_url: Optional[str] = None,
        caption: str = "",
        filename: str = "attachment.png",
        media_base64: Optional[str] = None,
        mimetype: Optional[str] = None
    ) -> Dict[str, Any]:
        url = f"{self.service_url}/api/send-media"
        payload = {
            "phone": phone,
            "mediaUrl": media_url,
            "mediaBase64": media_base64,
            "mimetype": mimetype,
            "caption": caption,
            "filename": filename
        }
        try:
            async with httpx.AsyncClient(timeout=25.0) as client:
                res = await client.post(url, json=payload, headers=self._get_headers())
                if res.status_code in [200, 201]:
                    data = res.json()
                    if data.get("success"):
                        return data
                # Fallback to plain text if media download / sending failed
                logger.warning(f"[WhatsApp] send-media returned non-success ({res.status_code}), falling back to text.")
                return await self.send_text(phone, caption)
        except Exception as e:
            logger.warning(f"[WhatsApp] send-media error ({e}), falling back to text delivery.")
            return await self.send_text(phone, caption)

    async def check_number(self, phone: str) -> Dict[str, Any]:
        url = f"{self.service_url}/api/check-number/{phone}"
        try:
            async with httpx.AsyncClient(timeout=10.0) as client:
                res = await client.get(url, headers=self._get_headers())
                return res.json()
        except Exception as e:
            return {"success": False, "error": str(e), "isRegistered": False}

    async def get_service_status(self) -> Dict[str, Any]:
        url = f"{self.service_url}/status"
        try:
            async with httpx.AsyncClient(timeout=5.0) as client:
                res = await client.get(url, headers=self._get_headers())
                data = res.json()
                if data.get("qrCodeAvailable"):
                    qr = await client.get(f"{self.service_url}/api/qr", headers=self._get_headers())
                    if qr.status_code == 200:
                        data["qrCodeUrl"] = qr.json().get("qrCodeUrl")
                return data
        except Exception as e:
            return {"success": False, "status": "OFFLINE", "error": str(e)}


# Singleton provider instance
whatsapp_provider = LocalWebWhatsAppProvider()


# ─── Template Substitution Engine ─────────────────────────────────────────────

def resolve_store_variables(db: Session) -> Dict[str, str]:
    """The shop's details from Settings > Store Profile, plus today's date and time."""
    from app.services.shop_details import shop_details

    now = datetime.now()
    return {
        **shop_details(db),
        "current_date": now.strftime("%Y-%m-%d"),
        "current_time": now.strftime("%I:%M %p"),
    }


def render_template(template_body: str, variables: Dict[str, Any]) -> str:
    """Substitutes placeholders like {{customer_name}} with real values."""
    from app.services.shop_details import fill_shop_text

    return fill_shop_text(template_body, variables)


def get_template_body(db: Session, event_type: str) -> str:
    tmpl = (
        db.query(WhatsAppTemplate)
        .filter(WhatsAppTemplate.event_type == event_type, WhatsAppTemplate.is_active == True)
        .first()
    )
    if tmpl and tmpl.template_body:
        return tmpl.template_body
    return DEFAULT_TEMPLATES.get(event_type, "")


def is_event_automation_enabled(db: Session, event_type: str) -> bool:
    """Checks if the given event type has automated WhatsApp notifications enabled in automation rules."""
    rule = db.query(WhatsAppAutomationRule).filter(WhatsAppAutomationRule.event_type == event_type).first()
    if rule is not None:
        return bool(rule.is_enabled)
    return True  # Enabled by default if no rule explicitly overrides


# ─── High-Level Event Dispatcher with Durable Queue ───────────────────────────

async def dispatch_whatsapp_event(
    event_type: str,
    phone: str,
    variables: Dict[str, Any],
    customer_id: Optional[int] = None,
    user_id: Optional[int] = None,
    invoice_no: Optional[str] = None,
    repair_no: Optional[str] = None,
    trigger_type: str = "automatic",
    is_marketing: bool = False,
    media_url: Optional[str] = None
) -> Dict[str, Any]:
    """
    High-level event dispatcher:
      1. Normalizes phone number
      2. Validates customer opt-in consent
      3. Validates event automation rule is enabled
      4. Renders template with store + event variables
      5. Creates WhatsAppMessageLog entry with pipeline trace
      6. Enqueues or immediately dispatches to WhatsApp Provider (Text or Media+Caption)
    """
    clean_phone = normalize_sri_lankan_phone(phone)
    if not clean_phone:
        logger.warning(f"[WhatsApp] Skipping dispatch for {event_type}: invalid phone '{phone}'")
        return {"success": False, "error": f"Invalid phone format: '{phone}'"}

    db: Session = SessionLocal()
    try:
        # Check if event automation is enabled
        if trigger_type == "automatic" and not is_event_automation_enabled(db, event_type):
            logger.info(f"[WhatsApp] Automation for event '{event_type}' is currently toggled OFF in rules. Skipping dispatch.")
            return {"success": False, "skipped": True, "reason": f"Automation rule for '{event_type}' is disabled."}

        # Check customer opt-in
        if customer_id:
            cust = db.query(Customer).filter(Customer.id == customer_id).first()
            if cust:
                if cust.whatsapp_opt_in is False:
                    logger.info(f"[WhatsApp] Customer #{customer_id} opted out of WhatsApp. Skipping.")
                    return {"success": False, "error": "Customer opted out of WhatsApp notifications."}
                if is_marketing and not cust.whatsapp_marketing_opt_in:
                    logger.info(f"[WhatsApp] Customer #{customer_id} opted out of marketing. Skipping.")
                    return {"success": False, "error": "Customer opted out of marketing communications."}

        # Resolve all variables
        store_vars = resolve_store_variables(db)
        all_vars = {**store_vars, **variables}

        template_body = get_template_body(db, event_type)
        if not template_body:
            return {"success": False, "error": f"No active template found for '{event_type}'."}

        message_text = render_template(template_body, all_vars)
        meta = TEMPLATE_METADATA.get(event_type, {})

        # Create Initial Log Entry with Pipeline Trace
        trace = PipelineTracer.create_trace("TRIGGER_RECEIVED", f"Event '{event_type}' triggered for {clean_phone}")
        trace_json = json.dumps(trace)
        trace_json = PipelineTracer.append_step(trace_json, "TEMPLATE_RENDERED", "OK", f"Template '{meta.get('name', event_type)}' resolved")

        log_entry = WhatsAppMessageLog(
            id=str(uuid.uuid4()),
            customer_id=customer_id,
            user_id=user_id,
            phone_number=clean_phone,
            event_type=event_type,
            category=meta.get("category", "sales"),
            template_name=meta.get("name", event_type),
            message_body=message_text,
            status="QUEUED",
            trigger_type=trigger_type,
            invoice_no=invoice_no,
            repair_no=repair_no,
            pipeline_trace=trace_json
        )
        db.add(log_entry)
        db.commit()

        # Dispatch through provider
        trace_json = PipelineTracer.append_step(log_entry.pipeline_trace, "DISPATCHING_TO_PROVIDER", "OK", f"Sending HTTP request ({'Media+Caption' if media_url else 'Text'}) to WhatsApp microservice")
        log_entry.pipeline_trace = trace_json
        db.commit()

        if media_url:
            res = await whatsapp_provider.send_media(clean_phone, media_url, caption=message_text, filename="official_receipt_qr.png")
        else:
            res = await whatsapp_provider.send_text(clean_phone, message_text)

        if res.get("success"):
            log_entry.status = res.get("status", "SENT")
            log_entry.message_id = res.get("messageId", f"sent-{int(datetime.utcnow().timestamp() * 1000)}")
            log_entry.ack_status = res.get("ack", "PENDING")
            log_entry.sent_at = datetime.utcnow()
            log_entry.pipeline_trace = PipelineTracer.append_step(
                log_entry.pipeline_trace,
                "PROVIDER_ACCEPTED",
                "OK",
                f"WhatsApp accepted message. ID: {log_entry.message_id} • ACK: {log_entry.ack_status}"
            )
            db.commit()
            return {"success": True, "message_id": log_entry.message_id, "status": log_entry.status, "log_id": log_entry.id}
        else:
            err = res.get("error", "Dispatch failed")
            status = res.get("status", "FAILED")
            log_entry.status = "FAILED"
            log_entry.error_detail = f"[{status}] {err}"
            log_entry.pipeline_trace = PipelineTracer.append_step(
                log_entry.pipeline_trace,
                "PROVIDER_REJECTED",
                "FAILED",
                f"Reason: {err} (status={status})"
            )
            db.commit()
            return {"success": False, "error": err, "status": status, "log_id": log_entry.id}

    except Exception as e:
        logger.exception(f"[WhatsApp] Unexpected error in dispatch_whatsapp_event: {e}")
        return {"success": False, "error": str(e)}
    finally:
        db.close()


def log_and_send_whatsapp(event_type: str, phone: str, variables: Dict[str, Any], customer_id: Optional[int] = None, **kwargs):
    """
    Synchronous bridge for background tasks (FastAPI BackgroundTasks or thread workers).
    Runs dispatch_whatsapp_event inside an event loop.
    """
    import asyncio
    try:
        try:
            loop = asyncio.get_event_loop()
            if loop.is_running():
                import threading
                def _run():
                    asyncio.run(dispatch_whatsapp_event(
                        event_type=event_type,
                        phone=phone,
                        variables=variables,
                        customer_id=customer_id,
                        **kwargs
                    ))
                threading.Thread(target=_run, daemon=True).start()
                return
        except Exception:
            pass
        asyncio.run(dispatch_whatsapp_event(
            event_type=event_type,
            phone=phone,
            variables=variables,
            customer_id=customer_id,
            **kwargs
        ))
    except Exception as err:
        logger.warning(f"[WhatsApp] log_and_send_whatsapp error: {err}")
