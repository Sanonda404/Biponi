"""Milestone 4: real listing publishing on PostgreSQL (opt-in, BIPONI_PG_TEST_URL).

Covers listing create / edit / cancel with description and selling unit, real crop ids,
the farmer's own location (district -> upazila -> union), the farmer dashboard's contract on
the same endpoints (its create body, list call and DELETE), photo upload authorization,
ownership, metadata, duplicates, limits, failure clean-up, ordering and deletion, stock
and trade rules in the listing's unit, and what buyers see. Storage is a fake in memory:
Supabase is never contacted.
"""

from __future__ import annotations

import re
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import text

from src.main import app
from src.services.photo_storage import get_photo_storage
from tests.conftest import BUYER_PHONE, FARMER_2_PHONE, FARMER_PHONE, bearer
from tests.pg_support import add_listing_reviewer, approve_listing, build_database, requires_postgres
from tests.photo_support import SECRET, FakeStorage, jpeg, png, webp

pytestmark = requires_postgres

FARMER = "40000000-0000-4000-8000-000000000001"
FARMER_2 = "40000000-0000-4000-8000-000000000002"
BUYER = "40000000-0000-4000-8000-000000000003"
F, F2, B = "farmer-token", "farmer2-token", "buyer-token"
CAULIFLOWER, POTATO, GUAVA = 56, 45, 104  # real catalogue ids: piece, maund, kg
OPEN_POINT = "50000000-0000-4000-8000-000000000001"
CLOSED_POINT = "50000000-0000-4000-8000-000000000002"

SEED = f"""
INSERT INTO divisions (division_id, name_en, name_bn) VALUES (1, 'Rajshahi Division', 'রাজশাহী বিভাগ'),
    (2, 'Dhaka Division', 'ঢাকা বিভাগ');
INSERT INTO districts (district_id, division_id, name_en, name_bn) VALUES (10, 1, 'Bogura', 'বগুড়া'),
    (26, 2, 'Dhaka', 'ঢাকা');
INSERT INTO upazilas (upazila_id, district_id, name_en, name_bn) VALUES (100, 10, 'Sherpur', 'শেরপুর'),
    (101, 10, 'Shibganj', 'শিবগঞ্জ'), (260, 26, 'Savar', 'সাভার');
INSERT INTO unions (union_id, upazila_id, name_en, name_bn) VALUES (1001, 100, 'Khamarkandi', 'খামারকান্দি'),
    (1011, 101, 'Mokamtola', 'মোকামতলা'), (2601, 260, 'Ashulia', 'আশুলিয়া');
INSERT INTO crops (crop_id, name_en, name_bn, category, default_unit) OVERRIDING SYSTEM VALUE VALUES
    (45, 'Potato', 'আলু', 'vegetable', 'maund'),
    (56, 'Cauliflower', 'ফুলকপি', 'vegetable', 'piece'),
    (104, 'Guava', 'পেয়ারা', 'fruit', 'kg');
INSERT INTO users (user_id, phone, full_name, role, union_id, is_verified) VALUES
    ('{FARMER}', '{FARMER_PHONE}', 'Rahima Khatun', 'farmer', NULL, true),
    ('{FARMER_2}', '{FARMER_2_PHONE}', 'Karim Mia', 'farmer', 1011, false),
    ('{BUYER}', '{BUYER_PHONE}', 'Dhaka Fresh Mart', 'buyer', NULL, false);
INSERT INTO farmer_profiles (user_id) VALUES ('{FARMER}'), ('{FARMER_2}');
INSERT INTO buyer_profiles (user_id, business_name, buyer_type, delivery_address) VALUES
    ('{BUYER}', 'Dhaka Fresh Mart', 'retailer', 'Dhanmondi, Dhaka');
INSERT INTO collection_points (point_id, name, union_id, is_active) VALUES
    ('{OPEN_POINT}', 'Sherpur Hub', 1001, true), ('{CLOSED_POINT}', 'Old Hub', 1001, false);
"""


@pytest.fixture
def storage():
    fake = FakeStorage()
    app.dependency_overrides[get_photo_storage] = lambda: fake
    yield fake
    app.dependency_overrides.pop(get_photo_storage, None)


@pytest.fixture
def api(pg_engine, pg_client_factory):
    build_database(pg_engine, SEED)
    with pg_engine.begin() as conn:  # firebase_uid arrives with migration 001, after the seed
        conn.execute(text(f"UPDATE users SET firebase_uid = CASE user_id WHEN '{FARMER}' THEN 'uid-farmer'"
                          f" WHEN '{FARMER_2}' THEN 'uid-farmer-2' WHEN '{BUYER}' THEN 'uid-buyer' END"))
    add_listing_reviewer(pg_engine)
    client, _ = pg_client_factory(pg_engine)
    return client, pg_engine


def call(client, method, path, token, **kwargs):
    return client.request(method, path, headers=bearer(token), **kwargs)


def create(client, token=F, approve=True, **body):
    """Create a listing as the farmer. These farmers have no track record, so since migration 011
    it waits for review; by default it is then approved by an administrator (through the API) so
    buyers can trade on it. The returned response is the create response (status pending_review)."""
    payload = {"crop_id": GUAVA, "quantity_kg": "300", "asking_price_per_kg": "30.00", "union_id": 1001, **body}
    response = call(client, "POST", "/api/farmer/listings", token, json=payload)
    if approve and response.status_code == 201:
        approve_listing(client, response.json()["listing_id"])
    return response


def upload(client, listing_id, data, token=F, name="photo.jpg", ctype="image/jpeg"):
    return call(client, "POST", f"/api/farmer/listings/{listing_id}/photos", token,
                files={"file": (name, data, ctype)})


def scalar(engine, sql, **params):
    with engine.connect() as conn:
        return conn.execute(text(sql), params).scalar()


# ---------------------------------------------------------------------------
# location
# ---------------------------------------------------------------------------
def test_farmer_sets_own_location_with_a_valid_hierarchy(api):
    client, engine = api
    assert call(client, "GET", "/api/me/location", F).json() == {"location": None}

    ok = call(client, "PUT", "/api/me/location", F, json={"district_id": 10, "upazila_id": 100, "union_id": 1001})
    assert ok.status_code == 200, ok.text
    location = ok.json()["location"]
    assert (location["district"]["id"], location["upazila"]["id"], location["union"]["id"]) == (10, 100, 1001)
    assert location["union"]["name_bn"] == "খামারকান্দি"
    assert scalar(engine, f"SELECT union_id FROM users WHERE user_id = '{FARMER}'") == 1001
    assert call(client, "GET", "/api/me/location", F).json()["location"]["union"]["id"] == 1001
    # the cascading options already show it as home
    assert call(client, "GET", "/api/locations", F).json()["home"]["union"]["id"] == 1001


@pytest.mark.parametrize("body, message", [
    ({"district_id": 99, "upazila_id": 100, "union_id": 1001}, "Choose a valid district."),
    ({"district_id": 26, "upazila_id": 100, "union_id": 1001}, "Choose an upazila in the selected district."),
    ({"district_id": 10, "upazila_id": 101, "union_id": 1001}, "Choose a union in the selected upazila."),
    ({"district_id": 10, "upazila_id": 100, "union_id": 2601}, "Choose a union in the selected upazila."),
])
def test_location_hierarchy_is_enforced(api, body, message):
    client, engine = api
    response = call(client, "PUT", "/api/me/location", F, json=body)
    assert response.status_code == 422 and response.json()["detail"] == message
    assert scalar(engine, f"SELECT union_id FROM users WHERE user_id = '{FARMER}'") is None


def test_location_only_changes_the_caller(api):
    client, engine = api
    smuggled = call(client, "PUT", "/api/me/location", F,
                    json={"district_id": 26, "upazila_id": 260, "union_id": 2601, "user_id": FARMER_2})
    assert smuggled.status_code == 422
    assert call(client, "PUT", "/api/me/location", B,
                json={"district_id": 26, "upazila_id": 260, "union_id": 2601}).status_code == 200
    assert scalar(engine, f"SELECT union_id FROM users WHERE user_id = '{FARMER_2}'") == 1011
    assert scalar(engine, f"SELECT union_id FROM users WHERE user_id = '{BUYER}'") == 2601
    assert client.put("/api/me/location", json={"district_id": 26, "upazila_id": 260, "union_id": 2601}).status_code == 401


def test_new_listing_defaults_to_the_farmers_location(api):
    client, _ = api
    call(client, "PUT", "/api/me/location", F, json={"district_id": 10, "upazila_id": 100, "union_id": 1001})
    listing = create(client, union_id=None).json()
    assert listing["location"]["union"]["id"] == 1001
    assert create(client, union_id=999999).status_code == 422


# ---------------------------------------------------------------------------
# listings: description, unit, crop
# ---------------------------------------------------------------------------
def test_create_with_description_and_piece_unit(api):
    client, engine = api
    response = create(client, crop_id=CAULIFLOWER, selling_unit="piece", quantity_kg="120",
                      asking_price_per_kg="35.00", description="  তাজা ফুলকপি\r\nFresh from the field.\x00  ")
    assert response.status_code == 201, response.text
    body = response.json()
    assert body["crop"]["crop_id"] == CAULIFLOWER and body["crop"]["default_unit"] == "piece"
    assert body["selling_unit"] == "piece"
    assert body["description"] == "তাজা ফুলকপি\nFresh from the field."
    assert body["quantity_kg"] == "120.00" and body["available_qty_kg"] == "120.00"
    assert body["photos"] == [] and body["photo_url"] is None
    row = scalar(engine, f"SELECT selling_unit || ':' || crop_id FROM listings WHERE listing_id = '{body['listing_id']}'")
    assert row == "piece:56"


def test_unit_rules(api):
    client, _ = api
    # maund crops are sold in kg; fractional kg is fine
    potato = create(client, crop_id=POTATO, quantity_kg="250.50")
    assert potato.status_code == 201 and potato.json()["selling_unit"] == "kg"
    # pieces are whole numbers
    half = create(client, crop_id=CAULIFLOWER, selling_unit="piece", quantity_kg="10.5")
    assert half.status_code == 422 and half.json()["detail"] == "This crop is sold by the piece: use a whole number."
    for unit in ("maund", "dozen", ""):
        assert create(client, selling_unit=unit).status_code == 422
    piece = create(client, crop_id=CAULIFLOWER, selling_unit="piece", quantity_kg="10").json()
    edit = call(client, "PATCH", f"/api/farmer/listings/{piece['listing_id']}", F, json={"available_qty_kg": "7.5"})
    assert edit.status_code == 422
    assert call(client, "PATCH", f"/api/farmer/listings/{piece['listing_id']}", F,
                json={"available_qty_kg": "7"}).json()["available_qty_kg"] == "7.00"


def test_crop_and_unit_cannot_change_but_description_can(api, storage):
    client, _ = api
    listing = create(client, description="First words").json()
    listing_id = listing["listing_id"]
    assert upload(client, listing_id, jpeg(1)).status_code == 201
    for field, value in (("crop_id", CAULIFLOWER), ("selling_unit", "piece")):
        assert call(client, "PATCH", f"/api/farmer/listings/{listing_id}", F, json={field: value}).status_code == 422

    edited = call(client, "PATCH", f"/api/farmer/listings/{listing_id}", F,
                  json={"description": "নতুন বিবরণ", "asking_price_per_kg": "32.00"}).json()
    assert edited["description"] == "নতুন বিবরণ" and edited["asking_price_per_kg"] == "32.00"
    assert edited["crop"]["crop_id"] == GUAVA and edited["selling_unit"] == "kg"
    assert len(edited["photos"]) == 1  # editing keeps the photos

    cleared = call(client, "PATCH", f"/api/farmer/listings/{listing_id}", F, json={"description": None}).json()
    assert cleared["description"] is None
    blank = call(client, "PATCH", f"/api/farmer/listings/{listing_id}", F, json={"description": "   "}).json()
    assert blank["description"] is None
    too_long = call(client, "PATCH", f"/api/farmer/listings/{listing_id}", F, json={"description": "x" * 2001})
    assert too_long.status_code == 422
    assert call(client, "PATCH", f"/api/farmer/listings/{listing_id}", F2, json={"description": "mine"}).status_code == 404


def test_cancel_keeps_history_and_freezes_photos(api, storage):
    client, engine = api
    listing_id = create(client, description="Keep me").json()["listing_id"]
    first = upload(client, listing_id, jpeg(1)).json()["items"][0]
    cancelled = call(client, "POST", f"/api/farmer/listings/{listing_id}/cancel", F, json={"reason": "Sold at market"})
    assert cancelled.json()["status"] == "cancelled"
    again = call(client, "GET", f"/api/farmer/listings/{listing_id}", F).json()
    assert again["description"] == "Keep me" and len(again["photos"]) == 1
    assert upload(client, listing_id, jpeg(2)).status_code == 409
    assert call(client, "DELETE", f"/api/farmer/listings/{listing_id}/photos/{first['media_id']}", F).status_code == 409
    assert call(client, "GET", f"/api/listings/{listing_id}", B).status_code == 404  # gone from the marketplace
    assert scalar(engine, "SELECT count(*) FROM listing_media") == 1 and len(storage.objects) == 1


# ---------------------------------------------------------------------------
# photos
# ---------------------------------------------------------------------------
def test_uploads_are_off_without_storage(api):
    client, engine = api
    listing_id = create(client).json()["listing_id"]
    app.dependency_overrides[get_photo_storage] = lambda: None
    try:
        policy = call(client, "GET", f"/api/farmer/listings/{listing_id}/photos/upload-policy", F).json()
        response = upload(client, listing_id, jpeg())
    finally:
        app.dependency_overrides.pop(get_photo_storage, None)
    assert policy["enabled"] is False and policy["can_upload"] is False
    assert policy["reason"] == "Photo upload is not available yet."
    assert response.status_code == 503 and response.json()["detail"] == "Photo upload is not available yet."
    assert scalar(engine, "SELECT count(*) FROM listing_media") == 0


def test_upload_policy_is_the_authorization_check(api, storage):
    client, _ = api
    listing_id = create(client).json()["listing_id"]
    policy = call(client, "GET", f"/api/farmer/listings/{listing_id}/photos/upload-policy", F).json()
    assert policy == {
        "enabled": True, "can_upload": True, "max_photos": 6, "remaining": 6, "max_bytes": 5 * 1024 * 1024,
        "accepted_types": ["image/jpeg", "image/png", "image/webp"],
        "upload_url": f"/api/farmer/listings/{listing_id}/photos", "reason": None,
    }
    assert "key" not in str(policy).lower() and "supabase" not in str(policy).lower()
    assert call(client, "GET", f"/api/farmer/listings/{listing_id}/photos/upload-policy", F2).status_code == 404
    assert call(client, "GET", f"/api/farmer/listings/{listing_id}/photos/upload-policy", B).status_code == 403


def test_upload_stores_a_clean_file_and_its_metadata(api, storage):
    client, engine = api
    listing_id = create(client).json()["listing_id"]
    response = upload(client, listing_id, jpeg(1), name="../../evil.php", ctype="text/html")
    assert response.status_code == 201, response.text
    photo = response.json()["items"][0]
    assert response.json()["remaining"] == 5 and photo["position"] == 0
    assert photo["content_type"] == "image/jpeg"  # from the bytes, not the browser

    (path, (data, ctype)), = storage.objects.items()
    assert re.fullmatch(rf"listings/{listing_id}/[0-9a-f-]{{36}}\.jpg", path)
    assert ctype == "image/jpeg" and SECRET not in data
    assert photo["url"] == storage.public_url(path) and photo["byte_size"] == len(data)
    with engine.connect() as conn:
        row = conn.execute(text("SELECT storage_path, content_sha256, byte_size, media_type FROM listing_media")).one()
    assert row.storage_path == path and len(row.content_sha256) == 64 and row.media_type == "photo"


def test_upload_ownership_and_roles(api, storage):
    client, engine = api
    listing_id = create(client).json()["listing_id"]
    assert upload(client, listing_id, jpeg(), token=F2).status_code == 404  # another farmer's listing
    assert upload(client, listing_id, jpeg(), token=B).status_code == 403  # buyers never upload
    assert client.post(f"/api/farmer/listings/{listing_id}/photos",
                       files={"file": ("a.jpg", jpeg(), "image/jpeg")}).status_code == 401
    assert upload(client, "40000000-0000-4000-8000-00000000ffff", jpeg()).status_code == 404
    assert storage.objects == {} and scalar(engine, "SELECT count(*) FROM listing_media") == 0


def test_upload_validation(api, storage):
    client, _ = api
    listing_id = create(client).json()["listing_id"]
    gif = upload(client, listing_id, b"GIF89a" + bytes(100), name="a.jpg")
    assert gif.status_code == 415 and gif.json()["detail"] == "Use a JPEG, PNG or WebP photo."
    assert upload(client, listing_id, jpeg()[:40]).status_code == 422
    big = upload(client, listing_id, jpeg(scan_size=5 * 1024 * 1024 + 70 * 1024))
    assert big.status_code == 413 and big.json()["detail"] == "Each photo can be at most 5 MB."
    missing = call(client, "POST", f"/api/farmer/listings/{listing_id}/photos", F, files={"other": ("a", b"x")})
    assert missing.status_code == 422
    assert storage.objects == {}


def test_png_and_webp_are_accepted(api, storage):
    client, _ = api
    listing_id = create(client).json()["listing_id"]
    assert upload(client, listing_id, png(), name="a.png", ctype="image/png").status_code == 201
    assert upload(client, listing_id, webp(), name="a.webp", ctype="image/webp").status_code == 201
    assert sorted(p.rsplit(".", 1)[1] for p in storage.objects) == ["png", "webp"]


def test_duplicates_and_the_photo_limit(api, storage):
    client, engine = api
    listing_id = create(client).json()["listing_id"]
    assert upload(client, listing_id, jpeg(1)).status_code == 201
    again = upload(client, listing_id, jpeg(1))
    assert again.status_code == 200 and len(again.json()["items"]) == 1  # no duplicate row or file
    assert len(storage.objects) == 1
    for seed in range(2, 7):
        assert upload(client, listing_id, jpeg(seed)).status_code == 201
    seventh = upload(client, listing_id, jpeg(7))
    assert seventh.status_code == 409 and "at most 6 photos" in seventh.json()["detail"]
    assert scalar(engine, "SELECT count(*) FROM listing_media") == 6 and len(storage.objects) == 6
    policy = call(client, "GET", f"/api/farmer/listings/{listing_id}/photos/upload-policy", F).json()
    assert policy["can_upload"] is False and policy["remaining"] == 0
    # the same picture on another listing is a separate photo
    other = create(client).json()["listing_id"]
    assert upload(client, other, jpeg(1)).status_code == 201


def test_failed_storage_upload_leaves_nothing(api, storage):
    client, engine = api
    listing_id = create(client).json()["listing_id"]
    storage.fail_upload = True
    response = upload(client, listing_id, jpeg())
    assert response.status_code == 502 and response.json()["detail"] == "The photo could not be saved. Please try again."
    assert scalar(engine, "SELECT count(*) FROM listing_media") == 0 and storage.objects == {}


def test_file_is_removed_when_the_row_cannot_be_saved(api, storage):
    """The listing is cancelled while the file is being stored: no row, and no orphan file."""
    client, engine = api
    listing_id = create(client).json()["listing_id"]

    def cancel_meanwhile():
        with engine.begin() as conn:
            conn.execute(text(f"UPDATE listings SET status = 'cancelled' WHERE listing_id = '{listing_id}'"))

    storage.during_upload = cancel_meanwhile
    assert upload(client, listing_id, jpeg()).status_code == 409
    assert storage.objects == {} and len(storage.deleted) == 1
    assert scalar(engine, "SELECT count(*) FROM listing_media") == 0


def test_concurrent_duplicate_keeps_one_photo(api, storage):
    """Another request stores the same picture first: the second file is removed again."""
    client, engine = api
    listing_id = create(client).json()["listing_id"]
    first = {}

    def other_request_wins():
        first["response"] = upload(client, listing_id, jpeg(3))

    storage.during_upload = other_request_wins
    response = upload(client, listing_id, jpeg(3))
    assert first["response"].status_code == 201
    assert response.status_code == 200 and len(response.json()["items"]) == 1
    assert len(storage.objects) == 1 and scalar(engine, "SELECT count(*) FROM listing_media") == 1


def test_delete_and_reorder(api, storage):
    client, engine = api
    listing_id = create(client).json()["listing_id"]
    ids = [upload(client, listing_id, jpeg(seed)).json()["items"][-1]["media_id"] for seed in (1, 2, 3)]

    reordered = call(client, "PUT", f"/api/farmer/listings/{listing_id}/photos/order", F,
                     json={"media_ids": [ids[2], ids[0], ids[1]]})
    assert [p["media_id"] for p in reordered.json()["items"]] == [ids[2], ids[0], ids[1]]
    assert [p["position"] for p in reordered.json()["items"]] == [0, 1, 2]
    for bad in ([ids[0], ids[1]], [ids[0], ids[0], ids[1]], ids + ["40000000-0000-4000-8000-00000000ffff"]):
        assert call(client, "PUT", f"/api/farmer/listings/{listing_id}/photos/order", F,
                    json={"media_ids": bad}).status_code == 422
    assert call(client, "PUT", f"/api/farmer/listings/{listing_id}/photos/order", F2,
                json={"media_ids": ids}).status_code == 404

    with engine.connect() as conn:
        path_of = {str(r.media_id): r.storage_path
                   for r in conn.execute(text("SELECT media_id, storage_path FROM listing_media"))}
    assert call(client, "DELETE", f"/api/farmer/listings/{listing_id}/photos/{ids[2]}", F2).status_code == 404
    deleted = call(client, "DELETE", f"/api/farmer/listings/{listing_id}/photos/{ids[2]}", F)
    assert deleted.status_code == 200
    assert [(p["media_id"], p["position"]) for p in deleted.json()["items"]] == [(ids[0], 0), (ids[1], 1)]
    assert path_of[ids[2]] not in storage.objects and storage.deleted == [path_of[ids[2]]]
    assert call(client, "DELETE", f"/api/farmer/listings/{listing_id}/photos/{ids[2]}", F).status_code == 404

    storage.fail_delete = True  # the row still goes; the file waits for the orphan sweep
    assert call(client, "DELETE", f"/api/farmer/listings/{listing_id}/photos/{ids[0]}", F).status_code == 200
    assert scalar(engine, "SELECT count(*) FROM listing_media") == 1


# ---------------------------------------------------------------------------
# buyers, stock and trade in the listing's unit
# ---------------------------------------------------------------------------
def test_buyer_sees_unit_description_and_ordered_photos(api, storage):
    client, _ = api
    listing_id = create(client, crop_id=CAULIFLOWER, selling_unit="piece", quantity_kg="80",
                        description="তাজা ফুলকপি, প্রতিটি ১ কেজির বেশি").json()["listing_id"]
    ids = [upload(client, listing_id, jpeg(seed)).json()["items"][-1]["media_id"] for seed in (1, 2)]
    call(client, "PUT", f"/api/farmer/listings/{listing_id}/photos/order", F, json={"media_ids": ids[::-1]})

    page = call(client, "GET", "/api/listings", B, params={"q": "ফুলকপি", "category": "vegetable", "district_id": 10})
    card, = page.json()["items"]
    assert card["selling_unit"] == "piece" and card["description"].startswith("তাজা ফুলকপি")
    # Identity verification and community reputation (Milestone 7) are separate fields.
    assert card["farmer"] == {"full_name": "Rahima Khatun", "is_verified": True, "avg_rating": None,
                              "review_count": 0, "community_badges": [], "seller_type": "individual", "farm_name": None, "farm_type": None}
    detail = call(client, "GET", f"/api/listings/{listing_id}", B).json()
    assert [p["media_id"] for p in detail["photos"]] == ids[::-1]
    assert card["photo_url"] == detail["photos"][0]["url"]  # the cover is the first photo
    assert "storage_path" not in str(detail) and "phone" not in str(detail)
    assert call(client, "GET", "/api/listings", B, params={"district_id": 26}).json()["total"] == 0


def test_offers_orders_and_samples_follow_the_unit(api):
    client, engine = api
    listing_id = create(client, crop_id=CAULIFLOWER, selling_unit="piece", quantity_kg="50",
                        asking_price_per_kg="40.00").json()["listing_id"]
    path = f"/api/listings/{listing_id}/negotiations"
    half = call(client, "POST", path, B, json={"price_per_kg": "38.00", "quantity_kg": "10.5"})
    assert half.status_code == 422 and half.json()["detail"] == "This crop is sold by the piece: use a whole number."
    too_many = call(client, "POST", path, B, json={"price_per_kg": "38.00", "quantity_kg": "60"})
    assert too_many.status_code == 409 and too_many.json()["detail"] == "Only 50 pieces are still available."

    thread = call(client, "POST", path, B, json={"price_per_kg": "38.00", "quantity_kg": "20"}).json()
    assert thread["listing"]["selling_unit"] == "piece"
    accepted = call(client, "POST", f"/api/offers/{thread['latest_offer']['offer_id']}/accept", F)
    assert accepted.status_code == 200, accepted.text
    order = accepted.json()["order"]
    assert order["listing"]["selling_unit"] == "piece" and order["quantity_kg"] == "20.00"
    assert order["total_amount"] == "760.00"
    assert scalar(engine, f"SELECT available_qty_kg::text FROM listings WHERE listing_id = '{listing_id}'") == "30.00"

    cancelled = call(client, "POST", f"/api/orders/{order['order_id']}/cancel", B, json={"reason": "Changed plans"})
    assert cancelled.status_code == 200
    assert scalar(engine, f"SELECT available_qty_kg::text FROM listings WHERE listing_id = '{listing_id}'") == "50.00"

    samples = f"/api/listings/{listing_id}/samples"
    assert call(client, "POST", samples, B, json={"quantity_kg": "0.5"}).json()["detail"] == \
        "A sample can be 1 to 5 whole pieces."
    sample = call(client, "POST", samples, B, json={"quantity_kg": "2"})
    assert sample.status_code == 201 and sample.json()["listing"]["selling_unit"] == "piece"


def test_kg_listings_keep_their_rules(api):
    client, _ = api
    listing_id = create(client, quantity_kg="100").json()["listing_id"]
    thread = call(client, "POST", f"/api/listings/{listing_id}/negotiations", B,
                  json={"price_per_kg": "29.00", "quantity_kg": "12.5"})
    assert thread.status_code == 201 and thread.json()["listing"]["selling_unit"] == "kg"
    too_many = call(client, "POST", f"/api/listings/{listing_id}/samples", B, json={"quantity_kg": "0.5"})
    assert too_many.status_code == 201
    over = create(client, quantity_kg="3").json()["listing_id"]
    response = call(client, "POST", f"/api/listings/{over}/negotiations", B, json={"price_per_kg": "29", "quantity_kg": "4"})
    assert response.json()["detail"] == "Only 3 kg is still available."


# ---------------------------------------------------------------------------
# the farmer dashboard's contract on the same (single) listing API
# ---------------------------------------------------------------------------
def in_days(days: int) -> str:
    """What the dashboard sends: Date.toISOString(), UTC with Z."""
    return (datetime.now(timezone.utc) + timedelta(days=days)).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def dashboard_body(**overrides):
    """CreateListingModal's request: JSON numbers, available_qty_kg = quantity_kg, collection point."""
    body = {"crop_id": GUAVA, "quantity_kg": 300, "available_qty_kg": 300, "asking_price_per_kg": 30.5,
            "union_id": 1001, "collection_point_id": None, "harvest_date": "2026-12-01",
            "available_from": None, "expires_at": in_days(10)}
    return {**body, **overrides}


# Every field of the dashboard's ListingResponse type (frontend/src/types/farmer.ts).
DASHBOARD_FIELDS = {"listing_id", "farmer_id", "crop_id", "crop", "union_id", "collection_point_id", "quantity_kg",
                    "available_qty_kg", "asking_price_per_kg", "harvest_date", "available_from", "expires_at",
                    "status", "created_at"}


def test_dashboard_create_body_is_accepted(api):
    client, engine = api
    response = call(client, "POST", "/api/farmer/listings", F, json=dashboard_body())
    assert response.status_code == 201, response.text
    listing = response.json()
    assert DASHBOARD_FIELDS <= set(listing)
    assert (listing["farmer_id"], listing["crop_id"], listing["union_id"]) == (FARMER, GUAVA, 1001)
    assert {k: listing["crop"][k] for k in ("crop_id", "name_en", "name_bn", "default_unit")} == \
        {"crop_id": GUAVA, "name_en": "Guava", "name_bn": "পেয়ারা", "default_unit": "kg"}
    assert (listing["quantity_kg"], listing["available_qty_kg"], listing["asking_price_per_kg"]) == \
        ("300.00", "300.00", "30.50")
    assert listing["collection_point_id"] is None and listing["harvest_date"] == "2026-12-01"
    # Migration 011: a farmer without a track record waits for review; buyers cannot see it yet.
    assert listing["status"] == "pending_review" and listing["created_at"] and listing["expires_at"]
    assert listing["reject_reason"] is None and listing["reviewed_at"] is None
    # and the Milestone 4 fields come with it
    assert (listing["selling_unit"], listing["description"], listing["photos"]) == ("kg", None, [])
    # created_via is no longer mapped (commit 15b348d), so only the owner and unit are checked.
    row = scalar(engine, "SELECT farmer_id::text || ':' || selling_unit FROM listings"
                         f" WHERE listing_id = '{listing['listing_id']}'")
    assert row == f"{FARMER}:kg"

    assert call(client, "GET", "/api/listings", B, params={"q": "guava"}).json()["items"] == []
    approve_listing(client, listing["listing_id"])
    # buyers find it as soon as it is approved
    card, = call(client, "GET", "/api/listings", B, params={"q": "guava"}).json()["items"]
    assert card["listing_id"] == listing["listing_id"] and card["selling_unit"] == "kg"
    assert call(client, "GET", f"/api/listings/{listing['listing_id']}", B).status_code == 200
    # and the dashboard summary counts it
    dashboard = call(client, "GET", "/api/farmer/dashboard", F)
    assert dashboard.status_code == 200, dashboard.text
    assert dashboard.json()["summary"]["active_listings_count"] == 1
    assert [r["listing_id"] for r in dashboard.json()["recent_listings"]] == [listing["listing_id"]]
    assert call(client, "GET", "/api/farmer/dashboard", B).status_code == 403


@pytest.mark.parametrize("overrides, message", [
    ({"available_qty_kg": 200}, "On a new listing the available quantity must equal the quantity."),
    ({"quantity_kg": 0}, None),
    ({"asking_price_per_kg": -1}, None),
    ({"asking_price_per_kg": 30.555}, None),
    ({"status": "sold"}, None),  # the client never sets the status
    ({"farmer_id": FARMER_2}, None),  # nor the owner
    ({"collection_point_id": "not-a-uuid"}, None),
    ({"expires_at": "2020-01-01T00:00:00.000Z"}, "The end date must be in the future."),
])
def test_dashboard_create_body_is_validated(api, overrides, message):
    client, engine = api
    response = call(client, "POST", "/api/farmer/listings", F, json=dashboard_body(**overrides))
    assert response.status_code == 422, response.text
    if message:
        assert message in str(response.json()["detail"])
    assert scalar(engine, "SELECT count(*) FROM listings") == 0


def test_dashboard_list_call_gets_every_listing(api):
    client, _ = api
    for n in range(13):  # more than the marketplace's page size (12)
        assert create(client, quantity_kg=str(100 + n)).status_code == 201
    create(client, token=F2, union_id=1011)
    data = call(client, "GET", "/api/farmer/listings", F).json()  # the dashboard sends no paging
    assert (data["total"], len(data["items"]), data["page_size"]) == (13, 13, 100)
    assert all(DASHBOARD_FIELDS <= set(item) and item["farmer_id"] == FARMER for item in data["items"])
    assert data["items"][0]["quantity_kg"] == "112.00"  # newest first
    assert call(client, "GET", "/api/farmer/listings", F, params={"page_size": 101}).status_code == 422


def test_dashboard_list_filters(api):
    client, _ = api
    guava = create(client).json()["listing_id"]
    potato = create(client, crop_id=POTATO, union_id=1011).json()["listing_id"]
    cancelled = create(client, crop_id=CAULIFLOWER, selling_unit="piece", quantity_kg="10").json()["listing_id"]
    call(client, "DELETE", f"/api/farmer/listings/{cancelled}", F)
    create(client, token=F2)  # another farmer's guava never shows up

    def ids(**params):
        response = call(client, "GET", "/api/farmer/listings", F, params=params)
        assert response.status_code == 200, response.text
        return {item["listing_id"] for item in response.json()["items"]}

    assert ids() == {guava, potato, cancelled}
    assert ids(status="active") == {guava, potato}
    assert ids(status="cancelled") == {cancelled}
    assert ids(crop_id=POTATO) == {potato}
    assert ids(union_id=1011) == {potato}
    assert ids(search="  GUAVA ") == {guava}
    assert ids(search="ফুলকপি") == {cancelled}
    assert ids(search="%") == set()  # literal, not a wildcard
    assert call(client, "GET", "/api/farmer/listings", F, params={"status": "all"}).status_code == 422


def test_listing_location_chain_and_collection_point(api):
    client, _ = api
    chain = {"district_id": 10, "upazila_id": 100, "union_id": 1001}
    ok = create(client, **chain, collection_point_id=OPEN_POINT)
    assert ok.status_code == 201, ok.text
    listing = ok.json()
    assert (listing["location"]["district"]["id"], listing["location"]["upazila"]["id"], listing["union_id"]) == \
        (10, 100, 1001)
    assert listing["collection_point_id"] == OPEN_POINT

    for body, message in (
        ({"district_id": 99, "upazila_id": 100, "union_id": 1001}, "Choose a valid district."),
        ({"district_id": 26, "upazila_id": 100, "union_id": 1001}, "Choose an upazila in the selected district."),
        ({"district_id": 10, "upazila_id": 101, "union_id": 1001}, "Choose a union in the selected upazila."),
        ({"district_id": 26, "union_id": 1001}, "Choose a union in the selected district."),
        ({"upazila_id": 101, "union_id": 1001}, "Choose a union in the selected upazila."),
        ({"union_id": 999999}, "Choose a valid union."),
        ({"collection_point_id": CLOSED_POINT}, "Choose an open collection point."),
        ({"collection_point_id": "50000000-0000-4000-8000-0000000000ff"}, "Choose an open collection point."),
    ):
        response = create(client, **body)
        assert response.status_code == 422 and response.json()["detail"] == message, (body, response.text)
    no_union = create(client, union_id=None, district_id=10, upazila_id=100)
    assert no_union.status_code == 422 and "Choose a union" in str(no_union.json()["detail"])

    path = f"/api/farmer/listings/{listing['listing_id']}"
    moved = call(client, "PATCH", path, F, json={"district_id": 10, "upazila_id": 101, "union_id": 1011,
                                                 "collection_point_id": None})
    assert moved.status_code == 200, moved.text
    assert (moved.json()["union_id"], moved.json()["collection_point_id"]) == (1011, None)
    assert moved.json()["location"]["upazila"]["id"] == 101
    wrong = call(client, "PATCH", path, F, json={"upazila_id": 100, "union_id": 2601})
    assert wrong.status_code == 422 and wrong.json()["detail"] == "Choose a union in the selected upazila."
    assert call(client, "PATCH", path, F, json={"collection_point_id": CLOSED_POINT}).status_code == 422
    assert call(client, "GET", path, F).json()["union_id"] == 1011  # nothing changed by the refused edits


def test_delete_is_a_soft_cancel_that_keeps_photos(api, storage):
    client, engine = api
    listing_id = create(client, description="Keep me").json()["listing_id"]
    upload(client, listing_id, jpeg(1))
    path = f"/api/farmer/listings/{listing_id}"

    assert client.delete(path).status_code == 401
    assert call(client, "DELETE", path, B).status_code == 403
    assert call(client, "DELETE", path, F2).status_code == 404  # another farmer's listing
    response = call(client, "DELETE", path, F)
    assert response.status_code == 200, response.text
    assert response.json()["status"] == "cancelled" and len(response.json()["photos"]) == 1
    assert call(client, "DELETE", path, F).json()["status"] == "cancelled"  # idempotent

    assert scalar(engine, f"SELECT status::text FROM listings WHERE listing_id = '{listing_id}'") == "cancelled"
    assert scalar(engine, "SELECT count(*) FROM listing_media") == 1 and len(storage.objects) == 1
    assert storage.deleted == []
    assert call(client, "GET", path, F).json()["description"] == "Keep me"
    assert call(client, "GET", f"/api/listings/{listing_id}", B).status_code == 404  # gone from the marketplace
    assert upload(client, listing_id, jpeg(2)).status_code == 409  # photos are frozen
    assert call(client, "PATCH", path, F, json={"asking_price_per_kg": "40"}).status_code == 409


def test_listing_endpoints_need_a_farmer(api):
    client, _ = api
    listing_id = create(client).json()["listing_id"]
    for method, path, body in (
        ("GET", "/api/farmer/listings", None),
        ("POST", "/api/farmer/listings", dashboard_body()),
        ("GET", f"/api/farmer/listings/{listing_id}", None),
        ("PATCH", f"/api/farmer/listings/{listing_id}", {"asking_price_per_kg": "40"}),
        ("POST", f"/api/farmer/listings/{listing_id}/cancel", None),
        ("DELETE", f"/api/farmer/listings/{listing_id}", None),
        ("GET", f"/api/farmer/listings/{listing_id}/photos", None),
    ):
        assert client.request(method, path, json=body).status_code == 401, (method, path)
        assert call(client, method, path, B, json=body).status_code == 403, (method, path)
    assert call(client, "GET", f"/api/farmer/listings/{listing_id}", F).json()["status"] == "active"


# ---------------------------------------------------------------------------
# the whole workflow, A to M, on one piece listing
# ---------------------------------------------------------------------------
def test_end_to_end_farmer_and_buyer_workflow(api, storage):
    client, engine = api

    def stock():
        return scalar(engine, f"SELECT available_qty_kg::text || '/' || quantity_kg::text FROM listings"
                              f" WHERE listing_id = '{listing_id}'")

    # A. the farmer creates a listing (sold by the piece, with a description and a photo)
    created = create(client, approve=False, crop_id=CAULIFLOWER, selling_unit="piece", quantity_kg="100",
                     asking_price_per_kg="35", description="বড় সাদা ফুলকপি। Large white heads.")
    assert created.status_code == 201, created.text
    listing_id = created.json()["listing_id"]
    # A2. (migration 011) it waits for review: hidden from buyers, no offers, until it is approved
    assert created.json()["status"] == "pending_review"
    assert call(client, "GET", "/api/listings", B, params={"q": "cauliflower"}).json()["items"] == []
    assert call(client, "GET", f"/api/listings/{listing_id}", B).status_code == 404
    early = call(client, "POST", f"/api/listings/{listing_id}/negotiations", B,
                 json={"price_per_kg": "30", "quantity_kg": "40"})
    assert early.status_code in (404, 409), early.text
    approve_listing(client, listing_id)
    assert upload(client, listing_id, jpeg(7)).status_code == 201
    # B. it persists: a fresh read and the farmer's list both have it
    again = call(client, "GET", f"/api/farmer/listings/{listing_id}", F).json()
    assert (again["selling_unit"], again["available_qty_kg"], len(again["photos"])) == ("piece", "100.00", 1)
    assert [i["listing_id"] for i in call(client, "GET", "/api/farmer/listings", F).json()["items"]] == [listing_id]
    # C + D. buyers discover it, by English and by Bangla crop name
    for q in ("cauliflower", "ফুলকপি", None):
        params = {"q": q} if q else {}
        assert [c["listing_id"] for c in call(client, "GET", "/api/listings", B, params=params).json()["items"]] == \
            [listing_id], q
    # E. the detail shows the unit, the description and the photo
    detail = call(client, "GET", f"/api/listings/{listing_id}", B).json()
    assert (detail["selling_unit"], detail["description"]) == ("piece", "বড় সাদা ফুলকপি। Large white heads.")
    assert len(detail["photos"]) == 1 and detail["photo_url"] == detail["photos"][0]["url"]

    # F. the buyer makes an offer; G. the farmer counters; H. the buyer accepts
    thread = call(client, "POST", f"/api/listings/{listing_id}/negotiations", B,
                  json={"price_per_kg": "30", "quantity_kg": "40"})
    assert thread.status_code == 201, thread.text
    thread = thread.json()
    countered = call(client, "POST", f"/api/negotiations/{thread['thread_id']}/offers", F,
                     json={"parent_offer_id": thread["latest_offer"]["offer_id"], "price_per_kg": "33",
                           "quantity_kg": "40"})
    assert countered.status_code == 201, countered.text
    assert countered.json()["latest_offer"]["proposed_by"] == "farmer"
    accepted = call(client, "POST", f"/api/offers/{countered.json()['latest_offer']['offer_id']}/accept", B)
    assert accepted.status_code == 200, accepted.text
    order = accepted.json()["order"]
    assert (order["quantity_kg"], order["price_per_kg"], order["total_amount"]) == ("40.00", "33.00", "1320.00")

    # I. the order appears for both parties; J. stock went down by exactly 40 pieces
    for token in (B, F):
        assert [o["order_id"] for o in call(client, "GET", "/api/orders", token).json()["items"]] == [order["order_id"]]
    assert stock() == "60.00/100.00"
    dashboard = call(client, "GET", "/api/farmer/dashboard", F).json()
    assert dashboard["summary"]["total_available_pieces"] == 60.0 and dashboard["summary"]["total_available_kg"] == 0.0
    assert dashboard["recent_orders"][0]["selling_unit"] == "piece"

    # K. cancelling the order restores the stock exactly once
    cancel = call(client, "POST", f"/api/orders/{order['order_id']}/cancel", B, json={"reason": "Changed plans"})
    assert cancel.status_code == 200 and cancel.json()["status"] == "cancelled"
    assert stock() == "100.00/100.00"
    again = call(client, "POST", f"/api/orders/{order['order_id']}/cancel", F, json={"reason": "Again"})
    assert again.status_code == 200 and again.json()["cancellation"] == cancel.json()["cancellation"]  # idempotent
    assert stock() == "100.00/100.00"  # not restored twice

    # M. a sample request and its approval
    sample = call(client, "POST", f"/api/listings/{listing_id}/samples", B, json={"quantity_kg": "2"})
    assert sample.status_code == 201, sample.text
    approved = call(client, "POST", f"/api/samples/{sample.json()['sample_id']}/approve", F)
    assert approved.status_code == 200 and approved.json()["status"] == "approved"

    # L. cancelling the listing keeps its history: order, thread, sample, photo
    assert call(client, "DELETE", f"/api/farmer/listings/{listing_id}", F).json()["status"] == "cancelled"
    assert call(client, "GET", f"/api/orders/{order['order_id']}", B).json()["status"] == "cancelled"
    assert call(client, "GET", f"/api/negotiations/{thread['thread_id']}", B).status_code == 200
    assert call(client, "GET", f"/api/samples/{sample.json()['sample_id']}", B).json()["status"] == "cancelled"
    mine = call(client, "GET", f"/api/farmer/listings/{listing_id}", F).json()
    assert (mine["status"], len(mine["photos"]), mine["description"]) == ("cancelled", 1, detail["description"])
    assert call(client, "GET", f"/api/listings/{listing_id}", B).status_code == 404
