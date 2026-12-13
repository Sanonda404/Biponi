"""Milestone 6 live driver tracking (extends Milestone 5 transport jobs) and delivery points.

Rules (enforced here, never in the browser):
* Only the ASSIGNED driver of an assigned / in-progress delivery may start, pause, resume or
  stop sharing, and only that driver may send positions, after explicit consent.
* Only the order's buyer and farmer and the assigned driver can read the live position.
  Anyone else, including drivers who offered on the job, gets 404 (as if it did not exist).
* At most one position every MIN_REPORT_SECONDS per delivery (429 with Retry-After).
* Retention: the latest MAX_TRAIL_POINTS positions while sharing; when the driver stops,
  or the delivery is completed or cancelled, the trail and last position are deleted.
* The delivery point (orders.delivery_location / delivery_address) is set by the buyer and
  read only by the order's parties and the assigned driver.

Lock order matches Milestone 5 (orders -> job -> ...): a position report takes the job row
FOR SHARE, then the tracking row FOR UPDATE, so it waits for a concurrent completion and
then sees the delivery as finished.
"""

from __future__ import annotations

import math
from datetime import datetime, timezone
from decimal import Decimal
from uuid import UUID

from fastapi import HTTPException, status
from sqlalchemy import delete, func, select, update
from sqlalchemy.orm import Session

from src.models.models import DeliveryTracking, DriverLocationPing, Order, TransportJob, TransportJobOrder
from src.models.models import User as UserModel
from src.schemas.enums import NotificationType, OrderStatus, TransportJobStatus
from src.schemas.tracking import (
    LIVE_SECONDS,
    MAX_TRAIL_POINTS,
    MIN_REPORT_SECONDS,
    RECENT_SECONDS,
    TRAIL_POINTS_SHOWN,
    DeliveryLocationIn,
    DeliveryLocationOut,
    LocationPingIn,
    PingAck,
    RouteOut,
    TrackedPosition,
    TrackingOut,
)
from src.schemas.transport import LatLng
from src.services import routing_services
from src.services.listing_services import point_coordinates
from src.services.notification_services import notify
from src.services.trade_common import E_ORDER, conflict, db_clock, forbidden, not_found, write_transaction
from src.services.transport_common import (
    ASSIGNED_JOB,
    E_JOB,
    _map,
    crop_name,
    job_parties,
    job_rows,
    latest_progress,
    relation_of,
    value,
)

E_TRACKING_JOB = "Location sharing is only available during an assigned or ongoing delivery."
E_TRACKING_OFF = "Start location sharing first."
E_TRACKING_PAUSED = "Location sharing is paused. Resume it to send your position."
E_TRACKING_NOT_PAUSED = "Location sharing is not paused."
E_TRACKING_NOT_ACTIVE = "Location sharing is not active."
E_TOO_FREQUENT = "Positions can be sent at most once every 5 seconds."
E_DELIVERY_POINT_LOCKED = "The delivery point can no longer be changed for this order."
E_NOT_BUYER = "Only the buyer can set the delivery point."

ACTIVE_JOB_VALUES = tuple(s.value for s in ASSIGNED_JOB)
EDITABLE_ORDER = (OrderStatus.CONFIRMED, OrderStatus.AWAITING_DRIVER, OrderStatus.IN_TRANSIT)


# ---------------------------------------------------------------------------
# access
# ---------------------------------------------------------------------------
def _party_row(db: Session, me: UserModel, job_id: UUID):
    """(row, relation) for the buyer, farmer or assigned driver; 404 for everyone else."""
    row = job_rows(db, [job_id]).get(job_id)
    relation = relation_of(row, me.user_id, value(me.role)) if row is not None else None
    if row is None or relation not in ("buyer", "farmer", "driver"):
        raise not_found(E_JOB)
    return row, relation


def _driver_job(db: Session, me: UserModel, job_id: UUID, *, share_lock: bool = False) -> TransportJob:
    """The job, if `me` is its assigned driver and it is assigned / in progress."""
    row, relation = _party_row(db, me, job_id)
    if relation != "driver":
        raise forbidden("Only the assigned driver can share their location.")
    stmt = select(TransportJob).where(TransportJob.job_id == job_id).execution_options(populate_existing=True)
    stmt = stmt.with_for_update(read=True) if share_lock else stmt.with_for_update()
    job = db.execute(stmt).scalar_one()
    if job.driver_id != me.user_id:
        raise not_found(E_JOB)
    if value(job.status) not in ACTIVE_JOB_VALUES:
        raise conflict(E_TRACKING_JOB)
    return job


def _tracking(db: Session, job_id: UUID, *, lock: bool = False) -> DeliveryTracking | None:
    stmt = select(DeliveryTracking).where(DeliveryTracking.job_id == job_id).execution_options(populate_existing=True)
    if lock:
        stmt = stmt.with_for_update()
    return db.execute(stmt).scalar_one_or_none()


def _forget(db: Session, job_id: UUID) -> None:
    db.execute(delete(DriverLocationPing).where(DriverLocationPing.job_id == job_id))


# ---------------------------------------------------------------------------
# driver actions
# ---------------------------------------------------------------------------
def start(db: Session, me: UserModel, job_id: UUID) -> TrackingOut:
    with write_transaction(db):
        job = _driver_job(db, me, job_id)
        now = db_clock(db)
        tracking = _tracking(db, job_id, lock=True)
        if tracking is None:
            db.add(DeliveryTracking(job_id=job_id, driver_id=me.user_id, status="active", consent_at=now,
                                    started_at=now, updated_at=now))
            newly = True
        else:
            newly = tracking.status == "stopped"
            if tracking.status != "active":
                tracking.status = "active"
                tracking.consent_at = now
                tracking.paused_at = None
                if newly:
                    tracking.started_at = now
                    tracking.stopped_at = None
                    tracking.stop_reason = None
                tracking.updated_at = now
        if newly:
            buyers, farmers = job_parties(db, job.job_id)
            notify(db, [*buyers, *farmers], type=NotificationType.DELIVERY_PROGRESS, title="Live location sharing started",
                   body=f"{crop_name(db, job.job_id)}: you can follow the driver on the delivery map.",
                   ref_id=job.job_id)
    return view(db, me, job_id)


def pause(db: Session, me: UserModel, job_id: UUID) -> TrackingOut:
    with write_transaction(db):
        _driver_job(db, me, job_id)
        tracking = _tracking(db, job_id, lock=True)
        if tracking is None or tracking.status != "active":
            raise conflict(E_TRACKING_NOT_ACTIVE)
        now = db_clock(db)
        tracking.status, tracking.paused_at, tracking.updated_at = "paused", now, now
    return view(db, me, job_id)


def resume(db: Session, me: UserModel, job_id: UUID) -> TrackingOut:
    with write_transaction(db):
        _driver_job(db, me, job_id)
        tracking = _tracking(db, job_id, lock=True)
        if tracking is None or tracking.status != "paused":
            raise conflict(E_TRACKING_NOT_PAUSED)
        now = db_clock(db)
        tracking.status, tracking.paused_at, tracking.updated_at = "active", None, now
    return view(db, me, job_id)


def stop(db: Session, me: UserModel, job_id: UUID) -> TrackingOut:
    """The driver stops sharing: the trail and last position are deleted. Allowed for any
    delivery the driver is assigned to (stopping is always possible, even after it ended)."""
    with write_transaction(db):
        _, relation = _party_row(db, me, job_id)
        if relation != "driver":
            raise forbidden("Only the assigned driver can share their location.")
        tracking = _tracking(db, job_id, lock=True)
        if tracking is not None and tracking.status != "stopped":
            _stop(db, tracking, "driver")
    return view(db, me, job_id)


def _stop(db: Session, tracking: DeliveryTracking, reason: str) -> None:
    now = db_clock(db)
    tracking.status, tracking.stopped_at, tracking.stop_reason = "stopped", now, reason
    tracking.paused_at = None
    tracking.last_lat = tracking.last_lng = tracking.last_accuracy_m = tracking.last_reported_at = None
    tracking.updated_at = now
    _forget(db, tracking.job_id)


def report(db: Session, me: UserModel, job_id: UUID, body: LocationPingIn) -> PingAck:
    with write_transaction(db):
        _driver_job(db, me, job_id, share_lock=True)
        tracking = _tracking(db, job_id, lock=True)
        if tracking is None or tracking.status == "stopped":
            raise conflict(E_TRACKING_OFF)
        if tracking.status == "paused":
            raise conflict(E_TRACKING_PAUSED)
        now = db_clock(db)
        if tracking.last_reported_at is not None:
            elapsed = (now - tracking.last_reported_at).total_seconds()
            if elapsed < MIN_REPORT_SECONDS:
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS, detail=E_TOO_FREQUENT,
                    headers={"Retry-After": str(max(1, math.ceil(MIN_REPORT_SECONDS - elapsed)))},
                )
        lat, lng = Decimal(f"{body.lat:.6f}"), Decimal(f"{body.lng:.6f}")
        accuracy = Decimal(f"{body.accuracy_m:.1f}") if body.accuracy_m is not None else None
        db.add(DriverLocationPing(job_id=job_id, driver_id=me.user_id, lat=lat, lng=lng, accuracy_m=accuracy,
                                  recorded_at=now))
        tracking.last_lat, tracking.last_lng, tracking.last_accuracy_m = lat, lng, accuracy
        tracking.last_reported_at = tracking.updated_at = now
        db.flush()
        keep = select(DriverLocationPing.ping_id).where(DriverLocationPing.job_id == job_id) \
            .order_by(DriverLocationPing.recorded_at.desc(), DriverLocationPing.ping_id.desc()).limit(MAX_TRAIL_POINTS)
        db.execute(delete(DriverLocationPing).where(DriverLocationPing.job_id == job_id,
                                                    DriverLocationPing.ping_id.not_in(keep)))
    return PingAck(reported_at=now)


def end_for_job(db: Session, job_id: UUID, reason: str) -> None:
    """Called inside the transaction that completes or cancels a delivery."""
    tracking = _tracking(db, job_id, lock=True)
    if tracking is not None and tracking.status != "stopped":
        _stop(db, tracking, reason)
    else:
        _forget(db, job_id)


# ---------------------------------------------------------------------------
# reading
# ---------------------------------------------------------------------------
def _freshness(age: int | None) -> str:
    if age is None:
        return "none"
    if age <= LIVE_SECONDS:
        return "live"
    if age <= RECENT_SECONDS:
        return "recent"
    return "stale"


def view(db: Session, me: UserModel, job_id: UUID) -> TrackingOut:
    row, relation = _party_row(db, me, job_id)
    job_status = value(row.status)
    active_job = job_status in ACTIVE_JOB_VALUES
    tracking = _tracking(db, job_id)
    state = tracking.status if tracking is not None else "off"
    if state in ("active", "paused") and not active_job:
        state = "stopped"  # a finished delivery is never shown as being tracked

    position = None
    trail: list[LatLng] = []
    if state in ("active", "paused") and tracking is not None and tracking.last_reported_at is not None:
        position = TrackedPosition(
            lat=float(tracking.last_lat), lng=float(tracking.last_lng),
            accuracy_m=float(tracking.last_accuracy_m) if tracking.last_accuracy_m is not None else None,
            reported_at=tracking.last_reported_at,
        )
        pings = db.execute(
            select(DriverLocationPing.lat, DriverLocationPing.lng).where(DriverLocationPing.job_id == job_id)
            .order_by(DriverLocationPing.recorded_at.desc(), DriverLocationPing.ping_id.desc())
            .limit(TRAIL_POINTS_SHOWN)
        ).all()
        trail = [LatLng(lat=float(p.lat), lng=float(p.lng)) for p in reversed(pings)]
    age = None
    if position is not None:
        age = max(0, int((datetime.now(timezone.utc) - position.reported_at).total_seconds()))

    points = _map(db, row, relation, [])
    route = RouteOut(available=False, reason="The delivery has ended.")
    if active_job:
        live = position is not None and _freshness(age) in ("live", "recent")
        start_point = LatLng(lat=position.lat, lng=position.lng) if live else (
            LatLng(lat=points.pickup.lat, lng=points.pickup.lng) if points.pickup else None)
        end_point = LatLng(lat=points.destination.lat, lng=points.destination.lng) if points.destination else None
        if points.destination is not None and points.destination.precision != "exact":
            route = RouteOut(available=False, reason="The exact delivery point is not set yet.")
        else:
            route = routing_services.road_route(start_point, end_point)
            if route.available:
                route = route.model_copy(update={"from_point": "driver" if live else "pickup"})

    return TrackingOut(
        job_id=job_id, job_status=job_status, progress_pct=latest_progress(db, [job_id]).get(job_id),
        my_relation=relation, status=state,
        consent_at=tracking.consent_at if tracking else None, started_at=tracking.started_at if tracking else None,
        paused_at=tracking.paused_at if tracking else None, stopped_at=tracking.stopped_at if tracking else None,
        stop_reason=tracking.stop_reason if tracking else None,
        position=position, age_seconds=age, freshness=_freshness(age) if position else "none", trail=trail,
        pickup=points.pickup, destination=points.destination, route=route,
        can_share=relation == "driver" and active_job,
    )


# ---------------------------------------------------------------------------
# delivery point (buyer)
# ---------------------------------------------------------------------------
def _order_for(db: Session, me: UserModel, order_id: UUID, *, lock: bool = False) -> Order:
    stmt = select(Order).where(Order.order_id == order_id).execution_options(populate_existing=True)
    if lock:
        stmt = stmt.with_for_update()
    order = db.execute(stmt).scalar_one_or_none()
    if order is None:
        raise not_found(E_ORDER)
    if me.user_id in (order.buyer_id, order.farmer_id):
        return order
    assigned = db.execute(
        select(func.count()).select_from(TransportJobOrder)
        .join(TransportJob, TransportJob.job_id == TransportJobOrder.job_id)
        .where(TransportJobOrder.order_id == order_id, TransportJob.driver_id == me.user_id,
               TransportJob.status.in_([TransportJobStatus.ASSIGNED, TransportJobStatus.IN_PROGRESS]))
    ).scalar_one()
    if not assigned:
        raise not_found(E_ORDER)
    return order


def _location_out(order: Order, me: UserModel) -> DeliveryLocationOut:
    point = point_coordinates(order.delivery_location)
    return DeliveryLocationOut(
        order_id=order.order_id, lat=point.lat if point else None, lng=point.lng if point else None,
        address=order.delivery_address,
        can_edit=me.user_id == order.buyer_id and value(order.status) in (s.value for s in EDITABLE_ORDER),
    )


def get_delivery_location(db: Session, me: UserModel, order_id: UUID) -> DeliveryLocationOut:
    return _location_out(_order_for(db, me, order_id), me)


def set_delivery_location(db: Session, me: UserModel, order_id: UUID, body: DeliveryLocationIn) -> DeliveryLocationOut:
    with write_transaction(db):
        order = _order_for(db, me, order_id, lock=True)
        if me.user_id != order.buyer_id:
            raise forbidden(E_NOT_BUYER)
        if value(order.status) not in (s.value for s in EDITABLE_ORDER):
            raise conflict(E_DELIVERY_POINT_LOCKED)
        db.execute(
            update(Order).where(Order.order_id == order_id).values(
                delivery_location=func.ST_GeogFromText(f"SRID=4326;POINT({body.lng!r} {body.lat!r})"),
                delivery_address=body.address,
            ).execution_options(synchronize_session=False)
        )
    db.expire_all()
    return get_delivery_location(db, me, order_id)
