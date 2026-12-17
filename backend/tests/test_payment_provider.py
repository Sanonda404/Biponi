"""The bKash client and payment configuration, without a network (httpx.MockTransport).

Checks the request shapes the backend sends to bKash Tokenized Checkout, that the access
token is requested once and reused (bKash blocks apps that ask too often), that responses
are reduced to non-secret fields before storage, that timeouts are reported as "unknown"
rather than as failures, and that bKash stays off unless fully configured.
"""

from __future__ import annotations

import json
from decimal import Decimal

import httpx
import pytest

from src.core.config import BKASH_SANDBOX_BASE_URL, Config
from src.services.payment_provider import (
    BkashProvider,
    ProviderError,
    mask_account,
    parse_payment,
    parse_refund,
    sanitize,
)

BASE = "https://tokenized.sandbox.example/v2/tokenized-checkout"
CREDS = ("test-user", "test-pass", "test-app-key", "test-app-secret")


class Recorder:
    def __init__(self, routes):
        self.routes = routes
        self.requests: list[httpx.Request] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        path = request.url.path.replace("/v2/tokenized-checkout", "")
        handler = self.routes[path]
        return handler(request) if callable(handler) else httpx.Response(200, json=handler)


def provider(routes) -> tuple[BkashProvider, Recorder]:
    recorder = Recorder({"/auth/grant-token": {"id_token": "tok-1", "expires_in": 3600, "statusCode": "0000"}, **routes})
    return BkashProvider(base_url=BASE, credentials=CREDS, timeout=5, transport=httpx.MockTransport(recorder)), recorder


def test_create_execute_query_and_refund_requests():
    created = {"paymentID": "TR0011", "bkashURL": "https://sandbox.payment.bkash.com/?paymentId=TR0011",
               "transactionStatus": "Initiated", "statusCode": "0000"}
    executed = {"paymentID": "TR0011", "trxID": "BFD90JRLST", "transactionStatus": "Completed", "amount": "12635.00",
                "currency": "BDT", "merchantInvoiceNumber": "inv-1", "payerAccount": "01770618575"}
    bkash, rec = provider({
        "/payment/create": created, "/payment/execute": executed,
        "/query/payment": {**executed, "verificationStatus": "Complete"},
        "/refund/payment/transaction": {"refundTrxId": "RF1", "refundTransactionStatus": "Completed"},
    })
    session = bkash.create_payment(amount=Decimal("12635"), invoice="inv-1", payer_reference="ORD-1",
                                   callback_url="https://app.example/payments/bkash/return")
    assert (session.provider_payment_id, session.redirect_url) == ("TR0011", created["bkashURL"])
    result = bkash.execute_payment("TR0011")
    assert (result.status, result.trx_id, result.amount, result.invoice) == ("completed", "BFD90JRLST", Decimal("12635.00"), "inv-1")
    assert result.payer_account == "017*****575"
    assert bkash.query_payment("TR0011").status == "completed"
    refund = bkash.refund(provider_payment_id="TR0011", trx_id="BFD90JRLST", amount=Decimal("100"), reason="wet", sku="o-1")
    assert (refund.status, refund.refund_trx_id) == ("completed", "RF1")

    grant, create = rec.requests[0], rec.requests[1]
    assert grant.headers["username"] == "test-user" and grant.headers["password"] == "test-pass"
    assert json.loads(grant.content) == {"app_key": "test-app-key", "app_secret": "test-app-secret"}
    assert create.headers["authorization"] == "tok-1" and create.headers["x-app-key"] == "test-app-key"
    assert json.loads(create.content) == {"payerReference": "ORD-1", "callbackURL": "https://app.example/payments/bkash/return",
                                          "amount": "12635.00", "currency": "BDT", "intent": "sale",
                                          "merchantInvoiceNumber": "inv-1"}
    assert json.loads(rec.requests[2].content) == {"paymentId": "TR0011"}
    # One token for every call (bKash allows only two grants an hour).
    assert [r.url.path.rsplit("/", 1)[-1] for r in rec.requests].count("grant-token") == 1
    assert "test-app-secret" not in repr(bkash) and "tok-1" not in repr(bkash)


def test_timeouts_and_outages_are_unknown_not_failed():
    def timeout(_request):
        raise httpx.ReadTimeout("slow")

    bkash, _ = provider({"/payment/execute": timeout, "/query/payment": lambda r: httpx.Response(503, text="down")})
    with pytest.raises(ProviderError) as slow:
        bkash.execute_payment("TR1")
    assert slow.value.kind == "timeout"
    with pytest.raises(ProviderError) as down:
        bkash.query_payment("TR1")
    assert down.value.kind == "unavailable"


def test_errors_and_unexpected_answers():
    bkash, _ = provider({
        "/payment/execute": {"statusCode": "2062", "statusMessage": "The payment has already been completed",
                             "externalCode": "2062"},
        "/payment/create": {"paymentID": "TR2", "bkashURL": "http://not-https.example/pay"},
    })
    already = bkash.execute_payment("TR2")
    assert (already.status, already.error_code) == ("failed", "2062")
    with pytest.raises(ProviderError) as insecure:
        bkash.create_payment(amount=Decimal("1"), invoice="i", payer_reference="p", callback_url="https://x/y")
    assert insecure.value.kind == "rejected"

    denied = Recorder({"/auth/grant-token": {"statusCode": "2001", "statusMessage": "Invalid App Key"}})
    no_token = BkashProvider(base_url=BASE, credentials=CREDS, timeout=5, transport=httpx.MockTransport(denied))
    with pytest.raises(ProviderError) as no_grant:
        no_token.query_payment("TR3")
    assert no_grant.value.kind == "rejected" and "Invalid App Key" not in str(no_grant.value)


def test_sanitize_keeps_only_safe_fields_and_masks_the_payer():
    raw = {"paymentID": "TR1", "trxID": "T1", "transactionStatus": "Completed", "amount": "10.00",
           "payerAccount": "01770618575", "id_token": "secret-token", "app_secret": "s", "nested": {"a": 1}}
    clean = sanitize(raw)
    assert clean == {"paymentID": "TR1", "trxID": "T1", "transactionStatus": "Completed", "amount": "10.00",
                     "payerAccount": "017*****575"}
    assert sanitize("not a dict") == {}
    assert mask_account("01712345678") == "017*****678" and mask_account(None) is None
    assert parse_payment({"transactionStatus": "Initiated"}).status == "pending"
    assert parse_payment({}).status == "unknown"
    assert parse_refund({"refundTransactionStatus": "Completed", "refundTrxId": "R"}).status == "completed"


def _config(monkeypatch, **env) -> Config:
    for name in ("BKASH_ENABLED", "BKASH_MODE", "BKASH_BASE_URL", "BKASH_USERNAME", "BKASH_PASSWORD", "BKASH_APP_KEY",
                 "BKASH_APP_SECRET", "BKASH_ALLOW_PRODUCTION", "PAYMENT_RETURN_BASE_URL", "BKASH_TIMEOUT_SECONDS",
                 "BKASH_ENVIRONMENT", "BKASH_AUTH_SCHEME", "BKASH_TOKEN_CACHE_FILE"):
        monkeypatch.setenv(name, "")
    monkeypatch.setenv("DATABASE_URL", "postgresql://user@127.0.0.1:1/never_used")
    for name, value in env.items():
        monkeypatch.setenv(name, value)
    monkeypatch.setattr("src.core.config.load_dotenv", lambda *a, **k: None)
    return Config()


FULL = dict(BKASH_ENABLED="true", BKASH_USERNAME="u", BKASH_PASSWORD="p", BKASH_APP_KEY="k", BKASH_APP_SECRET="s",
            PAYMENT_RETURN_BASE_URL="https://biponi.example")


def test_bkash_stays_off_until_fully_configured(monkeypatch):
    assert _config(monkeypatch).bkash_unavailable_reason == "BKASH_ENABLED is not true."
    partial = _config(monkeypatch, **{**FULL, "BKASH_APP_SECRET": ""})
    assert partial.bkash_configured is False and "credentials" in partial.bkash_unavailable_reason
    sandbox = _config(monkeypatch, **FULL)
    assert sandbox.bkash_configured and sandbox.BKASH_BASE_URL == BKASH_SANDBOX_BASE_URL
    production = _config(monkeypatch, **FULL, BKASH_MODE="production")
    assert production.bkash_configured is False and "BKASH_ALLOW_PRODUCTION" in production.bkash_unavailable_reason
    no_url = _config(monkeypatch, **FULL, BKASH_MODE="production", BKASH_ALLOW_PRODUCTION="true")
    assert no_url.bkash_configured is False and "BKASH_BASE_URL" in no_url.bkash_unavailable_reason
    ready = _config(monkeypatch, **FULL, BKASH_MODE="production", BKASH_ALLOW_PRODUCTION="true",
                    BKASH_BASE_URL="https://merchant.example/v2/tokenized-checkout")
    assert ready.bkash_configured
    for config in (sandbox, ready):
        shown = repr(config)
        assert shown.startswith("Config(") and "'u'" not in shown and "'k'" not in shown and "'s'" not in shown
    with pytest.raises(ValueError):
        _config(monkeypatch, **{**FULL, "PAYMENT_RETURN_BASE_URL": "http://insecure.example"})
    with pytest.raises(ValueError):
        _config(monkeypatch, BKASH_MODE="live")


def test_documented_v2_response_shapes():
    """Shapes from developer.bka.sh (Tokenized Checkout v2): the query names the invoice
    merchantInvoice; refund status lists every refund in refundTransactions[]; errors carry
    internalCode / externalCode / errorMessageEn."""
    bkash, rec = provider({
        "/query/payment": {"paymentId": "TR0011", "trxId": "BFD90JRLST", "transactionStatus": "Completed",
                           "verificationStatus": "Complete", "amount": "12635.00", "currency": "BDT",
                           "merchantInvoice": "inv-1", "payerAccount": "01770618575"},
        "/refund/payment/status": {"paymentId": "TR0011", "trxId": "BFD90JRLST", "refundTransactions": [
            {"refundTrxId": "RF1", "refundTransactionStatus": "Completed", "refundAmount": "50.00"},
            {"refundTrxId": "RF2", "refundTransactionStatus": "Completed", "refundAmount": "25.00"},
        ]},
        "/payment/execute": lambda r: httpx.Response(400, json={
            "internalCode": "BKASH-2056", "externalCode": "2056", "errorMessageEn": "Invalid Payment State",
            "errorMessageBn": "অবৈধ পেমেন্ট অবস্থা"}),
    })
    queried = bkash.query_payment("TR0011")
    assert (queried.status, queried.invoice, queried.trx_id) == ("completed", "inv-1", "BFD90JRLST")
    assert queried.raw["merchantInvoice"] == "inv-1"
    state = bkash.refund_status(provider_payment_id="TR0011", trx_id="BFD90JRLST")
    assert (state.status, state.refund_trx_id) == ("completed", "RF2")  # the newest refund
    assert state.raw["refundCount"] == 2 and state.raw["refundAmount"] == "25.00"
    with pytest.raises(ProviderError) as refused:
        bkash.execute_payment("TR0011")
    assert (refused.value.kind, refused.value.code) == ("rejected", "2056")
    assert refused.value.raw["errorMessageEn"] == "Invalid Payment State"
    # "mode" is not a v2 create field and no request ever sends it.
    assert all("mode" not in (json.loads(r.content) if r.content else {}) for r in rec.requests)


def test_every_already_completed_code_leads_to_a_query():
    from src.services.payment_provider import ALREADY_EXECUTED

    assert {"2062", "2068", "2117", "2119"} <= ALREADY_EXECUTED
    for code in sorted(ALREADY_EXECUTED):
        bkash, _ = provider({"/payment/execute": {"statusCode": code, "externalCode": code}})
        result = bkash.execute_payment("TR9")
        assert result.status != "completed" and result.error_code == code
