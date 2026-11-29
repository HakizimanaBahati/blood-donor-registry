"""Root and health endpoint coverage plus existing-route regression checks."""
from django.test import RequestFactory, SimpleTestCase
from django.urls import resolve, reverse
from django.urls.exceptions import Resolver404

from config.health import HealthView
from config.root import ApiRootView


class ApiRootEndpointTests(SimpleTestCase):
    def setUp(self):
        self.factory = RequestFactory()

    def test_root_view_is_unauthenticated(self):
        self.assertEqual(ApiRootView.authentication_classes, [])
        self.assertEqual(ApiRootView.permission_classes, [])

    def test_root_returns_service_identification(self):
        response = ApiRootView.as_view()(self.factory.get("/"))
        response.render()

        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            response.data,
            {"name": "Blood Donor Registry API", "status": "ok", "version": "1.0"},
        )

    def test_root_route_resolves_and_reverses(self):
        match = resolve("/")
        self.assertEqual(match.func.view_class, ApiRootView)
        self.assertEqual(reverse("api-root"), "/")

    def test_root_payload_has_no_environment_or_request_details(self):
        response = ApiRootView.as_view()(self.factory.get("/", HTTP_X_SECRET="must-not-appear"))
        self.assertNotIn("must-not-appear", str(response.data))
        self.assertEqual(set(response.data), {"name", "status", "version"})


class HealthEndpointAliasTests(SimpleTestCase):
    def setUp(self):
        self.factory = RequestFactory()

    def test_both_health_paths_resolve_to_the_same_liveness_view(self):
        for path in ("/health", "/health/"):
            with self.subTest(path=path):
                self.assertEqual(resolve(path).func.view_class, HealthView)

    def test_health_response_is_minimal_and_successful(self):
        for path in ("/health", "/health/"):
            with self.subTest(path=path):
                response = HealthView.as_view()(self.factory.get(path))
                response.render()
                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.data, {"status": "ok"})
                self.assertEqual(set(response.data), {"status"})


class ExistingRouteRegressionTests(SimpleTestCase):
    def test_api_route_prefixes_still_resolve(self):
        for path in (
            "/api/auth/me/",
            "/api/donors/",
            "/api/hospitals/",
            "/api/requests/",
            "/api/analytics/summary/",
        ):
            with self.subTest(path=path):
                self.assertTrue(resolve(path))

    def test_django_admin_is_not_part_of_this_supabase_auth_api(self):
        # Admin has never been installed in this project; adding it would create
        # a new Django-auth surface. This test documents that no route was added.
        with self.assertRaises(Resolver404):
            resolve("/admin/")
