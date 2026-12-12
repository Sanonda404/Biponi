from pydantic import BaseModel, Field, ConfigDict
from typing import Any
from uuid import UUID
from datetime import datetime
from decimal import Decimal
from src.schemas.enums import (
    UserRole,
    Language,
    UserAccessChannel,
    UserStatus,
    BuyerProfileBuyerType,
    DriverProfileVehicleType,
    VerifiedBadgeBadgeType
)
from src.schemas.grography import GeoPoint

class UserCreate(BaseModel):
    """Payload to insert into `users`."""
    role: UserRole
    phone: str = Field(max_length=15, pattern=r"^\+8801[3-9]\d{8}$")
    full_name: str = Field(max_length=120)
    preferred_language: Language | None = Language.BN
    has_smartphone: bool | None = False
    union_id: int | None = None


class User(BaseModel):
    user_id: UUID
    phone: str
    full_name: str
    role: UserRole
    preferred_language: Language | None = None
    has_smartphone: bool | None = None
    union_id: int | None = None
    is_verified: bool | None = None
    avg_rating: Decimal | None = None
    created_at: datetime

class FarmerProfileCreate(BaseModel):
    """Payload to insert into `farmer_profiles`."""
    user_id: UUID
    land_size_decimal: Decimal | None = Field(None, max_digits=8, decimal_places=2)
    main_crops: list[str] | None = None
    uses_informal_credit: bool | None = False


class FarmerProfile(BaseModel):
    """Row of `farmer_profiles` (PK: user_id)."""
    user_id: UUID
    land_size_decimal: Decimal | None = None
    main_crops: list[str] | None = None
    uses_informal_credit: bool | None = None
    
    model_config = ConfigDict(from_attributes=True)

class BuyerProfileCreate(BaseModel):
    """Payload to insert into `buyer_profiles`."""
    user_id: UUID
    business_name: str | None = Field(None, max_length=150)
    buyer_type: BuyerProfileBuyerType | None = None
    trade_license_no: str | None = Field(None, max_length=50)
    delivery_address: str | None = None


class BuyerProfile(BaseModel):
    """Row of `buyer_profiles` (PK: user_id)."""
    user_id: UUID
    business_name: str | None = None
    buyer_type: BuyerProfileBuyerType | None = None
    trade_license_no: str | None = None
    delivery_address: str | None = None

class DriverProfileCreate(BaseModel):
    """Payload to insert into `driver_profiles`."""
    user_id: UUID
    license_no: str | None = Field(None, max_length=40)
    vehicle_type: DriverProfileVehicleType | None = None
    vehicle_reg_no: str | None = Field(None, max_length=30)
    capacity_kg: Decimal | None = Field(None, max_digits=10, decimal_places=2)
    is_available: bool | None = True


class DriverProfile(BaseModel):
    """Row of `driver_profiles` (PK: user_id)."""
    user_id: UUID
    license_no: str | None = None
    vehicle_type: DriverProfileVehicleType | None = None
    vehicle_reg_no: str | None = None
    capacity_kg: Decimal | None = None
    is_available: bool | None = None

class VerifiedBadgeCreate(BaseModel):
    """Payload to insert into `verified_badges`."""
    user_id: UUID
    badge_type: VerifiedBadgeBadgeType | None = None
    issued_by: UUID | None = None
    expires_at: datetime | None = None


class VerifiedBadge(BaseModel):
    """Row of `verified_badges` (PK: badge_id)."""
    badge_id: UUID
    user_id: UUID
    badge_type: VerifiedBadgeBadgeType | None = None
    issued_by: UUID | None = None
    issued_at: datetime | None = None
    expires_at: datetime | None = None

class CollectionPointCreate(BaseModel):
    """Payload to insert into `collection_points`."""
    name: str = Field(max_length=120)
    union_id: int | None = None
    agent_id: UUID | None = None
    location: GeoPoint | None = None
    is_active: bool | None = True


class CollectionPoint(BaseModel):
    """Row of `collection_points` (PK: point_id)."""
    point_id: UUID
    name: str
    union_id: int | None = None
    agent_id: UUID | None = None
    location: Any | None = None
    is_active: bool | None = None