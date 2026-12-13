"""Order and negotiation integration against a REAL throwaway PostgreSQL (opt-in).

Skipped unless BIPONI_PG_TEST_URL is set (see tests/pg_support.py). Reuses the Milestone 5
seed (one farmer, two buyers, verified drivers, a kg and a piece listing) so the whole path
runs through the real API code:

    listing -> negotiation -> counteroffer -> accepted offer -> order -> transport -> delivery

plus the farmer's listing summary (GET /api/listings/{id}/summary) brought in from the
order-negotiation branch, and cancellation with its stock and transport side effects.
"""

from __future__ import annotations

from decimal import Decimal

import pytest

from tests.conftest import FARMER_2_PHONE
from tests.pg_support import requires_postgres
from tests.test_transport_postgres import (
    B,
    B2,
    BUYER,
    CAULI,
    D,
    DRIVER,
    F,
    FARMER,
    POTATO,
    assigned_job,
    call,
    detail,
    sql,
    titles,
    transport,  # noqa: F401 - the fixture is used by name
)

pytestmark = requires_postgres

FARMER_2 = "30000000-0000-4000-8000-000000000021"  # owns nothing in this seed
F2 = "farmer2-token"
SEEDED_POTATO_ORDERS = 3  # ORDER, ORDER_2 and OTHER_ORDER (all confirmed)


@pytest.fixture
def trade(transport):  # noqa: F811 - pytest fixture injection
    client, Session = transport
    sql(Session, f"INSERT INTO users (user_id, phone, full_name, role, firebase_uid, is_verified)"
                 f" VALUES ('{FARMER_2}', '{FARMER_2_PHONE}', 'Other Farmer', 'farmer', 'uid-farmer-2', true)")
    sql(Session, f"INSERT INTO farmer_profiles (user_id) VALUES ('{FARMER_2}')")
    return client, Session


def stock(Session, listing=POTATO) -> Decimal:
    return sql(Session, "SELECT available_qty_kg FROM listings WHERE listing_id = :l", l=listing)[0][0]


def summary(client, token=F, listing=POTATO):
    return call(client, "GET", f"/api/listings/{listing}/summary", token)


def negotiate_and_accept(client, Session, quantity="300", buyer_price="22", farmer_price="24"):
    """B: buyer opens with an offer; D: farmer counters; E: buyer accepts the counter."""
    started = call(client, "POST", f"/api/listings/{POTATO}/negotiations", B,
                   json={"price_per_kg": buyer_price, "quantity_kg": quantity, "message": "Can you do 22?"})
    assert started.status_code == 201, started.text
    thread = started.json()
    countered = call(client, "POST", f"/api/negotiations/{thread['thread_id']}/offers", F,
                     json={"price_per_kg": farmer_price, "quantity_kg": quantity,
                           "parent_offer_id": thread["offers"][-1]["offer_id"]})
    assert countered.status_code == 201, countered.text
    accepted = call(client, "POST", f"/api/offers/{countered.json()['offers'][-1]['offer_id']}/accept", B)
    assert accepted.status_code == 200, accepted.text
    return thread["thread_id"], accepted.json()


# ---------------------------------------------------------------------------
# A-I: the whole buyer and farmer workflow
# ---------------------------------------------------------------------------
def test_listing_negotiation_order_transport_workflow(trade):
    client, Session = trade
    assert stock(Session) == Decimal("2000.00")

    # A. the buyer opens the listing (the marketplace detail is buyer-only)
    opened = call(client, "GET", f"/api/listings/{POTATO}", B)
    assert opened.status_code == 200, opened.text
    assert call(client, "GET", f"/api/listings/{POTATO}", F).status_code == 403

    # B. the buyer starts a negotiation with a first offer
    started = call(client, "POST", f"/api/listings/{POTATO}/negotiations", B,
                   json={"price_per_kg": "22", "quantity_kg": "300", "message": "Can you do 22?"})
    assert started.status_code == 201, started.text
    thread = started.json()
    assert (thread["status"], thread["my_role"]) == ("open", "buyer")
    assert [o["status"] for o in thread["offers"]] == ["pending"]
    # one open negotiation per buyer and listing
    again = call(client, "POST", f"/api/listings/{POTATO}/negotiations", B,
                 json={"price_per_kg": "23", "quantity_kg": "300"})
    assert again.status_code == 409

    # C. the farmer receives it: in their list, their summary and their dashboard counts
    inbox = call(client, "GET", "/api/negotiations", F, params={"listing_id": POTATO}).json()
    assert [t["thread_id"] for t in inbox["items"]] == [thread["thread_id"]]
    mine = inbox["items"][0]
    assert mine["my_role"] == "farmer" and mine["permissions"]["can_accept"] is True
    assert call(client, "GET", "/api/trade/summary", F).json()["offers_awaiting_me"] == 1
    before = summary(client).json()
    assert (before["negotiations_count"], before["open_negotiations_count"]) == (1, 1)
    assert before["orders_count"] == SEEDED_POTATO_ORDERS and before["total_earned_bdt"] == "0.00"
    # another buyer cannot see the thread
    assert call(client, "GET", f"/api/negotiations/{thread['thread_id']}", B2).status_code == 404

    # D. the farmer counters
    countered = call(client, "POST", f"/api/negotiations/{thread['thread_id']}/offers", F,
                     json={"price_per_kg": "24", "quantity_kg": "300",
                           "parent_offer_id": thread["offers"][0]["offer_id"]})
    assert countered.status_code == 201, countered.text
    offers = countered.json()["offers"]
    assert [(o["proposed_by"], o["status"]) for o in offers] == [("buyer", "countered"), ("farmer", "pending")]
    # the farmer cannot accept their own counter
    assert call(client, "POST", f"/api/offers/{offers[-1]['offer_id']}/accept", F).status_code == 403

    # E. the buyer accepts -> F. an order exists and the stock is taken once
    accepted = call(client, "POST", f"/api/offers/{offers[-1]['offer_id']}/accept", B)
    assert accepted.status_code == 200, accepted.text
    order = accepted.json()["order"]
    assert accepted.json()["thread"]["status"] == "agreed"
    assert (order["status"], order["quantity_kg"], order["price_per_kg"], order["total_amount"]) == (
        "confirmed", "300.00", "24.00", "7200.00")
    assert order["thread_id"] == thread["thread_id"]
    assert stock(Session) == Decimal("1700.00")
    assert call(client, "POST", f"/api/offers/{offers[-1]['offer_id']}/accept", B).status_code == 409

    # G. both parties see the order; nobody else does
    for token, role in ((B, "buyer"), (F, "farmer")):
        seen = call(client, "GET", f"/api/orders/{order['order_id']}", token)
        assert seen.status_code == 200 and seen.json()["my_role"] == role
        listed = call(client, "GET", "/api/orders", token).json()["items"]
        assert order["order_id"] in [o["order_id"] for o in listed]
    assert call(client, "GET", f"/api/orders/{order['order_id']}", B2).status_code == 404
    assert call(client, "GET", f"/api/orders/{order['order_id']}", D).status_code == 403
    after = summary(client).json()
    assert after["orders_count"] == SEEDED_POTATO_ORDERS + 1
    assert (after["negotiations_count"], after["open_negotiations_count"]) == (1, 0)

    # I. transport still works on the negotiated order: request, driver offer, assignment
    job = assigned_job(client, Session, order=order["order_id"])
    assert call(client, "GET", f"/api/orders/{order['order_id']}", B).json()["status"] == "awaiting_driver"
    assert detail(client, job)["status"] == "assigned"

    # H. cancelling the order returns the stock once and cancels its transport
    cancelled = call(client, "POST", f"/api/orders/{order['order_id']}/cancel", B,
                     json={"reason": "Plans changed"})
    assert cancelled.status_code == 200, cancelled.text
    assert cancelled.json()["status"] == "cancelled"
    assert cancelled.json()["cancellation"]["cancelled_by"] == "buyer"
    assert stock(Session) == Decimal("2000.00")
    assert detail(client, job)["status"] == "cancelled"
    assert "Transport cancelled" in titles(Session, DRIVER)
    # cancelling again is idempotent: same answer, the stock is not returned twice
    again = call(client, "POST", f"/api/orders/{order['order_id']}/cancel", F, json={"reason": "Again"})
    assert again.status_code == 200 and again.json()["cancellation"]["reason"] == "Plans changed"
    assert stock(Session) == Decimal("2000.00")
    assert summary(client).json()["orders_count"] == SEEDED_POTATO_ORDERS


def test_piece_listings_keep_whole_pieces(trade):
    client, _ = trade
    half = call(client, "POST", f"/api/listings/{CAULI}/negotiations", B,
                json={"price_per_kg": "30", "quantity_kg": "2.5"})
    assert half.status_code == 422
    whole = call(client, "POST", f"/api/listings/{CAULI}/negotiations", B,
                 json={"price_per_kg": "30", "quantity_kg": "10"})
    assert whole.status_code == 201, whole.text


# ---------------------------------------------------------------------------
# the farmer's listing summary
# ---------------------------------------------------------------------------
def test_summary_counts_earnings_once_delivered(trade):
    client, Session = trade
    _, accepted = negotiate_and_accept(client, Session)
    order_id = accepted["order"]["order_id"]
    assert summary(client).json()["total_earned_bdt"] == "0.00"  # confirmed is not earned yet
    sql(Session, "UPDATE orders SET status = 'delivered' WHERE order_id = :o", o=order_id)
    body = summary(client).json()
    assert body["total_earned_bdt"] == "7200.00"
    sql(Session, "UPDATE orders SET status = 'completed' WHERE order_id = :o", o=order_id)
    assert summary(client).json()["total_earned_bdt"] == "7200.00"
    assert body["listing"]["listing_id"] == POTATO and body["listing"]["selling_unit"] == "kg"
    assert body["listing"]["crop"]["name_en"] == "Potato"
    assert body["listing"]["available_qty_kg"] == "1700.00"


def test_summary_is_only_for_the_listings_own_farmer(trade):
    client, Session = trade
    assert summary(client).status_code == 200
    assert summary(client, F2).status_code == 404  # another farmer's listing looks missing
    assert summary(client, B).status_code == 403
    assert summary(client, D).status_code == 403
    assert call(client, "GET", f"/api/listings/{POTATO}/summary").status_code == 401
    assert summary(client, listing="40000000-0000-4000-8000-0000000000ff").status_code == 404
    assert summary(client, listing="not-a-uuid").status_code == 422
    # sold-out and cancelled listings keep their history visible to their farmer
    sql(Session, "UPDATE listings SET status = 'cancelled' WHERE listing_id = :l", l=POTATO)
    gone = summary(client)
    assert gone.status_code == 200 and gone.json()["listing"]["is_available"] is False
    piece = summary(client, listing=CAULI).json()
    assert piece["listing"]["selling_unit"] == "piece" and piece["orders_count"] == 1


def test_summary_reveals_no_private_buyer_data(trade):
    client, Session = trade
    negotiate_and_accept(client, Session)
    body = summary(client).text
    for secret in (BUYER, FARMER, "phone", "firebase", "delivery_address", "House 4"):
        assert secret not in body, secret
