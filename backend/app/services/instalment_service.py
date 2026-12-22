"""Instalments: which part of an invoice is due when. What was paid settles the oldest dates first."""

import json
from datetime import date, datetime, timezone

from fastapi import Request
from sqlalchemy.orm import Session

from app.core.tenant_guard import get_tenant_context, scope_query
from app.models import InstalmentPlan, Sale
from app.utils.time import business_zone


def shop_today(db: Session, request: Request) -> date:
    return datetime.now(timezone.utc).astimezone(business_zone(db, get_tenant_context(request)[0])).date()


def plan_state(plan: InstalmentPlan, sale: Sale, today: date) -> dict:
    owed = round(float(sale.balance_due or 0), 2)
    settled = max(0.0, round(float(plan.amount or 0) - owed, 2))
    rows, late, following = [], 0.0, None
    for part in json.loads(plan.schedule_json or "[]"):
        paid = min(settled, part["amount"])
        settled = round(settled - paid, 2)
        left = round(part["amount"] - paid, 2)
        is_late = left > 0 and date.fromisoformat(part["due"]) < today
        late += left if is_late else 0
        rows.append({**part, "paid": round(paid, 2), "left": left, "state": "paid" if left <= 0 else "late" if is_late else "waiting"})
        if left > 0 and following is None:
            following = rows[-1]
    closed = plan.status == "cancelled" or bool(sale.is_voided)
    return {
        "status": "cancelled" if closed else "paid" if owed <= 0 else "late" if late > 0 else "active",
        "schedule": rows, "owed": owed, "late_amount": round(late, 2), "next": following,
    }


def invoices_on_time(db: Session, request: Request) -> set[int]:
    """Invoices with an instalment plan that is not behind. They are owed, but not overdue."""
    today = shop_today(db, request)
    rows = scope_query(db.query(InstalmentPlan, Sale).join(Sale, Sale.id == InstalmentPlan.sale_id), InstalmentPlan, request).filter(
        InstalmentPlan.status == "active", Sale.balance_due > 0).all()
    return {sale.id for plan, sale in rows if plan_state(plan, sale, today)["status"] == "active"}
