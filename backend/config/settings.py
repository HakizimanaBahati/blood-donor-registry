"""Settings for the Blood Donor Registry REST API.

All secrets come from environment variables (loaded from backend/.env in development).
There are no production credentials or keys in this repository.
"""
import os
from pathlib import Path
from urllib.parse import parse_qs, urlparse

import dj_database_url
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent

# An explicit production DEBUG value means all configuration must come from the
# deployment environment. Never let a local .env file fill gaps in production.
_EXPLICIT_PRODUCTION = os.getenv("DJANGO_DEBUG", "").strip().lower() in {"false", "0", "no", "off"}
if not _EXPLICIT_PRODUCTION:
    load_dotenv(BASE_DIR / ".env")


def env_bool(name: str, default: bool = False) -> bool:
    return os.getenv(name, str(default)).strip().lower() in {"1", "true", "yes", "on"}


def parse_email_list(name: str, *, required: bool = False) -> list[str]:
    """Normalize a comma-separated address list, rejecting malformed entries.

    Error messages never include the configured addresses, only the position of
    the bad value, so logs cannot leak administrator mailboxes.
    """
    from django.core.validators import validate_email

    normalized: list[str] = []
    for index, raw in enumerate(os.getenv(name, "").split(","), start=1):
        value = raw.strip().lower()
        if not value:
            continue
        try:
            validate_email(value)
        except Exception:
            raise RuntimeError(f"{name} contains an invalid address at position {index}") from None
        if value not in normalized:
            normalized.append(value)

    if required and not normalized:
        raise RuntimeError(f"{name} must contain at least one administrator address")
    return normalized


def _is_local_host(host: str) -> bool:
    normalized = host.strip().lower().replace("https://", "").replace("http://", "")
    normalized = normalized.split("/", 1)[0].replace("[", "").replace("]", "")
    return normalized in {"localhost", "127.0.0.1", "::1", "testserver"}


def _validate_production_configuration() -> None:
    """Fail clearly when a production deployment keeps local-friendly defaults."""
    problems: list[str] = []

    if not os.getenv("DJANGO_ALLOWED_HOSTS", "").strip():
        problems.append("DJANGO_ALLOWED_HOSTS must be set explicitly when DJANGO_DEBUG is false")
    if not ALLOWED_HOSTS or "*" in ALLOWED_HOSTS or any(_is_local_host(host) for host in ALLOWED_HOSTS):
        problems.append("DJANGO_ALLOWED_HOSTS must contain explicit non-local hosts, not a wildcard")

    if not os.getenv("CORS_ALLOWED_ORIGINS", "").strip():
        problems.append("CORS_ALLOWED_ORIGINS must be set explicitly when DJANGO_DEBUG is false")
    if not CORS_ALLOWED_ORIGINS or "*" in CORS_ALLOWED_ORIGINS:
        problems.append("CORS_ALLOWED_ORIGINS must not be empty or use a wildcard")
    for origin in CORS_ALLOWED_ORIGINS:
        if not origin.startswith("https://") or _is_local_host(origin):
            problems.append(f"CORS origin is not an HTTPS production origin: {origin}")

    if os.getenv("TEST_DATABASE_URL", "").strip():
        problems.append("TEST_DATABASE_URL must not be set when DJANGO_DEBUG is false")
    if SUPABASE_ADMIN_LOCAL_EMULATION:
        problems.append("SUPABASE_ADMIN_LOCAL_EMULATION must not be enabled when DJANGO_DEBUG is false")
    database_url = DATABASE_URL or ""
    database_host = urlparse(database_url).hostname or ""
    database_sslmode = parse_qs(urlparse(database_url).query).get("sslmode", [""])[0].lower()
    if not database_url or _is_local_host(database_host):
        problems.append("DATABASE_URL must use a hosted database, not a local host")
    if database_sslmode not in {"require", "verify-ca", "verify-full"}:
        problems.append("DATABASE_URL must include sslmode=require, verify-ca or verify-full")

    if not SUPABASE_URL:
        problems.append("SUPABASE_URL must be set when DJANGO_DEBUG is false")
    else:
        parsed_supabase = urlparse(SUPABASE_URL)
        if parsed_supabase.scheme != "https" or _is_local_host(parsed_supabase.hostname or ""):
            problems.append("SUPABASE_URL must be an HTTPS production URL")
        if parsed_supabase.hostname == "example.supabase.co":
            problems.append("SUPABASE_URL still uses the example placeholder")

    if not SUPABASE_SERVICE_ROLE_KEY:
        problems.append("SUPABASE_SERVICE_ROLE_KEY must be set when DJANGO_DEBUG is false")

    if not os.getenv("FRONTEND_BASE_URL", "").strip():
        problems.append("FRONTEND_BASE_URL must be set when DJANGO_DEBUG is false")
    else:
        parsed_frontend = urlparse(FRONTEND_BASE_URL)
        frontend_origin = f"{parsed_frontend.scheme}://{parsed_frontend.netloc}"
        if (
            parsed_frontend.scheme != "https"
            or _is_local_host(parsed_frontend.hostname or "")
            or parsed_frontend.path.rstrip("/")
            or parsed_frontend.query
            or parsed_frontend.fragment
        ):
            problems.append("FRONTEND_BASE_URL must be a bare HTTPS production origin")
        allowed_origins = {
            f"{urlparse(origin.rstrip('/')).scheme}://{urlparse(origin.rstrip('/')).netloc}"
            for origin in CORS_ALLOWED_ORIGINS
        }
        if frontend_origin not in allowed_origins:
            problems.append("FRONTEND_BASE_URL must also appear in CORS_ALLOWED_ORIGINS")

    if problems:
        raise RuntimeError("Invalid production configuration: " + "; ".join(problems))


DEBUG = env_bool("DJANGO_DEBUG", False)

SECRET_KEY = os.getenv("DJANGO_SECRET_KEY", "")
if not SECRET_KEY:
    if not DEBUG:
        raise RuntimeError("DJANGO_SECRET_KEY must be set when DJANGO_DEBUG is false")
    SECRET_KEY = "local-development-only-secret-not-for-production"

ALLOWED_HOSTS = [
    host.strip()
    for host in os.getenv("DJANGO_ALLOWED_HOSTS", "localhost,127.0.0.1,testserver").split(",")
    if host.strip()
]

# ── Database ──────────────────────────────────────────────────────────────────
DATABASE_URL = os.getenv("DATABASE_URL")
if not DATABASE_URL and DEBUG:
    DATABASE_URL = os.getenv("TEST_DATABASE_URL")
if not DATABASE_URL:
    raise RuntimeError(
        "DATABASE_URL must be set when DJANGO_DEBUG is false; "
        "TEST_DATABASE_URL is only allowed in local development"
    )

DATABASES = {"default": dj_database_url.parse(DATABASE_URL, conn_max_age=0)}
DATABASES["default"].setdefault("OPTIONS", {})

# ── Applications ──────────────────────────────────────────────────────────────
INSTALLED_APPS = [
    "django.contrib.contenttypes",
    "django.contrib.auth",
    "django.contrib.sessions",
    "rest_framework",
    "corsheaders",
    "common",
    "authentication",
    "notifications",
    "hospitals",
    "donors",
    "requests_app",
    "analytics",
]

MIDDLEWARE = [
    "corsheaders.middleware.CorsMiddleware",
    "django.middleware.security.SecurityMiddleware",
    # LocaleMiddleware must run before CommonMiddleware so a language is active
    # when URLs are resolved. SessionMiddleware is deliberately not installed:
    # this API is stateless (Supabase JWT auth, no request.session usage and no
    # django_session table in the Supabase schema), and Django 6.1 negotiates
    # language from the bdr_locale cookie and Accept-Language without sessions.
    "django.middleware.locale.LocaleMiddleware",
    "django.middleware.common.CommonMiddleware",
    "authentication.middleware.SupabaseClaimsMiddleware",
]

ROOT_URLCONF = "config.urls"
WSGI_APPLICATION = "config.wsgi.application"
ASGI_APPLICATION = "config.asgi.application"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [],
        "APP_DIRS": True,
        "OPTIONS": {"context_processors": []},
    }
]

# ── REST framework ────────────────────────────────────────────────────────────
REST_FRAMEWORK = {
    "DEFAULT_AUTHENTICATION_CLASSES": [
        "authentication.authentication.SupabaseJWTAuthentication",
    ],
    "DEFAULT_THROTTLE_CLASSES": [
        "common.throttling.RegistryScopedRateThrottle",
    ],
    "DEFAULT_PERMISSION_CLASSES": [
        "authentication.permissions.IsAuthenticatedUser",
    ],
    "DEFAULT_PAGINATION_CLASS": "common.pagination.StandardPagination",
    "PAGE_SIZE": 10,
    "DEFAULT_RENDERER_CLASSES": ["rest_framework.renderers.JSONRenderer"],
    "EXCEPTION_HANDLER": "common.errors.api_exception_handler",
    "UNAUTHENTICATED_USER": None,
    "DEFAULT_THROTTLE_RATES": {
        "registration": os.getenv("REGISTRATION_RATE_LIMIT", "10/hour"),
        "admin_action": os.getenv("ADMIN_ACTION_RATE_LIMIT", "120/minute"),
        "ai_assistant": os.getenv("AI_ASSISTANT_RATE_LIMIT", "10/minute"),
    },
}

GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "").strip()
GEMINI_PAID_SERVICE = env_bool("GEMINI_PAID_SERVICE", False)
GEMINI_FREE_TIER_ENABLED = env_bool("GEMINI_FREE_TIER_ENABLED", False)
GEMINI_MODEL = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite").strip()

# ── CORS: only the configured frontend origin(s) ──────────────────────────────
CORS_ALLOWED_ORIGINS = [
    origin.strip()
    for origin in os.getenv("CORS_ALLOWED_ORIGINS", "http://localhost:3000").split(",")
    if origin.strip()
]
# Keep the allowed methods/headers explicit. Accept-Language is normally a
# CORS-safelisted request header, but the frontend sends it on every API call,
# so include it here to make the preflight contract unambiguous.
CORS_ALLOW_METHODS = ["DELETE", "GET", "OPTIONS", "PATCH", "POST", "PUT"]
CORS_ALLOW_HEADERS = [
    "accept",
    "accept-language",
    "authorization",
    "content-type",
    "user-agent",
    "x-csrftoken",
    "x-requested-with",
]
CORS_ALLOW_CREDENTIALS = False

# ── CSRF / HTTPS hardening ────────────────────────────────────────────────────
# Trusted origins are supplied explicitly by the deployment environment when
# Django CSRF protection is needed. They are deliberately not derived from CORS,
# and no Render/Vercel domains are hardcoded here.
CSRF_TRUSTED_ORIGINS = [
    origin.strip()
    for origin in os.getenv("CSRF_TRUSTED_ORIGINS", "").split(",")
    if origin.strip()
]

SESSION_COOKIE_SECURE = not DEBUG
CSRF_COOKIE_SECURE = not DEBUG

# HTTPS is terminated at Render initially. Do not redirect at the Django layer
# and do not trust X-Forwarded-Proto until Render's proxy behaviour is verified.
SECURE_SSL_REDIRECT = False
# SECURE_PROXY_SSL_HEADER is intentionally left unset.

# HSTS rolls out in later stages; includeSubDomains and preload require separate
# review because they affect every subdomain and can be difficult to reverse.
SECURE_HSTS_SECONDS = 0
SECURE_HSTS_INCLUDE_SUBDOMAINS = False
SECURE_HSTS_PRELOAD = False

SECURE_CONTENT_TYPE_NOSNIFF = True
SECURE_REFERRER_POLICY = "same-origin"
SECURE_CROSS_ORIGIN_OPENER_POLICY = "same-origin"
X_FRAME_OPTIONS = "DENY"

# ── Supabase Auth / JWT verification ──────────────────────────────────────────
SUPABASE_URL = os.getenv("SUPABASE_URL", "").rstrip("/")
SUPABASE_JWT_SECRET = os.getenv("SUPABASE_JWT_SECRET", "").strip()
SUPABASE_JWKS_URL = os.getenv("SUPABASE_JWKS_URL", "").strip()
SUPABASE_JWT_ISSUER = os.getenv("SUPABASE_JWT_ISSUER", "").strip()
SUPABASE_JWT_AUDIENCE = os.getenv("SUPABASE_JWT_AUDIENCE", "authenticated").strip()

if SUPABASE_URL:
    SUPABASE_JWKS_URL = SUPABASE_JWKS_URL or f"{SUPABASE_URL}/auth/v1/.well-known/jwks.json"
    SUPABASE_JWT_ISSUER = SUPABASE_JWT_ISSUER or f"{SUPABASE_URL}/auth/v1"

# Only a clearly-marked development fallback; production requires explicit config.
if DEBUG and not SUPABASE_JWT_SECRET and not SUPABASE_JWKS_URL:
    SUPABASE_JWT_SECRET = "local-dev-only-jwt-secret-with-at-least-32-bytes"

JWT_ALGORITHMS = ("HS256", "RS256", "ES256")

# ── Account workflow / notifications ──────────────────────────────────────────
# The server-only Admin REST key is required for public registration and admin
# account invitations. Production startup fails when it is missing.
SUPABASE_SERVICE_ROLE_KEY = os.getenv("SUPABASE_SERVICE_ROLE_KEY", "").strip()
SUPABASE_ADMIN_LOCAL_EMULATION = env_bool("SUPABASE_ADMIN_LOCAL_EMULATION", DEBUG)
ADMIN_NOTIFICATION_EMAILS = parse_email_list("ADMIN_NOTIFICATION_EMAILS", required=not DEBUG)
FRONTEND_BASE_URL = os.getenv("FRONTEND_BASE_URL", "http://localhost:3000").rstrip("/")
NOTIFICATION_MAX_ATTEMPTS = max(1, int(os.getenv("NOTIFICATION_MAX_ATTEMPTS", "5")))
NOTIFICATION_RETRY_MINUTES = max(1, int(os.getenv("NOTIFICATION_RETRY_MINUTES", "10")))
NOTIFICATION_CLAIM_LEASE_MINUTES = max(1, int(os.getenv("NOTIFICATION_CLAIM_LEASE_MINUTES", "15")))

EMAIL_BACKEND = os.getenv(
    "EMAIL_BACKEND",
    "django.core.mail.backends.console.EmailBackend" if DEBUG else "django.core.mail.backends.smtp.EmailBackend",
)
EMAIL_HOST = os.getenv("EMAIL_HOST", "")
EMAIL_PORT = int(os.getenv("EMAIL_PORT", "587"))
EMAIL_HOST_USER = os.getenv("EMAIL_HOST_USER", "")
EMAIL_HOST_PASSWORD = os.getenv("EMAIL_HOST_PASSWORD", "")
EMAIL_USE_TLS = env_bool("EMAIL_USE_TLS", True)
EMAIL_USE_SSL = env_bool("EMAIL_USE_SSL", False)
EMAIL_TIMEOUT = int(os.getenv("EMAIL_TIMEOUT", "20"))
DEFAULT_FROM_EMAIL = os.getenv("DEFAULT_FROM_EMAIL", "Blood Donor Registry <no-reply@localhost>")

if not DEBUG:
    _validate_production_configuration()

# ── Internationalization ───────────────────────────────────────────────────────
# English remains the default. Kinyarwanda catalogs are shipped with this project
# because Django does not provide a built-in `rw` locale.
LANGUAGE_CODE = "en"
LANGUAGES = [
    ("en", "English"),
    ("rw", "Kinyarwanda"),
    ("fr", "Français"),
]
LOCALE_PATHS = [BASE_DIR / "locale"]
LANGUAGE_COOKIE_NAME = "bdr_locale"
LANGUAGE_COOKIE_HTTPONLY = False  # readable by the frontend's language selector
LANGUAGE_COOKIE_SAMESITE = "Lax"
LANGUAGE_COOKIE_SECURE = not DEBUG
TIME_ZONE = "UTC"
USE_I18N = True
USE_TZ = True
DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"
SESSION_ENGINE = "django.contrib.sessions.backends.cached_db"

TEST_RUNNER = "config.test_runner.DomainSchemaTestRunner"

LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "handlers": {"console": {"class": "logging.StreamHandler"}},
    "root": {"handlers": ["console"], "level": "INFO"},
    "loggers": {
        "django.request": {"handlers": ["console"], "level": "ERROR", "propagate": False},
        # Per-request auth diagnostics are useful locally but too noisy in production.
        "authentication": {
            "handlers": ["console"],
            "level": "INFO" if DEBUG else "WARNING",
            "propagate": False,
        },
    },
}
