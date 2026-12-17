"""Milestone 5 transport API against a REAL throwaway PostgreSQL (opt-in).

Skipped unless BIPONI_PG_TEST_URL is set (see tests/pg_support.py). Each test rebuilds the
schema from migrations 000-004 with the seed below. Firebase is mocked (fake_verifier);
roles, ownership and every rule are enforced by the real API code.

Covers the whole flow (order -> transport request -> driver offer -> counteroffer ->
acceptance and assignment -> start -> 25/50/75/100% -> history for buyer, farmer and
driver) and the guards: unauthorised access, eligibility, capacity, duplicate
assignment, invalid transitions, cancellation, notifications and privacy.
"""

from __future__ import annotations

import threading
from datetime import date, timedelta
from decimal import Decimal

import pytest
from sqlalchemy import text

from tests.conftest import (
    BUYER_2_PHONE,
    BUYER_PHONE,
    DRIVER_2_PHONE,
    DRIVER_3_PHONE,
    DRIVER_4_PHONE,
    DRIVER_5_PHONE,
    DRIVER_PHONE,
    FARMER_PHONE,
    bearer,
)
from tests.pg_support import area_sql, build_database, point_sql, requires_postgres
from tests.test_geometry import multipolygon, polygon, square

pytestmark = requires_postgres

FARMER = "30000000-0000-4000-8000-000000000001"
BUYER = "30000000-0000-4000-8000-000000000002"
BUYER_2 = "30000000-0000-4000-8000-000000000003"  # unrelated buyer
DRIVER = "30000000-0000-4000-8000-000000000011"  # mini_truck, 2000 kg, Bogura
DRIVER_2 = "30000000-0000-4000-8000-000000000012"  # truck, 5000 kg, Bogura
DRIVER_SMALL = "30000000-0000-4000-8000-000000000013"  # pickup, 100 kg
DRIVER_SUSPENDED = "30000000-0000-4000-8000-000000000014"  # suspended by staff
DRIVER_INCOMPLETE = "30000000-0000-4000-8000-000000000015"  # no vehicle details

POTATO = "40000000-0000-4000-8000-000000000001"
CAULI = "40000000-0000-4000-8000-000000000002"  # sold by the piece
ORDER = "50000000-0000-4000-8000-000000000001"  # BUYER, 500 kg potato
ORDER_2 = "50000000-0000-4000-8000-000000000002"  # BUYER, 1500 kg potato
ORDER_PIECE = "50000000-0000-4000-8000-000000000003"  # BUYER, 40 cauliflowers
OTHER_ORDER = "50000000-0000-4000-8000-000000000004"  # BUYER_2, 100 kg
MISSING = "50000000-0000-4000-8000-0000000000ff"

F, B, B2 = "farmer-token", "buyer-token", "buyer2-token"
D, D2, DS, DX, DI = "driver-token", "driver2-token", "driver3-token", "driver4-token", "driver5-token"

BOGURA_AREA = multipolygon(polygon(square(89.30, 24.80, 0.14)))  # pickup union
DHAKA_AREA = multipolygon(polygon(square(90.36, 23.72, 0.08)))  # buyer's union


def seed(postgis: bool) -> str:
    return f"""
INSERT INTO divisions (division_id, name_en, name_bn) VALUES (1, 'Rajshahi Division', 'রাজশাহী বিভাগ'),
    (3, 'Dhaka Division', 'ঢাকা বিভাগ');
INSERT INTO districts (district_id, division_id, name_en, name_bn) VALUES (10, 1, 'Bogura', 'বগুড়া'),
    (30, 3, 'Dhaka', 'ঢাকা');
INSERT INTO upazilas (upazila_id, district_id, name_en, name_bn) VALUES (100, 10, 'Sherpur', 'শেরপুর'),
    (300, 30, 'Dhanmondi', 'ধানমন্ডি');
INSERT INTO unions (union_id, upazila_id, name_en, name_bn, geom) VALUES
    (1001, 100, 'Khamarkandi', 'খামারকান্দি', {area_sql(BOGURA_AREA, postgis)}),
    (3001, 300, 'Kalabagan', 'কলাবাগান', {area_sql(DHAKA_AREA, postgis)});
INSERT INTO crops (crop_id, name_en, name_bn, category, default_unit) OVERRIDING SYSTEM VALUE VALUES
    (1, 'Potato', 'আলু', 'vegetable', 'kg'), (2, 'Cauliflower', 'ফুলকপি', 'vegetable', 'piece');
INSERT INTO users (user_id, phone, full_name, role, union_id, is_verified, avg_rating) VALUES
    ('{FARMER}', '{FARMER_PHONE}', 'Rahima Khatun', 'farmer', 1001, true, 4.50),
    ('{BUYER}', '{BUYER_PHONE}', 'Dhaka Fresh Mart', 'buyer', 3001, false, NULL),
    ('{BUYER_2}', '{BUYER_2_PHONE}', 'Chittagong Traders', 'buyer', NULL, false, NULL),
    ('{DRIVER}', '{DRIVER_PHONE}', 'Sumon Ali', 'driver', 1001, true, 4.80),
    ('{DRIVER_2}', '{DRIVER_2_PHONE}', 'Rafiq Hasan', 'driver', 1001, false, NULL),
    ('{DRIVER_SMALL}', '{DRIVER_3_PHONE}', 'Small Van', 'driver', 1001, false, NULL),
    ('{DRIVER_SUSPENDED}', '{DRIVER_4_PHONE}', 'Suspended Driver', 'driver', 1001, false, NULL),
    ('{DRIVER_INCOMPLETE}', '{DRIVER_5_PHONE}', 'New Driver', 'driver', 1001, false, NULL);
INSERT INTO farmer_profiles (user_id) VALUES ('{FARMER}');
INSERT INTO buyer_profiles (user_id, business_name, buyer_type, delivery_address) VALUES
    ('{BUYER}', 'Dhaka Fresh Mart', 'retailer', 'House 4, Road 2, Dhanmondi, Dhaka'),
    ('{BUYER_2}', 'Chittagong Traders', 'wholesaler', 'Agrabad, Chattogram');
INSERT INTO driver_profiles (user_id, license_no, vehicle_type, vehicle_reg_no, capacity_kg, is_available) VALUES
    ('{DRIVER}', 'DL-0001', 'mini_truck', 'DHAKA-METRO-NA-11-2045', 2000, true),
    ('{DRIVER_2}', 'DL-0002', 'truck', 'BOGURA-TA-14-3072', 5000, true),
    ('{DRIVER_SMALL}', 'DL-0003', 'pickup', 'BOGURA-GA-11-0001', 100, true),
    ('{DRIVER_SUSPENDED}', 'DL-0004', 'truck', 'BOGURA-TA-11-0002', 5000, true),
    ('{DRIVER_INCOMPLETE}', NULL, NULL, NULL, NULL, true);
INSERT INTO listings (listing_id, farmer_id, crop_id, union_id, quantity_kg, available_qty_kg, asking_price_per_kg,
                      status, location) VALUES
    ('{POTATO}', '{FARMER}', 1, 1001, 5000, 2000, 25, 'active', {point_sql(89.3712, 24.8466, postgis)}),
    ('{CAULI}', '{FARMER}', 2, 1001, 100, 60, 35, 'active', NULL);
INSERT INTO orders (order_id, listing_id, farmer_id, buyer_id, quantity_kg, price_per_kg, total_amount,
                    delivery_address, status) VALUES
    ('{ORDER}', '{POTATO}', '{FARMER}', '{BUYER}', 500, 25, 12500, 'House 4, Road 2, Dhanmondi, Dhaka', 'confirmed'),
    ('{ORDER_2}', '{POTATO}', '{FARMER}', '{BUYER}', 1500, 25, 37500, 'House 4, Road 2, Dhanmondi, Dhaka', 'confirmed'),
    ('{ORDER_PIECE}', '{CAULI}', '{FARMER}', '{BUYER}', 40, 35, 1400, 'House 4, Road 2, Dhanmondi, Dhaka', 'confirmed'),
    ('{OTHER_ORDER}', '{POTATO}', '{FARMER}', '{BUYER_2}', 100, 25, 2500, 'Agrabad, Chattogram', 'confirmed');
"""


@pytest.fixture
def transport(pg_engine, pg_client_factory):
    build_database(pg_engine, seed)
    with pg_engine.begin() as conn:
        conn.execute(text(
            "UPDATE users SET firebase_uid = CASE user_id"
            f" WHEN '{FARMER}' THEN 'uid-farmer' WHEN '{BUYER}' THEN 'uid-buyer'"
            f" WHEN '{BUYER_2}' THEN 'uid-buyer-2' WHEN '{DRIVER}' THEN 'uid-driver'"
            f" WHEN '{DRIVER_2}' THEN 'uid-driver-2' WHEN '{DRIVER_SMALL}' THEN 'uid-driver-3'"
            f" WHEN '{DRIVER_SUSPENDED}' THEN 'uid-driver-4' WHEN '{DRIVER_INCOMPLETE}' THEN 'uid-driver-5' END"
        ))
        # selling_unit arrives with migration 003, after the seed.
        conn.execute(text(f"UPDATE listings SET selling_unit = 'piece' WHERE listing_id = '{CAULI}'"))
        # Staff decisions (verification is never self-service).
        conn.execute(text(f"UPDATE driver_profiles SET verification_status = 'verified', verified_at = now()"
                          f" WHERE user_id = '{DRIVER}'"))
        conn.execute(text(f"UPDATE driver_profiles SET verification_status = 'suspended'"
                          f" WHERE user_id = '{DRIVER_SUSPENDED}'"))
    client, Session = pg_client_factory(pg_engine)
    return client, Session


def call(client, method, path, token=None, **kwargs):
    headers = bearer(token) if token else {}
    return client.request(method, path, headers=headers, **kwargs)


def sql(Session, statement, **params):
    with Session() as db:
        result = db.execute(text(statement), params)
        rows = result.all() if result.returns_rows else None
        db.commit()
        return rows


def today(Session) -> date:
    return sql(Session, "SELECT (clock_timestamp() AT TIME ZONE 'Asia/Dhaka')::date")[0][0]


def day(Session, n: int) -> str:
    return (today(Session) + timedelta(days=n)).isoformat()


def request(client, Session, token=B, order=ORDER, **body):
    payload = {"pickup_date": day(Session, 1), "expected_delivery_date": day(Session, 2)}
    payload.update(body)
    return call(client, "POST", f"/api/orders/{order}/transport", token, json=payload)


def offer(client, job, token=D, fare="3000", **body):
    return call(client, "POST", f"/api/transport/jobs/{job}/offers", token, json={"fare": fare, **body})


def latest_offer_id(detail, driver_name):
    for negotiation in detail["negotiations"]:
        if negotiation["driver"]["full_name"] == driver_name:
            return negotiation["latest"]["offer_id"]
    raise AssertionError(f"no negotiation with {driver_name}")


def detail(client, job, token=B):
    response = call(client, "GET", f"/api/transport/jobs/{job}", token)
    assert response.status_code == 200, response.text
    return response.json()


def handover(client, job, token=B) -> dict:
    """Migration 014: the buyer's handover code, which "Delivered" needs ({} on an older database
    or once the handover is confirmed)."""
    found = detail(client, job, token).get("handover") or {}
    return {"handover_code": found["code"]} if found.get("code") else {}


def titles(Session, user):
    return [r[0] for r in sql(Session, "SELECT title FROM notifications WHERE user_id = :u ORDER BY sent_at", u=user)]


def order_status(Session, order=ORDER):
    return sql(Session, "SELECT status FROM orders WHERE order_id = :o", o=order)[0][0]


def assigned_job(client, Session, order=ORDER, driver_token=D, driver_name="Sumon Ali", fare="3000"):
    job = request(client, Session, order=order).json()["job_id"]
    made = offer(client, job, driver_token, fare)
    assert made.status_code == 201, made.text
    accepted = call(client, "POST", f"/api/transport/offers/{latest_offer_id(made.json(), driver_name)}/accept", B)
    assert accepted.status_code == 200, accepted.text
    return job


def assert_private(response):
    body = response.text
    for secret in (FARMER_PHONE, BUYER_PHONE, DRIVER_PHONE, DRIVER_2_PHONE, "firebase", "uid-", '"phone"',
                   '"user_id"', '"driver_id"', '"buyer_id"', '"farmer_id"', "DL-000",
                   FARMER, BUYER, DRIVER, DRIVER_2):
        assert secret not in body, secret


# ---------------------------------------------------------------------------
# the whole workflow
# ---------------------------------------------------------------------------
def test_complete_delivery_workflow(transport):
    client, Session = transport

    # 1-2. an existing confirmed order; the buyer requests transport
    created = request(client, Session, conditions="Keep the sacks dry.")
    assert created.status_code == 201, created.text
    job = created.json()
    job_id = job["job_id"]
    assert (job["status"], job["my_relation"], job["requested_by"]) == ("open", "buyer", "buyer")
    assert job["total_load_kg"] == "500.00" and job["order"]["selling_unit"] == "kg"
    assert job["pickup_area"]["district"]["name_en"] == "Bogura"
    assert job["destination_area"]["district"]["name_en"] == "Dhaka"
    assert job["permissions"]["can_cancel"] is True and job["negotiations"] == []
    assert job["map"]["pickup"]["precision"] == "exact"  # the listing's stored point
    assert job["map"]["destination"]["precision"] == "area"  # no stored delivery point: union area
    assert job["map"]["straight_line_km"] > 100
    assert_private(created)
    assert "Transport requested" in titles(Session, FARMER)
    # drivers in the pickup district whose vehicle fits are told; others are not
    assert "New transport request" in titles(Session, DRIVER)
    assert "New transport request" in titles(Session, DRIVER_2)
    for blocked in (DRIVER_SMALL, DRIVER_SUSPENDED, DRIVER_INCOMPLETE):
        assert titles(Session, blocked) == []

    # 3. drivers see it (at union level only) and send offers
    board = call(client, "GET", "/api/transport/requests", D).json()
    assert [j["job_id"] for j in board["items"]] == [job_id]
    assert call(client, "GET", "/api/transport/requests", DS).json()["items"] == []  # 100 kg vehicle
    driver_view = detail(client, job_id, D)
    assert driver_view["my_relation"] == "prospective_driver"
    assert driver_view["delivery_address"] is None
    assert driver_view["map"]["pickup"]["precision"] == "area"  # exact points only after assignment
    assert driver_view["permissions"]["can_offer"] is True
    assert_private(call(client, "GET", f"/api/transport/jobs/{job_id}", D))

    first = offer(client, job_id, D, "3000", conditions="Loading help needed.")
    assert first.status_code == 201, first.text
    mine = first.json()["negotiations"]
    assert len(mine) == 1 and mine[0]["is_me"] is True
    assert mine[0]["latest"]["vehicle_type"] == "mini_truck" and mine[0]["latest"]["capacity_kg"] == "2000.00"
    assert mine[0]["latest"]["pickup_date"] == day(Session, 1)  # taken from the request
    assert mine[0]["permissions"]["can_withdraw"] is True and mine[0]["permissions"]["can_accept"] is False
    assert offer(client, job_id, D2, "3500").status_code == 201
    assert len(detail(client, job_id, D2)["negotiations"]) == 1  # never another driver's offers
    assert "New transport offer" in titles(Session, BUYER)

    # 4. the buyer sees both and counters the first driver
    seen = detail(client, job_id, B)
    assert {n["driver"]["full_name"] for n in seen["negotiations"]} == {"Sumon Ali", "Rafiq Hasan"}
    sumon = next(n for n in seen["negotiations"] if n["driver"]["full_name"] == "Sumon Ali")
    assert sumon["permissions"] == {"can_accept": True, "can_reject": True, "can_counter": True, "can_withdraw": False}
    assert sumon["driver"]["verification_status"] == "verified"
    countered = call(client, "POST", f"/api/transport/offers/{sumon['latest']['offer_id']}/counter", B,
                     json={"fare": "2600"})
    assert countered.status_code == 201, countered.text
    assert "Transport counteroffer" in titles(Session, DRIVER)

    # 5. the driver counters back
    driver_side = detail(client, job_id, D)["negotiations"][0]
    assert [o["status"] for o in driver_side["offers"]] == ["countered", "pending"]
    assert driver_side["latest"]["proposed_by"] == "requester" and driver_side["permissions"]["can_accept"] is True
    back = call(client, "POST", f"/api/transport/offers/{driver_side['latest']['offer_id']}/counter", D,
                json={"fare": "2800", "conditions": "Cash on delivery."})
    assert back.status_code == 201, back.text
    final_offer = back.json()["negotiations"][0]["latest"]["offer_id"]

    # 6. only the requester may answer: farmer 403, unrelated buyer 404, another driver 404
    assert call(client, "POST", f"/api/transport/offers/{final_offer}/accept", F).status_code == 403
    assert call(client, "POST", f"/api/transport/offers/{final_offer}/accept", B2).status_code == 404
    assert call(client, "POST", f"/api/transport/offers/{final_offer}/accept", D2).status_code == 404
    assert call(client, "POST", f"/api/transport/offers/{final_offer}/accept", D).json()["detail"] == \
        "You cannot answer your own offer."

    # 7. acceptance assigns the driver
    accepted = call(client, "POST", f"/api/transport/offers/{final_offer}/accept", B)
    assert accepted.status_code == 200, accepted.text
    view = accepted.json()
    assert (view["status"], view["agreed_fare"], view["driver"]["full_name"]) == ("assigned", "2800.00", "Sumon Ali")
    assert view["order"]["status"] == "awaiting_driver" and order_status(Session) == "awaiting_driver"
    assert [p["progress_pct"] for p in view["progress"]] == [0] and view["progress"][0]["label"] == "Assigned"
    rafiq = next(n for n in view["negotiations"] if n["driver"]["full_name"] == "Rafiq Hasan")
    assert rafiq["latest"]["status"] == "cancelled"  # the other open offer is closed
    assert "Transport offer accepted" in titles(Session, DRIVER)
    assert "Driver assigned" in titles(Session, FARMER)
    assert "Transport request assigned to another driver" in titles(Session, DRIVER_2)
    assert sql(Session, "SELECT load_fill_pct, scheduled_at IS NOT NULL, accepted_offer_id::text FROM transport_jobs"
                        " WHERE job_id = :j", j=job_id)[0] == (Decimal("25.00"), True, final_offer)
    # the other driver keeps seeing the request they bid on, but not who won or where it goes
    other = detail(client, job_id, D2)
    assert (other["status"], other["driver"], other["delivery_address"]) == ("assigned", None, None)
    # the assigned driver now sees the delivery address and exact pickup point
    assigned_view = detail(client, job_id, D)
    assert (assigned_view["my_relation"], assigned_view["assigned_to_me"]) == ("driver", True)
    assert assigned_view["delivery_address"] == "House 4, Road 2, Dhanmondi, Dhaka"
    assert assigned_view["map"]["pickup"]["precision"] == "exact"
    assert assigned_view["permissions"]["can_start"] is True

    # 8. no progress before the start; only the assigned driver may start
    too_early = call(client, "POST", f"/api/transport/jobs/{job_id}/progress", D, json={"progress_pct": 25})
    assert (too_early.status_code, too_early.json()["detail"]) == (409, "Start the delivery before reporting progress.")
    assert call(client, "POST", f"/api/transport/jobs/{job_id}/start", D2).status_code == 404
    assert call(client, "POST", f"/api/transport/jobs/{job_id}/start", B).status_code == 403
    started = call(client, "POST", f"/api/transport/jobs/{job_id}/start", D)
    assert started.status_code == 200 and started.json()["status"] == "in_progress"
    assert started.json()["permissions"]["next_progress_pct"] == 10   # heading to pickup: next is "Arrived at pickup"
    assert "Delivery started" in titles(Session, BUYER)
    # once under way the order can no longer be cancelled
    blocked = call(client, "POST", f"/api/orders/{ORDER}/cancel", B, json={"reason": "Changed my mind"})
    assert (blocked.status_code, blocked.json()["detail"]) == (409, "This order is being delivered and can no longer be cancelled.")
    assert call(client, "GET", f"/api/orders/{ORDER}", B).json()["permissions"]["can_cancel"] is False

    # 9-11. milestones in order only, each with an optional position and note
    skip = call(client, "POST", f"/api/transport/jobs/{job_id}/progress", D, json={"progress_pct": 50})
    assert (skip.status_code, skip.json()["detail"]) == (409, "The next milestone for this delivery is 10%.")
    arrived = call(client, "POST", f"/api/transport/jobs/{job_id}/progress", D, json={"progress_pct": 10})
    assert arrived.status_code == 201 and arrived.json()["permissions"]["next_progress_pct"] == 25
    assert order_status(Session) == "awaiting_driver"   # nothing is loaded yet
    steps = [(25, 24.8466, 89.3712, "Loaded 20 sacks."), (50, 24.40, 89.70, None), (75, 23.80, 90.30, None)]
    for pct, lat, lng, note in steps:
        response = call(client, "POST", f"/api/transport/jobs/{job_id}/progress", D,
                        json={"progress_pct": pct, "lat": lat, "lng": lng, "note": note})
        assert response.status_code == 201, response.text
    assert order_status(Session) == "in_transit"
    midway = detail(client, job_id, F)
    assert [p["progress_pct"] for p in midway["progress"]] == [0, 10, 25, 50, 75]
    assert [p["label"] for p in midway["progress"]] == ["Assigned", "Arrived at pickup", "Harvest picked up",
                                                         "Heading to buyer", "Arrived at destination"]
    assert midway["progress"][2]["note"] == "Loaded 20 sacks."
    assert midway["progress"][2]["location"] == {"lat": 24.8466, "lng": 89.3712}
    assert len(midway["map"]["trail"]) == 3
    assert midway["map"]["driver"]["lat"] == 23.8  # last reported position, visible to the farmer
    assert "Delivery progress updated" in titles(Session, FARMER)
    repeat = call(client, "POST", f"/api/transport/jobs/{job_id}/progress", D, json={"progress_pct": 75})
    assert repeat.status_code == 409

    # 12. delivered, with proof of handover (migration 014): the buyer's code, which only the
    # buyer sees; no code or a wrong one is refused (and counted), nothing is completed meanwhile
    assert detail(client, job_id, D)["handover"]["code"] is None
    assert detail(client, job_id, F)["handover"]["code"] is None
    code = handover(client, job_id)["handover_code"]
    assert len(code) == 6 and "Your delivery handover code" in titles(Session, BUYER)
    path = f"/api/transport/jobs/{job_id}/progress"
    missing = call(client, "POST", path, D, json={"progress_pct": 100})
    assert missing.status_code == 422 and "handover code" in missing.json()["detail"]
    wrong = call(client, "POST", path, D, json={"progress_pct": 100,
                                                "handover_code": "000000" if code != "000000" else "111111"})
    assert (wrong.status_code, wrong.json()["detail"]) == (422, "The handover code is not correct. 4 attempts left.")
    assert order_status(Session) == "in_transit" and detail(client, job_id, D)["handover"]["attempts_left"] == 4
    done = call(client, "POST", path, D, json={"progress_pct": 100, "handover_code": code})
    assert done.status_code == 201, done.text
    proof = detail(client, job_id)["handover"]
    assert proof["method"] == "code" and proof["confirmed_at"] is not None and proof["code"] is None
    assert (done.json()["status"], done.json()["completed_at"] is not None) == ("completed", True)
    assert order_status(Session) == "delivered"
    after = call(client, "POST", f"/api/transport/jobs/{job_id}/progress", D, json={"progress_pct": 100})
    assert (after.status_code, after.json()["detail"]) == (409, "This delivery is already complete.")
    assert done.json()["map"]["driver"] is None  # position is no longer shared after delivery
    history = sql(Session, "SELECT progress_pct, previous_pct, driver_id::text, reported_at FROM delivery_progress"
                           " WHERE job_id = :j ORDER BY progress_pct", j=job_id)
    assert [(r[0], r[1]) for r in history] == [(0, None), (10, 0), (25, 10), (50, 25), (75, 50), (100, 75)]
    assert {r[2] for r in history} == {DRIVER}
    assert [r[3] for r in history] == sorted(r[3] for r in history)
    assert "Delivery completed" in titles(Session, BUYER) and "Delivery completed" in titles(Session, FARMER)

    # delivery history for buyer, farmer and driver
    for token in (B, F):
        listed = call(client, "GET", f"/api/orders/{ORDER}/transport", token).json()
        assert [(j["job_id"], j["status"]) for j in listed] == [(job_id, "completed")]
        assert call(client, "GET", "/api/transport/jobs", token).json()["total"] == 1
        assert call(client, "GET", "/api/transport/summary", token).json()["delivered"] == 1
        assert_private(call(client, "GET", f"/api/transport/jobs/{job_id}", token))
    dashboard = call(client, "GET", "/api/driver/dashboard", D).json()
    assert dashboard["counts"]["completed"] == 1 and dashboard["counts"]["assigned"] == 0
    assert dashboard["earnings"] == {"completed_jobs": 1, "total_bdt": "2800.00", "this_month_bdt": "2800.00",
                                     "average_fare_bdt": "2800.00"}
    completed = call(client, "GET", "/api/driver/jobs?status=completed", D).json()
    assert [j["job_id"] for j in completed["items"]] == [job_id]
    assert call(client, "GET", "/api/driver/offers", D).json()["total"] == 1
    assert call(client, "GET", f"/api/orders/{ORDER}", B).json()["status"] == "delivered"


# ---------------------------------------------------------------------------
# requests
# ---------------------------------------------------------------------------
def test_request_rules(transport):
    client, Session = transport
    assert request(client, Session, token=B2).status_code == 404  # not their order
    assert request(client, Session, order=MISSING).status_code == 404
    assert request(client, Session, token=D).status_code == 403  # drivers cannot request
    assert request(client, Session, token=None).status_code == 401
    past = request(client, Session, pickup_date=day(Session, -1))
    assert (past.status_code, past.json()["detail"]) == (422, "Choose dates between today and 90 days from now.")
    backwards = request(client, Session, pickup_date=day(Session, 3), expected_delivery_date=day(Session, 2))
    assert backwards.status_code == 422
    forged = request(client, Session, driver_id=DRIVER)
    assert forged.status_code == 422  # unknown fields are refused

    # transport is the buyer's: the farmer can follow it but not request it (17 Dec contract
    # change: buyer-controlled transport); one active request per order
    refused = request(client, Session, token=F)
    assert refused.status_code == 403 and "buyer" in refused.json()["detail"]
    assert request(client, Session).status_code == 201
    again = request(client, Session)
    assert (again.status_code, again.json()["detail"]) == (409, "This order already has an open transport request or an assigned driver.")

    # pieces are not kilograms: the load weight must be given
    pieces = request(client, Session, order=ORDER_PIECE)
    assert (pieces.status_code, pieces.json()["detail"]) == (422, "Enter the estimated load weight in kg for crops sold by the piece.")
    weighed = request(client, Session, order=ORDER_PIECE, estimated_load_kg="60")
    assert weighed.status_code == 201 and weighed.json()["total_load_kg"] == "60.00"
    assert weighed.json()["order"]["selling_unit"] == "piece" and weighed.json()["order"]["quantity_kg"] == "40.00"

    # a cancelled order cannot get transport
    assert call(client, "POST", f"/api/orders/{OTHER_ORDER}/cancel", B2, json={"reason": "No longer needed"}).status_code == 200
    late = request(client, Session, token=B2, order=OTHER_ORDER)
    assert (late.status_code, late.json()["detail"]) == (409, "Transport can only be requested for a confirmed order.")


def test_drivers_must_be_eligible(transport):
    client, Session = transport
    job = request(client, Session).json()["job_id"]
    small = offer(client, job, DS)
    assert (small.status_code, small.json()["detail"]) == (409, "This load is more than the vehicle can carry.")
    suspended = offer(client, job, DX)
    assert (suspended.status_code, suspended.json()["detail"]) == (403, "Your driver account cannot take work right now.")
    incomplete = offer(client, job, DI)
    assert incomplete.status_code == 409
    assert call(client, "GET", "/api/driver/profile", DI).json()["blockers"] == ["vehicle_type", "vehicle_reg_no", "capacity_kg"]
    assert call(client, "GET", "/api/driver/profile", DX).json()["blockers"] == ["verification"]
    assert call(client, "GET", "/api/transport/requests", DX).json()["total"] == 0
    assert call(client, "GET", f"/api/transport/jobs/{job}", B2).status_code == 404  # not a participant
    assert offer(client, job, B).status_code == 403  # buyers cannot offer
    assert offer(client, job, D, "0").status_code == 422

    assert offer(client, job, D).status_code == 201
    twice = offer(client, job, D, "3100")
    assert (twice.status_code, twice.json()["detail"]) == (409, "You already have an open offer on this request.")

    # a request for a truck only goes to trucks
    truck = request(client, Session, order=ORDER_2, required_vehicle_type="truck").json()["job_id"]
    wrong = offer(client, truck, D)
    assert (wrong.status_code, wrong.json()["detail"]) == (409, "This request needs a different vehicle type.")
    assert truck not in [j["job_id"] for j in call(client, "GET", "/api/transport/requests", D).json()["items"]]
    assert offer(client, truck, D2).status_code == 201

    # a driver who stops being available cannot be assigned
    sql(Session, f"UPDATE driver_profiles SET is_available = false WHERE user_id = '{DRIVER}'")
    stale = call(client, "POST", f"/api/transport/offers/{latest_offer_id(detail(client, job), 'Sumon Ali')}/accept", B)
    assert (stale.status_code, stale.json()["detail"]) == (409, "This driver is not available for work right now.")
    assert detail(client, job)["status"] == "open"


def test_capacity_counts_active_deliveries(transport):
    client, Session = transport
    first = assigned_job(client, Session, order=ORDER_2)  # 1500 kg on a 2000 kg mini truck
    assert detail(client, first)["status"] == "assigned"
    # 600 kg fits the truck on its own, so the driver may offer, but not on top of 1500 kg
    second = request(client, Session, order=ORDER, estimated_load_kg="600").json()["job_id"]
    made = offer(client, second, D)
    assert made.status_code == 201
    busy = call(client, "POST", f"/api/transport/offers/{latest_offer_id(made.json(), 'Sumon Ali')}/accept", B)
    assert (busy.status_code, busy.json()["detail"]) == (
        409, "This load would go over the vehicle's capacity together with the driver's other active deliveries.")
    assert detail(client, second)["status"] == "open"
    # once the first delivery is finished the capacity is free again
    assert call(client, "POST", f"/api/transport/jobs/{first}/start", D).status_code == 200
    for pct in (10, 25, 50, 75, 100):
        body = {"progress_pct": pct, **(handover(client, first) if pct == 100 else {})}
        assert call(client, "POST", f"/api/transport/jobs/{first}/progress", D, json=body).status_code == 201
    fits = call(client, "POST", f"/api/transport/offers/{latest_offer_id(detail(client, second), 'Sumon Ali')}/accept", B)
    assert fits.status_code == 200 and fits.json()["status"] == "assigned"


def test_a_job_is_assigned_once_under_concurrency(transport):
    client, Session = transport
    job = request(client, Session).json()["job_id"]
    assert offer(client, job, D).status_code == 201
    assert offer(client, job, D2, "3200").status_code == 201
    seen = detail(client, job)
    offers = [latest_offer_id(seen, "Sumon Ali"), latest_offer_id(seen, "Rafiq Hasan")]
    results = []
    barrier = threading.Barrier(2)

    def accept(offer_id):
        barrier.wait()
        results.append(call(client, "POST", f"/api/transport/offers/{offer_id}/accept", B).status_code)

    threads = [threading.Thread(target=accept, args=(o,)) for o in offers]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert sorted(results) == [200, 409]
    assert sql(Session, "SELECT count(*) FROM transport_offers WHERE job_id = :j AND status = 'accepted'", j=job)[0][0] == 1
    assert sql(Session, "SELECT count(*) FROM delivery_progress WHERE job_id = :j", j=job)[0][0] == 1
    # an accepted job cannot take new offers or be accepted again
    assert offer(client, job, DS, "100").status_code in (409,)
    again = call(client, "POST", f"/api/transport/offers/{offers[0]}/accept", B)
    assert again.status_code == 409


def test_negotiation_answers(transport):
    client, Session = transport
    job = request(client, Session).json()["job_id"]
    made = offer(client, job, D)
    first = latest_offer_id(made.json(), "Sumon Ali")
    rejected = call(client, "POST", f"/api/transport/offers/{first}/reject", B)
    assert rejected.status_code == 200 and "Transport offer declined" in titles(Session, DRIVER)
    assert call(client, "POST", f"/api/transport/offers/{first}/reject", B).status_code == 409
    # after a rejection the driver may try again
    retry = offer(client, job, D, "2900")
    assert retry.status_code == 201
    second = latest_offer_id(retry.json(), "Sumon Ali")
    assert call(client, "POST", f"/api/transport/offers/{second}/withdraw", B).status_code == 403  # not theirs
    withdrawn = call(client, "POST", f"/api/transport/offers/{second}/withdraw", D)
    assert withdrawn.status_code == 200
    assert [o["status"] for o in withdrawn.json()["negotiations"][0]["offers"]] == ["rejected", "withdrawn"]
    assert "Transport offer withdrawn" in titles(Session, BUYER)
    assert call(client, "POST", f"/api/transport/offers/{MISSING}/accept", B).status_code == 404


# ---------------------------------------------------------------------------
# cancellation
# ---------------------------------------------------------------------------
def test_cancelling_requests_and_assignments(transport):
    client, Session = transport
    job = request(client, Session).json()["job_id"]
    assert offer(client, job, D).status_code == 201
    assert call(client, "POST", f"/api/transport/jobs/{job}/cancel", F).status_code == 403  # not the requester
    assert call(client, "POST", f"/api/transport/jobs/{job}/cancel", D2).status_code == 404
    assert call(client, "POST", f"/api/transport/jobs/{job}/cancel", B, json={"reason": "x"}).status_code == 422
    cancelled = call(client, "POST", f"/api/transport/jobs/{job}/cancel", B, json={"reason": "Found my own truck"})
    assert cancelled.status_code == 200
    body = cancelled.json()
    assert body["status"] == "cancelled" and body["cancellation"]["cancelled_by"] == "buyer"
    assert body["cancellation"]["reason"] == "Found my own truck"
    assert body["negotiations"][0]["latest"]["status"] == "cancelled"
    assert "Transport cancelled" in titles(Session, DRIVER)
    assert call(client, "POST", f"/api/transport/jobs/{job}/cancel", B).status_code == 200  # idempotent

    # a new request is allowed; the cancelled one stays in the history
    renewed = assigned_job(client, Session)
    assert order_status(Session) == "awaiting_driver"
    history = call(client, "GET", f"/api/orders/{ORDER}/transport", B).json()
    assert [j["status"] for j in history] == ["assigned", "cancelled"]

    # the assigned driver backs out before starting: order goes back to confirmed, history kept
    released = call(client, "POST", f"/api/transport/jobs/{renewed}/cancel", D, json={"reason": "Vehicle broke down"})
    assert released.status_code == 200 and released.json()["cancellation"]["cancelled_by"] == "driver"
    assert order_status(Session) == "confirmed"
    assert "Transport cancelled" in titles(Session, BUYER)
    driver_history = call(client, "GET", "/api/driver/jobs?status=cancelled", D).json()
    assert [j["job_id"] for j in driver_history["items"]] == [renewed]
    assert call(client, "GET", "/api/driver/dashboard", D).json()["counts"]["cancelled"] == 1

    # after the start the buyer can no longer cancel; the driver can release the delivery until
    # the harvest is picked up, with a reason (migration 014 work); after pickup nobody can
    started = assigned_job(client, Session)
    assert call(client, "POST", f"/api/transport/jobs/{started}/start", D).status_code == 200
    late = call(client, "POST", f"/api/transport/jobs/{started}/cancel", B)
    assert (late.status_code, late.json()["detail"]) == (409, "This transport request can no longer be cancelled.")
    no_reason = call(client, "POST", f"/api/transport/jobs/{started}/cancel", D)
    assert no_reason.status_code == 422 and "why" in no_reason.json()["detail"]
    for pct in (10, 25):
        assert call(client, "POST", f"/api/transport/jobs/{started}/progress", D, json={"progress_pct": pct}).status_code == 201
    loaded = call(client, "POST", f"/api/transport/jobs/{started}/cancel", D, json={"reason": "Engine trouble"})
    assert loaded.status_code == 409 and "already on your vehicle" in loaded.json()["detail"]
    assert detail(client, started, D)["permissions"]["can_cancel"] is False


def test_cancelling_the_order_cancels_its_transport(transport):
    client, Session = transport
    job = assigned_job(client, Session)
    order = call(client, "GET", f"/api/orders/{ORDER}", F).json()
    assert (order["status"], order["permissions"]["can_cancel"]) == ("awaiting_driver", True)
    cancelled = call(client, "POST", f"/api/orders/{ORDER}/cancel", F, json={"reason": "Crop damaged by rain"})
    assert cancelled.status_code == 200 and cancelled.json()["status"] == "cancelled"
    view = detail(client, job)
    assert view["status"] == "cancelled" and view["cancellation"]["reason"] == "The order was cancelled."
    assert "Transport cancelled" in titles(Session, DRIVER)
    assert call(client, "POST", f"/api/transport/jobs/{job}/start", D).status_code == 409
    # the open request on a different order is untouched
    assert request(client, Session, order=ORDER_2).status_code == 201


# ---------------------------------------------------------------------------
# progress guards, driver profile and notifications
# ---------------------------------------------------------------------------
def test_progress_guards(transport):
    client, Session = transport
    job = assigned_job(client, Session)
    assert call(client, "POST", f"/api/transport/jobs/{job}/start", D).status_code == 200
    assert call(client, "POST", f"/api/transport/jobs/{job}/start", D).status_code == 200  # idempotent
    path = f"/api/transport/jobs/{job}/progress"
    assert call(client, "POST", path, D2, json={"progress_pct": 25}).status_code == 404
    assert call(client, "POST", path, F, json={"progress_pct": 25}).status_code == 403
    assert call(client, "POST", path, D, json={"progress_pct": 30}).status_code == 422
    assert call(client, "POST", path, D, json={"progress_pct": 0}).status_code == 422
    assert call(client, "POST", path, D, json={"progress_pct": 25, "lat": 24.8}).status_code == 422
    outside = call(client, "POST", path, D, json={"progress_pct": 25, "lat": 51.5, "lng": -0.12})
    assert (outside.status_code, "outside Bangladesh" in outside.text) == (422, True)
    assert call(client, "POST", path, D, json={"progress_pct": 25, "note": "x" * 501}).status_code == 422
    assert call(client, "POST", path, D, json={"progress_pct": 25}).status_code == 409   # arrive at the pickup first
    assert call(client, "POST", path, D, json={"progress_pct": 10}).status_code == 201
    assert call(client, "POST", path, D, json={"progress_pct": 10}).status_code == 409   # never twice
    assert call(client, "POST", path, D, json={"progress_pct": 25}).status_code == 201


def test_without_migration_008_the_pickup_arrival_step_is_skipped(pg_engine, pg_client_factory):
    """A database where 008 has not run yet keeps the 004 milestones: nothing fails."""
    # Every request reads 012's users.account_status, so 010-012 are applied (none needs 008).
    build_database(pg_engine, seed, apply_pickup_arrival_migration=False, apply_buy_requests_migration=True,
                   apply_agents_migration=True, apply_admin_terms_migration=True)
    with pg_engine.begin() as conn:
        conn.execute(text(f"UPDATE users SET firebase_uid = 'uid-buyer' WHERE user_id = '{BUYER}'"))
        conn.execute(text(f"UPDATE users SET firebase_uid = 'uid-driver' WHERE user_id = '{DRIVER}'"))
        conn.execute(text(f"UPDATE driver_profiles SET verification_status = 'verified', verified_at = now()"
                          f" WHERE user_id = '{DRIVER}'"))
    client, Session = pg_client_factory(pg_engine)
    job = assigned_job(client, Session)
    started = call(client, "POST", f"/api/transport/jobs/{job}/start", D)
    assert started.json()["permissions"]["next_progress_pct"] == 25
    path = f"/api/transport/jobs/{job}/progress"
    assert call(client, "POST", path, D, json={"progress_pct": 10}).status_code == 409
    for pct in (25, 50, 75, 100):
        body = {"progress_pct": pct, **(handover(client, job) if pct == 100 else {})}
        assert call(client, "POST", path, D, json=body).status_code == 201


def test_driver_profile_and_location(transport):
    client, Session = transport
    profile = call(client, "GET", "/api/driver/profile", D).json()
    assert profile["verification_status"] == "verified" and profile["blockers"] == []
    assert profile["home_area"]["district"]["name_en"] == "Bogura"
    assert call(client, "GET", "/api/driver/profile", B).status_code == 403
    moved = call(client, "PUT", "/api/driver/location", D, json={"lat": 24.85, "lng": 89.37})
    assert moved.status_code == 200 and moved.json()["last_location"]["lat"] == 24.85
    assert call(client, "PUT", "/api/driver/location", D, json={"lat": 40.7, "lng": -74.0}).status_code == 422
    # the self-service profile edit cannot touch verification
    edited = call(client, "PUT", "/api/auth/me/profile", D2, json={
        "license_no": "DL-0002", "vehicle_type": "truck", "vehicle_reg_no": "BOGURA-TA-14-3072",
        "capacity_kg": "4500", "is_available": False, "verification_status": "verified"})
    assert edited.status_code == 422
    edited = call(client, "PUT", "/api/auth/me/profile", D2, json={
        "license_no": "DL-0002", "vehicle_type": "truck", "vehicle_reg_no": "BOGURA-TA-14-3072",
        "capacity_kg": "4500", "is_available": False})
    assert edited.status_code == 200
    after = call(client, "GET", "/api/driver/profile", D2).json()
    assert (after["capacity_kg"], after["is_available"], after["verification_status"]) == ("4500.00", False, "pending")
    assert after["blockers"] == ["availability"]


def test_notifications_belong_to_their_owner(transport):
    client, Session = transport
    request(client, Session)
    mine = call(client, "GET", "/api/notifications", F).json()
    assert mine["unread"] == 1 and mine["items"][0]["title"] == "Transport requested"
    assert mine["items"][0]["ref_type"] == "transport_job"
    note = mine["items"][0]["notification_id"]
    assert call(client, "POST", f"/api/notifications/{note}/read", B).status_code == 404  # someone else's
    read = call(client, "POST", f"/api/notifications/{note}/read", F)
    assert read.status_code == 200 and read.json()["read_at"] is not None
    assert call(client, "GET", "/api/notifications?unread_only=true", F).json()["total"] == 0
    assert call(client, "GET", "/api/notifications", D).json()["unread"] == 1
    assert call(client, "POST", "/api/notifications/read-all", D).json() == {"updated": 1}
    assert call(client, "GET", "/api/notifications", None).status_code == 401
