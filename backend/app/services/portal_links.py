"""Links to the customer portal.

A link holds only the document number, and for an invoice its private code. Names, phone numbers,
amounts and device details never go in a link: links are forwarded, logged and previewed, and the
portal shows those details only after the customer verifies their number.
"""

from urllib.parse import quote

from app.services.supabase_pos_sync import CUSTOMER_PORTAL_BASE_URL, generate_invoice_token


def invoice_link(invoice_no: str) -> str:
    return f"{CUSTOMER_PORTAL_BASE_URL}/invoice/{quote(str(invoice_no), safe='-')}?token={generate_invoice_token(invoice_no)}"


def repair_link(ticket_no: str, base: str = CUSTOMER_PORTAL_BASE_URL) -> str:
    return f"{base}/repair/{quote(str(ticket_no), safe='-')}"
