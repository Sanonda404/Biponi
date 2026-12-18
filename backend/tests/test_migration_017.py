"""Migration 017 (individual farmers and registered farms, district-agent verification) on a
REAL throwaway PostgreSQL (opt-in, BIPONI_PG_TEST_URL).

Proves, on disposable data only: existing accounts are untouched (users rows hash the same),
existing farmers become individual farmers whose verification status matches is_verified;
the migration can be re-run; the database enforces the farm fields, statuses, private
storage keys and the append-only history; the preflight is read-only; the rollback refuses
while it would lose records and otherwise restores the 016 shape.
"""

from __future__ import annotations

import psycopg
import pytest
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError, IntegrityError

from tests.pg_support import (
    MIGRATIONS,
    VERIFICATION_MIGRATION,
    VERIFICATION_ROLLBACK,
    build_database,
    requires_postgres,
    run_sql_file,
)
from tests.test_transport_postgres import FARMER, seed

pytestmark = requires_postgres

PREFLIGHT = MIGRATIONS / "017_preflight_checks.sql"
NEW_FARMER = "30000000-0000-4000-8000-0000000000f1"
USERS_HASH = "SELECT md5(string_agg(u::text, ',' ORDER BY user_id)) FROM users u"


def one(engine, sql, **params):
    with engine.connect() as conn:
        return conn.execute(text(sql), params).scalar()


def run(engine, sql, **params):
    with engine.begin() as conn:
        conn.execute(text(sql), params)


def columns(engine, table):
    with engine.connect() as conn:
        return {r[0] for r in conn.execute(text(
            "SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = :t"),
            {"t": table})}


@pytest.fixture
def before_017(pg_engine):
    build_database(pg_engine, seed, apply_verification_migration=False)
    # an existing farmer who was never verified, with a profile
    run(pg_engine, "INSERT INTO users (user_id, phone, full_name, role, union_id, is_verified)"
                   " VALUES (:id, '+8801700000999', 'Abdul Karim', 'farmer', 1001, false)", id=NEW_FARMER)
    run(pg_engine, "INSERT INTO farmer_profiles (user_id, land_size_decimal) VALUES (:id, 33)", id=NEW_FARMER)
    return pg_engine


def test_017_keeps_every_account_and_starts_each_farmer_in_the_right_state(before_017):
    engine = before_017
    users_before = one(engine, USERS_HASH)
    run_sql_file(engine, PREFLIGHT)  # read-only
    assert one(engine, USERS_HASH) == users_before
    run_sql_file(engine, VERIFICATION_MIGRATION)
    run_sql_file(engine, VERIFICATION_MIGRATION)  # safe to re-run
    assert one(engine, USERS_HASH) == users_before, "no account row changed"
    assert one(engine, "SELECT verification_status FROM farmer_profiles WHERE user_id = :id", id=FARMER) == "verified"
    assert one(engine, "SELECT verification_status FROM farmer_profiles WHERE user_id = :id", id=NEW_FARMER) == "pending"
    assert one(engine, "SELECT count(*) FROM farmer_profiles WHERE seller_type <> 'individual'") == 0
    assert one(engine, "SELECT land_size_decimal FROM farmer_profiles WHERE user_id = :id", id=NEW_FARMER) == 33


def test_017_enforces_farm_fields_statuses_keys_and_history(before_017):
    engine = before_017
    run_sql_file(engine, VERIFICATION_MIGRATION)
    with pytest.raises(IntegrityError):  # a farm needs its name, type and address
        run(engine, "UPDATE farmer_profiles SET seller_type = 'farm' WHERE user_id = :id", id=NEW_FARMER)
    run(engine, "UPDATE farmer_profiles SET seller_type = 'farm', farm_name = 'Green Valley Poultry',"
                " farm_type = 'poultry', farm_address = 'Village Road 4' WHERE user_id = :id", id=NEW_FARMER)
    with pytest.raises(IntegrityError):
        run(engine, "UPDATE farmer_profiles SET farm_type = 'cattle_feedlot' WHERE user_id = :id", id=NEW_FARMER)
    with pytest.raises(IntegrityError):
        run(engine, "UPDATE farmer_profiles SET verification_status = 'approved' WHERE user_id = :id", id=NEW_FARMER)
    with pytest.raises(IntegrityError):  # documents live under the private prefix only
        run(engine, "INSERT INTO verification_documents (user_id, kind, storage_key, mime_type, size_bytes)"
                    " VALUES (:id, 'certificate', 'media/2026/12/' || repeat('a', 32) || '.pdf', 'application/pdf', 10)",
            id=NEW_FARMER)
    with pytest.raises(IntegrityError):
        run(engine, "INSERT INTO verification_documents (user_id, kind, storage_key, mime_type, size_bytes)"
                    " VALUES (:id, 'certificate', 'verification/2026/12/' || repeat('a', 32) || '.html', 'text/html', 10)",
            id=NEW_FARMER)
    run(engine, "INSERT INTO verification_events (user_id, action, to_status, actor_role) VALUES (:id, 'submitted', 'pending', 'applicant')",
        id=NEW_FARMER)
    with pytest.raises(DBAPIError, match="append-only"):
        run(engine, "UPDATE verification_events SET note = 'changed' WHERE user_id = :id", id=NEW_FARMER)
    with pytest.raises(IntegrityError):
        run(engine, "INSERT INTO farm_registrations (user_id, kind, number, issued_on, expires_on)"
                    " VALUES (:id, 'dls_farm', 'DLS-1', '2026-06-01', '2025-06-01')", id=NEW_FARMER)


def test_017_rollback_refuses_while_records_exist_then_restores_016(before_017):
    engine = before_017
    run_sql_file(engine, VERIFICATION_MIGRATION)
    run(engine, "INSERT INTO farm_registrations (user_id, kind, number) VALUES (:id, 'trade_licence', 'TL-42')", id=NEW_FARMER)
    with pytest.raises(psycopg.errors.RaiseException, match="registration numbers"):
        run_sql_file(engine, VERIFICATION_ROLLBACK)
    run(engine, "DELETE FROM farm_registrations")
    run(engine, "INSERT INTO verification_events (user_id, action, from_status, to_status, actor_role)"
                " VALUES (:id, 'approved', 'pending', 'verified', 'agent')", id=NEW_FARMER)
    with pytest.raises(psycopg.errors.RaiseException, match="decisions"):
        run_sql_file(engine, VERIFICATION_ROLLBACK)
    run(engine, "DELETE FROM verification_events")
    run_sql_file(engine, VERIFICATION_ROLLBACK)
    run_sql_file(engine, VERIFICATION_ROLLBACK)  # safe to re-run
    assert "seller_type" not in columns(engine, "farmer_profiles")
    assert one(engine, "SELECT to_regclass('public.verification_events')") is None
    assert one(engine, "SELECT is_verified FROM users WHERE user_id = :id", id=FARMER) is True
