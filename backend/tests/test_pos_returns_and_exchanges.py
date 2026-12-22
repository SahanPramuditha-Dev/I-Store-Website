"""Counter refunds and exchanges: price paid, return period, store isolation and one-step exchanges."""

from datetime import timedelta

import pytest
from fastapi import BackgroundTasks, HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool
from starlette.requests import Request

from app.models import (
    Base,
    Branch,
    Customer,
    InventoryItem,
    Organization,
    ReturnRecord,
    Role,
    Sale,
    SaleItem,
    StockMovement,
    StoreCredit,
    User,
)
from app.routers.pos_router import exchange_sale, return_sale, void_sale
from app.routers.shifts_router import calculate_active_shift_sales
from app.schemas import ReturnCreateIn, SaleExchangeIn, SaleReturnIn
from app.services.returns_management_service import create_return_case, eligible_items_for_invoice
from app.utils.time import utcnow

REASON = "Customer changed mind"


def _request(org_id: int, branch_id: int) -> Request:
    request = Request({"type": "http", "method": "POST", "path": "/pos/return", "headers": []})
    request.state.current_org_id = org_id
    request.state.current_branch_id = branch_id
    return request


@pytest.fixture
def db():
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(bind=engine)
    session = sessionmaker(bind=engine, autoflush=False)()
    session.add_all([
        Organization(id=1, slug="one", name="One", industry_type="MOBILE_RETAIL"),
        Organization(id=2, slug="two", name="Two", industry_type="MOBILE_RETAIL"),
        Branch(id=1, organization_id=1, code="A", name="A"),
        Branch(id=2, organization_id=2, code="B", name="B"),
        Role(name="owner", display_name="Owner"),
        Role(name="cashier", display_name="Cashier"),
    ])
    session.flush()
    session.add_all([
        User(id=1, username="owner1", role="owner", organization_id=1, branch_id=1),
        User(id=2, username="owner2", role="owner", organization_id=2, branch_id=2),
        User(id=3, username="cashier1", role="cashier", organization_id=1, branch_id=1),
        Customer(id=1, name="Nimal", phone="0771234567", organization_id=1, branch_id=1),
        InventoryItem(id=1, name="Case", sku="CASE", quantity=10, cost_price=500, sale_price=1200,
                      organization_id=1, branch_id=1),
        InventoryItem(id=2, name="Charger", sku="CHG", quantity=10, cost_price=2000, sale_price=4800,
                      organization_id=1, branch_id=1),
        InventoryItem(id=3, name="Earbuds", sku="EAR", quantity=2, cost_price=3000, sale_price=9000,
                      organization_id=1, branch_id=1),
    ])
    session.commit()
    yield session
    session.close()
    engine.dispose()


def _sale(db, *, discount=0.0, days_old=0, paid=True, amount_paid=None, method="Cash"):
    """Two cases and one charger: LKR 7,200 before the invoice discount."""
    total = 7200 - discount
    sale = Sale(
        invoice_no=f"INV-T-{db.query(Sale).count() + 1}", organization_id=1, branch_id=1, customer_id=1,
        payment_method=method, subtotal=7200, discount_amount=discount, total=total, paid=paid,
        amount_paid=total if amount_paid is None else amount_paid, invoice_status="finalized",
        created_at=utcnow() - timedelta(days=days_old),
    )
    db.add(sale)
    db.flush()
    db.add_all([
        SaleItem(sale_id=sale.id, item_id=1, quantity=2, price=1200, line_total=2400, cost_price=500),
        SaleItem(sale_id=sale.id, item_id=2, quantity=1, price=4800, line_total=4800, cost_price=2000),
    ])
    db.commit()
    return sale


def _refund(db, sale, lines, user_id=1, org=1, **extra):
    payload = SaleReturnIn(sale_id=sale.id, reason=REASON, lines=lines, **extra)
    return return_sale(payload, _request(org, org), db, db.get(User, user_id))


ALL_ITEMS = [{"item_id": 1, "quantity": 2}, {"item_id": 2, "quantity": 1}]


def test_refund_uses_the_price_paid_after_the_invoice_discount(db):
    sale = _sale(db, discount=300)
    result = _refund(db, sale, ALL_ITEMS)
    assert result["refund_amount"] == 6900
    assert db.get(Sale, result["return_sale_id"]).total == -6900
    assert db.get(Sale, sale.id).invoice_status == "refunded"


def test_refunding_one_at_a_time_never_exceeds_what_was_paid(db):
    sale = _sale(db, discount=100)
    parts = [
        _refund(db, sale, [{"item_id": 1, "quantity": 1}])["refund_amount"],
        _refund(db, sale, [{"item_id": 2, "quantity": 1}])["refund_amount"],
        _refund(db, sale, [{"item_id": 1, "quantity": 1}])["refund_amount"],
    ]
    assert round(sum(parts), 2) == 7100
    with pytest.raises(HTTPException) as error:
        _refund(db, sale, [{"item_id": 1, "quantity": 1}])
    assert error.value.status_code == 400


def test_a_price_sent_by_the_browser_is_ignored(db):
    sale = _sale(db)
    assert _refund(db, sale, [{"item_id": 1, "quantity": 1, "price": 99999}])["refund_amount"] == 1200


def test_the_same_item_twice_in_one_request_cannot_exceed_the_quantity_sold(db):
    sale = _sale(db)
    with pytest.raises(HTTPException):
        _refund(db, sale, [{"item_id": 2, "quantity": 1}, {"item_id": 2, "quantity": 1}])
    db.rollback()
    assert db.query(ReturnRecord).count() == 0


def test_late_return_needs_a_manager_to_allow_it(db):
    sale = _sale(db, days_old=23)
    with pytest.raises(HTTPException) as error:
        _refund(db, sale, ALL_ITEMS)
    assert error.value.status_code == 409
    assert "23 days old" in error.value.detail
    assert _refund(db, sale, ALL_ITEMS, allow_late_return=True)["refund_amount"] == 7200


def test_cashier_cannot_allow_a_late_return_alone(db):
    sale = _sale(db, days_old=23)
    with pytest.raises(HTTPException) as error:
        _refund(db, sale, ALL_ITEMS, user_id=3, allow_late_return=True)
    assert error.value.status_code == 403


def test_another_store_cannot_refund_or_void_the_sale(db):
    sale = _sale(db)
    with pytest.raises(HTTPException) as error:
        _refund(db, sale, ALL_ITEMS, user_id=2, org=2)
    assert error.value.status_code == 404
    with pytest.raises(HTTPException) as error:
        void_sale(sale.id, _request(2, 2), reason="Wrong store", payload=None, db=db, current_user=db.get(User, 2))
    assert error.value.status_code == 404


def test_refund_rows_belong_to_the_store_and_keep_reason_and_condition(db):
    sale = _sale(db)
    result = _refund(db, sale, [
        {"item_id": 1, "quantity": 1, "reason": "Defective item", "condition": "defective"},
        {"item_id": 2, "quantity": 1},
    ])
    records = db.query(ReturnRecord).order_by(ReturnRecord.item_id).all()
    assert [(row.organization_id, row.branch_id) for row in records] == [(1, 1), (1, 1)]
    assert [row.return_reason for row in records] == ["Defective item", REASON]
    assert db.get(Sale, result["return_sale_id"]).organization_id == 1
    case, charger = db.get(InventoryItem, 1), db.get(InventoryItem, 2)
    assert (case.quantity, case.damaged_quantity) == (10, 1)
    assert charger.quantity == 11
    # One stock movement per returned item, not two.
    assert db.query(StockMovement).count() == 2


def test_a_reason_is_required(db):
    sale = _sale(db)
    with pytest.raises(HTTPException) as error:
        return_sale(SaleReturnIn(sale_id=sale.id, lines=ALL_ITEMS), _request(1, 1), db, db.get(User, 1))
    assert error.value.status_code == 400


def test_unpaid_invoice_cannot_pay_out_more_than_was_received(db):
    sale = _sale(db, paid=False, amount_paid=1000)
    with pytest.raises(HTTPException) as error:
        _refund(db, sale, ALL_ITEMS)
    assert "1,000.00" in error.value.detail


def test_store_credit_refund_leaves_the_drawer_alone(db):
    sale = _sale(db)
    sale.created_at = utcnow() - timedelta(hours=1)
    db.commit()
    started = utcnow()
    result = _refund(db, sale, ALL_ITEMS, refund_method="Store Credit")
    credit = db.query(StoreCredit).one()
    assert (credit.remaining_amount, credit.organization_id) == (7200, 1)
    assert result["store_credit"]["credit_number"] == credit.credit_number
    shift = calculate_active_shift_sales(db, None, started, _request(1, 1))
    assert shift["cash_sales"] == 0
    assert shift["store_credit_sales"] == -7200


def test_void_is_blocked_after_a_refund(db):
    sale = _sale(db)
    _refund(db, sale, [{"item_id": 1, "quantity": 1}])
    with pytest.raises(HTTPException) as error:
        void_sale(sale.id, _request(1, 1), reason="Entered twice", payload=None, db=db, current_user=db.get(User, 1))
    assert "already has a refund" in error.value.detail


def _exchange(db, sale, quantity=1, **extra):
    payload = SaleExchangeIn(
        sale_id=sale.id, reason=REASON, lines=[{"item_id": 2, "quantity": 1}],
        new_lines=[{"item_id": 3, "quantity": quantity, "price": 9000}], **extra,
    )
    return exchange_sale(payload, _request(1, 1), BackgroundTasks(), db, db.get(User, 1))


def test_exchange_settles_the_difference_in_one_step(db):
    sale = _sale(db)
    sale.created_at = utcnow() - timedelta(hours=1)
    db.commit()
    started = utcnow()
    result = _exchange(db, sale)
    assert (result["refund_amount"], result["new_total"], result["balance_to_pay"]) == (4800, 9000, 4200)
    assert db.get(InventoryItem, 2).quantity == 11
    assert db.get(InventoryItem, 3).quantity == 1
    assert calculate_active_shift_sales(db, None, started, _request(1, 1))["cash_sales"] == 4200


def test_failed_exchange_changes_nothing(db):
    sale = _sale(db)
    with pytest.raises(HTTPException):
        _exchange(db, sale, quantity=5)
    db.expire_all()
    assert db.query(ReturnRecord).count() == 0
    assert db.query(Sale).count() == 1
    assert db.get(Sale, sale.id).invoice_status == "finalized"
    assert db.get(InventoryItem, 2).quantity == 10
    assert db.get(InventoryItem, 3).quantity == 2


def test_return_case_uses_the_price_paid_and_the_return_period(db):
    owner, cashier = db.get(User, 1), db.get(User, 3)
    sale = _sale(db, discount=300)
    line = db.query(SaleItem).filter(SaleItem.sale_id == sale.id, SaleItem.item_id == 2).one()
    payload = ReturnCreateIn(
        original_invoice_id=sale.id, reason=REASON,
        items=[{"original_invoice_item_id": line.id, "quantity": 1, "unit_price": 50000}],
    )
    assert create_return_case(db, payload=payload, actor=owner).total_return_amount == 4600
    db.rollback()

    old_sale = _sale(db, days_old=23)
    old_line = db.query(SaleItem).filter(SaleItem.sale_id == old_sale.id, SaleItem.item_id == 2).one()
    payload.original_invoice_id = old_sale.id
    payload.items[0].original_invoice_item_id = old_line.id
    with pytest.raises(HTTPException) as error:
        create_return_case(db, payload=payload, actor=cashier)
    assert error.value.status_code == 403
    details = eligible_items_for_invoice(db, old_sale.id, 1)
    assert "return limit is 7 days" in details["late_message"]
