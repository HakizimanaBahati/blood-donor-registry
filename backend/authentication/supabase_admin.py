"""Server-only Supabase Admin API helper.

Never import this from frontend code. The service-role key is read from Django
settings only, is sent only to the Supabase Auth Admin REST endpoint, and is
never logged.
"""
import json
import logging
from urllib.error import HTTPError, URLError
from urllib.parse import quote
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


def _configured() -> bool:
    return bool(settings.SUPABASE_URL and settings.SUPABASE_SERVICE_ROLE_KEY)


def _request(method: str, path: str, payload: dict, *, allowed_statuses=()) -> dict:
    url = f"{settings.SUPABASE_URL.rstrip('/')}{path}"
    body = json.dumps(payload).encode("utf-8")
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
            parsed = json.loads(exc.read().decode("utf-8"))
            safe_code = str(parsed.get("code") or parsed.get("error_code") or "")[:80]
            safe_message = str(parsed.get("msg") or parsed.get("message") or "")[:120]
        except Exception:
            pass
        logger.warning(
            "Supabase Admin API rejected request status=%s code=%s", exc.code, safe_code or "unknown"
        )
        normalized_code = safe_code.lower()
        normalized_message = safe_message.lower()
        duplicate = (
            "duplicate" in normalized_code
            or "exists" in normalized_code
            or "already registered" in normalized_message
            or "already exists" in normalized_message
        )
        if exc.code in {400, 409, 422} and duplicate:
            raise DuplicateAuthUser("An account already exists for this email.") from None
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
