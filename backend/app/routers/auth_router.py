import uuid
import os
from datetime import timedelta

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request
from fastapi.security import OAuth2PasswordRequestForm
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.auth import create_access_token, get_current_user, hash_password, verify_password
from app.core.limiter import limiter
from app.database import get_db
from app.models import AppSetting, Role, User
from app.schemas import TokenResponse, UserOut
from app.models import AuthSession, LoginAttempt
from app.core.tenant_guard import scope_query
from app.services.password_recovery import (
    account_for_code, deliver_recovery_code, enrolled_address, recovery_enabled, send_recovery_email,
)
import hashlib
from datetime import datetime
from app.services.security_service import (
    build_session_payload,
    canonical_role_name,
    create_auth_session,
    ensure_security_defaults,
    get_active_sessions,
    get_effective_permission_codes,
    get_request_device_info,
    get_request_ip,
    get_security_settings,
    has_permission,
    is_user_locked,
    record_login_failed,
    record_login_success,
    record_security_audit,
    remaining_lockout_seconds,
    revoke_all_user_sessions,
    revoke_session,
    utcnow,
    validate_password_against_policy,
    validate_pin,
)

router = APIRouter(prefix="/auth", tags=["auth"])

class PinLoginIn(BaseModel):
    username: str | None = None
    user_id: int | None = None
    pin: str
    remember_me: bool = False


class LogoutIn(BaseModel):
    session_id: str | None = None
    logout_all: bool = False


class SessionTerminateIn(BaseModel):
    session_id: str


class BootstrapOwnerIn(BaseModel):
    username: str
    full_name: str
    password: str
    phone_number: str | None = None
    email: str | None = None


class RecoveryHelpIn(BaseModel):
    username_hint: str | None = Field(default=None, max_length=80)


class RecoveryResetIn(BaseModel):
    code: str = Field(max_length=160)
    new_password: str = Field(max_length=256)


def _owner_exists(db: Session) -> bool:
    owner_role = db.query(Role).filter(Role.name == "owner").first()
    if owner_role:
        owner_count = (
            db.query(User)
            .filter(
                User.role_id == owner_role.id,
                User.is_deleted == False,  # noqa: E712
                User.is_active == True,  # noqa: E712
            )
            .count()
        )
        if owner_count > 0:
            return True
    legacy_owner_count = (
        db.query(User)
        .filter(
            User.is_deleted == False,  # noqa: E712
            User.is_active == True,  # noqa: E712
        )
        .all()
    )
    return any(canonical_role_name(user.role) == "owner" for user in legacy_owner_count)


@router.get("/bootstrap/status")
def bootstrap_status(db: Session = Depends(get_db)):
    ensure_security_defaults(db)
    owner_exists = _owner_exists(db)
    has_users = db.query(User.id).first() is not None
    completed = db.query(AppSetting.id).filter(AppSetting.key == "bootstrap_owner_completed_at").first() is not None
    recovery_required = not owner_exists and (has_users or completed)
    return {
        "setup_required": not owner_exists and not recovery_required,
        "owner_exists": owner_exists,
        "recovery_required": recovery_required,
        "tenant_code": os.getenv("ISTORE_TENANT_CODE", ""),
        "desktop_instance_id": os.getenv("ISTORE_DESKTOP_INSTANCE_ID", ""),
    }


@router.post("/bootstrap/owner")
@limiter.limit("10/minute")
def bootstrap_owner(payload: BootstrapOwnerIn, request: Request, db: Session = Depends(get_db)):
    ensure_security_defaults(db)
    if _owner_exists(db):
        raise HTTPException(status_code=409, detail="Owner account already exists")
    if db.query(User.id).first() is not None or db.query(AppSetting.id).filter(AppSetting.key == "bootstrap_owner_completed_at").first() is not None:
        raise HTTPException(status_code=409, detail="This store was already set up. Restore owner access rather than creating another first-run account.")

    username = str(payload.username or "").strip()
    full_name = str(payload.full_name or "").strip()
    password = str(payload.password or "")
    if not username or not full_name or not password:
        raise HTTPException(status_code=400, detail="username, full_name and password are required")

    existing = db.query(User).filter(User.username.ilike(username)).first()
    if existing:
        raise HTTPException(status_code=400, detail="Username already exists")

    security = get_security_settings(db)
    issues = validate_password_against_policy(password, security)
    if issues:
        raise HTTPException(status_code=400, detail=" ".join(issues))

    owner_role = db.query(Role).filter(Role.name == "owner").first()
    if not owner_role:
        raise HTTPException(status_code=500, detail="Owner role is not initialized")

    user = User(
        username=username,
        full_name=full_name,
        password_hash=hash_password(password),
        role="Owner",
        role_id=owner_role.id,
        phone_number=(payload.phone_number or "").strip() or None,
        email=(payload.email or "").strip() or None,
        is_active=True,
        is_deleted=False,
        last_password_change_at=utcnow(),
    )
    db.add(user)
    db.flush()

    completed_setting = db.query(AppSetting).filter(AppSetting.key == "bootstrap_owner_completed_at").first()
    completed_at = utcnow().isoformat()
    if completed_setting:
        completed_setting.value = completed_at
    else:
        db.add(AppSetting(key="bootstrap_owner_completed_at", value=completed_at))
    db.commit()

    record_security_audit(
        db,
        action="bootstrap_owner_created",
        user_id=user.id,
        target_type="user",
        target_id=user.id,
        target_ref=user.username,
        detail="First-run owner bootstrap completed",
        ip_address=get_request_ip(request),
        device_info=get_request_device_info(request),
        result="success",
    )
    return {"ok": True, "user_id": user.id, "username": user.username}


@router.post("/login", response_model=TokenResponse)
@limiter.limit("10/minute")
async def login(request: Request, form_data: OAuth2PasswordRequestForm = Depends(), db: Session = Depends(get_db)):
    ensure_security_defaults(db)
    if not _owner_exists(db):
        raise HTTPException(
            status_code=428,
            detail="System setup required. Create the first Owner account before logging in.",
        )
    security = get_security_settings(db)
    username = str(form_data.username or "").strip()
    user = db.query(User).filter(User.username.ilike(username)).first()

    if not user:
        attempt = LoginAttempt(
            username=username,
            ip_address=request.client.host if request and request.client else None,
            attempted_at=datetime.utcnow(),
            failure_reason='User not found'
        )
        db.add(attempt)
        db.commit()
        record_login_failed(db, None, username, request, "Unknown username", login_method="password")
        raise HTTPException(status_code=401, detail="Invalid credentials")

    if not bool(user.is_active) or bool(user.is_deleted):
        record_login_failed(db, user, username, request, "Inactive account", login_method="password")
        raise HTTPException(status_code=403, detail="Account is inactive")

    if is_user_locked(user):
        remaining = remaining_lockout_seconds(user)
        record_security_audit(
            db,
            action="blocked_login",
            user_id=user.id,
            target_type="user",
            target_id=user.id,
            target_ref=user.username,
            detail="Account currently locked",
            ip_address=get_request_ip(request),
            device_info=get_request_device_info(request),
            result="blocked",
            metadata={"remaining_seconds": remaining},
        )
        raise HTTPException(status_code=423, detail=f"Account locked. Try again in {remaining} seconds")

    if not verify_password(form_data.password, user.password_hash):
        attempt = LoginAttempt(
            username=username,
            ip_address=request.client.host if request and request.client else None,
            attempted_at=datetime.utcnow(),
            failure_reason='Invalid password'
        )
        db.add(attempt)
        db.commit()
        record_login_failed(db, user, username, request, "Invalid password", login_method="password")
        raise HTTPException(status_code=401, detail="Invalid credentials")

    form = await request.form()
    remember_me = str(form.get("remember_me", "")).lower() in {"1", "true", "yes", "on"}

    expiry_minutes = int(security.get("session_timeout_minutes", 30) or 30)
    if remember_me:
        expiry_minutes = 60 * 24 * 30
    expires_at = utcnow() + timedelta(minutes=expiry_minutes)

    force_single = not bool(security.get("allow_concurrent_logins", False))
    token_jti = uuid.uuid4().hex
    session_code = f"sess_{uuid.uuid4().hex[:16]}"
    create_auth_session(
        db=db,
        user=user,
        token_jti=token_jti,
        expires_at=expires_at,
        request=request,
        login_method="password",
        force_single_session=force_single,
        session_code=session_code,
    )
    token = create_access_token(
        {
            "sub": user.username,
            "uid": user.id,
            "role": canonical_role_name(user.role),
            "org_id": user.organization_id,
            "branch_id": user.branch_id,
            "jti": token_jti,
            "sid": session_code,
            "remember_me": remember_me,
        },
        expires_delta=timedelta(minutes=expiry_minutes),
    )
    
    session_record = AuthSession(
        user_id=user.id,
        session_token_hash=hashlib.sha256(token.encode()).hexdigest()[:64],
        ip_address=request.client.host if request and request.client else None,
        device_info=request.headers.get('user-agent', '')[:255] if request else None,
        created_at=datetime.utcnow(),
        expires_at=expires_at,
        is_active=True
    )
    db.add(session_record)
    db.commit()

    record_login_success(db, user, request, login_method="password")
    return {"access_token": token, "token_type": "bearer", "expires_at": expires_at, "session_id": session_code}


@router.post("/recovery-help")
@limiter.limit("5/hour")
def request_recovery_help(payload: RecoveryHelpIn, request: Request, background: BackgroundTasks):
    if not recovery_enabled():
        raise HTTPException(status_code=503, detail="Email recovery is unavailable. Contact your E Store administrator.")
    username = (payload.username_hint or "").strip()
    if not username:
        raise HTTPException(status_code=400, detail="Enter your username.")
    background.add_task(deliver_recovery_code, username)
    return {"ok": True}


def _reset_password(db, target, password):
    """Replace the credential once and revoke sessions in the same transaction."""
    issues = validate_password_against_policy(password, get_security_settings(db))
    if issues:
        raise HTTPException(status_code=400, detail=" ".join(issues))
    now = utcnow()
    updated = db.query(User).filter(
        User.id == target.id, User.password_hash == target.password_hash,
        User.is_active == True, User.is_deleted == False,
    ).update({
        User.password_hash: hash_password(password),
        User.last_password_change_at: now,
        User.failed_login_count: 0,
        User.account_locked_until: None,
    }, synchronize_session=False)
    if updated != 1:
        raise HTTPException(status_code=409, detail="Account changed. Start the reset again.")
    db.query(AuthSession).filter(AuthSession.user_id == target.id, AuthSession.is_active == True).update({
        AuthSession.is_active: False,
        AuthSession.is_current: False,
        AuthSession.revoked_at: now,
        AuthSession.revoke_reason: "Password reset",
    }, synchronize_session=False)
    db.commit()


@router.post("/recovery-reset")
@limiter.limit("10/hour")
def complete_recovery(payload: RecoveryResetIn, request: Request, background: BackgroundTasks,
                      db: Session = Depends(get_db)):
    target = account_for_code(db, payload.code.strip())
    if not target:
        raise HTTPException(status_code=400, detail="That reset code is invalid or expired.")
    address = enrolled_address(target)
    _reset_password(db, target, payload.new_password)
    record_security_audit(
        db, action="password_reset", user_id=target.id, target_type="user",
        target_id=target.id, detail="Password reset through email recovery", result="success",
        ip_address=get_request_ip(request), device_info=get_request_device_info(request),
    )
    background.add_task(send_recovery_email, address, "E Store password changed",
                        "Your password was reset. Contact your E Store administrator if you did not make this change.")
    return {"ok": True}


@router.post("/login-pin", response_model=TokenResponse)
@limiter.limit("5/minute")
def login_pin(payload: PinLoginIn, request: Request, db: Session = Depends(get_db)):
    ensure_security_defaults(db)
    if not _owner_exists(db):
        raise HTTPException(
            status_code=428,
            detail="System setup required. Create the first Owner account before logging in.",
        )
    security = get_security_settings(db)
    if not bool(security.get("pos_pin_login_enabled", True)):
        raise HTTPException(status_code=400, detail="PIN login is disabled")

    if not validate_pin(payload.pin, int(security.get("pin_length", 4) or 4)):
        raise HTTPException(status_code=400, detail="Invalid PIN format")

    user = None
    if payload.user_id is not None:
        user = db.query(User).filter(User.id == payload.user_id).first()
    elif payload.username and payload.username.strip():
        user = db.query(User).filter(User.username.ilike(payload.username.strip())).first()

    if user:
        if not bool(user.is_active) or bool(user.is_deleted):
            raise HTTPException(status_code=403, detail="Account is inactive")
        if is_user_locked(user):
            remaining = remaining_lockout_seconds(user)
            raise HTTPException(status_code=423, detail=f"Account locked. Try again in {remaining} seconds")
        if not user.pin_hash or not verify_password(payload.pin, user.pin_hash):
            record_login_failed(db, user, user.username, request, "Invalid PIN", login_method="pin")
            raise HTTPException(status_code=401, detail="Invalid PIN. Please try again or use password sign-in.")
    else:
        # Match PIN across active, non-deleted users who have a PIN configured
        active_users = db.query(User).filter(
            User.is_active == True,
            User.is_deleted == False,
            User.pin_hash.isnot(None)
        ).all()
        matching_users = [u for u in active_users if u.pin_hash and verify_password(payload.pin, u.pin_hash)]
        if not matching_users:
            record_login_failed(db, None, payload.username or "PIN_AUTH", request, "Invalid PIN", login_method="pin")
            raise HTTPException(status_code=401, detail="Invalid PIN or PIN not set for this account.")
        if len(matching_users) > 1:
            raise HTTPException(status_code=400, detail="Multiple accounts share this PIN. Please select your staff profile first.")
        user = matching_users[0]
        if is_user_locked(user):
            remaining = remaining_lockout_seconds(user)
            raise HTTPException(status_code=423, detail=f"Account locked. Try again in {remaining} seconds")

    expiry_minutes = int(security.get("session_timeout_minutes", 30) or 30)
    if payload.remember_me:
        expiry_minutes = 60 * 24 * 14
    expires_at = utcnow() + timedelta(minutes=expiry_minutes)
    force_single = not bool(security.get("allow_concurrent_logins", False))
    token_jti = uuid.uuid4().hex
    session_code = f"sess_{uuid.uuid4().hex[:16]}"
    create_auth_session(
        db=db,
        user=user,
        token_jti=token_jti,
        expires_at=expires_at,
        request=request,
        login_method="pin",
        force_single_session=force_single,
        session_code=session_code,
    )
    token = create_access_token(
        {
            "sub": user.username,
            "uid": user.id,
            "role": canonical_role_name(user.role),
            "jti": token_jti,
            "sid": session_code,
        },
        expires_delta=timedelta(minutes=expiry_minutes),
    )
    record_login_success(db, user, request, login_method="pin")

    # Sync admin/manager/owner PIN hash to Supabase Cloud so website Admin Panel
    # can authenticate using the same staff PIN (bcrypt hash comparison done server-side).
    if user.role in ("admin", "owner", "manager") and user.pin_hash:
        import threading
        from app.services.supabase_pos_sync import sync_staff_pin_to_cloud
        threading.Thread(
            target=sync_staff_pin_to_cloud,
            args=(user.username, user.role, user.pin_hash),
            daemon=True
        ).start()

    return {"access_token": token, "token_type": "bearer", "expires_at": expires_at, "session_id": session_code}


@router.post("/logout")
def logout(
    payload: LogoutIn,
    request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    session = getattr(request.state, "auth_session", None)
    terminated = 0
    if payload.logout_all:
        keep = session.session_code if session else None
        terminated = revoke_all_user_sessions(
            db,
            user_id=user.id,
            except_session_code=keep,
            revoked_by_user_id=user.id,
            reason="Logout all",
        )
    else:
        target = payload.session_id or (session.session_code if session else None)
        if target and revoke_session(db, target, revoked_by_user_id=user.id, reason="Logout"):
            terminated = 1
            
    # Mark AuthSession as is_active=False
    auth_header = request.headers.get('Authorization')
    if auth_header and auth_header.startswith('Bearer '):
        token = auth_header.split(' ')[1]
        token_hash = hashlib.sha256(token.encode()).hexdigest()[:64]
        auth_sess = db.query(AuthSession).filter(AuthSession.session_token_hash == token_hash).first()
        if auth_sess:
            auth_sess.is_active = False
            db.commit()
    record_security_audit(
        db,
        action="logout",
        user_id=user.id,
        target_type="session",
        target_ref=payload.session_id or (session.session_code if session else None),
        detail="User logout",
        ip_address=get_request_ip(request),
        device_info=get_request_device_info(request),
        result="success",
        metadata={"logout_all": bool(payload.logout_all), "terminated": terminated},
    )
    return {"ok": True, "terminated": terminated}


@router.get("/me")
def me(user: User = Depends(get_current_user)):
    res = UserOut.model_validate(user).model_dump()
    res["pin_set"] = bool(user.pin_hash)
    return res


@router.get("/me/permissions")
def me_permissions(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    codes = sorted(list(get_effective_permission_codes(db, user)))
    return {"permissions": codes}


@router.get("/sessions")
def list_sessions(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if not has_permission(db, user, "access.view_sessions"):
        raise HTTPException(status_code=403, detail="Access denied")
    rows = get_active_sessions(db)
    return [build_session_payload(row) for row in rows]


@router.post("/sessions/terminate")
def terminate_session(
    payload: SessionTerminateIn,
    request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if not has_permission(db, user, "access.force_logout"):
        raise HTTPException(status_code=403, detail="Access denied")
    ok = revoke_session(db, payload.session_id, revoked_by_user_id=user.id, reason="Force logout")
    if not ok:
        raise HTTPException(status_code=404, detail="Session not found")
    record_security_audit(
        db,
        action="force_logout",
        user_id=user.id,
        target_type="session",
        target_ref=payload.session_id,
        detail="Session force terminated",
        ip_address=get_request_ip(request),
        device_info=get_request_device_info(request),
        result="success",
    )
    return {"ok": True}


@router.post("/sessions/terminate-all")
def terminate_all_sessions(
    request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if not has_permission(db, user, "settings.manage_settings"):
        raise HTTPException(status_code=403, detail="Access denied")
    current = getattr(request.state, "auth_session", None)
    terminated = revoke_all_user_sessions(
        db,
        user_id=user.id,
        except_session_code=current.session_code if current else None,
        revoked_by_user_id=user.id,
        reason="Force logout all",
    )
    record_security_audit(
        db,
        action="force_logout_all",
        user_id=user.id,
        target_type="session",
        target_ref=current.session_code if current else None,
        detail="All sessions terminated",
        ip_address=get_request_ip(request),
        device_info=get_request_device_info(request),
        result="success",
        metadata={"terminated": terminated},
    )
    return {"ok": True, "terminated": terminated}


@router.get("/active-staff")
def list_active_staff(require_pin: bool = True, db: Session = Depends(get_db)):
    query = db.query(User).filter(User.is_active == True, User.is_deleted == False)
    if require_pin:
        query = query.filter(User.pin_hash.isnot(None), User.pin_hash != "")
    users = query.all()
    return [
        {
            "id": u.id,
            "username": u.username,
            "full_name": u.full_name,
            "role": u.role,
            "profile_photo": u.profile_photo,
            "has_pin": bool(u.pin_hash),
        }
        for u in users
    ]


class SetPinIn(BaseModel):
    pin: str


@router.post("/set-pin")
def set_user_pin(payload: SetPinIn, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    pin_value = str(payload.pin or "").strip()
    security = get_security_settings(db)
    pin_len = int(security.get("pin_length", 4) or 4)
    if not validate_pin(pin_value, pin_len):
        raise HTTPException(status_code=400, detail=f"PIN must be numeric and {pin_len} digits")
    if pin_len == 4 and (
        len(set(pin_value)) == 1
        or pin_value in {"0123", "1234", "2345", "3456", "4567", "5678", "6789", "9876", "8765", "7654", "6543", "5432", "4321", "3210"}
    ):
        raise HTTPException(status_code=400, detail="Choose a PIN that is not repeated or sequential")
    current_user.pin_hash = hash_password(pin_value)
    db.commit()
    return {"ok": True, "message": "PIN updated successfully"}


@router.get("/staff")
def list_staff(db: Session = Depends(get_db), _=Depends(get_current_user)):
    return db.query(User).filter(User.is_active == True, User.is_deleted == False).all()


@router.post("/users/{user_id}/reset-password")
def reset_password(
    user_id: int,
    payload: dict,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if not has_permission(db, current_user, "settings.manage_settings"):
        raise HTTPException(status_code=403, detail="Access denied")
    target = scope_query(db.query(User).filter(User.id == user_id), User, request).first()
    if not target:
        raise HTTPException(status_code=404, detail="User not found")
    new_password = str(payload.get("new_password") or "").strip()
    if not new_password:
        raise HTTPException(status_code=400, detail="new_password is required")
    _reset_password(db, target, new_password)
    record_security_audit(
        db,
        action="password_reset",
        user_id=current_user.id,
        target_type="user",
        target_id=target.id,
        target_ref=target.username,
        detail="Password reset by admin",
        ip_address=get_request_ip(request),
        device_info=get_request_device_info(request),
        result="success",
    )
    return {"ok": True}


@router.delete("/sessions/{session_id}")
def delete_session(session_id: int, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    if user.role not in ["admin", "owner", "manager"]:
        raise HTTPException(status_code=403, detail="Access denied")
    session = db.query(AuthSession).filter(AuthSession.id == session_id).first()
    if session:
        session.is_active = False
        db.commit()
    return {"ok": True}


@router.get("/login-attempts")
def get_login_attempts(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    if user.role not in ["admin", "owner", "manager"]:
        raise HTTPException(status_code=403, detail="Access denied")
    attempts = db.query(LoginAttempt).order_by(LoginAttempt.attempted_at.desc()).limit(50).all()
    return [{
        "id": a.id,
        "username": a.username,
        "ip_address": a.ip_address,
        "device_info": a.device_info,
        "attempted_at": a.attempted_at,
        "success": a.success,
        "failure_reason": a.failure_reason
    } for a in attempts]
