from pydantic import BaseModel, Field
from uuid import UUID
from decimal import Decimal
from datetime import datetime, date
from src.schemas.enums import(
    TransportJobStatus,
)
from typing import Any, Literal
from src.schemas.grography import GeoPoint

class TransportJobCreate(BaseModel):
    """Payload to insert into `transport_jobs`."""
    driver_id: UUID | None = None
    agreed_fare: Decimal | None = Field(None, max_digits=10, decimal_places=2)
    total_load_kg: Decimal | None = Field(None, max_digits=10, decimal_places=2)
    load_fill_pct: Decimal | None = Field(None, max_digits=5, decimal_places=2, ge=0, le=100)
    route_geom: list[GeoPoint] | None = None
    scheduled_at: datetime | None = None
    status: TransportJobStatus | None = TransportJobStatus.OPEN

class TransportJob(BaseModel):
    """Row of `transport_jobs` (PK: job_id)."""
    job_id: UUID
    driver_id: UUID | None = None
    agreed_fare: Decimal | None = None
    total_load_kg: Decimal | None = None
    load_fill_pct: Decimal | None = None
    route_geom: Any | None = None
    scheduled_at: datetime | None = None
    status: TransportJobStatus | None = None

class TransportJobOrderCreate(BaseModel):
    """Payload to insert into `transport_job_orders`."""
    job_id: UUID
    order_id: UUID
    pickup_sequence: int | None = None
    pickup_location: GeoPoint | None = None
    fare_share: Decimal | None = Field(None, max_digits=10, decimal_places=2)

class TransportJobOrder(BaseModel):
    """Row of `transport_job_orders` (PK: job_id, order_id)."""
    job_id: UUID
    order_id: UUID
    pickup_sequence: int | None = None
    pickup_location: Any | None = None
    fare_share: Decimal | None = None

class DeliveryProgressCreate(BaseModel):
    """Payload to insert into `delivery_progress`."""
    job_id: UUID
    progress_pct: Literal[0, 10, 25, 50, 75, 100] | None = None
    current_location: GeoPoint | None = None
    note: str | None = None

class DeliveryProgress(BaseModel):
    """Row of `delivery_progress` (PK: progress_id)."""
    progress_id: UUID
    job_id: UUID
    progress_pct: Literal[0, 10, 25, 50, 75, 100] | None = None
    current_location: Any | None = None
    note: str | None = None
    reported_at: datetime | None = None


# ===========================================================================
# Milestone 5 API: driver management, transport negotiation, delivery tracking
# ===========================================================================
# Same conventions as src/schemas/trade.py: request bodies forbid unknown fields (a client
# can never send driver_id, requested_by, status, agreed_fare ...), decimals go out as
# two-place strings, and people appear only as public profiles (no phone, UID or user_id).
from pydantic import ConfigDict, field_validator, model_validator  # noqa: E402

from src.schemas.marketplace import CropSummary, ListingLocation  # noqa: E402
from src.schemas.trade import (  # noqa: E402
    MAX_QTY,
    Dec,
    DecIn,
    OrderStatusName,
    Party,
    SellingUnitName,
    _clean_text,
)

MIN_FARE = Decimal("1.00")
MAX_FARE = Decimal("1000000.00")
MAX_CONDITIONS = 500
MAX_PROGRESS_NOTE = 500
MIN_CANCEL_REASON = 3
MAX_CANCEL_REASON = 500
MAX_SCHEDULE_DAYS = 90
# A generous box around Bangladesh: positions outside it are typing or GPS errors.
BD_LAT = (20.3, 26.8)
BD_LNG = (87.9, 92.8)

VehicleTypeName = Literal["pickup", "mini_truck", "truck", "van"]
JobStatusName = Literal["open", "assigned", "in_progress", "completed", "cancelled"]
TransportOfferStatusName = Literal["pending", "countered", "accepted", "rejected", "withdrawn", "cancelled"]
VerificationName = Literal["pending", "verified", "rejected", "suspended"]
ProgressPct = Literal[0, 10, 25, 50, 75, 100]
NextProgressPct = Literal[10, 25, 50, 75, 100]
TradeSide = Literal["buyer", "farmer"]
Relation = Literal["buyer", "farmer", "driver", "prospective_driver"]

# Milestones, in the driver's real order. 0 is recorded when a driver is assigned; "Start
# delivery" (job in_progress, still 0) means heading to the pickup. 10 needs migration 008:
# on a database without it the step is skipped (see delivery_milestones.pickup_arrival_allowed).
PICKUP_ARRIVAL = 10
PROGRESS_STEPS: tuple[int, ...] = (0, PICKUP_ARRIVAL, 25, 50, 75, 100)
PROGRESS_LABELS = {
    0: "Assigned",
    PICKUP_ARRIVAL: "Arrived at pickup",
    25: "Harvest picked up",
    50: "Heading to buyer",
    75: "Arrived at destination",
    100: "Delivered",
}

DriverPaymentMode = Literal["on_driver_confirm", "cash_to_driver"]

def next_progress(current: int | None, *, pickup_arrival: bool = True) -> int | None:
    """The only milestone that may follow `current` (None: nothing recorded, or finished).
    Without `pickup_arrival` (database before migration 008) milestone 10 is skipped."""
    steps = PROGRESS_STEPS if pickup_arrival else tuple(s for s in PROGRESS_STEPS if s != PICKUP_ARRIVAL)
    if current is None or current not in steps:
        return None
    index = steps.index(current)
    return steps[index + 1] if index + 1 < len(steps) else None


def _limited(value: str | None, limit: int, what: str) -> str | None:
    cleaned = _clean_text(value, required=False)
    if cleaned is not None and len(cleaned) > limit:
        raise ValueError(f"The {what} can be at most {limit} characters.")
    return cleaned


def _check_position(lat: float | None, lng: float | None) -> None:
    if (lat is None) != (lng is None):
        raise ValueError("Send both latitude and longitude, or neither.")
    if lat is not None and lng is not None:
        if not (BD_LAT[0] <= lat <= BD_LAT[1] and BD_LNG[0] <= lng <= BD_LNG[1]):
            raise ValueError("This location is outside Bangladesh.")


class _TIn(BaseModel):
    model_config = ConfigDict(extra="forbid", str_max_length=5000)


# --- requests ----------------------------------------------------------------
class TransportRequestIn(_TIn):
    """A buyer or farmer asks for transport for one of their orders."""

    pickup_date: date
    expected_delivery_date: date
    required_vehicle_type: VehicleTypeName | None = None
    # Weight to carry. Required for crops sold by the piece (pieces are not kilograms);
    # for kg orders it defaults to the order quantity.
    estimated_load_kg: DecIn | None = Field(default=None, gt=0, le=MAX_QTY)
    conditions: str | None = Field(default=None, max_length=MAX_CONDITIONS * 2)
    driver_payment_mode : DriverPaymentMode

    @field_validator("conditions")
    @classmethod
    def _conditions(cls, value: str | None) -> str | None:
        return _limited(value, MAX_CONDITIONS, "conditions")

    @model_validator(mode="after")
    def _dates(self):
        if self.expected_delivery_date < self.pickup_date:
            raise ValueError("The delivery date cannot be before the pickup date.")
        return self


class TransportOfferIn(_TIn):
    """A driver's offer, or either side's counteroffer. Dates and conditions left out are
    taken from the request (new offer) or from the offer being answered (counteroffer).
    Vehicle and capacity always come from the driver's own profile."""

    fare: DecIn = Field(ge=MIN_FARE, le=MAX_FARE)
    pickup_date: date | None = None
    expected_delivery_date: date | None = None
    conditions: str | None = Field(default=None, max_length=MAX_CONDITIONS * 2)

    @field_validator("conditions")
    @classmethod
    def _conditions(cls, value: str | None) -> str | None:
        return _limited(value, MAX_CONDITIONS, "conditions")

    @model_validator(mode="after")
    def _dates(self):
        if self.pickup_date and self.expected_delivery_date and self.expected_delivery_date < self.pickup_date:
            raise ValueError("The delivery date cannot be before the pickup date.")
        return self


class CancelTransportIn(_TIn):
    reason: str | None = Field(default=None, max_length=MAX_CANCEL_REASON * 2)

    @field_validator("reason")
    @classmethod
    def _reason(cls, value: str | None) -> str | None:
        cleaned = _clean_text(value, required=False)
        if cleaned is not None and not MIN_CANCEL_REASON <= len(cleaned) <= MAX_CANCEL_REASON:
            raise ValueError(f"The reason must be {MIN_CANCEL_REASON} to {MAX_CANCEL_REASON} characters.")
        return cleaned


class ProgressIn(_TIn):
    """The assigned driver reports the next milestone, optionally with their position."""

    progress_pct: NextProgressPct
    lat: float | None = Field(default=None, allow_inf_nan=False)
    lng: float | None = Field(default=None, allow_inf_nan=False)
    note: str | None = Field(default=None, max_length=MAX_PROGRESS_NOTE * 2)
    # Migration 014: "Delivered" (100) needs the buyer's 6-digit handover code, unless the buyer
    # already confirmed receipt in the app or cash on delivery was collected with their COD code.
    handover_code: str | None = Field(default=None, pattern=r"^[0-9]{6}$")

    @field_validator("note")
    @classmethod
    def _note(cls, value: str | None) -> str | None:
        return _limited(value, MAX_PROGRESS_NOTE, "note")

    @model_validator(mode="after")
    def _position(self):
        _check_position(self.lat, self.lng)
        return self


class DriverLocationIn(_TIn):
    lat: float = Field(allow_inf_nan=False)
    lng: float = Field(allow_inf_nan=False)

    @model_validator(mode="after")
    def _position(self):
        _check_position(self.lat, self.lng)
        return self


# --- responses ---------------------------------------------------------------
class _TOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class LatLng(_TOut):
    lat: float
    lng: float


class MapPoint(LatLng):
    # exact: a stored point (farm pickup point, delivery point, driver report);
    # area: a point inside the union's stored boundary, shown when no exact point is
    # stored or the viewer may not see it. Never a made-up position.
    precision: Literal["exact", "area"]


class DriverPosition(LatLng):
    reported_at: datetime


class DeliveryMapOut(_TOut):
    pickup: MapPoint | None = None
    destination: MapPoint | None = None
    driver: DriverPosition | None = None
    trail: list[LatLng] = Field(default_factory=list)  # positions sent with milestones, in order
    # Great-circle distance between the two points shown. NOT a road distance: no routing
    # provider is configured, so the screens label it as a straight line.
    straight_line_km: float | None = None


class DriverPublic(_TOut):
    """What buyers and farmers see of a driver (no phone, licence number or user_id)."""

    full_name: str
    is_verified: bool
    avg_rating: Dec | None = None
    verification_status: VerificationName
    vehicle_type: VehicleTypeName | None = None
    vehicle_reg_no: str | None = None
    capacity_kg: Dec | None = None


class TransportOfferOut(_TOut):
    offer_id: UUID
    parent_offer_id: UUID | None = None
    proposed_by: Literal["driver", "requester"]
    fare: Dec
    vehicle_type: VehicleTypeName | None = None
    capacity_kg: Dec | None = None
    pickup_date: date | None = None
    expected_delivery_date: date | None = None
    conditions: str | None = None
    status: TransportOfferStatusName
    created_at: datetime
    responded_at: datetime | None = None


class NegotiationPermissions(_TOut):
    can_accept: bool = False
    can_reject: bool = False
    can_counter: bool = False
    can_withdraw: bool = False


class TransportNegotiation(_TOut):
    """Every offer between the requester and one driver, oldest first."""

    driver: DriverPublic
    is_me: bool  # the caller is this driver
    offers: list[TransportOfferOut]
    latest: TransportOfferOut
    permissions: NegotiationPermissions


class ProgressOut(_TOut):
    progress_pct: ProgressPct
    previous_pct: ProgressPct | None = None
    label: str
    note: str | None = None
    location: LatLng | None = None
    reported_at: datetime


class OrderBrief(_TOut):
    order_id: UUID
    status: OrderStatusName
    crop: CropSummary
    quantity_kg: Dec
    selling_unit: SellingUnitName = "kg"
    buyer: Party
    farmer: Party


class TransportCancellation(_TOut):
    cancelled_at: datetime | None = None
    cancelled_by: Literal["buyer", "farmer", "driver", "support"] | None = None  # support: a Biponi admin
    reason: str | None = None


class JobPermissions(_TOut):
    can_offer: bool = False       # driver: send a first offer (no open offer of theirs)
    can_cancel: bool = False      # requester (open/assigned) or assigned driver (until pickup)
    can_start: bool = False       # assigned driver
    can_update_progress: bool = False
    next_progress_pct: NextProgressPct | None = None
    can_confirm_receipt: bool = False  # buyer, once the harvest is picked up (migration 014)
    cancel_needs_reason: bool = False  # the driver releases a delivery they already started


class HandoverOut(_TOut):
    """Proof of handover (migration 014). `code` is shown to the buyer only."""
    required: bool = True
    confirmed_at: datetime | None = None
    method: Literal["code", "buyer", "cash"] | None = None
    code: str | None = None
    attempts_left: int = 0
    can_buyer_confirm: bool = False


class TransportJobOut(_TOut):
    job_id: UUID
    status: JobStatusName
    my_relation: Relation
    requested_by: TradeSide | None = None
    order: OrderBrief
    pickup_area: ListingLocation | None = None
    destination_area: ListingLocation | None = None
    pickup_date: date | None = None
    expected_delivery_date: date | None = None
    driver_payment_mode : DriverPaymentMode
    required_vehicle_type: VehicleTypeName | None = None
    total_load_kg: Dec | None = None
    conditions: str | None = None
    agreed_fare: Dec | None = None
    driver: DriverPublic | None = None  # the assigned driver
    assigned_to_me: bool = False
    progress_pct: ProgressPct | None = None
    offer_count: int = 0
    my_latest_offer: TransportOfferOut | None = None  # drivers: their own latest offer
    created_at: datetime
    assigned_at: datetime | None = None
    started_at: datetime | None = None
    completed_at: datetime | None = None
    cancellation: TransportCancellation | None = None


class TransportJobDetail(TransportJobOut):
    delivery_address: str | None = None  # order parties and the assigned driver only
    negotiations: list[TransportNegotiation] = Field(default_factory=list)
    progress: list[ProgressOut] = Field(default_factory=list)
    map: DeliveryMapOut
    permissions: JobPermissions
    handover: HandoverOut | None = None


class DriverLocationOut(LatLng):
    reported_at: datetime


class DriverProfileOut(_TOut):
    full_name: str
    license_no: str | None = None
    vehicle_type: VehicleTypeName | None = None
    vehicle_reg_no: str | None = None
    capacity_kg: Dec | None = None
    is_available: bool
    verification_status: VerificationName
    is_verified: bool
    avg_rating: Dec | None = None
    home_area: ListingLocation | None = None
    last_location: DriverLocationOut | None = None
    # Why the driver cannot take work right now (empty: ready). Values:
    # "profile", "verification", "availability", "vehicle_type", "vehicle_reg_no", "capacity_kg".
    blockers: list[str] = Field(default_factory=list)


class DriverCounts(_TOut):
    available_requests: int
    pending_offers: int
    assigned: int
    active: int
    completed: int
    cancelled: int


class DriverEarnings(_TOut):
    completed_jobs: int
    total_bdt: Dec
    this_month_bdt: Dec
    average_fare_bdt: Dec | None = None


class DriverDashboardOut(_TOut):
    profile: DriverProfileOut
    counts: DriverCounts
    earnings: DriverEarnings


class TransportSummaryOut(_TOut):
    """Buyer/farmer: transport on their orders."""

    open_requests: int
    offers_waiting: int  # driver offers waiting for the caller's answer
    active_deliveries: int
    delivered: int


# --- notifications -----------------------------------------------------------
class NotificationOut(_TOut):
    notification_id: UUID
    type: str | None = None
    title: str | None = None
    body: str | None = None
    ref_type: str | None = None
    ref_id: UUID | None = None
    sent_at: datetime | None = None
    read_at: datetime | None = None


class NotificationPage(_TOut):
    items: list[NotificationOut]
    total: int
    unread: int
    page: int
    page_size: int
    pages: int
