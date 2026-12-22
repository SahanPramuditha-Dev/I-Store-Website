"""Quotations, instalments, trade-ins, loyalty points, branch transfers and supplier returns."""

import json
from datetime import date, timedelta
from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool
from starlette.requests import Request

from app.models import (
    AppSetting, Base, Branch, Customer, InventoryItem, InventorySerial, Organization, Sale, StolenDeviceBlacklist,
    StoreCredit, Supplier, SupplierLedgerEntry, User,
)
from app.routers import sales_desk_router as desk
from app.routers import stock_out_router as out
from app.routers.pos_router import list_invoices
from app.services.profit_service import profit_report
from app.services.stock_movement_types import expected_stock
from app.utils.time import utcnow


def _request(org=1, branch=1) -> Request:
    request = Request({"type": "http", "method": "GET", "path": "/", "headers": []})
    request.state.current_org_id, request.state.current_branch_id = org, branch
    return request


@pytest.fixture
def db():
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(bind=engine)
    session = sessionmaker(bind=engine)()
    session.add_all([
        Organization(id=1, slug="one", name="One", timezone="Asia/Colombo"), Organization(id=2, slug="two", name="Two", timezone="Asia/Colombo"),
        Branch(id=1, organization_id=1, code="A", name="Main"), Branch(id=2, organization_id=1, code="B", name="Second"),
        Branch(id=3, organization_id=2, code="A", name="Other shop"),
        User(id=1, username="boss", role="manager"), User(id=2, username="keeper", role="storekeeper"),
        Customer(id=1, name="Nimal", phone="0771234567", organization_id=1, branch_id=1),
        Supplier(id=1, name="Parts Ltd", organization_id=1, branch_id=1),
        InventoryItem(id=1, name="Cable", sku="C1", barcode="111", quantity=10, damaged_quantity=2, cost_price=100, sale_price=200, organization_id=1, branch_id=1),
        InventoryItem(id=2, name="Phone", sku="P1", quantity=2, cost_price=50000, sale_price=60000, has_serials=True, organization_id=1, branch_id=1),
        InventorySerial(id=1, item_id=2, serial_number="IMEI1", status="in_stock"), InventorySerial(id=2, item_id=2, serial_number="IMEI2", status="in_stock"),
        Sale(id=1, invoice_no="INV-1", total=10000, balance_due=1000, amount_paid=9000, customer_id=1, organization_id=1, branch_id=1, created_at=utcnow() - timedelta(days=90)),
    ])
    session.commit()
    yield session
    session.close()


BOSS, KEEPER = SimpleNamespace(id=1, role="manager", username="boss", full_name="Boss"), SimpleNamespace(id=2, role="storekeeper", username="keeper", full_name="K")


def _refused(call, *args, **kwargs) -> str:
    with pytest.raises(HTTPException) as error:
        call(*args, **kwargs)
    return error.value.detail


def _rules(db, **rules):
    db.add(AppSetting(key="settings_state_v2", value=json.dumps({"business_ops": {"customer_rules": rules}})))
    db.commit()


# Quotations

def _quote(**changes):
    return desk.QuotationIn(**{"customer_id": 1, "lines": [{"item_id": 1, "name": "Cable", "quantity": 2, "price": 200}, {"name": "Fitting", "quantity": 1, "price": 500}], **changes})


def test_a_quotation_is_priced_edited_and_sold_once(db):
    row = desk.create_quotation(_quote(discount_amount=100), _request(), db, BOSS)
    assert (row["total"], row["customer_name"], row["status"]) == (800, "Nimal", "open")
    detail = desk.get_quotation(row["id"], _request(), db)
    assert detail["lines"][0]["product"]["stock"]["available"] == 10 and detail["lines"][1]["product"] is None
    sold = desk.set_quotation_status(row["id"], desk.QuotationStatusIn(status="sold", sale_id=1), _request(), db)
    assert (sold["status"], sold["sale_id"]) == ("sold", 1)
    assert "already sold" in _refused(desk.update_quotation, row["id"], _quote(), _request(), db)


def test_a_quotation_expires_and_stays_in_its_shop(db):
    row = desk.create_quotation(_quote(valid_until=date(2020, 1, 1)), _request(), db, BOSS)
    assert desk.list_quotations(_request(), db)[0]["status"] == "expired"
    assert desk.list_quotations(_request(2, 3), db) == []
    assert "not found" in _refused(desk.get_quotation, row["id"], _request(2, 3), db)
    assert "discount" in _refused(desk.create_quotation, _quote(discount_amount=5000), _request(), db, BOSS)


# Instalments

def test_instalments_add_up_and_follow_what_is_paid(db):
    first = date.today() + timedelta(days=2)
    plan = desk.create_plan(desk.InstalmentPlanIn(sale_id=1, parts=3, first_due=first), _request(), db, BOSS)
    assert [part["amount"] for part in plan["schedule"]] == [333, 333, 334]
    assert "already has" in _refused(desk.create_plan, desk.InstalmentPlanIn(sale_id=1, parts=3, first_due=first), _request(), db, BOSS)
    db.get(Sale, 1).balance_due = 500
    db.commit()
    plan = desk.list_plans(_request(), None, db)[0]
    assert [part["paid"] for part in plan["schedule"]] == [333, 167, 0] and plan["next"]["left"] == 166
    db.get(Sale, 1).balance_due = 0
    db.commit()
    assert desk.list_plans(_request(), None, db)[0]["status"] == "paid"


def test_month_ends_do_not_skip_a_month():
    assert [str(day) for day in desk._due_dates(date(2027, 1, 31), "month", 3)] == ["2027-01-31", "2027-02-28", "2027-03-31"]


def test_an_invoice_on_a_kept_plan_is_not_overdue(db):
    def overdue():
        return list_invoices(_request(), db=db, q="", view="overdue", payment_method="", date_from=None, date_to=None, page=1, page_size=25)["counts"]["overdue"]
    assert overdue() == 1
    plan = desk.create_plan(desk.InstalmentPlanIn(sale_id=1, parts=2, first_due=date.today() + timedelta(days=2)), _request(), db, BOSS)
    assert overdue() == 0
    desk.cancel_plan(plan["id"], _request(), db, BOSS)
    assert overdue() == 1


# Trade-ins

def _device(**changes):
    return desk.TradeInIn(**{"customer_id": 1, "device_name": "iPhone 12", "imei": "35 69", "value": 40000, "sale_price": 55000, **changes})


def test_a_trade_in_becomes_stock_and_credit_and_can_be_undone(db):
    row = desk.create_trade_in(_device(), _request(), db, BOSS)
    item = db.get(InventoryItem, row["item_id"])
    assert (item.quantity, item.cost_price, item.organization_id, row["credit_left"]) == (1, 40000, 1, 40000)
    assert db.query(InventorySerial).filter_by(serial_number="3569").one().item_id == item.id
    assert "already in stock" in _refused(desk.create_trade_in, _device(), _request(), db, BOSS)
    assert desk.cancel_trade_in(row["id"], _request(), db, BOSS)["status"] == "cancelled"
    assert item.quantity == 0 and db.query(StoreCredit).one().status == "cancelled"


def test_a_trade_in_is_refused_for_a_blocked_phone_and_kept_after_the_credit_is_used(db):
    db.add(StolenDeviceBlacklist(imei="999", reason="stolen"))
    row = desk.create_trade_in(_device(imei=""), _request(), db, BOSS)
    assert "stolen" in _refused(desk.create_trade_in, _device(imei="999"), _request(), db, BOSS)
    db.query(StoreCredit).one().remaining_amount = 10
    db.commit()
    assert "already used" in _refused(desk.cancel_trade_in, row["id"], _request(), db, BOSS)


# Loyalty

def test_points_can_be_used_only_when_the_shop_gives_them_a_value(db):
    assert desk.get_points(1, _request(), db)["points"] == 10
    assert "cannot use" in _refused(desk.use_points, 1, desk.UsePointsIn(points=5), _request(), db, BOSS)
    _rules(db, loyalty_point_value_lkr=10, loyalty_min_points=3)
    assert "3 to 10" in _refused(desk.use_points, 1, desk.UsePointsIn(points=11), _request(), db, BOSS)
    before = profit_report(db, _request())["totals"]["profit"]
    result = desk.use_points(1, desk.UsePointsIn(points=6), _request(), db, BOSS)
    assert (result["points"], result["store_credit"]["remaining_amount"]) == (4, 60)
    assert profit_report(db, _request())["totals"]["profit"] == before - 60


# Transfers

def _send(db, lines, branch=2, user=BOSS):
    return out.send_transfer(out.TransferIn(to_branch_id=branch, lines=lines), _request(), db, user)


def test_a_transfer_moves_stock_and_serials_to_the_other_branch(db):
    row = _send(db, [{"item_id": 1, "quantity": 4}, {"item_id": 2, "quantity": 1, "serial_ids": [1]}])
    assert db.get(InventoryItem, 1).quantity == 6 and db.get(InventorySerial, 1).status == "in_transfer"
    assert "Only the receiving" in _refused(out.receive_transfer, row["id"], _request(), db, KEEPER)
    assert out.receive_transfer(row["id"], _request(1, 2), db, KEEPER)["status"] == "received"
    there = {item.sku: item for item in db.query(InventoryItem).filter(InventoryItem.branch_id == 2)}
    assert there["C1-B"].quantity == 4 and there["C1-B"].barcode == "111"
    assert db.get(InventorySerial, 1).item_id == there["P1-B"].id
    out.receive_transfer(_send(db, [{"item_id": 1, "quantity": 1}])["id"], _request(1, 2), db, KEEPER)
    assert there["C1-B"].quantity == 5 and db.query(InventoryItem).filter(InventoryItem.branch_id == 2).count() == 2


def test_a_transfer_checks_stock_serials_and_branch(db):
    assert "Only 10" in _refused(_send, db, [{"item_id": 1, "quantity": 11}])
    assert "Tick the 1" in _refused(_send, db, [{"item_id": 2, "quantity": 1}])
    assert "whole pieces" in _refused(_send, db, [{"item_id": 1, "quantity": 1.5}])
    assert "another branch" in _refused(_send, db, [{"item_id": 1, "quantity": 1}], 3)
    row = _send(db, [{"item_id": 1, "quantity": 3}])
    out.cancel_transfer(row["id"], _request(), db, BOSS)
    assert db.get(InventoryItem, 1).quantity == 10
    assert "already cancelled" in _refused(out.receive_transfer, row["id"], _request(1, 2), db, BOSS)


# Supplier returns

def test_a_supplier_return_lowers_stock_and_what_the_shop_owes(db):
    payload = out.SupplierReturnIn(supplier_id=1, lines=[
        {"item_id": 1, "quantity": 3, "unit_cost": 100}, {"item_id": 1, "quantity": 2, "unit_cost": 90, "from_damaged": True}])
    row = out.create_supplier_return(payload, _request(), db, BOSS)
    item, entry = db.get(InventoryItem, 1), db.query(SupplierLedgerEntry).one()
    assert (item.quantity, item.damaged_quantity, row["total"], entry.direction, entry.amount) == (7, 0, 480, "credit", 480)
    assert "from the damaged stock" in _refused(out.create_supplier_return, payload, _request(), db, BOSS)
    out.cancel_supplier_return(row["id"], _request(), db, BOSS)
    assert (item.quantity, item.damaged_quantity) == (10, 2)
    assert {entry.direction for entry in db.query(SupplierLedgerEntry)} == {"credit", "debit"}
    assert expected_stock(db) == {}
