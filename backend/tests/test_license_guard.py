import os
import json
import base64
import pytest
from datetime import datetime, timezone, timedelta
from fastapi import Request, HTTPException
from cryptography.hazmat.primitives.asymmetric import ed25519
from cryptography.hazmat.primitives import serialization

from app.core.license_guard import (
    canonicalize_bytes,
    verify_license_token,
    require_active_license,
    load_public_key_from_b64,
    get_cached_license,
    _required_capabilities_for_path,
    resolve_effective_entitlements,
)


def test_industry_specific_paths_require_signed_capabilities():
    assert _required_capabilities_for_path("/inventory/batches/summary") == {"batch_tracking", "expiry_tracking"}
    assert _required_capabilities_for_path("/inventory/serials/search") == {"serial_tracking", "imei_tracking"}
    assert _required_capabilities_for_path("/inventory/42/serials") == {"serial_tracking", "imei_tracking"}
    assert _required_capabilities_for_path("/catalog/products/7/save-variants") == {"variants_matrix", "size_color_variants"}
    assert _required_capabilities_for_path("/inventory") == set()


def test_forever_package_restores_full_suite_for_legacy_tokens():
    entitlements = resolve_effective_entitlements({
        "package_code": "FOREVER",
        "entitlements": ["core_pos", "inventory"],
    })

    assert "bi_analytics" in entitlements
    assert "ai_assistant" in entitlements
    assert "smart_sms" in entitlements


def test_non_forever_packages_do_not_gain_unsigned_entitlements():
    entitlements = resolve_effective_entitlements({
        "package_code": "BUSINESS",
        "entitlements": ["core_pos", "inventory"],
    })

    assert entitlements == {"core_pos", "inventory"}

def _generate_ed25519_keypair():
    priv = ed25519.Ed25519PrivateKey.generate()
    pub = priv.public_key()
    pub_bytes = pub.public_bytes(
        encoding=serialization.Encoding.Raw,
        format=serialization.PublicFormat.Raw
    )
    pub_b64 = base64.b64encode(pub_bytes).decode('ascii')
    return priv, pub, pub_b64

def _sign_token(payload: dict, private_key: ed25519.Ed25519PrivateKey) -> dict:
    canonical = canonicalize_bytes(payload)
    sig = private_key.sign(canonical)
    sig_b64 = base64.b64encode(sig).decode('ascii')
    return {
        "payload": payload,
        "signature": sig_b64,
        "signature_algorithm": "Ed25519",
        "key_id": payload.get("key_id", "test-key-1")
    }

def test_valid_ed25519_signature():
    priv, pub, pub_b64 = _generate_ed25519_keypair()
    payload = {
        "license_id": "LIC-2026-TEST",
        "tenant_code": "TEN-ALPHA",
        "shop_code": "SHOP-01",
        "package_code": "BUSINESS_AI",
        "industry_code": "MOBILE_RETAIL",
        "capabilities": ["imei_tracking", "repairs_management"],
        "machine_fingerprint": "MACH-TEST-1234",
        "issued_at": datetime.now(timezone.utc).isoformat(),
        "starts_at": datetime.now(timezone.utc).isoformat(),
        "expires_at": (datetime.now(timezone.utc) + timedelta(days=365)).isoformat(),
        "grace_period_days": 14,
        "key_id": "test-key-1"
    }

    token = _sign_token(payload, priv)
    is_valid, msg, validated_payload = verify_license_token(
        token_data=token,
        public_key=pub,
        current_machine_fingerprint="MACH-TEST-1234"
    )

    assert is_valid is True
    assert msg == "License valid and active"
    assert validated_payload["tenant_code"] == "TEN-ALPHA"
    assert "imei_tracking" in validated_payload["capabilities"]

def test_tampered_payload_rejection():
    priv, pub, pub_b64 = _generate_ed25519_keypair()
    payload = {
        "license_id": "LIC-2026-TEST",
        "tenant_code": "TEN-ALPHA",
        "package_code": "STARTER",
        "expires_at": (datetime.now(timezone.utc) + timedelta(days=30)).isoformat(),
    }
    token = _sign_token(payload, priv)

    # Tamper with package code
    token["payload"]["package_code"] = "ENTERPRISE_UNLIMITED"

    is_valid, msg, _ = verify_license_token(
        token_data=token,
        public_key=pub
    )
    assert is_valid is False
    assert "tampered" in msg.lower() or "invalid" in msg.lower()

def test_machine_fingerprint_mismatch():
    priv, pub, pub_b64 = _generate_ed25519_keypair()
    payload = {
        "license_id": "LIC-2026-TEST",
        "tenant_code": "TEN-ALPHA",
        "machine_fingerprint": "LICENSED-DEVICE-AAA",
        "expires_at": (datetime.now(timezone.utc) + timedelta(days=30)).isoformat(),
    }
    token = _sign_token(payload, priv)

    is_valid, msg, _ = verify_license_token(
        token_data=token,
        public_key=pub,
        current_machine_fingerprint="ROGUE-DEVICE-BBB"
    )
    assert is_valid is False
    assert "mismatch" in msg.lower()

def test_expired_token_grace_period():
    priv, pub, pub_b64 = _generate_ed25519_keypair()
    now = datetime.now(timezone.utc)
    
    # Expired 1 day ago, with 3-day grace period
    payload = {
        "license_id": "LIC-2026-EXPIRED",
        "tenant_code": "TEN-ALPHA",
        "expires_at": (now - timedelta(days=1)).isoformat(),
        "grace_period_days": 3,
    }
    token = _sign_token(payload, priv)

    is_valid, msg, payload_out = verify_license_token(
        token_data=token,
        public_key=pub
    )
    assert is_valid is True
    assert "Grace Period" in msg

def test_expired_token_past_grace_period():
    priv, pub, pub_b64 = _generate_ed25519_keypair()
    now = datetime.now(timezone.utc)
    
    # Expired 10 days ago, with 3-day grace period
    payload = {
        "license_id": "LIC-2026-EXPIRED",
        "tenant_code": "TEN-ALPHA",
        "expires_at": (now - timedelta(days=10)).isoformat(),
        "grace_period_days": 3,
    }
    token = _sign_token(payload, priv)

    is_valid, msg, payload_out = verify_license_token(
        token_data=token,
        public_key=pub
    )
    assert is_valid is False
    assert "expired" in msg.lower()


def test_legacy_electron_cache_is_unwrapped_and_migrated(tmp_path, monkeypatch):
    priv, _pub, _pub_b64 = _generate_ed25519_keypair()
    token = _sign_token({
        "license_id": "LIC-CACHE-1",
        "machine_fingerprint": "*",
        "expires_at": (datetime.now(timezone.utc) + timedelta(days=1)).isoformat(),
    }, priv)
    cache_path = tmp_path / "license_cache.json"
    cache_path.write_text(json.dumps({
        "license_key": "E-STORE-CACHE-1",
        "token": token,
        "cached_at": datetime.now(timezone.utc).isoformat(),
    }), encoding="utf-8")
    monkeypatch.setenv("LICENSE_CACHE_FILE", str(cache_path))

    cached = get_cached_license()

    assert cached["payload"]["license_id"] == "LIC-CACHE-1"
    assert cached["signature"] == token["signature"]
    assert "token" not in cached
    assert "token" not in json.loads(cache_path.read_text(encoding="utf-8"))


def test_master_key_activates_one_machine_permanently(tmp_path, monkeypatch):
    from app.core import license_guard

    priv, _pub, pub_b64 = _generate_ed25519_keypair()
    now = datetime.now(timezone.utc)

    def install(**changes):
        payload = {
            "license_id": "MASTER-ACCESS", "key_id": license_guard.MASTER_KEY_ID, "tenant_code": "SHOP-A", "machine_fingerprint": "pc-1",
            "entitlements": ["all"], "issued_at": now.isoformat(), "expires_at": None, "grace_period_days": 0,
            **changes,
        }
        (tmp_path / "master_access.json").write_text(json.dumps(_sign_token(payload, priv)), encoding="utf-8")
        return get_cached_license()

    monkeypatch.setenv("LICENSE_CACHE_FILE", str(tmp_path / "license_cache.json"))
    monkeypatch.setenv("ESTORE_MACHINE_FINGERPRINT", "pc-1")
    monkeypatch.setattr(license_guard, "ALLOW_DEV_LICENSE_BYPASS", False)
    assert install() is None  # signed by someone else

    monkeypatch.setattr(license_guard, "MASTER_PUBLIC_KEY_B64", pub_b64)
    token = install()
    assert verify_license_token(token)[0] is True
    assert install(machine_fingerprint="pc-2") is None
    assert install(issued_at=(now - timedelta(days=3650)).isoformat()) is not None  # still active years later
    assert install(expires_at=(now + timedelta(days=1)).isoformat()) is not None  # 7-day pass from 1.1.131
    assert install(issued_at=(now - timedelta(days=7)).isoformat(), expires_at=now.isoformat()) is None
    assert install(issued_at=(now + timedelta(days=1)).isoformat()) is None


def test_a_valid_license_comes_before_the_master_unlock(tmp_path, monkeypatch):
    from app.core import license_guard

    priv, _pub, pub_b64 = _generate_ed25519_keypair()
    monkeypatch.setenv("LICENSE_CACHE_FILE", str(tmp_path / "license_cache.json"))
    monkeypatch.setattr(license_guard, "ESTORE_PUBLIC_KEY_B64", pub_b64)
    real = _sign_token({"license_id": "REAL", "expires_at": (datetime.now(timezone.utc) + timedelta(days=30)).isoformat()}, priv)
    (tmp_path / "license_cache.json").write_text(json.dumps(real), encoding="utf-8")
    assert get_cached_license()["payload"]["license_id"] == "REAL"
