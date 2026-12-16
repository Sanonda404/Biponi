"""Buy posts (buy requests and farmers' bids) against a REAL throwaway PostgreSQL (000-010).

Skipped unless BIPONI_PG_TEST_URL is set (see tests/pg_support.py). Firebase is mocked
(fake_verifier); every account and row is made-up test data. Proves, through the real API:

* only farmers register crops and bid; only verified buyers post requests;
* farmers see a request only for a crop they grow and inside its catchment area;
* one bid per farmer per request; the price must sit inside the buyer's range;
* only the request's buyer accepts or rejects, only the bid's farmer withdraws;
* accepting a bid fills the request, the request turns "full" when nothing remains, and no
  accept can take more than remains;
* a database refusal never sends SQL text to the browser;
* orders keep working with migration 010 applied (orders.bid_id is mapped).
"""

from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
from decimal import Decimal

from tests.pg_support import requires_postgres
from tests.test_reviews_postgres import (
    BUYER,
    FARMER,
    FARMER_2,
    B,
    B2,
    D,
    F,
    F2,
    api,  # noqa: F401  (fixture)
    call,
    one,
    sql,
)

pytestmark = requires_postgres

POTATO = 1


def verify(Session, user_id=BUYER):
    sql(Session, "UPDATE users SET is_verified = true WHERE user_id = :u", u=user_id)


def post_request(client, token=B, **extra):
    body = {
        "crop_id": POTATO, "quantity_kg": "500", "price_low": "20", "price_high": "30",
        "delivery_union_id": 1001, "delivery_address": "Sherpur bazar, Bogura",
        "needed_by": (date.today() + timedelta(days=10)).isoformat(),
        "bids_close_at": (datetime.now(timezone.utc) + timedelta(days=3)).isoformat(),
        "catchment_level": "country",
    } | extra
    return call(client, "POST", "/api/buy-requests", token, json=body)


def bid(client, request_id, token=F, **extra):
    body = {"offered_qty_kg": "300", "price_per_kg": "25",
            "ready_by": (date.today() + timedelta(days=5)).isoformat(), "pickup_address": "Khamarkandi"} | extra
    return call(client, "POST", f"/api/buy-requests/{request_id}/bids", token, json=body)


def decide(client, bid_id, token, action, **extra):
    return call(client, "POST", f"/api/buy-requests/bids/{bid_id}/decision", token, json={"action": action} | extra)


def test_only_farmers_register_crops(api):
    client, Session = api
    assert call(client, "POST", "/api/buy-requests/my-crops", B, json={"crop_id": POTATO}).status_code == 403
    assert call(client, "POST", "/api/buy-requests/my-crops", D, json={"crop_id": POTATO}).status_code == 403
    added = call(client, "POST", "/api/buy-requests/my-crops", F, json={"crop_id": POTATO})
    assert added.status_code == 201, added.text
    assert added.json()["crop_name_en"] == "Potato"
    again = call(client, "POST", "/api/buy-requests/my-crops", F, json={"crop_id": POTATO})
    assert again.status_code == 201  # idempotent: no second row
    assert one(Session, f"SELECT count(*) FROM farmer_crops WHERE farmer_id = '{FARMER}'") == 1
    unknown = call(client, "POST", "/api/buy-requests/my-crops", F, json={"crop_id": 999})
    assert unknown.status_code == 400
    assert "violates" not in unknown.text and "INSERT" not in unknown.text  # no SQL in the answer
    assert [c["crop_id"] for c in call(client, "GET", "/api/buy-requests/my-crops", F).json()] == [POTATO]
    assert call(client, "DELETE", f"/api/buy-requests/my-crops/{POTATO}", F).status_code == 204
    assert call(client, "GET", "/api/buy-requests/my-crops", F).json() == []


def test_only_verified_buyers_post_requests(api):
    client, Session = api
    assert post_request(client, F).status_code == 403
    assert post_request(client, B).status_code == 403             # not verified yet
    verify(Session)
    assert post_request(client, B, price_low="40").status_code == 422  # low above high
    assert post_request(client, B, catchment_level="district").status_code == 422  # no district id
    created = post_request(client, B)
    assert created.status_code == 201, created.text
    body = created.json()
    assert body["buyer_id"] == BUYER and body["status"] == "open"
    assert Decimal(body["filled_qty_kg"]) == 0 and Decimal(body["remaining_qty_kg"]) == 500


def test_farmers_see_requests_for_their_crops_inside_the_catchment(api):
    client, Session = api
    verify(Session)
    country = post_request(client).json()["request_id"]
    elsewhere = post_request(client, catchment_level="district", catchment_district_id=99).status_code
    assert elsewhere == 400  # a district that does not exist is refused without SQL text
    other_district = post_request(client).json()["request_id"]
    sql(Session, "INSERT INTO divisions (division_id, name_en, name_bn) VALUES (2, 'Dhaka Division', 'Dhaka')")
    sql(Session, "INSERT INTO districts (district_id, division_id, name_en, name_bn) VALUES (20, 2, 'Gazipur', 'G')")
    sql(Session, "UPDATE buy_requests SET catchment_level = 'district', catchment_district_id = 20"
                 " WHERE request_id = :r", r=other_district)

    def eligible(token):
        return {r["request_id"] for r in call(client, "GET", "/api/buy-requests?eligible_for_me=true", token).json()}

    assert eligible(F) == set()                                   # grows nothing yet
    call(client, "POST", "/api/buy-requests/my-crops", F, json={"crop_id": POTATO})
    assert eligible(F) == {country}                               # Gazipur is outside Bogura
    assert bid(client, other_district).status_code == 403
    assert bid(client, country, price_per_kg="31").status_code == 400  # above the buyer's range
    first = bid(client, country)
    assert first.status_code == 201, first.text
    assert first.json()["status"] == "submitted" and first.json()["pickup_union_id"] == 1001
    assert bid(client, country).status_code == 409                # one bid per farmer
    assert bid(client, country, B).status_code == 403             # buyers do not bid
    assert bid(client, country, D).status_code == 403


def test_accepting_bids_fills_the_request_and_never_overfills_it(api):
    client, Session = api
    verify(Session)
    request_id = post_request(client).json()["request_id"]
    first = bid(client, request_id, F).json()["bid_id"]
    second = bid(client, request_id, F2, offered_qty_kg="400").json()["bid_id"]

    assert decide(client, first, F, "accept").status_code == 403    # the farmer cannot accept
    assert decide(client, first, B2, "accept").status_code == 403   # another buyer cannot
    accepted = decide(client, first, B, "accept")
    assert accepted.status_code == 200, accepted.text
    assert accepted.json()["status"] == "accepted" and Decimal(accepted.json()["accepted_qty_kg"]) == 300
    detail = call(client, "GET", f"/api/buy-requests/{request_id}", B).json()
    assert Decimal(detail["filled_qty_kg"]) == 300 and Decimal(detail["remaining_qty_kg"]) == 200
    assert detail["status"] == "open" and len(detail["bids"]) == 2

    # The second farmer offered 400 but only 200 remain.
    too_much = decide(client, second, B, "accept", accepted_qty_kg="250")
    assert too_much.status_code == 400
    rest = decide(client, second, B, "accept")                      # takes what remains
    assert rest.status_code == 200, rest.text
    assert Decimal(rest.json()["accepted_qty_kg"]) == 200
    assert one(Session, "SELECT status FROM buy_requests WHERE request_id = :r", r=request_id) == "full"
    assert one(Session, "SELECT filled_qty_kg FROM buy_requests WHERE request_id = :r", r=request_id) == 500


def test_farmers_see_only_their_own_bid_and_withdraw_only_their_own(api):
    client, Session = api
    verify(Session)
    request_id = post_request(client).json()["request_id"]
    mine = bid(client, request_id, F).json()["bid_id"]
    theirs = bid(client, request_id, F2).json()["bid_id"]
    seen = call(client, "GET", f"/api/buy-requests/{request_id}", F).json()["bids"]
    assert [b["bid_id"] for b in seen] == [mine]
    assert call(client, "GET", f"/api/buy-requests/bids/{theirs}", F).status_code == 403
    assert decide(client, theirs, F, "withdraw").status_code == 403
    assert decide(client, mine, F, "withdraw").json()["status"] == "withdrawn"
    assert decide(client, mine, B, "accept").status_code == 400     # withdrawn bids cannot be accepted
    assert decide(client, mine, F, "resubmit").json()["status"] == "submitted"
    assert decide(client, theirs, B, "reject").json()["status"] == "rejected"
    assert one(Session, f"SELECT count(*) FROM bids WHERE farmer_id = '{FARMER_2}' AND status = 'rejected'") == 1


def test_orders_work_with_the_buy_request_schema(api):
    client, Session = api
    # Loading orders maps orders.bid_id: before 010 this answered 503 DATABASE_OUTDATED.
    response = call(client, "GET", "/api/orders", B)
    assert response.status_code == 200, response.text
