"""Invoice list: store isolation, local-day dates, search, and totals over every match."""

from datetime import date, datetime

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool
from starlette.requests import Request

from app.models import Base, Branch, Customer, Organization, Sale
from app.routers.pos_router import list_invoices, sales


def _request(org_id: int) -> Request:
    request = Request({"type": "http", "method": "GET", "path": "/pos/invoices", "headers": []})
    request.state.current_org_id = org_id
    request.state.current_branch_id = org_id
    return request


@pytest.fixture
def db():
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(bind=engine)
    session = sessionmaker(bind=engine)()
    session.add_all([
        Organization(id=1, slug="one", name="One", timezone="Asia/Colombo"),
        Organization(id=2, slug="two", name="Two", timezone="Asia/Colombo"),
        Branch(id=1, organization_id=1, code="A", name="A"),
        Branch(id=2, organization_id=2, code="B", name="B"),
        Customer(id=1, name="Nimal 100%", phone="0771234567", organization_id=1, branch_id=1),
    ])
    session.flush()

    def add(number, total, when, org=1, **extra):
        session.add(Sale(invoice_no=number, total=total, created_at=when, organization_id=org, branch_id=org,
                         payment_method="Cash", **extra))

    # 19:00 UTC on the 1st is already the 2nd in Colombo.
    add("INV-1", 1000, datetime(2026, 12, 1, 19, 0), customer_id=1)
    add("INV-2", 500, datetime(2026, 12, 2, 5, 0), balance_due=200)
    add("INV-3", -300, datetime(2026, 12, 2, 6, 0), is_return=True)
    add("INV-4", 700, datetime(2026, 12, 2, 7, 0), is_voided=True)
    add("INV-5", 900, datetime(2026, 12, 2, 19, 0))
    add("OTHER-1", 9999, datetime(2026, 12, 2, 5, 0), org=2)
    session.commit()
    yield session
    session.close()


def _list(db, org=1, **filters):
    options = {"q": "", "view": "all", "payment_method": "", "date_from": None, "date_to": None,
               "page": 1, "page_size": 25, **filters}
    return list_invoices(_request(org), db=db, **options)


def _numbers(result):
    return [row["invoice_no"] for row in result["items"]]


def test_each_store_sees_only_its_own_invoices(db):
    assert _numbers(_list(db, org=2)) == ["OTHER-1"]
    assert "OTHER-1" not in _numbers(_list(db))
    rows = sales(_request(2), page=1, page_size=100, customer_id=None, repair_ticket_id=None, payment_status=None,
                 invoice_type=None, date_from=None, date_to=None, db=db)
    assert [row["invoice_no"] for row in rows] == ["OTHER-1"]


def test_dates_use_the_shop_day_and_include_the_last_day(db):
    result = _list(db, date_from=date(2026, 12, 2), date_to=date(2026, 12, 2))
    assert _numbers(result) == ["INV-4", "INV-3", "INV-2", "INV-1"]


def test_totals_cover_every_match_and_leave_out_voided_sales(db):
    result = _list(db, page_size=1)
    assert len(result["items"]) == 1
    assert result["total"] == 5
    assert result["summary"] == {"sold": 2400.0, "refunded": 300.0, "owing": 200.0}
    counts = {name: count for name, count in result["counts"].items() if name != "overdue"}  # depends on today
    assert counts == {"all": 5, "paid": 2, "owing": 1, "refunds": 1, "voided": 1}


def test_search_by_number_name_or_phone_treats_symbols_literally(db):
    assert _numbers(_list(db, q="inv-2")) == ["INV-2"]
    assert _numbers(_list(db, q="nimal")) == ["INV-1"]
    assert _numbers(_list(db, q="0771")) == ["INV-1"]
    assert _numbers(_list(db, q="100%")) == ["INV-1"]
    assert _numbers(_list(db, q="%")) == ["INV-1"]
    assert _list(db, view="owing")["total"] == 1
