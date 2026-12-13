"""Road routes from an OSRM-compatible routing service (optional; Milestone 6).

Configured with ROUTING_OSRM_URL (e.g. a self-hosted OSRM server). Nothing is configured by
default, and then every route is reported as unavailable: the app never presents a
straight line as a road route. The public OSRM demo server is NOT suitable for production
(usage policy); host your own or use a provider whose terms allow it.

Only coordinates are sent (never names or ids). Results are cached for five minutes per
~100 m grid cell pair so polling clients do not hammer the provider.
"""

from __future__ import annotations

import json
import logging
import math
import os
import threading
import time
import urllib.parse
import urllib.request

from src.schemas.tracking import RouteOut
from src.schemas.transport import LatLng

log = logging.getLogger(__name__)

NOT_CONFIGURED = "No road-routing service is configured."
FAILED = "The road-routing service did not return a route."
MAX_GEOMETRY_POINTS = 400
_CACHE_SECONDS = 300
_cache: dict[tuple, tuple[float, RouteOut]] = {}
_lock = threading.Lock()


def routing_url() -> str | None:
    url = os.environ.get("ROUTING_OSRM_URL", "").strip().rstrip("/")
    if not url:
        return None
    parsed = urllib.parse.urlparse(url)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        log.warning("ROUTING_OSRM_URL is not an http(s) URL; routing disabled")
        return None
    return url


def _timeout() -> float:
    try:
        return min(15.0, max(1.0, float(os.environ.get("ROUTING_TIMEOUT_SECONDS", "4"))))
    except ValueError:
        return 4.0


def _thin(points: list[LatLng]) -> list[LatLng]:
    if len(points) <= MAX_GEOMETRY_POINTS:
        return points
    step = len(points) / (MAX_GEOMETRY_POINTS - 1)
    thinned = [points[int(i * step)] for i in range(MAX_GEOMETRY_POINTS - 1)]
    thinned.append(points[-1])
    return thinned


def _fetch(base: str, a: LatLng, b: LatLng) -> RouteOut:
    path = f"/route/v1/driving/{a.lng:.6f},{a.lat:.6f};{b.lng:.6f},{b.lat:.6f}"
    url = base + path + "?overview=simplified&geometries=geojson&alternatives=false&steps=false"
    request = urllib.request.Request(url, headers={"User-Agent": "biponi-backend"})
    with urllib.request.urlopen(request, timeout=_timeout()) as response:  # noqa: S310 (scheme checked)
        payload = json.loads(response.read(2_000_000))
    if payload.get("code") != "Ok" or not payload.get("routes"):
        return RouteOut(available=False, reason=FAILED)
    route = payload["routes"][0]
    coordinates = route.get("geometry", {}).get("coordinates") or []
    geometry = [LatLng(lat=float(c[1]), lng=float(c[0])) for c in coordinates
                if isinstance(c, (list, tuple)) and len(c) >= 2]
    if len(geometry) < 2:
        return RouteOut(available=False, reason=FAILED)
    return RouteOut(
        available=True,
        distance_km=round(float(route["distance"]) / 1000, 1),
        duration_min=float(math.ceil(float(route["duration"]) / 60)),  # never promise early
        geometry=_thin(geometry),
        provider=urllib.parse.urlparse(base).netloc,
    )


def road_route(a: LatLng | None, b: LatLng | None) -> RouteOut:
    if a is None or b is None:
        return RouteOut(available=False, reason="The route needs both a start and a destination.")
    base = routing_url()
    if base is None:
        return RouteOut(available=False, reason=NOT_CONFIGURED)
    key = (base, round(a.lat, 3), round(a.lng, 3), round(b.lat, 3), round(b.lng, 3))
    now = time.monotonic()
    with _lock:
        hit = _cache.get(key)
        if hit and hit[0] > now:
            return hit[1]
    try:
        result = _fetch(base, a, b)
    except Exception as exc:  # network, timeout, bad JSON: report unavailable, never guess
        log.warning("routing request failed: %s", type(exc).__name__)
        result = RouteOut(available=False, reason=FAILED)
    with _lock:
        if len(_cache) > 1000:
            _cache.clear()
        _cache[key] = (now + (_CACHE_SECONDS if result.available else 30), result)
    return result


def clear_cache() -> None:
    with _lock:
        _cache.clear()
