"""The bKash client's access-token handling and readiness, against an HTTP-level sandbox double.

bKash blocks an app for an hour after more than two Grant/Refresh Token calls in an hour, and
its documentation shows the Authorization header both with and without "Bearer ". These tests
check that the client renews with the refresh token, never makes a third token request in an
hour, retries a refused token safely (other header form, then one new token), keeps a token
between restarts only when asked to, and reports bKash as ready only when a token is granted.
No network, no credentials.
"""

from __future__ import annotations

import json
from decimal import Decimal

import httpx
import pytest

from src.core.config import Config
from src.services.payment_provider import (
    DEFAULT_FAILURE_REASON,
    BkashProvider,
    ProviderError,
    failure_reason,
)
from tests.bkash_sandbox_double import BASE, CREDS, WALLET_OK, BkashSandboxDouble


class Clock:
    def __init__(self, now: float = 1_000_000.0):
        self.now = now

    def __call__(self) -> float:
        return self.now


def client(double, clock=None, **kwargs) -> BkashProvider:
    return BkashProvider(base_url=BASE, credentials=CREDS, timeout=5, transport=httpx.MockTransport(double),
                         clock=clock or Clock(), **kwargs)


def create(provider) -> str:
    return provider.create_payment(amount=Decimal("135.00"), invoice="inv-1", payer_reference="ORD-1",
                                   callback_url="http://localhost:5173/payments/bkash/return").provider_payment_id


def test_one_token_serves_many_calls_and_is_renewed_with_the_refresh_token():
    double, clock = BkashSandboxDouble(), Clock()
    bkash = client(double, clock)
    for _ in range(3):
        create(bkash)
    assert double.count("/auth/grant-token") == 1 and double.count("/payment/create") == 3
    # 56 minutes later the token is close to expiry: it is renewed with the refresh token.
    clock.now += 56 * 60
    create(bkash)
    assert double.count("/auth/grant-token") == 1 and double.count("/auth/refresh-token") == 1
    refresh_body = [b for p, b in double.requests if p == "/auth/refresh-token"][0]
    assert set(refresh_body) == {"app_key", "app_secret", "refresh_token"}


def test_never_a_third_token_request_within_an_hour():
    double, clock = BkashSandboxDouble(), Clock()
    bkash = client(double, clock)
    create(bkash)                       # token request 1 (grant)
    double.expire_tokens()
    create(bkash)                       # refused -> other form refused -> request 2 (refresh) -> works
    assert double.count("/auth/grant-token") + double.count("/auth/refresh-token") == 2
    double.expire_tokens()
    with pytest.raises(ProviderError) as refused:
        create(bkash)                   # a third request would get the app blocked: not made
    assert refused.value.kind == "unavailable"
    assert double.count("/auth/grant-token") + double.count("/auth/refresh-token") == 2
    clock.now += 3601                   # an hour later it may ask again
    create(bkash)
    assert double.count("/auth/grant-token") + double.count("/auth/refresh-token") == 3


def test_a_refused_header_form_switches_to_the_other_once_and_remembers_it():
    double = BkashSandboxDouble(accept="bearer")
    bkash = client(double)
    pid = create(bkash)
    assert pid.startswith("TR")
    creates = [p for p, _ in double.requests if p == "/payment/create"]
    assert len(creates) == 2  # raw refused (401, nothing created), then Bearer accepted
    assert len(double.sessions) == 1  # the refused attempt created nothing
    bkash.query_payment(pid)
    assert double.count("/query/payment") == 1  # straight to the form that works
    assert double.count("/auth/grant-token") == 1


def test_readiness_needs_a_granted_token_and_failures_are_not_retried_at_once():
    double, clock = BkashSandboxDouble(), Clock()
    double.grant_fails = True
    bkash = client(double, clock)
    ok, reason = bkash.ready()
    assert ok is False and "access token" in reason
    assert CREDS[1] not in reason and CREDS[3] not in reason
    for _ in range(5):
        assert bkash.ready()[0] is False
    assert double.count("/auth/grant-token") == 1  # cached: checkout pages do not hammer bKash
    assert bkash.last_ready_reason == reason
    double.grant_fails = False
    clock.now += 601
    assert bkash.ready() == (True, None)
    assert double.count("/auth/grant-token") == 2


def test_the_optional_token_cache_survives_a_restart_and_holds_no_credentials(tmp_path):
    cache = tmp_path / "bkash_token_cache.json"
    double, clock = BkashSandboxDouble(), Clock()
    create(client(double, clock, token_cache_file=str(cache)))
    restarted = client(double, clock, token_cache_file=str(cache))
    create(restarted)
    assert double.count("/auth/grant-token") == 1  # the restart reused the cached token
    stored = cache.read_text(encoding="utf-8")
    for secret in CREDS:
        assert secret not in stored
    assert json.loads(stored)["id_token"].startswith("id-token-")
    # A cache written for other credentials or another environment is ignored.
    other = BkashProvider(base_url=BASE.replace("sandbox", "other"), credentials=CREDS, timeout=5,
                          transport=httpx.MockTransport(double), clock=clock, token_cache_file=str(cache))
    assert other._token is None


def test_execute_and_query_shapes_against_the_double():
    double = BkashSandboxDouble()
    bkash = client(double)
    pid = create(bkash)
    assert bkash.query_payment(pid).status == "pending"
    double.customer_pays(pid, WALLET_OK)
    done = bkash.execute_payment(pid)
    assert (done.status, done.amount, done.currency, done.invoice) == ("completed", Decimal("135.00"), "BDT", "inv-1")
    assert done.payer_account == "017*****001"
    queried = bkash.query_payment(pid)
    assert (queried.status, queried.invoice, queried.trx_id) == ("completed", "inv-1", done.trx_id)
    again = bkash.execute_payment(pid)
    assert again.error_code == "2117"
    body = [b for p, b in double.requests if p == "/payment/create"][0]
    assert body == {"payerReference": "ORD-1", "callbackURL": "http://localhost:5173/payments/bkash/return",
                    "amount": "135.00", "currency": "BDT", "intent": "sale", "merchantInvoiceNumber": "inv-1"}


def test_buyers_are_told_why_bkash_declined():
    assert "enough balance" in failure_reason("2023")
    assert "blocked" in failure_reason("2037")
    assert "PIN" in failure_reason("2014")
    assert failure_reason("9999") == DEFAULT_FAILURE_REASON
    assert failure_reason(None) == DEFAULT_FAILURE_REASON


# ---------------------------------------------------------------------------------------------
# configuration
# ---------------------------------------------------------------------------------------------
NAMES = ("BKASH_ENABLED", "BKASH_MODE", "BKASH_ENVIRONMENT", "BKASH_BASE_URL", "BKASH_USERNAME", "BKASH_PASSWORD",
         "BKASH_APP_KEY", "BKASH_APP_SECRET", "BKASH_ALLOW_PRODUCTION", "PAYMENT_RETURN_BASE_URL",
         "BKASH_TIMEOUT_SECONDS", "BKASH_AUTH_SCHEME", "BKASH_TOKEN_CACHE_FILE", "CORS_ORIGINS")
SECRETS = dict(BKASH_USERNAME="u", BKASH_PASSWORD="p", BKASH_APP_KEY="k", BKASH_APP_SECRET="s")


def _config(monkeypatch, **env) -> Config:
    for name in NAMES:
        monkeypatch.setenv(name, "")
    monkeypatch.setenv("DATABASE_URL", "postgresql://user@127.0.0.1:1/never_used")
    for name, value in env.items():
        monkeypatch.setenv(name, value)
    monkeypatch.setattr("src.core.config.load_dotenv", lambda *a, **k: None)
    return Config()


def test_bkash_environment_sandbox_with_credentials_is_enough_for_local_testing(monkeypatch):
    sandbox = _config(monkeypatch, BKASH_ENVIRONMENT="sandbox", **SECRETS)
    assert sandbox.bkash_configured and sandbox.BKASH_MODE == "sandbox"
    assert sandbox.PAYMENT_RETURN_BASE_URL == "http://localhost:5173"  # the local frontend
    assert sandbox.BKASH_AUTH_SCHEME == "raw" and sandbox.BKASH_TOKEN_CACHE_FILE is None
    # Nothing set: off. The environment alone (no credentials): off. Explicitly disabled: off.
    assert _config(monkeypatch).bkash_unavailable_reason == "BKASH_ENABLED is not true."
    assert "credentials" in _config(monkeypatch, BKASH_ENVIRONMENT="sandbox").bkash_unavailable_reason
    assert _config(monkeypatch, BKASH_ENVIRONMENT="sandbox", BKASH_ENABLED="false", **SECRETS).bkash_configured is False
    # The older name still works; contradicting names are refused.
    assert _config(monkeypatch, BKASH_MODE="sandbox", **SECRETS).bkash_configured
    with pytest.raises(ValueError):
        _config(monkeypatch, BKASH_ENVIRONMENT="sandbox", BKASH_MODE="production", **SECRETS)
    with pytest.raises(ValueError):
        _config(monkeypatch, BKASH_ENVIRONMENT="live", **SECRETS)
    with pytest.raises(ValueError):
        _config(monkeypatch, BKASH_ENVIRONMENT="sandbox", BKASH_AUTH_SCHEME="basic", **SECRETS)


def test_production_still_needs_every_explicit_switch(monkeypatch):
    production = _config(monkeypatch, BKASH_ENVIRONMENT="production", **SECRETS)
    assert production.PAYMENT_RETURN_BASE_URL is None  # never defaulted outside the sandbox
    assert production.bkash_configured is False and "PAYMENT_RETURN_BASE_URL" in production.bkash_unavailable_reason
    partial = _config(monkeypatch, BKASH_ENVIRONMENT="production", PAYMENT_RETURN_BASE_URL="https://biponi.example",
                      BKASH_BASE_URL="https://merchant.example/v2/tokenized-checkout", **SECRETS)
    assert partial.bkash_configured is False and "BKASH_ALLOW_PRODUCTION" in partial.bkash_unavailable_reason
    ready = _config(monkeypatch, BKASH_ENVIRONMENT="production", BKASH_ALLOW_PRODUCTION="true",
                    BKASH_BASE_URL="https://merchant.example/v2/tokenized-checkout",
                    PAYMENT_RETURN_BASE_URL="https://biponi.example", **SECRETS)
    assert ready.bkash_configured
    shown = repr(ready)
    assert "'u'" not in shown and "'p'" not in shown and "'k'" not in shown and "'s'" not in shown
