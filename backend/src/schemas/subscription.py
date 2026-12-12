from pydantic import BaseModel, Field
from uuid import UUID
from decimal import Decimal
from datetime import datetime, date
from src.schemas.enums import(
    BuyerSubscriptionStatus
)
from typing import Any, Literal
from src.schemas.grography import GeoPoint


class SubscriptionPlanCreate(BaseModel):
    """Payload to insert into `subscription_plans`."""
    name: str = Field(max_length=50)
    price_monthly: Decimal | None = Field(None, max_digits=10, decimal_places=2)
    features: dict[str, Any] | None = None
class SubscriptionPlan(BaseModel):
    """Row of `subscription_plans` (PK: plan_id)."""
    plan_id: int
    name: str
    price_monthly: Decimal | None = None
    features: dict[str, Any] | None = None

class BuyerSubscriptionCreate(BaseModel):
    """Payload to insert into `buyer_subscriptions`."""
    user_id: UUID
    plan_id: int
    start_date: date | None = None
    end_date: date | None = None
    status: BuyerSubscriptionStatus | None = BuyerSubscriptionStatus.ACTIVE
class BuyerSubscription(BaseModel):
    """Row of `buyer_subscriptions` (PK: subscription_id)."""
    subscription_id: UUID
    user_id: UUID
    plan_id: int
    start_date: date | None = None
    end_date: date | None = None
    status: BuyerSubscriptionStatus | None = None