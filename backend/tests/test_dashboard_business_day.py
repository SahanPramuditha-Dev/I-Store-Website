from datetime import datetime
from types import SimpleNamespace

from fastapi import Request, Response
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from app.models import Base, InvoicePayment, InventoryItem, Organization, RefundPayment, Sale, SaleItem
from app.routers import dashboard_router
from app.routers.inventory_router import list_inventory


def test_dashboard_business_midnight_loss_split_payment_and_branch_stock(monkeypatch):
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    request = Request({"type": "http", "headers": []})
    request.state.current_org_id = 1
    request.state.current_branch_id = 1
    monkeypatch.setattr(dashboard_router, "utcnow", lambda: datetime(2026, 11, 26, 20))
    monkeypatch.setattr(dashboard_router, "has_capability", lambda *_: False)
    monkeypatch.setattr(dashboard_router, "has_permission", lambda _db, _user, key: key == "returns.view")

    with Session(engine) as db:
        db.add_all([
            Organization(id=1, name="Test", slug="test", timezone="Asia/Colombo"),
            Sale(id=1, organization_id=1, branch_id=1, total=75, created_at=datetime(2026, 11, 26, 18, 29)),
            Sale(id=2, organization_id=1, branch_id=1, total=100, cash_amount=40, card_amount=60,
                 payment_method="Mixed", created_at=datetime(2026, 11, 26, 18, 30)),
            Sale(id=3, organization_id=1, branch_id=2, total=999, created_at=datetime(2026, 11, 26, 19)),
            Sale(id=4, organization_id=1, branch_id=1, total=60, created_at=datetime(2026, 11, 19, 19)),
            Sale(id=5, organization_id=1, branch_id=1, total=400, created_at=datetime(2026, 11, 19, 20, 15)),
            SaleItem(sale_id=2, item_id=1, quantity=1, price=100, cost_price=120),
            RefundPayment(organization_id=1, branch_id=1, customer_id=1, return_id=1, refund_amount=15,
                          refund_status="paid", paid_at=datetime(2026, 11, 26, 19)),
            RefundPayment(organization_id=1, branch_id=2, customer_id=1, return_id=2, refund_amount=50,
                          refund_status="paid", paid_at=datetime(2026, 11, 26, 19)),
            InvoicePayment(invoice_id=2, amount=40, payment_method="Cash", created_at=datetime(2026, 11, 26, 18, 30)),
            InvoicePayment(invoice_id=2, amount=60, payment_method="Card", created_at=datetime(2026, 11, 26, 18, 30)),
            InventoryItem(id=1, organization_id=1, branch_id=1, name="Low", quantity=2, low_stock_threshold=4),
            InventoryItem(id=2, organization_id=1, branch_id=1, name="Out", quantity=0, low_stock_threshold=4),
            InventoryItem(id=3, organization_id=1, branch_id=2, name="Other branch", quantity=1, low_stock_threshold=4),
        ])
        db.commit()

        result = dashboard_router._dashboard_impl("7d", db, request)
        assert result["business_date"] == "2026-11-27"
        assert result["daily_revenue"] == 100
        assert result["today_profit"] == -20
        assert result["today_cash_sales"] == 40
        assert result["today_card_sales"] == 60
        assert [point["value"] for point in result["charts"]["revenue_overview"]][-2:] == [75, 100]
        assert {entry["name"]: entry["amount"] for entry in result["payment_methods"]} == {"Cash": 40, "Card": 60}
        assert len(result["recent_payments"]) == 2
        assert [item["id"] for item in result["low_stock_items"]] == [1]

        hourly = dashboard_router._dashboard_impl("today", db, request, current_user=SimpleNamespace(id=1), insights=True)
        points = hourly["charts"]["revenue_overview"]
        assert points[0]["value"] == 100 and points[0]["invoices"] == 1
        assert hourly["comparison_label"] == "Yesterday"
        assert points[0]["previous_value"] == 0
        assert points[0]["profit"] == -20
        assert hourly["daily_metrics"][-1]["aov"] == 100
        assert hourly["daily_metrics"][-1]["items"] == 1
        assert points[1]["previous_value"] == 0  # Comparison ends at the same elapsed time.
        assert points[2]["value"] is None
        assert hourly["last_week_same_time_sales"] == 60
        assert hourly["today_recorded_refunds"] == 15
        assert len(hourly["recent_refunds"]) == 1
        assert hourly["hourly_counts"][4][0] == 1
        assert result["today_recorded_refunds"] is None
        assert result["payment_activity"] == []
        assert hourly["payment_activity"] == [
            {"date": "2026-11-27", "label": "27 Nov", "collected": 100, "refunded": 15},
        ]
        restricted = dashboard_router._dashboard_impl("7d", db, request, insights=True)
        assert len(restricted["payment_activity"]) == 7
        assert all(day["refunded"] is None for day in restricted["payment_activity"])
        assert restricted["payment_activity"][-1]["collected"] == 100

        for status, item_id in [("Low Stock", 1), ("Out of Stock", 2)]:
            response = Response()
            rows = list_inventory(
                request, response, page=1, page_size=1, offset=None, limit=None,
                search=None, category=None, supplier_id=None, db=db, _=None, stock_status=status,
            )
            assert response.headers["X-Total-Count"] == "1"
            assert [row.id for row in rows] == [item_id]
    engine.dispose()
