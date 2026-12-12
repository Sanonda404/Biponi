"""Shared helpers for the opt-in PostgreSQL tests.

Set BIPONI_PG_TEST_URL to a throwaway LOCAL database whose name ends in _test or _it:

    BIPONI_PG_TEST_URL=postgresql://postgres@127.0.0.1:54329/biponi_it

build_database() DROPS the public schema of that database and rebuilds it from the real
migrations (000 then 001), so the URL is checked before anything runs. Supabase is
never touched.

Without PostGIS on the test server, geometry/geography columns become bytea holding
WKB, and ST_AsBinary/ST_AsEWKB (what GeoAlchemy2 wraps around those columns on read)
become identity functions. Real PostGIS servers are used as they are.
"""

from __future__ import annotations

import os
import re
import struct
from pathlib import Path
from typing import Callable

import pytest
from sqlalchemy.engine import Engine, make_url

PG_URL = os.environ.get("BIPONI_PG_TEST_URL", "").strip()
MIGRATIONS = Path(__file__).resolve().parents[1] / "migrations"
INITIAL_SCHEMA = MIGRATIONS / "000_initial_schema.sql"
FIREBASE_UID_MIGRATION = MIGRATIONS / "001_add_firebase_uid_to_users.sql"

requires_postgres = pytest.mark.skipif(not PG_URL, reason="BIPONI_PG_TEST_URL not set")

_POSTGIS_SHIM = """
CREATE FUNCTION public.st_asbinary(bytea) RETURNS bytea LANGUAGE sql IMMUTABLE AS 'SELECT $1';
CREATE FUNCTION public.st_asewkb(bytea) RETURNS bytea LANGUAGE sql IMMUTABLE AS 'SELECT $1';
-- ORM inserts wrap geometry/geography values (even NULL) in these. Only NULL is supported
-- without PostGIS; seed real points with point_sql() instead.
CREATE FUNCTION public.st_geogfromtext(text) RETURNS bytea LANGUAGE plpgsql IMMUTABLE AS $$
BEGIN
    IF $1 IS NULL THEN RETURN NULL; END IF;
    RAISE EXCEPTION 'PostGIS is not installed on this test server; use point_sql() for points';
END $$;
CREATE FUNCTION public.st_geomfromewkt(text) RETURNS bytea LANGUAGE sql IMMUTABLE AS 'SELECT public.st_geogfromtext($1)';
"""


def assert_throwaway(url: str) -> None:
    parsed = make_url(url)
    if parsed.host not in {"127.0.0.1", "localhost", "::1"}:
        pytest.fail("BIPONI_PG_TEST_URL must point at a local server; these tests drop tables.")
    if not (parsed.database or "").endswith(("_test", "_it")):
        pytest.fail("BIPONI_PG_TEST_URL database name must end in _test or _it; these tests drop tables.")


def has_postgis(conn) -> bool:
    return conn.execute("SELECT 1 FROM pg_available_extensions WHERE name = 'postgis'").fetchone() is not None


def initial_schema_sql(postgis: bool) -> str:
    sql = INITIAL_SCHEMA.read_text(encoding="utf-8")
    if not postgis:
        sql = sql.replace("CREATE EXTENSION IF NOT EXISTS postgis WITH SCHEMA extensions;", "")
        sql = re.sub(r"\bgeo(?:metry|graphy)\(\w+,4326\)", "bytea", sql)
    return sql


def point_sql(lng: float, lat: float, postgis: bool) -> str:
    """SQL literal for a geography POINT, in either mode."""
    if postgis:
        return f"ST_GeogFromText('SRID=4326;POINT({lng} {lat})')"
    wkb = struct.pack("<BIdd", 1, 1, lng, lat).hex()
    return f"decode('{wkb}', 'hex')"


Seed = str | Callable[[bool], str]


def build_database(engine: Engine, seed: Seed, *, rerun_firebase_migration: bool = False) -> None:
    """Fresh schema: 000 initial schema, seed rows, then 001 (firebase_uid)."""
    assert_throwaway(engine.url.render_as_string(hide_password=False))
    raw = engine.raw_connection()
    try:
        conn = raw.driver_connection
        conn.autocommit = True
        postgis = has_postgis(conn)
        conn.execute("DROP SCHEMA public CASCADE; CREATE SCHEMA public;")
        conn.execute(initial_schema_sql(postgis))
        if not postgis:
            conn.execute(_POSTGIS_SHIM)
        conn.execute(seed(postgis) if callable(seed) else seed)
        migration = FIREBASE_UID_MIGRATION.read_text(encoding="utf-8")
        conn.execute(migration)
        if rerun_firebase_migration:
            conn.execute(migration)  # must be safe to re-run
    finally:
        raw.close()
