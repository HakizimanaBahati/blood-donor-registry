"""CORS regression tests for the browser preflight -> Bearer request flow."""
from django.test import SimpleTestCase, override_settings
from django.urls import reverse
from rest_framework import status

CANONICAL_PRODUCTION_ORIGIN = "https://blood-donor-registry-wheat.vercel.app"
UNAPPROVED_ORIGIN = "https://unapproved-frontend.example.invalid"
LOCAL_DEVELOPMENT_ORIGIN = "http://localhost:3000"

ALLOWED_METHODS = ["DELETE", "GET", "OPTIONS", "PATCH", "POST", "PUT"]
ALLOWED_HEADERS = [
    "accept",
    "accept-language",
    "authorization",
    "content-type",
    "user-agent",
    "x-csrftoken",
    "x-requested-with",
]


@override_settings(
    ALLOWED_HOSTS=["testserver", "localhost"],
    CORS_ALLOWED_ORIGINS=[CANONICAL_PRODUCTION_ORIGIN],
    CORS_ALLOW_HEADERS=ALLOWED_HEADERS,
    CORS_ALLOW_METHODS=ALLOWED_METHODS,
    CORS_ALLOW_ALL_ORIGINS=False,
    CORS_ALLOW_CREDENTIALS=False,
)
class CanonicalProductionCorsTests(SimpleTestCase):
    databases = {"default"}

    def preflight(
        self,
        origin: str,
        *,
        requested_method: str = "GET",
        requested_headers: str = "authorization,content-type,accept-language",
    ):
        return self.client.options(
            reverse("auth-me"),
            HTTP_ORIGIN=origin,
            HTTP_ACCESS_CONTROL_REQUEST_METHOD=requested_method,
            HTTP_ACCESS_CONTROL_REQUEST_HEADERS=requested_headers,
        )

    def test_canonical_origin_preflight_is_allowed_without_authentication(self):
        response = self.preflight(CANONICAL_PRODUCTION_ORIGIN)

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(
            response.headers["Access-Control-Allow-Origin"],
            CANONICAL_PRODUCTION_ORIGIN,
        )
        self.assertIn("origin", response.headers.get("Vary", "").lower())
        self.assertNotIn("WWW-Authenticate", response.headers)

        allowed_methods = {
            method.strip().upper()
            for method in response.headers["Access-Control-Allow-Methods"].split(",")
        }
        self.assertTrue({"GET", "OPTIONS"}.issubset(allowed_methods))

        allowed_headers = {
            header.strip().lower()
            for header in response.headers["Access-Control-Allow-Headers"].split(",")
        }
        self.assertTrue(
            {"accept", "accept-language", "authorization", "content-type"}.issubset(
                allowed_headers
            )
        )
        self.assertNotIn(
            "access-control-allow-credentials",
            {header.lower() for header in response.headers},
        )

    def test_get_without_token_is_unauthenticated_but_still_cors_allowed(self):
        response = self.client.get(
            reverse("auth-me"), HTTP_ORIGIN=CANONICAL_PRODUCTION_ORIGIN
        )

        self.assertEqual(response.status_code, status.HTTP_401_UNAUTHORIZED)
        self.assertEqual(
            response.headers["Access-Control-Allow-Origin"],
            CANONICAL_PRODUCTION_ORIGIN,
        )

    def test_unapproved_origin_does_not_receive_an_allow_origin_header(self):
        response = self.preflight(UNAPPROVED_ORIGIN)

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertNotIn("access-control-allow-origin", response.headers)

    def test_local_development_origin_works_when_explicitly_configured(self):
        with override_settings(CORS_ALLOWED_ORIGINS=[LOCAL_DEVELOPMENT_ORIGIN]):
            response = self.preflight(LOCAL_DEVELOPMENT_ORIGIN)

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(
            response.headers["Access-Control-Allow-Origin"],
            LOCAL_DEVELOPMENT_ORIGIN,
        )
