"""Settings that screens follow: the till, stock, expenses and customers read what the shop saved."""

import json

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.models import AppSetting, Base
from app.routers.settings_router import get_shop_rules
from app.services.settings_policy_service import duplicate_phones_allowed, slow_stock_days


@pytest.fixture
def db():
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(bind=engine)
    session = sessionmaker(bind=engine)()
    yield session
    session.close()


def _save(db, **state):
    db.add(AppSetting(key="settings_state_v2", value=json.dumps(state)))
    db.commit()


def test_a_new_shop_charges_no_tax_and_offers_every_method(db):
    rules = get_shop_rules(db, None)
    assert rules["tax"]["charge_at_till"] is False
    assert all(rules["payment_methods"].values())
    assert rules["default_payment_method"] == "Cash"
    assert "Rent" in rules["expense_categories"]


def test_a_rate_typed_in_an_older_version_does_not_start_charging_tax(db):
    _save(db, financial_settings={"tax_configuration": {"enable_tax_on_sales": True, "tax_rate_percent": 18}})
    tax = get_shop_rules(db, None)["tax"]
    assert tax["rate_percent"] == 18 and tax["charge_at_till"] is False


def test_a_method_that_is_off_is_never_the_first_choice(db):
    _save(db, financial_settings={"payment_methods": {"cash": False}},
          business_ops={"sales_pos_rules": {"default_payment_method": "Cash"}})
    assert get_shop_rules(db, None)["default_payment_method"] == "Card"


def test_the_till_always_keeps_one_method(db):
    _save(db, financial_settings={"payment_methods": {"cash": False, "card": False, "bank_transfer": False}})
    assert get_shop_rules(db, None)["payment_methods"]["cash"] is True


def test_slow_stock_days_and_shared_phones_follow_settings(db):
    assert slow_stock_days(db) == 90 and duplicate_phones_allowed(db) is False
    _save(db, business_ops={"inventory_rules": {"dead_stock_definition_days": 45},
                            "customer_rules": {"allow_duplicate_phone_numbers": True}})
    assert slow_stock_days(db) == 45 and duplicate_phones_allowed(db) is True
