from datetime import datetime, timedelta
from fastapi import APIRouter, Depends, HTTPException, Query, Response, BackgroundTasks, Request
from sqlalchemy.orm import Session
from sqlalchemy import and_, case, false, func
from app.constants import normalize_repair_status
from app.database import get_db
from app.auth import get_current_user, has_permission, require_permission
from app.core.tenant_guard import scope_query, stamp_tenant
from app.models import (
    AdvancePayment,
    ActivityLog,
    Customer,
    ExchangeRecord,
    InventoryItem,
    ProductReservation,
    RefundPayment,
    Return as ReturnCase,
    ReturnItem,
    RepairTicket,
    Sale,
    SaleItem,
    User,
    WarrantyRecord,
)
from app.services.loyalty_service import customer_points, loyalty_rules, points_left, points_used
from app.services.advance_service import calc_advance_remaining
from app.services.money_owed import open_invoice_conditions
from app.services.settings_policy_service import duplicate_phones_allowed
from app.schemas import CustomerIn
from app.utils.time import utcnow, format_iso_utc
from app.utils.whatsapp_helper import log_and_send_whatsapp, normalize_sri_lankan_phone

router = APIRouter(prefix="/customers", tags=["customers"])


def _validate_customer_payload(payload: CustomerIn) -> dict:
    data = payload.model_dump()
    data["name"] = str(data.get("name") or "").strip()
    data["phone"] = str(data.get("phone") or "").strip()
    data["email"] = (str(data.get("email") or "").strip() or None)
    if not data["name"]:
        raise HTTPException(status_code=400, detail="Customer name is required")
    if not data["phone"]:
        raise HTTPException(status_code=400, detail="Customer phone is required")
    phone_digits = "".join(ch for ch in data["phone"] if ch.isdigit())
    if len(phone_digits) < 7:
        raise HTTPException(status_code=400, detail="Customer phone is invalid")
    if data["email"] and ("@" not in data["email"] or "." not in data["email"].split("@")[-1]):
        raise HTTPException(status_code=400, detail="Customer email is invalid")
    return data


def _log_customer_activity(
    db: Session,
    *,
    user_id: int | None,
    action: str,
    customer_id: int,
    description: str,
    old_value: dict | None = None,
    new_value: dict | None = None,
) -> None:
    db.add(
        ActivityLog(
            user_id=user_id,
            action=action,
            entity_type="Customer",
            entity_id=customer_id,
            description=description,
            old_value=None if old_value is None else str(old_value),
            new_value=None if new_value is None else str(new_value),
            is_reversible=action in {"Create", "Update"},
            is_reversed=False,
        )
    )


def _serialize_customer(row: Customer, active_warranty_count: int = 0) -> dict:
    return {
        "id": row.id,
        "name": row.name,
        "phone": row.phone,
        "whatsapp_number": row.whatsapp_number,
        "whatsapp_opt_in": row.whatsapp_opt_in,
        "email": row.email,
        "address": row.address,
        "notes": row.notes,
        "birthday": row.birthday.isoformat() if row.birthday else None,
        "created_at": format_iso_utc(row.created_at),
        "updated_at": format_iso_utc(row.updated_at),
        "active_warranty_count": int(active_warranty_count or 0),
    }


def _repair_financial_maps(db: Session, repair_ids: list[int]) -> tuple[dict[int, float], dict[int, float], dict[int, float]]:
    totals: dict[int, float] = {}
    paid: dict[int, float] = {}
    balances: dict[int, float] = {}
    if not repair_ids:
        return totals, paid, balances
    rows = (
        db.query(
            Sale.repair_ticket_id,
            func.coalesce(func.sum(Sale.total), 0),
            func.coalesce(func.sum(Sale.amount_paid), 0),
            func.coalesce(func.sum(Sale.balance_due), 0),
        )
        .filter(
            Sale.repair_ticket_id.in_(repair_ids),
            Sale.is_voided == False,  # noqa: E712
            Sale.is_return == False,  # noqa: E712
        )
        .group_by(Sale.repair_ticket_id)
        .all()
    )
    for repair_ticket_id, total_amt, paid_amt, balance_amt in rows:
        rid = int(repair_ticket_id)
        totals[rid] = float(total_amt or 0)
        paid[rid] = float(paid_amt or 0)
        balances[rid] = float(balance_amt or 0)
    return totals, paid, balances

def _open_invoice_balance():
    """What a customer owes: the open balance of posted invoices, the same rule as the dashboard."""
    return case((and_(*open_invoice_conditions()), Sale.balance_due), else_=0)


def _add_customer_activity(db, request, customers, user):
    if not customers:
        return

    by_id = {customer["id"]: customer for customer in customers}
    latest = {}
    if has_permission(db, user, "pos.view"):
        sales = scope_query(db.query(
            Sale.customer_id, func.count(Sale.id), func.sum(Sale.total), func.sum(_open_invoice_balance()),
            func.max(Sale.created_at),
        ), Sale, request)
        for customer_id, count, total, owed, last in sales.filter(
            Sale.customer_id.in_(by_id), Sale.is_voided.is_not(True),
        ).group_by(Sale.customer_id):
            by_id[customer_id].update(
                sales_count=count, total_spent=float(total or 0), outstanding_balance=float(owed or 0),
            )
            latest[customer_id] = last

    if has_permission(db, user, "repairs.view"):
        repairs = scope_query(db.query(
            RepairTicket.customer_id, func.count(RepairTicket.id), func.max(RepairTicket.created_at),
        ), RepairTicket, request)
        for customer_id, count, last in repairs.filter(
            RepairTicket.customer_id.in_(by_id), RepairTicket.is_deleted.is_(False),
        ).group_by(RepairTicket.customer_id):
            by_id[customer_id].update(repairs_count=count)
            if last is not None and (latest.get(customer_id) is None or last > latest[customer_id]):
                latest[customer_id] = last

    for customer_id, last in latest.items():
        by_id[customer_id]["last_visit"] = format_iso_utc(last)


@router.get('', dependencies=[Depends(require_permission("customers.view"))])
def list_customers(
    request: Request,
    response: Response,
    search: str | None = Query(default=None),
    offset: int = Query(default=0, ge=0),
    limit: int = Query(default=1000, ge=1, le=5000),
    db: Session = Depends(get_db),
    _=Depends(get_current_user),
    include_activity: bool = False,
):
    query = db.query(Customer).filter(Customer.is_deleted == False)  # noqa: E712
    query = scope_query(query, Customer, request)
    if search:
        text = f"%{str(search).strip()}%"
        query = query.filter(
            Customer.name.ilike(text)
            | Customer.phone.ilike(text)
            | Customer.email.ilike(text)
            | Customer.address.ilike(text)
        )
    total = query.count()
    resolved_offset = int(offset) if (offset is not None and not hasattr(offset, 'default')) else 0
    resolved_limit = int(limit) if (limit is not None and not hasattr(limit, 'default')) else 1000
    rows = query.order_by(Customer.created_at.desc(), Customer.id.desc()).offset(resolved_offset).limit(resolved_limit).all()
    customer_ids = [int(row.id) for row in rows]
    warranty_count_map: dict[int, int] = {}
    if customer_ids:
        counts = (
            db.query(WarrantyRecord.customer_id, func.count(WarrantyRecord.id))
            .filter(
                WarrantyRecord.customer_id.in_(customer_ids),
                func.lower(func.trim(WarrantyRecord.status)) == "active",
            )
            .group_by(WarrantyRecord.customer_id)
            .all()
        )
        for customer_id, count in counts:
            warranty_count_map[int(customer_id)] = int(count or 0)
    customers = [_serialize_customer(row, warranty_count_map.get(int(row.id), 0)) for row in rows]
    if include_activity:
        _add_customer_activity(db, request, customers, _)
    return customers

def _customer_phone_lookup(value: str):
    digits = "".join(char for char in value if char.isdigit())
    phone = normalize_sri_lankan_phone(digits.removeprefix("00"))
    variants = {phone, f"00{phone}"} if phone else set()
    if phone.startswith("94") and len(phone) == 11:
        variants.update({phone[2:], f"0{phone[2:]}"})
    stored_phone = Customer.phone
    for separator in (" ", "-", "(", ")", "+", "."):
        stored_phone = func.replace(stored_phone, separator, "")
    return stored_phone, variants


@router.get("/picker", dependencies=[Depends(require_permission("customers.view"))])
def customer_picker(
    request: Request,
    search: str = Query("", max_length=100),
    offset: int = Query(0, ge=0),
    db: Session = Depends(get_db),
    _=Depends(get_current_user),
):
    query = scope_query(db.query(Customer.id, Customer.name, Customer.phone), Customer, request)
    query = query.filter(Customer.is_deleted.is_(False))
    term = search.strip()
    if term:
        phone, variants = _customer_phone_lookup(term)
        exact = phone.in_(variants)
        match = Customer.name.icontains(term, autoescape=True)
        digits = "".join(char for char in term if char.isdigit())
        if digits and all(char.isdigit() or char in "+ ().-" for char in term):
            match = match | exact | phone.contains(digits, autoescape=True)
        query = query.filter(match).order_by(case((exact, 0), else_=1))
    rows = query.order_by(Customer.created_at.desc(), Customer.id.desc()).offset(offset).limit(9).all()
    return {
        "customers": [{"id": row.id, "name": row.name, "phone": row.phone} for row in rows[:8]],
        "has_more": len(rows) > 8,
    }


@router.post('', dependencies=[Depends(require_permission("customers.create"))])
def create_customer(request: Request, payload: CustomerIn, background_tasks: BackgroundTasks, db: Session = Depends(get_db), current_user=Depends(get_current_user), check_phone: bool = False):
    data = _validate_customer_payload(payload)
    if check_phone or not duplicate_phones_allowed(db):
        stored_phone, variants = _customer_phone_lookup(data["phone"])
        if check_phone and not variants:
            raise HTTPException(status_code=400, detail="Customer phone is invalid")
        matches = scope_query(db.query(Customer), Customer, request).filter(
            Customer.is_deleted.is_(False), stored_phone.in_(variants)
        ).order_by(Customer.id).all() if variants else []
        if matches:
            if not has_permission(db, current_user, "customers.view"):
                raise HTTPException(status_code=409, detail="A customer already uses this phone number.")
            if not check_phone:
                raise HTTPException(status_code=409, detail=f"{matches[0].name} already uses this phone number. Pick that customer, or allow shared numbers in Settings > Business Operations.")
            raise HTTPException(status_code=409, detail={
                "code": "customer_phone_match",
                "customers": [{"id": row.id, "name": row.name, "phone": row.phone} for row in matches],
            })
    c = Customer(**data)
    stamp_tenant(c, request)
    db.add(c)
    db.flush()
    _log_customer_activity(
        db,
        user_id=current_user.id if current_user else None,
        action="Create",
        customer_id=c.id,
        description=f"Customer {c.name} created",
        new_value={"name": c.name, "phone": c.phone, "email": c.email},
    )
    db.commit()
    db.refresh(c)
    
    if c.phone:
        background_tasks.add_task(
            log_and_send_whatsapp,
            "customer_welcome",
            c.phone,
            {"customer_name": c.name},
            customer_id=c.id
        )
        
    return _serialize_customer(c, 0)

@router.get("/directory", dependencies=[Depends(require_permission("customers.view"))])
def customer_directory(
    request: Request,
    search: str = Query("", max_length=250),
    quick_filter: str = Query("all", pattern="^(all|vip|outstanding|recent)$"),
    sort: str = Query("name", pattern="^(name|phone|total_spent|loyalty_points|outstanding_balance|repairs_count|last_visit)$"),
    direction: str = Query("asc", pattern="^(asc|desc)$"),
    offset: int = Query(0, ge=0),
    limit: int = Query(25, ge=1, le=100),
    db: Session = Depends(get_db),
    user=Depends(get_current_user),
):
    sales = scope_query(db.query(
        Sale.customer_id.label("customer_id"),
        func.count(Sale.id).label("count"),
        func.sum(Sale.total).label("spent"),
        func.sum(_open_invoice_balance()).label("balance"),
        func.max(Sale.created_at).label("latest"),
    ), Sale, request).filter(Sale.is_voided.is_not(True))
    if not has_permission(db, user, "pos.view"):
        sales = sales.filter(false())
    sales = sales.group_by(Sale.customer_id).subquery()

    repairs = scope_query(db.query(
        RepairTicket.customer_id.label("customer_id"),
        func.count(RepairTicket.id).label("count"),
        func.max(RepairTicket.created_at).label("latest"),
    ), RepairTicket, request).filter(RepairTicket.is_deleted.is_(False))
    if not has_permission(db, user, "repairs.view"):
        repairs = repairs.filter(false())
    repairs = repairs.group_by(RepairTicket.customer_id).subquery()

    spent = func.coalesce(sales.c.spent, 0)
    balance = func.coalesce(sales.c.balance, 0)
    repair_count = func.coalesce(repairs.c.count, 0)
    last = case(
        ((repairs.c.latest.is_(None)) | (sales.c.latest >= repairs.c.latest), sales.c.latest),
        else_=repairs.c.latest,
    )
    directory = scope_query(db.query(Customer), Customer, request).filter(Customer.is_deleted.is_(False))
    directory = directory.outerjoin(sales, sales.c.customer_id == Customer.id).outerjoin(
        repairs, repairs.c.customer_id == Customer.id,
    )
    total_customers, with_email, outstanding, total_balance, vip = directory.with_entities(
        func.count(Customer.id),
        func.count(case((func.trim(Customer.email) != "", 1))),
        func.count(case((balance > 0, 1))),
        func.coalesce(func.sum(balance), 0),
        func.count(case((spent > 100000, 1))),
    ).one()

    term = search.strip()
    if term:
        directory = directory.filter(
            Customer.name.icontains(term, autoescape=True)
            | Customer.phone.icontains(term, autoescape=True)
            | Customer.email.icontains(term, autoescape=True)
            | Customer.address.icontains(term, autoescape=True)
        )
    if quick_filter == "vip":
        directory = directory.filter(spent > 100000)
    elif quick_filter == "outstanding":
        directory = directory.filter(balance > 0)
    elif quick_filter == "recent":
        directory = directory.filter(last >= utcnow() - timedelta(days=30))

    total = directory.with_entities(func.count(Customer.id)).scalar()
    sort_column = {
        "name": func.lower(Customer.name),
        "phone": Customer.phone,
        "total_spent": spent,
        "loyalty_points": spent,
        "outstanding_balance": balance,
        "repairs_count": repair_count,
        "last_visit": last,
    }[sort]
    order = sort_column.asc().nulls_first() if direction == "asc" else sort_column.desc().nulls_last()
    rows = directory.add_columns(spent, balance, repair_count, sales.c.count, last).order_by(
        order, Customer.id.asc(),
    ).offset(offset).limit(limit).all()
    customer_ids = [row[0].id for row in rows]
    warranties = dict(scope_query(
        db.query(WarrantyRecord.customer_id, func.count(WarrantyRecord.id)), WarrantyRecord, request,
    ).filter(
        WarrantyRecord.customer_id.in_(customer_ids),
        func.lower(func.trim(WarrantyRecord.status)) == "active",
    ).group_by(WarrantyRecord.customer_id).all()) if customer_ids else {}
    rules, used = loyalty_rules(db), points_used(db, request, customer_ids)
    items = [
        {
            **_serialize_customer(customer, warranties.get(customer.id, 0)),
            "total_spent": float(total_spent),
            "loyalty_points": points_left(total_spent, used.get(customer.id, 0), rules),
            "outstanding_balance": float(outstanding_balance),
            "repairs_count": count,
            "sales_count": sale_count or 0,
            "last_visit": format_iso_utc(last_visit),
        }
        for customer, total_spent, outstanding_balance, count, sale_count, last_visit in rows
    ]
    return {
        "items": items,
        "total": total,
        "stats": {
            "total": total_customers, "withEmail": with_email, "withOutstanding": outstanding,
            "totalOutstanding": float(total_balance), "vipCustomers": vip,
        },
    }


@router.get('/{customer_id}', dependencies=[Depends(require_permission("customers.view"))])
def get_customer(request: Request, customer_id: int, db: Session = Depends(get_db), _=Depends(get_current_user)):
    query = db.query(Customer).filter(Customer.id == customer_id, Customer.is_deleted == False)  # noqa: E712
    c = scope_query(query, Customer, request).first()
    if not c:
        raise HTTPException(status_code=404, detail="Customer not found")
    active_warranties = (
        db.query(func.count(WarrantyRecord.id))
        .filter(
            WarrantyRecord.customer_id == customer_id,
            func.lower(func.trim(WarrantyRecord.status)) == "active",
        )
        .scalar()
        or 0
    )
    return _serialize_customer(c, int(active_warranties or 0))

@router.put('/{customer_id}', dependencies=[Depends(require_permission("customers.edit"))])
def update_customer(request: Request, customer_id: int, payload: CustomerIn, db: Session = Depends(get_db), current_user=Depends(get_current_user)):
    c = scope_query(db.query(Customer).filter(Customer.id == customer_id, Customer.is_deleted == False), Customer, request).first()  # noqa: E712
    if not c:
        raise HTTPException(status_code=404, detail="Customer not found")
    old = _serialize_customer(c, 0)
    # A form that does not show a field must not erase it.
    for k, v in _validate_customer_payload(payload).items():
        if k in payload.model_fields_set:
            setattr(c, k, v)
    _log_customer_activity(
        db,
        user_id=current_user.id if current_user else None,
        action="Update",
        customer_id=c.id,
        description=f"Customer {c.name} updated",
        old_value={"name": old["name"], "phone": old["phone"], "email": old["email"]},
        new_value={"name": c.name, "phone": c.phone, "email": c.email},
    )
    db.commit()
    db.refresh(c)
    active_warranties = (
        db.query(func.count(WarrantyRecord.id))
        .filter(
            WarrantyRecord.customer_id == customer_id,
            func.lower(func.trim(WarrantyRecord.status)) == "active",
        )
        .scalar()
        or 0
    )
    return _serialize_customer(c, int(active_warranties or 0))

@router.delete('/{customer_id}', dependencies=[Depends(require_permission("customers.delete"))])
def delete_customer(request: Request, customer_id: int, db: Session = Depends(get_db), current_user=Depends(get_current_user)):
    c = scope_query(db.query(Customer).filter(Customer.id == customer_id, Customer.is_deleted == False), Customer, request).first()  # noqa: E712
    if not c:
        raise HTTPException(status_code=404, detail="Customer not found")
    has_financial_history = (
        db.query(Sale).filter(Sale.customer_id == customer_id).first() is not None
        or db.query(RepairTicket).filter(RepairTicket.customer_id == customer_id).first() is not None
    )
    if has_financial_history:
        raise HTTPException(
            status_code=400,
            detail="Customer has sales/repair history and cannot be deleted. Archive instead.",
        )
    c.is_deleted = True
    c.deleted_at = utcnow()
    c.deleted_by = current_user.id if current_user else None
    c.delete_reason = "Deleted from customer module"
    _log_customer_activity(
        db,
        user_id=current_user.id if current_user else None,
        action="Soft Delete",
        customer_id=c.id,
        description=f"Customer {c.name} archived",
        old_value={"is_deleted": False},
        new_value={"is_deleted": True, "deleted_at": c.deleted_at.isoformat()},
    )
    db.commit()
    return {"ok": True}


@router.post('/{customer_id}/restore', dependencies=[Depends(require_permission("customers.restore"))])
def restore_customer(request: Request, customer_id: int, db: Session = Depends(get_db), current_user=Depends(get_current_user)):
    c = scope_query(db.query(Customer).filter(Customer.id == customer_id, Customer.is_deleted == True), Customer, request).first()  # noqa: E712
    if not c:
        raise HTTPException(status_code=404, detail="Deleted customer not found")
    c.is_deleted = False
    c.deleted_at = None
    c.deleted_by = None
    c.delete_reason = None
    _log_customer_activity(
        db,
        user_id=current_user.id if current_user else None,
        action="Restore",
        customer_id=c.id,
        description=f"Customer {c.name} restored",
        old_value={"is_deleted": True},
        new_value={"is_deleted": False},
    )
    db.commit()
    return {"ok": True, "customer_id": c.id}

@router.get('/{customer_id}/history', dependencies=[Depends(require_permission("customers.view_history"))])
def customer_history(request: Request, customer_id: int, db: Session = Depends(get_db), _=Depends(get_current_user)):
    customer = scope_query(db.query(Customer).filter(Customer.id == customer_id, Customer.is_deleted == False), Customer, request).first()  # noqa: E712
    if not customer:
        raise HTTPException(status_code=404, detail="Customer not found")
    sales = db.query(Sale).filter(Sale.customer_id == customer_id).order_by(Sale.created_at.desc()).all()
    repairs = db.query(RepairTicket).filter(RepairTicket.customer_id == customer_id, RepairTicket.is_deleted == False).order_by(RepairTicket.created_at.desc()).all()  # noqa: E712
    advances = (
        db.query(AdvancePayment)
        .filter(AdvancePayment.customer_id == customer_id, AdvancePayment.is_deleted == False)  # noqa: E712
        .order_by(AdvancePayment.payment_date.desc(), AdvancePayment.id.desc())
        .all()
    )
    reservations = (
        db.query(ProductReservation)
        .filter(ProductReservation.customer_id == customer_id)
        .order_by(ProductReservation.created_at.desc(), ProductReservation.id.desc())
        .all()
    )
    return_cases = (
        db.query(ReturnCase)
        .filter(ReturnCase.customer_id == customer_id)
        .order_by(ReturnCase.created_at.desc())
        .all()
    )
    return_case_ids = [int(row.id) for row in return_cases]
    return_items = (
        db.query(ReturnItem)
        .filter(ReturnItem.return_id.in_(return_case_ids))
        .all()
        if return_case_ids
        else []
    )
    refunds = (
        db.query(RefundPayment)
        .join(ReturnCase, ReturnCase.id == RefundPayment.return_id)
        .filter(ReturnCase.customer_id == customer_id)
        .order_by(RefundPayment.created_at.desc())
        .all()
    )
    exchanges = (
        db.query(ExchangeRecord)
        .join(ReturnCase, ReturnCase.id == ExchangeRecord.return_id)
        .filter(ReturnCase.customer_id == customer_id)
        .order_by(ExchangeRecord.created_at.desc())
        .all()
    )
    return_item_map: dict[int, list[ReturnItem]] = {}
    for item in return_items:
        return_item_map.setdefault(int(item.return_id), []).append(item)
    repair_totals, repair_paid, repair_balances = _repair_financial_maps(db, [int(row.id) for row in repairs])
    unapplied_advances = sum(calc_advance_remaining(row) for row in advances)
    refunded_advances = sum(float(row.refunded_amount or 0) for row in advances)
    return {
        "loyalty": customer_points(db, request, customer_id),
        "customer": {
            "id": customer.id,
            "name": customer.name,
            "phone": customer.phone,
            "email": customer.email,
            "address": customer.address,
            "notes": customer.notes,
            "birthday": customer.birthday.isoformat() if customer.birthday else None,
        } if customer else None,
        "sales": [{"id": s.id, "total": s.total, "payment_method": s.payment_method, "created_at": format_iso_utc(s.created_at)} for s in sales],
        "advances": [
            {
                "id": row.id,
                "advance_number": row.advance_number,
                "advance_type": row.advance_type,
                "amount": float(row.amount or 0),
                "applied_amount": float(row.applied_amount or 0),
                "refunded_amount": float(row.refunded_amount or 0),
                "remaining_amount": calc_advance_remaining(row),
                "status": row.status,
                "repair_ticket_id": row.repair_ticket_id,
                "reservation_id": row.reservation_id,
                "invoice_id": row.invoice_id,
                "payment_method": row.payment_method,
                "payment_date": row.payment_date.isoformat() if row.payment_date else None,
            }
            for row in advances
        ],
        "reservations": [
            {
                "id": row.id,
                "reservation_number": row.reservation_number,
                "product_id": row.product_id,
                "requested_product_name": row.requested_product_name,
                "quantity": row.quantity,
                "estimated_total": float(row.estimated_total or 0),
                "advance_paid_total": float(row.advance_paid_total or 0),
                "balance_due": float(row.balance_due or 0),
                "status": row.status,
                "linked_invoice_id": row.linked_invoice_id,
                "created_at": row.created_at.isoformat() if row.created_at else None,
            }
            for row in reservations
        ],
        "advance_summary": {
            "total_advances_received": float(sum(float(row.amount or 0) for row in advances)),
            "unapplied_advances": float(unapplied_advances),
            "refunded_advances": float(refunded_advances),
            "pending_balances": float(sum(float(row.balance_due or 0) for row in reservations)),
        },
        "returns": [
            {
                "id": row.id,
                "return_number": row.return_number,
                "invoice_id": row.original_invoice_id,
                "return_type": row.return_type,
                "reason": row.reason,
                "inspection_status": row.inspection_status,
                "decision_status": row.decision_status,
                "refund_status": row.refund_status,
                "total_return_amount": float(row.total_return_amount or 0),
                "refund_amount": float(row.refund_amount or 0),
                "store_credit_amount": float(row.store_credit_amount or 0),
                "item_count": len(return_item_map.get(int(row.id), [])),
                "created_at": row.created_at.isoformat() if row.created_at else None,
            }
            for row in return_cases
        ],
        "return_refunds": [
            {
                "id": row.id,
                "refund_number": row.refund_number,
                "return_id": row.return_id,
                "refund_amount": float(row.refund_amount or 0),
                "refund_method": row.refund_method,
                "refund_status": row.refund_status,
                "created_at": row.created_at.isoformat() if row.created_at else None,
            }
            for row in refunds
        ],
        "return_exchanges": [
            {
                "id": row.id,
                "return_id": row.return_id,
                "new_invoice_id": row.new_invoice_id,
                "price_difference": float(row.price_difference or 0),
                "balance_to_pay": float(row.balance_to_pay or 0),
                "balance_to_refund": float(row.balance_to_refund or 0),
                "created_at": row.created_at.isoformat() if row.created_at else None,
            }
            for row in exchanges
        ],
        "repairs": [
            {
                "id": r.id,
                "ticket_no": r.ticket_no,
                "status": normalize_repair_status(r.status),
                "device_model": r.device_model,
                "created_at": r.created_at.isoformat(),
                "invoice_amount": repair_totals.get(int(r.id), float(r.estimated_cost or 0)),
                "invoice_paid": repair_paid.get(int(r.id), float(r.advance_payment or 0)),
                "invoice_balance": repair_balances.get(int(r.id), max(0.0, float(r.estimated_cost or 0) - float(r.advance_payment or 0))),
            }
            for r in repairs
        ]
    }

def _store_customer(db: Session, request: Request, customer_id: int) -> Customer:
    """The customer, only when it belongs to the store that is asking."""
    customer = scope_query(db.query(Customer), Customer, request).filter(
        Customer.id == customer_id, Customer.is_deleted.is_(False),
    ).first()
    if not customer:
        raise HTTPException(status_code=404, detail="Customer not found")
    return customer


@router.get('/{customer_id}/sales', dependencies=[Depends(require_permission("customers.view_history"))])
def customer_sales(request: Request, customer_id: int, db: Session = Depends(get_db), _=Depends(get_current_user)):
    _store_customer(db, request, customer_id)
    sales = scope_query(db.query(Sale), Sale, request).filter(
        Sale.customer_id == customer_id, Sale.is_deleted.is_(False),
    ).order_by(Sale.created_at.desc()).all()
    sale_ids = [s.id for s in sales]
    items_by_sale: dict[int, list[dict]] = {sid: [] for sid in sale_ids}
    if sale_ids:
        all_items = db.query(SaleItem).filter(SaleItem.sale_id.in_(sale_ids)).all()
        names = dict(db.query(InventoryItem.id, InventoryItem.name).filter(
            InventoryItem.id.in_({item.item_id for item in all_items if item.item_id})
        ).all())
        for item in all_items:
            items_by_sale.setdefault(item.sale_id, []).append({
                "id": item.id,
                "name": item.description or names.get(item.item_id) or "Item",
                "quantity": item.quantity,
                "price": float(item.price or 0),
                "total": float(item.price or 0) * float(item.quantity or 1),
                "is_labor": item.line_type in {"labor", "service"},
                "warranty_days": getattr(item, "warranty_days", 0) or 0,
            })
    
    user_ids = list({s.created_by for s in sales if s.created_by})
    users_map = {}
    if user_ids:
        users_map = {u.id: u.full_name or u.username for u in db.query(User).filter(User.id.in_(user_ids)).all()}

    result = []
    for s in sales:
        inv_code = s.invoice_no or f"INV-{s.id:06d}"
        result.append({
            "id": s.id,
            "invoice_no": inv_code,
            "total": float(s.total or 0),
            "subtotal": float(s.subtotal or s.total or 0),
            "amount_paid": float(s.amount_paid or 0),
            "balance_due": float(s.balance_due or 0),
            "payment_method": s.payment_method or "Cash",
            "cashier_name": users_map.get(s.created_by, "Store Staff"),
            "is_voided": bool(s.is_voided),
            "is_return": bool(s.is_return),
            "items": items_by_sale.get(s.id, []),
            "items_count": len(items_by_sale.get(s.id, [])),
            "created_at": format_iso_utc(s.created_at),
        })
    return result


@router.get('/{customer_id}/warranties', dependencies=[Depends(require_permission("customers.view_history"))])
def customer_warranties(request: Request, customer_id: int, db: Session = Depends(get_db), _=Depends(get_current_user)):
    _store_customer(db, request, customer_id)
    warranties = (
        db.query(WarrantyRecord)
        .filter(WarrantyRecord.customer_id == customer_id, WarrantyRecord.is_deleted == False)  # noqa: E712
        .order_by(WarrantyRecord.created_at.desc())
        .all()
    )
    now_dt = utcnow()
    res = []
    for w in warranties:
        remaining_days = 0
        if w.end_date:
            try:
                diff = (w.end_date - now_dt).total_seconds() / 86400.0
                remaining_days = max(0, int(diff))
            except Exception:
                remaining_days = 0
        res.append({
            "id": w.id,
            "warranty_code": getattr(w, "warranty_code", None) or f"WAR-{w.id:05d}",
            "product_or_service_name": w.product_or_service_name or "Product / Repair Service",
            "imei_or_serial": w.imei_or_serial or w.serial_number or w.imei or "-",
            "warranty_type": w.warranty_type or "standard",
            "status": w.status or ("active" if remaining_days > 0 else "expired"),
            "warranty_days": w.warranty_days or 0,
            "start_date": format_iso_utc(w.start_date) if w.start_date else None,
            "end_date": format_iso_utc(w.end_date) if w.end_date else None,
            "remaining_days": remaining_days,
            "repair_ticket_id": w.repair_ticket_id,
            "invoice_id": w.invoice_id,
        })
    return res

@router.get('/{customer_id}/repairs', dependencies=[Depends(require_permission("customers.view_history"))])
def customer_repairs(request: Request, customer_id: int, db: Session = Depends(get_db), _=Depends(get_current_user)):
    _store_customer(db, request, customer_id)
    repairs = db.query(RepairTicket).filter(RepairTicket.customer_id == customer_id, RepairTicket.is_deleted == False).order_by(RepairTicket.created_at.desc()).all()  # noqa: E712
    repair_totals, repair_paid, repair_balances = _repair_financial_maps(db, [int(row.id) for row in repairs])
    return [
        {
            "id": r.id,
            "ticket_no": r.ticket_no,
            "status": normalize_repair_status(r.status),
            "device_model": r.device_model,
            "issue": r.issue,
            "technician": r.technician,
            "estimated_cost": float(r.estimated_cost or 0),
            "advance_payment": float(r.advance_payment or 0),
            "invoice_amount": repair_totals.get(int(r.id), float(r.estimated_cost or 0)),
            "invoice_paid": repair_paid.get(int(r.id), float(r.advance_payment or 0)),
            "invoice_balance": repair_balances.get(int(r.id), max(0.0, float(r.estimated_cost or 0) - float(r.advance_payment or 0))),
            "created_at": format_iso_utc(r.created_at),
            "delivered_at": format_iso_utc(r.delivered_at),
        }
        for r in repairs
    ]


@router.get('/{customer_id}/advances', dependencies=[Depends(require_permission("customers.view_balance"))])
def customer_advances(request: Request, customer_id: int, db: Session = Depends(get_db), _=Depends(get_current_user)):
    _store_customer(db, request, customer_id)
    advances = (
        db.query(AdvancePayment)
        .filter(AdvancePayment.customer_id == customer_id, AdvancePayment.is_deleted == False)  # noqa: E712
        .order_by(AdvancePayment.payment_date.desc(), AdvancePayment.id.desc())
        .all()
    )
    return [
        {
            "id": row.id,
            "advance_number": row.advance_number,
            "advance_type": row.advance_type,
            "amount": float(row.amount or 0),
            "applied_amount": float(row.applied_amount or 0),
            "refunded_amount": float(row.refunded_amount or 0),
            "remaining_amount": calc_advance_remaining(row),
            "status": row.status,
            "repair_ticket_id": row.repair_ticket_id,
            "reservation_id": row.reservation_id,
            "invoice_id": row.invoice_id,
            "payment_method": row.payment_method,
            "payment_date": row.payment_date.isoformat() if row.payment_date else None,
            "notes": row.notes,
        }
        for row in advances
    ]
