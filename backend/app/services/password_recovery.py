"""Email recovery uses operator-enrolled addresses, independent of profile edits."""
import hashlib
import hmac
import json
import logging
import os
import secrets
import smtplib
import ssl
import time
from email.headerregistry import Address
from email.message import EmailMessage

from sqlalchemy import func

from app.database import SessionLocal
from app.models import User

logger = logging.getLogger(__name__)


def recovery_enabled():
    return len(os.getenv("ESTORE_RECOVERY_SECRET", "")) >= 32 and all(
        os.getenv(name) for name in (
            "ESTORE_RECOVERY_ADDRESSES", "ESTORE_RECOVERY_SMTP_HOST", "ESTORE_RECOVERY_FROM"
        )
    )


def enrolled_address(user):
    try:
        addresses = json.loads(os.getenv("ESTORE_RECOVERY_ADDRESSES", "{}"))
        address = addresses.get(f"{user.id}:{user.username}")
        return Address(addr_spec=address).addr_spec if isinstance(address, str) else None
    except (ValueError, AttributeError):
        return None


def _signature(user, address, payload):
    binding = json.dumps([payload, user.username, user.organization_id, address, user.password_hash])
    return hmac.new(os.environ["ESTORE_RECOVERY_SECRET"].encode(), binding.encode(), hashlib.sha256).hexdigest()


def issue_code(user, address):
    payload = f"{user.id}.{int(time.time()) + 900}.{secrets.token_urlsafe(16)}"
    return f"{payload}.{_signature(user, address, payload)}"


def account_for_code(db, code):
    if not recovery_enabled():
        return None
    try:
        user_id, expires_at, nonce, signature = code.split(".")
        if int(expires_at) <= time.time() or not 0 < int(user_id) <= 2147483647:
            return None
        signature.encode("ascii")
    except (ValueError, UnicodeError):
        return None
    user = db.get(User, int(user_id))
    if not user or not user.is_active or user.is_deleted:
        return None
    address = enrolled_address(user)
    payload = f"{user_id}.{expires_at}.{nonce}"
    if address and hmac.compare_digest(signature, _signature(user, address, payload)):
        return user
    return None


def send_recovery_email(address, subject, body):
    try:
        message = EmailMessage()
        message["From"] = os.environ["ESTORE_RECOVERY_FROM"]
        message["To"] = address
        message["Subject"] = subject
        message.set_content(body)
        with smtplib.SMTP_SSL(
            os.environ["ESTORE_RECOVERY_SMTP_HOST"],
            int(os.getenv("ESTORE_RECOVERY_SMTP_PORT", "465")),
            timeout=10,
            context=ssl.create_default_context(),
        ) as smtp:
            smtp_user = os.getenv("ESTORE_RECOVERY_SMTP_USER")
            if smtp_user:
                smtp.login(smtp_user, os.environ["ESTORE_RECOVERY_SMTP_PASSWORD"])
            smtp.send_message(message)
    except (OSError, ValueError, KeyError, smtplib.SMTPException) as error:
        logger.warning("Password recovery email delivery failed (%s)", type(error).__name__)


def deliver_recovery_code(username):
    with SessionLocal() as db:
        users = db.query(User).filter(func.lower(User.username) == username.lower()).limit(2).all()
        if len(users) != 1 or not users[0].is_active or users[0].is_deleted:
            return
        address = enrolled_address(users[0])
        if not address:
            return
        code = issue_code(users[0], address)
    send_recovery_email(
        address,
        "E Store password reset",
        f"Paste this code into Forgot password in E Store:\n\n{code}\n\n"
        "The code expires in 15 minutes. If you did not request this, ignore this email.",
    )
