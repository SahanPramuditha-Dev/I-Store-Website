"""Overdue invoices, the credit limit, one payment for all invoices, and low stock orders."""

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
    AppSetting, Base, Branch, Customer, InventoryItem, InvoicePayment, Organization, PurchaseOrder, PurchaseOrderItem,
    Sale, SaleItem, Supplier, User,
)
from app.routers.customer_router import update_customer
from app.routers.payments_router import CustomerPaymentIn, pay_customer_balance
from app.routers.pos_router import list_invoices
from app.routers.purchase_router import order_suggestions
from app.schemas import CustomerIn
from app.services.settings_policy_service import enforce_credit_limit
from app.utils.time import utcnow


def _request() -> Request:
    request = Request({"type": "http", "method": "GET", "path": "/", "headers": []})
    request.state.current_org_id = 1
    request.state.current_branch_id = 1
    return request


@pytest.fixture
def db():
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(bind=engine)
    session = sessionmaker(bind=engine)()
    session.add_all([
        Organization(id=1, slug="one", name="One", timezone="Asia/Colombo"),
        Branch(id=1, organization_id=1, code="A", name="A"),
        User(id=1, username="boss", role="manager"), User(id=2, username="till", role="cashier"),
        Customer(id=1, name="Nimal", phone="0771234567", organization_id=1, branch_id=1),
    ])
    session.flush()
    for number, total, days, extra in (
        ("OLD", 1000, 40, {}), ("MID", 500, 20, {}), ("NEW", 300.5, 1, {}),
        ("VOID", 900, 60, {"is_voided": True}), ("DRAFT", 900, 60, {"invoice_status": "draft"}),
    ):
        session.add(Sale(invoice_no=number, total=total, balance_due=total, amount_paid=0, customer_id=1, organization_id=1,
                         branch_id=1, payment_method="Credit", created_at=utcnow() - timedelta(days=days), **extra))
    session.commit()
    yield session
    session.close()


def _rules(db, **rules):
    db.add(AppSetting(key="settings_state_v2", value=json.dumps({"business_ops": {"sales_pos_rules": rules}})))
    db.commit()


def _overdue(db):
    result = list_invoices(_request(), db=db, q="", view="overdue", payment_method="", date_from=None, date_to=None, page=1, page_size=25)
    assert result["counts"]["overdue"] == len(result["items"])
    return [row["invoice_no"] for row in result["items"]]


def test_overdue_follows_the_days_to_pay(db):
    assert _overdue(db) == ["OLD"]
    _rules(db, credit_days=10)
    assert sorted(_overdue(db)) == ["MID", "OLD"]


def test_credit_limit_counts_what_is_already_owed(db):
    _rules(db, default_credit_limit=2000, max_credit_override=5000)
    cashier, manager = db.get(User, 2), db.get(User, 1)
    enforce_credit_limit(db, user=cashier, already_owed=1800, new_balance=200)
    enforce_credit_limit(db, user=cashier, already_owed=9000, new_balance=0)
    with pytest.raises(HTTPException) as refused:
        enforce_credit_limit(db, user=cashier, already_owed=1800, new_balance=201)
    assert "2,001.00" in refused.value.detail
    enforce_credit_limit(db, user=manager, already_owed=1800, new_balance=3200)
    with pytest.raises(HTTPException):
        enforce_credit_limit(db, user=manager, already_owed=1800, new_balance=3201)


def _pay(db, amount, key="request-1"):
    return pay_customer_balance(1, CustomerPaymentIn(amount=amount, request_key=key), _request(), db=db, current_user=SimpleNamespace(id=1))


def test_one_payment_clears_the_oldest_invoices_first(db):
    result = _pay(db, 1200)
    assert result["still_owed"] == 600.5
    balances = {sale.invoice_no: sale.balance_due for sale in db.query(Sale)}
    assert (balances["OLD"], balances["MID"], balances["NEW"], balances["VOID"]) == (0, 300, 300.5, 900)
    assert [row.amount for row in db.query(InvoicePayment).order_by(InvoicePayment.id)] == [1000, 200]


def test_sending_the_same_payment_twice_records_it_once(db):
    first, second = _pay(db, 1200), _pay(db, 1200)
    assert [row["payment_number"] for row in first["payments"]] == [row["payment_number"] for row in second["payments"]]
    assert db.query(InvoicePayment).count() == 2
    with pytest.raises(HTTPException) as refused:
        _pay(db, 100)
    assert refused.value.status_code == 409


def test_paying_more_than_is_owed_is_refused(db):
    with pytest.raises(HTTPException) as refused:
        _pay(db, 1800.51)
    assert "1,800.50" in refused.value.detail
    assert db.query(InvoicePayment).count() == 0
    assert _pay(db, 1800.5)["still_owed"] == 0


def test_low_stock_is_grouped_by_supplier_less_open_orders(db):
    db.add_all([
        Supplier(id=1, name="Zed Parts", organization_id=1),
        InventoryItem(id=1, name="Case", quantity=2, low_stock_threshold=5, supplier_id=1, cost_price=100, organization_id=1),
        InventoryItem(id=2, name="Cable", quantity=0, low_stock_threshold=3, organization_id=1),
        InventoryItem(id=3, name="Glass", quantity=1, low_stock_threshold=5, supplier_id=1, organization_id=1),
        InventoryItem(id=4, name="Plenty", quantity=50, low_stock_threshold=5, supplier_id=1, organization_id=1),
        PurchaseOrder(id=1, po_number="PO-1", supplier_id=1, status="Draft", organization_id=1),
        PurchaseOrderItem(po_id=1, item_id=3, quantity=20),
        PurchaseOrder(id=2, po_number="PO-2", supplier_id=1, status="Cancelled", organization_id=1),
        PurchaseOrderItem(po_id=2, item_id=1, quantity=20),
        SaleItem(sale_id=1, item_id=1, quantity=99),  # 40 days ago: too old to count
        SaleItem(sale_id=2, item_id=1, quantity=12),
    ])
    db.commit()
    groups = order_suggestions(_request(), db=db, _=None)
    assert [(group["supplier_name"], [(item["item_name"], item["quantity"]) for item in group["items"]]) for group in groups] == [
        ("Zed Parts", [("Case", 15)]), (None, [("Cable", 6)]),
    ]


def test_a_form_without_the_birthday_does_not_erase_it(db):
    db.get(Customer, 1).birthday = date(1990, 5, 1)
    db.commit()
    boss = SimpleNamespace(id=1)
    saved = update_customer(_request(), 1, CustomerIn(name="Nimal P", phone="0771234567"), db=db, current_user=boss)
    assert (saved["name"], saved["birthday"]) == ("Nimal P", "1990-05-01")
    saved = update_customer(_request(), 1, CustomerIn(name="Nimal P", phone="0771234567", birthday=None), db=db, current_user=boss)
    assert saved["birthday"] is None
