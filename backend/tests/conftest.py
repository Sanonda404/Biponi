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
from src.models.district_agents import DistrictAgent
import src.models.sample_deliveries  # noqa: F401  (registers the migration 017 table)
from src.models.models import BuyerProfile, DriverProfile, FarmerProfile, User

# PostgreSQL ARRAY has no SQLite equivalent; store the list as JSON in tests only.
FarmerProfile.__table__.c.main_crops.type = JSON()

AUTH_TABLES = [
    User.__table__,
    FarmerProfile.__table__,
    BuyerProfile.__table__,
    DriverProfile.__table__,
    # Migration 011: every sign-in first checks whether the Firebase uid belongs to a district agent.
    DistrictAgent.__table__,
]

engine = create_engine(
    "sqlite://",
    connect_args={"check_same_thread": False},
    poolclass=StaticPool,
)


@event.listens_for(engine, "connect")
def _enable_foreign_keys(dbapi_connection, _record):
    dbapi_connection.execute("PRAGMA foreign_keys=ON")
    # The models' CHECK constraints use PostgreSQL's char_length(); give SQLite the same function.
    dbapi_connection.create_function("char_length", 1, lambda value: None if value is None else len(value))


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
FARMER_2_PHONE = "+8801711000011"
BUYER_2_PHONE = "+8801811000012"
BUYER_3_PHONE = "+8801811000013"
# Milestone 5 transport tests: more drivers.
DRIVER_2_PHONE = "+8801911000021"
DRIVER_3_PHONE = "+8801911000022"
DRIVER_4_PHONE = "+8801911000023"
DRIVER_5_PHONE = "+8801911000024"
# Payments (migration 009): an administrator.
ADMIN_PHONE = "+8801311000099"
# Migration 011: a district agent (a separate account, not a users row).
AGENT_PHONE = "+8801311000077"
AGENT_2_PHONE = "+8801311000078"

TOKENS = {
    "farmer-token": phone_claims("uid-farmer", FARMER_PHONE),
    "buyer-token": phone_claims("uid-buyer", BUYER_PHONE),
    "driver-token": phone_claims("uid-driver", DRIVER_PHONE),
    "new-token": phone_claims("uid-new", NEW_PHONE),
    "new-token-2": phone_claims("uid-new-2", "+8801311000006"),
    # Milestone 3 trade tests: a second farmer, a second buyer and a buyer without an address.
    "farmer2-token": phone_claims("uid-farmer-2", FARMER_2_PHONE),
    "buyer2-token": phone_claims("uid-buyer-2", BUYER_2_PHONE),
    "buyer3-token": phone_claims("uid-buyer-3", BUYER_3_PHONE),
    "legacy-token": phone_claims("uid-legacy", LEGACY_PHONE),
    "driver2-token": phone_claims("uid-driver-2", DRIVER_2_PHONE),
    "driver3-token": phone_claims("uid-driver-3", DRIVER_3_PHONE),
    "driver4-token": phone_claims("uid-driver-4", DRIVER_4_PHONE),
    "driver5-token": phone_claims("uid-driver-5", DRIVER_5_PHONE),
    "admin-token": phone_claims("uid-admin", ADMIN_PHONE),
    "agent-token": phone_claims("uid-agent", AGENT_PHONE),
    "agent2-token": phone_claims("uid-agent-2", AGENT_2_PHONE),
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


@pytest.fixture(autouse=True)
def _farmer_verification_legacy(monkeypatch):
    """Test accounts are created "now": keep them exempt from mandatory agent verification
    (src/core/verification.py), as accounts registered before the cutoff are. Tests of the
    verification workflow move the cutoff back themselves."""
    from datetime import datetime, timezone

    from src.core import verification
    monkeypatch.setattr(verification, "FARMER_VERIFICATION_REQUIRED_SINCE", datetime.max.replace(tzinfo=timezone.utc))


@pytest.fixture
def db_session():
    with engine.begin() as connection:
        # The account responses name the user's division and district (get_address).
        connection.execute(text(
            "CREATE TABLE divisions (division_id INTEGER PRIMARY KEY,"
            " name_en VARCHAR(80), name_bn VARCHAR(80), geom BLOB)"
        ))
        connection.execute(text(
            "INSERT INTO divisions (division_id, name_en, name_bn) VALUES (1, 'Chattogram', 'চট্টগ্রাম')"
        ))
        connection.execute(text(
            "CREATE TABLE districts (district_id INTEGER PRIMARY KEY, division_id INTEGER,"
            " name_en VARCHAR(80), name_bn VARCHAR(80), geom BLOB)"
        ))
        connection.execute(text(
            "INSERT INTO districts (district_id, division_id, name_en, name_bn) VALUES (1, 1, 'Cumilla', 'কুমিল্লা')"
        ))
        # users.upazila_id (migration 007) refers to upazilas: one upazila, with the union below.
        connection.execute(text(
            "CREATE TABLE upazilas (upazila_id INTEGER PRIMARY KEY, district_id INTEGER,"
            " name_en VARCHAR(80), name_bn VARCHAR(80), geom BLOB)"
        ))
        connection.execute(text(
            "INSERT INTO upazilas (upazila_id, district_id, name_en, name_bn) VALUES (1, 1, 'Debidwar', 'দেবিদ্বার')"
        ))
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
            connection.execute(text("DROP TABLE upazilas"))
            connection.execute(text("DROP TABLE districts"))
            connection.execute(text("DROP TABLE divisions"))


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


@pytest.fixture(scope="module")
def pg_engine():
    """Engine for the opt-in PostgreSQL tests (see tests/pg_support.py)."""
    from sqlalchemy import ARRAY, Text

    from src.core.database import engine_options
    from tests.pg_support import PG_URL, assert_throwaway

    if not PG_URL:
        pytest.skip("BIPONI_PG_TEST_URL not set")
    assert_throwaway(PG_URL)
    pg = create_engine(PG_URL, **engine_options(PG_URL))
    # This module stores main_crops as JSON for SQLite; use the real column type here.
    column = FarmerProfile.__table__.c.main_crops
    sqlite_type, column.type = column.type, ARRAY(Text)
    try:
        yield pg
    finally:
        column.type = sqlite_type
        pg.dispose()


@pytest.fixture
def pg_client_factory(fake_verifier):
    """Route get_db to a PostgreSQL engine; returns (TestClient, sessionmaker)."""
    overrides = []

    def make(pg):
        Session = sessionmaker(bind=pg, autoflush=False, autocommit=False)

        def override_get_db():
            session = Session()
            try:
                yield session
            finally:
                session.close()

        app.dependency_overrides[get_db] = override_get_db
        overrides.append(True)
        return TestClient(app), Session

    try:
        yield make
    finally:
        if overrides:
            app.dependency_overrides.pop(get_db, None)
