from pydantic import BaseModel, Field
from uuid import UUID
from decimal import Decimal
from datetime import datetime, date
from src.schemas.enums import(
    OrderStatus,
)
from typing import Any
from src.schemas.grography import GeoPoint

class OrderCreate(BaseModel):
    """Payload to insert into `orders`."""
    listing_id: UUID
    farmer_id: UUID
    buyer_id: UUID
    accepted_offer_id: UUID | None = None
    group_deal_id: UUID | None = None
    is_sample_order: bool | None = False
    quantity_kg: Decimal | None = Field(None, max_digits=10, decimal_places=2, gt=0)
    price_per_kg: Decimal | None = Field(None, max_digits=10, decimal_places=2, ge=0)
    total_amount: Decimal | None = Field(None, max_digits=12, decimal_places=2, ge=0)
    delivery_address: str | None = None
    delivery_location: GeoPoint | None = None
    status: OrderStatus | None = OrderStatus.CONFIRMED
    completed_at: datetime | None = None


class Order(BaseModel):
    """Row of `orders` (PK: order_id)."""
    order_id: UUID
    listing_id: UUID
    farmer_id: UUID
    buyer_id: UUID
    accepted_offer_id: UUID | None = None
    group_deal_id: UUID | None = None
    is_sample_order: bool | None = None
    quantity_kg: Decimal | None = None
    price_per_kg: Decimal | None = None
    total_amount: Decimal | None = None
    delivery_address: str | None = None
    delivery_location: Any | None = None
    status: OrderStatus | None = None
    confirmed_at: datetime | None = None
    completed_at: datetime | None = None
