"""Migration 010 (buy requests, bids, farmer crops, orders.bid_id) on a REAL throwaway PostgreSQL.

Skipped unless BIPONI_PG_TEST_URL is set (see tests/pg_support.py). Proves, on disposable
data only: 010 adds its three tables and orders.bid_id and changes no existing row; it is
idempotent; its constraints refuse rows the API never writes, and every order still needs a
listing or a bid; the preflight is read-only; the rollback restores the exact 009 schema,
keeps every other row, refuses while an order made from a bid exists, can be re-run, and
010 applies again afterwards. Supabase is never touched.
"""

from __future__ import annotations

import psycopg
import pytest
from sqlalchemy import inspect, text
from sqlalchemy.exc import DBAPIError, IntegrityError

from tests.pg_support import (
    BUY_REQUEST_TABLES,
    BUY_REQUESTS_MIGRATION,
    BUY_REQUESTS_ROLLBACK,
    MIGRATIONS,
    build_database,
    requires_postgres,
    run_sql_file,
)
from tests.test_migration_002 import BUYER, FARMER, LISTING, ORDER, _snapshot
from tests.test_migration_006 import SEED_WITH_REVIEW

pytestmark = requires_postgres

PREFLIGHT = MIGRATIONS / "010_preflight_checks.sql"
REQUEST = "00000000-0000-4000-8000-0000000010a1"
BID = "00000000-0000-4000-8000-0000000010b1"
BID_ORDER = "00000000-0000-4000-8000-0000000010d1"


@pytest.fixture
def before_010(pg_engine):
    build_database(pg_engine, SEED_WITH_REVIEW, apply_buy_requests_migration=False)
    return pg_engine


def _rows(engine) -> dict:
    with engine.connect() as conn:
        # Every column except the one 010 adds (orders.bid_id, NULL on every existing row).
        return {table: conn.execute(text(f"SELECT to_jsonb(t) - 'bid_id' FROM {table} t ORDER BY 1")).all()
                for table in ("users", "orders", "listings", "crops", "transport_jobs", "order_payments")}


def _ok(engine, sql: str, **params):
    with engine.begin() as conn:
        return conn.execute(text(sql), params)


def _fails(engine, sql: str, match: str, **params) -> None:
    with pytest.raises((IntegrityError, DBAPIError), match=match):
        with engine.begin() as conn:
            conn.execute(text(sql), params)


def _request(engine, request_id: str = REQUEST, **overrides) -> None:
    values = dict(request_id=request_id, buyer_id=BUYER, crop_id=1, quantity_kg=500, price_low=20, price_high=30,
                  delivery_union_id=1001, delivery_address="Sherpur bazar", needed_by="2030-01-10",
                  bids_close_at="2030-01-05T00:00:00+06:00", catchment_level="country")
    values.update(overrides)
    _ok(engine, f"INSERT INTO buy_requests ({', '.join(values)}) VALUES ({', '.join(':' + k for k in values)})",
        **values)


def _bid(engine, bid_id: str = BID, **overrides) -> None:
    values = dict(bid_id=bid_id, request_id=REQUEST, farmer_id=FARMER, offered_qty_kg=200, price_per_kg=25,
                  ready_by="2030-01-08", pickup_union_id=1001, pickup_address="Khamarkandi")
    values.update(overrides)
    _ok(engine, f"INSERT INTO bids ({', '.join(values)}) VALUES ({', '.join(':' + k for k in values)})", **values)


def _bid_order(engine) -> None:
    _ok(engine, "INSERT INTO orders (order_id, listing_id, bid_id, farmer_id, buyer_id, quantity_kg, price_per_kg,"
                " total_amount) VALUES (:o, NULL, :b, :f, :u, 200, 25, 5000)", o=BID_ORDER, b=BID, f=FARMER, u=BUYER)


def test_010_adds_the_buy_request_schema_and_changes_no_row(before_010):
    rows = _rows(before_010)
    run_sql_file(before_010, BUY_REQUESTS_MIGRATION)
    inspector = inspect(before_010)
    assert BUY_REQUEST_TABLES <= set(inspector.get_table_names())
    assert _rows(before_010) == rows
    bid_id = {c["name"]: c for c in inspector.get_columns("orders")}["bid_id"]
    assert bid_id["nullable"]
    assert {c["name"]: c for c in inspector.get_columns("orders")}["listing_id"]["nullable"]
    assert {fk["name"] for fk in inspector.get_foreign_keys("orders")} >= {"fk_orders_bid_id"}
    assert ("bid_id",) in {tuple(u["column_names"]) for u in inspector.get_unique_constraints("orders")}
    with before_010.connect() as conn:
        for table in BUY_REQUEST_TABLES:
            assert conn.execute(text(f"SELECT count(*) FROM {table}")).scalar_one() == 0
        rls = dict(conn.execute(text("SELECT relname, relrowsecurity FROM pg_class WHERE relname = ANY(:t)"),
                                {"t": list(BUY_REQUEST_TABLES)}).all())
        assert rls == {t: True for t in BUY_REQUEST_TABLES}
        assert conn.execute(text("SELECT count(*) FROM orders WHERE bid_id IS NOT NULL")).scalar_one() == 0


def test_010_is_idempotent(before_010):
    run_sql_file(before_010, BUY_REQUESTS_MIGRATION)
    snapshot = _snapshot(before_010)
    run_sql_file(before_010, BUY_REQUESTS_MIGRATION)
    assert _snapshot(before_010) == snapshot


def test_010_reuses_a_hand_added_bid_column_foreign_key_and_unique_constraint(before_010):
    """A database where someone added the tables and orders.bid_id by hand gets no duplicates."""
    run_sql_file(before_010, BUY_REQUESTS_MIGRATION)
    _ok(before_010, "ALTER TABLE orders DROP CONSTRAINT ck_orders_listing_or_bid")
    _ok(before_010, "ALTER TABLE orders RENAME CONSTRAINT fk_orders_bid_id TO orders_bid_id_fkey")
    _ok(before_010, "ALTER TABLE orders RENAME CONSTRAINT uq_orders_bid_id TO orders_bid_id_key")
    run_sql_file(before_010, BUY_REQUESTS_MIGRATION)
    with before_010.connect() as conn:
        names = {r[0] for r in conn.execute(text(
            "SELECT conname FROM pg_constraint WHERE conrelid = 'public.orders'::regclass")).all()}
    assert {"orders_bid_id_fkey", "orders_bid_id_key", "ck_orders_listing_or_bid"} <= names
    assert not {"fk_orders_bid_id", "uq_orders_bid_id"} & names


def test_010_constraints_refuse_rows_the_api_never_writes(before_010):
    run_sql_file(before_010, BUY_REQUESTS_MIGRATION)
    _request(before_010)
    _bid(before_010)
    other = "00000000-0000-4000-8000-0000000010a2"
    _fails(before_010, "INSERT INTO buy_requests (request_id, buyer_id, crop_id, quantity_kg, price_low, price_high,"
           " delivery_union_id, delivery_address, needed_by, bids_close_at, catchment_level) VALUES"
           " (:r, :b, 1, 0, 20, 30, 1001, 'x', '2030-01-10', now(), 'country')",
           "ck_buy_requests_quantity_kg", r=other, b=BUYER)
    _fails(before_010, "INSERT INTO buy_requests (request_id, buyer_id, crop_id, quantity_kg, price_low, price_high,"
           " delivery_union_id, delivery_address, needed_by, bids_close_at, catchment_level) VALUES"
           " (:r, :b, 1, 10, 30, 20, 1001, 'x', '2030-01-10', now(), 'country')",
           "ck_buy_requests_price_range", r=other, b=BUYER)
    _fails(before_010, "UPDATE buy_requests SET catchment_level = 'planet'", "ck_buy_requests_catchment_level")
    _fails(before_010, "UPDATE buy_requests SET status = 'paid'", "ck_buy_requests_status")
    _fails(before_010, "UPDATE bids SET accepted_qty_kg = 201", "ck_bids_quantities")
    _fails(before_010, "UPDATE bids SET status = 'won'", "ck_bids_status")
    _bid(before_010, "00000000-0000-4000-8000-0000000010b2", farmer_id=BUYER)  # a second farmer is fine
    _fails(before_010, "INSERT INTO bids (request_id, farmer_id, offered_qty_kg, price_per_kg, ready_by,"
           " pickup_union_id, pickup_address) VALUES (:r, :f, 10, 25, '2030-01-08', 1001, 'x')",
           "uq_bids_request_farmer", r=REQUEST, f=FARMER)
    # Every order needs a listing or a bid; a bid makes at most one order.
    _fails(before_010, "UPDATE orders SET listing_id = NULL WHERE order_id = :o", "ck_orders_listing_or_bid", o=ORDER)
    _bid_order(before_010)
    _fails(before_010, "INSERT INTO orders (listing_id, bid_id, farmer_id, buyer_id, quantity_kg, price_per_kg,"
           " total_amount) VALUES (:l, :b, :f, :u, 1, 25, 25)", "uq_orders_bid_id",
           l=LISTING, b=BID, f=FARMER, u=BUYER)
    # A bid with an order cannot be deleted from under it.
    _fails(before_010, "DELETE FROM bids WHERE bid_id = :b", "fk_orders_bid_id", b=BID)


def test_preflight_is_read_only(before_010):
    snapshot, rows = _snapshot(before_010), _rows(before_010)
    run_sql_file(before_010, PREFLIGHT)
    assert _snapshot(before_010) == snapshot and _rows(before_010) == rows


def test_rollback_restores_the_009_schema_and_010_applies_again(before_010):
    before = _snapshot(before_010)
    rows = _rows(before_010)
    run_sql_file(before_010, BUY_REQUESTS_MIGRATION)
    _request(before_010)
    _bid(before_010)
    run_sql_file(before_010, BUY_REQUESTS_ROLLBACK)
    assert _snapshot(before_010) == before
    assert _rows(before_010) == rows
    run_sql_file(before_010, BUY_REQUESTS_ROLLBACK)  # safe to re-run
    assert _snapshot(before_010) == before
    run_sql_file(before_010, BUY_REQUESTS_MIGRATION)
    assert BUY_REQUEST_TABLES <= set(inspect(before_010).get_table_names())


def test_rollback_refuses_while_an_order_came_from_a_bid(before_010):
    run_sql_file(before_010, BUY_REQUESTS_MIGRATION)
    _request(before_010)
    _bid(before_010)
    _bid_order(before_010)
    snapshot, rows = _snapshot(before_010), _rows(before_010)
    with pytest.raises(psycopg.Error, match="cannot be rolled back"):
        run_sql_file(before_010, BUY_REQUESTS_ROLLBACK)
    assert _snapshot(before_010) == snapshot and _rows(before_010) == rows
