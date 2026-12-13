"""The API's route table: one owner per method + path, unique operation IDs (no database).

Guards the order-negotiation integration: negotiations, offers and orders are served by
trade_router only, so the thread-based duplicate API (/api/negotiations/threads...) and the
direct-order API (/api/order...) from the incoming branch must not be registered.
"""

from __future__ import annotations

from collections import Counter

from fastapi.routing import APIRoute

from src.main import app


def _routes() -> list[tuple[str, APIRoute]]:
    """Every endpoint as (full path, route). FastAPI 0.16x keeps included routers as branches
    (original_router), so walk them; older versions list APIRoute objects directly."""
    found: list[tuple[str, APIRoute]] = []

    def walk(routes, prefix: str) -> None:
        for route in routes:
            inner = getattr(route, "original_router", None)
            if inner is not None:
                walk(inner.routes, prefix + (getattr(route.include_context, "prefix", "") or ""))
            elif isinstance(route, APIRoute):
                found.append((prefix + route.path, route))

    walk(app.routes, "")
    return found


def test_no_method_and_path_is_registered_twice():
    pairs = Counter((method, path) for path, route in _routes() for method in route.methods)
    assert [pair for pair, count in pairs.items() if count > 1] == []
    # OpenAPI merges a repeated method + path into one operation, so equal counts also mean
    # the walk saw every endpoint (none hidden, none doubled).
    documented = sum(len(operations) for operations in app.openapi()["paths"].values())
    assert sum(pairs.values()) == documented


def test_operation_ids_are_unique():
    operation_ids = Counter(
        operation["operationId"]
        for path in app.openapi()["paths"].values()
        for operation in path.values()
    )
    assert [op for op, count in operation_ids.items() if count > 1] == []


def test_duplicate_negotiation_and_order_apis_are_not_registered():
    paths = {path for path, _ in _routes()}
    assert not [p for p in paths if p.startswith("/api/negotiations/threads")]
    assert not [p for p in paths if p.startswith("/api/negotiations/offers")]
    assert not [p for p in paths if p == "/api/order" or p.startswith("/api/order/")]


def test_trade_workflow_routes_have_one_owner():
    owners = {(method, path): route.endpoint.__module__ for path, route in _routes() for method in route.methods}
    for key in [
        ("POST", "/api/listings/{listing_id}/negotiations"),
        ("GET", "/api/listings/{listing_id}/summary"),
        ("GET", "/api/negotiations"),
        ("GET", "/api/negotiations/{thread_id}"),
        ("POST", "/api/negotiations/{thread_id}/offers"),
        ("POST", "/api/offers/{offer_id}/accept"),
        ("POST", "/api/offers/{offer_id}/reject"),
        ("GET", "/api/orders"),
        ("GET", "/api/orders/{order_id}"),
        ("POST", "/api/orders/{order_id}/cancel"),
    ]:
        assert owners.get(key) == "src.routers.trade_router", key
    assert owners[("POST", "/api/orders/{order_id}/transport")] == "src.routers.transport_router"
    assert owners[("GET", "/api/orders/{order_id}/delivery-location")] == "src.routers.tracking_router"


def test_listing_summary_needs_a_signed_in_user(client):
    response = client.get("/api/listings/40000000-0000-4000-8000-000000000001/summary")
    assert response.status_code == 401
