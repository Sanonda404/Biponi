"""Shared building blocks for the Milestone 5 transport services.

Who sees what (decided here, from the verified user and the database, never the browser):
  * the order's buyer and farmer, and the ASSIGNED driver, see the whole job: every
    negotiation (a driver only their own), the delivery address, exact stored points,
    the driver's last reported position and the progress trail;
  * any driver may see an OPEN request, and a driver who made an offer keeps seeing the
    request afterwards, but only at union level (no delivery address, no exact points,
    no other driver's offers, not who was assigned);
  * everyone else gets 404, exactly like a missing record.

Locks are always taken in this order: orders -> transport_jobs -> transport_offers ->
driver_profiles (order_services.cancel_order takes listing -> order -> job, consistent).
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from datetime import date, timedelta
from decimal import Decimal
from typing import Any, Iterable
from uuid import UUID

from sqlalchemy.orm import Session, aliased
from geoalchemy2 import Geometry
from sqlalchemy import cast, func, select, or_

from src.models.models import (
    Crop,
    DeliveryProgress,
    District,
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
    DriverVerificationStatus,
    OrderStatus,
    TransportJobStatus,
    TransportOfferStatus,
    UserRole,
)
from src.schemas.marketplace import ListingLocation
from src.schemas.transport import (
    PROGRESS_LABELS,
    DeliveryMapOut,
    DriverPosition,
    DriverPublic,
    JobPermissions,
    LatLng,
    MapPoint,
    NegotiationPermissions,
    OrderBrief,
    ProgressOut,
    TransportCancellation,
    TransportJobDetail,
    TransportJobOut,
    TransportNegotiation,
    TransportOfferOut,
    next_progress,
)
from src.services.delivery_milestones import pickup_arrival_allowed
from src.services.listing_services import _location, area_coordinates, point_coordinates
from src.services.trade_common import (
    UNIQUE_GUARDS,
    conflict,
    crop_summary,
    dhaka_today,
    invalid,
    not_found,
    parties,
)

# ---------------------------------------------------------------------------
# error catalogue (exact strings; the UI may match them)
# ---------------------------------------------------------------------------
E_JOB = "This transport request was not found."
E_TRANSPORT_OFFER = "This transport offer was not found."
E_ORDER_NOT_ELIGIBLE = "Transport can only be requested for a confirmed order."
E_JOB_EXISTS = "This order already has an open transport request or an assigned driver."
E_PIECE_LOAD = "Enter the estimated load weight in kg for crops sold by the piece."
E_JOB_NOT_OPEN = "This transport request is no longer open."
E_DRIVER_NOT_READY = "Complete your vehicle details and set yourself available before taking work."
E_DRIVER_BLOCKED = "Your driver account cannot take work right now."
E_DRIVER_UNAVAILABLE = "This driver is not available for work right now."
E_VEHICLE = "This request needs a different vehicle type."
E_CAPACITY = "This load is more than the vehicle can carry."
E_CAPACITY_BUSY = "This load would go over the vehicle's capacity together with the driver's other active deliveries."
E_OFFER_EXISTS = "You already have an open offer on this request."
E_TRANSPORT_OFFER_ANSWERED = "This offer has already been answered."
E_OWN_TRANSPORT_OFFER = "You cannot answer your own offer."
E_NOT_PROPOSER = "Only the person who made this offer can withdraw it."
E_NOT_REQUESTER = "Only the buyer arranges transport for this order."
E_FARMER_READ_ONLY = "Transport is arranged and paid for by the buyer. You can follow the delivery here."
E_FEE_FIRST = "Pay the Biponi confirmation fee for this order before requesting transport."
E_NOT_ASSIGNED = "Only the assigned driver can do this."
E_NOT_STARTABLE = "This delivery cannot be started now."
E_NOT_IN_PROGRESS = "Start the delivery before reporting progress."
E_PROGRESS_STEP = "The next milestone for this delivery is {n}%."
E_DELIVERED = "This delivery is already complete."
E_JOB_NOT_CANCELLABLE = "This transport request can no longer be cancelled."
E_RELEASE_AFTER_PICKUP = ("The harvest is already on your vehicle, so this delivery cannot be released. "
                          "Contact Biponi support if you cannot complete it.")
E_RELEASE_REASON = "Tell the buyer why you are releasing a delivery you already started (3 to 500 characters)."
E_RELEASE_CASH = ("Cash on delivery was already collected for this order, so it cannot be released. "
                  "Contact Biponi support.")
PICKED_UP_PCT = 25  # "Harvest picked up": from here only Biponi support can stop a delivery
E_SCHEDULE = "Choose dates between today and 90 days from now."
E_MILESTONE_RECORDED = "This milestone was already recorded."
E_ORDER_IN_DELIVERY = "This order is being delivered and can no longer be cancelled."

# Partial unique indexes from migration 004 back up the service checks (same 409).
UNIQUE_GUARDS.update({
    "ux_transport_offers_one_pending": E_OFFER_EXISTS,
    "ux_transport_offers_one_accepted": E_JOB_NOT_OPEN,
    "ux_delivery_progress_job_pct": E_MILESTONE_RECORDED,
})

ACTIVE_JOB = (TransportJobStatus.OPEN, TransportJobStatus.ASSIGNED, TransportJobStatus.IN_PROGRESS)
ASSIGNED_JOB = (TransportJobStatus.ASSIGNED, TransportJobStatus.IN_PROGRESS)
# Orders still being fulfilled (counted as "active" by the trade screens).
OPEN_ORDER = (OrderStatus.CONFIRMED, OrderStatus.AWAITING_DRIVER, OrderStatus.IN_TRANSIT)
WORKING_VERIFICATION = (DriverVerificationStatus.PENDING.value, DriverVerificationStatus.VERIFIED.value)
MAX_SCHEDULE_DAYS = 90
NOTIFY_DRIVERS_LIMIT = 50


def value(enum_or_str: Any) -> Any:
    return getattr(enum_or_str, "value", enum_or_str)


def check_schedule(db: Session, *days: date | None) -> None:
    today = dhaka_today(db)
    for day in days:
        if day is not None and not today <= day <= today + timedelta(days=MAX_SCHEDULE_DAYS):
            raise invalid(E_SCHEDULE)

def _delivery_union_ids(db: Session, order_ids: list[UUID]) -> dict[UUID, int]:
    """Find the union containing each order's delivery_location, or the nearest union."""
    if not order_ids:
        return {}
    found: dict[UUID, int] = {}
    for order_id, loc in db.execute(
        select(Order.order_id, Order.delivery_location)
        .where(Order.order_id.in_(order_ids), Order.delivery_location.is_not(None))
    ).all():
        pt = cast(loc, Geometry("POINT", 4326))
        union_id = db.scalar(
            select(UnionModel.union_id)
            .where(UnionModel.geom.is_not(None), func.ST_Covers(UnionModel.geom, pt))
            .limit(1)
        )
        if union_id is None:
            union_id = db.scalar(
                select(UnionModel.union_id)
                .where(UnionModel.geom.is_not(None))
                .order_by(UnionModel.geom.op("<->")(pt))
                .limit(1)
            )
        if union_id is not None:
            found[order_id] = union_id
    return found

def haversine_km(a: LatLng, b: LatLng) -> float:
    """Great-circle distance in km (a straight line, not a road distance)."""
    lat1, lng1, lat2, lng2 = map(math.radians, (a.lat, a.lng, b.lat, b.lng))
    h = math.sin((lat2 - lat1) / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin((lng2 - lng1) / 2) ** 2
    return round(2 * 6371.0088 * math.asin(math.sqrt(h)), 1)


# ---------------------------------------------------------------------------
# drivers
# ---------------------------------------------------------------------------
@dataclass
class DriverState:
    user_id: UUID
    full_name: str
    is_verified: bool
    avg_rating: Decimal | None
    union_id: int | None
    has_profile: bool
    license_no: str | None = None
    vehicle_type: str | None = None
    vehicle_reg_no: str | None = None
    capacity_kg: Decimal | None = None
    is_available: bool = False
    verification_status: str = DriverVerificationStatus.PENDING.value
    last_lat: Decimal | None = None
    last_lng: Decimal | None = None
    last_located_at: Any = None
    blockers: list[str] = field(default_factory=list)


def _blockers(state: DriverState) -> list[str]:
    if not state.has_profile:
        return ["profile"]
    found = []
    if state.verification_status not in WORKING_VERIFICATION:
        found.append("verification")
    if not state.is_available:
        found.append("availability")
    if not state.vehicle_type:
        found.append("vehicle_type")
    if not state.vehicle_reg_no:
        found.append("vehicle_reg_no")
    if state.capacity_kg is None or state.capacity_kg <= 0:
        found.append("capacity_kg")
    return found


def driver_states(db: Session, user_ids: Iterable[UUID], *, lock: bool = False) -> dict[UUID, DriverState]:
    ids = list(dict.fromkeys(i for i in user_ids if i is not None))
    if not ids:
        return {}
    if lock:  # serialises capacity checks for the same driver (lock order: ... -> driver_profiles)
        db.execute(select(DriverProfile.user_id).where(DriverProfile.user_id.in_(ids))
                   .order_by(DriverProfile.user_id).with_for_update()).all()
    rows = db.execute(
        select(
            UserModel.user_id, UserModel.full_name, UserModel.is_verified, UserModel.avg_rating,
            UserModel.union_id, UserModel.role, DriverProfile.user_id.label("profile_id"),
            DriverProfile.license_no, DriverProfile.vehicle_type, DriverProfile.vehicle_reg_no,
            DriverProfile.capacity_kg, DriverProfile.is_available, DriverProfile.verification_status,
            DriverProfile.last_lat, DriverProfile.last_lng, DriverProfile.last_located_at,
        )
        .select_from(UserModel)
        .outerjoin(DriverProfile, DriverProfile.user_id == UserModel.user_id)
        .where(UserModel.user_id.in_(ids))
    ).all()
    states = {}
    for row in rows:
        is_driver = value(row.role) == UserRole.DRIVER.value
        state = DriverState(
            user_id=row.user_id, full_name=row.full_name, is_verified=bool(row.is_verified),
            avg_rating=row.avg_rating, union_id=row.union_id,
            has_profile=is_driver and row.profile_id is not None,
            license_no=row.license_no, vehicle_type=value(row.vehicle_type), vehicle_reg_no=row.vehicle_reg_no,
            capacity_kg=row.capacity_kg, is_available=bool(row.is_available),
            verification_status=value(row.verification_status) or DriverVerificationStatus.PENDING.value,
            last_lat=row.last_lat, last_lng=row.last_lng, last_located_at=row.last_located_at,
        )
        state.blockers = _blockers(state)
        states[row.user_id] = state
    return states


def driver_state(db: Session, user_id: UUID, *, lock: bool = False) -> DriverState | None:
    return driver_states(db, [user_id], lock=lock).get(user_id)


def driver_public(state: DriverState) -> DriverPublic:
    return DriverPublic(
        full_name=state.full_name,
        is_verified=state.is_verified,
        avg_rating=state.avg_rating,
        verification_status=state.verification_status,
        vehicle_type=state.vehicle_type,
        vehicle_reg_no=state.vehicle_reg_no,
        capacity_kg=state.capacity_kg,
    )


def active_load_kg(db: Session, driver_id: UUID, *, excluding: UUID | None = None) -> Decimal:
    stmt = select(func.coalesce(func.sum(TransportJob.total_load_kg), 0)).where(
        TransportJob.driver_id == driver_id, TransportJob.status.in_(ASSIGNED_JOB))
    if excluding is not None:
        stmt = stmt.where(TransportJob.job_id != excluding)
    return db.execute(stmt).scalar_one()


def check_fits(state: DriverState, job: Any) -> None:
    """The job's load and vehicle requirement fit this driver's vehicle on its own."""
    required = value(job.required_vehicle_type)
    if required and state.vehicle_type != required:
        raise conflict(E_VEHICLE)
    if job.total_load_kg is not None and (state.capacity_kg is None or job.total_load_kg > state.capacity_kg):
        raise conflict(E_CAPACITY)


def fits(state: DriverState | None, job: Any) -> bool:
    if state is None or state.blockers:
        return False
    try:
        check_fits(state, job)
    except Exception:  # noqa: BLE001 - HTTPException from check_fits
        return False
    return True


# ---------------------------------------------------------------------------
# places
# ---------------------------------------------------------------------------
def union_locations(db: Session, union_ids: Iterable[int | None]) -> dict[int, ListingLocation]:
    ids = list(dict.fromkeys(i for i in union_ids if i is not None))
    if not ids:
        return {}
    rows = db.execute(
        select(
            UnionModel.union_id,
            UnionModel.name_en.label("union_name_en"),
            UnionModel.name_bn.label("union_name_bn"),
            Upazila.upazila_id,
            Upazila.name_en.label("upazila_name_en"),
            Upazila.name_bn.label("upazila_name_bn"),
            District.district_id,
            District.name_en.label("district_name_en"),
            District.name_bn.label("district_name_bn"),
        )
        .select_from(UnionModel)
        .outerjoin(Upazila, Upazila.upazila_id == UnionModel.upazila_id)
        .outerjoin(District, District.district_id == Upazila.district_id)
        .where(UnionModel.union_id.in_(ids))
    ).all()
    found = {}
    for row in rows:
        location = _location(row)
        if location is not None:
            found[row.union_id] = location
    return found


def union_points(db: Session, union_ids: Iterable[int | None]) -> dict[int, LatLng]:
    """A point inside each union's stored boundary (unions without a boundary are left out)."""
    ids = list(dict.fromkeys(i for i in union_ids if i is not None))
    if not ids:
        return {}
    points = {}
    for union_id, geom in db.execute(select(UnionModel.union_id, UnionModel.geom).where(UnionModel.union_id.in_(ids))):
        coordinates = area_coordinates(geom)
        if coordinates is not None:
            points[union_id] = LatLng(lat=coordinates.lat, lng=coordinates.lng)
    return points


# ---------------------------------------------------------------------------
# jobs
# ---------------------------------------------------------------------------
_Buyer = aliased(UserModel)

JOB_COLUMNS = (
    TransportJob.job_id,
    TransportJob.status,
    TransportJob.driver_id,
    TransportJob.requested_by,
    TransportJob.agreed_fare,
    TransportJob.total_load_kg,
    TransportJob.pickup_date,
    TransportJob.expected_delivery_date,
    TransportJob.required_vehicle_type,
    TransportJob.conditions,
    TransportJob.created_at,
    TransportJob.assigned_at,
    TransportJob.started_at,
    TransportJob.completed_at,
    TransportJob.cancelled_at,
    TransportJob.cancelled_by,
    TransportJob.cancellation_reason,
    TransportJobOrder.order_id,
    TransportJobOrder.pickup_sequence,
    Order.status.label("order_status"),
    Order.buyer_id,
    Order.farmer_id,
    Order.quantity_kg.label("order_qty"),
    Order.delivery_address,
    Listing.listing_id,
    Listing.union_id.label("pickup_union_id"),
    Listing.selling_unit,
    Crop.crop_id,
    Crop.name_en.label("crop_name_en"),
    Crop.name_bn.label("crop_name_bn"),
    Crop.category.label("crop_category"),
    Crop.default_unit.label("crop_unit"),
    _Buyer.union_id.label("buyer_union_id"),
)


def job_select():
    return (
        select(*JOB_COLUMNS)
        .select_from(TransportJob)
        .join(TransportJobOrder, TransportJobOrder.job_id == TransportJob.job_id)
        .join(Order, Order.order_id == TransportJobOrder.order_id)
        .join(Listing, Listing.listing_id == Order.listing_id)
        .join(Crop, Crop.crop_id == Listing.crop_id)
        .join(_Buyer, _Buyer.user_id == Order.buyer_id)
    )


def party_condition(me: UUID):
    """Jobs on one of my orders (as buyer or farmer)."""
    return TransportJob.job_id.in_(
        select(TransportJobOrder.job_id)
        .join(Order, Order.order_id == TransportJobOrder.order_id)
        .where(or_(Order.buyer_id == me, Order.farmer_id == me))
    )


def job_rows(db: Session, job_ids: list[UUID]) -> dict[UUID, Any]:
    """One row per job (its first order: jobs created by this API carry exactly one)."""
    if not job_ids:
        return {}
    rows = db.execute(
        job_select().where(TransportJob.job_id.in_(job_ids))
        .order_by(TransportJob.job_id, TransportJobOrder.pickup_sequence.nulls_last(), TransportJobOrder.order_id)
    ).all()
    found: dict[UUID, Any] = {}
    for row in rows:
        found.setdefault(row.job_id, row)
    return found


def relation_of(row: Any, me: UUID, role: str) -> str | None:
    if me == row.buyer_id:
        return "buyer"
    if me == row.farmer_id:
        return "farmer"
    if row.driver_id is not None and me == row.driver_id and value(row.status) != TransportJobStatus.OPEN.value:
        return "driver"
    if role == UserRole.DRIVER.value:
        return "prospective_driver"
    return None


def can_view(db: Session, row: Any, me: UUID, relation: str | None) -> bool:
    if relation in ("buyer", "farmer", "driver"):
        return True
    if relation != "prospective_driver":
        return False
    if value(row.status) == TransportJobStatus.OPEN.value:
        return True
    return db.execute(
        select(func.count()).select_from(TransportOffer)
        .where(TransportOffer.job_id == row.job_id, TransportOffer.driver_id == me)
    ).scalar_one() > 0


def full_view(relation: str | None) -> bool:
    return relation in ("buyer", "farmer", "driver")


def side_of(user_id: UUID | None, row: Any) -> str | None:
    if user_id is None:
        return None
    if user_id == row.buyer_id:
        return "buyer"
    if user_id == row.farmer_id:
        return "farmer"
    if user_id == row.driver_id:
        return "driver"
    return None


def offer_out(offer: Any) -> TransportOfferOut:
    return TransportOfferOut(
        offer_id=offer.offer_id,
        parent_offer_id=offer.parent_offer_id,
        proposed_by="driver" if offer.proposed_by == offer.driver_id else "requester",
        fare=offer.fare,
        vehicle_type=value(offer.vehicle_type),
        capacity_kg=offer.capacity_kg,
        pickup_date=offer.pickup_date,
        expected_delivery_date=offer.expected_delivery_date,
        conditions=offer.conditions,
        status=value(offer.status),
        created_at=offer.created_at,
        responded_at=offer.responded_at,
    )


def latest_progress(db: Session, job_ids: list[UUID]) -> dict[UUID, int]:
    if not job_ids:
        return {}
    return dict(db.execute(
        select(DeliveryProgress.job_id, func.max(DeliveryProgress.progress_pct))
        .where(DeliveryProgress.job_id.in_(job_ids)).group_by(DeliveryProgress.job_id)
    ).all())


def _row_field(row: Any, name: str, default: Any = None) -> Any:
    mapping = getattr(row, "_mapping", None)
    if mapping is not None and name in mapping:
        return mapping[name]
    return getattr(row, name, default)


def _summaries(db: Session, me: UUID, role: str, rows: list[Any]) -> list[TransportJobOut]:
    job_ids = [row.job_id for row in rows]
    progress = latest_progress(db, job_ids)
    offer_counts = dict(db.execute(
        select(TransportOffer.job_id, func.count(func.distinct(TransportOffer.driver_id)))
        .where(TransportOffer.job_id.in_(job_ids)).group_by(TransportOffer.job_id)
    ).all()) if job_ids else {}
    mine: dict[UUID, Any] = {}
    if role == UserRole.DRIVER.value and job_ids:
        for offer in db.execute(
            select(TransportOffer).where(TransportOffer.job_id.in_(job_ids), TransportOffer.driver_id == me)
            .order_by(TransportOffer.created_at.desc(), TransportOffer.offer_id)
        ).scalars():
            mine.setdefault(offer.job_id, offer)
    people = parties(db, [u for row in rows for u in (row.buyer_id, row.farmer_id)])
    dest_unions = _delivery_union_ids(db, [row.order_id for row in rows])
    dest_union_by_job = {
        row.job_id: dest_unions.get(row.order_id, row.buyer_union_id) for row in rows
    }
    places = union_locations(
        db,
        [row.pickup_union_id for row in rows] + list(dest_union_by_job.values()),
    )
    drivers = driver_states(db, [row.driver_id for row in rows])

    views = []
    for row in rows:
        relation = relation_of(row, me, role)
        full = full_view(relation)
        status = value(row.status)
        driver = drivers.get(row.driver_id) if row.driver_id is not None else None
        show_driver = driver is not None and status != TransportJobStatus.OPEN.value and full
        cancellation = None
        if status == TransportJobStatus.CANCELLED.value:
            cancellation = TransportCancellation(
                cancelled_at=row.cancelled_at,
                cancelled_by=(side_of(row.cancelled_by, row) or ("support" if row.cancelled_by else None))
                if full else None,
                reason=row.cancellation_reason if full else None,
            )
        raw_mode = value(_row_field(row, "driver_payment_mode")) if _row_field(row, "driver_payment_mode") is not None else None
        resolved_mode = raw_mode if raw_mode in {"on_driver_confirm", "cash_to_driver"} else "on_driver_confirm"
        views.append(TransportJobOut(
            job_id=row.job_id,
            status=status,
            my_relation=relation or "prospective_driver",
            requested_by=side_of(row.requested_by, row) if row.requested_by in (row.buyer_id, row.farmer_id) else None,
            order=OrderBrief(
                order_id=row.order_id,
                status=value(row.order_status),
                crop=crop_summary(row),
                quantity_kg=row.order_qty,
                selling_unit=value(row.selling_unit) or "kg",
                buyer=people[row.buyer_id],
                farmer=people[row.farmer_id],
            ),
            pickup_area=places.get(row.pickup_union_id),
            destination_area=places.get(dest_union_by_job[row.job_id]),
            pickup_date=row.pickup_date,
            expected_delivery_date=row.expected_delivery_date,
            required_vehicle_type=value(row.required_vehicle_type),
            total_load_kg=row.total_load_kg,
            conditions=row.conditions,
            agreed_fare=row.agreed_fare if (full or status == TransportJobStatus.OPEN.value) else None,
            driver=driver_public(driver) if show_driver else None,
            assigned_to_me=relation == "driver",
            progress_pct=progress.get(row.job_id),
            offer_count=offer_counts.get(row.job_id, 0),
            my_latest_offer=offer_out(mine[row.job_id]) if row.job_id in mine else None,
            created_at=row.created_at,
            assigned_at=row.assigned_at if full else None,
            started_at=row.started_at if full else None,
            completed_at=row.completed_at if full else None,
            cancellation=cancellation,
            driver_payment_mode=resolved_mode,
        ))
    return views

def job_summaries(db: Session, me: UUID, role: str, job_ids: list[UUID]) -> list[TransportJobOut]:
    """List views in the order given (records the caller may not see are left out)."""
    by_id = job_rows(db, job_ids)
    rows = []
    for job_id in job_ids:
        row = by_id.get(job_id)
        if row is not None and can_view(db, row, me, relation_of(row, me, role)):
            rows.append(row)
    return _summaries(db, me, role, rows)


def _negotiations(db: Session, row: Any, me: UUID, relation: str) -> list[TransportNegotiation]:
    stmt = select(TransportOffer).where(TransportOffer.job_id == row.job_id)
    if relation in ("prospective_driver", "driver"):
        stmt = stmt.where(TransportOffer.driver_id == me)  # a driver never sees other drivers' offers
    offers = db.execute(stmt.order_by(TransportOffer.created_at, TransportOffer.offer_id)).scalars().all()
    by_driver: dict[UUID, list[Any]] = {}
    for offer in offers:
        by_driver.setdefault(offer.driver_id, []).append(offer)
    states = driver_states(db, by_driver)
    is_open = value(row.status) == TransportJobStatus.OPEN.value
    # Only the buyer answers drivers (a farmer follows the delivery read-only), also on jobs a
    # farmer requested before transport became buyer-only.
    is_requester = relation == "buyer"

    negotiations = []
    for driver_id, chain in by_driver.items():
        latest = chain[-1]
        pending = value(latest.status) == TransportOfferStatus.PENDING.value and is_open
        mine = me == driver_id
        answerer = (is_requester and latest.proposed_by == driver_id) or (mine and latest.proposed_by != me)
        permissions = NegotiationPermissions(
            can_accept=pending and answerer,
            can_reject=pending and answerer,
            can_counter=pending and answerer,
            can_withdraw=pending and latest.proposed_by == me,
        )
        state = states.get(driver_id)
        if state is None:
            continue
        negotiations.append(TransportNegotiation(
            driver=driver_public(state),
            is_me=mine,
            offers=[offer_out(o) for o in chain],
            latest=offer_out(latest),
            permissions=permissions,
        ))
    # Waiting-for-an-answer first, then most recent activity.
    negotiations.sort(key=lambda n: (n.latest.status != "pending", -n.latest.created_at.timestamp()))
    return negotiations


def _progress(db: Session, job_id: UUID, *, with_location: bool) -> list[ProgressOut]:
    rows = db.execute(
        select(DeliveryProgress.progress_pct, DeliveryProgress.previous_pct, DeliveryProgress.note,
               DeliveryProgress.reported_at, DeliveryProgress.current_location)
        .where(DeliveryProgress.job_id == job_id)
        .order_by(DeliveryProgress.progress_pct)
    ).all()
    items = []
    for row in rows:
        location = None
        if with_location:
            point = point_coordinates(row.current_location)
            location = LatLng(lat=point.lat, lng=point.lng) if point else None
        items.append(ProgressOut(
            progress_pct=row.progress_pct,
            previous_pct=row.previous_pct,
            label=PROGRESS_LABELS.get(row.progress_pct, ""),
            note=row.note,
            location=location,
            reported_at=row.reported_at,
        ))
    return items


def _point(value_: Any) -> LatLng | None:
    found = point_coordinates(value_)
    return LatLng(lat=found.lat, lng=found.lng) if found else None


def _map(db: Session, row: Any, relation: str, progress: list[ProgressOut]) -> DeliveryMapOut:
    full = full_view(relation)
    exact = db.execute(
        select(TransportJobOrder.pickup_location, Order.delivery_location)
        .select_from(TransportJobOrder).join(Order, Order.order_id == TransportJobOrder.order_id)
        .where(TransportJobOrder.job_id == row.job_id, TransportJobOrder.order_id == row.order_id)
    ).one()
    dest_union_id = _delivery_union_ids(db, [row.order_id]).get(row.order_id, row.buyer_union_id)
    areas = union_points(db, [row.pickup_union_id, dest_union_id])

    def place(stored: Any, union_id: int | None) -> MapPoint | None:
        point = _point(stored) if full else None
        if point is not None:
            return MapPoint(lat=point.lat, lng=point.lng, precision="exact")
        area = areas.get(union_id) if union_id is not None else None
        return MapPoint(lat=area.lat, lng=area.lng, precision="area") if area else None

    pickup = place(exact.pickup_location, row.pickup_union_id)
    destination = place(exact.delivery_location, dest_union_id)
    driver = None
    if full and row.driver_id is not None and value(row.status) in (s.value for s in ASSIGNED_JOB):
        state = driver_state(db, row.driver_id)
        if state and state.last_lat is not None and state.last_lng is not None and state.last_located_at:
            driver = DriverPosition(lat=float(state.last_lat), lng=float(state.last_lng),
                                    reported_at=state.last_located_at)
    trail = [p.location for p in progress if p.location is not None] if full else []
    distance = haversine_km(pickup, destination) if pickup and destination else None
    return DeliveryMapOut(pickup=pickup, destination=destination, driver=driver, trail=trail,
                          straight_line_km=distance)


def job_detail(db: Session, me: UserModel, job_id: UUID) -> TransportJobDetail:
    role = value(me.role)
    row = job_rows(db, [job_id]).get(job_id)
    relation = relation_of(row, me.user_id, role) if row is not None else None
    if row is None or not can_view(db, row, me.user_id, relation):
        raise not_found(E_JOB)
    summary = _summaries(db, me.user_id, role, [row])[0]
    full = full_view(relation)
    status = value(row.status)
    progress = _progress(db, job_id, with_location=full) if full else []
    latest = summary.progress_pct

    can_offer = False
    if relation == "prospective_driver" and status == TransportJobStatus.OPEN.value:
        state = driver_state(db, me.user_id)
        has_pending = db.execute(
            select(func.count()).select_from(TransportOffer).where(
                TransportOffer.job_id == job_id, TransportOffer.driver_id == me.user_id,
                TransportOffer.status == TransportOfferStatus.PENDING)
        ).scalar_one() > 0
        can_offer = fits(state, row) and not has_pending
    is_driver = relation == "driver"
    from src.services import handover_services  # imports this module

    in_progress = status == "in_progress"
    before_pickup = latest is None or latest < PICKED_UP_PCT
    handover = handover_services.view(db, job_id, relation, status)
    can_confirm = bool(handover and handover.confirmed_at is None and relation == "buyer" and in_progress
                       and not before_pickup)
    if handover is not None:
        handover.can_buyer_confirm = can_confirm
    permissions = JobPermissions(
        can_offer=can_offer,
        can_cancel=(relation == "buyer" and status in ("open", "assigned"))
        or (is_driver and (status == "assigned" or (in_progress and before_pickup))),
        can_start=is_driver and status == "assigned",
        can_update_progress=is_driver and in_progress,
        next_progress_pct=(next_progress(latest, pickup_arrival=pickup_arrival_allowed(db))
                           if is_driver and in_progress else None),
        can_confirm_receipt=can_confirm,
        cancel_needs_reason=is_driver and in_progress,
    )
    return TransportJobDetail(
        **summary.model_dump(),
        delivery_address=row.delivery_address if full else None,
        negotiations=_negotiations(db, row, me.user_id, relation or "prospective_driver"),
        progress=progress,
        map=_map(db, row, relation or "prospective_driver", progress),
        permissions=permissions,
        handover=handover,
    )


def lock_job_orders(db: Session, job_id: UUID) -> list[UUID]:
    """Lock the job's orders (sorted, first in the lock order), then return their ids."""
    order_ids = list(db.execute(
        select(TransportJobOrder.order_id).where(TransportJobOrder.job_id == job_id).order_by(TransportJobOrder.order_id)
    ).scalars())
    if order_ids:
        db.execute(select(Order.order_id).where(Order.order_id.in_(order_ids))
                   .order_by(Order.order_id).with_for_update()).all()
    return order_ids


def lock_job(db: Session, job_id: UUID) -> TransportJob:
    job = db.execute(
        select(TransportJob).where(TransportJob.job_id == job_id).with_for_update()
        .execution_options(populate_existing=True)
    ).scalar_one_or_none()
    if job is None:
        raise not_found(E_JOB)
    return job


def job_parties(db: Session, job_id: UUID) -> tuple[list[UUID], list[UUID]]:
    """(buyers, farmers) of the job's orders."""
    rows = db.execute(
        select(Order.buyer_id, Order.farmer_id).join(TransportJobOrder, TransportJobOrder.order_id == Order.order_id)
        .where(TransportJobOrder.job_id == job_id)
    ).all()
    return [r.buyer_id for r in rows], [r.farmer_id for r in rows]


def crop_name(db: Session, job_id: UUID) -> str:
    name = db.execute(
        select(Crop.name_en).select_from(TransportJobOrder)
        .join(Order, Order.order_id == TransportJobOrder.order_id)
        .join(Listing, Listing.listing_id == Order.listing_id)
        .join(Crop, Crop.crop_id == Listing.crop_id)
        .where(TransportJobOrder.job_id == job_id).limit(1)
    ).scalar_one_or_none()
    return name or "Crop"
