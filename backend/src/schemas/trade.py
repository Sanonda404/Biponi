"""Milestone 3 trade API: negotiations, offers, chat, orders, sample requests, farmer listings.

Request bodies forbid unknown fields, so a client can never send buyer_id, farmer_id,
status, total_amount or similar: ownership always comes from the verified token.

Responses expose the counterparty's PUBLIC profile only (name, verification, rating);
never a phone number, Firebase UID or user_id. Decimals are strings with two places.
"""

from __future__ import annotations

from datetime import date, datetime
from decimal import ROUND_HALF_UP, Decimal
from typing import Annotated, Generic, Literal, TypeVar
from uuid import UUID

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, PlainSerializer, field_validator, model_validator

from src.schemas.enums import ListingGrade, SellingUnit
from src.schemas.marketplace import CropSummary, ListingLocation, ListingPhoto, clean_description
from src.schemas.media import MediaOut

T = TypeVar("T")

TWO_PLACES = Decimal("0.01")

# Limits (also used by the services and mirrored in frontend/src/lib/trade-types.ts).
MIN_PRICE = Decimal("0.01")
MAX_PRICE = Decimal("1000000.00")
MIN_OFFER_QTY = Decimal("1.00")
MAX_QTY = Decimal("99999999.99")  # NUMERIC(10, 2)
MAX_TOTAL = Decimal("9999999999.99")  # NUMERIC(12, 2)
MIN_SAMPLE_QTY = Decimal("0.10")
MAX_SAMPLE_QTY = Decimal("5.00")
MAX_DESCRIPTION = 2000
MAX_DELIVERY_DAYS = 90
MAX_TERMS = 500
MAX_MESSAGE = 1000
MAX_REASON = 500
MIN_CANCEL_REASON = 3
MAX_NOTE = 500
OFFER_LIFETIME_HOURS = 48


def money(value: Decimal) -> Decimal:
    """Round to two places, half up (how totals are computed everywhere)."""
    return value.quantize(TWO_PLACES, rounding=ROUND_HALF_UP)


def _two_places(value: Decimal) -> str:
    return f"{value.quantize(TWO_PLACES, rounding=ROUND_HALF_UP):.2f}"


# Output decimal: always a string with two places ("24.00").
Dec = Annotated[Decimal, PlainSerializer(_two_places, return_type=str, when_used="json")]
# Input decimal: JSON number or string, at most two decimal places.
DecIn = Annotated[Decimal, Field(decimal_places=2, allow_inf_nan=False)]

Role = Literal["buyer", "farmer"]
EffectiveOfferStatus = Literal["pending", "countered", "accepted", "rejected", "expired", "withdrawn", "cancelled"]
ThreadStatus = Literal["open", "agreed", "closed", "expired"]
OrderStatusName = Literal["confirmed", "awaiting_driver", "in_transit", "delivered", "completed", "disputed", "cancelled"]
SampleStatusName = Literal["requested", "approved", "shipped", "delivered", "rejected", "cancelled"]
ListingStatusName = Literal["active", "reserved", "sold", "expired", "cancelled", "pending_review", "rejected"]
SellingUnitName = Literal["kg", "piece", "maund"]
EventKind = Literal[
    "offer_created", "offer_countered", "offer_withdrawn", "offer_rejected", "offer_accepted",
    "offer_expired", "thread_closed", "order_cancelled", "listing_cancelled",
]


def _clean_text(value: str | None, *, required: bool) -> str | None:
    if value is None:
        return None
    cleaned = value.strip()
    if not cleaned:
        if required:
            raise ValueError("This field cannot be empty.")
        return None
    return cleaned


# ---------------------------------------------------------------------------
# requests
# ---------------------------------------------------------------------------
class _In(BaseModel):
    model_config = ConfigDict(extra="forbid", str_max_length=5000)


PaymentTermsName = Literal["full_advance", "on_delivery", "partial_on_delivery", "partial_due_date", "deferred"]


class OfferTermsIn(_In):
    price_per_kg: DecIn = Field(ge=MIN_PRICE, le=MAX_PRICE)
    quantity_kg: DecIn = Field(ge=MIN_OFFER_QTY, le=MAX_QTY)
    delivery_date: date | None = None
    delivery_terms: str | None = Field(default=None, max_length=MAX_TERMS)
    # Migration 012: an optional payment arrangement (advance / part payment / baki). The
    # server checks it against the offer's total and today's date (payment_terms.py) and the
    # other side agrees to it by accepting the offer.
    payment_terms: PaymentTermsName | None = None
    advance_amount: DecIn | None = Field(default=None, ge=0, le=MAX_TOTAL)
    balance_due_date: date | None = None

    @field_validator("delivery_terms")
    @classmethod
    def _terms(cls, value: str | None) -> str | None:
        return _clean_text(value, required=False)

    @model_validator(mode="after")
    def _total(self):
        if money(self.price_per_kg * self.quantity_kg) > MAX_TOTAL:
            raise ValueError("The total amount is too large.")
        return self


class StartNegotiationIn(OfferTermsIn):
    """B1: the buyer's first offer, optionally with a message."""

    message: str | None = Field(default=None, max_length=MAX_MESSAGE * 2)

    @field_validator("message")
    @classmethod
    def _message(cls, value: str | None) -> str | None:
        cleaned = _clean_text(value, required=False)
        if cleaned is not None and len(cleaned) > MAX_MESSAGE:
            raise ValueError(f"Messages can be at most {MAX_MESSAGE} characters.")
        return cleaned


class MakeOfferIn(OfferTermsIn):
    """S4: a new offer or counteroffer. parent_offer_id is the latest offer the caller saw."""

    parent_offer_id: UUID | None


class ReasonIn(_In):
    """S6, S8: optional reason."""

    reason: str | None = Field(default=None, max_length=MAX_REASON * 2)

    @field_validator("reason")
    @classmethod
    def _reason(cls, value: str | None) -> str | None:
        cleaned = _clean_text(value, required=False)
        if cleaned is not None and len(cleaned) > MAX_REASON:
            raise ValueError(f"The reason can be at most {MAX_REASON} characters.")
        return cleaned


class CancelOrderIn(_In):
    """S14: reason is required, 3-500 characters after trimming."""

    reason: str = Field(max_length=MAX_REASON * 2)

    @field_validator("reason")
    @classmethod
    def _reason(cls, value: str) -> str:
        cleaned = value.strip()
        if not MIN_CANCEL_REASON <= len(cleaned) <= MAX_REASON:
            raise ValueError(f"The reason must be {MIN_CANCEL_REASON} to {MAX_REASON} characters.")
        return cleaned


class MessageIn(_In):
    body: str = Field(max_length=MAX_MESSAGE * 2)
    # Migration 013: the app's own id for this send. Sending again with the same id returns
    # the first message instead of a duplicate (a retry after a lost connection).
    client_message_id: UUID | None = None

    @field_validator("body")
    @classmethod
    def _body(cls, value: str) -> str:
        cleaned = value.strip()
        if not 1 <= len(cleaned) <= MAX_MESSAGE:
            raise ValueError(f"Messages must be 1 to {MAX_MESSAGE} characters.")
        return cleaned


class SampleRequestIn(_In):
    quantity_kg: DecIn = Field(ge=MIN_SAMPLE_QTY, le=MAX_SAMPLE_QTY)
    note: str | None = Field(default=None, max_length=MAX_NOTE * 2)

    @field_validator("note")
    @classmethod
    def _note(cls, value: str | None) -> str | None:
        cleaned = _clean_text(value, required=False)
        if cleaned is not None and len(cleaned) > MAX_NOTE:
            raise ValueError(f"The note can be at most {MAX_NOTE} characters.")
        return cleaned


class _DescriptionIn(_In):
    description: str | None = Field(default=None, max_length=MAX_DESCRIPTION * 2)

    @field_validator("description")
    @classmethod
    def _description(cls, value: str | None) -> str | None:
        cleaned = clean_description(value)
        if cleaned is not None and len(cleaned) > MAX_DESCRIPTION:
            raise ValueError(f"The description can be at most {MAX_DESCRIPTION} characters.")
        return cleaned


_DB_ID = Field(default=None, gt=0, le=2_147_483_647)
# At most a handful of short entries: the group's own keys are checked by the service.
ProductDetailsIn = Annotated[dict[Annotated[str, Field(max_length=40)], str | None] | None, Field(max_length=8)]
E_UNION_REQUIRED = "Choose a union for the selected upazila and district."


class _ListingPlaceIn(_DescriptionIn):
    """Where the crop is: a union, optionally with the upazila and district chosen in the form
    (then all must belong together), and optionally a collection point."""

    union_id: int | None = _DB_ID
    upazila_id: int | None = _DB_ID  # checked against union_id, never stored
    district_id: int | None = _DB_ID  # checked against union_id, never stored
    collection_point_id: UUID | None = None

    @model_validator(mode="after")
    def _place(self):
        if (self.upazila_id is not None or self.district_id is not None) and self.union_id is None:
            raise ValueError(E_UNION_REQUIRED)
        return self


class ListingCreateIn(_ListingPlaceIn):
    """Farmer: new listing. farmer_id comes from the token; union defaults to the farmer's own.

    selling_unit (kg or piece) is fixed for the listing's life, like crop_id. quantity_kg and
    asking_price_per_kg are in that unit (a piece listing: whole pieces, price per piece).
    available_qty_kg may be sent (the farmer dashboard does) but must equal quantity_kg:
    a new listing has sold nothing yet.
    """

    crop_id: int = Field(gt=0, le=2_147_483_647)
    selling_unit: SellingUnit = SellingUnit.KG
    quantity_kg: DecIn = Field(ge=MIN_OFFER_QTY, le=MAX_QTY)
    available_qty_kg: DecIn | None = Field(default=None, ge=Decimal("0.00"), le=MAX_QTY)
    asking_price_per_kg: DecIn = Field(ge=MIN_PRICE, le=MAX_PRICE)
    harvest_date: date | None = None
    available_from: AwareDatetime | None = None
    expires_at: AwareDatetime | None = None
    # migration 016: facts of a fish, meat or egg post; the keys allowed depend on the
    # product's group and are checked against its catalogue category (src/core/products.py).
    product_details: ProductDetailsIn = None

    @field_validator("selling_unit")
    @classmethod
    def _listable_unit(cls, unit: SellingUnit) -> SellingUnit:
        # SellingUnit also names "maund" (a crop's usual unit), but listings.selling_unit
        # only allows kg and piece (migration 003): maund crops are listed in kg.
        if unit not in (SellingUnit.KG, SellingUnit.PIECE):
            raise ValueError("A listing is sold by the kg or by the piece.")
        return unit

    @model_validator(mode="after")
    def _dates(self):
        if self.available_from and self.expires_at and self.expires_at <= self.available_from:
            raise ValueError("The end date must be after the start date.")
        if self.available_qty_kg is not None and self.available_qty_kg != self.quantity_kg:
            raise ValueError("On a new listing the available quantity must equal the quantity.")
        return self


class ListingUpdateIn(_ListingPlaceIn):
    """Farmer: edit a listing. Only the fields sent are changed.

    crop_id and selling_unit cannot be changed (sending them is a 422); description: null
    clears it. Photos are managed by their own endpoints and are never touched here.

    available_qty_kg is the quantity still for sale; the listing's total quantity is
    recalculated as (quantity already ordered) + available_qty_kg, so stock taken by
    confirmed orders can never be overwritten.
    """

    available_qty_kg: DecIn | None = Field(default=None, ge=Decimal("0.00"), le=MAX_QTY)
    asking_price_per_kg: DecIn | None = Field(default=None, ge=MIN_PRICE, le=MAX_PRICE)
    # No grade: listings.grade is no longer mapped (commit 15b348d), so an edit is refused
    # like the new-listing form instead of being accepted and silently dropped.
    harvest_date: date | None = None
    available_from: AwareDatetime | None = None
    expires_at: AwareDatetime | None = None
    product_details: ProductDetailsIn = None  # null clears them


# ---------------------------------------------------------------------------
# responses
# ---------------------------------------------------------------------------
class _Out(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class Party(_Out):
    """The other side of a trade: public profile only."""

    full_name: str
    is_verified: bool
    avg_rating: Dec | None = None
    # Milestone 7: counted reviews and active community badges (reputation, not identity).
    review_count: int = 0
    community_badges: list[Literal["trusted_farmer", "trusted_buyer", "reliable_driver"]] = Field(default_factory=list)
    # migration 017: a farmer is an individual farmer or a registered farm; buyers and drivers: None
    seller_type: Literal["individual", "farm"] | None = None
    farm_name: str | None = None
    farm_type: str | None = None


class ListingRef(_Out):
    listing_id: UUID
    crop: CropSummary
    asking_price_per_kg: Dec
    available_qty_kg: Dec
    selling_unit: SellingUnitName = "kg"  # every quantity and price of this trade is in this unit
    status: ListingStatusName
    is_available: bool
    photo_url: str | None = None


class OfferOut(_Out):
    offer_id: UUID
    parent_offer_id: UUID | None = None
    proposed_by: Role
    price_per_kg: Dec
    quantity_kg: Dec
    total_amount: Dec
    delivery_date: date | None = None
    delivery_terms: str | None = None
    status: EffectiveOfferStatus
    created_at: datetime
    expires_at: datetime | None = None
    payment_terms: str | None = None
    advance_amount: Dec | None = None
    balance_due_date: date | None = None


class ThreadPermissions(_Out):
    can_make_offer: bool
    can_accept: bool
    can_reject: bool
    can_withdraw: bool
    can_close: bool
    can_message: bool


class ThreadOut(_Out):
    thread_id: UUID
    status: ThreadStatus
    my_role: Role
    listing: ListingRef
    counterparty: Party
    latest_offer: OfferOut | None = None
    pending_offer_id: UUID | None = None
    order_id: UUID | None = None
    permissions: ThreadPermissions
    unread_count: int
    created_at: datetime
    last_activity_at: datetime


class ThreadDetail(ThreadOut):
    offers: list[OfferOut]  # oldest first


class MessageEvent(_Out):
    kind: EventKind
    by: Role | None = None
    reason: str | None = None
    order_id: UUID | None = None


class MessageOut(_Out):
    message_id: UUID
    sender: Literal["me", "counterparty", "system"]
    # image / video / voice: migration 013 (body is then an optional caption)
    message_type: Literal["text", "image", "video", "voice", "offer_event", "system"]
    body: str | None = None
    event: MessageEvent | None = None
    offer_id: UUID | None = None
    sent_at: datetime
    read_at: datetime | None = None
    media: MediaOut | None = None
    deleted: bool = False
    client_message_id: UUID | None = None
    can_delete: bool = False


class MessagePage(_Out):
    items: list[MessageOut]  # oldest to newest
    has_more: bool


class Cancellation(_Out):
    cancelled_at: datetime | None = None  # null only for orders cancelled before migration 002
    cancelled_by: Role | None = None
    reason: str | None = None


class OrderPermissions(_Out):
    can_cancel: bool


class OrderOut(_Out):
    order_id: UUID
    status: OrderStatusName
    my_role: Role
    listing: ListingRef
    counterparty: Party
    quantity_kg: Dec
    price_per_kg: Dec
    total_amount: Dec
    delivery_address: str | None = None
    thread_id: UUID | None = None
    accepted_offer_id: UUID | None = None
    confirmed_at: datetime
    completed_at: datetime | None = None
    cancellation: Cancellation | None = None
    permissions: OrderPermissions
    # Migration 012: the payment arrangement agreed in the negotiation (fixed once confirmed).
    payment_terms: str | None = None
    advance_amount: Dec | None = None
    balance_due_date: date | None = None
    # The Biponi confirmation fee still to pay (single-order view only; None in lists). Transport
    # can be requested once it is 0, and only by the buyer.
    confirmation_fee_left: Dec | None = None


class AcceptOfferOut(_Out):
    order: OrderOut
    thread: ThreadDetail


class SamplePermissions(_Out):
    can_approve: bool
    can_reject: bool


class SampleOut(_Out):
    sample_id: UUID
    status: SampleStatusName
    my_role: Role
    listing: ListingRef
    counterparty: Party
    quantity_kg: Dec
    note: str | None = None
    requested_at: datetime
    delivered_at: datetime | None = None
    feedback: str | None = None
    permissions: SamplePermissions


class Page(_Out, Generic[T]):
    items: list[T]
    total: int
    page: int
    page_size: int
    pages: int


class ActivityOrder(_Out):
    order_id: UUID
    status: OrderStatusName
    confirmed_at: datetime


class ListingActivity(_Out):
    """B2: what the calling buyer has going on with one listing."""

    open_thread_id: UUID | None = None
    outstanding_sample: SampleOut | None = None
    orders: list[ActivityOrder]


class FarmerListingSummary(_Out):
    """F3: how one of the calling farmer's own listings is doing.

    Money is unit-free; the listing's quantities and prices are in listing.selling_unit.
    """

    listing_id: UUID
    listing: ListingRef
    total_earned_bdt: Dec  # orders delivered or completed (the farmer dashboard's rule)
    orders_count: int  # orders on the listing that are not cancelled
    negotiations_count: int
    open_negotiations_count: int


class TradeSummary(_Out):
    offers_awaiting_me: int
    open_threads: int
    unread_messages: int
    active_orders: int
    samples_awaiting_me: int


class FarmerListingCounts(_Out):
    open_threads: int
    pending_offers: int
    outstanding_samples: int
    confirmed_orders: int


class FarmerListingPermissions(_Out):
    can_edit: bool
    can_cancel: bool


class FarmerListing(_Out):
    """A listing as its own farmer sees it.

    crop_id, farmer_id (the caller's own id), union_id and collection_point_id repeat flat
    what crop / location already say: the farmer dashboard reads them in that form.
    """

    listing_id: UUID
    farmer_id: UUID
    crop_id: int
    crop: CropSummary
    union_id: int | None = None
    collection_point_id: UUID | None = None
    selling_unit: SellingUnitName  # unit of every quantity and price below
    description: str | None = None
    quantity_kg: Dec
    available_qty_kg: Dec
    committed_qty_kg: Dec  # in orders that are not cancelled
    asking_price_per_kg: Dec
    harvest_date: date | None = None
    available_from: datetime | None = None
    expires_at: datetime | None = None
    status: ListingStatusName  # effective: "expired" once expires_at has passed
    is_available: bool
    created_at: datetime | None = None
    location: ListingLocation | None = None
    photo_url: str | None = None  # cover: the first photo
    photos: list[ListingPhoto] = []  # display order
    counts: FarmerListingCounts
    reject_reason : str | None
    reviewed_at : datetime | None
    permissions: FarmerListingPermissions
    product_details: dict[str, str] | None = None  # migration 016


# ---------------------------------------------------------------------------
# listing photos (Milestone 4)
# ---------------------------------------------------------------------------
class PhotoOrderIn(_In):
    """The listing's photo ids in the new display order (every photo exactly once)."""

    media_ids: list[UUID] = Field(min_length=1, max_length=20)


class FarmerPhoto(_Out):
    media_id: UUID
    url: str
    position: int
    content_type: str | None = None
    byte_size: int | None = None
    created_at: datetime | None = None


class FarmerPhotoList(_Out):
    items: list[FarmerPhoto]
    max_photos: int
    remaining: int


class UploadPolicy(_Out):
    """What the upload endpoint accepts for this listing right now (no secrets)."""

    enabled: bool  # false until Supabase Storage is configured on the server
    can_upload: bool
    max_photos: int
    remaining: int
    max_bytes: int
    accepted_types: list[str]
    upload_url: str  # relative API path for the multipart POST (field name "file")
    reason: str | None = None
