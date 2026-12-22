import json
import logging
import os
import re
import uuid
from datetime import date, datetime, timedelta
from typing import Optional, List
from pydantic import BaseModel, Field
from fastapi import APIRouter, Body, Depends, HTTPException, Query, BackgroundTasks, Request
from sqlalchemy import case, func, or_
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, joinedload
from app.constants import SALE_INVENTORY_LINE_TYPES, SALE_LINE_TYPES
from app.database import get_db
from app.auth import get_current_user, has_permission, require_permission
from app.core.tenant_guard import get_tenant_context, scope_query, stamp_tenant
from app.services.capability_service import has_capability
from app.utils.whatsapp_helper import log_and_send_whatsapp
from app.models import (
    AppSetting,
    AdvancePayment,
    Customer,
    ExchangeRecord,
    InvoiceAuditEvent,
    InvoicePayment,
    InventorySerial,
    InventoryItem,
    ProductReservation,
    RefundPayment,
    Return as ReturnCase,
    ReturnItem,
    RepairHistory,
    RepairTicket,
    ReturnRecord,
    Sale,
    SaleItem,
    StockMovement,
    StoreCredit,
    SuspendedPosCart,
    WarrantyRecord,
)
from app.schemas import SaleExchangeIn, SaleIn, SaleReturnIn, SaleVoidIn, QuickAddItemIn
from app.services.advance_service import (
    ADVANCE_NON_APPLICABLE_STATUSES,
    apply_advance_to_invoice,
    record_checkout_payment_balances,
    as_money,
    available_advances_query,
    calc_advance_remaining,
    get_reserved_qty_for_item,
    get_reserved_quantities,
    sync_repair_advance_totals,
    sync_reservation_advance_totals,
)
from app.services.accounting_ledger_service import record_ledger_entry
from app.services.approval_service import consume_approval_request
from app.services.numbering_service import next_number
from app.services.domain_audit_service import assert_accounting_period_open, record_domain_audit
from app.services.instalment_service import invoices_on_time
from app.services.loyalty_service import customer_points
from app.services.money_owed import customer_owes, open_invoice_conditions
from app.services.settings_policy_service import (
    credit_days,
    enforce_credit_limit,
    enforce_pos_checkout_policy,
    enforce_void_refund_policy,
    is_manager_or_higher,
    void_refund_approval_required,
)
from app.services.warranty_service import (
    create_sale_warranty_records,
    ensure_warranty_defaults,
    resolve_sale_item_warranty_days,
    warranty_status_label,
)
from app.services.return_service import (
    RETURN_STATUS_REFUNDED,
    create_return_record as create_return_record_entry,
    get_returned_qty_for_sale_item,
    get_sale_item_max_refund_amount,
    process_return_record as process_return_record_entry,
    return_period_error,
)
from app.services.returns_management_service import (
    get_return_reasons,
    get_return_rules,
    get_returned_qty_for_sale_item as get_all_returned_qty,
    refunded_amount_for_sale,
)
from app.services.till_returns_service import EXCHANGE_EVENT, exchange_event_message
from app.utils.time import business_zone, format_iso_utc, local_day_start, utcnow

router = APIRouter(prefix="/pos", tags=["pos"])
logger = logging.getLogger("istore.api")


class SuspendedCartIn(BaseModel):
    label: str | None = Field(default=None, max_length=120)
    payload: dict


def _serialize_suspended_cart(row: SuspendedPosCart) -> dict:
    payload = dict(row.payload or {})
    payload.update({
        "id": row.id,
        "token": row.token,
        "label": row.label,
        "item_count": row.item_count,
        "cart_total": row.cart_total,
        "created_at": row.created_at.isoformat() if row.created_at else None,
        "server_backed": True,
    })
    return payload


def _normalize_line_type(raw_type: str | None, item_id: int | None) -> str:
    candidate = str(raw_type or "").strip().lower()
    aliases = {
        "product": "product",
        "item": "product",
        "spare_part": "spare_part",
        "spare part": "spare_part",
        "part": "spare_part",
        "labor": "labor",
        "service": "service",
        "discount": "discount",
        "manual_product": "manual_product",
    }
    if candidate in aliases:
        normalized = aliases[candidate]
    else:
        normalized = "product" if item_id else "labor"
    if normalized not in SALE_LINE_TYPES:
        raise HTTPException(status_code=400, detail=f"Invalid line_type '{raw_type}'")
    return normalized


def _invoice_label(sale: Sale) -> str:
    return str(sale.invoice_no or f"INV-{sale.id:05d}")


def _payment_status_from_balance(balance_due: float) -> str:
    if balance_due <= 0:
        return "paid"
    return "partial" if balance_due > 0 else "unpaid"


def _normalize_payment_method_for_ledger(method: str) -> str:
    key = str(method or "").strip().lower()
    aliases = {
        "cash": "cash",
        "card": "card",
        "bank transfer": "bank_transfer",
        "bank_transfer": "bank_transfer",
        "mixed": "mixed",
        "credit": "credit",
    }
    return aliases.get(key, key.replace(" ", "_"))


def _read_settings_state(db: Session) -> dict:
    row = db.query(AppSetting).filter(AppSetting.key == "settings_state_v2").first()
    if not row or not row.value:
        return {}
    try:
        payload = json.loads(row.value)
    except Exception:
        return {}
    return payload if isinstance(payload, dict) else {}


def _business_ops_sales_rules(db: Session) -> dict:
    state = _read_settings_state(db)
    return (((state or {}).get("business_ops") or {}).get("sales_pos_rules") or {})


def _stock_label(available_qty: int) -> str:
    if available_qty <= 0:
        return "Out of Stock"
    if available_qty <= 5:
        return "Low Stock"
    return "Available"


def _inventory_card_payload(row: InventoryItem, reserved_qty: int) -> dict:
    available_qty = int(row.quantity or 0) - int(reserved_qty or 0)
    return {
        "id": row.id,
        "name": row.name,
        "sku": row.sku,
        "barcode": row.barcode,
        "category": row.category,
        "brand": row.brand,
        "model": row.model,
        "image_url": row.image_url,
        "sale_price": float(row.sale_price or 0),
        "cost_price": float(row.cost_price or 0),
        # Keep the POS card self-contained so the renderer does not need a
        # second, general inventory request just for pricing guardrails.
        "max_discount_amount": float(getattr(row, "max_discount_amount", 0) or getattr(row, "max_discount", 0) or 0),
        "max_discount_percent": float(getattr(row, "max_discount_percent", 0) or 0),
        "min_allowed_price": float(getattr(row, "min_allowed_price", 0) or 0),
        "warranty_days": int(row.shop_warranty_days or row.warranty_days or 0),
        "shop_warranty_days": int(row.shop_warranty_days or 0),
        "supplier_warranty_days": int(row.supplier_warranty_days or 0),
        "has_serials": bool(row.has_serials),
        "stock": {
            "on_hand": int(row.quantity or 0),
            "reserved": int(reserved_qty or 0),
            "available": int(available_qty),
            "status": _stock_label(int(available_qty)),
        },
    }


def _log_invoice_event(
    db: Session,
    *,
    sale: Sale,
    event_type: str,
    event_message: str,
    user_id: int | None = None,
) -> None:
    db.add(
        InvoiceAuditEvent(
            invoice_id=int(sale.id),
            event_type=str(event_type),
            event_message=str(event_message),
            user_id=user_id,
        )
    )


class CardPaymentSettings(BaseModel):
    require_reference: bool = False


def _card_payment_setting(db, request):
    org_id, _ = get_tenant_context(request)
    key = f"pos_card_reference_required:{org_id or 1}"
    return key, db.query(AppSetting).filter_by(key=key).first()


@router.get("/card-payment-settings", dependencies=[Depends(require_permission("pos.view"))])
def get_card_payment_settings(request: Request, db: Session = Depends(get_db)):
    _, row = _card_payment_setting(db, request)
    return CardPaymentSettings(require_reference=bool(row and row.value == "true"))


@router.put("/card-payment-settings", dependencies=[Depends(require_permission("settings.edit"))])
def save_card_payment_settings(settings: CardPaymentSettings, request: Request, db: Session = Depends(get_db)):
    key, row = _card_payment_setting(db, request)
    if row is None:
        row = AppSetting(key=key)
        db.add(row)
    row.value = json.dumps(settings.require_reference)
    db.commit()
    return settings


def _receiving_accounts_setting(db, request):
    org_id, _ = get_tenant_context(request)
    key = f"pos_receiving_accounts:{org_id or 1}"
    return key, db.query(AppSetting).filter_by(key=key).first()


@router.get("/receiving-accounts", dependencies=[Depends(require_permission("pos.view"))])
def receiving_accounts(request: Request, db: Session = Depends(get_db)):
    _, row = _receiving_accounts_setting(db, request)
    return json.loads(row.value) if row else []


@router.put("/receiving-accounts", dependencies=[Depends(require_permission("settings.edit"))])
def save_receiving_accounts(accounts: list[dict[str, str]], request: Request, db: Session = Depends(get_db)):
    import re

    cleaned = []
    seen = set()
    for account in accounts:
        account_id = account.get("id", "")
        name = account.get("name", "").strip()
        last_four = account.get("last_four", "")
        if (not re.fullmatch(r"[a-f0-9]{32}", account_id) or account_id in seen
                or not 1 <= len(name) <= 60 or not re.fullmatch(r"[0-9]{4}", last_four)):
            raise HTTPException(status_code=400, detail="Each receiving account needs a unique ID, a name and exactly four digits.")
        seen.add(account_id)
        cleaned.append({"id": account_id, "name": name, "last_four": last_four})
    key, row = _receiving_accounts_setting(db, request)
    if row is None:
        row = AppSetting(key=key)
        db.add(row)
    row.value = json.dumps(cleaned)
    db.commit()
    return cleaned


@router.get('/print-profile', dependencies=[Depends(require_permission("pos.view"))])
def get_pos_print_profile(db: Session = Depends(get_db), _=Depends(get_current_user)):
    row = db.query(AppSetting).filter(AppSetting.key == "print_profile").first()
    if not row or not row.value:
        return {}
    try:
        payload = json.loads(row.value)
    except json.JSONDecodeError:
        return {}
    return payload if isinstance(payload, dict) else {}


@router.get('/sales', dependencies=[Depends(require_permission("pos.view"))])
def sales(
    request: Request,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=100, ge=1, le=2000),
    customer_id: int | None = Query(default=None),
    repair_ticket_id: int | None = Query(default=None),
    payment_status: str | None = Query(default=None),
    invoice_type: str | None = Query(default=None),  # all | sale | return
    date_from: str | None = Query(default=None),
    date_to: str | None = Query(default=None),
    db: Session = Depends(get_db),
    _=Depends(get_current_user),
):
    query = scope_query(db.query(Sale), Sale, request, branch_scoped=True)
    if customer_id:
        query = query.filter(Sale.customer_id == int(customer_id))
    if repair_ticket_id:
        query = query.filter(Sale.repair_ticket_id == int(repair_ticket_id))
    if payment_status and str(payment_status).lower() != "all":
        query = query.filter(Sale.payment_status == str(payment_status).strip().lower())
    if invoice_type:
        key = str(invoice_type).strip().lower()
        if key == "sale":
            query = query.filter(Sale.is_return == False)  # noqa: E712
        elif key == "return":
            query = query.filter(Sale.is_return == True)  # noqa: E712
    if date_from:
        try:
            query = query.filter(Sale.created_at >= datetime.fromisoformat(str(date_from)))
        except Exception:
            pass
    if date_to:
        try:
            query = query.filter(Sale.created_at <= datetime.fromisoformat(str(date_to)))
        except Exception:
            pass
    rows = (
        query.order_by(Sale.created_at.desc(), Sale.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
        .all()
    )
    return [
        {
            "id": s.id,
            "invoice_no": _invoice_label(s),
            "customer_id": s.customer_id,
            "repair_ticket_id": s.repair_ticket_id,
            "subtotal": s.subtotal,
            "discount_amount": s.discount_amount,
            "tax_amount": s.tax_amount,
            "total": s.total,
            "amount_paid": float(s.amount_paid or 0),
            "balance_due": float(s.balance_due or 0),
            "payment_status": s.payment_status,
            "is_return": s.is_return,
            "original_sale_id": s.original_sale_id,
            "payment_method": s.payment_method,
            "paid": s.paid,
            "is_voided": s.is_voided,
            "void_reason": s.void_reason,
            "created_at": format_iso_utc(s.created_at)
        } for s in rows
    ]


INVOICE_VIEWS = {
    "all": lambda: [],
    "paid": lambda: [Sale.is_return.is_(False), Sale.is_voided.is_(False), func.coalesce(Sale.balance_due, 0) <= 0],
    "owing": lambda: [Sale.is_return.is_(False), Sale.is_voided.is_(False), Sale.balance_due > 0],
    "overdue": lambda: open_invoice_conditions(),
    "refunds": lambda: [Sale.is_return.is_(True)],
    "voided": lambda: [Sale.is_voided.is_(True)],
}


@router.get("/invoices", dependencies=[Depends(require_permission("pos.view"))])
def list_invoices(
    request: Request,
    q: str = Query(default="", max_length=100),
    view: str = Query(default="all", pattern="^(all|paid|owing|overdue|refunds|voided)$"),
    payment_method: str = Query(default="", max_length=40),
    date_from: date | None = None,
    date_to: date | None = None,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=25, ge=1, le=200),
    db: Session = Depends(get_db),
):
    """Searchable invoice list with totals for everything that matches, not only the page shown."""
    query = scope_query(db.query(Sale), Sale, request, branch_scoped=True).filter(Sale.is_deleted.is_(False))
    zone = business_zone(db, get_tenant_context(request)[0])
    if date_from:
        query = query.filter(Sale.created_at >= local_day_start(date_from, zone))
    if date_to:
        query = query.filter(Sale.created_at < local_day_start(date_to + timedelta(days=1), zone))
    if payment_method:
        query = query.filter(func.lower(Sale.payment_method) == payment_method.strip().lower())
    text = q.strip()
    if text:
        query = query.outerjoin(Customer, Customer.id == Sale.customer_id).filter(or_(
            Sale.invoice_no.icontains(text, autoescape=True),
            Customer.name.icontains(text, autoescape=True),
            Customer.phone.icontains(text, autoescape=True),
        ))

    days_to_pay = credit_days(db)
    late_before = utcnow() - timedelta(days=days_to_pay)
    on_time = invoices_on_time(db, request)  # an instalment plan that is kept is not overdue

    def conditions(name: str) -> list:
        return [*INVOICE_VIEWS[name](), *([Sale.created_at < late_before, Sale.id.notin_(on_time)] if name == "overdue" else [])]

    counts = {name: query.filter(*conditions(name)).count() for name in INVOICE_VIEWS}
    query = query.filter(*conditions(view))
    active = query.filter(Sale.is_voided.is_(False))
    sold, owing = active.filter(Sale.is_return.is_(False)).with_entities(
        func.coalesce(func.sum(Sale.total), 0), func.coalesce(func.sum(Sale.balance_due), 0),
    ).one()
    refunded = active.filter(Sale.is_return.is_(True)).with_entities(
        func.coalesce(func.sum(func.abs(Sale.total)), 0),
    ).scalar()

    rows = (
        query.options(joinedload(Sale.customer), joinedload(Sale.creator))
        .order_by(Sale.created_at.desc(), Sale.id.desc())
        .offset((page - 1) * page_size).limit(page_size).all()
    )
    item_counts = dict(
        db.query(SaleItem.sale_id, func.count(SaleItem.id))
        .filter(SaleItem.sale_id.in_([row.id for row in rows])).group_by(SaleItem.sale_id).all()
    ) if rows else {}
    return {
        "items": [
            {
                "id": row.id,
                "invoice_no": _invoice_label(row),
                "created_at": format_iso_utc(row.created_at),
                "customer_id": row.customer_id,
                "customer_name": row.customer.name if row.customer else None,
                "customer_phone": row.customer.phone if row.customer else None,
                "staff": (row.creator.full_name or row.creator.username) if row.creator else None,
                "item_count": item_counts.get(row.id, 0),
                "payment_method": row.payment_method,
                "total": float(row.total or 0),
                "balance_due": float(row.balance_due or 0),
                "due_date": format_iso_utc(row.created_at + timedelta(days=days_to_pay)),
                "is_overdue": bool(
                    not row.is_voided and not row.is_return and (row.balance_due or 0) > 0 and row.created_at < late_before and row.id not in on_time
                ),
                "invoice_status": row.invoice_status,
                "is_return": bool(row.is_return),
                "is_voided": bool(row.is_voided),
                "original_sale_id": row.original_sale_id,
            }
            for row in rows
        ],
        "total": counts[view],
        "page": page,
        "page_size": page_size,
        "counts": counts,
        "summary": {"sold": float(sold), "refunded": float(refunded or 0), "owing": float(owing)},
    }


@router.get('/sales/{sale_id}', dependencies=[Depends(require_permission("pos.view"))])
def get_sale(sale_id: int, request: Request, db: Session = Depends(get_db), _=Depends(get_current_user)):
    sale = scope_query(db.query(Sale), Sale, request, branch_scoped=True).filter(
        Sale.id == sale_id, Sale.is_deleted.is_(False),
    ).first()
    if not sale:
        raise HTTPException(status_code=404, detail="Sale not found")

    items = db.query(SaleItem).filter(SaleItem.sale_id == sale_id).all()
    # Join with inventory to get names
    res_items = []
    for si in items:
        inv = None
        if si.item_id:
            inv = db.query(InventoryItem).filter(InventoryItem.id == si.item_id).first()
        sold_qty = max(0, int(si.quantity or 0))
        already_returned_qty = get_returned_qty_for_sale_item(db, si.id)
        res_items.append({
            "sale_item_id": si.id,
            "item_id": si.item_id,
            "line_type": si.line_type,
            "description": si.description,
            "name": (inv.name if inv else (si.description or "Line Item")),
            "item_code": ((inv.sku or inv.barcode) if inv else None),
            "serial_number": si.serial_number,
            "quantity": si.quantity,
            "price": si.price,
            "original_unit_price": float(si.price or 0) + float(si.discount_amount or 0) / (float(si.quantity or 0) or 1),
            "discount_amount": float(si.discount_amount or 0),
            "line_total": round(float(si.quantity or 0) * float(si.price or 0), 2),
            "warranty_days": si.warranty_days,
            "already_returned_qty": already_returned_qty,
            "returnable_qty": max(0, sold_qty - already_returned_qty),
        })

    customer = None
    if sale.customer_id:
        customer = db.query(Customer).filter(Customer.id == sale.customer_id).first()
    linked_repair = None
    if sale.repair_ticket_id:
        linked_repair = db.query(RepairTicket).filter(RepairTicket.id == sale.repair_ticket_id).first()

    warranties = (
        db.query(WarrantyRecord)
        .filter(WarrantyRecord.invoice_id == sale.id)
        .order_by(WarrantyRecord.created_at.asc())
        .all()
    )

    warranty_payload = [
        {
            "record_id": row.id,
            "warranty_id": row.warranty_code,
            "item_name": row.product_or_service_name,
            "warranty_type": row.warranty_type,
            "warranty_days": row.warranty_days,
            "start_date": row.start_date.isoformat() if row.start_date else None,
            "end_date": row.end_date.isoformat() if row.end_date else None,
            "status": row.status,
            "serial_number": row.serial_number,
        }
        for row in warranties
    ]
    return_rows = (
        db.query(ReturnRecord)
        .filter(ReturnRecord.original_sale_id == sale.id)
        .order_by(ReturnRecord.created_at.desc())
        .all()
    )
    legacy_return_payload = [
        {
            "source": "legacy",
            "return_id": row.return_code,
            "return_type": row.return_type,
            "product_name": row.product_name,
            "quantity": row.quantity,
            "status": row.decision_status,
            "refund_amount": row.refund_amount,
            "created_at": format_iso_utc(row.created_at),
        }
        for row in return_rows
    ]

    v2_rows = (
        db.query(ReturnCase)
        .filter(ReturnCase.original_invoice_id == sale.id)
        .order_by(ReturnCase.created_at.desc())
        .all()
    )
    v2_item_rows = (
        db.query(ReturnItem)
        .filter(ReturnItem.return_id.in_([row.id for row in v2_rows]))
        .all()
        if v2_rows
        else []
    )
    v2_item_map: dict[int, list[ReturnItem]] = {}
    for item_row in v2_item_rows:
        v2_item_map.setdefault(int(item_row.return_id), []).append(item_row)
    v2_return_payload = []
    for row in v2_rows:
        item_rows = v2_item_map.get(int(row.id), [])
        product_names = []
        for item_row in item_rows:
            inv = db.query(InventoryItem).filter(InventoryItem.id == item_row.product_id).first()
            if inv:
                product_names.append(inv.name)
        v2_return_payload.append(
            {
                "source": "v2",
                "return_id": row.return_number,
                "return_type": row.return_type,
                "product_name": ", ".join(product_names) if product_names else None,
                "quantity": int(sum(int(item.quantity or 0) for item in item_rows)),
                "status": row.decision_status,
                "refund_amount": float(row.refund_amount or 0),
                "store_credit_amount": float(row.store_credit_amount or 0),
                "refund_status": row.refund_status,
                "created_at": format_iso_utc(row.created_at),
            }
        )

    return_payload = sorted(
        legacy_return_payload + v2_return_payload,
        key=lambda row: row.get("created_at") or "",
        reverse=True,
    )

    return {
        "id": sale.id,
        "invoice_no": _invoice_label(sale),
        "customer_id": sale.customer_id,
        "repair_ticket_id": sale.repair_ticket_id,
        "repair_ticket_no": linked_repair.ticket_no if linked_repair else None,
        "repair_device_model": linked_repair.device_model if linked_repair else None,
        "repair_device_imei": linked_repair.imei if linked_repair else None,
        "customer_name": customer.name if customer else "Walk-in",
        "customer_phone": customer.phone if customer else None,
        "customer_email": customer.email if customer else None,
        "customer_address": customer.address if customer else None,
        "subtotal": sale.subtotal,
        "discount_amount": sale.discount_amount,
        "tax_amount": sale.tax_amount,
        "total": sale.total,
        "amount_paid": float(sale.amount_paid or 0),
        "balance_due": float(sale.balance_due or 0),
        "due_date": format_iso_utc(sale.created_at + timedelta(days=credit_days(db))) if sale.created_at else None,
        "payment_status": sale.payment_status,
        "is_return": sale.is_return,
        "original_sale_id": sale.original_sale_id,
        "payment_method": sale.payment_method,
        "cash_amount": sale.cash_amount,
        "card_amount": sale.card_amount,
        "paid": sale.paid,
        "is_voided": sale.is_voided,
        "void_reason": sale.void_reason,
        "created_at": format_iso_utc(sale.created_at),
        "lines": res_items,
        "warranty_records": warranty_payload,
        "return_history": return_payload,
    }


@router.get('/recent-transactions', dependencies=[Depends(require_permission("pos.view"))])
def recent_transactions(
    request: Request,
    limit: int = Query(default=25, ge=1, le=200),
    db: Session = Depends(get_db),
    _=Depends(get_current_user),
):
    query = db.query(Sale)
    query = scope_query(query, Sale, request)
    rows = (
        query
        .order_by(Sale.created_at.desc(), Sale.id.desc())
        .limit(int(limit))
        .all()
    )
    return [
        {
            "id": row.id,
            "invoice_number": _invoice_label(row),
            "invoice_type": row.invoice_type or ("repair_invoice" if row.repair_ticket_id else "product_sale"),
            "customer_id": row.customer_id,
            "repair_ticket_id": row.repair_ticket_id,
            "reservation_id": row.reservation_id,
            "grand_total": float(row.total or 0),
            "paid_total": float(row.amount_paid or 0),
            "balance_due": float(row.balance_due or 0),
            "payment_status": row.payment_status,
            "invoice_status": row.invoice_status or ("voided" if row.is_voided else "finalized"),
            "payment_method": row.payment_method,
            "created_at": format_iso_utc(row.created_at),
        }
        for row in rows
    ]


@router.get('/product-search', dependencies=[Depends(require_permission("pos.view"))])
def pos_product_search(
    request: Request,
    q: str = Query(default="", min_length=0),
    category: str | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=250),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
    _=Depends(get_current_user),
):
    query = scope_query(db.query(InventoryItem), InventoryItem, request, branch_scoped=True)
    query = query.filter(InventoryItem.is_deleted.is_(False))
    term = str(q or "").strip()
    if term:
        query = query.filter(
            (InventoryItem.name.icontains(term, autoescape=True))
            | (InventoryItem.sku.icontains(term, autoescape=True))
            | (InventoryItem.barcode.icontains(term, autoescape=True))
            | (InventoryItem.brand.icontains(term, autoescape=True))
            | (InventoryItem.model.icontains(term, autoescape=True))
        )
        token = term.lower()
        relevance = case(
            ((func.lower(InventoryItem.sku) == token) | (func.lower(InventoryItem.barcode) == token), 0),
            (InventoryItem.name.istartswith(term, autoescape=True) | InventoryItem.sku.istartswith(term, autoescape=True), 1),
            (InventoryItem.name.icontains(term, autoescape=True) | InventoryItem.sku.icontains(term, autoescape=True), 2),
            (InventoryItem.barcode.icontains(term, autoescape=True), 3),
            else_=4,
        )
        query = query.order_by(relevance)
    if category and str(category).strip().lower() != "all":
        query = query.filter(func.lower(InventoryItem.category) == str(category).strip().lower())
    rows = (
        query.order_by(InventoryItem.name.asc(), InventoryItem.id.asc())
        .offset(int(offset))
        .limit(int(limit))
        .all()
    )
    reserved = get_reserved_quantities(db, [row.id for row in rows])
    return [_inventory_card_payload(row, reserved.get(row.id, 0)) for row in rows]


@router.get('/barcode/{barcode}', dependencies=[Depends(require_permission("pos.view"))])
def pos_barcode_lookup(
    barcode: str,
    request: Request,
    db: Session = Depends(get_db),
    _=Depends(get_current_user),
):
    token = str(barcode or "").strip()
    if not token:
        raise HTTPException(status_code=400, detail="Barcode is required")
    
    # Check for Embedded Weigh-Scale Barcode (EAN-13 Type 2 prefix: 20-25, 28, 29)
    is_scale_barcode = False
    scale_weight = None
    item_code_candidate = None
    if len(token) == 13 and token[:2] in {"20", "21", "22", "23", "24", "25", "28", "29"} and token.isdigit():
        item_code_candidate = token[2:7]
        try:
            scale_weight = round(int(token[7:12]) / 1000.0, 3)
            is_scale_barcode = True
        except Exception:
            scale_weight = None

    row = (
        scope_query(db.query(InventoryItem), InventoryItem, request, branch_scoped=True)
        .filter(
            InventoryItem.is_deleted == False,  # noqa: E712
            ((InventoryItem.barcode == token) | (InventoryItem.sku == token)),
        )
        .first()
    )
    if not row and is_scale_barcode and item_code_candidate:
        row = (
            scope_query(db.query(InventoryItem), InventoryItem, request, branch_scoped=True)
            .filter(
                InventoryItem.is_deleted == False,  # noqa: E712
                ((InventoryItem.sku == item_code_candidate) | (InventoryItem.barcode == item_code_candidate) | (InventoryItem.sku.ilike(f"%{item_code_candidate}%"))),
            )
            .first()
        )
    if not row:
        row = (
            scope_query(db.query(InventoryItem), InventoryItem, request, branch_scoped=True)
            .filter(
                InventoryItem.is_deleted == False,  # noqa: E712
                ((InventoryItem.barcode.ilike(token)) | (InventoryItem.sku.ilike(token))),
            )
            .first()
        )
    if not row:
        raise HTTPException(status_code=404, detail="Product not found for barcode/SKU")
    card = _inventory_card_payload(row, get_reserved_qty_for_item(db, row.id))
    if is_scale_barcode and scale_weight is not None:
        card["detected_weight"] = scale_weight
        card["detected_qty"] = scale_weight
        card["is_scale_scan"] = True
    return card


@router.get('/customer/{customer_id}/available-credits', dependencies=[Depends(require_permission("pos.view"))])
def pos_customer_available_credits(
    request: Request,
    customer_id: int,
    db: Session = Depends(get_db),
    _=Depends(get_current_user),
):
    customer_row = scope_query(db.query(Customer), Customer, request).filter(Customer.id == int(customer_id), Customer.is_deleted.is_(False)).first()
    if not customer_row:
        raise HTTPException(status_code=404, detail="Customer not found")
    rows = (
        scope_query(db.query(StoreCredit), StoreCredit, request)
        .filter(
            StoreCredit.customer_id == int(customer_id),
            StoreCredit.status.in_(["active", "used"]),
            StoreCredit.remaining_amount > 0,
        )
        .order_by(StoreCredit.created_at.asc(), StoreCredit.id.asc())
        .all()
    )
    return {
        "customer_id": int(customer_id),
        "outstanding_balance": round(customer_owes(scope_query(db.query(Sale), Sale, request), int(customer_id)), 2),
        "total_available": round(sum(float(row.remaining_amount or 0) for row in rows), 2),
        "loyalty": customer_points(db, request, int(customer_id)),
        "rows": [
            {
                "id": row.id,
                "credit_number": row.credit_number,
                "amount": float(row.amount or 0),
                "remaining_amount": float(row.remaining_amount or 0),
                "status": row.status,
                "expiry_date": row.expiry_date.isoformat() if row.expiry_date else None,
                "created_at": row.created_at.isoformat() if row.created_at else None,
            }
            for row in rows
        ],
    }


@router.get('/customer/{customer_id}/available-advances', dependencies=[Depends(require_permission("pos.apply_advance"))])
def pos_customer_available_advances(
    customer_id: int,
    repair_ticket_id: int | None = Query(default=None),
    reservation_id: int | None = Query(default=None),
    db: Session = Depends(get_db),
    _=Depends(get_current_user),
):
    rows = available_advances_query(
        db=db,
        customer_id=int(customer_id),
        repair_ticket_id=repair_ticket_id,
        reservation_id=reservation_id,
    )
    return [
        {
            "id": row.id,
            "advance_number": row.advance_number,
            "advance_type": row.advance_type,
            "amount": as_money(row.amount),
            "applied_amount": as_money(row.applied_amount),
            "refunded_amount": as_money(row.refunded_amount),
            "remaining_amount": calc_advance_remaining(row),
            "payment_method": row.payment_method,
            "payment_date": row.payment_date.isoformat() if row.payment_date else None,
            "repair_ticket_id": row.repair_ticket_id,
            "reservation_id": row.reservation_id,
        }
        for row in rows
    ]


@router.get('/available-advances', dependencies=[Depends(require_permission("pos.apply_advance"))])
def get_available_advances_for_checkout(
    customer_id: int,
    repair_ticket_id: int | None = Query(default=None),
    reservation_id: int | None = Query(default=None),
    db: Session = Depends(get_db),
    _=Depends(get_current_user),
):
    customer = db.query(Customer).filter(Customer.id == int(customer_id), Customer.is_deleted == False).first()  # noqa: E712
    if not customer:
        raise HTTPException(status_code=404, detail="Customer not found")
    rows = available_advances_query(
        db=db,
        customer_id=int(customer_id),
        repair_ticket_id=repair_ticket_id,
        reservation_id=reservation_id,
    )
    payload = []
    for row in rows:
        payload.append(
            {
                "id": row.id,
                "advance_number": row.advance_number,
                "advance_type": row.advance_type,
                "amount": as_money(row.amount),
                "applied_amount": as_money(row.applied_amount),
                "refunded_amount": as_money(row.refunded_amount),
                "remaining_amount": calc_advance_remaining(row),
                "payment_method": row.payment_method,
                "payment_date": row.payment_date.isoformat() if row.payment_date else None,
                "repair_ticket_id": row.repair_ticket_id,
                "reservation_id": row.reservation_id,
            }
        )
    return payload


@router.get('/suspended-carts', dependencies=[Depends(require_permission("pos.view"))])
def list_suspended_carts(
    request: Request,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    rows = (
        scope_query(db.query(SuspendedPosCart), SuspendedPosCart, request, branch_scoped=True)
        .filter(
            SuspendedPosCart.created_by == current_user.id,
            SuspendedPosCart.is_deleted == False,  # noqa: E712
        )
        .order_by(SuspendedPosCart.updated_at.desc(), SuspendedPosCart.id.desc())
        .limit(100)
        .all()
    )
    return [_serialize_suspended_cart(row) for row in rows]


@router.post('/suspended-carts', dependencies=[Depends(require_permission("pos.checkout"))])
def create_suspended_cart(
    payload: SuspendedCartIn,
    request: Request,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    cart = payload.payload.get("cart")
    if not isinstance(cart, list) or not cart:
        raise HTTPException(status_code=400, detail="A suspended cart must contain at least one item")
    if len(cart) > 500:
        raise HTTPException(status_code=400, detail="A suspended cart cannot contain more than 500 lines")

    token = f"SUSP-{uuid.uuid4().hex[:8].upper()}"
    cart_total = 0.0
    for line in cart:
        if not isinstance(line, dict):
            raise HTTPException(status_code=400, detail="Invalid suspended cart line")
        cart_total += max(0.0, float(line.get("quantity") or 0)) * max(0.0, float(line.get("price") or 0))

    row = SuspendedPosCart(
        token=token,
        label=(payload.label or "").strip() or None,
        payload=payload.payload,
        item_count=len(cart),
        cart_total=round(cart_total, 2),
        created_by=current_user.id,
    )
    stamp_tenant(row, request)
    db.add(row)
    db.commit()
    db.refresh(row)
    return _serialize_suspended_cart(row)


@router.delete('/suspended-carts/{cart_id}', dependencies=[Depends(require_permission("pos.checkout"))])
def delete_suspended_cart(
    cart_id: int,
    request: Request,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    row = (
        scope_query(db.query(SuspendedPosCart), SuspendedPosCart, request, branch_scoped=True)
        .filter(
            SuspendedPosCart.id == cart_id,
            SuspendedPosCart.created_by == current_user.id,
            SuspendedPosCart.is_deleted == False,  # noqa: E712
        )
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="Suspended cart not found")
    row.is_deleted = True
    row.deleted_at = utcnow()
    db.commit()
    return {"success": True, "id": cart_id}


@router.post('/checkout', dependencies=[Depends(require_permission("pos.checkout"))])
def checkout(payload: SaleIn, request: Request, background_tasks: BackgroundTasks, db: Session = Depends(get_db), current_user=Depends(get_current_user)):
    return _submit_checkout(payload, request, background_tasks, db, current_user)


def _find_submitted_checkout(db, request, user, reference):
    if not reference:
        return None
    sale = scope_query(db.query(Sale), Sale, request, branch_scoped=True).filter(
        Sale.checkout_reference == reference,
        Sale.created_by == user.id,
    ).first()
    if not sale:
        return None
    return {
        "id": sale.id,
        "sale_id": sale.id,
        "invoice_no": _invoice_label(sale),
        "total": sale.total,
        "amount_paid": sale.amount_paid,
        "balance_due": sale.balance_due,
        "payment_method": sale.payment_method,
        "created_at": format_iso_utc(sale.created_at),
        "recovered_checkout": True,
    }


@router.get("/checkout/status/{reference}", dependencies=[Depends(require_permission("pos.view"))])
def checkout_status(reference: str, request: Request, db: Session = Depends(get_db), current_user=Depends(get_current_user)):
    return {"sale": _find_submitted_checkout(db, request, current_user, reference)}


def _submit_checkout(payload, request, background_tasks, db, current_user, *, offline_invoice_no=None):
    if payload.repair_ticket_id and not has_permission(db, current_user, "pos.repair_billing"):
        raise HTTPException(status_code=403, detail="Repair billing permission is required")
    if payload.reservation_id and not has_permission(db, current_user, "pos.reservation_billing"):
        raise HTTPException(status_code=403, detail="Reservation billing permission is required")

    existing = _find_submitted_checkout(db, request, current_user, payload.checkout_reference)
    if existing:
        return existing
    try:
        return _checkout(payload, request, background_tasks, db, current_user, offline_invoice_no=offline_invoice_no)
    except IntegrityError:
        db.rollback()
        existing = _find_submitted_checkout(db, request, current_user, payload.checkout_reference)
        if existing:
            return existing
        raise


def _checkout(
    payload, request, background_tasks, db, current_user, *, offline_invoice_no=None, warranty_defaults_ready=False
):
    # ensure_warranty_defaults commits, so a caller with unsaved work must run it first.
    if not warranty_defaults_ready:
        ensure_warranty_defaults(db)
    assert_accounting_period_open(db, when=utcnow(), action="create sale")
    sales_rules = _business_ops_sales_rules(db)
    org_id = current_user.organization_id if current_user else None

    linked_repair = None
    if payload.repair_ticket_id:
        if not has_capability(db, org_id, "repairs_management"):
            raise HTTPException(status_code=403, detail="Repairs capability is not licensed for this organization")
        linked_repair = scope_query(db.query(RepairTicket), RepairTicket, request, branch_scoped=True).filter(
            RepairTicket.id == payload.repair_ticket_id,
        ).first()
        if not linked_repair:
            raise HTTPException(status_code=404, detail="Repair ticket not found")

    linked_reservation = None
    if payload.reservation_id:
        linked_reservation = scope_query(db.query(ProductReservation), ProductReservation, request, branch_scoped=True).filter(
            ProductReservation.id == payload.reservation_id,
        ).first()
        if not linked_reservation:
            raise HTTPException(status_code=404, detail="Product reservation not found")
        if payload.customer_id and int(linked_reservation.customer_id or 0) != int(payload.customer_id):
            raise HTTPException(status_code=400, detail="Selected customer does not match reservation customer")
        if not payload.customer_id:
            payload.customer_id = int(linked_reservation.customer_id)

    if not payload.lines:
        raise HTTPException(status_code=400, detail="At least one cart line is required")

    normalized_lines = []
    subtotal = 0.0
    item_discount_total = 0.0
    max_allowed_discount_total = 0.0
    for line in payload.lines:
        qty = float(line.quantity or 0)
        if qty <= 0:
            raise HTTPException(status_code=400, detail="Line quantity must be positive")
        if qty % 1 != 0:
            if not (has_capability(db, org_id, "decimal_quantities") or has_capability(db, org_id, "weighted_products")):
                raise HTTPException(status_code=403, detail="Decimal quantities are not licensed for this organization")
        if line.serial_number:
            if not (has_capability(db, org_id, "imei_tracking") or has_capability(db, org_id, "serial_tracking")):
                raise HTTPException(status_code=403, detail="Serial / IMEI tracking is not licensed for this organization")
        line_type = _normalize_line_type(getattr(line, "line_type", None), line.item_id)
        unit_discount = as_money(line.unit_discount)
        price = float(line.price or 0) + unit_discount
        item = None
        if line_type in SALE_INVENTORY_LINE_TYPES:
            item = (
                scope_query(db.query(InventoryItem), InventoryItem, request, branch_scoped=True)
                .filter(InventoryItem.id == line.item_id, InventoryItem.is_deleted == False)  # noqa: E712
                .first()
            )
            if not item:
                raise HTTPException(status_code=404, detail=f"Inventory item not found: {line.item_id}")
            price_floor = max(float(item.cost_price or 0), float(item.min_allowed_price or 0))
            if price + 0.001 < price_floor:
                raise HTTPException(
                    status_code=400,
                    detail=f"Price for {item.name} is below the allowed floor of LKR {price_floor:.2f}",
                )
        gross = as_money(qty * price)
        line_discount = as_money(qty * unit_discount)
        allowed = 0.0
        if gross > 0 and line_type != "discount":
            per_amount = float(item.max_discount_amount or 0) if item else 0
            per_pct = float(item.max_discount_percent or 0) if item else 0
            minimum = float(item.min_allowed_price or 0) if item else 0
            allowed = min(per_amount, gross) if per_amount > 0 else (
                gross * per_pct / 100 if per_pct > 0 else
                max(0, gross - minimum * qty) if minimum > 0 else gross * 0.35
            )
            if item:
                allowed = max(0, min(allowed, gross - price_floor * qty))
        if unit_discount > 0:
            if not item:
                raise HTTPException(status_code=400, detail="Item discounts require an inventory product.")
            if line_discount > allowed + 0.001 or price - unit_discount + 0.001 < price_floor:
                raise HTTPException(status_code=400, detail=f"Item discount exceeds the allowed limit for {item.name}.")
        item_discount_total += line_discount
        max_allowed_discount_total += allowed
        net_price = float(line.price or 0)
        subtotal += -abs(qty * net_price) if line_type == "discount" else as_money(qty * net_price)
        normalized_lines.append({
            "line": line, "line_type": line_type, "quantity": qty,
            "price": net_price, "original_price": price, "line_discount": line_discount,
        })

    subtotal = round(float(subtotal or 0), 2)
    order_discount = float(payload.discount_amount or 0)
    if order_discount < 0 or order_discount > subtotal + 0.001:
        raise HTTPException(status_code=400, detail="Order discount must be between zero and the subtotal.")
    total = round(max(0.0, subtotal - order_discount + float(payload.tax_amount or 0)), 2)
    allow_freebie = bool(((sales_rules or {}).get("allow_freebie_invoice", False)))
    if total <= 0 and not allow_freebie:
        raise HTTPException(status_code=400, detail="Zero/negative total invoice is not allowed by policy")

    enforce_pos_checkout_policy(
        db,
        user=current_user,
        customer_id=payload.customer_id,
        paid=bool(payload.paid),
        discount_amount=order_discount + item_discount_total,
        subtotal=subtotal + item_discount_total,
        total=float(total or 0),
        lines=payload.lines,
    )

    # Final enforcement: reject if requested discount exceeds aggregated per-item allowances
    requested_discount = order_discount + item_discount_total
    # Allow tiny floating rounding tolerance
    if requested_discount > max_allowed_discount_total + 0.001:
        raise HTTPException(status_code=400, detail=f"Requested discount exceeds allowed maximum LKR {round(max_allowed_discount_total,2)}")

    applied_advances: list[tuple[AdvancePayment, float]] = []
    applied_advance_total = 0.0
    if payload.customer_id:
        remaining_to_cover = as_money(total)
        if payload.applied_advances:
            for line in payload.applied_advances:
                if remaining_to_cover <= 0:
                    break
                advance = (
                    db.query(AdvancePayment)
                    .filter(AdvancePayment.id == int(line.advance_payment_id), AdvancePayment.is_deleted == False)  # noqa: E712
                    .first()
                )
                if not advance:
                    raise HTTPException(status_code=404, detail=f"Advance payment not found: {line.advance_payment_id}")
                if int(advance.customer_id or 0) != int(payload.customer_id or 0):
                    raise HTTPException(status_code=400, detail=f"Advance {advance.advance_number} belongs to another customer")
                if str(advance.status or "").lower() in ADVANCE_NON_APPLICABLE_STATUSES:
                    raise HTTPException(status_code=400, detail=f"Advance {advance.advance_number} is not available")
                if payload.repair_ticket_id and advance.repair_ticket_id not in {None, int(payload.repair_ticket_id)}:
                    raise HTTPException(status_code=400, detail=f"Advance {advance.advance_number} is linked to another repair ticket")
                if payload.reservation_id and advance.reservation_id not in {None, int(payload.reservation_id)}:
                    raise HTTPException(status_code=400, detail=f"Advance {advance.advance_number} is linked to another reservation")

                max_apply = min(calc_advance_remaining(advance), remaining_to_cover)
                requested = as_money(line.amount)
                if requested <= 0:
                    continue
                amount_to_apply = as_money(min(requested, max_apply))
                if amount_to_apply <= 0:
                    continue
                applied_advances.append((advance, amount_to_apply))
                applied_advance_total = as_money(applied_advance_total + amount_to_apply)
                remaining_to_cover = as_money(max(0.0, remaining_to_cover - amount_to_apply))
        elif payload.auto_apply_advances:
            available_rows = available_advances_query(
                db=db,
                customer_id=int(payload.customer_id),
                repair_ticket_id=payload.repair_ticket_id,
                reservation_id=payload.reservation_id,
            )
            for advance in available_rows:
                if remaining_to_cover <= 0:
                    break
                amount_to_apply = as_money(min(calc_advance_remaining(advance), remaining_to_cover))
                if amount_to_apply <= 0:
                    continue
                applied_advances.append((advance, amount_to_apply))
                applied_advance_total = as_money(applied_advance_total + amount_to_apply)
                remaining_to_cover = as_money(max(0.0, remaining_to_cover - amount_to_apply))

    amount_due_after_advances = as_money(max(0.0, total - applied_advance_total))
    cash_amount = as_money(payload.cash_amount)
    card_amount = as_money(payload.card_amount)
    bank_transfer_amount = as_money(getattr(payload, "bank_transfer_amount", 0) or 0)
    method_key = str(payload.payment_method or "").strip().lower().replace(" ", "_")
    if method_key == "storecredit":
        method_key = "store_credit"

    applied_store_credits: list[tuple[StoreCredit, float]] = []
    applied_store_credit_total = 0.0
    if payload.applied_store_credits or method_key == "store_credit":
        if not payload.customer_id:
            raise HTTPException(status_code=400, detail="Customer is required when applying store credit")
        credit_rows = (
            db.query(StoreCredit)
            .filter(
                StoreCredit.customer_id == int(payload.customer_id),
                StoreCredit.status.in_(["active", "used"]),
                StoreCredit.remaining_amount > 0,
            )
            .order_by(StoreCredit.created_at.asc(), StoreCredit.id.asc())
            .all()
        )
        credit_by_id = {int(row.id): row for row in credit_rows}
        remaining_credit_target = as_money(amount_due_after_advances)
        if payload.applied_store_credits:
            for line in payload.applied_store_credits:
                if remaining_credit_target <= 0:
                    break
                credit = credit_by_id.get(int(line.store_credit_id))
                if not credit:
                    raise HTTPException(
                        status_code=404,
                        detail=f"Store credit not found for customer: {line.store_credit_id}",
                    )
                if credit.expiry_date and credit.expiry_date < utcnow():
                    credit.status = "expired"
                    raise HTTPException(status_code=400, detail=f"Store credit {credit.credit_number} has expired")
                remaining = as_money(credit.remaining_amount)
                requested = as_money(line.amount)
                if requested <= 0 or remaining <= 0:
                    continue
                amount_to_apply = as_money(min(requested, remaining, remaining_credit_target))
                if amount_to_apply <= 0:
                    continue
                applied_store_credits.append((credit, amount_to_apply))
                applied_store_credit_total = as_money(applied_store_credit_total + amount_to_apply)
                remaining_credit_target = as_money(max(0.0, remaining_credit_target - amount_to_apply))
        else:
            for credit in credit_rows:
                if remaining_credit_target <= 0:
                    break
                if credit.expiry_date and credit.expiry_date < utcnow():
                    credit.status = "expired"
                    continue
                remaining = as_money(credit.remaining_amount)
                if remaining <= 0:
                    continue
                amount_to_apply = as_money(min(remaining, remaining_credit_target))
                if amount_to_apply <= 0:
                    continue
                applied_store_credits.append((credit, amount_to_apply))
                applied_store_credit_total = as_money(applied_store_credit_total + amount_to_apply)
                remaining_credit_target = as_money(max(0.0, remaining_credit_target - amount_to_apply))
        if method_key == "store_credit" and applied_store_credit_total <= 0:
            raise HTTPException(status_code=400, detail="No usable store credit found for this customer")

    amount_due_after_store_credits = as_money(max(0.0, amount_due_after_advances - applied_store_credit_total))
    if method_key == "mixed" and not bool((sales_rules or {}).get("allow_split_payments", True)):
        raise HTTPException(status_code=403, detail="Split payments are disabled by policy")
    if method_key == "cash" and bool(payload.paid):
        cash_amount = amount_due_after_store_credits
        card_amount = 0.0
        bank_transfer_amount = 0.0
    if method_key == "card" and bool(payload.paid):
        card_amount = amount_due_after_store_credits
        cash_amount = 0.0
        bank_transfer_amount = 0.0
    if method_key == "bank_transfer" and bool(payload.paid):
        bank_transfer_amount = amount_due_after_store_credits
        cash_amount = 0.0
        card_amount = 0.0
    card_reference = (payload.card_reference or "").strip()
    transfer_reference = (payload.transfer_reference or "").strip()
    transfer_account = (payload.transfer_account or "").strip()
    if payload.transfer_account_id:
        selected_account = next((account for account in receiving_accounts(request, db)
                                 if account["id"] == payload.transfer_account_id), None)
        if selected_account is None:
            raise HTTPException(status_code=400, detail="Select an available receiving business account.")
        transfer_account = f'{selected_account["name"]} · ••••{selected_account["last_four"]}'
    card_note = "POS checkout card payment"
    if payload.card_terminal:
        card_note += f" · Terminal: {payload.card_terminal.strip()}"
    if payload.card_brand:
        card_note += f" · Brand: {payload.card_brand}"
    if payload.card_last_four:
        card_note += f" · Card: ••••{payload.card_last_four}"
    transfer_note = f"Verified transfer · Receiving account: {transfer_account}" if transfer_account else "POS checkout bank transfer"
    if payload.transfer_account_id:
        transfer_note += f" · Account ID: {payload.transfer_account_id}"
    if payload.transfer_sender:
        transfer_note += f" · Sender: {payload.transfer_sender.strip()}"
    if payload.transfer_sender_last_four:
        transfer_note += f" · Sender account: ••••{payload.transfer_sender_last_four}"
    if card_amount > 0:
        if payload.card_approved is False:
            raise HTTPException(status_code=400, detail="Confirm that the card terminal approved the payment.")
        if not card_reference and get_card_payment_settings(request, db).require_reference:
            raise HTTPException(status_code=400, detail="Enter the receipt reference or approval code from the card terminal.")
    transfer_pending = False
    pending_transfer_amount = 0.0
    if payload.transfer_verified is not None and method_key in {"bank_transfer", "mixed"}:
        transfer_amount = amount_due_after_store_credits if method_key == "bank_transfer" else (
            bank_transfer_amount if payload.transfer_verified else as_money(payload.pending_transfer_amount or bank_transfer_amount)
        )
        if transfer_amount > 0:
            if not transfer_reference or not transfer_account:
                raise HTTPException(status_code=400, detail="Enter the transfer reference and receiving business account.")
            transfer_pending = not payload.transfer_verified
            if transfer_pending:
                pending_transfer_amount = transfer_amount
                bank_transfer_amount = 0.0
                if method_key == "mixed" and as_money(cash_amount + card_amount + pending_transfer_amount) != amount_due_after_store_credits:
                    raise HTTPException(status_code=400, detail="Confirmed amounts and the pending transfer must add up to the amount due.")
    paid_checkout = bool(payload.paid) and not transfer_pending
    if method_key == "mixed":
        tendered = max(0.0, cash_amount) + max(0.0, card_amount) + max(0.0, bank_transfer_amount)
    elif method_key == "card":
        tendered = max(0.0, card_amount)
    elif method_key == "bank_transfer":
        tendered = max(0.0, bank_transfer_amount) if paid_checkout else 0.0
    elif method_key == "store_credit":
        tendered = 0.0
    else:
        tendered = max(0.0, cash_amount)
    if method_key == "store_credit":
        direct_paid_now = 0.0
    else:
        direct_paid_now = amount_due_after_store_credits if paid_checkout else min(amount_due_after_store_credits, tendered)
    amount_paid = as_money(applied_advance_total + applied_store_credit_total + direct_paid_now)
    balance_due = as_money(max(0.0, total - amount_paid))
    if paid_checkout and amount_due_after_store_credits > 0 and direct_paid_now < amount_due_after_store_credits and method_key != "credit":
        raise HTTPException(status_code=400, detail="Paid checkout requires full settlement of due amount")
    if not transfer_pending:
        # A transfer waiting to be confirmed is not credit.
        enforce_credit_limit(
            db, user=current_user, new_balance=balance_due,
            already_owed=customer_owes(scope_query(db.query(Sale), Sale, request), payload.customer_id),
        )

    invoice_prefix = "INV"
    invoice_type = "product_sale"
    if payload.repair_ticket_id:
        invoice_prefix = "RINV"
        invoice_type = "repair_invoice"
    elif payload.reservation_id:
        invoice_type = "reservation_invoice"

    sale = Sale(
        checkout_reference=payload.checkout_reference,
        checkout_terminal_id=payload.checkout_terminal_id,
        invoice_no=offline_invoice_no or next_number(db, invoice_prefix),
        invoice_type=invoice_type,
        customer_id=payload.customer_id,
        repair_ticket_id=payload.repair_ticket_id,
        reservation_id=payload.reservation_id,
        payment_method=payload.payment_method,
        cash_amount=cash_amount,
        card_amount=card_amount,
        amount_paid=amount_paid,
        balance_due=balance_due,
        payment_status=_payment_status_from_balance(balance_due),
        invoice_status="finalized",
        advance_applied_total=as_money(applied_advance_total),
        paid=bool(balance_due <= 0),
        subtotal=subtotal,
        discount_amount=payload.discount_amount,
        tax_amount=payload.tax_amount,
        total=total,
        created_by=current_user.id if current_user else None,
        finalized_at=utcnow(),
    )
    stamp_tenant(sale, request)
    db.add(sale)
    db.flush()
    if transfer_pending:
        record_domain_audit(
            db, module="pos", action="transfer_awaiting_verification", target_type="sale",
            target_id=sale.id, user=current_user,
            new_value={"reference": transfer_reference, "account": transfer_account, "amount": pending_transfer_amount,
                       "account_id": payload.transfer_account_id, "sender": payload.transfer_sender,
                       "sender_last_four": payload.transfer_sender_last_four},
            reason="Transfer awaiting verification", permission="pos.checkout",
        )
    customer = None
    if payload.customer_id:
        customer = db.query(Customer).filter(Customer.id == payload.customer_id).first()

    receipt_lines = []
    sale_item_rows: list[SaleItem] = []
    stock_deducted_qty = 0
    for normalized in normalized_lines:
        line = normalized["line"]
        line_type = normalized["line_type"]
        quantity = float(normalized["quantity"])
        price = float(normalized["price"])

        if line_type in SALE_INVENTORY_LINE_TYPES:
            item = scope_query(db.query(InventoryItem), InventoryItem, request, branch_scoped=True).filter(InventoryItem.id == line.item_id, InventoryItem.is_deleted == False).first()  # noqa: E712
            if not item:
                raise HTTPException(status_code=404, detail=f"Inventory item not found: {line.item_id}")
            reserved_exclusion_id = None
            if linked_reservation and int(linked_reservation.product_id or 0) == int(item.id):
                reserved_exclusion_id = int(linked_reservation.id)
            reserved_qty = get_reserved_qty_for_item(db, int(item.id), exclude_reservation_id=reserved_exclusion_id)
            available_qty = float(item.quantity or 0.0) - float(reserved_qty or 0.0)
            if available_qty < float(quantity):
                raise HTTPException(status_code=400, detail=f"Insufficient stock for item {line.item_id}")

            serial_row = None
            serial_text = str(line.serial_number or "").strip()
            if bool(item.has_serials):
                if quantity != 1:
                    raise HTTPException(status_code=400, detail=f"Serial-tracked item {line.item_id} must be sold one unit at a time")
                if not serial_text:
                    raise HTTPException(status_code=400, detail=f"Serial/IMEI is required for item {line.item_id}")
                serial_row = (
                    db.query(InventorySerial)
                    .filter(
                        InventorySerial.item_id == item.id,
                        InventorySerial.serial_number == serial_text,
                        InventorySerial.status.in_(["in_stock", "reserved"]),
                    )
                    .first()
                )
                if not serial_row:
                    raise HTTPException(status_code=400, detail=f"Serial/IMEI {serial_text} is not available for item {line.item_id}")
            elif serial_text:
                serial_row = (
                    db.query(InventorySerial)
                    .filter(
                        InventorySerial.item_id == item.id,
                        InventorySerial.serial_number == serial_text,
                        InventorySerial.status.in_(["in_stock", "reserved"]),
                    )
                    .first()
                )
            # Atomic stock deduction to prevent race conditions in concurrent checkouts
            rows_updated = (
                db.query(InventoryItem)
                .filter(
                    InventoryItem.id == item.id,
                    InventoryItem.quantity >= quantity,
                )
                .update(
                    {InventoryItem.quantity: InventoryItem.quantity - quantity},
                    synchronize_session="fetch",
                )
            )
            if rows_updated == 0:
                raise HTTPException(status_code=400, detail=f"Insufficient stock for item {line.item_id} (concurrent update)")
            db.refresh(item)
            resolved_warranty_days = resolve_sale_item_warranty_days(db, item, line.warranty_days)
            sale_item_row = SaleItem(
                sale_id=sale.id,
                item_id=line.item_id,
                line_type=line_type,
                description=line.description or item.name,
                quantity=quantity,
                price=price,
                discount_amount=normalized["line_discount"],
                line_total=round(quantity * price, 2),
                cost_price=item.cost_price,
                warranty_days=resolved_warranty_days,
                variant_id=None,
                serial_id=serial_row.id if serial_row else None,
                serial_number=serial_text or None,
            )
            stamp_tenant(sale_item_row, request)
            db.add(sale_item_row)
            db.flush()
            sale_item_rows.append(sale_item_row)

            if serial_row:
                serial_row.status = "sold"
                serial_row.sale_id = sale.id
            db.add(
                StockMovement(
                    item_id=item.id,
                    user_id=current_user.id if current_user else None,
                    movement_type=("REPAIR_PART_USED" if (sale.repair_ticket_id and line_type == "spare_part") else "SALE_OUT"),
                    quantity=-quantity,
                    reference_type="sale",
                    reference_id=sale.id,
                    note=f"Invoice {_invoice_label(sale)}",
                )
            )
            stock_deducted_qty += quantity
            receipt_lines.append(
                {
                    "item_id": item.id,
                    "item_name": item.name,
                    "item_code": item.sku or item.barcode,
                    "line_type": line_type,
                    "description": line.description or item.name,
                    "qty": quantity,
                    "unit_price": price,
                    "original_unit_price": normalized["original_price"],
                    "discount_amount": normalized["line_discount"],
                    "line_total": round(quantity * price, 2),
                    "warranty_days": resolved_warranty_days,
                    "serial_number": serial_text or None,
                }
            )
            continue

        sale_item_row = SaleItem(
            sale_id=sale.id,
            item_id=None,
            line_type=line_type,
            description=line.description or ("Labor Charge" if line_type == "labor" else "Service Charge"),
            quantity=quantity,
            price=price,
            discount_amount=0,
            line_total=round(quantity * price, 2),
            cost_price=0,
            warranty_days=0,
            variant_id=None,
            serial_id=None,
            serial_number=None,
        )
        db.add(sale_item_row)
        db.flush()
        sale_item_rows.append(sale_item_row)
        receipt_lines.append(
            {
                "item_id": None,
                "item_name": sale_item_row.description,
                "item_code": None,
                "line_type": line_type,
                "description": sale_item_row.description,
                "qty": quantity,
                "unit_price": price,
                "line_total": quantity * price,
                "warranty_days": 0,
                "serial_number": None,
            }
        )

    if sale.repair_ticket_id:
        linked_repair = db.query(RepairTicket).filter(RepairTicket.id == int(sale.repair_ticket_id)).first()
        if linked_repair:
            linked_repair.final_sale_id = sale.id
            linked_repair.invoice_status = "invoiced"
            linked_repair.invoiced_at = sale.created_at
            linked_repair.outstanding_balance = round(max(0.0, float(linked_repair.estimated_cost or 0) - float(amount_paid or 0)), 2)
            linked_repair.payment_status = "paid" if linked_repair.outstanding_balance <= 0 else "unpaid"
            if sale.paid or linked_repair.outstanding_balance <= 0:
                linked_repair.status = "delivered"
                linked_repair.delivery_status = "delivered"
                linked_repair.delivered_at = sale.created_at
                db.add(
                    RepairHistory(
                        repair_id=linked_repair.id,
                        status="delivered",
                        note=f"Settled and invoiced at POS ({_invoice_label(sale)})",
                        created_at=sale.created_at,
                    )
                )

    if stock_deducted_qty > 0:
        _log_invoice_event(
            db,
            sale=sale,
            event_type="stock_deducted",
            event_message=f"Inventory deducted qty={stock_deducted_qty}",
            user_id=current_user.id if current_user else None,
        )

    checkout_payments = []
    direct_payment_type = "balance_payment" if (applied_advance_total > 0 or applied_store_credit_total > 0) else "normal"
    applied_store_credit_rows = []
    for credit, amount_to_apply in applied_store_credits:
        old_remaining = as_money(credit.remaining_amount)
        credit.remaining_amount = as_money(max(0.0, old_remaining - amount_to_apply))
        credit.status = "used" if credit.remaining_amount <= 0 else "active"
        checkout_payments.append(
            InvoicePayment(
                payment_number=next_number(db, "PAY"),
                invoice_id=sale.id,
                customer_id=sale.customer_id,
                amount=as_money(amount_to_apply),
                payment_method="store_credit",
                payment_type="store_credit",
                reference_number=credit.credit_number,
                received_by=current_user.id if current_user else None,
                notes=f"Store credit applied ({credit.credit_number})",
            )
        )
        applied_store_credit_rows.append(
            {
                "store_credit_id": int(credit.id),
                "credit_number": credit.credit_number,
                "applied_amount": as_money(amount_to_apply),
                "remaining_amount": as_money(credit.remaining_amount),
            }
        )

    if direct_paid_now > 0:
        if method_key == "mixed":
            if cash_amount > 0:
                checkout_payments.append(
                    InvoicePayment(
                        payment_number=next_number(db, "PAY"),
                        invoice_id=sale.id,
                        customer_id=sale.customer_id,
                        amount=as_money(min(cash_amount, direct_paid_now)),
                        payment_method="cash",
                        payment_type=direct_payment_type,
                        received_by=current_user.id if current_user else None,
                        notes="POS checkout direct cash payment",
                    )
                )
            if card_amount > 0:
                checkout_payments.append(
                    InvoicePayment(
                        payment_number=next_number(db, "PAY"),
                        invoice_id=sale.id,
                        customer_id=sale.customer_id,
                        amount=as_money(min(card_amount, max(0.0, direct_paid_now - cash_amount))),
                        payment_method="card",
                        payment_type=direct_payment_type,
                        reference_number=card_reference or (payload.payment_reference or "").strip() or None,
                        received_by=current_user.id if current_user else None,
                        notes=card_note,
                    )
                )
            if bank_transfer_amount > 0:
                checkout_payments.append(
                    InvoicePayment(
                        payment_number=next_number(db, "PAY"),
                        invoice_id=sale.id,
                        customer_id=sale.customer_id,
                        amount=as_money(min(bank_transfer_amount, max(0.0, direct_paid_now - cash_amount - card_amount))),
                        payment_method="bank_transfer",
                        payment_type=direct_payment_type,
                        reference_number=transfer_reference or (payload.payment_reference or "").strip() or None,
                        received_by=current_user.id if current_user else None,
                        notes=transfer_note,
                    )
                )
        else:
            checkout_payments.append(
                InvoicePayment(
                    payment_number=next_number(db, "PAY"),
                    invoice_id=sale.id,
                    customer_id=sale.customer_id,
                    amount=as_money(direct_paid_now),
                    payment_method=_normalize_payment_method_for_ledger(payload.payment_method),
                    payment_type=direct_payment_type,
                    reference_number=({"card": card_reference, "bank_transfer": transfer_reference}.get(method_key)
                                      or (payload.payment_reference or "").strip() or None),
                    received_by=current_user.id if current_user else None,
                    notes={"card": card_note, "bank_transfer": transfer_note}.get(method_key, "POS checkout direct payment"),
                )
            )

    db.add_all(checkout_payments)

    applied_advance_rows = []
    for advance, amount_to_apply in applied_advances:
        payment = apply_advance_to_invoice(
            db=db,
            advance=advance,
            invoice_id=sale.id,
            amount=amount_to_apply,
            user_id=current_user.id if current_user else None,
            note=f"Applied in POS checkout ({sale.invoice_no})",
        )
        checkout_payments.append(payment)
        applied_advance_rows.append(
            {
                "advance_id": advance.id,
                "advance_number": advance.advance_number,
                "applied_amount": as_money(amount_to_apply),
            }
        )
        sync_repair_advance_totals(db, advance.repair_ticket_id)
        sync_reservation_advance_totals(db, advance.reservation_id)

    record_checkout_payment_balances(checkout_payments, sale.balance_due)

    if linked_reservation:
        linked_reservation.linked_invoice_id = sale.id
        linked_reservation.status = "completed" if balance_due <= 0 else "invoiced"
        linked_reservation.updated_at = sale.created_at
        sync_reservation_advance_totals(db, linked_reservation.id)

    created_warranties = create_sale_warranty_records(
        db=db,
        sale=sale,
        sale_items=sale_item_rows,
        customer=customer,
        created_by_id=current_user.id if current_user else None,
    )
    warranty_by_invoice_item = {int(w.invoice_item_id): int(w.id) for w in created_warranties if w.invoice_item_id}
    for sale_item_row in sale_item_rows:
        if int(sale_item_row.id) in warranty_by_invoice_item:
            sale_item_row.warranty_record_id = warranty_by_invoice_item[int(sale_item_row.id)]

    _log_invoice_event(
        db,
        sale=sale,
        event_type="invoice_created",
        event_message=f"Invoice {_invoice_label(sale)} created ({invoice_type})",
        user_id=current_user.id if current_user else None,
    )
    if direct_paid_now > 0:
        _log_invoice_event(
            db,
            sale=sale,
            event_type="payment_received",
            event_message=f"Direct payment received: {as_money(direct_paid_now):.2f}",
            user_id=current_user.id if current_user else None,
        )
    if applied_advance_total > 0:
        _log_invoice_event(
            db,
            sale=sale,
            event_type="advance_applied",
            event_message=f"Advance applied: {as_money(applied_advance_total):.2f}",
            user_id=current_user.id if current_user else None,
        )
    if applied_store_credit_total > 0:
        _log_invoice_event(
            db,
            sale=sale,
            event_type="store_credit_applied",
            event_message=f"Store credit applied: {as_money(applied_store_credit_total):.2f}",
            user_id=current_user.id if current_user else None,
        )
    for warranty_row in created_warranties:
        _log_invoice_event(
            db,
            sale=sale,
            event_type="warranty_created",
            event_message=f"Warranty {warranty_row.warranty_code} created",
            user_id=current_user.id if current_user else None,
        )
    record_ledger_entry(
        db,
        module="pos",
        entry_type="sale",
        direction="debit",
        amount=as_money(total),
        account_code="sales_revenue",
        reference_type="invoice",
        reference_id=sale.id,
        reference_number=_invoice_label(sale),
        source_table="sales",
        source_id=sale.id,
        counterparty_type="customer",
        counterparty_id=sale.customer_id,
        counterparty_name=customer.name if customer else "Walk-in Customer",
        description=f"Sale invoice {_invoice_label(sale)}",
        metadata={
            "invoice_type": sale.invoice_type,
            "payment_method": sale.payment_method,
            "amount_paid": amount_paid,
            "balance_due": balance_due,
            "advance_applied_total": applied_advance_total,
            "store_credit_applied_total": applied_store_credit_total,
        },
        user=current_user,
        entry_date=sale.created_at,
    )

    from app.routers.invoices_router import archive_issued_invoice

    archive_issued_invoice(db, sale)
    db.commit()

    logger.info(json.dumps({
        "event": "sale_checkout",
        "request_id": getattr(request.state, "request_id", None),
        "sale_id": sale.id,
        "total": total,
        "line_count": len(payload.lines),
        "payment_method": sale.payment_method,
    }))

    _portal_sync_result = None
    # ── Cloud Sync ──────────────────────────────────────────────────────────
    # Push the finalized invoice to Supabase so the Customer Portal website
    # can show it as a Smart Bill immediately after checkout.
    # Runs in a background daemon thread — zero delay for the cashier.
    try:
        import threading
        from app.services.supabase_pos_sync import sync_checkout_invoice_to_cloud, process_offline_outbox_queue

        _invoice_label_str = _invoice_label(sale)
        _customer_name = customer.name if customer else "Walk-in"
        _customer_phone = (customer.whatsapp_number or customer.phone) if customer else ""
        _customer_email = customer.email if customer else ""
        _sync_items = [
            {
                "name": line.get("item_name") or line.get("description", "Product"),
                "qty": line.get("qty", 1),
                "price": line.get("unit_price", 0.0),
                "warranty_months": round((line.get("warranty_days") or 0) / 30),
                "imei_or_serial": line.get("serial_number"),
            }
            for line in receipt_lines
        ]

        _settings = _read_settings_state(db)
        _biz = _settings.get("business_profile") or _settings.get("general") or {}
        _cust_rules = ((_settings.get("business_ops") or {}).get("customer_rules") or _settings.get("customer_rules") or {})
        _enable_loyalty = bool(_cust_rules.get("enable_loyalty_program", True))
        _loyalty_rate = int(_cust_rules.get("loyalty_rate_lkr_per_point", 1000) or 1000)
        _shop_name = _biz.get("shop_name") or _biz.get("store_name") or "E Store"
        _shop_addr = _biz.get("address") or _biz.get("shop_address") or ""
        _shop_phone = _biz.get("phone") or _biz.get("contact_number") or ""
        _shop_whatsapp = _biz.get("whatsapp_number") or _biz.get("whatsapp") or _shop_phone
        _store_id = _biz.get("store_id") or str(_shop_name).strip().lower().replace(" ", "-")

        # Enqueue invoice to Transactional Outbox within current database transaction
        _portal_sync_result = sync_checkout_invoice_to_cloud(
            invoice_id=_invoice_label_str,
            customer_name=_customer_name,
            customer_phone=_customer_phone,
            customer_email=_customer_email,
            subtotal=float(subtotal),
            discount=float(payload.discount_amount or 0),
            tax=float(payload.tax_amount or 0),
            total=float(total),
            payment_method=str(sale.payment_method or "Cash"),
            items=_sync_items,
            status="Paid" if sale.paid else "Pending",
            shop_name=_shop_name,
            shop_address=_shop_addr,
            shop_phone=_shop_phone,
            shop_whatsapp=_shop_whatsapp,
            store_id=_store_id,
            enable_loyalty=_enable_loyalty,
            loyalty_rate=_loyalty_rate,
            db=db,
            organization_id=getattr(sale, "organization_id", None),
            branch_id=getattr(sale, "branch_id", None),
            created_at=format_iso_utc(sale.created_at)
        )

        # Checkout was already committed above; persist its new outbox record
        # before another DB session attempts to flush it.
        db.commit()

        def _do_sync():
            try:
                process_offline_outbox_queue()
            except Exception as _fl_err:
                logger.debug(f"Background outbox flush notice: {_fl_err}")

        threading.Thread(target=_do_sync, daemon=True).start()
    except Exception as _sync_err:
        db.rollback()  # The sale was committed; clear only the failed sync transaction.
        logger.warning(f"Cloud sync outbox enqueue skipped: {_sync_err}")
    # ────────────────────────────────────────────────────────────────────────

    # ── Automated WhatsApp Receipt Trigger (Single Dispatch) ────────────────
    if customer and (customer.whatsapp_number or customer.phone):
        _phone_val = str(customer.whatsapp_number or customer.phone)
        _c_name = customer.name or "Customer"
        _inv_label = _invoice_label(sale)
        _tot_str = f"{float(total):,.2f}"
        _pd_str = f"{float(amount_paid):,.2f}"
        _bal_str = f"{float(balance_due):,.2f}"
        _subtotal_str = f"{float(subtotal):,.2f}"
        _disc_str = f"{float(payload.discount_amount or 0):,.2f}"
        _inv_date = sale.created_at.strftime("%Y-%m-%d %I:%M %p") if sale.created_at else ""
        _pay_method = str(sale.payment_method or "Cash").capitalize()

        import urllib.parse
        from app.services.portal_links import invoice_link
        _portal_url = invoice_link(_inv_label)

        from app.services.cloudflare_portal_sync import enabled as cloudflare_portal_enabled
        if cloudflare_portal_enabled():
            # Never fall back to legacy predictable tokens / PII query strings.
            _portal_url = (_portal_sync_result or {}).get("public_link") or os.getenv("CLOUDFLARE_PORTAL_URL", "")

        from app.routers.repair_router import _get_store_info
        _store_name, _store_phone, _store_addr, _ = _get_store_info(db, request=request)
        _qr_image_url = f"https://api.qrserver.com/v1/create-qr-code/?size=600x600&data={urllib.parse.quote(_portal_url)}&format=png&margin=12"

        background_tasks.add_task(
            log_and_send_whatsapp,
            event_type="pos_receipt",
            phone=_phone_val,
            variables={
                "customer_name": _c_name,
                "store_name": _store_name,
                "invoice_number": _inv_label,
                "invoice_date": _inv_date,
                "payment_method": _pay_method,
                "subtotal": _subtotal_str,
                "discount_amount": _disc_str,
                "invoice_total": _tot_str,
                "paid_amount": _pd_str,
                "balance_due": _bal_str,
                "smart_bill_url": _portal_url,
                "store_phone": _store_phone,
            },
            customer_id=customer.id if customer else None,
            user_id=current_user.id if current_user and hasattr(current_user, "id") else None,
            invoice_no=_inv_label,
            trigger_type="automatic",
            media_url=_qr_image_url,
        )
    # ────────────────────────────────────────────────────────────────────────

    return {
        "sale_id": sale.id,
        "id": sale.id,
        "customer_portal_url": (_portal_sync_result or {}).get("public_link"),
        "customer_portal_cloudflare": os.getenv("CLOUDFLARE_PORTAL_ENABLED", "false").lower() == "true",
        "invoice_no": _invoice_label(sale),
        "repair_ticket_id": sale.repair_ticket_id,
        "repair_ticket_no": linked_repair.ticket_no if linked_repair else None,
        "repair_device_model": linked_repair.device_model if linked_repair else None,
        "repair_device_imei": linked_repair.imei if linked_repair else None,
        "reservation_id": linked_reservation.id if linked_reservation else None,
        "reservation_number": linked_reservation.reservation_number if linked_reservation else None,
        "subtotal": subtotal,
        "discount_amount": payload.discount_amount,
        "tax_amount": payload.tax_amount,
        "total": total,
        "applied_advance_total": as_money(applied_advance_total),
        "applied_advances": applied_advance_rows,
        "applied_store_credit_total": as_money(applied_store_credit_total),
        "applied_store_credits": applied_store_credit_rows,
        "direct_paid_now": as_money(direct_paid_now),
        "amount_paid": amount_paid,
        "balance_due": balance_due,
        "payment_status": sale.payment_status,
        "payment_method": sale.payment_method,
        "cash_amount": sale.cash_amount,
        "card_amount": sale.card_amount,
        "paid": sale.paid,
        "created_at": format_iso_utc(sale.created_at),
        "lines": receipt_lines,
        "warranty_records": [
            {
                "warranty_id": row.warranty_code,
                "item_name": row.product_or_service_name,
                "warranty_type": row.warranty_type,
                "warranty_days": row.warranty_days,
                "start_date": row.start_date.isoformat() if row.start_date else None,
                "end_date": row.end_date.isoformat() if row.end_date else None,
                "status": warranty_status_label(row.status),
                "status_key": row.status,
            }
            for row in created_warranties
        ],
        "customer_name": customer.name if customer else "Walk-in",
        "customer_phone": customer.phone if customer else None,
        "customer_email": customer.email if customer else None,
        "customer_address": customer.address if customer else None,
        "cashier_name": (
            (getattr(current_user, "full_name", None) or getattr(current_user, "username", None))
            if current_user
            else None
        ),
    }


@router.post('/checkout/repair', dependencies=[Depends(require_permission("pos.repair_billing"))])
def checkout_repair(
    payload: SaleIn,
    request: Request,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    if not payload.repair_ticket_id:
        raise HTTPException(status_code=400, detail="repair_ticket_id is required")
    return checkout(payload, request, background_tasks, db, current_user)


@router.post('/checkout/reservation', dependencies=[Depends(require_permission("pos.reservation_billing"))])
def checkout_reservation(
    payload: SaleIn,
    request: Request,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    if not payload.reservation_id:
        raise HTTPException(status_code=400, detail="reservation_id is required")
    return checkout(payload, request, background_tasks, db, current_user)


RETURN_CONDITION_LABELS = {
    "sellable": "Reusable",
    "opened": "Opened",
    "damaged": "Damaged",
    "defective": "Defective",
    "missing_parts": "Missing_parts",
}


def _refund_method_for(original: Sale, requested: str | None, *, rules: dict, user) -> str:
    """Resolve how money goes back, following the return settings."""
    paid_with = original.payment_method if original.payment_method in {"Cash", "Card", "Bank Transfer"} else "Cash"
    method = requested or paid_with
    if method == "Store Credit":
        if not bool(rules.get("allow_store_credit", True)):
            raise HTTPException(status_code=400, detail="Store credit is disabled by policy")
        if not original.customer_id:
            raise HTTPException(status_code=400, detail="Store credit needs a customer on the original sale")
        return method
    if (
        method != paid_with
        and not bool(rules.get("allow_refund_to_different_payment_method", False))
        and not is_manager_or_higher(user)
    ):
        raise HTTPException(
            status_code=400,
            detail=f"This sale was paid by {paid_with}. Refund it the same way, or ask a manager.",
        )
    return method


def _create_sale_return(
    db: Session,
    *,
    payload: SaleReturnIn,
    request: Request,
    user,
    return_type: str,
    settlement_method: str | None = None,
) -> dict:
    """
    Record a counter return without committing it.

    Shared by refunds and exchanges, so both use the price that was paid, the return
    period, the refund limit and the signed-in store.
    """
    original = (
        scope_query(db.query(Sale), Sale, request, branch_scoped=True)
        .filter(Sale.id == payload.sale_id, Sale.is_deleted.is_(False))
        .first()
    )
    if not original:
        raise HTTPException(status_code=404, detail="Original sale not found")
    if original.is_voided:
        raise HTTPException(status_code=400, detail="This sale was cancelled, so it cannot be returned")
    if original.is_return:
        raise HTTPException(status_code=400, detail="A refund cannot be returned")
    for when in (original.created_at, utcnow()):
        assert_accounting_period_open(db, when=when or utcnow(), action="refund sale")

    rules = get_return_rules(db)
    allowed_reasons = {str(row).strip().lower(): str(row).strip() for row in get_return_reasons(db)}
    refund_method = settlement_method or _refund_method_for(original, payload.refund_method, rules=rules, user=user)

    # Work out every line before changing anything.
    planned: list[dict] = []
    used_in_request: dict[int, int] = {}
    for line in payload.lines:
        reason_text = str(line.reason or payload.reason or "").strip()
        if reason_text.lower() not in allowed_reasons:
            raise HTTPException(status_code=400, detail="Choose a return reason for every item")
        candidates = db.query(SaleItem).filter(
            SaleItem.sale_id == original.id, SaleItem.item_id.isnot(None), SaleItem.quantity > 0
        )
        if line.sale_item_id is not None:
            candidates = candidates.filter(SaleItem.id == line.sale_item_id)
        elif line.item_id is not None:
            candidates = candidates.filter(SaleItem.item_id == line.item_id)
        else:
            raise HTTPException(status_code=400, detail="Each returned line needs a sold item")
        candidates = candidates.order_by(SaleItem.id.asc()).all()
        if not candidates:
            raise HTTPException(status_code=404, detail="That item is not on this sale")

        for sale_item in candidates:
            returned = get_all_returned_qty(db, sale_item.id) + used_in_request.get(sale_item.id, 0)
            if int(sale_item.quantity or 0) - returned >= line.quantity:
                break
        else:
            raise HTTPException(
                status_code=400,
                detail=f"Only items that were sold and not yet returned can be refunded ({candidates[0].description or 'item'})",
            )
        used_in_request[sale_item.id] = used_in_request.get(sale_item.id, 0) + line.quantity
        planned.append({
            "sale_item": sale_item,
            "quantity": line.quantity,
            "reason": allowed_reasons[reason_text.lower()],
            "condition": line.condition,
            "amount": get_sale_item_max_refund_amount(
                sale_item, line.quantity, db=db, already_returned=returned
            ),
        })

    refund_amount = round(sum(row["amount"] for row in planned), 2)
    earlier_refunds = refunded_amount_for_sale(db, original.id)
    paid_value = float(original.total or 0) if original.paid else float(original.amount_paid or 0)
    refundable = round(max(0.0, paid_value - earlier_refunds), 2)
    if refund_amount > refundable + 0.01:
        if not original.paid:
            raise HTTPException(
                status_code=400,
                detail=(
                    f"Only LKR {refundable:,.2f} has been paid on this invoice. "
                    "Settle the balance before refunding these items."
                ),
            )
        # Cents left over from rounding across several lines.
        if refund_amount > refundable + 0.01 * len(planned):
            raise HTTPException(status_code=400, detail=f"Refund is more than the LKR {refundable:,.2f} left on this sale")
        planned[-1]["amount"] = round(planned[-1]["amount"] - (refund_amount - refundable), 2)
        refund_amount = refundable

    late_message = return_period_error(original, int(rules.get("return_period_days") or 0))
    damaged = any(row["condition"] in {"damaged", "defective", "missing_parts"} for row in planned)
    needs_approval = (
        void_refund_approval_required(db, action="refund", amount=refund_amount)
        or refund_amount > float(rules.get("refund_approval_threshold") or 100000)
        or bool(late_message)
        or (damaged and bool(rules.get("require_manager_approval_for_damaged_returns", True)))
    )
    if needs_approval and not is_manager_or_higher(user):
        consume_approval_request(
            db,
            request_code=payload.approval_request_code,
            module="pos",
            action="refund",
            target_type="Sale",
            target_id=original.id,
            user=user,
            permission="pos.refund",
            expected_payload={"amount": refund_amount},
            reason=payload.note or "POS refund",
        )
    elif late_message and not payload.allow_late_return:
        raise HTTPException(status_code=409, detail=f"{late_message} Allow a late return to continue.")

    return_sale_row = Sale(
        invoice_no=next_number(db, "INV"),
        invoice_type="product_sale",
        organization_id=original.organization_id,
        branch_id=original.branch_id,
        customer_id=original.customer_id,
        repair_ticket_id=original.repair_ticket_id,
        reservation_id=original.reservation_id,
        payment_method=refund_method,
        paid=True,
        subtotal=-refund_amount,
        discount_amount=0,
        tax_amount=0,
        total=-refund_amount,
        advance_applied_total=0,
        amount_paid=-refund_amount,
        balance_due=0,
        payment_status="paid",
        invoice_status="refunded",
        is_return=True,
        original_sale_id=original.id,
        created_by=user.id if user else None,
        finalized_at=utcnow(),
    )
    stamp_tenant(return_sale_row, request)
    db.add(return_sale_row)
    db.flush()

    processed_returns = []
    for row in planned:
        sale_item = row["sale_item"]
        record = create_return_record_entry(
            db=db,
            original_sale_id=original.id,
            original_sale_item_id=sale_item.id,
            quantity=row["quantity"],
            return_type=return_type,
            return_reason=row["reason"],
            item_condition=RETURN_CONDITION_LABELS[row["condition"]],
            inspection_note=payload.note or None,
            staff_user_id=user.id if user else None,
        )
        stamp_tenant(record, request)
        process_return_record_entry(
            db=db,
            record=record,
            decision_status=RETURN_STATUS_REFUNDED,
            actor_user_id=user.id if user else None,
            refund_amount=row["amount"],
            refund_method=refund_method,
            process_note=payload.note or f"POS {return_type.lower()} for {_invoice_label(original)}",
        )
        if sale_item.serial_id:
            serial = db.query(InventorySerial).filter(InventorySerial.id == sale_item.serial_id).first()
            if serial:
                serial.status = "returned" if row["condition"] in {"sellable", "opened"} else "damaged"
        processed_returns.append({
            "return_id": record.return_code,
            "product_name": record.product_name,
            "quantity": record.quantity,
            "reason": record.return_reason,
            "condition": record.item_condition,
            "refund_amount": record.refund_amount,
            "refund_method": record.refund_method,
            "status": record.decision_status,
        })
        returned_item = SaleItem(
            sale_id=return_sale_row.id,
            item_id=sale_item.item_id,
            line_type="product",
            description=f"Return: {record.product_name} ({_invoice_label(original)})",
            quantity=-row["quantity"],
            price=round(row["amount"] / row["quantity"], 2),
            discount_amount=0,
            line_total=-row["amount"],
            cost_price=float(sale_item.cost_price or 0),
            warranty_days=0,
            serial_number=sale_item.serial_number,
        )
        stamp_tenant(returned_item, request)
        db.add(returned_item)

    store_credit = None
    if refund_method == "Store Credit" and refund_amount > 0:
        store_credit = StoreCredit(
            credit_number=next_number(db, "CRD"),
            customer_id=original.customer_id,
            amount=refund_amount,
            remaining_amount=refund_amount,
            status="active",
            created_by=user.id if user else None,
        )
        stamp_tenant(store_credit, request)
        db.add(store_credit)
        db.flush()

    refunded_total = round(earlier_refunds + refund_amount, 2)
    previous_status = original.invoice_status
    if refunded_total > 0:
        fully_refunded = refunded_total + 0.01 >= float(original.total or 0)
        original.invoice_status = "refunded" if fully_refunded else "partially_refunded"

    _log_invoice_event(
        db,
        sale=original,
        event_type="refund_issued",
        event_message=f"{return_type} issued via {_invoice_label(return_sale_row)} total={refund_amount:.2f}",
        user_id=user.id if user else None,
    )
    _log_invoice_event(
        db,
        sale=return_sale_row,
        event_type="invoice_created",
        event_message=f"Return invoice {_invoice_label(return_sale_row)} created",
        user_id=user.id if user else None,
    )
    record_domain_audit(
        db,
        module="pos",
        action="refund_issued",
        target_type="Sale",
        target_id=original.id,
        user=user,
        old_value={"invoice_status": previous_status},
        new_value={
            "invoice_status": original.invoice_status,
            "refund_amount": refund_amount,
            "refunded_total": refunded_total,
            "refund_method": refund_method,
            "late_return": bool(late_message),
            "return_sale_id": return_sale_row.id,
        },
        reason=payload.note or late_message or "POS refund",
        permission="pos.refund",
    )
    record_ledger_entry(
        db,
        module="pos",
        entry_type="refund",
        direction="credit",
        amount=refund_amount,
        account_code="sales_refunds",
        reference_type="invoice",
        reference_id=return_sale_row.id,
        reference_number=_invoice_label(return_sale_row),
        source_table="sales",
        source_id=return_sale_row.id,
        counterparty_type="customer",
        counterparty_id=original.customer_id,
        description=f"Refund against {_invoice_label(original)} via {_invoice_label(return_sale_row)}",
        metadata={"original_sale_id": original.id, "processed_returns": processed_returns},
        user=user,
        entry_date=return_sale_row.created_at,
    )
    return {
        "original": original,
        "return_sale": return_sale_row,
        "refund_amount": refund_amount,
        "refund_method": refund_method,
        "store_credit": store_credit,
        "records": processed_returns,
    }


def _return_response(result: dict) -> dict:
    credit = result["store_credit"]
    return {
        "ok": True,
        "return_sale_id": result["return_sale"].id,
        "invoice_no": _invoice_label(result["return_sale"]),
        "refund_amount": result["refund_amount"],
        "refund_method": result["refund_method"],
        "store_credit": {"credit_number": credit.credit_number, "amount": credit.amount} if credit else None,
        "return_records": result["records"],
    }


@router.post('/return', dependencies=[Depends(require_permission("pos.refund"))])
def return_sale(
    payload: SaleReturnIn,
    request: Request,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    result = _create_sale_return(db, payload=payload, request=request, user=current_user, return_type="Refund")
    response = _return_response(result)
    db.commit()
    logger.info(json.dumps({
        "event": "sale_return",
        "request_id": getattr(request.state, "request_id", None),
        "original_sale_id": payload.sale_id,
        "return_sale_id": response["return_sale_id"],
        "line_count": len(payload.lines),
    }))
    return response


@router.post(
    '/exchange',
    dependencies=[Depends(require_permission("pos.refund")), Depends(require_permission("pos.checkout"))],
)
def exchange_sale(
    payload: SaleExchangeIn,
    request: Request,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    """
    Take items back and sell the replacements together.

    The return is only flushed. The checkout commits both, so a problem with the new
    items (no stock, price too low) leaves the original sale untouched. Both invoices use
    the same payment method, which makes the drawer change by exactly the difference.
    """
    if not bool(get_return_rules(db).get("allow_exchanges", True)):
        raise HTTPException(status_code=400, detail="Exchanges are disabled by policy")
    if payload.refund_method == "Store Credit":
        raise HTTPException(status_code=400, detail="Choose Cash, Card or Bank Transfer to settle the difference")

    ensure_warranty_defaults(db)
    try:
        method = payload.refund_method or "Cash"
        result = _create_sale_return(
            db,
            payload=payload,
            request=request,
            user=current_user,
            return_type="Product Exchange",
            settlement_method=method,
        )
        response = _return_response(result)
        original = result["original"]
        new_total = round(sum(float(line.quantity) * float(line.price) for line in payload.new_lines), 2)
        difference = round(new_total - response["refund_amount"], 2)
        if difference < 0:
            # Money goes back to the customer, so the refund-method rule applies.
            _refund_method_for(original, method, rules=get_return_rules(db), user=current_user)
        new_items = []
        for line in payload.new_lines:
            product = db.get(InventoryItem, line.item_id) if line.item_id else None
            new_items.append({"name": product.name if product else line.description or "Item", "quantity": line.quantity})
        _log_invoice_event(
            db,
            sale=result["return_sale"],
            event_type=EXCHANGE_EVENT,
            event_message=exchange_event_message(
                records=result["records"], new_items=new_items, new_total=new_total, returned=response["refund_amount"]
            ),
            user_id=current_user.id if current_user else None,
        )
        if difference > 0 and method != "Cash" and not str(payload.payment_reference or "").strip():
            raise HTTPException(status_code=400, detail=f"Enter the {method.lower()} reference for the difference")
        reference = str(payload.payment_reference or "").strip() or response["invoice_no"]
        new_sale = _checkout(
            SaleIn(
                customer_id=original.customer_id,
                payment_method=method,
                cash_amount=new_total if method == "Cash" else 0,
                card_amount=new_total if method == "Card" else 0,
                bank_transfer_amount=new_total if method == "Bank Transfer" else 0,
                transfer_reference=reference if method == "Bank Transfer" else None,
                card_reference=reference if method == "Card" else None,
                card_approved=True if method == "Card" else None,
                paid=True,
                note=f"Exchange for {_invoice_label(original)}, return {response['invoice_no']}",
                lines=payload.new_lines,
            ),
            request,
            background_tasks,
            db,
            current_user,
            warranty_defaults_ready=True,
        )
    except Exception:
        db.rollback()
        raise

    return {
        **response,
        "new_sale": new_sale,
        "new_total": new_total,
        "balance_to_pay": max(0.0, difference),
        "balance_to_refund": max(0.0, -difference),
    }


@router.post('/sales/{sale_id}/void', dependencies=[Depends(require_permission("pos.void_invoice"))])
def void_sale(
    sale_id: int,
    request: Request,
    reason: str | None = Query(default=None),
    payload: SaleVoidIn | None = Body(default=None),
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    from app.services.activity_service import log_activity
    sale = scope_query(db.query(Sale), Sale, request, branch_scoped=True).filter(
        Sale.id == sale_id, Sale.is_deleted.is_(False),
    ).first()
    if not sale:
        raise HTTPException(status_code=404, detail="Sale not found")
    if sale.is_voided:
        raise HTTPException(status_code=400, detail="Sale is already voided")
    if sale.is_return:
        raise HTTPException(status_code=400, detail="A refund cannot be voided")
    # Voiding puts every sold item back in stock, so returned items would be counted twice.
    if refunded_amount_for_sale(db, sale.id) > 0:
        raise HTTPException(status_code=400, detail="This sale already has a refund, so it cannot be voided")
    assert_accounting_period_open(db, when=sale.created_at or utcnow(), action="void sale")
    resolved_reason = str((payload.reason if payload else reason) or "").strip()
    if len(resolved_reason) < 5:
        raise HTTPException(status_code=400, detail="A descriptive void reason (min 5 chars) is required")
    void_amount = abs(float(sale.total or 0))
    if not is_manager_or_higher(current_user) and void_refund_approval_required(db, action="void", amount=void_amount):
        consume_approval_request(
            db,
            request_code=(payload.approval_request_code if payload else None),
            module="pos",
            action="void",
            target_type="Sale",
            target_id=sale.id,
            user=current_user,
            permission="pos.void_invoice",
            expected_payload={"amount": round(void_amount, 2)},
            reason=resolved_reason,
        )
    else:
        enforce_void_refund_policy(
            db,
            user=current_user,
            action="void",
            amount=void_amount,
        )
    
    # Reverse inventory
    items = db.query(SaleItem).filter(SaleItem.sale_id == sale_id).all()
    for si in items:
        if si.item_id is None:
            continue
        inv = db.query(InventoryItem).filter(InventoryItem.id == si.item_id).first()
        if inv:
            inv.quantity += si.quantity
            db.add(StockMovement(
                item_id=inv.id,
                user_id=current_user.id if current_user else None,
                movement_type="VOID_REVERSAL",
                quantity=si.quantity,
                reference_type="sale_void",
                reference_id=sale.id,
                note=f"Voided {_invoice_label(sale)}"
            ))
    
    sale.is_voided = True
    sale.invoice_status = "voided"
    sale.void_reason = resolved_reason
    sale.voided_at = utcnow()
    sale.voided_by = current_user.id if current_user else None
    _log_invoice_event(
        db,
        sale=sale,
        event_type="invoice_voided",
        event_message=f"Invoice {_invoice_label(sale)} voided. Reason: {resolved_reason}",
        user_id=current_user.id if current_user else None,
    )
    
    log_activity(
        db, current_user.id, "Void", "Sale", sale.id,
        f"Voided Invoice {_invoice_label(sale)}. Reason: {resolved_reason}",
        is_reversible=False
    )
    record_domain_audit(
        db,
        module="pos",
        action="invoice_voided",
        target_type="Sale",
        target_id=sale.id,
        user=current_user,
        old_value={"is_voided": False, "invoice_status": "finalized"},
        new_value={"is_voided": True, "invoice_status": "voided", "void_reason": resolved_reason},
        reason=resolved_reason,
        permission="pos.void_invoice",
    )
    
    db.commit()
    return {"ok": True}

@router.post('/quick-add-item', dependencies=[Depends(require_permission('inventory.manage'))])
def quick_add_item(request: Request, payload: QuickAddItemIn, db: Session = Depends(get_db), current_user=Depends(get_current_user)):
    if payload.action_type not in ('inventory', 'draft'):
        raise HTTPException(status_code=400, detail='Invalid action_type for saving.')
    
    is_draft = payload.action_type == 'draft'
    
    sku = payload.sku
    if not sku:
        sku = f'MANUAL-{uuid.uuid4().hex[:16]}'
    
    item = InventoryItem(
        name=payload.name,
        sale_price=payload.sale_price,
        cost_price=payload.cost_price,
        quantity=payload.quantity,
        category=payload.category,
        sku=sku,
        is_manual_creation=True,
        is_draft=is_draft,
    )
    stamp_tenant(item, request)
    db.add(item)
    db.flush()
    if item.quantity:
        db.add(StockMovement(
            item_id=item.id, movement_type="OPENING_STOCK", quantity=int(item.quantity),
            reference_type="product", reference_id=item.id, note="Opening stock",
        ))
    db.commit()
    db.refresh(item)
    return _inventory_card_payload(item, get_reserved_qty_for_item(db, item.id))


class OfflineSaleBatchItem(BaseModel):
    offline_invoice_no: str
    checkout_payload: SaleIn
    offline_created_at: Optional[str] = None
    terminal_id: Optional[str] = None
    organization_id: Optional[int] = None
    branch_id: Optional[int] = None
    cashier_id: Optional[int] = None
    prefer_online_invoice: bool = False


class OfflineBatchSyncRequest(BaseModel):
    sales: list[OfflineSaleBatchItem] = Field(min_length=1, max_length=100)


@router.post('/checkout/batch-sync', dependencies=[Depends(require_permission(["pos.checkout", "pos.repair_billing", "pos.reservation_billing"]))])
def batch_sync_offline_sales(
    payload: OfflineBatchSyncRequest,
    request: Request,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user)
):
    """
    Idempotently processes batches of completed offline sales.
    Deduplicates on tenant + offline_invoice_no, creates records, and deducts inventory.
    """
    results = []
    synced_count = 0
    skipped_count = 0

    for item in payload.sales:
        inv_no = item.offline_invoice_no.strip().upper()
        org_id, branch_id = get_tenant_context(request)
        if not (item.checkout_payload.repair_ticket_id or item.checkout_payload.reservation_id) and not has_permission(db, current_user, "pos.checkout"):
            results.append({"offline_invoice_no": inv_no, "status": "error", "error": "Checkout permission is required"})
            continue
        if item.checkout_payload.checkout_reference and (
            item.organization_id != org_id or item.branch_id != branch_id or item.cashier_id != current_user.id
        ):
            results.append({"offline_invoice_no": inv_no, "status": "error", "error": "Sign in to the original branch and cashier account to sync this sale"})
            continue
        if not re.fullmatch(r"INV-OFF-[A-Z0-9-]{8,64}", inv_no):
            results.append({
                "offline_invoice_no": inv_no,
                "status": "error",
                "error": "Invalid offline invoice number",
            })
            continue
        # Check if already synced for this tenant
        existing = None
        if not item.checkout_payload.checkout_reference:
            existing = scope_query(db.query(Sale), Sale, request, branch_scoped=True).filter(Sale.invoice_no == inv_no).first()
        if existing:
            skipped_count += 1
            results.append({
                "offline_invoice_no": inv_no,
                "status": "already_synced",
                "sale_id": existing.id,
                "invoice_no": existing.invoice_no
            })
            continue

        try:
            res = _submit_checkout(
                item.checkout_payload, request, background_tasks, db, current_user,
                offline_invoice_no=None if item.prefer_online_invoice else inv_no,
            )
            sale_id = res.get("id")
            if res.get("recovered_checkout"):
                skipped_count += 1
            else:
                synced_count += 1
            results.append({
                "offline_invoice_no": inv_no,
                "status": "already_synced" if res.get("recovered_checkout") else "synced",
                "sale_id": sale_id,
                "invoice_no": res["invoice_no"],
            })
        except Exception as error:
            db.rollback()
            existing = None
            if not item.checkout_payload.checkout_reference:
                existing = scope_query(db.query(Sale), Sale, request, branch_scoped=True).filter(Sale.invoice_no == inv_no).first()
            if existing:
                skipped_count += 1
                results.append({
                    "offline_invoice_no": inv_no, "status": "already_synced",
                    "sale_id": existing.id, "invoice_no": existing.invoice_no,
                })
                continue
            results.append({
                "offline_invoice_no": inv_no,
                "status": "error",
                "error": str(error.detail) if isinstance(error, HTTPException) else "Checkout could not be saved"
            })

    return {
        "success": True,
        "total_received": len(payload.sales),
        "synced_count": synced_count,
        "skipped_count": skipped_count,
        "results": results
    }

