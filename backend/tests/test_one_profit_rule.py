"""Every report and the dashboard work out income and profit the same way."""

from datetime import datetime, timedelta

import pytest
from test_pos_returns_and_exchanges import REASON, _refund, _request, _sale, db  # noqa: F401

from app.models import Expense, Return, RefundPayment, Sale, StockMovement, StoreCredit, User
from app.routers.dashboard_router import _dashboard_impl
from app.routers.report_router import profit_by_day, summary
from app.utils.time import business_zone, local_day_start, utcnow


def _totals(db):
    report = profit_by_day(_request(1, 1), None, None, db)
    old = summary(_request(1, 1), None, None, db, db.get(User, 1))["summary"]
    assert (old["total_revenue"], old["gross_profit"], old["net_profit"]) == (
        report["totals"]["income"], report["totals"]["gross_profit"], report["totals"]["profit"])
    assert sum(day["profit"] for day in report["days"]) == pytest.approx(report["totals"]["profit"])
    return report["totals"]


def _expense(db, amount, status, **extra):
    db.add(Expense(expense_code=f"E-{status}-{amount}", category="Rent", amount=amount, status=status,
                   expense_date=utcnow(), organization_id=1, branch_id=1, **extra))
    db.commit()


def test_a_sale_earns_its_price_less_its_cost(db):
    _sale(db)
    totals = _totals(db)
    assert (totals["income"], totals["cost"], totals["gross_profit"], totals["profit"]) == (7200, 3000, 4200, 4200)


def test_a_refund_takes_the_income_back_and_a_good_item_returns_its_cost(db):
    sale = _sale(db)
    _refund(db, sale, [{"item_id": 2, "quantity": 1}])
    totals = _totals(db)
    assert (totals["income"], totals["refunds"], totals["cost"], totals["profit"]) == (2400, 4800, 1000, 1400)


def test_a_damaged_return_does_not_return_its_cost(db):
    sale = _sale(db)
    _refund(db, sale, [{"item_id": 2, "quantity": 1, "condition": "damaged"}])
    assert _totals(db)["profit"] == 2400 - 3000


def test_only_approved_and_paid_expenses_count(db):
    _sale(db)
    _expense(db, 100, "Approved")
    _expense(db, 200, "Paid")
    _expense(db, 400, "Pending Approval")
    _expense(db, 800, "Rejected")
    _expense(db, 1600, "Paid", is_deleted=True)
    totals = _totals(db)
    assert (totals["expenses"], totals["pending_expenses"], totals["profit"]) == (300, 400, 3900)


def test_voided_and_draft_invoices_never_count(db):
    _sale(db)
    _sale(db).is_voided = True
    _sale(db).invoice_status = "draft"
    db.commit()
    assert _totals(db)["income"] == 7200


def test_tax_is_not_profit_and_a_refund_gives_its_share_back(db):
    sale = _sale(db)
    sale.tax_amount, sale.total, sale.amount_paid = 800, 8000, 8000
    db.commit()
    assert _totals(db)["profit"] == 4200
    db.add(Sale(invoice_no="R", organization_id=1, branch_id=1, is_return=True, original_sale_id=sale.id,
                total=-4000, invoice_status="refunded"))
    db.commit()
    assert _totals(db)["tax"] == 400


def test_a_return_case_counts_once_when_paid_as_store_credit(db):
    sale = _sale(db)
    case = Return(return_number="C-1", original_invoice_id=sale.id, customer_id=1, reason=REASON,
                  total_return_amount=3000, organization_id=1, branch_id=1)
    db.add(case)
    db.flush()
    db.add_all([
        RefundPayment(refund_number="F-1", return_id=case.id, customer_id=1, refund_amount=1000,
                      refund_method="store_credit", refund_status="paid", paid_at=utcnow(), organization_id=1),
        StoreCredit(credit_number="S-1", return_id=case.id, customer_id=1, amount=1000, organization_id=1),
        StoreCredit(credit_number="S-2", return_id=case.id, customer_id=1, amount=500, organization_id=1),
        RefundPayment(refund_number="F-2", return_id=case.id, customer_id=1, refund_amount=700, refund_status="pending",
                      organization_id=1),
    ])
    db.commit()
    assert _totals(db)["refunds"] == 1500


def test_the_dashboard_uses_the_same_gross_profit(db):
    sale = _sale(db)
    _refund(db, sale, [{"item_id": 1, "quantity": 2}])
    board = _dashboard_impl("30d", db, _request(1, 1), db.get(User, 1))
    assert board["gross_profit"] == board["today_profit"] == _totals(db)["gross_profit"] == 2800


def test_a_return_at_the_very_moment_of_the_dashboard_counts(db, monkeypatch):
    sale = _sale(db)
    _refund(db, sale, [{"item_id": 1, "quantity": 2}])
    moment = max(row.created_at for model in (Sale, StockMovement) for row in db.query(model))
    monkeypatch.setattr("app.routers.dashboard_router.utcnow", lambda: moment)
    board = _dashboard_impl("30d", db, _request(1, 1), db.get(User, 1))
    assert board["gross_profit"] == board["today_profit"] == 2800


def test_a_day_is_the_shops_own_day(db):
    zone = business_zone(db, 1)
    today = datetime.now(zone).date()
    sale = _sale(db)
    sale.created_at = local_day_start(today, zone) + timedelta(minutes=1)
    db.commit()
    day = today.isoformat()
    report = profit_by_day(_request(1, 1), day, day, db)
    assert [(row["date"], row["income"]) for row in report["days"]] == [(day, 7200)]
    before = (today - timedelta(days=1)).isoformat()
    assert profit_by_day(_request(1, 1), before, before, db)["days"] == []


def test_another_shop_sees_nothing(db):
    _sale(db)
    assert profit_by_day(_request(2, 2), None, None, db)["totals"]["income"] == 0
