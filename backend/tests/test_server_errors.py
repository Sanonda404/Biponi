"""Unexpected server errors reach the browser as readable JSON 500s (no database needed).

Before UnhandledErrorMiddleware, Starlette answered uncaught exceptions outside CORSMiddleware:
the 500 had no Access-Control-Allow-Origin, so browsers hid it and the app said "Cannot reach
the Biponi server" (the agricultural-intelligence page against a database without migration 005).
"""

from __future__ import annotations

from fastapi.testclient import TestClient

from src.core.config import get_config
from src.core.database import get_db
from sqlalchemy.exc import IntegrityError, OperationalError, ProgrammingError

from src.core.errors import (
    DATABASE_OUTDATED,
    DATABASE_UNAVAILABLE,
    SERVER_ERROR,
    database_unreachable,
    missing_schema_object,
)
from src.main import app
from tests.conftest import bearer


def _broken_database():
    raise RuntimeError("relation official_production_stats does not exist")
    yield  # pragma: no cover - makes this a generator dependency like get_db


def test_unexpected_errors_keep_cors_headers_and_hide_details(fake_verifier):
    origin = get_config().CORS_ORIGINS[0]
    app.dependency_overrides[get_db] = _broken_database
    try:
        client = TestClient(app, raise_server_exceptions=False)
        response = client.get("/api/trade/summary", headers={**bearer("buyer-token"), "Origin": origin})
    finally:
        app.dependency_overrides.pop(get_db, None)
    assert response.status_code == 500
    assert response.headers.get("access-control-allow-origin") == origin
    assert response.json() == {"detail": SERVER_ERROR, "code": "SERVER_ERROR"}
    assert "official_production_stats" not in response.text


def test_handled_errors_are_unchanged(client):
    response = client.get("/api/trade/summary")  # no token
    assert response.status_code == 401
    assert client.get("/health").json() == {"status": "ok"}


class _PgError(Exception):
    """Stands in for a psycopg error: only its SQLSTATE matters here."""

    def __init__(self, sqlstate: str, message: str):
        super().__init__(message)
        self.sqlstate = sqlstate


def _missing_column():
    # What an INSERT into driver_profiles raises when migration 004 has not been applied.
    raise ProgrammingError(
        "INSERT INTO driver_profiles ...", {},
        _PgError("42703", 'column "verified_at" of relation "driver_profiles" does not exist'),
    )
    yield  # pragma: no cover


def test_schema_behind_the_code_is_a_clear_503_not_a_generic_500(fake_verifier, caplog):
    origin = get_config().CORS_ORIGINS[0]
    app.dependency_overrides[get_db] = _missing_column
    try:
        client = TestClient(app, raise_server_exceptions=False)
        response = client.get("/api/trade/summary", headers={**bearer("buyer-token"), "Origin": origin})
    finally:
        app.dependency_overrides.pop(get_db, None)
    assert response.status_code == 503
    assert response.headers.get("access-control-allow-origin") == origin
    assert response.json() == {"detail": DATABASE_OUTDATED, "code": "DATABASE_OUTDATED"}
    assert "verified_at" not in response.text  # schema details stay in the server log
    assert "missing column" in caplog.text and "verified_at" in caplog.text


def test_only_missing_objects_count_as_an_outdated_schema():
    def wrapped(cls, state):
        return cls("SQL", {}, _PgError(state, "x"))

    assert missing_schema_object(wrapped(ProgrammingError, "42703")) == "column"
    assert missing_schema_object(wrapped(ProgrammingError, "42P01")) == "table"
    assert missing_schema_object(wrapped(ProgrammingError, "42883")) is None  # often a query bug
    assert missing_schema_object(wrapped(IntegrityError, "23505")) is None  # duplicates are 409s
    assert missing_schema_object(RuntimeError("boom")) is None


def _database_down():
    # What the first query raises when PostgreSQL refuses the connection (no SQLSTATE).
    raise OperationalError("SELECT 1", {}, _PgError("", "connection refused"))
    yield  # pragma: no cover


def test_an_unreachable_database_is_a_temporary_503(fake_verifier, caplog):
    origin = get_config().CORS_ORIGINS[0]
    app.dependency_overrides[get_db] = _database_down
    try:
        client = TestClient(app, raise_server_exceptions=False)
        response = client.get("/api/trade/summary", headers={**bearer("buyer-token"), "Origin": origin})
    finally:
        app.dependency_overrides.pop(get_db, None)
    assert response.status_code == 503
    assert response.headers.get("access-control-allow-origin") == origin
    assert response.json() == {"detail": DATABASE_UNAVAILABLE, "code": "DATABASE_UNAVAILABLE"}
    assert "refused" not in response.text
    assert "Database unavailable" in caplog.text


def test_only_connection_failures_count_as_an_unreachable_database():
    def wrapped(cls, state):
        return cls("SQL", {}, _PgError(state, "x"))

    assert database_unreachable(wrapped(OperationalError, "08006"))  # connection failure
    assert database_unreachable(wrapped(OperationalError, "53300"))  # too many connections
    assert database_unreachable(wrapped(OperationalError, "57P01"))  # server shutting down
    assert database_unreachable(wrapped(OperationalError, ""))  # never connected
    assert not database_unreachable(wrapped(OperationalError, "57014"))  # a cancelled (slow) query
    assert not database_unreachable(wrapped(ProgrammingError, "42703"))
    assert not database_unreachable(wrapped(IntegrityError, "23505"))
    assert not database_unreachable(RuntimeError("boom"))
