"""
daily_summary_service.py
========================
Works out the day's figures for the owner's WhatsApp summary, by the same rules as the reports.
"""

import json
from datetime import date, timedelta, timezone
from typing import Any, Dict, Optional

from fastapi import Request
from sqlalchemy import desc, func
from sqlalchemy.orm import Session

from app.core.tenant_guard import get_tenant_context, scope_query
from app.models import AppSetting, InventoryItem, InvoicePayment, RepairHistory, RepairTicket, Sale, SaleItem, User
from app.services.profit_service import profit_report
from app.utils.time import business_zone, local_day_start, utcnow


def owner_phone(db: Session, request: Request) -> str | None:
    """Where the owner's summaries go: the owner's own number, else the store's. Never a built-in number."""
    owners = scope_query(
        db.query(User).filter(func.lower(User.role).in_(["owner", "admin"]), User.is_deleted.isnot(True)), User, request
    ).order_by(User.phone_number.is_(None), User.id)
    owner = owners.first()
    if owner and owner.phone_number:
        return owner.phone_number
    saved = db.query(AppSetting).filter(
        AppSetting.key.in_(["store_owner_phone", "business_phone", "admin_phone", "contact_phone"])
    ).first()
    if saved and saved.value:
        return saved.value
    state = db.query(AppSetting).filter(AppSetting.key == "settings_state_v2").first()
    try:
        contact = json.loads(state.value)["store_profile"]["contact_information"] if state else {}
    except (KeyError, TypeError, ValueError):
        contact = {}
    return contact.get("primary_phone") or contact.get("whatsapp_number") or None


def _method_group(method: str) -> str:
    name = (method or "").lower()
    if name == "cash":
        return "cash_total"
    if "card" in name:
        return "card_total"
    if "bank" in name or "transfer" in name:
        return "bank_total"
    return "other_total"


def get_daily_business_metrics(db: Session, request: Request, target_date: Optional[date] = None) -> Dict[str, Any]:
    """Sales, money received, repairs and best sellers for one day of the shop."""
    zone = business_zone(db, get_tenant_context(request)[0])
    day = target_date or utcnow().replace(tzinfo=timezone.utc).astimezone(zone).date()
    start, end = local_day_start(day, zone), local_day_start(day + timedelta(days=1), zone)

    def of_day(query, column):
        return query.filter(column >= start, column < end)

    sales = scope_query(of_day(db.query(Sale), Sale.created_at), Sale, request).filter(
        Sale.is_voided.isnot(True), Sale.is_return.isnot(True), Sale.invoice_status != "draft",
    ).all()
    sale_ids = [sale.id for sale in sales]

    received = {"cash_total": 0.0, "card_total": 0.0, "bank_total": 0.0, "other_total": 0.0}
    payments = scope_query(
        of_day(db.query(InvoicePayment.payment_method, func.sum(InvoicePayment.amount)), InvoicePayment.created_at)
        .join(Sale, Sale.id == InvoicePayment.invoice_id)
        .filter(Sale.is_voided.isnot(True), InvoicePayment.payment_type.in_(["normal", "balance_payment"])),
        Sale, request,
    ).group_by(InvoicePayment.payment_method)
    for method, amount in payments:
        received[_method_group(method)] += float(amount or 0)

    name = func.coalesce(InventoryItem.name, SaleItem.description, "Product")
    lines = db.query(
        name, func.sum(SaleItem.quantity).label("total_qty"), func.sum(SaleItem.line_total),
    ).outerjoin(InventoryItem, InventoryItem.id == SaleItem.item_id).filter(SaleItem.sale_id.in_(sale_ids)).group_by(name)
    sold = [{"name": row[0], "qty": int(row[1] or 0), "revenue": float(row[2] or 0)} for row in lines.order_by(desc("total_qty"))]

    repairs = scope_query(db.query(RepairTicket).filter(RepairTicket.is_deleted.isnot(True)), RepairTicket, request)
    finished = of_day(
        repairs.join(RepairHistory, RepairHistory.repair_id == RepairTicket.id).filter(RepairHistory.status == "completed"),
        RepairHistory.created_at,
    )
    totals = profit_report(db, request, day.isoformat(), day.isoformat())["totals"]

    return {
        "date_str": day.strftime("%B %d, %Y"),
        "gross_sales": totals["product_income"] + totals["repair_income"],
        "refunds": totals["refunds"],
        "gross_profit": totals["gross_profit"],
        "total_discounts": sum(float(sale.discount_amount or 0) for sale in sales),
        "total_invoices": len(sales),
        "units_sold": sum(row["qty"] for row in sold),
        **received,
        "credit_total": sum(float(sale.balance_due or 0) for sale in sales),
        "top_products": sold[:3],
        "repairs_intake": of_day(repairs, RepairTicket.created_at).count(),
        "repairs_completed": finished.distinct().count(),
        "repair_revenue": totals["repair_income"],
    }


def format_daily_summary_whatsapp_message(metrics: Dict[str, Any], store_name: str = "E Store") -> str:
    """Formats the metrics into an executive WhatsApp Z-Report."""
    top_items_text = ""
    if metrics["top_products"]:
        top_items_text = "\n🔥 *Top Selling Products:*\n" + "\n".join(
            f"  • {p['name']} ({p['qty']} pcs - LKR {p['revenue']:,.0f})"
            for p in metrics["top_products"]
        )

    msg = (
        f"📊 *DAILY BUSINESS CLOSING SUMMARY (Z-REPORT)*\n"
        f"━━━━━━━━━━━━━━━━━━━━\n"
        f"🏬 *{store_name}* • 📅 *{metrics['date_str']}*\n\n"
        f"💰 *FINANCIAL OVERVIEW:*\n"
        f"• *Sales:* LKR {metrics['gross_sales']:,.2f}\n"
        f"• Refunds: LKR {metrics['refunds']:,.2f}\n"
        f"• *Gross Profit:* LKR {metrics['gross_profit']:,.2f}\n"
        f"• Total Invoices: {metrics['total_invoices']}\n"
        f"• Total Units Sold: {metrics['units_sold']}\n"
        f"• Total Discounts Given: LKR {metrics['total_discounts']:,.2f}\n\n"
        f"💳 *MONEY RECEIVED:*\n"
        f"• 💵 Cash: LKR {metrics['cash_total']:,.2f}\n"
        f"• 💳 Card Payments: LKR {metrics['card_total']:,.2f}\n"
        f"• 🏦 Bank Transfers: LKR {metrics['bank_total']:,.2f}\n"
    )

    if metrics["credit_total"] > 0:
        msg += f"• 📋 Still Owed on Today's Invoices: LKR {metrics['credit_total']:,.2f}\n"

    msg += (
        f"\n🛠️ *SERVICE CENTER & REPAIRS:*\n"
        f"• New Repair Intakes: {metrics['repairs_intake']}\n"
        f"• Repairs Completed: {metrics['repairs_completed']}\n"
        f"• Repair Revenue: LKR {metrics['repair_revenue']:,.2f}\n"
        f"{top_items_text}\n"
        f"━━━━━━━━━━━━━━━━━━━━\n"
        f"_Generated automatically by E Store ERP System._"
    )

    return msg
