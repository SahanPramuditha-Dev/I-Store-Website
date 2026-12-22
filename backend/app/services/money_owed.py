"""One rule for money owed by customers: the open balance of posted invoices."""

from sqlalchemy import func

from app.models import Sale


def open_invoice_conditions() -> list:
    return [
        Sale.is_voided.is_not(True),
        Sale.is_return.is_not(True),
        Sale.is_deleted.is_not(True),
        func.coalesce(Sale.invoice_status, "finalized").notin_(["draft", "voided"]),
        Sale.balance_due > 0,
    ]


def customer_owes(query, customer_id: int | None) -> float:
    """Total open balance of a customer, from a query on Sale already limited to the store."""
    if not customer_id:
        return 0.0
    return float(
        query.filter(Sale.customer_id == customer_id, *open_invoice_conditions())
        .with_entities(func.coalesce(func.sum(Sale.balance_due), 0)).scalar() or 0
    )
