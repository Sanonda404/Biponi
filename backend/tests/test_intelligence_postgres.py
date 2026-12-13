"""Milestone 6 agricultural intelligence API against a REAL throwaway PostgreSQL (opt-in).

Skipped unless BIPONI_PG_TEST_URL is set (see tests/pg_support.py). The seed is built so every
calculation rule is visible in the expected numbers:

  listings (potato unless noted)          available     counted?
  L1 Bogura / Sherpur / Khamarkandi       2000 kg       yes
  L2 Bogura / Bogura Sadar / Gokul         500 kg       yes
  L3 Naogaon / Naogaon Sadar / Boalia     1000 kg       yes (second farmer)
  L4 Naogaon, expired yesterday            700 kg       no  (expired)
  L5 Bogura, cancelled                     300 kg       no  (cancelled)
  L6 Bogura, sold out                        0 kg       no  (no stock)
  L7 cauliflower Bogura                     60 pieces   yes, as pieces
  L8 cauliflower Naogaon                    40 pieces   yes, as pieces
  L9 potato, no union                      250 kg       national total only (unlocated)
  L10 rice Naogaon                         900 kg       other crop

  orders                  qty    status         365-day window?
  O1 L1                   300    confirmed      yes  (active)
  O2 L1                   200    completed      yes  (completed)
  O3 L3                   400    delivered      yes  (completed)
  O4 L3                   100    cancelled      counted as cancelled only
  O5 L7                    10    in_transit     cauliflower, pieces
  O6 L1                    50    confirmed      sample order: never counted
  O7 L1                   100    disputed       yes  (disputed)
  O8 L3                   600    confirmed      400 days ago: only in the 'all' window
"""

from __future__ import annotations

import json

import pytest
from sqlalchemy import text

from src.services import historical_import, intelligence_services
from tests.conftest import BUYER_PHONE, DRIVER_PHONE, FARMER_2_PHONE, FARMER_PHONE, bearer
from tests.pg_support import build_database, requires_postgres

pytestmark = requires_postgres

FARMER = "60000000-0000-4000-8000-000000000001"
FARMER_2 = "60000000-0000-4000-8000-000000000002"
BUYER = "60000000-0000-4000-8000-000000000003"
DRIVER = "60000000-0000-4000-8000-000000000004"
L = {i: f"61000000-0000-4000-8000-0000000000{i:02d}" for i in range(1, 11)}
O = {i: f"62000000-0000-4000-8000-0000000000{i:02d}" for i in range(1, 9)}
F, F2, B, D = "farmer-token", "farmer2-token", "buyer-token", "driver-token"
POTATO, CAULI, RICE = 1, 2, 3

BOGURA_BN = "বগুড়া"  # stored with the precomposed nukta letter U+09DC
BOGURA_BN_DECOMPOSED = "বগুড়া"  # the same name typed as letter + nukta


SEED = f"""
INSERT INTO divisions (division_id, name_en, name_bn) VALUES (1, 'Rajshahi', 'রাজশাহী'), (3, 'Dhaka', 'ঢাকা');
INSERT INTO districts (district_id, division_id, name_en, name_bn) VALUES
    (10, 1, 'Bogura', '{BOGURA_BN}'), (11, 1, 'Naogaon', 'নওগাঁ'), (30, 3, 'Dhaka', 'ঢাকা');
INSERT INTO upazilas (upazila_id, district_id, name_en, name_bn) VALUES
    (100, 10, 'Sherpur', 'শেরপুর'), (101, 10, 'Bogura Sadar', '{BOGURA_BN} সদর'),
    (110, 11, 'Naogaon Sadar', 'নওগাঁ সদর'), (300, 30, 'Dhanmondi', 'ধানমন্ডি');
INSERT INTO unions (union_id, upazila_id, name_en, name_bn) VALUES
    (1001, 100, 'Khamarkandi', 'খামারকান্দি'), (1002, 101, 'Gokul', 'গোকুল'),
    (1101, 110, 'Boalia', 'বোয়ালিয়া'), (3001, 300, 'Kalabagan', 'কলাবাগান');
INSERT INTO crops (crop_id, name_en, name_bn, category, default_unit) OVERRIDING SYSTEM VALUE VALUES
    (1, 'Potato', 'আলু', 'vegetable', 'kg'), (2, 'Cauliflower', 'ফুলকপি', 'vegetable', 'piece'),
    (3, 'Rice', 'ধান', 'grain', 'kg');
INSERT INTO users (user_id, phone, full_name, role, union_id) VALUES
    ('{FARMER}', '{FARMER_PHONE}', 'Rahima Khatun', 'farmer', 1001),
    ('{FARMER_2}', '{FARMER_2_PHONE}', 'Abdul Karim', 'farmer', 1101),
    ('{BUYER}', '{BUYER_PHONE}', 'Dhaka Fresh Mart', 'buyer', 3001),
    ('{DRIVER}', '{DRIVER_PHONE}', 'Sumon Ali', 'driver', 1001);
INSERT INTO listings (listing_id, farmer_id, crop_id, union_id, quantity_kg, available_qty_kg, asking_price_per_kg,
                      status, expires_at, created_at) VALUES
    ('{L[1]}', '{FARMER}', 1, 1001, 3000, 2000, 25, 'active', NULL, now() - interval '3 days'),
    ('{L[2]}', '{FARMER}', 1, 1002, 500, 500, 22, 'active', NULL, now() - interval '2 days'),
    ('{L[3]}', '{FARMER_2}', 1, 1101, 2000, 1000, 24, 'active', NULL, now() - interval '1 day'),
    ('{L[4]}', '{FARMER_2}', 1, 1101, 700, 700, 20, 'active', now() - interval '1 day', now()),
    ('{L[5]}', '{FARMER}', 1, 1001, 300, 300, 20, 'cancelled', NULL, now()),
    ('{L[6]}', '{FARMER}', 1, 1001, 100, 0, 20, 'active', NULL, now()),
    ('{L[7]}', '{FARMER}', 2, 1001, 100, 60, 30, 'active', NULL, now()),
    ('{L[8]}', '{FARMER_2}', 2, 1101, 50, 40, 32, 'active', NULL, now()),
    ('{L[9]}', '{FARMER_2}', 1, NULL, 250, 250, 21, 'active', NULL, now()),
    ('{L[10]}', '{FARMER_2}', 3, 1101, 900, 900, 30, 'active', NULL, now());
INSERT INTO orders (order_id, listing_id, farmer_id, buyer_id, quantity_kg, price_per_kg, total_amount, status,
                    is_sample_order, confirmed_at) VALUES
    ('{O[1]}', '{L[1]}', '{FARMER}', '{BUYER}', 300, 25, 7500, 'confirmed', false, now() - interval '5 days'),
    ('{O[2]}', '{L[1]}', '{FARMER}', '{BUYER}', 200, 25, 5000, 'completed', false, now() - interval '20 days'),
    ('{O[3]}', '{L[3]}', '{FARMER_2}', '{BUYER}', 400, 24, 9600, 'delivered', NULL, now() - interval '40 days'),
    ('{O[4]}', '{L[3]}', '{FARMER_2}', '{BUYER}', 100, 24, 2400, 'cancelled', false, now() - interval '10 days'),
    ('{O[5]}', '{L[7]}', '{FARMER}', '{BUYER}', 10, 30, 300, 'in_transit', false, now() - interval '2 days'),
    ('{O[6]}', '{L[1]}', '{FARMER}', '{BUYER}', 50, 0, 0, 'confirmed', true, now() - interval '1 day'),
    ('{O[7]}', '{L[1]}', '{FARMER}', '{BUYER}', 100, 25, 2500, 'disputed', false, now() - interval '60 days'),
    ('{O[8]}', '{L[3]}', '{FARMER_2}', '{BUYER}', 600, 24, 14400, 'confirmed', false, now() - interval '400 days');
"""


@pytest.fixture
def intel(pg_engine, pg_client_factory, monkeypatch):
    monkeypatch.setenv("INTELLIGENCE_CACHE_SECONDS", "0")
    intelligence_services.clear_cache()
    build_database(pg_engine, SEED)
    with pg_engine.begin() as conn:
        conn.execute(text(
            "UPDATE users SET firebase_uid = CASE user_id"
            f" WHEN '{FARMER}' THEN 'uid-farmer' WHEN '{FARMER_2}' THEN 'uid-farmer-2'"
            f" WHEN '{BUYER}' THEN 'uid-buyer' WHEN '{DRIVER}' THEN 'uid-driver' END"))
        conn.execute(text(f"UPDATE listings SET selling_unit = 'piece' WHERE listing_id IN ('{L[7]}', '{L[8]}')"))
    client, Session = pg_client_factory(pg_engine)
    yield client, Session, pg_engine
    intelligence_services.clear_cache()


def get(client, path, token=B, **params):
    response = client.get(path, headers=bearer(token) if token else {}, params=params)
    return response


def ok(client, path, token=B, **params):
    response = get(client, path, token, **params)
    assert response.status_code == 200, response.text
    return response.json()


def by_unit(stats):
    return {s["unit"]: s for s in stats}


def area(body, area_id):
    return next(a for a in body["areas"] if a["area_id"] == area_id)


# ---------------------------------------------------------------------------
# availability and trades
# ---------------------------------------------------------------------------
def test_overview_counts_only_available_stock_and_real_trades(intel):
    client, _, _ = intel
    body = ok(client, "/api/intelligence/overview", crop_id=POTATO)
    kg = by_unit(body["availability"])["kg"]
    assert kg == {"unit": "kg", "quantity": "3750.00", "listings": 4, "farmers": 2}  # L1+L2+L3+L9
    assert "piece" not in by_unit(body["availability"])
    assert body["unlocated_listings"] == 1
    assert body["districts_with_stock"] == 2
    trades = body["trades"]
    assert (trades["orders"], trades["active"], trades["completed"], trades["disputed"]) == (4, 1, 2, 1)
    assert trades["quantities"] == [{"unit": "kg", "quantity": "1000.00"}]  # O1+O2+O3+O7
    assert body["cancelled_orders"] == 1
    assert body["historical_available"] is False
    everything = ok(client, "/api/intelligence/overview", crop_id=POTATO, window="all")
    assert everything["trades"]["orders"] == 5 and everything["trades"]["quantities"][0]["quantity"] == "1600.00"


def test_kilograms_and_pieces_are_never_added(intel):
    client, _, _ = intel
    cauli = ok(client, "/api/intelligence/overview", crop_id=CAULI)
    assert cauli["availability"] == [{"unit": "piece", "quantity": "100.00", "listings": 2, "farmers": 2}]
    assert cauli["trades"]["quantities"] == [{"unit": "piece", "quantity": "10.00"}]
    every_crop = ok(client, "/api/intelligence/areas", level="district")
    bogura = by_unit(area(every_crop, 10)["availability"])
    assert bogura["kg"]["quantity"] == "2500.00" and bogura["piece"]["quantity"] == "60.00"
    assert {q["unit"]: q["quantity"] for q in area(every_crop, 10)["trades"]["quantities"]} == {
        "kg": "600.00", "piece": "10.00"}


def test_area_levels_follow_the_hierarchy(intel):
    client, _, _ = intel
    districts = ok(client, "/api/intelligence/areas", crop_id=POTATO, level="district")
    assert [a["area_id"] for a in districts["areas"]] == [10, 11]
    bogura = area(districts, 10)
    assert bogura["name_bn"] == BOGURA_BN and bogura["parent_id"] == 1
    assert by_unit(bogura["availability"])["kg"] == {"unit": "kg", "quantity": "2500.00", "listings": 2, "farmers": 1}
    assert bogura["trades"]["orders"] == 3 and bogura["trades"]["quantities"][0]["quantity"] == "600.00"
    naogaon = area(districts, 11)
    assert naogaon["trades"]["orders"] == 1 and naogaon["trades"]["completed"] == 1

    divisions = ok(client, "/api/intelligence/areas", crop_id=POTATO, level="division")
    assert by_unit(area(divisions, 1)["availability"])["kg"]["quantity"] == "3500.00"

    upazilas = ok(client, "/api/intelligence/areas", crop_id=POTATO, level="upazila", parent_id=10)
    assert {a["area_id"]: by_unit(a["availability"])["kg"]["quantity"] for a in upazilas["areas"]} == {
        100: "2000.00", 101: "500.00"}
    assert area(upazilas, 101)["trades"]["orders"] == 0

    unions = ok(client, "/api/intelligence/areas", crop_id=POTATO, level="union", parent_id=110)
    assert [a["area_id"] for a in unions["areas"]] == [1101]
    assert get(client, "/api/intelligence/areas", crop_id=POTATO, level="union").status_code == 422
    assert ok(client, "/api/intelligence/areas", crop_id=RICE, level="district", parent_id=3)["areas"] == []


def test_rankings_are_data_driven(intel):
    client, _, _ = intel
    availability = ok(client, "/api/intelligence/rankings", crop_id=POTATO, metric="availability", unit="kg")
    assert [(r["rank"], r["name_en"], r["value"], r["unit"]) for r in availability["rows"]] == [
        (1, "Bogura", "2500.00", "kg"), (2, "Naogaon", "1000.00", "kg")]
    pieces = ok(client, "/api/intelligence/rankings", crop_id=POTATO, metric="availability", unit="piece")
    assert pieces["rows"] == [] and pieces["available"] is False
    count = ok(client, "/api/intelligence/rankings", crop_id=POTATO, metric="trade_count")
    assert [(r["name_en"], r["value"], r["unit"]) for r in count["rows"]] == [
        ("Bogura", "3.00", "orders"), ("Naogaon", "1.00", "orders")]
    quantity = ok(client, "/api/intelligence/rankings", crop_id=POTATO, metric="trade_quantity", unit="kg",
                  window="all")
    assert [(r["name_en"], r["value"]) for r in quantity["rows"]] == [("Naogaon", "1000.00"), ("Bogura", "600.00")]
    historical = ok(client, "/api/intelligence/rankings", crop_id=POTATO, metric="historical")
    assert historical["available"] is False and historical["rows"] == []


def test_unknown_crop_and_bad_parameters(intel):
    client, _, _ = intel
    assert get(client, "/api/intelligence/overview", crop_id=999).status_code == 422
    assert get(client, "/api/intelligence/areas", level="village").status_code == 422
    assert get(client, "/api/intelligence/rankings", metric="price").status_code == 422
    assert get(client, "/api/intelligence/overview", window="7").status_code == 422
    assert get(client, "/api/intelligence/historical", period="2024/25").status_code == 422


# ---------------------------------------------------------------------------
# historical statistics (imported, never invented)
# ---------------------------------------------------------------------------
def _dataset(rows: str, **meta):
    metadata = {"source_key": "test-yearbook-2024", "title": "Test table (fixture data, not real statistics)",
                "publisher": "Test publisher", "publication_year": 2024, "reference_period": "2023-24",
                "geographic_level": "district", "url": "https://example.org/table.pdf",
                "methodology": "fixture", "license": "fixture"}
    metadata.update(meta)
    return ("crop,district,reference_period,season,production_tonnes,area_hectares\n" + rows).encode(), metadata


def test_historical_data_is_unavailable_until_imported_then_traceable(intel):
    client, _, engine = intel
    before = ok(client, "/api/intelligence/historical", crop_id=POTATO)
    assert before == {"crop": before["crop"], "available": False, "periods": [], "period": None, "season": None,
                      "rows": [], "sources": []}

    csv_bytes, metadata = _dataset("Potato,Bogra,2023-24,all,1200.50,100\n1,11,2023-24,all,900,\n")
    with engine.begin() as conn:
        crops, districts = historical_import.load_lookups(conn)
        validation = historical_import.validate_dataset(csv_bytes, metadata, crops=crops, districts=districts)
        assert validation.ok, validation.errors
        assert historical_import.conflicts(conn, validation) == []
        assert historical_import.apply(conn, validation) == 2
    with engine.begin() as conn:
        again = historical_import.validate_dataset(csv_bytes, metadata, crops=crops, districts=districts)
        assert len(historical_import.conflicts(conn, again)) == 2  # same key and same file

    body = ok(client, "/api/intelligence/historical", crop_id=POTATO)
    assert body["available"] is True and body["period"] == "2023-24" and body["season"] == "all"
    assert [(r["name_en"], r["production_tonnes"], r["area_hectares"]) for r in body["rows"]] == [
        ("Bogura", "1200.50", "100.00"), ("Naogaon", "900.00", None)]
    assert body["sources"][0]["source_key"] == "test-yearbook-2024"
    assert body["sources"][0]["url"] == "https://example.org/table.pdf"
    ranking = ok(client, "/api/intelligence/rankings", crop_id=POTATO, metric="historical")
    assert [(r["name_en"], r["unit"]) for r in ranking["rows"]] == [("Bogura", "tonnes"), ("Naogaon", "tonnes")]
    assert ranking["period"] == "2023-24"
    assert ok(client, "/api/intelligence/overview", crop_id=POTATO)["historical_available"] is True
    # marketplace stock is unaffected by imported statistics
    assert by_unit(ok(client, "/api/intelligence/overview", crop_id=POTATO)["availability"])["kg"]["quantity"] == "3750.00"


def test_seasonal_rows_are_summed_without_double_counting(intel):
    client, _, engine = intel
    csv_bytes, metadata = _dataset("Rice,Naogaon,2023-24,aus,100,\nRice,Naogaon,2023-24,aman,250,\n"
                                   "Rice,Bogura,2023-24,boro,50,\n", source_key="test-rice-seasons")
    with engine.begin() as conn:
        crops, districts = historical_import.load_lookups(conn)
        validation = historical_import.validate_dataset(csv_bytes, metadata, crops=crops, districts=districts)
        historical_import.apply(conn, validation)
    body = ok(client, "/api/intelligence/historical", crop_id=RICE)
    assert body["season"] == "seasons"
    assert [(r["name_en"], r["production_tonnes"]) for r in body["rows"]] == [("Naogaon", "350.00"), ("Bogura", "50.00")]


# ---------------------------------------------------------------------------
# places, hierarchy, local listings
# ---------------------------------------------------------------------------
def test_place_search_in_english_and_bangla(intel):
    client, _, _ = intel
    english = ok(client, "/api/intelligence/places", q="bogura")
    assert [(h["level"], h["id"]) for h in english][:2] == [("district", 10), ("upazila", 101)]
    for spelling in (BOGURA_BN, BOGURA_BN_DECOMPOSED, f"  {BOGURA_BN}‌ "):
        found = ok(client, "/api/intelligence/places", q=spelling)
        assert ("district", 10) in [(h["level"], h["id"]) for h in found], spelling
    union = ok(client, "/api/intelligence/places", q="boalia")
    assert union[0]["level"] == "union" and union[0]["upazila_id"] == 110 and union[0]["district_id"] == 11
    assert union[0]["district_name_en"] == "Naogaon"
    assert ok(client, "/api/intelligence/places", q="%") == []  # LIKE wildcards are literal
    assert get(client, "/api/intelligence/places", q="").status_code == 422


def test_hierarchy_lists_divisions_and_districts(intel):
    client, _, _ = intel
    body = ok(client, "/api/intelligence/hierarchy", token=D)
    assert [d["name_en"] for d in body["divisions"]] == ["Dhaka", "Rajshahi"]
    assert {d["id"]: d["parent_id"] for d in body["districts"]} == {10: 1, 11: 1, 30: 3}


def test_local_listings_reuse_the_marketplace_rules(intel):
    client, _, _ = intel
    body = ok(client, "/api/intelligence/listings", crop_id=POTATO, district_id=10)
    assert {i["listing_id"] for i in body["items"]} == {L[1], L[2]}  # not cancelled L5 or sold-out L6
    assert body["total"] == 2
    cheapest = ok(client, "/api/intelligence/listings", crop_id=POTATO, district_id=10, sort="price_asc")
    assert [i["listing_id"] for i in cheapest["items"]] == [L[2], L[1]]
    sherpur = ok(client, "/api/intelligence/listings", crop_id=POTATO, upazila_id=100)
    assert [i["listing_id"] for i in sherpur["items"]] == [L[1]]
    naogaon = ok(client, "/api/intelligence/listings", crop_id=POTATO, district_id=11)
    assert [i["listing_id"] for i in naogaon["items"]] == [L[3]]  # not the expired L4
    farmer_view = ok(client, "/api/intelligence/listings", token=F, crop_id=CAULI)
    assert {i["selling_unit"] for i in farmer_view["items"]} == {"piece"}
    paged = ok(client, "/api/intelligence/listings", crop_id=POTATO, page_size=1, page=2)
    assert paged["total"] == 4 and paged["pages"] == 4 and len(paged["items"]) == 1
    for item in body["items"]:
        assert "phone" not in json.dumps(item) and FARMER not in json.dumps(item)


def test_roles_and_authentication(intel):
    client, _, _ = intel
    assert get(client, "/api/intelligence/overview", token=None).status_code == 401
    assert get(client, "/api/intelligence/overview", token=D).status_code == 200
    assert get(client, "/api/intelligence/overview", token=F2).status_code == 200
    assert get(client, "/api/intelligence/listings", token=D).status_code == 403
    assert get(client, "/api/intelligence/listings", token=None).status_code == 401


def test_results_are_cached_for_the_configured_time(intel, monkeypatch):
    client, Session, _ = intel
    monkeypatch.setenv("INTELLIGENCE_CACHE_SECONDS", "300")
    first = ok(client, "/api/intelligence/overview", crop_id=RICE)
    with Session() as db:
        db.execute(text(f"UPDATE listings SET available_qty_kg = 100 WHERE listing_id = '{L[10]}'"))
        db.commit()
    assert ok(client, "/api/intelligence/overview", crop_id=RICE) == first  # served from cache
    intelligence_services.clear_cache()
    fresh = ok(client, "/api/intelligence/overview", crop_id=RICE)
    assert fresh["availability"][0]["quantity"] == "100.00"
    monkeypatch.setenv("INTELLIGENCE_CACHE_SECONDS", "0")


def test_csv_reader_rejects_bad_files():
    crops, districts = {1: "Potato"}, {10: "Bogura"}
    good_meta = _dataset("")[1]
    bad = historical_import.validate_dataset(
        b"crop,district,reference_period,production_tonnes\nMango,Bogura,2023-24,10\n"
        b"Potato,Atlantis,2023-24,10\nPotato,Bogura,2022-23,10\nPotato,Bogura,2023-24,-1\n"
        b"Potato,Bogura,2023-24,1.234\n",
        good_meta, crops=crops, districts=districts)
    text_errors = "\n".join(bad.errors)
    for expected in ("crop 'Mango'", "district 'Atlantis'", "differs from the metadata", "0 or more",
                     "more than two decimals"):
        assert expected in text_errors
    assert not bad.ok
    dupes = historical_import.validate_dataset(
        b"crop,district,reference_period,production_tonnes\nPotato,Bogura,2023-24,1\npotato,BOGRA,2023-24,2\n",
        good_meta, crops=crops, districts=districts)
    assert any("duplicates line 2" in e for e in dupes.errors)
    meta_errors = historical_import.validate_metadata({**good_meta, "geographic_level": "union", "url": "ftp://x"})[1]
    assert len(meta_errors) == 2
    assert historical_import.validate_dataset(b"crop,district\n", good_meta, crops=crops, districts=districts).errors
