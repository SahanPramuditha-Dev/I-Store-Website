"""What surrounds a sale: quotations, instalment plans, trade-ins and loyalty points."""

import json
from calendar import monthrange
from datetime import date, timedelta
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session, joinedload

from app.auth import get_current_user, require_permission
from app.core.tenant_guard import scope_query, stamp_tenant
from app.database import get_db
from app.models import (
    Customer, InstalmentPlan, InventoryItem, InventorySerial, LoyaltyRedemption, Quotation, Sale, StockMovement,
    StolenDeviceBlacklist, StoreCredit, TradeIn,
)
from app.routers.pos_router import _inventory_card_payload
from app.services.advance_service import get_reserved_quantities
from app.services.domain_audit_service import record_domain_audit
from app.services.instalment_service import plan_state, shop_today
from app.services.loyalty_service import customer_points
from app.services.numbering_service import next_number
from app.utils.time import format_iso_utc

router = APIRouter(tags=["sales desk"])
CAN_SEE, CAN_SELL = Depends(require_permission("pos.view")), Depends(require_permission("pos.checkout"))


def _own(db: Session, model, request: Request, row_id: int, name: str, *, branch_scoped: bool = False):
    row = scope_query(db.query(model).filter(model.id == row_id), model, request, branch_scoped=branch_scoped).first()
    if row is None:
        raise HTTPException(status_code=404, detail=f"{name} was not found.")
    return row


def _own_customer(db: Session, request: Request, customer_id: int) -> Customer:
    customer = _own(db, Customer, request, customer_id, "The customer")
    if customer.is_deleted:
        raise HTTPException(status_code=404, detail="The customer was not found.")
    return customer


def _give_credit(db: Session, request: Request, customer_id: int, amount: float, user) -> StoreCredit:
    credit = StoreCredit(
        credit_number=next_number(db, "CRD"), customer_id=customer_id, amount=amount, remaining_amount=amount,
        status="active", created_by=user.id,
    )
    stamp_tenant(credit, request)
    db.add(credit)
    db.flush()
    return credit


def _audit(db: Session, user, action: str, module: str, row_id: int, after: dict) -> None:
    record_domain_audit(db, action=action, module=module, target_type=module, target_id=row_id, new_value=after, user=user)


# Quotations ---------------------------------------------------------------------------------------

class QuoteLine(BaseModel):
    item_id: int | None = None
    name: str = Field(min_length=1, max_length=200)
    quantity: float = Field(gt=0)
    price: float = Field(ge=0)


class QuotationIn(BaseModel):
    customer_id: int | None = None
    customer_name: str = Field(default="", max_length=120)
    customer_phone: str = Field(default="", max_length=40)
    lines: list[QuoteLine] = Field(min_length=1, max_length=200)
    discount_amount: float = Field(default=0, ge=0)
    valid_until: date | None = None
    note: str = Field(default="", max_length=2000)


class QuotationStatusIn(BaseModel):
    status: Literal["open", "declined", "sold"]
    sale_id: int | None = None


def _quotation(row: Quotation, today: date) -> dict:
    expired = row.status == "open" and row.valid_until is not None and row.valid_until < today
    return {
        "id": row.id, "quote_no": row.quote_no, "customer_id": row.customer_id, "customer_name": row.customer_name or "",
        "customer_phone": row.customer_phone or "", "lines": json.loads(row.lines_json or "[]"),
        "discount_amount": row.discount_amount, "total": row.total, "note": row.note or "",
        "valid_until": row.valid_until.isoformat() if row.valid_until else None,
        "status": "expired" if expired else row.status, "sale_id": row.sale_id, "created_at": format_iso_utc(row.created_at),
    }


def _fill_quotation(db: Session, request: Request, row: Quotation, payload: QuotationIn) -> None:
    customer = _own_customer(db, request, payload.customer_id) if payload.customer_id else None
    item_ids = {line.item_id for line in payload.lines if line.item_id}
    found = {item_id for (item_id,) in scope_query(
        db.query(InventoryItem.id).filter(InventoryItem.id.in_(item_ids)), InventoryItem, request)}
    if item_ids - found:
        raise HTTPException(status_code=400, detail="One of the products is no longer in the product list.")
    subtotal = sum(round(line.quantity * line.price, 2) for line in payload.lines)
    if payload.discount_amount > subtotal:
        raise HTTPException(status_code=400, detail="The discount is larger than the total.")
    row.customer_id = customer.id if customer else None
    row.customer_name = customer.name if customer else payload.customer_name.strip()
    row.customer_phone = customer.phone if customer else payload.customer_phone.strip()
    row.lines_json = json.dumps([line.model_dump() for line in payload.lines])
    row.discount_amount = round(payload.discount_amount, 2)
    row.total = round(subtotal - payload.discount_amount, 2)
    row.valid_until, row.note = payload.valid_until, payload.note.strip()


@router.get("/quotations", dependencies=[CAN_SEE])
def list_quotations(request: Request, db: Session = Depends(get_db)):
    today = shop_today(db, request)
    rows = scope_query(db.query(Quotation), Quotation, request, branch_scoped=True).order_by(Quotation.id.desc()).limit(500)
    return [_quotation(row, today) for row in rows]


@router.get("/quotations/{quotation_id}", dependencies=[CAN_SEE])
def get_quotation(quotation_id: int, request: Request, db: Session = Depends(get_db)):
    """With today's stock and rules of each product, so the till can sell it."""
    result = _quotation(_own(db, Quotation, request, quotation_id, "The quotation", branch_scoped=True), shop_today(db, request))
    item_ids = [line["item_id"] for line in result["lines"] if line["item_id"]]
    items = scope_query(db.query(InventoryItem).filter(
        InventoryItem.id.in_(item_ids), InventoryItem.is_deleted.is_(False)), InventoryItem, request, branch_scoped=True).all()
    reserved = get_reserved_quantities(db, [item.id for item in items])
    cards = {item.id: _inventory_card_payload(item, reserved.get(item.id, 0)) for item in items}
    for line in result["lines"]:
        line["product"] = cards.get(line["item_id"])
    return result


@router.post("/quotations", dependencies=[CAN_SELL])
def create_quotation(payload: QuotationIn, request: Request, db: Session = Depends(get_db), user=Depends(get_current_user)):
    row = Quotation(quote_no=next_number(db, "QUO"), created_by=user.id)
    _fill_quotation(db, request, row, payload)
    stamp_tenant(row, request)
    db.add(row)
    db.commit()
    return _quotation(row, shop_today(db, request))


@router.put("/quotations/{quotation_id}", dependencies=[CAN_SELL])
def update_quotation(quotation_id: int, payload: QuotationIn, request: Request, db: Session = Depends(get_db)):
    row = _own(db, Quotation, request, quotation_id, "The quotation", branch_scoped=True)
    if row.status == "sold":
        raise HTTPException(status_code=400, detail="This quotation is already sold. Make a new one instead.")
    _fill_quotation(db, request, row, payload)
    row.status = "open"
    db.commit()
    return _quotation(row, shop_today(db, request))


@router.post("/quotations/{quotation_id}/status", dependencies=[CAN_SELL])
def set_quotation_status(quotation_id: int, payload: QuotationStatusIn, request: Request, db: Session = Depends(get_db)):
    row = _own(db, Quotation, request, quotation_id, "The quotation", branch_scoped=True)
    if row.status == "sold":
        raise HTTPException(status_code=400, detail="This quotation is already sold.")
    if payload.status == "sold":
        row.sale_id = _own(db, Sale, request, payload.sale_id or 0, "The invoice").id
    row.status = payload.status
    db.commit()
    return _quotation(row, shop_today(db, request))


# Instalments --------------------------------------------------------------------------------------

class InstalmentPlanIn(BaseModel):
    sale_id: int
    parts: int = Field(ge=1, le=60)
    first_due: date
    every: Literal["week", "two_weeks", "month"] = "month"
    note: str = Field(default="", max_length=1000)


def _due_dates(first: date, every: str, parts: int) -> list[date]:
    if every != "month":
        return [first + timedelta(days=(7 if every == "week" else 14) * index) for index in range(parts)]
    dates = []
    for index in range(parts):
        year, month = divmod(first.year * 12 + first.month - 1 + index, 12)
        # A plan that starts on the 31st falls on the last day of shorter months.
        dates.append(date(year, month + 1, min(first.day, monthrange(year, month + 1)[1])))
    return dates


def _plan(plan: InstalmentPlan, sale: Sale, today: date) -> dict:
    return {
        "id": plan.id, "sale_id": sale.id, "invoice_no": sale.invoice_no, "customer_id": sale.customer_id,
        "customer_name": sale.customer.name if sale.customer else "", "customer_phone": sale.customer.phone if sale.customer else "",
        "total": float(sale.total or 0), "amount": plan.amount, "note": plan.note or "", "created_at": format_iso_utc(plan.created_at),
        **plan_state(plan, sale, today),
    }


@router.get("/instalments", dependencies=[CAN_SEE])
def list_plans(request: Request, sale_id: int | None = None, db: Session = Depends(get_db)):
    today = shop_today(db, request)
    query = scope_query(db.query(InstalmentPlan).options(joinedload(InstalmentPlan.sale).joinedload(Sale.customer)),
                        InstalmentPlan, request, branch_scoped=True)
    if sale_id:
        query = query.filter(InstalmentPlan.sale_id == sale_id)
    return [_plan(row, row.sale, today) for row in query.order_by(InstalmentPlan.id.desc()).limit(1000)]


@router.post("/instalments", dependencies=[CAN_SELL])
def create_plan(payload: InstalmentPlanIn, request: Request, db: Session = Depends(get_db), user=Depends(get_current_user)):
    sale = _own(db, Sale, request, payload.sale_id, "The invoice", branch_scoped=True)
    owed, today = round(float(sale.balance_due or 0), 2), shop_today(db, request)
    if sale.is_voided or sale.is_return or owed <= 0:
        raise HTTPException(status_code=400, detail="Nothing is owed on this invoice.")
    if not sale.customer_id:
        raise HTTPException(status_code=400, detail="Instalments need a customer on the invoice.")
    if payload.first_due < today:
        raise HTTPException(status_code=400, detail="The first payment cannot be due in the past.")
    if db.query(InstalmentPlan.id).filter(InstalmentPlan.sale_id == sale.id, InstalmentPlan.status == "active").first():
        raise HTTPException(status_code=400, detail="This invoice already has an instalment plan.")
    cents = round(owed * 100)
    if cents < payload.parts:
        raise HTTPException(status_code=400, detail="There are more instalments than cents to pay.")
    part = cents // payload.parts // 100 * 100 or cents // payload.parts  # whole rupees, the last one takes the rest
    dates = _due_dates(payload.first_due, payload.every, payload.parts)
    amounts = [part] * (payload.parts - 1)
    amounts.append(cents - sum(amounts))
    plan = InstalmentPlan(
        sale_id=sale.id, amount=owed, note=payload.note.strip(), created_by=user.id,
        schedule_json=json.dumps([{"due": due.isoformat(), "amount": amount / 100} for due, amount in zip(dates, amounts)]),
    )
    stamp_tenant(plan, request)
    db.add(plan)
    db.flush()
    _audit(db, user, "instalment_plan_created", "instalments", plan.id, {"invoice": sale.invoice_no, "amount": owed, "parts": payload.parts})
    db.commit()
    return _plan(plan, sale, today)


@router.post("/instalments/{plan_id}/cancel", dependencies=[CAN_SELL])
def cancel_plan(plan_id: int, request: Request, db: Session = Depends(get_db), user=Depends(get_current_user)):
    """Ends the dates only. What is owed on the invoice stays owed."""
    plan = _own(db, InstalmentPlan, request, plan_id, "The instalment plan", branch_scoped=True)
    plan.status = "cancelled"
    _audit(db, user, "instalment_plan_cancelled", "instalments", plan.id, {"sale_id": plan.sale_id})
    db.commit()
    return _plan(plan, plan.sale, shop_today(db, request))


# Trade-ins ----------------------------------------------------------------------------------------

class TradeInIn(BaseModel):
    customer_id: int
    device_name: str = Field(min_length=2, max_length=200)
    imei: str = Field(default="", max_length=60)
    condition: str = Field(default="Used", max_length=60)
    value: float = Field(gt=0)
    sale_price: float = Field(default=0, ge=0)
    seller_id_number: str = Field(default="", max_length=40)
    note: str = Field(default="", max_length=1000)


def _trade_in(row: TradeIn, credit: StoreCredit | None = None) -> dict:
    return {
        "id": row.id, "trade_no": row.trade_no, "customer_id": row.customer_id,
        "customer_name": row.customer.name if row.customer else "", "customer_phone": row.customer.phone if row.customer else "",
        "seller_id_number": row.seller_id_number or "", "device_name": row.device_name, "imei": row.imei or "",
        "condition": row.condition or "", "value": row.value, "sale_price": row.sale_price, "note": row.note or "",
        "item_id": row.item_id, "status": row.status, "created_at": format_iso_utc(row.created_at),
        "credit_number": credit.credit_number if credit else None, "credit_left": float(credit.remaining_amount or 0) if credit else 0,
    }


@router.get("/trade-ins", dependencies=[CAN_SEE])
def list_trade_ins(request: Request, db: Session = Depends(get_db)):
    rows = scope_query(db.query(TradeIn, StoreCredit).outerjoin(StoreCredit, StoreCredit.id == TradeIn.store_credit_id),
                       TradeIn, request, branch_scoped=True).order_by(TradeIn.id.desc()).limit(500)
    return [_trade_in(row, credit) for row, credit in rows]


@router.post("/trade-ins", dependencies=[CAN_SELL])
def create_trade_in(payload: TradeInIn, request: Request, db: Session = Depends(get_db), user=Depends(get_current_user)):
    """Puts the device in stock at what was paid for it, and gives the customer that amount as store credit."""
    customer = _own_customer(db, request, payload.customer_id)
    imei, value = "".join(payload.imei.split()), round(payload.value, 2)
    serial = None
    if imei:
        blocked = db.query(StolenDeviceBlacklist).filter(StolenDeviceBlacklist.imei == imei).first()
        if blocked:
            raise HTTPException(status_code=400, detail=f"Do not buy this device. Its IMEI is on the blocked list: {blocked.reason or 'reported lost or stolen'}.")
        serial = db.query(InventorySerial).filter(InventorySerial.serial_number == imei).first()
        if serial and serial.status not in ("sold", "voided"):
            raise HTTPException(status_code=400, detail="A device with this IMEI is already in stock.")
        if serial and scope_query(db.query(InventoryItem.id).filter(InventoryItem.id == serial.item_id), InventoryItem, request).first() is None:
            raise HTTPException(status_code=400, detail="This IMEI is already registered.")
    number = next_number(db, "TRD")
    item = InventoryItem(
        name=f"{payload.device_name.strip()} (used)", category="Used devices", condition="Used", product_type="Retail",
        sku=number, barcode=number, quantity=1, cost_price=value, sale_price=round(payload.sale_price, 2),
        low_stock_threshold=0, has_serials=bool(imei),
    )
    stamp_tenant(item, request)
    db.add(item)
    db.flush()
    if serial:  # sold here before, now it is back
        serial.item_id, serial.status, serial.sale_id = item.id, "in_stock", None
    elif imei:
        db.add(InventorySerial(item_id=item.id, serial_number=imei, status="in_stock"))
    credit = _give_credit(db, request, customer.id, value, user)
    row = TradeIn(
        trade_no=number, customer_id=customer.id, seller_id_number=payload.seller_id_number.strip(), device_name=payload.device_name.strip(),
        imei=imei, condition=payload.condition.strip(), value=value, sale_price=round(payload.sale_price, 2), note=payload.note.strip(),
        item_id=item.id, store_credit_id=credit.id, created_by=user.id,
    )
    stamp_tenant(row, request)
    db.add(row)
    db.flush()
    db.add(StockMovement(item_id=item.id, user_id=user.id, movement_type="TRADE_IN", quantity=1,
                         reference_type="trade_in", reference_id=row.id, note=f"Trade-in {number}"))
    _audit(db, user, "trade_in_accepted", "trade_ins", row.id, {"trade_no": number, "value": value, "credit": credit.credit_number})
    db.commit()
    return _trade_in(row, credit)


@router.post("/trade-ins/{trade_in_id}/cancel", dependencies=[CAN_SELL])
def cancel_trade_in(trade_in_id: int, request: Request, db: Session = Depends(get_db), user=Depends(get_current_user)):
    row = _own(db, TradeIn, request, trade_in_id, "The trade-in", branch_scoped=True)
    item, credit = db.get(InventoryItem, row.item_id), db.get(StoreCredit, row.store_credit_id)
    if row.status == "cancelled":
        raise HTTPException(status_code=400, detail="This trade-in is already cancelled.")
    if credit is None or credit.status != "active" or round(credit.remaining_amount - credit.amount, 2) != 0:
        raise HTTPException(status_code=400, detail="The customer has already used the credit, so the trade-in cannot be cancelled.")
    if item is None or item.quantity != 1 or get_reserved_quantities(db, [item.id]).get(item.id):
        raise HTTPException(status_code=400, detail="The device is sold or reserved, so the trade-in cannot be cancelled.")
    item.quantity, item.is_deleted = 0, True
    db.query(InventorySerial).filter(InventorySerial.item_id == item.id).update({"status": "voided"})
    credit.status, credit.remaining_amount, row.status = "cancelled", 0, "cancelled"
    db.add(StockMovement(item_id=item.id, user_id=user.id, movement_type="TRADE_IN", quantity=-1,
                         reference_type="trade_in", reference_id=row.id, note=f"Trade-in {row.trade_no} cancelled"))
    _audit(db, user, "trade_in_cancelled", "trade_ins", row.id, {"trade_no": row.trade_no})
    db.commit()
    return _trade_in(row, credit)


# Loyalty points -----------------------------------------------------------------------------------

class UsePointsIn(BaseModel):
    points: int = Field(gt=0)


@router.get("/loyalty/{customer_id}", dependencies=[CAN_SEE])
def get_points(customer_id: int, request: Request, db: Session = Depends(get_db)):
    return customer_points(db, request, _own_customer(db, request, customer_id).id)


@router.post("/loyalty/{customer_id}/use", dependencies=[CAN_SELL])
def use_points(customer_id: int, payload: UsePointsIn, request: Request, db: Session = Depends(get_db), user=Depends(get_current_user)):
    """Turns points into store credit, which the till takes like any other."""
    _own_customer(db, request, customer_id)
    state = customer_points(db, request, customer_id)
    if not state["can_use"]:
        raise HTTPException(status_code=400, detail="This customer cannot use points yet.")
    if not state["min_points"] <= payload.points <= state["points"]:
        raise HTTPException(status_code=400, detail=f"Choose from {state['min_points']} to {state['points']} points.")
    amount = round(payload.points * state["point_value"], 2)
    credit = _give_credit(db, request, customer_id, amount, user)
    row = LoyaltyRedemption(customer_id=customer_id, points=payload.points, amount=amount, store_credit_id=credit.id, created_by=user.id)
    stamp_tenant(row, request)
    db.add(row)
    db.flush()
    _audit(db, user, "loyalty_points_used", "loyalty", row.id, {"points": payload.points, "amount": amount, "credit": credit.credit_number})
    db.commit()
    return {**customer_points(db, request, customer_id), "store_credit": {
        "id": credit.id, "credit_number": credit.credit_number, "remaining_amount": amount}}
