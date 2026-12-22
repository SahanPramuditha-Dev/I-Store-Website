"""Stock reports count every sale, and only warn about stock they can check."""

from test_pos_returns_and_exchanges import _request, db  # noqa: F401

from app.models import InventoryItem, StockMovement, User
from app.routers.inventory_router import inventory_reports_analytics
from app.services.stock_movement_types import expected_stock, summarise


def _dead_ids(db, org=1):
    report = inventory_reports_analytics(_request(org, 1), 90, 90, db, db.get(User, 1))
    return {row["item_id"] for row in report["dead_stock"]["rows"]}


def test_a_product_sold_today_is_not_dead_stock(db):
    assert _dead_ids(db) == {1, 2, 3}
    db.add(StockMovement(item_id=1, movement_type="SALE_OUT", quantity=-1))
    db.commit()
    assert _dead_ids(db) == {2, 3}


def test_another_store_sees_no_stock_report_rows(db):
    assert _dead_ids(db, org=2) == {item.id for item in db.query(InventoryItem).filter_by(organization_id=2)}


def test_kinds_of_movement_add_up():
    rows = [StockMovement(movement_type=kind, quantity=quantity) for kind, quantity in [
        ("IN", 10), ("SALE_OUT", -3), ("EXCHANGE_OUT", -1), ("REPAIR_PART_USED", -2), ("REPAIR_PART_RETURNED", 1),
        ("RETURN_RESTOCK", 1), ("RETURN_DAMAGED", 1), ("ADJUSTMENT", -1)]]
    assert summarise(rows) == {"purchased": 10, "sold": 4, "used_repairs": 1, "adjustments": 0}


def test_stock_is_only_checked_when_its_opening_quantity_is_known(db):
    known, unknown = db.query(InventoryItem).limit(2).all()
    db.add(StockMovement(item_id=known.id, movement_type="OPENING_STOCK", quantity=known.quantity + 2))
    db.add(StockMovement(item_id=unknown.id, movement_type="IN", quantity=1))
    db.commit()
    assert expected_stock(db) == {known.id: known.quantity + 2}
