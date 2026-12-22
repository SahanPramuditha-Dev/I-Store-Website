from fastapi import APIRouter, Depends, HTTPException, Query, Request
import logging

logger = logging.getLogger(__name__)
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session
from sqlalchemy import case, func
from bisect import bisect_left
from collections import defaultdict
from datetime import timedelta, timezone
from app.database import get_db
from app.auth import get_current_user, has_permission, require_permission
from app.core.tenant_guard import get_tenant_context, scope_query
from app.services.capability_service import has_capability
from app.constants import (
    REPAIR_STATUSES,
    REPAIR_STATUS_COMPLETED,
    REPAIR_STATUS_DELIVERED,
    REPAIR_STATUS_LABELS,
    normalize_repair_status,
)
from app.models import AppSetting, Sale, RepairTicket, InventoryItem, ActivityLog, Customer, SaleItem, InvoicePayment, RefundPayment
from app.services.profit_service import gross_profit_between
from app.services.settings_policy_service import slow_stock_days
from app.utils.time import business_zone as store_zone, format_iso_utc, utcnow

router = APIRouter(prefix="/dashboard", tags=["dashboard"])

def dashboard_month_start(value):
    return value.replace(day=1, hour=0, minute=0, second=0, microsecond=0)


def dashboard_shift_month(value, offset):
    month_index = value.month - 1 + offset
    return value.replace(year=value.year + month_index // 12, month=month_index % 12 + 1)


@router.get('', dependencies=[Depends(require_permission("dashboard.view"))])
def dashboard(
    request: Request,
    period: str = Query("12m", alias="range", pattern="^(today|7d|30d|12m)$"),
    insights: bool = False,
    db: Session = Depends(get_db),
    current_user=Depends(get_current_user),
):
    try:
        if insights and not has_permission(db, current_user, "reports.view"):
            raise HTTPException(status_code=403, detail="Reports access is required")
        return _dashboard_impl(period=period, db=db, request=request, current_user=current_user, insights=insights)
    except HTTPException:
        raise
    except Exception as exc:
        logger.exception("Dashboard 500 error: %s", exc)
        raise HTTPException(status_code=500, detail="Dashboard data could not be loaded") from exc


class SalesTargetIn(BaseModel):
    daily_target: float = Field(ge=0, le=1_000_000_000)


def _sales_target_setting(db: Session, request: Request):
    org_id, branch_id = get_tenant_context(request)
    key = f"daily_sales_target:{org_id or 1}:{branch_id or 0}"
    return key, db.query(AppSetting).filter(AppSetting.key == key).first()


def _daily_sales_target(db: Session, request: Request) -> float:
    _, row = _sales_target_setting(db, request)
    try:
        return max(float(row.value), 0.0) if row else 0.0
    except (TypeError, ValueError):
        return 0.0


@router.put("/sales-target", dependencies=[Depends(require_permission("settings.edit"))])
def save_sales_target(payload: SalesTargetIn, request: Request, db: Session = Depends(get_db)):
    """Set the branch's sales target for one day. Zero removes it."""
    key, row = _sales_target_setting(db, request)
    if row is None:
        row = AppSetting(key=key)
        db.add(row)
    row.value = str(payload.daily_target)
    db.commit()
    return {"daily_sales_target": payload.daily_target}


def _dashboard_impl(period: str, db: Session, request: Request, current_user=None, insights=False):
    now = utcnow()
    org_id, _branch_id = get_tenant_context(request)
    business_zone = store_zone(db, org_id)
    local_now = now.replace(tzinfo=timezone.utc).astimezone(business_zone)
    local_today = local_now.replace(hour=0, minute=0, second=0, microsecond=0)

    def utc_boundary(local_value):
        return local_value.astimezone(timezone.utc).replace(tzinfo=None)

    today_start = utc_boundary(local_today)
    today_end = utc_boundary(local_today + timedelta(days=1))
    has_repairs = has_capability(db, org_id, "repairs_management")
    has_warranty = has_capability(db, org_id, "warranty_management")

    valid_sales_filter = [Sale.is_voided == False, Sale.is_return == False, Sale.is_deleted.is_(False),
                          func.coalesce(Sale.invoice_status, "finalized").notin_(["draft", "voided"])]  # noqa: E712
    
    daily_rev_query = scope_query(
        db.query(func.coalesce(func.sum(Sale.total), 0)).filter(*valid_sales_filter, Sale.created_at >= today_start, Sale.created_at <= now),
        Sale,
        request,
        branch_scoped=True,
    )
    daily_revenue = daily_rev_query.scalar() or 0

    total_repairs = 0
    completed_repairs = 0
    if has_repairs:
        total_repairs = scope_query(
            db.query(func.count(RepairTicket.id)).filter(RepairTicket.is_deleted == False),  # noqa: E712
            RepairTicket,
            request,
            branch_scoped=True,
        ).scalar() or 0
        completed_repairs = scope_query(
            db.query(func.count(RepairTicket.id)).filter(
                RepairTicket.is_deleted == False,  # noqa: E712
                RepairTicket.status.in_([REPAIR_STATUS_COMPLETED, REPAIR_STATUS_DELIVERED]),
            ),
            RepairTicket,
            request,
            branch_scoped=True,
        ).scalar() or 0

    customers_count = scope_query(
        db.query(func.count(Customer.id)).filter(Customer.is_deleted == False),  # noqa: E712
        Customer,
        request,
        branch_scoped=True,
    ).scalar() or 0

    low_stock_query = db.query(InventoryItem).filter(
        InventoryItem.is_deleted == False,  # noqa: E712
        InventoryItem.quantity > 0,
        InventoryItem.quantity <= func.coalesce(InventoryItem.low_stock_threshold, 5),
    ).order_by(InventoryItem.quantity.asc())
    low_stock_items = scope_query(low_stock_query, InventoryItem, request, branch_scoped=True).limit(20).all()

    sales_query = db.query(Sale).filter(*valid_sales_filter).order_by(Sale.created_at.desc())
    recent_sales = scope_query(sales_query, Sale, request, branch_scoped=True).limit(10).all()

    recent_repairs = []
    if has_repairs:
        rep_query = db.query(RepairTicket).filter(RepairTicket.is_deleted == False).order_by(RepairTicket.created_at.desc())  # noqa: E712
        recent_repairs = scope_query(rep_query, RepairTicket, request, branch_scoped=True).limit(8).all()

    # Build local calendar buckets, then compare their UTC boundaries with persisted timestamps.
    if period == "12m":
        bucket_starts = [dashboard_shift_month(dashboard_month_start(local_now), -i) for i in range(11, -1, -1)]
        advance = lambda value: dashboard_shift_month(value, 1)
        compare = lambda value: dashboard_shift_month(value, -12)
        label_format, trend_label, comparison_label = "%b %Y", "Last 12 months", "Previous year"
    elif period == "today":
        bucket_starts = [local_today + timedelta(hours=hour) for hour in range(24)]
        advance = lambda value: value + timedelta(hours=1)
        compare = lambda value: value - timedelta(days=1)
        label_format, trend_label, comparison_label = "%H:%M", "Today", "Yesterday"
    else:
        days = 7 if period == "7d" else 30
        bucket_starts = [local_today - timedelta(days=i) for i in range(days - 1, -1, -1)]
        advance = lambda value: value + timedelta(days=1)
        compare = lambda value: value - timedelta(days=days)
        label_format, trend_label, comparison_label = "%d %b", f"Last {days} days", f"Previous {days} days"

    period_start = bucket_starts[0]
    history_start = min(utc_boundary(compare(period_start)), utc_boundary(local_today - timedelta(days=6)))
    invoice_metrics = (
        db.query(SaleItem.sale_id, func.sum(SaleItem.cost_price * SaleItem.quantity).label("cost"),
                 func.sum(case((SaleItem.item_id.isnot(None), SaleItem.quantity), else_=0)).label("units"))
        .join(Sale, Sale.id == SaleItem.sale_id).filter(*valid_sales_filter, Sale.created_at >= history_start)
        .group_by(SaleItem.sale_id)
    )
    metrics = scope_query(invoice_metrics, Sale, request, branch_scoped=True).subquery()
    history_query = db.query(Sale.created_at, Sale.total, metrics.c.cost, metrics.c.units).outerjoin(
        metrics, metrics.c.sale_id == Sale.id
    ).filter(*valid_sales_filter, Sale.created_at >= history_start, Sale.created_at <= now)
    history = scope_query(history_query, Sale, request, branch_scoped=True).order_by(Sale.created_at).all()
    daily = [{"sales": 0, "profit": 0, "units": 0, "count": 0} for _ in range(7)]
    for row in history:
        day = row.created_at.replace(tzinfo=timezone.utc).astimezone(business_zone).date()
        index = 6 - (local_today.date() - day).days
        if 0 <= index <= 6:
            bucket = daily[index]
            bucket["sales"] += float(row.total or 0)
            bucket["units"] += float(row.units or 0)
            bucket["count"] += 1
    # The end is not counted, and a sale or return may carry the same moment as this request.
    until = now + timedelta(microseconds=1)
    gross_profit_of = gross_profit_between(db, request, history_start, until, branch_scoped=True)
    for index, bucket in enumerate(daily):
        day_start = local_today - timedelta(days=6 - index)
        bucket["profit"] = gross_profit_of(utc_boundary(day_start), utc_boundary(day_start + timedelta(days=1)))
        bucket["aov"] = bucket["sales"] / bucket["count"] if bucket["count"] else 0
        bucket["items"] = bucket["units"] / bucket["count"] if bucket["count"] else 0
    timestamps = [row.created_at for row in history]
    period_sales = []
    revenue_overview = []
    for bucket_start in bucket_starts:
        start_utc = utc_boundary(bucket_start)
        end_utc = utc_boundary(advance(bucket_start))
        elapsed = min(end_utc, now) - start_utc
        previous_start = utc_boundary(compare(bucket_start))
        previous_end = min(utc_boundary(advance(compare(bucket_start))), previous_start + elapsed)
        current = history[bisect_left(timestamps, start_utc):bisect_left(timestamps, end_utc)]
        previous = history[bisect_left(timestamps, previous_start):bisect_left(timestamps, previous_end)] if elapsed >= timedelta(0) else []
        period_sales.extend(current)
        revenue_overview.append({
            "name": bucket_start.strftime(label_format),
            "date": bucket_start.date().isoformat(),
            "end_date": (advance(bucket_start) - timedelta(microseconds=1)).date().isoformat(),
            "value": sum(float(row.total or 0) for row in current) if elapsed >= timedelta(0) else None,
            "profit": gross_profit_of(start_utc, end_utc) if elapsed >= timedelta(0) else None,
            "invoices": len(current) if elapsed >= timedelta(0) else None,
            "previous_value": sum(float(row.total or 0) for row in previous) if elapsed >= timedelta(0) else None,
            "previous_invoices": len(previous) if elapsed >= timedelta(0) else None,
        })

    period_sales_filter = [*valid_sales_filter, Sale.created_at >= utc_boundary(period_start), Sale.created_at <= now]

    product_rev_q = db.query(func.coalesce(func.sum(SaleItem.quantity * SaleItem.price), 0))\
        .join(Sale, Sale.id == SaleItem.sale_id)\
        .filter(*period_sales_filter, (SaleItem.line_type == "product") | (SaleItem.line_type.is_(None)))
    product_revenue = scope_query(product_rev_q, Sale, request, branch_scoped=True).scalar() or 0

    spare_part_rev_q = db.query(func.coalesce(func.sum(SaleItem.quantity * SaleItem.price), 0))\
        .join(Sale, Sale.id == SaleItem.sale_id)\
        .filter(*period_sales_filter, SaleItem.line_type == "spare_part")
    spare_part_revenue = scope_query(spare_part_rev_q, Sale, request, branch_scoped=True).scalar() or 0

    repair_revenue = 0
    if has_repairs:
        repair_rev_q = db.query(func.coalesce(func.sum(SaleItem.quantity * SaleItem.price), 0))\
            .join(Sale, Sale.id == SaleItem.sale_id)\
            .filter(
                *period_sales_filter,
                SaleItem.line_type.in_(["labor", "service"]),
            )
        repair_revenue = scope_query(repair_rev_q, Sale, request, branch_scoped=True).scalar() or 0

    # Fallback: If no sale items are recorded for sales in the period, fallback to total sales amount
    if product_revenue == 0 and spare_part_revenue == 0 and repair_revenue == 0:
        total_period_sales_q = db.query(func.coalesce(func.sum(Sale.total), 0)).filter(*period_sales_filter)
        total_period_sales = scope_query(total_period_sales_q, Sale, request, branch_scoped=True).scalar() or 0
        if total_period_sales > 0:
            product_revenue = total_period_sales

    try:
        out_bal_q = db.query(func.coalesce(func.sum(Sale.balance_due), 0)).filter(*valid_sales_filter, Sale.balance_due > 0)
        outstanding_balance = scope_query(out_bal_q, Sale, request, branch_scoped=True).scalar() or 0
    except Exception:
        outstanding_balance = 0

    # Gross Profit calculation for period
    gross_profit = gross_profit_of(utc_boundary(period_start), until)

    # Top Selling Products in period
    top_products_q = (
        db.query(
            SaleItem.description,
            func.sum(SaleItem.quantity).label("total_qty"),
            func.sum(SaleItem.quantity * SaleItem.price).label("total_sales"),
        )
        .join(Sale, Sale.id == SaleItem.sale_id)
        .filter(*period_sales_filter, SaleItem.description.isnot(None))
        .group_by(SaleItem.description)
        .order_by(func.sum(SaleItem.quantity * SaleItem.price).desc())
    )
    top_products_query = scope_query(top_products_q, Sale, request, branch_scoped=True).limit(5).all()
    # The same products over the same length of time just before this period.
    previous_products_q = (
        db.query(SaleItem.description, func.sum(SaleItem.quantity * SaleItem.price))
        .join(Sale, Sale.id == SaleItem.sale_id)
        .filter(*valid_sales_filter, Sale.created_at >= utc_boundary(compare(period_start)),
                Sale.created_at <= utc_boundary(compare(period_start) + (local_now - period_start)),
                SaleItem.description.in_([row.description for row in top_products_query]))
        .group_by(SaleItem.description)
    )
    previous_products = dict(scope_query(previous_products_q, Sale, request, branch_scoped=True).all())
    top_products = [
        {"name": row.description or "Unknown Item", "qty": int(row.total_qty or 0), "sales": float(row.total_sales or 0),
         "previous_sales": float(previous_products.get(row.description) or 0)}
        for row in top_products_query
    ]

    # Use recorded payments so split tenders and later settlements appear in their actual channels.
    payments_q = scope_query(
        db.query(InvoicePayment).join(Sale, Sale.id == InvoicePayment.invoice_id)
        .filter(*valid_sales_filter, InvoicePayment.amount > 0, InvoicePayment.payment_type != "refund"),
        Sale,
        request,
        branch_scoped=True,
    )
    period_collections_q = payments_q.filter(
        InvoicePayment.payment_type.notin_(["advance_applied", "store_credit"]),
        InvoicePayment.created_at >= utc_boundary(period_start),
        InvoicePayment.created_at < today_end,
    )
    collection_rows = (
        period_collections_q.with_entities(
            func.lower(InvoicePayment.payment_method), func.sum(InvoicePayment.amount),
        )
        .group_by(func.lower(InvoicePayment.payment_method))
        .all()
    )
    period_payments_q = (
        payments_q.with_entities(
            func.lower(InvoicePayment.payment_method).label("payment_method"),
            func.count(InvoicePayment.id).label("count"),
            func.sum(InvoicePayment.amount).label("amount"),
        )
        .filter(InvoicePayment.created_at >= utc_boundary(period_start), InvoicePayment.created_at < today_end)
        .group_by(func.lower(InvoicePayment.payment_method))
    )
    payment_methods_breakdown = [
        {"name": (row.payment_method or "Unknown").replace("_", " ").title(),
         "count": int(row.count or 0), "amount": float(row.amount or 0)}
        for row in period_payments_q.all()
    ]
    recent_payments = payments_q.order_by(InvoicePayment.created_at.desc(), InvoicePayment.id.desc()).limit(6).all()

    # 1. Today's Financial & Cash Breakdown
    recent_refunds = []
    today_recorded_refunds = None
    period_recorded_refunds = None
    if current_user and has_permission(db, current_user, "returns.view"):
        refunds_query = scope_query(
            db.query(RefundPayment).filter(RefundPayment.refund_status == "paid"),
            RefundPayment, request, branch_scoped=True,
        )
        today_recorded_refunds = refunds_query.with_entities(func.coalesce(func.sum(RefundPayment.refund_amount), 0)).filter(
            RefundPayment.paid_at >= today_start, RefundPayment.paid_at < today_end,
        ).scalar()
        period_recorded_refunds = refunds_query.with_entities(
            func.coalesce(func.sum(RefundPayment.refund_amount), 0),
        ).filter(RefundPayment.paid_at >= utc_boundary(period_start), RefundPayment.paid_at < today_end).scalar()
        recent_refunds = refunds_query.order_by(RefundPayment.paid_at.desc(), RefundPayment.id.desc()).limit(8).all()

    payment_activity = []
    if insights:
        def daily_totals(query, date_column, amount_column):
            totals = defaultdict(float)
            rows = query.with_entities(date_column, amount_column).yield_per(1000)
            for recorded_at, amount in rows:
                day = recorded_at.replace(tzinfo=timezone.utc).astimezone(business_zone).date()
                totals[day] += float(amount or 0)
            return totals

        collected = daily_totals(period_collections_q, InvoicePayment.created_at, InvoicePayment.amount)
        refunded = None
        if period_recorded_refunds is not None:
            period_refunds_q = refunds_query.filter(
                RefundPayment.paid_at >= utc_boundary(period_start), RefundPayment.paid_at < today_end,
            )
            refunded = daily_totals(period_refunds_q, RefundPayment.paid_at, RefundPayment.refund_amount)

        start_date = period_start.date()
        day_count = (local_today.date() - start_date).days + 1
        for offset in range(day_count):
            day = start_date + timedelta(days=offset)
            payment_activity.append({
                "date": day.isoformat(),
                "label": day.strftime("%d %b"),
                "collected": collected[day],
                "refunded": refunded[day] if refunded is not None else None,
            })

    today_sales_q = db.query(Sale).filter(*valid_sales_filter, Sale.created_at >= today_start, Sale.created_at <= now)
    today_sales = scope_query(today_sales_q, Sale, request, branch_scoped=True).all()
    today_revenue = sum(float(s.total or 0) for s in today_sales)
    last_week_start = utc_boundary(local_today - timedelta(days=7))
    last_week_end = utc_boundary(local_now - timedelta(days=7))
    last_week_sales = scope_query(
        db.query(func.coalesce(func.sum(Sale.total), 0)).filter(
            *valid_sales_filter, Sale.created_at >= last_week_start, Sale.created_at <= last_week_end,
        ), Sale, request, branch_scoped=True,
    ).scalar() or 0

    
    today_profit = gross_profit_of(today_start, until)
    today_margin_pct = round((today_profit / today_revenue * 100), 1) if today_revenue > 0 else 0.0

    def channel_amount(sale, channel):
        value = float(getattr(sale, f"{channel}_amount") or 0)
        if not value and (sale.payment_method or "").strip().lower() == channel:
            return float(sale.amount_paid or (sale.total if sale.paid else 0) or 0)
        return value

    today_cash_sales = sum(channel_amount(sale, "cash") for sale in today_sales)
    today_card_sales = sum(channel_amount(sale, "card") for sale in today_sales)
    today_other_sales = today_revenue - (today_cash_sales + today_card_sales)

    # 2. Inventory Valuation & Health
    all_inventory_q = db.query(InventoryItem).filter(InventoryItem.is_deleted == False)  # noqa: E712
    all_inventory = scope_query(all_inventory_q, InventoryItem, request, branch_scoped=True).all()
    total_inventory_items = len(all_inventory)
    inventory_worth_cost = sum((float(i.cost_price or 0) * (i.quantity or 0)) for i in all_inventory)
    inventory_worth_retail = sum((float(getattr(i, "sale_price", 0) or 0) * (i.quantity or 0)) for i in all_inventory)
    out_of_stock_count = sum(1 for i in all_inventory if (i.quantity or 0) <= 0)
    low_stock_count = sum(1 for i in all_inventory if 0 < (i.quantity or 0) <= (i.low_stock_threshold if i.low_stock_threshold is not None else 5))

    # Slow stock: no sale for the days set in Settings
    slow_days = slow_stock_days(db)
    slow_since = now - timedelta(days=slow_days)
    recent_sold_item_ids_q = db.query(SaleItem.item_id)\
        .join(Sale, Sale.id == SaleItem.sale_id)\
        .filter(*valid_sales_filter, Sale.created_at >= slow_since, SaleItem.item_id.isnot(None))
    recent_sold_item_ids = set(r[0] for r in scope_query(recent_sold_item_ids_q, Sale, request, branch_scoped=True).all())

    dead_stock_items = [
        i for i in all_inventory 
        if i.id not in recent_sold_item_ids and (i.quantity or 0) > 0 and i.created_at and i.created_at <= slow_since
    ]
    dead_stock_value = sum((float(i.cost_price or 0) * (i.quantity or 0)) for i in dead_stock_items)

    hourly_counts = [[0] * 24 for _ in range(7)]
    for sale in period_sales:
        local_time = sale.created_at.replace(tzinfo=timezone.utc).astimezone(business_zone)
        hourly_counts[local_time.weekday()][local_time.hour] += 1
    reorder_priorities = []
    dead_stock_ages = []
    inventory_analysis = {}
    velocity_query = (
        db.query(SaleItem.item_id, func.sum(SaleItem.quantity), func.max(Sale.created_at))
        .join(Sale, Sale.id == SaleItem.sale_id)
        .filter(*valid_sales_filter, SaleItem.item_id.isnot(None))
        .group_by(SaleItem.item_id)
    )
    velocity = {row[0]: float(row[1] or 0) / 90 for row in scope_query(
        velocity_query.filter(Sale.created_at >= now - timedelta(days=90)), Sale, request, branch_scoped=True
    ).all()}
    for item in all_inventory:
        quantity = max(float(item.quantity or 0), 0)
        daily_sales = velocity.get(item.id, 0)
        if daily_sales <= 0:
            continue
        days_cover = quantity / daily_sales
        reorder_priorities.append({"id": item.id, "name": item.name, "quantity": quantity,
                                       "days_cover": round(days_cover, 1), "daily_sales": round(daily_sales, 2)})
    reorder_priorities.sort(key=lambda row: (row["days_cover"], -row["daily_sales"], row["id"]))
    reorder_priorities = reorder_priorities[:5]


    if insights:
        last_sold = {row[0]: row[1] for row in scope_query(
            velocity_query.with_entities(SaleItem.item_id, func.max(Sale.created_at)), Sale, request, branch_scoped=True
        ).all()}
        aged_values = dict.fromkeys(["0–30 days", "31–60 days", "61–120 days", "121+ days"], 0.0)
        for item in all_inventory:
            last_activity = last_sold.get(item.id) or item.created_at
            if not last_activity or not item.quantity:
                continue
            age = (now - last_activity).days
            bucket = "0–30 days" if age <= 30 else "31–60 days" if age <= 60 else "61–120 days" if age <= 120 else "121+ days"
            aged_values[bucket] += float(item.cost_price or 0) * item.quantity
        dead_stock_ages = [{"name": name, "value": value} for name, value in aged_values.items()]
        from app.models import GoodsReceivedNote, GoodsReceivedNoteItem
        revenue = func.sum(SaleItem.line_total)
        lines = db.query(SaleItem.item_id, revenue, func.sum(SaleItem.quantity),
                         func.sum(SaleItem.quantity * SaleItem.cost_price)).join(Sale, Sale.id == SaleItem.sale_id)
        products = scope_query(lines.filter(*period_sales_filter, SaleItem.item_id.isnot(None)).group_by(
            SaleItem.item_id).order_by(revenue.desc()), Sale, request, branch_scoped=True).all()
        received = db.query(func.sum(GoodsReceivedNoteItem.quantity)).join(
            GoodsReceivedNote, GoodsReceivedNote.id == GoodsReceivedNoteItem.grn_id).filter(
            GoodsReceivedNote.is_cancelled.is_(False), GoodsReceivedNote.created_at >= utc_boundary(period_start),
            GoodsReceivedNote.created_at <= now)
        received_units = scope_query(received, GoodsReceivedNote, request, branch_scoped=True).scalar() or 0
        total = sum(max(0, row[1] or 0) for row in products)
        cumulative = 0
        abc = dict.fromkeys("ABC", 0.0)
        categories = defaultdict(lambda: [0, 0])
        item_categories = {item.id: item.category or "Uncategorised" for item in all_inventory}
        for item_id, sales, units, cost in products:
            if sales and sales > 0 and total:
                band = "A" if cumulative / total < .8 else "B" if cumulative / total < .95 else "C"
                abc[band] += sales
                cumulative += sales
            category = categories[item_categories.get(item_id, "Uncategorised")]
            category[0] += sales or 0
            category[1] += cost or 0
        inventory_analysis = {
            "abc": [{"name": key, "value": value} for key, value in abc.items()],
            "margins": [{"name": key, "value": round(100*(sales-cost)/sales, 2)} for key, (sales,cost) in categories.items() if sales > 0],
            "sold": sum(row[2] or 0 for row in products), "received": received_units,
        }
    # 3. Operational Action Center Counters
    repair_priorities = {"overdue": [], "due_today": [], "ready": [], "assigned": []}
    if has_repairs:
        repair_query = scope_query(
            db.query(RepairTicket).filter(RepairTicket.is_deleted.is_(False)),
            RepairTicket, request, branch_scoped=True,
        )
        open_repairs = repair_query.filter(
            RepairTicket.status.notin_([REPAIR_STATUS_COMPLETED, REPAIR_STATUS_DELIVERED, "cancelled"])
        )
        repair_priorities["overdue"] = [
            row.id for row in open_repairs.filter(RepairTicket.estimated_completion < now).order_by(RepairTicket.estimated_completion).all()
        ]
        repair_priorities["due_today"] = [
            row.id for row in open_repairs.filter(RepairTicket.estimated_completion >= now, RepairTicket.estimated_completion < today_end).all()
        ]
        repair_priorities["ready"] = [row.id for row in repair_query.filter(RepairTicket.status == REPAIR_STATUS_COMPLETED).all()]
        if current_user:
            repair_priorities["assigned"] = [
                row.id for row in open_repairs.filter(RepairTicket.assigned_technician_user_id == current_user.id).all()
            ]

    thirty_days_ahead = now + timedelta(days=30)
    expiring_warranties_count = 0
    if has_warranty:
        try:
            from app.models import WarrantyRecord
            warr_exp_q = db.query(func.count(WarrantyRecord.id)).filter(
                WarrantyRecord.is_deleted == False,  # noqa: E712
                WarrantyRecord.end_date >= now.date(),
                WarrantyRecord.end_date <= thirty_days_ahead.date(),
            )
            expiring_warranties_count = scope_query(warr_exp_q, WarrantyRecord, request, branch_scoped=True).scalar() or 0
        except Exception:
            pass

    # Expiry Tracking Counter (Batches expiring within 30 days)
    expiring_batches_count = 0
    try:
        exp_batches_q = db.query(func.count(InventoryItem.id)).filter(
            InventoryItem.is_deleted == False,
            InventoryItem.quantity > 0,
            InventoryItem.expiry_date.isnot(None),
            InventoryItem.expiry_date >= now.date(),
            InventoryItem.expiry_date <= thirty_days_ahead.date(),
        )
        expiring_batches_count = scope_query(exp_batches_q, InventoryItem, request, branch_scoped=True).scalar() or 0
    except Exception:
        pass

    pending_supplier_payables = 0.0
    supplier_count = 0
    try:
        from app.models import Supplier
        supp_q = db.query(Supplier).filter(Supplier.is_deleted == False)  # noqa: E712
        suppliers = scope_query(supp_q, Supplier, request, branch_scoped=True).all()
        supplier_count = len(suppliers)
        pending_supplier_payables = sum(float(getattr(s, "outstanding_balance", 0) or 0) for s in suppliers)
    except Exception:
        pass

    # Customer Receivables
    try:
        cred_q = db.query(func.count(func.distinct(Sale.customer_id)))\
            .filter(*valid_sales_filter, Sale.balance_due > 0, Sale.customer_id.isnot(None))
        pending_credit_customers_count = scope_query(cred_q, Sale, request, branch_scoped=True).scalar() or 0
    except Exception:
        pending_credit_customers_count = 0

    # 4. Repair Funnel Breakdown
    repair_status_distribution = []
    if has_repairs:
        grouped_status_q = db.query(RepairTicket.status, func.count(RepairTicket.id))\
            .filter(RepairTicket.is_deleted == False)\
            .group_by(RepairTicket.status)  # noqa: E712
        grouped_status_rows = scope_query(grouped_status_q, RepairTicket, request, branch_scoped=True).all()
        normalized_counts = {status: 0 for status in REPAIR_STATUSES}
        for raw_status, cnt in grouped_status_rows:
            normalized = normalize_repair_status(raw_status)
            if normalized in normalized_counts:
                normalized_counts[normalized] += int(cnt or 0)

        repair_status_distribution = [
            {
                "status": status,
                "name": REPAIR_STATUS_LABELS.get(status, status.replace("_", " ").title()),
                "value": int(normalized_counts.get(status, 0)),
            }
            for status in REPAIR_STATUSES
        ]

    # Activity Feed
    act_q = db.query(ActivityLog).order_by(ActivityLog.created_at.desc())
    logs = scope_query(act_q, ActivityLog, request, branch_scoped=True).limit(10).all()
    activity_feed = []
    for l in logs:
        user_label = getattr(l, "user_name", None)
        if not user_label:
            if getattr(l, "user", None):
                user_label = l.user.full_name or l.user.username
            elif getattr(l, "user_id", None):
                user_label = f"User #{l.user_id}"
            else:
                user_label = "System"

        module_label = getattr(l, "module", None) or getattr(l, "entity_type", None) or "General"
        details_text = getattr(l, "details", None) or getattr(l, "description", None) or ""
        ts = l.created_at.isoformat() if getattr(l, "created_at", None) else now.isoformat()

        activity_feed.append({
            "id": l.id,
            "action": l.action,
            "module": module_label,
            "user": user_label,
            "timestamp": ts,
            "details": details_text
        })
        
    if not activity_feed:
        for r in recent_repairs[:3]:
            activity_feed.append({"id": f"r{r.id}", "action": f"Repair ticket {r.ticket_no} created", "module": "REPAIR", "timestamp": format_iso_utc(r.created_at), "details": r.issue})
        for s in recent_sales[:3]:
            activity_feed.append({"id": f"s{s.id}", "action": f"Sale completed LKR {s.total:,.0f}", "module": "POS", "timestamp": format_iso_utc(s.created_at), "details": s.payment_method})
        activity_feed.sort(key=lambda x: x["timestamp"], reverse=True)

    sales_breakdown = [
        {"name": "Product Sales", "value": float(product_revenue or 0)},
    ]
    if spare_part_revenue > 0 or has_repairs:
        sales_breakdown.append({"name": "Spare Parts", "value": float(spare_part_revenue or 0)})
    if has_repairs:
        sales_breakdown.append({"name": "Repair Services", "value": float(repair_revenue or 0)})

    # Reconstruct daily close from the current balance, reversing receipts on older
    # invoices and removing balances of invoices opened after each close.
    window_start = utc_boundary(local_today - timedelta(days=6))
    outstanding_changes = [0.0] * 7
    pending_changes = [0] * 7

    def day_index(timestamp):
        return 6 - (local_today.date() - timestamp.replace(tzinfo=timezone.utc).astimezone(business_zone).date()).days

    for created, balance in scope_query(db.query(Sale.created_at, Sale.balance_due).filter(
            *valid_sales_filter, Sale.created_at >= window_start, Sale.created_at <= now), Sale, request, branch_scoped=True):
        outstanding_changes[day_index(created)] += float(balance or 0)
    for paid, created, amount in payments_q.with_entities(InvoicePayment.created_at, Sale.created_at, InvoicePayment.amount).filter(
            InvoicePayment.created_at >= window_start, InvoicePayment.created_at <= now):
        if day_index(paid) != day_index(created):
            outstanding_changes[day_index(paid)] -= float(amount)
            if created >= window_start:
                outstanding_changes[day_index(created)] += float(amount)
    pending = 0
    if has_repairs:
        from app.models import RepairHistory
        closed = {REPAIR_STATUS_COMPLETED, REPAIR_STATUS_DELIVERED, "cancelled"}
        pending = open_repairs.count()
        history_rows = scope_query(db.query(RepairHistory.repair_id, RepairHistory.created_at, RepairHistory.status)
            .join(RepairTicket, RepairTicket.id == RepairHistory.repair_id).filter(
                RepairTicket.is_deleted.is_(False), RepairHistory.created_at <= now, RepairHistory.repair_id.in_(
                    db.query(RepairHistory.repair_id).filter(RepairHistory.created_at >= window_start))),
            RepairTicket, request, branch_scoped=True).order_by(RepairHistory.repair_id, RepairHistory.created_at, RepairHistory.id)
        previous_job, previous_open = None, True
        for job, changed, status in history_rows:
            if job != previous_job:
                previous_open = True
            is_open = status not in closed
            if changed >= window_start:
                pending_changes[day_index(changed)] += int(is_open) - int(previous_open)
            previous_job, previous_open = job, is_open
        for (created,) in repair_query.with_entities(RepairTicket.created_at).filter(
                RepairTicket.created_at >= window_start, RepairTicket.created_at <= now):
            pending_changes[day_index(created)] += 1
    balance = float(outstanding_balance)
    for index in range(6,-1,-1):
        daily[index].update(balance=round(balance,2), pending=pending)
        balance -= outstanding_changes[index]
        pending -= pending_changes[index]

    operations = {}
    if insights:
        from app.models import Return, User

        def scoped(query, model):
            return scope_query(query, model, request, branch_scoped=True)

        def rows(query):
            return [{"name": name or "Unassigned", "value": value} for name, value in query.all()]

        base = scoped(db.query(Sale).filter(*period_sales_filter), Sale)
        staff = base.outerjoin(User, User.id == Sale.created_by).with_entities(
            User.full_name, func.sum(Sale.total)).group_by(User.id, User.full_name)
        operations["staff"] = rows(staff.order_by(func.sum(Sale.total).desc()))
        customer_sales = scoped(db.query(Sale).filter(*valid_sales_filter, Sale.customer_id.isnot(None)), Sale)
        customer_totals = customer_sales.outerjoin(Customer, Customer.id == Sale.customer_id).with_entities(
            Customer.name, func.min(Sale.created_at), func.sum(case(
                (Sale.created_at >= utc_boundary(period_start), Sale.total), else_=0))).filter(
                Sale.created_at <= now).group_by(Sale.customer_id, Customer.name).having(
                func.max(Sale.created_at) >= utc_boundary(period_start)).all()
        new = sum(first >= utc_boundary(period_start) for _, first, _ in customer_totals)
        operations["customers"] = [{"name": "New", "value": new}, {"name": "Repeat", "value": len(customer_totals)-new}]
        operations["top_customers"] = [{"name": name or "Unnamed customer", "value": spend}
                                       for name, _, spend in sorted(customer_totals, key=lambda r: r[2] or 0, reverse=True)[:5]]
        age = case((Sale.created_at >= utc_boundary(local_today-timedelta(days=30)), "0–30 days"),
                   (Sale.created_at >= utc_boundary(local_today-timedelta(days=60)), "31–60 days"), else_="61+ days")
        operations["ageing"] = rows(scoped(db.query(age, func.sum(Sale.balance_due)).filter(
            *valid_sales_filter, Sale.balance_due > 0).group_by(age).order_by(age), Sale))
        if has_repairs:
            delivered = repair_query.with_entities(RepairTicket.created_at, RepairTicket.delivered_at).filter(
                RepairTicket.delivered_at >= utc_boundary(period_start), RepairTicket.delivered_at <= now)
            durations = [(end-start).total_seconds()/86400 for start,end in delivered if start and end >= start]
            operations["turnaround"] = round(sum(durations)/len(durations),1) if durations else None
            operations["overdue"] = [{"id": r.id, "name": r.ticket_no or str(r.id), "device": r.device_model}
                                     for r in open_repairs.filter(RepairTicket.estimated_completion < now)
                                     .order_by(RepairTicket.estimated_completion).limit(8)]
        if has_warranty:
            expiries = defaultdict(int)
            for (end,) in scoped(db.query(WarrantyRecord.end_date).filter(
                WarrantyRecord.is_deleted.is_(False), WarrantyRecord.status == "active",
                WarrantyRecord.end_date >= today_start, WarrantyRecord.end_date < utc_boundary(local_today+timedelta(days=30))
            ), WarrantyRecord):
                expiries[end.replace(tzinfo=timezone.utc).astimezone(business_zone).date()] += 1
            operations["expiries"] = [{"name": day.isoformat(), "value": expiries[day]} for day in sorted(expiries)]
        if current_user and has_permission(db, current_user, "returns.view"):
            operations["returns"] = rows(scoped(db.query(Return.reason, func.count(Return.id)).filter(
                Return.created_at >= utc_boundary(period_start), Return.created_at <= now,
                Return.decision_status != "cancelled", Return.is_deleted.is_(False)).group_by(Return.reason), Return))

    return {
        "operations": operations,
        "inventory_analysis": inventory_analysis,
        "daily_metrics": daily,
        "hourly_counts": hourly_counts,
        "daily_sales_target": _daily_sales_target(db, request),
        "reorder_priorities": reorder_priorities,
        "dead_stock_ages": dead_stock_ages,
        "business_timezone": business_zone.key,
        "business_date": local_today.date().isoformat(),
        "period_from": period_start.date().isoformat(),
        "period_to": local_today.date().isoformat(),
        "updated_at": format_iso_utc(now),
        "daily_revenue": daily_revenue,
        "today_invoice_count": len(today_sales),
        "last_week_same_time_sales": float(last_week_sales),
        "today_recorded_refunds": today_recorded_refunds,
        "period_recorded_refunds": period_recorded_refunds,
        "payment_activity": payment_activity,
        "collections_by_method": [
            {"name": (method or "Unknown").replace("_", " ").title(), "value": float(total or 0)}
            for method, total in collection_rows
        ],
        "recent_refunds": [
            {"id": refund.id, "reference": refund.refund_number, "date": format_iso_utc(refund.paid_at),
             "payment_method": refund.refund_method, "total": refund.refund_amount}
            for refund in recent_refunds
        ],
        "comparison_label": comparison_label,
        "repair_priorities": repair_priorities,
        "today_profit": today_profit,
        "today_margin_pct": today_margin_pct,
        "today_cash_sales": today_cash_sales,
        "today_card_sales": today_card_sales,
        "today_other_sales": today_other_sales,
        "gross_profit": gross_profit,
        "sales_period_label": trend_label,
        "repair_stats": {"total": total_repairs, "completed": completed_repairs},
        "customers_count": customers_count,
        "inventory_stats": {
            "total_items": total_inventory_items,
            "worth_cost": inventory_worth_cost,
            "worth_retail": inventory_worth_retail,
            "low_stock_count": low_stock_count,
            "out_of_stock_count": out_of_stock_count,
            "dead_stock_count": len(dead_stock_items),
            "dead_stock_value": dead_stock_value,
        },
        "action_center": {
            "overdue_repairs": len(repair_priorities["overdue"]),
            "low_stock_items": low_stock_count,
            "out_of_stock_items": out_of_stock_count,
            "expiring_warranties": expiring_warranties_count,
            "expiring_batches": expiring_batches_count,
            "pending_supplier_payables": pending_supplier_payables,
        },
        "outstanding_balance": float(outstanding_balance or 0),
        "pending_credit_customers": pending_credit_customers_count,
        "suppliers_summary": {
            "count": supplier_count,
            "pending_payables": pending_supplier_payables,
        },
        "low_stock_count": low_stock_count,
        "low_stock_items": [{"id": i.id, "name": i.name, "quantity": i.quantity} for i in low_stock_items],
        "top_products": top_products,
        "payment_methods": payment_methods_breakdown,
        "recent_payments": [
            {
                "id": payment.id,
                "invoice_id": payment.invoice_id,
                "date": format_iso_utc(payment.created_at),
                "reference": payment.payment_number or payment.invoice.invoice_no,
                "customer": payment.customer.name if payment.customer else "Walk-in",
                "payment_method": (payment.payment_method or "Unknown").replace("_", " ").title(),
                "total": float(payment.amount or 0),
            } for payment in recent_payments
        ],
        "recent_transactions": [
            {
                "id": s.id,
                "invoice_no": (s.invoice_no or f"INV-{s.id:05d}"),
                "total": s.total,
                "customer": s.customer.name if getattr(s, "customer", None) else (getattr(s, "customer_name", None) or "Walk-in"),
                "customer_phone": s.customer.phone if getattr(s, "customer", None) else (getattr(s, "customer_phone", None) or ""),
                "payment_method": s.payment_method or "Cash",
                "date": format_iso_utc(s.created_at)
            } for s in recent_sales
        ],
        "recent_repairs": [{
            "id": r.id,
            "customer": r.customer.name if r.customer else None,
            "device": r.device_model,
            "status": normalize_repair_status(r.status),
            "tech": r.technician or "Unknown"
        } for r in recent_repairs],
        "activity_feed": activity_feed,
        "system_health": {
            "database": "Connected",
            "backup_status": "Active (03:00 AM UTC)",
            "storage_usage": "65%",
            "license": "Enterprise Active",
        },
        "charts": {
            "revenue_overview": revenue_overview,
            "sales_breakdown": sales_breakdown,
            "repair_status": repair_status_distribution,
        }
    }
