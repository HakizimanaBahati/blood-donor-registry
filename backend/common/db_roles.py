"""Helpers for executing privileged SQL as the trusted Django login role.

The request middleware switches the current database role to ``authenticated``
for verified JWTs so RLS policies can be applied to Django queries. Privileged
workflow functions must not be reachable through PostgREST as ``authenticated``;
they are granted only to the Django login role (``bdr_api`` in production,
``postgres`` in the isolated local test cluster).

``RESET ROLE`` restores the session login role without changing the transaction
local JWT claim GUCs, so the application actor is still available to SQL audit
functions while the EXECUTE check is performed against the trusted login role.
"""
import logging
from contextlib import contextmanager

from django.db import connection

logger = logging.getLogger(__name__)

AUTHENTICATED_ROLE = "authenticated"


@contextmanager
def trusted_backend_role():
    """Run a block as the session login role, then restore ``authenticated``.

    This is intentionally specific: only a session that the middleware placed in
    the ``authenticated`` role is switched. Other trusted sessions (management
    commands, public requests without a token, local tests) are left unchanged.
    """
    with connection.cursor() as cursor:
        cursor.execute("SELECT current_user")
        row = cursor.fetchone()
        current_role = row[0] if row else None

    if current_role != AUTHENTICATED_ROLE:
        yield
        return

    with connection.cursor() as cursor:
        cursor.execute("RESET ROLE")

    pending_error = None
    try:
        yield
    except BaseException as exc:
        pending_error = exc
        raise
    finally:
        # Restore the request RLS context after a successful call. When the SQL
        # call raised, PostgreSQL may have aborted the transaction; attempting
        # another statement here would mask the original safe error with an
        # "in failed transaction" error. The outer request transaction rolls
        # back the temporary role change in that case.
        try:
            with connection.cursor() as cursor:
                cursor.execute("SET LOCAL ROLE authenticated")
        except Exception:
            if pending_error is None:
                raise
            logger.debug("Could not restore authenticated role after workflow error")
