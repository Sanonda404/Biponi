"""Road-routing rules (Milestone 6), no database: never a guessed or straight-line route."""

from __future__ import annotations

import json

import pytest

from src.schemas.transport import LatLng
from src.services import routing_services as routing

A = LatLng(lat=24.8466, lng=89.3712)
B = LatLng(lat=23.7461, lng=90.3742)


class _Response:
    def __init__(self, payload):
        self.body = json.dumps(payload).encode()

    def read(self, _limit=None):
        return self.body

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


@pytest.fixture(autouse=True)
def _clean(monkeypatch):
    monkeypatch.delenv("ROUTING_OSRM_URL", raising=False)
    monkeypatch.delenv("ROUTING_TIMEOUT_SECONDS", raising=False)
    routing.clear_cache()
    yield
    routing.clear_cache()


def _serve(monkeypatch, payload, calls=None):
    def fake(req, timeout):
        if calls is not None:
            calls.append((req.full_url, timeout))
        if isinstance(payload, Exception):
            raise payload
        return _Response(payload)
    monkeypatch.setattr(routing.urllib.request, "urlopen", fake)


def _ok(points):
    return {"code": "Ok", "routes": [{"distance": 12_345.0, "duration": 1_830.0,
                                      "geometry": {"coordinates": points}}]}


def test_unconfigured_means_unavailable(monkeypatch):
    _serve(monkeypatch, AssertionError("must not be called"))
    route = routing.road_route(A, B)
    assert route.available is False and route.geometry == [] and route.reason == routing.NOT_CONFIGURED


@pytest.mark.parametrize("url", ["ftp://router", "file:///etc/passwd", "router.local", "javascript:alert(1)"])
def test_only_http_urls_are_accepted(monkeypatch, url):
    monkeypatch.setenv("ROUTING_OSRM_URL", url)
    assert routing.routing_url() is None


def test_missing_endpoint_means_unavailable(monkeypatch):
    monkeypatch.setenv("ROUTING_OSRM_URL", "https://osrm.example.test")
    assert routing.road_route(None, B).available is False
    assert routing.road_route(A, None).available is False


def test_a_route_is_parsed_and_cached(monkeypatch):
    monkeypatch.setenv("ROUTING_OSRM_URL", "https://osrm.example.test/")
    monkeypatch.setenv("ROUTING_TIMEOUT_SECONDS", "99")
    calls = []
    _serve(monkeypatch, _ok([[89.3712, 24.8466], [89.8, 24.2], [90.3742, 23.7461]]), calls)
    route = routing.road_route(A, B)
    assert route.available and route.distance_km == 12.3 and route.duration_min == 31
    assert [(p.lat, p.lng) for p in route.geometry][1] == (24.2, 89.8)
    assert route.provider == "osrm.example.test"
    url, timeout = calls[0]
    assert url.startswith("https://osrm.example.test/route/v1/driving/89.371200,24.846600;90.374200,23.746100?")
    assert timeout == 15.0  # clamped
    routing.road_route(A, B)
    assert len(calls) == 1  # served from the cache


@pytest.mark.parametrize("payload", [
    {"code": "NoRoute", "routes": []},
    {"code": "Ok", "routes": []},
    _ok([[89.37, 24.84]]),  # a single point is not a route
    TimeoutError(),
    ValueError("bad json"),
])
def test_failures_never_become_a_route(monkeypatch, payload):
    monkeypatch.setenv("ROUTING_OSRM_URL", "https://osrm.example.test")
    _serve(monkeypatch, payload)
    route = routing.road_route(A, B)
    assert route.available is False and route.geometry == [] and route.reason == routing.FAILED


def test_long_geometries_are_thinned_but_keep_both_ends(monkeypatch):
    monkeypatch.setenv("ROUTING_OSRM_URL", "https://osrm.example.test")
    points = [[89.0 + i / 10_000, 24.0 + i / 10_000] for i in range(2_000)]
    _serve(monkeypatch, _ok(points))
    route = routing.road_route(A, B)
    assert len(route.geometry) == routing.MAX_GEOMETRY_POINTS
    assert route.geometry[0].lng == 89.0 and route.geometry[-1].lng == pytest.approx(89.1999)
