"""Steps that stopped with an error every time because they used a column that does not exist."""

from test_pos_returns_and_exchanges import _refund, _request, _sale, db  # noqa: F401

from app.models import InventoryItem, InventorySerial, SaleItem, StockMovement, User
from app.routers import inventory_router, invoices_router
from app.routers.pos_router import quick_add_item
from app.schemas import QuickAddItemIn
from app.services.daily_summary_service import format_daily_summary_whatsapp_message, get_daily_business_metrics


def test_a_quick_item_from_the_till_is_saved_with_its_opening_stock(db):  # noqa: F811
    quick_add_item(_request(1, 1), QuickAddItemIn(name="Cable", sale_price=500, quantity=3, action_type="inventory",
                                                  description="1 metre"), db, db.get(User, 1))
    item = db.query(InventoryItem).filter_by(name="Cable").one()
    assert (item.quantity, item.organization_id) == (3, 1)
    assert db.query(StockMovement).filter_by(item_id=item.id).one().movement_type == "OPENING_STOCK"


def test_an_invoice_for_a_phone_with_a_serial_opens(db):  # noqa: F811
    sale = _sale(db)
    db.add(InventorySerial(item_id=1, serial_number="356789012345678", status="sold", sale_id=sale.id))
    db.query(SaleItem).filter_by(sale_id=sale.id, item_id=1).one().serial_number = "356789012345678"
    db.commit()
    assert "356789012345678" in str(invoices_router._invoice_detail(db, sale))
    found = inventory_router.lookup_imei_intelligence("356789012345678", db, db.get(User, 1))
    assert found["status"] == "sold"


def test_the_daily_summary_matches_the_reports(db):  # noqa: F811
    sale = _sale(db)
    _refund(db, sale, [{"item_id": 2, "quantity": 1}])
    metrics = get_daily_business_metrics(db, _request(1, 1))
    assert (metrics["gross_sales"], metrics["refunds"], metrics["gross_profit"]) == (7200, 4800, 1400)
    assert (metrics["total_invoices"], metrics["units_sold"], metrics["top_products"][0]["name"]) == (1, 3, "Case")
    assert "LKR 1,400.00" in format_daily_summary_whatsapp_message(metrics)
    assert get_daily_business_metrics(db, _request(2, 2))["gross_sales"] == 0


def test_code_only_uses_columns_that_exist():
    """Reads the code and checks every `Model.column` against the real models."""
    import ast
    from pathlib import Path

    from sqlalchemy.orm import configure_mappers

    import app.models as models
    from app.database import Base

    configure_mappers()
    known = {name: cls for name, cls in vars(models).items() if isinstance(cls, type) and issubclass(cls, Base)}
    wrong = []
    for file in (Path(__file__).parents[1] / "app").rglob("*.py"):
        if "repositories" in file.parts:  # not used by the app
            continue
        tree = ast.parse(file.read_text(encoding="utf-8"))
        imported = {
            alias.asname or alias.name: known[alias.name]
            for node in ast.walk(tree) if isinstance(node, ast.ImportFrom) and node.module == "app.models"
            for alias in node.names if alias.name in known
        }
        for node in ast.walk(tree):
            if isinstance(node, ast.Attribute) and isinstance(node.value, ast.Name) and node.value.id in imported:
                names = [(node.value.id, node.attr)]
            elif isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id in imported:
                names = [(node.func.id, keyword.arg) for keyword in node.keywords if keyword.arg]
            else:
                continue
            wrong += [f"{file.name}:{node.lineno} {model}.{column}" for model, column in names
                      if not hasattr(imported[model], column)]
    assert wrong == []
