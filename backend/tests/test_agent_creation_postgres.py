"""Administrators create district agents from a name, phone number and district (17 Dec), on a REAL
throwaway PostgreSQL (opt-in, BIPONI_PG_TEST_URL). Firebase is never called: the identity
provider (find or create the phone-number user) is replaced by a fake.

These run on a database BEFORE migration 014, where creating an agent still needs a Firebase
UID up front (firebase_uid NOT NULL). From 014 on, agents are invited by phone number and
linked on their first sign-in: see test_agent_invites_postgres.py.
"""

from __future__ import annotations

import pytest

from src.main import app
from src.services.agent_provisioning import IdentityUnavailable, get_identity_provider, normalise_phone
from tests.pg_support import requires_postgres
from tests.test_district_agents_postgres import A, AG, B, F, call, make_api, scalar

pytestmark = requires_postgres


class FakeFirebase:
    def __init__(self):
        self.users: dict[str, str] = {"+8801711000111": "uid-existing-firebase"}
        self.calls: list[str] = []
        self.down = False

    def __call__(self, phone: str, name: str) -> str:
        self.calls.append(phone)
        if self.down:
            raise IdentityUnavailable("down")
        return self.users.setdefault(phone, f"uid-new-{len(self.users)}")


@pytest.fixture
def firebase(pg_engine, pg_client_factory):
    api = make_api(pg_engine, pg_client_factory, apply_handover_migration=False)
    fake = FakeFirebase()
    app.dependency_overrides[get_identity_provider] = lambda: fake
    try:
        yield api, fake
    finally:
        app.dependency_overrides.pop(get_identity_provider, None)


def create(client, token=A, **body):
    payload = {"name": "Rangpur Agent", "phone_number": "01311000079", "district_id": 30, **body}
    return call(client, "POST", "/api/admin/agents", token, json=payload)


def test_admin_creates_an_agent_with_account_and_sign_in(firebase):
    (client, engine), fake = firebase
    done = create(client)
    assert done.status_code == 201, done.text
    agent = done.json()
    assert agent["district_id"] == 30 and agent["phone_number"] == "+8801311000079" and agent["is_active"] is True
    assert fake.calls == ["+8801311000079"]
    row = scalar(engine, "SELECT role || ':' || firebase_uid FROM users WHERE phone = '+8801311000079'")
    assert row.startswith("agent:uid-new-")
    assert scalar(engine, "SELECT count(*) FROM district_agents WHERE district_id = 30 AND user_id IS NOT NULL") == 1
    assert scalar(engine, "SELECT count(*) FROM finance_audit_log WHERE action = 'agent.create'"
                          " AND target_id = CAST(:a AS uuid)", a=agent["agent_id"]) == 1
    # The coverage view now shows the district's agent.
    coverage = call(client, "GET", "/api/admin/coverage", A).json()
    rangpur = [d for d in coverage["districts"] if d["district_id"] == 30][0]
    assert rangpur["agent_phone"] == "+8801311000079" and rangpur["agent_active"] is True


def test_an_existing_firebase_phone_user_is_reused(firebase):
    (client, engine), fake = firebase
    done = create(client, phone_number="+8801711000111")
    assert done.status_code == 201, done.text
    assert scalar(engine, "SELECT firebase_uid FROM district_agents WHERE district_id = 30") == "uid-existing-firebase"


def test_only_administrators_create_agents(firebase):
    (client, engine), fake = firebase
    assert create(client, token=None).status_code == 401
    for token in (F, B, AG):
        assert create(client, token=token).status_code == 403, token
    assert fake.calls == [] and scalar(engine, "SELECT count(*) FROM district_agents WHERE district_id = 30") == 0


def test_bad_or_duplicate_details_are_refused(firebase):
    (client, engine), fake = firebase
    assert create(client, phone_number="12345").status_code == 422
    assert create(client, phone_number="+14155550100").status_code == 422  # not Bangladeshi
    assert create(client, district_id=999).status_code == 422
    assert create(client, district_id=10).status_code == 409  # Bogura already has an agent
    taken = create(client, phone_number="+8801311000077")  # the Bogura agent's number
    assert taken.status_code == 409
    # A farmer's or buyer's number is never turned into an agent.
    farmer = create(client, phone_number="+8801711000001")
    assert farmer.status_code == 409 and "farmer account" in farmer.json()["detail"]
    assert scalar(engine, "SELECT role FROM users WHERE phone = '+8801711000001'") == "farmer"
    assert create(client, name="X").status_code == 422
    assert create(client, extra="field").status_code == 422
    assert fake.calls == []  # nothing reached Firebase
    assert create(client).status_code == 201
    assert create(client, district_id=26).status_code == 409  # same phone again


def test_firebase_down_creates_nothing(firebase):
    (client, engine), fake = firebase
    fake.down = True
    down = create(client)
    assert down.status_code == 503 and "Firebase" in down.json()["detail"]
    assert scalar(engine, "SELECT count(*) FROM users WHERE phone = '+8801311000079'") == 0
    assert scalar(engine, "SELECT count(*) FROM district_agents WHERE district_id = 30") == 0


def test_a_firebase_uid_of_another_account_is_refused(firebase):
    (client, engine), fake = firebase
    fake.users["+8801311000079"] = "uid-farmer"  # Firebase answers with the farmer's sign-in
    clash = create(client)
    assert clash.status_code == 409
    assert scalar(engine, "SELECT count(*) FROM district_agents WHERE district_id = 30") == 0


def test_phone_numbers_are_normalised():
    assert normalise_phone("01711-000111") == "+8801711000111"
    assert normalise_phone("8801711000111") == "+8801711000111"
    assert normalise_phone("+8801711000111") == "+8801711000111"
