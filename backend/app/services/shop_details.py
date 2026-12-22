"""The shop's own details for messages, always read from Settings > Store Profile.

Nothing here has an example value. A detail that is not filled in stays blank, and `fill_shop_text` leaves out the
line that needs it, so a customer never receives a made-up phone number, address or bank account.
"""

import json
import re
from datetime import datetime

from sqlalchemy.orm import Session

from app.models import AppSetting
from app.services.portal_links import CUSTOMER_PORTAL_BASE_URL

DAYS = ("monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday")
BANK_FIELDS = {"bank_name": "bank name", "bank_account_name": "account name", "bank_account_number": "account number"}
SHOP_FIELDS = {
    "store_name", "store_phone", "store_address", "store_website", "store_hours", "store_map", "bank_branch", *BANK_FIELDS,
}
# Examples that older versions saved as if the shop had typed them.
OLD_EXAMPLES = {"+94 77 123 4567", "No 123, Main Street, Colombo", "www.istore.com", "info@istore.com"}
PLACEHOLDER = re.compile(r"{{\s*(\w+)\s*}}")


def _clean(value) -> str:
    text = str(value or "").strip()
    return "" if text in OLD_EXAMPLES else text


def _clock(value: str) -> str:
    return datetime.strptime(value, "%H:%M").strftime("%I:%M %p").lstrip("0")


def hours_text(hours: dict) -> str:
    """Opening hours with equal days in a row joined, such as "Mon – Fri: 9:00 AM – 7:00 PM"."""
    groups: list[list[str]] = []
    for day in DAYS:
        row = hours.get(day) or {}
        try:
            text = f"{_clock(row['open'])} – {_clock(row['close'])}" if row.get("enabled") else "Closed"
        except (KeyError, TypeError, ValueError):
            continue
        name = day[:3].title()
        if groups and groups[-1][2] == text:
            groups[-1][1] = name
        else:
            groups.append([name, name, text])
    if all(text == "Closed" for _, _, text in groups):
        return ""
    return ", ".join(f"{first if first == last else f'{first} – {last}'}: {text}" for first, last, text in groups)


def shop_details(db: Session) -> dict[str, str]:
    row = db.query(AppSetting).filter(AppSetting.key == "settings_state_v2").first()
    try:
        profile = (json.loads(row.value) if row and row.value else {}).get("store_profile") or {}
    except (ValueError, AttributeError):
        profile = {}
    identity, contact, address, bank = (
        profile.get(part) or {} for part in ("business_identity", "contact_information", "address", "payment_details")
    )
    street = [_clean(address.get(part)) for part in ("address_line_1", "address_line_2", "city")]
    return {
        "store_name": _clean(identity.get("shop_name")) or "E Store",
        "store_phone": _clean(identity.get("support_hotline")) or _clean(contact.get("primary_phone")) or _clean(contact.get("whatsapp_number")),
        "store_address": ", ".join(part for part in street if part),
        "store_website": _clean(contact.get("website_url")) or CUSTOMER_PORTAL_BASE_URL,
        "store_hours": hours_text(profile.get("business_hours") or {}),
        "store_map": _clean(address.get("google_map_link")),
        "bank_name": _clean(bank.get("bank_name")),
        "bank_branch": _clean(bank.get("branch")),
        "bank_account_name": _clean(bank.get("account_name")),
        "bank_account_number": _clean(bank.get("account_number")),
    }


def fill_shop_text(text: str, values: dict) -> str:
    """Puts the values in the {{placeholders}}. A line whose only placeholders are blank shop details is left out."""
    lines = []
    for line in str(text or "").split("\n"):
        names = PLACEHOLDER.findall(line)
        if names and all(name in SHOP_FIELDS and name in values and not values[name] for name in names):
            continue
        lines.append(PLACEHOLDER.sub(lambda m: str(values[m[1]] if values[m[1]] is not None else "") if m[1] in values else m[0], line))
    return "\n".join(lines)


def missing_bank_details(text: str, values: dict) -> list[str]:
    """The bank fields this text needs that are not filled in yet."""
    names = set(PLACEHOLDER.findall(str(text or "")))
    return [label for name, label in BANK_FIELDS.items() if name in names and not values.get(name)]
