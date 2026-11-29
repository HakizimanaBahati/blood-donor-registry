"""Locale negotiation and translated API responses (en / rw / fr)."""
from datetime import date, timedelta

from django.http import HttpResponse
from django.middleware.locale import LocaleMiddleware
from django.test import RequestFactory, SimpleTestCase
from django.utils import translation
from rest_framework.exceptions import PermissionDenied, ValidationError

from common.errors import api_exception_handler
from donors.services import calculate_eligibility


class EligibilityTranslationTests(SimpleTestCase):
    def test_english_is_the_default(self):
        with translation.override("en"):
            message = calculate_eligibility(date.today() - timedelta(days=10)).eligibility_message
        self.assertIn("80 more days", message)

    def test_kinyarwanda_catalog_translates_message_and_plural(self):
        with translation.override("rw"):
            many = calculate_eligibility(date.today() - timedelta(days=10)).eligibility_message
            one = calculate_eligibility(date.today() - timedelta(days=89)).eligibility_message
        self.assertIn("80 iminsi", many)
        self.assertIn("1 umunsi", one)

    def test_french_catalog_translates_message_and_plural(self):
        with translation.override("fr"):
            many = calculate_eligibility(date.today() - timedelta(days=10)).eligibility_message
            one = calculate_eligibility(date.today() - timedelta(days=89)).eligibility_message
        self.assertIn("80 jours", many)
        self.assertIn("1 jour", one)


class LocaleNegotiationTests(SimpleTestCase):
    def setUp(self):
        self.factory = RequestFactory()
        self.middleware = LocaleMiddleware(lambda request: None)
        self.addCleanup(translation.deactivate)

    def test_accept_language_selects_french(self):
        request = self.factory.get("/", HTTP_ACCEPT_LANGUAGE="fr")
        self.middleware.process_request(request)
        self.assertEqual(translation.get_language(), "fr")
        with translation.override("fr"):
            message = calculate_eligibility(date.today() - timedelta(days=10)).eligibility_message
        self.assertIn("80 jours", message)

    def test_cookie_overrides_accept_language(self):
        request = self.factory.get(
            "/", HTTP_ACCEPT_LANGUAGE="fr"
        )
        request.COOKIES["bdr_locale"] = "rw"
        self.middleware.process_request(request)
        self.assertEqual(translation.get_language(), "rw")

    def test_accept_language_negotiates_kinyarwanda_without_any_cookie(self):
        # Cross-origin reality: a bdr_locale cookie written on the Vercel domain
        # is never sent to the Render API, so the header must be sufficient.
        request = self.factory.get("/", HTTP_ACCEPT_LANGUAGE="rw,en;q=0.8")
        self.assertNotIn("bdr_locale", request.COOKIES)
        self.middleware.process_request(request)
        self.assertEqual(translation.get_language(), "rw")
        self.assertEqual(request.LANGUAGE_CODE, "rw")

    def test_absent_cookie_and_header_fall_back_to_english(self):
        request = self.factory.get("/")
        self.middleware.process_request(request)
        self.assertEqual(translation.get_language(), "en")
        self.assertEqual(request.LANGUAGE_CODE, "en")

    def test_unsupported_cookie_is_ignored_in_favour_of_accept_language(self):
        request = self.factory.get("/", HTTP_ACCEPT_LANGUAGE="fr")
        request.COOKIES["bdr_locale"] = "es"
        self.middleware.process_request(request)
        self.assertEqual(translation.get_language(), "fr")

    def test_response_is_varied_on_accept_language_and_labels_content(self):
        request = self.factory.get("/", HTTP_ACCEPT_LANGUAGE="fr")
        self.middleware.process_request(request)
        response = HttpResponse("ok")
        self.middleware.process_response(request, response)

        self.assertIn("Accept-Language", response.get("Vary", ""))
        self.assertEqual(response["Content-Language"], "fr")

    def test_unknown_language_falls_back_to_english(self):
        request = self.factory.get("/", HTTP_ACCEPT_LANGUAGE="es")
        self.middleware.process_request(request)
        self.assertEqual(translation.get_language(), "en")

    def test_validation_error_envelope_is_translated(self):
        request = self.factory.get("/", HTTP_ACCEPT_LANGUAGE="fr")
        self.middleware.process_request(request)
        error = ValidationError(
            {"blood_type": [translation.gettext("Invalid blood type.")]}
        )
        response = api_exception_handler(error, {"request": request})

        self.assertEqual(response.data["error"]["code"], "validation_error")
        self.assertEqual(
            response.data["error"]["message"],
            "La requête contient des données invalides.",
        )
        self.assertIn("blood_type", response.data["error"]["details"])

    def test_error_envelope_is_translated(self):
        request = self.factory.get("/")
        self.middleware.process_request(request)
        request.LANGUAGE_CODE = "fr"
        with translation.override("fr"):
            response = api_exception_handler(PermissionDenied(), {"request": request})
        self.assertEqual(
            response.data["error"]["message"],
            "Vous n'avez pas la permission d'effectuer cette action.",
        )
        self.assertEqual(response.data["error"]["code"], "permission_denied")
