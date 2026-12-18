"""Migrations 015 (the unit of a buy request) and 016 (fish, meat and egg products, and
listings.product_details) on a REAL throwaway PostgreSQL (opt-in, BIPONI_PG_TEST_URL).

Proves, on disposable data only: neither changes an existing catalogue row, crop_id or
listing; both can be re-run; the database enforces their rules (no beef in the seed, units,
product_details must be a small JSON object); the preflights are read-only; the rollbacks
refuse while they would lose data, and otherwise restore the earlier shape.
"""

from __future__ import annotations

import psycopg
import pytest
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError

from tests.pg_support import (
    BUY_REQUEST_UNIT_MIGRATION,
    BUY_REQUEST_UNIT_ROLLBACK,
    MIGRATIONS,
    PRODUCT_CATEGORIES_MIGRATION,
    PRODUCT_CATEGORIES_ROLLBACK,
    build_database,
    requires_postgres,
    run_sql_file,
)
from tests.test_transport_postgres import seed

pytestmark = requires_postgres

PREFLIGHT_015 = MIGRATIONS / "015_preflight_checks.sql"
PREFLIGHT_016 = MIGRATIONS / "016_preflight_checks.sql"
NEW_PRODUCTS = 22


def one(engine, sql, **params):
    with engine.connect() as conn:
        return conn.execute(text(sql), params).scalar()


def rows(engine, sql, **params):
    with engine.connect() as conn:
        return [tuple(r) for r in conn.execute(text(sql), params)]


@pytest.fixture
def before_015(pg_engine):
    build_database(pg_engine, seed, apply_buy_request_unit_migration=False)
    return pg_engine


@pytest.fixture
def before_016(pg_engine):
    build_database(pg_engine, seed, apply_product_categories_migration=False)
    return pg_engine


def columns(engine, table):
    return {r[0] for r in rows(engine, "SELECT column_name FROM information_schema.columns"
                                       " WHERE table_schema = 'public' AND table_name = :t", t=table)}


def test_015_adds_the_unit_twice_safely_and_enforces_it(before_015):
    engine = before_015
    assert "selling_unit" not in columns(engine, "buy_requests")
    run_sql_file(engine, PREFLIGHT_015)  # read-only
    run_sql_file(engine, BUY_REQUEST_UNIT_MIGRATION)
    run_sql_file(engine, BUY_REQUEST_UNIT_MIGRATION)  # safe to re-run
    assert "selling_unit" in columns(engine, "buy_requests")
    default = one(engine, "SELECT column_default FROM information_schema.columns WHERE table_name = 'buy_requests'"
                          " AND column_name = 'selling_unit'")
    assert "'kg'" in default
    check = one(engine, "SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'ck_buy_requests_selling_unit'")
    assert all(unit in check for unit in ("'kg'", "'piece'", "'maund'"))


def test_015_rollback_restores_014(before_015):
    engine = before_015
    run_sql_file(engine, BUY_REQUEST_UNIT_MIGRATION)
    run_sql_file(engine, BUY_REQUEST_UNIT_ROLLBACK)
    assert "selling_unit" not in columns(engine, "buy_requests")
    run_sql_file(engine, BUY_REQUEST_UNIT_ROLLBACK)  # safe to re-run


def test_016_adds_products_without_touching_the_catalogue(before_016):
    engine = before_016
    before = rows(engine, "SELECT crop_id, name_en, name_bn, category, default_unit FROM crops ORDER BY crop_id")
    listings_before = rows(engine, "SELECT listing_id, crop_id, quantity_kg FROM listings ORDER BY listing_id")
    run_sql_file(engine, PREFLIGHT_016)  # read-only
    assert rows(engine, "SELECT crop_id, name_en, name_bn, category, default_unit FROM crops ORDER BY crop_id") == before
    run_sql_file(engine, PRODUCT_CATEGORIES_MIGRATION)
    run_sql_file(engine, PRODUCT_CATEGORIES_MIGRATION)  # safe to re-run: no duplicate products
    after = rows(engine, "SELECT crop_id, name_en, name_bn, category, default_unit FROM crops ORDER BY crop_id")
    assert after[: len(before)] == before  # every existing row and id kept as it was
    added = after[len(before):]
    assert len(added) == NEW_PRODUCTS
    assert {r[3] for r in added} == {"fish", "meat", "egg"}
    assert all(r[4] == ("piece" if r[3] == "egg" else "kg") for r in added)
    names = " ".join(f"{r[1]} {r[2]}" for r in added).lower()
    for banned in ("beef", "cow", "cattle", "গরু"):
        assert banned not in names
    assert rows(engine, "SELECT listing_id, crop_id, quantity_kg FROM listings ORDER BY listing_id") == listings_before
    assert one(engine, "SELECT count(*) FROM listings WHERE product_details IS NOT NULL") == 0


def test_016_enforces_categories_and_product_details(before_016):
    engine = before_016
    run_sql_file(engine, PRODUCT_CATEGORIES_MIGRATION)
    with pytest.raises(IntegrityError):
        with engine.begin() as conn:
            conn.execute(text("INSERT INTO crops (name_en, name_bn, category) VALUES ('X', 'X', 'dairy')"))
    listing = one(engine, "SELECT listing_id FROM listings LIMIT 1")
    if listing is None:
        pytest.skip("the seed has no listing")
    with engine.begin() as conn:
        conn.execute(text("UPDATE listings SET product_details = '{\"storage\": \"fresh\"}' WHERE listing_id = :l"),
                     {"l": listing})
    for bad in ("'[1, 2]'", "'\"fresh\"'", "jsonb_build_object('note', repeat('x', 2100))"):
        with pytest.raises(IntegrityError):
            with engine.begin() as conn:
                conn.execute(text(f"UPDATE listings SET product_details = {bad} WHERE listing_id = :l"),
                             {"l": listing})


def test_016_rollback_refuses_while_posts_use_the_new_products(before_016):
    engine = before_016
    run_sql_file(engine, PRODUCT_CATEGORIES_MIGRATION)
    listing = one(engine, "SELECT listing_id FROM listings LIMIT 1")
    fish = one(engine, "SELECT crop_id FROM crops WHERE name_en = 'Rui'")
    if listing is not None:
        original = one(engine, "SELECT crop_id FROM listings WHERE listing_id = :l", l=listing)
        with engine.begin() as conn:
            conn.execute(text("UPDATE listings SET crop_id = :c WHERE listing_id = :l"), {"c": fish, "l": listing})
        with pytest.raises(psycopg.errors.RaiseException):
            run_sql_file(engine, PRODUCT_CATEGORIES_ROLLBACK)
        assert one(engine, "SELECT count(*) FROM crops WHERE category = 'fish'") == 12  # nothing changed
        with engine.begin() as conn:
            conn.execute(text("UPDATE listings SET crop_id = :c WHERE listing_id = :l"), {"c": original, "l": listing})
    run_sql_file(engine, PRODUCT_CATEGORIES_ROLLBACK)
    run_sql_file(engine, PRODUCT_CATEGORIES_ROLLBACK)  # safe to re-run
    assert one(engine, "SELECT count(*) FROM crops WHERE category IN ('fish', 'meat', 'egg')") == 0
    assert "product_details" not in columns(engine, "listings")
    with pytest.raises(IntegrityError):
        with engine.begin() as conn:
            conn.execute(text("INSERT INTO crops (name_en, name_bn, category) VALUES ('Y', 'Y', 'fish')"))
