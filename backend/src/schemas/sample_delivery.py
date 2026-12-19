"""Sample deliveries by a company-provided driver (migration 017)."""

from __future__ import annotations

import re
from datetime import datetime
from decimal import Decimal
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator

SampleDeliveryStage = Literal["assigned", "picked_up", "in_transit", "delivered"]
_PHONE = re.compile(r"^\+?[0-9]{6,15}$")


class SampleDriverIn(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    driver_name: str = Field(min_length=1, max_length=120)
    driver_phone: str = Field(min_length=6, max_length=20)
    vehicle_type: str = Field(min_length=1, max_length=60)
    vehicle_reg_no: str | None = Field(default=None, max_length=40)

    @field_validator("driver_phone")
    @classmethod
    def _phone(cls, value: str) -> str:
        compact = re.sub(r"[\s\-()]", "", value)
        if not _PHONE.match(compact):
            raise ValueError("Enter a valid phone number (6-15 digits, optional leading +).")
        return compact

    @field_validator("vehicle_reg_no")
    @classmethod
    def _reg(cls, value: str | None) -> str | None:
        return value or None


class SampleStageIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    stage: Literal["picked_up", "in_transit", "delivered"]


class SampleDeliveryOut(BaseModel):
    driver_name: str
    driver_phone: str
    vehicle_type: str
    vehicle_reg_no: str | None = None
    stage: SampleDeliveryStage
    assigned_at: datetime
    picked_up_at: datetime | None = None
    in_transit_at: datetime | None = None
    delivered_at: datetime | None = None


class SamplePartyOut(BaseModel):
    user_id: UUID
    full_name: str
    phone: str | None = None
    business_name: str | None = None


class AgentSampleOut(BaseModel):
    sample_id: UUID
    status: str
    requested_at: datetime | None = None
    quantity_kg: Decimal | None = None
    note: str | None = None
    listing_id: UUID
    product_en: str
    product_bn: str
    buyer: SamplePartyOut
    farmer: SamplePartyOut
    pickup_location: str
    delivery_address: str
    delivery: SampleDeliveryOut | None = None
    can_assign: bool
    next_stages: list[SampleDeliveryStage]
