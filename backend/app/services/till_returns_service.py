"""
Returns made at the point of sale, in the same shape as return cases.

The till finishes a return in one step and stores it as a ReturnRecord, while the
Returns page works with return cases that are inspected and approved. These functions
only read, so both kinds can be shown together without copying data.
"""

from __future__ import annotations

import json
from datetime import date, datetime, timedelta
from typing import Any

from sqlalchemy import and_, or_
from sqlalchemy.orm import Session, joinedload

from app.models import DamagedStockLog, InvoiceAuditEvent, ReturnRecord, Sale
from app.utils.time import business_zone, format_iso_utc, local_day_start

EXCHANGE_TYPE = "Product Exchange"
EXCHANGE_EVENT = "exchange_settled"

_TYPES = {
    "Product Return": "return",
    "Refund": "refund",
    EXCHANGE_TYPE: "exchange",
    "Warranty Replacement": "warranty_replacement",
}
_DECISIONS = {
    "Pending Inspection": "pending",
    "Approved": "approved",
    "Rejected": "rejected",
    "Refunded": "refunded",
    "Exchanged": "exchanged",
    "Closed": "closed",
}


def _is_exchange(record: ReturnRecord) -> bool:
    return record.return_type == EXCHANGE_TYPE or record.decision_status == "Exchanged"


def _decision(record: ReturnRecord) -> str:
    # The till marks the returned half of an exchange as refunded.
    if _is_exchange(record) and record.decision_status == "Refunded":
        return "exchanged"
    return _DECISIONS.get(record.decision_status, str(record.decision_status or "").lower())


def day_bounds(
    db: Session, organization_id: int | None, date_from: str | None, date_to: str | None
) -> tuple[datetime | None, datetime | None]:
    """Start and end of the chosen shop days, as stored in the database. Bad dates are ignored."""
    zone = business_zone(db, organization_id)

    def start_of(value: str | None, extra_days: int = 0) -> datetime | None:
        try:
            return local_day_start(date.fromisoformat(str(value)[:10]) + timedelta(days=extra_days), zone) if value else None
        except ValueError:
            return None

    return start_of(date_from), start_of(date_to, 1)


def _own(query, model, organization_id: int | None):
    if organization_id is None:
        return query
    if int(organization_id) == 1:
        return query.filter(or_(model.organization_id == 1, model.organization_id.is_(None)))
    return query.filter(model.organization_id == int(organization_id))


def _invoice_no(sale: Sale | None) -> str | None:
    return (sale.invoice_no or f"INV-{sale.id:05d}") if sale else None


def till_return_records(
    db: Session,
    organization_id: int | None,
    *,
    q: str | None = None,
    return_type: str | None = None,
    decision_status: str | None = None,
    customer_id: int | None = None,
    date_from: str | None = None,
    date_to: str | None = None,
    limit: int = 500,
) -> list[ReturnRecord]:
    query = _own(
        db.query(ReturnRecord).options(joinedload(ReturnRecord.sale), joinedload(ReturnRecord.staff_user)),
        ReturnRecord,
        organization_id,
    ).filter(ReturnRecord.is_deleted.isnot(True))
    if q:
        like = f"%{q.strip()}%"
        query = query.outerjoin(Sale, Sale.id == ReturnRecord.original_sale_id).filter(or_(
            ReturnRecord.return_code.ilike(like),
            ReturnRecord.customer_name.ilike(like),
            ReturnRecord.customer_phone.ilike(like),
            ReturnRecord.product_name.ilike(like),
            ReturnRecord.serial_number.ilike(like),
            ReturnRecord.return_reason.ilike(like),
            Sale.invoice_no.ilike(like),
        ))
    wanted_type = str(return_type or "all").lower()
    if wanted_type != "all":
        query = query.filter(ReturnRecord.return_type.in_([k for k, v in _TYPES.items() if v == wanted_type]))
    wanted = str(decision_status or "all").lower()
    till_exchange = and_(ReturnRecord.return_type == EXCHANGE_TYPE, ReturnRecord.decision_status == "Refunded")
    if wanted == "exchanged":
        query = query.filter(or_(ReturnRecord.decision_status == "Exchanged", till_exchange))
    elif wanted != "all":
        query = query.filter(ReturnRecord.decision_status.in_([k for k, v in _DECISIONS.items() if v == wanted]))
        if wanted == "refunded":
            query = query.filter(~till_exchange)
    if customer_id:
        query = query.filter(ReturnRecord.customer_id == int(customer_id))
    start, end = day_bounds(db, organization_id, date_from, date_to)
    if start:
        query = query.filter(ReturnRecord.created_at >= start)
    if end:
        query = query.filter(ReturnRecord.created_at < end)
    return query.order_by(ReturnRecord.created_at.desc()).limit(max(1, min(20000, int(limit)))).all()


def serialize_till_return(record: ReturnRecord) -> dict[str, Any]:
    amount = float(record.refund_amount or 0)
    exchange = _is_exchange(record)
    return {
        "id": record.id,
        "source": "till",
        "return_number": record.return_code,
        "original_invoice_id": record.original_sale_id,
        "original_invoice_number": _invoice_no(record.sale),
        "customer_id": record.customer_id,
        "customer_name": record.customer_name,
        "customer_phone": record.customer_phone,
        "product_name": record.product_name,
        "quantity": int(record.quantity or 0),
        "return_type": _TYPES.get(record.return_type, "return"),
        "reason": record.return_reason,
        "notes": record.inspection_note,
        "item_condition": record.item_condition,
        "inspection_status": "pending_inspection" if _decision(record) == "pending" else "inspected",
        "decision_status": _decision(record),
        "refund_status": "completed" if record.payment_applied and not exchange else "none",
        "total_return_amount": amount,
        # The value of an exchanged item goes towards the new one, so it is not a refund.
        "refund_amount": 0.0 if exchange else amount,
        "store_credit_amount": amount if record.refund_method == "Store Credit" and not exchange else 0.0,
        "refund_method": record.refund_method,
        "processed_by": record.staff_user_id,
        "processed_by_name": (record.staff_user.full_name or record.staff_user.username) if record.staff_user else None,
        "created_at": format_iso_utc(record.created_at),
        "closed_at": format_iso_utc(record.closed_at),
    }


def is_till_refund(record: ReturnRecord) -> bool:
    return bool(record.payment_applied) and not _is_exchange(record)


def serialize_till_refund(record: ReturnRecord) -> dict[str, Any]:
    return {
        "id": record.id,
        "source": "till",
        "refund_number": record.return_code,
        "return_number": record.return_code,
        "original_invoice_id": record.original_sale_id,
        "original_invoice_number": _invoice_no(record.sale),
        "customer_id": record.customer_id,
        "customer_name": record.customer_name,
        "refund_amount": float(record.refund_amount or 0),
        "refund_method": str(record.refund_method or "").strip().lower().replace(" ", "_"),
        "refund_status": "paid",
        "created_at": format_iso_utc(record.created_at),
    }


def exchange_event_message(*, records: list[dict], new_items: list[dict], new_total: float, returned: float) -> str:
    return json.dumps({
        "return_numbers": [row["return_id"] for row in records],
        "returned_items": [f"{row['product_name']} x {row['quantity']}" for row in records],
        "new_items": [f"{row['name']} x {row['quantity']:g}" for row in new_items],
        "new_total": new_total,
        "returned_total": returned,
    })


def till_exchanges(
    db: Session,
    organization_id: int | None,
    *,
    date_from: str | None = None,
    date_to: str | None = None,
    limit: int = 5000,
) -> list[dict[str, Any]]:
    query = _own(
        db.query(InvoiceAuditEvent, Sale).join(Sale, Sale.id == InvoiceAuditEvent.invoice_id), Sale, organization_id
    ).filter(InvoiceAuditEvent.event_type == EXCHANGE_EVENT)
    start, end = day_bounds(db, organization_id, date_from, date_to)
    if start:
        query = query.filter(Sale.created_at >= start)
    if end:
        query = query.filter(Sale.created_at < end)
    rows: list[dict[str, Any]] = []
    listed: set[str] = set()
    for event, sale in query.order_by(Sale.created_at.desc()).limit(limit).all():
        detail = json.loads(event.event_message)
        listed.update(detail["return_numbers"])
        difference = round(float(detail["new_total"]) - float(detail["returned_total"]), 2)
        original = db.get(Sale, sale.original_sale_id) if sale.original_sale_id else None
        rows.append({
            "id": sale.id,
            "source": "till",
            "return_number": ", ".join(detail["return_numbers"]),
            "original_invoice_id": sale.original_sale_id,
            "original_invoice_number": _invoice_no(original),
            "old_product_name": ", ".join(detail["returned_items"]),
            "new_product_name": ", ".join(detail["new_items"]),
            "price_difference": difference,
            "balance_to_pay": max(0.0, difference),
            "balance_to_refund": max(0.0, -difference),
            "created_at": format_iso_utc(sale.created_at),
        })

    # Exchanges saved before the new items were recorded: show the returned item only.
    for record in till_return_records(
        db, organization_id, decision_status="exchanged", date_from=date_from, date_to=date_to, limit=limit
    ):
        if record.return_code in listed:
            continue
        rows.append({
            "id": record.id,
            "source": "till",
            "return_number": record.return_code,
            "original_invoice_id": record.original_sale_id,
            "original_invoice_number": _invoice_no(record.sale),
            "old_product_name": f"{record.product_name} x {int(record.quantity or 0)}",
            "new_product_name": record.replacement_item_name,
            "price_difference": None,
            "balance_to_pay": 0.0,
            "balance_to_refund": 0.0,
            "created_at": format_iso_utc(record.created_at),
        })
    return sorted(rows, key=lambda row: row["created_at"] or "", reverse=True)[:limit]


def till_damaged_stock(
    db: Session,
    organization_id: int | None,
    *,
    product_id: int | None = None,
    date_from: str | None = None,
    date_to: str | None = None,
    limit: int = 500,
) -> list[dict[str, Any]]:
    query = _own(
        db.query(DamagedStockLog).join(ReturnRecord, ReturnRecord.id == DamagedStockLog.return_record_id),
        ReturnRecord,
        organization_id,
    )
    if product_id:
        query = query.filter(DamagedStockLog.item_id == int(product_id))
    start, end = day_bounds(db, organization_id, date_from, date_to)
    if start:
        query = query.filter(DamagedStockLog.created_at >= start)
    if end:
        query = query.filter(DamagedStockLog.created_at < end)
    return [
        {
            "id": row.id,
            "source": "till",
            "return_number": row.return_record.return_code,
            "product_id": row.item_id,
            "product_name": row.return_record.product_name,
            "quantity": int(row.quantity or 0),
            "damage_reason": row.reason,
            "action": "hold",
            "created_at": format_iso_utc(row.created_at),
        }
        for row in query.order_by(DamagedStockLog.created_at.desc()).limit(int(limit)).all()
    ]
