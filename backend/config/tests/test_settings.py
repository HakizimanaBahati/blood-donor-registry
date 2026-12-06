"""Isolated tests for settings safety and production hardening.

The settings module is executed in a fresh namespace with a controlled
environment; no real environment values are read, logged, or asserted, and no
database connection is made.
"""
import os
import runpy
from contextlib import contextmanager
from pathlib import Path
from unittest.mock import patch

from django.http.request import validate_host
from django.test import RequestFactory, SimpleTestCase
from django.urls import resolve

from config.health import HealthView

SETTINGS_FILE = Path(__file__).resolve().parents[1] / "settings.py"

# Deliberately fake, non-secret values used only to identify which variable won.
PRIMARY_URL = (
    "postgresql://primary_user@primary.example.invalid:5432/primary_db?sslmode=require"
)
TEST_URL = "postgresql://test_user@test.example.invalid:5432/test_db"
DUMMY_SECRET = "settings-fallback-test-placeholder"

# Reserved example domains used only as configuration fixtures; these are not
# Render, Vercel, or project deployment domains.
CORS_ORIGIN = "https://frontend-cors.example.test"
SECOND_CORS_ORIGIN = "https://frontend-cors-two.example.test"
PRODUCTION_FRONTEND_ORIGIN = "https://blood-donor-registry-wheat.vercel.app"
TRUSTED_ORIGIN_ONE = "https://frontend-one.example.test"
TRUSTED_ORIGIN_TWO = "https://frontend-two.example.test"
EXPLICIT_HOST = "api.example.test"
SECOND_HOST = "www.example.test"
SUPABASE_URL = "https://project.example.supabase.co"
DUMMY_SERVICE_KEY = "settings-fallback-test-placeholder-not-a-real-key"
ADMIN_EMAILS = "admin@example.test,second-admin@example.test"

_ENV_KEYS = (
    "DATABASE_URL",
    "TEST_DATABASE_URL",
    "DJANGO_DEBUG",
    "DJANGO_SECRET_KEY",
    "DJANGO_ALLOWED_HOSTS",
    "CORS_ALLOWED_ORIGINS",
    "CSRF_TRUSTED_ORIGINS",
    "SUPABASE_URL",
    "SUPABASE_SERVICE_ROLE_KEY",
    "SUPABASE_ADMIN_LOCAL_EMULATION",
    "ADMIN_NOTIFICATION_EMAILS",
    "FRONTEND_BASE_URL",
)


@contextmanager
def _controlled_env(**values):
    """Temporarily replace only the variables these tests care about."""
    saved = {key: os.environ.get(key) for key in _ENV_KEYS}
    try:
        for key in _ENV_KEYS:
            os.environ.pop(key, None)
        os.environ.update(values)
        yield
    finally:
        for key in _ENV_KEYS:
            os.environ.pop(key, None)
        for key, value in saved.items():
            if value is not None:
                os.environ[key] = value


def _load_settings(**values):
    """Execute settings.py with a controlled env and without loading .env."""
    with _controlled_env(**values), patch("dotenv.load_dotenv"):
        return runpy.run_path(str(SETTINGS_FILE))


def _production_settings(**overrides):
    """Load settings with the minimum values required for production mode."""
    values = {
        "DATABASE_URL": PRIMARY_URL,
        "DJANGO_DEBUG": "false",
        "DJANGO_SECRET_KEY": DUMMY_SECRET,
        "DJANGO_ALLOWED_HOSTS": EXPLICIT_HOST,
        "CORS_ALLOWED_ORIGINS": CORS_ORIGIN,
        "SUPABASE_URL": SUPABASE_URL,
        "SUPABASE_SERVICE_ROLE_KEY": DUMMY_SERVICE_KEY,
        "ADMIN_NOTIFICATION_EMAILS": ADMIN_EMAILS,
        "FRONTEND_BASE_URL": CORS_ORIGIN,
    }
    values.update(overrides)
    return _load_settings(**values)


class DatabaseUrlFallbackTests(SimpleTestCase):
    def test_debug_true_with_database_url_uses_database_url(self):
        loaded = _load_settings(
            DATABASE_URL=PRIMARY_URL,
            TEST_DATABASE_URL=TEST_URL,
            DJANGO_DEBUG="true",
            DJANGO_SECRET_KEY=DUMMY_SECRET,
        )
        self.assertEqual(loaded["DATABASE_URL"], PRIMARY_URL)

    def test_debug_true_without_database_url_uses_test_database_url(self):
        loaded = _load_settings(
            TEST_DATABASE_URL=TEST_URL,
            DJANGO_DEBUG="true",
            DJANGO_SECRET_KEY=DUMMY_SECRET,
        )
        self.assertEqual(loaded["DATABASE_URL"], TEST_URL)

    def test_debug_false_without_database_url_raises(self):
        with self.assertRaisesRegex(
            RuntimeError, "DATABASE_URL must be set when DJANGO_DEBUG is false"
        ):
            _load_settings(
                TEST_DATABASE_URL=TEST_URL,
                DJANGO_DEBUG="false",
                DJANGO_SECRET_KEY=DUMMY_SECRET,
            )

    def test_debug_false_with_database_url_uses_database_url(self):
        loaded = _production_settings()
        self.assertEqual(loaded["DATABASE_URL"], PRIMARY_URL)


class SecuritySettingsTests(SimpleTestCase):
    def test_security_middleware_immediately_follows_cors(self):
        loaded = _production_settings()
        middleware = loaded["MIDDLEWARE"]

        self.assertEqual(middleware[0], "corsheaders.middleware.CorsMiddleware")
        self.assertEqual(middleware[1], "django.middleware.security.SecurityMiddleware")
        self.assertIn("django.middleware.common.CommonMiddleware", middleware)
        self.assertIn("authentication.middleware.SupabaseClaimsMiddleware", middleware)
        self.assertLess(
            middleware.index("django.middleware.security.SecurityMiddleware"),
            middleware.index("authentication.middleware.SupabaseClaimsMiddleware"),
        )

    def test_production_enables_secure_cookies_without_ssl_redirect_or_proxy_header(self):
        loaded = _production_settings()

        self.assertTrue(loaded["SESSION_COOKIE_SECURE"])
        self.assertTrue(loaded["CSRF_COOKIE_SECURE"])
        self.assertFalse(loaded["SECURE_SSL_REDIRECT"])
        self.assertNotIn("SECURE_PROXY_SSL_HEADER", loaded)

    def test_local_debug_preserves_development_defaults(self):
        loaded = _load_settings(
            TEST_DATABASE_URL=TEST_URL,
            DJANGO_DEBUG="true",
            DJANGO_SECRET_KEY=DUMMY_SECRET,
        )

        self.assertFalse(loaded["SESSION_COOKIE_SECURE"])
        self.assertFalse(loaded["CSRF_COOKIE_SECURE"])
        self.assertFalse(loaded["SECURE_SSL_REDIRECT"])
        self.assertEqual(loaded["SECURE_HSTS_SECONDS"], 0)
        self.assertEqual(loaded["ALLOWED_HOSTS"], ["localhost", "127.0.0.1", "testserver"])
        self.assertEqual(loaded["CORS_ALLOWED_ORIGINS"], ["http://localhost:3000"])
        self.assertEqual(loaded["CSRF_TRUSTED_ORIGINS"], [])

    def test_cors_credentials_remain_disabled(self):
        loaded = _production_settings(CORS_ALLOWED_ORIGINS=CORS_ORIGIN)

        self.assertFalse(loaded["CORS_ALLOW_CREDENTIALS"])
        self.assertEqual(loaded["CORS_ALLOWED_ORIGINS"], [CORS_ORIGIN])
        self.assertNotIn("*", loaded["CORS_ALLOWED_ORIGINS"])

    def test_scoped_rate_limits_are_enabled(self):
        loaded = _production_settings()
        rest_framework = loaded["REST_FRAMEWORK"]

        self.assertIn(
            "common.throttling.RegistryScopedRateThrottle",
            rest_framework["DEFAULT_THROTTLE_CLASSES"],
        )
        self.assertEqual(rest_framework["DEFAULT_THROTTLE_RATES"]["registration"], "10/hour")
        self.assertEqual(rest_framework["DEFAULT_THROTTLE_RATES"]["ai_assistant"], "10/minute")

    def test_comma_separated_https_cors_origins_are_parsed_and_stripped(self):
        loaded = _production_settings(
            CORS_ALLOWED_ORIGINS=f" {PRODUCTION_FRONTEND_ORIGIN} , {SECOND_CORS_ORIGIN} ",
            FRONTEND_BASE_URL=PRODUCTION_FRONTEND_ORIGIN,
        )

        self.assertEqual(
            loaded["CORS_ALLOWED_ORIGINS"],
            [PRODUCTION_FRONTEND_ORIGIN, SECOND_CORS_ORIGIN],
        )
        self.assertTrue(all(origin.startswith("https://") for origin in loaded["CORS_ALLOWED_ORIGINS"]))

    def test_cors_preflight_contract_covers_frontend_requests(self):
        loaded = _production_settings()

        self.assertEqual(
            set(loaded["CORS_ALLOW_METHODS"]),
            {"DELETE", "GET", "OPTIONS", "PATCH", "POST", "PUT"},
        )
        allowed_headers = {header.lower() for header in loaded["CORS_ALLOW_HEADERS"]}
        for header in ("accept", "accept-language", "authorization", "content-type"):
            self.assertIn(header, allowed_headers)
        self.assertNotIn("*", loaded["CORS_ALLOW_HEADERS"])
        self.assertNotIn("*", loaded["CORS_ALLOW_METHODS"])

    def test_csrf_trusted_origins_come_only_from_explicit_environment(self):
        loaded = _production_settings(
            CORS_ALLOWED_ORIGINS=CORS_ORIGIN,
            CSRF_TRUSTED_ORIGINS=f" {TRUSTED_ORIGIN_ONE} , {TRUSTED_ORIGIN_TWO} ",
        )

        self.assertEqual(
            loaded["CSRF_TRUSTED_ORIGINS"],
            [TRUSTED_ORIGIN_ONE, TRUSTED_ORIGIN_TWO],
        )
        self.assertNotIn(CORS_ORIGIN, loaded["CSRF_TRUSTED_ORIGINS"])

    def test_csrf_trusted_origins_empty_when_not_supplied(self):
        loaded = _production_settings(CORS_ALLOWED_ORIGINS=CORS_ORIGIN)

        self.assertEqual(loaded["CSRF_TRUSTED_ORIGINS"], [])

    def test_hsts_is_initially_disabled(self):
        loaded = _production_settings()

        self.assertEqual(loaded["SECURE_HSTS_SECONDS"], 0)
        self.assertFalse(loaded["SECURE_HSTS_INCLUDE_SUBDOMAINS"])
        self.assertFalse(loaded["SECURE_HSTS_PRELOAD"])

    def test_security_header_defaults_are_explicit(self):
        loaded = _production_settings()

        self.assertTrue(loaded["SECURE_CONTENT_TYPE_NOSNIFF"])
        self.assertEqual(loaded["SECURE_REFERRER_POLICY"], "same-origin")
        self.assertEqual(loaded["SECURE_CROSS_ORIGIN_OPENER_POLICY"], "same-origin")
        self.assertEqual(loaded["X_FRAME_OPTIONS"], "DENY")

    def test_explicit_allowed_hosts_are_parsed_without_wildcard(self):
        loaded = _production_settings(
            DJANGO_ALLOWED_HOSTS=f" {EXPLICIT_HOST} , {SECOND_HOST} "
        )
        hosts = loaded["ALLOWED_HOSTS"]

        self.assertEqual(hosts, [EXPLICIT_HOST, SECOND_HOST])
        self.assertTrue(validate_host(EXPLICIT_HOST, hosts))
        self.assertFalse(validate_host("unknown.example.invalid", hosts))
        self.assertNotIn("*", hosts)

    def test_supabase_auth_configuration_is_unchanged(self):
        loaded = _production_settings()
        rest_framework = loaded["REST_FRAMEWORK"]

        self.assertEqual(
            rest_framework["DEFAULT_AUTHENTICATION_CLASSES"],
            ["authentication.authentication.SupabaseJWTAuthentication"],
        )
        self.assertEqual(
            rest_framework["DEFAULT_PERMISSION_CLASSES"],
            ["authentication.permissions.IsAuthenticatedUser"],
        )
        self.assertIsNone(rest_framework["UNAUTHENTICATED_USER"])
        self.assertEqual(loaded["JWT_ALGORITHMS"], ("HS256", "RS256", "ES256"))


class ProductionConfigurationValidationTests(SimpleTestCase):
    """Production mode must reject local-friendly configuration defaults."""

    def test_explicit_production_configuration_is_accepted(self):
        loaded = _production_settings()
        self.assertEqual(loaded["ALLOWED_HOSTS"], [EXPLICIT_HOST])
        self.assertEqual(loaded["CORS_ALLOWED_ORIGINS"], [CORS_ORIGIN])
        self.assertEqual(loaded["SUPABASE_URL"], SUPABASE_URL)

    def test_missing_allowed_hosts_is_rejected(self):
        with self.assertRaisesRegex(RuntimeError, "DJANGO_ALLOWED_HOSTS"):
            _production_settings(DJANGO_ALLOWED_HOSTS="")

    def test_local_allowed_hosts_are_rejected(self):
        with self.assertRaisesRegex(RuntimeError, "DJANGO_ALLOWED_HOSTS"):
            _production_settings(DJANGO_ALLOWED_HOSTS="localhost,127.0.0.1")

    def test_missing_cors_origins_is_rejected(self):
        with self.assertRaisesRegex(RuntimeError, "CORS_ALLOWED_ORIGINS"):
            _production_settings(CORS_ALLOWED_ORIGINS="")

    def test_insecure_cors_origin_is_rejected(self):
        with self.assertRaisesRegex(RuntimeError, "CORS origin"):
            _production_settings(CORS_ALLOWED_ORIGINS="http://localhost:3000")

    def test_wildcard_cors_is_rejected(self):
        with self.assertRaisesRegex(RuntimeError, "CORS_ALLOWED_ORIGINS"):
            _production_settings(CORS_ALLOWED_ORIGINS="*")

    def test_database_url_without_tls_is_rejected(self):
        with self.assertRaisesRegex(RuntimeError, "sslmode"):
            _production_settings(
                DATABASE_URL="postgresql://user@db.example.invalid:5432/postgres"
            )

    def test_test_database_url_is_rejected_in_production(self):
        with self.assertRaisesRegex(RuntimeError, "TEST_DATABASE_URL"):
            _production_settings(TEST_DATABASE_URL=TEST_URL)

    def test_missing_supabase_url_is_rejected(self):
        with self.assertRaisesRegex(RuntimeError, "SUPABASE_URL"):
            _production_settings(SUPABASE_URL="")

    def test_placeholder_supabase_url_is_rejected(self):
        with self.assertRaisesRegex(RuntimeError, "SUPABASE_URL"):
            _production_settings(SUPABASE_URL="https://example.supabase.co")

    def test_missing_service_role_key_is_rejected(self):
        with self.assertRaisesRegex(RuntimeError, "SUPABASE_SERVICE_ROLE_KEY"):
            _production_settings(SUPABASE_SERVICE_ROLE_KEY="")

    def test_missing_frontend_base_url_is_rejected(self):
        with self.assertRaisesRegex(RuntimeError, "FRONTEND_BASE_URL"):
            _production_settings(FRONTEND_BASE_URL="")

    def test_http_frontend_base_url_is_rejected(self):
        with self.assertRaisesRegex(RuntimeError, "FRONTEND_BASE_URL"):
            _production_settings(FRONTEND_BASE_URL="http://frontend.example.test")

    def test_local_frontend_base_url_is_rejected(self):
        with self.assertRaisesRegex(RuntimeError, "FRONTEND_BASE_URL"):
            _production_settings(FRONTEND_BASE_URL="https://localhost:3000")

    def test_frontend_base_url_must_be_an_allowed_origin(self):
        with self.assertRaisesRegex(RuntimeError, "CORS_ALLOWED_ORIGINS"):
            _production_settings(FRONTEND_BASE_URL=SECOND_CORS_ORIGIN)

    def test_admin_email_list_is_normalized(self):
        loaded = _production_settings(ADMIN_NOTIFICATION_EMAILS=" Admin@Example.TEST , admin@example.test ")
        self.assertEqual(loaded["ADMIN_NOTIFICATION_EMAILS"], ["admin@example.test"])

    def test_empty_admin_email_list_is_rejected(self):
        with self.assertRaisesRegex(RuntimeError, "ADMIN_NOTIFICATION_EMAILS"):
            _production_settings(ADMIN_NOTIFICATION_EMAILS="")

    def test_malformed_admin_email_is_rejected_without_echoing_it(self):
        with self.assertRaisesRegex(RuntimeError, "position 2"):
            _production_settings(ADMIN_NOTIFICATION_EMAILS="admin@example.test,not-an-email")


class MiddlewareOrderTests(SimpleTestCase):
    """Django locale middleware ordering, without adding session authentication."""

    LOCALE = "django.middleware.locale.LocaleMiddleware"
    COMMON = "django.middleware.common.CommonMiddleware"
    SECURITY = "django.middleware.security.SecurityMiddleware"
    CORS = "corsheaders.middleware.CorsMiddleware"
    CLAIMS = "authentication.middleware.SupabaseClaimsMiddleware"
    SESSION = "django.contrib.sessions.middleware.SessionMiddleware"

    def test_locale_middleware_runs_before_common_middleware(self):
        middleware = _production_settings()["MIDDLEWARE"]
        self.assertIn(self.LOCALE, middleware)
        self.assertIn(self.COMMON, middleware)
        self.assertLess(middleware.index(self.LOCALE), middleware.index(self.COMMON))

    def test_cors_and_security_stay_ahead_of_locale_negotiation(self):
        middleware = _production_settings()["MIDDLEWARE"]
        self.assertLess(middleware.index(self.CORS), middleware.index(self.SECURITY))
        self.assertLess(middleware.index(self.SECURITY), middleware.index(self.LOCALE))
        self.assertEqual(middleware[-1], self.CLAIMS)

    def test_no_session_middleware_is_introduced(self):
        # The API is stateless: Supabase JWT auth only, no request.session usage
        # and no django_session table in the Supabase schema. Django 6.1 does not
        # read session data during locale negotiation, so session middleware is
        # neither required nor safe to add here.
        middleware = _production_settings()["MIDDLEWARE"]
        self.assertNotIn(self.SESSION, middleware)


class HealthEndpointTests(SimpleTestCase):
    def test_health_view_is_unauthenticated(self):
        self.assertEqual(HealthView.authentication_classes, [])
        self.assertEqual(HealthView.permission_classes, [])

    def test_health_view_returns_ok_without_database_access(self):
        request = RequestFactory().get("/health")
        response = HealthView.as_view()(request)
        response.render()

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data, {"status": "ok"})

    def test_health_route_resolves_to_health_view(self):
        match = resolve("/health")

        self.assertEqual(match.func.view_class, HealthView)
