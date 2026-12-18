"""Migration 007 (Group Deals and users.upazila_id) on a REAL throwaway PostgreSQL.

Skipped unless BIPONI_PG_TEST_URL is set (see tests/pg_support.py). Proves, on disposable
data only: 007 adds its column, tables and indexes, changes no existing row except filling
an empty users.upazila_id from the user's union, and leaves the legacy group_deals tables
alone; it is idempotent, also on a database where users.upazila_id was added by hand; its
checks reject bad rows; the preflight is read-only; the rollback restores the exact 006
schema, keeps every other row, can be re-run, and 007 applies again afterwards.
Supabase is never touched.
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
    GROUP_DEALS_MIGRATION,
    GROUP_DEALS_ROLLBACK,
    MIGRATIONS,
    PAYMENT_TABLES,
    PAYMENTS_MIGRATION,
    PICKUP_ARRIVAL_MIGRATION,
    _release,
    build_database,
    requires_postgres,
    run_sql_file,
)
from tests.test_migration_002 import BUYER, FARMER, LISTING, ORDER, _snapshot
from tests.test_migration_006 import SEED_WITH_REVIEW
from tests.test_migration_012 import NEW_COLUMNS as COLUMNS_012

pytestmark = requires_postgres

PREFLIGHT = MIGRATIONS / "007_preflight_checks.sql"
NEW_TABLES = {"group_sell", "group_sell_members", "group_buy", "group_buy_members", "listing_price_limits"}
NEW_INDEXES = {
    "group_sell": {"ix_group_sell_status_created", "ix_group_sell_creator"},
    "group_sell_members": {"ix_group_sell_members_farmer"},
    "group_buy": {"ix_group_buy_listing", "ix_group_buy_status_created", "ix_group_buy_creator"},
    "group_buy_members": {"ix_group_buy_members_buyer"},
    "users": {"ix_users_upazila"},
}
LEGACY_DEAL = "00000000-0000-4000-8000-0000000000f1"
GROUP = "00000000-0000-4000-8000-0000000000f2"
WITH_UNION = "00000000-0000-4000-8000-0000000000f3"

# Before 007: a user with a union (007 fills in their upazila), the seed's users without one,
# and a row in the legacy group_deals table (007 must leave it alone).
SEED_BEFORE_007 = SEED_WITH_REVIEW + f"""
INSERT INTO users (user_id, phone, full_name, role, union_id)
    VALUES ('{WITH_UNION}', '+8801711000077', 'Farmer With Union', 'farmer', 1001);
INSERT INTO group_deals (group_deal_id, deal_type, crop_id, created_by, target_qty, status)
    VALUES ('{LEGACY_DEAL}', 'group_selling', 1, '{FARMER}', 100, 'forming');
"""


@pytest.fixture
def before_007(pg_engine):
    build_database(pg_engine, SEED_BEFORE_007, apply_group_deals_migration=False)
    return pg_engine


def _rows(engine) -> dict:
    """Every pre-existing row 007 must keep (users without the new column)."""
    with engine.connect() as conn:
        rows = {
            table: conn.execute(text(f"SELECT * FROM {table} ORDER BY 1")).all()
            for table in ("listings", "orders", "ratings", "group_deals", "transport_jobs")
        }
        rows["users"] = conn.execute(text(
            "SELECT user_id, phone, firebase_uid, full_name, role, union_id, is_verified, avg_rating, created_at"
            " FROM users ORDER BY 1")).all()
    return rows


def _ok(engine, sql: str) -> None:
    with engine.begin() as conn:
        conn.execute(text(sql))


def _fails(engine, sql: str, match: str) -> None:
    with pytest.raises((IntegrityError, DBAPIError), match=match):
        with engine.begin() as conn:
            conn.execute(text(sql))


def _upazilas(engine) -> dict:
    with engine.connect() as conn:
        return dict(conn.execute(text("SELECT user_id::text, upazila_id FROM users")).all())


def _user_upazila_fks(engine) -> int:
    with engine.connect() as conn:
        return conn.execute(text(
            "SELECT count(*) FROM pg_constraint WHERE conrelid = 'public.users'::regclass"
            " AND contype = 'f' AND confrelid = 'public.upazilas'::regclass")).scalar_one()


def test_007_adds_schema_and_keeps_rows(before_007):
    rows = _rows(before_007)
    run_sql_file(before_007, GROUP_DEALS_MIGRATION)
    inspector = inspect(before_007)
    assert NEW_TABLES <= set(inspector.get_table_names())
    assert {"group_deals", "group_deal_members"} <= set(inspector.get_table_names())
    for table, names in NEW_INDEXES.items():
        assert names <= {i["name"] for i in inspector.get_indexes(table)}, table
    assert _rows(before_007) == rows
    # Only the user with a union gets an upazila: their union's.
    upazilas = _upazilas(before_007)
    assert upazilas.pop(WITH_UNION) == 100
    assert set(upazilas.values()) == {None}
    assert _user_upazila_fks(before_007) == 1
    with before_007.connect() as conn:
        for table in NEW_TABLES:
            assert conn.execute(text(f"SELECT count(*) FROM {table}")).scalar_one() == 0
        rls = dict(conn.execute(text("SELECT relname, relrowsecurity FROM pg_class WHERE relname = ANY(:t)"),
                                {"t": list(NEW_TABLES)}).all())
        assert rls == {t: True for t in NEW_TABLES}


def test_007_is_idempotent_and_never_overwrites_an_upazila(before_007):
    run_sql_file(before_007, GROUP_DEALS_MIGRATION)
    _ok(before_007, f"UPDATE users SET upazila_id = NULL WHERE user_id = '{WITH_UNION}'")
    _ok(before_007, f"UPDATE users SET upazila_id = 100 WHERE user_id = '{FARMER}'")  # no union, set by hand
    snapshot = _snapshot(before_007)
    run_sql_file(before_007, GROUP_DEALS_MIGRATION)
    assert _snapshot(before_007) == snapshot
    upazilas = _upazilas(before_007)
    assert upazilas[WITH_UNION] == 100  # filled in again from the union
    assert upazilas[FARMER] == 100      # kept
    assert _user_upazila_fks(before_007) == 1


def test_007_reuses_a_hand_added_column_and_foreign_key(before_007):
    # A database where someone ran "ALTER TABLE users ADD COLUMN upazila_id ... REFERENCES".
    _ok(before_007, "ALTER TABLE users ADD COLUMN upazila_id INTEGER REFERENCES upazilas (upazila_id)")
    _ok(before_007, f"UPDATE users SET upazila_id = 100 WHERE user_id = '{BUYER}'")
    run_sql_file(before_007, GROUP_DEALS_MIGRATION)
    assert _user_upazila_fks(before_007) == 1  # no second foreign key
    upazilas = _upazilas(before_007)
    assert upazilas[BUYER] == 100 and upazilas[WITH_UNION] == 100


def test_007_checks_reject_bad_rows(before_007):
    run_sql_file(before_007, GROUP_DEALS_MIGRATION)
    good = (f"INSERT INTO group_sell (group_id, listing_id, creator_id, min_price)"
            f" VALUES ('{GROUP}', '{LISTING}', '{FARMER}', 20)")
    _fails(before_007, f"INSERT INTO group_sell (listing_id, creator_id, min_price, status)"
                       f" VALUES ('{LISTING}', '{FARMER}', 20, 'forming')", "ck_group_sell_status")
    _fails(before_007, f"INSERT INTO group_sell (listing_id, creator_id, min_price, pickup_mode)"
                       f" VALUES ('{LISTING}', '{FARMER}', 20, 'teleport')", "ck_group_sell_pickup_mode")
    _fails(before_007, f"INSERT INTO group_sell (listing_id, creator_id, min_price)"
                       f" VALUES ('{LISTING}', '{FARMER}', -1)", "ck_group_sell_min_price")
    _ok(before_007, good)
    with before_007.connect() as conn:
        row = conn.execute(text("SELECT cur_qty, pickup_mode, status FROM group_sell")).one()
    assert tuple(row) == (0, "hub_pickup", "open")
    # One selling group per listing.
    _fails(before_007, f"INSERT INTO group_sell (listing_id, creator_id, min_price)"
                       f" VALUES ('{LISTING}', '{FARMER}', 20)", "group_sell_listing_id_key")
    _fails(before_007, f"INSERT INTO group_sell_members (group_id, farmer_id, committed_qty_kg, offered_min_price)"
                       f" VALUES ('{GROUP}', '{FARMER}', 0, 10)", "ck_group_sell_members_committed_qty_kg")
    _fails(before_007, f"INSERT INTO group_sell_members (group_id, farmer_id, committed_qty_kg, offered_min_price,"
                       f" status) VALUES ('{GROUP}', '{FARMER}', 5, 10, 'approved')", "ck_group_sell_members_status")
    _fails(before_007, f"INSERT INTO group_buy (listing_id, creator_id, max_price, max_qty)"
                       f" VALUES ('{LISTING}', '{BUYER}', 20, 0)", "ck_group_buy_max_qty")
    _ok(before_007, f"INSERT INTO group_buy (listing_id, creator_id, max_price, order_id)"
                    f" VALUES ('{LISTING}', '{BUYER}', 20, '{ORDER}')")
    _fails(before_007, f"INSERT INTO group_buy (listing_id, creator_id, max_price, order_id)"
                       f" VALUES ('{LISTING}', '{BUYER}', 20, '{ORDER}')", "group_buy_order_id_key")
    _fails(before_007, f"INSERT INTO listing_price_limits VALUES ('{LISTING}', -5, now())",
           "ck_listing_price_limits_min_price_per_kg")
    _fails(before_007, "UPDATE users SET upazila_id = 999999", "fk_users_upazila_id")


def test_preflight_runs_read_only(before_007):
    sql = PREFLIGHT.read_text(encoding="utf-8")
    assert sql.count("SELECT") >= 7

    def run_read_only():
        raw = before_007.raw_connection()
        try:
            conn = raw.driver_connection
            conn.autocommit = True
            conn.execute("BEGIN READ ONLY;" + sql + "\nCOMMIT;")
        finally:
            _release(raw)

    snapshot, rows = _snapshot(before_007), _rows(before_007)
    run_read_only()
    assert _snapshot(before_007) == snapshot and _rows(before_007) == rows
    run_sql_file(before_007, GROUP_DEALS_MIGRATION)
    run_read_only()


def test_rollback_restores_006_and_can_reapply(before_007):
    before, rows = _snapshot(before_007), _rows(before_007)
    run_sql_file(before_007, GROUP_DEALS_MIGRATION)
    _ok(before_007, f"INSERT INTO group_sell (group_id, listing_id, creator_id, min_price)"
                    f" VALUES ('{GROUP}', '{LISTING}', '{FARMER}', 20)")
    _ok(before_007, f"INSERT INTO group_sell_members (group_id, farmer_id, committed_qty_kg, offered_min_price)"
                    f" VALUES ('{GROUP}', '{WITH_UNION}', 50, 22)")
    _ok(before_007, f"INSERT INTO listing_price_limits (listing_id, min_price_per_kg) VALUES ('{LISTING}', 18)")
    run_sql_file(before_007, GROUP_DEALS_ROLLBACK)
    assert _snapshot(before_007) == before
    assert _rows(before_007) == rows
    run_sql_file(before_007, GROUP_DEALS_ROLLBACK)  # safe to re-run
    assert _snapshot(before_007) == before
    run_sql_file(before_007, GROUP_DEALS_MIGRATION)
    assert NEW_TABLES <= set(inspect(before_007).get_table_names())
    assert _upazilas(before_007)[WITH_UNION] == 100


# ---------------------------------------------------------------------------
# the startup schema check (src.core.schema_check) names what 007 adds
# ---------------------------------------------------------------------------
def test_startup_check_names_what_a_database_without_007_lacks(before_007, caplog):
    import src.models.models  # noqa: F401  (registers every table on Base.metadata)
    from src.core.database import Base
    from src.core.schema_check import log_schema_status, missing_schema

    tables, columns = missing_schema(before_007, Base.metadata)
    # Without 007 the later migrations are missing too: 009's, 010's, 011's, 013's and 014's tables (and
    # 010's orders.bid_id, 011's listing review columns, 012's and 013's columns) are named as well.
    # 016's and 017's tables and columns too.
    assert set(tables) == (NEW_TABLES | PAYMENT_TABLES | BUY_REQUEST_TABLES | AGENT_TABLES | MEDIA_TABLES
                           | HANDOVER_TABLES | VERIFICATION_TABLES)
    later = {"listings": {"reject_reason", "reviewed_at"}, "orders": {"bid_id"}, "users": {"upazila_id"}}
    for table, added in [*COLUMNS_012.items(), *MEDIA_COLUMNS.items(), *LATER_COLUMNS.items()]:
        later[table] = later.get(table, set()) | added
    assert columns == {table: sorted(names) for table, names in later.items()}
    with caplog.at_level("ERROR", logger="src.core.schema_check"):
        assert log_schema_status(before_007, Base.metadata) is False
    assert "users.upazila_id" in caplog.text and "table group_sell" in caplog.text


def test_startup_check_is_quiet_and_read_only_after_007(before_007):
    import src.models.models  # noqa: F401
    from src.core.database import Base
    from src.core.schema_check import log_schema_status, missing_schema

    run_sql_file(before_007, GROUP_DEALS_MIGRATION)
    run_sql_file(before_007, PICKUP_ARRIVAL_MIGRATION)  # the later migrations, so nothing is missing
    run_sql_file(before_007, PAYMENTS_MIGRATION)
    run_sql_file(before_007, BUY_REQUESTS_MIGRATION)
    run_sql_file(before_007, AGENTS_MIGRATION)
    run_sql_file(before_007, ADMIN_TERMS_MIGRATION)
    run_sql_file(before_007, MEDIA_MIGRATION)
    run_sql_file(before_007, HANDOVER_MIGRATION)
    run_sql_file(before_007, BUY_REQUEST_UNIT_MIGRATION)
    run_sql_file(before_007, PRODUCT_CATEGORIES_MIGRATION)
    run_sql_file(before_007, VERIFICATION_MIGRATION)
    snapshot = _rows(before_007)
    assert missing_schema(before_007, Base.metadata) == ([], {})
    assert log_schema_status(before_007, Base.metadata) is True
    assert _rows(before_007) == snapshot
