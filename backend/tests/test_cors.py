"""CORS: the browser frontend may call the API only from approved origins.

The frontend sends the Firebase ID token in the Authorization header (no cookies), so
credentials are deliberately not allowed and origins are always an explicit list.
"""

import pytest
from fastapi.middleware.cors import CORSMiddleware

from src.core.config import DEFAULT_CORS_ORIGINS, Config
from src.core.errors import UnhandledErrorMiddleware
from src.main import app
from tests.conftest import bearer

LOCAL_DEV_ORIGINS = [
    "http://localhost:5173",
    "http://localhost:5174",
    "http://127.0.0.1:5173",
    "http://127.0.0.1:5174",
]
PRODUCTION_ORIGIN = "https://biponi-phi.vercel.app"

UNAPPROVED_ORIGINS = [
    "https://evil.example",
    "http://localhost:3000",
    "http://localhost:5175",
    "http://localhost",
    "https://localhost:5174",  # wrong scheme
    "http://localhost:5174.evil.example",  # prefix trick
    "https://biponi-phi.vercel.app.evil.example",  # suffix trick
    "http://biponi-phi.vercel.app",  # production host over plain http
    "null",  # sandboxed iframes and file:// pages
]


def preflight(client, origin: str, path: str = "/api/auth/session", method: str = "POST"):
    return client.options(
        path,
        headers={
            "Origin": origin,
            "Access-Control-Request-Method": method,
            "Access-Control-Request-Headers": "authorization,content-type",
        },
    )


# ---------------------------------------------------------------------------
# Allowed origins
# ---------------------------------------------------------------------------
@pytest.mark.parametrize("origin", [*LOCAL_DEV_ORIGINS, PRODUCTION_ORIGIN])
def test_preflight_from_approved_origin_succeeds(client, origin):
    response = preflight(client, origin)
    assert response.status_code == 200
    assert response.headers["access-control-allow-origin"] == origin
    assert "POST" in response.headers["access-control-allow-methods"]
    allowed_headers = response.headers["access-control-allow-headers"].lower()
    assert "authorization" in allowed_headers
    assert "content-type" in allowed_headers
    assert "Origin" in response.headers["vary"]
    # Bearer tokens, not cookies: credentialed CORS is not enabled.
    assert "access-control-allow-credentials" not in response.headers


@pytest.mark.parametrize(
    ("path", "method"),
    [("/api/auth/register", "POST"), ("/api/auth/me", "PATCH"), ("/api/auth/me/profile", "PUT"), ("/api/listings", "GET")],
)
def test_preflight_from_vite_fallback_port_covers_other_endpoints(client, path, method):
    response = preflight(client, "http://localhost:5174", path=path, method=method)
    assert response.status_code == 200
    assert response.headers["access-control-allow-origin"] == "http://localhost:5174"


def test_post_session_from_localhost_5174_proceeds(client, fake_verifier):
    response = client.post(
        "/api/auth/session",
        headers={**bearer("new-token"), "Origin": "http://localhost:5174", "Content-Type": "application/json"},
    )
    assert response.status_code == 200
    assert response.json()["status"] == "needs_registration"
    assert response.headers["access-control-allow-origin"] == "http://localhost:5174"
    assert "access-control-allow-credentials" not in response.headers


def test_error_responses_from_approved_origin_carry_cors_headers(client, fake_verifier):
    # The frontend must be able to read 401 bodies to show the right message.
    response = client.post(
        "/api/auth/session",
        headers={**bearer("garbage"), "Origin": "http://127.0.0.1:5174"},
    )
    assert response.status_code == 401
    assert response.headers["access-control-allow-origin"] == "http://127.0.0.1:5174"


# ---------------------------------------------------------------------------
# Unapproved origins
# ---------------------------------------------------------------------------
@pytest.mark.parametrize("origin", UNAPPROVED_ORIGINS)
def test_preflight_from_unapproved_origin_is_rejected(client, origin):
    response = preflight(client, origin)
    assert response.status_code == 400
    assert "access-control-allow-origin" not in response.headers


@pytest.mark.parametrize("origin", UNAPPROVED_ORIGINS)
def test_simple_request_from_unapproved_origin_gets_no_cors_headers(client, origin):
    response = client.get("/health", headers={"Origin": origin})
    assert response.status_code == 200  # the server answers; the browser withholds it
    assert "access-control-allow-origin" not in response.headers


# ---------------------------------------------------------------------------
# Configuration
# ---------------------------------------------------------------------------
def test_defaults_keep_production_and_add_local_dev_origins():
    for origin in [*LOCAL_DEV_ORIGINS, PRODUCTION_ORIGIN]:
        assert origin in DEFAULT_CORS_ORIGINS
    assert "*" not in DEFAULT_CORS_ORIGINS
    assert all(o.startswith(("http://localhost:", "http://127.0.0.1:", "https://")) for o in DEFAULT_CORS_ORIGINS)


def test_cors_middleware_is_outermost_and_never_wildcard():
    # user_middleware runs outermost first: CORS wraps everything, including the handler that
    # turns unexpected errors into readable 500s (so those keep their CORS headers too).
    assert [m.cls for m in app.user_middleware] == [CORSMiddleware, UnhandledErrorMiddleware]
    cors = [m for m in app.user_middleware if m.cls is CORSMiddleware]
    options = cors[0].kwargs
    assert "*" not in options["allow_origins"]
    assert options["allow_credentials"] is False
    assert not options.get("allow_origin_regex")
    assert {"GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"} <= set(options["allow_methods"])
    assert {"Authorization", "Content-Type"} <= set(options["allow_headers"])


def test_env_override_replaces_defaults_and_normalises(monkeypatch):
    monkeypatch.setenv("CORS_ORIGINS", " https://app.example/ , http://localhost:5174 ,, ")
    assert Config().CORS_ORIGINS == ["https://app.example", "http://localhost:5174"]


def test_empty_env_override_uses_defaults(monkeypatch):
    monkeypatch.setenv("CORS_ORIGINS", "")
    assert Config().CORS_ORIGINS == list(DEFAULT_CORS_ORIGINS)


def test_wildcard_origin_is_refused(monkeypatch):
    monkeypatch.setenv("CORS_ORIGINS", "http://localhost:5174,*")
    with pytest.raises(ValueError, match="explicit origins"):
        Config()
