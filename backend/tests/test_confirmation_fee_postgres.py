"""The buyer's Biponi confirmation fee and buyer-controlled transport, against a REAL PostgreSQL.

Skipped unless BIPONI_PG_TEST_URL is set. bKash is the FakeBkash (no network, no real money).

The confirmation fee is the buyer's platform fee (finance settings buyer_platform_fee_pct and
buyer_platform_fee_fixed), computed on the server. It is due when the order is confirmed,
whatever payment terms were agreed, and transport can only be requested once a VERIFIED payment
covers it. Only the buyer requests, negotiates, accepts, cancels and pays for transport; the
farmer follows the delivery read-only (also its live map).
"""

from __future__ import annotations

from tests.test_payment_terms_postgres import set_terms
from tests.test_payments_postgres import (
    callback,
    journals,
    key,
    pay,  # noqa: F401 - the fixture is used by name
    provider_id,
    set_policy,
    summary,
)
from tests.test_transport_postgres import B, B2, D, F, ORDER, call, detail, latest_offer_id, offer, request
from tests.pg_support import requires_postgres

pytestmark = requires_postgres

# 10,000 of goods: 2% + 50 = 250 confirmation fee.
FEE_POLICY = {"farmer_commission_pct": "0", "driver_commission_pct": "0", "buyer_platform_fee_pct": "2",
              "buyer_platform_fee_fixed": "50", "cod_fee": "0"}


def start_fee(client, token=B):
    return call(client, "POST", f"/api/orders/{ORDER}/payments/bkash", token,
                json={"idempotency_key": key(), "pay": "fee"})


def test_transport_waits_for_a_verified_confirmation_fee(pay):
    client, Session, fake = pay
    set_policy(client, **FEE_POLICY)
    set_terms(Session, "on_delivery", "0")

    before = summary(client)
    options = before["options"]
    assert before["charges"]["platform_fee"] == "250.00"
    assert (options["confirmation_fee"], options["confirmation_fee_left"], options["confirmation_fee_paid"]) == (
        "250.00", "250.00", False)
    # On-delivery terms: before delivery only the confirmation fee is due.
    assert options["due_now"] == "250.00"
    order = call(client, "GET", f"/api/orders/{ORDER}", B).json()
    assert order["confirmation_fee_left"] == "250.00"

    blocked = request(client, Session)
    assert blocked.status_code == 409 and "confirmation fee" in blocked.json()["detail"]

    # A payment that is started but not verified, or that fails, unlocks nothing.
    started = start_fee(client)
    assert started.status_code == 200, started.text
    assert started.json()["payment"]["amount"] == "250.00"
    assert request(client, Session).status_code == 409
    fake.decline = True
    failed = callback(client, provider_id(started))
    assert failed.json()["status"] == "failed"
    assert request(client, Session).status_code == 409
    fake.decline = False

    # Verified with bKash: the fee is paid once, and transport opens.
    again = start_fee(client)
    pid = provider_id(again)
    fake.approve(pid)
    assert callback(client, pid).json()["status"] == "paid"
    assert callback(client, pid).json()["status"] == "paid"  # the duplicate callback credits nothing
    assert journals(Session, "payment_received") == 1
    after = summary(client)
    assert after["options"]["confirmation_fee_paid"] is True and after["paid"] == "250.00"
    assert start_fee(client).status_code == 409  # nothing left of the fee: no second charge
    assert call(client, "GET", f"/api/orders/{ORDER}", B).json()["confirmation_fee_left"] == "0.00"
    assert request(client, Session).status_code == 201
    # The rest can now be paid in cash on delivery.
    assert summary(client)["options"]["cod"] is True


def test_cash_on_delivery_does_not_unlock_transport(pay):
    """Cash is only collected at handover: choosing it does not pay the fee, so Biponi transport
    still waits. (Without transport, e.g. the farmer hands the crop over, cash can carry the fee.)"""
    client, Session, fake = pay
    set_policy(client, **FEE_POLICY)
    set_terms(Session, "on_delivery", "0")  # 10,000 of goods
    cod = call(client, "POST", f"/api/orders/{ORDER}/payments/cod", B, json={"idempotency_key": key()})
    assert cod.status_code == 200, cod.text
    assert cod.json()["live_payment"]["amount"] == "10250.00"  # the fee travels with the cash
    assert request(client, Session).status_code == 409
    # Paying the fee with bKash replaces the cash choice; transport opens; cash covers the rest.
    started = start_fee(client)
    pid = provider_id(started)
    fake.approve(pid)
    assert callback(client, pid).json()["status"] == "paid"
    assert request(client, Session).status_code == 201
    again = call(client, "POST", f"/api/orders/{ORDER}/payments/cod", B, json={"idempotency_key": key()})
    assert again.status_code == 200 and again.json()["live_payment"]["amount"] == "10000.00"


def test_the_first_payment_always_covers_the_fee(pay):
    client, Session, fake = pay
    set_policy(client, **FEE_POLICY)
    set_terms(Session, "partial_on_delivery", "3000")
    options = summary(client)["options"]
    assert options["due_now"] == "3250.00"  # the fee plus the advance
    started = call(client, "POST", f"/api/orders/{ORDER}/payments/bkash", B,
                   json={"idempotency_key": key(), "pay": "due_now"})
    pid = provider_id(started)
    fake.approve(pid)
    callback(client, pid)
    from tests.test_transport_postgres import sql
    parts = sql(Session, "SELECT platform_fee, subtotal FROM order_payments WHERE order_id = :o AND status = 'paid'", o=ORDER)
    assert [tuple(str(v) for v in p) for p in parts] == [("250.00", "3000.00")]
    assert request(client, Session).status_code == 201


def test_no_fee_means_no_wait(pay):
    client, Session, _ = pay
    set_policy(client, **{**FEE_POLICY, "buyer_platform_fee_pct": "0", "buyer_platform_fee_fixed": "0"})
    assert summary(client)["options"]["confirmation_fee_paid"] is True
    assert start_fee(client).status_code == 409
    assert request(client, Session).status_code == 201


def test_only_the_buyer_arranges_transport_and_the_farmer_follows(pay):
    client, Session, fake = pay
    set_policy(client, **{**FEE_POLICY, "buyer_platform_fee_pct": "0", "buyer_platform_fee_fixed": "0"})
    farmer = request(client, Session, token=F)
    assert farmer.status_code == 403 and "buyer" in farmer.json()["detail"]
    assert request(client, Session, token=B2).status_code == 404  # not their order

    job = request(client, Session).json()["job_id"]
    made = offer(client, job, D, "1500")
    assert made.status_code == 201, made.text
    offer_id = latest_offer_id(made.json(), "Sumon Ali")

    farmer_view = detail(client, job, F)
    assert all(not n["permissions"]["can_accept"] for n in farmer_view["negotiations"])
    assert farmer_view["permissions"]["can_cancel"] is False
    for action, body in (("accept", None), ("reject", None), ("counter", {"fare": "1200"})):
        response = call(client, "POST", f"/api/transport/offers/{offer_id}/{action}", F, json=body)
        assert response.status_code == 403, (action, response.text)
    assert call(client, "POST", f"/api/transport/jobs/{job}/cancel", F).status_code == 403

    buyer_view = detail(client, job, B)
    assert buyer_view["negotiations"][0]["permissions"]["can_accept"] is True
    assert buyer_view["permissions"]["can_cancel"] is True
    countered = call(client, "POST", f"/api/transport/offers/{offer_id}/counter", B, json={"fare": "1300"})
    assert countered.status_code == 201, countered.text
    driver_offer = call(client, "POST", f"/api/transport/offers/{latest_offer_id(countered.json(), 'Sumon Ali')}/counter",
                        D, json={"fare": "1400"})
    accepted = call(client, "POST", f"/api/transport/offers/{latest_offer_id(driver_offer.json(), 'Sumon Ali')}/accept", B)
    assert accepted.status_code == 200, accepted.text

    # The buyer pays the agreed driver fee; the farmer pays none of it.
    charges = summary(client)["charges"]
    assert charges["delivery_fee"] == "1400.00"
    assert summary(client, token=F)["charges"]["delivery_fee"] == "1400.00"  # shown, not owed by the farmer

    # Buyer, farmer and driver all see the live tracking; others do not.
    for token in (B, F, D):
        assert call(client, "GET", f"/api/transport/jobs/{job}/tracking", token).status_code == 200, token
    assert call(client, "GET", f"/api/transport/jobs/{job}/tracking", B2).status_code == 404
    # Only the driver shares a location.
    assert call(client, "POST", f"/api/transport/jobs/{job}/tracking/start", F, json={"consent": True}).status_code == 403
