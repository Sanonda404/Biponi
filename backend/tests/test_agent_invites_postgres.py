"""Migration 014: district agents are invited by phone number and linked to their Firebase
phone sign-in when they first sign in; one ACTIVE agent per district, so a paused agent can be
replaced, resumed (if the district is free) or moved. On a REAL throwaway PostgreSQL (opt-in,
BIPONI_PG_TEST_URL). Firebase is never called: sign-ins use the fake tokens of conftest.
"""

from __future__ import annotations

import pytest
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError

from src.main import app
from src.services.agent_provisioning import get_identity_provider
from tests import conftest
from tests.conftest import AGENT_PHONE, phone_claims
from tests.pg_support import requires_postgres
from tests.test_district_agents_postgres import A, AG, B, F, api, call, scalar  # noqa: F401 (fixture)

pytestmark = requires_postgres

INVITED = "+8801311000079"


@pytest.fixture
def no_firebase(api):  # noqa: F811
    """Fails the test if agent creation calls the Firebase Admin SDK at all."""
    calls: list[str] = []

    def provider(phone: str, name: str) -> str:
        calls.append(phone)
        raise AssertionError("Firebase Admin must not be called once migration 014 is applied")

    app.dependency_overrides[get_identity_provider] = lambda: provider
    try:
        yield api, calls
    finally:
        app.dependency_overrides.pop(get_identity_provider, None)


@pytest.fixture
def tokens(monkeypatch):
    def add(name: str, uid: str, phone: str) -> str:
        monkeypatch.setitem(conftest.TOKENS, name, phone_claims(uid, phone))
        return name
    return add


def create(client, token=A, **body):
    payload = {"name": "Rangpur Agent", "phone_number": "01311000079", "district_id": 30, **body}
    return call(client, "POST", "/api/admin/agents", token, json=payload)


def coverage(client):
    return call(client, "GET", "/api/admin/coverage", A).json()


def agent_id_of(engine, district: int) -> str:
    return str(scalar(engine, "SELECT agent_id FROM district_agents WHERE district_id = :d AND is_active", d=district))


def test_an_agent_is_created_without_firebase_and_waits_for_sign_in(no_firebase):
    (client, engine), calls = no_firebase
    done = create(client)
    assert done.status_code == 201, done.text
    agent = done.json()
    assert agent["phone_number"] == INVITED and agent["district_id"] == 30
    assert agent["is_active"] is True and agent["awaiting_sign_in"] is True
    assert calls == []
    assert scalar(engine, "SELECT role || ':' || coalesce(firebase_uid, '-') FROM users WHERE phone = :p", p=INVITED) == "agent:-"
    assert scalar(engine, "SELECT firebase_uid IS NULL FROM district_agents WHERE agent_id = CAST(:a AS uuid)",
                  a=agent["agent_id"]) is True
    assert scalar(engine, "SELECT detail->>'awaiting_first_sign_in' FROM finance_audit_log"
                          " WHERE action = 'agent.create' AND target_id = CAST(:a AS uuid)", a=agent["agent_id"]) == "true"
    rangpur = [d for d in coverage(client)["districts"] if d["district_id"] == 30][0]
    assert rangpur["agent_active"] is True and rangpur["agent_awaiting_sign_in"] is True
    assert coverage(client)["agents_awaiting_sign_in"] == 1


def test_the_first_verified_sign_in_links_the_agent(no_firebase, tokens):
    (client, engine), _ = no_firebase
    agent = create(client).json()
    token = tokens("invited-token", "uid-invited-agent", INVITED)
    # Before signing in the agent cannot use agent pages with someone else's number.
    stranger = tokens("stranger-token", "uid-stranger", "+8801511000099")
    assert call(client, "POST", "/api/auth/session", stranger).json()["status"] == "needs_registration"
    assert scalar(engine, "SELECT firebase_uid IS NULL FROM district_agents WHERE agent_id = CAST(:a AS uuid)",
                  a=agent["agent_id"]) is True

    session = call(client, "POST", "/api/auth/session", token)
    assert session.status_code == 200, session.text
    body = session.json()
    assert body["agent_id"] == agent["agent_id"] and body["awaiting_sign_in"] is False
    assert scalar(engine, "SELECT firebase_uid FROM district_agents WHERE agent_id = CAST(:a AS uuid)",
                  a=agent["agent_id"]) == "uid-invited-agent"
    assert scalar(engine, "SELECT firebase_uid FROM users WHERE phone = :p", p=INVITED) == "uid-invited-agent"
    # Signing in again changes nothing; the agent's own pages work.
    assert call(client, "POST", "/api/auth/session", token).json()["agent_id"] == agent["agent_id"]
    me = call(client, "GET", "/api/district-agents/me", token)
    assert me.status_code == 200 and me.json()["district_id"] == 30
    assert call(client, "GET", "/api/district-agents/listings/pending", token).status_code == 200


def test_an_invitation_cannot_be_claimed_by_another_accounts_sign_in(no_firebase, tokens):
    (client, engine), _ = no_firebase
    agent = create(client).json()
    # A sign-in that already belongs to the farmer (uid-farmer) arriving with the invited number.
    clash = tokens("clash-token", "uid-farmer", INVITED)
    assert call(client, "POST", "/api/auth/session", clash).status_code == 409
    assert scalar(engine, "SELECT firebase_uid IS NULL FROM district_agents WHERE agent_id = CAST(:a AS uuid)",
                  a=agent["agent_id"]) is True
    assert scalar(engine, "SELECT firebase_uid FROM users WHERE phone = :p", p=INVITED) is None


def test_creation_refuses_bad_or_duplicate_details(no_firebase):
    (client, engine), calls = no_firebase
    assert create(client, phone_number="12345").status_code == 422
    assert create(client, district_id=999).status_code == 422
    busy = create(client, district_id=10)  # Bogura has an active agent
    assert busy.status_code == 409 and "active district agent" in busy.json()["detail"]
    assert create(client, phone_number=AGENT_PHONE).status_code == 409  # already an agent
    farmer = create(client, phone_number="+8801711000001")
    assert farmer.status_code == 409 and "farmer account" in farmer.json()["detail"]
    for token in (None, F, B, AG):
        assert create(client, token=token).status_code in (401, 403)
    assert create(client).status_code == 201
    assert create(client, district_id=26).status_code == 409  # same number again
    assert calls == []
    assert scalar(engine, "SELECT count(*) FROM users WHERE phone = :p", p=INVITED) == 1


def test_a_paused_agent_can_be_replaced_resumed_only_when_free_and_moved(no_firebase):
    (client, engine), _ = no_firebase
    bogura = agent_id_of(engine, 10)
    paused = call(client, "POST", f"/api/admin/agents/{bogura}/active", A, json={"active": False, "reason": "On leave"})
    assert paused.status_code == 200, paused.text
    # The district is free for a new agent; the paused one keeps their row.
    replacement = create(client, district_id=10)
    assert replacement.status_code == 201, replacement.text
    rows = coverage(client)
    shown = [d for d in rows["districts"] if d["district_id"] == 10][0]
    assert shown["agent_id"] == replacement.json()["agent_id"] and shown["agent_active"] is True
    assert {a["agent_id"] for a in rows["agents"] if a["district_id"] == 10} == {bogura, replacement.json()["agent_id"]}
    # Two active agents in one district are refused, by the API and by the database.
    resumed = call(client, "POST", f"/api/admin/agents/{bogura}/active", A, json={"active": True, "reason": "Back"})
    assert resumed.status_code == 409 and "already has an active district agent" in resumed.json()["detail"]
    with pytest.raises(IntegrityError):
        with engine.begin() as conn:
            conn.execute(text("UPDATE district_agents SET is_active = true WHERE agent_id = CAST(:a AS uuid)"),
                         {"a": bogura})
    # Moving: not to a district with an active agent, not to the same district.
    assert call(client, "POST", f"/api/admin/agents/{bogura}/district", A,
                json={"district_id": 26, "reason": "Cover Dhaka"}).status_code == 200  # paused: allowed
    dhaka = agent_id_of(engine, 26)
    to_busy = call(client, "POST", f"/api/admin/agents/{dhaka}/district", A,
                   json={"district_id": 10, "reason": "Swap"})
    assert to_busy.status_code == 409
    assert call(client, "POST", f"/api/admin/agents/{dhaka}/district", A,
                json={"district_id": 26, "reason": "Same"}).status_code == 409
    moved = call(client, "POST", f"/api/admin/agents/{dhaka}/district", A, json={"district_id": 30, "reason": "Rangpur"})
    assert moved.status_code == 200, moved.text
    assert scalar(engine, "SELECT district_id FROM district_agents WHERE agent_id = CAST(:a AS uuid)", a=dhaka) == 30
    assert scalar(engine, "SELECT detail->'previous'->>'district_id' FROM finance_audit_log"
                          " WHERE action = 'agent.move' AND target_id = CAST(:a AS uuid)", a=dhaka) == "26"
    # Only administrators manage agents.
    assert call(client, "POST", f"/api/admin/agents/{dhaka}/district", AG,
                json={"district_id": 26, "reason": "Back"}).status_code == 403


def test_a_paused_agent_signs_in_but_cannot_act(no_firebase):
    (client, engine), _ = no_firebase
    bogura = agent_id_of(engine, 10)
    call(client, "POST", f"/api/admin/agents/{bogura}/active", A, json={"active": False, "reason": "On leave"})
    session = call(client, "POST", "/api/auth/session", AG)
    assert session.status_code == 200 and session.json()["is_active"] is False
    assert call(client, "GET", "/api/district-agents/listings/pending", AG).status_code == 403
