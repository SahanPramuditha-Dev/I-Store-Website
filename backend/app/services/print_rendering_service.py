"""Turns saved records into printed documents. The look itself is in print_layout.py."""

import base64
import io
import json

from html import escape

from sqlalchemy.orm import Session

from app.models import AppSetting
from app.services.print_layout import (
    DEFAULT_SHOP_NAME,
    barcode_svg,
    document_html,
    label,
    money,
    number,
    print_options,
    printed_datetime,
    text,
)

SOFTWARE_NAME = "E Store"


def _portal_qr_html(invoice):
    url = invoice.get("customer_portal_url")
    if not url or not str(url).startswith("https://") or "/r/" not in str(url):
        return ""
    import qrcode
    import qrcode.image.svg
    output = io.BytesIO()
    qrcode.make(url, image_factory=qrcode.image.svg.SvgPathImage, border=4).save(output)
    encoded = base64.b64encode(output.getvalue()).decode("ascii")
    return (f'<div class="codes"><div>'
            f'<img src="data:image/svg+xml;base64,{encoded}" alt="Scan for digital bill" width="110" height="110">'
            '<div>Scan for your digital bill.<br>We check your WhatsApp number first.</div></div></div>')


def _read_json_setting(db: Session, key: str) -> dict:
    row = db.query(AppSetting).filter(AppSetting.key == key).first()
    if not row or not row.value:
        return {}
    try:
        payload = json.loads(row.value)
    except Exception:
        return {}
    return payload if isinstance(payload, dict) else {}


def get_store_profile_print_data(db: Session) -> dict:
    state = _read_json_setting(db, "settings_state_v2")
    legacy_print = _read_json_setting(db, "print_profile")
    store_profile = (state or {}).get("store_profile", {}) or {}
    business = store_profile.get("business_identity", {}) or {}
    contact = store_profile.get("contact_information", {}) or {}
    address = store_profile.get("address", {}) or {}
    branding = store_profile.get("logo_branding", {}) or {}
    operations = store_profile.get("operational_details", {}) or {}
    receipt_design = (state or {}).get("invoice_receipt_design", {}) or {}
    footer = receipt_design.get("footer_configuration", {}) or {}

    repair_terms = ((state or {}).get("repair_settings") or {}).get("repair_notes_terms") or {}
    returns = ((state or {}).get("business_ops") or {}).get("return_refund_rules") or {}

    shop_name = str(business.get("shop_name") or legacy_print.get("store_name") or DEFAULT_SHOP_NAME).strip()
    return {
        "software_name": SOFTWARE_NAME,
        "shop_name": shop_name or DEFAULT_SHOP_NAME,
        "shop_logo": branding.get("shop_logo") or branding.get("receipt_logo") or legacy_print.get("logo_data") or "",
        "address": ", ".join(part for part in (address.get("address_line_1"), address.get("address_line_2"), address.get("city")) if part)
        or legacy_print.get("store_address") or "",
        "phone": contact.get("primary_phone") or legacy_print.get("store_phone") or "",
        "email": contact.get("email_address") or legacy_print.get("store_email") or "",
        "website": contact.get("website_url") or legacy_print.get("store_website") or "",
        "tax_number": business.get("tax_vat_number") or legacy_print.get("tax_number") or "",
        "registration_number": business.get("registration_number") or legacy_print.get("business_reg_no") or "",
        "receipt_message": operations.get("receipt_message") or footer.get("thank_you_text") or "Thank you for your purchase!",
        "invoice_footer": business.get("invoice_footer_text") or legacy_print.get("footer_note") or footer.get("thank_you_text") or "",
        "return_policy": footer.get("return_policy_text") or returns.get("default_return_policy_text") or legacy_print.get("return_policy") or "",
        "warranty_terms": business.get("warranty_terms") or operations.get("warranty_terms") or "",
        "invoice_receipt_design": receipt_design,
        "job_card_terms": repair_terms.get("default_job_card_terms") if repair_terms.get("show_terms_on_printed_job_card", True) else "",
    }


def _foot(store: dict, options: dict) -> str:
    return options["thank_you"] or store.get("invoice_footer") or store.get("receipt_message") or "Thank you for your purchase!"


def _return_policy(store: dict, options: dict) -> str:
    return (options["return_policy"] or store.get("return_policy") or "") if options["show_return_policy"] else ""


def _payment_state(invoice: dict, total: float, paid: float, balance: float) -> tuple[str, str]:
    if invoice.get("voided_at") or str(invoice.get("invoice_status") or "").lower() == "voided":
        return "Voided", "bad"
    if total < 0:
        return "Refund", "wait"
    if balance <= 0.005:
        return "Paid", "good"
    return ("Part paid", "wait") if paid > 0 else ("Not paid", "bad")


def render_invoice_html_from_store(invoice: dict, store: dict, *, thermal: bool = False) -> str:
    """The invoice on A4, or the sales receipt on a till roll."""
    options = print_options(store)
    total = number(invoice.get("grand_total") or invoice.get("total"))
    discount = number(invoice.get("discount_total") or invoice.get("discount_amount"))
    tax = number(invoice.get("tax_total") or invoice.get("tax_amount"))
    subtotal = number(invoice.get("subtotal")) or total + discount - tax
    advance = number(invoice.get("advance_applied_total"))
    paid = number(invoice.get("paid_total") or invoice.get("amount_paid"))
    recorded = invoice.get("balance_due")
    balance = number(recorded) if recorded is not None else total - paid - advance
    methods = list(dict.fromkeys(label(row.get("payment_method")) for row in invoice.get("payments") or [] if row.get("payment_method")))
    method = ", ".join(methods) or label(invoice.get("payment_method"))

    lines = []
    for row in invoice.get("lines") or invoice.get("items") or []:
        details = []
        if number(row.get("discount_amount")) > 0:
            details.append(f"Was LKR {money(row.get('original_unit_price'))} each, discount LKR {money(row.get('discount_amount'))}")
        if options["show_serials"]:
            serials = [row.get("serial_number") or row.get("imei"), row.get("imei2")]
            details += [f"IMEI or serial: {text(serial)}" for serial in serials if serial]
        if options["show_warranty_days"] and int(row.get("warranty_days") or 0) > 0:
            details.append(f"Warranty: {int(row['warranty_days'])} days")
        lines.append({
            "name": text(row.get("description") or row.get("item_name") or "Item"),
            "details": details,
            "cells": [f"{number(row.get('quantity')):g}", money(row.get("unit_price")), money(row.get("line_total"))],
        })

    sums = [("Subtotal", money(subtotal), "")]
    if discount:
        sums.append(("Discount", money(-discount), ""))
    if tax:
        sums.append(("Tax", money(tax), ""))
    sums.append(("Total", f"LKR {money(total)}", "total"))
    if advance:
        sums.append(("Advance used", money(advance), ""))
    sums.append(("Paid", money(paid), ""))
    if balance > 0.005:
        sums.append(("Balance to pay", money(balance), "owing"))

    served_by = invoice.get("created_by_name") or invoice.get("cashier") or invoice.get("salesperson")
    facts = [
        ("Customer", invoice.get("customer_name") or "Walk-in customer", (invoice.get("customer_phone") or "") if options["show_customer_phone"] else ""),
        ("Date", printed_datetime(invoice.get("created_at") or invoice.get("date"), invoice.get("time_zone")), ""),
        ("Payment", method, f"Served by {served_by}" if served_by and options["show_served_by"] else ""),
    ]
    if invoice.get("repair_ticket_no"):
        facts.append(("Repair job", invoice["repair_ticket_no"], invoice.get("device_model") or ""))
    return document_html(
        store,
        title="Refund note" if total < 0 else "Receipt" if thermal else options["invoice_title"],
        reference=invoice.get("invoice_number") or invoice.get("invoice_no") or invoice.get("id") or "",
        status=_payment_state(invoice, total, paid + advance, balance),
        facts=facts,
        columns=["Item", "Qty", "Price", "Amount"],
        lines=lines,
        empty_lines="No items on this invoice.",
        sums=sums,
        notes=[("Returns", _return_policy(store, options)), ("Warranty", store.get("warranty_terms") if options["show_warranty_terms"] else "")],
        qr_html=_portal_qr_html(invoice) if options["show_qr"] else "",
        foot=_foot(store, options),
        roll=thermal,
    )


def render_warranty_certificate_html(record: dict, store: dict) -> str:
    state = str(record.get("status") or "")
    ended = any(word in state.lower() for word in ("expired", "void", "claimed", "rejected"))
    return document_html(
        store,
        title="Warranty certificate",
        reference=record.get("warranty_number") or record.get("warranty_id") or "",
        status=(label(state), "bad" if ended else "good") if state else None,
        facts=[
            ("Customer", record.get("customer_name"), record.get("customer_phone")),
            ("Covers", record.get("product_or_service_name"), record.get("device_brand_model")),
            ("IMEI or serial", record.get("serial_number") or record.get("imei_or_serial"), ""),
            ("Starts", printed_datetime(record.get("start_date"), time=False), ""),
            ("Ends", printed_datetime(record.get("end_date"), time=False), f"{int(record.get('warranty_days') or 0)} days"),
            ("Type of cover", label(record.get("coverage_type")), record.get("invoice_no") or record.get("repair_ticket_no") or ""),
        ],
        panels=[("Warranty terms", store.get("warranty_terms")), ("Notes", record.get("notes"))],
        signatures=["For the shop", "Customer"],
        foot=f"Please keep this certificate and bring it with the item for any claim.\n{store.get('shop_name') or ''}".strip(),
    )


def render_advance_receipt_html(receipt: dict, store: dict, *, thermal: bool = True) -> str:
    options = print_options(store)
    estimated = number(receipt.get("estimated_total"))
    paid = number(receipt.get("amount_paid") or receipt.get("amount"))
    sums = [("Estimated total", money(estimated), "")] if estimated else []
    sums.append(("Advance paid", f"LKR {money(paid)}", "total"))
    if receipt.get("remaining_balance") is not None:
        sums.append(("Advance not used yet", money(receipt["remaining_balance"]), ""))
    received_by = receipt.get("received_by_name")
    return document_html(
        store,
        title="Advance receipt",
        reference=receipt.get("receipt_number") or receipt.get("advance_number") or "",
        facts=[
            ("Customer", receipt.get("customer_name"), receipt.get("customer_phone")),
            ("Date", printed_datetime(receipt.get("payment_date") or receipt.get("created_at") or receipt.get("generated_at")), ""),
            ("Payment", label(receipt.get("payment_method")), f"Received by {received_by}" if received_by else ""),
            ("For", receipt.get("reservation_number") or receipt.get("repair_ticket_number"), receipt.get("device_model")),
        ],
        sums=sums,
        notes=[("Notes", receipt.get("notes"))],
        foot=_foot(store, options),
        roll=thermal,
    )


RETURN_TITLES = {"exchange": "Exchange receipt", "refund": "Refund receipt", "store_credit": "Store credit note"}


def render_return_receipt_html(record: dict, store: dict, *, thermal: bool = True) -> str:
    options = print_options(store)
    lines = [
        {
            "name": text(row.get("product_name") or row.get("item_name") or "Item"),
            "details": [text(part) for part in (label(row.get("item_condition")), f"IMEI or serial: {row['imei']}" if row.get("imei") else "") if part],
            "cells": [f"{number(row.get('quantity')):g}", money(row.get("return_amount") or row.get("unit_price"))],
        }
        for row in record.get("items") or []
    ]
    refund, credit = number(record.get("refund_amount")), number(record.get("store_credit_amount"))
    sums = [("Returned goods", f"LKR {money(record.get('total_return_amount'))}", "total")]
    if refund or not credit:
        sums.append(("Money given back", money(refund), ""))
    if credit:
        sums.append(("Store credit given", money(credit), ""))
    state = str(record.get("decision_status") or record.get("status") or "")
    css = "bad" if "reject" in state.lower() else "wait" if "pending" in state.lower() else "good"
    return document_html(
        store,
        title=RETURN_TITLES.get(str(record.get("return_type") or "").lower(), "Return receipt"),
        reference=record.get("return_number") or record.get("return_id") or "",
        status=(label(state), css) if state else None,
        facts=[
            ("Customer", record.get("customer_name") or "Walk-in customer", record.get("customer_phone")),
            ("Date", printed_datetime(record.get("created_at")), ""),
            ("Invoice", record.get("original_invoice_number") or record.get("invoice_id"), ""),
            ("Reason", label(record.get("reason")), ""),
        ],
        columns=["Item", "Qty", "Amount"],
        lines=lines,
        empty_lines="No items on this return.",
        sums=sums,
        notes=[("Returns", _return_policy(store, options))],
        foot=_foot(store, options),
        roll=thermal,
    )


def render_payment_receipt_html(payment: dict, store: dict, *, thermal: bool = True) -> str:
    options = print_options(store)
    balance = payment.get("balance_due")
    sums = [("Received", f"LKR {money(payment.get('amount'))}", "total")]
    if balance is not None:
        sums.append(("Balance after this payment", money(balance), "owing" if number(balance) > 0.005 else ""))
    return document_html(
        store,
        title="Payment receipt",
        reference=payment.get("payment_number") or payment.get("id") or "",
        facts=[
            ("Customer", payment.get("customer_name"), ""),
            ("Date", printed_datetime(payment.get("created_at")), ""),
            ("Payment", label(payment.get("payment_method")), payment.get("reference_number")),
            ("Invoice", payment.get("invoice_number") or payment.get("invoice_id"), ""),
        ],
        sums=sums,
        notes=[("Notes", payment.get("notes"))],
        foot=_foot(store, options),
        roll=thermal,
    )


def render_repair_document_html(repair: dict, parts: list[dict], store: dict, *, thermal: bool = False, title: str = "Repair Job Card") -> str:
    """The job card or the delivery receipt. The customer gets a copy, so parts never show what they cost the shop."""
    options = print_options(store)
    delivery = "delivery" in title.lower()
    ticket = str(repair.get("ticket_no") or repair.get("id") or "")
    state = str(repair.get("status_label") or label(repair.get("status")))
    done = any(word in state.lower() for word in ("complet", "deliver", "ready"))
    priority = str(repair.get("priority") or "")
    facts = [
        ("Customer", repair.get("customer_name"), repair.get("customer_phone")),
        ("Device", repair.get("device_model"), f"IMEI or serial: {repair['imei']}" if repair.get("imei") else ""),
        ("Received", printed_datetime(repair.get("created_at")), ""),
    ]
    if delivery and repair.get("delivered_at"):
        facts.append(("Delivered", printed_datetime(repair["delivered_at"]), ""))
    elif repair.get("estimated_completion"):
        facts.append(("Promised for", printed_datetime(repair["estimated_completion"]), ""))
    if options["job_show_technician"]:
        facts.append(("Technician", repair.get("technician"), ""))
    if priority and priority.lower() != "normal":
        facts.append(("Priority", label(priority), ""))
    sums = []
    if options["job_show_costs"]:
        balance = number(repair.get("outstanding_balance"))
        sums = [("Estimated cost", f"LKR {money(repair.get('estimated_cost'))}", "total"), ("Advance paid", money(repair.get("advance_payment")), "")]
        sums.append(("Balance to pay", money(balance), "owing" if balance > 0.005 else ""))
    show_parts = options["job_show_parts"] and parts
    return document_html(
        store,
        title="Repair delivery receipt" if delivery else "Repair job card",
        reference=ticket,
        status=(state, "good" if done else "wait") if state else None,
        facts=facts,
        panels=[
            ("Reported problem", repair.get("issue")),
            ("Condition when received", repair.get("condition_notes") if options["job_show_condition"] else ""),
            ("Left with the device", repair.get("accessories") if options["job_show_accessories"] else ""),
        ],
        columns=["Parts used", "Qty"] if show_parts else [],
        lines=[{"name": text(row.get("item_name") or row.get("name") or "Part"), "cells": [f"{number(row.get('quantity')):g}"]} for row in parts] if show_parts else [],
        sums=sums,
        notes=[("Terms", store.get("job_card_terms"))],
        signatures=(["Customer received the device", "For the shop"] if delivery else ["Customer agrees to the terms", "Received by"]) if options["job_show_signatures"] else [],
        barcode=ticket if options["job_show_barcode"] else "",
        foot=_foot(store, options) if delivery else "Please bring this card when you collect your device.",
        roll=thermal,
    )


def render_label_sheet_html(labels: list[dict], store: dict, *, paper: str = "label_50x30", title: str = "Barcode Sheet") -> str:
    label_rows = "".join(
        f"""
        <div class="label">
          <div>
            <strong>{escape(str(row.get("name") or row.get("item_name") or row.get("title") or "Label"))}</strong>
            <div class="muted">{escape(str(row.get("subtitle") or row.get("sku") or row.get("entity_ref") or ""))}</div>
          </div>
          {barcode_svg(row.get("barcode") or row.get("entity_ref") or row.get("job_code"))}
          <div class="code">{escape(str(row.get("barcode") or row.get("entity_ref") or row.get("job_code") or ""))}</div>
          <div class="muted">{escape(str(store.get("shop_name") or DEFAULT_SHOP_NAME))}</div>
        </div>
        """
        for row in labels
    )
    if not label_rows:
        label_rows = "<div class='empty'>No queued or referenced label data found.</div>"
    cell = "38mm 25mm" if paper == "label_38x25" else "50mm 30mm"
    return f"""<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>{escape(title)}</title>
  <style>
    @page {{ size: A4; margin: 8mm; }}
    * {{ box-sizing: border-box; }}
    body {{ margin: 0; background: #fff; color: #111; font-family: Arial, sans-serif; }}
    .sheet {{ display: grid; grid-template-columns: repeat(auto-fill, minmax({cell.split()[0]}, 1fr)); gap: 3mm; padding: 2mm; }}
    .label {{ width: {cell.split()[0]}; min-height: {cell.split()[1]}; border: 1px solid #111; border-radius: 3px; padding: 2mm; display: flex; flex-direction: column; justify-content: space-between; overflow: hidden; break-inside: avoid; }}
    .label strong {{ display: block; font-size: 9px; line-height: 1.1; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }}
    .muted {{ color: #555; font-size: 7px; line-height: 1.1; }}
    .code {{ font-size: 8px; text-align: center; font-weight: 700; letter-spacing: .08em; }}
    .barcode {{ display: block; width: 100%; height: 9mm; }}
    .empty {{ padding: 12mm; border: 1px dashed #999; color: #555; }}
  </style>
</head>
<body><main class="sheet">{label_rows}</main></body>
</html>"""
