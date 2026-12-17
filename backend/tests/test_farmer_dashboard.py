"""Farmer dashboard summary on PostgreSQL (opt-in, BIPONI_PG_TEST_URL).

The farmer's district follows users.union_id -> unions.upazila_id -> upazilas.district_id,
so market prices are those of the farmer's own district. Several districts and upazilas
are seeded so that a wrong join (which used to compare a union's upazila with itself) would
pick another district. Stock and recent items keep their selling unit (kg and pieces are
never added together), and the summary's amounts are JSON numbers, as the dashboard reads them.
"""

from __future__ import annotations

import pytest
from sqlalchemy import text

from tests.conftest import BUYER_PHONE, FARMER_2_PHONE, FARMER_PHONE, LEGACY_PHONE, bearer
from tests.pg_support import add_listing_reviewer, approve_listing, build_database, requires_postgres

pytestmark = requires_postgres

FARMER = "60000000-0000-4000-8000-000000000001"  # Paba union, Rajshahi district
FARMER_2 = "60000000-0000-4000-8000-000000000002"  # Mokamtola union, Shibganj upazila, Bogura district
FARMER_3 = "60000000-0000-4000-8000-000000000003"  # no union yet
BUYER = "60000000-0000-4000-8000-000000000004"
F, F2, F3, B = "farmer-token", "farmer2-token", "legacy-token", "buyer-token"
POTATO, CAULIFLOWER = 45, 56

# Bogura (10) is inserted first, so a join that ignores the union's upazila lands on it.
SEED = f"""
INSERT INTO divisions (division_id, name_en, name_bn) VALUES (1, 'Rajshahi Division', 'রাজশাহী বিভাগ');
INSERT INTO districts (district_id, division_id, name_en, name_bn) VALUES
    (10, 1, 'Bogura', 'বগুড়া'), (20, 1, 'Rajshahi', 'রাজশাহী'), (30, 1, 'Naogaon', 'নওগাঁ');
INSERT INTO upazilas (upazila_id, district_id, name_en, name_bn) VALUES
    (100, 10, 'Sherpur', 'শেরপুর'), (101, 10, 'Shibganj', 'শিবগঞ্জ'),
    (200, 20, 'Paba', 'পবা'), (300, 30, 'Manda', 'মান্দা');
INSERT INTO unions (union_id, upazila_id, name_en, name_bn) VALUES
    (1001, 100, 'Khamarkandi', 'খামারকান্দি'), (1011, 101, 'Mokamtola', 'মোকামতলা'),
    (2001, 200, 'Harian', 'হরিয়ান'), (3001, 300, 'Prasadpur', 'প্রসাদপুর');
INSERT INTO crops (crop_id, name_en, name_bn, category, default_unit) OVERRIDING SYSTEM VALUE VALUES
    ({POTATO}, 'Potato', 'আলু', 'vegetable', 'maund'), ({CAULIFLOWER}, 'Cauliflower', 'ফুলকপি', 'vegetable', 'piece');
INSERT INTO users (user_id, phone, full_name, role, union_id, is_verified, avg_rating) VALUES
    ('{FARMER}', '{FARMER_PHONE}', 'Rahima Khatun', 'farmer', 2001, true, 4.50),
    ('{FARMER_2}', '{FARMER_2_PHONE}', 'Karim Mia', 'farmer', 1011, false, NULL),
    ('{FARMER_3}', '{LEGACY_PHONE}', 'Nasima Akter', 'farmer', NULL, false, NULL),
    ('{BUYER}', '{BUYER_PHONE}', 'Dhaka Fresh Mart', 'buyer', NULL, false, NULL);
INSERT INTO farmer_profiles (user_id) VALUES ('{FARMER}'), ('{FARMER_2}'), ('{FARMER_3}');
INSERT INTO buyer_profiles (user_id, business_name, buyer_type, delivery_address) VALUES
    ('{BUYER}', 'Dhaka Fresh Mart', 'retailer', 'Dhanmondi, Dhaka');
INSERT INTO market_prices (crop_id, district_id, price_per_kg, recorded_on) VALUES
    ({POTATO}, 10, 22.00, '2026-12-01'), ({POTATO}, 20, 31.00, '2026-12-02'), ({POTATO}, 30, 18.00, '2026-12-03'),
    ({CAULIFLOWER}, 10, 40.00, '2026-12-01');
INSERT INTO price_forecasts (crop_id, district_id, forecast_date, predicted_price) VALUES
    ({POTATO}, 20, '2026-12-20', 33.50), ({POTATO}, 10, '2026-12-20', 24.00);
"""


@pytest.fixture
def api(pg_engine, pg_client_factory):
    build_database(pg_engine, SEED)
    with pg_engine.begin() as conn:
        conn.execute(text(
            "UPDATE users SET firebase_uid = CASE user_id"
            f" WHEN '{FARMER}' THEN 'uid-farmer' WHEN '{FARMER_2}' THEN 'uid-farmer-2'"
            f" WHEN '{FARMER_3}' THEN 'uid-legacy' WHEN '{BUYER}' THEN 'uid-buyer' END"
        ))
    add_listing_reviewer(pg_engine)
    client, _ = pg_client_factory(pg_engine)
    return client


def call(client, method, path, token, **kwargs):
    return client.request(method, path, headers=bearer(token), **kwargs)


def dashboard(client, token):
    response = call(client, "GET", "/api/farmer/dashboard", token)
    assert response.status_code == 200, response.text
    return response.json()


def test_district_follows_union_upazila_district(api):
    rajshahi = dashboard(api, F)
    assert (rajshahi["union_id"], rajshahi["district_id"]) == (2001, 20)
    prices = rajshahi["market_prices"]
    assert [(p["crop_id"], p["district_id"], p["district_name_en"], p["price_per_kg"]) for p in prices] == \
        [(POTATO, 20, "Rajshahi", 31.0)]
    assert (prices[0]["latest_forecast_price"], prices[0]["forecast_date"]) == (33.5, "2026-12-20")

    bogura = dashboard(api, F2)  # Shibganj, the second upazila of Bogura
    assert (bogura["union_id"], bogura["district_id"]) == (1011, 10)
    assert sorted((p["crop_id"], p["price_per_kg"]) for p in bogura["market_prices"]) == \
        [(POTATO, 22.0), (CAULIFLOWER, 40.0)]
    assert {p["district_name_en"] for p in bogura["market_prices"]} == {"Bogura"}


def test_farmer_without_a_union_gets_no_district(api):
    nowhere = dashboard(api, F3)
    assert (nowhere["union_id"], nowhere["district_id"], nowhere["market_prices"]) == (None, None, [])
    assert nowhere["summary"]["active_listings_count"] == 0


def test_dashboard_needs_a_farmer(api):
    assert api.get("/api/farmer/dashboard").status_code == 401
    assert call(api, "GET", "/api/farmer/dashboard", B).status_code == 403


def test_stock_and_recent_items_keep_their_unit(api):
    kg = call(api, "POST", "/api/farmer/listings", F,
              json={"crop_id": POTATO, "quantity_kg": "300", "asking_price_per_kg": "25.50"}).json()
    piece = call(api, "POST", "/api/farmer/listings", F,
                 json={"crop_id": CAULIFLOWER, "selling_unit": "piece", "quantity_kg": "12",
                       "asking_price_per_kg": "35"}).json()
    other = call(api, "POST", "/api/farmer/listings", F2,
                 json={"crop_id": POTATO, "quantity_kg": "999", "asking_price_per_kg": "1"}).json()
    # Migration 011: new listings wait for review; an administrator approves all three.
    for listing in (kg, piece, other):
        approve_listing(api, listing["listing_id"])

    # a buyer orders 5 pieces
    thread = call(api, "POST", f"/api/listings/{piece['listing_id']}/negotiations", B,
                  json={"price_per_kg": "35", "quantity_kg": "5"}).json()
    accepted = call(api, "POST", f"/api/offers/{thread['latest_offer']['offer_id']}/accept", F)
    assert accepted.status_code == 200, accepted.text

    data = dashboard(api, F)
    summary = data["summary"]
    assert summary["active_listings_count"] == 2
    assert (summary["total_available_kg"], summary["total_available_pieces"]) == (300.0, 7.0)  # never 307
    assert summary["avg_rating"] == 4.5  # a number: the dashboard calls toFixed on it
    assert summary["active_orders_count"] == 1

    recent = {item["listing_id"]: item for item in data["recent_listings"]}
    assert set(recent) == {kg["listing_id"], piece["listing_id"]}  # not the other farmer's
    assert (recent[kg["listing_id"]]["selling_unit"], recent[kg["listing_id"]]["asking_price_per_kg"]) == ("kg", 25.5)
    assert (recent[piece["listing_id"]]["selling_unit"], recent[piece["listing_id"]]["available_qty_kg"]) == ("piece", 7.0)

    order, = data["recent_orders"]
    assert (order["selling_unit"], order["quantity_kg"], order["price_per_kg"], order["total_amount"]) == \
        ("piece", 5.0, 35.0, 175.0)
    assert order["crop_name_en"] == "Cauliflower"

    # cancelling the piece listing takes its stock out of the summary; the history stays
    call(api, "DELETE", f"/api/farmer/listings/{piece['listing_id']}", F)
    after = dashboard(api, F)
    assert (after["summary"]["active_listings_count"], after["summary"]["total_available_pieces"]) == (1, 0.0)
    assert {i["listing_id"]: i["status"] for i in after["recent_listings"]}[piece["listing_id"]] == "cancelled"
    assert len(after["recent_orders"]) == 1
