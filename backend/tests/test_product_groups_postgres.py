"""Fish, meat and eggs in the marketplace (migration 016) on PostgreSQL (opt-in, BIPONI_PG_TEST_URL).

A fish post carries its own facts (kept fresh, farmed), eggs are counted and never weighed,
crop posts take no such facts, the review queue shows them, and buyers, the catalogue and
the market map can narrow everything to one product group.

Uses the district-agent seed (Bogura has agent AG and farmer FARMER; the catalogue has Guava)
plus the products migration 016 adds.
"""

from __future__ import annotations

from sqlalchemy import text

from tests.pg_support import requires_postgres
from tests.test_district_agents_postgres import (  # noqa: F401  (the api fixture)
    AG,
    B,
    F,
    api,
    call,
    create,
    review,
)

pytestmark = requires_postgres


def product(engine, name: str) -> int:
    with engine.connect() as conn:
        return conn.execute(text("SELECT crop_id FROM crops WHERE name_en = :n"), {"n": name}).scalar_one()


def post(client, crop_id, **body):
    payload = {"crop_id": crop_id, "quantity_kg": "40", "asking_price_per_kg": "320.00", "union_id": 1001, **body}
    return call(client, "POST", "/api/farmer/listings", F, json=payload)


def test_a_fish_post_keeps_its_details_through_review_and_the_marketplace(api):
    client, engine = api
    rui = product(engine, "Rui")
    created = post(client, rui, product_details={"storage": "fresh", "source": "farmed",
                                                 "farming_method": "  Pond   culture "})
    assert created.status_code == 201, created.text
    fish = created.json()
    assert fish["crop"]["product_group"] == "fish"
    assert fish["product_details"] == {"storage": "fresh", "source": "farmed", "farming_method": "Pond culture"}

    queued = call(client, "GET", f"/api/district-agents/listings/{fish['listing_id']}", AG).json()
    assert queued["product_details"]["storage"] == "fresh" and queued["crop_category"] == "fish"
    guava = create(client)["listing_id"]
    for listing_id in (fish["listing_id"], guava):
        assert review(client, AG, listing_id, status="active").status_code == 200

    def ids(**params):
        res = call(client, "GET", "/api/listings", B, params={"page_size": 48, **params})
        assert res.status_code == 200, res.text
        return {i["listing_id"]: i for i in res.json()["items"]}

    assert set(ids(group="fish")) == {fish["listing_id"]}
    assert set(ids(group="crops")) == {guava}
    assert set(ids()) == {fish["listing_id"], guava}
    card = ids(group="fish")[fish["listing_id"]]
    assert card["product_details"]["source"] == "farmed" and card["crop"]["product_group"] == "fish"
    detail = call(client, "GET", f"/api/listings/{fish['listing_id']}", B).json()
    assert detail["product_details"]["storage"] == "fresh"

    # The market map narrows to one group too.
    areas = call(client, "GET", "/api/intelligence/areas", B, params={"group": "fish"}).json()["areas"]
    assert [a["availability"][0]["listings"] for a in areas] == [1]
    everything = call(client, "GET", "/api/intelligence/areas", B).json()["areas"]
    assert [a["availability"][0]["listings"] for a in everything] == [2]
    local = call(client, "GET", "/api/intelligence/listings", B, params={"group": "crops", "district_id": 10}).json()
    assert [i["listing_id"] for i in local["items"]] == [guava]


def test_units_and_details_must_suit_the_product(api):
    client, engine = api
    eggs, rui = product(engine, "Duck eggs"), product(engine, "Rui")
    by_weight = post(client, eggs, selling_unit="kg")
    assert by_weight.status_code == 422 and "unit" in by_weight.text
    counted = post(client, eggs, selling_unit="piece", quantity_kg="300", asking_price_per_kg="15.00",
                   product_details={"packaging": "Trays of 30"})
    assert counted.status_code == 201, counted.text
    # Crops take no fish facts, fish no made-up options or keys.
    assert post(client, 104, product_details={"storage": "fresh"}).status_code == 422
    assert post(client, rui, product_details={"storage": "smoked"}).status_code == 422
    assert post(client, rui, product_details={"colour": "silver"}).status_code == 422
    assert post(client, rui, product_details={"farming_method": "x" * 121}).status_code == 422
    with engine.connect() as conn:
        assert conn.execute(text("SELECT count(*) FROM listings")).scalar() == 1  # only the egg post


def test_the_farmer_edits_or_clears_the_details(api):
    client, engine = api
    fish = post(client, product(engine, "Hilsa"), product_details={"storage": "frozen"}).json()
    path = f"/api/farmer/listings/{fish['listing_id']}"
    edited = call(client, "PATCH", path, F, json={"product_details": {"storage": "fresh", "source": "wild"}})
    assert edited.status_code == 200, edited.text
    assert edited.json()["product_details"] == {"storage": "fresh", "source": "wild"}
    assert call(client, "PATCH", path, F, json={"product_details": {"packaging": "Box"}}).status_code == 422
    cleared = call(client, "PATCH", path, F, json={"product_details": None})
    assert cleared.status_code == 200 and cleared.json()["product_details"] is None


def test_the_catalogue_lists_one_group_at_a_time(api):
    client, _ = api
    def names(group):
        res = call(client, "GET", "/api/crops", F, params={"group": group})
        assert res.status_code == 200, res.text
        return {c["name_en"]: c["product_group"] for c in res.json()}
    assert names("crops") == {"Guava": "crops"}  # crop-only tools never offer fish or eggs
    assert set(names("eggs")) == {"Farm chicken eggs", "Deshi chicken eggs", "Duck eggs", "Quail eggs"}
    meat = names("meat")
    assert len(meat) == 6 and not any("beef" in n.lower() for n in meat)
    assert len(names("fish")) == 12
    assert call(client, "GET", "/api/crops", F, params={"group": "dairy"}).status_code == 422
