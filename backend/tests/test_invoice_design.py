"""Printed documents tell the truth: payment status, local time, no shop cost, and a barcode that scans."""

import re

import pytest

from app.services.print_layout import _CODE128, barcode_svg
from app.services.print_rendering_service import (
    render_advance_receipt_html,
    render_invoice_html_from_store,
    render_repair_document_html,
    render_return_receipt_html,
)

STORE = {"shop_name": "Test Shop", "return_policy": "7 days <b>", "phone": "0112345678", "invoice_receipt_design": {}}


def _invoice(**changes):
    return {
        "invoice_number": "INV-1", "customer_name": "Nimal", "created_at": "2026-12-22T18:45:00",
        "time_zone": "Asia/Colombo", "subtotal": 5000, "grand_total": 5000, "paid_total": 5000, "balance_due": 0,
        "lines": [{"description": "Phone", "quantity": 1, "unit_price": 5000, "line_total": 5000,
                   "serial_number": "3569", "warranty_days": 30}], **changes,
    }


@pytest.mark.parametrize("thermal", [False, True])
@pytest.mark.parametrize("changes, status", [
    ({}, "Paid"),
    ({"paid_total": 1000, "balance_due": 4000}, "Part paid"),
    ({"paid_total": 0, "balance_due": 5000}, "Not paid"),
    ({"voided_at": "2026-12-22T19:00:00"}, "Voided"),
    ({"grand_total": -5000, "paid_total": -5000}, "Refund"),
])
def test_status_matches_what_was_paid(changes, status, thermal):
    html = render_invoice_html_from_store(_invoice(**changes), STORE, thermal=thermal)
    assert f">{status}</" in html
    assert ("Balance to pay" in html) == (status in {"Part paid", "Not paid"})


@pytest.mark.parametrize("thermal", [False, True])
def test_details_are_printed_escaped_and_in_local_time(thermal):
    html = render_invoice_html_from_store(_invoice(), STORE, thermal=thermal)
    assert "3569" in html and "Warranty: 30 days" in html and "7 days &lt;b&gt;" in html
    assert "23 Dec 2026, 12:15 AM" in html


def test_the_shop_can_hide_details_and_pick_a_colour():
    options = {"show_contact": False, "show_serials": False, "accent": "#0f766e", "thank_you": "Come again"}
    html = render_invoice_html_from_store(_invoice(), {**STORE, "invoice_receipt_design": {"print_options": options}})
    assert "0112345678" not in html and "3569" not in html
    assert "--accent: #0f766e" in html and "Come again" in html


def test_a_colour_that_is_not_a_colour_is_ignored():
    html = render_invoice_html_from_store(_invoice(), {**STORE, "invoice_receipt_design": {"print_options": {"accent": "red;}</style>"}}})
    assert "red;" not in html


@pytest.mark.parametrize("thermal", [False, True])
def test_the_job_card_never_shows_what_parts_cost_the_shop(thermal):
    repair = {"ticket_no": "RPR-7", "issue": "No sound", "condition_notes": "Scratched back", "accessories": "Case",
              "estimated_cost": 9000, "advance_payment": 2000, "outstanding_balance": 7000}
    parts = [{"item_name": "Speaker", "quantity": 1, "unit_cost": 1234, "line_total": 1234}]
    html = render_repair_document_html(repair, parts, {**STORE, "job_card_terms": "Collect in 60 days"}, thermal=thermal)
    assert "1,234" not in html
    for shown in ("Speaker", "Scratched back", "Case", "7,000.00", "Collect in 60 days", 'aria-label="Barcode RPR-7"'):
        assert shown in html


def test_an_advance_receipt_does_not_call_unused_money_a_balance():
    html = render_advance_receipt_html({"receipt_number": "ADV-1", "amount_paid": 3000, "estimated_total": 9000, "remaining_balance": 3000}, STORE)
    assert "Advance not used yet" in html and "Balance" not in html


def test_a_return_shows_the_product_and_where_the_money_went():
    html = render_return_receipt_html({"return_number": "RET-1", "return_type": "refund", "total_return_amount": 500, "store_credit_amount": 500,
                                       "items": [{"product_name": "USB cable", "quantity": 1, "return_amount": 500}]}, STORE)
    assert "Refund receipt" in html and "USB cable" in html and "Store credit given" in html and "Money given back" not in html


def _decode(svg: str) -> str:
    """Reads the drawn bars back, the way a scanner does."""
    bars = [(int(x), int(width)) for x, width in re.findall(r"M(\d+) 0h(\d+)", svg)]
    widths = []
    for (x, width), following in zip(bars, [*bars[1:], None]):
        widths.append(width)
        if following:
            widths.append(following[0] - x - width)
    symbols = [_CODE128.index("".join(map(str, widths[i:i + 6]))) for i in range(0, len(widths) - 7, 6)]
    start, *data, check = symbols
    assert check == (start + sum(place * code for place, code in enumerate(data, 1))) % 103
    pairs, out = start == 105, ""
    for code in data:
        if code == 99 and not pairs:
            pairs = True
        else:
            out += f"{code:02d}" if pairs else chr(code + 32)
    return out


@pytest.mark.parametrize("value", ["4891234567890", "12345678", "RPR-5001", "STD-ALU-001"])
def test_the_barcode_reads_back_as_the_same_text(value):
    assert _decode(barcode_svg(value)) == value


def test_text_a_barcode_cannot_hold_gives_none():
    assert barcode_svg("සිංහල") == "" and barcode_svg("") == ""
