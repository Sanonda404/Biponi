"""Migration 014 (agent invitations, one active agent per district, delivery handover) on a REAL
throwaway PostgreSQL (opt-in, BIPONI_PG_TEST_URL). Proves, on disposable data only: 014
changes no existing row except giving jobs under way a handover code; it can be re-run; the
database enforces its rules; the preflight is read-only; the rollback refuses while it would
lose an invited agent or a second agent row, and otherwise restores the 013 shape.
"""

from __future__ import annotations

import psycopg
import pytest
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError

from tests.pg_support import (
    HANDOVER_MIGRATION,
    HANDOVER_ROLLBACK,
    MIGRATIONS,
    build_database,
    requires_postgres,
    run_sql_file,
)
from tests.test_transport_postgres import BUYER, seed

pytestmark = requires_postgres

PREFLIGHT = MIGRATIONS / "014_preflight_checks.sql"


def one(engine, sql, **params):
    with engine.connect() as conn:
        return conn.execute(text(sql), params).scalar()


def add_job(engine, status):
    with engine.begin() as conn:
        return conn.execute(text("INSERT INTO transport_jobs (status, requested_by)"
                                 " VALUES (:s, CAST(:b AS uuid)) RETURNING job_id"),
                            {"s": status, "b": BUYER}).scalar()


@pytest.fixture
def before_014(pg_engine):
    build_database(pg_engine, seed, apply_handover_migration=False)
    with pg_engine.begin() as conn:
        conn.execute(text("INSERT INTO district_agents (district_id, name, phone_number, firebase_uid)"
                          " SELECT district_id, 'Agent', '+8801311000077', 'uid-agent' FROM districts LIMIT 1"))
    return pg_engine


def test_014_applies_twice_backfills_codes_and_enforces_its_rules(before_014):
    engine = before_014
    assigned, started, finished = add_job(engine, "assigned"), add_job(engine, "in_progress"), add_job(engine, "completed")
    agents_before = one(engine, "SELECT count(*) FROM district_agents")
    run_sql_file(engine, PREFLIGHT)  # read-only
    run_sql_file(engine, HANDOVER_MIGRATION)
    run_sql_file(engine, HANDOVER_MIGRATION)  # safe to re-run
    assert one(engine, "SELECT count(*) FROM district_agents") == agents_before
    with engine.connect() as conn:  # closed at once: an open transaction would block the next test's reset
        codes = {str(r[0]): r[1] for r in conn.execute(text("SELECT job_id, code FROM delivery_handovers"))}
    assert set(codes) == {str(assigned), str(started)} and str(finished) not in codes
    assert all(len(c) == 6 and c.isdigit() for c in codes.values())
    # Invitations: an agent without a Firebase UID; one ACTIVE agent per district.
    district = one(engine, "SELECT district_id FROM district_agents LIMIT 1")
    with engine.begin() as conn:
        conn.execute(text("UPDATE district_agents SET is_active = false"))
        conn.execute(text("INSERT INTO district_agents (district_id, name, phone_number)"
                          " VALUES (:d, 'Invited', '+8801311000079')"), {"d": district})
    with pytest.raises(IntegrityError):
        with engine.begin() as conn:
            conn.execute(text("UPDATE district_agents SET is_active = true"))
    # Handover rows are checked by the database too.
    for bad in ("12345", "abcdef"):
        with pytest.raises(IntegrityError):
            with engine.begin() as conn:
                conn.execute(text("UPDATE delivery_handovers SET code = :c WHERE job_id = CAST(:j AS uuid)"),
                             {"c": bad, "j": assigned})
    with pytest.raises(IntegrityError):
        with engine.begin() as conn:  # a confirmation needs both when and how
            conn.execute(text("UPDATE delivery_handovers SET confirmed_at = now() WHERE job_id = CAST(:j AS uuid)"),
                         {"j": assigned})


def test_014_rollback_refuses_to_lose_data_and_then_restores_013(before_014):
    engine = before_014
    run_sql_file(engine, HANDOVER_MIGRATION)
    district = one(engine, "SELECT district_id FROM district_agents LIMIT 1")
    with engine.begin() as conn:
        conn.execute(text("INSERT INTO district_agents (district_id, name, phone_number, is_active)"
                          " VALUES (:d, 'Invited', '+8801311000079', false)"), {"d": district})
    with pytest.raises(psycopg.errors.RaiseException, match="not signed in yet"):
        run_sql_file(engine, HANDOVER_ROLLBACK)
    assert one(engine, "SELECT to_regclass('delivery_handovers') IS NOT NULL") is True
    with engine.begin() as conn:
        conn.execute(text("UPDATE district_agents SET firebase_uid = 'uid-invited' WHERE firebase_uid IS NULL"))
    with pytest.raises(psycopg.errors.RaiseException, match="more than one agent row"):
        run_sql_file(engine, HANDOVER_ROLLBACK)
    with engine.begin() as conn:
        conn.execute(text("DELETE FROM district_agents WHERE phone_number = '+8801311000079'"))
    run_sql_file(engine, HANDOVER_ROLLBACK)
    run_sql_file(engine, HANDOVER_ROLLBACK)  # safe to re-run
    assert one(engine, "SELECT to_regclass('delivery_handovers') IS NULL") is True
    assert one(engine, "SELECT is_nullable FROM information_schema.columns WHERE table_name = 'district_agents'"
                       " AND column_name = 'firebase_uid'") == "NO"
    assert one(engine, "SELECT count(*) FROM pg_constraint WHERE conname = 'district_agents_district_id_key'") == 1
    run_sql_file(engine, HANDOVER_MIGRATION)  # and 014 applies again afterwards
    assert one(engine, "SELECT to_regclass('delivery_handovers') IS NOT NULL") is True
