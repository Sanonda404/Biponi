"""Marketplace access rules (always run, SQLite).

Role checks happen before any listing query, so they need no listing tables. Listing
data behaviour is covered by tests/test_marketplace_postgres.py.
"""

import pytest

from src.routers.listing_router import MARKETPLACE_ROLES
from src.schemas.enums import UserRole
from tests.conftest import DRIVER_PHONE, FARMER_PHONE, bearer
from tests.test_auth import seed_user

LISTING_ID = "a0000000-0000-0000-0000-000000000001"
ENDPOINTS = ["/api/listings", f"/api/listings/{LISTING_ID}"]


def test_only_buyers_may_browse():
    assert MARKETPLACE_ROLES == (UserRole.BUYER,)


@pytest.mark.parametrize("path", ENDPOINTS)
def test_missing_and_invalid_tokens(client, path):
    assert client.get(path).status_code == 401
    assert client.get(path, headers=bearer("garbage-token")).status_code == 401
    assert client.get(path, headers=bearer("expired-token")).status_code == 401


@pytest.mark.parametrize("path", ENDPOINTS)
def test_unregistered_phone_is_refused(client, path):
    response = client.get(path, headers=bearer("new-token"))
    assert response.status_code == 403
    assert response.json()["detail"] == "Registration required."


@pytest.mark.parametrize("path", ENDPOINTS)
@pytest.mark.parametrize(
    "token, uid, phone, role",
    [
        ("farmer-token", "uid-farmer", FARMER_PHONE, UserRole.FARMER),
        ("driver-token", "uid-driver", DRIVER_PHONE, UserRole.DRIVER),
    ],
)
def test_farmers_and_drivers_are_refused(client, db_session, path, token, uid, phone, role):
    seed_user(db_session, phone=phone, role=role, firebase_uid=uid)
    response = client.get(path, headers=bearer(token))
    assert response.status_code == 403
    assert response.json()["detail"] == "You do not have permission to perform this action."


def test_client_supplied_role_is_ignored(client, db_session):
    seed_user(db_session, phone=FARMER_PHONE, firebase_uid="uid-farmer")
    response = client.get("/api/listings", params={"role": "buyer"}, headers={**bearer("farmer-token"), "X-Role": "buyer"})
    assert response.status_code == 403


def test_locations_require_a_registered_user(client):
    assert client.get("/api/locations").status_code == 401
    assert client.get("/api/locations", headers=bearer("new-token")).status_code == 403
