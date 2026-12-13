"""Migration 005 (agricultural intelligence and live tracking) on a REAL throwaway PostgreSQL.

Skipped unless BIPONI_PG_TEST_URL is set (see tests/pg_support.py). Proves, on disposable
data only: 005 adds its four tables and five indexes and changes no existing row; it is
idempotent; its checks reject bad rows; the preflight is read-only; the rollback restores
the exact 004 schema, keeps every row, can be re-run, and 005 applies again afterwards.
Supabase is never touched.
"""

from __future__ import annotations

import pytest
from sqlalchemy import inspect, text
from sqlalchemy.exc import DBAPIError, IntegrityError

from tests.pg_support import (
    INTELLIGENCE_MIGRATION,
    INTELLIGENCE_ROLLBACK,
    MIGRATIONS,
    _release,
    build_database,
    requires_postgres,
    run_sql_file,
)
from tests.test_migration_002 import _snapshot
from tests.test_migration_004 import DRIVER, JOB, SEED_WITH_TRANSPORT

pytestmark = requires_postgres

PREFLIGHT = MIGRATIONS / "005_preflight_checks.sql"
NEW_TABLES = {"agri_data_sources", "historical_crop_production", "delivery_tracking", "driver_location_pings"}
NEW_INDEXES = {"ix_listings_crop_status", "ix_listings_union", "ix_orders_status_confirmed",
               "ix_unions_upazila", "ix_upazilas_district"}
SHA = "a" * 64


@pytest.fixture
def before_005(pg_engine):
    build_database(pg_engine, SEED_WITH_TRANSPORT, apply_intelligence_migration=False)
    return pg_engine


def _rows(engine) -> dict:
    with engine.connect() as conn:
        return {
            table: conn.execute(text(f"SELECT * FROM {table} ORDER BY 1")).all()
            for table in ("users", "listings", "orders", "transport_jobs", "driver_profiles", "districts", "crops")
        }


def _fails(engine, sql: str, match: str) -> None:
    with pytest.raises((IntegrityError, DBAPIError), match=match):
        with engine.begin() as conn:
            conn.execute(text(sql))


def _ok(engine, sql: str) -> None:
    with engine.begin() as conn:
        conn.execute(text(sql))


def _seed_source(engine) -> None:
    _ok(engine, "INSERT INTO agri_data_sources (source_key, title, publisher, publication_year, reference_period,"
                " geographic_level, file_sha256) VALUES ('test-source', 'Test table', 'Test publisher', 2024,"
                f" '2023-24', 'district', '{SHA}')")


def test_005_adds_tables_and_keeps_rows(before_005):
    rows = _rows(before_005)
    run_sql_file(before_005, INTELLIGENCE_MIGRATION)
    inspector = inspect(before_005)
    assert NEW_TABLES <= set(inspector.get_table_names())
    indexes = {i["name"] for t in ("listings", "orders", "unions", "upazilas") for i in inspector.get_indexes(t)}
    assert NEW_INDEXES <= indexes
    assert _rows(before_005) == rows
    with before_005.connect() as conn:
        for table in NEW_TABLES:
            assert conn.execute(text(f"SELECT count(*) FROM {table}")).scalar_one() == 0  # nothing is seeded


def test_005_is_idempotent(before_005):
    run_sql_file(before_005, INTELLIGENCE_MIGRATION)
    snapshot = _snapshot(before_005)
    run_sql_file(before_005, INTELLIGENCE_MIGRATION)
    assert _snapshot(before_005) == snapshot


def test_005_checks_reject_bad_rows(before_005):
    run_sql_file(before_005, INTELLIGENCE_MIGRATION)
    _fails(before_005, "INSERT INTO agri_data_sources (source_key, title, publisher, publication_year,"
                       " reference_period, geographic_level, file_sha256) VALUES ('x-1', 't', 'p', 2024, '2023/24',"
                       f" 'district', '{SHA}')", "ck_agri_data_sources_period")
    _fails(before_005, "INSERT INTO agri_data_sources (source_key, title, publisher, publication_year,"
                       " reference_period, geographic_level, file_sha256) VALUES ('x-2', 't', 'p', 2024, '2024',"
                       f" 'union', '{SHA}')", "ck_agri_data_sources_level")
    _seed_source(before_005)
    _fails(before_005, "INSERT INTO agri_data_sources (source_key, title, publisher, publication_year,"
                       " reference_period, geographic_level, file_sha256) VALUES ('test-source', 't', 'p', 2024,"
                       f" '2024', 'district', '{SHA}')", "uq_agri_data_sources_key")
    district, crop = 1, 1
    with before_005.connect() as conn:
        district = conn.execute(text("SELECT min(district_id) FROM districts")).scalar_one()
        crop = conn.execute(text("SELECT min(crop_id) FROM crops")).scalar_one()
    insert = ("INSERT INTO historical_crop_production (source_id, crop_id, district_id, reference_period, season,"
              " production_tonnes) SELECT source_id, {crop}, {district}, '2023-24', '{season}', {tonnes}"
              " FROM agri_data_sources WHERE source_key = 'test-source'")
    _fails(before_005, insert.format(crop=crop, district=district, season="all", tonnes=-1),
           "ck_historical_crop_production_tonnes")
    _fails(before_005, insert.format(crop=crop, district=district, season="Aman!", tonnes=1),
           "ck_historical_crop_production_season")
    _ok(before_005, insert.format(crop=crop, district=district, season="all", tonnes=10))
    _fails(before_005, insert.format(crop=crop, district=district, season="all", tonnes=11),
           "uq_historical_crop_production")
    _fails(before_005, "INSERT INTO delivery_tracking (job_id, driver_id, status, consent_at)"
                       f" VALUES ('{JOB}', '{DRIVER}', 'watching', now())", "ck_delivery_tracking_status")
    _fails(before_005, "INSERT INTO delivery_tracking (job_id, driver_id, status, consent_at)"
                       f" VALUES ('{JOB}', '{DRIVER}', 'stopped', now())", "ck_delivery_tracking_stopped")
    _fails(before_005, "INSERT INTO delivery_tracking (job_id, driver_id, status, consent_at, last_lat)"
                       f" VALUES ('{JOB}', '{DRIVER}', 'active', now(), 24.1)", "ck_delivery_tracking_last_location")
    _fails(before_005, "INSERT INTO driver_location_pings (job_id, driver_id, lat, lng)"
                       f" VALUES ('{JOB}', '{DRIVER}', 95, 90)", "ck_driver_location_pings_position")
    _ok(before_005, "INSERT INTO delivery_tracking (job_id, driver_id, status, consent_at)"
                    f" VALUES ('{JOB}', '{DRIVER}', 'active', now())")


def test_preflight_runs_read_only(before_005):
    sql = PREFLIGHT.read_text(encoding="utf-8")
    assert sql.count("SELECT") >= 5

    def run_read_only():
        raw = before_005.raw_connection()
        try:
            conn = raw.driver_connection
            conn.autocommit = True
            conn.execute("BEGIN READ ONLY;" + sql + "\nCOMMIT;")
        finally:
            _release(raw)

    snapshot = _snapshot(before_005)
    run_read_only()
    assert _snapshot(before_005) == snapshot
    run_sql_file(before_005, INTELLIGENCE_MIGRATION)
    run_read_only()


def test_rollback_restores_004_and_can_reapply(before_005):
    before = _snapshot(before_005)
    rows = _rows(before_005)
    run_sql_file(before_005, INTELLIGENCE_MIGRATION)
    _seed_source(before_005)
    _ok(before_005, "INSERT INTO delivery_tracking (job_id, driver_id, status, consent_at)"
                    f" VALUES ('{JOB}', '{DRIVER}', 'active', now())")
    run_sql_file(before_005, INTELLIGENCE_ROLLBACK)
    assert _snapshot(before_005) == before
    assert _rows(before_005) == rows
    run_sql_file(before_005, INTELLIGENCE_ROLLBACK)  # safe to re-run
    assert _snapshot(before_005) == before
    run_sql_file(before_005, INTELLIGENCE_MIGRATION)
    with before_005.connect() as conn:
        assert conn.execute(text("SELECT count(*) FROM agri_data_sources")).scalar_one() == 0
