"""Focused regression tests for GET /api/auth/me/ error mapping.

These tests call the DRF view in-process and never open a database connection:
token-only failures stop before profile lookup, and profile lookup is patched in
the database-error cases. They do not use hosted services or real credentials.
"""
from unittest.mock import MagicMock, patch

from django.db import ProgrammingError
from django.test import SimpleTestCase, override_settings
from rest_framework.test import APIRequestFactory

from authentication.services import AppUser, get_app_user
from authentication.views import MeView
from common.exceptions import AccountStatusError
from common.test_helpers import HOSPITAL_ONE_ID, make_token

SENTINEL = "LEAK_SENTINEL_DO_NOT_RETURN"

# Local-only values so these tests never depend on hosted or .env configuration.
TEST_JWT_SECRET = "test-only-jwt-secret-with-at-least-32-bytes"
TEST_JWT_ISSUER = "https://test.invalid/auth/v1"
TEST_JWT_AUDIENCE = "authenticated"


@override_settings(
    SUPABASE_JWT_SECRET=TEST_JWT_SECRET,
    SUPABASE_JWT_ISSUER=TEST_JWT_ISSUER,
    SUPABASE_JWT_AUDIENCE=TEST_JWT_AUDIENCE,
    SUPABASE_JWKS_URL="",
)
class AuthMeErrorMappingTests(SimpleTestCase):
    def setUp(self):
        self.factory = APIRequestFactory()

    def _get(self, token=None):
        headers = {}
        if token is not None:
            headers["HTTP_AUTHORIZATION"] = f"Bearer {token}"
        request = self.factory.get("/api/auth/me/", **headers)
        response = MeView.as_view()(request)
        response.render()
        return response

    def test_missing_token_returns_401(self):
        response = self._get()

        self.assertEqual(response.status_code, 401)
        self.assertEqual(response.data["error"]["code"], "authentication_failed")

    def test_expired_token_returns_401_not_500(self):
        response = self._get(make_token(HOSPITAL_ONE_ID, expires_in=-60))

        self.assertEqual(response.status_code, 401)
        self.assertEqual(response.data["error"]["code"], "authentication_failed")

    def test_invalid_signature_returns_401_not_500(self):
        response = self._get(make_token(HOSPITAL_ONE_ID, secret="wrong-secret-with-at-least-32-bytes-long"))

        self.assertEqual(response.status_code, 401)
        self.assertEqual(response.data["error"]["code"], "authentication_failed")

    def test_wrong_audience_returns_401_not_500(self):
        response = self._get(make_token(HOSPITAL_ONE_ID, audience="wrong-app"))

        self.assertEqual(response.status_code, 401)
        self.assertEqual(response.data["error"]["code"], "authentication_failed")

    def test_wrong_issuer_returns_401_not_500(self):
        response = self._get(
            make_token(HOSPITAL_ONE_ID, issuer="https://wrong.invalid/auth/v1")
        )

        self.assertEqual(response.status_code, 401)
        self.assertEqual(response.data["error"]["code"], "authentication_failed")

    def test_valid_token_returns_profile_200(self):
        user = AppUser(
            id=HOSPITAL_ONE_ID,
            full_name="Test Admin",
            role="admin",
            hospital_id=None,
            status="active",
        )

        with patch("authentication.authentication.get_app_user", return_value=user):
            response = self._get(make_token(HOSPITAL_ONE_ID))

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["id"], str(HOSPITAL_ONE_ID))
        self.assertEqual(response.data["full_name"], "Test Admin")
        self.assertEqual(response.data["role"], "admin")
        self.assertEqual(response.data["status"], "active")
        self.assertIsNone(response.data["hospital_id"])

    def test_unknown_profile_returns_403_not_500(self):
        with patch("authentication.authentication.get_app_user", return_value=None):
            response = self._get(make_token(HOSPITAL_ONE_ID))

        self.assertEqual(response.status_code, 403)
        self.assertEqual(response.data["error"]["code"], "permission_denied")

    def test_account_status_error_returns_403_with_specific_code(self):
        with patch(
            "authentication.authentication.get_app_user",
            side_effect=AccountStatusError("account_pending_approval"),
        ):
            response = self._get(make_token(HOSPITAL_ONE_ID))

        self.assertEqual(response.status_code, 403)
        self.assertEqual(response.data["error"]["code"], "account_pending_approval")

    def test_database_error_returns_safe_500_with_request_id_and_traceback(self):
        exc = ProgrammingError(f"column profiles.status does not exist {SENTINEL}")
        request = self.factory.get(
            "/api/auth/me/",
            HTTP_AUTHORIZATION=f"Bearer {make_token(HOSPITAL_ONE_ID)}",
        )
        request.auth_debug_request_id = "req-test-123"

        with (
            patch("authentication.authentication.get_app_user", side_effect=exc),
            self.assertLogs("common.errors", level="ERROR") as captured,
        ):
            response = MeView.as_view()(request)
            response.render()

        self.assertEqual(response.status_code, 500)
        self.assertEqual(response.data["error"]["code"], "internal_error")
        self.assertIsNone(response.data["error"]["details"])
        self.assertNotIn(SENTINEL, str(response.data))
        self.assertNotIn("profiles.status", str(response.data))

        record = captured.records[0]
        self.assertIn("Unhandled API error", record.getMessage())
        self.assertEqual(getattr(record, "auth_request_id", None), "req-test-123")
        self.assertEqual(getattr(record, "auth_error_class", None), "ProgrammingError")
        self.assertIsNotNone(record.exc_info)


class ProfileLookupRequestIdTests(SimpleTestCase):
    def test_database_error_log_carries_request_id(self):
        exc = ProgrammingError(f"column profiles.status does not exist {SENTINEL}")
        manager = MagicMock()
        manager.select_related.return_value.filter.return_value.first.side_effect = exc

        with (
            patch("authentication.services.Profile.objects", manager),
            self.assertLogs("authentication.services", level="ERROR") as captured,
        ):
            with self.assertRaises(ProgrammingError):
                get_app_user(str(HOSPITAL_ONE_ID), request_id="req-db-456")

        record = captured.records[0]
        self.assertEqual(getattr(record, "auth_request_id", None), "req-db-456")
        self.assertNotIn(SENTINEL, record.getMessage())
