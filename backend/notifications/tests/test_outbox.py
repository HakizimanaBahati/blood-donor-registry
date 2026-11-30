import threading
from io import StringIO
from unittest.mock import patch
from uuid import uuid4

from django.core.management import call_command
from django.db import DatabaseError, connections, connection, transaction
from django.test import TestCase, TransactionTestCase, override_settings
from django.utils import timezone
from datetime import timedelta

from notifications.models import NotificationOutbox
from notifications.services import enqueue


@override_settings(
    NOTIFICATION_MAX_ATTEMPTS=3,
    NOTIFICATION_RETRY_MINUTES=10,
    NOTIFICATION_CLAIM_LEASE_MINUTES=15,
)
class OutboxTests(TestCase):
    def test_enqueue_is_idempotent(self):
        enqueue(
            event_type="registration_received",
            recipient="USER@Example.com",
            subject="Subject",
            body="Body",
            dedupe_key="fixed-key",
        )
        enqueue(
            event_type="registration_received",
            recipient="user@example.com",
            subject="Subject",
            body="Body",
            dedupe_key="fixed-key",
        )
        self.assertEqual(NotificationOutbox.objects.count(), 1)
        self.assertEqual(NotificationOutbox.objects.get().recipient, "user@example.com")

    def test_authenticated_postgrest_caller_cannot_enqueue(self):
        with transaction.atomic():
            with connection.cursor() as cursor:
                # A real PostgREST request has session_user=authenticator and
                # switches current_user to authenticated. SET LOCAL SESSION
                # AUTHORIZATION reproduces that session identity locally.
                cursor.execute("SET LOCAL SESSION AUTHORIZATION authenticated")
                with self.assertRaises(DatabaseError):
                    cursor.execute(
                        "SELECT public.bdr_enqueue_notification(%s, %s, %s, %s, %s, %s)",
                        ["rpc-key", "victim@example.com", "Subject", "Body", "account_activate", None],
                    )
            transaction.set_rollback(True)
        self.assertFalse(NotificationOutbox.objects.exists())

    def test_failed_delivery_keeps_row_and_retries_without_storing_provider_text(self):
        enqueue(
            event_type="account_activate",
            recipient="user@example.com",
            subject="Activated",
            body="Your account is active.",
            dedupe_key="retry-key",
        )
        with patch(
            "notifications.management.commands.send_notification_outbox.send_mail",
            side_effect=RuntimeError("smtp password=super-secret-message-body"),
        ):
            call_command("send_notification_outbox", stdout=StringIO())
        row = NotificationOutbox.objects.get()
        self.assertEqual(row.status, "queued")
        self.assertEqual(row.attempts, 1)
        self.assertEqual(row.last_error, "RuntimeError")
        self.assertNotIn("super-secret", row.last_error)
        self.assertGreater(row.next_attempt_at, timezone.now())

        with patch(
            "notifications.management.commands.send_notification_outbox.send_mail",
            return_value=1,
        ):
            call_command("send_notification_outbox", stdout=StringIO(), force=True)
        row.refresh_from_db()
        self.assertEqual(row.status, "sent")
        self.assertIsNotNone(row.sent_at)
        self.assertIsNone(row.claim_token)

    @override_settings(NOTIFICATION_MAX_ATTEMPTS=2)
    def test_maximum_attempts_are_terminal_even_with_force(self):
        enqueue(
            event_type="account_approve",
            recipient="capped@example.com",
            subject="Approved",
            body="Your registration was approved.",
            dedupe_key="capped-key",
        )
        for _ in range(2):
            with patch(
                "notifications.management.commands.send_notification_outbox.send_mail",
                side_effect=RuntimeError("temporary"),
            ):
                call_command("send_notification_outbox", stdout=StringIO(), force=True)

        row = NotificationOutbox.objects.get()
        self.assertEqual(row.status, "failed")
        self.assertEqual(row.attempts, 2)

        with patch(
            "notifications.management.commands.send_notification_outbox.send_mail",
            return_value=1,
        ) as send_mail:
            call_command("send_notification_outbox", stdout=StringIO(), force=True)
        send_mail.assert_not_called()
        row.refresh_from_db()
        self.assertEqual(row.status, "failed")
        self.assertEqual(row.attempts, 2)

    def test_expired_processing_claim_is_recovered(self):
        enqueue(
            event_type="registration_received",
            recipient="recovered@example.com",
            subject="Welcome",
            body="Registration received.",
            dedupe_key="lease-key",
        )
        row = NotificationOutbox.objects.get()
        row.status = "processing"
        row.attempts = 1
        row.claim_token = uuid4()
        row.lease_expires_at = timezone.now() - timedelta(minutes=1)
        row.next_attempt_at = timezone.now() + timedelta(days=1)
        row.save(
            update_fields=[
                "status",
                "attempts",
                "claim_token",
                "lease_expires_at",
                "next_attempt_at",
            ]
        )

        with patch(
            "notifications.management.commands.send_notification_outbox.send_mail",
            return_value=1,
        ) as send_mail:
            call_command("send_notification_outbox", stdout=StringIO())

        send_mail.assert_called_once()
        row.refresh_from_db()
        self.assertEqual(row.status, "sent")
        self.assertIsNone(row.claim_token)
        self.assertIsNone(row.lease_expires_at)

    def test_smtp_error_code_is_recorded_without_message_text(self):
        class SafeSMTPError(Exception):
            smtp_code = 535

        enqueue(
            event_type="registration_received",
            recipient="smtp@example.com",
            subject="Welcome",
            body="Registration received.",
            dedupe_key="smtp-error-key",
        )
        with patch(
            "notifications.management.commands.send_notification_outbox.send_mail",
            side_effect=SafeSMTPError("AUTH base64 credentials=secret"),
        ):
            call_command("send_notification_outbox", stdout=StringIO())
        self.assertEqual(
            NotificationOutbox.objects.get().last_error, "SafeSMTPError:smtp_535"
        )

    def test_expired_claim_with_max_attempts_becomes_terminal(self):
        enqueue(
            event_type="registration_received",
            recipient="lease-cap@example.com",
            subject="Welcome",
            body="Registration received.",
            dedupe_key="lease-cap-key",
        )
        row = NotificationOutbox.objects.get()
        row.status = "processing"
        row.attempts = 3
        row.claim_token = uuid4()
        row.lease_expires_at = timezone.now() - timedelta(minutes=1)
        row.next_attempt_at = timezone.now()
        row.save(
            update_fields=["status", "attempts", "claim_token", "lease_expires_at", "next_attempt_at"]
        )

        with patch(
            "notifications.management.commands.send_notification_outbox.send_mail",
            return_value=1,
        ) as send_mail:
            call_command("send_notification_outbox", stdout=StringIO())
        send_mail.assert_not_called()
        row.refresh_from_db()
        self.assertEqual(row.status, "failed")


@override_settings(
    NOTIFICATION_MAX_ATTEMPTS=3,
    NOTIFICATION_RETRY_MINUTES=10,
    NOTIFICATION_CLAIM_LEASE_MINUTES=15,
)
class OutboxConcurrencyTests(TransactionTestCase):
    def test_two_workers_do_not_send_the_same_notification(self):
        enqueue(
            event_type="registration_received",
            recipient="concurrent@example.com",
            subject="Welcome",
            body="Registration received.",
            dedupe_key="concurrent-key",
        )

        calls = []
        errors = []
        entered = threading.Event()
        release = threading.Event()

        def fake_send_mail(*args, **kwargs):
            calls.append(args[3][0])
            entered.set()
            release.wait(timeout=3)
            return 1

        def run_worker():
            try:
                with patch(
                    "notifications.management.commands.send_notification_outbox.send_mail",
                    side_effect=fake_send_mail,
                ):
                    call_command("send_notification_outbox", stdout=StringIO())
            except Exception as exc:  # pragma: no cover - surfaced by assertions
                errors.append(exc)
            finally:
                connections.close_all()

        first = threading.Thread(target=run_worker, daemon=True)
        first.start()
        self.assertTrue(entered.wait(timeout=5), "first worker did not claim the row")

        second = threading.Thread(target=run_worker, daemon=True)
        second.start()
        second.join(timeout=5)
        self.assertFalse(second.is_alive(), "second worker blocked on the claimed row")

        release.set()
        first.join(timeout=5)
        self.assertFalse(first.is_alive(), "first worker did not finish")
        self.assertEqual(errors, [])
        self.assertEqual(calls, ["concurrent@example.com"])
        self.assertEqual(NotificationOutbox.objects.get().status, "sent")


class DatabaseGrantTests(TestCase):
    def test_workflow_functions_are_not_executable_by_browser_roles(self):
        checks = [
            "public.bdr_enqueue_notification(varchar,varchar,varchar,text,varchar,uuid)",
            "public.bdr_create_registration(uuid,varchar,varchar,varchar)",
            "public.bdr_create_admin_user(uuid,varchar,varchar,varchar,varchar,uuid,varchar)",
            "public.bdr_transition_account(uuid,varchar,varchar,uuid)",
            "public.bdr_record_reconciliation(uuid,varchar,varchar)",
        ]
        with connection.cursor() as cursor:
            for signature in checks:
                for role in ("bdr_api", "authenticated", "anon"):
                    cursor.execute(
                        "SELECT has_function_privilege(%s, %s::regprocedure, 'EXECUTE')",
                        [role, signature],
                    )
                    allowed = cursor.fetchone()[0]
                    if role == "bdr_api":
                        self.assertTrue(allowed, signature)
                    else:
                        self.assertFalse(allowed, f"{role} can execute {signature}")

    def test_outbox_table_grants_are_worker_only(self):
        with connection.cursor() as cursor:
            cursor.execute(
                "SELECT has_table_privilege('bdr_api', 'public.notification_outbox', 'SELECT'), "
                "has_table_privilege('bdr_api', 'public.notification_outbox', 'UPDATE'), "
                "has_table_privilege('bdr_api', 'public.notification_outbox', 'INSERT'), "
                "has_table_privilege('authenticated', 'public.notification_outbox', 'SELECT'), "
                "has_table_privilege('anon', 'public.notification_outbox', 'SELECT')"
            )
            api_select, api_update, api_insert, auth_select, anon_select = cursor.fetchone()
        self.assertTrue(api_select)
        self.assertTrue(api_update)
        self.assertFalse(api_insert)
        self.assertFalse(auth_select)
        self.assertFalse(anon_select)

    def test_bdr_api_is_least_privilege_and_can_assume_authenticated(self):
        with connection.cursor() as cursor:
            cursor.execute(
                "SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = 'bdr_api'"
            )
            self.assertEqual(cursor.fetchone(), (False, False))
            cursor.execute(
                "SELECT EXISTS ("
                "  SELECT 1 FROM pg_auth_members m "
                "  JOIN pg_roles caller ON caller.oid = m.member "
                "  JOIN pg_roles target ON target.oid = m.roleid "
                "  WHERE caller.rolname = 'bdr_api' AND target.rolname = 'authenticated'"
                ")"
            )
            self.assertTrue(cursor.fetchone()[0])
