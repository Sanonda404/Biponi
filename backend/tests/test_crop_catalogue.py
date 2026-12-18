"""The existing crop catalogue is the single source of truth.

The rows below are copied from the production crops table (same crop_id, names, category
and unit): ids do not start at 1, some crops are sold by the maund or the piece, and several
Bangla names contain য় / ড়, which keyboards can type in two Unicode forms.

The API must return these rows unchanged, search them in both languages, filter by the
database's categories, accept only existing crop ids for listings, keep the crop reference
on a listing, and never change the crops table. PostgreSQL tests are opt-in
(BIPONI_PG_TEST_URL, a throwaway database); the normalisation tests always run.
"""

from __future__ import annotations

import unicodedata

import pytest
from sqlalchemy import text

from src.services.listing_services import normalize_search
from tests.conftest import BUYER_PHONE, FARMER_PHONE, bearer
from tests.pg_support import add_listing_reviewer, approve_listing, build_database, requires_postgres

FARMER = "30000000-0000-4000-8000-000000000001"
BUYER = "30000000-0000-4000-8000-000000000002"

# পেঁয়াজ as stored (NFC: য + nukta) and as some keyboards type it (precomposed য়, U+09DF)
ONION_BN = "পেঁয়াজ"
ONION_BN_PRECOMPOSED = "পেঁয়াজ"

CATALOGUE = [  # (crop_id, name_en, name_bn, category, default_unit) from production
    (9, "Lentil (Masur)", "মসুর", "pulse", "kg"),
    (31, "Onion", ONION_BN, "spice", "maund"),
    (45, "Potato", "আলু", "vegetable", "maund"),
    (46, "Sweet Potato", "মিষ্টি আলু", "vegetable", "kg"),
    (56, "Cauliflower", "ফুলকপি", "vegetable", "piece"),
    (104, "Guava", "পেয়ারা", "fruit", "kg"),
]

SEED = f"""
INSERT INTO divisions (division_id, name_en, name_bn) VALUES (1, 'Rajshahi Division', 'রাজশাহী বিভাগ');
INSERT INTO districts (district_id, division_id, name_en, name_bn) VALUES (10, 1, 'Bogura', 'বগুড়া');
INSERT INTO upazilas (upazila_id, district_id, name_en, name_bn) VALUES (100, 10, 'Sherpur', 'শেরপুর');
INSERT INTO unions (union_id, upazila_id, name_en, name_bn) VALUES (1001, 100, 'Khamarkandi', 'খামারকান্দি');
INSERT INTO users (user_id, phone, full_name, role, union_id, is_verified) VALUES
    ('{FARMER}', '{FARMER_PHONE}', 'Rahima Khatun', 'farmer', 1001, true),
    ('{BUYER}', '{BUYER_PHONE}', 'Dhaka Fresh Mart', 'buyer', NULL, false);
INSERT INTO farmer_profiles (user_id) VALUES ('{FARMER}');
INSERT INTO buyer_profiles (user_id, business_name, buyer_type, delivery_address) VALUES
    ('{BUYER}', 'Dhaka Fresh Mart', 'retailer', 'Dhanmondi, Dhaka');
"""

F, B = "farmer-token", "buyer-token"


# ---------------------------------------------------------------------------
# search normalisation (no database)
# ---------------------------------------------------------------------------
def test_search_text_is_unicode_normalised():
    assert ONION_BN_PRECOMPOSED != ONION_BN
    assert normalize_search(ONION_BN_PRECOMPOSED) == ONION_BN
    assert normalize_search(f"  {ONION_BN_PRECOMPOSED}   ") == ONION_BN
    assert normalize_search("  sweet   potato ") == "sweet potato"
    assert normalize_search("   ") is None
    assert normalize_search(None) is None


def test_catalogue_names_are_stored_normalised():
    for _, name_en, name_bn, *_ in CATALOGUE:
        assert unicodedata.normalize("NFC", name_bn) == name_bn
        assert unicodedata.normalize("NFC", name_en) == name_en


# ---------------------------------------------------------------------------
# against PostgreSQL
# ---------------------------------------------------------------------------
@pytest.fixture
def api(pg_engine, pg_client_factory):
    build_database(pg_engine, SEED, keep_product_seed=False)  # this file loads its own catalogue
    with pg_engine.begin() as conn:
        conn.execute(
            text("INSERT INTO crops (crop_id, name_en, name_bn, category, default_unit) OVERRIDING SYSTEM VALUE"
                 " VALUES (:i, :en, :bn, :c, :u)"),
            [dict(zip(("i", "en", "bn", "c", "u"), row)) for row in CATALOGUE],
        )
        conn.execute(text(f"UPDATE users SET firebase_uid = CASE user_id WHEN '{FARMER}' THEN 'uid-farmer'"
                          f" WHEN '{BUYER}' THEN 'uid-buyer' END"))
    add_listing_reviewer(pg_engine)
    client, Session = pg_client_factory(pg_engine)
    return client, pg_engine


def get(client, path, token, **params):
    return client.get(path, headers=bearer(token), params=params)


def crops_table(engine):
    with engine.connect() as conn:
        rows = conn.execute(text("SELECT * FROM crops ORDER BY crop_id")).all()
        seq = conn.execute(text(
            "SELECT last_value, is_called FROM crops_crop_id_seq"
        )).one()
    return [tuple(r) for r in rows], tuple(seq)


def ids(response):
    assert response.status_code == 200, response.text
    return [c["crop_id"] for c in response.json()]


def create_listing(client, crop_id, **extra):
    """Create, then approve as an administrator: since migration 011 a new listing waits for review
    before buyers can see it. Returns the create response."""
    body = {"crop_id": crop_id, "quantity_kg": "300", "asking_price_per_kg": "30.00", **extra}
    response = client.post("/api/farmer/listings", headers=bearer(F), json=body)
    if response.status_code == 201:
        approve_listing(client, response.json()["listing_id"])
    return response


@requires_postgres
def test_crops_are_returned_exactly_as_stored(api):
    client, _ = api
    response = get(client, "/api/crops", F)
    assert response.status_code == 200
    got = {c["crop_id"]: (c["name_en"], c["name_bn"], c["category"], c["default_unit"]) for c in response.json()}
    assert got == {row[0]: row[1:] for row in CATALOGUE}
    assert ids(get(client, "/api/crops", B)) == ids(response)  # buyers read the same list


@requires_postgres
def test_crop_search_in_english_and_bangla(api):
    client, _ = api
    assert ids(get(client, "/api/crops", F, q="potato")) == [45, 46]
    assert ids(get(client, "/api/crops", F, q="  SWEET  potato ")) == [46]
    assert ids(get(client, "/api/crops", F, q="masur")) == [9]  # the name in brackets
    assert ids(get(client, "/api/crops", F, q="আলু")) == [45, 46]
    assert ids(get(client, "/api/crops", F, q="ফুলকপি")) == [56]
    assert ids(get(client, "/api/crops", F, q=ONION_BN)) == [31]
    assert ids(get(client, "/api/crops", F, q=ONION_BN_PRECOMPOSED)) == [31]
    assert ids(get(client, "/api/crops", F, q="%")) == []  # LIKE wildcards are literal
    assert ids(get(client, "/api/crops", F, q="mango")) == []


@requires_postgres
def test_crop_category_filter_uses_database_categories(api):
    client, _ = api
    assert ids(get(client, "/api/crops", F, category="vegetable")) == [56, 45, 46]  # by English name
    assert ids(get(client, "/api/crops", F, category="spice")) == [31]
    assert ids(get(client, "/api/crops", F, category="pulse")) == [9]
    assert ids(get(client, "/api/crops", F, category="grain")) == []
    assert ids(get(client, "/api/crops", F, category="vegetable", q="sweet")) == [46]
    assert get(client, "/api/crops", F, category="Vegetable").status_code == 422
    assert get(client, "/api/crops", F, category="oilseed").status_code == 422
    assert get(client, "/api/crops", F, q="x" * 81).status_code == 422


@requires_postgres
def test_dashboard_search_parameter_and_full_crop_fields(api):
    """The farmer dashboard calls the same endpoint with search= and reads the season fields."""
    client, _ = api
    assert ids(get(client, "/api/crops", F, search="potato")) == [45, 46]
    assert ids(get(client, "/api/crops", F, search="  SWEET  potato ")) == [46]
    assert ids(get(client, "/api/crops", F, search=ONION_BN_PRECOMPOSED)) == [31]
    assert ids(get(client, "/api/crops", F, search="আলু", category="vegetable")) == [45, 46]
    assert ids(get(client, "/api/crops", F, search="_")) == []  # literal, not a wildcard
    assert ids(get(client, "/api/crops", F, q="onion", search="potato")) == [31]  # q wins
    assert get(client, "/api/crops", F, search="x" * 81).status_code == 422
    crop, = get(client, "/api/crops", F, search="cauliflower").json()
    assert crop == {"crop_id": 56, "name_en": "Cauliflower", "name_bn": "ফুলকপি", "category": "vegetable",
                    "default_unit": "piece", "season_start_month": None, "season_end_month": None,
                    "perishability_days": None, "product_group": "crops"}  # product_group: migration 016
    # every crop, alphabetically by English name
    assert ids(get(client, "/api/crops", B)) == [56, 104, 9, 31, 45, 46]


@requires_postgres
def test_crops_need_a_registered_user(api):
    client, _ = api
    assert client.get("/api/crops").status_code == 401


@requires_postgres
def test_listing_with_a_real_crop_id_keeps_it_after_refresh(api):
    client, _ = api
    created = create_listing(client, 56)
    assert created.status_code == 201, created.text
    listing = created.json()
    assert listing["crop"] == {"crop_id": 56, "name_en": "Cauliflower", "name_bn": "ফুলকপি",
                               "category": "vegetable", "default_unit": "piece", "product_group": "crops"}
    assert listing["quantity_kg"] == "300.00" and listing["asking_price_per_kg"] == "30.00"
    listing_id = listing["listing_id"]

    # the farmer reloads the page
    mine = get(client, f"/api/farmer/listings/{listing_id}", F).json()
    assert mine["crop"]["crop_id"] == 56
    assert [item["crop"]["crop_id"] for item in get(client, "/api/farmer/listings", F).json()["items"]] == [56]

    # the buyer finds it and opens it
    detail = get(client, f"/api/listings/{listing_id}", B)
    assert detail.status_code == 200, detail.text
    assert detail.json()["crop"]["crop_id"] == 56
    assert detail.json()["crop"]["name_bn"] == "ফুলকপি"
    assert detail.json()["farmer"]["full_name"] == "Rahima Khatun"


@requires_postgres
def test_buyer_search_and_category_filter_find_real_listings(api):
    client, _ = api
    assert create_listing(client, 56).status_code == 201
    assert create_listing(client, 31).status_code == 201

    def found(**params):
        response = get(client, "/api/listings", B, **params)
        assert response.status_code == 200, response.text
        return sorted(item["crop"]["crop_id"] for item in response.json()["items"])

    assert found() == [31, 56]
    assert found(q="cauliflower") == [56]
    assert found(q="ফুলকপি") == [56]
    assert found(q=ONION_BN_PRECOMPOSED) == [31]
    assert found(category="spice") == [31]
    assert found(category="vegetable") == [56]
    assert found(category="fruit") == []


@requires_postgres
@pytest.mark.parametrize("crop_id, status", [(9999, 422), (0, 422), (-1, 422), ("abc", 422), (None, 422)])
def test_listing_with_an_invalid_crop_id_is_rejected(api, crop_id, status):
    client, engine = api
    response = create_listing(client, crop_id)
    assert response.status_code == status, response.text
    if crop_id == 9999:
        assert response.json()["detail"] == "Choose a crop from the list."
    with engine.connect() as conn:
        assert conn.execute(text("SELECT count(*) FROM listings")).scalar_one() == 0


@requires_postgres
def test_editing_a_listing_cannot_change_its_crop(api):
    client, _ = api
    listing_id = create_listing(client, 45).json()["listing_id"]
    response = client.patch(f"/api/farmer/listings/{listing_id}", headers=bearer(F), json={"crop_id": 56})
    assert response.status_code == 422  # not an editable field
    assert get(client, f"/api/farmer/listings/{listing_id}", F).json()["crop"]["crop_id"] == 45


@requires_postgres
def test_crop_ids_and_rows_never_change(api):
    client, engine = api
    before = crops_table(engine)
    get(client, "/api/crops", F, q="potato", category="vegetable")
    listing_id = create_listing(client, 104).json()["listing_id"]
    create_listing(client, 9999)
    client.patch(f"/api/farmer/listings/{listing_id}", headers=bearer(F), json={"asking_price_per_kg": "35.00"})
    client.post(f"/api/farmer/listings/{listing_id}/cancel", headers=bearer(F))
    get(client, "/api/listings", B, q="guava")
    assert crops_table(engine) == before
