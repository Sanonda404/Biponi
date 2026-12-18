"""Unexpected server errors that the browser can still read.

Starlette answers an uncaught exception from its outermost layer, outside CORSMiddleware, so
the 500 reached the browser without Access-Control-Allow-Origin. The browser then hid the
response and the app reported "Cannot reach the Biponi server" although the server was up
(seen on /api/intelligence/overview and /historical when migration 005 had not been applied).

UnhandledErrorMiddleware is registered inside CORSMiddleware: the failure becomes a plain JSON
500 that carries the CORS headers, so the client shows a server error instead of a network
error. The exception is logged with the method and path only; nothing about it, and no
request data, is sent to the client.

A database that is behind the code (a migration not applied: missing column, table or
type) answers 503 with DATABASE_OUTDATED instead, and the log names what is missing, so
the cause is obvious to whoever operates the server (seen on driver registration, which
inserts migration 004's driver_profiles columns).

A database that cannot be reached at all (server down, connection refused or dropped, too
many connections) answers 503 with DATABASE_UNAVAILABLE: a temporary outage the person can
retry, not a bug in the request.

Every body carries a machine-readable "code" (SERVER_ERROR, DATABASE_OUTDATED or
DATABASE_UNAVAILABLE) next to the human "detail", so a client can tell them apart without
matching the text.
"""

from __future__ import annotations

import logging

from sqlalchemy.exc import DBAPIError, OperationalError
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send

logger = logging.getLogger(__name__)

SERVER_ERROR = "The server could not complete this request. Please try again later."
DATABASE_OUTDATED = (
    "This feature is not available yet because the Biponi database is missing an update. "
    "Please try again later or contact support."
)

DATABASE_UNAVAILABLE = (
    "Biponi's database is temporarily unavailable. Please try again in a few minutes."
)

# PostgreSQL SQLSTATEs for objects the code expects but the database lacks. Not 42883
# (undefined function/operator): that is as often a query bug as a missing migration.
_MISSING_OBJECT = {"42703": "column", "42P01": "table", "42704": "type"}


def missing_schema_object(exc: BaseException) -> str | None:
    """'column', 'table', ... when `exc` means the database schema is older than the code."""
    if not isinstance(exc, DBAPIError):
        return None
    state = getattr(exc.orig, "sqlstate", None) or getattr(exc.orig, "pgcode", None)
    return _MISSING_OBJECT.get(state or "")


def database_unreachable(exc: BaseException) -> bool:
    """True when `exc` means the database could not be reached or dropped the connection:
    SQLSTATE class 08 (connection exception), 53300 (too many connections), 57P01-57P03
    (shutting down / cannot connect now), or a driver-level OperationalError without a state
    (no connection was ever made)."""
    if not isinstance(exc, DBAPIError):
        return False
    if getattr(exc, "connection_invalidated", False):
        return True
    state = getattr(exc.orig, "sqlstate", None) or getattr(exc.orig, "pgcode", None) or ""
    if state.startswith("08") or state in {"53300", "57P01", "57P02", "57P03"}:
        return True
    return isinstance(exc, OperationalError) and not state


class UnhandledErrorMiddleware:
    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        started = False

        async def tracked_send(message: Message) -> None:
            nonlocal started
            if message["type"] == "http.response.start":
                started = True
            await send(message)

        try:
            await self.app(scope, receive, tracked_send)
        except Exception as exc:
            missing = missing_schema_object(exc)
            unreachable = not missing and database_unreachable(exc)
            if unreachable:
                logger.error("Database unavailable on %s %s: %s", scope.get("method"), scope.get("path"),
                             type(getattr(exc, "orig", exc)).__name__)
            elif missing:
                # The database message names the missing object (no request or user data).
                logger.error(
                    "Database schema is behind the code (missing %s) on %s %s: %s. "
                    "Apply the pending migrations in backend/migrations.",
                    missing, scope.get("method"), scope.get("path"), str(getattr(exc, "orig", exc)).splitlines()[0],
                )
            else:
                logger.exception("Unhandled error on %s %s", scope.get("method"), scope.get("path"))
            if started:  # part of the response is already out: nothing sensible left to send
                raise
            if unreachable:
                await JSONResponse({"detail": DATABASE_UNAVAILABLE, "code": "DATABASE_UNAVAILABLE"},
                                   status_code=503)(scope, receive, send)
                return
            if missing:
                await JSONResponse({"detail": DATABASE_OUTDATED, "code": "DATABASE_OUTDATED"}, status_code=503)(scope, receive, send)
                return
            await JSONResponse({"detail": SERVER_ERROR, "code": "SERVER_ERROR"}, status_code=500)(scope, receive, send)
