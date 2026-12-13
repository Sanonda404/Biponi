"""Migration 002 (trade transactions) against a REAL throwaway PostgreSQL (opt-in).

Skipped unless BIPONI_PG_TEST_URL is set (see tests/pg_support.py). Proves, on disposable
data only:
  * 000 -> 001 -> 002 produces the 13 indexes, widened status checks and cancellation columns;
  * 002 is idempotent (a second run changes nothing);
  * every duplicate guard rejects its duplicate, and the new checks reject bad rows;
  * 002 is atomic: with a pre-existing duplicate it fails and leaves the schema untouched;
  * the rollback restores the exact 000 -> 001 schema, relabels the new statuses, keeps
    every other row, and 002 can be applied again afterwards.
Supabase is never touched.
"""

from __future__ import annotations

import pytest
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError

from tests.pg_support import TRADE_MIGRATION, TRADE_ROLLBACK, build_database, requires_postgres, run_sql_file

pytestmark = requires_postgres

FARMER = "00000000-0000-4000-8000-000000000001"
BUYER = "00000000-0000-4000-8000-000000000002"
BUYER_2 = "00000000-0000-4000-8000-000000000003"
LISTING = "00000000-0000-4000-8000-0000000000a1"
THREAD = "00000000-0000-4000-8000-0000000000b1"
OFFER_ACCEPTED = "00000000-0000-4000-8000-0000000000c1"
OFFER_PENDING = "00000000-0000-4000-8000-0000000000c2"
ORDER = "00000000-0000-4000-8000-0000000000d1"
SAMPLE = "00000000-0000-4000-8000-0000000000e1"

SEED = f"""
INSERT INTO divisions (division_id, name_en, name_bn) VALUES (1, 'Rajshahi Division', 'Rajshahi');
INSERT INTO districts (district_id, division_id, name_en, name_bn) VALUES (10, 1, 'Bogura', 'Bogura');
INSERT INTO upazilas (upazila_id, district_id, name_en, name_bn) VALUES (100, 10, 'Sherpur', 'Sherpur');
INSERT INTO unions (union_id, upazila_id, name_en, name_bn) VALUES (1001, 100, 'Khamarkandi', 'Khamarkandi');
INSERT INTO crops (crop_id, name_en, name_bn, category, default_unit) OVERRIDING SYSTEM VALUE VALUES
    (1, 'Potato', 'Alu', 'vegetable', 'kg');
INSERT INTO users (user_id, phone, full_name, role) VALUES
    ('{FARMER}', '+8801711000001', 'Farmer', 'farmer'),
    ('{BUYER}', '+8801811000002', 'Buyer', 'buyer'),
    ('{BUYER_2}', '+8801811000009', 'Buyer Two', 'buyer');
INSERT INTO listings (listing_id, farmer_id, crop_id, union_id, quantity_kg, available_qty_kg, asking_price_per_kg)
    VALUES ('{LISTING}', '{FARMER}', 1, 1001, 1000, 900, 25);
INSERT INTO negotiation_threads (thread_id, thread_type, listing_id, started_by, status)
    VALUES ('{THREAD}', 'trade', '{LISTING}', '{BUYER}', 'open');
INSERT INTO thread_participants (thread_id, user_id, role_in_thread) VALUES
    ('{THREAD}', '{BUYER}', 'buyer'), ('{THREAD}', '{FARMER}', 'farmer');
INSERT INTO offers (offer_id, thread_id, proposed_by, price_per_kg, quantity_kg, status, expires_at) VALUES
    ('{OFFER_ACCEPTED}', '{THREAD}', '{BUYER}', 24, 100, 'accepted', now() + interval '48 hours'),
    ('{OFFER_PENDING}', '{THREAD}', '{FARMER}', 26, 100, 'pending', now() + interval '48 hours');
INSERT INTO chat_messages (thread_id, sender_id, message_type, body, offer_id)
    VALUES ('{THREAD}', '{BUYER}', 'text', 'hello', NULL);
INSERT INTO orders (order_id, listing_id, farmer_id, buyer_id, accepted_offer_id, quantity_kg, price_per_kg, total_amount)
    VALUES ('{ORDER}', '{LISTING}', '{FARMER}', '{BUYER}', '{OFFER_ACCEPTED}', 100, 24, 2400);
INSERT INTO sample_requests (sample_id, listing_id, buyer_id, quantity_kg, status)
    VALUES ('{SAMPLE}', '{LISTING}', '{BUYER}', 1, 'requested');
"""

NEW_INDEXES = {
    "ux_offers_one_pending_per_thread",
    "ux_threads_one_open_trade_per_buyer",
    "ux_orders_one_per_accepted_offer",
    "ux_sample_requests_one_outstanding",
    "ix_orders_buyer_confirmed",
    "ix_orders_farmer_confirmed",
    "ix_orders_listing",
    "ix_offers_thread_created",
    "ix_chat_messages_thread_sent",
    "ix_thread_participants_user",
    "ix_negotiation_threads_listing",
    "ix_sample_requests_buyer",
    "ix_listings_farmer",
}


def _run(engine, path) -> None:
    run_sql_file(engine, path)


def _snapshot(engine) -> dict:
    """Columns, constraints and indexes of the public schema, as comparable text."""
    with engine.connect() as conn:
        columns = conn.execute(text(
            "SELECT table_name, column_name, data_type, is_nullable, coalesce(column_default, '')"
            " FROM information_schema.columns WHERE table_schema = 'public' ORDER BY 1, 2"
        )).all()
        constraints = conn.execute(text(
            "SELECT conrelid::regclass::text, conname, pg_get_constraintdef(oid) FROM pg_constraint"
            " WHERE connamespace = 'public'::regnamespace ORDER BY 1, 2"
        )).all()
        indexes = conn.execute(text(
            "SELECT tablename, indexname, indexdef FROM pg_indexes WHERE schemaname = 'public' ORDER BY 1, 2"
        )).all()
    return {"columns": [tuple(r) for r in columns], "constraints": [tuple(r) for r in constraints],
            "indexes": [tuple(r) for r in indexes]}


def _rows(engine) -> dict:
    with engine.connect() as conn:
        return {
            table: conn.execute(text(f"SELECT count(*) FROM {table}")).scalar_one()
            for table in ("users", "listings", "negotiation_threads", "thread_participants",
                          "offers", "chat_messages", "orders", "sample_requests")
        }


def _constraint(engine, name) -> str:
    with engine.connect() as conn:
        return conn.execute(text("SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = :n"),
                            {"n": name}).scalar_one()


@pytest.fixture
def migrated(pg_engine):
    build_database(pg_engine, SEED, apply_listing_migration=False)  # 002 on its own
    return pg_engine


@pytest.fixture
def base_only(pg_engine):
    build_database(pg_engine, SEED, apply_trade_migration=False)
    return pg_engine


def test_002_adds_indexes_columns_and_statuses(migrated):
    with migrated.connect() as conn:
        names = set(conn.execute(text(
            "SELECT indexname FROM pg_indexes WHERE schemaname = 'public'"
            " AND (indexname LIKE 'ux\\_%' OR indexname LIKE 'ix\\_%') AND indexname <> 'ix_users_firebase_uid'"
        )).scalars())
        columns = conn.execute(text(
            "SELECT column_name, data_type, is_nullable FROM information_schema.columns"
            " WHERE table_schema = 'public' AND table_name = 'orders' AND column_name LIKE 'cancel%' ORDER BY 1"
        )).all()
    assert names == NEW_INDEXES
    assert [tuple(c) for c in columns] == [
        ("cancellation_reason", "text", "YES"),
        ("cancelled_at", "timestamp with time zone", "YES"),
        ("cancelled_by", "uuid", "YES"),
    ]
    assert "'withdrawn'" in _constraint(migrated, "ck_offers_status")
    assert "'cancelled'" in _constraint(migrated, "ck_offers_status")
    assert "'cancelled'" in _constraint(migrated, "ck_sample_requests_status")
    assert "request_note" in _constraint(migrated, "ck_sample_requests_request_note_length")
    assert _rows(migrated)["offers"] == 2  # seeded data kept


def test_002_is_idempotent(migrated):
    before, rows = _snapshot(migrated), _rows(migrated)
    _run(migrated, TRADE_MIGRATION)
    _run(migrated, TRADE_MIGRATION)
    assert _snapshot(migrated) == before
    assert _rows(migrated) == rows


@pytest.mark.parametrize(
    "statement, index",
    [
        (f"INSERT INTO offers (thread_id, proposed_by, price_per_kg, quantity_kg, status)"
         f" VALUES ('{THREAD}', '{BUYER}', 25, 10, 'pending')", "ux_offers_one_pending_per_thread"),
        (f"INSERT INTO negotiation_threads (thread_type, listing_id, started_by, status)"
         f" VALUES ('trade', '{LISTING}', '{BUYER}', 'open')", "ux_threads_one_open_trade_per_buyer"),
        (f"INSERT INTO orders (listing_id, farmer_id, buyer_id, accepted_offer_id, quantity_kg, price_per_kg, total_amount)"
         f" VALUES ('{LISTING}', '{FARMER}', '{BUYER}', '{OFFER_ACCEPTED}', 1, 1, 1)", "ux_orders_one_per_accepted_offer"),
        (f"INSERT INTO sample_requests (listing_id, buyer_id, quantity_kg, status)"
         f" VALUES ('{LISTING}', '{BUYER}', 1, 'approved')", "ux_sample_requests_one_outstanding"),
    ],
)
def test_each_guard_rejects_its_duplicate(migrated, statement, index):
    with migrated.connect() as conn:
        with pytest.raises(IntegrityError, match=index):
            conn.execute(text(statement))


def test_guards_allow_rows_outside_their_scope(migrated):
    with migrated.begin() as conn:
        # a second buyer may open their own thread on the same listing
        conn.execute(text(f"INSERT INTO negotiation_threads (thread_type, listing_id, started_by, status)"
                          f" VALUES ('trade', '{LISTING}', '{BUYER_2}', 'open')"))
        # closed threads and finished offers do not count
        conn.execute(text(f"INSERT INTO negotiation_threads (thread_type, listing_id, started_by, status)"
                          f" VALUES ('trade', '{LISTING}', '{BUYER}', 'closed')"))
        conn.execute(text(f"INSERT INTO offers (thread_id, proposed_by, price_per_kg, quantity_kg, status)"
                          f" VALUES ('{THREAD}', '{BUYER}', 25, 10, 'withdrawn')"))
        # finished sample requests do not block a new one
        conn.execute(text(f"UPDATE sample_requests SET status = 'cancelled' WHERE sample_id = '{SAMPLE}'"))
        conn.execute(text(f"INSERT INTO sample_requests (listing_id, buyer_id, quantity_kg)"
                          f" VALUES ('{LISTING}', '{BUYER}', 1)"))
        # orders without an accepted offer are not limited
        for _ in range(2):
            conn.execute(text(f"INSERT INTO orders (listing_id, farmer_id, buyer_id, quantity_kg, price_per_kg, total_amount)"
                              f" VALUES ('{LISTING}', '{FARMER}', '{BUYER}', 1, 1, 1)"))


def test_cancellation_checks(migrated):
    with migrated.connect() as conn:
        with pytest.raises(IntegrityError, match="ck_orders_cancelled_at_matches_status"):
            conn.execute(text(f"UPDATE orders SET status = 'cancelled' WHERE order_id = '{ORDER}'"))
    with migrated.connect() as conn:
        with pytest.raises(IntegrityError, match="ck_orders_cancelled_at_matches_status"):
            conn.execute(text(f"UPDATE orders SET cancelled_at = now() WHERE order_id = '{ORDER}'"))
    with migrated.connect() as conn:
        with pytest.raises(IntegrityError, match="ck_orders_cancellation_reason_length"):
            conn.execute(text(f"UPDATE orders SET status = 'cancelled', cancelled_at = now(), cancellation_reason = 'no'"
                              f" WHERE order_id = '{ORDER}'"))
    with migrated.connect() as conn:
        with pytest.raises(IntegrityError, match="ck_sample_requests_request_note_length"):
            conn.execute(text(f"UPDATE sample_requests SET request_note = '' WHERE sample_id = '{SAMPLE}'"))
    with migrated.connect() as conn:
        with pytest.raises(IntegrityError, match="ck_offers_status"):
            conn.execute(text(f"UPDATE offers SET status = 'void' WHERE offer_id = '{OFFER_PENDING}'"))
    with migrated.begin() as conn:
        conn.execute(text(f"UPDATE orders SET status = 'cancelled', cancelled_at = now(), cancelled_by = '{BUYER}',"
                          f" cancellation_reason = 'Changed plans' WHERE order_id = '{ORDER}'"))


def test_002_is_atomic_when_a_duplicate_already_exists(base_only):
    with base_only.begin() as conn:  # without 002 nothing stops a second pending offer
        conn.execute(text(f"INSERT INTO offers (thread_id, proposed_by, price_per_kg, quantity_kg, status)"
                          f" VALUES ('{THREAD}', '{BUYER}', 25, 10, 'pending')"))
    before = _snapshot(base_only)
    with pytest.raises(Exception, match="ux_offers_one_pending_per_thread"):
        _run(base_only, TRADE_MIGRATION)
    assert _snapshot(base_only) == before  # nothing applied, not even the earlier statements


def test_rollback_restores_the_previous_schema_and_keeps_data(pg_engine):
    build_database(pg_engine, SEED, apply_trade_migration=False)
    original = _snapshot(pg_engine)
    rows = _rows(pg_engine)

    _run(pg_engine, TRADE_MIGRATION)
    with pg_engine.begin() as conn:  # disposable data using every new value
        conn.execute(text(f"UPDATE offers SET status = 'withdrawn' WHERE offer_id = '{OFFER_PENDING}'"))
        conn.execute(text(f"INSERT INTO offers (thread_id, proposed_by, price_per_kg, quantity_kg, status)"
                          f" VALUES ('{THREAD}', '{FARMER}', 27, 10, 'cancelled')"))
        conn.execute(text(f"UPDATE sample_requests SET status = 'cancelled', request_note = 'Two kg please'"
                          f" WHERE sample_id = '{SAMPLE}'"))
        conn.execute(text(f"UPDATE orders SET status = 'cancelled', cancelled_at = now(), cancelled_by = '{FARMER}',"
                          f" cancellation_reason = 'Crop damaged' WHERE order_id = '{ORDER}'"))

    _run(pg_engine, TRADE_ROLLBACK)
    _run(pg_engine, TRADE_ROLLBACK)  # safe to re-run
    assert _snapshot(pg_engine) == original
    after = _rows(pg_engine)
    assert after == {**rows, "offers": rows["offers"] + 1}
    with pg_engine.connect() as conn:
        statuses = dict(conn.execute(text("SELECT price_per_kg::text, status FROM offers")).all())
        sample = conn.execute(text(f"SELECT status FROM sample_requests WHERE sample_id = '{SAMPLE}'")).scalar_one()
        order = conn.execute(text(f"SELECT status FROM orders WHERE order_id = '{ORDER}'")).scalar_one()
    assert statuses == {"24.00": "accepted", "26.00": "rejected", "27.00": "expired"}
    assert sample == "rejected"
    assert order == "cancelled"  # the status itself is valid in 000; only the record columns go

    _run(pg_engine, TRADE_MIGRATION)  # and 002 applies again after a rollback
    with pg_engine.connect() as conn:
        count = conn.execute(text(
            "SELECT count(*) FROM pg_indexes WHERE schemaname = 'public' AND indexname = ANY(:names)"
        ), {"names": list(NEW_INDEXES)}).scalar_one()
    assert count == len(NEW_INDEXES)
