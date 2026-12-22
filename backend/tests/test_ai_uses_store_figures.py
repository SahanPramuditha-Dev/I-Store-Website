"""The AI assistant and forecast use the reports' profit rule and only the store's own records."""

import pytest
from test_pos_returns_and_exchanges import _refund, _request, _sale, db  # noqa: F401

from app.models import InventoryItem, Supplier
from app.services import ai_service


@pytest.fixture(autouse=True)
def no_ai(monkeypatch):
    def unavailable(*_args, **_kwargs):
        raise RuntimeError("offline")

    monkeypatch.setattr(ai_service, "_generate_single_prompt", unavailable)


def test_assistant_shows_the_same_profit_as_the_reports_after_a_refund(db):
    sale = _sale(db)
    _refund(db, sale, [{"item_id": 2, "quantity": 1}])
    assert ai_service.get_store_context(db, _request(1, 1))["today_gross_profit"] == 1400


def test_another_store_sees_none_of_the_figures(db):
    _sale(db)
    context = ai_service.get_store_context(db, _request(2, 1))
    assert (context["today_sales_amount"], context["today_gross_profit"], context["today_order_count"]) == (0, 0, 0)
    assert ai_service.forecast_financial_trends(db, _request(2, 1))["projected_revenue_next_month"] == 0


def test_forecast_is_the_average_month_and_invents_nothing(db):
    _sale(db)
    forecast = ai_service.forecast_financial_trends(db, _request(1, 1))
    assert (forecast["projected_revenue_next_month"], forecast["projected_net_profit_next_month"]) == (2400, 1400)
    assert forecast["cost_saving_recommendations"] == []


def test_restock_plan_names_the_supplier_and_costs_what_it_suggests(db):
    supplier = Supplier(name="Colombo Parts", organization_id=1)
    db.add(supplier)
    db.flush()
    db.add(InventoryItem(name="Cable", sku="CBL", quantity=1, low_stock_threshold=4, cost_price=100,
                         supplier_id=supplier.id, organization_id=1))
    db.commit()
    plan = ai_service.forecast_inventory_restock(db, _request(1, 1))
    cable = next(row for row in plan["action_items"] if row["sku"] == "CBL")
    assert (cable["suggested_order_qty"], cable["estimated_cost"]) == (7, 700)
