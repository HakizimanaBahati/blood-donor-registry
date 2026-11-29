"""Public API identification endpoint.

This view is intentionally static: it does not read the database, environment
variables or request headers, so it cannot expose secrets or user data.
"""
from rest_framework.response import Response
from rest_framework.views import APIView


class ApiRootView(APIView):
    """Describe the deployed service for operators and smoke tests."""

    authentication_classes = []
    permission_classes = []

    def get(self, request):
        return Response(
            {
                "name": "Blood Donor Registry API",
                "status": "ok",
                "version": "1.0",
            }
        )
