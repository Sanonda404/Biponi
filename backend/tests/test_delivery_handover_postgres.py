"""Migration 014: the driver's delivery workflow end to end, on a REAL throwaway PostgreSQL
(opt-in, BIPONI_PG_TEST_URL).

  * "Delivered" needs proof that the buyer received the harvest: the buyer's handover code,
    the buyer's confirmation in the app, or cash on delivery collected with their COD code;
  * five wrong codes lock the code (the buyer and the admins are told); the buyer can still
    confirm in the app;
  * the driver can release a started delivery until pickup (with a reason): the order goes
    back to `confirmed` and the buyer can book another driver;
  * Biponi support can stop a delivery that cannot be completed (audited);
  * the admin menu's attention counts and the dashboard see stuck deliveries.
"""

from __future__ import annotations

import pytest

from tests.conftest import ADMIN_PHONE
from tests.pg_support import requires_postgres
from tests.test_transport_postgres import (  # noqa: F401  (transport is a fixture)
    B,
    BUYER,
    D,
    DRIVER,
    F,
    FARMER,
    assigned_job,
    call,
    detail,
    handover,
    order_status,
    sql,
    titles,
    transport,
)

pytestmark = requires_postgres

A = "admin-token"
ADMIN = "90000000-0000-4000-8000-000000000001"


@pytest.fixture
def delivery(transport):  # noqa: F811
    client, Session = transport
    sql(Session, f"INSERT INTO users (user_id, phone, full_name, role, firebase_uid) VALUES"
                 f" ('{ADMIN}', '{ADMIN_PHONE}', 'Support Admin', 'admin', 'uid-admin')")
    return client, Session


def progress(client, job, pct, **extra):
    return call(client, "POST", f"/api/transport/jobs/{job}/progress", D, json={"progress_pct": pct, **extra})


def drive(client, job, upto):
    assert call(client, "POST", f"/api/transport/jobs/{job}/start", D).status_code == 200
    for pct in (10, 25, 50, 75):
        if pct > upto:
            break
        assert progress(client, job, pct).status_code == 201, pct


def confirm(client, job, token=B):
    return call(client, "POST", f"/api/transport/jobs/{job}/confirm-receipt", token)


def test_the_buyer_can_confirm_receipt_once_the_harvest_is_picked_up(delivery):
    client, Session = delivery
    job = assigned_job(client, Session)
    assert detail(client, job)["permissions"]["can_confirm_receipt"] is False
    drive(client, job, 10)
    early = confirm(client, job)
    assert early.status_code == 409 and "picked up" in early.json()["detail"]
    assert progress(client, job, 25).status_code == 201
    assert detail(client, job)["permissions"]["can_confirm_receipt"] is True
    assert detail(client, job, D)["permissions"]["can_confirm_receipt"] is False
    assert confirm(client, job, F).status_code == 403          # the farmer cannot
    assert confirm(client, job, "buyer2-token").status_code == 404  # a stranger does not see it
    confirmed = confirm(client, job)
    assert confirmed.status_code == 200, confirmed.text
    assert confirmed.json()["handover"]["method"] == "buyer" and confirmed.json()["handover"]["code"] is None
    assert confirm(client, job).status_code == 200  # idempotent
    assert "Buyer confirmed receipt" in titles(Session, DRIVER)
    for pct in (50, 75):
        assert progress(client, job, pct).status_code == 201
    done = progress(client, job, 100)  # no code needed any more
    assert done.status_code == 201, done.text
    assert order_status(Session) == "delivered"
    assert detail(client, job, F)["handover"]["method"] == "buyer"


def test_five_wrong_codes_lock_the_code_and_alert_support(delivery):
    client, Session = delivery
    job = assigned_job(client, Session)
    code = handover(client, job)["handover_code"]
    wrong = "000000" if code != "000000" else "111111"
    drive(client, job, 75)
    for left in (4, 3, 2, 1):
        answer = progress(client, job, 100, handover_code=wrong)
        assert (answer.status_code, answer.json()["detail"]) == (
            422, f"The handover code is not correct. {left} attempts left.")
    locked = progress(client, job, 100, handover_code=wrong)
    assert locked.status_code == 409 and "Too many wrong handover codes" in locked.json()["detail"]
    # Locked: even the right code is refused now; nothing was completed.
    assert progress(client, job, 100, handover_code=code).status_code == 409
    assert order_status(Session) == "in_transit"
    assert "Handover code locked" in titles(Session, BUYER)
    assert "Delivery handover locked" in titles(Session, ADMIN)
    attention = call(client, "GET", "/api/admin/attention", A).json()
    assert attention["deliveries_need_help"] == 1
    assert call(client, "GET", "/api/admin/dashboard", A).json()["deliveries_need_help"] == 1
    # The buyer received it: their confirmation in the app unlocks the delivery.
    assert confirm(client, job).status_code == 200
    assert progress(client, job, 100).status_code == 201
    assert call(client, "GET", "/api/admin/attention", A).json()["deliveries_need_help"] == 0


def test_the_driver_releases_before_pickup_and_the_buyer_books_another_driver(delivery):
    client, Session = delivery
    job = assigned_job(client, Session)
    drive(client, job, 10)
    view = detail(client, job, D)
    assert view["permissions"]["can_cancel"] is True and view["permissions"]["cancel_needs_reason"] is True
    released = call(client, "POST", f"/api/transport/jobs/{job}/cancel", D, json={"reason": "Flat tyre on the way"})
    assert released.status_code == 200, released.text
    body = released.json()
    assert body["status"] == "cancelled" and body["cancellation"]["cancelled_by"] == "driver"
    assert order_status(Session) == "confirmed"
    assert "Transport cancelled" in titles(Session, BUYER) and "Transport cancelled" in titles(Session, FARMER)
    # Reassignment: the buyer requests transport again and another delivery is assigned.
    again = assigned_job(client, Session)
    assert again != job and detail(client, again)["status"] == "assigned"
    assert order_status(Session) == "awaiting_driver"
    assert handover(client, again)["handover_code"] != ""  # a fresh code for the new delivery


def test_support_stops_a_delivery_that_cannot_be_completed(delivery):
    client, Session = delivery
    job = assigned_job(client, Session)
    drive(client, job, 50)  # the harvest is on the vehicle: only support can stop it now
    order = sql(Session, f"SELECT order_id FROM transport_job_orders WHERE job_id = '{job}'")[0][0]
    path = f"/api/admin/orders/{order}/stop-delivery"
    before = call(client, "GET", f"/api/admin/orders/{order}", A).json()
    assert before["delivery_can_stop"] is True and before["delivery_job_id"] == job
    for token in (B, D, F):
        assert call(client, "POST", path, token, json={"reason": "Truck accident"}).status_code == 403
    assert call(client, "POST", path, A, json={"reason": "x"}).status_code == 422  # a reason is required
    stopped = call(client, "POST", path, A, json={"reason": "The truck broke down after pickup."})
    assert stopped.status_code == 200, stopped.text
    assert stopped.json()["status"] == "confirmed" and stopped.json()["delivery_can_stop"] is False
    view = detail(client, job)
    assert view["status"] == "cancelled" and view["cancellation"]["cancelled_by"] == "support"
    assert view["cancellation"]["reason"] == "The truck broke down after pickup."
    assert sql(Session, "SELECT detail->'previous'->>'milestone' FROM finance_audit_log"
                        f" WHERE action = 'delivery.fail' AND target_id = '{job}'")[0][0] == "50"
    for user in (BUYER, FARMER, DRIVER):
        assert "Delivery stopped by Biponi support" in titles(Session, user)
    # Nothing more can happen on the stopped delivery; stopping again is refused.
    assert progress(client, job, 75).status_code == 409
    assert call(client, "POST", path, A, json={"reason": "Again please"}).status_code == 409
