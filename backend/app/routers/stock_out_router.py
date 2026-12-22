"""Stock that leaves without a sale: to another branch, or back to the supplier."""

import json

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy import or_
from sqlalchemy.orm import Session, joinedload

from app.auth import get_current_user, require_permission
from app.core.tenant_guard import get_tenant_context, scope_query, stamp_tenant
from app.database import get_db
from app.models import Branch, InventoryItem, InventorySerial, StockMovement, StockTransfer, Supplier, SupplierLedgerEntry, SupplierReturn
from app.services.accounting_ledger_service import record_ledger_entry
from app.services.advance_service import get_reserved_quantities
from app.services.domain_audit_service import record_domain_audit
from app.services.numbering_service import next_number
from app.services.settings_policy_service import is_manager_or_higher
from app.utils.time import format_iso_utc, utcnow

router = APIRouter(tags=["stock out"])

# A product carried to another branch keeps everything but its stock and its place in the shop.
NOT_COPIED = {"id", "uuid", "branch_id", "store_id", "device_id", "sku", "quantity", "damaged_quantity", "location", "created_at", "updated_at",
              "sync_status", "sync_version"}


class OutLine(BaseModel):
    item_id: int
    quantity: float = Field(gt=0)
    serial_ids: list[int] = Field(default_factory=list)


class TransferIn(BaseModel):
    to_branch_id: int
    lines: list[OutLine] = Field(min_length=1, max_length=200)
    note: str = Field(default="", max_length=1000)


class ReturnLine(OutLine):
    unit_cost: float = Field(ge=0)
    from_damaged: bool = False


class SupplierReturnIn(BaseModel):
    supplier_id: int
    lines: list[ReturnLine] = Field(min_length=1, max_length=200)
    reason: str = Field(default="", max_length=1000)


def _take_items(db: Session, request: Request, lines: list) -> dict[int, InventoryItem]:
    """The products of the lines, after checking that every line can really leave."""
    ids = [line.item_id for line in lines]
    keys = [(line.item_id, getattr(line, "from_damaged", False)) for line in lines]
    if len(set(keys)) != len(keys):
        raise HTTPException(status_code=400, detail="A product is listed twice. Put its quantity on one line.")
    items = {row.id: row for row in scope_query(db.query(InventoryItem).filter(
        InventoryItem.id.in_(ids), InventoryItem.is_deleted.is_(False)), InventoryItem, request, branch_scoped=True)}
    reserved = get_reserved_quantities(db, ids)
    for line in lines:
        item = items.get(line.item_id)
        if item is None:
            raise HTTPException(status_code=404, detail="One of the products is not in this branch.")
        damaged = getattr(line, "from_damaged", False)
        free = float((item.damaged_quantity if damaged else item.quantity) or 0) - (0 if damaged else reserved.get(item.id, 0))
        if line.quantity > free:
            raise HTTPException(status_code=400, detail=f"Only {max(0, free):g} of {item.name} can leave{' from the damaged stock' if damaged else ''}.")
        if line.quantity % 1 and not (item.allow_decimal_qty or item.is_weighted):
            raise HTTPException(status_code=400, detail=f"{item.name} is counted in whole pieces.")
        if item.has_serials:
            wanted = set(line.serial_ids)
            state = "damaged" if damaged else "in_stock"
            known = db.query(InventorySerial).filter(InventorySerial.item_id == item.id, InventorySerial.status == state)
            if known.count() and (len(wanted) != line.quantity or known.filter(InventorySerial.id.in_(wanted)).count() != len(wanted)):
                raise HTTPException(status_code=400, detail=f"Tick the {line.quantity:g} IMEI or serial numbers of {item.name} that leave.")
    return items


def _set_serials(db: Session, serial_ids: list[int], **values) -> None:
    if serial_ids:
        db.query(InventorySerial).filter(InventorySerial.id.in_(serial_ids)).update(values, synchronize_session=False)


def _move(db: Session, user, item: InventoryItem, kind: str, quantity: float, reference: tuple[str, int], note: str) -> None:
    db.add(StockMovement(item_id=item.id, user_id=user.id, movement_type=kind, quantity=quantity,
                         reference_type=reference[0], reference_id=reference[1], note=note))


@router.get("/stock-out/products", dependencies=[Depends(require_permission("inventory.view"))])
def products_here(request: Request, q: str = Query(default="", max_length=100), db: Session = Depends(get_db)):
    """Products of this branch, with the numbers that can be ticked for the ones tracked by IMEI or serial."""
    term = q.strip()
    query = scope_query(db.query(InventoryItem).filter(InventoryItem.is_deleted.is_(False)), InventoryItem, request, branch_scoped=True)
    if term:
        query = query.filter(or_(*(column.icontains(term, autoescape=True) for column in (InventoryItem.name, InventoryItem.sku, InventoryItem.barcode))))
    items = query.order_by(InventoryItem.name, InventoryItem.id).limit(12).all()
    reserved = get_reserved_quantities(db, [item.id for item in items])
    serials: dict[int, list] = {}
    for row in db.query(InventorySerial).filter(
            InventorySerial.item_id.in_([item.id for item in items if item.has_serials]), InventorySerial.status.in_(["in_stock", "damaged"])):
        serials.setdefault(row.item_id, []).append({"id": row.id, "number": row.serial_number, "status": row.status})
    return [{
        "id": item.id, "name": item.name, "sku": item.sku, "cost_price": float(item.cost_price or 0),
        "free": max(0, float(item.quantity or 0) - reserved.get(item.id, 0)), "damaged": float(item.damaged_quantity or 0),
        "serials": serials.get(item.id, []),
    } for item in items]


# Transfers ----------------------------------------------------------------------------------------

def _branches(db: Session, request: Request) -> dict[int, str]:
    organization_id, _ = get_tenant_context(request)
    return {row.id: row.name for row in db.query(Branch).filter(Branch.organization_id == organization_id, Branch.is_active.is_(True))}


def _transfer(row: StockTransfer, names: dict[int, str], branch_id: int | None) -> dict:
    lines = json.loads(row.lines_json or "[]")
    return {
        "id": row.id, "transfer_no": row.transfer_no, "from_branch": names.get(row.branch_id, "Unknown branch"),
        "to_branch": names.get(row.to_branch_id, "Unknown branch"), "to_branch_id": row.to_branch_id, "lines": lines,
        "pieces": sum(line["quantity"] for line in lines), "cost": round(sum(line["quantity"] * line["unit_cost"] for line in lines), 2),
        "note": row.note or "", "status": row.status, "incoming": row.to_branch_id == branch_id,
        "created_at": format_iso_utc(row.created_at), "closed_at": format_iso_utc(row.closed_at) if row.closed_at else None,
    }


def _open_transfer(db: Session, request: Request, transfer_id: int, *, receiving: bool, user) -> StockTransfer:
    row = scope_query(db.query(StockTransfer).filter(StockTransfer.id == transfer_id), StockTransfer, request).first()
    if row is None:
        raise HTTPException(status_code=404, detail="The transfer was not found.")
    if row.status != "sent":
        raise HTTPException(status_code=400, detail=f"This transfer is already {row.status}.")
    _, branch_id = get_tenant_context(request)
    if branch_id != (row.to_branch_id if receiving else row.branch_id) and not is_manager_or_higher(user):
        raise HTTPException(status_code=403, detail=f"Only the {'receiving' if receiving else 'sending'} branch or a manager can do this.")
    return row


@router.get("/stock-transfers", dependencies=[Depends(require_permission("inventory.view"))])
def list_transfers(request: Request, db: Session = Depends(get_db)):
    names, (_, branch_id) = _branches(db, request), get_tenant_context(request)
    query = scope_query(db.query(StockTransfer), StockTransfer, request)
    if branch_id is not None:
        query = query.filter(or_(StockTransfer.branch_id == branch_id, StockTransfer.to_branch_id == branch_id))
    return {
        "branches": [{"id": key, "name": name} for key, name in names.items() if key != branch_id], "here": names.get(branch_id),
        "items": [_transfer(row, names, branch_id) for row in query.order_by(StockTransfer.id.desc()).limit(500)],
    }


@router.post("/stock-transfers", dependencies=[Depends(require_permission("inventory.adjust_stock"))])
def send_transfer(payload: TransferIn, request: Request, db: Session = Depends(get_db), user=Depends(get_current_user)):
    names, (_, branch_id) = _branches(db, request), get_tenant_context(request)
    if branch_id is None:
        raise HTTPException(status_code=400, detail="Choose the branch you are working in first.")
    if payload.to_branch_id == branch_id or payload.to_branch_id not in names:
        raise HTTPException(status_code=400, detail="Choose another branch to send to.")
    items = _take_items(db, request, payload.lines)
    row = StockTransfer(transfer_no=next_number(db, "TRF"), to_branch_id=payload.to_branch_id, note=payload.note.strip(), created_by=user.id)
    stamp_tenant(row, request)
    lines = []
    for line in payload.lines:
        item = items[line.item_id]
        if item.branch_id is None:
            raise HTTPException(status_code=400, detail=f"{item.name} is shared by every branch, so it does not need a transfer.")
        lines.append({"item_id": item.id, "name": item.name, "sku": item.sku, "quantity": line.quantity,
                      "unit_cost": float(item.cost_price or 0), "serial_ids": line.serial_ids})
    row.lines_json = json.dumps(lines)
    db.add(row)
    db.flush()
    for line in lines:
        items[line["item_id"]].quantity -= line["quantity"]
        _set_serials(db, line["serial_ids"], status="in_transfer")
        _move(db, user, items[line["item_id"]], "TRANSFER_OUT", -line["quantity"], ("stock_transfer", row.id), f"{row.transfer_no} to {names[row.to_branch_id]}")
    record_domain_audit(db, action="transfer_sent", module="inventory", target_type="stock_transfer", target_id=row.id, new_value={"transfer_no": row.transfer_no}, user=user)
    db.commit()
    return _transfer(row, names, branch_id)


def _item_in_branch(db: Session, source: InventoryItem, branch: Branch) -> InventoryItem:
    """The same product in the other branch. SKUs are unique in the business, so a copy gets the branch code behind it."""
    base = source.sku or f"ITEM-{source.id}"
    own = db.query(InventoryItem).filter(
        InventoryItem.organization_id == source.organization_id, InventoryItem.branch_id == branch.id, InventoryItem.is_deleted.is_(False))
    same = [InventoryItem.sku == f"{base}-{branch.code}"]
    if source.barcode:
        same.append(InventoryItem.barcode == source.barcode)
    found = own.filter(or_(*same)).first()
    if found:
        return found
    values = {column.key: getattr(source, column.key) for column in InventoryItem.__table__.columns if column.key not in NOT_COPIED}
    sku = f"{base}-{branch.code}"
    if db.query(InventoryItem.id).filter(InventoryItem.organization_id == source.organization_id, InventoryItem.sku == sku).first():
        sku = f"{sku}-{source.id}"
    copy = InventoryItem(**{**values, "branch_id": branch.id, "sku": sku, "quantity": 0, "damaged_quantity": 0, "is_deleted": False,
                            "deleted_at": None, "deleted_by": None, "delete_reason": None})
    db.add(copy)
    db.flush()
    return copy


@router.post("/stock-transfers/{transfer_id}/receive", dependencies=[Depends(require_permission("inventory.adjust_stock"))])
def receive_transfer(transfer_id: int, request: Request, db: Session = Depends(get_db), user=Depends(get_current_user)):
    row = _open_transfer(db, request, transfer_id, receiving=True, user=user)
    branch = db.get(Branch, row.to_branch_id)
    for line in json.loads(row.lines_json):
        item = _item_in_branch(db, db.get(InventoryItem, line["item_id"]), branch)
        before, quantity = float(item.quantity or 0), line["quantity"]
        item.cost_price = round((before * float(item.cost_price or 0) + quantity * line["unit_cost"]) / (before + quantity), 2)
        item.quantity = before + quantity
        _set_serials(db, line["serial_ids"], status="in_stock", item_id=item.id)
        _move(db, user, item, "TRANSFER_IN", quantity, ("stock_transfer", row.id), f"{row.transfer_no} received")
    row.status, row.closed_by, row.closed_at = "received", user.id, utcnow()
    record_domain_audit(db, action="transfer_received", module="inventory", target_type="stock_transfer", target_id=row.id, new_value={"transfer_no": row.transfer_no}, user=user)
    db.commit()
    return _transfer(row, _branches(db, request), get_tenant_context(request)[1])


@router.post("/stock-transfers/{transfer_id}/cancel", dependencies=[Depends(require_permission("inventory.adjust_stock"))])
def cancel_transfer(transfer_id: int, request: Request, db: Session = Depends(get_db), user=Depends(get_current_user)):
    row = _open_transfer(db, request, transfer_id, receiving=False, user=user)
    for line in json.loads(row.lines_json):
        item = db.get(InventoryItem, line["item_id"])
        item.quantity = float(item.quantity or 0) + line["quantity"]
        _set_serials(db, line["serial_ids"], status="in_stock")
        _move(db, user, item, "TRANSFER_IN", line["quantity"], ("stock_transfer", row.id), f"{row.transfer_no} cancelled")
    row.status, row.closed_by, row.closed_at = "cancelled", user.id, utcnow()
    record_domain_audit(db, action="transfer_cancelled", module="inventory", target_type="stock_transfer", target_id=row.id, new_value={"transfer_no": row.transfer_no}, user=user)
    db.commit()
    return _transfer(row, _branches(db, request), get_tenant_context(request)[1])


# Supplier returns ---------------------------------------------------------------------------------

def _supplier_return(row: SupplierReturn) -> dict:
    return {
        "id": row.id, "return_no": row.return_no, "supplier_id": row.supplier_id, "supplier_name": row.supplier.name if row.supplier else "",
        "lines": json.loads(row.lines_json or "[]"), "total": row.total, "reason": row.reason or "", "status": row.status,
        "created_at": format_iso_utc(row.created_at),
    }


def _supplier_account(db: Session, request: Request, row: SupplierReturn, direction: str, user, note: str) -> None:
    """A credit lowers what the shop owes the supplier, a debit raises it again."""
    if row.total <= 0:
        return
    entry = SupplierLedgerEntry(
        supplier_id=row.supplier_id, entry_type="return", direction=direction, amount=row.total,
        reference_type="supplier_return", reference_id=row.id, note=note, created_by_user_id=user.id,
    )
    stamp_tenant(entry, request)
    db.add(entry)
    db.flush()
    record_ledger_entry(
        db, module="suppliers", entry_type="supplier_return", direction=direction, amount=row.total, account_code="supplier_payable",
        reference_type="supplier_return", reference_id=row.id, reference_number=row.return_no, source_table="supplier_ledger_entries",
        source_id=entry.id, counterparty_type="supplier", counterparty_id=row.supplier_id, counterparty_name=row.supplier.name,
        description=note, user=user,
    )


@router.get("/supplier-returns", dependencies=[Depends(require_permission("purchasing.view"))])
def list_supplier_returns(request: Request, db: Session = Depends(get_db)):
    query = scope_query(db.query(SupplierReturn).options(joinedload(SupplierReturn.supplier)), SupplierReturn, request, branch_scoped=True)
    return [_supplier_return(row) for row in query.order_by(SupplierReturn.id.desc()).limit(500)]


@router.post("/supplier-returns", dependencies=[Depends(require_permission("purchasing.receive_grn"))])
def create_supplier_return(payload: SupplierReturnIn, request: Request, db: Session = Depends(get_db), user=Depends(get_current_user)):
    supplier = scope_query(db.query(Supplier).filter(Supplier.id == payload.supplier_id, Supplier.is_deleted.is_(False)), Supplier, request).first()
    if supplier is None:
        raise HTTPException(status_code=404, detail="The supplier was not found.")
    items = _take_items(db, request, payload.lines)
    lines = [{**line.model_dump(), "name": items[line.item_id].name, "sku": items[line.item_id].sku} for line in payload.lines]
    row = SupplierReturn(
        return_no=next_number(db, "SRT"), supplier_id=supplier.id, reason=payload.reason.strip(), lines_json=json.dumps(lines),
        total=round(sum(line.quantity * line.unit_cost for line in payload.lines), 2), created_by=user.id,
    )
    row.supplier = supplier
    stamp_tenant(row, request)
    db.add(row)
    db.flush()
    for line in lines:
        item, damaged = items[line["item_id"]], line["from_damaged"]
        if damaged:
            item.damaged_quantity -= line["quantity"]
        else:
            item.quantity -= line["quantity"]
        _set_serials(db, line["serial_ids"], status="returned_to_supplier")
        _move(db, user, item, "SUPPLIER_RETURN_DAMAGED" if damaged else "SUPPLIER_RETURN", -line["quantity"], ("supplier_return", row.id), f"{row.return_no} to {supplier.name}")
    _supplier_account(db, request, row, "credit", user, f"Goods returned, {row.return_no}")
    record_domain_audit(db, action="supplier_return_created", module="purchasing", target_type="supplier_return", target_id=row.id, new_value={"return_no": row.return_no, "total": row.total}, user=user)
    db.commit()
    return _supplier_return(row)


@router.post("/supplier-returns/{return_id}/cancel", dependencies=[Depends(require_permission("purchasing.receive_grn"))])
def cancel_supplier_return(return_id: int, request: Request, db: Session = Depends(get_db), user=Depends(get_current_user)):
    row = scope_query(db.query(SupplierReturn).filter(SupplierReturn.id == return_id), SupplierReturn, request, branch_scoped=True).first()
    if row is None:
        raise HTTPException(status_code=404, detail="The supplier return was not found.")
    if row.status == "cancelled":
        raise HTTPException(status_code=400, detail="This supplier return is already cancelled.")
    for line in json.loads(row.lines_json):
        item, damaged = db.get(InventoryItem, line["item_id"]), line["from_damaged"]
        if damaged:
            item.damaged_quantity = float(item.damaged_quantity or 0) + line["quantity"]
        else:
            item.quantity = float(item.quantity or 0) + line["quantity"]
        _set_serials(db, line["serial_ids"], status="damaged" if damaged else "in_stock")
        _move(db, user, item, "SUPPLIER_RETURN_DAMAGED" if damaged else "SUPPLIER_RETURN", line["quantity"], ("supplier_return", row.id), f"{row.return_no} cancelled")
    _supplier_account(db, request, row, "debit", user, f"Return {row.return_no} cancelled")
    row.status = "cancelled"
    record_domain_audit(db, action="supplier_return_cancelled", module="purchasing", target_type="supplier_return", target_id=row.id, new_value={"return_no": row.return_no}, user=user)
    db.commit()
    return _supplier_return(row)
