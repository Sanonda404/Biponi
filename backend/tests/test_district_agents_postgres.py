"""Migration 011: district agents, listing review and farmer messages on PostgreSQL (opt-in,
BIPONI_PG_TEST_URL).

An administrator creates agents; an agent signs in with the same session endpoint as everyone
else; new listings wait for review and stay hidden from buyers until an agent of the farmer's
district (or an administrator, for any district) approves them; a rejected listing goes back to
review when the farmer edits it; farmers message their district's agent.
"""

from __future__ import annotations

import pytest
from sqlalchemy import text

from tests.conftest import (
    AGENT_2_PHONE,
    AGENT_PHONE,
    BUYER_PHONE,
    FARMER_2_PHONE,
    FARMER_PHONE,
    LEGACY_PHONE,
    bearer,
)
from tests.pg_support import add_listing_reviewer, build_database, requires_postgres

pytestmark = requires_postgres

FARMER = "40000000-0000-4000-8000-000000000001"   # Bogura (district 10, has an agent)
FARMER_2 = "40000000-0000-4000-8000-000000000002"  # Dhaka (district 26, has an agent)
FARMER_3 = "40000000-0000-4000-8000-000000000004"  # Rangpur (district 30, no agent)
BUYER = "40000000-0000-4000-8000-000000000003"     # Bogura
F, F2, F3, B, A = "farmer-token", "farmer2-token", "legacy-token", "buyer-token", "admin-token"
AG, AG2 = "agent-token", "agent2-token"
GUAVA = 104

SEED = f"""
INSERT INTO divisions (division_id, name_en, name_bn) VALUES (1, 'Rajshahi Division', 'রাজশাহী বিভাগ'),
    (2, 'Dhaka Division', 'ঢাকা বিভাগ'), (3, 'Rangpur Division', 'রংপুর বিভাগ');
INSERT INTO districts (district_id, division_id, name_en, name_bn) VALUES (10, 1, 'Bogura', 'বগুড়া'),
    (26, 2, 'Dhaka', 'ঢাকা'), (30, 3, 'Rangpur', 'রংপুর');
INSERT INTO upazilas (upazila_id, district_id, name_en, name_bn) VALUES (100, 10, 'Sherpur', 'শেরপুর'),
    (260, 26, 'Savar', 'সাভার'), (300, 30, 'Mithapukur', 'মিঠাপুকুর');
INSERT INTO unions (union_id, upazila_id, name_en, name_bn) VALUES (1001, 100, 'Khamarkandi', 'খামারকান্দি'),
    (2601, 260, 'Ashulia', 'আশুলিয়া'), (3001, 300, 'Balarhat', 'বালারহাট');
INSERT INTO crops (crop_id, name_en, name_bn, category, default_unit) OVERRIDING SYSTEM VALUE VALUES
    (104, 'Guava', 'পেয়ারা', 'fruit', 'kg');
INSERT INTO users (user_id, phone, full_name, role, union_id, is_verified) VALUES
    ('{FARMER}', '{FARMER_PHONE}', 'Rahima Khatun', 'farmer', 1001, false),
    ('{FARMER_2}', '{FARMER_2_PHONE}', 'Karim Mia', 'farmer', 2601, false),
    ('{FARMER_3}', '{LEGACY_PHONE}', 'Jamal Uddin', 'farmer', 3001, false),
    ('{BUYER}', '{BUYER_PHONE}', 'Bogura Fresh Mart', 'buyer', 1001, false);
INSERT INTO farmer_profiles (user_id) VALUES ('{FARMER}'), ('{FARMER_2}'), ('{FARMER_3}');
INSERT INTO buyer_profiles (user_id, business_name, buyer_type, delivery_address) VALUES
    ('{BUYER}', 'Bogura Fresh Mart', 'retailer', 'Sherpur, Bogura');
"""


@pytest.fixture
def api(pg_engine, pg_client_factory):
    return make_api(pg_engine, pg_client_factory)


def make_api(pg_engine, pg_client_factory, **build_options):
    """The seeded database with the Bogura and Dhaka agents (build_options: see build_database)."""
    build_database(pg_engine, SEED, **build_options)
    with pg_engine.begin() as conn:  # firebase_uid (001) and upazila_id (007) arrive after the seed
        conn.execute(text(
            "UPDATE users SET"
            f" firebase_uid = CASE user_id WHEN '{FARMER}' THEN 'uid-farmer' WHEN '{FARMER_2}' THEN 'uid-farmer-2'"
            f"   WHEN '{FARMER_3}' THEN 'uid-legacy' WHEN '{BUYER}' THEN 'uid-buyer' END,"
            f" upazila_id = CASE user_id WHEN '{FARMER}' THEN 100 WHEN '{FARMER_2}' THEN 260"
            f"   WHEN '{FARMER_3}' THEN 300 WHEN '{BUYER}' THEN 100 END"
        ))
    add_listing_reviewer(pg_engine)
    client, _ = pg_client_factory(pg_engine)
    for token, district, phone, uid in ((A, 10, AGENT_PHONE, "uid-agent"), (A, 26, AGENT_2_PHONE, "uid-agent-2")):
        created = call(client, "POST", "/api/district-agents/", token,
                       json={"district_id": district, "name": f"Agent {district}", "phone_number": phone,
                             "firebase_uid": uid})
        assert created.status_code == 201, created.text
    return client, pg_engine


def call(client, method, path, token=None, **kwargs):
    return client.request(method, path, headers=bearer(token) if token else {}, **kwargs)


def create(client, token=F, union_id=1001, **body):
    payload = {"crop_id": GUAVA, "quantity_kg": "300", "asking_price_per_kg": "30.00", "union_id": union_id, **body}
    response = call(client, "POST", "/api/farmer/listings", token, json=payload)
    assert response.status_code == 201, response.text
    return response.json()


def review(client, token, listing_id, **body):
    return call(client, "POST", f"/api/district-agents/listings/{listing_id}/review", token, json=body)


def admin_review(client, listing_id, **body):
    return call(client, "POST", f"/api/district-agents/admin/listings/{listing_id}/review", A, json=body)


def visible_to_buyers(client, listing_id) -> bool:
    found = [i["listing_id"] for i in call(client, "GET", "/api/listings", B, params={"page_size": 48}).json()["items"]]
    detail = call(client, "GET", f"/api/listings/{listing_id}", B).status_code
    assert (listing_id in found) == (detail == 200), (found, detail)
    return listing_id in found


def scalar(engine, sql, **params):
    with engine.connect() as conn:
        return conn.execute(text(sql), params).scalar()


# ---------------------------------------------------------------------------
# agents: created by administrators only; sign in through /api/auth/session
# ---------------------------------------------------------------------------
def test_only_an_administrator_creates_agents(api):
    client, engine = api
    body = {"district_id": 30, "name": "Rangpur Agent", "phone_number": "+8801311000079", "firebase_uid": "uid-x"}
    assert call(client, "POST", "/api/district-agents/", json=body).status_code == 401
    for token in (F, B, AG):
        assert call(client, "POST", "/api/district-agents/", token, json=body).status_code == 403, token
    assert scalar(engine, "SELECT count(*) FROM district_agents WHERE district_id = 30") == 0
    # one agent per district
    taken = call(client, "POST", "/api/district-agents/", A, json={**body, "district_id": 10})
    assert taken.status_code == 409


def test_agent_signs_in_and_sees_their_district(api):
    client, engine = api
    users = scalar(engine, "SELECT count(*) FROM users")
    session = call(client, "POST", "/api/auth/session", AG).json()
    assert session["is_active"] is True and session["district_id"] == 10
    assert session["district"] == {"en": "Bogura", "bn": "বগুড়া"}
    assert scalar(engine, "SELECT count(*) FROM users") == users  # no user row is created
    assert call(client, "GET", "/api/district-agents/me", AG).json()["agent_id"] == session["agent_id"]
    # agent endpoints need an agent
    assert call(client, "GET", "/api/district-agents/listings/pending", F).status_code == 403
    farmers = call(client, "GET", "/api/district-agents/farmers", AG).json()
    assert [f["user_id"] for f in farmers] == [FARMER]  # the Bogura buyer is not a farmer


def test_a_deactivated_agent_can_do_nothing(api):
    client, engine = api
    listing = create(client)
    with engine.begin() as conn:
        conn.execute(text("UPDATE district_agents SET is_active = false WHERE firebase_uid = 'uid-agent'"))
    assert call(client, "POST", "/api/auth/session", AG).json()["is_active"] is False
    for method, path, body in (
        ("GET", "/api/district-agents/me", None),
        ("GET", "/api/district-agents/listings/pending", None),
        ("POST", f"/api/district-agents/listings/{listing['listing_id']}/review", {"status": "active"}),
        ("GET", "/api/district-agents/messages/inbox", None),
    ):
        assert call(client, method, path, AG, json=body).status_code == 403, path
    assert not visible_to_buyers(client, listing["listing_id"])


# ---------------------------------------------------------------------------
# listing review
# ---------------------------------------------------------------------------
def test_new_listing_waits_for_its_district_agent(api):
    client, _ = api
    listing = create(client)
    lid = listing["listing_id"]
    assert (listing["status"], listing["is_available"], listing["reviewed_at"]) == ("pending_review", False, None)
    assert not visible_to_buyers(client, lid)
    offer = call(client, "POST", f"/api/listings/{lid}/negotiations", B, json={"price_per_kg": "29", "quantity_kg": "10"})
    assert offer.status_code in (404, 409), offer.text  # nothing can be traded before approval

    pending = call(client, "GET", "/api/district-agents/listings/pending", AG).json()
    assert [p["listing_id"] for p in pending] == [lid]
    assert pending[0]["district"] == {"en": "Bogura", "bn": "বগুড়া"} and pending[0]["district_has_active_agent"]
    assert call(client, "GET", "/api/district-agents/listings/pending", AG2).json() == []  # Dhaka's agent
    assert review(client, AG2, lid, status="active").status_code == 403

    approved = review(client, AG, lid, status="active")
    assert approved.status_code == 200, approved.text
    assert approved.json()["status"] == "active" and approved.json()["reviewed_at"]
    assert visible_to_buyers(client, lid)
    assert call(client, "GET", "/api/district-agents/listings/pending", AG).json() == []


def test_rejection_needs_a_reason_and_an_edit_sends_it_back_to_review(api):
    client, _ = api
    lid = create(client)["listing_id"]
    assert review(client, AG, lid, status="rejected").status_code == 400
    assert review(client, AG, lid, status="rejected", reject_reason="   ").status_code == 400
    rejected = review(client, AG, lid, status="rejected", reject_reason="  The price is far above the market.  ")
    assert rejected.status_code == 200, rejected.text
    mine = call(client, "GET", f"/api/farmer/listings/{lid}", F).json()
    assert (mine["status"], mine["reject_reason"]) == ("rejected", "The price is far above the market.")
    assert mine["reviewed_at"] and not visible_to_buyers(client, lid)

    # a decided listing cannot be decided again
    assert review(client, AG, lid, status="active").status_code == 409

    # the farmer answers by editing it: back in the queue, the old reason cleared
    edited = call(client, "PATCH", f"/api/farmer/listings/{lid}", F, json={"asking_price_per_kg": "26.00"})
    assert edited.status_code == 200, edited.text
    assert (edited.json()["status"], edited.json()["reject_reason"], edited.json()["reviewed_at"]) == \
        ("pending_review", None, None)
    assert not visible_to_buyers(client, lid)
    assert [p["listing_id"] for p in call(client, "GET", "/api/district-agents/listings/pending", AG).json()] == [lid]
    assert review(client, AG, lid, status="active").status_code == 200
    assert visible_to_buyers(client, lid)


def test_review_never_revives_or_pulls_a_listing_outside_the_queue(api):
    client, engine = api
    live = create(client)["listing_id"]
    assert review(client, AG, live, status="active").status_code == 200
    assert review(client, AG, live, status="rejected", reject_reason="changed my mind").status_code == 409
    assert visible_to_buyers(client, live)

    cancelled = create(client)["listing_id"]
    assert call(client, "DELETE", f"/api/farmer/listings/{cancelled}", F).json()["status"] == "cancelled"
    for decide in (lambda: review(client, AG, cancelled, status="active"),
                   lambda: admin_review(client, cancelled, status="active")):
        assert decide().status_code == 409
    assert scalar(engine, "SELECT status FROM listings WHERE listing_id = :l", l=cancelled) == "cancelled"
    assert review(client, AG, "00000000-0000-4000-8000-000000000000", status="active").status_code == 404


def test_administrators_review_districts_without_an_agent(api):
    client, _ = api
    rangpur = create(client, token=F3, union_id=3001)["listing_id"]
    bogura = create(client)["listing_id"]
    # nobody covers Rangpur, so its listing is in no agent's queue
    for token in (AG, AG2):
        assert rangpur not in [p["listing_id"] for p in call(client, "GET", "/api/district-agents/listings/pending", token).json()]
    assert call(client, "GET", "/api/district-agents/admin/listings/pending", F).status_code == 403
    assert call(client, "GET", "/api/district-agents/admin/listings/pending").status_code == 401

    queue = call(client, "GET", "/api/district-agents/admin/listings/pending", A).json()
    by_id = {p["listing_id"]: p for p in queue}
    assert set(by_id) == {rangpur, bogura}
    assert (by_id[rangpur]["district_id"], by_id[rangpur]["district_has_active_agent"]) == (30, False)
    assert (by_id[bogura]["district_id"], by_id[bogura]["district_has_active_agent"]) == (10, True)
    only = call(client, "GET", "/api/district-agents/admin/listings/pending", A, params={"district_id": 30}).json()
    assert [p["listing_id"] for p in only] == [rangpur]

    assert admin_review(client, rangpur, status="rejected").status_code == 400
    assert admin_review(client, rangpur, status="active").status_code == 200
    assert visible_to_buyers(client, rangpur)
    assert admin_review(client, rangpur, status="active").status_code == 409
    assert call(client, "POST", f"/api/district-agents/admin/listings/{bogura}/review", F,
                json={"status": "active"}).status_code == 403


# ---------------------------------------------------------------------------
# farmer verification and messages
# ---------------------------------------------------------------------------
def test_agents_verify_only_farmers_of_their_district(api):
    client, engine = api
    verified = call(client, "POST", f"/api/district-agents/farmers/{FARMER}/verify", AG)
    assert verified.status_code == 200 and verified.json()["is_verified"] is True
    assert call(client, "POST", f"/api/district-agents/farmers/{FARMER_2}/verify", AG).status_code == 403
    assert call(client, "POST", f"/api/district-agents/farmers/{BUYER}/verify", AG).status_code == 404
    assert scalar(engine, "SELECT is_verified FROM users WHERE user_id = :u", u=BUYER) is False


def test_farmer_messages_reach_their_district_agent(api):
    client, _ = api
    sent = call(client, "POST", "/api/district-agents/messages", F,
                json={"subject": "Price", "message_text": "  Is 30 taka fair for guava?  "})
    assert sent.status_code == 201, sent.text
    message = sent.json()
    assert message["message_text"] == "Is 30 taka fair for guava?" and message["status"] == "open"

    assert call(client, "POST", "/api/district-agents/messages", F, json={"message_text": "   "}).status_code == 422
    for token in (B, A):  # only farmers write to their agent
        assert call(client, "POST", "/api/district-agents/messages", token,
                    json={"message_text": "hello"}).status_code == 403, token

    inbox = call(client, "GET", "/api/district-agents/messages/inbox", AG).json()
    assert [m["message_id"] for m in inbox] == [message["message_id"]]
    assert call(client, "GET", "/api/district-agents/messages/inbox", AG2).json() == []
    mid = message["message_id"]
    assert call(client, "POST", f"/api/district-agents/messages/{mid}/reply", AG2,
                json={"reply": "Yes"}).status_code == 403
    assert call(client, "POST", f"/api/district-agents/messages/{mid}/reply", AG, json={"reply": "  "}).status_code == 422
    replied = call(client, "POST", f"/api/district-agents/messages/{mid}/reply", AG,
                   json={"reply": "Yes, 28-32 taka this week.", "status": "resolved"})
    assert replied.status_code == 200, replied.text
    mine = call(client, "GET", "/api/district-agents/messages/mine", F).json()
    assert [(m["reply"], m["status"]) for m in mine] == [("Yes, 28-32 taka this week.", "resolved")]
    assert call(client, "GET", "/api/district-agents/messages/mine", F2).json() == []
