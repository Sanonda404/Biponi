"""Advance, part payment and outstanding balances (বাকি, migration 012) against a REAL PostgreSQL.

Skipped unless BIPONI_PG_TEST_URL is set (see tests/pg_support.py). bKash is the FakeBkash of
tests/payment_fakes (no network, no credential, no real money). The payment terms extend the
009 payment system: every amount is computed on the server, every bKash result is verified with
the (fake) provider, and the ledger must stay balanced.

The reference case (the brief's fixture): goods 10,000, delivery 1,000, platform fee 0 and an
advance of 3,000. The buyer pays 3,000 now; the farmer is still owed 7,000 for the goods; the
buyer still owes 8,000. In the end the farmer receives 10,000, the driver 1,000 and the buyer
has paid 11,000 in all, each once.
"""

from __future__ import annotations

from datetime import timedelta
from decimal import Decimal

import pytest

from tests.test_payments_postgres import (
    A,
    assert_ledger_balanced,
    assign_driver,
    bal,
    callback,
    choose_cod,
    collect,
    drive_to,
    journals,
    key,
    pay,  # noqa: F401 - the fixture is used by name
    pay_bkash,
    provider_id,
    set_policy,
    start,
    summary,
    wallet,
)
from tests.test_transport_postgres import (
    B,
    B2,
    BUYER,
    D,
    F,
    FARMER,
    ORDER,
    POTATO,
    call,
    order_status,
    sql,
    titles,
    today,
)
from tests.pg_support import requires_postgres

pytestmark = requires_postgres

NO_FEES = {"farmer_commission_pct": "0", "driver_commission_pct": "0", "buyer_platform_fee_pct": "0",
           "buyer_platform_fee_fixed": "0", "cod_fee": "0"}


def set_terms(Session, terms, advance, due_in_days=None, order=ORDER, total="10000"):
    """The fixture order: 500 kg at 20 = 10,000, with the arrangement both sides agreed."""
    due = None if due_in_days is None else (today(Session) + timedelta(days=due_in_days)).isoformat()
    sql(Session, "UPDATE orders SET price_per_kg = :p, total_amount = :t, payment_terms = :terms,"
                 " advance_amount = :a, balance_due_date = CAST(:d AS date) WHERE order_id = :o",
        p=str(Decimal(total) / 500), t=total, terms=terms, a=advance, d=due, o=order)


def start_all(client, order=ORDER, token=B):
    return call(client, "POST", f"/api/orders/{order}/payments/bkash", token,
                json={"idempotency_key": key(), "pay": "all"})


def baki(client, token):
    response = call(client, "GET", "/api/payments/baki", token)
    assert response.status_code == 200, response.text
    return response.json()


# ---------------------------------------------------------------------------
# the fixture: 10,000 + 1,000 delivery, 3,000 advance, the rest by a due date
# ---------------------------------------------------------------------------
def test_advance_then_balance_pays_everyone_once(pay):
    client, Session, fake = pay
    set_policy(client, **NO_FEES)
    set_terms(Session, "partial_due_date", "3000", due_in_days=10)
    job = assign_driver(client, Session, fare="1000")  # the buyer books and pays the delivery

    before = summary(client)
    assert before["charges"]["total"] == "11000.00"
    options = before["options"]
    assert (options["payment_terms"], options["advance_amount"]) == ("partial_due_date", "3000.00")
    assert (options["due_now"], options["due_later"], options["overdue"]) == ("3000.00", "8000.00", False)
    assert before["terms_state"] == "advance_due"

    # The advance: exactly 3,000 is charged, and it is the goods part of the order.
    started, done, pid = pay_bkash(client, fake)
    assert started["payment"]["amount"] == "3000.00"
    assert done["status"] == "paid"
    assert callback(client, pid).json()["status"] == "paid"  # a duplicate callback credits nothing
    assert journals(Session, "payment_received") == 1
    parts = sql(Session, "SELECT subtotal, delivery_fee, platform_fee FROM order_payments"
                         " WHERE order_id = :o AND status = 'paid'", o=ORDER)
    assert [tuple(str(v) for v in p) for p in parts] == [("3000.00", "0.00", "0.00")]

    after_advance = summary(client)
    assert (after_advance["paid"], after_advance["due"]) == ("3000.00", "8000.00")
    assert after_advance["options"]["due_now"] == "0.00"  # nothing more is payable before delivery
    assert after_advance["options"]["due_later"] == "8000.00"
    # Asking to pay "what is due now" before delivery is refused; paying everything early is allowed.
    early = start(client)
    assert early.status_code == 409 and "Nothing is payable yet" in early.json()["detail"]

    buyer_view = baki(client, B)
    assert buyer_view["role"] == "buyer"
    row = buyer_view["items"][0]
    assert (row["outstanding"], row["product_outstanding"], row["delivery_outstanding"]) == (
        "8000.00", "7000.00", "1000.00")
    assert row["can_remind"] is False
    farmer_view = baki(client, F)
    assert farmer_view["role"] == "farmer" and farmer_view["items"][0]["product_outstanding"] == "7000.00"
    # Nothing is shared out while money is still owed.
    assert journals(Session, "order_allocation") == 0

    drive_to(client, job, 100)
    assert order_status(Session) == "delivered"
    delivered = summary(client)
    assert (delivered["options"]["due_now"], delivered["options"]["due_later"]) == ("8000.00", "0.00")
    assert delivered["terms_state"] == "balance_due"

    # The balance: 8,000 = the farmer's 7,000 and the delivery 1,000.
    balance, _, _ = pay_bkash(client, fake)
    assert balance["payment"]["amount"] == "8000.00"
    paid = summary(client)
    assert (paid["paid"], paid["due"], paid["terms_state"]) == ("11000.00", "0.00", "paid")
    assert journals(Session, "order_allocation") == 1
    assert wallet(client, F)["lifetime_earnings"] == "10000.00"
    assert wallet(client, D)["lifetime_earnings"] == "1000.00"
    assert bal(Session, "order_escrow", order=ORDER) == 0
    assert bal(Session, "platform_cash") == Decimal("11000.00")
    assert baki(client, B)["items"] == []
    assert_ledger_balanced(Session)


def test_no_overpayment_and_server_decided_amounts(pay):
    client, Session, fake = pay
    set_policy(client, **NO_FEES)
    set_terms(Session, "partial_on_delivery", "2500")
    # Amounts can never be sent by the client.
    smuggled = call(client, "POST", f"/api/orders/{ORDER}/payments/bkash", B,
                    json={"idempotency_key": key(), "amount": "1"})
    assert smuggled.status_code == 422
    first = start(client)
    assert first.json()["payment"]["amount"] == "2500.00"
    # The same checkout is resumed, not doubled.
    again = start(client)
    assert again.json()["payment"]["payment_id"] == first.json()["payment"]["payment_id"]
    fake.approve(provider_id(first))
    assert callback(client, provider_id(first)).json()["status"] == "paid"
    # Paying everything early: exactly what is left (7,500), never more.
    rest = start_all(client)
    assert rest.status_code == 200 and rest.json()["payment"]["amount"] == "7500.00"
    fake.approve(provider_id(rest))
    assert callback(client, provider_id(rest)).json()["status"] == "paid"
    assert summary(client)["due"] == "0.00"
    assert start_all(client).status_code == 409  # nothing left to pay
    assert_ledger_balanced(Session)


def test_full_advance_refuses_cash_and_on_delivery_waits(pay):
    client, Session, fake = pay
    set_policy(client, **NO_FEES)
    set_terms(Session, "full_advance", "10000")
    options = summary(client)["options"]
    assert options["cod"] is False and "advance" in options["cod_reason"].lower()
    refused = call(client, "POST", f"/api/orders/{ORDER}/payments/cod", B, json={"idempotency_key": key()})
    assert refused.status_code == 409
    assert start(client).json()["payment"]["amount"] == "10000.00"

    set_terms(Session, "on_delivery", "0")
    waiting = summary(client)["options"]
    assert (waiting["due_now"], waiting["due_later"]) == ("0.00", "10000.00")
    assert waiting["cod"] is True  # paying in cash on delivery is the arrangement itself


# ---------------------------------------------------------------------------
# partial advance, the rest in cash on delivery: the driver's cash is not the driver's pay
# ---------------------------------------------------------------------------
def test_cash_balance_collected_by_the_driver_is_not_driver_earnings(pay):
    client, Session, fake = pay
    set_policy(client, **NO_FEES)
    set_terms(Session, "partial_on_delivery", "3000")
    job = assign_driver(client, Session, fare="1000")
    pay_bkash(client, fake)
    chosen = choose_cod(client)
    assert chosen["live_payment"]["amount"] == "8000.00"
    task = call(client, "GET", f"/api/orders/{ORDER}/cod", D).json()
    assert task["amount_expected"] == "8000.00"  # what the driver must collect on arrival

    drive_to(client, job, 75)
    assert collect(client, D, chosen["cod"]["delivery_code"], "8000").status_code == 200
    done = call(client, "POST", f"/api/transport/jobs/{job}/progress", D, json={"progress_pct": 100})
    assert done.status_code == 201, done.text
    driver = wallet(client, D)
    assert driver["cash_to_remit"] == "8000.00"
    assert (driver["pending"], driver["lifetime_earnings"]) == ("1000.00", "1000.00")
    farmer = wallet(client, F)
    assert Decimal(farmer["pending"]) + Decimal(farmer["available"]) == Decimal("10000.00")
    assert_ledger_balanced(Session)


# ---------------------------------------------------------------------------
# agreement: a buyer cannot put a farmer on credit
# ---------------------------------------------------------------------------
def test_baki_needs_the_farmers_acceptance(pay):
    client, Session, fake = pay
    due = (today(Session) + timedelta(days=14)).isoformat()
    base = {"price_per_kg": "20", "quantity_kg": "100"}
    # The server checks the arrangement against the offer's own total.
    for bad in ({"payment_terms": "deferred"},                                         # no date
                {"payment_terms": "partial_on_delivery", "advance_amount": "2000"},    # = the total
                {"payment_terms": "partial_on_delivery", "advance_amount": "0"},
                {"payment_terms": "on_delivery", "balance_due_date": due},             # no date allowed
                {"payment_terms": "deferred",
                 "balance_due_date": (today(Session) - timedelta(days=1)).isoformat()},
                {"payment_terms": "deferred",
                 "balance_due_date": (today(Session) + timedelta(days=200)).isoformat()}):
        refused = call(client, "POST", f"/api/listings/{POTATO}/negotiations", B, json={**base, **bad})
        assert refused.status_code == 422, (bad, refused.text)

    started = call(client, "POST", f"/api/listings/{POTATO}/negotiations", B,
                   json={**base, "payment_terms": "deferred", "balance_due_date": due})
    assert started.status_code == 201, started.text
    proposal = started.json()["offers"][-1]
    assert (proposal["payment_terms"], proposal["advance_amount"], proposal["balance_due_date"]) == (
        "deferred", "0.00", due)
    # Only a proposal: no order, nothing owed, until the farmer accepts it.
    assert sql(Session, "SELECT count(*) FROM orders WHERE payment_terms IS NOT NULL")[0][0] == 0
    assert call(client, "POST", f"/api/offers/{proposal['offer_id']}/accept", B).status_code == 403

    accepted = call(client, "POST", f"/api/offers/{proposal['offer_id']}/accept", F)
    assert accepted.status_code == 200, accepted.text
    order = accepted.json()["order"]
    assert (order["payment_terms"], order["advance_amount"], order["balance_due_date"]) == ("deferred", "0.00", due)
    seen = call(client, "GET", f"/api/orders/{order['order_id']}", B).json()
    assert seen["payment_terms"] == "deferred"  # saved and shown, never changed silently


def test_a_counter_without_terms_replaces_the_buyers_proposal(pay):
    client, Session, fake = pay
    due = (today(Session) + timedelta(days=14)).isoformat()
    started = call(client, "POST", f"/api/listings/{POTATO}/negotiations", B,
                   json={"price_per_kg": "20", "quantity_kg": "100", "payment_terms": "deferred",
                         "balance_due_date": due})
    thread = started.json()
    counter = call(client, "POST", f"/api/negotiations/{thread['thread_id']}/offers", F,
                   json={"price_per_kg": "20", "quantity_kg": "100", "payment_terms": "full_advance",
                         "parent_offer_id": thread["offers"][-1]["offer_id"]})
    assert counter.status_code == 201, counter.text
    latest = counter.json()["offers"][-1]
    assert (latest["payment_terms"], latest["advance_amount"]) == ("full_advance", "2000.00")
    order = call(client, "POST", f"/api/offers/{latest['offer_id']}/accept", B).json()["order"]
    assert (order["payment_terms"], order["balance_due_date"]) == ("full_advance", None)


# ---------------------------------------------------------------------------
# baki pages and reminders
# ---------------------------------------------------------------------------
def test_baki_views_overdue_and_rate_limited_reminders(pay):
    client, Session, fake = pay
    set_policy(client, **NO_FEES)
    set_terms(Session, "deferred", "0", due_in_days=5)
    job = assign_driver(client, Session, fare="1000")
    # Before delivery nothing is payable, so there is nothing to remind about.
    assert call(client, "POST", f"/api/payments/baki/{ORDER}/remind", F).status_code == 409
    drive_to(client, job, 100)
    assert order_status(Session) == "delivered"

    farmer_row = baki(client, F)["items"][0]
    assert (farmer_row["outstanding"], farmer_row["product_outstanding"]) == ("11000.00", "10000.00")
    assert (farmer_row["overdue"], farmer_row["can_remind"]) == (False, True)

    # Who may remind: the order's farmer and admins; never the buyer, a driver or a stranger.
    assert call(client, "POST", f"/api/payments/baki/{ORDER}/remind", B).status_code == 403
    assert call(client, "POST", f"/api/payments/baki/{ORDER}/remind", D).status_code == 403
    reminded = call(client, "POST", f"/api/payments/baki/{ORDER}/remind", F)
    assert reminded.status_code == 200, reminded.text
    assert reminded.json()["can_remind"] is False and reminded.json()["last_reminded_at"]
    assert "Payment reminder" in titles(Session, BUYER)
    # At most one reminder per order a day, from anyone.
    assert call(client, "POST", f"/api/payments/baki/{ORDER}/remind", F).status_code == 429
    assert call(client, "POST", f"/api/payments/baki/{ORDER}/remind", A).status_code == 429
    assert titles(Session, BUYER).count("Payment reminder") == 1

    # Past the date: shown as overdue, with no interest or penalty added.
    sql(Session, "UPDATE orders SET balance_due_date = CURRENT_DATE - 3 WHERE order_id = :o", o=ORDER)
    row = baki(client, B)["items"][0]
    assert (row["overdue"], row["state"], row["outstanding"]) == (True, "overdue", "11000.00")
    admin = call(client, "GET", "/api/admin/baki", A).json()
    assert admin["overdue_count"] == 1 and admin["total_overdue"] == "11000.00"
    assert call(client, "GET", "/api/admin/baki", B).status_code == 403
    assert baki(client, B2)["items"] == []  # another buyer sees nothing of it
    assert summary(client)["terms_state"] == "overdue"
