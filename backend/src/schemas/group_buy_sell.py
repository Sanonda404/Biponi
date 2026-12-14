from datetime import datetime
from decimal import Decimal
from enum import Enum
from typing import Optional
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field


class PickupMode(str, Enum):
    HUB_PICKUP = "hub_pickup"
    SHARED_TRANSPORT = "shared_transport"
    SELLER_PICKUP = "seller_pickup"


class GroupStatus(str, Enum):
    OPEN = "open"
    CLOSED = "closed"
    FULFILLED = "fulfilled"
    CANCELLED = "cancelled"


class GroupMemberStatus(str, Enum):
    INVITED = "invited"
    REQUESTED = "requested"
    JOINED = "joined"
    DECLINED = "declined"
    WITHDRAWN = "withdrawn"


# --- Group Sell ---

class GroupSellCreate(BaseModel):
    listing_id: UUID
    max_qty: Optional[Decimal] = Field(default=None, max_digits=10, decimal_places=2, gt=0)
    min_price: Decimal = Field(..., max_digits=10, decimal_places=2, ge=0)
    pickup_mode: PickupMode = PickupMode.HUB_PICKUP
    pickup_location: Optional[str] = None


class GroupSellUpdate(BaseModel):
    status: Optional[GroupStatus] = None
    max_qty: Optional[Decimal] = Field(default=None, max_digits=10, decimal_places=2, gt=0)
    pickup_mode: Optional[PickupMode] = None
    pickup_location: Optional[str] = None


class GroupSellOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    group_id: UUID
    listing_id: UUID
    creator_id: UUID
    max_qty: Optional[Decimal] = None
    cur_qty: Decimal
    min_price: Decimal
    pickup_mode: str
    pickup_location: Optional[str] = None
    status: str
    created_at: datetime


class GroupSellMemberRequest(BaseModel):
    committed_qty_kg: Decimal = Field(..., max_digits=10, decimal_places=2, gt=0)
    offered_min_price: Decimal = Field(..., max_digits=10, decimal_places=2, ge=0)
    pickup_note: Optional[str] = None




class GroupSellMemberStatusUpdate(BaseModel):
    status: GroupMemberStatus

class GroupSellMemberOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    group_id: UUID
    farmer_id: UUID
    phone_number: Optional[str] = None
    full_name: Optional[str] = None
    committed_qty_kg: Decimal
    offered_min_price: Decimal
    pickup_note: Optional[str] = None
    status: str
    joined_at: datetime

class GroupSellDetailOut(GroupSellOut):
    members: list[GroupSellMemberOut] = []


class GroupSellPreviewOut(BaseModel):
    current_group_min: Optional[Decimal] = None
    new_group_min: Optional[Decimal] = None
    current_asking: Optional[Decimal] = None
    new_asking: Optional[Decimal] = None
    asking_will_rise: Optional[bool] = None
    current_qty: Optional[Decimal] = None
    max_qty: Optional[Decimal] = None
    pickup_mode: Optional[str] = None
    pickup_location: Optional[str] = None


# --- Group Buy ---

class GroupBuyCreate(BaseModel):
    listing_id: UUID
    initial_qty_kg: Decimal = Field(..., max_digits=10, decimal_places=2, gt=0)
    max_price: Decimal = Field(..., max_digits=10, decimal_places=2, ge=0)
    max_qty: Optional[Decimal] = Field(default=None, max_digits=10, decimal_places=2, gt=0)
    pickup_mode: PickupMode = PickupMode.HUB_PICKUP
    pickup_location: Optional[str] = None


class GroupBuyUpdate(BaseModel):
    status: Optional[GroupStatus] = None
    order_id: Optional[UUID] = None
    max_qty: Optional[Decimal] = Field(default=None, max_digits=10, decimal_places=2, gt=0)
    pickup_mode: Optional[PickupMode] = None
    pickup_location: Optional[str] = None


class GroupBuyOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    group_id: UUID
    listing_id: UUID
    creator_id: UUID
    order_id: Optional[UUID] = None
    max_qty: Optional[Decimal] = None
    cur_qty: Decimal
    max_price: Decimal
    pickup_mode: str
    pickup_location: Optional[str] = None
    status: str
    created_at: datetime


class GroupBuyMemberRequest(BaseModel):
    qty_kg: Decimal = Field(..., max_digits=10, decimal_places=2, gt=0)
    offered_max_price: Decimal = Field(..., max_digits=10, decimal_places=2, ge=0)
    pickup_note: Optional[str] = None



class GroupBuyMemberStatusUpdate(BaseModel):
    status: GroupMemberStatus


class GroupBuyMemberOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    group_id: UUID
    buyer_id: UUID
    phone_number: Optional[str] = None
    full_name: Optional[str] = None
    qty_kg: Decimal
    offered_max_price: Decimal
    pickup_note: Optional[str] = None
    status: str
    joined_at: datetime

class GroupBuyDetailOut(GroupBuyOut):
    members: list[GroupBuyMemberOut] = []


class GroupBuyPreviewOut(BaseModel):
    current_group_max: Optional[Decimal] = None
    new_group_max: Optional[Decimal] = None
    order_price_conflict: Optional[bool] = None
    current_qty: Optional[Decimal] = None
    max_qty: Optional[Decimal] = None
    pickup_mode: Optional[str] = None
    pickup_location: Optional[str] = None


# --- Normal Listing Price Limit ---

class ListingPriceLimitUpsert(BaseModel):
    min_price_per_kg: Decimal = Field(..., max_digits=10, decimal_places=2, ge=0)


class ListingPriceLimitOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    listing_id: UUID
    min_price_per_kg: Decimal
    updated_at: datetime

from pydantic import BaseModel, ConfigDict, Field, model_validator


class NearMemberOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    user_id: UUID
    full_name: Optional[str] = None
    phone_number: Optional[str] = None
    role: Optional[str] = None
    district_id: Optional[int | str] = None
    upazila_id: Optional[int | str] = None


class GroupSellMemberInvite(BaseModel):
    phone_number: Optional[str] = Field(default=None, min_length=6, max_length=32)
    farmer_id: Optional[UUID] = None
    committed_qty_kg: Decimal = Field(..., max_digits=10, decimal_places=2, gt=0)
    offered_min_price: Decimal = Field(..., max_digits=10, decimal_places=2, ge=0)
    pickup_note: Optional[str] = None

    @model_validator(mode="after")
    def require_phone_or_id(self) -> "GroupSellMemberInvite":
        if not self.phone_number and self.farmer_id is None:
            raise ValueError("Provide phone_number to invite a farmer.")
        return self


class GroupBuyMemberInvite(BaseModel):
    phone_number: Optional[str] = Field(default=None, min_length=6, max_length=32)
    buyer_id: Optional[UUID] = None
    qty_kg: Decimal = Field(..., max_digits=10, decimal_places=2, gt=0)
    offered_max_price: Decimal = Field(..., max_digits=10, decimal_places=2, ge=0)
    pickup_note: Optional[str] = None

    @model_validator(mode="after")
    def require_phone_or_id(self) -> "GroupBuyMemberInvite":
        if not self.phone_number and self.buyer_id is None:
            raise ValueError("Provide phone_number to invite a buyer.")
        return self

# --- Schema (src/schemas/group_buy_sell.py) ---
from typing import Literal

GroupRelationship = Literal[
    "creator",
    "joined",
    "invited",
    "requested",
    "near_upazila",
    "near_district",
]


class GroupDealSummaryOut(BaseModel):
    deal_type: Literal["sell", "buy"]
    group_id: UUID
    listing_id: UUID
    creator_id: UUID
    order_id: Optional[UUID] = None
    max_qty: Optional[Decimal] = None
    cur_qty: Decimal
    price_limit: Decimal
    pickup_mode: str
    pickup_location: Optional[str] = None
    status: str
    my_relationship: GroupRelationship
    created_at: datetime