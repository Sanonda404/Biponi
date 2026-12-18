"""Buyer marketplace API against a real PostgreSQL database (opt-in, see pg_support.py).

The seed mirrors what the farmer side writes into `listings` / `listing_media`, plus
every way a listing can be unavailable. Firebase is mocked (fake_verifier).
"""

import json
from uuid import UUID, uuid4

import pytest
from sqlalchemy import event, select

from src.models.models import BuyerProfile, Listing, User
from src.schemas.enums import ListingStatus, UserRole
from tests.conftest import BUYER_PHONE, DRIVER_PHONE, FARMER_PHONE, NEW_PHONE, bearer
from tests.pg_support import add_listing_reviewer, approve_listing, area_sql, build_database, point_sql, requires_postgres
from tests.test_geometry import multipolygon, polygon, square

pytestmark = requires_postgres

FARMER_1 = "11111111-1111-1111-1111-111111111111"
FARMER_2 = "22222222-2222-2222-2222-222222222222"
BUYER = "33333333-3333-3333-3333-333333333333"
DRIVER = "44444444-4444-4444-4444-444444444444"
POINT = "55555555-5555-5555-5555-555555555555"

L_POTATO = "a0000000-0000-0000-0000-000000000001"   # district Bogura, union Kusumbi, 25/kg, 3 days old
L_MANGO = "a0000000-0000-0000-0000-000000000002"    # district Rajshahi, 120/kg, 1 day old
L_RICE = "a0000000-0000-0000-0000-000000000003"     # no location, 40/kg, newest
L_CHILI = "a0000000-0000-0000-0000-000000000004"    # Rajshahi, 60/kg, oldest, upcoming harvest
L_LENTIL = "a0000000-0000-0000-0000-000000000005"   # Bogura/Mirzapur, 90/kg, crop name contains %
AVAILABLE = {L_POTATO, L_MANGO, L_RICE, L_CHILI, L_LENTIL}
NEWEST_FIRST = [L_RICE, L_MANGO, L_POTATO, L_LENTIL, L_CHILI]
CHEAPEST_FIRST = [L_POTATO, L_RICE, L_CHILI, L_LENTIL, L_MANGO]
UNAVAILABLE = {
    "sold": "b0000000-0000-0000-0000-000000000001",
    "cancelled": "b0000000-0000-0000-0000-000000000002",
    "expired_status": "b0000000-0000-0000-0000-000000000003",
    "expired_date": "b0000000-0000-0000-0000-000000000004",
    "no_stock": "b0000000-0000-0000-0000-000000000005",
    "reserved": "b0000000-0000-0000-0000-000000000006",
}

GEOGRAPHY = """
INSERT INTO divisions (division_id, name_en, name_bn) VALUES (1, 'Rajshahi Division', 'রাজশাহী বিভাগ');
INSERT INTO districts (district_id, division_id, name_en, name_bn) VALUES
    (20, 1, 'Rajshahi', 'রাজশাহী'), (10, 1, 'Bogura', 'বগুড়া');
INSERT INTO upazilas (upazila_id, district_id, name_en, name_bn) VALUES
    (100, 10, 'Sherpur', 'শেরপুর'), (200, 20, 'Paba', 'পবা');
INSERT INTO unions (union_id, upazila_id, name_en, name_bn) VALUES
    (1001, 100, 'Kusumbi', 'কুসুম্বী'), (1002, 100, 'Mirzapur', 'মির্জাপুর'), (2001, 200, 'Harian', 'হরিয়ান');
"""


# Kusumbi's area: a square whose centre is 24.85 N, 89.37 E (the listing's map position).
KUSUMBI_AREA = multipolygon(polygon(square(89.30, 24.78, 0.14)))


def marketplace_seed(postgis: bool) -> str:
    return GEOGRAPHY + f"""
UPDATE unions SET geom = {area_sql(KUSUMBI_AREA, postgis)} WHERE union_id = 1001;
INSERT INTO crops (crop_id, name_en, name_bn, category, default_unit) OVERRIDING SYSTEM VALUE VALUES
    (1, 'Potato', 'আলু', 'vegetable', 'kg'), (2, 'Mango', 'আম', 'fruit', 'kg'),
    (3, 'Rice', 'ধান', 'grain', 'kg'), (4, 'Green Chili', 'কাঁচা মরিচ', 'spice', 'kg'),
    (5, 'Lentil 50%', 'মসুর ডাল', 'pulse', 'kg');

INSERT INTO users (user_id, phone, full_name, role, union_id, is_verified, avg_rating, created_at) VALUES
    ('{FARMER_1}', '{FARMER_PHONE}', 'Rahim Uddin', 'farmer', 1001, true, 4.50, '2026-01-15T08:00:00Z'),
    ('{FARMER_2}', '+8801722000010', 'Salma Begum', 'farmer', 2001, false, NULL, now()),
    ('{BUYER}', '{BUYER_PHONE}', 'Dhaka Fresh Mart', 'buyer', 1002, false, NULL, now()),
    ('{DRIVER}', '{DRIVER_PHONE}', 'Sumon', 'driver', NULL, false, NULL, now());
INSERT INTO farmer_profiles (user_id) VALUES ('{FARMER_1}'), ('{FARMER_2}');
INSERT INTO buyer_profiles (user_id, business_name, buyer_type) VALUES ('{BUYER}', 'Dhaka Fresh Mart', 'retailer');
INSERT INTO driver_profiles (user_id) VALUES ('{DRIVER}');

INSERT INTO collection_points (point_id, name, union_id, location, is_active) VALUES
    ('{POINT}', 'Sherpur Hub', 1001, {point_sql(89.40, 24.66, postgis)}, true);

INSERT INTO listings (listing_id, farmer_id, crop_id, union_id, collection_point_id, quantity_kg,
                      available_qty_kg, asking_price_per_kg, grade, harvest_date, available_from,
                      expires_at, location, status, created_at) VALUES
    ('{L_POTATO}', '{FARMER_1}', 1, 1001, '{POINT}', 800, 500, 25.00, 'A', '2026-12-01', NULL, NULL,
        {point_sql(89.37, 24.85, postgis)}, 'active', now() - interval '3 days'),
    ('{L_MANGO}', '{FARMER_2}', 2, 2001, NULL, 200, 200, 120.00, 'B', NULL, NULL, NULL, NULL, 'active',
        now() - interval '1 day'),
    ('{L_RICE}', '{FARMER_1}', 3, NULL, NULL, 1000, 1000, 40.00, 'ungraded', NULL, NULL, NULL, NULL, 'active',
        now() - interval '2 hours'),
    ('{L_CHILI}', '{FARMER_2}', 4, 2001, NULL, 50, 50, 60.00, NULL, NULL, now() + interval '7 days',
        now() + interval '10 days', NULL, 'active', now() - interval '5 days'),
    ('{L_LENTIL}', '{FARMER_1}', 5, 1002, NULL, 100, 100, 90.00, 'A', NULL, NULL, NULL, NULL, 'active',
        now() - interval '4 days'),
    ('{UNAVAILABLE["sold"]}', '{FARMER_1}', 1, 1001, NULL, 100, 100, 10.00, NULL, NULL, NULL, NULL, NULL, 'sold', now()),
    ('{UNAVAILABLE["cancelled"]}', '{FARMER_2}', 2, 2001, NULL, 100, 100, 10.00, NULL, NULL, NULL, NULL, NULL, 'cancelled', now()),
    ('{UNAVAILABLE["expired_status"]}', '{FARMER_1}', 3, NULL, NULL, 100, 100, 10.00, NULL, NULL, NULL, NULL, NULL, 'expired', now()),
    ('{UNAVAILABLE["expired_date"]}', '{FARMER_1}', 3, NULL, NULL, 100, 100, 10.00, NULL, NULL, NULL,
        now() - interval '1 day', NULL, 'active', now()),
    ('{UNAVAILABLE["no_stock"]}', '{FARMER_1}', 1, 1001, NULL, 100, 0, 10.00, NULL, NULL, NULL, NULL, NULL, 'active', now()),
    ('{UNAVAILABLE["reserved"]}', '{FARMER_2}', 4, 2001, NULL, 100, 100, 10.00, NULL, NULL, NULL, NULL, NULL, 'reserved', now());

INSERT INTO listing_media (media_id, listing_id, storage_url, media_type) VALUES
    ('00000000-0000-0000-0000-0000000000a1', '{L_POTATO}', 'https://cdn.example.com/potato-1.jpg', 'photo'),
    ('00000000-0000-0000-0000-0000000000a2', '{L_POTATO}', 'javascript:alert(1)', 'photo'),
    ('00000000-0000-0000-0000-0000000000a3', '{L_POTATO}', 'https://cdn.example.com/potato.mp4', 'video'),
    ('00000000-0000-0000-0000-0000000000b1', '{L_MANGO}', 'https://cdn.example.com/mango.jpg', NULL),
    ('00000000-0000-0000-0000-0000000000c1', '{UNAVAILABLE["sold"]}', 'https://cdn.example.com/sold.jpg', 'photo');
"""


@pytest.fixture
def market(pg_engine, pg_client_factory):
    build_database(pg_engine, marketplace_seed)
    add_listing_reviewer(pg_engine)
    return pg_client_factory(pg_engine)


def get_listings(client, token="buyer-token", **params):
    return client.get("/api/listings", params=params, headers=bearer(token))


def ids(response) -> list[str]:
    assert response.status_code == 200, response.text
    return [item["listing_id"] for item in response.json()["items"]]


# ---------------------------------------------------------------------------
# listing retrieval
# ---------------------------------------------------------------------------
def test_only_available_listings_are_returned(market):
    client, _ = market
    response = get_listings(client, page_size=48)
    assert set(ids(response)) == AVAILABLE
    assert response.json()["total"] == 5


def test_card_shape_and_public_farmer_information(market):
    client, _ = market
    items = {item["listing_id"]: item for item in get_listings(client).json()["items"]}
    potato = items[L_POTATO]

    assert potato["crop"] == {
        "crop_id": 1, "name_en": "Potato", "name_bn": "আলু", "category": "vegetable", "default_unit": "kg",
        "product_group": "crops",  # migration 016
    }
    assert (potato["asking_price_per_kg"], potato["available_qty_kg"], potato["quantity_kg"]) == ("25.00", "500.00", "800.00")
    # listings.grade is no longer mapped (commit 15b348d): the API reports no grade even when the row has one.
    assert (potato["grade"], potato["harvest_date"], potato["status"]) == (None, "2026-12-01", "active")
    assert potato["location"] == {
        "union": {"id": 1001, "name_en": "Kusumbi", "name_bn": "কুসুম্বী"},
        "upazila": {"id": 100, "name_en": "Sherpur", "name_bn": "শেরপুর"},
        "district": {"id": 10, "name_en": "Bogura", "name_bn": "বগুড়া"},
    }
    assert potato["photo_url"] == "https://cdn.example.com/potato-1.jpg"
    assert items[L_MANGO]["photo_url"] == "https://cdn.example.com/mango.jpg"  # media_type NULL counts as photo
    assert items[L_RICE]["location"] is None and items[L_RICE]["photo_url"] is None

    # Only the farmer's public profile: no phone, user id or Firebase UID anywhere.
    assert potato["farmer"] == {"full_name": "Rahim Uddin", "is_verified": True, "avg_rating": "4.50",
                                "review_count": 0, "community_badges": [],  # Milestone 7 reputation
                                "seller_type": "individual", "farm_name": None, "farm_type": None}  # migration 017
    body = json.dumps(get_listings(client, page_size=48).json())
    for private in (FARMER_PHONE, "+8801722000010", FARMER_1, FARMER_2, "uid-farmer", "firebase_uid", "phone"):
        assert private not in body


# ---------------------------------------------------------------------------
# search
# ---------------------------------------------------------------------------
@pytest.mark.parametrize(
    "q, expected",
    [
        ("pot", {L_POTATO}),
        ("POTATO", {L_POTATO}),
        ("  potato  ", {L_POTATO}),
        ("আম", {L_MANGO}),
        ("মরিচ", {L_CHILI}),
        ("50%", {L_LENTIL}),
        ("%", {L_LENTIL}),  # wildcard characters are matched literally
        ("_", set()),
        ("durian", set()),
        ("   ", AVAILABLE),  # empty search = everything
    ],
)
def test_search_by_crop_name(market, q, expected):
    client, _ = market
    response = get_listings(client, q=q, page_size=48)
    assert set(ids(response)) == expected
    assert response.json()["total"] == len(expected)


def test_search_too_long_is_rejected(market):
    client, _ = market
    assert get_listings(client, q="x" * 81).status_code == 422


def test_no_results_page(market):
    client, _ = market
    body = get_listings(client, q="durian").json()
    assert body == {"items": [], "total": 0, "page": 1, "page_size": 12, "pages": 0}


# ---------------------------------------------------------------------------
# filters
# ---------------------------------------------------------------------------
@pytest.mark.parametrize(
    "category, expected",
    [("vegetable", {L_POTATO}), ("fruit", {L_MANGO}), ("grain", {L_RICE}), ("spice", {L_CHILI}),
     ("pulse", {L_LENTIL}), ("other", set())],
)
def test_category_filter(market, category, expected):
    client, _ = market
    assert set(ids(get_listings(client, category=category))) == expected


def test_invalid_category_is_rejected(market):
    client, _ = market
    assert get_listings(client, category="Vegetables").status_code == 422


@pytest.mark.parametrize(
    "params, expected",
    [
        ({"district_id": 10}, {L_POTATO, L_LENTIL}),
        ({"district_id": 20}, {L_MANGO, L_CHILI}),
        ({"upazila_id": 200}, {L_MANGO, L_CHILI}),
        ({"union_id": 1002}, {L_LENTIL}),
        ({"district_id": 10, "union_id": 1001}, {L_POTATO}),
        ({"district_id": 10, "category": "vegetable"}, {L_POTATO}),
        ({"district_id": 99}, set()),
    ],
)
def test_location_filters(market, params, expected):
    client, _ = market
    assert set(ids(get_listings(client, **params))) == expected


@pytest.mark.parametrize("params", [{"district_id": 0}, {"union_id": -1}, {"upazila_id": "abc"}])
def test_invalid_location_ids_are_rejected(market, params):
    client, _ = market
    assert get_listings(client, **params).status_code == 422


# ---------------------------------------------------------------------------
# sorting and pagination
# ---------------------------------------------------------------------------
@pytest.mark.parametrize(
    "sort, expected",
    [("newest", NEWEST_FIRST), ("price_asc", CHEAPEST_FIRST), ("price_desc", CHEAPEST_FIRST[::-1])],
)
def test_sorting(market, sort, expected):
    client, _ = market
    assert ids(get_listings(client, sort=sort)) == expected


def test_default_sort_is_newest_and_unknown_sort_rejected(market):
    client, _ = market
    assert ids(get_listings(client)) == NEWEST_FIRST
    assert get_listings(client, sort="cheapest").status_code == 422


def test_pagination(market):
    client, _ = market
    pages = [get_listings(client, page_size=2, page=page).json() for page in (1, 2, 3, 4)]
    assert [p["items"] and [i["listing_id"] for i in p["items"]] for p in pages[:3]] == [
        NEWEST_FIRST[0:2], NEWEST_FIRST[2:4], NEWEST_FIRST[4:5],
    ]
    assert all((p["total"], p["pages"], p["page_size"]) == (5, 3, 2) for p in pages)
    assert pages[3]["items"] == [] and pages[3]["page"] == 4  # past the end: empty, not an error


def test_pagination_keeps_filters_and_sort(market):
    client, _ = market
    first = get_listings(client, district_id=20, sort="price_desc", page_size=1, page=1).json()
    second = get_listings(client, district_id=20, sort="price_desc", page_size=1, page=2).json()
    assert [first["items"][0]["listing_id"], second["items"][0]["listing_id"]] == [L_MANGO, L_CHILI]
    assert first["total"] == second["total"] == 2


@pytest.mark.parametrize("params", [{"page": 0}, {"page_size": 0}, {"page_size": 49}, {"page": "two"}])
def test_invalid_pagination_is_rejected(market, params):
    client, _ = market
    assert get_listings(client, **params).status_code == 422


def test_query_count_does_not_grow_with_page_size(market, pg_engine):
    client, _ = market
    get_listings(client)  # first request links the Firebase UID to the account (extra writes)
    statements: list[str] = []

    def count(_conn, _cursor, statement, *_args):
        statements.append(statement)

    event.listen(pg_engine, "before_cursor_execute", count)
    try:
        get_listings(client, page_size=1)
        small = len(statements)
        statements.clear()
        get_listings(client, page_size=5)
        large = len(statements)
    finally:
        event.remove(pg_engine, "before_cursor_execute", count)
    assert small == large
    assert large <= 5  # user lookup, count, rows, media (+ pre-ping)


# ---------------------------------------------------------------------------
# listing details
# ---------------------------------------------------------------------------
def test_listing_detail(market):
    client, _ = market
    response = client.get(f"/api/listings/{L_POTATO}", headers=bearer("buyer-token"))
    assert response.status_code == 200, response.text
    detail = response.json()

    assert detail["crop"]["name_en"] == "Potato"
    assert detail["asking_price_per_kg"] == "25.00" and detail["available_qty_kg"] == "500.00"
    assert detail["harvest_date"] == "2026-12-01" and detail["grade"] is None
    assert [p["url"] for p in detail["photos"]] == [
        "https://cdn.example.com/potato-1.jpg", "https://cdn.example.com/potato.mp4",
    ]  # javascript: URL dropped
    assert [p["media_type"] for p in detail["photos"]] == ["photo", "video"]
    assert detail["photo_url"] == "https://cdn.example.com/potato-1.jpg"
    assert detail["coordinates"] == pytest.approx({"lat": 24.85, "lng": 89.37})  # inside its union, Kusumbi
    point = detail["collection_point"]
    assert (point["name"], point["is_active"], point["union"]["name_en"]) == ("Sherpur Hub", True, "Kusumbi")
    assert point["coordinates"] == pytest.approx({"lat": 24.66, "lng": 89.40})
    assert detail["farmer"] == {
        "full_name": "Rahim Uddin", "is_verified": True, "avg_rating": "4.50",
        "member_since": "2026-01-15", "active_listings": 3,
        "review_count": 0, "community_badges": [],  # Milestone 7 reputation
        "seller_type": "individual", "farm_name": None, "farm_type": None,  # migration 017
    }
    assert FARMER_PHONE not in response.text and FARMER_1 not in response.text


def test_listing_detail_without_optional_data(market):
    client, _ = market
    detail = client.get(f"/api/listings/{L_RICE}", headers=bearer("buyer-token")).json()
    assert detail["photos"] == [] and detail["collection_point"] is None
    assert detail["coordinates"] is None and detail["location"] is None  # not the farmer's home union
    mango = client.get(f"/api/listings/{L_MANGO}", headers=bearer("buyer-token")).json()
    assert mango["location"]["union"]["id"] == 2001 and mango["coordinates"] is None  # union without an area


@pytest.mark.parametrize("reason", sorted(UNAVAILABLE))
def test_unavailable_listing_detail_is_not_found(market, reason):
    client, _ = market
    response = client.get(f"/api/listings/{UNAVAILABLE[reason]}", headers=bearer("buyer-token"))
    assert response.status_code == 404
    assert response.json() == {"detail": "This listing was not found or is no longer available."}


def test_unknown_and_malformed_listing_ids(market):
    client, _ = market
    assert client.get(f"/api/listings/{uuid4()}", headers=bearer("buyer-token")).status_code == 404
    assert client.get("/api/listings/not-a-uuid", headers=bearer("buyer-token")).status_code == 422


# ---------------------------------------------------------------------------
# authorization: the database role decides, never the client
# ---------------------------------------------------------------------------
@pytest.mark.parametrize("token", ["farmer-token", "driver-token"])
def test_non_buyers_cannot_use_the_marketplace(market, token):
    client, _ = market
    assert get_listings(client, token=token).status_code == 403
    assert client.get(f"/api/listings/{L_POTATO}", headers=bearer(token)).status_code == 403


def test_unauthenticated_and_unregistered_access(market):
    client, _ = market
    assert client.get("/api/listings").status_code == 401
    assert client.get(f"/api/listings/{L_POTATO}").status_code == 401
    response = get_listings(client, token="new-token")
    assert response.status_code == 403 and response.json()["detail"] == "Registration required."


def test_role_query_parameter_is_ignored(market):
    """A farmer cannot become a buyer by asking for it."""
    client, _ = market
    assert get_listings(client, token="farmer-token", role="buyer").status_code == 403


# ---------------------------------------------------------------------------
# location options
# ---------------------------------------------------------------------------
def test_location_options_cascade(market):
    client, _ = market
    response = client.get("/api/locations", headers=bearer("buyer-token"))
    assert response.status_code == 200, response.text
    body = response.json()
    assert [d["name_en"] for d in body["districts"]] == ["Bogura", "Rajshahi"]
    assert body["upazilas"] == [] and body["unions"] == []
    assert body["home"]["union"]["name_en"] == "Mirzapur" and body["home"]["district"]["id"] == 10

    body = client.get("/api/locations", params={"district_id": 10, "upazila_id": 100}, headers=bearer("buyer-token")).json()
    assert [u["name_en"] for u in body["upazilas"]] == ["Sherpur"]
    assert [u["name_en"] for u in body["unions"]] == ["Kusumbi", "Mirzapur"]


def test_location_options_need_a_registered_user(market):
    client, _ = market
    assert client.get("/api/locations").status_code == 401
    assert client.get("/api/locations", headers=bearer("new-token")).status_code == 403
    assert client.get("/api/locations", headers=bearer("farmer-token")).status_code == 200


def test_empty_catalog_and_geography(pg_engine, pg_client_factory):
    """The live database starts with no crops, listings or geography."""
    build_database(pg_engine, f"""
        INSERT INTO users (phone, full_name, role) VALUES ('{BUYER_PHONE}', 'Dhaka Fresh Mart', 'buyer');
    """)
    client, _ = pg_client_factory(pg_engine)
    assert get_listings(client).json() == {"items": [], "total": 0, "page": 1, "page_size": 12, "pages": 0}
    assert client.get("/api/locations", headers=bearer("buyer-token")).json() == {
        "districts": [], "upazilas": [], "unions": [], "home": None,
    }


# ---------------------------------------------------------------------------
# buyer registration and farmer <-> buyer integration
# ---------------------------------------------------------------------------
def test_buyer_registration_then_marketplace_access(market):
    client, Session = market
    created = client.post(
        "/api/auth/register",
        json={"role": "buyer", "full_name": "Karwan Bazar Traders", "preferred_language": "en", "upazila_id": 100,
              "profile": {"business_name": "Karwan Bazar Traders", "buyer_type": "wholesaler"}},
        headers=bearer("new-token"),
    )
    assert created.status_code == 201, created.text
    assert created.json()["user"]["role"] == "buyer"
    assert created.json()["profile"]["buyer_type"] == "wholesaler"

    with Session() as db:
        user = db.scalar(select(User).where(User.phone == NEW_PHONE))
        assert user.role is UserRole.BUYER and user.firebase_uid == "uid-new"
        assert db.get(BuyerProfile, user.user_id).business_name == "Karwan Bazar Traders"
        farmer = db.scalar(select(User).where(User.phone == FARMER_PHONE))
        assert farmer.role is UserRole.FARMER  # untouched

    assert set(ids(get_listings(client, token="new-token", page_size=48))) == AVAILABLE
    assert client.patch("/api/auth/me", json={"role": "farmer"}, headers=bearer("new-token")).status_code == 422
    assert client.get("/api/auth/me", headers=bearer("new-token")).json()["user"]["role"] == "buyer"


def test_farmer_created_listing_reaches_buyers_and_leaves_when_sold(market):
    """The contract with the farmer side: a row in `listings`, approved by a reviewer (migration 011)."""
    client, Session = market
    new_id = uuid4()
    with Session() as db:
        db.add(Listing(
            listing_id=new_id, farmer_id=UUID(FARMER_1), crop_id=2, union_id=1001,
            quantity_kg=300, available_qty_kg=300, asking_price_per_kg=95,
        ))  # status and created_at come from the database defaults
        db.commit()

    # Migration 011: the database default is pending_review, which buyers never see.
    with Session() as db:
        assert db.get(Listing, new_id).status is ListingStatus.PENDING_REVIEW
    assert str(new_id) not in ids(get_listings(client, page_size=48))
    assert client.get(f"/api/listings/{new_id}", headers=bearer("buyer-token")).status_code == 404
    approve_listing(client, str(new_id))

    newest = get_listings(client).json()["items"][0]
    assert newest["listing_id"] == str(new_id) and newest["status"] == "active"
    assert newest["crop"]["name_en"] == "Mango"

    with Session() as db:
        db.get(Listing, new_id).status = ListingStatus.SOLD
        db.commit()
    assert str(new_id) not in ids(get_listings(client, page_size=48))
    assert client.get(f"/api/listings/{new_id}", headers=bearer("buyer-token")).status_code == 404
