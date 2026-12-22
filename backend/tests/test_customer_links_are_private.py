"""Links and automatic replies never give a customer's details to someone else."""

import re
from datetime import datetime

import pytest
from test_pos_returns_and_exchanges import _sale, db  # noqa: F401

from app.models import RepairTicket, WarrantyRecord
from app.services import scheduled_jobs, whatsapp_ai_tools
from app.services.portal_links import invoice_link, repair_link
from app.services.whatsapp_bot_service import process_incoming_bot_message

STRANGER = "94719999999"
OWNER = "94771234567"


@pytest.fixture
def ticket(db):  # noqa: F811
    row = RepairTicket(ticket_no="JOB-2026-000001", customer_id=1, device_model="iPhone 13", issue="Broken screen",
                       status="in_progress", estimated_cost=9000, advance_payment=1000, outstanding_balance=8000,
                       organization_id=1)
    db.add(row)
    db.commit()
    return row


def test_links_hold_only_a_number_and_a_code():
    assert re.fullmatch(r"https://[^/?]+/invoice/INV-2026-000001\?token=sec_[0-9a-f]{64}", invoice_link("INV-2026-000001"))
    assert re.fullmatch(r"https://[^/?]+/repair/JOB-1", repair_link("JOB-1"))


@pytest.mark.parametrize("text", ["2", "JOB-2026-000001"])
def test_a_stranger_never_gets_another_customers_repair(db, ticket, text):  # noqa: F811
    assert "iPhone" not in str(process_incoming_bot_message(db, STRANGER, text))
    assert "iPhone" in str(process_incoming_bot_message(db, OWNER, text))


def test_the_assistant_looks_up_only_the_callers_own_records(db, ticket):  # noqa: F811
    sale = _sale(db)
    assert whatsapp_ai_tools.tool_get_repair_status(db, STRANGER, "Someone", ticket_no=ticket.ticket_no)["found"] is False
    assert whatsapp_ai_tools.tool_get_customer_invoices(db, STRANGER, "Someone", invoice_no=sale.invoice_no)["found"] is False
    assert whatsapp_ai_tools.tool_get_customer_invoices(db, OWNER, "Nimal")["found"] is True


def test_overdue_repair_messages_are_sent(db, ticket, monkeypatch):  # noqa: F811
    sent = []
    monkeypatch.setattr(scheduled_jobs, "log_and_send_whatsapp", lambda **message: sent.append(message))
    ticket.estimated_completion = datetime(2026, 1, 1)
    db.commit()
    scheduled_jobs.send_repair_overdue_alerts(db)
    assert sent[0]["variables"]["job_number"] == "JOB-2026-000001"
    assert sent[0]["variables"]["balance_due"] == "8,000.00"


def test_warranty_replies_work_and_need_the_whole_serial(db):  # noqa: F811
    db.add(WarrantyRecord(warranty_code="W1", customer_id=1, product_or_service_name="Earbuds", imei_or_serial="SN12345",
                          serial_number="SN12345", warranty_type="product", start_date=datetime(2026, 1, 1),
                          end_date=datetime(2099, 1, 1), organization_id=1))
    db.commit()
    assert "Earbuds" in process_incoming_bot_message(db, OWNER, "3")
    lookup = whatsapp_ai_tools.tool_get_warranty_status
    assert lookup(db, STRANGER, "Someone", serial_or_imei="SN1")["found"] is False
    assert lookup(db, STRANGER, "Someone", serial_or_imei="%")["found"] is False
    assert lookup(db, OWNER, "Nimal")["warranties"][0]["product_name"] == "Earbuds"
