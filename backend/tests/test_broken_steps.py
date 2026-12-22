"""Steps that failed because the code used names that did not exist."""

from fastapi import BackgroundTasks

from test_pos_returns_and_exchanges import _request, db  # noqa: F401

from app.models import RepairHistory, RepairTicket, StockTakeSession, User
from app.routers.inventory_router import close_stock_take, create_stock_take, post_stock_take, submit_stock_take_line
from app.routers.pos_router import _checkout
from app.routers.repair_router import RepairCreateIn, create_repair
from app.schemas import SaleIn, StockTakeIn, StockTakeLineIn


def _repair(db):
    tasks = BackgroundTasks()
    payload = RepairCreateIn(customer_id=1, imei="", device_model="Galaxy A15", issue="Broken screen", estimated_cost=8500)
    create_repair(payload, tasks, _request(1, 1), db, db.get(User, 1))
    return db.query(RepairTicket).one(), tasks


def test_creating_a_repair_for_a_customer_with_a_phone_number(db):
    ticket, tasks = _repair(db)
    assert ticket.device_model == "Galaxy A15"
    assert tasks.tasks[0].kwargs["phone"] == "0771234567"


def test_billing_a_repair_at_the_till_marks_it_delivered(db):
    ticket, _ = _repair(db)
    sale = SaleIn(
        customer_id=1, repair_ticket_id=ticket.id, payment_method="Cash", cash_amount=8500, paid=True,
        lines=[{"line_type": "repair", "description": "Screen repair", "quantity": 1, "price": 8500}],
    )
    _checkout(sale, _request(1, 1), BackgroundTasks(), db, db.get(User, 1))
    db.refresh(ticket)
    assert (ticket.status, ticket.payment_status) == ("delivered", "paid")
    assert db.query(RepairHistory).filter_by(repair_id=ticket.id, status="delivered").count() == 1


def test_stock_count_can_be_closed_and_posted(db):
    owner = db.get(User, 1)
    create_stock_take(StockTakeIn(name="December"), db, owner)
    count = db.query(StockTakeSession).one()
    submit_stock_take_line(count.id, StockTakeLineIn(item_id=1, physical_qty=8), db, owner)
    assert close_stock_take(count.id, db, owner)["status"] == "Review"
    post_stock_take(count.id, db, owner)
    assert count.status == "Posted"
