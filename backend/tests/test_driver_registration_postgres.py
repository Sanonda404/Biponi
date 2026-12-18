"""Driver registration against a REAL PostgreSQL database (opt-in, see tests/pg_support.py).

Regression: driver sign-up answered "The server could not complete this request" because the
deployed database lacked migration 004. driver_profiles then has no verification_status,
verified_at, last_lat/last_lng/last_located_at or updated_at columns, the INSERT fails with
UndefinedColumn, and that is not an IntegrityError, so it escaped as a generic 500.
"""

import pytest
from sqlalchemy import text

from src.core.errors import DATABASE_OUTDATED
from tests.conftest import NEW_PHONE, bearer
from tests.pg_support import build_database, requires_postgres
from tests.test_postgres_integration import SEED

pytestmark = requires_postgres

# Exactly what RegisterPage sends for a driver.
DRIVER = {
    "role": "driver",
    "full_name": "Sumon Ali",
    "preferred_language": "bn",
    "has_smartphone": True,
    "upazila_id": 1,
    "union_id": 101,
    "profile": {
        "license_no": "DK-01-2345",
        "vehicle_type": "mini_truck",
        "vehicle_reg_no": "DHAKA-METRO-NA-11-2045",
        "capacity_kg": 2000,
    },
}


def _register(client, body=DRIVER, token="new-token"):
    return client.post("/api/auth/register", json=body, headers=bearer(token))


def _users_with_phone(engine) -> int:
    with engine.connect() as conn:
        return conn.execute(text("SELECT count(*) FROM users WHERE phone = :p"), {"p": NEW_PHONE}).scalar_one()


def test_driver_registers_with_the_full_form(pg_engine, pg_client_factory):
    build_database(pg_engine, SEED)
    client, _ = pg_client_factory(pg_engine)
    response = _register(client)
    assert response.status_code == 201, response.text
    body = response.json()
    assert body["user"]["role"] == "driver"
    assert body["profile"]["vehicle_type"] == "mini_truck"
    assert body["profile"]["capacity_kg"] == "2000.00"
    with pg_engine.connect() as conn:
        status = conn.execute(text("SELECT verification_status FROM driver_profiles")).scalar_one()
    assert status == "pending"  # staff verify drivers; never self-service


def test_driver_validation_errors_are_422_not_500(pg_engine, pg_client_factory):
    build_database(pg_engine, SEED)
    client, _ = pg_client_factory(pg_engine)
    too_long = {**DRIVER, "profile": {**DRIVER["profile"], "vehicle_reg_no": "X" * 31}}
    assert _register(client, too_long).status_code == 422
    bad_capacity = {**DRIVER, "profile": {**DRIVER["profile"], "capacity_kg": 12.345}}
    assert _register(client, bad_capacity).status_code == 422
    bad_type = {**DRIVER, "profile": {**DRIVER["profile"], "vehicle_type": "rickshaw"}}
    assert _register(client, bad_type).status_code == 422
    assert _users_with_phone(pg_engine) == 0


def test_database_without_migration_004_gives_a_clear_503_and_stores_nothing(pg_engine, pg_client_factory):
    # Only 004 is missing: 007 (users.upazila_id) needs nothing from 004-006. Every request reads
    # the account status that 012 adds to users (and 012 refers to 011's district agents), so
    # those two are applied as well: they need nothing from 004 either. A farmer's registration
    # writes 017's seller type and verification history, which need nothing from 004 either.
    build_database(pg_engine, SEED, apply_transport_migration=False, apply_group_deals_migration=True,
                   apply_agents_migration=True, apply_admin_terms_migration=True,
                   apply_verification_migration=True)
    client, _ = pg_client_factory(pg_engine)
    response = _register(client)
    assert response.status_code == 503
    assert response.json() == {"detail": DATABASE_OUTDATED, "code": "DATABASE_OUTDATED"}
    assert _users_with_phone(pg_engine) == 0  # user and profile are one transaction
    # Farmers and buyers are unaffected by migration 004.
    farmer = {"role": "farmer", "full_name": "Rahima Khatun", "preferred_language": "bn", "upazila_id": 1}
    assert _register(client, farmer).status_code == 201
