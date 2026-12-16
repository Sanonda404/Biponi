"""Migration 012 (account suspension, payment terms, dispute handling) on a REAL throwaway PostgreSQL.

Skipped unless BIPONI_PG_TEST_URL is set (see tests/pg_support.py). Proves, on disposable
data only: 012 adds its columns and changes no existing row (every account stays active,
every existing order keeps "no arrangement"); it is idempotent; its checks accept the
payment arrangements the API writes and refuse inconsistent ones; one dispute in progress
per order and person; the preflight is read-only; the rollback restores the exact 011
schema, refuses while an account is suspended, can be re-run, and 012 applies again.
Supabase is never touched.
"""

from __future__ import annotations

import psycopg
import pytest
from sqlalchemy import inspect, text
from sqlalchemy.exc import DBAPIError, IntegrityError

from tests.pg_support import (
    ADMIN_TERMS_MIGRATION,
    ADMIN_TERMS_ROLLBACK,
    MIGRATIONS,
    build_database,
    requires_postgres,
    run_sql_file,
)
from tests.test_migration_002 import BUYER, FARMER, OFFER_ACCEPTED, ORDER, _snapshot
from tests.test_migration_006 import SEED_WITH_REVIEW

pytestmark = requires_postgres

PREFLIGHT = MIGRATIONS / "012_preflight_checks.sql"
NEW_COLUMNS = {
    "users": {"account_status", "suspended_at", "suspension_reason"},
    "driver_profiles": {"verification_note"},
    "listings": {"reviewed_by", "reviewed_by_agent"},
    "offers": {"payment_terms", "advance_amount", "balance_due_date"},
    "orders": {"payment_terms", "advance_amount", "balance_due_date"},
    "disputes": {"admin_note", "resolved_by", "updated_at"},
}
DROPPED = " - ".join(f"'{c}'" for cols in NEW_COLUMNS.values() for c in sorted(cols))


@pytest.fixture
def before_012(pg_engine):
    build_database(pg_engine, SEED_WITH_REVIEW, apply_admin_terms_migration=False)
    return pg_engine


def _rows(engine) -> dict:
    with engine.connect() as conn:
        # Every column except the ones 012 adds.
        return {table: conn.execute(text(f"SELECT to_jsonb(t) - {DROPPED} FROM {table} t ORDER BY 1")).all()
                for table in NEW_COLUMNS}


def _ok(engine, sql: str, **params):
    with engine.begin() as conn:
        return conn.execute(text(sql), params)


def _fails(engine, sql: str, match: str, **params) -> None:
    with pytest.raises((IntegrityError, DBAPIError), match=match):
        with engine.begin() as conn:
            conn.execute(text(sql), params)


def _scalar(engine, sql: str, **params):
    with engine.connect() as conn:
        return conn.execute(text(sql), params).scalar_one()


def test_012_adds_its_columns_and_changes_no_row(before_012):
    rows = _rows(before_012)
    run_sql_file(before_012, ADMIN_TERMS_MIGRATION)
    inspector = inspect(before_012)
    for table, columns in NEW_COLUMNS.items():
        assert columns <= {c["name"] for c in inspector.get_columns(table)}, table
    assert _rows(before_012) == rows
    assert _scalar(before_012, "SELECT count(*) FROM users WHERE account_status <> 'active'") == 0
    assert _scalar(before_012, "SELECT count(*) FROM orders WHERE payment_terms IS NOT NULL") == 0


def test_012_is_idempotent(before_012):
    run_sql_file(before_012, ADMIN_TERMS_MIGRATION)
    snapshot = _snapshot(before_012)
    run_sql_file(before_012, ADMIN_TERMS_MIGRATION)
    assert _snapshot(before_012) == snapshot


def test_012_account_status_checks(before_012):
    run_sql_file(before_012, ADMIN_TERMS_MIGRATION)
    _ok(before_012, "UPDATE users SET account_status = 'suspended', suspended_at = now(),"
                    " suspension_reason = 'Fake listings' WHERE user_id = :u", u=FARMER)
    _fails(before_012, "UPDATE users SET account_status = 'banned' WHERE user_id = :u", "ck_users_account_status",
           u=BUYER)
    # A suspension without its reason or time is refused, and so is an active account with one.
    _fails(before_012, "UPDATE users SET account_status = 'suspended', suspended_at = now() WHERE user_id = :u",
           "ck_users_suspension", u=BUYER)
    _fails(before_012, "UPDATE users SET suspension_reason = 'x y z' WHERE user_id = :u", "ck_users_suspension",
           u=BUYER)
    _ok(before_012, "UPDATE users SET account_status = 'active', suspended_at = NULL, suspension_reason = NULL"
                    " WHERE user_id = :u", u=FARMER)


@pytest.mark.parametrize("terms, advance, due, ok", [
    ("full_advance", "1000", None, True),
    ("on_delivery", "0", None, True),
    ("on_delivery", "10", None, False),
    ("partial_on_delivery", "300", None, True),
    ("partial_on_delivery", "0", None, False),
    ("partial_due_date", "300", "2030-01-31", True),
    ("partial_due_date", "300", None, False),
    ("deferred", "0", "2030-01-31", True),
    ("deferred", "0", None, False),
    ("deferred", "50", "2030-01-31", False),
    ("interest_loan", "0", None, False),
])
def test_012_payment_terms_checks(before_012, terms, advance, due, ok):
    run_sql_file(before_012, ADMIN_TERMS_MIGRATION)
    for table, key, column in (("offers", OFFER_ACCEPTED, "offer_id"), ("orders", ORDER, "order_id")):
        sql = (f"UPDATE {table} SET payment_terms = :t, advance_amount = CAST(:a AS numeric),"
               f" balance_due_date = CAST(:d AS date) WHERE {column} = :k")
        if ok:
            _ok(before_012, sql, t=terms, a=advance, d=due, k=key)
        else:
            _fails(before_012, sql, f"ck_{table}_payment_terms", t=terms, a=advance, d=due, k=key)


def test_012_advance_never_exceeds_the_order_total(before_012):
    run_sql_file(before_012, ADMIN_TERMS_MIGRATION)
    total = _scalar(before_012, "SELECT total_amount FROM orders WHERE order_id = :o", o=ORDER)
    _fails(before_012, "UPDATE orders SET payment_terms = 'partial_on_delivery', advance_amount = :a"
                       " WHERE order_id = :o", "ck_orders_advance_le_total", a=total + 1, o=ORDER)
    # Terms come as a set: an advance without an arrangement is refused.
    _fails(before_012, "UPDATE orders SET advance_amount = 1 WHERE order_id = :o", "ck_orders_payment_terms", o=ORDER)


def test_012_one_dispute_in_progress_per_order_and_person(before_012):
    run_sql_file(before_012, ADMIN_TERMS_MIGRATION)
    insert = "INSERT INTO disputes (order_id, raised_by, reason, status) VALUES (:o, :u, 'quality', :s)"
    _ok(before_012, insert, o=ORDER, u=BUYER, s="open")
    _fails(before_012, insert, "ux_disputes_one_open_per_order_raiser", o=ORDER, u=BUYER, s="investigating")
    _ok(before_012, insert, o=ORDER, u=FARMER, s="open")          # the other party may raise their own
    _ok(before_012, insert, o=ORDER, u=BUYER, s="resolved")       # closed ones do not count
    _fails(before_012, "UPDATE disputes SET admin_note = '' WHERE raised_by = :u", "ck_disputes_admin_note", u=BUYER)


def test_preflight_is_read_only(before_012):
    snapshot, rows = _snapshot(before_012), _rows(before_012)
    run_sql_file(before_012, PREFLIGHT)
    assert _snapshot(before_012) == snapshot and _rows(before_012) == rows


def test_rollback_restores_the_011_schema_and_012_applies_again(before_012):
    before = _snapshot(before_012)
    rows = _rows(before_012)
    run_sql_file(before_012, ADMIN_TERMS_MIGRATION)
    _ok(before_012, "UPDATE orders SET payment_terms = 'on_delivery', advance_amount = 0 WHERE order_id = :o",
        o=ORDER)
    run_sql_file(before_012, ADMIN_TERMS_ROLLBACK)
    assert _snapshot(before_012) == before
    assert _rows(before_012) == rows
    run_sql_file(before_012, ADMIN_TERMS_ROLLBACK)  # safe to re-run
    assert _snapshot(before_012) == before
    run_sql_file(before_012, ADMIN_TERMS_MIGRATION)
    assert "account_status" in {c["name"] for c in inspect(before_012).get_columns("users")}


def test_rollback_refuses_while_an_account_is_suspended(before_012):
    run_sql_file(before_012, ADMIN_TERMS_MIGRATION)
    _ok(before_012, "UPDATE users SET account_status = 'suspended', suspended_at = now(),"
                    " suspension_reason = 'Fake listings' WHERE user_id = :u", u=FARMER)
    snapshot, rows = _snapshot(before_012), _rows(before_012)
    with pytest.raises(psycopg.Error, match="cannot be rolled back"):
        run_sql_file(before_012, ADMIN_TERMS_ROLLBACK)
    assert _snapshot(before_012) == snapshot and _rows(before_012) == rows
