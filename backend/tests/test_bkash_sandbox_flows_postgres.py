"""bKash sandbox scenarios end to end: the REAL bKash client (src/services/payment_provider.py)
talking HTTP to a stand-in for the Tokenized Checkout v2 sandbox (tests/bkash_sandbox_double.py),
the real payment services, and a real throwaway PostgreSQL.

Covered: a successful payment, a failed one, insufficient balance, a debit-blocked account, a
cancelled checkout, an expired checkout session, duplicate callbacks, settling by Query Payment,
a refund, bKash refusing to grant a token (bKash then stays off) and Cash on Delivery alongside.
A failed payment never unlocks anything: the order stays unpaid and transport stays locked
until the confirmation fee is really paid.

Skipped unless BIPONI_PG_TEST_URL is set. No network, no credentials, no real money: this does
NOT prove that bKash's real sandbox answers the same way (see docs/payments.md).
"""

from __future__ import annotations

from decimal import Decimal
from urllib.parse import parse_qs, urlparse

import httpx
import pytest

from src.main import app
from src.services.payment_provider import BkashProvider, get_payment_provider
from tests.bkash_sandbox_double import (
    BASE,
    CREDS,
    WALLET_DEBIT_BLOCK,
    WALLET_INSUFFICIENT,
    WALLET_OK,
    BkashSandboxDouble,
)
from tests.pg_support import requires_postgres
from tests.test_payments_postgres import (
    A,
    BUYER,
    ORDER,
    _prepare,
    assert_ledger_balanced,
    bal,
    choose_cod,
    journals,
    key,
    set_policy,
    summary,
)
from tests.test_transport_postgres import B, call, request, sql, titles

pytestmark = requires_postgres


@pytest.fixture
def sandbox(pg_engine, pg_client_factory):
    _prepare(pg_engine)
    client, Session = pg_client_factory(pg_engine)
    double = BkashSandboxDouble()
    provider = BkashProvider(base_url=BASE, credentials=CREDS, timeout=5, transport=httpx.MockTransport(double))
    app.dependency_overrides[get_payment_provider] = lambda: provider
    try:
        set_policy(client)  # buyer fee 1% + 10: the 12,500 order costs 12,635 by bKash
        yield client, Session, double
    finally:
        app.dependency_overrides.pop(get_payment_provider, None)


def start(client, pay="all"):
    response = call(client, "POST", f"/api/orders/{ORDER}/payments/bkash", B, json={"idempotency_key": key(), "pay": pay})
    assert response.status_code == 200, response.text
    body = response.json()
    payment_id = parse_qs(urlparse(body["redirect_url"]).query)["paymentId"][0]
    return body, payment_id


def callback(client, payment_id, status="success"):
    response = call(client, "POST", "/api/payments/bkash/callback", B, json={"payment_id": payment_id, "status": status})
    assert response.status_code == 200, response.text
    return response.json()


def assert_nothing_unlocked(client, Session):
    assert summary(client)["state"] == "unpaid"
    assert journals(Session, "payment_received") == 0
    assert bal(Session, "platform_cash") == 0
    blocked = request(client, Session)  # transport needs the confirmation fee really paid
    assert blocked.status_code == 409 and "confirmation fee" in blocked.json()["detail"]


def test_successful_payment_with_duplicate_callbacks(sandbox):
    client, Session, double = sandbox
    started, pid = start(client)
    assert started["payment"]["amount"] == "12635.00"  # computed by the server, never by the browser
    session = double.sessions[pid]
    assert (session["amount"], session["invoice"]) == ("12635.00", started["payment"]["payment_id"])
    assert session["callback"] == "http://localhost:5173/payments/bkash/return" or session["callback"].endswith(
        "/payments/bkash/return")
    double.customer_pays(pid, WALLET_OK)
    paid = callback(client, pid)
    assert paid["status"] == "paid" and paid["provider_trx_id"] == f"TRX{pid[-8:]}"
    assert paid["payer_account"] == "017*****001"
    # The same return page opened again, and a forged "failure" afterwards: nothing changes.
    assert callback(client, pid)["status"] == "paid"
    assert callback(client, pid, "failure")["status"] == "paid"
    assert double.count("/payment/execute") == 1
    assert journals(Session, "payment_received") == 1
    assert bal(Session, "platform_cash") == Decimal("12635.00")
    assert summary(client)["state"] == "paid"
    assert request(client, Session).status_code == 201  # the fee is paid: transport opens
    assert double.count("/auth/grant-token") == 1
    assert_ledger_balanced(Session)


def test_failed_payment_on_bkash(sandbox):
    client, Session, double = sandbox
    _, pid = start(client)
    failed = callback(client, pid, "failure")  # bKash's page reported a failure; bKash is asked first
    assert failed["status"] == "failed"
    assert double.count("/query/payment") == 1 and double.count("/payment/execute") == 0
    assert_nothing_unlocked(client, Session)


def test_insufficient_balance(sandbox):
    client, Session, double = sandbox
    _, pid = start(client)
    double.customer_pays(pid, WALLET_INSUFFICIENT)
    failed = callback(client, pid)
    assert failed["status"] == "failed" and "enough balance" in failed["failure_reason"]
    assert "Payment failed" in titles(Session, BUYER)
    assert_nothing_unlocked(client, Session)
    # The buyer can try again with another account.
    _, again = start(client)
    double.customer_pays(again, WALLET_OK)
    assert callback(client, again)["status"] == "paid"


def test_debit_blocked_account(sandbox):
    client, Session, double = sandbox
    _, pid = start(client)
    double.customer_pays(pid, WALLET_DEBIT_BLOCK)
    failed = callback(client, pid)  # bKash refuses the execute (HTTP 400, 2037); the query says not paid
    assert failed["status"] == "failed" and "blocked" in failed["failure_reason"]
    assert double.count("/query/payment") == 1
    assert_nothing_unlocked(client, Session)


def test_cancelled_checkout(sandbox):
    client, Session, double = sandbox
    _, pid = start(client)
    cancelled = callback(client, pid, "cancel")
    assert cancelled["status"] == "cancelled"
    assert double.count("/payment/execute") == 0
    assert summary(client)["live_payment"] is None
    assert_nothing_unlocked(client, Session)


def test_a_success_redirect_without_paying_is_not_a_payment(sandbox):
    client, Session, double = sandbox
    _, pid = start(client)
    forged = callback(client, pid)  # "status=success" typed into the address bar
    assert forged["status"] == "failed"
    assert_nothing_unlocked(client, Session)


def test_expired_checkout_session(sandbox):
    client, Session, double = sandbox
    started, pid = start(client)
    payment_id = started["payment"]["payment_id"]
    sql(Session, "UPDATE order_payments SET expires_at = now() - interval '1 minute',"
                 " updated_at = now() - interval '2 hours' WHERE payment_id = :p", p=payment_id)
    detail = call(client, "GET", f"/api/payments/{payment_id}", B)  # looking at it settles it with bKash
    assert detail.status_code == 200 and detail.json()["status"] == "expired"
    assert double.count("/query/payment") == 1
    assert_nothing_unlocked(client, Session)
    assert callback(client, pid)["status"] == "expired"  # a late return changes nothing
    assert double.count("/payment/execute") == 0


def test_a_lost_execute_answer_is_settled_by_query_payment(sandbox):
    client, Session, double = sandbox
    double.execute_times_out = True
    _, pid = start(client)
    double.customer_pays(pid, WALLET_OK)
    paid = callback(client, pid)
    assert paid["status"] == "paid"
    assert double.count("/payment/execute") == 1 and double.count("/query/payment") == 1
    assert journals(Session, "payment_received") == 1
    assert_ledger_balanced(Session)


def _verifying_since(Session, pid, minutes):
    sql(Session, "UPDATE order_payments SET updated_at = now() - make_interval(mins => :m) "
                 "WHERE provider_payment_id = :p", m=minutes, p=pid)
    return sql(Session, "SELECT payment_id FROM order_payments WHERE provider_payment_id = :p", p=pid)[0][0]


def test_an_execute_still_running_at_bkash_is_never_sent_again_and_settles_by_query(sandbox):
    client, Session, double = sandbox
    double.execute_still_running = True  # our client times out while bKash is still working
    _, pid = start(client)
    double.customer_pays(pid, WALLET_OK)
    assert callback(client, pid)["status"] == "verifying"
    payment_id = _verifying_since(Session, pid, 1)
    # The buyer's page polls while bKash still says "Initiated": no second execute (bKash runs a
    # payment id once; a refused repeat must never mark the payment failed), nothing unlocked.
    assert call(client, "GET", f"/api/payments/{payment_id}", B).json()["status"] == "verifying"
    assert double.count("/payment/execute") == 1
    assert summary(client)["state"] == "pending" and journals(Session, "payment_received") == 0
    blocked = request(client, Session)  # a payment still being verified unlocks nothing
    assert blocked.status_code == 409 and "confirmation fee" in blocked.json()["detail"]
    double.finish_execution(pid)  # bKash completes the first execute: the money is captured
    _verifying_since(Session, pid, 1)
    assert call(client, "GET", f"/api/payments/{payment_id}", B).json()["status"] == "paid"
    assert double.count("/payment/execute") == 1
    assert journals(Session, "payment_received") == 1
    assert_ledger_balanced(Session)


def test_an_execute_bkash_never_completes_fails_after_the_wait_and_frees_the_order(sandbox):
    client, Session, double = sandbox
    double.execute_still_running = True
    _, pid = start(client)
    double.customer_pays(pid, WALLET_OK)
    assert callback(client, pid)["status"] == "verifying"
    _verifying_since(Session, pid, 5)  # not long enough to decide
    reconciled = call(client, "POST", "/api/admin/finance/payments/reconcile", A).json()
    assert reconciled["still_pending"] == 1
    payment_id = _verifying_since(Session, pid, 16)  # bKash still says "Initiated" 16 minutes later
    reconciled = call(client, "POST", "/api/admin/finance/payments/reconcile", A).json()
    assert reconciled == {"checked": 1, "paid": 0, "failed": 1, "expired": 0, "still_pending": 0}
    assert double.count("/payment/execute") == 1
    failed = call(client, "GET", f"/api/payments/{payment_id}", B).json()
    assert failed["status"] == "failed" and failed["failure_reason"] == "bKash did not complete the payment."
    assert_nothing_unlocked(client, Session)
    double.execute_still_running = False
    _, pid2 = start(client)  # the order is free again: a new payment can be made
    double.customer_pays(pid2, WALLET_OK)
    assert callback(client, pid2)["status"] == "paid"
    assert journals(Session, "payment_received") == 1
    assert_ledger_balanced(Session)


def test_fee_only_payment_then_refund_after_cancellation(sandbox):
    client, Session, double = sandbox
    started, pid = start(client, pay="fee")
    assert started["payment"]["amount"] == "135.00"
    double.customer_pays(pid, WALLET_OK)
    assert callback(client, pid)["status"] == "paid"
    assert summary(client)["state"] == "partially_paid"
    cancelled = call(client, "POST", f"/api/orders/{ORDER}/cancel", B, json={"reason": "Changed my plans."})
    assert cancelled.status_code == 200, cancelled.text
    refund = summary(client)["refunds"][0]
    assert (refund["status"], refund["amount"]) == ("approved", "135.00")
    processed = call(client, "POST", f"/api/admin/finance/refunds/{refund['refund_id']}/process", A)
    assert processed.status_code == 200 and processed.json()["status"] == "completed", processed.text
    assert [(r["paymentId"], r["amount"]) for r in double.refunds] == [(pid, "135.00")]
    assert call(client, "POST", f"/api/admin/finance/refunds/{refund['refund_id']}/process", A).json()["status"] == "completed"
    assert len(double.refunds) == 1  # processing again refunds nothing twice
    assert bal(Session, "platform_cash") == 0
    assert_ledger_balanced(Session)


def test_bkash_stays_off_when_no_token_is_granted_and_cash_still_works(sandbox):
    client, Session, double = sandbox
    double.grant_fails = True  # e.g. wrong credentials in the backend environment
    config = call(client, "GET", "/api/payments/config", B).json()
    assert config["bkash_available"] is False and config["cod_enabled"] is True
    assert summary(client)["options"]["bkash"] is False
    refused = call(client, "POST", f"/api/orders/{ORDER}/payments/bkash", B, json={"idempotency_key": key()})
    assert refused.status_code == 503
    assert double.count("/auth/grant-token") == 1  # checked once, not on every page view
    assert double.count("/payment/create") == 0
    cod = choose_cod(client)
    assert cod["live_payment"]["method"] == "cod"
    overview = call(client, "GET", "/api/admin/finance/overview", A)
    assert overview.status_code == 200
    assert overview.json()["bkash_configured"] in (True, False)
