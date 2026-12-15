"""Group Deals business rules against a REAL throwaway PostgreSQL (migrations 000-007).

Skipped unless BIPONI_PG_TEST_URL is set (see tests/pg_support.py). Firebase is mocked
(fake_verifier). Every rule is enforced by the real API code and database:

* farmers start selling groups only for their own listings; buyers start buying groups only
  on other farmers' listings;
* only the creator invites, approves, declines or removes; members accept, decline or
  withdraw only their own membership;
* the group quantity is the sum of joined members, recounted under a row lock, and never
  passes the maximum or (buying groups) the listing's stock, even under concurrency;
* only the listing owner sets its minimum price; nothing ever changes a listing's price;
* request bodies cannot name a creator, a quantity total or a status.
"""

from __future__ import annotations

import uuid
from decimal import Decimal

import pytest

from tests.test_reviews_postgres import (
    ADMIN,
    BUYER,
    BUYER_2,
    BUYER_3,
    DRIVER,
    FARMER,
    FARMER_2,
    LISTING,
    LISTING_2,
    A,
    B,
    B2,
    B3,
    D,
    F,
    F2,
    api,  # noqa: F401  (fixture)
    call,
    concurrently,
    one,
    sql,
)
from tests.conftest import BUYER_PHONE, FARMER_2_PHONE
from tests.pg_support import requires_postgres

pytestmark = requires_postgres

UNKNOWN = str(uuid.uuid4())


# ---------------------------------------------------------------------------
# helpers
# ---------------------------------------------------------------------------
def sell(client, token=F, listing=LISTING, **extra):
    body = {"listing_id": listing, "min_price": "20", "max_qty": "500"} | extra
    return call(client, "POST", "/api/group-deals/sell", token, json=body)


def buy(client, token=B, listing=LISTING, **extra):
    body = {"listing_id": listing, "initial_qty_kg": "100", "max_price": "30", "max_qty": "600"} | extra
    return call(client, "POST", "/api/group-deals/buy", token, json=body)


def member_status(client, mode, group_id, member_id, status, token):
    return call(client, "PATCH", f"/api/group-deals/{mode}/{group_id}/members/{member_id}/status", token,
                json={"status": status})


def request_buy(client, group_id, token, qty="100", price="28"):
    return call(client, "POST", f"/api/group-deals/buy/{group_id}/request", token,
                json={"qty_kg": qty, "offered_max_price": price})


def request_sell(client, group_id, token=F2, qty="150", price="22"):
    return call(client, "POST", f"/api/group-deals/sell/{group_id}/request", token,
                json={"committed_qty_kg": qty, "offered_min_price": price})


def cur_qty(Session, table, group_id) -> Decimal:
    return one(Session, f"SELECT cur_qty FROM {table} WHERE group_id = :g", g=group_id)


def asking_price(Session, listing=LISTING) -> Decimal:
    return one(Session, "SELECT asking_price_per_kg FROM listings WHERE listing_id = :l", l=listing)


# ---------------------------------------------------------------------------
# creating groups
# ---------------------------------------------------------------------------
def test_farmers_start_selling_groups_only_for_their_own_listing(api):
    client, Session = api
    assert sell(client, F, LISTING_2).status_code == 403          # someone else's listing
    assert sell(client, B).status_code == 403                     # buyers cannot
    assert sell(client, D).status_code == 403                     # drivers cannot
    assert sell(client, F, str(uuid.uuid4())).status_code == 404
    created = sell(client, F)
    assert created.status_code == 201, created.text
    group = created.json()
    assert group["creator_id"] == FARMER and group["status"] == "open" and Decimal(group["cur_qty"]) == 0
    assert sell(client, F).status_code == 409                     # one selling group per listing


def test_buyers_start_buying_groups_on_other_farmers_listings(api):
    client, Session = api
    assert buy(client, F).status_code == 403                      # farmers cannot
    assert buy(client, D).status_code == 403
    assert buy(client, B, initial_qty_kg="700").status_code == 422  # own quantity above the maximum
    assert buy(client, B, initial_qty_kg="2500", max_qty=None).status_code == 409  # above the stock
    created = buy(client, B)
    assert created.status_code == 201, created.text
    group = created.json()
    # The creator is the first joined member; the quantity comes from that membership.
    assert Decimal(group["cur_qty"]) == 100
    detail = call(client, "GET", f"/api/group-deals/buy/{group['group_id']}", B).json()
    assert [(m["buyer_id"], m["status"]) for m in detail["members"]] == [(BUYER, "joined")]
    assert buy(client, B).status_code == 409                      # one open buying group per listing


def test_groups_need_an_available_kilogram_listing(api):
    client, Session = api
    sql(Session, "UPDATE listings SET status = 'cancelled' WHERE listing_id = :l", l=LISTING)
    assert sell(client, F).status_code == 409
    assert buy(client, B).status_code == 409
    sql(Session, "UPDATE listings SET status = 'active', selling_unit = 'piece' WHERE listing_id = :l", l=LISTING)
    assert sell(client, F).status_code == 422


def test_bodies_cannot_choose_creator_quantity_or_status(api):
    client, Session = api
    assert sell(client, F, creator_id=FARMER_2).status_code == 422
    assert sell(client, F, cur_qty="9999").status_code == 422
    assert sell(client, F, status="fulfilled").status_code == 422
    group_id = buy(client, B).json()["group_id"]
    for extra in ({"status": "joined"}, {"buyer_id": BUYER_2}, {"group_id": group_id}):
        body = {"qty_kg": "10", "offered_max_price": "28"} | extra
        assert call(client, "POST", f"/api/group-deals/buy/{group_id}/request", B2, json=body).status_code == 422
    assert member_status(client, "buy", group_id, BUYER_2, "invited", B).status_code == 422
    assert call(client, "PATCH", f"/api/group-deals/buy/{group_id}", B, json={"cur_qty": "1"}).status_code == 422


def test_group_lists_need_a_registered_user(api):
    client, Session = api
    sell(client, F)
    assert call(client, "GET", "/api/group-deals/sell").status_code == 401
    assert call(client, "GET", "/api/group-deals/sell", "new-token-2").status_code == 403  # not registered
    listed = call(client, "GET", "/api/group-deals/sell?status=open", B)
    assert listed.status_code == 200 and len(listed.json()) == 1
    assert call(client, "GET", "/api/group-deals/sell?status=forming", B).status_code == 422


# ---------------------------------------------------------------------------
# invitations and requests
# ---------------------------------------------------------------------------
def test_only_the_creator_invites_and_only_the_right_role(api):
    client, Session = api
    group_id = buy(client, B).json()["group_id"]
    invite = {"buyer_id": BUYER_2, "qty_kg": "50", "offered_max_price": "28"}
    path = f"/api/group-deals/buy/{group_id}/invite"
    assert call(client, "POST", path, B3, json=invite).status_code == 403          # not the creator
    assert call(client, "POST", path, B, json=invite | {"buyer_id": FARMER}).status_code == 422  # a farmer
    assert call(client, "POST", path, B, json=invite | {"buyer_id": UNKNOWN}).status_code == 404
    assert call(client, "POST", path, B, json=invite | {"buyer_id": BUYER}).status_code == 409   # the creator
    created = call(client, "POST", path, B, json=invite)
    assert created.status_code == 201 and created.json()["status"] == "invited"
    assert call(client, "POST", path, B, json=invite).status_code == 409           # already invited
    assert cur_qty(Session, "group_buy", group_id) == 100                           # invitations do not count
    # The invitee is told, with a link to the group.
    note = sql(Session, "SELECT type, ref_type, ref_id::text FROM notifications WHERE user_id = :u", u=BUYER_2)
    assert note == [("group_deal", "group_buy", group_id)]


def test_invitees_accept_or_decline_only_their_own_invitation(api):
    client, Session = api
    group_id = buy(client, B).json()["group_id"]
    call(client, "POST", f"/api/group-deals/buy/{group_id}/invite", B,
         json={"buyer_id": BUYER_2, "qty_kg": "50", "offered_max_price": "28"})
    assert member_status(client, "buy", group_id, BUYER_2, "joined", B3).status_code == 403  # someone else
    assert member_status(client, "buy", group_id, BUYER_2, "joined", B).status_code == 409   # creator cannot accept for them
    accepted = member_status(client, "buy", group_id, BUYER_2, "joined", B2)
    assert accepted.status_code == 200 and accepted.json()["status"] == "joined"
    assert cur_qty(Session, "group_buy", group_id) == 150
    left = member_status(client, "buy", group_id, BUYER_2, "withdrawn", B2)
    assert left.status_code == 200
    assert cur_qty(Session, "group_buy", group_id) == 100


def test_requests_are_approved_only_by_the_creator(api):
    client, Session = api
    group_id = sell(client, F).json()["group_id"]
    assert request_sell(client, group_id, B).status_code == 403    # buyers cannot join a selling group
    assert request_sell(client, group_id, F).status_code == 409    # the creator is already part of it
    requested = request_sell(client, group_id)
    assert requested.status_code == 201 and requested.json()["status"] == "requested"
    assert cur_qty(Session, "group_sell", group_id) == 0           # a request does not count
    assert member_status(client, "sell", group_id, FARMER_2, "joined", F2).status_code == 409  # cannot approve self
    assert member_status(client, "sell", group_id, FARMER_2, "joined", B).status_code == 403
    approved = member_status(client, "sell", group_id, FARMER_2, "joined", F)
    assert approved.status_code == 200
    assert cur_qty(Session, "group_sell", group_id) == 150
    assert request_sell(client, group_id).status_code == 409       # already a member: cannot reset to requested
    removed = member_status(client, "sell", group_id, FARMER_2, "declined", F)
    assert removed.status_code == 200
    assert cur_qty(Session, "group_sell", group_id) == 0
    titles = [r[0] for r in sql(Session, "SELECT title FROM notifications WHERE user_id = :u ORDER BY sent_at, title DESC",
                                u=FARMER_2)]
    assert titles == ["Your group request was approved", "Your group membership was declined"]


def test_invited_member_must_accept_rather_than_request(api):
    client, Session = api
    group_id = buy(client, B).json()["group_id"]
    call(client, "POST", f"/api/group-deals/buy/{group_id}/invite", B,
         json={"buyer_id": BUYER_2, "qty_kg": "50", "offered_max_price": "28"})
    assert request_buy(client, group_id, B2).status_code == 409
    requested = request_buy(client, group_id, B3)
    assert requested.status_code == 201
    invite_b3 = call(client, "POST", f"/api/group-deals/buy/{group_id}/invite", B,
                     json={"buyer_id": BUYER_3, "qty_kg": "5", "offered_max_price": "28"})
    assert invite_b3.status_code == 409                            # approve the request instead
    # A withdrawn request can be made again.
    assert member_status(client, "buy", group_id, BUYER_3, "withdrawn", B3).status_code == 200
    assert request_buy(client, group_id, B3, qty="40").json()["status"] == "requested"


def test_the_creator_cannot_leave_and_strangers_cannot_touch_members(api):
    client, Session = api
    group_id = buy(client, B).json()["group_id"]
    assert member_status(client, "buy", group_id, BUYER, "withdrawn", B).status_code == 409
    assert member_status(client, "buy", group_id, BUYER, "withdrawn", B2).status_code == 403
    assert member_status(client, "buy", group_id, BUYER_3, "declined", B2).status_code == 403
    assert member_status(client, "buy", group_id, BUYER_3, "declined", B).status_code == 404
    assert cur_qty(Session, "group_buy", group_id) == 100


# ---------------------------------------------------------------------------
# quantities
# ---------------------------------------------------------------------------
def test_joins_never_pass_the_maximum_or_the_stock(api):
    client, Session = api
    group_id = buy(client, B, max_qty="250").json()["group_id"]
    request_buy(client, group_id, B2, qty="100")
    request_buy(client, group_id, B3, qty="100")
    assert member_status(client, "buy", group_id, BUYER_2, "joined", B).status_code == 200
    over = member_status(client, "buy", group_id, BUYER_3, "joined", B)
    assert over.status_code == 409 and "250" in over.json()["detail"]
    assert cur_qty(Session, "group_buy", group_id) == 200
    # The listing's stock limits a buying group too.
    assert call(client, "PATCH", f"/api/group-deals/buy/{group_id}", B, json={"max_qty": "5000"}).status_code == 200
    sql(Session, "UPDATE listings SET available_qty_kg = 250 WHERE listing_id = :l", l=LISTING)
    assert member_status(client, "buy", group_id, BUYER_3, "joined", B).status_code == 409
    # The maximum cannot drop below what the group already has.
    assert call(client, "PATCH", f"/api/group-deals/buy/{group_id}", B, json={"max_qty": "150"}).status_code == 409


def test_simultaneous_approvals_cannot_pass_the_maximum(api):
    client, Session = api
    group_id = buy(client, B, max_qty="250").json()["group_id"]
    request_buy(client, group_id, B2, qty="100")
    request_buy(client, group_id, B3, qty="100")
    results = concurrently(
        lambda: member_status(client, "buy", group_id, BUYER_2, "joined", B).status_code,
        lambda: member_status(client, "buy", group_id, BUYER_3, "joined", B).status_code,
    )
    assert sorted(results) == [200, 409]
    assert cur_qty(Session, "group_buy", group_id) == 200
    joined = one(Session, "SELECT sum(qty_kg) FROM group_buy_members WHERE group_id = :g AND status = 'joined'",
                 g=group_id)
    assert joined == 200


def test_simultaneous_accept_and_withdraw_keep_the_total_consistent(api):
    client, Session = api
    group_id = buy(client, B).json()["group_id"]
    request_buy(client, group_id, B2, qty="60")
    member_status(client, "buy", group_id, BUYER_2, "joined", B)
    call(client, "POST", f"/api/group-deals/buy/{group_id}/invite", B,
         json={"buyer_id": BUYER_3, "qty_kg": "40", "offered_max_price": "28"})
    concurrently(
        lambda: member_status(client, "buy", group_id, BUYER_2, "withdrawn", B2).status_code,
        lambda: member_status(client, "buy", group_id, BUYER_3, "joined", B3).status_code,
    )
    assert cur_qty(Session, "group_buy", group_id) == 140  # 100 (creator) + 40 (B3); B2 left


# ---------------------------------------------------------------------------
# group status
# ---------------------------------------------------------------------------
def test_only_the_creator_changes_the_group_and_final_states_stay(api):
    client, Session = api
    group_id = sell(client, F).json()["group_id"]
    path = f"/api/group-deals/sell/{group_id}"
    assert call(client, "PATCH", path, F2, json={"status": "closed"}).status_code == 403
    assert call(client, "PATCH", path, F, json={"status": "closed"}).json()["status"] == "closed"
    assert request_sell(client, group_id).status_code == 409       # closed: no new members
    assert call(client, "PATCH", path, F, json={"status": "open"}).json()["status"] == "open"
    request_sell(client, group_id)
    assert call(client, "PATCH", path, F, json={"status": "cancelled"}).status_code == 200
    assert call(client, "PATCH", path, F, json={"status": "open"}).status_code == 409
    assert member_status(client, "sell", group_id, FARMER_2, "joined", F).status_code == 409


def test_only_the_creators_own_order_of_the_listing_can_be_linked(api):
    client, Session = api
    group_id = buy(client, B).json()["group_id"]
    order_id = str(uuid.uuid4())
    other_order = str(uuid.uuid4())
    for oid, buyer in ((order_id, BUYER), (other_order, BUYER_2)):
        sql(Session, "INSERT INTO orders (order_id, listing_id, farmer_id, buyer_id, quantity_kg, price_per_kg,"
                     " total_amount) VALUES (:o, :l, :f, :b, 100, 25, 2500)",
            o=oid, l=LISTING, f=FARMER, b=buyer)
    path = f"/api/group-deals/buy/{group_id}"
    assert call(client, "PATCH", path, B, json={"order_id": other_order}).status_code == 422
    assert call(client, "PATCH", path, B, json={"order_id": UNKNOWN}).status_code == 422
    assert call(client, "PATCH", path, B, json={"order_id": order_id}).json()["order_id"] == order_id


# ---------------------------------------------------------------------------
# prices
# ---------------------------------------------------------------------------
def test_only_the_listing_owner_sets_its_minimum_price(api):
    client, Session = api
    path = f"/api/group-deals/listings/{LISTING}/price-limit"
    assert call(client, "PUT", path, F2, json={"min_price_per_kg": "1"}).status_code == 403
    assert call(client, "PUT", path, B, json={"min_price_per_kg": "1"}).status_code == 403
    assert call(client, "GET", path, B).status_code == 403
    saved = call(client, "PUT", path, F, json={"min_price_per_kg": "22.50"})
    assert saved.status_code == 200 and Decimal(saved.json()["min_price_per_kg"]) == Decimal("22.50")
    assert Decimal(call(client, "GET", path, F).json()["min_price_per_kg"]) == Decimal("22.50")
    assert call(client, "PUT", path, F, json={"min_price_per_kg": "-1"}).status_code == 422
    assert asking_price(Session) == 25                             # the asking price never changes


def test_previews_warn_but_never_change_the_listing_price(api):
    client, Session = api
    group_id = sell(client, F, min_price="20").json()["group_id"]
    request_sell(client, group_id, price="23")
    member_status(client, "sell", group_id, FARMER_2, "joined", F)
    preview = call(client, "GET", f"/api/group-deals/sell/{group_id}/preview?member_min=30&qty=100", F).json()
    assert Decimal(preview["current_group_min"]) == 23              # highest joined minimum
    assert Decimal(preview["new_group_min"]) == 30
    assert Decimal(preview["asking_price"]) == 25 and preview["floor_above_asking"] is True
    assert Decimal(preview["new_qty"]) == 250 and preview["exceeds_max_qty"] is False
    calm = call(client, "GET", f"/api/group-deals/sell/{group_id}/preview?member_min=21", F2).json()
    assert calm["floor_above_asking"] is False
    assert call(client, "GET", f"/api/group-deals/sell/{group_id}/preview?member_min=21", B).status_code == 403

    buy_id = buy(client, B, max_price="30", listing=LISTING_2).json()["group_id"]
    preview = call(client, "GET", f"/api/group-deals/buy/{buy_id}/preview?member_max=24&qty=50", B2).json()
    assert Decimal(preview["current_group_max"]) == 30 and Decimal(preview["new_group_max"]) == 24
    assert preview["order_price_conflict"] is True                 # asking 25 > ceiling 24
    assert call(client, "GET", f"/api/group-deals/buy/{buy_id}/preview?member_max=24", D).status_code == 403
    # Approving a member whose minimum is above the asking price changes nothing on the listing.
    assert asking_price(Session) == 25 and asking_price(Session, LISTING_2) == 25


# ---------------------------------------------------------------------------
# visibility and people nearby
# ---------------------------------------------------------------------------
def test_members_see_only_their_own_membership(api):
    client, Session = api
    group_id = buy(client, B).json()["group_id"]
    request_buy(client, group_id, B2)
    request_buy(client, group_id, B3)
    creator_view = call(client, "GET", f"/api/group-deals/buy/{group_id}", B).json()
    assert {m["buyer_id"] for m in creator_view["members"]} == {BUYER, BUYER_2, BUYER_3}
    member_view = call(client, "GET", f"/api/group-deals/buy/{group_id}", B2).json()
    assert [m["buyer_id"] for m in member_view["members"]] == [BUYER_2]
    assert call(client, "GET", f"/api/group-deals/buy/{UNKNOWN}", B2).status_code == 404


def test_people_nearby_share_role_and_area_and_never_a_phone(api):
    client, Session = api
    nearby = call(client, "GET", "/api/group-deals/near_members/upazila", F)
    assert nearby.status_code == 200
    people = nearby.json()
    assert [p["user_id"] for p in people] == [FARMER_2]
    assert people[0] == {"user_id": FARMER_2, "full_name": "Karim Mia", "role": "farmer",
                         "district_id": 10, "upazila_id": 100, "phone_number": None}
    assert [p["user_id"] for p in call(client, "GET", "/api/group-deals/near_members/district", F).json()] == [FARMER_2]
    assert call(client, "GET", "/api/group-deals/near_members/upazila", D).status_code == 403
    assert call(client, "GET", "/api/group-deals/near_members/upazila", A).status_code == 403   # admin
    # Buyers without a location are asked to set one.
    assert call(client, "GET", "/api/group-deals/near_members/upazila", B).status_code == 409
    assert ADMIN and DRIVER  # seeded, never listed for farmers


# ---------------------------------------------------------------------------
# inviting by phone number; who sees names and phone numbers
# ---------------------------------------------------------------------------
def test_invite_by_phone_finds_only_the_right_role(api):
    client, Session = api
    group_id = sell(client, F).json()["group_id"]
    path = f"/api/group-deals/sell/{group_id}/invite"
    offer = {"committed_qty_kg": "50", "offered_min_price": "22"}
    # Exactly one of a phone number or an id.
    assert call(client, "POST", path, F, json=offer).status_code == 422
    assert call(client, "POST", path, F, json=offer | {"phone_number": FARMER_2_PHONE,
                                                       "farmer_id": FARMER_2}).status_code == 422
    # A buyer's number answers exactly like a number nobody has: nothing leaks about other accounts.
    wrong_role = call(client, "POST", path, F, json=offer | {"phone_number": BUYER_PHONE})
    unknown = call(client, "POST", path, F, json=offer | {"phone_number": "+8801999999999"})
    assert wrong_role.status_code == unknown.status_code == 404
    assert wrong_role.json() == unknown.json()
    assert call(client, "POST", path, F2, json=offer | {"phone_number": FARMER_2_PHONE}).status_code == 403
    # The local spelling (01...) finds the number stored as +8801...
    local = "0" + FARMER_2_PHONE[4:]
    invited = call(client, "POST", path, F, json=offer | {"phone_number": local})
    assert invited.status_code == 201, invited.text
    assert invited.json()["farmer_id"] == FARMER_2 and invited.json()["status"] == "invited"
    assert call(client, "POST", path, F, json=offer | {"phone_number": FARMER_2_PHONE}).status_code == 409


def test_only_the_creator_sees_other_members_names_and_phones(api):
    client, Session = api
    group_id = buy(client, B).json()["group_id"]
    assert request_buy(client, group_id, B2).status_code == 201
    assert request_buy(client, group_id, B3).status_code == 201
    seen_by_creator = call(client, "GET", f"/api/group-deals/buy/{group_id}", B).json()["members"]
    people = {m["buyer_id"]: (m["full_name"], m["phone_number"]) for m in seen_by_creator}
    assert people[BUYER_2][0] == "Chittagong Traders" and people[BUYER_2][1]
    assert set(people) == {BUYER, BUYER_2, BUYER_3}
    seen_by_member = call(client, "GET", f"/api/group-deals/buy/{group_id}", B2).json()["members"]
    assert [m["buyer_id"] for m in seen_by_member] == [BUYER_2]   # never the creator's or B3's phone
    stranger = call(client, "GET", f"/api/group-deals/buy/{group_id}", F).json()
    assert stranger["members"] == []


# ---------------------------------------------------------------------------
# GET /api/group-deals/my
# ---------------------------------------------------------------------------
def my(client, token, which=None):
    return call(client, "GET", "/api/group-deals/my" + (f"?status={which}" if which else ""), token)


def test_my_groups_by_relationship(api):
    client, Session = api
    assert my(client, None).status_code == 401
    assert my(client, D).status_code == 403
    assert my(client, A).status_code == 403
    assert my(client, F, "everything").status_code == 422
    group_id = sell(client, F).json()["group_id"]
    mine = my(client, F).json()
    assert [(g["group_id"], g["deal_type"], g["my_relationship"]) for g in mine] == [(group_id, "sell", "creator")]
    assert Decimal(mine[0]["price_limit"]) == 20
    # Farmer 2 shares the upazila: the open group shows up nearby until they ask to join.
    assert [g["my_relationship"] for g in my(client, F2).json()] == ["near_upazila"]
    assert [g["group_id"] for g in my(client, F2, "near_upazila").json()] == [group_id]
    assert [g["group_id"] for g in my(client, F2, "near_district").json()] == [group_id]
    assert my(client, F2, "creator").json() == []
    assert request_sell(client, group_id).status_code == 201
    assert [g["my_relationship"] for g in my(client, F2).json()] == ["requested"]
    assert my(client, F2, "near_upazila").json() == []          # involved: no longer "nearby"
    assert member_status(client, "sell", group_id, FARMER_2, "joined", F).status_code == 200
    assert [g["my_relationship"] for g in my(client, F2, "joined").json()] == ["joined"]
    # Buyers see buying groups only; a closed group is no longer offered nearby.
    assert my(client, B).json() == []
    sql(Session, "UPDATE group_sell SET status = 'cancelled' WHERE group_id = :g", g=group_id)
    assert [g["status"] for g in my(client, F).json()] == ["cancelled"]


def test_my_groups_nearby_needs_a_location(api):
    client, Session = api
    buy(client, B2)
    # Buyers were seeded without an upazila: "all" still answers, a nearby filter asks for one.
    assert my(client, B).status_code == 200 and my(client, B).json() == []
    assert my(client, B, "near_upazila").status_code == 409
    assert my(client, B, "near_district").status_code == 409
