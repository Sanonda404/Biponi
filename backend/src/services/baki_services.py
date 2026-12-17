"""Outstanding balances (বাকি) under the payment terms agreed on an order (migration 012).

Nothing here moves money. These are read views over the existing payment records (order
payments and the ledger, via finance_common.order_charges) plus one action: a farmer (or an
admin) may remind the buyer of a balance that is payable now, at most once per order every
REMINDER_HOURS hours, as an in-app notification.

* Buyers see what they still owe, farmers what they are still owed for their goods, admins
  everything that is outstanding or overdue.
* There is no interest, no penalty, no credit score and no lending: an overdue balance is only
  shown as overdue and can be reminded about.
"""

from __future__ import annotations

from datetime import timedelta
from typing import Any
from uuid import UUID

from fastapi import HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from src.models.models import Notification
from src.models.models import User as UserModel
from src.schemas.enums import NotificationType, UserRole
from src.schemas.finance import BakiOut, BakiRow
from src.services import admin_services, payment_terms
from src.services.finance_common import ZERO, lock_order, money, payments_ready, taka, unavailable, value_of
from src.services.notification_services import notify
from src.services.trade_common import conflict, db_clock, dhaka_today, not_found, write_transaction

REMINDER_HOURS = 24
REMINDER_TITLE = "Payment reminder"
REF_TYPE = "order"
E_NOT_PAYABLE = "Nothing is payable on this order yet, so there is nothing to remind about."
E_TOO_SOON = f"A reminder was already sent in the last {REMINDER_HOURS} hours."
E_NOT_YOURS = "Order not found."


def _last_reminders(db: Session, order_ids: list[UUID]) -> dict[UUID, Any]:
    if not order_ids:
        return {}
    rows = db.execute(
        select(Notification.ref_id, func.max(Notification.sent_at))
        .where(Notification.ref_type == REF_TYPE, Notification.ref_id.in_(order_ids),
               Notification.title == REMINDER_TITLE)
        .group_by(Notification.ref_id)
    ).all()
    return {r[0]: r[1] for r in rows}


def _rows(db: Session, owed: list[tuple[Any, Any, payment_terms.Schedule]], *, may_remind: bool) -> list[BakiRow]:
    ids = [order.order_id for order, _, _ in owed]
    names = admin_services.order_names(db, ids)
    reminded = _last_reminders(db, ids)
    now = db_clock(db)
    today = dhaka_today(db)
    out = []
    for order, charges, plan in owed:
        n = names.get(order.order_id)
        product_left = max(ZERO, money(charges.subtotal - charges.paid_parts.get("subtotal", ZERO)))
        delivery_left = max(ZERO, money(charges.delivery_fee - charges.paid_parts.get("delivery_fee", ZERO)))
        last = reminded.get(order.order_id)
        recent = last is not None and last > now - timedelta(hours=REMINDER_HOURS)
        out.append(BakiRow(
            order_id=order.order_id, crop_name=n.crop_en if n else None,
            buyer_name=n.buyer_name if n else None, farmer_name=n.farmer_name if n else None,
            order_status=value_of(order.status),
            payment_terms=order.payment_terms, advance_amount=order.advance_amount,
            balance_due_date=order.balance_due_date, total=charges.total, paid=charges.paid,
            outstanding=charges.due, product_outstanding=product_left, delivery_outstanding=delivery_left,
            due_now=plan.due_now, due_later=plan.due_later, overdue=plan.overdue,
            state=payment_terms.payment_state(order, charges, [], today),
            last_reminded_at=last, can_remind=may_remind and plan.due_now > ZERO and not recent,
        ))
    # Overdue first, then the nearest due date.
    out.sort(key=lambda r: (not r.overdue, r.balance_due_date is None, r.balance_due_date or today))
    return out


def _summary(role: str, items: list[BakiRow]) -> BakiOut:
    overdue = [r for r in items if r.overdue]
    return BakiOut(role=role, items=items, total_outstanding=money(sum((r.outstanding for r in items), ZERO)),
                   total_overdue=money(sum((r.outstanding for r in overdue), ZERO)), overdue_count=len(overdue))


def my_baki(db: Session, me: UserModel) -> BakiOut:
    """Buyer: what I still owe. Farmer: what I am still owed (the goods part is product_outstanding)."""
    if not payments_ready(db):
        raise unavailable()
    if value_of(me.role) == UserRole.FARMER.value:
        return _summary("farmer", _rows(db, admin_services.outstanding(db, farmer_id=me.user_id), may_remind=True))
    return _summary("buyer", _rows(db, admin_services.outstanding(db, buyer_id=me.user_id), may_remind=False))


def all_baki(db: Session) -> BakiOut:
    if not payments_ready(db):
        raise unavailable()
    return _summary("admin", _rows(db, admin_services.outstanding(db), may_remind=True))


def remind(db: Session, me: UserModel, order_id: UUID) -> BakiRow:
    """Send the buyer one in-app reminder of a balance that is payable now (rate-limited)."""
    if not payments_ready(db):
        raise unavailable()
    is_admin = value_of(me.role) == UserRole.ADMIN.value
    with write_transaction(db):
        order = lock_order(db, order_id)  # serialises two reminders for the same order
        if not is_admin and order.farmer_id != me.user_id:
            raise not_found(E_NOT_YOURS)
        owed = [o for o in admin_services.outstanding(db, farmer_id=order.farmer_id)
                if o[0].order_id == order_id]
        if not owed or owed[0][2].due_now <= ZERO:
            raise conflict(E_NOT_PAYABLE)
        last = _last_reminders(db, [order_id]).get(order_id)
        if last is not None and last > db_clock(db) - timedelta(hours=REMINDER_HOURS):
            raise HTTPException(status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail=E_TOO_SOON)
        plan = owed[0][2]
        names = admin_services.order_names(db, [order_id]).get(order_id)
        crop = names.crop_en if names and names.crop_en else "Your order"
        when = f" by {plan.due_date.isoformat()}" if plan.due_date else ""
        overdue = " It is now overdue." if plan.overdue else ""
        notify(db, [order.buyer_id], type=NotificationType.ORDER_UPDATE, title=REMINDER_TITLE,
               body=f"{crop}: {taka(plan.due_now)} is payable{when}.{overdue}", ref_type=REF_TYPE, ref_id=order_id)
    db.expire_all()
    out = _rows(db, [o for o in admin_services.outstanding(db, farmer_id=order.farmer_id) if o[0].order_id == order_id],
                may_remind=True)
    return out[0]

