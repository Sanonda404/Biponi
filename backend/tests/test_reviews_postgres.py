"""Milestone 7 ratings, reviews and community trust against a REAL throwaway PostgreSQL.

Skipped unless BIPONI_PG_TEST_URL is set (see tests/pg_support.py). Each test rebuilds the
schema from migrations 000-006 with the seed below. Firebase is mocked (fake_verifier) and
Supabase Storage is an in-memory fake; roles, eligibility, locking, averages and badges are
enforced by the real API code and the real database.
"""

from __future__ import annotations

import json
import threading
import uuid
from decimal import Decimal

import pytest
from sqlalchemy import text

from src.main import app
from src.services.image_files import MAX_PHOTO_BYTES
from src.services.photo_storage import get_photo_storage
from tests.conftest import (
    BUYER_2_PHONE,
    BUYER_3_PHONE,
    BUYER_PHONE,
    DRIVER_2_PHONE,
    DRIVER_PHONE,
    FARMER_2_PHONE,
    FARMER_PHONE,
    NEW_PHONE,
    bearer,
)
from tests.photo_support import SECRET, FakeStorage, jpeg, png, webp
from tests.pg_support import build_database, requires_postgres

pytestmark = requires_postgres

FARMER = "70000000-0000-4000-8000-000000000001"
FARMER_2 = "70000000-0000-4000-8000-000000000002"
BUYER = "70000000-0000-4000-8000-000000000011"
BUYER_2 = "70000000-0000-4000-8000-000000000012"
BUYER_3 = "70000000-0000-4000-8000-000000000013"
DRIVER = "70000000-0000-4000-8000-000000000021"
DRIVER_2 = "70000000-0000-4000-8000-000000000022"
ADMIN = "70000000-0000-4000-8000-000000000031"
LISTING = "71000000-0000-4000-8000-000000000001"
LISTING_2 = "71000000-0000-4000-8000-000000000002"

F, F2, B, B2, B3 = "farmer-token", "farmer2-token", "buyer-token", "buyer2-token", "buyer3-token"
D, D2, A = "driver-token", "driver2-token", "new-token"
ALL_IDS = (FARMER, FARMER_2, BUYER, BUYER_2, BUYER_3, DRIVER, DRIVER_2, ADMIN)
ALL_PHONES = (FARMER_PHONE, FARMER_2_PHONE, BUYER_PHONE, BUYER_2_PHONE, BUYER_3_PHONE, DRIVER_PHONE,
              DRIVER_2_PHONE, NEW_PHONE)
LISTING_OF = {FARMER: LISTING, FARMER_2: LISTING_2}
UIDS = {FARMER: "uid-farmer", FARMER_2: "uid-farmer-2", BUYER: "uid-buyer", BUYER_2: "uid-buyer-2",
        BUYER_3: "uid-buyer-3", DRIVER: "uid-driver", DRIVER_2: "uid-driver-2", ADMIN: "uid-new"}

SEED = f"""
INSERT INTO divisions (division_id, name_en, name_bn) VALUES (1, 'Rajshahi Division', 'Rajshahi');
INSERT INTO districts (district_id, division_id, name_en, name_bn) VALUES (10, 1, 'Bogura', 'Bogura');
INSERT INTO upazilas (upazila_id, district_id, name_en, name_bn) VALUES (100, 10, 'Sherpur', 'Sherpur');
INSERT INTO unions (union_id, upazila_id, name_en, name_bn) VALUES (1001, 100, 'Khamarkandi', 'Khamarkandi');
INSERT INTO crops (crop_id, name_en, name_bn, category, default_unit) OVERRIDING SYSTEM VALUE VALUES
    (1, 'Potato', 'Alu', 'vegetable', 'kg');
INSERT INTO users (user_id, phone, full_name, role, union_id, is_verified) VALUES
    ('{FARMER}', '{FARMER_PHONE}', 'Rahima Khatun', 'farmer', 1001, true),
    ('{FARMER_2}', '{FARMER_2_PHONE}', 'Karim Mia', 'farmer', 1001, false),
    ('{BUYER}', '{BUYER_PHONE}', 'Dhaka Fresh Mart', 'buyer', NULL, false),
    ('{BUYER_2}', '{BUYER_2_PHONE}', 'Chittagong Traders', 'buyer', NULL, false),
    ('{BUYER_3}', '{BUYER_3_PHONE}', 'Sylhet Grocers', 'buyer', NULL, false),
    ('{DRIVER}', '{DRIVER_PHONE}', 'Sumon Ali', 'driver', 1001, false),
    ('{DRIVER_2}', '{DRIVER_2_PHONE}', 'Rafiq Hasan', 'driver', 1001, false),
    ('{ADMIN}', '{NEW_PHONE}', 'Biponi Moderator', 'admin', NULL, false);
INSERT INTO farmer_profiles (user_id) VALUES ('{FARMER}'), ('{FARMER_2}');
INSERT INTO buyer_profiles (user_id, business_name) VALUES
    ('{BUYER}', 'Dhaka Fresh Mart'), ('{BUYER_2}', 'Chittagong Traders'), ('{BUYER_3}', 'Sylhet Grocers');
INSERT INTO driver_profiles (user_id, license_no, vehicle_type, vehicle_reg_no, capacity_kg, is_available) VALUES
    ('{DRIVER}', 'DL-0001', 'mini_truck', 'BOGURA-1', 2000, true),
    ('{DRIVER_2}', 'DL-0002', 'truck', 'BOGURA-2', 5000, true);
INSERT INTO listings (listing_id, farmer_id, crop_id, union_id, quantity_kg, available_qty_kg, asking_price_per_kg,
                      status) VALUES
    ('{LISTING}', '{FARMER}', 1, 1001, 5000, 2000, 25, 'active'),
    ('{LISTING_2}', '{FARMER_2}', 1, 1001, 5000, 2000, 25, 'active');
"""


@pytest.fixture
def api(pg_engine, pg_client_factory):
    build_database(pg_engine, SEED)
    with pg_engine.begin() as conn:  # firebase_uid arrives with migration 001, after the seed
        for user_id, uid in UIDS.items():
            conn.execute(text("UPDATE users SET firebase_uid = :uid WHERE user_id = :u"), {"uid": uid, "u": user_id})
    client, Session = pg_client_factory(pg_engine)
    return client, Session


@pytest.fixture
def storage():
    fake = FakeStorage()
    app.dependency_overrides[get_photo_storage] = lambda: fake
    yield fake
    app.dependency_overrides.pop(get_photo_storage, None)


# ---------------------------------------------------------------------------
# helpers
# ---------------------------------------------------------------------------
def call(client, method, path, token=None, **kwargs):
    return client.request(method, path, headers=bearer(token) if token else {}, **kwargs)


def sql(Session, statement, **params):
    with Session() as db:
        result = db.execute(text(statement), params)
        rows = result.all() if result.returns_rows else None
        db.commit()
        return rows


def one(Session, statement, **params):
    return sql(Session, statement, **params)[0][0]


def order(Session, buyer=BUYER, farmer=FARMER, status="delivered") -> str:
    order_id = str(uuid.uuid4())
    sql(Session, "INSERT INTO orders (order_id, listing_id, farmer_id, buyer_id, quantity_kg, price_per_kg,"
                 " total_amount, status, cancelled_at) VALUES (:o, :l, :f, :b, 100, 25, 2500, CAST(:s AS text),"
                 " CASE WHEN CAST(:s AS text) = 'cancelled' THEN now() END)",
        o=order_id, l=LISTING_OF[farmer], f=farmer, b=buyer, s=status)
    return order_id


def job(Session, driver, orders, status="completed") -> str:
    job_id = str(uuid.uuid4())
    sql(Session, "INSERT INTO transport_jobs (job_id, driver_id, status, requested_by, agreed_fare, total_load_kg)"
                 " SELECT :j, :d, :s, buyer_id, 1500, 100 FROM orders WHERE order_id = :o",
        j=job_id, d=driver, s=status, o=orders[0])
    for i, order_id in enumerate(orders, start=1):
        sql(Session, "INSERT INTO transport_job_orders (job_id, order_id, pickup_sequence) VALUES (:j, :o, :i)",
            j=job_id, o=order_id, i=i)
    return job_id


def delivered(Session, buyer=BUYER, farmer=FARMER, driver=DRIVER) -> tuple[str, str]:
    """A delivered order carried by a completed job: (order_id, job_id)."""
    order_id = order(Session, buyer, farmer)
    return order_id, job(Session, driver, [order_id])


def review(client, token, order_id, ratee_role, score=5, **extra):
    return call(client, "POST", "/api/reviews", token,
                json={"order_id": order_id, "ratee_role": ratee_role, "score": score, **extra})


def avg_rating(Session, user_id):
    return one(Session, "SELECT avg_rating FROM users WHERE user_id = :u", u=user_id)


def badges(Session, user_id):
    return sql(Session, "SELECT badge_type, status, review_count, average_rating, counterparty_count, revoked_at"
                        " FROM community_badges WHERE user_id = :u", u=user_id)


def notifications(Session, user_id, ref_type):
    return [r[0] for r in sql(Session, "SELECT title FROM notifications WHERE user_id = :u AND ref_type = :r"
                                       " ORDER BY sent_at, notification_id", u=user_id, r=ref_type)]


def upload(client, token, review_id, data, name="photo.jpg", content_type="image/jpeg"):
    return call(client, "POST", f"/api/reviews/{review_id}/photos", token,
                files={"file": (name, data, content_type)})


def concurrently(*calls):
    barrier = threading.Barrier(len(calls))
    results = [None] * len(calls)

    def run(i, fn):
        barrier.wait()
        results[i] = fn()

    threads = [threading.Thread(target=run, args=(i, fn)) for i, fn in enumerate(calls)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    return results


# ---------------------------------------------------------------------------
# eligibility
# ---------------------------------------------------------------------------
def test_buyer_reviews_farmer_after_delivery(api):
    client, Session = api
    order_id = order(Session)
    response = review(client, B, order_id, "farmer", 4, title="  Fresh potatoes ", comment="Good quality.",
                      categories={"crop_quality": 5, "communication": 4})
    assert response.status_code == 201, response.text
    body = response.json()
    assert body["score"] == 4 and body["title"] == "Fresh potatoes" and body["verified_transaction"] is True
    assert body["reviewer"] == {"full_name": "Dhaka Fresh Mart", "role": "buyer", "is_verified": False}
    assert body["reviewee"] == {"full_name": "Rahima Khatun", "role": "farmer", "is_verified": True}
    assert body["categories"] == [{"category": "communication", "score": 4}, {"category": "crop_quality", "score": 5}]
    assert body["order_id"] == order_id and body["is_mine"] and body["permissions"]["can_edit"]
    row = sql(Session, "SELECT rater_id, ratee_id, rater_role, ratee_role, job_id, status FROM ratings")[0]
    assert tuple(str(x) if x else x for x in row) == (BUYER, FARMER, "buyer", "farmer", None, "published")
    assert avg_rating(Session, FARMER) == Decimal("4.00")
    assert notifications(Session, FARMER, "review") == ["You received a new review"]
    assert one(Session, "SELECT type FROM notifications WHERE ref_type = 'review'") == "system"


def test_farmer_reviews_buyer_with_buyer_categories(api):
    client, Session = api
    order_id = order(Session)
    assert review(client, F, order_id, "buyer", 5, categories={"crop_quality": 5}).status_code == 422
    response = review(client, F, order_id, "buyer", 5, categories={"payment_reliability": 5, "professionalism": 4})
    assert response.status_code == 201, response.text
    assert response.json()["reviewee"]["role"] == "buyer"
    assert avg_rating(Session, BUYER) == Decimal("5.00")


def test_driver_reviews_are_one_per_delivery(api):
    client, Session = api
    o1, o2 = order(Session), order(Session)
    job_id = job(Session, DRIVER, [o1, o2])  # one delivery carried two orders
    first = review(client, B, o1, "driver", 5, job_id=job_id, categories={"punctuality": 5, "product_handling": 4})
    assert first.status_code == 201, first.text
    assert first.json()["job_id"] == job_id
    second = review(client, B, o2, "driver", 1, job_id=job_id)
    assert second.status_code == 409 and second.json()["detail"] == "You have already reviewed this person for this delivery."
    assert review(client, F, o2, "driver", 5).status_code == 201  # job inferred: the only completed one
    assert review(client, D, o2, "buyer", 4, job_id=job_id).status_code == 201
    assert review(client, D, o1, "buyer", 4, job_id=job_id).status_code == 409
    assert review(client, D, o1, "farmer", 5, job_id=job_id).status_code == 201
    counts = sql(Session, "SELECT ratee_role, count(*) FROM ratings GROUP BY 1 ORDER BY 1")
    assert [tuple(r) for r in counts] == [("buyer", 1), ("driver", 2), ("farmer", 1)]
    assert one(Session, "SELECT count(*) FROM ratings WHERE ratee_role = 'driver' AND job_id IS NULL") == 0


def test_no_review_before_delivery_is_complete(api):
    client, Session = api
    for status in ("confirmed", "awaiting_driver", "in_transit"):
        response = review(client, B, order(Session, status=status), "farmer")
        assert response.status_code == 409
        assert response.json()["detail"] == "You can review this order once it has been delivered."
    order_id = order(Session)
    job(Session, DRIVER, [order_id], status="in_progress")
    response = review(client, B, order_id, "driver")
    assert response.status_code == 409 and response.json()["detail"] == "You can review this delivery once it is completed."
    assert one(Session, "SELECT count(*) FROM ratings") == 0


def test_no_review_of_cancelled_order(api):
    client, Session = api
    order_id = order(Session, status="cancelled")
    for token, role in ((B, "farmer"), (F, "buyer"), (B, "driver")):
        response = review(client, token, order_id, role)
        assert response.status_code == 409 and response.json()["detail"] == "Cancelled orders cannot be reviewed."


def test_no_review_of_disputed_order(api):
    client, Session = api
    disputed = order(Session, status="disputed")
    assert review(client, B, disputed, "farmer").json()["detail"] == "Reviews are paused while this order is in dispute."
    open_dispute = order(Session)
    sql(Session, "INSERT INTO disputes (order_id, raised_by, reason, status) VALUES (:o, :b, 'quality', 'open')",
        o=open_dispute, b=BUYER)
    response = review(client, F, open_dispute, "buyer")
    assert response.status_code == 409 and response.json()["detail"] == "Reviews are paused while this order is in dispute."
    sql(Session, "UPDATE disputes SET status = 'resolved', resolved_at = now() WHERE order_id = :o", o=open_dispute)
    assert review(client, F, open_dispute, "buyer").status_code == 201


def test_driver_must_have_delivered_the_order(api):
    client, Session = api
    order_id, job_id = delivered(Session)
    # Another driver, not assigned to the job: the order does not exist for them.
    assert review(client, D2, order_id, "buyer", job_id=job_id).status_code == 404
    # A job that did not carry this order.
    _, other_job = delivered(Session, buyer=BUYER_2)
    response = review(client, B, order_id, "driver", job_id=other_job)
    assert response.status_code == 422 and response.json()["detail"] == "Choose the completed delivery that carried this order."
    # job_id on a buyer-farmer review is refused rather than ignored.
    assert review(client, B, order_id, "farmer", job_id=job_id).status_code == 422
    # An order nobody delivered has no driver to review.
    assert review(client, B, order(Session), "driver").status_code == 409


def test_only_participants_can_review(api):
    client, Session = api
    order_id, _ = delivered(Session)
    for token in (B2, F2, D2):
        response = review(client, token, order_id, "farmer" if token != F2 else "buyer")
        assert response.status_code == 404 and response.json()["detail"] == "This order was not found."
    assert review(client, A, order_id, "farmer").status_code == 403  # moderators do not write reviews
    assert review(client, B, str(uuid.uuid4()), "farmer").status_code == 404


def test_duplicate_and_self_reviews_are_refused(api):
    client, Session = api
    order_id = order(Session)
    assert review(client, B, order_id, "farmer").status_code == 201
    duplicate = review(client, B, order_id, "farmer", 1)
    assert duplicate.status_code == 409 and duplicate.json()["detail"] == "You have already reviewed this person for this order."
    self_review = review(client, B, order_id, "buyer")
    assert self_review.status_code == 422 and self_review.json()["detail"] == "You cannot review yourself."
    assert one(Session, "SELECT count(*) FROM ratings") == 1


def test_simultaneous_duplicate_reviews_create_one(api):
    client, Session = api
    order_id = order(Session)
    results = concurrently(lambda: review(client, B, order_id, "farmer", 5).status_code,
                           lambda: review(client, B, order_id, "farmer", 1).status_code)
    assert sorted(results) == [201, 409]
    assert one(Session, "SELECT count(*) FROM ratings") == 1
    score = one(Session, "SELECT score FROM ratings")
    assert avg_rating(Session, FARMER) == Decimal(score)


def test_order_review_status(api):
    client, Session = api
    order_id, job_id = delivered(Session)
    status = call(client, "GET", f"/api/orders/{order_id}/reviews", B).json()
    assert status["my_role"] == "buyer" and status["reviewable"] and status["reviews_possible"] == 2
    assert [(p["role"], p["state"], p["job_id"]) for p in status["participants"]] == [
        ("farmer", "can_review", None), ("driver", "can_review", job_id)]
    assert set(status["categories"]) == {"farmer", "driver"}
    created = review(client, B, order_id, "farmer").json()
    status = call(client, "GET", f"/api/orders/{order_id}/reviews", B).json()
    assert status["participants"][0]["state"] == "reviewed"
    assert status["participants"][0]["my_review_id"] == created["review_id"]
    assert status["reviews_written"] == 1
    driver_view = call(client, "GET", f"/api/orders/{order_id}/reviews", D).json()
    assert [p["role"] for p in driver_view["participants"]] == ["buyer", "farmer"]
    pending = call(client, "GET", f"/api/orders/{order(Session, status='in_transit')}/reviews", B).json()
    assert not pending["reviewable"] and pending["participants"][0]["state"] == "not_yet"
    assert call(client, "GET", f"/api/orders/{order_id}/reviews", B2).status_code == 404
    assert call(client, "GET", f"/api/orders/{order_id}/reviews", D2).status_code == 404


# ---------------------------------------------------------------------------
# editing, responses and reports
# ---------------------------------------------------------------------------
def test_edit_within_24_hours(api):
    client, Session = api
    created = review(client, B, order(Session), "farmer", 5, comment="Great", categories={"crop_quality": 5}).json()
    created_at = one(Session, "SELECT created_at FROM ratings")
    response = call(client, "PUT", f"/api/reviews/{created['review_id']}", B,
                    json={"score": 2, "comment": "Some potatoes were damaged.", "categories": {"quantity_accuracy": 2}})
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["score"] == 2 and body["edited_at"] is not None and body["title"] is None
    assert body["categories"] == [{"category": "quantity_accuracy", "score": 2}]
    row = sql(Session, "SELECT created_at, edited_at, updated_at FROM ratings")[0]
    assert row.created_at == created_at and row.edited_at is not None and row.updated_at >= row.edited_at
    assert avg_rating(Session, FARMER) == Decimal("2.00")
    # Every field is validated again.
    bad = call(client, "PUT", f"/api/reviews/{created['review_id']}", B, json={"score": 6})
    assert bad.status_code == 422
    bad = call(client, "PUT", f"/api/reviews/{created['review_id']}", B,
               json={"score": 3, "categories": {"payment_reliability": 3}})
    assert bad.status_code == 422


def test_edit_after_24_hours_is_refused(api):
    client, Session = api
    created = review(client, B, order(Session), "farmer", 5).json()
    sql(Session, "UPDATE ratings SET created_at = now() - interval '25 hours'")
    response = call(client, "PUT", f"/api/reviews/{created['review_id']}", B, json={"score": 1})
    assert response.status_code == 409
    assert response.json()["detail"] == "A review can be changed only within 24 hours of writing it."
    assert call(client, "GET", f"/api/reviews/{created['review_id']}", B).json()["permissions"]["can_edit"] is False
    assert avg_rating(Session, FARMER) == Decimal("5.00")


def test_only_the_reviewer_can_edit_and_target_cannot_change(api):
    client, Session = api
    order_id = order(Session)
    review_id = review(client, B, order_id, "farmer", 5).json()["review_id"]
    for token in (F, B2, D):
        response = call(client, "PUT", f"/api/reviews/{review_id}", token, json={"score": 1})
        assert response.status_code == 403 and response.json()["detail"] == "Only the person who wrote this review can change it."
    for field, value_ in (("order_id", order(Session)), ("ratee_id", BUYER_2), ("rater_id", BUYER_2),
                          ("ratee_role", "driver"), ("status", "hidden"), ("created_at", "2020-01-01T00:00:00Z")):
        response = call(client, "PUT", f"/api/reviews/{review_id}", B, json={"score": 1, field: value_})
        assert response.status_code == 422, field
    row = sql(Session, "SELECT order_id, ratee_id, score FROM ratings")[0]
    assert (str(row.order_id), str(row.ratee_id), row.score) == (order_id, FARMER, 5)


def test_reviewed_person_responds_once(api):
    client, Session = api
    review_id = review(client, B, order(Session), "farmer", 2, comment="Arrived damaged.").json()["review_id"]
    for token in (B, B2, D):
        assert call(client, "POST", f"/api/reviews/{review_id}/response", token, json={"text": "x"}).status_code == 403
    assert call(client, "POST", f"/api/reviews/{review_id}/response", F, json={"text": "x" * 1001}).status_code == 422
    assert call(client, "POST", f"/api/reviews/{review_id}/response", F, json={"text": "   "}).status_code == 422
    text_ = "Thank you for your feedback. We apologize and will improve our packaging."
    response = call(client, "POST", f"/api/reviews/{review_id}/response", F, json={"text": text_})
    assert response.status_code == 201, response.text
    assert response.json()["response"]["text"] == text_ and response.json()["score"] == 2
    again = call(client, "POST", f"/api/reviews/{review_id}/response", F, json={"text": "Again"})
    assert again.status_code == 409 and again.json()["detail"] == "This review already has a response."
    assert notifications(Session, BUYER, "review") == ["Your review received a response"]
    # Visible to everyone with the review; the review itself is unchanged and frozen.
    public = call(client, "GET", f"/api/reviews/{review_id}", B2).json()
    assert public["response"]["text"] == text_ and public["comment"] == "Arrived damaged."
    edit = call(client, "PUT", f"/api/reviews/{review_id}", B, json={"score": 5})
    assert edit.status_code == 409 and edit.json()["detail"] == "This review has a response and can no longer be changed."


def test_reporting_a_review(api):
    client, Session = api
    review_id = review(client, B, order(Session), "farmer", 1, comment="Fake farmer!").json()["review_id"]
    own = call(client, "POST", f"/api/reviews/{review_id}/reports", B, json={"reason": "spam"})
    assert own.status_code == 403
    assert call(client, "POST", f"/api/reviews/{review_id}/reports", F, json={"reason": "rude"}).status_code == 422
    response = call(client, "POST", f"/api/reviews/{review_id}/reports", F,
                    json={"reason": "fake", "details": "This buyer never complained."})
    assert response.status_code == 201 and response.json()["status"] == "open"
    again = call(client, "POST", f"/api/reviews/{review_id}/reports", F, json={"reason": "abusive"})
    assert again.status_code == 409 and again.json()["detail"] == "You have already reported this review."
    assert call(client, "POST", f"/api/reviews/{review_id}/reports", B2, json={"reason": "spam"}).status_code == 201
    # A report hides nothing by itself and is never shown with the review.
    assert one(Session, "SELECT status FROM ratings") == "published"
    assert "never complained" not in call(client, "GET", f"/api/reviews/{review_id}", B3).text
    assert avg_rating(Session, FARMER) == Decimal("1.00")


# ---------------------------------------------------------------------------
# photos
# ---------------------------------------------------------------------------
def test_photos_jpeg_png_webp_up_to_three(api, storage):
    client, Session = api
    review_id = review(client, B, order(Session), "farmer", 5).json()["review_id"]
    for i, (data, name, ctype) in enumerate(((jpeg(1), "a.jpg", "image/jpeg"), (png(2), "b.png", "image/png"),
                                             (webp(3), "c.webp", "image/webp"))):
        response = upload(client, B, review_id, data, name, ctype)
        assert response.status_code == 201, response.text
        assert len(response.json()["photos"]) == i + 1
        if i == 0:  # the same picture again: returned as it is, nothing stored twice
            assert upload(client, B, review_id, data, name, ctype).status_code == 200
    photos = sql(Session, "SELECT storage_path, content_type, position FROM review_media ORDER BY position")
    assert [(p.content_type, p.position) for p in photos] == [("image/jpeg", 0), ("image/png", 1), ("image/webp", 2)]
    assert all(p.storage_path.startswith(f"reviews/{review_id}/") for p in photos)
    assert len(storage.objects) == 3 and all(SECRET not in data for data, _ in storage.objects.values())
    fourth = upload(client, B, review_id, jpeg(9))
    assert fourth.status_code == 409 and fourth.json()["detail"] == "A review can have at most 3 photos. Remove one first."
    assert len(storage.objects) == 3
    listed = call(client, "GET", "/api/reputation/reviews", B, params={"listing_id": LISTING, "with_photos": True})
    assert listed.json()["total"] == 1 and len(listed.json()["items"][0]["photos"]) == 3


def test_photo_content_is_checked(api, storage):
    client, Session = api
    review_id = review(client, B, order(Session), "farmer", 5).json()["review_id"]
    gif = upload(client, B, review_id, b"GIF89a" + bytes(40), "x.jpg", "image/jpeg")
    assert gif.status_code == 415
    broken = upload(client, B, review_id, b"\xff\xd8\xff\xe0" + b"not really a jpeg", "x.jpg", "image/jpeg")
    assert broken.status_code == 422
    too_big = upload(client, B, review_id, jpeg(1, scan_size=MAX_PHOTO_BYTES), "big.jpg", "image/jpeg")
    assert too_big.status_code == 413
    assert storage.objects == {} and one(Session, "SELECT count(*) FROM review_media") == 0


def test_only_the_reviewer_uploads_or_removes_photos(api, storage):
    client, Session = api
    review_id = review(client, B, order(Session), "farmer", 5).json()["review_id"]
    for token in (F, B2, D):
        assert upload(client, token, review_id, jpeg(1)).status_code == 403
    assert upload(client, None, review_id, jpeg(1)).status_code == 401
    assert storage.objects == {}
    media_id = upload(client, B, review_id, jpeg(1)).json()["photos"][0]["media_id"]
    assert call(client, "DELETE", f"/api/reviews/{review_id}/photos/{media_id}", F).status_code == 403
    removed = call(client, "DELETE", f"/api/reviews/{review_id}/photos/{media_id}", B)
    assert removed.status_code == 200 and removed.json()["photos"] == []
    assert storage.objects == {} and len(storage.deleted) == 1
    sql(Session, "UPDATE ratings SET created_at = now() - interval '25 hours'")
    assert upload(client, B, review_id, jpeg(2)).status_code == 409


def test_failed_upload_leaves_no_file_or_row(api, storage):
    client, Session = api
    review_id = review(client, B, order(Session), "farmer", 2).json()["review_id"]
    storage.fail_upload = True
    assert upload(client, B, review_id, jpeg(1)).status_code == 502
    storage.fail_upload = False
    # The review changes while the file is being stored (the farmer responds): the row is
    # refused under the lock and the new file is deleted again.
    storage.during_upload = lambda: sql(Session, "UPDATE ratings SET response = 'Sorry', responded_at = now()")
    response = upload(client, B, review_id, jpeg(1))
    assert response.status_code == 409
    assert storage.objects == {} and len(storage.deleted) == 1 and storage.deleted[0].startswith(f"reviews/{review_id}/")
    assert one(Session, "SELECT count(*) FROM review_media") == 0


# ---------------------------------------------------------------------------
# reputation
# ---------------------------------------------------------------------------
def _three_reviews_of_farmer(client, Session):
    ids = []
    for token, buyer, score, categories in ((B, BUYER, 5, {"crop_quality": 5}), (B2, BUYER_2, 4, {"crop_quality": 3}),
                                            (B3, BUYER_3, 2, {})):
        response = review(client, token, order(Session, buyer=buyer), "farmer", score, categories=categories)
        assert response.status_code == 201, response.text
        ids.append(response.json()["review_id"])
    return ids


def test_average_distribution_and_summary(api):
    client, Session = api
    _three_reviews_of_farmer(client, Session)
    assert avg_rating(Session, FARMER) == Decimal("3.67")
    summary = call(client, "GET", "/api/reputation", B, params={"listing_id": LISTING})
    assert summary.status_code == 200, summary.text
    body = summary.json()
    assert body["full_name"] == "Rahima Khatun" and body["role"] == "farmer" and body["is_verified"] is True
    assert body["average_rating"] == "3.67" and body["review_count"] == 3
    assert body["distribution"] == {"1": 0, "2": 1, "3": 0, "4": 1, "5": 1}
    assert body["category_averages"] == {"crop_quality": "4.00"}
    assert body["completed_transactions"] == 3 and body["badges"] == [] and body["is_me"] is False
    mine = call(client, "GET", "/api/reputation", F).json()
    assert mine["is_me"] and mine["average_rating"] == "3.67"


def test_review_list_filters_sorting_and_pages(api):
    client, Session = api
    _three_reviews_of_farmer(client, Session)
    review(client, D, *_driver_order_for(Session), "farmer", 3)

    def listed(**params):
        response = call(client, "GET", "/api/reputation/reviews", B, params={"listing_id": LISTING, **params})
        assert response.status_code == 200, response.text
        return response.json()

    assert [r["score"] for r in listed()["items"]] == [3, 2, 4, 5]  # newest first
    assert [r["score"] for r in listed(sort="highest")["items"]] == [5, 4, 3, 2]
    assert [r["score"] for r in listed(stars=4)["items"]] == [4]
    assert [r["reviewer"]["role"] for r in listed(reviewer_role="driver")["items"]] == ["driver"]
    page = listed(page_size=2, page=2)
    assert page["total"] == 4 and page["pages"] == 2 and len(page["items"]) == 2
    item = listed()["items"][0]
    assert item["order_id"] is None and item["status"] is None and not item["is_mine"]
    assert call(client, "GET", "/api/reputation/reviews", B, params={"listing_id": LISTING, "page_size": 51}).status_code == 422


def _driver_order_for(Session):
    order_id, job_id = delivered(Session, buyer=BUYER_2)
    return (order_id,)


def test_average_follows_edit_hide_and_restore(api):
    client, Session = api
    ids = _three_reviews_of_farmer(client, Session)
    call(client, "PUT", f"/api/reviews/{ids[2]}", B3, json={"score": 5})
    assert avg_rating(Session, FARMER) == Decimal("4.67")
    hidden = call(client, "POST", f"/api/admin/reviews/{ids[1]}/hide", A, json={"reason": "Abusive language"})
    assert hidden.status_code == 200, hidden.text
    assert hidden.json()["status"] == "hidden" and hidden.json()["moderation"]["hidden_reason"] == "Abusive language"
    assert avg_rating(Session, FARMER) == Decimal("5.00")
    summary = call(client, "GET", "/api/reputation", B, params={"listing_id": LISTING}).json()
    assert summary["review_count"] == 2 and summary["distribution"]["4"] == 0
    listed = call(client, "GET", "/api/reputation/reviews", B3, params={"listing_id": LISTING}).json()
    assert ids[1] not in [r["review_id"] for r in listed["items"]]
    # Hidden: gone for everyone but its author (who sees the state, not the moderator's note).
    assert call(client, "GET", f"/api/reviews/{ids[1]}", F).status_code == 404
    assert call(client, "GET", f"/api/reviews/{ids[1]}", B).status_code == 404
    own = call(client, "GET", f"/api/reviews/{ids[1]}", B2)
    assert own.status_code == 200 and own.json()["status"] == "hidden" and "Abusive" not in own.text
    assert call(client, "POST", f"/api/reviews/{ids[1]}/reports", F, json={"reason": "spam"}).status_code == 404
    assert call(client, "POST", f"/api/reviews/{ids[1]}/response", F, json={"text": "Hi"}).status_code == 404
    assert call(client, "PUT", f"/api/reviews/{ids[1]}", B2, json={"score": 5}).status_code == 409
    restored = call(client, "POST", f"/api/admin/reviews/{ids[1]}/restore", A)
    assert restored.status_code == 200 and restored.json()["status"] == "published"
    assert avg_rating(Session, FARMER) == Decimal("4.67")
    assert call(client, "POST", f"/api/admin/reviews/{ids[1]}/restore", A).status_code == 409


def test_simultaneous_reviews_of_one_person_both_count(api):
    client, Session = api
    o1, o2, o3 = order(Session, buyer=BUYER), order(Session, buyer=BUYER_2), order(Session, buyer=BUYER_3)
    results = concurrently(lambda: review(client, B, o1, "farmer", 5).status_code,
                           lambda: review(client, B2, o2, "farmer", 2).status_code,
                           lambda: review(client, B3, o3, "farmer", 4).status_code)
    assert results == [201, 201, 201]
    assert avg_rating(Session, FARMER) == Decimal("3.67")


def test_reviews_of_a_disputed_order_stop_counting_publicly(api):
    client, Session = api
    order_id = order(Session)
    review(client, B, order_id, "farmer", 5)
    sql(Session, "INSERT INTO disputes (order_id, raised_by, reason, status) VALUES (:o, :b, 'quality', 'open')",
        o=order_id, b=BUYER)
    summary = call(client, "GET", "/api/reputation", B, params={"listing_id": LISTING}).json()
    assert summary["review_count"] == 0
    review_id = one(Session, "SELECT rating_id FROM ratings")
    assert call(client, "PUT", f"/api/reviews/{review_id}", B, json={"score": 1}).status_code == 409


# ---------------------------------------------------------------------------
# community badges
# ---------------------------------------------------------------------------
def _farmer_reviews(client, Session, scores_by_buyer):
    for token, buyer, scores in scores_by_buyer:
        for score in scores:
            response = review(client, token, order(Session, buyer=buyer), "farmer", score)
            assert response.status_code == 201, response.text


def test_badge_needs_five_reviews(api):
    client, Session = api
    _farmer_reviews(client, Session, [(B, BUYER, [5, 5]), (B2, BUYER_2, [5]), (B3, BUYER_3, [5])])
    assert badges(Session, FARMER) == []


def test_badge_awarded_once_when_all_thresholds_are_met(api):
    client, Session = api
    _farmer_reviews(client, Session, [(B, BUYER, [5, 5]), (B2, BUYER_2, [5, 4]), (B3, BUYER_3, [5])])
    [badge] = badges(Session, FARMER)
    assert (badge.badge_type, badge.status, badge.review_count, badge.counterparty_count) == ("trusted_farmer", "active", 5, 3)
    assert badge.average_rating == Decimal("4.80")
    _farmer_reviews(client, Session, [(B3, BUYER_3, [5])])  # recalculated again: still one badge, one notice
    assert len(badges(Session, FARMER)) == 1 and badges(Session, FARMER)[0].review_count == 6
    assert notifications(Session, FARMER, "community_badge") == ["You earned the Trusted Farmer badge"]
    body = call(client, "GET", "/api/reputation", B, params={"listing_id": LISTING}).json()
    assert [b["badge_type"] for b in body["badges"]] == ["trusted_farmer"]
    assert "not identity or document verification" in body["badges"][0]["explanation"]
    # Identity verification is untouched by community reputation.
    assert one(Session, f"SELECT is_verified FROM users WHERE user_id = '{FARMER}'") is True
    assert one(Session, f"SELECT is_verified FROM users WHERE user_id = '{FARMER_2}'") is False
    assert one(Session, "SELECT count(*) FROM verified_badges") == 0


def test_badge_needs_three_different_reviewers(api):
    client, Session = api
    _farmer_reviews(client, Session, [(B, BUYER, [5, 5, 5]), (B2, BUYER_2, [5, 5])])
    assert badges(Session, FARMER) == []


def test_badge_needs_an_average_of_four_and_a_half(api):
    client, Session = api
    _farmer_reviews(client, Session, [(B, BUYER, [5, 4]), (B2, BUYER_2, [5, 4]), (B3, BUYER_3, [4])])  # 4.40
    assert badges(Session, FARMER) == []


def test_badge_is_revoked_and_earned_again(api):
    client, Session = api
    _farmer_reviews(client, Session, [(B, BUYER, [5, 5]), (B2, BUYER_2, [5, 5]), (B3, BUYER_3, [5])])
    assert badges(Session, FARMER)[0].status == "active"
    review_id = one(Session, f"SELECT rating_id FROM ratings WHERE rater_id = '{BUYER_3}'")
    call(client, "PUT", f"/api/reviews/{review_id}", B3, json={"score": 1})  # 4.20
    [badge] = badges(Session, FARMER)
    assert badge.status == "revoked" and badge.revoked_at is not None
    assert call(client, "GET", "/api/reputation", B, params={"listing_id": LISTING}).json()["badges"] == []
    call(client, "PUT", f"/api/reviews/{review_id}", B3, json={"score": 5})
    [badge] = badges(Session, FARMER)
    assert badge.status == "active" and badge.revoked_at is None
    assert notifications(Session, FARMER, "community_badge") == [
        "You earned the Trusted Farmer badge", "Your Trusted Farmer badge was removed", "You earned the Trusted Farmer badge"]
    hidden = call(client, "POST", f"/api/admin/reviews/{review_id}/hide", A, json={"reason": "Spam"})
    assert hidden.status_code == 200 and badges(Session, FARMER)[0].status == "revoked"  # 4 reviews left


def test_driver_badge_counts_deliveries_not_orders(api):
    client, Session = api
    orders = [order(Session) for _ in range(5)]
    job_id = job(Session, DRIVER, orders)  # five orders, one delivery
    assert review(client, B, orders[0], "driver", 5, job_id=job_id).status_code == 201
    for order_id in orders[1:]:
        assert review(client, B, order_id, "driver", 5, job_id=job_id).status_code == 409
    assert review(client, F, orders[1], "driver", 5, job_id=job_id).status_code == 201
    assert badges(Session, DRIVER) == []  # 2 reviews of one delivery
    for token, buyer, farmer_token, farmer in ((B2, BUYER_2, F2, FARMER_2), (B3, BUYER_3, None, FARMER)):
        order_id, other_job = delivered(Session, buyer=buyer, farmer=farmer)
        assert review(client, token, order_id, "driver", 5).status_code == 201
        if farmer_token:
            assert review(client, farmer_token, order_id, "driver", 5).status_code == 201
    [badge] = badges(Session, DRIVER)
    assert (badge.badge_type, badge.review_count, badge.counterparty_count) == ("reliable_driver", 5, 5)
    assert one(Session, "SELECT count(DISTINCT job_id) FROM ratings WHERE ratee_role = 'driver'") == 3


def test_badge_thresholds_are_configurable(api, monkeypatch):
    client, Session = api
    monkeypatch.setenv("TRUST_BADGE_MIN_REVIEWS", "1")
    monkeypatch.setenv("TRUST_BADGE_MIN_REVIEWERS", "1")
    monkeypatch.setenv("TRUST_BADGE_MIN_AVERAGE", "4")
    assert review(client, F, order(Session), "buyer", 4).status_code == 201
    assert badges(Session, BUYER)[0].badge_type == "trusted_buyer"
    monkeypatch.setenv("TRUST_BADGE_MIN_REVIEWS", "lots")  # invalid: the default (5) applies
    assert review(client, F, order(Session, buyer=BUYER_2), "buyer", 5).status_code == 201
    assert badges(Session, BUYER_2) == []


def test_orders_alone_never_earn_a_badge(api):
    client, Session = api
    for _ in range(8):
        delivered(Session)
    summary = call(client, "GET", "/api/reputation", F).json()
    assert summary["completed_transactions"] == 8 and summary["review_count"] == 0
    assert summary["badges"] == [] and summary["average_rating"] is None
    assert badges(Session, FARMER) == []


# ---------------------------------------------------------------------------
# security
# ---------------------------------------------------------------------------
def test_every_endpoint_needs_a_signed_in_user(api):
    client, Session = api
    some = str(uuid.uuid4())
    for method, path in (("GET", f"/api/orders/{some}/reviews"), ("POST", "/api/reviews"),
                         ("GET", f"/api/reviews/{some}"), ("PUT", f"/api/reviews/{some}"),
                         ("POST", f"/api/reviews/{some}/response"), ("POST", f"/api/reviews/{some}/reports"),
                         ("DELETE", f"/api/reviews/{some}/photos/{some}"), ("GET", "/api/reputation"),
                         ("GET", "/api/reputation/reviews"), ("GET", "/api/admin/review-reports"),
                         ("GET", f"/api/admin/reviews/{some}"), ("POST", f"/api/admin/reviews/{some}/hide"),
                         ("POST", f"/api/admin/reviews/{some}/restore"),
                         ("POST", f"/api/admin/review-reports/{some}/dismiss")):
        assert call(client, method, path).status_code == 401, (method, path)


def test_moderation_is_for_admins_only(api):
    client, Session = api
    review_id = review(client, B, order(Session), "farmer", 1).json()["review_id"]
    for token in (B, F, D):
        assert call(client, "GET", "/api/admin/review-reports", token).status_code == 403
        assert call(client, "POST", f"/api/admin/reviews/{review_id}/hide", token, json={"reason": "x"}).status_code == 403
        assert call(client, "POST", f"/api/admin/reviews/{review_id}/restore", token).status_code == 403
    assert one(Session, "SELECT status FROM ratings") == "published"


def test_requests_cannot_choose_people_or_numbers(api):
    client, Session = api
    order_id = order(Session)
    for field, value_ in (("rater_id", BUYER_2), ("ratee_id", FARMER_2), ("rater_role", "farmer"),
                          ("status", "hidden"), ("avg_rating", 5), ("created_at", "2020-01-01T00:00:00Z")):
        response = review(client, B, order_id, "farmer", 5, **{field: value_})
        assert response.status_code == 422, field
    assert review(client, B, order_id, "admin", 5).status_code == 422
    assert review(client, B, order_id, "farmer", 0).status_code == 422
    assert review(client, B, order_id, "farmer", 5, title="x" * 81).status_code == 422
    assert review(client, B, order_id, "farmer", 5, comment="x" * 2001).status_code == 422
    assert review(client, B, order_id, "farmer", 5, categories={"crop_quality": 9}).status_code == 422
    assert call(client, "PUT", "/api/me", B, json={"avg_rating": 5}).status_code in (404, 405, 422)
    assert one(Session, "SELECT count(*) FROM ratings") == 0
    assert avg_rating(Session, FARMER) is None


def test_reputation_is_reached_only_through_visible_records(api):
    client, Session = api
    order_id, job_id = delivered(Session)
    review(client, B, order_id, "farmer", 5)
    assert call(client, "GET", "/api/reputation", B2, params={"order_id": order_id, "role": "farmer"}).status_code == 404
    assert call(client, "GET", "/api/reputation", F2, params={"listing_id": LISTING}).status_code == 404
    assert call(client, "GET", "/api/reputation", D2, params={"job_id": job_id}).status_code == 404
    assert call(client, "GET", "/api/reputation", B, params={"listing_id": LISTING, "job_id": job_id}).status_code == 422
    assert call(client, "GET", "/api/reputation", B, params={"role": "farmer"}).status_code == 422
    by_order = call(client, "GET", "/api/reputation", D, params={"order_id": order_id, "role": "farmer"})
    assert by_order.status_code == 200 and by_order.json()["full_name"] == "Rahima Khatun"
    driver = call(client, "GET", "/api/reputation", B, params={"job_id": job_id})
    assert driver.status_code == 200 and driver.json()["role"] == "driver"
    offer = one(Session, "INSERT INTO transport_offers (job_id, driver_id, proposed_by, fare, status)"
                         " VALUES (:j, :d, :d, 1500, 'accepted') RETURNING offer_id", j=job_id, d=DRIVER_2)
    assert call(client, "GET", "/api/reputation", B, params={"transport_offer_id": offer}).json()["full_name"] == "Rafiq Hasan"
    assert call(client, "GET", "/api/reputation", B3, params={"transport_offer_id": offer}).status_code == 404
    # No user id or phone number in any response.
    for response in (by_order, driver, call(client, "GET", "/api/reputation/reviews", B, params={"listing_id": LISTING}),
                     call(client, "GET", f"/api/orders/{order_id}/reviews", B)):
        for secret in ALL_IDS + ALL_PHONES:
            assert secret not in response.text


def test_moderators_work_through_reports(api):
    client, Session = api
    first = review(client, B, order(Session), "farmer", 1, comment="Terrible person!!").json()["review_id"]
    second = review(client, B2, order(Session, buyer=BUYER_2), "farmer", 5).json()["review_id"]
    call(client, "POST", f"/api/reviews/{first}/reports", F, json={"reason": "abusive", "details": "Insulting."})
    call(client, "POST", f"/api/reviews/{first}/reports", B3, json={"reason": "fake"})
    call(client, "POST", f"/api/reviews/{second}/reports", B3, json={"reason": "spam"})
    reports = call(client, "GET", "/api/admin/review-reports", A).json()
    assert reports["total"] == 3
    report = reports["items"][0]
    assert report["reason"] == "abusive" and report["details"] == "Insulting." and report["reporter"]["full_name"] == "Rahima Khatun"
    assert report["review"]["comment"] == "Terrible person!!" and report["review"]["moderation"]["hidden_at"] is None
    assert call(client, "POST", f"/api/admin/reviews/{first}/hide", A, json={"reason": "  "}).status_code == 422
    call(client, "POST", f"/api/admin/reviews/{first}/hide", A, json={"reason": "Abusive language"})
    statuses = sql(Session, "SELECT status, resolved_by IS NOT NULL, resolved_at IS NOT NULL FROM review_reports"
                            " WHERE rating_id = :r", r=first)
    assert [tuple(s) for s in statuses] == [("actioned", True, True)] * 2
    remaining = call(client, "GET", "/api/admin/review-reports", A).json()
    assert remaining["total"] == 1
    dismissed = call(client, "POST", f"/api/admin/review-reports/{remaining['items'][0]['report_id']}/dismiss", A)
    assert dismissed.status_code == 200 and dismissed.json()["status"] == "dismissed"
    again = call(client, "POST", f"/api/admin/review-reports/{remaining['items'][0]['report_id']}/dismiss", A)
    assert again.status_code == 409
    assert call(client, "GET", "/api/admin/review-reports", A, params={"status": "all"}).json()["total"] == 3
    assert one(Session, "SELECT status FROM ratings WHERE rating_id = :r", r=second) == "published"
    assert avg_rating(Session, FARMER) == Decimal("5.00")
    assert json.loads(call(client, "GET", f"/api/admin/reviews/{first}", A).text)["moderation"]["hidden_by"] == "Biponi Moderator"


# ---------------------------------------------------------------------------
# categories, report reasons and moderation history (006 additions)
# ---------------------------------------------------------------------------
def test_categories_follow_the_relationship(api):
    client, Session = api
    order_id, job_id = delivered(Session)
    full = {"crop_quality": 5, "product_freshness": 4, "quantity_accuracy": 5, "packaging": 3, "communication": 5}
    response = review(client, B, order_id, "farmer", 5, categories=full)
    assert response.status_code == 201, response.text
    assert {c["category"] for c in response.json()["categories"]} == set(full)
    assert review(client, F, order_id, "buyer", 5, categories={"delivery_reliability": 5}).status_code == 422
    assert review(client, F, order_id, "buyer", 5,
                  categories={"order_coordination": 4, "payment_reliability": 5}).status_code == 201
    assert review(client, B, order_id, "driver", 5, categories={"packaging": 5}).status_code == 422
    assert review(client, B, order_id, "driver", 5,
                  categories={"delivery_reliability": 5, "punctuality": 4}).status_code == 201
    assert review(client, D, order_id, "farmer", 4, categories={"packaging": 4}).status_code == 201
    assert review(client, D, order_id, "buyer", 4, categories={"order_coordination": 4}).status_code == 201
    status = call(client, "GET", f"/api/orders/{order(Session)}/reviews", B).json()
    assert status["categories"]["farmer"] == ["crop_quality", "product_freshness", "quantity_accuracy", "packaging",
                                              "communication"]
    summary = call(client, "GET", "/api/reputation", B, params={"listing_id": LISTING}).json()
    assert summary["category_averages"]["packaging"] == "3.50"  # buyer 3 and driver 4


def test_misleading_photographs_can_be_reported(api):
    client, Session = api
    review_id = review(client, B, order(Session), "farmer", 1).json()["review_id"]
    response = call(client, "POST", f"/api/reviews/{review_id}/reports", F,
                    json={"reason": "misleading_photographs", "details": "These photos are not of my crop."})
    assert response.status_code == 201, response.text
    listed = call(client, "GET", "/api/admin/review-reports", A).json()
    assert listed["items"][0]["reason"] == "misleading_photographs"


def test_moderation_history_is_recorded_with_each_decision(api):
    client, Session = api
    review_id = review(client, B, order(Session), "farmer", 1).json()["review_id"]
    assert call(client, "POST", f"/api/admin/reviews/{review_id}/hide", A, json={"reason": "Abusive"}).status_code == 200
    # A refused decision records nothing (same transaction).
    assert call(client, "POST", f"/api/admin/reviews/{review_id}/hide", A, json={"reason": "Again"}).status_code == 409
    restored = call(client, "POST", f"/api/admin/reviews/{review_id}/restore", A, json={"reason": "Appeal accepted"})
    assert restored.status_code == 200
    assert call(client, "POST", f"/api/admin/reviews/{review_id}/restore", A).status_code == 409
    assert call(client, "POST", f"/api/admin/reviews/{review_id}/hide", A, json={"reason": "Spam"}).status_code == 200
    assert call(client, "POST", f"/api/admin/reviews/{review_id}/restore", A).status_code == 200  # no body
    history = call(client, "GET", f"/api/admin/reviews/{review_id}", A).json()["moderation"]["history"]
    assert [(h["action"], h["reason"], h["moderator"]) for h in history] == [
        ("hide", "Abusive", "Biponi Moderator"), ("restore", "Appeal accepted", "Biponi Moderator"),
        ("hide", "Spam", "Biponi Moderator"), ("restore", None, "Biponi Moderator")]
    rows = sql(Session, "SELECT rating_id, moderator_id FROM review_moderation_events")
    assert {(str(r.rating_id), str(r.moderator_id)) for r in rows} == {(review_id, ADMIN)}
    # The history is never shown outside moderation, and cannot be rewritten.
    for token in (B, F):
        assert "Appeal accepted" not in call(client, "GET", f"/api/reviews/{review_id}", token).text
    with pytest.raises(Exception, match="append-only"):
        sql(Session, "DELETE FROM review_moderation_events")
    assert call(client, "POST", f"/api/admin/reviews/{review_id}/restore", A,
                json={"reason": "x" * 501}).status_code == 422


# ---------------------------------------------------------------------------
# reputation shown across the site, my reviews, moderation summary, sync and sweep
# ---------------------------------------------------------------------------
def _badge_for_farmer(client, Session):
    _farmer_reviews(client, Session, [(B, BUYER, [5, 5]), (B2, BUYER_2, [5, 5]), (B3, BUYER_3, [5])])


def test_listings_and_orders_carry_review_counts_and_badges(api):
    client, Session = api
    _badge_for_farmer(client, Session)
    cards = {c["listing_id"]: c["farmer"] for c in call(client, "GET", "/api/listings", B).json()["items"]}
    assert cards[LISTING]["review_count"] == 5 and cards[LISTING]["community_badges"] == ["trusted_farmer"]
    assert cards[LISTING]["avg_rating"] == "5.00"
    assert cards[LISTING_2]["review_count"] == 0 and cards[LISTING_2]["community_badges"] == []
    assert "user_id" not in cards[LISTING] and "farmer_user_id" not in cards[LISTING]
    detail = call(client, "GET", f"/api/listings/{LISTING}", B).json()["farmer"]
    assert detail["review_count"] == 5 and detail["community_badges"] == ["trusted_farmer"]
    orders = call(client, "GET", "/api/orders", B).json()["items"]
    assert orders and all(o["counterparty"]["community_badges"] == ["trusted_farmer"] for o in orders)
    assert orders[0]["counterparty"]["review_count"] == 5
    # A hidden review stops counting everywhere at once.
    review_id = one(Session, "SELECT rating_id FROM ratings WHERE rater_id = :b LIMIT 1", b=BUYER_3)
    call(client, "POST", f"/api/admin/reviews/{review_id}/hide", A, json={"reason": "Test"})
    card = next(c for c in call(client, "GET", "/api/listings", B).json()["items"] if c["listing_id"] == LISTING)
    assert card["farmer"]["review_count"] == 4 and card["farmer"]["community_badges"] == []


def test_my_reviews_lists_what_i_wrote(api):
    client, Session = api
    first = review(client, B, order(Session), "farmer", 4).json()["review_id"]
    second = review(client, B, order(Session, farmer=FARMER_2), "farmer", 2).json()["review_id"]
    review(client, B2, order(Session, buyer=BUYER_2), "farmer", 5)
    call(client, "POST", f"/api/admin/reviews/{second}/hide", A, json={"reason": "Abusive language"})
    body = call(client, "GET", "/api/reviews/mine", B).json()
    assert body["total"] == 2 and [r["review_id"] for r in body["items"]] == [second, first]
    assert [r["status"] for r in body["items"]] == ["hidden", "published"]
    assert all(r["is_mine"] for r in body["items"]) and "moderation" not in body["items"][0]
    assert "Abusive language" not in json.dumps(body)
    assert call(client, "GET", "/api/reviews/mine", B, params={"page_size": 1, "page": 2}).json()["items"][0][
        "review_id"] == first
    assert call(client, "GET", "/api/reviews/mine", A).status_code == 403
    assert call(client, "GET", "/api/reviews/mine").status_code == 401


def test_report_summary_counts_for_moderators(api):
    client, Session = api
    first = review(client, B, order(Session), "farmer", 1).json()["review_id"]
    second = review(client, B2, order(Session, buyer=BUYER_2), "farmer", 5).json()["review_id"]
    call(client, "POST", f"/api/reviews/{first}/reports", F, json={"reason": "abusive"})
    call(client, "POST", f"/api/reviews/{second}/reports", F, json={"reason": "misleading_photographs"})
    call(client, "POST", f"/api/reviews/{second}/reports", B3, json={"reason": "spam"})
    assert call(client, "GET", "/api/admin/review-reports/summary", A).json() == {
        "total": 3, "open": 3, "actioned": 0, "dismissed": 0, "hidden_reviews": 0}
    call(client, "POST", f"/api/admin/reviews/{first}/hide", A, json={"reason": "Abusive"})
    report_id = one(Session, "SELECT report_id FROM review_reports WHERE reason = 'spam'")
    call(client, "POST", f"/api/admin/review-reports/{report_id}/dismiss", A)
    assert call(client, "GET", "/api/admin/review-reports/summary", A).json() == {
        "total": 3, "open": 1, "actioned": 1, "dismissed": 1, "hidden_reviews": 1}
    assert call(client, "GET", "/api/admin/review-reports/summary", F).status_code == 403


def test_notification_bodies_carry_no_english_sentences(api):
    client, Session = api
    review_id = review(client, B, order(Session), "farmer", 4).json()["review_id"]
    call(client, "POST", f"/api/reviews/{review_id}/response", F, json={"text": "Thank you"})
    bodies = [r[0] for r in sql(Session, "SELECT body FROM notifications WHERE ref_type = 'review'"
                                         " ORDER BY sent_at, notification_id")]
    assert bodies == ["Dhaka Fresh Mart · ★ 4/5", "Rahima Khatun"]


def test_sync_order_reputation_follows_a_dispute(api):
    from src.services.reputation_services import sync_order_reputation

    client, Session = api
    _badge_for_farmer(client, Session)
    disputed = one(Session, "SELECT order_id FROM ratings WHERE rater_id = :b LIMIT 1", b=BUYER_3)
    sql(Session, "INSERT INTO disputes (order_id, raised_by, reason, status) VALUES (:o, :b, 'quality', 'open')",
        o=disputed, b=BUYER_3)
    assert avg_rating(Session, FARMER) == Decimal("5.00") and badges(Session, FARMER)[0].status == "active"
    with Session() as db:  # what a future dispute write path must do in its own transaction
        assert [str(u) for u in sync_order_reputation(db, uuid.UUID(str(disputed)))] == [FARMER]
        db.commit()
    assert badges(Session, FARMER)[0].status == "revoked"
    sql(Session, "UPDATE disputes SET status = 'resolved' WHERE order_id = :o", o=disputed)
    with Session() as db:
        sync_order_reputation(db, uuid.UUID(str(disputed)))
        db.commit()
    assert badges(Session, FARMER)[0].status == "active"
    with Session() as db:
        assert sync_order_reputation(db, uuid.uuid4()) == []


def test_orphan_review_photo_sweep_is_a_dry_run_by_default(api, storage, pg_engine):
    import importlib.util
    from pathlib import Path

    client, Session = api
    review_id = review(client, B, order(Session), "farmer", 5).json()["review_id"]
    assert upload(client, B, review_id, jpeg()).status_code == 201
    kept = one(Session, "SELECT storage_path FROM review_media")
    storage.objects[f"reviews/{review_id}/orphan.jpg"] = (b"x", "image/jpeg")
    storage.objects["listings/x/not-a-review.jpg"] = (b"x", "image/jpeg")
    spec = importlib.util.spec_from_file_location(
        "sweep_review_photos", Path(__file__).resolve().parents[1] / "scripts" / "sweep_orphan_review_photos.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    lines: list[str] = []
    # Files created "now" are younger than any minimum age: nothing proposed.
    assert module.run(storage, pg_engine, execute=True, min_age_hours=1, out=lines.append) == []
    assert storage.deleted == []
    lines.clear()
    assert module.run(storage, pg_engine, execute=False, min_age_hours=-1, out=lines.append) == []
    assert storage.deleted == [] and any("would delete: reviews/" in line for line in lines)
    assert any("Dry run" in line for line in lines)
    deleted = module.run(storage, pg_engine, execute=True, min_age_hours=-1, out=lines.append)
    assert deleted == [f"reviews/{review_id}/orphan.jpg"] and storage.deleted == deleted
    assert kept in storage.objects and "listings/x/not-a-review.jpg" in storage.objects
    with pytest.raises(SystemExit):
        module.main(["--min-age-hours", "0"])


# ---------------------------------------------------------------------------
# acceptance scenario (Phase 15): Buyer A, Farmer A, Driver A, Admin A, with the payloads
# the web app sends (frontend/src/lib/review-api.ts and review-format.draftBody)
# ---------------------------------------------------------------------------
def test_acceptance_scenario_with_web_app_payloads(api, storage):
    client, Session = api
    # 1. An order on its way: nobody can review yet, and the reason is given in plain words.
    order_id = order(Session, status="confirmed")
    job_id = job(Session, DRIVER, [order_id], status="in_progress")
    offer_id = str(uuid.uuid4())
    sql(Session, "INSERT INTO transport_offers (offer_id, job_id, driver_id, proposed_by, fare, status)"
                 " VALUES (:o, :j, :d, :d, 1500, 'accepted')", o=offer_id, j=job_id, d=DRIVER)
    status = call(client, "GET", f"/api/orders/{order_id}/reviews", B).json()
    assert status["reviewable"] is False and status["reason"] == "You can review this order once it has been delivered."
    assert {p["state"] for p in status["participants"]} == {"not_yet"}
    early = review(client, B, order_id, "farmer", 5)
    assert (early.status_code, early.json()["detail"]) == (409, "You can review this order once it has been delivered.")

    # 2. Delivered and the delivery completed.
    sql(Session, "UPDATE orders SET status = 'delivered' WHERE order_id = :o", o=order_id)
    sql(Session, "UPDATE transport_jobs SET status = 'completed' WHERE job_id = :j", j=job_id)
    status = call(client, "GET", f"/api/orders/{order_id}/reviews", B).json()
    assert [(p["role"], p["state"], p["job_id"]) for p in status["participants"]] == [
        ("farmer", "can_review", None), ("driver", "can_review", job_id)]

    # 3. Buyer A reviews Farmer A: the form's body (blank title -> null, only rated categories).
    body = {"order_id": order_id, "ratee_role": "farmer", "score": 4, "title": None, "comment": "Fresh, well packed.",
            "categories": {"crop_quality": 5, "product_freshness": 4, "packaging": 4}}
    created = call(client, "POST", "/api/reviews", B, json=body)
    assert created.status_code == 201, created.text
    farmer_review = created.json()
    rid = farmer_review["review_id"]
    assert farmer_review["permissions"]["can_edit"] is True and farmer_review["is_mine"] is True
    # Then its photo (multipart field "file"), then an edit within 24 hours (body without order/role).
    assert upload(client, B, rid, jpeg()).status_code == 201
    edited = call(client, "PUT", f"/api/reviews/{rid}", B, json={
        "score": 5, "title": "Excellent potatoes", "comment": "Fresh, well packed.", "categories": {"crop_quality": 5}})
    assert edited.status_code == 200, edited.text
    assert edited.json()["edited_at"] and len(edited.json()["photos"]) == 1
    # A second submission of the same review is refused (the page also blocks double clicks).
    assert call(client, "POST", "/api/reviews", B, json=body).status_code == 409

    # 4. Buyer A reviews Driver A for the delivery; Driver A reviews both; Farmer A reviews Buyer A.
    for token, ratee, cats in ((B, "driver", {"punctuality": 5, "delivery_reliability": 5}),
                               (D, "buyer", {"order_coordination": 5}), (D, "farmer", {"packaging": 4}),
                               (F, "buyer", {"payment_reliability": 5})):
        payload = {"order_id": order_id, "ratee_role": ratee, "score": 5, "title": None, "comment": None, "categories": cats}
        if "driver" in (ratee, "driver" if token == D else ""):
            payload["job_id"] = job_id
        response = call(client, "POST", "/api/reviews", token, json=payload)
        assert response.status_code == 201, (token, ratee, response.text)
    assert call(client, "GET", f"/api/orders/{order_id}/reviews", B).json()["reviews_written"] == 2

    # 5. Farmer A responds once; the buyer can no longer edit.
    assert call(client, "POST", f"/api/reviews/{rid}/response", F, json={"text": "Thank you!"}).status_code == 201
    mine = call(client, "GET", f"/api/reviews/{rid}", B).json()
    assert mine["response"]["text"] == "Thank you!" and mine["permissions"]["can_edit"] is False
    assert call(client, "PUT", f"/api/reviews/{rid}", B, json={"score": 1, "title": None, "comment": None,
                                                               "categories": {}}).status_code == 409

    # 6. Reputation through every record the screens use (never a user id).
    for token, params in ((B, {"listing_id": LISTING}), (B, {"order_id": order_id, "role": "farmer"}),
                          (D, {"order_id": order_id, "role": "farmer", "job_id": job_id})):
        summary = call(client, "GET", "/api/reputation", token, params=params)
        assert summary.status_code == 200, summary.text
        assert summary.json()["full_name"] == "Rahima Khatun" and summary.json()["review_count"] == 2
    for params in ({"job_id": job_id}, {"transport_offer_id": offer_id}):
        driver = call(client, "GET", "/api/reputation", B, params=params).json()
        assert driver["full_name"] == "Sumon Ali" and driver["review_count"] == 1
    reviews = call(client, "GET", "/api/reputation/reviews", B,
                   params={"listing_id": LISTING, "with_photos": "true", "sort": "highest", "page_size": 10}).json()
    assert [r["review_id"] for r in reviews["items"]] == [rid]
    assert "user_id" not in json.dumps(reviews) and FARMER not in json.dumps(reviews)

    # 7. Someone else reports misleading photos; Admin A sees the counts, hides, restores, dismisses.
    other = review(client, B2, order(Session, buyer=BUYER_2), "farmer", 1, comment="Bad").json()["review_id"]
    assert call(client, "POST", f"/api/reviews/{rid}/reports", B3, json={
        "reason": "misleading_photographs", "details": None}).status_code == 201
    assert call(client, "POST", f"/api/reviews/{other}/reports", F, json={
        "reason": "misleading_photographs", "details": "Not my crop."}).status_code == 201
    assert call(client, "GET", "/api/admin/review-reports/summary", B).status_code == 403
    assert call(client, "GET", "/api/admin/review-reports/summary", A).json()["open"] >= 1
    assert call(client, "POST", f"/api/admin/reviews/{other}/hide", A, json={"reason": "Stock photos"}).status_code == 200
    assert call(client, "GET", "/api/reputation", B, params={"listing_id": LISTING}).json()["review_count"] == 2
    restored = call(client, "POST", f"/api/admin/reviews/{other}/restore", A)
    assert restored.status_code == 200 and [e["action"] for e in restored.json()["moderation"]["history"]] == ["hide", "restore"]

    # 8. Notifications lead to the review and to the reputation page.
    refs = sql(Session, "SELECT ref_type, title FROM notifications WHERE user_id = :u AND ref_type IN"
                        " ('review', 'community_badge') ORDER BY sent_at", u=FARMER)
    assert ("review", "You received a new review") in [tuple(r) for r in refs]
    assert ("review", "Your review received a response") in [tuple(r) for r in sql(
        Session, "SELECT ref_type, title FROM notifications WHERE user_id = :u", u=BUYER)]
    # Listing cards carry the new count without any extra request from the browser.
    card = next(c for c in call(client, "GET", "/api/listings", B).json()["items"] if c["listing_id"] == LISTING)
    assert card["farmer"]["review_count"] == 3
