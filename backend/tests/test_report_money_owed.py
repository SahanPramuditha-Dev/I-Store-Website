"""Reports count only unpaid money as credit, whatever way the customer paid."""

from sqlalchemy import create_engine
from sqlalchemy.orm import Session
from starlette.requests import Request

from app.models import Base, Sale
from app.routers.report_router import detailed_sales_report
from app.routers.settings_router import get_db_diagnostics


def test_bank_transfer_is_not_credit_and_part_payment_is():
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    request = Request({"type": "http", "headers": []})
    request.state.current_org_id = request.state.current_branch_id = 1
    store = {"organization_id": 1, "branch_id": 1}
    with Session(engine) as db:
        db.add_all([
            Sale(invoice_no="BANK", total=5000, amount_paid=5000, balance_due=0, payment_method="Bank transfer", **store),
            Sale(invoice_no="PART", total=5000, amount_paid=2000, balance_due=3000, cash_amount=2000, payment_method="Cash", **store),
            Sale(invoice_no="VOID", total=5000, balance_due=5000, is_voided=True, **store),
        ])
        db.commit()
        rows = detailed_sales_report(request, None, None, 1, 500, db)
    rows = rows if isinstance(rows, list) else next(value for value in rows.values() if isinstance(value, list))
    assert {row["invoice_no"]: row["credit_amount"] for row in rows} == {"BANK": 0, "PART": 3000, "VOID": 0}


def test_database_health_check_answers(tmp_path, monkeypatch):
    import sqlite3
    path = tmp_path / "shop.db"
    sqlite3.connect(path).execute("CREATE TABLE sales (id INTEGER)").connection.commit()
    monkeypatch.setattr("app.config.DB_FILE", path)
    assert get_db_diagnostics(None, None)["status"] == "healthy"
