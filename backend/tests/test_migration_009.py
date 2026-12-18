"""Migration 009 (payments, COD, ledger, payouts) on a REAL throwaway PostgreSQL.

Skipped unless BIPONI_PG_TEST_URL is set (see tests/pg_support.py). Proves, on disposable
data only: 009 adds its tables, indexes, triggers and the one starting policy row, and
changes no existing row (orders, the legacy payments / fee_ledger tables); it is
idempotent; its constraints refuse inconsistent money rows; the preflight is read-only; the
rollback restores the exact 008 schema, keeps every other row, can be re-run, and 009
applies again afterwards. Supabase is never touched.
"""

from __future__ import annotations

import pytest
from sqlalchemy import inspect, text
from sqlalchemy.exc import DBAPIError, IntegrityError

from tests.pg_support import (
    ADMIN_TERMS_MIGRATION,
    AGENT_TABLES,
    AGENTS_MIGRATION,
    BUY_REQUEST_TABLES,
    BUY_REQUESTS_MIGRATION,
    MEDIA_COLUMNS,
    MEDIA_MIGRATION,
    MEDIA_TABLES,
    HANDOVER_MIGRATION,
    HANDOVER_TABLES,
    BUY_REQUEST_UNIT_MIGRATION,
    LATER_COLUMNS,
    PRODUCT_CATEGORIES_MIGRATION,
    VERIFICATION_MIGRATION,
    VERIFICATION_TABLES,
    MIGRATIONS,
    PAYMENT_TABLES,
    PAYMENTS_MIGRATION,
    PAYMENTS_ROLLBACK,
    build_database,
    requires_postgres,
    run_sql_file,
)
from tests.test_migration_002 import BUYER, FARMER, ORDER, _snapshot
from tests.test_migration_006 import SEED_WITH_REVIEW
from tests.test_migration_012 import NEW_COLUMNS as COLUMNS_012

pytestmark = requires_postgres

PREFLIGHT = MIGRATIONS / "009_preflight_checks.sql"
LEGACY_PAYMENT = "00000000-0000-4000-8000-0000000000e1"
SEED_BEFORE_009 = SEED_WITH_REVIEW + f"""
INSERT INTO payments (payment_id, order_id, payer_id, amount, method, status)
    VALUES ('{LEGACY_PAYMENT}', '{ORDER}', '{BUYER}', 100, 'bkash', 'pending');
"""


@pytest.fixture
def before_009(pg_engine):
    build_database(pg_engine, SEED_BEFORE_009, apply_payments_migration=False)
    return pg_engine


def _rows(engine) -> dict:
    with engine.connect() as conn:
        return {table: conn.execute(text(f"SELECT * FROM {table} ORDER BY 1")).all()
                for table in ("users", "orders", "listings", "payments", "fee_ledger", "transport_jobs")}


def _ok(engine, sql: str, **params):
    with engine.begin() as conn:
        return conn.execute(text(sql), params)


def _fails(engine, sql: str, match: str, **params) -> None:
    with pytest.raises((IntegrityError, DBAPIError), match=match):
        with engine.begin() as conn:
            conn.execute(text(sql), params)


def test_009_adds_the_payment_schema_and_changes_no_row(before_009):
    rows = _rows(before_009)
    run_sql_file(before_009, PAYMENTS_MIGRATION)
    inspector = inspect(before_009)
    assert PAYMENT_TABLES <= set(inspector.get_table_names())
    assert {"payments", "fee_ledger", "disputes"} <= set(inspector.get_table_names())  # legacy tables kept
    assert _rows(before_009) == rows
    assert {"ux_order_payments_one_live", "ix_order_payments_order"} <= {
        i["name"] for i in inspector.get_indexes("order_payments")}
    with before_009.connect() as conn:
        assert conn.execute(text("SELECT count(*), max(farmer_commission_pct), bool_and(bkash_enabled)"
                                 " FROM finance_settings")).one() == (1, 0, True)
        for table in PAYMENT_TABLES - {"finance_settings"}:
            assert conn.execute(text(f"SELECT count(*) FROM {table}")).scalar_one() == 0
        rls = dict(conn.execute(text("SELECT relname, relrowsecurity FROM pg_class WHERE relname = ANY(:t)"),
                                {"t": list(PAYMENT_TABLES)}).all())
        assert rls == {t: True for t in PAYMENT_TABLES}
        triggers = {r[0] for r in conn.execute(text("SELECT tgname FROM pg_trigger WHERE NOT tgisinternal")).all()}
        assert {"trg_ledger_entries_balanced", "trg_ledger_entries_append_only",
                "trg_finance_audit_log_append_only", "trg_payment_events_no_truncate"} <= triggers


def test_009_is_idempotent(before_009):
    run_sql_file(before_009, PAYMENTS_MIGRATION)
    snapshot = _snapshot(before_009)
    run_sql_file(before_009, PAYMENTS_MIGRATION)
    assert _snapshot(before_009) == snapshot
    with before_009.connect() as conn:
        assert conn.execute(text("SELECT count(*) FROM finance_settings")).scalar_one() == 1  # no second policy row


def _payment(engine, **overrides) -> str:
    with engine.connect() as conn:
        settings = conn.execute(text("SELECT settings_id FROM finance_settings")).scalar_one()
    values = dict(order_id=ORDER, buyer_id=BUYER, method="bkash", status="initiated", amount=100, subtotal=100,
                  settings_id=settings, idempotency_key=overrides.pop("idempotency_key", "key-0001"))
    values.update(overrides)
    cols = ", ".join(values)
    params = ", ".join(f":{k}" for k in values)
    return _ok(engine, f"INSERT INTO order_payments ({cols}) VALUES ({params}) RETURNING payment_id", **values).scalar_one()


def test_009_constraints_refuse_inconsistent_money(before_009):
    run_sql_file(before_009, PAYMENTS_MIGRATION)
    first = _payment(before_009)
    # One payment in flight per order.
    _fails(before_009, "INSERT INTO order_payments (order_id, buyer_id, method, status, amount, subtotal, settings_id,"
                       " idempotency_key) SELECT order_id, buyer_id, 'cod', 'cod_pending', 100, 100, settings_id, 'k2'"
                       " FROM order_payments", "ux_order_payments_one_live")
    # The parts must add up; "paid" needs a bKash transaction id and a time.
    _fails(before_009, "UPDATE order_payments SET amount = 99", "ck_order_payments_amounts")
    _fails(before_009, "UPDATE order_payments SET status = 'paid'", "ck_order_payments_paid")
    _fails(before_009, "UPDATE order_payments SET status = 'cash_collected'", "ck_order_payments_method_status")
    _ok(before_009, "UPDATE order_payments SET status = 'paid', provider_trx_id = 'TRX1', paid_at = now()")
    second = _payment(before_009, idempotency_key="key-0002")
    _fails(before_009, "UPDATE order_payments SET provider_trx_id = 'TRX1' WHERE payment_id = :p",
           "uq_order_payments_provider_trx_id", p=second)
    # COD codes are six digits; payout numbers are Bangladeshi mobiles.
    _fails(before_009, "INSERT INTO cod_collections (payment_id, order_id, delivery_code) VALUES (:p, :o, '12a456')",
           "ck_cod_collections_code", p=first, o=ORDER)
    _fails(before_009, "INSERT INTO payout_accounts (user_id, account_number, holder_name) VALUES (:u, '01212345678', 'X Y')",
           "ck_payout_accounts_number", u=FARMER)
    _fails(before_009, "INSERT INTO payout_requests (user_id, amount, fee, net_amount, account_number, holder_name,"
                       " idempotency_key) VALUES (:u, 100, 5, 100, '01712345678', 'X Y', 'p1')",
           "ck_payout_requests_amounts", u=FARMER)
    # A user's wallet entry must name the user.
    journal = _ok(before_009, "INSERT INTO ledger_journals (unique_key, kind) VALUES ('j1', 'refund')"
                              " RETURNING journal_id").scalar_one()
    _fails(before_009, "INSERT INTO ledger_entries (journal_id, account, amount) VALUES (:j, 'wallet_available', 1)",
           "ck_ledger_entries_owner", j=journal)


def test_preflight_is_read_only(before_009):
    snapshot, rows = _snapshot(before_009), _rows(before_009)
    run_sql_file(before_009, PREFLIGHT)
    assert _snapshot(before_009) == snapshot and _rows(before_009) == rows


def test_rollback_restores_the_008_schema_and_009_applies_again(before_009):
    before = _snapshot(before_009)
    rows = _rows(before_009)
    run_sql_file(before_009, PAYMENTS_MIGRATION)
    _payment(before_009)
    run_sql_file(before_009, PAYMENTS_ROLLBACK)
    assert _snapshot(before_009) == before
    assert _rows(before_009) == rows
    with before_009.connect() as conn:
        assert conn.execute(text("SELECT count(*) FROM pg_proc WHERE proname IN"
                                 " ('ledger_journal_must_balance', 'finance_append_only')")).scalar_one() == 0
    run_sql_file(before_009, PAYMENTS_ROLLBACK)  # safe to re-run
    assert _snapshot(before_009) == before
    run_sql_file(before_009, PAYMENTS_MIGRATION)
    assert PAYMENT_TABLES <= set(inspect(before_009).get_table_names())


def test_startup_check_names_the_009_tables_until_it_runs(before_009):
    import src.models.models  # noqa: F401
    from src.core.database import Base
    from src.core.schema_check import missing_schema

    tables, columns = missing_schema(before_009, Base.metadata)
    # 010, 011, 012, 013 and 014 follow 009, so their tables and columns are missing as well.
    added = {"listings": {"reject_reason", "reviewed_at"}, "orders": {"bid_id"}}
    for table, names in [*COLUMNS_012.items(), *MEDIA_COLUMNS.items(), *LATER_COLUMNS.items()]:
        added[table] = added.get(table, set()) | names
    later = {table: sorted(names) for table, names in added.items()}
    assert set(tables) == (PAYMENT_TABLES | BUY_REQUEST_TABLES | AGENT_TABLES | MEDIA_TABLES | HANDOVER_TABLES
                           | VERIFICATION_TABLES) and columns == later
    run_sql_file(before_009, PAYMENTS_MIGRATION)
    tables, columns = missing_schema(before_009, Base.metadata)
    assert set(tables) == (BUY_REQUEST_TABLES | AGENT_TABLES | MEDIA_TABLES | HANDOVER_TABLES
                           | VERIFICATION_TABLES) and columns == later
    run_sql_file(before_009, BUY_REQUESTS_MIGRATION)
    run_sql_file(before_009, AGENTS_MIGRATION)
    run_sql_file(before_009, ADMIN_TERMS_MIGRATION)
    run_sql_file(before_009, MEDIA_MIGRATION)
    run_sql_file(before_009, HANDOVER_MIGRATION)
    run_sql_file(before_009, BUY_REQUEST_UNIT_MIGRATION)
    run_sql_file(before_009, PRODUCT_CATEGORIES_MIGRATION)
    run_sql_file(before_009, VERIFICATION_MIGRATION)
    assert missing_schema(before_009, Base.metadata) == ([], {})
