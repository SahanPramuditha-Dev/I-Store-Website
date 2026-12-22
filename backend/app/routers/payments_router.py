import hashlib
import json
import math
from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException, Query, BackgroundTasks, Request
from fastapi.responses import HTMLResponse
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.auth import get_current_user, require_permission
from app.database import get_db
from app.core.tenant_guard import scope_query
from app.models import AppSetting, Customer, InvoiceAuditEvent, InvoicePayment, Sale
from app.services.money_owed import customer_owes, open_invoice_conditions
from app.services.numbering_service import next_number
from app.services.portal_links import invoice_link
from app.utils.whatsapp_helper import log_and_send_whatsapp
from app.services.print_rendering_service import get_store_profile_print_data, render_payment_receipt_html
from app.services.settings_policy_service import enforce_void_refund_policy
from app.utils.money import add as money_add
from app.utils.money import sub as money_sub
from app.utils.money import to_float
from app.utils.time import utcnow

router = APIRouter(tags=["payments"])


def _safe_float(value) -> float:
    return to_float(value)


def _invoice_label(sale: Sale) -> str:
    return str(sale.invoice_no or f"INV-{sale.id:05d}")


def _read_sales_rules(db: Session) -> dict:
    row = db.query(AppSetting).filter(AppSetting.key == "settings_state_v2").first()
    if not row or not row.value:
        return {}
    try:
        payload = json.loads(row.value)
    except Exception:
        return {}
    return (((payload or {}).get("business_ops") or {}).get("sales_pos_rules") or {})


def _ensure_invoice_for_payment(db: Session, invoice_id: int, request: Request | None = None) -> Sale:
    query = db.query(Sale).filter(Sale.id == int(invoice_id))
    if request is not None:
        query = scope_query(query, Sale, request, branch_scoped=True).with_for_update()
    sale = query.first()
    if not sale:
        raise HTTPException(status_code=404, detail="Invoice not found")
    status_key = str(sale.invoice_status or "").strip().lower()
    if bool(sale.is_voided) or status_key in {"voided", "cancelled"}:
        raise HTTPException(status_code=400, detail="Cannot post payment to voided/cancelled invoice")
    if status_key == "refunded":
        raise HTTPException(status_code=400, detail="Cannot post payment to refunded invoice")
    return sale


def _refresh_sale_payment_state(sale: Sale) -> None:
    due = money_sub(sale.total, sale.amount_paid)
    sale.balance_due = to_float(due if due > 0 else 0)
    sale.payment_status = "paid" if _safe_float(sale.balance_due) <= 0 else "partial"
    sale.paid = bool(_safe_float(sale.balance_due) <= 0)


def _payment_payload(row: InvoicePayment) -> dict:
    return {
        "id": row.id,
        "payment_number": row.payment_number,
        "invoice_id": row.invoice_id,
        "customer_id": row.customer_id,
        "payment_method": row.payment_method,
        "payment_type": row.payment_type,
        "amount": _safe_float(row.amount),
        "reference_number": row.reference_number,
        "received_by": row.received_by,
        "created_at": row.created_at.isoformat() if row.created_at else None,
        "notes": row.notes,
    }


def _payment_result(sale: Sale, row: InvoicePayment) -> dict:
    return {
        "ok": True,
        "invoice_id": sale.id,
        "invoice_number": _invoice_label(sale),
        "payment": _payment_payload(row),
        "paid_total": _safe_float(sale.amount_paid),
        "balance_due": _safe_float(sale.balance_due),
        "payment_status": sale.payment_status,
    }


@router.post("/payments", dependencies=[Depends(require_permission("pos.checkout"))])
def create_payment(payload: dict, background_tasks: BackgroundTasks, request: Request, db: Session = Depends(get_db), current_user=Depends(get_current_user)):
    invoice_id = int(payload.get("invoice_id") or 0)
    if invoice_id <= 0:
        raise HTTPException(status_code=400, detail="invoice_id is required")
    amount = _safe_float(payload.get("amount"))
    if not math.isfinite(amount) or amount <= 0:
        raise HTTPException(status_code=400, detail="amount must be greater than zero")

    sale = _ensure_invoice_for_payment(db, invoice_id, request)
    payment_method = str(payload.get("payment_method") or "cash").strip().lower().replace(" ", "_")
    payment_type = str(payload.get("payment_type") or "balance_payment").strip().lower()
    reference_number = str(payload.get("reference_number") or "").strip() or None
    notes = str(payload.get("payment_note") or payload.get("notes") or "").strip() or None

    request_key = str(payload.get("request_key") or "").strip() or None
    if request_key and (len(request_key) > 64 or request_key.startswith("split:")):
        raise HTTPException(status_code=400, detail="Invalid payment request key")
    if request_key:
        existing = db.query(InvoicePayment).filter_by(request_key=request_key).first()
        if existing:
            if (
                existing.invoice_id != sale.id
                or _safe_float(existing.amount) != amount
                or existing.payment_method != payment_method
                or existing.payment_type != payment_type
                or existing.reference_number != reference_number
                or existing.notes != (notes or "Payment posted from Payments API")
            ):
                raise HTTPException(status_code=409, detail="Payment request key already used")
            return _payment_result(sale, existing)
    if sale.is_return or amount > _safe_float(money_sub(sale.total, sale.amount_paid)):
        raise HTTPException(status_code=409, detail="Payment exceeds the current invoice balance")

    row = InvoicePayment(
        request_key=request_key,
        payment_number=next_number(db, "PAY"),
        invoice_id=sale.id,
        customer_id=sale.customer_id,
        payment_method=payment_method,
        payment_type=payment_type,
        amount=amount,
        reference_number=reference_number,
        received_by=current_user.id if current_user else None,
        notes=notes or "Payment posted from Payments API",
    )
    db.add(row)

    sale.amount_paid = to_float(money_add(sale.amount_paid, amount))
    _refresh_sale_payment_state(sale)
    row.balance_after = sale.balance_due
    db.add(
        InvoiceAuditEvent(
            invoice_id=sale.id,
            event_type="payment_received",
            event_message=f"Payment {row.payment_number} received amount={amount:.2f}",
            user_id=current_user.id if current_user else None,
        )
    )
    db.commit()
    db.refresh(row)
    
    # WhatsApp Notification Trigger
    customer = db.query(Customer).filter(Customer.id == sale.customer_id).first() if sale.customer_id else None
    if customer and (customer.whatsapp_number or customer.phone):
        _phone = str(customer.whatsapp_number or customer.phone)
        _customer_name = customer.name or "Customer"
        _invoice_no = _invoice_label(sale)
        _smart_bill_url = invoice_link(_invoice_no)
        
        background_tasks.add_task(
            log_and_send_whatsapp,
            "payment_receipt",
            _phone,
            {
                "customer_name": _customer_name,
                "invoice_number": _invoice_no,
                "payment_amount": f"{amount:.2f}",
                "payment_method": payment_method.replace("_", " ").title(),
                "balance_due": f"{_safe_float(sale.balance_due):.2f}",
                "smart_bill_url": _smart_bill_url
            },
            customer_id=customer.id
        )

    return _payment_result(sale, row)


class CustomerPaymentIn(BaseModel):
    amount: float = Field(gt=0, allow_inf_nan=False)
    payment_method: str = Field(default="cash", pattern="^(cash|card|bank_transfer)$")
    reference_number: str | None = Field(default=None, max_length=100)
    request_key: str = Field(min_length=8, max_length=64)


@router.post("/payments/customer/{customer_id}", dependencies=[Depends(require_permission("pos.checkout"))])
def pay_customer_balance(
    customer_id: int, payload: CustomerPaymentIn, request: Request,
    db: Session = Depends(get_db), current_user=Depends(get_current_user),
):
    """One payment for everything a customer owes. It clears the oldest invoices first."""
    sales = scope_query(db.query(Sale), Sale, request, branch_scoped=True).filter(Sale.customer_id == customer_id)
    prefix = f"customer:{hashlib.sha256(payload.request_key.encode()).hexdigest()[:40]}:"
    done = db.query(InvoicePayment).filter(InvoicePayment.request_key.startswith(prefix)).order_by(InvoicePayment.id).all()
    if done:
        same = all(row.customer_id == customer_id and row.payment_method == payload.payment_method for row in done)
        if not same or round(sum(_safe_float(row.amount) for row in done), 2) != round(payload.amount, 2):
            raise HTTPException(status_code=409, detail="Payment request key already used")
    else:
        invoices = (
            sales.filter(*open_invoice_conditions())
            .order_by(Sale.created_at.asc(), Sale.id.asc()).with_for_update().all()
        )
        owed = to_float(sum((money_sub(row.total, row.amount_paid) for row in invoices), money_sub(0, 0)))
        if not invoices:
            raise HTTPException(status_code=409, detail="This customer does not owe anything.")
        if payload.amount > owed:
            raise HTTPException(status_code=409, detail=f"The customer owes LKR {owed:,.2f}. Enter that amount or less.")
        left = payload.amount
        for sale in invoices:
            part = to_float(min(left, _safe_float(money_sub(sale.total, sale.amount_paid))))
            if part <= 0:
                continue
            sale.amount_paid = to_float(money_add(sale.amount_paid, part))
            _refresh_sale_payment_state(sale)
            row = InvoicePayment(
                request_key=f"{prefix}{len(done)}",
                payment_number=next_number(db, "PAY"),
                invoice_id=sale.id,
                customer_id=customer_id,
                payment_method=payload.payment_method,
                payment_type="balance_payment",
                amount=part,
                reference_number=(payload.reference_number or "").strip() or None,
                received_by=current_user.id if current_user else None,
                balance_after=sale.balance_due,
                notes="Part of one payment for all open invoices",
            )
            db.add(row)
            db.add(InvoiceAuditEvent(
                invoice_id=sale.id,
                event_type="payment_received",
                event_message=f"Payment {row.payment_number} received amount={part:.2f}",
                user_id=current_user.id if current_user else None,
            ))
            done.append(row)
            left = to_float(money_sub(left, part))
            if left <= 0:
                break
        db.commit()
    still_owed = customer_owes(scope_query(db.query(Sale), Sale, request, branch_scoped=True), customer_id)
    return {"ok": True, "still_owed": still_owed, "payments": [_payment_payload(row) for row in done]}


@router.get("/payments/invoice/{invoice_id}", dependencies=[Depends(require_permission("pos.view"))])
def list_invoice_payments(invoice_id: int, request: Request, db: Session = Depends(get_db), _=Depends(get_current_user)):
    _ = _ensure_invoice_for_payment(db, int(invoice_id), request)
    rows = (
        db.query(InvoicePayment)
        .filter(InvoicePayment.invoice_id == int(invoice_id))
        .order_by(InvoicePayment.created_at.asc(), InvoicePayment.id.asc())
        .all()
    )
    return [_payment_payload(row) for row in rows]


@router.get("/payments/{payment_id}/receipt", dependencies=[Depends(require_permission(["pos.print", "pos.reprint"]))], response_class=HTMLResponse)
def print_payment_receipt(
    payment_id: int,
    request: Request,
    paper: str = Query(default="thermal_80"),
    db: Session = Depends(get_db),
    _=Depends(get_current_user),
):
    query = db.query(InvoicePayment).join(Sale, Sale.id == InvoicePayment.invoice_id)
    row = scope_query(query, Sale, request, branch_scoped=True).filter(
        InvoicePayment.id == int(payment_id), Sale.is_deleted.is_(False),
    ).first()
    if not row:
        raise HTTPException(status_code=404, detail="Payment not found")
    sale = db.query(Sale).filter(Sale.id == int(row.invoice_id)).first() if row.invoice_id else None
    customer = db.query(Customer).filter(Customer.id == int(row.customer_id)).first() if row.customer_id else None
    payload = _payment_payload(row)
    payload.update(
        {
            "invoice_number": _invoice_label(sale) if sale else None,
            "customer_name": customer.name if customer else "Walk-in Customer",
            "paid_total": _safe_float(sale.amount_paid) if sale else 0,
            "balance_due": row.balance_after,
        }
    )
    store = get_store_profile_print_data(db)
    return HTMLResponse(render_payment_receipt_html(payload, store, thermal=str(paper).lower() != "a4"))


@router.post("/payments/split", dependencies=[Depends(require_permission("pos.split_payment"))])
def create_split_payment(payload: dict, request: Request, db: Session = Depends(get_db), current_user=Depends(get_current_user)):
    invoice_id = int(payload.get("invoice_id") or 0)
    if invoice_id <= 0:
        raise HTTPException(status_code=400, detail="invoice_id is required")
    lines = payload.get("payments") or []
    if not isinstance(lines, list) or not lines:
        raise HTTPException(status_code=400, detail="payments array is required")

    sale = _ensure_invoice_for_payment(db, invoice_id, request)
    rules = _read_sales_rules(db)
    if not bool(rules.get("allow_split_payments", True)):
        raise HTTPException(status_code=403, detail="Split payments are disabled by policy")

    request_key = str(payload.get("request_key") or "").strip()
    if len(request_key) > 64:
        raise HTTPException(status_code=400, detail="Invalid payment request key")

    entries = []
    total_amount = 0.0
    for line in lines:
        if not isinstance(line, dict):
            raise HTTPException(status_code=400, detail="Each payment must be an object")
        amount = _safe_float(line.get("amount"))
        if not math.isfinite(amount) or amount <= 0:
            continue
        entries.append({
            "amount": amount,
            "payment_method": str(line.get("payment_method") or "cash").strip().lower().replace(" ", "_"),
            "payment_type": str(line.get("payment_type") or "balance_payment").strip().lower(),
            "reference_number": str(line.get("reference_number") or "").strip() or None,
            "notes": str(line.get("payment_note") or line.get("notes") or "").strip() or "Split payment entry",
        })
        total_amount = to_float(money_add(total_amount, amount))
    if not entries:
        raise HTTPException(status_code=400, detail="No valid payment amounts were provided")

    prefix = f"split:{hashlib.sha256(request_key.encode()).hexdigest()[:40]}:" if request_key else ""
    existing = {}
    if prefix:
        existing = {
            row.request_key: row
            for row in db.query(InvoicePayment).filter(InvoicePayment.request_key.startswith(prefix)).all()
        }
    if existing:
        if len(existing) != len(entries):
            raise HTTPException(status_code=409, detail="Payment request key already used")
        for index, entry in enumerate(entries):
            row = existing.get(f"{prefix}{index}")
            if not row or row.invoice_id != sale.id or any(getattr(row, field) != value for field, value in entry.items()):
                raise HTTPException(status_code=409, detail="Payment request key already used")
    else:
        if sale.is_return or total_amount > _safe_float(money_sub(sale.total, sale.amount_paid)):
            raise HTTPException(status_code=409, detail="Payment exceeds the current invoice balance")
        paid = sale.amount_paid
        for index, entry in enumerate(entries):
            paid = money_add(paid, entry["amount"])
            db.add(InvoicePayment(
                request_key=f"{prefix}{index}" if prefix else None,
                payment_number=next_number(db, "PAY"),
                invoice_id=sale.id,
                customer_id=sale.customer_id,
                received_by=current_user.id if current_user else None,
                balance_after=to_float(max(0, money_sub(sale.total, paid))),
                **entry,
            ))
        sale.amount_paid = to_float(paid)
        _refresh_sale_payment_state(sale)
        db.add(InvoiceAuditEvent(
            invoice_id=sale.id,
            event_type="split_payment_received",
            event_message=f"Split payment total={total_amount:.2f} entries={len(entries)}",
            user_id=current_user.id if current_user else None,
        ))
        db.commit()

    rows = (
        db.query(InvoicePayment)
        .filter(InvoicePayment.invoice_id == int(invoice_id))
        .order_by(InvoicePayment.created_at.asc(), InvoicePayment.id.asc())
        .all()
    )
    return {
        "ok": True,
        "invoice_id": sale.id,
        "invoice_number": _invoice_label(sale),
        "posted_total": total_amount,
        "paid_total": _safe_float(sale.amount_paid),
        "balance_due": _safe_float(sale.balance_due),
        "payment_status": sale.payment_status,
        "payments": [_payment_payload(row) for row in rows],
        "posted_at": utcnow().isoformat(),
    }
