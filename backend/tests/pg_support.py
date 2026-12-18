"""Shared helpers for the opt-in PostgreSQL tests.

Set BIPONI_PG_TEST_URL to a throwaway LOCAL database whose name ends in _test or _it:

    BIPONI_PG_TEST_URL=postgresql://postgres@127.0.0.1:54329/biponi_it

build_database() DROPS the public schema of that database and rebuilds it from the real
migrations (000 to 011, in order), so the URL is checked before anything runs. Supabase is
never touched.

Without PostGIS on the test server, geometry/geography columns become bytea holding
WKB, and ST_AsBinary/ST_AsEWKB (what GeoAlchemy2 wraps around those columns on read)
become identity functions. Real PostGIS servers are used as they are.
"""

from __future__ import annotations

import os
import re
import struct
from pathlib import Path
from typing import Callable

import pytest
from sqlalchemy.engine import Engine, make_url

PG_URL = os.environ.get("BIPONI_PG_TEST_URL", "").strip()
MIGRATIONS = Path(__file__).resolve().parents[1] / "migrations"
INITIAL_SCHEMA = MIGRATIONS / "000_initial_schema.sql"
FIREBASE_UID_MIGRATION = MIGRATIONS / "001_add_firebase_uid_to_users.sql"
TRADE_MIGRATION = MIGRATIONS / "002_trade_transactions.sql"
TRADE_ROLLBACK = MIGRATIONS / "002_trade_transactions_rollback.sql"
LISTING_MIGRATION = MIGRATIONS / "003_listing_details_and_media.sql"
LISTING_ROLLBACK = MIGRATIONS / "003_listing_details_and_media_rollback.sql"
TRANSPORT_MIGRATION = MIGRATIONS / "004_transport_and_delivery.sql"
TRANSPORT_ROLLBACK = MIGRATIONS / "004_transport_and_delivery_rollback.sql"
INTELLIGENCE_MIGRATION = MIGRATIONS / "005_agricultural_intelligence_and_tracking.sql"
INTELLIGENCE_ROLLBACK = MIGRATIONS / "005_agricultural_intelligence_and_tracking_rollback.sql"
REVIEWS_MIGRATION = MIGRATIONS / "006_ratings_reviews_and_trust.sql"
REVIEWS_ROLLBACK = MIGRATIONS / "006_ratings_reviews_and_trust_rollback.sql"
GROUP_DEALS_MIGRATION = MIGRATIONS / "007_group_deals_and_user_upazila.sql"
GROUP_DEALS_ROLLBACK = MIGRATIONS / "007_group_deals_and_user_upazila_rollback.sql"
PICKUP_ARRIVAL_MIGRATION = MIGRATIONS / "008_delivery_pickup_arrival.sql"
PICKUP_ARRIVAL_ROLLBACK = MIGRATIONS / "008_delivery_pickup_arrival_rollback.sql"
PAYMENTS_MIGRATION = MIGRATIONS / "009_payments_and_settlement.sql"
PAYMENTS_ROLLBACK = MIGRATIONS / "009_payments_and_settlement_rollback.sql"
BUY_REQUESTS_MIGRATION = MIGRATIONS / "010_buy_requests_and_bids.sql"
BUY_REQUESTS_ROLLBACK = MIGRATIONS / "010_buy_requests_and_bids_rollback.sql"
AGENTS_MIGRATION = MIGRATIONS / "011_district_agents_and_listing_review.sql"
AGENTS_ROLLBACK = MIGRATIONS / "011_district_agents_and_listing_review_rollback.sql"
ADMIN_TERMS_MIGRATION = MIGRATIONS / "012_admin_payment_terms_and_disputes.sql"
ADMIN_TERMS_ROLLBACK = MIGRATIONS / "012_admin_payment_terms_and_disputes_rollback.sql"
MEDIA_MIGRATION = MIGRATIONS / "013_media_and_chat_attachments.sql"
MEDIA_ROLLBACK = MIGRATIONS / "013_media_and_chat_attachments_rollback.sql"
HANDOVER_MIGRATION = MIGRATIONS / "014_agent_invites_and_delivery_handover.sql"
HANDOVER_ROLLBACK = MIGRATIONS / "014_agent_invites_and_delivery_handover_rollback.sql"
BUY_REQUEST_UNIT_MIGRATION = MIGRATIONS / "015_buy_request_selling_unit.sql"
BUY_REQUEST_UNIT_ROLLBACK = MIGRATIONS / "015_buy_request_selling_unit_rollback.sql"
PRODUCT_CATEGORIES_MIGRATION = MIGRATIONS / "016_product_categories.sql"
PRODUCT_CATEGORIES_ROLLBACK = MIGRATIONS / "016_product_categories_rollback.sql"
VERIFICATION_MIGRATION = MIGRATIONS / "017_farm_registration_and_verification.sql"
VERIFICATION_ROLLBACK = MIGRATIONS / "017_farm_registration_and_verification_rollback.sql"
# The tables migration 009 adds.
PAYMENT_TABLES = frozenset({
    "finance_settings", "order_payments", "payment_events", "cod_collections", "refunds",
    "payout_accounts", "payout_requests", "ledger_journals", "ledger_entries", "finance_audit_log",
})
# The tables migration 010 adds (it also adds orders.bid_id).
BUY_REQUEST_TABLES = frozenset({"farmer_crops", "buy_requests", "bids"})
# The tables migration 011 adds (it also adds listings.reject_reason and listings.reviewed_at).
AGENT_TABLES = frozenset({"district_agents", "farmer_messages"})
# The tables and chat_messages columns migration 013 adds (photos, videos and voice messages).
MEDIA_TABLES = frozenset({"media_assets", "listing_media_assets", "buy_request_media"})
MEDIA_COLUMNS = {"chat_messages": {"media_asset_id", "client_message_id", "deleted_at"}}
# The table migration 014 adds (proof of delivery handover; it also relaxes district_agents).
HANDOVER_TABLES = frozenset({"delivery_handovers"})
# The tables migration 017 adds (farm registrations, private documents, verification history).
VERIFICATION_TABLES = frozenset({"farm_registrations", "verification_documents", "verification_events"})
# Columns 016 and 017 add to tables every database has (015's selling_unit is on 010's buy_requests).
LATER_COLUMNS = {
    "listings": {"product_details"},
    "farmer_profiles": {"seller_type", "farm_name", "farm_type", "farm_type_other", "farm_address",
                        "representative_title", "farming_notes", "verification_status", "verification_message",
                        "verification_updated_at", "review_district_id"},
}

requires_postgres = pytest.mark.skipif(not PG_URL, reason="BIPONI_PG_TEST_URL not set")

_POSTGIS_SHIM = r"""
CREATE FUNCTION public.st_asbinary(bytea) RETURNS bytea LANGUAGE sql IMMUTABLE AS 'SELECT $1';
CREATE FUNCTION public.st_asewkb(bytea) RETURNS bytea LANGUAGE sql IMMUTABLE AS 'SELECT $1';
-- ORM inserts wrap geometry/geography values (even NULL) in these. Only NULL is supported
-- without PostGIS; seed real points with point_sql() instead.
-- 'SRID=4326;POINT(lng lat)' becomes big-endian WKB; anything else is refused.
CREATE FUNCTION public.st_geogfromtext(text) RETURNS bytea LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
    parts text[];
BEGIN
    IF $1 IS NULL THEN RETURN NULL; END IF;
    parts := regexp_match($1, '^SRID=4326;POINT\(([-0-9.eE]+) ([-0-9.eE]+)\)$');
    IF parts IS NULL THEN
        RAISE EXCEPTION 'PostGIS is not installed on this test server; only POINT text is supported';
    END IF;
    RETURN '\x00'::bytea || int4send(1) || float8send(parts[1]::float8) || float8send(parts[2]::float8);
END $$;
CREATE FUNCTION public.st_geomfromewkt(text) RETURNS bytea LANGUAGE sql IMMUTABLE AS 'SELECT public.st_geogfromtext($1)';
"""


def assert_throwaway(url: str) -> None:
    parsed = make_url(url)
    if parsed.host not in {"127.0.0.1", "localhost", "::1"}:
        pytest.fail("BIPONI_PG_TEST_URL must point at a local server; these tests drop tables.")
    if not (parsed.database or "").endswith(("_test", "_it")):
        pytest.fail("BIPONI_PG_TEST_URL database name must end in _test or _it; these tests drop tables.")


def has_postgis(conn) -> bool:
    return conn.execute("SELECT 1 FROM pg_available_extensions WHERE name = 'postgis'").fetchone() is not None


def initial_schema_sql(postgis: bool) -> str:
    sql = INITIAL_SCHEMA.read_text(encoding="utf-8")
    if not postgis:
        sql = sql.replace("CREATE EXTENSION IF NOT EXISTS postgis WITH SCHEMA extensions;", "")
        sql = re.sub(r"\bgeo(?:metry|graphy)\(\w+,4326\)", "bytea", sql)
    return sql


def point_sql(lng: float, lat: float, postgis: bool) -> str:
    """SQL literal for a geography POINT, in either mode."""
    if postgis:
        return f"ST_GeogFromText('SRID=4326;POINT({lng} {lat})')"
    wkb = struct.pack("<BIdd", 1, 1, lng, lat).hex()
    return f"decode('{wkb}', 'hex')"


def area_sql(wkb: bytes, postgis: bool) -> str:
    """SQL literal for a geography table's MULTIPOLYGON (unions.geom ...) given as WKB, in either mode."""
    if postgis:
        return f"ST_GeomFromWKB(decode('{wkb.hex()}', 'hex'), 4326)"
    return f"decode('{wkb.hex()}', 'hex')"


Seed = str | Callable[[bool], str]


def build_database(
    engine: Engine,
    seed: Seed,
    *,
    rerun_firebase_migration: bool = False,
    apply_trade_migration: bool = True,
    apply_listing_migration: bool | None = None,
    apply_transport_migration: bool | None = None,
    apply_intelligence_migration: bool | None = None,
    apply_reviews_migration: bool | None = None,
    apply_group_deals_migration: bool | None = None,
    apply_pickup_arrival_migration: bool | None = None,
    apply_payments_migration: bool | None = None,
    apply_buy_requests_migration: bool | None = None,
    apply_agents_migration: bool | None = None,
    apply_admin_terms_migration: bool | None = None,
    apply_media_migration: bool | None = None,
    apply_handover_migration: bool | None = None,
    apply_buy_request_unit_migration: bool | None = None,
    apply_product_categories_migration: bool | None = None,
    apply_verification_migration: bool | None = None,
    keep_product_seed: bool = True,
) -> None:
    """Fresh schema: 000 initial schema, seed rows, then 001 (firebase_uid), 002 (trade),
    003 (listing description, selling unit, photo metadata), 004 (transport and delivery),
    005 (agricultural intelligence and live tracking), 006 (ratings, reviews and community
    trust), 007 (Group Deals and users.upazila_id), 008 (the "Arrived at pickup" delivery
    milestone), 009 (payments, COD, ledger and payouts) 010 (buy requests, bids, farmer crops
    and orders.bid_id), 011 (district agents, farmer messages, listing review) and 012 (account
    suspension, payment terms, dispute handling) and 013 (photos, videos and voice messages) and 014 (agent invitations, one active agent per
    district, delivery handover codes), 015 (the unit of a buy request) and 016 (fish, meat and egg
    products, listings.product_details). Each of 003
    to 007 follows the one before it unless told otherwise; 008 follows 007 only when 004 was
    applied; 009 follows 008; 010 follows 009; 011 follows 010; 012 follows 011; 013 follows 012
    only when 010 was applied (its buy_request_media refers to 010's buy_requests); 014 follows 013;
    015 follows 014; 016 follows 015; 017 (farm registration and verification) follows 016."""
    assert_throwaway(engine.url.render_as_string(hide_password=False))
    raw = engine.raw_connection()
    try:
        conn = raw.driver_connection
        conn.autocommit = True
        postgis = has_postgis(conn)
        conn.execute("DROP SCHEMA public CASCADE; CREATE SCHEMA public;")
        conn.execute(initial_schema_sql(postgis))
        if not postgis:
            conn.execute(_POSTGIS_SHIM)
        conn.execute(seed(postgis) if callable(seed) else seed)
        migration = FIREBASE_UID_MIGRATION.read_text(encoding="utf-8")
        conn.execute(migration)
        if rerun_firebase_migration:
            conn.execute(migration)  # must be safe to re-run
        if apply_trade_migration:
            conn.execute(TRADE_MIGRATION.read_text(encoding="utf-8"))
        listing = apply_trade_migration if apply_listing_migration is None else apply_listing_migration
        if listing:
            conn.execute(LISTING_MIGRATION.read_text(encoding="utf-8"))
        transport = listing if apply_transport_migration is None else apply_transport_migration
        if transport:
            conn.execute(TRANSPORT_MIGRATION.read_text(encoding="utf-8"))
        intelligence = transport if apply_intelligence_migration is None else apply_intelligence_migration
        if intelligence:
            conn.execute(INTELLIGENCE_MIGRATION.read_text(encoding="utf-8"))
        reviews = intelligence if apply_reviews_migration is None else apply_reviews_migration
        if reviews:
            conn.execute(REVIEWS_MIGRATION.read_text(encoding="utf-8"))
        group_deals = reviews if apply_group_deals_migration is None else apply_group_deals_migration
        if group_deals:
            conn.execute(GROUP_DEALS_MIGRATION.read_text(encoding="utf-8"))
        # 008 changes delivery_progress, which 004 creates, so by default it needs 004 too.
        pickup_arrival = group_deals and transport
        pickup_arrival = pickup_arrival if apply_pickup_arrival_migration is None else apply_pickup_arrival_migration
        if pickup_arrival:
            conn.execute(PICKUP_ARRIVAL_MIGRATION.read_text(encoding="utf-8"))
        payments = pickup_arrival if apply_payments_migration is None else apply_payments_migration
        if payments:
            conn.execute(PAYMENTS_MIGRATION.read_text(encoding="utf-8"))
        buy_requests = payments if apply_buy_requests_migration is None else apply_buy_requests_migration
        if buy_requests:
            conn.execute(BUY_REQUESTS_MIGRATION.read_text(encoding="utf-8"))
        agents = buy_requests if apply_agents_migration is None else apply_agents_migration
        if agents:
            conn.execute(AGENTS_MIGRATION.read_text(encoding="utf-8"))
        admin_terms = agents if apply_admin_terms_migration is None else apply_admin_terms_migration
        if admin_terms:
            conn.execute(ADMIN_TERMS_MIGRATION.read_text(encoding="utf-8"))
        media = admin_terms and buy_requests
        media = media if apply_media_migration is None else apply_media_migration
        if media:
            conn.execute(MEDIA_MIGRATION.read_text(encoding="utf-8"))
        handover = media if apply_handover_migration is None else apply_handover_migration
        if handover:
            conn.execute(HANDOVER_MIGRATION.read_text(encoding="utf-8"))
        unit = handover if apply_buy_request_unit_migration is None else apply_buy_request_unit_migration
        if unit:
            conn.execute(BUY_REQUEST_UNIT_MIGRATION.read_text(encoding="utf-8"))
        products = unit if apply_product_categories_migration is None else apply_product_categories_migration
        if products:
            conn.execute(PRODUCT_CATEGORIES_MIGRATION.read_text(encoding="utf-8"))
            if not keep_product_seed:
                # 016 adds 22 fish, meat and egg products; in an empty catalogue they take ids 1-22.
                # Tests that load their own catalogue with fixed ids start from the catalogue as it
                # was before 016 (the products removed, the id sequence back where it was).
                conn.execute("DELETE FROM crops WHERE category IN ('fish', 'meat', 'egg')")
                conn.execute("SELECT setval(pg_get_serial_sequence('public.crops', 'crop_id'),"
                             " COALESCE((SELECT max(crop_id) FROM crops), 0) + 1, false)")
        verification = products if apply_verification_migration is None else apply_verification_migration
        if verification:
            conn.execute(VERIFICATION_MIGRATION.read_text(encoding="utf-8"))
    finally:
        _release(raw)


def run_sql_file(engine: Engine, path: Path) -> None:
    """Run a migration script as written (it manages its own transaction)."""
    assert_throwaway(engine.url.render_as_string(hide_password=False))
    raw = engine.raw_connection()
    try:
        conn = raw.driver_connection
        conn.autocommit = True
        conn.execute(path.read_text(encoding="utf-8"))
    finally:
        _release(raw)


def _release(raw) -> None:
    """Return a raw connection to the pool in its normal state.

    Never hand it on in autocommit mode (later sessions would commit every statement and
    release row locks at once) or inside a failed script's aborted transaction.
    """
    from psycopg.pq import TransactionStatus

    conn = raw.driver_connection
    if conn.info.transaction_status != TransactionStatus.IDLE:
        conn.execute("ROLLBACK")
    conn.autocommit = False
    raw.close()


# ---------------------------------------------------------------------------
# migration 011: listing review
# ---------------------------------------------------------------------------
LISTING_REVIEWER_ID = "4a000000-0000-4000-8000-0000000000ad"
LISTING_REVIEWER_PHONE = "+8801311000098"


def add_listing_reviewer(engine: Engine) -> None:
    """An administrator (Firebase uid "uid-admin", the "admin-token" of conftest) who can review
    listings. Idempotent; run after build_database (firebase_uid arrives with migration 001)."""
    from sqlalchemy import text

    with engine.begin() as conn:
        exists = conn.execute(text("SELECT 1 FROM users WHERE firebase_uid = 'uid-admin'")).first()
        if exists is None:
            conn.execute(
                text("INSERT INTO users (user_id, phone, full_name, role, firebase_uid)"
                     " VALUES (CAST(:id AS uuid), :phone, 'Listing Reviewer', 'admin', 'uid-admin')"),
                {"id": LISTING_REVIEWER_ID, "phone": LISTING_REVIEWER_PHONE},
            )


def approve_listing(client, listing_id: str) -> dict:
    """Since migration 011 a new listing from a farmer without a track record waits for review
    (pending_review) and buyers cannot see it. Approve it the way an administrator does, through
    the API (needs add_listing_reviewer first)."""
    response = client.post(
        f"/api/district-agents/admin/listings/{listing_id}/review",
        json={"status": "active"},
        headers={"Authorization": "Bearer admin-token"},
    )
    assert response.status_code == 200, response.text
    assert response.json()["status"] == "active"
    return response.json()
