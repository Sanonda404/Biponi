"""Admin workspace API shapes (migration 012): dashboard, users, drivers, district coverage,
listings, orders, disputes and the audit trail. Amounts are Decimal (never float); every
response is read-only data except the small action payloads at the end."""

from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator

from src.schemas.finance import AuditOut, Page  # noqa: F401  (re-exported for the router)


class _Out(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class _In(BaseModel):
    model_config = ConfigDict(extra="forbid")


def _clean(value: str | None) -> str | None:
    if value is None:
        return None
    cleaned = " ".join(value.split())
    return cleaned or None


class ReasonField(_In):
    reason: str = Field(min_length=3, max_length=500)

    @field_validator("reason")
    @classmethod
    def _strip(cls, value: str) -> str:
        cleaned = _clean(value)
        if not cleaned or len(cleaned) < 3:
            raise ValueError("Give a reason of at least 3 characters.")
        return cleaned


# ---------------------------------------------------------------------------
# dashboard
# ---------------------------------------------------------------------------
class DayPoint(_Out):
    day: date
    count: int = 0
    amount: Decimal = Decimal("0.00")


class NamedCount(_Out):
    name: str
    count: int
    amount: Decimal | None = None


class DashboardOut(_Out):
    generated_at: datetime
    users_total: int
    users_by_role: dict[str, int]
    users_suspended: int
    users_verified: int
    users_unverified: int
    agents_active: int
    agents_total: int
    districts_total: int
    districts_without_agent: int
    drivers_pending: int
    drivers_verified: int
    listings_active: int
    listings_pending: int
    listings_rejected: int
    orders_total: int
    orders_by_status: dict[str, int]
    payments_settled_count: int
    payments_settled_amount: Decimal
    deliveries_active: int
    collections_pending: int
    outstanding_orders: int
    outstanding_amount: Decimal
    overdue_orders: int
    withdrawals_pending: int
    reviews_reported: int
    disputes_open: int
    # Confirmation fees, transport and agent work (all from existing records; no second ledger).
    confirmation_fees_pending_orders: int = 0
    confirmation_fees_pending_amount: Decimal = Decimal("0")
    platform_fees_collected: Decimal = Decimal("0")
    transport_requests_open: int = 0
    deliveries_completed: int = 0
    driver_fees_collected: Decimal = Decimal("0")
    driver_fees_agreed: Decimal = Decimal("0")
    agent_reviews_30d: int = 0
    # Work waiting for an admin (14 Dec redesign of the dashboard).
    refunds_pending: int = 0           # requested, approved, processing or failed refunds
    deliveries_need_help: int = 0      # handover or COD code locked after wrong codes
    agents_awaiting_sign_in: int = 0   # invited agents who have not signed in yet
    # Charts, last 30 days (Bangladesh calendar days), from the rows themselves.
    registrations: list[DayPoint]
    orders_daily: list[DayPoint]
    payments_daily: list[DayPoint]
    payment_methods: list[NamedCount]
    listing_decisions: list[NamedCount]
    delivery_outcomes: list[NamedCount]


class AttentionOut(_Out):
    """Counts of admin work waiting, for the admin menu's badges (cheap to poll)."""
    listings_pending: int
    drivers_pending: int
    disputes_open: int
    reviews_reported: int
    withdrawals_pending: int
    refunds_pending: int
    deliveries_need_help: int
    districts_without_agent: int


# ---------------------------------------------------------------------------
# users
# ---------------------------------------------------------------------------
class AdminUserRow(_Out):
    user_id: UUID
    full_name: str
    phone: str
    role: str
    account_status: str
    is_verified: bool
    avg_rating: Decimal | None = None
    district_id: int | None = None
    district_en: str | None = None
    district_bn: str | None = None
    upazila_en: str | None = None
    upazila_bn: str | None = None
    driver_status: str | None = None
    created_at: datetime


class AdminOrderBrief(_Out):
    order_id: UUID
    role: str
    counterparty: str | None = None
    crop_en: str | None = None
    crop_bn: str | None = None
    total_amount: Decimal | None = None
    status: str
    confirmed_at: datetime | None = None


class AdminUserDetail(AdminUserRow):
    suspended_at: datetime | None = None
    suspension_reason: str | None = None
    preferred_language: str | None = None
    profile: dict
    orders_as_buyer: int
    orders_as_farmer: int
    deliveries_completed: int
    listings_total: int
    bought_amount: Decimal
    sold_amount: Decimal
    reviews_received: int
    community_badges: list[str]
    verified_badges: list[str]
    outstanding_as_buyer: Decimal
    receivable_as_farmer: Decimal
    recent_orders: list[AdminOrderBrief]
    audit: list[AuditOut]
    is_self: bool
    is_agent: bool


class VerifyUserIn(ReasonField):
    verified: bool


# ---------------------------------------------------------------------------
# drivers
# ---------------------------------------------------------------------------
DriverAction = Literal["approve", "reject", "suspend", "restore", "request_correction"]


class AdminDriverRow(_Out):
    user_id: UUID
    full_name: str
    phone: str
    account_status: str
    vehicle_type: str | None = None
    vehicle_reg_no: str | None = None
    license_no: str | None = None
    capacity_kg: Decimal | None = None
    verification_status: str
    verification_note: str | None = None
    verified_at: datetime | None = None
    is_available: bool | None = None
    deliveries_completed: int
    deliveries_active: int
    deliveries_cancelled: int
    avg_rating: Decimal | None = None
    reviews_received: int
    cash_held: Decimal
    collections_pending: int
    last_located_at: datetime | None = None
    created_at: datetime


class DriverActionIn(_In):
    action: DriverAction
    reason: str | None = Field(default=None, max_length=500)

    @field_validator("reason")
    @classmethod
    def _strip(cls, value: str | None) -> str | None:
        return _clean(value)


# ---------------------------------------------------------------------------
# district coverage (district agents are Sanonda's feature: read here, toggled only)
# ---------------------------------------------------------------------------
class DistrictCoverage(_Out):
    district_id: int
    name_en: str
    name_bn: str
    agent_id: UUID | None = None
    agent_name: str | None = None
    agent_phone: str | None = None
    agent_active: bool | None = None
    agent_awaiting_sign_in: bool | None = None
    farmers: int
    pending_listings: int
    open_messages: int


class AgentRow(_Out):
    """One district agent (current or former) for the admin's agent list."""
    agent_id: UUID
    name: str
    phone_number: str
    district_id: int
    district_en: str
    district_bn: str
    is_active: bool
    awaiting_sign_in: bool
    created_at: datetime


class CoverageOut(_Out):
    districts: list[DistrictCoverage]
    agents_total: int
    agents_active: int
    districts_without_agent: int
    pending_without_agent: int
    # Every agent row, newest first: paused and replaced agents stay listed so they can be
    # resumed or moved (migration 014).
    agents: list[AgentRow] = []
    agents_awaiting_sign_in: int = 0


class AgentActiveIn(ReasonField):
    active: bool


class AgentDistrictIn(ReasonField):
    """Move an agent to another district (migration 014)."""
    district_id: int = Field(ge=1)


class AgentCreateIn(BaseModel):
    """An administrator creates a district agent: the server sets up the Firebase phone sign-in."""
    model_config = ConfigDict(extra="forbid")
    name: str = Field(min_length=2, max_length=120)
    phone_number: str = Field(min_length=10, max_length=20)
    district_id: int = Field(ge=1)


# ---------------------------------------------------------------------------
# listings
# ---------------------------------------------------------------------------
class AdminListingRow(_Out):
    listing_id: UUID
    status: str
    crop_en: str
    crop_bn: str
    quantity: Decimal
    available: Decimal
    unit: str
    price_per_unit: Decimal
    description: str | None = None
    farmer_id: UUID
    farmer_name: str
    farmer_verified: bool
    district_id: int | None = None
    district_en: str | None = None
    district_bn: str | None = None
    upazila_en: str | None = None
    upazila_bn: str | None = None
    district_has_active_agent: bool
    reject_reason: str | None = None
    reviewed_at: datetime | None = None
    reviewer: str | None = None
    reviewer_kind: Literal["admin", "agent"] | None = None
    photos: list[str]
    orders: int
    created_at: datetime | None = None


# ---------------------------------------------------------------------------
# orders
# ---------------------------------------------------------------------------
class AdminOrderRow(_Out):
    order_id: UUID
    status: str
    crop_en: str | None = None
    crop_bn: str | None = None
    quantity: Decimal | None = None
    unit: str
    price_per_unit: Decimal | None = None
    total_amount: Decimal | None = None
    farmer_id: UUID
    farmer_name: str
    buyer_id: UUID
    buyer_name: str
    driver_id: UUID | None = None
    driver_name: str | None = None
    delivery_status: str | None = None
    payment_terms: str | None = None
    advance_amount: Decimal | None = None
    balance_due_date: date | None = None
    payment_state: str
    payment_method: str | None = None
    paid: Decimal
    due: Decimal
    overdue: bool
    disputes_open: int
    confirmed_at: datetime | None = None


class TimelineEvent(_Out):
    at: datetime
    kind: str
    label: str
    detail: str | None = None


class AdminPaymentLine(_Out):
    payment_id: UUID
    method: str
    status: str
    amount: Decimal
    provider_trx_id: str | None = None
    paid_at: datetime | None = None
    created_at: datetime


class AdminOrderDetail(AdminOrderRow):
    subtotal: Decimal
    delivery_fee: Decimal
    platform_fee: Decimal
    cod_fee: Decimal
    total_due: Decimal
    refunded: Decimal
    delivery_address: str | None = None
    cancellation_reason: str | None = None
    payments: list[AdminPaymentLine]
    timeline: list[TimelineEvent]
    disputes: list["DisputeOut"]
    # The order's current delivery, and whether Biponi support can stop it (migration 014 work).
    delivery_job_id: UUID | None = None
    delivery_can_stop: bool = False


# ---------------------------------------------------------------------------
# disputes
# ---------------------------------------------------------------------------
DisputeReason = Literal["quality", "quantity", "late", "non_payment", "damage", "other"]
DisputeStatus = Literal["open", "investigating", "resolved", "rejected"]


class DisputeIn(_In):
    reason: DisputeReason
    description: str = Field(min_length=10, max_length=2000)

    @field_validator("description")
    @classmethod
    def _strip(cls, value: str) -> str:
        cleaned = (value or "").strip()
        if len(cleaned) < 10:
            raise ValueError("Describe the problem in at least 10 characters.")
        return cleaned


class DisputeDecisionIn(_In):
    status: Literal["investigating", "resolved", "rejected"]
    note: str = Field(min_length=3, max_length=2000)

    @field_validator("note")
    @classmethod
    def _strip(cls, value: str) -> str:
        cleaned = (value or "").strip()
        if len(cleaned) < 3:
            raise ValueError("Write a note of at least 3 characters.")
        return cleaned


class DisputeOut(_Out):
    dispute_id: UUID
    order_id: UUID
    raised_by: UUID
    raised_by_name: str | None = None
    raised_by_role: str | None = None
    reason: str
    description: str | None = None
    status: str
    admin_note: str | None = None
    resolution: str | None = None
    resolved_by_name: str | None = None
    created_at: datetime | None = None
    updated_at: datetime | None = None
    resolved_at: datetime | None = None
    crop_en: str | None = None
    crop_bn: str | None = None
    farmer_name: str | None = None
    buyer_name: str | None = None
    order_total: Decimal | None = None


AdminOrderDetail.model_rebuild()
