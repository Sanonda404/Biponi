from pydantic import BaseModel, Field
from uuid import UUID
from decimal import Decimal
from datetime import datetime, date
from src.schemas.enums import(
    PaymentMethod,
    PaymentType,
    PaymentStatus,
    FeeLedgerFeeType,
    DisputeReason,
    DisputeStatus
)
from typing import Any, Literal
from src.schemas.grography import GeoPoint


class PaymentCreate(BaseModel):
    """Payload to insert into `payments`."""
    order_id: UUID
    payer_id: UUID | None = None
    payee_id: UUID | None = None
    payment_type: PaymentType | None = None
    method: PaymentMethod | None = None
    amount: Decimal | None = Field(None, max_digits=12, decimal_places=2, gt=0)
    gateway_txn_id: str | None = Field(None, max_length=80)
    status: PaymentStatus | None = PaymentStatus.PENDING
    released_at: datetime | None = None
class Payment(BaseModel):
    """Row of `payments` (PK: payment_id)."""
    payment_id: UUID
    order_id: UUID
    payer_id: UUID | None = None
    payee_id: UUID | None = None
    payment_type: PaymentType | None = None
    method: PaymentMethod | None = None
    amount: Decimal | None = None
    gateway_txn_id: str | None = None
    status: PaymentStatus | None = None
    created_at: datetime | None = None
    released_at: datetime | None = None

class FeeLedgerCreate(BaseModel):
    """Payload to insert into `fee_ledger`."""
    charged_to: UUID
    fee_type: FeeLedgerFeeType | None = None
    order_id: UUID | None = None
    job_id: UUID | None = None
    group_deal_id: UUID | None = None
    rate_pct: Decimal | None = Field(None, max_digits=4, decimal_places=2, ge=0, le=100)
    amount: Decimal | None = Field(None, max_digits=10, decimal_places=2, ge=0)
class FeeLedger(BaseModel):
    """Row of `fee_ledger` (PK: fee_id)."""
    fee_id: UUID
    fee_type: FeeLedgerFeeType | None = None
    order_id: UUID | None = None
    job_id: UUID | None = None
    group_deal_id: UUID | None = None
    charged_to: UUID
    rate_pct: Decimal | None = None
    amount: Decimal | None = None
    created_at: datetime | None = None

class DisputeCreate(BaseModel):
    """Payload to insert into `disputes`."""
    order_id: UUID
    raised_by: UUID
    reason: DisputeReason | None = None
    description: str | None = None
    status: DisputeStatus | None = DisputeStatus.OPEN
    resolution: str | None = None
    resolved_at: datetime | None = None
class Dispute(BaseModel):
    """Row of `disputes` (PK: dispute_id)."""
    dispute_id: UUID
    order_id: UUID
    raised_by: UUID
    reason: DisputeReason | None = None
    description: str | None = None
    status: DisputeStatus | None = None
    resolution: str | None = None
    created_at: datetime | None = None
    resolved_at: datetime | None = None

class RatingCreate(BaseModel):
    """Payload to insert into `ratings`."""
    order_id: UUID
    rater_id: UUID
    ratee_id: UUID
    score: int | None = Field(None, ge=1, le=5)
    comment: str | None = None
class Rating(BaseModel):
    """Row of `ratings` (PK: rating_id)."""
    rating_id: UUID
    order_id: UUID
    rater_id: UUID
    ratee_id: UUID
    score: int | None = None
    comment: str | None = None
    created_at: datetime | None = None