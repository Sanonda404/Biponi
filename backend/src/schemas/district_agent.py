from datetime import datetime
from decimal import Decimal
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field


ListingModerationDecision = Literal["active", "rejected"]
MessageStatus = Literal["open", "in_progress", "resolved"]


class BilingualName(BaseModel):
    en: str | None = None
    bn: str | None = None


# --- District Agent ---

class DistrictAgentCreate(BaseModel):
    user_id: UUID | None = None
    district_id: int
    name: str = Field(..., min_length=1, max_length=150)
    phone_number: str = Field(..., min_length=5, max_length=30)
    # Optional since migration 014: without it the agent is invited by phone number and linked
    # on their first SMS-verified sign-in.
    firebase_uid: str | None = Field(None, min_length=1, max_length=128)
    is_active: bool = True


class DistrictAgentResponse(BaseModel):
    agent_id: UUID
    user_id: UUID | None = None
    name: str
    phone_number: str
    status: str
    is_active: bool
    district_id: int
    district_name_en: str
    district_name_bn: str
    district: BilingualName
    created_at: datetime
    # Migration 014: invited, has not signed in with their phone number yet.
    awaiting_sign_in: bool = False


# --- Farmer Verification ---

class FarmerSummaryResponse(BaseModel):
    user_id: UUID
    full_name: str
    phone: str
    is_verified: bool
    avg_rating: float | None = None
    upazila_name_en: str | None = None
    upazila_name_bn: str | None = None
    upazila: BilingualName
    union_name_en: str | None = None
    union_name_bn: str | None = None
    union: BilingualName
    district_name_en: str | None = None
    district_name_bn: str | None = None
    district: BilingualName


# --- Pending & Reviewed Listings ---

class ListingReviewRequest(BaseModel):
    status: ListingModerationDecision
    reject_reason: str | None = Field(default=None, max_length=500)


class PendingListingResponse(BaseModel):
    listing_id: UUID
    farmer_id: UUID
    farmer_name: str
    farmer_phone: str
    farmer_is_verified: bool
    farmer_avg_rating: float | None = None
    crop_name_en: str
    crop_name_bn: str
    crop: BilingualName
    union_name_en: str | None = None
    union_name_bn: str | None = None
    union: BilingualName
    upazila_name_en: str | None = None
    upazila_name_bn: str | None = None
    upazila: BilingualName
    district_name_en: str | None = None
    district_name_bn: str | None = None
    district: BilingualName
    quantity_kg: Decimal
    available_qty_kg: Decimal
    asking_price_per_kg: Decimal
    selling_unit: str
    description: str | None = None
    status: str | None = None
    created_at: datetime | None = None
    # The farmer's home district (None for an account without a location) and whether an active
    # agent covers it: the admin review queue shows every district, the agent's only their own.
    district_id: int | None = None
    district_has_active_agent: bool | None = None


class ListingReviewResponse(BaseModel):
    listing_id: UUID
    crop_name_en: str
    crop_name_bn: str
    crop: BilingualName
    farmer_name: str
    status: str
    reject_reason: str | None = None
    reviewed_at: datetime | None = None


# --- Farmer Messages ---

class FarmerMessageCreate(BaseModel):
    subject: str | None = Field(default=None, max_length=200)
    message_text: str = Field(..., min_length=1, max_length=4000)


class FarmerMessageReply(BaseModel):
    reply: str = Field(..., min_length=1, max_length=4000)
    status: MessageStatus = "resolved"


class FarmerMessageResponse(BaseModel):
    message_id: UUID
    farmer_id: UUID
    farmer_name: str
    farmer_phone: str
    agent_name: str | None = None
    district_name_en: str | None = None
    district_name_bn: str | None = None
    district: BilingualName
    upazila_name_en: str | None = None
    upazila_name_bn: str | None = None
    upazila: BilingualName
    subject: str | None = None
    message_text: str
    status: str
    reply: str | None = None
    replied_at: datetime | None = None
    created_at: datetime