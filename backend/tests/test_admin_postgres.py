"""The admin workspace (migration 012) against a REAL throwaway PostgreSQL (opt-in, BIPONI_PG_TEST_URL).

Administrators only on every route; account suspension (kept records, refused requests, no
self-suspension); identity verification apart from reputation; driver verification decisions;
listing take-down and resubmission; read-only order monitoring; disputes raised by an order's
participants and decided by an administrator, holding (never moving) the order's money; and an
append-only audit trail of every decision. bKash is the in-memory fake: no real payment.
"""

from __future__ import annotations

from sqlalchemy import text
from sqlalchemy.exc import DBAPIError

from tests.test_payments_postgres import (  # noqa: F401  (pay is a fixture)
    A,
    ADMIN,
    B,
    B2,
    BUYER,
    D,
    DRIVER,
    F,
    FARMER,
    ORDER,
    POTATO,
    call,
    journals,
    order_status,
    pay,
    pay_bkash,
    set_policy,
    sql,
    titles,
)
from tests.test_transport_postgres import DRIVER_INCOMPLETE, DRIVER_SUSPENDED

ADMIN_GETS = ["/api/admin/dashboard", "/api/admin/users", f"/api/admin/users/{BUYER}", "/api/admin/drivers",
              "/api/admin/coverage", "/api/admin/listings", "/api/admin/orders", f"/api/admin/orders/{ORDER}",
              "/api/admin/disputes", "/api/admin/audit"]


def audits(Session, action):
    return sql(Session, "SELECT detail FROM finance_audit_log WHERE action = :a ORDER BY created_at", a=action)


def test_every_admin_route_is_for_administrators_only(pay):
    client, Session, _fake = pay
    for path in ADMIN_GETS:
        assert call(client, "GET", path).status_code == 401, path
        for token in (F, B, D):
            assert call(client, "GET", path, token).status_code == 403, (path, token)
        assert call(client, "GET", path, A).status_code == 200, path
    posts = [(f"/api/admin/users/{BUYER}/suspend", {"reason": "Testing access"}),
             (f"/api/admin/drivers/{DRIVER}/verification", {"action": "suspend", "reason": "Testing"}),
             (f"/api/admin/listings/{POTATO}/take-down", {"reason": "Testing access"})]
    for path, body in posts:
        for token in (F, B, D):
            assert call(client, "POST", path, token, json=body).status_code == 403, (path, token)
    assert sql(Session, "SELECT count(*) FROM finance_audit_log")[0][0] == 0


def test_dashboard_counts_come_from_the_rows(pay):
    client, Session, fake = pay
    set_policy(client)
    pay_bkash(client, fake)
    board = call(client, "GET", "/api/admin/dashboard", A).json()
    roles = dict(sql(Session, "SELECT role, count(*) FROM users GROUP BY role"))
    assert board["users_by_role"] == roles and board["users_total"] == sum(roles.values())
    assert board["orders_total"] == sql(Session, "SELECT count(*) FROM orders")[0][0]
    assert board["orders_by_status"] == dict(sql(Session, "SELECT status, count(*) FROM orders GROUP BY status"))
    assert board["drivers_pending"] == sql(
        Session, "SELECT count(*) FROM driver_profiles WHERE verification_status = 'pending'")[0][0]
    assert board["payments_settled_count"] == 1 and board["payments_settled_amount"] == "12635.00"
    assert [m["name"] for m in board["payment_methods"]] == ["bkash"]
    assert len(board["registrations"]) == 30 and len(board["orders_daily"]) == 30
    assert sum(p["count"] for p in board["payments_daily"]) == 1
    assert board["disputes_open"] == 0 and board["users_suspended"] == 0


def test_suspension_keeps_records_refuses_requests_and_is_audited(pay):
    client, Session, fake = pay
    assert call(client, "POST", f"/api/admin/users/{BUYER}/suspend", A, json={"reason": "x"}).status_code == 422
    done = call(client, "POST", f"/api/admin/users/{BUYER}/suspend", A, json={"reason": "Fake orders reported"})
    assert done.status_code == 200, done.text
    assert done.json()["account_status"] == "suspended" and done.json()["suspension_reason"] == "Fake orders reported"
    # Every request is refused; sign-in still answers, so the app can say why.
    refused = call(client, "GET", "/api/auth/me", B)
    assert refused.status_code == 403 and "suspended" in refused.json()["detail"]
    assert call(client, "GET", f"/api/orders/{ORDER}/payment", B).status_code == 403
    session = call(client, "POST", "/api/auth/session", B)
    assert session.status_code == 200 and session.json()["user"]["account_status"] == "suspended"
    # Records are kept.
    assert sql(Session, "SELECT count(*) FROM orders WHERE buyer_id = :b", b=BUYER)[0][0] == 3
    assert call(client, "POST", f"/api/admin/users/{BUYER}/suspend", A,
                json={"reason": "Again please"}).status_code == 409
    [detail] = audits(Session, "user.suspend")
    assert detail[0]["previous"] == {"account_status": "active"} and detail[0]["new"] == {"account_status": "suspended"}
    assert detail[0]["reason"] == "Fake orders reported"
    assert "Your Biponi account is suspended" in titles(Session, BUYER)

    back = call(client, "POST", f"/api/admin/users/{BUYER}/reactivate", A, json={"reason": "Appeal accepted"})
    assert back.status_code == 200 and back.json()["account_status"] == "active"
    assert call(client, "GET", "/api/auth/me", B).status_code == 200
    assert call(client, "POST", f"/api/admin/users/{BUYER}/reactivate", A,
                json={"reason": "Appeal accepted"}).status_code == 409
    # An administrator cannot suspend themselves.
    assert call(client, "POST", f"/api/admin/users/{ADMIN}/suspend", A,
                json={"reason": "Locking myself out"}).status_code == 403


def test_identity_verification_is_separate_from_reputation(pay):
    client, Session, _fake = pay
    rating = sql(Session, "SELECT avg_rating FROM users WHERE user_id = :f", f=FARMER)[0][0]
    assert rating is not None
    url = f"/api/admin/users/{FARMER}/verification"
    assert call(client, "POST", url, A, json={"verified": True, "reason": "Twice"}).status_code == 409
    undone = call(client, "POST", url, A, json={"verified": False, "reason": "NID photo was unreadable"})
    assert undone.status_code == 200 and undone.json()["is_verified"] is False
    done = call(client, "POST", url, A, json={"verified": True, "reason": "NID checked in person"})
    assert done.status_code == 200 and done.json()["is_verified"] is True
    # Reputation (ratings, badges) is untouched by identity decisions.
    assert sql(Session, "SELECT avg_rating FROM users WHERE user_id = :f", f=FARMER)[0][0] == rating
    assert audits(Session, "user.verify")[0][0]["new"] == {"is_verified": True}
    assert audits(Session, "user.unverify")[0][0]["previous"] == {"is_verified": True}
    users = call(client, "GET", "/api/admin/users", A, params={"verified": "true", "role": "farmer"}).json()
    assert [u["user_id"] for u in users["items"]] == [FARMER]


def test_driver_verification_decisions(pay):
    client, Session, _fake = pay
    url = f"/api/admin/drivers/{DRIVER}/verification"
    assert call(client, "POST", url, A, json={"action": "approve"}).status_code == 409  # already verified
    assert call(client, "POST", url, A, json={"action": "suspend"}).status_code == 422  # reason required
    suspended = call(client, "POST", url, A, json={"action": "suspend", "reason": "Licence expired"})
    assert suspended.status_code == 200 and suspended.json()["verification_status"] == "suspended"
    assert suspended.json()["verification_note"] == "Licence expired"
    restored = call(client, "POST", url, A, json={"action": "restore", "reason": "New licence seen"})
    assert restored.json()["verification_status"] == "verified"
    fix = call(client, "POST", url, A, json={"action": "request_correction", "reason": "Plate number unreadable"})
    assert fix.json()["verification_status"] == "pending"
    assert "Please correct your vehicle details" in titles(Session, DRIVER)
    # A driver without vehicle details cannot be approved.
    blocked = call(client, "POST", f"/api/admin/drivers/{DRIVER_INCOMPLETE}/verification", A, json={"action": "approve"})
    assert blocked.status_code == 409 and "vehicle" in blocked.json()["detail"]
    with Session() as s, s.begin():
        s.execute(text("UPDATE driver_profiles SET verification_status = 'suspended' WHERE user_id = :d"),
                  {"d": DRIVER_SUSPENDED})
    assert call(client, "POST", f"/api/admin/drivers/{DRIVER_SUSPENDED}/verification", A,
                json={"action": "reject", "reason": "Not pending"}).status_code == 409
    rows = call(client, "GET", "/api/admin/drivers", A, params={"status": "pending"}).json()["items"]
    assert DRIVER in [r["user_id"] for r in rows]
    actions = [r[0] for r in sql(Session, "SELECT action FROM finance_audit_log ORDER BY created_at")]
    assert actions == ["driver.suspend", "driver.restore", "driver.request_correction"]


def test_listing_take_down_and_resubmission(pay):
    client, Session, _fake = pay
    listings = call(client, "GET", "/api/admin/listings", A, params={"status": "active"}).json()["items"]
    assert POTATO in [li["listing_id"] for li in listings]
    down = call(client, "POST", f"/api/admin/listings/{POTATO}/take-down", A, json={"reason": "Wrong photo"})
    assert down.status_code == 200, down.text
    assert (down.json()["status"], down.json()["reject_reason"], down.json()["reviewer_kind"]) == (
        "rejected", "Wrong photo", "admin")
    assert call(client, "POST", f"/api/admin/listings/{POTATO}/take-down", A,
                json={"reason": "Again please"}).status_code == 409
    assert "Your listing was taken down" in titles(Session, FARMER)
    assert order_status(Session) == "confirmed"  # orders already placed are not touched
    edited = call(client, "PATCH", f"/api/farmer/listings/{POTATO}", F, json={"description": "Fresh potatoes"})
    assert edited.status_code == 200, edited.text
    assert sql(Session, "SELECT status, reviewed_by FROM listings WHERE listing_id = :l", l=POTATO)[0] == (
        "pending_review", None)
    approved = call(client, "POST", f"/api/district-agents/admin/listings/{POTATO}/review", A, json={"status": "active"})
    assert approved.status_code == 200, approved.text
    assert sql(Session, "SELECT reviewed_by::text FROM listings WHERE listing_id = :l", l=POTATO)[0][0] == ADMIN
    assert [r[0] for r in sql(Session, "SELECT action FROM finance_audit_log ORDER BY created_at")] == [
        "listing.take_down", "listing.approve"]


def test_order_monitoring_is_read_only(pay):
    client, Session, fake = pay
    set_policy(client)
    pay_bkash(client, fake)
    rows = call(client, "GET", "/api/admin/orders", A).json()
    row = next(o for o in rows["items"] if o["order_id"] == ORDER)
    assert (row["payment_state"], row["paid"], row["due"], row["payment_method"]) == ("paid", "12635.00", "0.00", "bkash")
    assert row["crop_en"] == "Potato" and row["unit"] == "kg"
    detail = call(client, "GET", f"/api/admin/orders/{ORDER}", A).json()
    assert detail["subtotal"] == "12500.00" and detail["platform_fee"] == "135.00"
    assert [e["label"] for e in detail["timeline"]][:1] == ["Order confirmed"]
    assert "Payment received" in [e["label"] for e in detail["timeline"]]
    for method in ("PUT", "PATCH", "DELETE"):
        assert call(client, method, f"/api/admin/orders/{ORDER}", A, json={}).status_code == 405


def test_disputes_hold_the_money_and_never_move_it(pay):
    client, Session, fake = pay
    set_policy(client)
    pay_bkash(client, fake)
    body = {"reason": "quality", "description": "Half of the potatoes are rotten."}
    assert call(client, "POST", f"/api/orders/{ORDER}/disputes", B2, json=body).status_code == 403
    assert call(client, "POST", f"/api/orders/{ORDER}/disputes", B, json={**body, "description": "bad"}
                ).status_code == 422
    raised = call(client, "POST", f"/api/orders/{ORDER}/disputes", B, json=body)
    assert raised.status_code == 201, raised.text
    assert call(client, "POST", f"/api/orders/{ORDER}/disputes", B, json=body).status_code == 409
    assert "A dispute was raised on an order" in titles(Session, FARMER)
    assert call(client, "GET", f"/api/orders/{ORDER}/disputes", F).json()[0]["status"] == "open"
    assert call(client, "GET", f"/api/orders/{ORDER}/disputes", B2).status_code == 404

    # Delivered and fully paid, but the dispute holds the escrow: nothing is shared out.
    assert call(client, "POST", f"/api/orders/{ORDER}/confirm-receipt", B).status_code == 200
    assert order_status(Session) == "delivered"
    assert journals(Session, "order_allocation") == 0
    refunds_before = sql(Session, "SELECT count(*) FROM refunds")[0][0]

    dispute = call(client, "GET", "/api/admin/disputes", A, params={"status": "active"}).json()["items"][0]
    url = f"/api/admin/disputes/{dispute['dispute_id']}"
    assert call(client, "POST", url, A, json={"status": "investigating", "note": "Asked both for photos"}
                ).status_code == 200
    resolved = call(client, "POST", url, A, json={"status": "resolved", "note": "Farmer replaced the bad sacks"})
    assert resolved.status_code == 200 and resolved.json()["status"] == "resolved"
    assert resolved.json()["resolved_by_name"] == "Finance Admin"
    assert call(client, "POST", url, A, json={"status": "rejected", "note": "Late"}).status_code == 409
    # Resolving shares the money out once, as for any delivered order; no refund was created.
    assert journals(Session, "order_allocation") == 1
    assert sql(Session, "SELECT count(*) FROM refunds")[0][0] == refunds_before
    assert [r[0] for r in sql(Session, "SELECT action FROM finance_audit_log WHERE target_type = 'dispute'"
                                       " ORDER BY created_at")] == ["dispute.investigating", "dispute.resolved"]
    assert "The dispute is resolved" in titles(Session, BUYER)


def test_the_audit_trail_is_append_only(pay):
    client, Session, _fake = pay
    call(client, "POST", f"/api/admin/users/{BUYER}/suspend", A, json={"reason": "Fake orders reported"})
    trail = call(client, "GET", "/api/admin/audit", A, params={"target_id": BUYER}).json()
    assert trail["total"] == 1 and trail["items"][0]["actor_name"] == "Finance Admin"
    for statement in ("UPDATE finance_audit_log SET action = 'x'", "DELETE FROM finance_audit_log"):
        try:
            with Session() as s, s.begin():
                s.execute(text(statement))
        except DBAPIError as exc:
            assert "append-only" in str(exc)
        else:  # pragma: no cover
            raise AssertionError(f"{statement} was allowed")
