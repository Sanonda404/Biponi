"""Milestone 3 trade API against a REAL throwaway PostgreSQL (opt-in).

Skipped unless BIPONI_PG_TEST_URL is set (see tests/pg_support.py). Each test rebuilds the
schema from migrations 000 + 001 + 002 with the seed below. Firebase is mocked
(fake_verifier); roles, ownership and every rule are enforced by the real API code.
"""

from __future__ import annotations

import threading
from datetime import date, timedelta
from decimal import Decimal

import pytest
from sqlalchemy import text

from tests.conftest import (
    BUYER_2_PHONE,
    BUYER_3_PHONE,
    BUYER_PHONE,
    DRIVER_PHONE,
    FARMER_2_PHONE,
    FARMER_PHONE,
    bearer,
)
from tests.pg_support import add_listing_reviewer, approve_listing, build_database, requires_postgres

pytestmark = requires_postgres

FARMER = "10000000-0000-4000-8000-000000000001"
FARMER_2 = "10000000-0000-4000-8000-000000000002"
BUYER = "10000000-0000-4000-8000-000000000003"
BUYER_2 = "10000000-0000-4000-8000-000000000004"
BUYER_3 = "10000000-0000-4000-8000-000000000005"  # no delivery address
DRIVER = "10000000-0000-4000-8000-000000000006"

POTATO = "20000000-0000-4000-8000-000000000001"  # FARMER, 1000 kg at 25
ONION = "20000000-0000-4000-8000-000000000002"  # FARMER_2, 500 kg at 40
EXPIRED = "20000000-0000-4000-8000-000000000003"  # FARMER, past its end date
CANCELLED = "20000000-0000-4000-8000-000000000004"  # FARMER, cancelled
MISSING = "20000000-0000-4000-8000-0000000000ff"

SEED = f"""
INSERT INTO divisions (division_id, name_en, name_bn) VALUES (1, 'Rajshahi Division', 'রাজশাহী বিভাগ');
INSERT INTO districts (district_id, division_id, name_en, name_bn) VALUES (10, 1, 'Bogura', 'বগুড়া');
INSERT INTO upazilas (upazila_id, district_id, name_en, name_bn) VALUES (100, 10, 'Sherpur', 'শেরপুর');
INSERT INTO unions (union_id, upazila_id, name_en, name_bn) VALUES (1001, 100, 'Khamarkandi', 'খামারকান্দি'),
    (1002, 100, 'Garidaha', 'গাড়িদহ');
INSERT INTO crops (crop_id, name_en, name_bn, category, default_unit) OVERRIDING SYSTEM VALUE VALUES
    (1, 'Potato', 'আলু', 'vegetable', 'kg'), (2, 'Onion', 'পেঁয়াজ', 'vegetable', 'kg');
INSERT INTO users (user_id, phone, full_name, role, union_id, is_verified, avg_rating) VALUES
    ('{FARMER}', '{FARMER_PHONE}', 'Rahima Khatun', 'farmer', 1001, true, 4.50),
    ('{FARMER_2}', '{FARMER_2_PHONE}', 'Karim Mia', 'farmer', 1002, false, NULL),
    ('{BUYER}', '{BUYER_PHONE}', 'Dhaka Fresh Mart', 'buyer', NULL, false, NULL),
    ('{BUYER_2}', '{BUYER_2_PHONE}', 'Chittagong Traders', 'buyer', NULL, true, 3.75),
    ('{BUYER_3}', '{BUYER_3_PHONE}', 'No Address Ltd', 'buyer', NULL, false, NULL),
    ('{DRIVER}', '{DRIVER_PHONE}', 'Driver', 'driver', NULL, false, NULL);
INSERT INTO farmer_profiles (user_id) VALUES ('{FARMER}'), ('{FARMER_2}');
INSERT INTO buyer_profiles (user_id, business_name, buyer_type, delivery_address) VALUES
    ('{BUYER}', 'Dhaka Fresh Mart', 'retailer', 'House 4, Road 2, Dhanmondi, Dhaka'),
    ('{BUYER_2}', 'Chittagong Traders', 'wholesaler', 'Agrabad, Chattogram'),
    ('{BUYER_3}', 'No Address Ltd', 'retailer', NULL);
INSERT INTO driver_profiles (user_id) VALUES ('{DRIVER}');
INSERT INTO listings (listing_id, farmer_id, crop_id, union_id, quantity_kg, available_qty_kg, asking_price_per_kg,
                      grade, expires_at, status, created_at) VALUES
    ('{POTATO}', '{FARMER}', 1, 1001, 1000, 1000, 25, 'A', NULL, 'active', now() - interval '2 days'),
    ('{ONION}', '{FARMER_2}', 2, 1002, 500, 500, 40, 'B', NULL, 'active', now() - interval '1 day'),
    ('{EXPIRED}', '{FARMER}', 1, 1001, 100, 100, 20, NULL, now() - interval '1 day', 'active', now() - interval '5 days'),
    ('{CANCELLED}', '{FARMER}', 2, 1001, 100, 100, 20, NULL, NULL, 'cancelled', now() - interval '5 days');
INSERT INTO listing_media (listing_id, storage_url, media_type) VALUES
    ('{POTATO}', 'https://cdn.example.com/potato.jpg', 'photo');
"""

F, F2, B, B2, B3, D = "farmer-token", "farmer2-token", "buyer-token", "buyer2-token", "buyer3-token", "driver-token"


@pytest.fixture
def trade(pg_engine, pg_client_factory):
    build_database(pg_engine, SEED)
    # Link the Firebase UIDs up front (migration 001 adds the column after the seed), so
    # concurrent first requests never race to link the same account.
    with pg_engine.begin() as conn:
        conn.execute(text(
            "UPDATE users SET firebase_uid = CASE user_id"
            f" WHEN '{FARMER}' THEN 'uid-farmer' WHEN '{FARMER_2}' THEN 'uid-farmer-2'"
            f" WHEN '{BUYER}' THEN 'uid-buyer' WHEN '{BUYER_2}' THEN 'uid-buyer-2'"
            f" WHEN '{BUYER_3}' THEN 'uid-buyer-3' WHEN '{DRIVER}' THEN 'uid-driver' END"
        ))
    add_listing_reviewer(pg_engine)
    client, Session = pg_client_factory(pg_engine)
    return client, Session


def call(client, method, path, token=None, **kwargs):
    headers = bearer(token) if token else {}
    return client.request(method, path, headers=headers, **kwargs)


def start(client, token=B, listing=POTATO, **body):
    payload = {"price_per_kg": "24.00", "quantity_kg": "100"}
    payload.update(body)
    return call(client, "POST", f"/api/listings/{listing}/negotiations", token, json=payload)


def counter(client, token, thread, parent, **body):
    payload = {"parent_offer_id": parent, "price_per_kg": "26.00", "quantity_kg": "100"}
    payload.update(body)
    return call(client, "POST", f"/api/negotiations/{thread}/offers", token, json=payload)


def sql(Session, statement, **params):
    with Session() as db:
        result = db.execute(text(statement), params)
        rows = result.all() if result.returns_rows else None
        db.commit()
        return rows


def listing_state(Session, listing=POTATO):
    return sql(Session, "SELECT available_qty_kg, quantity_kg, status FROM listings WHERE listing_id = :l", l=listing)[0]


def assert_stock_invariant(Session, listing=POTATO):
    """available + quantity in non-cancelled orders == quantity (no farmer edits in between)."""
    available, quantity, _ = listing_state(Session, listing)
    committed = sql(Session, "SELECT coalesce(sum(quantity_kg), 0) FROM orders WHERE listing_id = :l"
                             " AND status <> 'cancelled'", l=listing)[0][0]
    assert available + committed == quantity


def assert_private(response):
    body = response.text
    for secret in (FARMER_PHONE, BUYER_PHONE, FARMER_2_PHONE, BUYER_2_PHONE, "firebase", "uid-", '"phone"',
                   '"user_id"', '"farmer_id"', '"buyer_id"', FARMER, BUYER, FARMER_2, BUYER_2):
        assert secret not in body, secret


# ---------------------------------------------------------------------------
# authentication and roles
# ---------------------------------------------------------------------------
TRADER_GETS = ["/api/trade/summary", "/api/negotiations", "/api/orders", "/api/samples"]


@pytest.mark.parametrize("path", TRADER_GETS + ["/api/farmer/listings", f"/api/listings/{POTATO}/my-activity"])
def test_requires_a_token(trade, path):
    client, _ = trade
    assert call(client, "GET", path).status_code == 401


@pytest.mark.parametrize("path", TRADER_GETS)
def test_drivers_are_refused(trade, path):
    client, _ = trade
    response = call(client, "GET", path, D)
    assert response.status_code == 403
    assert response.json()["detail"] == "You do not have permission to perform this action."


def test_unregistered_users_are_refused(trade):
    client, _ = trade
    response = call(client, "GET", "/api/trade/summary", "new-token")
    assert response.status_code == 403
    assert response.json()["detail"] == "Registration required."


def test_role_specific_endpoints(trade):
    client, _ = trade
    assert start(client, token=F).status_code == 403  # farmers cannot open negotiations
    assert call(client, "POST", f"/api/listings/{POTATO}/samples", F, json={"quantity_kg": "1"}).status_code == 403
    assert call(client, "GET", f"/api/listings/{POTATO}/my-activity", F).status_code == 403
    sample = call(client, "POST", f"/api/listings/{POTATO}/samples", B, json={"quantity_kg": "1"}).json()
    assert call(client, "POST", f"/api/samples/{sample['sample_id']}/approve", B).status_code == 403
    assert call(client, "GET", "/api/farmer/listings", B).status_code == 403
    assert call(client, "POST", "/api/farmer/listings", B, json={}).status_code == 403


# ---------------------------------------------------------------------------
# starting a negotiation
# ---------------------------------------------------------------------------
def test_start_negotiation_returns_thread_detail(trade):
    client, Session = trade
    delivery = (date.today() + timedelta(days=5)).isoformat()
    response = start(client, delivery_date=delivery, delivery_terms="  Pickup from Sherpur hub ",
                     message="  Can you do 24? ")
    assert response.status_code == 201, response.text
    thread = response.json()
    assert thread["status"] == "open"
    assert thread["my_role"] == "buyer"
    # review_count and community_badges: Milestone 7 reputation (counted reviews, earned badges).
    assert thread["counterparty"] == {"full_name": "Rahima Khatun", "is_verified": True, "avg_rating": "4.50",
                                      "review_count": 0, "community_badges": [], "seller_type": "individual", "farm_name": None, "farm_type": None}
    assert thread["listing"]["listing_id"] == POTATO
    assert thread["listing"]["photo_url"] == "https://cdn.example.com/potato.jpg"
    assert thread["listing"]["is_available"] is True
    offer = thread["latest_offer"]
    assert offer["proposed_by"] == "buyer"
    assert (offer["price_per_kg"], offer["quantity_kg"], offer["total_amount"]) == ("24.00", "100.00", "2400.00")
    assert offer["delivery_terms"] == "Pickup from Sherpur hub"
    assert offer["delivery_date"] == delivery
    assert offer["status"] == "pending"
    assert thread["pending_offer_id"] == offer["offer_id"]
    assert thread["permissions"] == {"can_make_offer": False, "can_accept": False, "can_reject": False,
                                     "can_withdraw": True, "can_close": True, "can_message": True}
    assert len(thread["offers"]) == 1
    assert thread["order_id"] is None
    assert_private(response)

    # the farmer sees the same thread from the other side
    farmer_view = call(client, "GET", f"/api/negotiations/{thread['thread_id']}", F).json()
    assert farmer_view["my_role"] == "farmer"
    assert farmer_view["counterparty"]["full_name"] == "Dhaka Fresh Mart"
    assert farmer_view["permissions"]["can_accept"] and farmer_view["permissions"]["can_make_offer"]
    assert not farmer_view["permissions"]["can_withdraw"]
    assert farmer_view["unread_count"] == 2  # the offer event and the buyer's message

    messages = call(client, "GET", f"/api/negotiations/{thread['thread_id']}/messages", F).json()["items"]
    assert [m["sender"] for m in messages] == ["system", "counterparty"]
    assert messages[0]["event"] == {"kind": "offer_created", "by": "buyer", "reason": None, "order_id": None}
    assert messages[0]["body"] is None
    assert messages[1]["body"] == "Can you do 24?"
    # stock is untouched until acceptance
    assert listing_state(Session)[0] == Decimal("1000.00")


@pytest.mark.parametrize(
    "body, field",
    [
        ({"price_per_kg": "24.00", "quantity_kg": "100", "buyer_id": FARMER}, "buyer_id"),
        ({"price_per_kg": "24.001", "quantity_kg": "100"}, "price_per_kg"),
        ({"price_per_kg": "0", "quantity_kg": "100"}, "price_per_kg"),
        ({"price_per_kg": "1000000.01", "quantity_kg": "100"}, "price_per_kg"),
        ({"price_per_kg": "24", "quantity_kg": "0.5"}, "quantity_kg"),
        ({"price_per_kg": "24", "quantity_kg": "100", "delivery_terms": "x" * 501}, "delivery_terms"),
        ({"price_per_kg": "24", "quantity_kg": "100", "message": "y" * 1001}, "message"),
        ({"price_per_kg": "24", "quantity_kg": "100", "status": "accepted"}, "status"),
    ],
)
def test_start_negotiation_validation(trade, body, field):
    client, _ = trade
    response = call(client, "POST", f"/api/listings/{POTATO}/negotiations", B, json=body)
    assert response.status_code == 422
    assert field in response.text


def test_start_negotiation_rules(trade):
    client, _ = trade
    assert start(client, listing=MISSING).json()["detail"] == "This listing was not found or is no longer available."
    assert start(client, listing=MISSING).status_code == 404
    for listing in (EXPIRED, CANCELLED):
        response = start(client, listing=listing)
        assert (response.status_code, response.json()["detail"]) == (409, "This listing is no longer available.")
    response = start(client, quantity_kg="1000.01")
    assert (response.status_code, response.json()["detail"]) == (409, "Only 1000 kg is still available.")
    response = start(client, token=B3)
    assert (response.status_code, response.json()["detail"]) == (422, "Add a delivery address in Account settings first.")
    late = (date.today() + timedelta(days=95)).isoformat()
    assert start(client, delivery_date=late).status_code == 422
    past = (date.today() - timedelta(days=2)).isoformat()
    assert start(client, delivery_date=past).status_code == 422

    assert start(client).status_code == 201
    response = start(client)
    assert (response.status_code, response.json()["detail"]) == (409, "You already have an open negotiation for this listing.")
    assert start(client, token=B2).status_code == 201  # another buyer may negotiate the same listing


# ---------------------------------------------------------------------------
# offers, counteroffers, acceptance
# ---------------------------------------------------------------------------
def test_counteroffer_and_buyer_accepts_it(trade):
    client, Session = trade
    thread = start(client).json()
    tid, first = thread["thread_id"], thread["latest_offer"]["offer_id"]

    response = counter(client, F, tid, first, price_per_kg="26.50", quantity_kg="200")
    assert response.status_code == 201, response.text
    countered = response.json()
    assert [o["status"] for o in countered["offers"]] == ["countered", "pending"]
    assert countered["latest_offer"]["proposed_by"] == "farmer"
    assert countered["latest_offer"]["parent_offer_id"] == first
    second = countered["latest_offer"]["offer_id"]

    # a stale parent, and countering your own pending offer, are refused
    assert counter(client, B, tid, first).json()["detail"] == "A newer offer exists. Refresh to see it."
    response = counter(client, F, tid, second)
    assert (response.status_code, response.json()["detail"]) == (403, "You cannot answer your own offer.")

    buyer_view = call(client, "GET", f"/api/negotiations/{tid}", B).json()
    assert buyer_view["permissions"]["can_accept"] and not buyer_view["permissions"]["can_withdraw"]

    response = call(client, "POST", f"/api/offers/{second}/accept", B)
    assert response.status_code == 200, response.text
    result = response.json()
    order, after = result["order"], result["thread"]
    # the accepted counteroffer decides the final terms
    assert (order["quantity_kg"], order["price_per_kg"], order["total_amount"]) == ("200.00", "26.50", "5300.00")
    assert order["status"] == "confirmed"
    assert order["my_role"] == "buyer"
    assert order["accepted_offer_id"] == second
    assert order["thread_id"] == tid
    assert order["delivery_address"] == "House 4, Road 2, Dhanmondi, Dhaka"
    assert order["permissions"] == {"can_cancel": True}
    assert order["cancellation"] is None
    assert after["status"] == "agreed"
    assert after["order_id"] == order["order_id"]
    assert after["permissions"]["can_message"] and not after["permissions"]["can_make_offer"]
    assert_private(response)

    assert listing_state(Session) == (Decimal("800.00"), Decimal("1000.00"), "active")
    assert_stock_invariant(Session)

    # the farmer sees the same order as a sale
    farmer_order = call(client, "GET", f"/api/orders/{order['order_id']}", F).json()
    assert farmer_order["my_role"] == "farmer"
    assert farmer_order["counterparty"]["full_name"] == "Dhaka Fresh Mart"
    assert farmer_order["total_amount"] == "5300.00"
    # nobody else does
    assert call(client, "GET", f"/api/orders/{order['order_id']}", B2).status_code == 404
    assert call(client, "GET", f"/api/orders/{order['order_id']}", F2).status_code == 404

    # answering again is refused
    response = call(client, "POST", f"/api/offers/{second}/accept", B)
    assert (response.status_code, response.json()["detail"]) == (409, "This negotiation is no longer open.")


def test_farmer_accepts_buyers_offer_and_cannot_accept_own(trade):
    client, Session = trade
    thread = start(client, quantity_kg="1000", price_per_kg="23").json()
    offer = thread["latest_offer"]["offer_id"]
    response = call(client, "POST", f"/api/offers/{offer}/accept", B)
    assert (response.status_code, response.json()["detail"]) == (403, "You cannot answer your own offer.")
    response = call(client, "POST", f"/api/offers/{offer}/accept", F)
    assert response.status_code == 200
    assert response.json()["order"]["total_amount"] == "23000.00"
    # all stock taken: the listing is sold and leaves the marketplace
    assert listing_state(Session) == (Decimal("0.00"), Decimal("1000.00"), "sold")
    assert call(client, "GET", f"/api/listings/{POTATO}", B).status_code == 404
    assert start(client, token=B2).status_code == 409


def test_offers_on_other_peoples_threads_are_invisible(trade):
    client, _ = trade
    thread = start(client).json()
    offer = thread["latest_offer"]["offer_id"]
    for token in (B2, F2):
        assert call(client, "GET", f"/api/negotiations/{thread['thread_id']}", token).status_code == 404
        assert call(client, "POST", f"/api/offers/{offer}/accept", token).json()["detail"] == "This offer was not found."
        assert call(client, "POST", f"/api/offers/{offer}/reject", token).status_code == 404
        assert call(client, "GET", f"/api/negotiations/{thread['thread_id']}/messages", token).status_code == 404
    assert call(client, "GET", "/api/negotiations", B2).json()["total"] == 0


def test_acceptance_fails_when_stock_is_short(trade):
    client, Session = trade
    first = start(client, quantity_kg="700").json()
    second = start(client, token=B2, quantity_kg="400").json()
    assert call(client, "POST", f"/api/offers/{first['latest_offer']['offer_id']}/accept", F).status_code == 200
    response = call(client, "POST", f"/api/offers/{second['latest_offer']['offer_id']}/accept", F)
    assert (response.status_code, response.json()["detail"]) == (409, "Only 300 kg is still available.")
    assert listing_state(Session)[0] == Decimal("300.00")
    # the failed acceptance changed nothing
    assert call(client, "GET", f"/api/negotiations/{second['thread_id']}", F).json()["latest_offer"]["status"] == "pending"
    assert_stock_invariant(Session)


def test_expired_offers_cannot_be_accepted(trade):
    client, Session = trade
    thread = start(client).json()
    offer = thread["latest_offer"]["offer_id"]
    sql(Session, "UPDATE offers SET expires_at = now() - interval '1 minute' WHERE offer_id = :o", o=offer)

    # reads already show it as expired, before anything is written
    view = call(client, "GET", f"/api/negotiations/{thread['thread_id']}", F).json()
    assert view["latest_offer"]["status"] == "expired"
    assert view["pending_offer_id"] is None
    assert not view["permissions"]["can_accept"] and view["permissions"]["can_make_offer"]
    assert call(client, "GET", "/api/trade/summary", F).json()["offers_awaiting_me"] == 0

    response = call(client, "POST", f"/api/offers/{offer}/accept", F)
    assert (response.status_code, response.json()["detail"]) == (409, "This offer has expired.")
    # the expiry was recorded, with an event, and no stock moved
    assert sql(Session, "SELECT status FROM offers WHERE offer_id = :o", o=offer)[0][0] == "expired"
    events = call(client, "GET", f"/api/negotiations/{thread['thread_id']}/messages", F).json()["items"]
    assert events[-1]["event"]["kind"] == "offer_expired"
    assert listing_state(Session)[0] == Decimal("1000.00")
    assert sql(Session, "SELECT count(*) FROM orders")[0][0] == 0
    assert call(client, "POST", f"/api/offers/{offer}/reject", F).json()["detail"] == "This offer has expired."

    # either side can start again in the same thread
    response = counter(client, F, thread["thread_id"], offer)
    assert response.status_code == 201
    assert response.json()["latest_offer"]["parent_offer_id"] == offer


def test_reject_withdraw_and_close(trade):
    client, Session = trade
    thread = start(client).json()
    tid, offer = thread["thread_id"], thread["latest_offer"]["offer_id"]

    response = call(client, "POST", f"/api/offers/{offer}/withdraw", F)
    assert (response.status_code, response.json()["detail"]) == (403, "Only the person who made this offer can withdraw it.")
    response = call(client, "POST", f"/api/offers/{offer}/reject", B)
    assert (response.status_code, response.json()["detail"]) == (403, "You cannot answer your own offer.")
    assert call(client, "POST", f"/api/offers/{offer}/reject", F, json={"reason": "r" * 501}).status_code == 422

    response = call(client, "POST", f"/api/offers/{offer}/reject", F, json={"reason": " Too low for grade A "})
    assert response.status_code == 200
    rejected = response.json()
    assert rejected["status"] == "open" and rejected["latest_offer"]["status"] == "rejected"
    assert rejected["permissions"]["can_make_offer"]
    response = call(client, "POST", f"/api/offers/{offer}/reject", F)
    assert (response.status_code, response.json()["detail"]) == (409, "This offer has already been answered.")

    second = counter(client, B, tid, offer, price_per_kg="24.50").json()["latest_offer"]["offer_id"]
    withdrawn = call(client, "POST", f"/api/offers/{second}/withdraw", B).json()
    assert withdrawn["latest_offer"]["status"] == "withdrawn" and withdrawn["status"] == "open"

    third = counter(client, F, tid, second, price_per_kg="25").json()["latest_offer"]["offer_id"]
    closed = call(client, "POST", f"/api/negotiations/{tid}/close", B, json={"reason": "Bought elsewhere"}).json()
    assert closed["status"] == "closed"
    assert closed["latest_offer"]["status"] == "rejected"  # the farmer's pending offer, closed by the buyer
    assert closed["permissions"] == {k: False for k in closed["permissions"]}

    kinds = [(m["event"] or {}).get("kind") for m in
             call(client, "GET", f"/api/negotiations/{tid}/messages", B).json()["items"]]
    assert kinds == ["offer_created", "offer_rejected", "offer_created", "offer_withdrawn", "offer_created",
                     "thread_closed"]
    messages = call(client, "GET", f"/api/negotiations/{tid}/messages", B).json()["items"]
    assert messages[1]["event"]["reason"] == "Too low for grade A"
    assert messages[-1]["event"] == {"kind": "thread_closed", "by": "buyer", "reason": "Bought elsewhere", "order_id": None}

    for response in (
        call(client, "POST", f"/api/negotiations/{tid}/close", F),
        counter(client, F, tid, third),
        call(client, "POST", f"/api/offers/{third}/accept", B),
        call(client, "POST", f"/api/negotiations/{tid}/messages", B, json={"body": "hi"}),
    ):
        assert (response.status_code, response.json()["detail"]) == (409, "This negotiation is no longer open.")
    # a closed thread frees the buyer to start a new one
    assert start(client).status_code == 201
    assert listing_state(Session)[0] == Decimal("1000.00")


def test_close_withdraws_the_closers_own_offer(trade):
    client, _ = trade
    thread = start(client).json()
    closed = call(client, "POST", f"/api/negotiations/{thread['thread_id']}/close", B).json()
    assert closed["latest_offer"]["status"] == "withdrawn"


# ---------------------------------------------------------------------------
# chat
# ---------------------------------------------------------------------------
def test_messages_unread_and_paging(trade):
    client, _ = trade
    tid = start(client).json()["thread_id"]
    assert call(client, "POST", f"/api/negotiations/{tid}/messages", B, json={"body": "   "}).status_code == 422
    assert call(client, "POST", f"/api/negotiations/{tid}/messages", B, json={"body": "x" * 1001}).status_code == 422
    for i in range(5):
        response = call(client, "POST", f"/api/negotiations/{tid}/messages", B, json={"body": f"message {i}"})
        assert response.status_code == 201
        assert response.json()["sender"] == "me"
    assert call(client, "GET", "/api/trade/summary", F).json()["unread_messages"] == 6

    first = call(client, "GET", f"/api/negotiations/{tid}/messages?limit=3", F).json()
    assert [m["body"] for m in first["items"]] == ["message 2", "message 3", "message 4"]
    assert first["has_more"] is True
    older = call(client, "GET", f"/api/negotiations/{tid}/messages?limit=3&before={first['items'][0]['message_id']}", F).json()
    assert [m["body"] for m in older["items"]] == [None, "message 0", "message 1"]
    assert older["has_more"] is False
    assert {m["sender"] for m in first["items"]} == {"counterparty"}

    assert call(client, "POST", f"/api/negotiations/{tid}/read", F).status_code == 204
    assert call(client, "GET", f"/api/negotiations/{tid}", F).json()["unread_count"] == 0
    assert call(client, "GET", "/api/trade/summary", F).json()["unread_messages"] == 0
    # the buyer's own messages never count as unread for the buyer
    assert call(client, "GET", f"/api/negotiations/{tid}", B).json()["unread_count"] == 0
    assert call(client, "POST", f"/api/negotiations/{tid}/read", B2).status_code == 404


# ---------------------------------------------------------------------------
# orders and cancellation
# ---------------------------------------------------------------------------
def _order(client, token=B, quantity="400", accept_with=F):
    thread = start(client, token=token, quantity_kg=quantity).json()
    response = call(client, "POST", f"/api/offers/{thread['latest_offer']['offer_id']}/accept", accept_with)
    assert response.status_code == 200, response.text
    return response.json()["order"]


def test_order_lists_per_role(trade):
    client, _ = trade
    mine = _order(client, quantity="100")
    other = _order(client, token=B2, quantity="50")
    assert [o["order_id"] for o in call(client, "GET", "/api/orders", B).json()["items"]] == [mine["order_id"]]
    farmer_orders = call(client, "GET", "/api/orders", F).json()
    assert farmer_orders["total"] == 2
    assert [o["order_id"] for o in farmer_orders["items"]] == [other["order_id"], mine["order_id"]]
    assert call(client, "GET", "/api/orders", F2).json()["total"] == 0
    assert call(client, "GET", "/api/orders?status=cancelled", F).json()["total"] == 0
    assert call(client, "GET", "/api/orders?status=bogus", F).status_code == 422
    assert call(client, "GET", "/api/orders?page_size=49", F).status_code == 422
    assert call(client, "GET", "/api/trade/summary", F).json()["active_orders"] == 2
    activity = call(client, "GET", f"/api/listings/{POTATO}/my-activity", B).json()
    assert activity["open_thread_id"] is None
    assert [o["order_id"] for o in activity["orders"]] == [mine["order_id"]]


def test_cancel_restores_stock_exactly_once(trade):
    client, Session = trade
    order = _order(client, quantity="1000")
    assert listing_state(Session) == (Decimal("0.00"), Decimal("1000.00"), "sold")
    oid = order["order_id"]

    assert call(client, "POST", f"/api/orders/{oid}/cancel", B, json={}).status_code == 422
    assert call(client, "POST", f"/api/orders/{oid}/cancel", B, json={"reason": "  no "}).status_code == 422
    assert call(client, "POST", f"/api/orders/{oid}/cancel", B2, json={"reason": "Not mine"}).status_code == 404

    response = call(client, "POST", f"/api/orders/{oid}/cancel", F, json={"reason": " Crop damaged by rain "})
    assert response.status_code == 200, response.text
    cancelled = response.json()
    assert cancelled["status"] == "cancelled"
    assert cancelled["cancellation"]["cancelled_by"] == "farmer"
    assert cancelled["cancellation"]["reason"] == "Crop damaged by rain"
    assert cancelled["cancellation"]["cancelled_at"]
    assert cancelled["permissions"] == {"can_cancel": False}
    assert listing_state(Session) == (Decimal("1000.00"), Decimal("1000.00"), "active")

    again = call(client, "POST", f"/api/orders/{oid}/cancel", B, json={"reason": "Changed plans"})
    assert again.status_code == 200
    assert again.json()["cancellation"] == cancelled["cancellation"]  # unchanged
    assert listing_state(Session)[0] == Decimal("1000.00")  # not restored twice
    assert_stock_invariant(Session)

    buyer_view = call(client, "GET", f"/api/orders/{oid}", B).json()
    assert buyer_view["cancellation"]["cancelled_by"] == "farmer"
    events = call(client, "GET", f"/api/negotiations/{order['thread_id']}/messages", B).json()["items"]
    assert events[-1]["event"] == {"kind": "order_cancelled", "by": "farmer", "reason": "Crop damaged by rain",
                                   "order_id": oid}
    # the buyer may negotiate again
    assert start(client).status_code == 201


def test_later_stage_orders_cannot_be_cancelled(trade):
    client, Session = trade
    order = _order(client)
    # awaiting_driver stays cancellable since Milestone 5 (see test_transport_postgres.py).
    for status in ("in_transit", "completed", "delivered", "disputed"):
        sql(Session, "UPDATE orders SET status = :s WHERE order_id = :o", s=status, o=order["order_id"])
        view = call(client, "GET", f"/api/orders/{order['order_id']}", B).json()
        assert view["permissions"]["can_cancel"] is False
        response = call(client, "POST", f"/api/orders/{order['order_id']}/cancel", B, json={"reason": "Too late"})
        assert (response.status_code, response.json()["detail"]) == (409, "This order can no longer be cancelled.")
    assert listing_state(Session)[0] == Decimal("600.00")


def test_cancel_after_farmer_reduced_stock_never_exceeds_quantity(trade):
    client, Session = trade
    order = _order(client, quantity="400")
    # the farmer marks the remaining stock as gone, then the order is cancelled
    assert call(client, "PATCH", f"/api/farmer/listings/{POTATO}", F, json={"available_qty_kg": "0"}).status_code == 200
    assert listing_state(Session) == (Decimal("0.00"), Decimal("400.00"), "sold")
    call(client, "POST", f"/api/orders/{order['order_id']}/cancel", B, json={"reason": "Changed plans"})
    assert listing_state(Session) == (Decimal("400.00"), Decimal("400.00"), "active")


# ---------------------------------------------------------------------------
# samples
# ---------------------------------------------------------------------------
def test_sample_workflow(trade):
    client, _ = trade
    path = f"/api/listings/{POTATO}/samples"
    for quantity in ("0.05", "5.01", "1.234"):
        assert call(client, "POST", path, B, json={"quantity_kg": quantity}).status_code == 422
    assert call(client, "POST", path, B, json={"quantity_kg": "1", "buyer_id": BUYER_2}).status_code == 422
    assert call(client, "POST", f"/api/listings/{CANCELLED}/samples", B, json={"quantity_kg": "1"}).status_code == 409
    assert call(client, "POST", f"/api/listings/{MISSING}/samples", B, json={"quantity_kg": "1"}).status_code == 404

    response = call(client, "POST", path, B, json={"quantity_kg": "2", "note": " For a quality check "})
    assert response.status_code == 201, response.text
    sample = response.json()
    assert (sample["status"], sample["my_role"], sample["quantity_kg"], sample["note"]) == (
        "requested", "buyer", "2.00", "For a quality check")
    assert sample["permissions"] == {"can_approve": False, "can_reject": False}
    assert sample["counterparty"]["full_name"] == "Rahima Khatun"
    assert_private(response)
    response = call(client, "POST", path, B, json={"quantity_kg": "1"})
    assert (response.status_code, response.json()["detail"]) == (409, "You already have a sample request for this listing.")

    farmer_view = call(client, "GET", f"/api/samples/{sample['sample_id']}", F).json()
    assert farmer_view["my_role"] == "farmer"
    assert farmer_view["permissions"] == {"can_approve": True, "can_reject": True}
    assert call(client, "GET", "/api/trade/summary", F).json()["samples_awaiting_me"] == 1
    assert call(client, "GET", "/api/trade/summary", B).json()["samples_awaiting_me"] == 0
    assert call(client, "GET", f"/api/samples/{sample['sample_id']}", F2).status_code == 404
    assert call(client, "GET", f"/api/samples/{sample['sample_id']}", B2).status_code == 404
    assert call(client, "POST", f"/api/samples/{sample['sample_id']}/approve", F2).json()["detail"] == \
        "This sample request was not found."

    activity = call(client, "GET", f"/api/listings/{POTATO}/my-activity", B).json()
    assert activity["outstanding_sample"]["sample_id"] == sample["sample_id"]

    approved = call(client, "POST", f"/api/samples/{sample['sample_id']}/approve", F).json()
    assert approved["status"] == "approved"
    response = call(client, "POST", f"/api/samples/{sample['sample_id']}/reject", F)
    assert (response.status_code, response.json()["detail"]) == (409, "This sample request has already been answered.")
    assert call(client, "GET", "/api/samples", F).json()["total"] == 1
    assert call(client, "GET", "/api/samples?status=approved", B).json()["total"] == 1
    assert call(client, "GET", "/api/samples", F2).json()["total"] == 0

    # samples never touch stock; another buyer's request on another listing is rejected
    other = call(client, "POST", f"/api/listings/{ONION}/samples", B2, json={"quantity_kg": "0.5"}).json()
    rejected = call(client, "POST", f"/api/samples/{other['sample_id']}/reject", F2).json()
    assert rejected["status"] == "rejected"
    # a finished request does not block a new one
    assert call(client, "POST", f"/api/listings/{ONION}/samples", B2, json={"quantity_kg": "0.5"}).status_code == 201


# ---------------------------------------------------------------------------
# farmer listings and crops
# ---------------------------------------------------------------------------
def test_crops_for_any_registered_user(trade):
    client, _ = trade
    for token in (F, B, D):
        crops = call(client, "GET", "/api/crops", token).json()
        # this file's two crops, plus migration 016's fish, meat and egg products
        assert [c["name_en"] for c in crops if c["product_group"] == "crops"] == ["Onion", "Potato"]
    assert call(client, "GET", "/api/crops").status_code == 401


def test_farmer_creates_edits_and_lists_listings(trade):
    client, Session = trade
    body = {"crop_id": 2, "quantity_kg": "300", "asking_price_per_kg": "42.50"}
    # grade is no longer part of a listing (commit eb5b387): sending it is refused like any unknown field.
    assert call(client, "POST", "/api/farmer/listings", F, json={**body, "grade": "A"}).status_code == 422
    assert call(client, "POST", "/api/farmer/listings", F, json={**body, "farmer_id": FARMER_2}).status_code == 422
    assert call(client, "POST", "/api/farmer/listings", F, json={**body, "status": "sold"}).status_code == 422
    assert call(client, "POST", "/api/farmer/listings", F, json={**body, "crop_id": 99}).json()["detail"] == \
        "Choose a crop from the list."
    assert call(client, "POST", "/api/farmer/listings", F, json={**body, "union_id": 9999}).status_code == 422
    assert call(client, "POST", "/api/farmer/listings", F,
                json={**body, "expires_at": "2020-01-01T00:00:00+06:00"}).status_code == 422

    response = call(client, "POST", "/api/farmer/listings", F, json=body)
    assert response.status_code == 201, response.text
    created = response.json()
    assert (created["quantity_kg"], created["available_qty_kg"], created["committed_qty_kg"]) == ("300.00", "300.00", "0.00")
    # Migration 011: a farmer without a track record waits for review, unseen by buyers.
    assert created["status"] == "pending_review" and not created["is_available"]
    assert created["location"]["union"]["id"] == 1001  # the farmer's own union
    assert created["permissions"] == {"can_edit": True, "can_cancel": True}
    owner = sql(Session, "SELECT farmer_id::text FROM listings WHERE listing_id = :l", l=created["listing_id"])[0]
    assert tuple(owner) == (FARMER,)
    assert call(client, "GET", f"/api/listings/{created['listing_id']}", B).status_code == 404
    # once approved, buyers can find it in the marketplace
    approve_listing(client, created["listing_id"])
    assert call(client, "GET", f"/api/farmer/listings/{created['listing_id']}", F).json()["is_available"]
    assert call(client, "GET", f"/api/listings/{created['listing_id']}", B).status_code == 200

    mine = call(client, "GET", "/api/farmer/listings", F).json()
    assert mine["total"] == 4 and mine["items"][0]["listing_id"] == created["listing_id"]
    assert call(client, "GET", "/api/farmer/listings?status=expired", F).json()["items"][0]["listing_id"] == EXPIRED
    assert call(client, "GET", f"/api/farmer/listings/{created['listing_id']}", F2).status_code == 404
    assert call(client, "PATCH", f"/api/farmer/listings/{created['listing_id']}", F2,
                json={"asking_price_per_kg": "1"}).status_code == 404

    _order(client, quantity="250")  # on POTATO: 250 committed
    edited = call(client, "PATCH", f"/api/farmer/listings/{POTATO}", F,
                  json={"available_qty_kg": "100", "asking_price_per_kg": "27"}).json()
    assert (edited["quantity_kg"], edited["available_qty_kg"], edited["committed_qty_kg"]) == ("350.00", "100.00", "250.00")
    # origin/main dropped grade from the farmer listing response (it was always null: not mapped).
    assert edited["asking_price_per_kg"] == "27.00" and "grade" not in edited
    assert call(client, "PATCH", f"/api/farmer/listings/{POTATO}", F, json={"grade": "B"}).status_code == 422
    assert edited["counts"]["confirmed_orders"] == 1
    assert_stock_invariant(Session)
    assert call(client, "PATCH", f"/api/farmer/listings/{POTATO}", F, json={"farmer_id": FARMER_2}).status_code == 422
    assert call(client, "PATCH", f"/api/farmer/listings/{CANCELLED}", F, json={"asking_price_per_kg": "1"}).status_code == 409
    # an expired listing comes back with a new end date
    revived = call(client, "PATCH", f"/api/farmer/listings/{EXPIRED}", F,
                   json={"expires_at": (date.today() + timedelta(days=10)).isoformat() + "T00:00:00+06:00"}).json()
    assert revived["status"] == "active" and revived["is_available"]


def test_cancelling_a_listing_closes_what_depends_on_it(trade):
    client, Session = trade
    t1 = start(client).json()  # buyer's pending offer
    t2 = start(client, token=B2).json()
    counter(client, F, t2["thread_id"], t2["latest_offer"]["offer_id"])  # farmer's pending counter
    sample = call(client, "POST", f"/api/listings/{POTATO}/samples", B, json={"quantity_kg": "1"}).json()
    other_sample = call(client, "POST", f"/api/listings/{POTATO}/samples", B2, json={"quantity_kg": "1"}).json()
    call(client, "POST", f"/api/samples/{other_sample['sample_id']}/approve", F)

    response = call(client, "POST", f"/api/farmer/listings/{POTATO}/cancel", F, json={"reason": "Sold at the local market"})
    assert response.status_code == 200, response.text
    assert response.json()["status"] == "cancelled"
    assert response.json()["permissions"] == {"can_edit": False, "can_cancel": False}

    for thread in (t1, t2):
        view = call(client, "GET", f"/api/negotiations/{thread['thread_id']}", B if thread is t1 else B2).json()
        assert view["status"] == "closed"
        assert view["latest_offer"]["status"] == "cancelled"
        assert not any(view["permissions"].values())
        last = call(client, "GET", f"/api/negotiations/{thread['thread_id']}/messages", F).json()["items"][-1]
        assert last["event"] == {"kind": "listing_cancelled", "by": "farmer", "reason": "Sold at the local market",
                                 "order_id": None}
    assert call(client, "GET", f"/api/samples/{sample['sample_id']}", B).json()["status"] == "cancelled"
    assert call(client, "GET", f"/api/samples/{other_sample['sample_id']}", B2).json()["status"] == "cancelled"
    assert start(client).status_code == 409
    assert call(client, "POST", f"/api/listings/{POTATO}/samples", B, json={"quantity_kg": "1"}).status_code == 409
    assert call(client, "GET", f"/api/listings/{POTATO}", B).status_code == 404
    # history stays: the buyer still finds their records
    assert call(client, "GET", f"/api/listings/{POTATO}/my-activity", B).status_code == 200
    assert call(client, "GET", "/api/negotiations?status=closed", B).json()["total"] == 1
    # idempotent
    assert call(client, "POST", f"/api/farmer/listings/{POTATO}/cancel", F).status_code == 200


def test_cancelling_a_listing_keeps_confirmed_orders(trade):
    client, Session = trade
    order = _order(client, quantity="300")
    call(client, "POST", f"/api/farmer/listings/{POTATO}/cancel", F)
    assert call(client, "GET", f"/api/orders/{order['order_id']}", B).json()["status"] == "confirmed"
    cancelled = call(client, "POST", f"/api/orders/{order['order_id']}/cancel", B, json={"reason": "Listing gone"}).json()
    assert cancelled["status"] == "cancelled"
    assert listing_state(Session) == (Decimal("1000.00"), Decimal("1000.00"), "cancelled")  # stays cancelled


def test_delete_endpoint_is_the_same_soft_cancellation(trade):
    """The farmer dashboard's DELETE: nothing is deleted; the listing is cancelled like POST .../cancel."""
    client, Session = trade
    order = _order(client, quantity="300")
    thread = start(client, token=B2).json()  # open, with the buyer's pending offer
    sample = call(client, "POST", f"/api/listings/{POTATO}/samples", B, json={"quantity_kg": "1"}).json()

    response = call(client, "DELETE", f"/api/farmer/listings/{POTATO}", F)
    assert response.status_code == 200, response.text
    assert response.json()["status"] == "cancelled" and response.json()["counts"]["confirmed_orders"] == 1

    view = call(client, "GET", f"/api/negotiations/{thread['thread_id']}", B2).json()
    assert (view["status"], view["latest_offer"]["status"]) == ("closed", "cancelled")
    last = call(client, "GET", f"/api/negotiations/{thread['thread_id']}/messages", F).json()["items"][-1]
    assert last["event"]["kind"] == "listing_cancelled"
    assert call(client, "GET", f"/api/samples/{sample['sample_id']}", B).json()["status"] == "cancelled"
    for token in (B, F):  # the order stays, for both sides
        assert call(client, "GET", f"/api/orders/{order['order_id']}", token).json()["status"] == "confirmed"
    assert start(client, token=B2).status_code == 409  # no new negotiations
    assert call(client, "POST", f"/api/listings/{POTATO}/samples", B2, json={"quantity_kg": "1"}).status_code == 409

    kept = sql(Session, """
        SELECT (SELECT count(*) FROM listings WHERE listing_id = :l),
               (SELECT count(*) FROM listing_media WHERE listing_id = :l),
               (SELECT count(*) FROM orders WHERE listing_id = :l),
               (SELECT count(*) FROM negotiation_threads WHERE listing_id = :l),
               (SELECT count(*) FROM offers o JOIN negotiation_threads t ON t.thread_id = o.thread_id
                 WHERE t.listing_id = :l),
               (SELECT count(*) FROM sample_requests WHERE listing_id = :l)""", l=POTATO)[0]
    assert tuple(kept) == (1, 1, 1, 2, 2, 1)
    assert listing_state(Session) == (Decimal("700.00"), Decimal("1000.00"), "cancelled")
    assert call(client, "DELETE", f"/api/farmer/listings/{POTATO}", F2).status_code == 404
    assert call(client, "DELETE", f"/api/farmer/listings/{POTATO}", D).status_code == 403


def test_summary_counts(trade):
    client, _ = trade
    t = start(client).json()
    start(client, token=B2)
    assert call(client, "GET", "/api/trade/summary", F).json() == {
        "offers_awaiting_me": 2, "open_threads": 2, "unread_messages": 2, "active_orders": 0, "samples_awaiting_me": 0}
    assert call(client, "GET", "/api/trade/summary", B).json()["offers_awaiting_me"] == 0
    counter(client, F, t["thread_id"], t["latest_offer"]["offer_id"])
    assert call(client, "GET", "/api/trade/summary", B).json()["offers_awaiting_me"] == 1
    page = call(client, "GET", "/api/negotiations?page_size=1", F).json()
    assert (page["total"], page["pages"], len(page["items"])) == (2, 2, 1)
    assert page["items"][0]["thread_id"] == t["thread_id"]  # most recent activity first
    assert call(client, "GET", f"/api/negotiations?listing_id={ONION}", F).json()["total"] == 0


# ---------------------------------------------------------------------------
# full lifecycle (steps 1-11)
# ---------------------------------------------------------------------------
def test_full_lifecycle(trade):
    client, Session = trade
    # 1. farmer creates a listing
    listing = call(client, "POST", "/api/farmer/listings", F2,
                   json={"crop_id": 1, "quantity_kg": "800", "asking_price_per_kg": "30"}).json()
    lid = listing["listing_id"]
    # 1b. (migration 011) an administrator approves it
    approve_listing(client, lid)
    # 2. buyer discovers it in the marketplace
    found = call(client, "GET", "/api/listings?q=Potato", B).json()["items"]
    assert lid in [item["listing_id"] for item in found]
    assert call(client, "GET", f"/api/listings/{lid}", B).json()["available_qty_kg"] == "800.00"
    # 3-4. buyer negotiates with an offer
    thread = start(client, listing=lid, price_per_kg="27", quantity_kg="500", message="Bulk order").json()
    # 5. farmer counters
    countered = counter(client, F2, thread["thread_id"], thread["latest_offer"]["offer_id"],
                        price_per_kg="28.75", quantity_kg="450").json()
    # 6. buyer accepts the counteroffer
    accepted = call(client, "POST", f"/api/offers/{countered['latest_offer']['offer_id']}/accept", B).json()
    # 7. an order exists with the counteroffer's terms
    order = accepted["order"]
    assert (order["quantity_kg"], order["price_per_kg"], order["total_amount"]) == ("450.00", "28.75", "12937.50")
    # 8. stock went down
    assert listing_state(Session, lid) == (Decimal("350.00"), Decimal("800.00"), "active")
    # 9. buyer views the order
    assert call(client, "GET", "/api/orders", B).json()["items"][0]["order_id"] == order["order_id"]
    # 10. the farmer views the same order
    farmer_order = call(client, "GET", f"/api/orders/{order['order_id']}", F2).json()
    assert (farmer_order["my_role"], farmer_order["total_amount"]) == ("farmer", "12937.50")
    assert call(client, "GET", f"/api/farmer/listings/{lid}", F2).json()["committed_qty_kg"] == "450.00"
    # 11. cancellation restores the stock exactly once
    for token in (B, F2, B):
        assert call(client, "POST", f"/api/orders/{order['order_id']}/cancel", token,
                    json={"reason": "Changed plans"}).status_code == 200
    assert listing_state(Session, lid) == (Decimal("800.00"), Decimal("800.00"), "active")
    assert call(client, "GET", f"/api/orders/{order['order_id']}", F2).json()["cancellation"]["cancelled_by"] == "buyer"
    assert_stock_invariant(Session, lid)


# ---------------------------------------------------------------------------
# concurrency (real PostgreSQL transactions)
# ---------------------------------------------------------------------------
def _race(*actions):
    barrier = threading.Barrier(len(actions))
    results: list = [None] * len(actions)

    def run(index, action):
        barrier.wait()
        results[index] = action()

    threads = [threading.Thread(target=run, args=(i, a)) for i, a in enumerate(actions)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(timeout=60)
    return results


def test_two_acceptances_cannot_oversell(trade):
    client, Session = trade
    a = start(client, quantity_kg="700").json()["latest_offer"]["offer_id"]
    b = start(client, token=B2, quantity_kg="600").json()["latest_offer"]["offer_id"]
    results = _race(
        lambda: call(client, "POST", f"/api/offers/{a}/accept", F),
        lambda: call(client, "POST", f"/api/offers/{b}/accept", F),
    )
    codes = sorted(r.status_code for r in results)
    assert codes == [200, 409], [r.text for r in results]
    loser = next(r for r in results if r.status_code == 409)
    assert loser.json()["detail"].startswith("Only ")
    assert sql(Session, "SELECT count(*) FROM orders")[0][0] == 1
    available = listing_state(Session)[0]
    assert available in (Decimal("300.00"), Decimal("400.00"))
    assert_stock_invariant(Session)


def test_the_same_offer_accepted_twice_makes_one_order(trade):
    client, Session = trade
    offer = start(client, quantity_kg="100").json()["latest_offer"]["offer_id"]
    results = _race(*[lambda: call(client, "POST", f"/api/offers/{offer}/accept", F)] * 3)
    assert sorted(r.status_code for r in results) == [200, 409, 409]
    assert sql(Session, "SELECT count(*) FROM orders")[0][0] == 1
    assert listing_state(Session)[0] == Decimal("900.00")


def test_accept_racing_withdraw_has_one_winner(trade):
    client, Session = trade
    thread = start(client).json()
    offer = counter(client, F, thread["thread_id"], thread["latest_offer"]["offer_id"]).json()["latest_offer"]["offer_id"]
    accept, withdraw = _race(
        lambda: call(client, "POST", f"/api/offers/{offer}/accept", B),
        lambda: call(client, "POST", f"/api/offers/{offer}/withdraw", F),
    )
    assert sorted([accept.status_code, withdraw.status_code]) == [200, 409]
    status = sql(Session, "SELECT status FROM offers WHERE offer_id = :o", o=offer)[0][0]
    orders = sql(Session, "SELECT count(*) FROM orders")[0][0]
    assert (status, orders) in {("accepted", 1), ("withdrawn", 0)}
    assert_stock_invariant(Session)


def test_accept_racing_counter_has_one_winner(trade):
    client, Session = trade
    thread = start(client).json()
    tid, offer = thread["thread_id"], thread["latest_offer"]["offer_id"]
    accept, countered = _race(
        lambda: call(client, "POST", f"/api/offers/{offer}/accept", F),
        lambda: counter(client, F, tid, offer, price_per_kg="27"),
    )
    assert sorted([accept.status_code, countered.status_code]) in ([200, 409], [201, 409])
    pending = sql(Session, "SELECT count(*) FROM offers WHERE thread_id = :t AND status = 'pending'", t=tid)[0][0]
    orders = sql(Session, "SELECT count(*) FROM orders")[0][0]
    assert (pending, orders) in {(0, 1), (1, 0)}
    assert_stock_invariant(Session)


def test_concurrent_cancellations_restore_stock_once(trade):
    client, Session = trade
    order = _order(client, quantity="400")
    results = _race(*[
        (lambda token=token: call(client, "POST", f"/api/orders/{order['order_id']}/cancel", token,
                                  json={"reason": "Changed plans"}))
        for token in (B, F, B, F)
    ])
    assert [r.status_code for r in results] == [200, 200, 200, 200]
    assert listing_state(Session) == (Decimal("1000.00"), Decimal("1000.00"), "active")
    assert sql(Session, "SELECT count(*) FROM chat_messages WHERE body LIKE '%order_cancelled%'")[0][0] == 1


def test_concurrent_starts_open_one_thread(trade):
    client, Session = trade
    results = _race(*[lambda: start(client)] * 3)
    assert sorted(r.status_code for r in results) == [201, 409, 409]
    assert sql(Session, "SELECT count(*) FROM negotiation_threads")[0][0] == 1


def test_concurrent_sample_requests_create_one(trade):
    client, Session = trade
    results = _race(*[lambda: call(client, "POST", f"/api/listings/{POTATO}/samples", B, json={"quantity_kg": "1"})] * 3)
    assert sorted(r.status_code for r in results) == [201, 409, 409]
    assert sql(Session, "SELECT count(*) FROM sample_requests")[0][0] == 1


def test_listing_cancel_racing_acceptance_stays_consistent(trade):
    client, Session = trade
    offer = start(client, quantity_kg="100").json()["latest_offer"]["offer_id"]
    accept, cancel = _race(
        lambda: call(client, "POST", f"/api/offers/{offer}/accept", F),
        lambda: call(client, "POST", f"/api/farmer/listings/{POTATO}/cancel", F),
    )
    assert cancel.status_code == 200
    status = sql(Session, "SELECT status FROM offers WHERE offer_id = :o", o=offer)[0][0]
    orders = sql(Session, "SELECT count(*) FROM orders")[0][0]
    if accept.status_code == 200:
        assert (status, orders) == ("accepted", 1)
    else:
        assert accept.status_code == 409 and (status, orders) == ("cancelled", 0)
    assert_stock_invariant(Session)
