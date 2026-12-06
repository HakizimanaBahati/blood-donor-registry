"""Server-only Supabase Admin API helper.

Never import this from frontend code. The service-role key is read from Django
settings only, is sent only to the Supabase Auth Admin REST endpoint, and is
never logged.
"""
import json
import logging
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlencode
from urllib.request import Request, urlopen

from django.conf import settings
from django.db import connection

logger = logging.getLogger(__name__)


class SupabaseAdminError(Exception):
    """Safe, non-sensitive failure raised by the Supabase admin client."""


class SupabaseAdminUnavailable(SupabaseAdminError):
    pass


class DuplicateAuthUser(SupabaseAdminError):
    pass


class SupabaseAdminRejected(SupabaseAdminError):
    pass


class SupabaseAdminValidationRejected(SupabaseAdminRejected):
    """Provider rejection caused by submitted account data, not service availability."""

    def __init__(self, category: str):
        super().__init__("The account provider rejected the submitted data.")
        self.category = category


# Stable GoTrue `error_code` values that are safe to record in diagnostics.
# Anything else is collapsed to a generic category so provider messages, which
# can contain submitted PII, are never written to logs.
_PROVIDER_ERROR_CATEGORIES = frozenset(
    {
        "email_exists",
        "user_already_exists",
        "weak_password",
        "validation_failed",
        "signup_disabled",
        "email_not_confirmed",
        "over_email_send_rate_limit",
        "over_request_rate_limit",
        "insufficient_auth",
        "bad_jwt",
        "not_admin",
    }
)
_DUPLICATE_ERROR_CODES = frozenset({"email_exists", "user_already_exists"})
_DUPLICATE_MESSAGE_MARKERS = (
    "already registered",
    "already been registered",
    "already exists",
)


def _configured() -> bool:
    return bool(settings.SUPABASE_URL and settings.SUPABASE_SERVICE_ROLE_KEY)


def _provider_error_details(raw: bytes) -> tuple[str, str]:
    """Return a normalized provider error code and message, never log-unsafe.

    GoTrue returns a numeric HTTP-like ``code`` alongside a stable string
    ``error_code``. Prefer ``error_code`` so duplicate responses are recognized.
    """
    try:
        parsed = json.loads(raw.decode("utf-8"))
    except (ValueError, TypeError, UnicodeDecodeError):
        return "", ""
    if not isinstance(parsed, dict):
        return "", ""

    candidate = parsed.get("error_code")
    if not (isinstance(candidate, str) and candidate.strip()):
        fallback = parsed.get("code")
        candidate = fallback if isinstance(fallback, str) and fallback.strip() else ""
    error_code = str(candidate or "")[:80].strip().lower()

    message = parsed.get("msg") or parsed.get("message") or ""
    return error_code, str(message)[:200].lower()


def _safe_error_category(status: int, error_code: str) -> str:
    if error_code in _PROVIDER_ERROR_CATEGORIES:
        return error_code
    if status == 429:
        return "rate_limited"
    if status in {401, 403}:
        return "authorization_failed"
    if status == 409:
        return "conflict"
    if status == 400:
        return "bad_request"
    if status == 422:
        return "validation_failed"
    return "unknown"


def _request(method: str, path: str, payload: dict | None = None, *, allowed_statuses=()) -> dict:
    url = f"{settings.SUPABASE_URL.rstrip('/')}{path}"
    body = json.dumps(payload).encode("utf-8") if payload is not None else None
    key = settings.SUPABASE_SERVICE_ROLE_KEY
    request = Request(
        url,
        data=body,
        method=method,
        headers={
            "apikey": key,
            "Authorization": f"Bearer {key}",
            "Content-Type": "application/json",
            "Accept": "application/json",
        },
    )
    try:
        with urlopen(request, timeout=15) as response:
            raw = response.read().decode("utf-8")
            return json.loads(raw) if raw else {}
    except HTTPError as exc:
        # A caller can declare that a specific status is an acceptable, already
        # satisfied outcome (used for idempotent deletion).
        if exc.code in allowed_statuses:
            return {}
        safe_code = ""
        safe_message = ""
        try:
            safe_code, safe_message = _provider_error_details(exc.read())
        except Exception:
            pass
        category = _safe_error_category(exc.code, safe_code)
        logger.warning(
            "Supabase Admin API rejected request status=%s category=%s", exc.code, category
        )
        duplicate = safe_code in _DUPLICATE_ERROR_CODES or any(
            marker in safe_message for marker in _DUPLICATE_MESSAGE_MARKERS
        )
        if exc.code in {400, 409, 422} and duplicate:
            raise DuplicateAuthUser("An account already exists for this email.") from None
        if exc.code in {400, 422} and safe_code in {"weak_password", "validation_failed"}:
            raise SupabaseAdminValidationRejected(safe_code) from None
        raise SupabaseAdminRejected("The account provider rejected the request.") from None
    except (URLError, TimeoutError, OSError):
        logger.warning("Supabase Admin API unavailable")
        raise SupabaseAdminUnavailable("The account provider is temporarily unavailable.") from None
    except (ValueError, TypeError):
        logger.warning("Supabase Admin API returned an invalid response")
        raise SupabaseAdminRejected("The account provider returned an invalid response.") from None


def _local_create_user(email: str, *, full_name: str, phone: str, confirmed: bool) -> str:
    """Isolated local test-cluster stand-in; never used when DJANGO_DEBUG is false."""
    if not settings.DEBUG or not settings.SUPABASE_ADMIN_LOCAL_EMULATION:
        raise SupabaseAdminUnavailable("Supabase Admin credentials are not configured.")
    normalized = email.strip().lower()
    with connection.cursor() as cursor:
        cursor.execute(
            "SELECT public.bdr_local_create_auth_user(%s, %s)",
            [normalized, confirmed],
        )
        row = cursor.fetchone()
    user_id = row[0] if row else None
    if not user_id:
        raise DuplicateAuthUser("An account already exists for this email.")
    return str(user_id)


def create_user(*, email: str, password: str, full_name: str, phone: str) -> str:
    """Create an unconfirmed Supabase Auth user and return its opaque user id."""
    if not _configured():
        return _local_create_user(email, full_name=full_name, phone=phone, confirmed=False)
    response = _request(
        "POST",
        "/auth/v1/admin/users",
        {
            "email": email.strip().lower(),
            "password": password,
            "email_confirm": False,
            "user_metadata": {"full_name": full_name.strip(), "phone": phone.strip()},
        },
    )
    user_id = response.get("id")
    if not user_id:
        raise SupabaseAdminRejected("The account provider did not return a user id.")
    return str(user_id)


def list_users(*, per_page: int = 100) -> list[dict]:
    """List Auth users for administrator-triggered missing-profile recovery."""
    if not _configured():
        if not settings.DEBUG or not settings.SUPABASE_ADMIN_LOCAL_EMULATION:
            raise SupabaseAdminUnavailable("Supabase Admin credentials are not configured.")
        with connection.cursor() as cursor:
            cursor.execute(
                "SELECT id, email, created_at "
                "FROM public.bdr_local_list_auth_users() ORDER BY created_at"
            )
            return [
                {
                    "id": str(user_id),
                    "email": email,
                    "created_at": created_at.isoformat() if created_at else None,
                    "user_metadata": {},
                }
                for user_id, email, created_at in cursor.fetchall()
            ]

    users: list[dict] = []
    for page in range(1, 101):
        query = urlencode({"page": page, "per_page": per_page})
        response = _request("GET", f"/auth/v1/admin/users?{query}")
        page_users = response.get("users") if isinstance(response, dict) else None
        if not isinstance(page_users, list):
            logger.warning("Supabase Admin user listing returned an invalid response")
            raise SupabaseAdminRejected("The account provider returned an invalid response.")
        users.extend(user for user in page_users if isinstance(user, dict))
        if len(page_users) < per_page:
            return users

    logger.warning("Supabase Admin user listing exceeded the reconciliation page limit")
    raise SupabaseAdminUnavailable("The account directory is too large to reconcile in one request.")


def invite_user_by_email(*, email: str, full_name: str, phone: str, redirect_to: str | None = None) -> str:
    """Ask Supabase to send a secure password-setup/invitation email."""
    if not _configured():
        return _local_create_user(email, full_name=full_name, phone=phone, confirmed=False)
    response = _request(
        "POST",
        "/auth/v1/invite",
        {
            "email": email.strip().lower(),
            "redirect_to": redirect_to or f"{settings.FRONTEND_BASE_URL.rstrip('/')}/login",
            "data": {"full_name": full_name.strip(), "phone": phone.strip()},
        },
    )
    user_id = response.get("id")
    if not user_id:
        raise SupabaseAdminRejected("The account provider did not return a user id.")
    return str(user_id)


def _local_delete_user(user_id: str) -> None:
    """Local test-cluster stand-in for Auth deletion; never used in production."""
    if not settings.DEBUG or not settings.SUPABASE_ADMIN_LOCAL_EMULATION:
        raise SupabaseAdminUnavailable("Supabase Admin credentials are not configured.")
    with connection.cursor() as cursor:
        cursor.execute("SELECT public.bdr_local_delete_auth_user(%s)", [str(user_id)])


def delete_user(user_id: str) -> None:
    """Delete a just-created Auth user during compensation. Idempotent."""
    if not _configured():
        _local_delete_user(user_id)
        return
    _request(
        "DELETE",
        f"/auth/v1/admin/users/{quote(str(user_id), safe='')}",
        {},
        allowed_statuses={404},
    )
