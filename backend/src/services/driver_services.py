"""The driver's own profile, position, dashboard and job lists (Milestone 5).

Vehicle details and availability are edited through the existing PUT /api/auth/me/profile;
verification_status is managed by Biponi staff and never changes here. Every number on the
dashboard is counted from the database.
"""

from __future__ import annotations

from decimal import Decimal
from typing import Literal

from sqlalchemy import Date, cast, func, select, update
from sqlalchemy.orm import Session

from src.models.models import DriverProfile, Listing, Order, TransportJob, TransportJobOrder, TransportOffer, Upazila
from src.models.models import Union as UnionModel
from src.models.models import User as UserModel
from src.schemas.enums import OrderStatus, TransportJobStatus, TransportOfferStatus
from src.schemas.trade import Page
from src.schemas.transport import (
    DriverCounts,
    DriverDashboardOut,
    DriverEarnings,
    DriverLocationIn,
    DriverLocationOut,
    DriverProfileOut,
    TransportJobOut,
)
from src.services.trade_common import forbidden, page_count
from src.services.transport_common import DriverState, driver_state, job_summaries, union_locations, value

E_NOT_DRIVER_PROFILE = "Create your driver profile first."
DriverJobFilter = Literal["assigned", "in_progress", "completed", "cancelled"]


def _state(db: Session, me: UserModel) -> DriverState:
    state = driver_state(db, me.user_id)
    if state is None or not state.has_profile:
        raise forbidden(E_NOT_DRIVER_PROFILE)
    return state


def _profile_out(db: Session, state: DriverState) -> DriverProfileOut:
    location = None
    if state.last_lat is not None and state.last_lng is not None and state.last_located_at is not None:
        location = DriverLocationOut(lat=float(state.last_lat), lng=float(state.last_lng),
                                     reported_at=state.last_located_at)
    return DriverProfileOut(
        full_name=state.full_name,
        license_no=state.license_no,
        vehicle_type=state.vehicle_type,
        vehicle_reg_no=state.vehicle_reg_no,
        capacity_kg=state.capacity_kg,
        is_available=state.is_available,
        verification_status=state.verification_status,
        is_verified=state.is_verified,
        avg_rating=state.avg_rating,
        home_area=union_locations(db, [state.union_id]).get(state.union_id) if state.union_id else None,
        last_location=location,
        blockers=state.blockers,
    )


def get_profile(db: Session, me: UserModel) -> DriverProfileOut:
    return _profile_out(db, _state(db, me))


def update_location(db: Session, me: UserModel, body: DriverLocationIn) -> DriverProfileOut:
    """The driver's current position (overwritten each time; milestones keep the history)."""
    _state(db, me)
    db.execute(
        update(DriverProfile).where(DriverProfile.user_id == me.user_id)
        .values(last_lat=round(body.lat, 6), last_lng=round(body.lng, 6),
                last_located_at=func.clock_timestamp(), updated_at=func.clock_timestamp())
        .execution_options(synchronize_session=False)
    )
    db.commit()
    return get_profile(db, me)


# ---------------------------------------------------------------------------
# open requests a driver can take
# ---------------------------------------------------------------------------
def _relevant(state: DriverState, district_id: int | None = None):
    """Open requests whose load and vehicle requirement fit this driver's vehicle."""
    stmt = (
        select(TransportJob.job_id)
        .join(TransportJobOrder, TransportJobOrder.job_id == TransportJob.job_id)
        .join(Order, Order.order_id == TransportJobOrder.order_id)
        .where(TransportJob.status == TransportJobStatus.OPEN, Order.status == OrderStatus.CONFIRMED)
        .where((TransportJob.total_load_kg.is_(None)) | (TransportJob.total_load_kg <= (state.capacity_kg or 0)))
        .where((TransportJob.required_vehicle_type.is_(None))
               | (TransportJob.required_vehicle_type == state.vehicle_type))
    )
    if district_id is not None:
        stmt = (
            stmt.join(Listing, Listing.listing_id == Order.listing_id)
            .join(UnionModel, UnionModel.union_id == Listing.union_id)
            .join(Upazila, Upazila.upazila_id == UnionModel.upazila_id)
            .where(Upazila.district_id == district_id)
        )
    return stmt.distinct()


def available_requests(db: Session, me: UserModel, *, district_id: int | None, page: int,
                       page_size: int) -> Page[TransportJobOut]:
    state = _state(db, me)
    if state.blockers:  # cannot take work: nothing is offered (the profile says why)
        return Page[TransportJobOut](items=[], total=0, page=page, page_size=page_size, pages=0)
    base = _relevant(state, district_id).subquery()
    total = db.execute(select(func.count()).select_from(base)).scalar_one()
    ids = list(db.execute(
        select(TransportJob.job_id).where(TransportJob.job_id.in_(select(base.c.job_id)))
        .order_by(TransportJob.created_at.desc(), TransportJob.job_id)
        .limit(page_size).offset((page - 1) * page_size)
    ).scalars())
    return Page[TransportJobOut](items=job_summaries(db, me.user_id, value(me.role), ids), total=total,
                                 page=page, page_size=page_size, pages=page_count(total, page_size))


# ---------------------------------------------------------------------------
# the driver's own work
# ---------------------------------------------------------------------------
def my_jobs(db: Session, me: UserModel, *, status: DriverJobFilter | None, page: int,
            page_size: int) -> Page[TransportJobOut]:
    """Jobs this driver was assigned to (history included), newest activity first."""
    _state(db, me)
    base = select(TransportJob.job_id).where(TransportJob.driver_id == me.user_id,
                                             TransportJob.status != TransportJobStatus.OPEN)
    if status is not None:
        base = base.where(TransportJob.status == TransportJobStatus(status))
    total = db.execute(select(func.count()).select_from(base.subquery())).scalar_one()
    recent = func.coalesce(TransportJob.completed_at, TransportJob.cancelled_at, TransportJob.started_at,
                           TransportJob.assigned_at, TransportJob.created_at)
    ids = list(db.execute(base.order_by(recent.desc(), TransportJob.job_id)
                          .limit(page_size).offset((page - 1) * page_size)).scalars())
    return Page[TransportJobOut](items=job_summaries(db, me.user_id, value(me.role), ids), total=total,
                                 page=page, page_size=page_size, pages=page_count(total, page_size))


def my_offers(db: Session, me: UserModel, *, pending_only: bool, page: int, page_size: int) -> Page[TransportJobOut]:
    """Requests this driver has negotiated on, most recent offer first."""
    _state(db, me)
    latest = (
        select(TransportOffer.job_id, func.max(TransportOffer.created_at).label("last_at"))
        .where(TransportOffer.driver_id == me.user_id)
        .group_by(TransportOffer.job_id)
    )
    if pending_only:
        latest = latest.where(TransportOffer.job_id.in_(
            select(TransportOffer.job_id).where(TransportOffer.driver_id == me.user_id,
                                                TransportOffer.status == TransportOfferStatus.PENDING)))
    latest = latest.subquery()
    total = db.execute(select(func.count()).select_from(latest)).scalar_one()
    ids = list(db.execute(
        select(latest.c.job_id).order_by(latest.c.last_at.desc(), latest.c.job_id)
        .limit(page_size).offset((page - 1) * page_size)
    ).scalars())
    return Page[TransportJobOut](items=job_summaries(db, me.user_id, value(me.role), ids), total=total,
                                 page=page, page_size=page_size, pages=page_count(total, page_size))


def dashboard(db: Session, me: UserModel) -> DriverDashboardOut:
    state = _state(db, me)

    def jobs(status: TransportJobStatus) -> int:
        return db.execute(select(func.count()).select_from(TransportJob).where(
            TransportJob.driver_id == me.user_id, TransportJob.status == status)).scalar_one()

    available = 0
    if not state.blockers:
        available = db.execute(select(func.count()).select_from(_relevant(state).subquery())).scalar_one()
    pending = db.execute(select(func.count()).select_from(TransportOffer).where(
        TransportOffer.driver_id == me.user_id, TransportOffer.status == TransportOfferStatus.PENDING)).scalar_one()

    dhaka_now = func.timezone("Asia/Dhaka", func.clock_timestamp())
    completed = (TransportJob.driver_id == me.user_id) & (TransportJob.status == TransportJobStatus.COMPLETED)
    totals = db.execute(
        select(
            func.count(),
            func.coalesce(func.sum(TransportJob.agreed_fare), 0),
            func.coalesce(func.sum(TransportJob.agreed_fare).filter(
                cast(func.date_trunc("month", func.timezone("Asia/Dhaka", TransportJob.completed_at)), Date)
                == cast(func.date_trunc("month", dhaka_now), Date)), 0),
        ).select_from(TransportJob).where(completed)
    ).one()
    count, total_bdt, month_bdt = totals
    average = (Decimal(total_bdt) / count).quantize(Decimal("0.01")) if count else None
    return DriverDashboardOut(
        profile=_profile_out(db, state),
        counts=DriverCounts(
            available_requests=available,
            pending_offers=pending,
            assigned=jobs(TransportJobStatus.ASSIGNED),
            active=jobs(TransportJobStatus.IN_PROGRESS),
            completed=jobs(TransportJobStatus.COMPLETED),
            cancelled=jobs(TransportJobStatus.CANCELLED),
        ),
        earnings=DriverEarnings(completed_jobs=count, total_bdt=total_bdt, this_month_bdt=month_bdt,
                                average_fare_bdt=average),
    )

