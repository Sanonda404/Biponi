import logging
import uuid
from decimal import Decimal

import pytest
from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import func, select

import src.core.security as security
from src.core.database import get_db
from src.core.firebase import FirebaseConfigurationError
from src.core.security import require_roles
from src.models.models import BuyerProfile, DriverProfile, FarmerProfile, User
from src.schemas.enums import UserRole
from src.schemas.user import FarmerRegistration, FirebaseIdentity
from src.services import user_services
from tests.conftest import (
    BUYER_PHONE,
    DRIVER_PHONE,
    FARMER_PHONE,
    LEGACY_PHONE,
    NEW_PHONE,
    TestingSessionLocal,
    bearer,
)


# ---------------------------------------------------------------------------
# helpers
# ---------------------------------------------------------------------------
def seed_user(db, *, phone, role=UserRole.FARMER, firebase_uid=None, name="Seeded User", with_profile=True):
    user = User(
        user_id=uuid.uuid4(),
        phone=phone,
        firebase_uid=firebase_uid,
        full_name=name,
        role=role,
    )
    db.add(user)
    db.flush()
    if with_profile:
        model = {UserRole.FARMER: FarmerProfile, UserRole.BUYER: BuyerProfile, UserRole.DRIVER: DriverProfile}.get(role)
        if model is not None:
            db.add(model(user_id=user.user_id))
    db.commit()
    return user


def register(client, token="new-token", **overrides):
    body = {"role": "farmer", "full_name": "Rahima Khatun", "preferred_language": "bn", "upazila_id": 1}
    body.update(overrides)
    return client.post("/api/auth/register", json=body, headers=bearer(token))


def count(db, model):
    return db.scalar(select(func.count()).select_from(model))


# ---------------------------------------------------------------------------
# 1-4: token verification
# ---------------------------------------------------------------------------
def test_valid_token_for_new_phone_needs_registration(client, fake_verifier):
    response = client.post("/api/auth/session", headers=bearer("new-token"))
    assert response.status_code == 200
    assert response.json() == {
        "status": "needs_registration",
        "phone": NEW_PHONE,
        "user": None,
        "profile": None,
        "address": None,
    }
    assert fake_verifier.calls[0] == {"check_revoked": False, "clock_skew_seconds": 10}


def test_invalid_token_is_rejected(client):
    response = client.post("/api/auth/session", headers=bearer("garbage"))
    assert response.status_code == 401
    assert response.json()["detail"] == "Invalid authentication token."
    assert response.headers["www-authenticate"] == "Bearer"


def test_expired_token_is_rejected(client):
    response = client.post("/api/auth/session", headers=bearer("expired-token"))
    assert response.status_code == 401
    assert "expired" in response.json()["detail"]


def test_revoked_token_is_rejected(client):
    response = client.get("/api/auth/me", headers=bearer("revoked-token"))
    assert response.status_code == 401
    assert "revoked" in response.json()["detail"]


def test_disabled_firebase_user_is_forbidden(client):
    assert client.post("/api/auth/session", headers=bearer("disabled-token")).status_code == 403


@pytest.mark.parametrize(
    "headers",
    [{}, {"Authorization": ""}, {"Authorization": "Bearer "}, {"Authorization": "Basic Zm9vOmJhcg=="}],
)
def test_missing_or_malformed_authorization_header(client, headers):
    response = client.post("/api/auth/session", headers=headers)
    assert response.status_code == 401
    assert response.json()["detail"] == "Not authenticated."


@pytest.mark.parametrize("token", ["email-token", "custom-phone-token"])
def test_non_phone_sign_in_is_rejected(client, db_session, token):
    response = client.post("/api/auth/session", headers=bearer(token))
    assert response.status_code == 401
    assert response.json()["detail"] == "Phone number sign-in is required."
    assert count(db_session, User) == 0


def test_non_bangladeshi_phone_is_forbidden(client):
    response = client.post("/api/auth/session", headers=bearer("foreign-token"))
    assert response.status_code == 403


def test_certificate_outage_returns_503(client):
    response = client.post("/api/auth/session", headers=bearer("cert-outage-token"))
    assert response.status_code == 503


def test_unconfigured_firebase_returns_503(client, monkeypatch):
    def not_configured():
        raise FirebaseConfigurationError("FIREBASE_PROJECT_ID is not set.")

    monkeypatch.setattr(security, "get_firebase_app", not_configured)
    response = client.post("/api/auth/session", headers=bearer("farmer-token"))
    assert response.status_code == 503


def test_tokens_are_never_logged(client, caplog):
    caplog.set_level(logging.DEBUG)
    client.post("/api/auth/session", headers=bearer("cert-outage-token"))
    client.post("/api/auth/session", headers=bearer("garbage"))
    assert "cert-outage-token" not in caplog.text
    assert "garbage" not in caplog.text


# ---------------------------------------------------------------------------
# 5: existing users, account linking and conflicts
# ---------------------------------------------------------------------------
def test_existing_user_login_returns_user_and_profile(client, db_session):
    seed_user(db_session, phone=FARMER_PHONE, firebase_uid="uid-farmer", name="Rahim Uddin")
    response = client.post("/api/auth/session", headers=bearer("farmer-token"))
    assert response.status_code == 200
    data = response.json()
    assert data["status"] == "registered"
    assert data["user"]["full_name"] == "Rahim Uddin"
    assert data["user"]["role"] == "farmer"
    assert "firebase_uid" not in data["user"]
    # Migration 017 adds the seller type, farm name / type and verification status.
    assert set(data["profile"]) == {"user_id", "land_size_decimal", "main_crops", "uses_informal_credit",
                                    "seller_type", "farm_name", "farm_type", "verification_status"}
    assert data["profile"]["seller_type"] == "individual" and data["profile"]["verification_status"] == "pending"


def test_legacy_user_is_linked_by_verified_phone(client, db_session):
    legacy = seed_user(db_session, phone=LEGACY_PHONE, firebase_uid=None, name="SMS Farmer")
    response = client.post("/api/auth/session", headers=bearer("legacy-token"))
    assert response.status_code == 200
    assert response.json()["user"]["user_id"] == str(legacy.user_id)

    db_session.expire_all()
    assert db_session.get(User, legacy.user_id).firebase_uid == "uid-legacy"
    assert count(db_session, User) == 1  # linked, not duplicated

    # Second sign-in is idempotent.
    assert client.post("/api/auth/session", headers=bearer("legacy-token")).status_code == 200
    assert count(db_session, User) == 1


def test_phone_linked_to_another_firebase_uid_is_a_conflict(client, db_session):
    other = seed_user(db_session, phone=LEGACY_PHONE, firebase_uid="uid-someone-else")
    response = client.post("/api/auth/session", headers=bearer("legacy-token"))
    assert response.status_code == 409

    db_session.expire_all()
    assert db_session.get(User, other.user_id).firebase_uid == "uid-someone-else"  # never transferred
    assert register(client, token="legacy-token").status_code == 409


def test_firebase_phone_change_is_synced(client, db_session):
    user = seed_user(db_session, phone="+8801700000099", firebase_uid="uid-farmer")
    response = client.post("/api/auth/session", headers=bearer("farmer-token"))
    assert response.status_code == 200
    assert response.json()["phone"] == FARMER_PHONE
    db_session.expire_all()
    assert db_session.get(User, user.user_id).phone == FARMER_PHONE


# ---------------------------------------------------------------------------
# 6-8: registration
# ---------------------------------------------------------------------------
def test_new_user_registration_creates_user_and_profile_atomically(client, db_session):
    response = register(
        client,
        union_id=101,
        profile={"land_size_decimal": "45.50", "main_crops": [" Rice ", "Potato"], "uses_informal_credit": True},
    )
    assert response.status_code == 201, response.text
    data = response.json()
    assert data["user"]["phone"] == NEW_PHONE  # from the verified token
    assert data["user"]["role"] == "farmer"
    assert data["user"]["union_id"] == 101
    assert data["user"]["is_verified"] is False
    assert data["profile"]["main_crops"] == ["Rice", "Potato"]
    assert Decimal(data["profile"]["land_size_decimal"]) == Decimal("45.50")

    user = db_session.scalar(select(User).where(User.phone == NEW_PHONE))
    assert user.firebase_uid == "uid-new"
    assert db_session.get(FarmerProfile, user.user_id) is not None

    session = client.post("/api/auth/session", headers=bearer("new-token")).json()
    assert session["status"] == "registered"


@pytest.mark.parametrize(
    "role, profile, key",
    [
        ("buyer", {"business_name": "Dhaka Fresh Mart", "buyer_type": "retailer"}, "business_name"),
        ("driver", {"license_no": "DK-123", "vehicle_type": "pickup", "capacity_kg": 1500}, "license_no"),
    ],
)
def test_buyer_and_driver_registration(client, role, profile, key):
    response = register(client, role=role, profile=profile)
    assert response.status_code == 201, response.text
    assert response.json()["user"]["role"] == role
    assert response.json()["profile"][key] == profile[key]


@pytest.mark.parametrize(
    "extra",
    [
        {"phone": "+8801999999999"},
        {"firebase_uid": "uid-forged"},
        {"user_id": str(uuid.uuid4())},
        {"is_verified": True},
        {"avg_rating": 5},
    ],
)
def test_registration_rejects_client_supplied_identity_fields(client, db_session, extra):
    assert register(client, **extra).status_code == 422
    assert count(db_session, User) == 0


def test_registration_rejects_profile_user_id(client, db_session):
    response = register(client, profile={"user_id": str(uuid.uuid4())})
    assert response.status_code == 422
    assert count(db_session, User) == 0


def test_duplicate_registration_is_rejected(client, db_session):
    assert register(client).status_code == 201
    second = register(client, full_name="Someone Else", role="buyer")
    assert second.status_code == 409
    assert second.json()["detail"] == "This account is already registered."
    assert count(db_session, User) == 1
    assert count(db_session, BuyerProfile) == 0


def test_concurrent_duplicate_registration_rolls_back(db_session, monkeypatch):
    """Simulate the race: both requests pass the pre-check, the second hits the
    unique constraint on commit and must roll back cleanly with 409."""
    seed_user(db_session, phone=NEW_PHONE, firebase_uid="uid-new")
    monkeypatch.setattr(user_services, "resolve_user_from_claims", lambda db, identity: None)

    db = TestingSessionLocal()
    payload = FarmerRegistration(role=UserRole.FARMER, full_name="Racer", upazila_id=1)
    with pytest.raises(Exception) as caught:
        user_services.register_user(db, FirebaseIdentity(uid="uid-new", phone=NEW_PHONE), payload)
    assert getattr(caught.value, "status_code", None) == 409
    db.close()
    assert count(db_session, User) == 1
    assert count(db_session, FarmerProfile) == 1


@pytest.mark.parametrize("role", ["admin", "agent", "superuser"])
def test_restricted_role_registration_is_rejected(client, db_session, role):
    assert register(client, role=role).status_code == 422
    assert count(db_session, User) == 0


def test_registration_with_unknown_union_is_rejected(client, db_session):
    response = register(client, union_id=999999)
    assert response.status_code == 422
    assert response.json()["detail"] == "Unknown union. Please choose your location again."
    assert count(db_session, User) == 0


def test_registration_with_mismatched_profile_fields_is_rejected(client, db_session):
    response = register(client, role="farmer", profile={"business_name": "Not a farm field"})
    assert response.status_code == 422
    assert count(db_session, User) == 0


def test_duplicate_driver_licence_is_a_conflict(client, db_session):
    assert register(client, role="driver", profile={"license_no": "DK-1"}).status_code == 201
    response = register(client, token="new-token-2", role="driver", profile={"license_no": "DK-1"})
    assert response.status_code == 409
    assert "licence" in response.json()["detail"]
    assert count(db_session, User) == 1


def test_blank_driver_identifiers_do_not_collide(client):
    profile = {"license_no": "  ", "vehicle_reg_no": ""}
    assert register(client, role="driver", profile=profile).status_code == 201
    second = register(client, token="new-token-2", role="driver", profile=profile)
    assert second.status_code == 201
    assert second.json()["profile"]["license_no"] is None


# ---------------------------------------------------------------------------
# 9: account updates cannot change protected fields
# ---------------------------------------------------------------------------
@pytest.mark.parametrize(
    "change",
    [
        {"role": "admin"},
        {"role": "buyer"},
        {"phone": "+8801999999999"},
        {"firebase_uid": "uid-forged"},
        {"is_verified": True},
        {"avg_rating": 5},
    ],
)
def test_protected_fields_cannot_be_modified(client, db_session, change):
    user = seed_user(db_session, phone=FARMER_PHONE, firebase_uid="uid-farmer")
    response = client.patch("/api/auth/me", json=change, headers=bearer("farmer-token"))
    assert response.status_code == 422

    db_session.expire_all()
    stored = db_session.get(User, user.user_id)
    assert stored.role == UserRole.FARMER
    assert stored.phone == FARMER_PHONE
    assert stored.firebase_uid == "uid-farmer"
    assert stored.is_verified is False


def test_allowed_account_fields_can_be_updated(client, db_session):
    seed_user(db_session, phone=FARMER_PHONE, firebase_uid="uid-farmer")
    response = client.patch(
        "/api/auth/me",
        json={"full_name": "  Rahim Uddin  ", "preferred_language": "en", "union_id": 101},
        headers=bearer("farmer-token"),
    )
    assert response.status_code == 200
    user = response.json()["user"]
    assert (user["full_name"], user["preferred_language"], user["union_id"]) == ("Rahim Uddin", "en", 101)
    assert user["role"] == "farmer"


def test_full_name_cannot_be_cleared(client, db_session):
    seed_user(db_session, phone=FARMER_PHONE, firebase_uid="uid-farmer")
    response = client.patch("/api/auth/me", json={"full_name": None}, headers=bearer("farmer-token"))
    assert response.status_code == 422


# ---------------------------------------------------------------------------
# 10-11: profile access is limited to the user's own role
# ---------------------------------------------------------------------------
def test_farmer_profile_access(client, db_session):
    user = seed_user(db_session, phone=FARMER_PHONE, firebase_uid="uid-farmer")

    ok = client.put(
        "/api/auth/me/profile",
        json={"land_size_decimal": 30, "main_crops": ["Jute"]},
        headers=bearer("farmer-token"),
    )
    assert ok.status_code == 200, ok.text
    assert ok.json()["profile"]["main_crops"] == ["Jute"]

    wrong_role = client.put(
        "/api/auth/me/profile", json={"business_name": "Shop"}, headers=bearer("farmer-token")
    )
    assert wrong_role.status_code == 422

    forged_owner = client.put(
        "/api/auth/me/profile", json={"user_id": str(uuid.uuid4())}, headers=bearer("farmer-token")
    )
    assert forged_owner.status_code == 422

    assert count(db_session, BuyerProfile) == 0
    me = client.get("/api/auth/me", headers=bearer("farmer-token")).json()
    assert me["profile"]["user_id"] == str(user.user_id)


def test_buyer_profile_access(client, db_session):
    seed_user(db_session, phone=BUYER_PHONE, firebase_uid="uid-buyer", role=UserRole.BUYER)

    ok = client.put(
        "/api/auth/me/profile",
        json={"business_name": "Karwan Traders", "buyer_type": "wholesaler"},
        headers=bearer("buyer-token"),
    )
    assert ok.status_code == 200, ok.text
    assert ok.json()["profile"]["business_name"] == "Karwan Traders"

    farmer_field = client.put(
        "/api/auth/me/profile", json={"land_size_decimal": 10}, headers=bearer("buyer-token")
    )
    assert farmer_field.status_code == 422
    assert count(db_session, FarmerProfile) == 0


def test_driver_profile_created_when_missing(client, db_session):
    seed_user(db_session, phone=DRIVER_PHONE, firebase_uid="uid-driver", role=UserRole.DRIVER, with_profile=False)
    response = client.put(
        "/api/auth/me/profile",
        json={"vehicle_type": "truck", "capacity_kg": "3000.00", "is_available": False},
        headers=bearer("driver-token"),
    )
    assert response.status_code == 200, response.text
    assert response.json()["profile"]["vehicle_type"] == "truck"
    assert count(db_session, DriverProfile) == 1


def test_agent_has_no_self_service_profile(client, db_session):
    seed_user(db_session, phone=FARMER_PHONE, firebase_uid="uid-farmer", role=UserRole.AGENT)
    response = client.put("/api/auth/me/profile", json={}, headers=bearer("farmer-token"))
    assert response.status_code == 403
    me = client.get("/api/auth/me", headers=bearer("farmer-token")).json()
    assert me["user"]["role"] == "agent" and me["profile"] is None


# ---------------------------------------------------------------------------
# 12-14: protected routes, logout, register -> access
# ---------------------------------------------------------------------------
def test_unauthenticated_protected_route(client):
    assert client.get("/api/auth/me").status_code == 401
    assert client.patch("/api/auth/me", json={}).status_code == 401
    assert client.put("/api/auth/me/profile", json={}).status_code == 401


def test_signed_in_but_unregistered_user_is_forbidden(client):
    response = client.get("/api/auth/me", headers=bearer("new-token"))
    assert response.status_code == 403
    assert response.json()["detail"] == "Registration required."


def test_after_logout_old_session_is_rejected(client, db_session):
    """Logout is client-side (Firebase signOut). A token that Firebase has revoked, or
    no token at all, no longer reaches protected routes."""
    seed_user(db_session, phone=FARMER_PHONE, firebase_uid="uid-farmer")
    assert client.get("/api/auth/me", headers=bearer("farmer-token")).status_code == 200
    assert client.get("/api/auth/me").status_code == 401
    assert client.get("/api/auth/me", headers=bearer("revoked-token")).status_code == 401


def _role_protected_app():
    """A stand-in marketplace endpoint guarded by require_roles(farmer)."""
    test_app = FastAPI()

    @test_app.get("/farmer-only")
    def farmer_only(user: User = Depends(require_roles(UserRole.FARMER))):
        return {"user_id": str(user.user_id)}

    def override_get_db():
        session = TestingSessionLocal()
        try:
            yield session
        finally:
            session.close()

    test_app.dependency_overrides[get_db] = override_get_db
    return TestClient(test_app)


def test_registration_followed_by_role_protected_access(client, db_session):
    guarded = _role_protected_app()
    assert guarded.get("/farmer-only", headers=bearer("new-token")).status_code == 403  # not registered

    created = register(client)
    assert created.status_code == 201
    me = client.get("/api/auth/me", headers=bearer("new-token"))
    assert me.status_code == 200

    allowed = guarded.get("/farmer-only", headers=bearer("new-token"))
    assert allowed.status_code == 200
    assert allowed.json()["user_id"] == created.json()["user"]["user_id"]

    assert register(client, token="new-token-2", role="buyer").status_code == 201
    denied = guarded.get("/farmer-only", headers=bearer("new-token-2"))
    assert denied.status_code == 403
    assert guarded.get("/farmer-only").status_code == 401


def test_require_roles_needs_roles():
    with pytest.raises(ValueError):
        require_roles()


# ---------------------------------------------------------------------------
# CORS
# ---------------------------------------------------------------------------
@pytest.mark.parametrize("origin", ["http://localhost:5173", "https://biponi-phi.vercel.app"])
def test_cors_allows_configured_origins(client, origin):
    response = client.options(
        "/api/auth/session",
        headers={"Origin": origin, "Access-Control-Request-Method": "POST",
                 "Access-Control-Request-Headers": "authorization,content-type"},
    )
    assert response.status_code == 200
    assert response.headers["access-control-allow-origin"] == origin
    assert "access-control-allow-credentials" not in response.headers


def test_cors_rejects_unknown_origin(client):
    response = client.options(
        "/api/auth/session",
        headers={"Origin": "https://evil.example", "Access-Control-Request-Method": "POST"},
    )
    assert "access-control-allow-origin" not in response.headers


def test_health_still_public(client):
    assert client.get("/health").json() == {"status": "ok"}


# ---------------------------------------------------------------------------
# Real Firebase Admin SDK (not mocked), no service account and no ADC.
# Regression: firebase-admin resolves Application Default Credentials eagerly, so
# without a verification-only credential every token check failed with 503.
# ---------------------------------------------------------------------------
def _delete_default_firebase_app():
    import firebase_admin

    try:
        firebase_admin.delete_app(firebase_admin.get_app())
    except ValueError:
        pass


@pytest.fixture
def real_firebase_client(db_session, monkeypatch):
    from src.core import firebase as firebase_module

    _delete_default_firebase_app()
    monkeypatch.setattr(firebase_module, "_application_default_available", lambda: False)

    def override_get_db():
        session = TestingSessionLocal()
        try:
            yield session
        finally:
            session.close()

    from src.main import app

    app.dependency_overrides[get_db] = override_get_db
    try:
        yield TestClient(app)
    finally:
        app.dependency_overrides.pop(get_db, None)
        _delete_default_firebase_app()


def test_real_sdk_without_credentials_initialises_for_verification(real_firebase_client):
    from src.core.firebase import VerificationOnlyCredential, get_firebase_app

    app = get_firebase_app()
    assert app.project_id == "biponi-test"
    assert isinstance(app.credential, VerificationOnlyCredential)
    assert get_firebase_app() is app  # initialised once


@pytest.mark.parametrize("token", ["not-a-jwt", "a.b.c"])
def test_real_sdk_rejects_malformed_tokens_with_401(real_firebase_client, token):
    response = real_firebase_client.post("/api/auth/session", headers=bearer(token))
    assert response.status_code == 401
    assert response.json()["detail"] == "Invalid authentication token."


# ---------------------------------------------------------------------------
# Registration location (migration 007): real database ids, checked together
# ---------------------------------------------------------------------------
def _add_upazila(db, upazila_id: int, union_id: int) -> None:
    from sqlalchemy import text

    db.execute(text("INSERT INTO upazilas (upazila_id, district_id, name_en, name_bn)"
                    " VALUES (:z, 1, 'Muradnagar', 'মুরাদনগর')"), {"z": upazila_id})
    db.execute(text("INSERT INTO unions (union_id, upazila_id, name_en, name_bn) VALUES (:u, :z, 'Akubpur', 'আকুবপুর')"),
               {"u": union_id, "z": upazila_id})
    db.commit()


def test_registration_stores_the_chosen_upazila_and_union(client, db_session):
    response = register(client, upazila_id=1, union_id=101)
    assert response.status_code == 201, response.text
    assert (response.json()["user"]["upazila_id"], response.json()["user"]["union_id"]) == (1, 101)
    user = db_session.scalar(select(User))
    assert (user.upazila_id, user.union_id) == (1, 101)


def test_registration_without_a_union_keeps_the_upazila(client, db_session):
    response = register(client, upazila_id=1)
    assert response.status_code == 201, response.text
    assert db_session.scalar(select(User.upazila_id)) == 1


@pytest.mark.parametrize("overrides", [{"upazila_id": None}, {"upazila_id": 0}, {"upazila_id": "abc"}])
def test_registration_needs_a_valid_upazila_id(client, db_session, overrides):
    body = {"role": "farmer", "full_name": "Rahima Khatun", "preferred_language": "bn"} | overrides
    response = client.post("/api/auth/register", json=body, headers=bearer("new-token"))
    assert response.status_code == 422
    missing = client.post("/api/auth/register", json={"role": "farmer", "full_name": "Rahima Khatun"},
                          headers=bearer("new-token"))
    assert missing.status_code == 422
    assert count(db_session, User) == 0


def test_registration_refuses_an_unknown_upazila(client, db_session):
    response = register(client, upazila_id=999)
    assert response.status_code == 422
    assert response.json()["detail"] == "Unknown upazila. Please choose your location again."
    assert count(db_session, User) == 0


def test_registration_refuses_a_union_from_another_upazila(client, db_session):
    _add_upazila(db_session, 2, 202)
    response = register(client, upazila_id=1, union_id=202)
    assert response.status_code == 422
    assert response.json()["detail"] == "This union is not in the chosen upazila. Please choose your location again."
    assert count(db_session, User) == 0 and count(db_session, FarmerProfile) == 0
    assert register(client, upazila_id=2, union_id=202).status_code == 201


@pytest.mark.parametrize("role, profile", [
    ("farmer", {"land_size_decimal": 120, "main_crops": ["Potato"]}),
    ("buyer", {"business_name": "Dhaka Fresh Mart", "buyer_type": "retailer"}),
    ("driver", {"license_no": "DK-77", "vehicle_type": "pickup", "vehicle_reg_no": "DHAKA-77", "capacity_kg": 1500}),
])
def test_each_role_registers_with_its_location(client, db_session, role, profile):
    response = register(client, role=role, upazila_id=1, union_id=101, profile=profile)
    assert response.status_code == 201, response.text
    data = response.json()
    assert data["user"]["role"] == role and data["user"]["upazila_id"] == 1
    assert data["profile"]["user_id"] == data["user"]["user_id"]


def test_changing_the_union_moves_the_upazila_with_it(client, db_session):
    _add_upazila(db_session, 2, 202)
    assert register(client, upazila_id=1, union_id=101).status_code == 201
    response = client.patch("/api/auth/me", json={"union_id": 202}, headers=bearer("new-token"))
    assert response.status_code == 200, response.text
    assert (response.json()["user"]["upazila_id"], response.json()["user"]["union_id"]) == (2, 202)
    # upazila_id itself is not something the account form can set on its own.
    assert client.patch("/api/auth/me", json={"upazila_id": 1}, headers=bearer("new-token")).status_code == 422


# ---------------------------------------------------------------------------
# Account address: the names behind the user's location ids, for display only
# ---------------------------------------------------------------------------
def test_registration_returns_the_address_in_both_languages(client, db_session):
    response = register(client, upazila_id=1, union_id=101)
    assert response.status_code == 201, response.text
    assert response.json()["address"] == {
        "division_en": "Chattogram", "division_bn": "চট্টগ্রাম",
        "district_en": "Cumilla", "district_bn": "কুমিল্লা",
        "upazila_en": "Debidwar", "upazila_bn": "দেবিদ্বার",
        "union_en": "Subil", "union_bn": "সুবিল",
    }
    me = client.get("/api/auth/me", headers=bearer("new-token")).json()
    assert me["address"]["union_en"] == "Subil"


def test_address_without_a_union_names_the_upazila(client, db_session):
    assert register(client, upazila_id=1).status_code == 201
    address = client.get("/api/auth/me", headers=bearer("new-token")).json()["address"]
    assert (address["upazila_en"], address["union_en"], address["union_bn"]) == ("Debidwar", None, None)


def test_account_from_before_migration_007_still_loads(client, db_session):
    # Accounts made before users.upazila_id existed have only a union: the address
    # follows the union to its upazila, and signing in must never fail over it.
    legacy = seed_user(db_session, phone=LEGACY_PHONE, firebase_uid=None, name="SMS Farmer")
    legacy.union_id, legacy.upazila_id = 101, None
    db_session.commit()
    response = client.post("/api/auth/session", headers=bearer("legacy-token"))
    assert response.status_code == 200, response.text
    assert response.json()["user"]["upazila_id"] is None
    assert response.json()["address"]["upazila_en"] == "Debidwar"


def test_a_location_missing_from_the_geography_tables_gives_no_address(client, db_session):
    legacy = seed_user(db_session, phone=LEGACY_PHONE, firebase_uid=None, name="SMS Farmer")
    legacy.union_id, legacy.upazila_id = None, None
    db_session.commit()
    response = client.post("/api/auth/session", headers=bearer("legacy-token"))
    assert response.status_code == 200, response.text
    assert response.json()["address"] is None


def test_upazila_and_union_can_change_together(client, db_session):
    _add_upazila(db_session, 2, 202)
    assert register(client, upazila_id=1, union_id=101).status_code == 201
    response = client.patch("/api/auth/me", json={"upazila_id": 2, "union_id": 202}, headers=bearer("new-token"))
    assert response.status_code == 200, response.text
    assert response.json()["address"]["upazila_en"] == "Muradnagar"
    moved_without_union = client.patch("/api/auth/me", json={"upazila_id": 1, "union_id": None},
                                       headers=bearer("new-token"))
    assert moved_without_union.status_code == 200, moved_without_union.text
    assert (moved_without_union.json()["user"]["upazila_id"], moved_without_union.json()["user"]["union_id"]) == (1, None)
    assert client.patch("/api/auth/me", json={"upazila_id": 999}, headers=bearer("new-token")).status_code == 422
    assert client.patch("/api/auth/me", json={"upazila_id": 0}, headers=bearer("new-token")).status_code == 422


# ---------------------------------------------------------------------------
# migration 011: district agents sign in with the same endpoint
# ---------------------------------------------------------------------------
def seed_agent(db, *, active=True, uid="uid-agent"):
    from src.models.district_agents import DistrictAgent
    from tests.conftest import AGENT_PHONE

    agent = DistrictAgent(
        agent_id=uuid.uuid4(),  # the server default is PostgreSQL's gen_random_uuid()
        district_id=1, name="Cumilla Agent", phone_number=AGENT_PHONE, firebase_uid=uid, is_active=active,
    )
    db.add(agent)
    db.commit()
    return agent


def test_district_agent_session_returns_the_agent_not_a_registration(client, db_session):
    agent = seed_agent(db_session)
    users_before = count(db_session, User)
    response = client.post("/api/auth/session", headers=bearer("agent-token"))
    assert response.status_code == 200
    body = response.json()
    assert body["agent_id"] == str(agent.agent_id)
    assert body["is_active"] is True and body["status"] == "active"
    assert body["district_id"] == 1
    assert body["district"]["en"] == body["district_name_en"]
    assert "needs_registration" not in str(body)
    assert count(db_session, User) == users_before  # signing in never creates a user row for an agent


def test_inactive_agent_session_says_inactive_and_agent_actions_are_refused(client, db_session):
    seed_agent(db_session, active=False)
    body = client.post("/api/auth/session", headers=bearer("agent-token")).json()
    assert body["is_active"] is False and body["status"] == "inactive"
    response = client.get("/api/district-agents/me", headers=bearer("agent-token"))
    assert response.status_code == 403


def test_users_still_sign_in_normally_when_agents_exist(client, db_session):
    seed_agent(db_session)
    seed_user(db_session, phone=FARMER_PHONE, firebase_uid="uid-farmer")
    body = client.post("/api/auth/session", headers=bearer("farmer-token")).json()
    assert body["status"] == "registered"
    assert body["user"]["role"] == "farmer"
