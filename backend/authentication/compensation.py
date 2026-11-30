"""Compensation for Auth records whose application profile could not be created."""
import logging

from django.db import connection

from authentication import supabase_admin
from common.db_roles import trusted_backend_role

logger = logging.getLogger(__name__)


def record_reconciliation(user_id, email: str, reason: str) -> None:
    """Persist a credential-free record for safe operator reconciliation."""
    with trusted_backend_role():
        with connection.cursor() as cursor:
            cursor.execute(
                "SELECT public.bdr_record_reconciliation(%s, %s, %s)",
                [str(user_id), email, reason],
            )


def compensate_auth_user(user_id, email: str, reason: str) -> None:
    """Delete a just-created Auth user; record the failure if cleanup is blocked."""
    try:
        supabase_admin.delete_user(str(user_id))
        return
    except Exception:
        # Never surface provider error text to a client or a log sink.
        logger.exception("Auth cleanup failed reason=%s", reason)
    try:
        record_reconciliation(user_id, email, reason)
    except Exception:
        logger.exception("Reconciliation record failed reason=%s", reason)
