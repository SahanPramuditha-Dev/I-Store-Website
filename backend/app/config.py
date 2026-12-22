import logging
import os
import sys
from pydantic import BaseModel
from pathlib import Path

try:
    import certifi
    os.environ["SSL_CERT_FILE"] = certifi.where()
    os.environ["REQUESTS_CA_BUNDLE"] = certifi.where()
except ImportError:
    pass

try:
    from dotenv import load_dotenv
    root_dir = Path(__file__).resolve().parents[2]
    load_dotenv(root_dir / ".env")
    load_dotenv(root_dir / ".portal-sync.env")
except ImportError:
    pass

logger = logging.getLogger("istore.config")

_ON_VERCEL: bool = bool(os.getenv("VERCEL"))


def _env_bool(name: str, default: str = "false") -> bool:
    return os.getenv(name, default).strip().lower() in {"1", "true", "yes", "on"}

def get_user_data_dir():
    if _ON_VERCEL:
        path = Path("/tmp/iStore")
    elif sys.platform == "win32":
        root = Path(os.environ.get("LOCALAPPDATA") or os.environ.get("APPDATA", "~")).expanduser()
        path = root / "iStore"
    elif sys.platform == "darwin":
        root = Path("~/Library/Application Support").expanduser()
        path = root / "iStore"
    else:
        root = Path("~/.config").expanduser()
        path = root / "iStore"

    try:
        path.mkdir(parents=True, exist_ok=True)
    except Exception:
        pass
    return path

DATA_ROOT = Path(os.getenv("ISTORE_DATA_ROOT", str(get_user_data_dir())))
DATABASE_DIR = DATA_ROOT / "database"
DB_FILE = DATABASE_DIR / "istore.db"
BACKUP_DIR = DATA_ROOT / "backups"
LOG_DIR = DATA_ROOT / "logs"
UPLOADS_DIR = DATA_ROOT / "uploads"
DATA_DIR = DATABASE_DIR

# Ensure folders exist
try:
    DATABASE_DIR.mkdir(parents=True, exist_ok=True)
    BACKUP_DIR.mkdir(parents=True, exist_ok=True)
    LOG_DIR.mkdir(parents=True, exist_ok=True)
    UPLOADS_DIR.mkdir(parents=True, exist_ok=True)
except Exception:
    pass

class Settings(BaseModel):
    app_name: str = os.getenv("APP_NAME", "E Store API")
    env: str = os.getenv("APP_ENV", "development")
    secret_key: str = os.getenv("SECRET_KEY", "change-this-secret")

    def __init__(self, **data):
        super().__init__(**data)
        if self.env.lower() == "production" and self.secret_key in {"change-this-secret", "secret", "123456"}:
            logger.warning("SECURITY ALERT: Default or insecure SECRET_KEY is being used in production mode!")
    algorithm: str = os.getenv("ALGORITHM", "HS256")
    access_token_expire_minutes: int = int(os.getenv("ACCESS_TOKEN_EXPIRE_MINUTES", str(60 * 8)))
    sqlite_file: str = os.getenv("SQLITE_FILE", str(DB_FILE))
    database_url: str = os.getenv(
        "DATABASE_URL",
        os.getenv(
            "SQLITE_URL",
            f"sqlite:///{Path(os.getenv('SQLITE_FILE', str(DB_FILE))).resolve().as_posix()}",
        ),
    )
    gemini_api_key: str = os.getenv("GEMINI_API_KEY", "")
    gemini_model: str = os.getenv("GEMINI_MODEL", "gemini-2.0-flash")

    @property
    def sqlite_url(self) -> str:
        return self.database_url
    backup_folder: str = os.getenv("BACKUP_FOLDER", str(BACKUP_DIR))
    cors_origins: list[str] = [
        o.strip()
        for o in os.getenv(
            "CORS_ORIGINS",
            "http://localhost:5173,http://127.0.0.1:5173",
        ).split(",")
        if o.strip()
    ]
    backup_keep_auto: int = int(os.getenv("BACKUP_KEEP_AUTO", "10"))
    backup_keep_local: int = int(os.getenv("BACKUP_KEEP_LOCAL", os.getenv("BACKUP_KEEP_AUTO", "10")))
    backup_meta_history_keep: int = int(os.getenv("BACKUP_META_HISTORY_KEEP", "200"))
    backup_encrypt: bool = _env_bool("BACKUP_ENCRYPT", "true" if os.getenv("APP_ENV", "development").lower() == "production" else "false")
    backup_encryption_passphrase: str = os.getenv("BACKUP_ENCRYPTION_PASSPHRASE", "")
    whatsapp_enabled: bool = _env_bool("WHATSAPP_ENABLED", "false")
    whatsapp_service_secret: str = os.getenv("WHATSAPP_SERVICE_SECRET", "").strip()
    allow_direct_restore: bool = _env_bool("ALLOW_DIRECT_RESTORE", "false")
    firebase_backup_enabled: bool = os.getenv("FIREBASE_BACKUP_ENABLED", "false").lower() == "true"
    firebase_store_metadata: bool = os.getenv("FIREBASE_STORE_METADATA", "true").lower() == "true"
    firebase_metadata_collection: str = os.getenv("FIREBASE_METADATA_COLLECTION", "backup_metadata")
    firebase_prune_remote_keep: int = int(os.getenv("FIREBASE_PRUNE_REMOTE_KEEP", "30"))
    firebase_service_account: str = os.getenv("FIREBASE_SERVICE_ACCOUNT", "")
    firebase_bucket: str = os.getenv("FIREBASE_BUCKET", "")
    app_version: str = os.getenv("APP_VERSION") or os.getenv("ISTORE_APP_VERSION") or "1.1.131"
    db_schema_version: str = os.getenv("DB_SCHEMA_VERSION", "local")
    device_name: str = os.getenv("DEVICE_NAME", os.getenv("COMPUTERNAME", os.getenv("HOSTNAME", "local-device")))
    # On Vercel, always auto-create tables at startup because the /tmp SQLite
    # database is ephemeral and starts empty on every new container.
    auto_migrate_enabled: bool = os.getenv("AUTO_MIGRATE_ENABLED", "true" if _ON_VERCEL else "false").lower() == "true"
    # Never run a pre-migration backup on Vercel — the /tmp database is
    # ephemeral so a backup would always fail or be meaningless.
    backup_before_migrate: bool = os.getenv("BACKUP_BEFORE_MIGRATE", "false" if _ON_VERCEL else "true").lower() == "true"
    allow_runtime_schema_sync: bool = _env_bool("ALLOW_RUNTIME_SCHEMA_SYNC", "true" if _ON_VERCEL else ("false" if os.getenv("APP_ENV", "development").lower() == "production" else "true"))
    # Disable the cron-style scheduler on Vercel (stateless, no persistent process).
    backup_schedule_enabled: bool = os.getenv("BACKUP_SCHEDULE_ENABLED", "false" if _ON_VERCEL else "true").lower() == "true"
    backup_schedule_hour: int = int(os.getenv("BACKUP_SCHEDULE_HOUR", "2"))
    backup_schedule_minute: int = int(os.getenv("BACKUP_SCHEDULE_MINUTE", "0"))
    # Empty means the store's own time zone.
    backup_schedule_timezone: str = os.getenv("BACKUP_SCHEDULE_TIMEZONE", "")
    allow_test_admin_bootstrap: bool = os.getenv("ALLOW_TEST_ADMIN_BOOTSTRAP", "false").lower() == "true"
    seed_demo_data: bool = os.getenv("SEED_DEMO_DATA", "false").lower() == "true"
    test_owner_bootstrap_password: str = os.getenv("TEST_OWNER_BOOTSTRAP_PASSWORD", "")
    test_admin_bootstrap_password: str = os.getenv("TEST_ADMIN_BOOTSTRAP_PASSWORD", "")
    # Cloudflare R2 (S3-compatible) storage — all 4 vars must be set to enable R2.
    r2_access_key: str = os.getenv("R2_ACCESS_KEY", "").strip()
    r2_secret_key: str = os.getenv("R2_SECRET_KEY", "").strip()
    r2_bucket: str = os.getenv("R2_BUCKET", "").strip()
    r2_endpoint: str = os.getenv("R2_ENDPOINT", "").strip()
    r2_public_base_url: str = os.getenv("R2_PUBLIC_BASE_URL", "").strip()
    r2_backup_enabled: bool = _env_bool("R2_BACKUP_ENABLED", "false")
    r2_backup_prefix: str = os.getenv("R2_BACKUP_PREFIX", "istore-backups").strip().strip("/") or "istore-backups"
    r2_backup_keep: int = int(os.getenv("R2_BACKUP_KEEP", "30"))

    @property
    def is_production(self) -> bool:
        return self.env.lower() == "production"

    def model_post_init(self, __context):
        if not self.is_production:
            return

        # On Vercel the env-vars are set in the dashboard. A missing/weak var
        # should log a warning rather than crashing the process so the app
        # still starts up and returns useful API errors instead of a cold 500.
        _raise = not _ON_VERCEL

        if self.secret_key.strip() in {"", "change-this-secret"} or len(self.secret_key.strip()) < 32:
            msg = "Production SECRET_KEY must be set to a strong non-default value."
            raise RuntimeError(msg)

        portal_secret = os.getenv("PORTAL_AUTH_SECRET", "").strip()
        if len(portal_secret) < 32 or portal_secret == "istore_customer_session_secret_2026_key":
            raise RuntimeError("Production PORTAL_AUTH_SECRET must be a unique value of at least 32 characters.")
        invoice_secret = os.getenv("INVOICE_SECURITY_SALT", "").strip()
        if len(invoice_secret) < 32 or invoice_secret == "istore_secure_salt_2026":
            raise RuntimeError("Production INVOICE_SECURITY_SALT must be a unique value of at least 32 characters.")

        if any(origin.lower() == "null" for origin in self.cors_origins):
            # Always hard-fail for null CORS — this is a CORS bypass risk.
            raise RuntimeError("Production CORS_ORIGINS must not include null.")

        if not self.backup_encrypt:
            msg = "Production backups must be encrypted. Set BACKUP_ENCRYPT=true."
            if _raise:
                raise RuntimeError(msg)
            logger.warning(f"[config] {msg}")

        if not self.backup_encryption_passphrase.strip():
            msg = "Production BACKUP_ENCRYPTION_PASSPHRASE is required."
            if _raise:
                raise RuntimeError(msg)
            logger.warning(f"[config] {msg}")

        if self.whatsapp_enabled and len(self.whatsapp_service_secret) < 32:
            raise RuntimeError("Production WHATSAPP_SERVICE_SECRET must be a unique value of at least 32 characters when WhatsApp is enabled.")

        if self.allow_direct_restore:
            raise RuntimeError("Production ALLOW_DIRECT_RESTORE must remain disabled. Use approved restore requests.")

settings = Settings()
