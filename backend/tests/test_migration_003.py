"""Migration 003 (listing description, selling unit, photo metadata) on a REAL throwaway PostgreSQL.

Skipped unless BIPONI_PG_TEST_URL is set (see tests/pg_support.py). Proves, on disposable
data only:
  * 000 -> 001 -> 002 -> 003 adds the columns, checks and indexes, all validated;
  * existing listings read as 'kg' with no description; existing photos keep their URL;
    offers, orders and samples are untouched;
  * 003 is idempotent, and atomic (a failing check leaves the schema as it was);
  * every new check rejects what it should and accepts what it should;
  * the preflight file runs in a READ ONLY transaction, before and after;
  * the rollback restores the exact 002 schema, keeps every row, refuses while a listing is
    sold by the piece, can be re-run, and 003 applies again afterwards.
Supabase is never touched.
"""

from __future__ import annotations

import pytest
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError, IntegrityError

from tests.pg_support import (
    LISTING_MIGRATION,
    LISTING_ROLLBACK,
    MIGRATIONS,
    _release,
    build_database,
    requires_postgres,
    run_sql_file,
)
from tests.test_migration_002 import BUYER, FARMER, LISTING, OFFER_PENDING, ORDER, SAMPLE, SEED, THREAD, _snapshot

pytestmark = requires_postgres

PREFLIGHT = MIGRATIONS / "003_preflight_checks.sql"
OLD_PHOTO = "00000000-0000-4000-8000-0000000000f1"
LISTING_2 = "00000000-0000-4000-8000-0000000000a2"
SHA_A = "a" * 64
SHA_B = "b" * 64
PATH = f"listings/{LISTING}/11111111-1111-4111-8111-111111111111.jpg"

SEED_WITH_PHOTO = SEED + f"""
INSERT INTO listing_media (media_id, listing_id, storage_url, media_type)
    VALUES ('{OLD_PHOTO}', '{LISTING}', 'https://example.test/old.jpg', 'photo');
INSERT INTO listings (listing_id, farmer_id, crop_id, union_id, quantity_kg, available_qty_kg, asking_price_per_kg)
    VALUES ('{LISTING_2}', '{FARMER}', 1, 1001, 50, 50, 30);
"""

NEW_CONSTRAINTS = {
    "ck_listings_description_length", "ck_listings_selling_unit", "ck_listings_piece_whole_numbers",
    "ck_listing_media_content_type", "ck_listing_media_byte_size", "ck_listing_media_content_sha256",
    "ck_listing_media_position", "ck_listing_media_storage_path",
}
NEW_INDEXES = {"ux_listing_media_storage_path", "ux_listing_media_listing_sha256", "ix_listing_media_listing_position"}


def _rows(engine) -> dict:
    with engine.connect() as conn:
        return {
            table: conn.execute(text(f"SELECT count(*) FROM {table}")).scalar_one()
            for table in ("users", "listings", "listing_media", "negotiation_threads", "offers",
                          "chat_messages", "orders", "sample_requests")
        }


@pytest.fixture
def before_003(pg_engine):
    build_database(pg_engine, SEED_WITH_PHOTO, apply_listing_migration=False)
    return pg_engine


@pytest.fixture
def migrated(pg_engine):
    build_database(pg_engine, SEED_WITH_PHOTO)
    return pg_engine


def _fails(engine, sql: str, match: str) -> None:
    with pytest.raises((IntegrityError, DBAPIError), match=match):
        with engine.begin() as conn:
            conn.execute(text(sql))


def _ok(engine, sql: str) -> None:
    with engine.begin() as conn:
        conn.execute(text(sql))


def test_003_adds_columns_checks_and_indexes(migrated):
    with migrated.connect() as conn:
        columns = {
            (r.table_name, r.column_name): (r.data_type, r.is_nullable, r.column_default)
            for r in conn.execute(text(
                "SELECT table_name, column_name, data_type, is_nullable, column_default"
                " FROM information_schema.columns WHERE table_schema = 'public'"
                " AND table_name IN ('listings', 'listing_media')"))
        }
        constraints = dict(conn.execute(text(
            "SELECT conname, convalidated FROM pg_constraint WHERE conname = ANY(:n)"), {"n": list(NEW_CONSTRAINTS)}).all())
        indexes = dict(conn.execute(text(
            "SELECT c.relname, i.indisvalid FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid"
            " WHERE c.relname = ANY(:n)"), {"n": list(NEW_INDEXES)}).all())
    assert columns[("listings", "description")] == ("text", "YES", None)
    assert columns[("listings", "selling_unit")][:2] == ("character varying", "NO")
    assert "'kg'" in columns[("listings", "selling_unit")][2]
    assert columns[("listing_media", "position")][:2] == ("smallint", "NO")
    assert columns[("listing_media", "created_at")][:2] == ("timestamp with time zone", "NO")
    for name in ("storage_path", "content_type", "byte_size", "content_sha256"):
        assert columns[("listing_media", name)][1] == "YES"
    assert constraints == {name: True for name in NEW_CONSTRAINTS}
    assert indexes == {name: True for name in NEW_INDEXES}


def test_existing_rows_read_as_kg_and_keep_everything(before_003):
    rows = _rows(before_003)
    run_sql_file(before_003, LISTING_MIGRATION)
    assert _rows(before_003) == rows
    with before_003.connect() as conn:
        listings = conn.execute(text("SELECT selling_unit, description FROM listings")).all()
        photo = conn.execute(text(
            f"SELECT storage_url, position, storage_path, content_sha256, created_at IS NOT NULL"
            f" FROM listing_media WHERE media_id = '{OLD_PHOTO}'")).one()
        offer = conn.execute(text(f"SELECT status, quantity_kg::text FROM offers WHERE offer_id = '{OFFER_PENDING}'")).one()
    assert set(listings) == {("kg", None)}
    assert tuple(photo) == ("https://example.test/old.jpg", 0, None, None, True)
    assert tuple(offer) == ("pending", "100.00")


def test_003_is_idempotent(migrated):
    once = _snapshot(migrated)
    run_sql_file(migrated, LISTING_MIGRATION)
    assert _snapshot(migrated) == once


def test_listing_checks(migrated):
    _fails(migrated, f"UPDATE listings SET selling_unit = 'maund' WHERE listing_id = '{LISTING}'", "ck_listings_selling_unit")
    _fails(migrated, f"UPDATE listings SET selling_unit = NULL WHERE listing_id = '{LISTING}'", "selling_unit")
    _fails(migrated, f"UPDATE listings SET description = '' WHERE listing_id = '{LISTING}'", "ck_listings_description_length")
    _fails(migrated, f"UPDATE listings SET description = repeat('x', 2001) WHERE listing_id = '{LISTING}'",
           "ck_listings_description_length")
    _ok(migrated, f"UPDATE listings SET description = repeat('আ', 2000) WHERE listing_id = '{LISTING}'")
    # pieces are whole numbers; kg may be fractional
    _fails(migrated, f"INSERT INTO listings (farmer_id, crop_id, quantity_kg, available_qty_kg, asking_price_per_kg,"
                     f" selling_unit) VALUES ('{FARMER}', 1, 10.5, 10.5, 30, 'piece')", "ck_listings_piece_whole_numbers")
    _fails(migrated, f"UPDATE listings SET selling_unit = 'piece', available_qty_kg = 9.5, quantity_kg = 10"
                     f" WHERE listing_id = '{LISTING_2}'", "ck_listings_piece_whole_numbers")
    _ok(migrated, f"INSERT INTO listings (farmer_id, crop_id, quantity_kg, available_qty_kg, asking_price_per_kg,"
                  f" selling_unit) VALUES ('{FARMER}', 1, 12, 12, 35.50, 'piece')")
    _ok(migrated, f"UPDATE listings SET available_qty_kg = 12.25 WHERE listing_id = '{LISTING_2}'")


def test_photo_checks_and_duplicate_guards(migrated):
    def insert(listing=LISTING, *, path="NULL", sha="NULL", ctype="'image/jpeg'", size="1000", position="1"):
        return (f"INSERT INTO listing_media (listing_id, storage_url, media_type, storage_path, content_sha256,"
                f" content_type, byte_size, position) VALUES ('{listing}', 'https://example.test/x.jpg', 'photo',"
                f" {path}, {sha}, {ctype}, {size}, {position})")

    _fails(migrated, insert(ctype="'image/gif'"), "ck_listing_media_content_type")
    _fails(migrated, insert(size="0"), "ck_listing_media_byte_size")
    _fails(migrated, insert(size="5242881"), "ck_listing_media_byte_size")
    _fails(migrated, insert(sha="'ABC'"), "ck_listing_media_content_sha256")
    _fails(migrated, insert(position="100"), "ck_listing_media_position")
    _fails(migrated, insert(path="'../secret.jpg'"), "ck_listing_media_storage_path")
    _fails(migrated, insert(path=f"'listings/{LISTING}/x.gif'"), "ck_listing_media_storage_path")

    _ok(migrated, insert(path=f"'{PATH}'", sha=f"'{SHA_A}'", size="5242880"))
    _fails(migrated, insert(path=f"'{PATH}'", sha=f"'{SHA_B}'"), "ux_listing_media_storage_path")
    _fails(migrated, insert(sha=f"'{SHA_A}'"), "ux_listing_media_listing_sha256")
    _ok(migrated, insert(LISTING_2, sha=f"'{SHA_A}'"))  # the same picture on another listing is fine
    _ok(migrated, insert())  # rows without metadata (like pre-003 rows) never collide
    _ok(migrated, insert())


def test_piece_listing_trade_rows(migrated):
    """Offers, orders and samples need no change: they are in their listing's unit."""
    _ok(migrated, f"UPDATE listings SET selling_unit = 'piece' WHERE listing_id = '{LISTING_2}'")
    _ok(migrated, f"INSERT INTO sample_requests (listing_id, buyer_id, quantity_kg, status)"
                  f" VALUES ('{LISTING_2}', '{BUYER}', 2, 'requested')")


def test_003_is_atomic(before_003):
    # A pre-existing description longer than the new limit makes the CHECK fail...
    with before_003.begin() as conn:
        conn.execute(text("ALTER TABLE listings ADD COLUMN description TEXT"))
        conn.execute(text(f"UPDATE listings SET description = repeat('x', 2500) WHERE listing_id = '{LISTING}'"))
    before = _snapshot(before_003)
    with pytest.raises(Exception, match="ck_listings_description_length"):
        run_sql_file(before_003, LISTING_MIGRATION)
    assert _snapshot(before_003) == before  # ...and nothing at all is applied


def test_preflight_runs_read_only_before_and_after(before_003):
    sql = PREFLIGHT.read_text(encoding="utf-8")
    before_part, after_part = sql.split("-- AFTER\n", 1)
    assert before_part.count("SELECT") >= 7 and after_part.count("SELECT") >= 6

    def run_read_only(part: str):
        raw = before_003.raw_connection()
        try:
            conn = raw.driver_connection
            conn.autocommit = True
            conn.execute("BEGIN READ ONLY;" + part + "\nCOMMIT;")  # any write would fail here
        finally:
            _release(raw)

    snapshot = _snapshot(before_003)
    run_read_only(before_part)
    assert _snapshot(before_003) == snapshot
    run_sql_file(before_003, LISTING_MIGRATION)
    run_read_only(sql)  # after 003, the whole file runs


def test_rollback_restores_002_and_keeps_rows(before_003):
    original = _snapshot(before_003)
    run_sql_file(before_003, LISTING_MIGRATION)
    _ok(before_003, f"UPDATE listings SET description = 'Fresh' WHERE listing_id = '{LISTING}'")
    _ok(before_003, f"INSERT INTO listing_media (listing_id, storage_url, storage_path, content_sha256, position)"
                    f" VALUES ('{LISTING}', 'https://example.test/n.jpg', '{PATH}', '{SHA_A}', 1)")
    rows = _rows(before_003)

    run_sql_file(before_003, LISTING_ROLLBACK)
    run_sql_file(before_003, LISTING_ROLLBACK)  # safe to re-run
    assert _snapshot(before_003) == original
    assert _rows(before_003) == rows  # every photo row and listing kept
    with before_003.connect() as conn:
        urls = set(conn.execute(text("SELECT storage_url FROM listing_media")).scalars())
        order = conn.execute(text(f"SELECT status FROM orders WHERE order_id = '{ORDER}'")).scalar_one()
        sample = conn.execute(text(f"SELECT status FROM sample_requests WHERE sample_id = '{SAMPLE}'")).scalar_one()
        thread = conn.execute(text(f"SELECT status FROM negotiation_threads WHERE thread_id = '{THREAD}'")).scalar_one()
    assert urls == {"https://example.test/old.jpg", "https://example.test/n.jpg"}
    assert (order, sample, thread) == ("confirmed", "requested", "open")

    run_sql_file(before_003, LISTING_MIGRATION)  # 003 applies again after a rollback
    with before_003.connect() as conn:
        assert conn.execute(text("SELECT count(*) FROM pg_constraint WHERE conname = ANY(:n)"),
                            {"n": list(NEW_CONSTRAINTS)}).scalar_one() == len(NEW_CONSTRAINTS)


def test_rollback_refuses_while_a_listing_is_sold_by_the_piece(migrated):
    _ok(migrated, f"UPDATE listings SET selling_unit = 'piece' WHERE listing_id = '{LISTING_2}'")
    before = _snapshot(migrated)
    with pytest.raises(Exception, match="Rollback refused"):
        run_sql_file(migrated, LISTING_ROLLBACK)
    assert _snapshot(migrated) == before
