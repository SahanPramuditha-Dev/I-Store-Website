"""Customer messages take the shop's phone, hours, address and bank account from Settings, never from an example."""

import asyncio
import json

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.models import AIKnowledgeBaseArticle, AppSetting, Base, WhatsAppQuickReply
from app.routers.settings_router import DEFAULT_PRINT_PROFILE, DEFAULT_SETTINGS_STATE, _ensure_settings_state
from app.routers.whatsapp_router import OLD_QUICK_REPLIES, get_away_settings, get_quick_replies
from app.services.ai_knowledge_base import retrieve_relevant_knowledge
from app.services.shop_details import fill_shop_text, hours_text, shop_details
from app.utils.whatsapp_helper import DEFAULT_TEMPLATES, render_template, resolve_store_variables

PROFILE = {
    "business_identity": {"shop_name": "Lanka Mobile"},
    "contact_information": {"primary_phone": "0112345678"},
    "address": {"address_line_1": "5 Lake Road", "city": "Kandy", "country": "Sri Lanka"},
    "payment_details": {"bank_name": "Test Bank", "account_name": "Lanka Mobile Ltd", "account_number": "555-1", "branch": ""},
    "business_hours": DEFAULT_SETTINGS_STATE["store_profile"]["business_hours"],
}


@pytest.fixture
def db():
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(bind=engine)
    session = sessionmaker(bind=engine)()
    yield session
    session.close()


def _save(db, profile):
    db.add(AppSetting(key="settings_state_v2", value=json.dumps({"store_profile": profile})))
    db.commit()


def _replies(db):
    rows = asyncio.run(get_quick_replies(db=db, current_user=None))["quick_replies"]
    return {row["shortcut"]: row for row in rows}


def test_bank_reply_uses_the_saved_account(db):
    _save(db, PROFILE)
    bank = _replies(db)["/bank"]
    assert "Bank: Test Bank\nAccount Name: Lanka Mobile Ltd\nAccount No: 555-1" in bank["text"]
    assert "Branch" not in bank["text"] and bank["missing"] == []


def test_bank_reply_is_held_back_until_the_account_is_filled_in(db):
    bank = _replies(db)["/bank"]
    assert bank["missing"] == ["bank name", "account name", "account number"]
    assert "100029384812" not in bank["text"]


def test_untouched_old_replies_are_replaced_and_edited_ones_kept(db):
    _save(db, PROFILE)
    for number, (shortcut, text) in enumerate({"/bank": OLD_QUICK_REPLIES["/bank"][1], "/hours": "We open late."}.items()):
        db.add(WhatsAppQuickReply(id=str(number), shortcut=shortcut, title=shortcut, content=text, category="general"))
    db.commit()
    replies = _replies(db)
    assert "555-1" in replies["/bank"]["text"]
    assert replies["/hours"]["text"] == "We open late."


def test_whatsapp_messages_use_the_store_profile(db):
    _save(db, PROFILE)
    shop = resolve_store_variables(db)
    assert (shop["store_name"], shop["store_phone"], shop["store_address"]) == ("Lanka Mobile", "0112345678", "5 Lake Road, Kandy")
    info = render_template(DEFAULT_TEMPLATES["bot_store_info"], shop)
    assert "Phone: 0112345678" in info and "Mon – Fri: 9:00 AM – 7:00 PM, Sat: 9:00 AM – 5:00 PM, Sun: Closed" in info
    articles = retrieve_relevant_knowledge(db, "opening hours location", max_results=20)
    assert any("0112345678" in article["content"] for article in articles)


def test_the_assistant_promises_no_prices_or_plans_the_shop_did_not_write(db):
    _save(db, PROFILE)
    old = "Koko and Mintpay 3-month interest-free installments are supported"
    db.add_all([AIKnowledgeBaseArticle(title="Payment", category="Payment Methods", content=old, keywords="payment", priority=1, version=1),
                AIKnowledgeBaseArticle(title="Edited", category="Payment Methods", content=old + " by us.", keywords="payment", priority=2, version=2)])
    db.commit()
    found = {article["title"]: article["content"] for article in retrieve_relevant_knowledge(db, "payment plans", max_results=5)}
    assert "Koko" not in found["Payment"] and "555-1" in found["Payment"]
    assert found["Edited"] == old + " by us."


def test_nothing_is_made_up_when_settings_are_empty(db):
    _save(db, {"contact_information": {"primary_phone": "+94 77 123 4567"}})
    shop = shop_details(db)
    assert shop["store_phone"] == shop["store_address"] == shop["store_hours"] == ""
    assert fill_shop_text("Hi {{name}}\nPhone: {{store_phone}}\n{{other}}", {**shop, "name": "Ana"}) == "Hi Ana\n{{other}}"
    away = asyncio.run(get_away_settings(db=db, current_user=None))["text"]
    assert "{{store_hours}}" in away and "8:00 PM" not in away
    assert not any(DEFAULT_PRINT_PROFILE[key] for key in ("store_phone", "store_address", "store_email", "store_website"))


def test_hours_skip_days_that_cannot_be_read():
    assert hours_text({"monday": {"open": "bad", "close": "", "enabled": True}}) == ""


def test_old_examples_leave_the_saved_settings(db):
    _save(db, {"contact_information": {"primary_phone": "+94 77 123 4567", "email_address": "me@shop.lk"}})
    db.add(AppSetting(key="print_profile", value=json.dumps({"store_phone": "+94 77 123 4567", "store_name": "Mine"})))
    db.commit()
    contact = _ensure_settings_state(db)["store_profile"]["contact_information"]
    assert (contact["primary_phone"], contact["email_address"]) == ("", "me@shop.lk")
    printed = json.loads(db.query(AppSetting).filter_by(key="print_profile").one().value)
    assert (printed["store_phone"], printed["store_name"]) == ("", "Mine")
