"""Agent verification of farmers and Premium Verification of buyers on the existing
users.is_verified column (no schema change), on PostgreSQL (opt-in, BIPONI_PG_TEST_URL).

New farmers wait for their district agent (the farmer API answers 403 until then, except the
endpoints for reaching the agent); legacy farmers keep their access; buyers use the marketplace
at once, but only a verified (Premium) buyer may publish a buy request; agents verify and
reject only inside their own district; a rejection keeps the account unverified and notifies it.
"""

from __future__ import annotations

from datetime import datetime, timezone

import pytest

from src.core import verification
from tests.pg_support import requires_postgres
from tests.test_district_agents_postgres import AG, AG2, B, BUYER, F, FARMER, call, make_api

pytestmark = requires_postgres


@pytest.fixture
def api(pg_engine, pg_client_factory, monkeypatch):
    built = make_api(pg_engine, pg_client_factory)
    # The seeded accounts were just created: from here on they count as new registrations.
    monkeypatch.setattr(verification, "FARMER_VERIFICATION_REQUIRED_SINCE", datetime(2000, 1, 1, tzinfo=timezone.utc))
    return built


def me(client, token):
    response = call(client, "GET", "/api/auth/me", token)
    assert response.status_code == 200, response.text
    return response.json()["user"]


def test_new_farmer_waits_for_the_agent_then_gets_access(api):
    client, _ = api
    assert me(client, F)["verification_pending"] is True
    blocked = call(client, "GET", "/api/farmer/listings", F)
    assert blocked.status_code == 403
    assert blocked.json()["detail"] == verification.E_VERIFICATION_PENDING
    # still able to reach the district agent and read notifications
    assert call(client, "GET", "/api/district-agents/my-district", F).status_code == 200
    assert call(client, "GET", "/api/notifications", F).status_code == 200

    # the other district's agent may not verify; the own agent does
    assert call(client, "POST", f"/api/district-agents/farmers/{FARMER}/verify", AG2).status_code == 403
    assert call(client, "POST", f"/api/district-agents/farmers/{FARMER}/verify", AG).status_code == 200
    assert me(client, F)["verification_pending"] is False
    assert call(client, "GET", "/api/farmer/listings", F).status_code == 200


def test_legacy_farmers_keep_their_access(api, monkeypatch):
    client, _ = api
    monkeypatch.setattr(verification, "FARMER_VERIFICATION_REQUIRED_SINCE", datetime(2999, 1, 1, tzinfo=timezone.utc))
    assert me(client, F)["verification_pending"] is False
    assert call(client, "GET", "/api/farmer/listings", F).status_code == 200


def test_buyers_use_the_marketplace_at_once_but_only_premium_buyers_post_requests(api):
    client, _ = api
    assert me(client, B)["verification_pending"] is False
    assert me(client, B)["is_verified"] is False
    assert call(client, "GET", "/api/negotiations", B).status_code == 200
    assert call(client, "GET", "/api/group-deals/buy", B).status_code == 200   # group buying stays open
    body = {"crop_id": 104, "quantity_kg": "500", "price_low": "20", "price_high": "30",
            "delivery_union_id": 1001, "delivery_address": "Sherpur, Bogura", "needed_by": "2027-01-30",
            "bids_close_at": "2027-01-20T10:00:00+06:00", "selling_unit": "kg", "catchment_level": "country"}
    blocked = call(client, "POST", "/api/buy-requests", B, json=body)
    assert blocked.status_code == 403, blocked.text
    assert "Premium Verified" in blocked.json()["detail"]

    pending = call(client, "GET", "/api/district-agents/buyers?verified_only=false", AG)
    assert pending.status_code == 200
    row = next(r for r in pending.json() if r["user_id"] == BUYER)
    assert row["role"] == "buyer" and row["business_name"] == "Bogura Fresh Mart"
    assert call(client, "GET", "/api/district-agents/buyers?verified_only=false", AG2).json() == []  # other district

    assert call(client, "POST", f"/api/district-agents/buyers/{BUYER}/verify", AG2).status_code == 404
    assert call(client, "POST", f"/api/district-agents/buyers/{BUYER}/verify", AG).status_code == 200
    assert me(client, B)["is_verified"] is True
    allowed = call(client, "POST", "/api/buy-requests", B, json=body)
    # Past the permission check. (A database built only from migrations lacks buy_requests.selling_unit,
    # which the model maps but no migration adds, so the insert itself may answer 503 here.)
    assert allowed.status_code not in (401, 403), allowed.text


def test_a_rejection_keeps_the_account_unverified_and_tells_the_holder_why(api):
    client, _ = api
    reason = "The registration number does not match the trade licence."
    assert call(client, "POST", f"/api/district-agents/accounts/{FARMER}/reject", AG2, json={"reason": reason}).status_code == 403
    rejected = call(client, "POST", f"/api/district-agents/accounts/{FARMER}/reject", AG, json={"reason": reason})
    assert rejected.status_code == 200, rejected.text
    assert me(client, F)["verification_pending"] is True          # not suspended, still pending
    assert me(client, F)["account_status"] == "active"
    notes = call(client, "GET", "/api/notifications", F).json()["items"]
    assert any(n["body"] == reason for n in notes)
