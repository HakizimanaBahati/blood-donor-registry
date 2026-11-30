"""Enqueue notifications in the database transaction that changes account state."""
import logging

from django.db import connection

from common.db_roles import trusted_backend_role

logger = logging.getLogger(__name__)


def enqueue(
    *,
    event_type: str,
    recipient: str,
    subject: str,
    body: str,
    profile_id=None,
    dedupe_key: str | None = None,
) -> bool:
    """Insert one idempotent outbox row. Return True when a row was created."""
    recipient = recipient.strip().lower()
    if not recipient:
        return False
    try:
        # Registration requests run as the login role already; admin requests run
        # under SET LOCAL ROLE authenticated. The helper restores that role when
        # it returns so the rest of the request keeps its RLS context.
        with trusted_backend_role():
            with connection.cursor() as cursor:
                cursor.execute(
                    "SELECT public.bdr_enqueue_notification(%s, %s, %s, %s, %s, %s)",
                    [dedupe_key, recipient, subject, body, event_type, profile_id],
                )
        return True
    except Exception:
        # Registration/state changes must survive notification infrastructure
        # failures. Never log the message body or recipient credentials.
        logger.exception(
            "Notification enqueue failed event_type=%s", event_type, extra={"event_type": event_type}
        )
        return False
