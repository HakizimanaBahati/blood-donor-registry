from io import BytesIO
from unittest.mock import patch
from urllib.error import HTTPError

from django.conf import settings
from django.db import connection
from django.test import override_settings
from django.urls import reverse
from rest_framework import status
from rest_framework.test import APITestCase

from authentication import supabase_admin
from authentication.models import Profile
from authentication.registration import (
    REGISTRATION_DUPLICATE,
    REGISTRATION_UNAVAILABLE,
    register_user,
)
from notifications.models import NotificationOutbox

VALID_PASSWORD = "RegistrationPass123!"


def registration_payload(**overrides):
    payload = {
        "full_name": "New Applicant",
        "email": "applicant@example.com",
        "phone": "+15551234567",
        "password": VALID_PASSWORD,
        "password_confirm": VALID_PASSWORD,
    }
    payload.update(overrides)
    return payload


FAST_THROTTLES = {
    **settings.REST_FRAMEWORK,
    "DEFAULT_THROTTLE_RATES": {"registration": "10000/hour", "admin_action": "10000/minute"},
}


@override_settings(
    DEBUG=True,
    SUPABASE_ADMIN_LOCAL_EMULATION=True,
    REST_FRAMEWORK=FAST_THROTTLES,
    ADMIN_NOTIFICATION_EMAILS=["admin1@example.com", "ADMIN2@example.com"],
)
class RegistrationApiTests(APITestCase):
    def test_successful_registration_creates_pending_unprivileged_profile(self):
        response = self.client.post(
            reverse("auth-register"),
            registration_payload(role="admin", status="active"),
            format="json",
        )
        self.assertEqual(response.status_code, status.HTTP_202_ACCEPTED)
        self.assertEqual(
            response.data["message"],
            "Your registration has been submitted successfully. Your account is awaiting "
            "administrator approval. You will receive an email when your account has been "
            "reviewed and activated.",
        )

        profile = Profile.objects.get(email="applicant@example.com")
        self.assertEqual(profile.status, "pending")
        self.assertIsNone(profile.role)
        self.assertEqual(profile.full_name, "New Applicant")

        recipients = set(NotificationOutbox.objects.values_list("recipient", flat=True))
        self.assertIn("applicant@example.com", recipients)
        self.assertIn("admin1@example.com", recipients)
        self.assertIn("admin2@example.com", recipients)
        for row in NotificationOutbox.objects.all():
            self.assertNotIn(VALID_PASSWORD, row.body)
            self.assertNotIn(VALID_PASSWORD, row.subject)

    def test_duplicate_email_is_not_enumerable(self):
        first = self.client.post(reverse("auth-register"), registration_payload(), format="json")
        second = self.client.post(reverse("auth-register"), registration_payload(), format="json")
        self.assertEqual(first.status_code, status.HTTP_202_ACCEPTED)
        self.assertEqual(second.status_code, status.HTTP_202_ACCEPTED)
        self.assertEqual(Profile.objects.filter(email="applicant@example.com").count(), 1)

    def test_invalid_email_is_rejected(self):
        response = self.client.post(
            reverse("auth-register"), registration_payload(email="not-an-email"), format="json"
        )
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(response.data["error"]["code"], "validation_error")
        self.assertFalse(Profile.objects.filter(email="applicant@example.com").exists())

    def test_weak_password_is_rejected(self):
        response = self.client.post(
            reverse("auth-register"),
            registration_payload(password="short", password_confirm="short"),
            format="json",
        )
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertFalse(Profile.objects.filter(email="applicant@example.com").exists())

    def test_password_mismatch_is_rejected(self):
        response = self.client.post(
            reverse("auth-register"), registration_payload(password_confirm="OtherPass123!"), format="json"
        )
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertFalse(Profile.objects.filter(email="applicant@example.com").exists())

    def test_provider_failure_does_not_report_success(self):
        with patch(
            "authentication.supabase_admin.create_user",
            side_effect=supabase_admin.SupabaseAdminUnavailable(),
        ):
            response = self.client.post(reverse("auth-register"), registration_payload(), format="json")
        self.assertEqual(response.status_code, status.HTTP_503_SERVICE_UNAVAILABLE)
        self.assertFalse(Profile.objects.filter(email="applicant@example.com").exists())

    @override_settings(
        SUPABASE_URL="https://example.supabase.co", SUPABASE_SERVICE_ROLE_KEY="server-only-test-key"
    )
    def test_supabase_duplicate_code_is_treated_as_success_without_enumeration(self):
        error = HTTPError(
            "https://example.supabase.co/auth/v1/admin/users",
            422,
            "Unprocessable Entity",
            {},
            BytesIO(b'{"code":"email_exists","msg":"User already registered"}'),
        )
        with patch("authentication.supabase_admin.urlopen", side_effect=error):
            response = self.client.post(reverse("auth-register"), registration_payload(), format="json")
        self.assertEqual(response.status_code, status.HTTP_202_ACCEPTED)
        self.assertFalse(Profile.objects.filter(email="applicant@example.com").exists())
        self.assertFalse(NotificationOutbox.objects.exists())

    @override_settings(
        SUPABASE_URL="https://example.supabase.co", SUPABASE_SERVICE_ROLE_KEY="server-only-test-key"
    )
    def test_supabase_weak_password_is_validation_error_not_unavailable(self):
        error = HTTPError(
            "https://example.supabase.co/auth/v1/admin/users",
            422,
            "Unprocessable Entity",
            {},
            BytesIO(b'{"code":"weak_password","msg":"Password does not meet provider policy"}'),
        )
        with patch("authentication.supabase_admin.urlopen", side_effect=error):
            response = self.client.post(reverse("auth-register"), registration_payload(), format="json")
        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(response.data["error"]["code"], "validation_error")
        self.assertFalse(Profile.objects.filter(email="applicant@example.com").exists())

    def test_profile_failure_compensates_auth_user(self):
        with patch(
            "authentication.registration._create_pending_profile",
            side_effect=RuntimeError("database constraint detail"),
        ), patch(
            "authentication.compensation.supabase_admin.delete_user",
            wraps=supabase_admin.delete_user,
        ) as delete_user:
            result = register_user(
                full_name="Failed Applicant",
                email="compensate@example.com",
                phone="+15551112222",
                password=VALID_PASSWORD,
            )

        self.assertEqual(result, REGISTRATION_UNAVAILABLE)
        delete_user.assert_called_once()
        self.assertFalse(Profile.objects.filter(email="compensate@example.com").exists())
        self.assertFalse(NotificationOutbox.objects.exists())
        with connection.cursor() as cursor:
            cursor.execute("SELECT count(*) FROM auth.users WHERE lower(email) = %s", ["compensate@example.com"])
            self.assertEqual(cursor.fetchone()[0], 0)

    def test_failed_cleanup_is_recorded_for_reconciliation(self):
        with patch(
            "authentication.registration._create_pending_profile",
            side_effect=RuntimeError("database constraint detail"),
        ), patch(
            "authentication.compensation.supabase_admin.delete_user",
            side_effect=supabase_admin.SupabaseAdminUnavailable(),
        ):
            result = register_user(
                full_name="Failed Cleanup",
                email="cleanup@example.com",
                phone="+15551113333",
                password=VALID_PASSWORD,
            )

        self.assertEqual(result, REGISTRATION_UNAVAILABLE)
        with connection.cursor() as cursor:
            cursor.execute(
                "SELECT reason FROM public.auth_reconciliation WHERE lower(email) = %s",
                ["cleanup@example.com"],
            )
            rows = cursor.fetchall()
        self.assertEqual([row[0] for row in rows], ["profile_creation_failed"])

    def test_profile_race_is_compensated_and_reports_generic_duplicate(self):
        with patch(
            "authentication.registration._create_pending_profile", return_value=False
        ), patch("authentication.compensation.supabase_admin.delete_user") as delete_user:
            response = self.client.post(
                reverse("auth-register"),
                registration_payload(email="race@example.com"),
                format="json",
            )

        self.assertEqual(response.status_code, status.HTTP_202_ACCEPTED)
        delete_user.assert_called_once()
        self.assertFalse(Profile.objects.filter(email="race@example.com").exists())
        self.assertFalse(NotificationOutbox.objects.exists())

    def test_profile_failure_returns_service_unavailable_not_success(self):
        with patch(
            "authentication.registration._create_pending_profile",
            side_effect=RuntimeError("database constraint detail"),
        ), patch("authentication.compensation.supabase_admin.delete_user"):
            response = self.client.post(reverse("auth-register"), registration_payload(), format="json")

        self.assertEqual(response.status_code, status.HTTP_503_SERVICE_UNAVAILABLE)
        self.assertEqual(response.data["error"]["code"], "registration_unavailable")

    def test_auth_delete_is_idempotent_when_user_is_already_gone(self):
        error = HTTPError(
            "https://example.supabase.co/auth/v1/admin/users/id",
            404,
            "Not Found",
            {},
            BytesIO(b'{"msg":"User not found"}'),
        )
        with patch("authentication.supabase_admin.urlopen", side_effect=error):
            supabase_admin.delete_user("00000000-0000-4000-8000-000000000099")
