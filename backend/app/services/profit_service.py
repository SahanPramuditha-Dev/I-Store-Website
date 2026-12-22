"""
The one rule for income and profit, used by the dashboard and every report.

    income        = invoices - refunds - loyalty points used
    gross profit  = income - tax collected - cost of the goods sold
    profit        = gross profit - expenses that are approved or paid

A repair counts when it is invoiced, not when it is estimated. An item put back on the
shelf gives its cost back; a damaged one does not. Voided and draft invoices never count.
"""

from __future__ import annotations

from bisect import bisect_left
from datetime import date, datetime, timedelta, timezone
from itertools import accumulate
from typing import Any, Callable

from fastapi import Request
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.core.tenant_guard import get_tenant_context, scope_query
from app.models import (
    ExchangeRecord, Expense, InventoryItem, LoyaltyRedemption, RefundPayment, Return, ReturnItem, ReturnRecord, Sale, SaleItem,
    StockMovement, StoreCredit,
)
from app.utils.time import business_zone, local_day_start

COUNTED_EXPENSES = ("Approved", "Paid")
WAITING_EXPENSE = "Pending Approval"

AMOUNTS = (
    "product_income", "repair_income", "refunds", "points_used", "tax", "product_cost", "repair_cost", "cost_returned",
    "expenses", "pending_expenses",
)

GROSS_PLUS = {"product_income", "repair_income", "cost_returned"}


def _within(query, column, start: datetime | None, end: datetime | None):
    if start is not None:
        query = query.filter(column >= start)
    if end is not None:
        query = query.filter(column < end)
    return query


def _tax_share(original: Sale | None, amount: float) -> float:
    """The part of a refund that was tax on the original invoice."""
    if original is None or not original.total or not original.tax_amount:
        return 0.0
    return amount * float(original.tax_amount) / float(original.total)


def profit_entries(
    db: Session, request: Request, start: datetime | None = None, end: datetime | None = None, *, branch_scoped: bool = False,
) -> list[tuple[datetime, str, float]]:
    """Every amount that makes up the profit before expenses, as (time in UTC, kind, amount)."""

    def own(query, model):
        return scope_query(query, model, request, branch_scoped=branch_scoped)

    entries: list[tuple[datetime, str, float]] = []

    # Returns made at the till are invoices with a negative total.
    counted = [
        Sale.is_voided.isnot(True),
        Sale.is_deleted.isnot(True),
        func.coalesce(Sale.invoice_status, "finalized").notin_(["draft", "voided"]),
    ]
    sales = own(_within(db.query(Sale).filter(*counted), Sale.created_at, start, end), Sale).all()
    costs = dict(own(_within(
        db.query(SaleItem.sale_id, func.sum(SaleItem.quantity * SaleItem.cost_price))
        .join(Sale, Sale.id == SaleItem.sale_id)
        .filter(*counted, Sale.is_return.isnot(True)),
        Sale.created_at, start, end,
    ), Sale).group_by(SaleItem.sale_id).all())
    original_ids = {sale.original_sale_id for sale in sales if sale.is_return and sale.original_sale_id}
    originals = {row.id: row for row in db.query(Sale).filter(Sale.id.in_(original_ids)).all()} if original_ids else {}
    for sale in sales:
        total = float(sale.total or 0)
        if sale.is_return:
            entries.append((sale.created_at, "refunds", abs(total)))
            entries.append((sale.created_at, "tax", -_tax_share(originals.get(sale.original_sale_id), abs(total))))
            continue
        side = "repair" if sale.repair_ticket_id else "product"
        entries.append((sale.created_at, f"{side}_income", total))
        entries.append((sale.created_at, "tax", float(sale.tax_amount or 0)))
        entries.append((sale.created_at, f"{side}_cost", float(costs.get(sale.id) or 0)))

    # Points become store credit, and the invoice it pays still counts in full.
    for row in own(_within(db.query(LoyaltyRedemption), LoyaltyRedemption.created_at, start, end), LoyaltyRedemption):
        entries.append((row.created_at, "points_used", float(row.amount or 0)))

    # Return cases pay back later, as money or as store credit.
    refund_time = func.coalesce(RefundPayment.paid_at, RefundPayment.created_at)
    paid_back = own(_within(
        db.query(RefundPayment, refund_time).join(Return, Return.id == RefundPayment.return_id)
        .filter(RefundPayment.refund_status == "paid"),
        refund_time, start, end,
    ), Return).all()
    credits = own(_within(
        db.query(StoreCredit, StoreCredit.created_at).join(Return, Return.id == StoreCredit.return_id)
        .filter(StoreCredit.status != "cancelled"),
        StoreCredit.created_at, start, end,
    ), Return).all()
    # A refund paid as store credit made its own credit, which is the same money.
    credited = {
        (row.return_id, round(float(row.refund_amount or 0), 2))
        for row in db.query(RefundPayment).filter(
            RefundPayment.return_id.in_({credit.return_id for credit, _ in credits}),
            RefundPayment.refund_status == "paid", RefundPayment.refund_method == "store_credit",
        )
    } if credits else set()
    settled = [(row.return_case, when, float(row.refund_amount or 0)) for row, when in paid_back]
    settled += [
        (row.return_case, when, float(row.amount or 0)) for row, when in credits
        if (row.return_id, round(float(row.amount or 0), 2)) not in credited
    ]
    exchanges = own(_within(
        db.query(ExchangeRecord).join(Return, Return.id == ExchangeRecord.return_id), ExchangeRecord.created_at, start, end,
    ), Return).all()
    settled += [(row.return_case, row.created_at, float(row.balance_to_refund or 0)) for row in exchanges]
    for case, when, amount in settled:
        entries.append((when, "refunds", amount))
        entries.append((when, "tax", -_tax_share(case.original_invoice, amount)))

    # The replacement handed over in a return case has no invoice line of its own.
    if exchanges:
        for when, quantity, cost in (
            db.query(StockMovement.created_at, StockMovement.quantity, InventoryItem.cost_price)
            .join(InventoryItem, InventoryItem.id == StockMovement.item_id)
            .filter(
                StockMovement.reference_type == "return_exchange",
                StockMovement.reference_id.in_({row.return_id for row in exchanges}),
            )
        ):
            entries.append((when, "product_cost", abs(float(quantity or 0)) * float(cost or 0)))

    # Items that went back on the shelf.
    till_back = own(_within(
        db.query(StockMovement.created_at, StockMovement.quantity, SaleItem.cost_price)
        .join(ReturnRecord, ReturnRecord.id == StockMovement.reference_id)
        .join(SaleItem, SaleItem.id == ReturnRecord.original_sale_item_id)
        .filter(StockMovement.reference_type == "return_record", StockMovement.movement_type == "RETURN_RESTOCK"),
        StockMovement.created_at, start, end,
    ), ReturnRecord).all()
    case_back = own(_within(
        db.query(StockMovement.created_at, StockMovement.quantity, SaleItem.cost_price)
        .join(ReturnItem, ReturnItem.id == StockMovement.reference_id)
        .join(Return, Return.id == ReturnItem.return_id)
        .join(SaleItem, SaleItem.id == ReturnItem.original_invoice_item_id)
        .filter(StockMovement.reference_type == "return_item", StockMovement.movement_type == "RETURN_RESTOCK"),
        StockMovement.created_at, start, end,
    ), Return).all()
    for when, quantity, cost in [*till_back, *case_back]:
        entries.append((when, "cost_returned", abs(float(quantity or 0)) * float(cost or 0)))
    return entries


def blank_amounts() -> dict[str, float]:
    return dict.fromkeys(AMOUNTS, 0.0)


def with_profit(amounts: dict[str, float]) -> dict[str, float]:
    """Adds income, cost, gross profit and profit to the summed amounts."""
    row = {name: round(value, 2) for name, value in amounts.items()}
    income = row["product_income"] + row["repair_income"] - row["refunds"] - row["points_used"]
    cost = row["product_cost"] + row["repair_cost"] - row["cost_returned"]
    gross = income - row["tax"] - cost
    return {
        **row,
        "income": round(income, 2),
        "cost": round(cost, 2),
        "gross_profit": round(gross, 2),
        "profit": round(gross - row["expenses"], 2),
    }


def gross_profit_between(
    db: Session, request: Request, start: datetime, end: datetime, *, branch_scoped: bool = False,
) -> Callable[[datetime, datetime], float]:
    """Reads the period once and returns a function giving the gross profit of any part of it."""
    entries = sorted(profit_entries(db, request, start, end, branch_scoped=branch_scoped), key=lambda entry: entry[0])
    times = [when for when, _, _ in entries]
    running = [0.0, *accumulate(amount if kind in GROSS_PLUS else -amount for _, kind, amount in entries)]
    return lambda first, last: round(running[bisect_left(times, last)] - running[bisect_left(times, first)], 2)


def _day(value: str | None) -> date | None:
    return date.fromisoformat(value[:10]) if value else None


def profit_report(db: Session, request: Request, date_from: str | None = None, date_to: str | None = None) -> dict[str, Any]:
    """Totals, one row per shop day and the expenses that count. Both dates are included."""
    organization_id, _ = get_tenant_context(request)
    zone = business_zone(db, organization_id)
    first, last = _day(date_from), _day(date_to)
    start = local_day_start(first, zone) if first else None
    end = local_day_start(last + timedelta(days=1), zone) if last else None

    days: dict[str, dict[str, float]] = {}

    def add(day: date, kind: str, amount: float) -> None:
        days.setdefault(day.isoformat(), blank_amounts())[kind] += amount

    for when, kind, amount in profit_entries(db, request, start, end):
        add(when.replace(tzinfo=timezone.utc).astimezone(zone).date(), kind, amount)

    # An expense is entered for a calendar day, so its date is already the shop's day.
    expenses = _within(
        db.query(Expense).filter(
            Expense.is_deleted.isnot(True), Expense.expense_date.isnot(None),
            Expense.status.in_([*COUNTED_EXPENSES, WAITING_EXPENSE]),
        ),
        Expense.expense_date,
        datetime.combine(first, datetime.min.time()) if first else None,
        datetime.combine(last + timedelta(days=1), datetime.min.time()) if last else None,
    )
    counted = []
    for row in scope_query(expenses, Expense, request).order_by(Expense.expense_date).all():
        day, amount = row.expense_date.date(), float(row.amount or 0)
        add(day, "pending_expenses" if row.status == WAITING_EXPENSE else "expenses", amount)
        if row.status != WAITING_EXPENSE:
            counted.append({
                "date": day.isoformat(), "category": row.category, "description": row.description, "amount": amount,
            })

    totals = blank_amounts()
    for row in days.values():
        for name in AMOUNTS:
            totals[name] += row[name]
    return {
        "totals": with_profit(totals),
        "days": [{"date": day, **with_profit(days[day])} for day in sorted(days)],
        "expenses": counted,
    }
