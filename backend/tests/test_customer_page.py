"""The customer page: past sales load with item and staff names, and stay inside the store."""

import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import Session
from starlette.requests import Request

from app.models import Base, Customer, InventoryItem, Sale, SaleItem, User
from app.routers.customer_router import customer_advances, customer_repairs, customer_sales, customer_warranties


def _request(org_id: int) -> Request:
    request = Request({"type": "http", "headers": []})
    request.state.current_org_id = org_id
    request.state.current_branch_id = org_id
    return request


@pytest.fixture
def db():
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    with Session(engine) as session:
        session.add_all([
            User(id=1, username="anu", full_name="Anu", role="cashier", organization_id=1, branch_id=1),
            Customer(id=1, name="Nimal", phone="0771234567", organization_id=1, branch_id=1),
            InventoryItem(id=1, name="Charger", sku="CHG", quantity=1, organization_id=1, branch_id=1),
            Sale(id=1, invoice_no="INV-1", customer_id=1, total=4800, balance_due=4800, amount_paid=0,
                 created_by=1, organization_id=1, branch_id=1),
            SaleItem(sale_id=1, item_id=1, quantity=1, price=4800),
        ])
        session.commit()
        yield session


def test_past_sales_show_item_staff_and_unpaid_amount(db):
    sale = customer_sales(_request(1), 1, db)[0]
    assert sale["items"][0]["name"] == "Charger"
    assert sale["cashier_name"] == "Anu"
    assert sale["amount_paid"] == 0 and sale["balance_due"] == 4800


@pytest.mark.parametrize("endpoint", [customer_sales, customer_warranties, customer_repairs, customer_advances])
def test_another_store_cannot_open_the_customer(db, endpoint):
    with pytest.raises(HTTPException) as failure:
        endpoint(_request(2), 1, db)
    assert failure.value.status_code == 404


def test_the_customer_list_owes_the_open_invoices_not_repair_estimates(db, monkeypatch):
    from app.models import RepairTicket
    from app.routers import customer_router

    monkeypatch.setattr(customer_router, "has_permission", lambda *_args: True)
    store = {"organization_id": 1, "branch_id": 1, "customer_id": 1}
    db.add_all([
        RepairTicket(ticket_no="R-1", status="pending", estimated_cost=8500, advance_payment=0, **store),
        Sale(invoice_no="INV-2", total=900, balance_due=900, is_voided=True, **store),
        Sale(invoice_no="INV-3", total=-500, balance_due=100, is_return=True, **store),
    ])
    db.commit()
    page = customer_router.customer_directory(
        _request(1), search="", quick_filter="outstanding", sort="name", direction="asc",
        offset=0, limit=25, db=db, user=db.get(User, 1),
    )
    assert page["items"][0]["outstanding_balance"] == 4800
    assert page["items"][0]["repairs_count"] == 1
    assert page["stats"]["totalOutstanding"] == 4800
