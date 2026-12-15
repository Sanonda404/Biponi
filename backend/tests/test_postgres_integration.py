"""Auth flow against a REAL PostgreSQL server (opt-in).

Skipped unless BIPONI_PG_TEST_URL points at a throwaway LOCAL database whose name ends
in "_test" or "_it", e.g.

    BIPONI_PG_TEST_URL=postgresql://postgres@127.0.0.1:54329/biponi_it

The fixture DROPS and recreates the auth tables in that database, so it refuses any
other host or database name. It never touches Supabase.

What it adds over the SQLite suite:
  * builds the database from migrations/000_initial_schema.sql, adds a legacy user,
    then runs migrations/001_add_firebase_uid_to_users.sql (twice: it must be
    idempotent). Without PostGIS on the test server, geometry/geography columns are
    created as bytea (the auth flow never reads them);
  * every model's columns, nullability and keys match the migrated database;
  * PostgreSQL-only behaviour: SELECT ... FOR UPDATE, text[] crops, CHECK constraints,
    real unique indexes under two concurrent registrations;
  * the production engine options (psycopg 3, prepared statements disabled).
Firebase is still mocked (fake_verifier): real ID tokens need a real phone sign-in.
"""

import threading

import pytest
from sqlalchemy import inspect, select, text

from src.core.database import Base
from src.models.models import User
from tests.conftest import LEGACY_PHONE, NEW_PHONE, bearer
from tests.pg_support import build_database, requires_postgres

pytestmark = requires_postgres

# Rows the auth tests need: a union (with its parent geography) and a user that existed
# before Firebase sign-in (no firebase_uid yet).
SEED = """
INSERT INTO divisions (division_id, name_en, name_bn) VALUES (1, 'Chattogram', 'চট্টগ্রাম');
INSERT INTO districts (district_id, division_id, name_en, name_bn) VALUES (1, 1, 'Cumilla', 'কুমিল্লা');
INSERT INTO upazilas (upazila_id, district_id, name_en, name_bn) VALUES (1, 1, 'Debidwar', 'দেবিদ্বার');
INSERT INTO unions (union_id, upazila_id, name_en, name_bn) VALUES (101, 1, 'Subil', 'সুবিল');
INSERT INTO users (phone, full_name, role) VALUES ('+8801611000005', 'Legacy Farmer', 'farmer');
"""


@pytest.fixture
def pg(pg_engine, pg_client_factory):
    build_database(pg_engine, SEED, rerun_firebase_migration=True)
    return pg_client_factory(pg_engine)


def _register(client, token="new-token", **overrides):
    body = {"role": "farmer", "full_name": "Rahima Khatun", "preferred_language": "bn", "upazila_id": 1}
    body.update(overrides)
    return client.post("/api/auth/register", json=body, headers=bearer(token))


def test_migration_adds_nullable_unique_firebase_uid(pg, pg_engine):
    with pg_engine.connect() as conn:
        column = conn.execute(text(
            "SELECT data_type, character_maximum_length, is_nullable FROM information_schema.columns"
            " WHERE table_schema='public' AND table_name='users' AND column_name='firebase_uid'"
        )).one()
        index = conn.execute(text(
            "SELECT indexdef FROM pg_indexes WHERE schemaname='public' AND indexname='ix_users_firebase_uid'"
        )).scalar_one()
        legacy = conn.execute(text("SELECT firebase_uid FROM users WHERE phone = :p"), {"p": LEGACY_PHONE}).one()
    assert tuple(column) == ("character varying", 128, "YES")
    assert index.startswith("CREATE UNIQUE INDEX ix_users_firebase_uid ON public.users")
    assert legacy.firebase_uid is None  # existing rows untouched


def test_every_model_matches_migrated_schema(pg, pg_engine):
    """000 + 001 produce exactly what src/models/models.py maps (41 tables)."""
    inspector = inspect(pg_engine)
    dialect = pg_engine.dialect
    assert set(inspector.get_table_names(schema="public")) == set(Base.metadata.tables)

    def type_sql(t):
        return t.compile(dialect=dialect)

    # Columns the schema keeps but the app deliberately no longer maps (commit 15b348d):
    # all nullable, nothing reads or writes them. Anything else unmapped is still a failure.
    unmapped = {"listings": {"grade", "location", "created_via"}}

    problems = []
    for name, table in Base.metadata.tables.items():
        db_columns = {c["name"]: c for c in inspector.get_columns(name)}
        for retired in unmapped.get(name, set()):
            assert retired in db_columns and db_columns[retired]["nullable"], f"{name}.{retired}"
            db_columns.pop(retired)
        if set(db_columns) != set(table.c.keys()):
            problems.append(f"{name}: columns differ {set(db_columns) ^ set(table.c.keys())}")
            continue
        for column in table.c:
            db_column = db_columns[column.name]
            if db_column["nullable"] != column.nullable:
                problems.append(f"{name}.{column.name}: nullable {db_column['nullable']} != {column.nullable}")
            if "geo" not in type(column.type).__module__ and type_sql(db_column["type"]) != type_sql(column.type):
                problems.append(f"{name}.{column.name}: type {type_sql(db_column['type'])} != {type_sql(column.type)}")

        if inspector.get_pk_constraint(name)["constrained_columns"] != [c.name for c in table.primary_key]:
            problems.append(f"{name}: primary key differs")

        db_fks = {
            (tuple(fk["constrained_columns"]), fk["referred_table"], tuple(fk["referred_columns"]),
             (fk.get("options") or {}).get("ondelete"))
            for fk in inspector.get_foreign_keys(name)
        }
        model_fks = {
            (tuple(fkc.column_keys), fkc.referred_table.name, tuple(e.column.name for e in fkc.elements), fkc.ondelete)
            for fkc in table.foreign_key_constraints
        }
        if db_fks != model_fks:
            problems.append(f"{name}: foreign keys differ {db_fks ^ model_fks}")

        db_unique = {tuple(u["column_names"]) for u in inspector.get_unique_constraints(name)}
        db_unique |= {tuple(i["column_names"]) for i in inspector.get_indexes(name) if i["unique"]}
        model_unique = {(c.name,) for c in table.c if c.unique}
        model_unique |= {tuple(c.name for c in u.columns) for u in table.constraints
                         if u.__class__.__name__ == "UniqueConstraint"}
        model_unique |= {tuple(c.name for c in i.columns) for i in table.indexes if i.unique}
        if db_unique != model_unique:
            problems.append(f"{name}: unique columns differ {db_unique ^ model_unique}")

        db_index_names = {i["name"] for i in inspector.get_indexes(name)}
        missing = {i.name for i in table.indexes} - db_index_names
        if missing:
            problems.append(f"{name}: model indexes missing from the database {missing}")

    assert not problems, "\n".join(problems)


def test_enum_checks_reject_unknown_values(pg, pg_engine):
    with pg_engine.connect() as conn:
        with pytest.raises(Exception, match="ck_users_role"):
            conn.execute(text("INSERT INTO users (phone, full_name, role) VALUES ('+8801700000000', 'X', 'superuser')"))


def test_engine_disables_prepared_statements(pg_engine):
    with pg_engine.connect() as conn:
        assert conn.connection.driver_connection.prepare_threshold is None
        for _ in range(8):  # past psycopg's default threshold of 5
            conn.execute(select(User.user_id).where(User.phone == LEGACY_PHONE)).all()


def test_legacy_user_is_linked_on_first_sign_in(pg):
    client, Session = pg
    response = client.post("/api/auth/session", headers=bearer("legacy-token"))
    assert response.status_code == 200, response.text
    assert response.json()["status"] == "registered"
    with Session() as db:
        assert db.scalar(select(User.firebase_uid).where(User.phone == LEGACY_PHONE)) == "uid-legacy"


def test_new_user_registers_and_reads_profile(pg):
    client, Session = pg
    assert client.post("/api/auth/session", headers=bearer("new-token")).json()["status"] == "needs_registration"

    created = _register(client, union_id=101, profile={"land_size_decimal": 12.5, "main_crops": ["Rice", "Jute"]})
    assert created.status_code == 201, created.text

    me = client.get("/api/auth/me", headers=bearer("new-token"))
    assert me.status_code == 200
    assert me.json()["user"]["phone"] == NEW_PHONE
    assert me.json()["profile"]["main_crops"] == ["Rice", "Jute"]
    with Session() as db:
        row = db.execute(select(User.firebase_uid, User.role).where(User.phone == NEW_PHONE)).one()
    assert (row.firebase_uid, row.role.value) == ("uid-new", "farmer")


def test_duplicate_and_forbidden_registrations(pg):
    client, Session = pg
    assert _register(client).status_code == 201
    assert _register(client).status_code == 409
    assert _register(client, token="new-token-2", role="admin").status_code == 422
    assert _register(client, token="new-token-2", union_id=999999).status_code == 422
    with Session() as db:
        assert db.scalar(select(User.user_id).where(User.firebase_uid == "uid-new-2")) is None


def test_phone_linked_to_another_uid_is_refused(pg, fake_verifier, monkeypatch):
    client, _ = pg
    assert client.post("/api/auth/session", headers=bearer("legacy-token")).status_code == 200
    from tests.conftest import TOKENS, phone_claims

    monkeypatch.setitem(TOKENS, "hijack-token", phone_claims("uid-other", LEGACY_PHONE))
    assert client.post("/api/auth/session", headers=bearer("hijack-token")).status_code == 409


def test_driver_identifiers_unique(pg):
    client, _ = pg
    assert _register(client, role="driver", profile={"license_no": "DK-1", "vehicle_type": "pickup"}).status_code == 201
    second = _register(client, token="new-token-2", role="driver", profile={"license_no": "DK-1"})
    assert second.status_code == 409


def test_concurrent_registration_creates_one_account(pg):
    client, Session = pg
    barrier = threading.Barrier(2)
    results: list[int] = []

    def attempt():
        barrier.wait()
        results.append(_register(client).status_code)

    threads = [threading.Thread(target=attempt) for _ in range(2)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(timeout=30)

    assert sorted(results) == [201, 409]
    with Session() as db:
        assert len(db.scalars(select(User.user_id).where(User.phone == NEW_PHONE)).all()) == 1
