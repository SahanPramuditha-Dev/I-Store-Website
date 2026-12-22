from sqlalchemy import create_engine, event, text
from sqlalchemy.orm import Session

from app.models import ProductReservation
from app.services.advance_service import get_reserved_quantities, get_reserved_qty_for_item


def test_product_reservations_are_aggregated_in_one_query():
    engine = create_engine("sqlite://")
    with engine.begin() as connection:
        connection.execute(text(
            f"CREATE TABLE {ProductReservation.__tablename__} "
            "(id INTEGER, product_id INTEGER, status TEXT, quantity INTEGER)"
        ))
        connection.execute(text(
            "INSERT INTO product_reservations VALUES "
            "(1, 10, 'reserved', 2), (2, 10, 'received', 3), "
            "(3, 10, 'cancelled', 9), (4, 20, 'ordered', 4)"
        ))

    statements = []

    @event.listens_for(engine, "before_cursor_execute")
    def capture_statement(conn, cursor, statement, parameters, context, executemany):
        statements.append(statement)

    with Session(engine) as db:
        assert get_reserved_quantities(db, []) == {}
        assert get_reserved_quantities(db, [10, 20, 30]) == {10: 5, 20: 4}
        assert len(statements) == 1
        assert get_reserved_qty_for_item(db, 10, exclude_reservation_id=2) == 2
        assert get_reserved_qty_for_item(db, 30) == 0

    engine.dispose()
