"""Group Deals payloads (migration 007).

Request bodies forbid unknown keys: who created a group, who a member is, the group
quantity and the listing price always come from the server, never from the body.
"""

from datetime import datetime
from decimal import Decimal
from enum import Enum
from typing import Annotated, Literal, Optional
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

# Short free text. Surrounding spaces are removed; a blank value is stored as none.
PickupLocation = Annotated[str, StringConstraints(strip_whitespace=True, max_length=300)]
PickupNote = Annotated[str, StringConstraints(strip_whitespace=True, max_length=500)]
Quantity = Annotated[Decimal, Field(max_digits=10, decimal_places=2, gt=0)]
Price = Annotated[Decimal, Field(max_digits=10, decimal_places=2, ge=0)]
# A Bangladeshi mobile number as typed (+8801..., 8801..., 01...; spaces and dashes allowed).
PhoneNumber = Annotated[str, StringConstraints(strip_whitespace=True, min_length=6, max_length=32)]


class _Body(BaseModel):
    model_config = ConfigDict(extra="forbid")


class PickupMode(str, Enum):
    HUB_PICKUP = "hub_pickup"
    SHARED_TRANSPORT = "shared_transport"
    SELLER_PICKUP = "seller_pickup"


class GroupStatus(str, Enum):
    """open: members can join. closed: no new members (the creator can reopen it).
    fulfilled and cancelled are final."""

    OPEN = "open"
    CLOSED = "closed"
    FULFILLED = "fulfilled"
    CANCELLED = "cancelled"


class GroupMemberStatus(str, Enum):
    """invited (by the creator) or requested (by the member) -> joined; declined and
    withdrawn end a membership. Only joined members count towards the group quantity."""

    INVITED = "invited"
    REQUESTED = "requested"
    JOINED = "joined"
    DECLINED = "declined"
    WITHDRAWN = "withdrawn"


class MemberAction(str, Enum):
    """What PATCH .../members/{member_id}/status may set. Who may set what is checked by
    the server (see group_buy_sell_services.MEMBER_TRANSITIONS)."""

    JOINED = "joined"
    DECLINED = "declined"
    WITHDRAWN = "withdrawn"


# --- Group Sell ---

class GroupSellCreate(_Body):
    listing_id: UUID
    max_qty: Optional[Quantity] = None
    min_price: Price
    pickup_mode: PickupMode = PickupMode.HUB_PICKUP
    pickup_location: Optional[PickupLocation] = None


class GroupSellUpdate(_Body):
    status: Optional[GroupStatus] = None
    max_qty: Optional[Quantity] = None
    pickup_mode: Optional[PickupMode] = None
    pickup_location: Optional[PickupLocation] = None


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


class GroupSellMemberRequest(_Body):
    committed_qty_kg: Quantity
    offered_min_price: Price
    pickup_note: Optional[PickupNote] = None


class GroupSellMemberInvite(_Body):
    """Invite a farmer by their phone number (or by id, from "Farmers near you"): exactly one."""

    phone_number: Optional[PhoneNumber] = None
    farmer_id: Optional[UUID] = None
    committed_qty_kg: Quantity
    offered_min_price: Price
    pickup_note: Optional[PickupNote] = None

    @model_validator(mode="after")
    def _one_person(self) -> "GroupSellMemberInvite":
        if (self.phone_number is None) == (self.farmer_id is None):
            raise ValueError("Give the farmer's phone number or choose a farmer near you (one of the two).")
        return self


class GroupSellMemberStatusUpdate(_Body):
    status: MemberAction


class GroupSellMemberOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    group_id: UUID
    farmer_id: UUID
    # Who the member is. Only the group creator sees other people's memberships at all.
    full_name: Optional[str] = None
    phone_number: Optional[str] = None
    committed_qty_kg: Decimal
    offered_min_price: Decimal
    pickup_note: Optional[str] = None
    status: str
    joined_at: datetime


class GroupSellDetailOut(GroupSellOut):
    members: list[GroupSellMemberOut] = []


class GroupSellPreviewOut(BaseModel):
    """What adding one more farmer would do. Computed by the backend; changes nothing.

    The group floor is the highest minimum price among the creator and the joined farmers.
    floor_above_asking warns that the floor would be above the listing's asking price: the
    listing owner decides whether to change that price; it never changes by itself.
    """

    current_group_min: Decimal
    new_group_min: Decimal
    asking_price: Decimal
    floor_above_asking: bool
    current_qty: Decimal
    new_qty: Decimal
    max_qty: Optional[Decimal] = None
    exceeds_max_qty: bool
    pickup_mode: str
    pickup_location: Optional[str] = None


# --- Group Buy ---

class GroupBuyCreate(_Body):
    listing_id: UUID
    initial_qty_kg: Quantity
    max_price: Price
    max_qty: Optional[Quantity] = None
    pickup_mode: PickupMode = PickupMode.HUB_PICKUP
    pickup_location: Optional[PickupLocation] = None


class GroupBuyUpdate(_Body):
    status: Optional[GroupStatus] = None
    order_id: Optional[UUID] = None
    max_qty: Optional[Quantity] = None
    pickup_mode: Optional[PickupMode] = None
    pickup_location: Optional[PickupLocation] = None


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


class GroupBuyMemberRequest(_Body):
    qty_kg: Quantity
    offered_max_price: Price
    pickup_note: Optional[PickupNote] = None


class GroupBuyMemberInvite(_Body):
    """Invite a buyer by their phone number (or by id, from "Buyers near you"): exactly one."""

    phone_number: Optional[PhoneNumber] = None
    buyer_id: Optional[UUID] = None
    qty_kg: Quantity
    offered_max_price: Price
    pickup_note: Optional[PickupNote] = None

    @model_validator(mode="after")
    def _one_person(self) -> "GroupBuyMemberInvite":
        if (self.phone_number is None) == (self.buyer_id is None):
            raise ValueError("Give the buyer's phone number or choose a buyer near you (one of the two).")
        return self


class GroupBuyMemberStatusUpdate(_Body):
    status: MemberAction


class GroupBuyMemberOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    group_id: UUID
    buyer_id: UUID
    full_name: Optional[str] = None
    phone_number: Optional[str] = None
    qty_kg: Decimal
    offered_max_price: Decimal
    pickup_note: Optional[str] = None
    status: str
    joined_at: datetime


class GroupBuyDetailOut(GroupBuyOut):
    members: list[GroupBuyMemberOut] = []


class GroupBuyPreviewOut(BaseModel):
    """What adding one more buyer would do. Computed by the backend; changes nothing.

    The group ceiling is the lowest maximum price among the joined buyers (the creator
    included). order_price_conflict warns that the listing's asking price is above that
    ceiling; nothing changes the listing's price.
    """

    current_group_max: Decimal
    new_group_max: Decimal
    asking_price: Decimal
    order_price_conflict: bool
    current_qty: Decimal
    new_qty: Decimal
    max_qty: Optional[Decimal] = None
    exceeds_max_qty: bool
    exceeds_available: bool
    pickup_mode: str
    pickup_location: Optional[str] = None


# --- A listing owner's own minimum price ---

class ListingPriceLimitUpsert(_Body):
    min_price_per_kg: Price


class ListingPriceLimitOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    listing_id: UUID
    min_price_per_kg: Decimal
    updated_at: datetime


class NearMemberOut(BaseModel):
    """Someone with the caller's role near them, to invite: name and area only, never a phone."""

    user_id: UUID
    full_name: str
    role: str
    district_id: Optional[int] = None
    upazila_id: Optional[int] = None
    # Kept for clients that read it; always empty (people nearby are strangers: invite them by
    # id from this list, or by a phone number you already have).
    phone_number: Optional[str] = None


# ---------------------------------------------------------------------------
# GET /api/group-deals/my: the caller's groups and open groups nearby
# ---------------------------------------------------------------------------
GroupRelationship = Literal["creator", "joined", "invited", "requested", "near_upazila", "near_district"]


class MyGroupsFilter(str, Enum):
    ALL = "all"
    CREATOR = "creator"
    JOINED = "joined"
    INVITED = "invited"
    REQUESTED = "requested"
    NEAR_UPAZILA = "near_upazila"
    NEAR_DISTRICT = "near_district"


class GroupDealSummaryOut(BaseModel):
    deal_type: Literal["sell", "buy"]
    group_id: UUID
    listing_id: UUID
    creator_id: UUID
    order_id: Optional[UUID] = None
    max_qty: Optional[Decimal] = None
    cur_qty: Decimal
    # The creator's minimum (selling groups) or maximum (buying groups) price per kg.
    price_limit: Decimal
    pickup_mode: str
    pickup_location: Optional[str] = None
    status: str
    my_relationship: GroupRelationship
    created_at: datetime
