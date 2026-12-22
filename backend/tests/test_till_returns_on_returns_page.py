"""Returns and exchanges made at the till must appear on the Returns page."""

from test_pos_returns_and_exchanges import ALL_ITEMS, REASON, _exchange, _refund, _request, _sale, db  # noqa: F401

from app.models import ReturnRecord, User
from app.routers.returns_router import (
    list_damaged_stock,
    list_returns,
    list_store_credits,
    returns_report_exchanges,
    returns_report_refunds,
)
from app.services.returns_management_service import returns_summary_report


def _list(db, user_id=1, **filters):
    defaults = dict.fromkeys(
        ("q", "return_type", "inspection_status", "decision_status", "refund_status", "customer_id", "date_from", "date_to")
    )
    return list_returns(**{**defaults, **filters}, limit=500, db=db, current_user=db.get(User, user_id))


def test_till_refund_is_listed_with_its_invoice_customer_and_amount(db):
    sale = _sale(db)
    _refund(db, sale, ALL_ITEMS)
    rows = _list(db)
    assert {row["source"] for row in rows} == {"till"}
    assert sorted(row["total_return_amount"] for row in rows) == [2400, 4800]
    first = rows[0]
    assert (first["original_invoice_number"], first["customer_name"]) == (sale.invoice_no, "Nimal")
    assert (first["decision_status"], first["return_type"]) == ("refunded", "refund")
    assert first["created_at"].endswith("Z")

    refunds = returns_report_refunds(method=None, date_from=None, date_to=None, limit=100, db=db, current_user=db.get(User, 1))
    assert refunds["total_refunds"] == 7200


def test_filters_apply_to_till_returns(db):
    _refund(db, _sale(db), ALL_ITEMS)
    _exchange(db, _sale(db))
    assert [row["product_name"] for row in _list(db, q="case")] == ["Case"]
    assert len(_list(db, decision_status="exchanged")) == 1
    assert len(_list(db, decision_status="refunded")) == 2
    assert len(_list(db, return_type="exchange")) == 1
    assert _list(db, decision_status="rejected") == []
    assert _list(db, date_to="2020-01-01") == []


def test_exchange_shows_both_products_and_is_not_counted_as_a_refund(db):
    _exchange(db, _sale(db))
    result = returns_report_exchanges(date_from=None, date_to=None, limit=100, db=db, current_user=db.get(User, 1))
    row = result["rows"][0]
    assert result["exchange_count"] == 1
    assert (row["old_product_name"], row["new_product_name"]) == ("Charger x 1", "Earbuds x 1")
    assert (row["price_difference"], row["balance_to_pay"]) == (4200, 4200)
    summary = returns_summary_report(db, organization_id=1)["summary"]
    assert (summary["total_returns"], summary["total_refunds"], summary["total_exchanges"]) == (1, 0, 1)


def test_exchange_saved_without_details_still_shows(db):
    _refund(db, _sale(db), [{"item_id": 2, "quantity": 1}])
    db.query(ReturnRecord).one().return_type = "Product Exchange"
    db.commit()
    result = returns_report_exchanges(date_from=None, date_to=None, limit=100, db=db, current_user=db.get(User, 1))
    assert (result["rows"][0]["old_product_name"], result["rows"][0]["price_difference"]) == ("Charger x 1", None)


def test_damaged_items_from_the_till_are_listed(db):
    _refund(db, _sale(db), [{"item_id": 1, "quantity": 1, "condition": "damaged"}])
    rows = list_damaged_stock(
        product_id=None, action=None, date_from=None, date_to=None, limit=100, db=db, current_user=db.get(User, 1)
    )
    assert [(row["product_name"], row["quantity"], row["source"]) for row in rows] == [("Case", 1, "till")]


def test_store_credits_are_found_by_customer_name(db):
    _refund(db, _sale(db), ALL_ITEMS, refund_method="Store Credit")
    owner = db.get(User, 1)
    found = list_store_credits(q="nimal", open_only=True, limit=50, db=db, current_user=owner)
    assert [(row["customer_name"], row["remaining_amount"]) for row in found] == [("Nimal", 7200)]
    assert list_store_credits(q="someone else", open_only=True, limit=50, db=db, current_user=owner) == []


def test_another_store_sees_none_of_it(db):
    _refund(db, _sale(db), ALL_ITEMS, refund_method="Store Credit")
    _exchange(db, _sale(db))
    other = db.get(User, 2)
    assert _list(db, user_id=2) == []
    assert list_store_credits(q=None, open_only=False, limit=50, db=db, current_user=other) == []
    assert returns_report_exchanges(date_from=None, date_to=None, limit=100, db=db, current_user=other)["rows"] == []
    assert returns_summary_report(db, organization_id=2)["summary"]["total_returns"] == 0
