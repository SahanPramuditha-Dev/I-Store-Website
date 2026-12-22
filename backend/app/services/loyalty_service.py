"""Loyalty points: one point for every so many rupees a customer spent, less the points already used."""

import math

from fastapi import Request
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.core.tenant_guard import scope_query
from app.models import LoyaltyRedemption, Sale
from app.services.settings_policy_service import customer_rules_of


def loyalty_rules(db: Session) -> dict:
    rules = customer_rules_of(db)
    return {
        "enabled": bool(rules.get("enable_loyalty_program", True)),
        "spend_per_point": max(1.0, float(rules.get("loyalty_rate_lkr_per_point") or 1000)),
        "point_value": max(0.0, float(rules.get("loyalty_point_value_lkr") or 0)),  # 0: points can be collected, not used
        "min_points": max(1, int(rules.get("loyalty_min_points") or 1)),
    }


def points_used(db: Session, request: Request, customer_ids: list[int]) -> dict[int, int]:
    if not customer_ids:
        return {}
    query = scope_query(db.query(LoyaltyRedemption.customer_id, func.sum(LoyaltyRedemption.points)), LoyaltyRedemption, request)
    return {key: int(used or 0) for key, used in query.filter(
        LoyaltyRedemption.customer_id.in_(customer_ids)).group_by(LoyaltyRedemption.customer_id)}


def points_left(spent: float, used: int, rules: dict) -> int:
    return max(0, math.floor(max(0.0, float(spent or 0)) / rules["spend_per_point"]) - used) if rules["enabled"] else 0


def customer_points(db: Session, request: Request, customer_id: int) -> dict:
    rules = loyalty_rules(db)
    spent = scope_query(db.query(func.coalesce(func.sum(Sale.total), 0)), Sale, request).filter(
        Sale.customer_id == customer_id, Sale.is_voided.isnot(True)).scalar()
    points = points_left(spent, points_used(db, request, [customer_id]).get(customer_id, 0), rules)
    return {
        **rules, "points": points, "worth": round(points * rules["point_value"], 2),
        "can_use": rules["point_value"] > 0 and points >= rules["min_points"],
    }
