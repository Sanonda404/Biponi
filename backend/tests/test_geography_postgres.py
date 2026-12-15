"""GET /api/geography/hierarchy (registration's location lists) against a REAL throwaway
PostgreSQL. Skipped unless BIPONI_PG_TEST_URL is set (see tests/pg_support.py).

The lists carry the database ids registration stores, each district names its division
(Bogura -> Rajshahi), upazilas and unions come only for the chosen parent, and no boundary
polygon is ever sent.
"""

from __future__ import annotations

import pytest

from tests.conftest import bearer
from tests.pg_support import build_database, requires_postgres
from tests.test_marketplace_postgres import GEOGRAPHY

pytestmark = requires_postgres

PATH = "/api/geography/hierarchy"
EXTRA = """
INSERT INTO divisions (division_id, name_en, name_bn) VALUES (2, 'Dhaka Division', 'ঢাকা বিভাগ');
INSERT INTO districts (district_id, division_id, name_en, name_bn) VALUES (30, 2, 'Gazipur', 'গাজীপুর');
"""


@pytest.fixture
def geo(pg_engine, pg_client_factory):
    build_database(pg_engine, GEOGRAPHY + EXTRA)
    client, _ = pg_client_factory(pg_engine)
    return client


def get(client, query="", token="new-token-2"):
    return client.get(PATH + query, headers=bearer(token) if token else {})


def test_needs_a_verified_sign_in_but_not_an_account(geo):
    assert get(geo, token=None).status_code == 401
    assert get(geo, token="bad-token").status_code == 401
    assert get(geo).status_code == 200           # signed in, not registered yet


def test_divisions_and_districts_with_their_division(geo):
    data = get(geo).json()
    assert [(d["id"], d["name_en"]) for d in data["divisions"]] == [(2, "Dhaka Division"), (1, "Rajshahi Division")]
    districts = {d["name_en"]: d for d in data["districts"]}
    assert districts["Bogura"] == {"id": 10, "division_id": 1, "name_en": "Bogura", "name_bn": "বগুড়া"}
    assert districts["Gazipur"]["division_id"] == 2
    assert data["upazilas"] == [] and data["unions"] == []


def test_upazilas_of_the_chosen_district_only(geo):
    data = get(geo, "?district_id=10").json()
    assert data["upazilas"] == [{"id": 100, "district_id": 10, "name_en": "Sherpur", "name_bn": "শেরপুর"}]
    assert data["unions"] == []


def test_unions_of_the_chosen_upazila_only(geo):
    data = get(geo, "?district_id=10&upazila_id=100").json()
    assert [(u["id"], u["upazila_id"]) for u in data["unions"]] == [(1001, 100), (1002, 100)]
    # An upazila outside the chosen district gives no unions (a stale pair cannot mix).
    assert get(geo, "?district_id=10&upazila_id=200").json()["unions"] == []
    assert get(geo, "?upazila_id=100").json()["unions"] == []


def test_no_boundaries_are_sent(geo):
    body = get(geo, "?district_id=10&upazila_id=100").text
    assert "geom" not in body and "path" not in body


@pytest.mark.parametrize("query", ["?district_id=0", "?district_id=-1", "?district_id=abc", "?upazila_id=1.5"])
def test_bad_ids_are_rejected(geo, query):
    assert get(geo, query).status_code == 422


# ---------------------------------------------------------------------------
# One level at a time (/divisions, /districts, /upazilas, /unions)
# ---------------------------------------------------------------------------
def level(client, path, token="new-token-2"):
    return client.get("/api/geography/" + path, headers=bearer(token) if token else {})


@pytest.mark.parametrize("path", ["divisions", "districts?division_id=1", "upazilas?district_id=10",
                                  "unions?upazila_id=100"])
def test_each_level_needs_a_sign_in(geo, path):
    assert level(geo, path, token=None).status_code == 401
    assert level(geo, path, token="bad-token").status_code == 401
    answer = level(geo, path)
    assert answer.status_code == 200
    assert answer.headers["Cache-Control"] == "private, max-age=3600"


def test_each_level_lists_only_the_chosen_parent(geo):
    assert level(geo, "divisions").json() == [{"id": 2, "en": "Dhaka Division", "bn": "ঢাকা বিভাগ"},
                                              {"id": 1, "en": "Rajshahi Division", "bn": "রাজশাহী বিভাগ"}]
    assert level(geo, "districts?division_id=2").json() == [{"id": 30, "division_id": 2, "en": "Gazipur",
                                                             "bn": "গাজীপুর"}]
    assert [d["id"] for d in level(geo, "districts?division_id=1").json()] == [10, 20]
    assert level(geo, "upazilas?district_id=10").json() == [{"id": 100, "district_id": 10, "en": "Sherpur",
                                                            "bn": "শেরপুর"}]
    assert level(geo, "upazilas?district_id=30").json() == []
    assert [(u["id"], u["upazila_id"]) for u in level(geo, "unions?upazila_id=100").json()] == [(1001, 100), (1002, 100)]


@pytest.mark.parametrize("path", ["districts", "districts?division_id=0", "upazilas?district_id=abc", "unions"])
def test_each_level_needs_a_valid_parent(geo, path):
    assert level(geo, path).status_code == 422
