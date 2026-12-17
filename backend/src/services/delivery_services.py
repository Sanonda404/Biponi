"""Delivery start and progress (Milestone 5), reported by the assigned driver only.

Milestones are recorded strictly in order (0 on assignment, then 10, 25, 50, 75, 100), each
once (ux_delivery_progress_job_pct), each as a new delivery_progress row that keeps the
driver, the previous milestone, the time, an optional position and an optional note.
25% (pickup completed) moves the order to `in_transit`; 100% completes the job and moves
the order to `delivered`. Nothing can be reported after completion.

100% ("Delivered") needs proof that the buyer received the goods (migration 014, see
handover_services): the buyer's handover code, their confirmation in the app, or the cash on
delivery collected with their COD code.
"""

from __future__ import annotations

from uuid import UUID

from sqlalchemy import func, insert, select, update
from sqlalchemy.orm import Session

from src.models.models import DeliveryProgress, DriverProfile, Order, TransportJob
from src.models.models import User as UserModel
from src.schemas.enums import NotificationType, OrderStatus, TransportJobStatus
from src.schemas.transport import PROGRESS_LABELS, ProgressIn, TransportJobDetail, next_progress
from src.services.delivery_milestones import pickup_arrival_allowed
from src.services import handover_services, payment_hooks, tracking_services
from src.services.notification_services import notify
from src.services.trade_common import conflict, forbidden, not_found, write_transaction
from src.services.transport_common import (
    E_DELIVERED,
    E_JOB,
    E_MILESTONE_RECORDED,
    E_NOT_ASSIGNED,
    E_NOT_IN_PROGRESS,
    E_NOT_STARTABLE,
    E_PROGRESS_STEP,
    crop_name,
    job_detail,
    job_parties,
    lock_job,
    lock_job_orders,
    value,
)


def _assigned_to_me(db: Session, me: UserModel, job_id: UUID) -> None:
    row = db.execute(
        select(TransportJob.driver_id, TransportJob.status).where(TransportJob.job_id == job_id)
    ).one_or_none()
    if row is None:
        raise not_found(E_JOB)
    if row.driver_id is None or row.driver_id != me.user_id:
        buyers, farmers = job_parties(db, job_id)
        if me.user_id in buyers or me.user_id in farmers:
            raise forbidden(E_NOT_ASSIGNED)
        raise not_found(E_JOB)


def start_delivery(db: Session, me: UserModel, job_id: UUID) -> TransportJobDetail:
    """The assigned driver sets off: assigned -> in_progress."""
    _assigned_to_me(db, me, job_id)
    with write_transaction(db):
        lock_job_orders(db, job_id)
        job = lock_job(db, job_id)
        status = value(job.status)
        if status == TransportJobStatus.IN_PROGRESS.value:
            return job_detail(db, me, job_id)  # idempotent
        if status != TransportJobStatus.ASSIGNED.value or job.driver_id != me.user_id:
            raise conflict(E_NOT_STARTABLE)
        db.execute(
            update(TransportJob)
            .where(TransportJob.job_id == job_id, TransportJob.status == TransportJobStatus.ASSIGNED)
            .values(status=TransportJobStatus.IN_PROGRESS, started_at=func.clock_timestamp())
            .execution_options(synchronize_session=False)
        )
        buyers, farmers = job_parties(db, job_id)
        notify(db, [*buyers, *farmers], type=NotificationType.DELIVERY_PROGRESS, title="Delivery started",
               body=f"{crop_name(db, job_id)}: the driver is on the way to the pickup.", ref_id=job_id)
    return job_detail(db, me, job_id)


def report_progress(db: Session, me: UserModel, job_id: UUID, body: ProgressIn) -> TransportJobDetail:
    """Record the next milestone (and the driver's position, when sent)."""
    _assigned_to_me(db, me, job_id)
    with write_transaction(db):
        order_ids = lock_job_orders(db, job_id)
        job = lock_job(db, job_id)
        status = value(job.status)
        if job.driver_id != me.user_id:
            raise forbidden(E_NOT_ASSIGNED)
        if status == TransportJobStatus.COMPLETED.value:
            raise conflict(E_DELIVERED)
        if status != TransportJobStatus.IN_PROGRESS.value:
            raise conflict(E_NOT_IN_PROGRESS)
        latest = db.execute(
            select(func.max(DeliveryProgress.progress_pct)).where(DeliveryProgress.job_id == job_id)
        ).scalar_one()
        expected = next_progress(latest if latest is not None else 0, pickup_arrival=pickup_arrival_allowed(db))
        if expected is None:
            raise conflict(E_DELIVERED)
        if body.progress_pct != expected:
            raise conflict(E_PROGRESS_STEP.format(n=expected))
        if body.progress_pct == 100:
            payment_hooks.before_delivery_complete(db, order_ids)  # COD cash must be collected first
            # Proof of handover; checked before anything is written (a wrong code is still counted).
            handover_services.require_before_delivered(db, job_id, order_ids, me, body.handover_code,
                                                       job_parties(db, job_id)[0])

        located = body.lat is not None and body.lng is not None
        values = dict(
            job_id=job_id, progress_pct=body.progress_pct, previous_pct=latest, driver_id=me.user_id,
            note=body.note, reported_at=func.clock_timestamp(),
        )
        if located:
            # Bound as text and parsed by the database into the geography column.
            values["current_location"] = func.ST_GeogFromText(f"SRID=4326;POINT({body.lng!r} {body.lat!r})")
        db.execute(insert(DeliveryProgress).values(**values))
        if located:
            db.execute(
                update(DriverProfile).where(DriverProfile.user_id == me.user_id)
                .values(last_lat=round(body.lat, 6), last_lng=round(body.lng, 6),
                        last_located_at=func.clock_timestamp(), updated_at=func.clock_timestamp())
                .execution_options(synchronize_session=False)
            )

        if body.progress_pct == 25:
            db.execute(
                update(Order).where(Order.order_id.in_(order_ids), Order.status == OrderStatus.AWAITING_DRIVER)
                .values(status=OrderStatus.IN_TRANSIT).execution_options(synchronize_session=False)
            )
        if body.progress_pct == 100:
            done = db.execute(
                update(TransportJob)
                .where(TransportJob.job_id == job_id, TransportJob.status == TransportJobStatus.IN_PROGRESS)
                .values(status=TransportJobStatus.COMPLETED, completed_at=func.clock_timestamp())
                .execution_options(synchronize_session=False)
            )
            if done.rowcount != 1:
                raise conflict(E_MILESTONE_RECORDED)
            tracking_services.end_for_job(db, job_id, "delivered")  # Milestone 6: stop live tracking
            db.execute(
                update(Order)
                .where(Order.order_id.in_(order_ids),
                       Order.status.in_([OrderStatus.AWAITING_DRIVER, OrderStatus.IN_TRANSIT]))
                .values(status=OrderStatus.DELIVERED).execution_options(synchronize_session=False)
            )
            payment_hooks.delivered(db, order_ids, me.user_id)  # share out fully paid orders

        buyers, farmers = job_parties(db, job_id)
        crop = crop_name(db, job_id)
        if body.progress_pct == 100:
            notify(db, [*buyers, *farmers], type=NotificationType.DELIVERY_PROGRESS, title="Delivery completed",
                   body=f"{crop}: delivered.", ref_id=job_id)
        else:
            notify(db, [*buyers, *farmers], type=NotificationType.DELIVERY_PROGRESS, title="Delivery progress updated",
                   body=f"{crop}: {body.progress_pct}% · {PROGRESS_LABELS[body.progress_pct]}.", ref_id=job_id)
    return job_detail(db, me, job_id)
