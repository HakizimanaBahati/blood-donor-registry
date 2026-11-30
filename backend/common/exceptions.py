from django.utils.translation import gettext_lazy as _
from rest_framework.exceptions import APIException


class IneligibleDonorError(APIException):
    """Raised when a donor fails the server-side 90-day screening rule."""

    status_code = 400
    default_detail = _("This donor is not eligible to donate yet.")
    default_code = "ineligible_donor"


ACCOUNT_STATUS_CODES = {
    "account_pending_approval": _("Your registration is awaiting administrator approval."),
    "account_not_activated": _("Your account has been approved but is not active yet."),
    "account_rejected": _("This registration was not approved. Contact an administrator."),
    "account_suspended": _("This account has been suspended. Contact an administrator."),
    "role_not_assigned": _("An administrator must assign your account role before you can continue."),
}


class AccountStatusError(APIException):
    """Authenticated Supabase user, but the application account is not usable."""

    status_code = 403
    default_detail = _("This account is not ready for access.")
    default_code = "account_status"

    def __init__(self, code: str):
        detail = ACCOUNT_STATUS_CODES.get(code, self.default_detail)
        self.error_code = code
        super().__init__(detail, code=code)
