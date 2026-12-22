from datetime import datetime

from fastapi import Response
from sqlalchemy import create_engine
from sqlalchemy.orm import Session
from test_pos_returns_and_exchanges import _request

from app.models import InventoryItem, StockMovement
from app.routers.inventory_router import movements


def test_stock_movement_search_pages_full_history_and_preserves_legacy_response():
    engine = create_engine("sqlite://")
    InventoryItem.__table__.create(engine)
    StockMovement.__table__.create(engine)
    with Session(engine) as db:
        db.add(InventoryItem(id=1, name="USB 100% cable"))
        db.add_all([
            StockMovement(
                id=number,
                item_id=1,
                movement_type="SALE" if number % 2 else "IN",
                quantity=1,
                reference_id=number,
                created_at=datetime(2026, 11, 23),
            )
            for number in range(1, 242)
        ])
        db.commit()

        response = Response()
        params = dict(offset=None, limit=None, item_id=None, date_from=None, date_to=None, db=db)
        result = movements(
            _request(1, 1), response, page=7, page_size=20, movement_type="SALE",
            q="100%", include_metadata=True, **params
        )
        assert result["total"] == 121
        assert result["types"] == ["IN", "SALE"]
        assert [entry["id"] for entry in result["items"]] == [1]
        assert result["items"][0]["item_name"] == "USB 100% cable"
        assert response.headers["X-Total-Count"] == "121"

        legacy = movements(
            _request(1, 1), response, page=1, page_size=20, movement_type=None,
            q=None, include_metadata=False, **params
        )
        assert [entry["id"] for entry in legacy] == list(range(241, 221, -1))

        unmatched = movements(
            _request(1, 1), response, page=1, page_size=20, movement_type=None,
            q="100_", include_metadata=True, **params
        )
        assert unmatched["total"] == 0

    engine.dispose()
