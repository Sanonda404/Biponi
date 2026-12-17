"""Milestone 6 live driver tracking and delivery points against a REAL throwaway PostgreSQL.

Skipped unless BIPONI_PG_TEST_URL is set. Reuses the Milestone 5 transport seed and helpers
(a real order, request, offer, acceptance and assignment through the API), then covers:
consent, start / pause / resume / stop, rate limiting, who may read positions (buyer,
farmer, assigned driver only), that tracking and its trail end with the delivery, the
buyer's delivery point and its privacy, and road routes (provider mocked; never a straight
line presented as a route).
"""

from __future__ import annotations

import json

import pytest

from src.services import routing_services
from tests.test_transport_postgres import (  # noqa: F401  (transport is a fixture)
    B,
    B2,
    BUYER,
    D,
    D2,
    DRIVER,
    DRIVER_2_PHONE,
    DRIVER_PHONE,
    F,
    ORDER,
    OTHER_ORDER,
    assigned_job,
    call,
    handover,
    offer,
    request,
    sql,
    transport,
)
from tests.pg_support import requires_postgres

pytestmark = requires_postgres

HERE = {"lat": 24.8466, "lng": 89.3712, "accuracy_m": 12.5}
LATER = {"lat": 24.6000, "lng": 89.6000, "accuracy_m": 20}


def tracking(client, job, token=B):
    return call(client, "GET", f"/api/transport/jobs/{job}/tracking", token)


def act(client, job, action, token=D, **kwargs):
    return call(client, "POST", f"/api/transport/jobs/{job}/tracking/{action}", token, **kwargs)


def ping(client, job, token=D, **position):
    return call(client, "POST", f"/api/transport/jobs/{job}/tracking/location", token, json=position or HERE)


def allow_next_ping(Session, job):
    """Move the last report back in time instead of sleeping through the rate limit."""
    sql(Session, "UPDATE delivery_tracking SET last_reported_at = last_reported_at - interval '30 seconds'"
                 " WHERE job_id = :j", j=job)


def pings(Session, job):
    return sql(Session, "SELECT count(*) FROM driver_location_pings WHERE job_id = :j", j=job)[0][0]


@pytest.fixture(autouse=True)
def _no_routing(monkeypatch):
    monkeypatch.delenv("ROUTING_OSRM_URL", raising=False)
    routing_services.clear_cache()


def test_full_tracking_lifecycle(transport):
    client, Session = transport
    job = assigned_job(client, Session)

    before = tracking(client, job).json()
    assert before["status"] == "off" and before["position"] is None and before["can_share"] is False
    assert tracking(client, job, D).json()["can_share"] is True

    assert act(client, job, "start", json={}).status_code == 422  # consent is required
    assert act(client, job, "start", json={"consent": False}).status_code == 422
    started = act(client, job, "start", json={"consent": True})
    assert started.status_code == 200, started.text
    assert started.json()["status"] == "active" and started.json()["consent_at"]
    notes = sql(Session, "SELECT count(*) FROM notifications WHERE title = 'Live location sharing started'")[0][0]
    assert notes == 2  # buyer and farmer are told

    first = ping(client, job)
    assert first.status_code == 200, first.text
    too_soon = ping(client, job, **LATER)
    assert too_soon.status_code == 429 and int(too_soon.headers["Retry-After"]) >= 1
    allow_next_ping(Session, job)
    assert ping(client, job, **LATER).status_code == 200

    for token in (B, F, D):
        seen = tracking(client, job, token).json()
        assert seen["status"] == "active" and seen["freshness"] == "live"
        assert seen["position"]["lat"] == pytest.approx(24.6) and seen["position"]["accuracy_m"] == 20
        assert len(seen["trail"]) == 2
    assert tracking(client, job, F).json()["can_share"] is False

    assert act(client, job, "pause").json()["status"] == "paused"
    allow_next_ping(Session, job)
    assert ping(client, job).status_code == 409
    paused_view = tracking(client, job).json()
    assert paused_view["status"] == "paused" and paused_view["position"] is not None
    assert act(client, job, "pause").status_code == 409
    assert act(client, job, "resume").json()["status"] == "active"
    assert act(client, job, "resume").status_code == 409

    assert call(client, "POST", f"/api/transport/jobs/{job}/start", D).status_code in (200, 201)
    for pct in (10, 25, 50, 75):
        assert call(client, "POST", f"/api/transport/jobs/{job}/progress", D,
                    json={"progress_pct": pct}).status_code in (200, 201)
    allow_next_ping(Session, job)
    assert ping(client, job).status_code == 200
    assert call(client, "POST", f"/api/transport/jobs/{job}/progress", D,
                json={"progress_pct": 100, **handover(client, job)}).status_code in (200, 201)

    ended = tracking(client, job).json()
    assert ended["status"] == "stopped" and ended["stop_reason"] == "delivered"
    assert ended["position"] is None and ended["trail"] == []
    assert pings(Session, job) == 0  # the trail is deleted when the delivery ends
    assert sql(Session, "SELECT last_lat FROM delivery_tracking WHERE job_id = :j", j=job)[0][0] is None
    allow_next_ping(Session, job)
    assert ping(client, job).status_code == 409
    assert act(client, job, "start", json={"consent": True}).status_code == 409
    assert act(client, job, "resume").status_code == 409


def test_only_the_parties_see_the_position(transport):
    client, Session = transport
    job = assigned_job(client, Session)
    assert act(client, job, "start", json={"consent": True}).status_code == 200
    assert ping(client, job).status_code == 200

    assert tracking(client, job, B2).status_code == 404  # unrelated buyer
    assert tracking(client, job, D2).status_code == 404  # another driver
    assert tracking(client, job, None).status_code == 401
    assert act(client, job, "start", D2, json={"consent": True}).status_code == 404
    assert ping(client, job, D2).status_code == 404
    assert act(client, job, "stop", D2).status_code == 404
    assert act(client, job, "start", B, json={"consent": True}).status_code == 403  # drivers only
    assert ping(client, job, F).status_code == 403

    # the transport job page and the public marketplace never carry live coordinates
    for token in (D2, B2):
        response = call(client, "GET", f"/api/transport/jobs/{job}", token)
        assert "24.846" not in response.text
    assert "24.846" not in call(client, "GET", "/api/listings", B2).text
    body = tracking(client, job, B).text
    for secret in (DRIVER, BUYER, DRIVER_PHONE, DRIVER_2_PHONE, '"driver_id"', '"phone"'):
        assert secret not in body


def test_positions_are_validated(transport):
    client, Session = transport
    job = assigned_job(client, Session)
    act(client, job, "start", json={"consent": True})
    for bad in ({"lat": 51.5, "lng": -0.12}, {"lat": 24.8}, {"lat": "x", "lng": 90},
                {"lat": 24.8, "lng": 90.1, "accuracy_m": -1}, {"lat": 24.8, "lng": 90.1, "accuracy_m": 99999},
                {"lat": 24.8, "lng": 90.1, "speed": 10}):
        assert call(client, "POST", f"/api/transport/jobs/{job}/tracking/location", D, json=bad).status_code == 422, bad
    assert pings(Session, job) == 0


def test_tracking_needs_an_assigned_delivery(transport):
    client, Session = transport
    open_job = request(client, Session).json()["job_id"]
    offer(client, open_job, D)
    assert act(client, open_job, "start", json={"consent": True}).status_code == 404  # not assigned to anyone
    assert tracking(client, open_job, D).status_code == 404
    assert tracking(client, open_job, B).json()["status"] == "off"


def test_stopping_deletes_the_trail_and_restart_needs_new_consent(transport):
    client, Session = transport
    job = assigned_job(client, Session)
    act(client, job, "start", json={"consent": True})
    ping(client, job)
    first_consent = sql(Session, "SELECT consent_at FROM delivery_tracking WHERE job_id = :j", j=job)[0][0]
    stopped = act(client, job, "stop").json()
    assert stopped["status"] == "stopped" and stopped["stop_reason"] == "driver" and stopped["position"] is None
    assert pings(Session, job) == 0
    assert ping(client, job).status_code == 409
    restarted = act(client, job, "start", json={"consent": True}).json()
    assert restarted["status"] == "active" and restarted["stop_reason"] is None
    assert sql(Session, "SELECT consent_at FROM delivery_tracking WHERE job_id = :j", j=job)[0][0] >= first_consent


def test_cancelling_the_delivery_stops_tracking(transport):
    client, Session = transport
    job = assigned_job(client, Session)
    act(client, job, "start", json={"consent": True})
    ping(client, job)
    released = call(client, "POST", f"/api/transport/jobs/{job}/cancel", D, json={"reason": "Truck broke down"})
    assert released.status_code == 200, released.text
    view = tracking(client, job).json()
    assert view["status"] == "stopped" and view["stop_reason"] == "cancelled" and view["position"] is None
    assert pings(Session, job) == 0


def test_the_trail_is_capped(transport, monkeypatch):
    client, Session = transport
    from src.services import tracking_services
    monkeypatch.setattr(tracking_services, "MAX_TRAIL_POINTS", 3)
    job = assigned_job(client, Session)
    act(client, job, "start", json={"consent": True})
    for i in range(5):
        allow_next_ping(Session, job)
        assert ping(client, job, lat=24.80 + i / 100, lng=89.30).status_code == 200
    assert pings(Session, job) == 3
    assert [p["lat"] for p in tracking(client, job).json()["trail"]] == pytest.approx([24.82, 24.83, 24.84])


# ---------------------------------------------------------------------------
# delivery point
# ---------------------------------------------------------------------------
POINT = {"lat": 23.7461, "lng": 90.3742, "address": "House 4, Road 2, Dhanmondi, Dhaka"}


def test_the_buyer_sets_the_delivery_point(transport):
    client, Session = transport
    path = f"/api/orders/{ORDER}/delivery-location"
    unset = call(client, "GET", path, B).json()
    assert unset["lat"] is None and unset["can_edit"] is True

    saved = call(client, "PUT", path, B, json=POINT)
    assert saved.status_code == 200, saved.text
    assert saved.json()["lat"] == pytest.approx(23.7461) and saved.json()["address"] == POINT["address"]
    farmer_view = call(client, "GET", path, F).json()
    assert farmer_view["lng"] == pytest.approx(90.3742) and farmer_view["can_edit"] is False

    assert call(client, "PUT", path, F, json=POINT).status_code == 403  # buyers only
    assert call(client, "PUT", path, B2, json=POINT).status_code == 404  # not their order
    assert call(client, "GET", path, B2).status_code == 404
    assert call(client, "GET", path, D).status_code == 404  # no delivery assigned to this driver yet
    for bad in ({**POINT, "lat": 51.5, "lng": -0.1}, {**POINT, "address": "x"}, {"lat": 23.7, "lng": 90.3}):
        assert call(client, "PUT", path, B, json=bad).status_code == 422, bad

    job = assigned_job(client, Session)
    assert call(client, "GET", path, D).status_code == 200  # the assigned driver needs it
    assert call(client, "GET", path, D2).status_code == 404
    buyer_map = call(client, "GET", f"/api/transport/jobs/{job}", B).json()["map"]
    assert buyer_map["destination"]["precision"] == "exact"
    assert buyer_map["destination"]["lat"] == pytest.approx(23.7461)


def test_the_delivery_point_is_private(transport):
    client, Session = transport
    call(client, "PUT", f"/api/orders/{ORDER}/delivery-location", B, json=POINT)
    job = request(client, Session).json()["job_id"]
    seen_by_bidder = call(client, "GET", f"/api/transport/jobs/{job}", D2).json()
    assert seen_by_bidder["map"]["destination"]["precision"] == "area"
    assert "23.7461" not in json.dumps(seen_by_bidder)
    assert "Dhanmondi" not in json.dumps(seen_by_bidder.get("delivery_address") or "")


def test_the_delivery_point_is_locked_after_delivery(transport):
    client, Session = transport
    sql(Session, "UPDATE orders SET status = 'delivered' WHERE order_id = :o", o=OTHER_ORDER)
    assert call(client, "PUT", f"/api/orders/{OTHER_ORDER}/delivery-location", B2, json=POINT).status_code == 409


# ---------------------------------------------------------------------------
# road routes
# ---------------------------------------------------------------------------
class _FakeResponse:
    def __init__(self, payload):
        self.payload = json.dumps(payload).encode()

    def read(self, _limit=None):
        return self.payload

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


def test_routes_come_only_from_the_routing_service(transport, monkeypatch):
    client, Session = transport
    call(client, "PUT", f"/api/orders/{ORDER}/delivery-location", B, json=POINT)
    job = assigned_job(client, Session)

    without = tracking(client, job).json()["route"]
    assert without["available"] is False and without["geometry"] == []
    assert "No road-routing service" in without["reason"]

    requested = []

    def fake_urlopen(req, timeout):
        requested.append(req.full_url)
        return _FakeResponse({"code": "Ok", "routes": [{
            "distance": 201_500.0, "duration": 14_400.0,
            "geometry": {"coordinates": [[89.3712, 24.8466], [89.9, 24.3], [90.3742, 23.7461]]}}]})

    monkeypatch.setenv("ROUTING_OSRM_URL", "https://osrm.example.test")
    monkeypatch.setattr(routing_services.urllib.request, "urlopen", fake_urlopen)
    routing_services.clear_cache()
    route = tracking(client, job).json()["route"]
    assert route["available"] is True and route["from_point"] == "pickup"
    assert route["distance_km"] == 201.5 and route["duration_min"] == 240
    assert len(route["geometry"]) == 3 and route["provider"] == "osrm.example.test"
    assert requested and requested[0].startswith("https://osrm.example.test/route/v1/driving/89.371200,24.846600;")

    act(client, job, "start", json={"consent": True})
    ping(client, job)
    routing_services.clear_cache()
    assert tracking(client, job).json()["route"]["from_point"] == "driver"

    def failing(req, timeout):
        raise TimeoutError

    monkeypatch.setattr(routing_services.urllib.request, "urlopen", failing)
    routing_services.clear_cache()
    failed = tracking(client, job).json()["route"]
    assert failed["available"] is False and failed["geometry"] == []


def test_no_route_without_an_exact_delivery_point(transport, monkeypatch):
    client, Session = transport
    monkeypatch.setenv("ROUTING_OSRM_URL", "https://osrm.example.test")
    job = assigned_job(client, Session)
    route = tracking(client, job).json()["route"]
    assert route["available"] is False and "exact delivery point" in route["reason"]
