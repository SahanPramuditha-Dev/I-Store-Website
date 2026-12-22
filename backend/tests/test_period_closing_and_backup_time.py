"""The owed total follows the invoices, and backups run at the time saved in Settings."""
import json
from datetime import datetime
from types import SimpleNamespace

from app.models import AppSetting
from app.routers.financial_audit_router import _is_posted_sale, _sale_payment_split
from app.routers.settings_router import _changed_date_formats, _share_date_format
from app.services.backup_scheduler import _build_cron_trigger, _parse_db_backup_config, backup_schedule_text
from app.services.settings_policy_service import SETTINGS_STATE_KEY


def _sale(**values):
    row = dict(
        total=1000, cash_amount=0, card_amount=0, payment_method="Cash", paid=True, balance_due=0,
        is_voided=False, is_return=False, is_deleted=False, invoice_status="finalized",
    )
    return SimpleNamespace(**{**row, **values})


def test_an_invoice_paid_off_later_is_not_owed():
    # Nothing was taken at the till, the customer paid afterwards.
    assert _sale_payment_split(_sale(payment_method="Credit", paid=False))[3] == 0


def test_only_the_open_balance_is_owed():
    assert _sale_payment_split(_sale(cash_amount=700, balance_due=300))[3] == 300
    assert _sale_payment_split(_sale(payment_method="Bank Transfer", balance_due=250))[2:] == (750, 250)


def test_voided_returned_and_draft_invoices_are_never_owed():
    for change in ({"is_voided": True}, {"is_return": True}, {"is_deleted": True}, {"invoice_status": "draft"}):
        sale = _sale(balance_due=500, **change)
        assert not _is_posted_sale(sale)
        assert _sale_payment_split(sale)[3] == 0


class _Settings:
    """Just enough of a database session to hand back the saved settings."""

    def __init__(self, saved):
        self.saved = saved

    def query(self, target):
        is_settings = target is AppSetting
        value = SimpleNamespace(key=SETTINGS_STATE_KEY, value=json.dumps(self.saved)) if is_settings else None
        chain = SimpleNamespace(first=lambda: value, scalar=lambda: "Asia/Colombo")
        for name in ("filter", "order_by", "limit"):
            setattr(chain, name, lambda *_args, **_kwargs: chain)
        return chain


def test_backup_runs_at_the_saved_time_in_shop_time():
    saved = {"backup_data": {"auto_backup": {"backup_time": "21:30", "backup_frequency": "Daily", "enable_automatic_backup": True}}}
    config = _parse_db_backup_config(_Settings(saved))
    assert (config["hour"], config["minute"], config["timezone"]) == (21, 30, "Asia/Colombo")
    assert backup_schedule_text(config) == "Daily at 21:30 (Asia/Colombo)"
    trigger = _build_cron_trigger(config)
    run = trigger.get_next_fire_time(None, datetime.now(trigger.timezone))
    assert (run.hour, run.minute, run.utcoffset().total_seconds()) == (21, 30, 5.5 * 3600)


def test_backup_can_be_switched_off():
    config = _parse_db_backup_config(_Settings({"backup_data": {"auto_backup": {"enable_automatic_backup": False}}}))
    assert backup_schedule_text(config) == "Off"


def test_date_format_is_the_same_on_both_settings_pages():
    before = {
        "financial_settings": {"currency_locale": {"date_format": "DD/MM/YYYY"}},
        "appearance_display": {"number_date_display": {"date_format": "DD/MM/YYYY"}},
    }
    sent = {
        "financial_settings": {"currency_locale": {"date_format": "DD/MM/YYYY"}},
        "appearance_display": {"number_date_display": {"date_format": "YYYY-MM-DD"}},
    }
    merged = json.loads(json.dumps(sent))
    _share_date_format(merged, _changed_date_formats(before, sent))
    assert merged["financial_settings"]["currency_locale"]["date_format"] == "YYYY-MM-DD"
