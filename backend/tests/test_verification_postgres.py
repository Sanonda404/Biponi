"""Individual farmers, registered farms and district-agent verification (migration 017) on a
REAL throwaway PostgreSQL (opt-in, BIPONI_PG_TEST_URL). Firebase is mocked; documents go to
the real local storage backend in a temporary folder.

Seed (tests/test_district_agents_postgres.py): Bogura (10) has agent AG and farmer FARMER,
Dhaka (26) has agent AG2 and FARMER_2, Rangpur (30) has no agent and FARMER_3. New accounts
register with the "new-token" phones.
"""

from __future__ import annotations

from urllib.parse import parse_qs, urlparse

import pytest
from sqlalchemy import text

from src.main import app
from src.services.media_storage import LocalMediaStorage, get_media_storage
from tests.photo_support import png
from tests.pg_support import requires_postgres
from tests.test_district_agents_postgres import (
    AG,
    AG2,
    FARMER,
    FARMER_3,
    A,
    B,
    F,
    F3,
    call,
    make_api,
    review,
    scalar,
)

pytestmark = requires_postgres

N, N2 = "new-token", "new-token-2"
PDF = b"%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n"
PDF_SCRIPT = b"%PDF-1.4\n1 0 obj << /OpenAction << /S /JavaScript /JS (app.alert(1)) >> >> endobj\n%%EOF\n"
HTML = b"<html><script>alert(1)</script></html>"

FARM = {
    "seller_type": "farm",
    "farm": {"farm_name": "Green Valley Poultry", "farm_type": "poultry", "farm_address": "Village Road 4, Sherpur",
             "representative_title": "Manager"},
    "registrations": [{"kind": "dls_farm", "number": "DLS-BOG-2291", "issuing_authority": "Upazila Livestock Office",
                       "expires_on": "2020-06-30"},
                      {"kind": "trade_licence", "number": "TL-77"}],
}


@pytest.fixture
def api(pg_engine, pg_client_factory, tmp_path):
    client, engine = make_api(pg_engine, pg_client_factory)
    storage = LocalMediaStorage(str(tmp_path / "store"))
    app.dependency_overrides[get_media_storage] = lambda: storage
    try:
        yield client, engine
    finally:
        app.dependency_overrides.pop(get_media_storage, None)


def register(client, token, *, role="farmer", seller=None, upazila_id=100, union_id=1001, **extra):
    body = {"role": role, "full_name": "Nasima Begum", "preferred_language": "bn", "upazila_id": upazila_id,
            "union_id": union_id, **extra}
    if seller is not None:
        body["seller"] = seller
    return call(client, "POST", "/api/auth/register", token, json=body)


def user_id(engine, token_phone_uid):
    return str(scalar(engine, "SELECT user_id FROM users WHERE firebase_uid = :u", u=token_phone_uid))


def decide(client, token, uid, action, prefix="/api/district-agents", **body):
    return call(client, "POST", f"{prefix}/verifications/{uid}/decision", token, json={"action": action, **body})


def upload(client, token, data, name="doc.bin", **params):
    return call(client, "POST", "/api/me/verification/documents", token, params=params,
                files={"file": (name, data, "application/octet-stream")})


# ---------------------------------------------------------------------------
# registration
# ---------------------------------------------------------------------------
def test_individual_farmers_need_no_paperwork_and_farms_give_only_what_applies(api):
    client, engine = api
    individual = register(client, N)
    assert individual.status_code == 201, individual.text
    profile = individual.json()["profile"]
    assert (profile["seller_type"], profile["verification_status"]) == ("individual", "pending")
    assert individual.json()["user"]["preferred_language"] == "bn"

    # a poultry farm cannot give a fisheries hatchery number; an individual has no farm block
    wrong = {**FARM, "registrations": [{"kind": "dof_hatchery", "number": "H-1"}]}
    assert register(client, N2, seller=wrong).status_code == 422
    assert register(client, N2, seller={"seller_type": "individual", "farm": FARM["farm"]}).status_code == 422
    assert register(client, N2, seller={"seller_type": "farm"}).status_code == 422
    farm = register(client, N2, seller=FARM)
    assert farm.status_code == 201, farm.text
    assert (farm.json()["profile"]["seller_type"], farm.json()["profile"]["farm_name"]) == ("farm", "Green Valley Poultry")

    mine = call(client, "GET", "/api/me/verification", N2).json()
    assert mine["status"] == "pending" and mine["can_edit"] and not mine["can_resubmit"]
    regs = {r["kind"]: r for r in mine["registrations"]}
    assert regs["dls_farm"]["expired"] is True and regs["dls_farm"]["confirmed_by_issuer"] is False
    assert [e["action"] for e in mine["history"]] == ["submitted"]
    # buyers and drivers have no seller verification
    assert call(client, "GET", "/api/me/verification", B).status_code == 403


# ---------------------------------------------------------------------------
# the agent's review, district by district
# ---------------------------------------------------------------------------
def test_the_district_agent_reviews_asks_for_more_and_approves(api):
    client, engine = api
    assert register(client, N2, seller=FARM).status_code == 201
    farm = user_id(engine, "uid-new-2")

    queue = call(client, "GET", "/api/district-agents/verifications", AG, params={"seller_type": "farm"}).json()
    assert [i["user_id"] for i in queue["items"]] == [farm]
    assert queue["items"][0]["expired_registrations"] == 1
    assert call(client, "GET", "/api/district-agents/verifications", AG2, params={"seller_type": "farm"}).json()["total"] == 0
    # another district's agent can neither read nor decide (checked on the server)
    assert call(client, "GET", f"/api/district-agents/verifications/{farm}", AG2).status_code == 403
    assert decide(client, AG2, farm, "approve").status_code == 403
    assert call(client, "POST", f"/api/district-agents/verifications/{farm}/notes", AG2, json={"note": "x"}).status_code == 403
    for token in (F, B, N2):
        assert call(client, "GET", "/api/district-agents/verifications", token).status_code == 403

    started = decide(client, AG, farm, "start_review")
    assert started.status_code == 200 and started.json()["status"] == "under_review"
    # under review: the farm cannot change its details
    assert call(client, "PUT", "/api/me/verification", N2, json=FARM).status_code == 409
    assert decide(client, AG, farm, "request_info").status_code == 422  # a message is required
    asked = decide(client, AG, farm, "request_info", message="Please upload your DLS certificate.",
                   note="Called the manager; certificate expired in 2020.")
    assert asked.json()["status"] == "info_required"
    assert scalar(engine, "SELECT count(*) FROM notifications WHERE user_id = :u AND ref_type = 'verification'", u=farm) == 1

    mine = call(client, "GET", "/api/me/verification", N2).json()
    assert mine["message"] == "Please upload your DLS certificate." and mine["can_resubmit"]
    assert all(e["note"] is None for e in mine["history"]), "internal notes never reach the applicant"
    renewed = {**FARM, "registrations": [{**FARM["registrations"][0], "expires_on": "2027-06-30"}]}
    assert call(client, "PUT", "/api/me/verification", N2, json=renewed).status_code == 200
    assert call(client, "POST", "/api/me/verification/resubmit", N2).json()["status"] == "pending"

    approved = decide(client, AG, farm, "approve", note="Certificate seen at the upazila office.")
    assert approved.status_code == 200 and approved.json()["status"] == "verified"
    assert approved.json()["actions"] == []
    assert scalar(engine, "SELECT is_verified FROM users WHERE user_id = :u", u=farm) is True
    history = [e["action"] for e in approved.json()["history"]]
    assert history[:4] == ["approved", "resubmitted", "details_changed", "info_requested"]
    assert any(e["note"] for e in approved.json()["history"]), "agents see their notes"
    # verified: details are locked; the agent cannot suspend (admins only)
    assert call(client, "PUT", "/api/me/verification", N2, json=FARM).status_code == 409
    assert decide(client, AG, farm, "suspend", message="x").status_code == 403


def test_buyers_see_a_verified_farm_by_its_name_on_its_posts(api):
    client, engine = api
    register(client, N2, seller=FARM)
    farm = user_id(engine, "uid-new-2")
    listing = call(client, "POST", "/api/farmer/listings", N2,
                   json={"crop_id": 104, "quantity_kg": "300", "asking_price_per_kg": "30.00", "union_id": 1001})
    assert listing.status_code == 201, listing.text
    assert review(client, AG, listing.json()["listing_id"], status="active").status_code == 200

    def seller():
        items = call(client, "GET", "/api/listings", B).json()["items"]
        return next(i["farmer"] for i in items if i["listing_id"] == listing.json()["listing_id"])

    before = seller()
    assert (before["seller_type"], before["farm_name"], before["farm_type"], before["is_verified"]) == (
        "farm", "Green Valley Poultry", "poultry", False)
    decide(client, AG, farm, "approve")
    assert seller()["is_verified"] is True
    detail = call(client, "GET", f"/api/listings/{listing.json()['listing_id']}", B).json()["farmer"]
    assert detail["seller_type"] == "farm" and detail["is_verified"] is True


def test_rejected_applicants_correct_and_resubmit(api):
    client, engine = api
    register(client, N)
    farmer = user_id(engine, "uid-new")
    assert decide(client, AG, farmer, "reject").status_code == 422
    rejected = decide(client, AG, farmer, "reject", message="The name does not match the land record.")
    assert rejected.json()["status"] == "rejected"
    assert decide(client, AG, farmer, "approve").status_code == 409  # a rejection is answered by the applicant
    assert call(client, "PUT", "/api/me/verification", N,
                json={"seller_type": "individual", "farming_notes": "Rice and jute on 2 bigha"}).status_code == 200
    assert call(client, "POST", "/api/me/verification/resubmit", N).json()["status"] == "pending"
    assert call(client, "POST", "/api/me/verification/resubmit", N).status_code == 409


# ---------------------------------------------------------------------------
# administrators
# ---------------------------------------------------------------------------
def test_admins_reassign_override_suspend_and_see_district_statistics(api):
    client, engine = api
    # Rangpur has no agent: nobody but an admin sees the farmer until the review is handed over
    assert call(client, "GET", f"/api/district-agents/verifications/{FARMER_3}", AG).status_code == 403
    moved = call(client, "POST", f"/api/admin/verifications/{FARMER_3}/reassign", A,
                 json={"district_id": 10, "reason": "Rangpur has no agent yet"})
    assert moved.status_code == 200, moved.text
    assert moved.json()["review_district_id"] == 10
    assert decide(client, AG, FARMER_3, "approve").json()["status"] == "verified"

    assert decide(client, A, FARMER_3, "suspend", prefix="/api/admin").status_code == 422  # reason needed
    suspended = decide(client, A, FARMER_3, "suspend", prefix="/api/admin", message="Documents under investigation")
    assert suspended.json()["status"] == "suspended"
    assert scalar(engine, "SELECT is_verified FROM users WHERE user_id = :u", u=FARMER_3) is False
    assert decide(client, A, FARMER_3, "reinstate", prefix="/api/admin").json()["status"] == "verified"
    # an override (reject a verified account) needs a reason and is audited
    assert decide(client, A, FARMER_3, "reject", prefix="/api/admin").status_code == 422
    assert decide(client, A, FARMER_3, "reject", prefix="/api/admin", message="Duplicate account").status_code == 200
    audited = scalar(engine, "SELECT count(*) FROM finance_audit_log WHERE target_id = :u AND action LIKE 'verification.%'",
                     u=FARMER_3)
    assert audited == 4  # reassign, suspend, reinstate, reject

    stats = call(client, "GET", "/api/admin/verifications/stats", A).json()
    assert stats["individual_total"] == 3 and stats["farm_total"] == 0
    assert stats["by_status"]["rejected"] == 1
    rangpur = next(d for d in stats["districts"] if d["district_id"] == 30)
    assert rangpur["has_agent"] is False
    for token in (AG, F, B):
        assert call(client, "GET", "/api/admin/verifications/stats", token).status_code == 403
    every = call(client, "GET", "/api/admin/verifications", A, params={"district_id": 26}).json()
    assert every["total"] == 1


def test_older_verify_actions_keep_the_status_in_step(api):
    client, engine = api
    assert call(client, "POST", f"/api/district-agents/farmers/{FARMER}/verify", AG).status_code == 200
    assert call(client, "GET", "/api/me/verification", F).json()["status"] == "verified"
    unverified = call(client, "POST", f"/api/admin/users/{FARMER}/verification", A,
                      json={"verified": False, "reason": "Phone number belongs to someone else"})
    assert unverified.status_code == 200, unverified.text
    assert call(client, "GET", "/api/me/verification", F).json()["status"] == "suspended"


def test_an_individual_becomes_a_farm_on_the_same_account(api):
    client, engine = api
    call(client, "POST", f"/api/district-agents/farmers/{FARMER}/verify", AG)
    upgraded = call(client, "POST", "/api/me/verification/upgrade", F,
                    json={"farm": FARM["farm"], "registrations": FARM["registrations"]})
    assert upgraded.status_code == 200, upgraded.text
    body = upgraded.json()
    assert (body["seller_type"], body["status"], body["is_verified"]) == ("farm", "pending", False)
    assert call(client, "POST", "/api/me/verification/upgrade", F, json={"farm": FARM["farm"]}).status_code == 409


# ---------------------------------------------------------------------------
# documents: private, checked, signed
# ---------------------------------------------------------------------------
def test_documents_are_checked_private_and_shown_only_to_the_reviewers(api):
    client, engine = api
    register(client, N2, seller=FARM)
    farm = user_id(engine, "uid-new-2")
    assert upload(client, N2, HTML, "licence.html").status_code == 415
    assert upload(client, N2, PDF_SCRIPT, "cert.pdf").status_code == 422
    photo = upload(client, N2, png(), "farm.png", kind="farm_photo", label="Shed 1")
    assert photo.status_code == 201, photo.text
    pdf = upload(client, N2, PDF, "dls.pdf", kind="certificate")
    assert pdf.status_code == 201
    docs = pdf.json()["documents"]
    assert [d["mime_type"] for d in docs] == ["image/png", "application/pdf"]
    key = scalar(engine, "SELECT storage_key FROM verification_documents WHERE mime_type = 'application/pdf'")
    assert key.startswith("verification/") and "farm" not in key  # random, unguessable key

    # signed links work; a changed signature or a media link never does
    url = docs[1]["url"]
    got = client.get(url)
    assert got.status_code == 200 and got.content == PDF
    assert got.headers["content-disposition"].startswith("attachment")  # PDFs never open inline
    query = parse_qs(urlparse(url).query)
    forged = f"/api/verification/documents/{docs[1]['document_id']}?exp={query['exp'][0]}&sig={'0' * 40}&download=1"
    assert client.get(forged).status_code == 403
    assert client.get(f"/api/media/{docs[1]['document_id']}/file?exp={query['exp'][0]}&sig={query['sig'][0]}").status_code == 403

    agent_docs = call(client, "GET", f"/api/district-agents/verifications/{farm}", AG).json()["documents_list"]
    assert len(agent_docs) == 2
    assert call(client, "GET", f"/api/district-agents/verifications/{farm}", AG2).status_code == 403

    # once verified, nothing more can be added or removed by the applicant
    decide(client, AG, farm, "approve")
    assert upload(client, N2, PDF, "again.pdf").status_code == 409
    assert call(client, "DELETE", f"/api/me/verification/documents/{docs[0]['document_id']}", N2).status_code == 409
    assert call(client, "GET", "/api/me/verification", F3).json()["documents"] == []
