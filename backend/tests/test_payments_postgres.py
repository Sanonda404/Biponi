"""Payments, COD, refunds, wallets and payouts (migration 009) against a REAL throwaway PostgreSQL.

Skipped unless BIPONI_PG_TEST_URL is set (see tests/pg_support.py). bKash is replaced by
tests/payment_fakes.FakeBkash through the get_payment_provider dependency: no network call,
no credential and no real money is involved. Firebase is mocked; roles, ownership, amounts
and every money movement are decided by the real API code and checked in the ledger.

Policy used by most tests (set through the admin API):
  farmer commission 5%, driver commission 10%, buyer fee 1% + 10, COD fee 20,
  minimum withdrawal 100, withdrawal fee 5.
ORDER is 500 kg potato for 12,500: buyer fee 135, so 12,635 by bKash or 12,655 in cash.
"""

from __future__ import annotations

from decimal import Decimal
from uuid import uuid4

import pytest
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError

from src.main import app
from src.services.payment_provider import get_payment_provider
from tests.conftest import ADMIN_PHONE
from tests.payment_fakes import FakeBkash
from tests.pg_support import build_database, requires_postgres
from tests.test_transport_postgres import (
    B,
    B2,
    BUYER,
    D,
    DRIVER,
    FARMER,
    ORDER,
    ORDER_2,
    OTHER_ORDER,
    POTATO,
    F,
    call,
    day,
    handover,
    latest_offer_id,
    offer,
    order_status,
    request,
    seed,
    sql,
    titles,
)

pytestmark = requires_postgres

ADMIN = "30000000-0000-4000-8000-0000000000aa"
A = "admin-token"
POLICY = {
    "farmer_commission_pct": "5", "driver_commission_pct": "10", "buyer_platform_fee_pct": "1",
    "buyer_platform_fee_fixed": "10", "cod_fee": "20", "cod_max_amount": None, "min_withdrawal": "100",
    "withdrawal_fee": "5", "bkash_enabled": True, "cod_enabled": True, "note": "Test policy",
}
PAYOUT_NUMBER = "01712345678"


def _prepare(pg_engine, **build):
    build_database(pg_engine, seed, **build)
    with pg_engine.begin() as conn:
        conn.execute(text(
            "UPDATE users SET firebase_uid = CASE user_id"
            f" WHEN '{FARMER}' THEN 'uid-farmer' WHEN '{BUYER}' THEN 'uid-buyer'"
            f" WHEN '30000000-0000-4000-8000-000000000003' THEN 'uid-buyer-2' WHEN '{DRIVER}' THEN 'uid-driver' END"
            " WHERE user_id IN (:f, :b, :b2, :d)"
        ), {"f": FARMER, "b": BUYER, "b2": "30000000-0000-4000-8000-000000000003", "d": DRIVER})
        conn.execute(text(f"UPDATE driver_profiles SET verification_status = 'verified', verified_at = now()"
                          f" WHERE user_id = '{DRIVER}'"))
        conn.execute(text(f"INSERT INTO users (user_id, phone, full_name, role, firebase_uid) VALUES"
                          f" ('{ADMIN}', '{ADMIN_PHONE}', 'Finance Admin', 'admin', 'uid-admin')"))


@pytest.fixture
def pay(pg_engine, pg_client_factory):
    _prepare(pg_engine)
    client, Session = pg_client_factory(pg_engine)
    fake = FakeBkash()
    app.dependency_overrides[get_payment_provider] = lambda: fake
    try:
        yield client, Session, fake
    finally:
        app.dependency_overrides.pop(get_payment_provider, None)


# ---------------------------------------------------------------------------
# helpers
# ---------------------------------------------------------------------------
def key() -> str:
    return uuid4().hex


def set_policy(client, **changes):
    response = call(client, "PUT", "/api/admin/finance/settings", A, json={**POLICY, **changes})
    assert response.status_code == 200, response.text
    return response.json()


def start(client, order=ORDER, token=B, idem=None):
    return call(client, "POST", f"/api/orders/{order}/payments/bkash", token, json={"idempotency_key": idem or key()})


def provider_id(started) -> str:
    return started.json()["redirect_url"].rsplit("/", 1)[1]


def callback(client, pid, status="success", token=B):
    return call(client, "POST", "/api/payments/bkash/callback", token, json={"payment_id": pid, "status": status})


def pay_bkash(client, fake, order=ORDER, token=B):
    started = start(client, order, token)
    assert started.status_code == 200, started.text
    pid = provider_id(started)
    fake.approve(pid)
    done = callback(client, pid, token=token)
    assert done.status_code == 200, done.text
    return started.json(), done.json(), pid


def summary(client, order=ORDER, token=B):
    response = call(client, "GET", f"/api/orders/{order}/payment", token)
    assert response.status_code == 200, response.text
    return response.json()


def choose_cod(client, order=ORDER, token=B):
    response = call(client, "POST", f"/api/orders/{order}/payments/cod", token, json={"idempotency_key": key()})
    assert response.status_code == 200, response.text
    return response.json()


def wallet(client, token):
    response = call(client, "GET", "/api/wallet", token)
    assert response.status_code == 200, response.text
    return response.json()


def bal(Session, account, user=None, order=None) -> Decimal:
    query = "SELECT coalesce(sum(amount), 0) FROM ledger_entries WHERE account = :a"
    params = {"a": account}
    if user:
        query += " AND user_id = :u"
        params["u"] = user
    if order:
        query += " AND order_id = :o"
        params["o"] = order
    return Decimal(sql(Session, query, **params)[0][0])


def assert_ledger_balanced(Session):
    assert Decimal(sql(Session, "SELECT coalesce(sum(amount), 0) FROM ledger_entries")[0][0]) == 0
    assert sql(Session, "SELECT journal_id FROM ledger_entries GROUP BY journal_id HAVING sum(amount) <> 0") == []


def journals(Session, kind):
    return sql(Session, "SELECT count(*) FROM ledger_journals WHERE kind = :k", k=kind)[0][0]


def delivery_code(client, order=ORDER):
    return summary(client, order)["cod"]["delivery_code"]


def collect(client, token, code, amount, order=ORDER):
    return call(client, "POST", f"/api/orders/{order}/cod/collect", token, json={"amount": amount, "code": code})


def assign_driver(client, Session, fare="3000"):
    job = request(client, Session).json()["job_id"]
    made = offer(client, job, D, fare)
    assert made.status_code == 201, made.text
    accepted = call(client, "POST", f"/api/transport/offers/{latest_offer_id(made.json(), 'Sumon Ali')}/accept", B)
    assert accepted.status_code == 200, accepted.text
    return job


def drive_to(client, job, last):
    assert call(client, "POST", f"/api/transport/jobs/{job}/start", D).status_code == 200
    for pct in (10, 25, 50, 75, 100):
        if pct > last:
            return
        body = {"progress_pct": pct, **(handover(client, job) if pct == 100 else {})}
        response = call(client, "POST", f"/api/transport/jobs/{job}/progress", D, json=body)
        assert response.status_code in (200, 201), (pct, response.text)


def set_up_withdrawals(client):
    assert call(client, "PUT", "/api/wallet/payout-account", F,
                json={"account_number": "+8801712345678", "holder_name": "Rahima Khatun"}).status_code == 200
    assert call(client, "POST", f"/api/admin/finance/payout-accounts/{FARMER}/verify", A).status_code == 200


# ---------------------------------------------------------------------------
# bKash
# ---------------------------------------------------------------------------
def test_bkash_payment_is_verified_with_bkash_and_shared_out_on_receipt(pay):
    client, Session, fake = pay
    set_policy(client)
    before = summary(client)
    assert before["charges"] == {"subtotal": "12500.00", "delivery_fee": "0.00", "platform_fee": "135.00",
                                 "cod_fee": "0.00", "discount": "0.00", "total": "12635.00"}
    assert (before["state"], before["due"], before["paid"]) == ("unpaid", "12635.00", "0.00")
    assert before["options"]["bkash"] is True and before["options"]["cod"] is True
    # The checkout shows what each method costs; only cash adds the COD fee (20).
    assert (before["options"]["bkash_amount"], before["options"]["cod_amount"]) == ("12635.00", "12655.00")

    started, done, pid = pay_bkash(client, fake)
    assert started["payment"]["status"] == "initiated" and started["payment"]["amount"] == "12635.00"
    assert started["redirect_url"].startswith("https://")
    assert fake.sessions[pid]["invoice"] == started["payment"]["payment_id"]  # merchantInvoiceNumber
    assert fake.sessions[pid]["callback"].endswith("/payments/bkash/return")
    assert done["status"] == "paid" and done["provider_trx_id"] and done["payer_account"] == "017*****678"

    # A duplicate callback (refresh, double click) executes nothing again and posts nothing again.
    again = callback(client, pid)
    assert again.status_code == 200 and again.json()["status"] == "paid"
    assert [c for c in fake.calls if c[0] == "execute"] == [("execute", pid)]
    assert journals(Session, "payment_received") == 1
    assert bal(Session, "platform_cash") == Decimal("12635.00")
    assert bal(Session, "order_escrow", order=ORDER) == Decimal("-12635.00")
    assert "Payment successful" in titles(Session, BUYER)
    assert "Payment received for your order" in titles(Session, FARMER)

    after = summary(client)
    assert (after["state"], after["due"], after["paid"]) == ("paid", "0.00", "12635.00")
    assert after["options"]["bkash"] is False and after["can_confirm_receipt"] is True
    badge = call(client, "GET", f"/api/payments/order-status?order_ids={ORDER}", B).json()
    assert badge == [{"order_id": ORDER, "state": "paid", "due": "0.00", "method": "bkash"}]
    farmer_view = summary(client, token=F)
    assert farmer_view["my_role"] == "farmer" and farmer_view["state"] == "paid"
    assert all(p["redirect_url"] is None for p in farmer_view["payments"])

    # The buyer received the order (no Biponi transport): the escrow is shared out once.
    received = call(client, "POST", f"/api/orders/{ORDER}/confirm-receipt", B)
    assert received.status_code == 200, received.text
    assert order_status(Session) == "delivered"
    assert call(client, "POST", f"/api/orders/{ORDER}/confirm-receipt", B).status_code == 200
    assert journals(Session, "order_allocation") == 1
    farmer = wallet(client, F)
    assert (farmer["available"], farmer["pending"], farmer["withdrawable"]) == ("11875.00", "0.00", "11875.00")
    assert farmer["lifetime_earnings"] == "11875.00"
    assert bal(Session, "platform_revenue") == Decimal("-760.00")  # 625 commission + 135 buyer fee
    assert bal(Session, "order_escrow", order=ORDER) == 0
    assert "Earnings added to your wallet" in titles(Session, FARMER)
    history = call(client, "GET", "/api/wallet/transactions", F).json()
    assert [(t["kind"], t["amount"]) for t in history["items"]] == [("order_allocation", "11875.00")]
    assert_ledger_balanced(Session)

    mine = call(client, "GET", "/api/payments/me", B).json()
    assert mine["total"] == 1 and mine["items"][0]["crop_name"] == "Potato"
    detail = call(client, "GET", f"/api/payments/{done['payment_id']}", B).json()
    assert [e["kind"] for e in detail["events"]] == ["created", "session_created", "callback_success", "paid"]


def test_a_success_redirect_alone_never_marks_an_order_paid(pay):
    client, Session, fake = pay
    started = start(client)
    pid = provider_id(started)
    # The buyer never approved on bKash: the return URL says "success" anyway (forged or replayed).
    forged = callback(client, pid)
    assert forged.status_code == 200 and forged.json()["status"] == "failed"
    assert journals(Session, "payment_received") == 0
    assert summary(client)["state"] == "unpaid"
    assert "Payment failed" in titles(Session, BUYER)

    second = start(client)
    pid2 = provider_id(second)
    assert second.json()["payment"]["payment_id"] != started.json()["payment"]["payment_id"]
    assert callback(client, pid2, token=B2).status_code == 404  # someone else's payment
    assert callback(client, "TR9999999999").status_code == 404  # unknown payment
    assert callback(client, pid2, token=F).status_code == 403  # farmers do not pay
    cancelled = callback(client, pid2, status="cancel")
    assert cancelled.json()["status"] == "cancelled"
    assert summary(client)["live_payment"] is None


def test_bkash_results_that_do_not_match_are_refused(pay):
    client, Session, fake = pay
    fake.amount_override = Decimal("1.00")  # bKash reports another amount than was created
    _, done, _ = pay_bkash(client, fake)
    assert done["status"] == "failed" and "amount" in done["failure_reason"]
    assert journals(Session, "payment_received") == 0
    assert "Payment verification failed" in titles(Session, ADMIN)

    fake.amount_override = None
    _, paid, _ = pay_bkash(client, fake)
    assert paid["status"] == "paid"
    # A second order presenting the SAME bKash transaction id (replay) is refused.
    fake.trx_override = paid["provider_trx_id"]
    _, replay, _ = pay_bkash(client, fake, order=ORDER_2)
    assert replay["status"] == "failed" and "transaction id already used" in replay["failure_reason"]
    assert journals(Session, "payment_received") == 1
    assert_ledger_balanced(Session)


def test_timeouts_are_settled_by_asking_bkash(pay):
    client, Session, fake = pay
    # Execute reached bKash but the answer was lost: Query Payment finds it completed.
    fake.execute_error = "timeout"
    _, done, _ = pay_bkash(client, fake)
    assert done["status"] == "paid"
    assert ("query", fake.calls[-1][1]) == fake.calls[-1]

    # bKash cannot be reached at all: the payment stays "verifying" (never guessed).
    fake.query_error = "unavailable"
    _, stuck, pid = pay_bkash(client, fake, order=ORDER_2)
    assert stuck["status"] == "verifying"
    assert summary(client, ORDER_2)["options"]["bkash"] is False  # no second payment meanwhile
    assert start(client, ORDER_2).status_code == 409

    fake.execute_error = fake.query_error = None
    sql(Session, "UPDATE order_payments SET updated_at = now() - interval '10 minutes' WHERE provider_payment_id = :p", p=pid)
    reconciled = call(client, "POST", "/api/admin/finance/payments/reconcile", A)
    assert reconciled.status_code == 200, reconciled.text
    assert reconciled.json() == {"checked": 1, "paid": 1, "failed": 0, "expired": 0, "still_pending": 0}
    assert summary(client, ORDER_2)["state"] == "paid"
    assert journals(Session, "payment_received") == 2


def test_idempotent_start_resumes_the_open_checkout(pay):
    client, Session, fake = pay
    idem = key()
    first = start(client, idem=idem)
    same = start(client, idem=idem)
    assert same.json()["payment"]["payment_id"] == first.json()["payment"]["payment_id"]
    resumed = start(client)  # a new click while the checkout is still open
    assert resumed.json()["payment"]["payment_id"] == first.json()["payment"]["payment_id"]
    assert resumed.json()["redirect_url"] == first.json()["redirect_url"]
    assert [c[0] for c in fake.calls] == ["create"]
    # Another buyer cannot reuse the key for their own order.
    assert start(client, OTHER_ORDER, B2, idem=idem).status_code == 409
    payment_id = first.json()["payment"]["payment_id"]
    cancelled = call(client, "POST", f"/api/payments/{payment_id}/cancel", B)
    assert cancelled.json()["status"] == "cancelled"
    assert start(client).json()["payment"]["payment_id"] != payment_id
    assert [c[0] for c in fake.calls] == ["create", "create"]


def test_bkash_is_off_without_a_configured_provider_or_when_disabled(pay):
    client, Session, fake = pay
    app.dependency_overrides[get_payment_provider] = lambda: None
    assert start(client).status_code == 503
    assert call(client, "GET", "/api/payments/config", B).json() == {
        "bkash_available": False, "cod_enabled": True, "bkash_mode": None}
    assert summary(client)["options"]["bkash"] is False
    choose_cod(client)  # cash on delivery still works
    app.dependency_overrides[get_payment_provider] = lambda: fake
    set_policy(client, bkash_enabled=False)
    assert start(client, ORDER_2).status_code == 503


def test_group_deal_orders_are_paid_only_after_the_group_closes(pay):
    client, Session, fake = pay
    sql(Session, "INSERT INTO group_buy (listing_id, creator_id, order_id, max_price, status)"
                 " VALUES (:l, :c, :o, 30, 'open')", l=POTATO, c=BUYER, o=ORDER)
    blocked = start(client)
    assert blocked.status_code == 409 and "group deal" in blocked.json()["detail"]
    assert summary(client)["group_deal_open"] is True
    sql(Session, "UPDATE group_buy SET status = 'closed' WHERE order_id = :o", o=ORDER)
    assert start(client).status_code == 200


# ---------------------------------------------------------------------------
# Cash on Delivery
# ---------------------------------------------------------------------------
def test_cod_with_a_biponi_driver_from_choice_to_reconciliation(pay):
    client, Session, fake = pay
    set_policy(client)
    # Since 17 Dec transport waits for the Biponi confirmation fee (135 here), paid with bKash
    # and verified; the rest of the order is then paid in cash. Totals are unchanged.
    fee = call(client, "POST", f"/api/orders/{ORDER}/payments/bkash", B, json={"idempotency_key": key(), "pay": "fee"})
    assert fee.status_code == 200 and fee.json()["payment"]["amount"] == "135.00", fee.text
    fake.approve(provider_id(fee))
    assert callback(client, provider_id(fee)).json()["status"] == "paid"
    job = request(client, Session).json()["job_id"]  # the buyer books transport: they pay the fare
    chosen = choose_cod(client)
    assert chosen["state"] == "cod" and chosen["delivery_fee_pending"] is True
    assert chosen["live_payment"]["amount"] == "12520.00"  # 12,500 + 20 (the fee is paid; fare not agreed yet)
    code = chosen["cod"]["delivery_code"]
    assert len(code) == 6 and code.isdigit()
    assert summary(client, token=F)["cod"]["delivery_code"] is None  # only the buyer sees it
    assert "Buyer chose Cash on Delivery" in titles(Session, FARMER)

    made = offer(client, job, D, "3000")
    accepted = call(client, "POST", f"/api/transport/offers/{latest_offer_id(made.json(), 'Sumon Ali')}/accept", B)
    assert accepted.status_code == 200, accepted.text
    assert summary(client)["live_payment"]["amount"] == "15520.00"  # the fare is now included
    assert "Cash on delivery amount updated" in titles(Session, BUYER)
    assert "Collect cash on delivery" in titles(Session, DRIVER)
    task = call(client, "GET", f"/api/orders/{ORDER}/cod", D)
    assert task.json()["amount_expected"] == "15520.00" and task.json()["can_collect"] is False
    assert code not in task.text

    drive_to(client, job, 75)
    blocked = call(client, "POST", f"/api/transport/jobs/{job}/progress", D, json={"progress_pct": 100})
    assert blocked.status_code == 409 and "Collect the cash" in blocked.json()["detail"]
    wrong_code = collect(client, D, "000000" if code != "000000" else "111111", "15520")
    assert wrong_code.status_code == 422 and "4 attempts left" in wrong_code.json()["detail"]
    wrong_amount = collect(client, D, code, "15000")
    assert wrong_amount.status_code == 422 and "15,520" in wrong_amount.json()["detail"]
    assert collect(client, F, code, "15520").status_code == 403  # the driver delivers, so the driver collects
    collected = collect(client, D, code, "15520")
    assert collected.status_code == 200 and collected.json()["status"] == "collected"
    assert collect(client, D, code, "15520").status_code == 200  # a retried request changes nothing
    done = call(client, "POST", f"/api/transport/jobs/{job}/progress", D, json={"progress_pct": 100})
    assert done.status_code == 201, done.text
    assert order_status(Session) == "delivered"

    farmer, driver = wallet(client, F), wallet(client, D)
    assert (farmer["pending"], farmer["available"]) == ("11875.00", "0.00")
    assert (driver["pending"], driver["available"], driver["cash_to_remit"], driver["withdrawable"]) == (
        "2700.00", "0.00", "15520.00", "0.00")
    assert bal(Session, "platform_revenue") == Decimal("-1080.00")  # 625 + 300 + 135 + 20
    cod = call(client, "GET", "/api/admin/finance/cod?status=collected", A).json()["items"][0]
    assert cod["remittance_due"] == "12820.00" and cod["collector_role"] == "driver"

    url = f"/api/admin/finance/cod/{cod['collection_id']}/reconcile"
    assert call(client, "POST", url, A, json={"remitted_amount": "15520", "reference": "CASH-001"}).status_code == 422
    reconciled = call(client, "POST", url, A, json={"remitted_amount": "12820", "reference": "CASH-001"})
    assert reconciled.status_code == 200 and reconciled.json()["status"] == "reconciled"
    assert call(client, "POST", url, A, json={"remitted_amount": "12820", "reference": "CASH-001"}).status_code == 200
    farmer, driver = wallet(client, F), wallet(client, D)
    assert (farmer["pending"], farmer["available"]) == ("0.00", "11875.00")
    assert (driver["pending"], driver["available"], driver["cash_to_remit"]) == ("0.00", "0.00", "0.00")
    assert driver["lifetime_earnings"] == "2700.00"  # kept from the cash it collected
    assert bal(Session, "platform_cash") == Decimal("12955.00")  # 135 by bKash + 12,820 remitted
    assert "Earnings now available" in titles(Session, FARMER)
    assert_ledger_balanced(Session)


def test_cod_handed_over_by_the_farmer_and_the_code_lock(pay):
    client, Session, fake = pay
    set_policy(client)
    code = choose_cod(client)["cod"]["delivery_code"]
    wrong = "000000" if code != "000000" else "111111"
    assert call(client, "POST", f"/api/orders/{ORDER}/confirm-receipt", B).status_code == 409
    assert collect(client, D, code, "12655").status_code == 404  # not this driver's order
    for attempt in range(4):
        assert collect(client, F, wrong, "12655").status_code == 422
    locked = collect(client, F, wrong, "12655")
    assert locked.status_code == 409 and "Too many" in locked.json()["detail"]
    assert collect(client, F, code, "12655").status_code == 409  # even the right code, until support unlocks
    assert "COD collection locked" in titles(Session, ADMIN)
    collection = call(client, "GET", "/api/admin/finance/cod?status=locked", A).json()["items"][0]
    assert call(client, "POST", f"/api/admin/finance/cod/{collection['collection_id']}/unlock", A).status_code == 200

    handed = collect(client, F, code, "12655")
    assert handed.status_code == 200, handed.text
    assert order_status(Session) == "delivered"
    farmer = wallet(client, F)
    assert (farmer["pending"], farmer["cash_to_remit"], farmer["withdrawable"]) == ("11875.00", "12655.00", "0.00")
    # The farmer keeps their share and remits Biponi's: 625 commission + 135 + 20 fees.
    url = f"/api/admin/finance/cod/{collection['collection_id']}/reconcile"
    assert call(client, "POST", url, A, json={"remitted_amount": "780", "reference": "BK-778"}).status_code == 200
    farmer = wallet(client, F)
    assert (farmer["pending"], farmer["available"], farmer["cash_to_remit"]) == ("0.00", "0.00", "0.00")
    assert bal(Session, "platform_cash") == Decimal("780.00")
    assert bal(Session, "platform_revenue") == Decimal("-780.00")
    assert_ledger_balanced(Session)


def test_switching_between_cod_and_bkash(pay):
    client, Session, fake = pay
    set_policy(client, cod_max_amount="20000")
    choose_cod(client)
    started = start(client)  # the buyer changes their mind: COD is withdrawn
    assert started.status_code == 200
    states = dict(sql(Session, "SELECT method, status FROM order_payments WHERE order_id = :o", o=ORDER))
    assert states == {"cod": "cod_cancelled", "bkash": "initiated"}
    assert sql(Session, "SELECT status FROM cod_collections")[0][0] == "cancelled"
    back = choose_cod(client)  # and back again: the open checkout is closed
    assert back["state"] == "cod"
    set_policy(client, cod_max_amount="1000")
    assert summary(client, ORDER_2)["options"]["cod"] is False
    limited = call(client, "POST", f"/api/orders/{ORDER_2}/payments/cod", B, json={"idempotency_key": key()})
    assert limited.status_code == 409 and "1,000" in limited.json()["detail"]


# ---------------------------------------------------------------------------
# refunds
# ---------------------------------------------------------------------------
def test_cancelling_a_paid_order_queues_a_full_refund_that_admin_processes(pay):
    client, Session, fake = pay
    set_policy(client)
    _, paid, pid = pay_bkash(client, fake)
    cancelled = call(client, "POST", f"/api/orders/{ORDER}/cancel", B, json={"reason": "Changed my plans."})
    assert cancelled.status_code == 200, cancelled.text
    refund = summary(client)["refunds"][0]
    assert (refund["status"], refund["amount"], refund["product_amount"], refund["fee_amount"]) == (
        "approved", "12635.00", "12500.00", "135.00")
    assert "Refund approved" in titles(Session, BUYER) and "Refund to process" in titles(Session, ADMIN)
    assert call(client, "POST", f"/api/admin/finance/refunds/{refund['refund_id']}/process", B).status_code == 403
    processed = call(client, "POST", f"/api/admin/finance/refunds/{refund['refund_id']}/process", A)
    assert processed.status_code == 200 and processed.json()["status"] == "completed"
    assert fake.refunds == [{"payment": pid, "trx": paid["provider_trx_id"], "amount": Decimal("12635.00")}]
    assert bal(Session, "platform_cash") == 0 and bal(Session, "order_escrow", order=ORDER) == 0
    assert summary(client)["state"] == "refunded"
    assert "Refund completed" in titles(Session, BUYER)
    # Processing again changes nothing.
    assert call(client, "POST", f"/api/admin/finance/refunds/{refund['refund_id']}/process", A).json()["status"] == "completed"
    assert len(fake.refunds) == 1
    assert_ledger_balanced(Session)


def test_a_refund_after_settlement_is_reversed_from_the_shares(pay):
    client, Session, fake = pay
    set_policy(client)
    pay_bkash(client, fake)
    call(client, "POST", f"/api/orders/{ORDER}/confirm-receipt", B)
    asked = call(client, "POST", f"/api/orders/{ORDER}/refund-requests", B, json={"reason": "Some sacks were wet."})
    assert asked.status_code == 201 and asked.json()["status"] == "requested"
    assert call(client, "POST", f"/api/orders/{ORDER}/refund-requests", B, json={"reason": "Again"}).status_code == 409
    assert "Buyer asked for a refund" in titles(Session, FARMER)
    refund_id = asked.json()["refund_id"]
    too_much = call(client, "POST", f"/api/admin/finance/refunds/{refund_id}/approve", A,
                    json={"product_amount": "20000"})
    assert too_much.status_code == 422
    approved = call(client, "POST", f"/api/admin/finance/refunds/{refund_id}/approve", A,
                    json={"product_amount": "1000", "note": "Two wet sacks."})
    assert approved.json()["status"] == "approved" and approved.json()["amount"] == "1000.00"
    done = call(client, "POST", f"/api/admin/finance/refunds/{refund_id}/process", A)
    assert done.json()["status"] == "completed"
    assert wallet(client, F)["available"] == "10925.00"  # 11,875 - (1,000 - 5% commission)
    assert bal(Session, "platform_revenue") == Decimal("-710.00")  # 760 - 50 commission given back
    assert bal(Session, "platform_cash") == Decimal("11635.00")
    assert "Refund issued for your sale" in titles(Session, FARMER)
    assert_ledger_balanced(Session)


# ---------------------------------------------------------------------------
# wallet and withdrawals
# ---------------------------------------------------------------------------
def test_withdrawals_are_held_then_settled_manually_with_a_reference(pay):
    client, Session, fake = pay
    set_policy(client)
    pay_bkash(client, fake)
    call(client, "POST", f"/api/orders/{ORDER}/confirm-receipt", B)

    def withdraw(amount, idem=None):
        return call(client, "POST", "/api/wallet/withdrawals", F, json={"amount": amount, "idempotency_key": idem or key()})

    assert withdraw("500").status_code == 409  # no payout number yet
    account = call(client, "PUT", "/api/wallet/payout-account", F,
                   json={"account_number": "+880 1712-345678", "holder_name": "  Rahima   Khatun "})
    assert account.status_code == 200
    assert account.json()["account_number_masked"] == "017*****678" and account.json()["status"] == "unverified"
    assert PAYOUT_NUMBER not in account.text
    assert call(client, "PUT", "/api/wallet/payout-account", F,
                json={"account_number": "01212345678", "holder_name": "X Y"}).status_code == 422
    assert withdraw("500").status_code == 409  # not verified yet
    assert call(client, "POST", f"/api/admin/finance/payout-accounts/{FARMER}/verify", F).status_code == 403
    assert call(client, "POST", f"/api/admin/finance/payout-accounts/{FARMER}/verify", A).json()["status"] == "verified"
    assert withdraw("50").status_code == 422  # below the minimum
    too_much = withdraw("20000")
    assert too_much.status_code == 422 and "11,875" in too_much.json()["detail"]

    idem = key()
    first = withdraw("1000", idem)
    assert first.status_code == 201, first.text
    assert (first.json()["fee"], first.json()["net_amount"], first.json()["status"]) == ("5.00", "995.00", "requested")
    assert withdraw("1000", idem).json()["payout_id"] == first.json()["payout_id"]
    assert withdraw("200").status_code == 409  # one withdrawal at a time
    held = wallet(client, F)
    assert (held["available"], held["on_hold"], held["open_withdrawal"]) == ("10875.00", "1000.00", True)

    rejected = call(client, "POST", f"/api/admin/finance/payouts/{first.json()['payout_id']}/reject", A,
                    json={"reason": "Name does not match."})
    assert rejected.json()["status"] == "rejected"
    assert wallet(client, F)["available"] == "11875.00"

    second = withdraw("2000").json()
    payouts = call(client, "GET", "/api/admin/finance/payouts?status=requested", A).json()["items"]
    assert payouts[0]["account_number"] == PAYOUT_NUMBER  # the admin needs the full number to send money
    url = f"/api/admin/finance/payouts/{second['payout_id']}"
    assert call(client, "POST", url + "/complete", A, json={"reference": "8N7A6D5F"}).status_code == 409  # approve first
    assert call(client, "POST", url + "/approve", A, json={}).json()["status"] == "approved"
    completed = call(client, "POST", url + "/complete", A, json={"reference": "8N7A6D5F"})
    assert completed.json()["status"] == "completed" and completed.json()["reference"] == "8N7A6D5F"
    final = wallet(client, F)
    assert (final["available"], final["on_hold"], final["total_withdrawn"]) == ("9875.00", "0.00", "2000.00")
    assert bal(Session, "platform_cash") == Decimal("12635.00") - Decimal("1995.00")
    listed = call(client, "GET", "/api/wallet/withdrawals", F)
    assert [w["status"] for w in listed.json()["items"]] == ["completed", "rejected"]
    assert PAYOUT_NUMBER not in listed.text
    assert "Withdrawal sent" in titles(Session, FARMER)
    actions = [a["action"] for a in call(client, "GET", "/api/admin/finance/audit", A).json()["items"]]
    for action in ("payout.completed", "payout.approved", "payout.rejected", "payout_account.verify", "settings.update"):
        assert action in actions
    # Changing the number needs a new verification.
    call(client, "PUT", "/api/wallet/payout-account", F, json={"account_number": "01812345678", "holder_name": "Rahima Khatun"})
    assert wallet(client, F)["payout_account_status"] == "unverified"
    assert_ledger_balanced(Session)


# ---------------------------------------------------------------------------
# access control, policy, ledger integrity
# ---------------------------------------------------------------------------
def test_only_the_right_people_reach_payment_data(pay):
    client, Session, fake = pay
    assert start(client, token=F).status_code == 403  # farmers do not pay
    assert call(client, "GET", f"/api/orders/{ORDER}/payment", D).status_code == 403
    assert call(client, "GET", f"/api/orders/{ORDER}/payment", B2).status_code == 404
    assert start(client, token=B2).status_code == 404
    assert call(client, "GET", f"/api/orders/{ORDER}/cod", D).status_code == 404
    for token in (B, F, D):
        assert call(client, "GET", "/api/admin/finance/overview", token).status_code == 403
    assert call(client, "GET", "/api/wallet", B).status_code == 403
    _, paid, _ = pay_bkash(client, fake)
    assert call(client, "GET", f"/api/payments/{paid['payment_id']}", B2).status_code == 404
    overview = call(client, "GET", "/api/admin/finance/overview", A)
    assert overview.status_code == 200
    assert overview.json()["ledger"] == {"balanced": True, "total": "0.00", "unbalanced_journals": 0}
    for secret in ("app_secret", "password", "id_token", "username"):
        assert secret not in overview.text
    # Amounts, statuses and ids cannot be smuggled in.
    smuggled = call(client, "POST", f"/api/orders/{ORDER_2}/payments/bkash", B,
                    json={"idempotency_key": key(), "amount": "1"})
    assert smuggled.status_code == 422


def test_policy_changes_are_versioned_and_keep_paid_orders_unchanged(pay):
    client, Session, fake = pay
    set_policy(client)
    pay_bkash(client, fake)
    set_policy(client, farmer_commission_pct="20", note="Raise commission")
    history = call(client, "GET", "/api/admin/finance/settings/history", A).json()
    assert [h["farmer_commission_pct"] for h in history[:3]] == ["20.00", "5.00", "0.00"]
    call(client, "POST", f"/api/orders/{ORDER}/confirm-receipt", B)
    assert wallet(client, F)["available"] == "11875.00"  # still 5%: the policy of the payment
    bad = call(client, "PUT", "/api/admin/finance/settings", A, json={**POLICY, "farmer_commission_pct": "80"})
    assert bad.status_code == 422
    assert call(client, "PUT", "/api/admin/finance/settings", B, json=POLICY).status_code == 403


def test_the_ledger_is_append_only_and_refuses_unbalanced_journals(pay, pg_engine):
    client, Session, fake = pay
    pay_bkash(client, fake)
    for statement in ("UPDATE ledger_entries SET amount = amount + 1", "DELETE FROM ledger_entries",
                      "UPDATE ledger_journals SET memo = 'x'", "DELETE FROM payment_events",
                      "UPDATE finance_settings SET cod_fee = 1", "TRUNCATE ledger_entries"):
        with pytest.raises(DBAPIError, match="append-only"):
            with pg_engine.begin() as conn:
                conn.execute(text(statement))
    with pytest.raises(DBAPIError, match="does not balance"):
        with pg_engine.begin() as conn:
            journal = conn.execute(text("INSERT INTO ledger_journals (unique_key, kind) VALUES ('test:1', 'refund')"
                                        " RETURNING journal_id")).scalar_one()
            conn.execute(text("INSERT INTO ledger_entries (journal_id, account, amount) VALUES (:j, 'platform_cash', 5)"),
                         {"j": journal})
    assert_ledger_balanced(Session)


# ---------------------------------------------------------------------------
# a database without 009
# ---------------------------------------------------------------------------
@pytest.fixture
def before_009(pg_engine, pg_client_factory):
    # Every request reads the account status that migration 012 adds to users, so the later
    # migrations (010-012, none of which needs 009) are applied; only 009 is missing.
    _prepare(pg_engine, apply_payments_migration=False, apply_buy_requests_migration=True,
             apply_agents_migration=True, apply_admin_terms_migration=True)
    client, Session = pg_client_factory(pg_engine)
    return client, Session


def test_deliveries_and_cancellations_work_unchanged_before_009(before_009):
    client, Session = before_009
    job = assign_driver(client, Session)
    drive_to(client, job, 100)
    assert order_status(Session) == "delivered"
    cancelled = call(client, "POST", f"/api/orders/{ORDER_2}/cancel", B, json={"reason": "Not needed any more."})
    assert cancelled.status_code == 200, cancelled.text
    # Payment endpoints say the feature is not available yet, without a server error.
    response = call(client, "GET", f"/api/orders/{OTHER_ORDER}/payment", B2)
    assert response.status_code == 503
    assert day(Session, 0)  # the database is still usable


# ---------------------------------------------------------------------------
# races
# ---------------------------------------------------------------------------
def _race(*calls):
    import threading

    barrier = threading.Barrier(len(calls))
    results = [None] * len(calls)

    def run(i, fn):
        barrier.wait()
        results[i] = fn()

    threads = [threading.Thread(target=run, args=(i, fn)) for i, fn in enumerate(calls)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    return results


def test_simultaneous_callbacks_execute_and_record_once(pay):
    client, Session, fake = pay
    started = start(client)
    pid = provider_id(started)
    fake.approve(pid)
    results = _race(*(lambda: callback(client, pid) for _ in range(3)))
    assert all(r.status_code == 200 for r in results), [r.text for r in results]
    assert [c for c in fake.calls if c[0] == "execute"] == [("execute", pid)]
    assert summary(client)["state"] == "paid"
    assert journals(Session, "payment_received") == 1
    assert_ledger_balanced(Session)


def test_simultaneous_withdrawals_cannot_overdraw(pay):
    client, Session, fake = pay
    set_policy(client)
    pay_bkash(client, fake)
    call(client, "POST", f"/api/orders/{ORDER}/confirm-receipt", B)
    set_up_withdrawals(client)
    results = _race(*(lambda: call(client, "POST", "/api/wallet/withdrawals", F,
                                   json={"amount": "11000", "idempotency_key": key()}) for _ in range(3)))
    assert sorted(r.status_code for r in results) == [201, 409, 409], [r.text for r in results]
    assert wallet(client, F)["on_hold"] == "11000.00"
    assert_ledger_balanced(Session)
