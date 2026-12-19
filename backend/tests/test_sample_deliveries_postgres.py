"""Sample deliveries by a company-provided driver (migration 017), on PostgreSQL (opt-in).

The district agent of the farmer's district sees the sample request, enters the driver the
buyer's company provides (not a Biponi driver) and moves the delivery forward; buyer and
farmer see the driver and are notified; the sample request's status follows.
"""

from __future__ import annotations

import pytest
from sqlalchemy import text

from tests.pg_support import requires_postgres
from tests.test_district_agents_postgres import AG, AG2, B, F, call, create, make_api, review

pytestmark = requires_postgres

DRIVER = {"driver_name": "  Rahim Uddin ", "driver_phone": "+880 1711-000111", "vehicle_type": "Pickup van",
          "vehicle_reg_no": "Dhaka Metro-NA 11-2233"}


@pytest.fixture
def api(pg_engine, pg_client_factory):
    return make_api(pg_engine, pg_client_factory)


def _approved_sample(client) -> str:
    listing_id = create(client)["listing_id"]
    assert review(client, AG, listing_id, status="active").status_code == 200
    sample = call(client, "POST", f"/api/listings/{listing_id}/samples", B, json={"quantity_kg": "1"})
    assert sample.status_code == 201, sample.text
    sample_id = sample.json()["sample_id"]
    return sample_id


def _agent_sample(client, token, sample_id):
    listed = call(client, "GET", "/api/district-agents/samples", token)
    assert listed.status_code == 200, listed.text
    return next((s for s in listed.json() if s["sample_id"] == sample_id), None)


def test_agent_assigns_a_company_driver_and_moves_the_delivery(api):
    client, engine = api
    sample_id = _approved_sample(client)

    # visible to the farmer's district agent only, with the trade details
    assert _agent_sample(client, AG2, sample_id) is None
    seen = _agent_sample(client, AG, sample_id)
    assert seen["status"] == "requested" and seen["can_assign"] is False and seen["delivery"] is None
    assert seen["buyer"]["full_name"] and seen["farmer"]["full_name"] and seen["product_en"]
    assert seen["pickup_location"] and seen["delivery_address"]

    # not before the farmer approves; never from another district
    assert call(client, "PUT", f"/api/district-agents/samples/{sample_id}/driver", AG, json=DRIVER).status_code == 409
    assert call(client, "POST", f"/api/samples/{sample_id}/approve", F).status_code == 200
    assert call(client, "PUT", f"/api/district-agents/samples/{sample_id}/driver", AG2, json=DRIVER).status_code == 404
    bad = call(client, "PUT", f"/api/district-agents/samples/{sample_id}/driver", AG, json={**DRIVER, "driver_phone": "abc"})
    assert bad.status_code == 422

    assigned = call(client, "PUT", f"/api/district-agents/samples/{sample_id}/driver", AG, json=DRIVER)
    assert assigned.status_code == 200, assigned.text
    delivery = assigned.json()["delivery"]
    assert delivery["driver_name"] == "Rahim Uddin" and delivery["driver_phone"] == "+8801711000111"
    assert delivery["stage"] == "assigned" and assigned.json()["next_stages"] == ["picked_up", "in_transit", "delivered"]

    # buyer and farmer see the driver on their sample
    for token in (B, F):
        mine = call(client, "GET", f"/api/samples/{sample_id}", token)
        assert mine.status_code == 200
        assert mine.json()["delivery"]["vehicle_reg_no"] == "Dhaka Metro-NA 11-2233"

    # forward only; the sample request follows
    stage = f"/api/district-agents/samples/{sample_id}/stage"
    assert call(client, "POST", stage, AG, json={"stage": "picked_up"}).json()["status"] == "shipped"
    assert call(client, "POST", stage, AG, json={"stage": "picked_up"}).status_code == 409
    assert call(client, "POST", stage, AG, json={"stage": "in_transit"}).status_code == 200
    done = call(client, "POST", stage, AG, json={"stage": "delivered"})
    assert done.json()["status"] == "delivered" and done.json()["delivery"]["delivered_at"]
    assert call(client, "PUT", f"/api/district-agents/samples/{sample_id}/driver", AG, json=DRIVER).status_code == 409
    assert call(client, "GET", f"/api/samples/{sample_id}", B).json()["delivered_at"]

    # buyer and farmer were notified of the assignment and every stage; no Biponi driver involved
    with engine.connect() as conn:
        counts = conn.execute(text(
            "SELECT count(*) FILTER (WHERE ref_type = 'sample_delivery'),"
            " (SELECT count(*) FROM transport_jobs) FROM notifications WHERE ref_id = :sid"
        ), {"sid": sample_id}).one()
    assert counts[0] == 2 * 4
    assert counts[1] == 0
