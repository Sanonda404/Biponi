"""Crop seed (seeds/seed_crops.py): data validation always; database behaviour on a
throwaway PostgreSQL only (BIPONI_PG_TEST_URL). Supabase is never touched."""

from __future__ import annotations

from dataclasses import replace

import pytest
from sqlalchemy import text
from sqlalchemy.engine import make_url

from seeds.seed_crops import CropSeed, load_seed, main, validate
from tests.pg_support import PG_URL, build_database, requires_postgres

GEOGRAPHY_ONLY = "INSERT INTO divisions (division_id, name_en, name_bn) VALUES (1, 'Rajshahi Division', 'Rajshahi');"


def test_seed_data_is_valid():
    crops = load_seed()
    assert validate(crops) == []
    assert len(crops) == 41
    assert [c.crop_id for c in crops] == list(range(1, 42))
    assert {c.category for c in crops} == {"vegetable", "fruit", "grain", "pulse", "spice", "other"}


@pytest.mark.parametrize(
    "change, message",
    [
        (lambda c: replace(c[1], crop_id=1), "duplicate crop_id"),
        (lambda c: replace(c[1], name_en="potato"), "duplicate name_en"),
        (lambda c: replace(c[1], name_bn=c[0].name_bn), "duplicate name_bn"),
        (lambda c: replace(c[1], category="tuber"), "category"),
        (lambda c: replace(c[1], default_unit="ton"), "default_unit"),
        (lambda c: replace(c[1], name_bn="Onion"), "Bangla script"),
        (lambda c: replace(c[1], name_en=" Onion"), "surrounding spaces"),
        (lambda c: replace(c[1], name_en="O" * 81), "longer than 80"),
        (lambda c: replace(c[1], crop_id=0), "positive integer"),
    ],
)
def test_validation_rejects_bad_rows(change, message):
    crops = load_seed()[:3]
    crops[1] = change(crops)
    assert any(message in error for error in validate(crops)), validate(crops)


@pytest.fixture
def empty_db(pg_engine, monkeypatch):
    build_database(pg_engine, GEOGRAPHY_ONLY, keep_product_seed=False)  # the seed script starts from an empty catalogue
    monkeypatch.setenv("SEED_TEST_DATABASE_URL", PG_URL)
    return pg_engine


def _crops(engine):
    with engine.connect() as conn:
        return conn.execute(text("SELECT crop_id, name_en, name_bn, category, default_unit FROM crops ORDER BY 1")).all()


def _run(*args):
    return main(["--database-url-env", "SEED_TEST_DATABASE_URL", *args])


@requires_postgres
def test_dry_run_changes_nothing(empty_db, capsys):
    assert _run() == 0
    assert "Dry run: 41 to insert, 0 to update, 0 unchanged, 0 conflicts" in capsys.readouterr().out
    assert _crops(empty_db) == []


@requires_postgres
def test_apply_needs_the_confirmed_host(empty_db, capsys):
    assert _run("--apply") == 2
    assert _run("--apply", "--confirm-host", "db.example.com") == 2
    assert _crops(empty_db) == []
    assert PG_URL not in capsys.readouterr().out  # the URL is never printed


@requires_postgres
def test_apply_is_idempotent_and_moves_the_sequence(empty_db, capsys):
    host = make_url(PG_URL).host
    assert _run("--apply", "--confirm-host", host) == 0
    rows = _crops(empty_db)
    assert len(rows) == 41
    assert tuple(rows[0]) == (1, "Potato", load_seed()[0].name_bn, "vegetable", "kg")
    capsys.readouterr()

    assert _run("--apply", "--confirm-host", host) == 0
    assert "Applied: 0 to insert, 0 to update, 41 unchanged, 0 conflicts" in capsys.readouterr().out
    assert _crops(empty_db) == rows

    with empty_db.begin() as conn:  # a crop added later through the app gets a fresh id
        new_id = conn.execute(text(
            "INSERT INTO crops (name_en, name_bn) VALUES ('Test crop', 'Test') RETURNING crop_id")).scalar_one()
    assert new_id == 42


@requires_postgres
def test_existing_rows_are_updated_in_place(empty_db, capsys):
    with empty_db.begin() as conn:
        conn.execute(text("INSERT INTO crops (crop_id, name_en, name_bn, category, perishability_days)"
                          " OVERRIDING SYSTEM VALUE VALUES (1, 'potato', 'x', NULL, 30)"))
    assert _run("--apply", "--confirm-host", make_url(PG_URL).host) == 0
    out = capsys.readouterr().out
    assert "40 to insert, 1 to update" in out
    with empty_db.connect() as conn:
        row = conn.execute(text("SELECT name_en, category, perishability_days FROM crops WHERE crop_id = 1")).one()
    assert tuple(row) == ("Potato", "vegetable", 30)  # unverified columns are left alone


@pytest.mark.parametrize(
    "existing",
    [
        "INSERT INTO crops (crop_id, name_en, name_bn) OVERRIDING SYSTEM VALUE VALUES (77, 'Potato', 'x')",
        "INSERT INTO crops (crop_id, name_en, name_bn) OVERRIDING SYSTEM VALUE VALUES (1, 'Beans', 'y')",
    ],
)
@requires_postgres
def test_conflicts_stop_the_run(empty_db, existing, capsys):
    with empty_db.begin() as conn:
        conn.execute(text(existing))
    before = _crops(empty_db)
    assert _run() == 3
    assert _run("--apply", "--confirm-host", make_url(PG_URL).host) == 3
    assert "CONFLICT" in capsys.readouterr().out
    assert _crops(empty_db) == before  # nothing written, no duplicate created


def test_cropseed_is_frozen():
    crop = CropSeed(1, "Potato", "x", "vegetable", "kg")
    with pytest.raises(Exception):
        crop.crop_id = 2  # type: ignore[misc]


# --- configuration: backend/.env is read like the app reads it; no database is contacted ---
def test_missing_url_explains_where_to_set_it(monkeypatch, tmp_path, capsys):
    monkeypatch.setattr("seeds.seed_crops.ENV_FILE", tmp_path / "missing.env")
    monkeypatch.delenv("SEED_TEST_UNSET_URL", raising=False)
    assert main(["--database-url-env", "SEED_TEST_UNSET_URL"]) == 2
    out = capsys.readouterr().out
    assert "SEED_TEST_UNSET_URL is not set; nothing was changed." in out
    assert "backend/.env" in out and "backend/.env.example" in out


def test_url_is_read_from_the_env_file_and_never_printed(monkeypatch, tmp_path, capsys):
    env = tmp_path / ".env"
    env.write_text("SEED_TEST_FILE_URL=postgresql://seeduser:top-secret-pw@db.invalid:5432/postgres\n")
    monkeypatch.setattr("seeds.seed_crops.ENV_FILE", env)
    monkeypatch.delenv("SEED_TEST_FILE_URL", raising=False)
    # --apply without --confirm-host stops before connecting, which proves the URL was found
    assert main(["--database-url-env", "SEED_TEST_FILE_URL", "--apply"]) == 2
    out = capsys.readouterr().out
    assert "--apply needs --confirm-host" in out
    assert "top-secret-pw" not in out and "seeduser" not in out


def test_environment_wins_over_the_env_file(monkeypatch, tmp_path, capsys):
    env = tmp_path / ".env"
    env.write_text("SEED_TEST_BOTH_URL=postgresql://u:p@from-file.invalid/postgres\n")
    monkeypatch.setattr("seeds.seed_crops.ENV_FILE", env)
    monkeypatch.setenv("SEED_TEST_BOTH_URL", "not a url with a secret-pw")
    assert main(["--database-url-env", "SEED_TEST_BOTH_URL"]) == 2
    out = capsys.readouterr().out
    assert "is not a valid database URL" in out
    assert "secret-pw" not in out


@requires_postgres
def test_dry_run_transaction_is_read_only(empty_db, monkeypatch):
    def writing_plan(conn, crops, **_):
        conn.execute(text("INSERT INTO crops (name_en, name_bn) VALUES ('X', 'এক্স')"))

    monkeypatch.setattr("seeds.seed_crops.plan", writing_plan)
    with pytest.raises(Exception, match="read-only transaction"):
        _run()
    assert _crops(empty_db) == []
