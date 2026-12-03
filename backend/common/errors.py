"""Uniform JSON error envelopes. Never leak stack traces or database details."""
import logging

from django.core.exceptions import PermissionDenied as DjangoPermissionDenied
from django.http import Http404
from django.utils.translation import gettext as _
from rest_framework.exceptions import (
    APIException,
    AuthenticationFailed,
    NotAuthenticated,
    PermissionDenied,
    ValidationError,
)
from rest_framework.response import Response
from rest_framework.views import exception_handler as drf_exception_handler

from common.exceptions import AccountStatusError, IneligibleDonorError

logger = logging.getLogger(__name__)


def api_exception_handler(exc, context):
    response = drf_exception_handler(exc, context)

    if response is None:
        request = (context or {}).get("request")
        logger.exception(
            "Unhandled API error",
            exc_info=exc,
            extra={
                "auth_request_id": getattr(request, "auth_debug_request_id", None),
                "auth_error_class": type(exc).__name__,
            },
        )
        return Response(
            {
                "error": {
                    "code": "internal_error",
                    "message": str(_("An unexpected error occurred. Please try again later.")),
                    "details": None,
                }
            },
            status=500,
        )

    status = response.status_code
    if isinstance(exc, AccountStatusError):
        code = getattr(exc, "error_code", None) or "account_status"
        message = str(exc.detail)
        details = None
    elif isinstance(exc, IneligibleDonorError):
        code = "ineligible_donor"
        message = str(_("This donor is not eligible to donate yet."))
        details = exc.detail
    elif isinstance(exc, (ValidationError,)):
        code = "validation_error"
        message = str(_("The request contains invalid data."))
        details = response.data
    elif isinstance(exc, (NotAuthenticated, AuthenticationFailed)):
        code = "authentication_failed"
        message = str(_("Authentication is required or the supplied token is invalid."))
        details = None
    elif isinstance(exc, (PermissionDenied, DjangoPermissionDenied)):
        code = "permission_denied"
        message = str(_("You do not have permission to perform this action."))
        details = None
    elif isinstance(exc, Http404):
        code = "not_found"
        message = str(_("The requested resource does not exist."))
        details = None
    elif getattr(exc, "default_code", None) == "registration_unavailable":
        code = "registration_unavailable"
        message = str(exc.detail)
        details = None
    elif status == 404:
        code = "not_found"
        message = str(_("The requested resource does not exist."))
        details = None
    elif status == 401:
        code = "authentication_failed"
        message = str(_("Authentication is required or the supplied token is invalid."))
        details = None
    elif status == 403:
        code = "permission_denied"
        message = str(_("You do not have permission to perform this action."))
        details = None
    elif status == 400:
        code = "bad_request"
        message = str(_("The request could not be processed."))
        details = response.data
    elif isinstance(exc, APIException):
        code = "api_error"
        message = str(exc.detail)
        details = None
    else:
        code = "error"
        message = str(_("The request could not be processed."))
        details = None

    response.data = {
        "error": {
            "code": code,
            "message": message,
            "details": details,
        }
    }
    return response
