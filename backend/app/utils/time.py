from datetime import date, datetime, time, timezone
from typing import Optional
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

DEFAULT_TIMEZONE = "Asia/Colombo"


def utcnow() -> datetime:
    """
    Return naive UTC datetime without using deprecated datetime.utcnow().
    """
    return datetime.now(timezone.utc).replace(tzinfo=None)


def format_iso_utc(dt: Optional[datetime]) -> Optional[str]:
    """
    Ensures datetime is exported with standard 'Z' UTC indicator
    so frontend browsers correctly convert to the user's local timezone.
    """
    if not dt:
        return None
    iso = dt.isoformat()
    if iso.endswith("Z") or "+" in iso:
        return iso
    return iso + "Z"


def business_zone(db, organization_id: Optional[int]) -> ZoneInfo:
    """The store's own time zone, so a "day" in lists and reports is the shop's day."""
    from app.models import Organization

    name = db.query(Organization.timezone).filter(Organization.id == organization_id).scalar() if organization_id else None
    try:
        return ZoneInfo(name or DEFAULT_TIMEZONE)
    except (ZoneInfoNotFoundError, ValueError):
        return ZoneInfo(DEFAULT_TIMEZONE)


def local_day_start(day: date, zone: ZoneInfo) -> datetime:
    """Midnight of a local calendar day, as the naive UTC value stored in the database."""
    return datetime.combine(day, time.min, tzinfo=zone).astimezone(timezone.utc).replace(tzinfo=None)
