"""Transport requests, fare negotiation and driver assignment (Milestone 5).

Workflow: the buyer requests transport for a confirmed order -> drivers whose
vehicle fits send fare offers -> buyer and driver accept, reject or counter (one chain
per driver, history kept) -> accepting assigns the driver: the job becomes `assigned`, the
order `awaiting_driver`, every other open offer is cancelled and milestone 0 is recorded.

Every write is one transaction (trade_common.write_transaction) with row locks in the
order orders -> transport_jobs -> transport_offers -> driver_profiles, and every status
change is a conditional UPDATE whose row count is checked.

Transport is the buyer's: only the buyer requests it, answers drivers, cancels it and pays the
agreed fare. The farmer can read the job and follow the delivery but changes nothing (also on
jobs a farmer requested before this rule; their recorded fare payer is kept for history).
Transport can only be requested once the Biponi confirmation fee is paid (finance_common).
"""

from __future__ import annotations

from datetime import datetime, time, timedelta, timezone
from decimal import ROUND_HALF_UP, Decimal
from typing import Any
from uuid import UUID

from sqlalchemy import func, insert, or_, select, text, update
from sqlalchemy.orm import Session

from src.models.models import (
    DeliveryProgress,
    DriverProfile,
    Listing,
    Order,
    TransportJob,
    TransportJobOrder,
    TransportOffer,
    Upazila,
)
from src.models.models import Union as UnionModel
from src.models.models import User as UserModel
from src.schemas.enums import (
    NotificationType,
    OrderStatus,
    SellingUnit,
    TransportJobStatus,
    TransportOfferStatus,
    UserRole,
)
from src.schemas.trade import Page
from src.schemas.transport import (
    CancelTransportIn,
    TransportJobDetail,
    TransportJobOut,
    TransportOfferIn,
    TransportRequestIn,
    TransportSummaryOut,
)
from src.services import handover_services, payment_hooks, tracking_services
from src.services.finance_common import confirmation_fee_left
from src.services.listing_services import area_coordinates
from src.services.notification_services import notify
from src.services.trade_common import (
    E_ORDER,
    conflict,
    forbidden,
    invalid,
    not_found,
    page_count,
    write_transaction,
)
from src.services.transport_common import (
    ACTIVE_JOB,
    E_CAPACITY_BUSY,
    E_DRIVER_BLOCKED,
    E_FARMER_READ_ONLY,
    E_FEE_FIRST,
    E_DRIVER_NOT_READY,
    E_DRIVER_UNAVAILABLE,
    E_JOB,
    E_JOB_EXISTS,
    E_JOB_NOT_CANCELLABLE,
    E_JOB_NOT_OPEN,
    E_RELEASE_AFTER_PICKUP,
    E_RELEASE_CASH,
    E_RELEASE_REASON,
    PICKED_UP_PCT,
    E_NOT_PROPOSER,
    E_OFFER_EXISTS,
    E_ORDER_IN_DELIVERY,
    E_ORDER_NOT_ELIGIBLE,
    E_OWN_TRANSPORT_OFFER,
    E_PIECE_LOAD,
    E_TRANSPORT_OFFER,
    E_TRANSPORT_OFFER_ANSWERED,
    NOTIFY_DRIVERS_LIMIT,
    WORKING_VERIFICATION,
    active_load_kg,
    check_fits,
    check_schedule,
    crop_name,
    driver_state,
    job_detail,
    job_parties,
    job_summaries,
    lock_job,
    lock_job_orders,
    party_condition,
    union_points,
    value,
)

DHAKA = timezone(timedelta(hours=6))  # Bangladesh has no daylight saving time


def _taka(amount: Decimal) -> str:
    return f"৳{amount.quantize(Decimal('0.01'), rounding=ROUND_HALF_UP):,.2f}"


def _readiness_error(blockers: list[str]):
    return forbidden(E_DRIVER_BLOCKED) if "verification" in blockers else conflict(E_DRIVER_NOT_READY)


# ---------------------------------------------------------------------------
# reads
# ---------------------------------------------------------------------------
def get_job(db: Session, me: UserModel, job_id: UUID) -> TransportJobDetail:
    return job_detail(db, me, job_id)


def order_transport(db: Session, me: UserModel, order_id: UUID) -> list[TransportJobOut]:
    """Every transport request of one of my orders (history included), newest first."""
    mine = db.execute(
        select(Order.order_id).where(Order.order_id == order_id,
                                     or_(Order.buyer_id == me.user_id, Order.farmer_id == me.user_id))
    ).scalar_one_or_none()
    if mine is None:
        raise not_found(E_ORDER)
    ids = list(db.execute(
        select(TransportJob.job_id).join(TransportJobOrder, TransportJobOrder.job_id == TransportJob.job_id)
        .where(TransportJobOrder.order_id == order_id)
        .order_by(TransportJob.created_at.desc(), TransportJob.job_id)
    ).scalars())
    return job_summaries(db, me.user_id, value(me.role), ids)


def list_party_jobs(db: Session, me: UserModel, *, status: TransportJobStatus | None, page: int,
                    page_size: int) -> Page[TransportJobOut]:
    """Buyer/farmer: transport on all of their orders, newest first."""
    base = select(TransportJob.job_id).where(party_condition(me.user_id))
    if status is not None:
        base = base.where(TransportJob.status == status)
    total = db.execute(select(func.count()).select_from(base.subquery())).scalar_one()
    ids = list(db.execute(base.order_by(TransportJob.created_at.desc(), TransportJob.job_id)
                          .limit(page_size).offset((page - 1) * page_size)).scalars())
    return Page[TransportJobOut](items=job_summaries(db, me.user_id, value(me.role), ids), total=total,
                                 page=page, page_size=page_size, pages=page_count(total, page_size))


def party_summary(db: Session, me: UserModel) -> TransportSummaryOut:
    mine = party_condition(me.user_id)

    def count(*conditions) -> int:
        return db.execute(select(func.count()).select_from(TransportJob).where(mine, *conditions)).scalar_one()

    waiting = db.execute(
        select(func.count()).select_from(TransportOffer)
        .join(TransportJob, TransportJob.job_id == TransportOffer.job_id)
        .where(TransportJob.requested_by == me.user_id, TransportJob.status == TransportJobStatus.OPEN,
               TransportOffer.status == TransportOfferStatus.PENDING,
               TransportOffer.proposed_by == TransportOffer.driver_id)
    ).scalar_one()
    return TransportSummaryOut(
        open_requests=count(TransportJob.status == TransportJobStatus.OPEN),
        offers_waiting=waiting,
        active_deliveries=count(TransportJob.status.in_([TransportJobStatus.ASSIGNED, TransportJobStatus.IN_PROGRESS])),
        delivered=count(TransportJob.status == TransportJobStatus.COMPLETED),
    )


# ---------------------------------------------------------------------------
# transport request
# ---------------------------------------------------------------------------
def _drivers_near(db: Session, listing_union_id: int | None, load: Decimal | None, vehicle: str | None) -> list[UUID]:
    """Available, working drivers whose home union is in the pickup's district."""
    if listing_union_id is None:
        return []
    district = db.execute(
        select(Upazila.district_id).join(UnionModel, UnionModel.upazila_id == Upazila.upazila_id)
        .where(UnionModel.union_id == listing_union_id)
    ).scalar_one_or_none()
    if district is None:
        return []
    stmt = (
        select(DriverProfile.user_id)
        .join(UserModel, UserModel.user_id == DriverProfile.user_id)
        .join(UnionModel, UnionModel.union_id == UserModel.union_id)
        .join(Upazila, Upazila.upazila_id == UnionModel.upazila_id)
        .where(
            UserModel.role == UserRole.DRIVER,
            Upazila.district_id == district,
            DriverProfile.is_available.is_(True),
            DriverProfile.verification_status.in_(WORKING_VERIFICATION),
            DriverProfile.vehicle_type.is_not(None),
            DriverProfile.vehicle_reg_no.is_not(None),
            DriverProfile.capacity_kg > 0,
        )
        .order_by(DriverProfile.user_id)
        .limit(NOTIFY_DRIVERS_LIMIT)
    )
    if load is not None:
        stmt = stmt.where(DriverProfile.capacity_kg >= load)
    if vehicle is not None:
        stmt = stmt.where(DriverProfile.vehicle_type == vehicle)
    return list(db.execute(stmt).scalars())


def _farmer_area_point(db: Session, union_id: int | None, upazila_id: int | None) -> tuple[float, float] | None:
    """(lng, lat) of a point inside the farmer's union, else inside their upazila; None without a boundary."""
    if union_id is not None:
        found = union_points(db, [union_id]).get(union_id)
        if found is not None:
            return found.lng, found.lat
    if upazila_id is not None:
        geom = db.execute(select(Upazila.geom).where(Upazila.upazila_id == upazila_id)).scalar_one_or_none()
        found = area_coordinates(geom)
        if found is not None:
            return found.lng, found.lat
    return None


def request_transport(db: Session, me: UserModel, order_id: UUID, body: TransportRequestIn) -> TransportJobDetail:
    """The buyer of a confirmed order, with the confirmation fee paid, asks drivers for transport."""
    located = db.execute(
        select(Order.order_id, Order.buyer_id).where(Order.order_id == order_id,
                                                      or_(Order.buyer_id == me.user_id, Order.farmer_id == me.user_id))
    ).one_or_none()
    if located is None:
        raise not_found(E_ORDER)
    if located.buyer_id != me.user_id:
        raise forbidden(E_FARMER_READ_ONLY)
    check_schedule(db, body.pickup_date, body.expected_delivery_date)

    with write_transaction(db):
        order = db.execute(
            select(Order.status, Order.quantity_kg, Order.listing_id, Order.buyer_id, Order.farmer_id)
            .where(Order.order_id == order_id).with_for_update()
        ).one()
        status = value(order.status)
        active = db.execute(
            select(func.count()).select_from(TransportJobOrder)
            .join(TransportJob, TransportJob.job_id == TransportJobOrder.job_id)
            .where(TransportJobOrder.order_id == order_id, TransportJob.status.in_(ACTIVE_JOB))
        ).scalar_one()
        if active:
            raise conflict(E_JOB_EXISTS)
        if status != OrderStatus.CONFIRMED.value:
            raise conflict(E_ORDER_NOT_ELIGIBLE)
        # Checked under the order lock: a payment is verified under the same lock, so a fee that
        # is only being verified (or failed) never unlocks transport.
        if confirmation_fee_left(db, order_id) > 0:
            raise conflict(E_FEE_FIRST)

        farmer = db.execute(
            select(UserModel.union_id, UserModel.upazila_id).where(UserModel.user_id == order.farmer_id)
        ).one()
        listing = db.execute(
            select(Listing.selling_unit, Listing.union_id).where(Listing.listing_id == order.listing_id)
        ).one()
        # listings.location is not mapped on the model (it is only ever copied as-is), so plain SQL.
        listing_has_point = db.execute(
            text("SELECT location IS NOT NULL FROM listings WHERE listing_id = :listing"),
            {"listing": order.listing_id},
        ).scalar_one()
        # Drivers are found around the farmer's union (main, 17 Dec), else around the listing's union.
        pickup_union_id = farmer.union_id if farmer.union_id is not None else listing.union_id
        if value(listing.selling_unit) == SellingUnit.PIECE.value:
            if body.estimated_load_kg is None:
                raise invalid(E_PIECE_LOAD)
            load = body.estimated_load_kg
        else:
            load = body.estimated_load_kg or order.quantity_kg

        job_id = db.execute(
            insert(TransportJob).values(
                requested_by=me.user_id,
                status=TransportJobStatus.OPEN,
                created_at=func.clock_timestamp(),
                pickup_date=body.pickup_date,
                expected_delivery_date=body.expected_delivery_date,
                required_vehicle_type=body.required_vehicle_type,
                conditions=body.conditions,
                total_load_kg=load,
            ).returning(TransportJob.job_id)
        ).scalar_one()

        # Pickup point: the listing's own stored point when it has one (plain SQL copies it as-is, no
        # geometry conversion round trip). A listing without one gets a point inside the farmer's
        # union, else inside the farmer's upazila (main, 17 Dec), worked out like every other area
        # point (geometry.py), so no PostGIS function is needed here.
        if listing_has_point:
            db.execute(
                text("INSERT INTO transport_job_orders (job_id, order_id, pickup_sequence, pickup_location)"
                     " SELECT :job, :order, 1, l.location FROM listings l WHERE l.listing_id = :listing"),
                {"job": job_id, "order": order_id, "listing": order.listing_id},
            )
        else:
            area = _farmer_area_point(db, farmer.union_id, farmer.upazila_id)
            db.execute(
                text("INSERT INTO transport_job_orders (job_id, order_id, pickup_sequence, pickup_location)"
                     " VALUES (:job, :order, 1, ST_GeogFromText(:point))"),
                {"job": job_id, "order": order_id,
                 "point": f"SRID=4326;POINT({area[0]!r} {area[1]!r})" if area else None},
            )

        crop = crop_name(db, job_id)
        notify(db, [order.buyer_id, order.farmer_id], exclude=me.user_id, type=NotificationType.ORDER_UPDATE,
               title="Transport requested", body=f"{crop}: drivers can now send fare offers.", ref_id=job_id)
        notify(db, _drivers_near(db, pickup_union_id, load, body.required_vehicle_type),
               type=NotificationType.ORDER_UPDATE, title="New transport request",
               body=f"{crop}: {load:.2f} kg, pickup {body.pickup_date.isoformat()}.", ref_id=job_id)
    return job_detail(db, me, job_id)


# ---------------------------------------------------------------------------
# offers
# ---------------------------------------------------------------------------
def make_offer(db: Session, me: UserModel, job_id: UUID, body: TransportOfferIn) -> TransportJobDetail:
    """A driver's first (or, after a rejection, next) fare offer on an open request."""
    exists = db.execute(select(TransportJob.status).where(TransportJob.job_id == job_id)).one_or_none()
    if exists is None:
        raise not_found(E_JOB)
    check_schedule(db, body.pickup_date, body.expected_delivery_date)
    with write_transaction(db):
        job = lock_job(db, job_id)
        if value(job.status) != TransportJobStatus.OPEN.value:
            raise conflict(E_JOB_NOT_OPEN)
        state = driver_state(db, me.user_id)
        if state is None or state.blockers:
            raise _readiness_error(state.blockers if state else ["profile"])
        check_fits(state, job)
        pending = db.execute(
            select(func.count()).select_from(TransportOffer).where(
                TransportOffer.job_id == job_id, TransportOffer.driver_id == me.user_id,
                TransportOffer.status == TransportOfferStatus.PENDING)
        ).scalar_one()
        if pending:
            raise conflict(E_OFFER_EXISTS)
        pickup = body.pickup_date or job.pickup_date
        delivery = body.expected_delivery_date or job.expected_delivery_date
        if pickup and delivery and delivery < pickup:
            raise invalid("The delivery date cannot be before the pickup date.")
        db.execute(insert(TransportOffer).values(
            job_id=job_id, driver_id=me.user_id, proposed_by=me.user_id, fare=body.fare,
            vehicle_type=state.vehicle_type, capacity_kg=state.capacity_kg,
            pickup_date=pickup, expected_delivery_date=delivery, conditions=body.conditions,
            status=TransportOfferStatus.PENDING, created_at=func.clock_timestamp(),
        ))
        notify(db, [job.requested_by], type=NotificationType.NEW_OFFER, title="New transport offer",
               body=f"{crop_name(db, job_id)}: {state.full_name} offered {_taka(body.fare)}.", ref_id=job_id)
    return job_detail(db, me, job_id)


def _locate_offer(db: Session, me: UserModel, offer_id: UUID) -> Any:
    """The offer, if the caller is its driver or the job's requester; else 404 (or 403 for the
    other side of the order, who may read but not answer)."""
    row = db.execute(
        select(TransportOffer.offer_id, TransportOffer.job_id, TransportOffer.driver_id, TransportJob.requested_by)
        .join(TransportJob, TransportJob.job_id == TransportOffer.job_id)
        .where(TransportOffer.offer_id == offer_id)
    ).one_or_none()
    if row is None:
        raise not_found(E_TRANSPORT_OFFER)
    buyers, farmers = job_parties(db, row.job_id)
    if me.user_id == row.driver_id or me.user_id in buyers:
        return row
    if me.user_id in farmers:
        raise forbidden(E_FARMER_READ_ONLY)
    raise not_found(E_TRANSPORT_OFFER)


def _lock_offer(db: Session, offer_id: UUID) -> TransportOffer:
    return db.execute(
        select(TransportOffer).where(TransportOffer.offer_id == offer_id).with_for_update()
        .execution_options(populate_existing=True)
    ).scalar_one()


def _answerable(job: TransportJob, offer: TransportOffer, me: UUID) -> None:
    if value(job.status) != TransportJobStatus.OPEN.value:
        raise conflict(E_JOB_NOT_OPEN)
    if value(offer.status) != TransportOfferStatus.PENDING.value:
        raise conflict(E_TRANSPORT_OFFER_ANSWERED)
    if offer.proposed_by == me:
        raise conflict(E_OWN_TRANSPORT_OFFER)


def _close_offer(db: Session, offer_id: UUID, status: TransportOfferStatus) -> None:
    done = db.execute(
        update(TransportOffer)
        .where(TransportOffer.offer_id == offer_id, TransportOffer.status == TransportOfferStatus.PENDING)
        .values(status=status, responded_at=func.clock_timestamp())
        .execution_options(synchronize_session=False)
    )
    if done.rowcount != 1:
        raise conflict(E_TRANSPORT_OFFER_ANSWERED)


def counter_offer(db: Session, me: UserModel, offer_id: UUID, body: TransportOfferIn) -> TransportJobDetail:
    """Answer the other side's pending offer with new terms."""
    located = _locate_offer(db, me, offer_id)
    check_schedule(db, body.pickup_date, body.expected_delivery_date)
    with write_transaction(db):
        job = lock_job(db, located.job_id)
        offer = _lock_offer(db, offer_id)
        _answerable(job, offer, me.user_id)
        if me.user_id == offer.driver_id:
            state = driver_state(db, me.user_id)
            if state is None or state.blockers:
                raise _readiness_error(state.blockers if state else ["profile"])
        pickup = body.pickup_date or offer.pickup_date
        delivery = body.expected_delivery_date or offer.expected_delivery_date
        if pickup and delivery and delivery < pickup:
            raise invalid("The delivery date cannot be before the pickup date.")
        _close_offer(db, offer_id, TransportOfferStatus.COUNTERED)
        db.execute(insert(TransportOffer).values(
            job_id=job.job_id, driver_id=offer.driver_id, proposed_by=me.user_id, parent_offer_id=offer_id,
            fare=body.fare, vehicle_type=offer.vehicle_type, capacity_kg=offer.capacity_kg,
            pickup_date=pickup, expected_delivery_date=delivery,
            conditions=body.conditions if body.conditions is not None else offer.conditions,
            status=TransportOfferStatus.PENDING, created_at=func.clock_timestamp(),
        ))
        other = [offer.driver_id] if me.user_id != offer.driver_id else job_parties(db, job.job_id)[0]
        notify(db, other, type=NotificationType.NEW_OFFER, title="Transport counteroffer",
               body=f"{crop_name(db, job.job_id)}: new fare {_taka(body.fare)}.", ref_id=job.job_id)
    return job_detail(db, me, located.job_id)


def reject_offer(db: Session, me: UserModel, offer_id: UUID) -> TransportJobDetail:
    located = _locate_offer(db, me, offer_id)
    with write_transaction(db):
        job = lock_job(db, located.job_id)
        offer = _lock_offer(db, offer_id)
        _answerable(job, offer, me.user_id)
        _close_offer(db, offer_id, TransportOfferStatus.REJECTED)
        notify(db, [offer.proposed_by], type=NotificationType.NEW_OFFER, title="Transport offer declined",
               body=f"{crop_name(db, job.job_id)}: your offer of {_taka(offer.fare)} was declined.", ref_id=job.job_id)
    return job_detail(db, me, located.job_id)


def withdraw_offer(db: Session, me: UserModel, offer_id: UUID) -> TransportJobDetail:
    located = _locate_offer(db, me, offer_id)
    with write_transaction(db):
        job = lock_job(db, located.job_id)
        offer = _lock_offer(db, offer_id)
        if offer.proposed_by != me.user_id:
            raise forbidden(E_NOT_PROPOSER)
        if value(offer.status) != TransportOfferStatus.PENDING.value:
            raise conflict(E_TRANSPORT_OFFER_ANSWERED)
        _close_offer(db, offer_id, TransportOfferStatus.WITHDRAWN)
        other = [offer.driver_id] if me.user_id != offer.driver_id else job_parties(db, job.job_id)[0]
        notify(db, other, type=NotificationType.NEW_OFFER, title="Transport offer withdrawn",
               body=f"{crop_name(db, job.job_id)}: an offer of {_taka(offer.fare)} was withdrawn.", ref_id=job.job_id)
    return job_detail(db, me, located.job_id)


def accept_offer(db: Session, me: UserModel, offer_id: UUID) -> TransportJobDetail:
    """Accept the other side's pending offer: this assigns the driver to the job."""
    located = _locate_offer(db, me, offer_id)
    with write_transaction(db):
        order_ids = lock_job_orders(db, located.job_id)
        job = lock_job(db, located.job_id)
        offer = _lock_offer(db, offer_id)
        _answerable(job, offer, me.user_id)
        statuses = set(db.execute(select(Order.status).where(Order.order_id.in_(order_ids))).scalars())
        if {value(s) for s in statuses} != {OrderStatus.CONFIRMED.value}:
            raise conflict(E_ORDER_NOT_ELIGIBLE)

        # Assignment rules, checked under the driver's row lock.
        state = driver_state(db, offer.driver_id, lock=True)
        if state is None or state.blockers:
            if me.user_id == offer.driver_id:
                raise _readiness_error(state.blockers if state else ["profile"])
            raise conflict(E_DRIVER_UNAVAILABLE)
        check_fits(state, job)
        load = job.total_load_kg or Decimal("0")
        if active_load_kg(db, offer.driver_id) + load > (state.capacity_kg or Decimal("0")):
            raise conflict(E_CAPACITY_BUSY)

        _close_offer(db, offer_id, TransportOfferStatus.ACCEPTED)
        others = db.execute(
            update(TransportOffer)
            .where(TransportOffer.job_id == job.job_id, TransportOffer.status == TransportOfferStatus.PENDING)
            .values(status=TransportOfferStatus.CANCELLED, responded_at=func.clock_timestamp())
            .returning(TransportOffer.driver_id)
            .execution_options(synchronize_session=False)
        ).scalars().all()
        pickup = offer.pickup_date or job.pickup_date
        fill = None
        if state.capacity_kg and load:
            fill = min(Decimal("100"), (load * 100 / state.capacity_kg)).quantize(Decimal("0.01"))
        assigned = db.execute(
            update(TransportJob)
            .where(TransportJob.job_id == job.job_id, TransportJob.status == TransportJobStatus.OPEN,
                   TransportJob.driver_id.is_(None))
            .values(
                status=TransportJobStatus.ASSIGNED,
                driver_id=offer.driver_id,
                agreed_fare=offer.fare,
                accepted_offer_id=offer_id,
                assigned_at=func.clock_timestamp(),
                pickup_date=pickup,
                expected_delivery_date=offer.expected_delivery_date or job.expected_delivery_date,
                scheduled_at=datetime.combine(pickup, time(0), tzinfo=DHAKA) if pickup else None,
                load_fill_pct=fill,
            )
            .execution_options(synchronize_session=False)
        )
        if assigned.rowcount != 1:
            raise conflict(E_JOB_NOT_OPEN)
        db.execute(
            update(TransportJobOrder).where(TransportJobOrder.job_id == job.job_id)
            .values(fare_share=offer.fare).execution_options(synchronize_session=False)
        )
        db.execute(
            update(Order).where(Order.order_id.in_(order_ids), Order.status == OrderStatus.CONFIRMED)
            .values(status=OrderStatus.AWAITING_DRIVER).execution_options(synchronize_session=False)
        )
        db.execute(insert(DeliveryProgress).values(
            job_id=job.job_id, progress_pct=0, previous_pct=None, driver_id=offer.driver_id,
            note=None, reported_at=func.clock_timestamp(),
        ))
        payment_hooks.driver_assigned(db, order_ids, offer.driver_id)  # COD amount now includes the fare
        handover_code = handover_services.create_for_job(db, job.job_id)  # migration 014: proof of handover

        crop = crop_name(db, job.job_id)
        buyers, farmers = job_parties(db, job.job_id)
        notify(db, [offer.driver_id], exclude=me.user_id, type=NotificationType.ORDER_UPDATE,
               title="Transport offer accepted",
               body=f"{crop}: you are assigned at {_taka(offer.fare)}.", ref_id=job.job_id)
        notify(db, [*buyers, *farmers], exclude=me.user_id, type=NotificationType.ORDER_UPDATE,
               title="Driver assigned", body=f"{crop}: {state.full_name} will deliver for {_taka(offer.fare)}.",
               ref_id=job.job_id)
        if handover_code is not None:
            notify(db, buyers, type=NotificationType.ORDER_UPDATE, title="Your delivery handover code",
                   body=f"{crop}: give code {handover_code} to the driver only after you have received the harvest.",
                   ref_id=job.job_id)
        notify(db, [d for d in others if d != offer.driver_id], type=NotificationType.ORDER_UPDATE,
               title="Transport request assigned to another driver", body=f"{crop}.", ref_id=job.job_id)
    return job_detail(db, me, located.job_id)


# ---------------------------------------------------------------------------
# cancellation
# ---------------------------------------------------------------------------
def cancel_job(db: Session, me: UserModel, job_id: UUID, body: CancelTransportIn) -> TransportJobDetail:
    """The buyer (open or assigned) or the assigned driver cancels. The driver can release a
    delivery until the harvest is picked up: before starting, or after starting with a reason
    (a breakdown on the way). The job stays as history; the order goes back to `confirmed`, so
    the buyer can request transport again (another driver). After pickup only Biponi support can
    end a delivery (admin_services.fail_delivery)."""
    row = db.execute(
        select(TransportJob.requested_by, TransportJob.driver_id, TransportJob.status)
        .where(TransportJob.job_id == job_id)
    ).one_or_none()
    if row is None:
        raise not_found(E_JOB)
    buyers, farmers = job_parties(db, job_id)
    is_requester = me.user_id in buyers
    is_driver = row.driver_id is not None and me.user_id == row.driver_id
    if not (is_requester or is_driver):
        if me.user_id in farmers:
            raise forbidden(E_FARMER_READ_ONLY)
        raise not_found(E_JOB)

    with write_transaction(db):
        order_ids = lock_job_orders(db, job_id)
        job = lock_job(db, job_id)
        status = value(job.status)
        if status == TransportJobStatus.CANCELLED.value:
            return job_detail(db, me, job_id)  # idempotent: nothing changes
        allowed = ("open", "assigned") if is_requester else ("assigned",)
        if is_driver and status == TransportJobStatus.IN_PROGRESS.value:
            reached = db.execute(select(func.max(DeliveryProgress.progress_pct))
                                 .where(DeliveryProgress.job_id == job_id)).scalar_one()
            if reached is not None and reached >= PICKED_UP_PCT:
                raise conflict(E_RELEASE_AFTER_PICKUP)
            if not body.reason:
                raise invalid(E_RELEASE_REASON)
            if handover_services.cash_collected(db, order_ids):
                raise conflict(E_RELEASE_CASH)
            allowed = ("in_progress",)
        if status not in allowed:
            raise conflict(E_JOB_NOT_CANCELLABLE)
        done = db.execute(
            update(TransportJob)
            .where(TransportJob.job_id == job_id, TransportJob.status == job.status)
            .values(status=TransportJobStatus.CANCELLED, cancelled_at=func.clock_timestamp(),
                    cancelled_by=me.user_id, cancellation_reason=body.reason)
            .execution_options(synchronize_session=False)
        )
        if done.rowcount != 1:
            raise conflict(E_JOB_NOT_CANCELLABLE)
        tracking_services.end_for_job(db, job_id, "cancelled")  # Milestone 6: stop live tracking
        waiting = db.execute(
            update(TransportOffer)
            .where(TransportOffer.job_id == job_id, TransportOffer.status == TransportOfferStatus.PENDING)
            .values(status=TransportOfferStatus.CANCELLED, responded_at=func.clock_timestamp())
            .returning(TransportOffer.driver_id)
            .execution_options(synchronize_session=False)
        ).scalars().all()
        if status in (TransportJobStatus.ASSIGNED.value, TransportJobStatus.IN_PROGRESS.value):
            db.execute(
                update(Order).where(Order.order_id.in_(order_ids), Order.status == OrderStatus.AWAITING_DRIVER)
                .values(status=OrderStatus.CONFIRMED).execution_options(synchronize_session=False)
            )
        payment_hooks.transport_cancelled(db, order_ids)  # a waiting COD payment drops the fare
        notify(db, [*buyers, *farmers, job.driver_id, *waiting], exclude=me.user_id,
               type=NotificationType.ORDER_UPDATE, title="Transport cancelled",
               body=f"{crop_name(db, job_id)}: {body.reason or 'no reason given'}.", ref_id=job_id)
    return job_detail(db, me, job_id)


def cancel_for_order(db: Session, order_id: UUID, actor: UUID, reason: str | None) -> None:
    """Inside order cancellation (caller holds the order lock): cancel the order's open or
    assigned transport, keeping it as history, and tell the drivers involved."""
    jobs = db.execute(
        select(TransportJob.job_id, TransportJob.driver_id, TransportJob.status)
        .join(TransportJobOrder, TransportJobOrder.job_id == TransportJob.job_id)
        .where(TransportJobOrder.order_id == order_id, TransportJob.status.in_(ACTIVE_JOB))
        .order_by(TransportJob.job_id)
        .with_for_update(of=TransportJob)
    ).all()
    for job in jobs:
        if value(job.status) == TransportJobStatus.IN_PROGRESS.value:
            raise conflict(E_ORDER_IN_DELIVERY)
    for job in jobs:
        db.execute(
            update(TransportJob).where(TransportJob.job_id == job.job_id)
            .values(status=TransportJobStatus.CANCELLED, cancelled_at=func.clock_timestamp(),
                    cancelled_by=actor, cancellation_reason="The order was cancelled.")
            .execution_options(synchronize_session=False)
        )
        tracking_services.end_for_job(db, job.job_id, "cancelled")  # Milestone 6: stop live tracking
        waiting = db.execute(
            update(TransportOffer)
            .where(TransportOffer.job_id == job.job_id, TransportOffer.status == TransportOfferStatus.PENDING)
            .values(status=TransportOfferStatus.CANCELLED, responded_at=func.clock_timestamp())
            .returning(TransportOffer.driver_id)
            .execution_options(synchronize_session=False)
        ).scalars().all()
        notify(db, [job.driver_id, *waiting], type=NotificationType.ORDER_UPDATE, title="Transport cancelled",
               body=f"{crop_name(db, job.job_id)}: the order was cancelled.", ref_id=job.job_id)


# ---------------------------------------------------------------------------
# Biponi support ends a delivery that cannot be completed
# ---------------------------------------------------------------------------
E_NOT_ACTIVE_DELIVERY = "Only a delivery with an assigned driver (waiting to start or under way) can be stopped."
E_FAIL_CASH = ("Cash on delivery was already collected for this order. Settle it through a dispute or the "
               "cash reconciliation before stopping the delivery.")


def fail_delivery(db: Session, admin: UserModel, job_id: UUID, reason: str) -> None:
    """An administrator stops an assigned or started delivery that cannot be completed (the
    driver broke down after pickup, the buyer could not be reached, ...). The job is kept as
    cancelled history with the reason; the order goes back to `confirmed`, so the buyer can
    request transport again (another driver) or the order can be cancelled and refunded through
    the usual flows. Audited. Money already in escrow stays there (nothing is shared out)."""
    from src.services.finance_common import audit

    with write_transaction(db):
        order_ids = lock_job_orders(db, job_id)
        job = lock_job(db, job_id)
        status = value(job.status)
        if status not in (TransportJobStatus.ASSIGNED.value, TransportJobStatus.IN_PROGRESS.value):
            raise conflict(E_NOT_ACTIVE_DELIVERY)
        if handover_services.cash_collected(db, order_ids):
            raise conflict(E_FAIL_CASH)
        reached = db.execute(select(func.max(DeliveryProgress.progress_pct))
                             .where(DeliveryProgress.job_id == job_id)).scalar_one()
        done = db.execute(
            update(TransportJob)
            .where(TransportJob.job_id == job_id, TransportJob.status == job.status)
            .values(status=TransportJobStatus.CANCELLED, cancelled_at=func.clock_timestamp(),
                    cancelled_by=admin.user_id, cancellation_reason=reason)
            .execution_options(synchronize_session=False)
        )
        if done.rowcount != 1:
            raise conflict(E_NOT_ACTIVE_DELIVERY)
        tracking_services.end_for_job(db, job_id, "cancelled")
        db.execute(
            update(Order)
            .where(Order.order_id.in_(order_ids),
                   Order.status.in_([OrderStatus.AWAITING_DRIVER, OrderStatus.IN_TRANSIT]))
            .values(status=OrderStatus.CONFIRMED).execution_options(synchronize_session=False)
        )
        payment_hooks.transport_cancelled(db, order_ids)  # a waiting COD payment drops the fare
        audit(db, admin.user_id, "delivery.fail", "transport_job", job_id,
              {"reason": reason, "previous": {"status": status, "milestone": reached},
               "new": {"status": "cancelled"}, "order_ids": [str(o) for o in order_ids]})
        buyers, farmers = job_parties(db, job_id)
        notify(db, [*buyers, *farmers, job.driver_id], type=NotificationType.ORDER_UPDATE,
               title="Delivery stopped by Biponi support",
               body=f"{crop_name(db, job_id)}: {reason} The order can be given a new delivery or cancelled.",
               ref_id=job_id)
