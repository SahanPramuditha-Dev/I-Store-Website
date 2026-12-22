"""The printed invoice tells the truth about payment, and prints the shop's local time."""

import pytest

from app.services.print_rendering_service import render_invoice_html_from_store

STORE = {"shop_name": "Test Shop", "return_policy": "7 days <b>", "invoice_receipt_design": {}}


def _invoice(**changes):
    return {
        "invoice_number": "INV-1", "customer_name": "Nimal", "created_at": "2026-12-22T18:45:00",
        "time_zone": "Asia/Colombo", "subtotal": 5000, "grand_total": 5000, "paid_total": 5000, "balance_due": 0,
        "lines": [{"description": "Phone", "quantity": 1, "unit_price": 5000, "line_total": 5000,
                   "serial_number": "3569", "warranty_days": 30}], **changes,
    }


@pytest.mark.parametrize("changes, status", [
    ({}, "Paid"),
    ({"paid_total": 1000, "balance_due": 4000}, "Part paid"),
    ({"paid_total": 0, "balance_due": 5000}, "Not paid"),
    ({"voided_at": "2026-12-22T19:00:00"}, "Voided"),
    ({"grand_total": -5000, "paid_total": -5000}, "Refund"),
])
def test_status_matches_what_was_paid(changes, status):
    html = render_invoice_html_from_store(_invoice(**changes), STORE, template="modern")
    assert f'">{status}</div>' in html
    assert ("Balance to pay" in html) == (status in {"Part paid", "Not paid"})


def test_details_are_printed_and_escaped():
    html = render_invoice_html_from_store(_invoice(), STORE, template="modern")
    assert "3569" in html and "Warranty: 30 days" in html and "7 days &lt;b&gt;" in html


@pytest.mark.parametrize("template, expected", [("modern", "23 Dec 2026, 12:15 AM"), ("standard", "23 Dec 2026, 12:15 AM"), (None, "Date: 23 Dec 2026<")])
def test_time_is_local_not_utc(template, expected):
    assert expected in render_invoice_html_from_store(_invoice(), STORE, template=template)
