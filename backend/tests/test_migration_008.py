"""Migration 008 (the "Arrived at pickup" delivery milestone) on a REAL throwaway PostgreSQL.

Skipped unless BIPONI_PG_TEST_URL is set (see tests/pg_support.py). Proves, on disposable
data only: 008 changes nothing but the two milestone CHECK constraints of delivery_progress,
which then accept 10 and still reject anything else or a step backwards; it is idempotent;
the preflight is read-only; the rollback restores the exact 007 schema, can be re-run, and
refuses (changing nothing) once a delivery has recorded milestone 10. Supabase is never touched.
"""

from __future__ import annotations

import uuid

import psycopg
import pytest
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError

from tests.pg_support import (
    MIGRATIONS,
    PICKUP_ARRIVAL_MIGRATION,
    PICKUP_ARRIVAL_ROLLBACK,
    build_database,
    requires_postgres,
    run_sql_file,
)
from tests.test_migration_002 import _snapshot
from tests.test_migration_006 import SEED_WITH_REVIEW

pytestmark = requires_postgres

PREFLIGHT = MIGRATIONS / "008_preflight_checks.sql"
CHANGED = {"ck_delivery_progress_progress_pct", "ck_delivery_progress_previous_pct"}


@pytest.fixture
def before_008(pg_engine):
    build_database(pg_engine, SEED_WITH_REVIEW, apply_pickup_arrival_migration=False)
    return pg_engine


def _constraints(snapshot: dict) -> dict:
    return {(table, name): definition for table, name, definition in snapshot["constraints"]}


def _progress(engine, pct: int | None, previous: int | None) -> None:
    """Insert one milestone row; foreign keys are off for this session only (CHECKs still apply)."""
    with engine.begin() as conn:
        conn.execute(text("SET LOCAL session_replication_role = replica"))
        conn.execute(
            text("INSERT INTO delivery_progress (job_id, progress_pct, previous_pct) VALUES (:j, :p, :q)"),
            {"j": str(uuid.uuid4()), "p": pct, "q": previous},
        )


def test_008_widens_only_the_milestone_constraints(before_008):
    before = _snapshot(before_008)
    run_sql_file(before_008, PICKUP_ARRIVAL_MIGRATION)
    after = _snapshot(before_008)
    assert after["columns"] == before["columns"] and after["indexes"] == before["indexes"]
    old, new = _constraints(before), _constraints(after)
    assert old.keys() == new.keys()
    assert {name for (_t, name) in old if old[(_t, name)] != new[(_t, name)]} == CHANGED
    assert "10" in new[("delivery_progress", "ck_delivery_progress_progress_pct")]
    run_sql_file(before_008, PICKUP_ARRIVAL_MIGRATION)  # safe to re-run
    assert _snapshot(before_008) == after


def test_008_accepts_the_new_step_and_nothing_else(before_008):
    with pytest.raises(IntegrityError):
        _progress(before_008, 10, 0)  # before 008
    run_sql_file(before_008, PICKUP_ARRIVAL_MIGRATION)
    _progress(before_008, 10, 0)
    _progress(before_008, 25, 10)
    for pct, previous in ((30, 25), (5, 10), (10, 25), (10, 10)):
        with pytest.raises(IntegrityError):
            _progress(before_008, pct, previous)


def test_preflight_is_read_only(before_008):
    before = _snapshot(before_008)
    run_sql_file(before_008, PREFLIGHT)
    assert _snapshot(before_008) == before


def test_rollback_restores_007_and_refuses_once_the_step_is_used(before_008):
    original = _snapshot(before_008)
    run_sql_file(before_008, PICKUP_ARRIVAL_MIGRATION)
    _progress(before_008, 0, None)
    run_sql_file(before_008, PICKUP_ARRIVAL_ROLLBACK)
    assert _snapshot(before_008) == original
    run_sql_file(before_008, PICKUP_ARRIVAL_ROLLBACK)  # safe to re-run
    assert _snapshot(before_008) == original

    run_sql_file(before_008, PICKUP_ARRIVAL_MIGRATION)
    applied = _snapshot(before_008)
    _progress(before_008, 10, 0)
    with pytest.raises(psycopg.Error, match="Rollback of 008 stopped"):
        run_sql_file(before_008, PICKUP_ARRIVAL_ROLLBACK)
    assert _snapshot(before_008) == applied
    with before_008.connect() as conn:
        assert conn.execute(text("SELECT count(*) FROM delivery_progress WHERE progress_pct = 10")).scalar_one() == 1
