"""What each kind of stock movement means, so every report counts sales and repair use alike."""

from collections import defaultdict

from sqlalchemy import func
from sqlalchemy.orm import Session

from app.models import StockMovement

# "SALE", "OUT" and "REPAIR_CONSUME" are older names that can still be in a store's history.
SOLD = ("SALE_OUT", "SALE", "OUT", "EXCHANGE_OUT")
USED_IN_REPAIRS = ("REPAIR_PART_USED", "REPAIR_CONSUME")
BACK_FROM_REPAIRS = ("REPAIR_PART_RETURNED",)
RECEIVED = ("IN", "PURCHASE", "GRN", "GRN_CANCEL")
OPENING = "OPENING_STOCK"


def summarise(movements) -> dict[str, int]:
    """Signed quantities added up as received, sold, used in repairs and everything else."""
    totals = {"purchased": 0, "sold": 0, "used_repairs": 0, "adjustments": 0}
    for movement in movements:
        kind, quantity = str(movement.movement_type or "").upper(), int(movement.quantity or 0)
        if kind in SOLD:
            totals["sold"] += abs(quantity)
        elif kind in USED_IN_REPAIRS:
            totals["used_repairs"] += abs(quantity)
        elif kind in BACK_FROM_REPAIRS:
            totals["used_repairs"] -= abs(quantity)
        elif kind in RECEIVED:
            totals["purchased"] += quantity
        elif kind != "RETURN_DAMAGED":  # a damaged return never goes back on the shelf
            totals["adjustments"] += quantity
    return totals


def expected_stock(db: Session) -> dict[int, int]:
    """Stock each product should have, only for products whose history starts with their opening stock.

    Older products have no recorded starting quantity, so nothing can be said about them.
    """
    started = {item_id for (item_id,) in db.query(StockMovement.item_id).filter(StockMovement.movement_type == OPENING)}
    totals: dict[int, int] = defaultdict(int)
    rows = db.query(StockMovement.item_id, func.sum(StockMovement.quantity)).filter(
        StockMovement.movement_type != "RETURN_DAMAGED"
    ).group_by(StockMovement.item_id)
    for item_id, quantity in rows:
        if item_id in started:
            totals[item_id] = int(quantity or 0)
    return dict(totals)
