"""Test fixtures: SQLite database + mocked Firebase Admin.

No real Firebase project, SMS or Supabase database is contacted. The SQLite database
holds only the tables the auth flow touches (PostGIS tables cannot exist in SQLite).
"""

import os

# Must be set before anything under src/ is imported (config is read at import time).
# Explicit values also stop load_dotenv() from pulling real settings from a local .env.
os.environ["DATABASE_URL"] = "sqlite://"
os.environ["FIREBASE_PROJECT_ID"] = "biponi-test"
os.environ["FIREBASE_CREDENTIALS_PATH"] = ""
os.environ["FIREBASE_CHECK_REVOKED"] = "false"
os.environ["CORS_ORIGINS"] = ""

import pytest
from fastapi.testclient import TestClient
from firebase_admin import auth as firebase_auth
from sqlalchemy import JSON, create_engine, event, text
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

import src.core.security as security
from src.core.database import Base, get_db
from src.main import app
from src.models.models import BuyerProfile, DriverProfile, FarmerProfile, User

# PostgreSQL ARRAY has no SQLite equivalent; store the list as JSON in tests only.
FarmerProfile.__table__.c.main_crops.type = JSON()

AUTH_TABLES = [
    User.__table__,
    FarmerProfile.__table__,
    BuyerProfile.__table__,
    DriverProfile.__table__,
]

engine = create_engine(
    "sqlite://",
    connect_args={"check_same_thread": False},
    poolclass=StaticPool,
)


@event.listens_for(engine, "connect")
def _enable_foreign_keys(dbapi_connection, _record):
    dbapi_connection.execute("PRAGMA foreign_keys=ON")


TestingSessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False)


def phone_claims(uid: str, phone: str) -> dict:
    return {
        "uid": uid,
        "sub": uid,
        "phone_number": phone,
        "firebase": {"sign_in_provider": "phone", "identities": {"phone": [phone]}},
    }


FARMER_PHONE = "+8801711000001"
BUYER_PHONE = "+8801811000002"
DRIVER_PHONE = "+8801911000003"
NEW_PHONE = "+8801511000004"
LEGACY_PHONE = "+8801611000005"

TOKENS = {
    "farmer-token": phone_claims("uid-farmer", FARMER_PHONE),
    "buyer-token": phone_claims("uid-buyer", BUYER_PHONE),
    "driver-token": phone_claims("uid-driver", DRIVER_PHONE),
    "new-token": phone_claims("uid-new", NEW_PHONE),
    "new-token-2": phone_claims("uid-new-2", "+8801311000006"),
    "legacy-token": phone_claims("uid-legacy", LEGACY_PHONE),
    "email-token": {
        "uid": "uid-email",
        "email": "someone@example.com",
        "firebase": {"sign_in_provider": "password"},
    },
    "foreign-token": phone_claims("uid-foreign", "+14155550100"),
    # Custom-token sign-in that carries a phone claim it never verified by OTP.
    "custom-phone-token": {
        "uid": "uid-custom",
        "phone_number": "+8801711999999",
        "firebase": {"sign_in_provider": "custom"},
    },
}


class FakeVerifier:
    """Stands in for firebase_admin.auth.verify_id_token."""

    def __init__(self):
        self.calls: list[dict] = []

    def __call__(self, token, app=None, check_revoked=False, clock_skew_seconds=0):
        self.calls.append({"check_revoked": check_revoked, "clock_skew_seconds": clock_skew_seconds})
        if token == "expired-token":
            raise firebase_auth.ExpiredIdTokenError("Token expired", cause=None)
        if token == "revoked-token":
            raise firebase_auth.RevokedIdTokenError("Token revoked")
        if token == "disabled-token":
            raise firebase_auth.UserDisabledError("User disabled")
        if token == "cert-outage-token":
            raise firebase_auth.CertificateFetchError("Could not fetch certificates", cause=None)
        if token in TOKENS:
            return dict(TOKENS[token])
        raise firebase_auth.InvalidIdTokenError("Invalid token")


@pytest.fixture
def db_session():
    with engine.begin() as connection:
        connection.execute(text(
            "CREATE TABLE unions (union_id INTEGER PRIMARY KEY, upazila_id INTEGER,"
            " name_en VARCHAR(80), name_bn VARCHAR(80), geom BLOB)"
        ))
        connection.execute(text(
            "INSERT INTO unions (union_id, upazila_id, name_en, name_bn) VALUES (101, 1, 'Subil', 'সুবিল')"
        ))
    Base.metadata.create_all(engine, tables=AUTH_TABLES)
    session = TestingSessionLocal()
    try:
        yield session
    finally:
        session.close()
        Base.metadata.drop_all(engine, tables=AUTH_TABLES)
        with engine.begin() as connection:
            connection.execute(text("DROP TABLE unions"))


@pytest.fixture
def fake_verifier(monkeypatch):
    verifier = FakeVerifier()
    monkeypatch.setattr(security, "get_firebase_app", lambda: object())
    monkeypatch.setattr(security.firebase_auth, "verify_id_token", verifier)
    return verifier


@pytest.fixture
def client(db_session, fake_verifier):
    def override_get_db():
        session = TestingSessionLocal()
        try:
            yield session
        finally:
            session.close()

    app.dependency_overrides[get_db] = override_get_db
    try:
        yield TestClient(app)
    finally:
        app.dependency_overrides.pop(get_db, None)


def bearer(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}
