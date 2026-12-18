from datetime import date, datetime
from decimal import Decimal
from enum import Enum
from typing import Literal, Optional
from uuid import UUID
from src.schemas.enums import SellingUnit
from pydantic import BaseModel, ConfigDict, Field, model_validator


class CatchmentLevel(str, Enum):
    COUNTRY = "country"
    DIVISION = "division"
    DISTRICT = "district"
    UPAZILA = "upazila"
    UNION = "union"


class BuyRequestStatus(str, Enum):
    OPEN = "open"
    FULL = "full"
    CLOSED = "closed"
    FULFILLED = "fulfilled"
    CANCELLED = "cancelled"


class BidStatus(str, Enum):
    SUBMITTED = "submitted"
    ACCEPTED = "accepted"
    REJECTED = "rejected"
    WITHDRAWN = "withdrawn"
    EXPIRED = "expired"
    CANCELLED = "cancelled"


# --- Farmer Crops ---

class FarmerCropCreate(BaseModel):
    crop_id: int = Field(..., gt=0)


class FarmerCropOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    farmer_id: UUID
    crop_id: int
    crop_name_en: Optional[str] = None
    crop_name_bn: Optional[str] = None
    created_at: datetime


# --- Buy Requests ---

class BuyRequestCreate(BaseModel):
    crop_id: int = Field(..., gt=0)
    quantity_kg: Decimal = Field(..., max_digits=12, decimal_places=2, gt=0)
    price_low: Optional[Decimal] = Field(..., max_digits=10, decimal_places=2, ge=0)
    price_high: Decimal = Field(..., max_digits=10, decimal_places=2, ge=0)
    delivery_union_id: int = Field(..., gt=0)
    delivery_address: str = Field(..., min_length=2)
    needed_by: date
    bids_close_at: datetime
    quality_notes: Optional[str] = None
    selling_unit : SellingUnit

    catchment_level: CatchmentLevel
    catchment_division_id: Optional[int] = None
    catchment_district_id: Optional[int] = None
    catchment_upazila_id: Optional[int] = None
    catchment_union_id: Optional[int] = None

    @model_validator(mode="after")
    def validate_request(self) -> "BuyRequestCreate":
        if self.price_low and self.price_high < self.price_low:
            raise ValueError("price_high must be greater than or equal to price_low.")

        ids = {
            "division": self.catchment_division_id,
            "district": self.catchment_district_id,
            "upazila": self.catchment_upazila_id,
            "union": self.catchment_union_id,
        }
        non_null = [k for k, v in ids.items() if v is not None]
        if self.catchment_level == CatchmentLevel.COUNTRY:
            if non_null:
                raise ValueError("Country catchment must not set division/district/upazila/union IDs.")
        else:
            expected_key = self.catchment_level.value
            if non_null != [expected_key]:
                raise ValueError(
                    f"Catchment level '{expected_key}' requires only catchment_{expected_key}_id."
                )
        return self


class BuyRequestUpdate(BaseModel):
    bids_close_at: Optional[datetime] = None
    status: Optional[Literal["open", "closed", "cancelled"]] = None
    quality_notes: Optional[str] = None

    catchment_level: Optional[CatchmentLevel] = None
    catchment_division_id: Optional[int] = None
    catchment_district_id: Optional[int] = None
    catchment_upazila_id: Optional[int] = None
    catchment_union_id: Optional[int] = None


class BuyRequestOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    request_id: UUID
    buyer_id: UUID
    buyer_name: Optional[str] = None
    buyer_company : Optional[str] = None
    buyer_type : Optional[str] = None
    crop_id: int
    crop_name_en: Optional[str] = None
    crop_name_bn: Optional[str] = None
    selling_unit : SellingUnit
    quantity_kg: Decimal
    filled_qty_kg: Decimal
    remaining_qty_kg: Decimal
    price_low: Optional[Decimal]
    price_high: Decimal
    delivery_union_id: int
    delivery_union_en: str
    delivery_union_bn: str
    delivery_address: str
    needed_by: date
    bids_close_at: datetime
    quality_notes: Optional[str] = None
    catchment_level: str
    catchment_division_id: Optional[int] = None
    catchment_district_id: Optional[int] = None
    catchment_upazila_id: Optional[int] = None
    catchment_union_id: Optional[int] = None
    catchment_label_en: Optional[str] = None
    catchment_label_bn: Optional[str] = None
    status: str
    created_at: datetime


class BuyRequestDetailOut(BuyRequestOut):
    bids: list["BidOut"] = []


# --- Bids ---

class BidCreate(BaseModel):
    offered_qty_kg: Decimal = Field(..., max_digits=10, decimal_places=2, gt=0)
    price_per_kg: Decimal = Field(..., max_digits=10, decimal_places=2, ge=0)
    ready_by: date
    pickup_union_id: Optional[int] = Field(default=None, gt=0)
    pickup_address: str = Field(..., min_length=2)
    note: Optional[str] = None


class BidUpdate(BaseModel):
    offered_qty_kg: Optional[Decimal] = Field(default=None, max_digits=10, decimal_places=2, gt=0)
    price_per_kg: Optional[Decimal] = Field(default=None, max_digits=10, decimal_places=2, ge=0)
    ready_by: Optional[date] = None
    pickup_union_id: Optional[int] = Field(default=None, gt=0)
    pickup_address: Optional[str] = Field(default=None, min_length=2)
    note: Optional[str] = None


class BidDecision(BaseModel):
    action: Literal["accept", "reject", "withdraw", "resubmit"]
    accepted_qty_kg: Optional[Decimal] = Field(
        default=None, max_digits=10, decimal_places=2, gt=0
    )


class BidOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    bid_id: UUID
    request_id: UUID
    farmer_id: UUID
    farmer_name: str
    offered_qty_kg: Decimal
    price_per_kg: Decimal
    ready_by: date
    pickup_union_id: int
    pickup_union_en: str
    pickup_union_bn: str
    pickup_address: str
    note: Optional[str] = None
    accepted_qty_kg: Optional[Decimal] = None
    status: str
    created_at: datetime
    updated_at: datetime

class ChosenBidOut(BidOut):
    """A bid plus what we decided to take from it and what it costs."""
    chosen_qty_kg: Decimal                 # kg we take from this farmer (<= offered_qty_kg)
    farmer_rating: Optional[Decimal] = None  # None = new farmer
    distance_km: Decimal                   # union centre -> delivery union centre
    distance_is_estimate: bool = False     # True if Google failed and the default was used
    goods_cost: Decimal                    # chosen_qty_kg x price_per_kg
    delivery_cost: Decimal                 # estimated transport + pickup stop fee
    line_total: Decimal                    # goods_cost + delivery_cost
    landed_cost_per_kg: Decimal            # line_total / chosen_qty_kg


class BestBids(BaseModel):
    fulfilled: Decimal                     # kg covered by the chosen bids
    remaining: Decimal                     # kg of the request still unfilled after this selection
    choosen_bids: list[ChosenBidOut]       # (name kept as in your schema)
    needed_qty_kg: Decimal = Decimal("0")  # quantity_kg - filled_qty_kg before this selection
    goods_cost: Decimal = Decimal("0")
    delivery_cost: Decimal = Decimal("0")
    total_cost: Decimal = Decimal("0")
    avg_cost_per_kg: Optional[Decimal] = None
    notes: list[str] = []