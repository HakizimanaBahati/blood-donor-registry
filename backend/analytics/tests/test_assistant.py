import json
from io import BytesIO
from unittest.mock import patch
from urllib.error import HTTPError

from django.test import SimpleTestCase, override_settings
from django.urls import reverse
from rest_framework import status
from rest_framework.test import APITestCase

from analytics.ai_assistant import _safe_breakdown, _safe_count
from common.test_helpers import ADMIN_ID, auth_headers, create_donor, unique_phone


GEMINI_RESPONSE = {
    "candidates": [
        {
            "content": {
                "parts": [{"text": "The aggregate data shows a balanced distribution."}],
            }
        }
    ]
}


class AggregateSuppressionTests(SimpleTestCase):
    def test_counts_below_five_are_withheld(self):
        self.assertEqual(_safe_count(4), "withheld")
        self.assertEqual(_safe_count(5), 5)

    def test_any_small_subgroup_suppresses_the_entire_breakdown(self):
        self.assertEqual(
            _safe_breakdown({"A+": 9, "A-": 2, "B+": 8}),
            {"withheld": True, "minimum_group_size": 5},
        )
        self.assertEqual(
            _safe_breakdown({"A+": 5, "A-": 0, "B+": 8}),
            {"withheld": False, "counts": {"A+": 5, "A-": 0, "B+": 8}},
        )


@override_settings(
    GEMINI_API_KEY="test-gemini-key",
    GEMINI_PAID_SERVICE=True,
    GEMINI_FREE_TIER_ENABLED=False,
    GEMINI_MODEL="gemini-test",
)
class AnalyticsAssistantAPITests(APITestCase):
    def test_assistant_requires_authentication(self):
        response = self.client.get(reverse("analytics-assistant"))
        self.assertEqual(response.status_code, status.HTTP_401_UNAUTHORIZED)

    def test_status_reports_unconfigured_without_calling_gemini(self):
        with override_settings(
            GEMINI_API_KEY="",
            GEMINI_PAID_SERVICE=False,
            GEMINI_FREE_TIER_ENABLED=False,
        ):
            response = self.client.get(
                reverse("analytics-assistant"), **auth_headers(ADMIN_ID)
            )

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(
            response.data,
            {"available": False, "service_tier": None},
        )

    def test_free_tier_is_explicit_and_reported_to_the_client(self):
        with override_settings(
            GEMINI_PAID_SERVICE=False,
            GEMINI_FREE_TIER_ENABLED=True,
        ):
            response = self.client.get(
                reverse("analytics-assistant"), **auth_headers(ADMIN_ID)
            )

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(
            response.data,
            {"available": True, "service_tier": "free"},
        )

    def test_conflicting_tier_flags_disable_the_assistant(self):
        with override_settings(
            GEMINI_PAID_SERVICE=True,
            GEMINI_FREE_TIER_ENABLED=True,
        ):
            response = self.client.get(
                reverse("analytics-assistant"), **auth_headers(ADMIN_ID)
            )

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(
            response.data,
            {"available": False, "service_tier": None},
        )

    def test_free_tier_can_generate_a_reply_when_explicitly_enabled(self):
        response_body = json.dumps(GEMINI_RESPONSE).encode("utf-8")
        with override_settings(
            GEMINI_PAID_SERVICE=False,
            GEMINI_FREE_TIER_ENABLED=True,
        ), patch(
            "analytics.ai_assistant.urlopen",
            return_value=BytesIO(response_body),
        ) as gemini_request:
            response = self.client.post(
                reverse("analytics-assistant"),
                {"message": "Summarize aggregate registry trends."},
                format="json",
                **auth_headers(ADMIN_ID),
            )

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(
            response.data,
            {"reply": "The aggregate data shows a balanced distribution."},
        )
        gemini_request.assert_called_once()

    def test_chat_sends_aggregate_context_without_record_identifiers(self):
        donor = create_donor(
            name="[TEST] AI Privacy Donor",
            blood_type="AB-",
            phone="+15550101234",
        )
        response_body = json.dumps(GEMINI_RESPONSE).encode("utf-8")

        with patch(
            "analytics.ai_assistant.urlopen",
            return_value=BytesIO(response_body),
        ) as gemini_request:
            response = self.client.post(
                reverse("analytics-assistant"),
                {"message": "Analyze the anonymized registry distribution."},
                format="json",
                **auth_headers(ADMIN_ID),
            )

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(
            response.data,
            {"reply": "The aggregate data shows a balanced distribution."},
        )
        request = gemini_request.call_args.args[0]
        self.assertEqual(request.full_url, "https://generativelanguage.googleapis.com/v1beta/models/gemini-test:generateContent")
        self.assertEqual(request.get_header("X-goog-api-key"), "test-gemini-key")
        prompt = json.loads(request.data)["contents"][0]["parts"][0]["text"]
        self.assertIn("donors_by_blood_type", prompt)
        self.assertIn("minimum_group_size", prompt)
        self.assertNotIn(donor.name, prompt)
        self.assertNotIn(donor.phone, prompt)
        self.assertNotIn(str(donor.id), prompt)

    def test_personal_identifiers_are_rejected_before_provider_call(self):
        donor = create_donor(
            name="[TEST] Private Donor",
            phone="+15550101234",
        )

        for message in (
            "Find [TEST] Private Donor",
            "Contact +1 555 010 1234",
            "Send details to person@example.com",
        ):
            with self.subTest(message=message):
                with patch("analytics.ai_assistant.urlopen") as gemini_request:
                    response = self.client.post(
                        reverse("analytics-assistant"),
                        {"message": message},
                        format="json",
                        **auth_headers(ADMIN_ID),
                    )

                self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
                self.assertNotIn(donor.name, str(response.data))
                gemini_request.assert_not_called()

    def test_unacknowledged_free_tier_is_not_used_for_registry_data(self):
        with override_settings(
            GEMINI_PAID_SERVICE=False,
            GEMINI_FREE_TIER_ENABLED=False,
        ):
            with patch("analytics.ai_assistant.urlopen") as gemini_request:
                response = self.client.post(
                    reverse("analytics-assistant"),
                    {"message": "Summarize the aggregate registry data."},
                    format="json",
                    **auth_headers(ADMIN_ID),
                )

        self.assertEqual(response.status_code, status.HTTP_503_SERVICE_UNAVAILABLE)
        gemini_request.assert_not_called()

    def test_provider_errors_return_a_safe_unavailable_response(self):
        error = HTTPError(
            "https://generativelanguage.googleapis.com/",
            429,
            "Rate limited",
            {},
            BytesIO(b"private provider response"),
        )
        with patch("analytics.ai_assistant.urlopen", side_effect=error):
            response = self.client.post(
                reverse("analytics-assistant"),
                {"message": "Analyze the aggregate registry distribution."},
                format="json",
                **auth_headers(ADMIN_ID),
            )

        self.assertEqual(response.status_code, status.HTTP_503_SERVICE_UNAVAILABLE)
        self.assertNotIn("private provider response", str(response.data))
