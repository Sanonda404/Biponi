"""Migration 011 (district agents, farmer messages, listing review) on a REAL throwaway PostgreSQL.

Skipped unless BIPONI_PG_TEST_URL is set (see tests/pg_support.py). Proves, on disposable
data only: 011 adds its two tables and two listing columns and changes no existing row (an
existing listing keeps its status); it is idempotent; its constraints accept the new listing
statuses and refuse values the API never writes; an agent's district is an integer key to
districts; the preflight is read-only; the rollback restores the exact 010 schema, refuses
while a listing waits for review, can be re-run, and 011 applies again afterwards.
Supabase is never touched.
"""

from __future__ import annotations

import psycopg
import pytest
from sqlalchemy import inspect, text
from sqlalchemy.exc import DBAPIError, IntegrityError

from tests.pg_support import (
    AGENT_TABLES,
    AGENTS_MIGRATION,
    AGENTS_ROLLBACK,
    MIGRATIONS,
    build_database,
    requires_postgres,
    run_sql_file,
)
from tests.test_migration_002 import FARMER, LISTING, _snapshot
from tests.test_migration_006 import SEED_WITH_REVIEW

pytestmark = requires_postgres

PREFLIGHT = MIGRATIONS / "011_preflight_checks.sql"
AGENT = "00000000-0000-4000-8000-0000000011a1"
NEW_COLUMNS = {"reject_reason", "reviewed_at"}


@pytest.fixture
def before_011(pg_engine):
    build_database(pg_engine, SEED_WITH_REVIEW, apply_agents_migration=False)
    return pg_engine


def _rows(engine) -> dict:
    with engine.connect() as conn:
        # Every column except the ones 011 adds (NULL on every existing row).
        return {table: conn.execute(text(f"SELECT to_jsonb(t) - 'reject_reason' - 'reviewed_at' FROM {table} t"
                                         " ORDER BY 1")).all()
                for table in ("users", "listings", "orders", "districts", "crops")}


def _ok(engine, sql: str, **params):
    with engine.begin() as conn:
        return conn.execute(text(sql), params)


def _fails(engine, sql: str, match: str, **params) -> None:
    with pytest.raises((IntegrityError, DBAPIError), match=match):
        with engine.begin() as conn:
            conn.execute(text(sql), params)


def _agent(engine, agent_id=AGENT, district=10, phone="+8801700000101", uid="uid-agent-1") -> None:
    _ok(engine, "INSERT INTO district_agents (agent_id, district_id, name, phone_number, firebase_uid)"
                " VALUES (:a, :d, 'Agent', :p, :u)", a=agent_id, d=district, p=phone, u=uid)


def test_011_adds_the_agent_schema_and_changes_no_row(before_011):
    rows = _rows(before_011)
    run_sql_file(before_011, AGENTS_MIGRATION)
    inspector = inspect(before_011)
    assert AGENT_TABLES <= set(inspector.get_table_names())
    assert NEW_COLUMNS <= {c["name"] for c in inspector.get_columns("listings")}
    assert _rows(before_011) == rows
    with before_011.connect() as conn:
        assert conn.execute(text("SELECT status FROM listings WHERE listing_id = :l"), {"l": LISTING}).scalar_one() \
            == "active"  # existing listings keep their status
        district_type = conn.execute(text(
            "SELECT data_type FROM information_schema.columns"
            " WHERE table_name = 'district_agents' AND column_name = 'district_id'")).scalar_one()
        assert district_type == "integer"
        rls = dict(conn.execute(text("SELECT relname, relrowsecurity FROM pg_class WHERE relname = ANY(:t)"),
                                {"t": list(AGENT_TABLES)}).all())
        assert rls == {t: True for t in AGENT_TABLES}


def test_011_is_idempotent(before_011):
    run_sql_file(before_011, AGENTS_MIGRATION)
    snapshot = _snapshot(before_011)
    run_sql_file(before_011, AGENTS_MIGRATION)
    assert _snapshot(before_011) == snapshot


def test_011_constraints(before_011):
    run_sql_file(before_011, AGENTS_MIGRATION)
    _ok(before_011, "UPDATE listings SET status = 'pending_review' WHERE listing_id = :l", l=LISTING)
    _ok(before_011, "UPDATE listings SET status = 'rejected', reject_reason = 'Photo unclear' WHERE listing_id = :l",
        l=LISTING)
    _fails(before_011, "UPDATE listings SET status = 'approved'", "ck_listings_status")
    _fails(before_011, "UPDATE listings SET reject_reason = ''", "ck_listings_reject_reason")
    with before_011.connect() as conn:  # a new listing waits for review unless the API says otherwise
        assert "pending_review" in conn.execute(text(
            "SELECT column_default FROM information_schema.columns"
            " WHERE table_name = 'listings' AND column_name = 'status'")).scalar_one()

    _agent(before_011)
    _fails(before_011, "INSERT INTO district_agents (district_id, name, phone_number, firebase_uid)"
           " VALUES (10, 'Second', '+8801700000102', 'uid-agent-2')", "district_agents_district_id_key")
    _fails(before_011, "INSERT INTO district_agents (district_id, name, phone_number, firebase_uid)"
           " VALUES (999, 'Nowhere', '+8801700000103', 'uid-agent-3')", "foreign key")
    _fails(before_011, "INSERT INTO district_agents (district_id, name, phone_number, firebase_uid)"
           " VALUES (10, 'Dup uid', '+8801700000104', 'uid-agent-1')", "ix_district_agents_firebase_uid|district_id_key")

    _ok(before_011, "INSERT INTO farmer_messages (farmer_id, sender_user_id, district_id, agent_id, message_text)"
                    " VALUES (:f, :f, 10, :a, 'My potatoes are rotting')", f=FARMER, a=AGENT)
    _fails(before_011, "UPDATE farmer_messages SET status = 'spam'", "ck_farmer_messages_status")
    _fails(before_011, "UPDATE farmer_messages SET message_text = ''", "ck_farmer_messages_text")
    # Removing an agent keeps the farmer's messages (agent_id becomes NULL).
    _ok(before_011, "DELETE FROM district_agents WHERE agent_id = :a", a=AGENT)
    with before_011.connect() as conn:
        assert conn.execute(text("SELECT count(*) FROM farmer_messages WHERE agent_id IS NULL")).scalar_one() == 1


def test_preflight_is_read_only(before_011):
    snapshot, rows = _snapshot(before_011), _rows(before_011)
    run_sql_file(before_011, PREFLIGHT)
    assert _snapshot(before_011) == snapshot and _rows(before_011) == rows


def test_rollback_restores_the_010_schema_and_011_applies_again(before_011):
    before = _snapshot(before_011)
    rows = _rows(before_011)
    run_sql_file(before_011, AGENTS_MIGRATION)
    _agent(before_011)
    run_sql_file(before_011, AGENTS_ROLLBACK)
    assert _snapshot(before_011) == before
    assert _rows(before_011) == rows
    run_sql_file(before_011, AGENTS_ROLLBACK)  # safe to re-run
    assert _snapshot(before_011) == before
    run_sql_file(before_011, AGENTS_MIGRATION)
    assert AGENT_TABLES <= set(inspect(before_011).get_table_names())


def test_rollback_refuses_while_a_listing_waits_for_review(before_011):
    run_sql_file(before_011, AGENTS_MIGRATION)
    _ok(before_011, "UPDATE listings SET status = 'pending_review' WHERE listing_id = :l", l=LISTING)
    snapshot, rows = _snapshot(before_011), _rows(before_011)
    with pytest.raises(psycopg.Error, match="cannot be rolled back"):
        run_sql_file(before_011, AGENTS_ROLLBACK)
    assert _snapshot(before_011) == snapshot and _rows(before_011) == rows
