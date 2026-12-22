from datetime import timedelta
from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from app.auth import hash_password, verify_password
from app.database import Base
from app.models import AuthSession, User
from app.routers import auth_router
from app.services import password_recovery as recovery


@pytest.fixture
def reset_account(monkeypatch):
    monkeypatch.setenv("ESTORE_RECOVERY_ADDRESSES", '{"1:cashier":"cashier@example.com"}')
    monkeypatch.setenv("ESTORE_RECOVERY_SECRET", "recovery-test-secret-only-for-tests")
    monkeypatch.setenv("ESTORE_RECOVERY_SMTP_HOST", "smtp.example.com")
    monkeypatch.setenv("ESTORE_RECOVERY_FROM", "security@example.com")
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    with Session(engine) as db:
        user = User(id=1, username="cashier", password_hash=hash_password("OldPassword!1"),
                    failed_login_count=5, account_locked_until=auth_router.utcnow() + timedelta(minutes=5))
        session = AuthSession(user_id=1, session_code="test-session", token_jti="test-jti")
        db.add_all([user, session])
        db.commit()
        yield db, user, session
    engine.dispose()


def test_successful_reset_rejects_other_codes_for_previous_password(reset_account):
    db, user, session = reset_account
    address = recovery.enrolled_address(user)
    code = recovery.issue_code(user, address)
    other_code = recovery.issue_code(user, address)
    assert recovery.account_for_code(db, code) is user
    with pytest.raises(HTTPException):
        auth_router._reset_password(db, user, "weak")
    assert recovery.account_for_code(db, code) is user
    auth_router._reset_password(db, user, "NewPassword!1")
    assert verify_password("NewPassword!1", user.password_hash)
    assert not verify_password("OldPassword!1", user.password_hash)
    assert user.failed_login_count == 0
    assert user.account_locked_until is None
    assert not session.is_active
    assert recovery.account_for_code(db, code) is None
    assert recovery.account_for_code(db, other_code) is None


def test_expired_tampered_and_unenrolled_codes_fail(reset_account, monkeypatch):
    db, user, _ = reset_account
    address = recovery.enrolled_address(user)
    monkeypatch.setattr(recovery, "time", SimpleNamespace(time=lambda: 1000))
    code = recovery.issue_code(user, address)
    assert recovery.account_for_code(db, code + "x") is None
    monkeypatch.setenv("ESTORE_RECOVERY_ADDRESSES", '{"1:cashier":"other@example.com"}')
    assert recovery.account_for_code(db, code) is None
    monkeypatch.setenv("ESTORE_RECOVERY_ADDRESSES", '{"1:cashier":"cashier@example.com"}')
    monkeypatch.setattr(recovery, "time", SimpleNamespace(time=lambda: 1900))
    assert recovery.account_for_code(db, code) is None


def test_delivery_uses_only_enrolled_address(reset_account, monkeypatch):
    db, user, _ = reset_account
    deliveries = []
    monkeypatch.setattr(recovery, "SessionLocal", lambda: Session(db.get_bind()))
    monkeypatch.setattr(recovery, "send_recovery_email", lambda *message: deliveries.append(message))
    recovery.deliver_recovery_code("missing")
    recovery.deliver_recovery_code("CASHIER")
    assert len(deliveries) == 1
    address, _, body = deliveries[0]
    assert address == "cashier@example.com"
    assert recovery.account_for_code(db, body.splitlines()[2]) is user
