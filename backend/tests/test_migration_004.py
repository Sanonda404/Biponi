"""Migration 004 (driver management, transport negotiation, delivery tracking) on a REAL
throwaway PostgreSQL.

Skipped unless BIPONI_PG_TEST_URL is set (see tests/pg_support.py). Proves, on disposable
data only:
  * 000 -> ... -> 004 adds the columns, the transport_offers table, checks and indexes;
  * existing driver profiles, transport jobs and progress rows are kept unchanged (new
    columns take their defaults: drivers read as 'pending' verification);
  * 004 is idempotent; the preflight runs in a READ ONLY transaction;
  * the new checks and unique indexes reject what they should;
  * the rollback restores the exact 003 schema, keeps every pre-existing row, can be re-run,
    and 004 applies again afterwards.
Supabase is never touched.
"""

from __future__ import annotations

import pytest
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError, IntegrityError

from tests.pg_support import (
    MIGRATIONS,
    TRANSPORT_MIGRATION,
    TRANSPORT_ROLLBACK,
    _release,
    build_database,
    requires_postgres,
    run_sql_file,
)
from tests.test_migration_002 import BUYER, FARMER, ORDER, SEED, _snapshot

pytestmark = requires_postgres

PREFLIGHT = MIGRATIONS / "004_preflight_checks.sql"
DRIVER = "00000000-0000-4000-8000-0000000000e1"
JOB = "00000000-0000-4000-8000-0000000000e2"
PROGRESS = "00000000-0000-4000-8000-0000000000e3"

# Transport rows written before 004 existed (old prototype data must survive).
SEED_WITH_TRANSPORT = SEED + f"""
INSERT INTO users (user_id, phone, full_name, role) VALUES ('{DRIVER}', '+8801911999001', 'Old Driver', 'driver');
INSERT INTO driver_profiles (user_id, license_no, vehicle_type, vehicle_reg_no, capacity_kg, is_available)
    VALUES ('{DRIVER}', 'DL-OLD', 'van', 'OLD-REG-1', 800, true);
INSERT INTO transport_jobs (job_id, driver_id, agreed_fare, total_load_kg, status)
    VALUES ('{JOB}', '{DRIVER}', 1500, 300, 'assigned');
INSERT INTO transport_job_orders (job_id, order_id, pickup_sequence) VALUES ('{JOB}', '{ORDER}', 1);
INSERT INTO delivery_progress (progress_id, job_id, progress_pct, note) VALUES ('{PROGRESS}', '{JOB}', 0, 'Assigned');
"""

NEW_TABLE_COLUMNS = {
    ("driver_profiles", "verification_status"), ("driver_profiles", "verified_at"), ("driver_profiles", "last_lat"),
    ("driver_profiles", "last_lng"), ("driver_profiles", "last_located_at"), ("driver_profiles", "updated_at"),
    ("transport_jobs", "requested_by"), ("transport_jobs", "created_at"), ("transport_jobs", "pickup_date"),
    ("transport_jobs", "expected_delivery_date"), ("transport_jobs", "required_vehicle_type"),
    ("transport_jobs", "conditions"), ("transport_jobs", "accepted_offer_id"), ("transport_jobs", "assigned_at"),
    ("transport_jobs", "started_at"), ("transport_jobs", "completed_at"), ("transport_jobs", "cancelled_at"),
    ("transport_jobs", "cancelled_by"), ("transport_jobs", "cancellation_reason"),
    ("delivery_progress", "driver_id"), ("delivery_progress", "previous_pct"),
}
NEW_INDEXES = {
    "ux_transport_offers_one_pending", "ux_transport_offers_one_accepted", "ix_transport_offers_job_created",
    "ix_transport_offers_driver_created", "ux_delivery_progress_job_pct", "ix_delivery_progress_job_reported",
    "ix_transport_job_orders_order", "ix_transport_jobs_status_created", "ix_transport_jobs_driver_status",
    "ix_transport_jobs_requested_by", "ix_notifications_user_sent",
}


@pytest.fixture
def before_004(pg_engine):
    build_database(pg_engine, SEED_WITH_TRANSPORT, apply_transport_migration=False)
    return pg_engine


def _rows(engine) -> dict:
    with engine.connect() as conn:
        return {
            "driver": tuple(conn.execute(text(
                "SELECT license_no, vehicle_type, vehicle_reg_no, capacity_kg, is_available FROM driver_profiles"
                f" WHERE user_id = '{DRIVER}'")).one()),
            "job": tuple(conn.execute(text(
                f"SELECT driver_id, agreed_fare, total_load_kg, status FROM transport_jobs WHERE job_id = '{JOB}'")).one()),
            "progress": tuple(conn.execute(text(
                f"SELECT job_id, progress_pct, note FROM delivery_progress WHERE progress_id = '{PROGRESS}'")).one()),
            "orders": conn.execute(text("SELECT count(*) FROM orders")).scalar_one(),
        }


def _fails(engine, sql: str, match: str) -> None:
    with pytest.raises((IntegrityError, DBAPIError), match=match):
        with engine.begin() as conn:
            conn.execute(text(sql))


def _ok(engine, sql: str) -> None:
    with engine.begin() as conn:
        conn.execute(text(sql))


def test_004_adds_schema_and_keeps_rows(before_004):
    rows = _rows(before_004)
    run_sql_file(before_004, TRANSPORT_MIGRATION)
    assert _rows(before_004) == rows
    with before_004.connect() as conn:
        columns = {tuple(r) for r in conn.execute(text(
            "SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public'"
            " AND table_name IN ('driver_profiles', 'transport_jobs', 'delivery_progress')"))}
        offers = conn.execute(text(
            "SELECT count(*) FROM information_schema.tables WHERE table_name = 'transport_offers'")).scalar_one()
        indexes = {r[0] for r in conn.execute(text("SELECT indexname FROM pg_indexes WHERE schemaname = 'public'"))}
        driver = conn.execute(text(
            f"SELECT verification_status, last_lat, updated_at IS NOT NULL FROM driver_profiles WHERE user_id = '{DRIVER}'")).one()
        job = conn.execute(text(f"SELECT created_at IS NOT NULL, requested_by FROM transport_jobs WHERE job_id = '{JOB}'")).one()
        rls = conn.execute(text("SELECT relrowsecurity FROM pg_class WHERE relname = 'transport_offers'")).scalar_one()
    assert NEW_TABLE_COLUMNS <= columns and offers == 1
    assert NEW_INDEXES <= indexes
    assert tuple(driver) == ("pending", None, True)
    assert tuple(job) == (True, None)
    assert rls is True


def test_004_is_idempotent(before_004):
    run_sql_file(before_004, TRANSPORT_MIGRATION)
    once = _snapshot(before_004)
    run_sql_file(before_004, TRANSPORT_MIGRATION)
    assert _snapshot(before_004) == once


def test_004_checks_reject_bad_rows(before_004):
    run_sql_file(before_004, TRANSPORT_MIGRATION)
    engine = before_004
    _fails(engine, f"UPDATE driver_profiles SET verification_status = 'approved' WHERE user_id = '{DRIVER}'",
           "ck_driver_profiles_verification_status")
    _fails(engine, f"UPDATE driver_profiles SET last_lat = 24 WHERE user_id = '{DRIVER}'", "ck_driver_profiles_last_location")
    _ok(engine, f"UPDATE driver_profiles SET last_lat = 24, last_lng = 90, last_located_at = now() WHERE user_id = '{DRIVER}'")
    _fails(engine, f"UPDATE transport_jobs SET status = 'cancelled' WHERE job_id = '{JOB}'",
           "ck_transport_jobs_cancelled_at_matches_status")
    _fails(engine, f"UPDATE transport_jobs SET pickup_date = '2026-12-20', expected_delivery_date = '2026-12-19'"
                   f" WHERE job_id = '{JOB}'", "ck_transport_jobs_dates")
    _fails(engine, f"UPDATE transport_jobs SET required_vehicle_type = 'bicycle' WHERE job_id = '{JOB}'",
           "ck_transport_jobs_required_vehicle_type")
    offer = ("INSERT INTO transport_offers (job_id, driver_id, proposed_by, fare, status) VALUES"
             f" ('{JOB}', '{DRIVER}', '{DRIVER}', {{fare}}, '{{status}}')")
    _fails(engine, offer.format(fare=0, status="pending"), "ck_transport_offers_fare")
    _fails(engine, offer.format(fare=10, status="maybe"), "ck_transport_offers_status")
    _ok(engine, offer.format(fare=10, status="pending"))
    _fails(engine, offer.format(fare=11, status="pending"), "ux_transport_offers_one_pending")
    _ok(engine, offer.format(fare=12, status="accepted"))
    _fails(engine, offer.format(fare=13, status="accepted"), "ux_transport_offers_one_accepted")
    _fails(engine, f"INSERT INTO delivery_progress (job_id, progress_pct) VALUES ('{JOB}', 0)", "ux_delivery_progress_job_pct")
    _fails(engine, f"INSERT INTO delivery_progress (job_id, progress_pct, previous_pct) VALUES ('{JOB}', 25, 50)",
           "ck_delivery_progress_previous_pct")
    _ok(engine, f"INSERT INTO delivery_progress (job_id, progress_pct, previous_pct, driver_id)"
                f" VALUES ('{JOB}', 25, 0, '{DRIVER}')")
    # the order is still protected by its own rules
    _fails(engine, f"DELETE FROM orders WHERE order_id = '{ORDER}'", "transport_job_orders")


def test_preflight_runs_read_only(before_004):
    sql = PREFLIGHT.read_text(encoding="utf-8")
    assert sql.count("SELECT") >= 6

    def run_read_only():
        raw = before_004.raw_connection()
        try:
            conn = raw.driver_connection
            conn.autocommit = True
            conn.execute("BEGIN READ ONLY;" + sql + "\nCOMMIT;")  # any write would fail here
        finally:
            _release(raw)

    snapshot = _snapshot(before_004)
    run_read_only()
    assert _snapshot(before_004) == snapshot
    run_sql_file(before_004, TRANSPORT_MIGRATION)
    run_read_only()


def test_rollback_restores_003_and_can_reapply(before_004):
    before = _snapshot(before_004)
    rows = _rows(before_004)
    run_sql_file(before_004, TRANSPORT_MIGRATION)
    _ok(before_004, "INSERT INTO transport_offers (job_id, driver_id, proposed_by, fare)"
                    f" VALUES ('{JOB}', '{DRIVER}', '{DRIVER}', 900)")
    run_sql_file(before_004, TRANSPORT_ROLLBACK)
    assert _snapshot(before_004) == before
    assert _rows(before_004) == rows
    run_sql_file(before_004, TRANSPORT_ROLLBACK)  # safe to re-run
    assert _snapshot(before_004) == before
    run_sql_file(before_004, TRANSPORT_MIGRATION)
    with before_004.connect() as conn:
        assert conn.execute(text("SELECT count(*) FROM transport_offers")).scalar_one() == 0


def test_buyer_and_farmer_ids_unchanged(before_004):
    run_sql_file(before_004, TRANSPORT_MIGRATION)
    with before_004.connect() as conn:
        order = conn.execute(text(f"SELECT buyer_id::text, farmer_id::text, status FROM orders WHERE order_id = '{ORDER}'")).one()
    assert tuple(order)[:2] == (BUYER, FARMER)
