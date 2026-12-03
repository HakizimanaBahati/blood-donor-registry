"""Focused tests for safe database-error diagnostics and client redaction.

These are unit tests. They do not open a database connection and never use real
credentials or tokens.
"""
import logging
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from django.db import ProgrammingError
from django.test import RequestFactory, SimpleTestCase

from authentication.authentication import SupabaseJWTAuthentication
from authentication.services import get_app_user
from common.errors import api_exception_handler
from common.test_helpers import HOSPITAL_ONE_ID

SENTINEL = "LEAK_SENTINEL_DO_NOT_LOG"
SUBJECT = str(HOSPITAL_ONE_ID)


class _FakeDiag:
    def __init__(self, sqlstate: str):
        self.sqlstate = sqlstate


class _FakeDatabaseCause(Exception):
    """Minimal psycopg-style cause; its text must never reach the log record."""

    def __init__(self, sqlstate: str):
        super().__init__("CAUSE_TEXT_DO_NOT_LOG")
        self.diag = _FakeDiag(sqlstate)


def _make_db_error(sqlstate: str, message: str = SENTINEL) -> ProgrammingError:
    exc = ProgrammingError(message)
    exc.__cause__ = _FakeDatabaseCause(sqlstate)
    return exc


def _patch_profile_lookup(exc: ProgrammingError) -> MagicMock:
    manager = MagicMock()
    manager.select_related.return_value.filter.return_value.first.side_effect = exc
    return patch("authentication.services.Profile.objects", manager), manager


class ProfileLookupDatabaseErrorTests(SimpleTestCase):
    def test_undefined_column_logs_allowlisted_diagnostics_and_reraises(self):
        exc = _make_db_error(
            "42703", f"column profiles.status does not exist {SENTINEL}"
        )
        manager_patch, manager = _patch_profile_lookup(exc)

        with manager_patch:
            with self.assertLogs("authentication.services", level="ERROR") as logs:
                with self.assertRaises(ProgrammingError) as caught:
                    get_app_user(SUBJECT)

        self.assertIs(caught.exception, exc)
        manager.select_related.assert_called_once_with("hospital")
        manager.select_related.return_value.filter.assert_called_once_with(pk=SUBJECT)

        record = logs.records[0]
        self.assertEqual(record.auth_db_error_class, "ProgrammingError")
        self.assertEqual(record.auth_db_sqlstate, "42703")
        self.assertEqual(record.auth_db_schema_diagnostics, "public.profiles.status")
        self.assertIsNone(record.exc_info)
        formatted = logging.Formatter().format(record)
        self.assertNotIn(SENTINEL, formatted)
        self.assertNotIn("does not exist", formatted)

    def test_invalid_sqlstate_and_raw_message_are_not_logged(self):
        exc = _make_db_error("BAD", f"unexpected database text {SENTINEL}")
        manager_patch, _ = _patch_profile_lookup(exc)

        with manager_patch:
            with self.assertLogs("authentication.services", level="ERROR") as logs:
                with self.assertRaises(ProgrammingError):
                    get_app_user(SUBJECT)

        record = logs.records[0]
        self.assertEqual(record.auth_db_sqlstate, "UNKNOWN")
        self.assertEqual(record.auth_db_schema_diagnostics, "NONE")
        formatted = logging.Formatter().format(record)
        self.assertNotIn(SENTINEL, formatted)
        self.assertNotIn("unexpected database text", formatted)

    def test_unrelated_database_message_produces_no_schema_diagnostics(self):
        exc = _make_db_error("40001", SENTINEL)
        manager_patch, _ = _patch_profile_lookup(exc)

        with manager_patch:
            with self.assertLogs("authentication.services", level="ERROR") as logs:
                with self.assertRaises(ProgrammingError):
                    get_app_user(SUBJECT)

        record = logs.records[0]
        self.assertEqual(record.auth_db_sqlstate, "40001")
        self.assertEqual(record.auth_db_schema_diagnostics, "NONE")
        self.assertNotIn(SENTINEL, logging.Formatter().format(record))

    def test_permission_error_logs_table_diagnostic_and_reraises(self):
        exc = _make_db_error(
            "42501", f"permission denied for table profiles {SENTINEL}"
        )
        manager_patch, _ = _patch_profile_lookup(exc)

        with manager_patch:
            with self.assertLogs("authentication.services", level="ERROR") as logs:
                with self.assertRaises(ProgrammingError):
                    get_app_user(SUBJECT)

        record = logs.records[0]
        self.assertEqual(record.auth_db_sqlstate, "42501")
        self.assertEqual(record.auth_db_schema_diagnostics, "public.profiles")
        self.assertNotIn(SENTINEL, logging.Formatter().format(record))


class AuthenticationDatabaseErrorTests(SimpleTestCase):
    def test_database_error_is_not_converted_into_authenticated_user(self):
        request = RequestFactory().get(
            "/api/auth/me", HTTP_AUTHORIZATION="Bearer local-test-token"
        )
        verified = SimpleNamespace(subject=SUBJECT)
        exc = _make_db_error(
            "42703", f"column profiles.status does not exist {SENTINEL}"
        )

        with (
            patch(
                "authentication.authentication.verify_access_token",
                return_value=verified,
            ),
            patch("authentication.authentication.get_app_user", side_effect=exc),
        ):
            with self.assertRaises(ProgrammingError) as caught:
                SupabaseJWTAuthentication().authenticate(request)

        self.assertIs(caught.exception, exc)


class InternalErrorRedactionTests(SimpleTestCase):
    def test_unexpected_database_error_response_has_no_internal_details(self):
        exc = _make_db_error(
            "42703", f"column profiles.status does not exist {SENTINEL}"
        )

        with patch("common.errors.logger.exception") as error_logger:
            response = api_exception_handler(exc, {})

        self.assertEqual(response.status_code, 500)
        self.assertEqual(response.data["error"]["code"], "internal_error")
        self.assertIsNone(response.data["error"]["details"])
        self.assertNotIn(SENTINEL, str(response.data))
        self.assertNotIn("profiles.status", str(response.data))
        error_logger.assert_called_once()
