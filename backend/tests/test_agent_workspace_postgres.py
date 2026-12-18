"""District agent workspace on PostgreSQL (opt-in, BIPONI_PG_TEST_URL): the overview, the activity
history, one post's full details with its media, the farmers' activity counts, the reply
notification, an agent seeing post videos of their own district, and the farmer dashboard's
recent posts carrying the same media buyers see.

Uses the district-agent seed: Bogura (10) has agent AG and farmer FARMER, Dhaka (26) has agent
AG2 and farmer FARMER_2, Rangpur (30) has no agent.
"""

from __future__ import annotations

from datetime import datetime, timezone

from sqlalchemy import text

from tests.pg_support import requires_postgres
from tests.test_district_agents_postgres import (  # noqa: F401  (the api fixture)
    AG,
    AG2,
    A,
    B,
    F,
    F2,
    FARMER,
    FARMER_2,
    api,
    call,
    create,
    review,
)

pytestmark = requires_postgres

PHOTO = "https://cdn.example.org/listing-photos/guava-1.jpg"
VIDEO = "https://cdn.example.org/listing-photos/guava.mp4"


def add_media(engine, listing_id: str) -> None:
    """A video first, then a photo: the cover must be the photo, never the video."""
    with engine.begin() as conn:
        conn.execute(text(
            "INSERT INTO listing_media (listing_id, storage_url, media_type, position) VALUES"
            " (:l, :v, 'video', 0), (:l, :p, 'photo', 1), (:l, 'javascript:alert(1)', 'photo', 2)"
        ), {"l": listing_id, "v": VIDEO, "p": PHOTO})


def test_overview_counts_only_the_agents_district(api):
    client, engine = api
    live = create(client)["listing_id"]
    waiting = create(client)["listing_id"]
    create(client, token=F2, union_id=2601)
    add_media(engine, waiting)
    assert review(client, AG, live, status="active").status_code == 200
    sent = call(client, "POST", "/api/district-agents/messages", F, json={"message_text": "Help with prices"})
    assert sent.status_code == 201

    overview = call(client, "GET", "/api/district-agents/overview", AG)
    assert overview.status_code == 200, overview.text
    data = overview.json()
    assert data["agent"]["district_id"] == 10
    assert (data["farmers_total"], data["farmers_verified"], data["farmers_active"]) == (1, 0, 1)
    assert (data["listings_pending"], data["listings_live"]) == (1, 1)
    assert (data["approved_by_me"], data["rejected_by_me"]) == (1, 0)
    assert (data["help_open"], data["farmers_needing_help"]) == (1, 1)
    assert [p["listing_id"] for p in data["recent_pending"]] == [waiting]
    first = data["recent_pending"][0]
    assert first["photo_url"] == PHOTO
    assert [m["url"] for m in first["photos"]] == [VIDEO, PHOTO]  # the unsafe URL is never sent
    assert [a["kind"] for a in data["recent_activity"]] == ["listing_approved"]

    other = call(client, "GET", "/api/district-agents/overview", AG2).json()
    assert (other["farmers_total"], other["listings_pending"], other["approved_by_me"], other["help_open"]) == (1, 1, 0, 0)

    assert call(client, "GET", "/api/district-agents/overview").status_code == 401
    for token in (F, B, A):
        assert call(client, "GET", "/api/district-agents/overview", token).status_code == 403, token


def test_activity_lists_the_agents_own_decisions_and_replies(api):
    client, _ = api
    approved = create(client)["listing_id"]
    rejected = create(client)["listing_id"]
    assert review(client, AG, approved, status="active").status_code == 200
    assert review(client, AG, rejected, status="rejected", reject_reason="Photo is blurry").status_code == 200
    message = call(client, "POST", "/api/district-agents/messages", F, json={"message_text": "Seeds?"}).json()
    assert call(client, "POST", f"/api/district-agents/messages/{message['message_id']}/reply", AG,
                json={"reply": "Visit the union office."}).status_code == 200

    items = call(client, "GET", "/api/district-agents/activity", AG).json()
    assert [i["kind"] for i in items] == ["help_replied", "listing_rejected", "listing_approved"]
    assert items[1]["listing_id"] == rejected and items[1]["detail"] == "Photo is blurry"
    assert items[0]["message_id"] == message["message_id"] and items[0]["farmer_name"] == "Rahima Khatun"
    assert items[2]["crop"] == {"en": "Guava", "bn": "পেয়ারা"}
    assert call(client, "GET", "/api/district-agents/activity", AG, params={"limit": 1}).json()[0]["kind"] == "help_replied"
    assert call(client, "GET", "/api/district-agents/activity", AG, params={"limit": 0}).status_code == 422
    assert call(client, "GET", "/api/district-agents/activity", AG2).json() == []
    assert call(client, "GET", "/api/district-agents/activity", F).status_code == 403


def test_one_post_in_full_only_inside_the_agents_district(api):
    client, engine = api
    listing = create(client)["listing_id"]
    add_media(engine, listing)
    # /listings/pending is still its own route (not read as a listing id)
    assert [p["listing_id"] for p in call(client, "GET", "/api/district-agents/listings/pending", AG).json()] == [listing]

    detail = call(client, "GET", f"/api/district-agents/listings/{listing}", AG)
    assert detail.status_code == 200, detail.text
    body = detail.json()
    assert body["status"] == "pending_review" and body["crop_category"] == "fruit"
    assert body["photo_url"] == PHOTO and len(body["photos"]) == 2
    assert body["farmer_name"] == "Rahima Khatun"

    # still readable after the decision (any status), with the reason
    assert review(client, AG, listing, status="rejected", reject_reason="Wrong crop").status_code == 200
    after = call(client, "GET", f"/api/district-agents/listings/{listing}", AG).json()
    assert (after["status"], after["reject_reason"]) == ("rejected", "Wrong crop")
    assert after["reviewed_at"]

    assert call(client, "GET", f"/api/district-agents/listings/{listing}", AG2).status_code == 404
    assert call(client, "GET", "/api/district-agents/listings/00000000-0000-4000-8000-000000000000", AG).status_code == 404
    for token in (F, B):
        assert call(client, "GET", f"/api/district-agents/listings/{listing}", token).status_code == 403, token


def test_farmer_list_carries_each_farmers_posts_and_help_requests(api):
    client, _ = api
    live = create(client)["listing_id"]
    create(client)
    rejected = create(client)["listing_id"]
    assert review(client, AG, live, status="active").status_code == 200
    assert review(client, AG, rejected, status="rejected", reject_reason="No").status_code == 200
    call(client, "POST", "/api/district-agents/messages", F, json={"message_text": "Hello"})

    farmers = call(client, "GET", "/api/district-agents/farmers", AG).json()
    assert [f["user_id"] for f in farmers] == [FARMER]
    row = farmers[0]
    assert (row["listings_total"], row["listings_live"], row["listings_pending"], row["listings_rejected"]) == (3, 1, 1, 1)
    assert row["help_open"] == 1 and row["last_listing_at"] and row["created_at"]

    # verifying keeps working and answers with the farmer
    verified = call(client, "POST", f"/api/district-agents/farmers/{FARMER}/verify", AG)
    assert verified.status_code == 200 and verified.json()["is_verified"] is True
    assert [f["user_id"] for f in call(client, "GET", "/api/district-agents/farmers", AG2).json()] == [FARMER_2]


def test_the_farmer_is_notified_when_the_agent_replies(api):
    client, engine = api
    message = call(client, "POST", "/api/district-agents/messages", F,
                   json={"subject": "Fertilizer", "message_text": "Which one?"}).json()
    with engine.connect() as conn:
        before = conn.execute(text("SELECT count(*) FROM notifications WHERE user_id = :u"), {"u": FARMER}).scalar()
    assert call(client, "POST", f"/api/district-agents/messages/{message['message_id']}/reply", AG,
                json={"reply": "Urea, 20 kg per bigha."}).status_code == 200
    with engine.connect() as conn:
        total = conn.execute(text("SELECT count(*) FROM notifications WHERE user_id = :u"), {"u": FARMER}).scalar()
        rows = conn.execute(text(
            "SELECT ref_type, ref_id::text, title FROM notifications WHERE user_id = :u AND ref_type = 'farmer_message'"
        ), {"u": FARMER}).all()
    assert total == before + 1
    assert rows == [("farmer_message", message["message_id"], "Your district agent replied")]
    page = call(client, "GET", "/api/notifications", F).json()
    assert any(n["ref_type"] == "farmer_message" for n in page["items"])
    assert not any(n.get("ref_type") == "farmer_message" for n in call(client, "GET", "/api/notifications", F2).json()["items"])


def test_the_district_agent_sees_a_waiting_posts_videos_and_no_one_else_does(api):
    client, _ = api
    listing = create(client)["listing_id"]  # waiting for review: hidden from buyers
    path = f"/api/listings/{listing}/media"
    assert call(client, "GET", path, F).status_code == 200  # the owner
    assert call(client, "GET", path, AG).status_code == 200  # the agent of the farmer's district
    assert call(client, "GET", path, A).status_code == 200  # administrators
    for token in (AG2, B, F2):  # another district's agent, a buyer, another farmer
        assert call(client, "GET", path, token).status_code == 404, token
    # once approved, it is public like every live post
    assert review(client, AG, listing, status="active").status_code == 200
    assert call(client, "GET", path, AG2).status_code == 200


def test_the_farmer_dashboard_recent_posts_carry_their_media(api):
    client, engine = api
    listing = create(client)["listing_id"]
    plain = create(client)["listing_id"]
    add_media(engine, listing)
    data = call(client, "GET", "/api/farmer/dashboard", F)
    assert data.status_code == 200, data.text
    recent = {item["listing_id"]: item for item in data.json()["recent_listings"]}
    assert recent[listing]["photo_url"] == PHOTO
    assert [(m["url"], m["media_type"]) for m in recent[listing]["photos"]] == [(VIDEO, "video"), (PHOTO, "photo")]
    assert recent[plain]["photo_url"] is None and recent[plain]["photos"] == []


def test_review_queues_accept_a_post_available_from_a_time_of_day(api):
    """Regression: listings.available_from is a timestamp, and a post starting at 14:30 made
    every review endpoint fail with a 500 while the response field was typed as a plain date."""
    client, engine = api
    waiting = create(client)["listing_id"]
    with engine.begin() as conn:
        conn.execute(
            text("UPDATE listings SET available_from = '2026-12-20 14:30:00+06' WHERE listing_id = :l"),
            {"l": waiting},
        )

    for path, token in (
        ("/api/district-agents/admin/listings/pending", A),
        ("/api/district-agents/listings/pending", AG),
        (f"/api/district-agents/listings/{waiting}", AG),
        ("/api/district-agents/overview", AG),
    ):
        res = call(client, "GET", path, token)
        assert res.status_code == 200, (path, res.text)

    one = call(client, "GET", f"/api/district-agents/listings/{waiting}", AG).json()
    started = datetime.fromisoformat(one["available_from"])
    assert started == datetime(2026, 12, 20, 8, 30, tzinfo=timezone.utc)
