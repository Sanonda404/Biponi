"""Proof of handover for Biponi deliveries (migration 014).

A driver used to mark a delivery "Delivered" on their word alone, and that released the
order's escrow. Now the buyer has to take part:

  * When a driver is assigned, the buyer gets a 6-digit handover code (in their delivery page
    and a notification). They give it to the driver only after receiving the goods.
  * "Delivered" (milestone 100) needs ONE of:
        code    the driver enters the buyer's code (five wrong codes lock it; the buyer is told
                to confirm in the app, and the admins are alerted),
        buyer   the buyer confirmed receipt in the app (from "Harvest picked up" on), or
        cash    cash on delivery was collected, which already checked the buyer's COD code.
  * The confirmation is recorded once (when, by whom, how) and shown to the buyer, farmer,
    driver and admins.

On a database without migration 014 none of this applies (handover_ready is False) and
delivery completion works as before.
"""

from __future__ import annotations

import secrets
from datetime import datetime
from typing import Iterable
from uuid import UUID

from sqlalchemy import func, select, text, update
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.orm import Session

from src.models.models import CodCollection, DeliveryHandover, DeliveryProgress, OrderPayment, TransportJob
from src.models.models import User as UserModel
from src.schemas.enums import NotificationType, TransportJobStatus
from src.schemas.transport import HandoverOut
from src.services.finance_common import MAX_CODE_ATTEMPTS, admin_ids, payments_ready
from src.services.notification_services import notify
from src.services.trade_common import CommitThenRaise, conflict, forbidden, invalid, not_found, write_transaction

PICKED_UP = 25  # the goods are on the vehicle: from here the buyer can confirm receipt

E_CODE_NEEDED = "Enter the buyer's 6-digit handover code. The buyer sees it in their Biponi delivery page."
E_CODE_WRONG = "The handover code is not correct. {n} attempts left."
E_CODE_LOCKED = ("Too many wrong handover codes. Ask the buyer to confirm receipt in their Biponi app, "
                 "or contact Biponi support.")
E_CONFIRM_TOO_EARLY = "You can confirm receipt once the driver has picked up the harvest."
E_CONFIRM_STATE = "This delivery is not on its way, so there is nothing to confirm."
E_NOT_BUYER = "Only the buyer of this order can confirm receipt."

_READY = text("SELECT to_regclass('delivery_handovers') IS NOT NULL")


def handover_ready(db: Session) -> bool:
    """True when migration 014's delivery_handovers table exists."""
    if db.get_bind().dialect.name != "postgresql":
        return False
    return bool(db.execute(_READY).scalar())


def new_code() -> str:
    return f"{secrets.randbelow(1_000_000):06d}"


def create_for_job(db: Session, job_id: UUID) -> str | None:
    """On assignment (inside the caller's transaction): the job's code, made once."""
    if not handover_ready(db):
        return None
    db.execute(pg_insert(DeliveryHandover).values(job_id=job_id, code=new_code())
               .on_conflict_do_nothing(index_elements=[DeliveryHandover.job_id]))
    return db.execute(select(DeliveryHandover.code).where(DeliveryHandover.job_id == job_id)).scalar_one()


def _locked_row(db: Session, job_id: UUID) -> DeliveryHandover:
    create_for_job(db, job_id)  # a job assigned before 014 without a backfilled code
    return db.execute(
        select(DeliveryHandover).where(DeliveryHandover.job_id == job_id).with_for_update()
        .execution_options(populate_existing=True)
    ).scalar_one()


def _confirm(db: Session, job_id: UUID, method: str, actor: UUID) -> None:
    db.execute(
        update(DeliveryHandover)
        .where(DeliveryHandover.job_id == job_id, DeliveryHandover.confirmed_at.is_(None))
        .values(confirmed_at=func.clock_timestamp(), confirmed_by=actor, method=method)
        .execution_options(synchronize_session=False)
    )


def cash_collected(db: Session, order_ids: list[UUID]) -> bool:
    """Cash on delivery was collected (with the buyer's COD code) for any of these orders."""
    if not order_ids or not payments_ready(db):  # no cash on delivery before migration 009
        return False
    return db.execute(
        select(CodCollection.collection_id)
        .join(OrderPayment, OrderPayment.payment_id == CodCollection.payment_id)
        .where(OrderPayment.order_id.in_(order_ids), CodCollection.status.in_(("collected", "reconciled")))
    ).first() is not None


def require_before_delivered(db: Session, job_id: UUID, order_ids: Iterable[UUID], driver: UserModel,
                             code: str | None, buyers: list[UUID]) -> None:
    """Inside report_progress(100), with the job and its orders locked and BEFORE anything is
    written: the handover must be proven. A wrong code is counted (and kept) before the 422."""
    if not handover_ready(db):
        return
    row = _locked_row(db, job_id)
    if row.confirmed_at is not None:
        return
    if cash_collected(db, list(order_ids)):
        _confirm(db, job_id, "cash", driver.user_id)
        return
    if row.failed_attempts >= MAX_CODE_ATTEMPTS:
        raise conflict(E_CODE_LOCKED)
    if not code:
        raise invalid(E_CODE_NEEDED)
    if secrets.compare_digest(code, row.code):
        _confirm(db, job_id, "code", driver.user_id)
        return
    attempts = row.failed_attempts + 1
    db.execute(update(DeliveryHandover).where(DeliveryHandover.job_id == job_id)
               .values(failed_attempts=attempts).execution_options(synchronize_session=False))
    if attempts >= MAX_CODE_ATTEMPTS:
        notify(db, buyers, type=NotificationType.ORDER_UPDATE, title="Handover code locked",
               body="Too many wrong handover codes were entered. If you have received your order, "
                    "confirm receipt in the Biponi app.", ref_id=job_id)
        notify(db, admin_ids(db), type=NotificationType.SYSTEM, title="Delivery handover locked",
               body=f"Delivery {str(job_id)[:8]}: {MAX_CODE_ATTEMPTS} wrong handover codes.", ref_id=job_id)
        raise CommitThenRaise(conflict(E_CODE_LOCKED))
    raise CommitThenRaise(invalid(E_CODE_WRONG.format(n=MAX_CODE_ATTEMPTS - attempts)))


def buyer_confirm(db: Session, me: UserModel, job_id: UUID) -> None:
    """The buyer confirms in the app that they received the goods (idempotent)."""
    from src.services.transport_common import job_parties, lock_job, lock_job_orders, value

    if not handover_ready(db):
        raise conflict(E_CONFIRM_STATE)
    buyers, farmers = job_parties(db, job_id)
    if me.user_id not in buyers:
        if me.user_id in farmers:
            raise forbidden(E_NOT_BUYER)
        raise not_found("This delivery was not found.")
    with write_transaction(db):
        lock_job_orders(db, job_id)
        job = lock_job(db, job_id)
        row = _locked_row(db, job_id)
        if row.confirmed_at is not None:
            return
        if value(job.status) != TransportJobStatus.IN_PROGRESS.value:
            raise conflict(E_CONFIRM_STATE)
        reached = db.execute(select(func.max(DeliveryProgress.progress_pct))
                             .where(DeliveryProgress.job_id == job_id)).scalar_one()
        if reached is None or reached < PICKED_UP:
            raise conflict(E_CONFIRM_TOO_EARLY)
        _confirm(db, job_id, "buyer", me.user_id)
        if job.driver_id is not None:
            notify(db, [job.driver_id], type=NotificationType.DELIVERY_PROGRESS, title="Buyer confirmed receipt",
                   body="The buyer confirmed they received the harvest. Mark the delivery as delivered.",
                   ref_id=job_id)


def view(db: Session, job_id: UUID, relation: str | None, status: str) -> HandoverOut | None:
    """What each person may see. Only the buyer ever sees the code, and only while it is useful."""
    if relation not in ("buyer", "farmer", "driver") or not handover_ready(db):
        return None
    row = db.execute(select(DeliveryHandover).where(DeliveryHandover.job_id == job_id)).scalar_one_or_none()
    if row is None:
        return None
    active = status in (TransportJobStatus.ASSIGNED.value, TransportJobStatus.IN_PROGRESS.value)
    confirmed_at: datetime | None = row.confirmed_at
    return HandoverOut(
        required=True,
        confirmed_at=confirmed_at,
        method=row.method,
        code=row.code if relation == "buyer" and active and confirmed_at is None else None,
        attempts_left=max(0, MAX_CODE_ATTEMPTS - int(row.failed_attempts or 0)),
        can_buyer_confirm=False,  # set by the caller, which knows the milestone reached
    )
