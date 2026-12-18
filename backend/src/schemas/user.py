from pydantic import BaseModel, Field, ConfigDict
from typing import Any
from pydantic import BaseModel, BeforeValidator, ConfigDict, Field, StringConstraints
from typing import Annotated, Any, Literal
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
from src.schemas.verification import SellerApplicationIn

# Bangladeshi mobile number in E.164 form, as issued by Firebase phone auth.
BD_PHONE_PATTERN = r"^\+8801[3-9]\d{8}$"

# Roles a person may choose for themselves. agent and admin are assigned by staff only.
REGISTRABLE_ROLES = frozenset({UserRole.FARMER, UserRole.BUYER, UserRole.DRIVER})

TrimmedStr = Annotated[str, StringConstraints(strip_whitespace=True)]


def _blank_to_none(value: Any) -> Any:
    if isinstance(value, str):
        return value.strip() or None
    return value


# Optional free text: trimmed, and blank becomes NULL (keeps unique columns such as
# driver_profiles.license_no from colliding on empty strings).
OptionalText = Annotated[str | None, BeforeValidator(_blank_to_none)]
CropName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=60)]


class FirebaseIdentity(BaseModel):
    """Identity taken from a VERIFIED Firebase ID token. Never built from request data."""
    model_config = ConfigDict(frozen=True)

    uid: str = Field(min_length=1, max_length=128)
    phone: str = Field(pattern=BD_PHONE_PATTERN)


class UserCreate(BaseModel):
    """Payload to insert into `users`.

    Built server-side from a verified Firebase identity plus a RegisterRequest; never
    accepted directly from clients.
    """
    role: UserRole
    phone: str = Field(max_length=15, pattern=BD_PHONE_PATTERN)
    firebase_uid: str = Field(max_length=128)
    full_name: str = Field(max_length=120)
    preferred_language: Language | None = Language.BN
    has_smartphone: bool | None = False
    union_id: int | None = None
    upazila_id: int


class User(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    user_id: UUID
    phone: str
    full_name: str
    role: UserRole
    preferred_language: Language | None = None
    has_smartphone: bool | None = None
    union_id: int | None = None
    # NULL on accounts created before migration 007 added users.upazila_id.
    upazila_id: int | None = None
    is_verified: bool | None = None
    avg_rating: Decimal | None = None
    created_at: datetime
    # migration 012: an administrator may suspend an account. The app shows the reason to
    # the account holder; every other request from a suspended account is refused (403).
    account_status: Literal["active", "suspended"] = "active"
    suspension_reason: str | None = None


# --------------------------------------------------------------------------
# Role profiles. *Fields hold the editable columns; *Create adds the owner's
# user_id for database inserts; the read models mirror the table rows.
# --------------------------------------------------------------------------
class FarmerProfileFields(BaseModel):
    """Farmer profile fields a user may set for themselves (no user_id)."""
    model_config = ConfigDict(extra="forbid")

    land_size_decimal: Decimal | None = Field(None, ge=0, max_digits=8, decimal_places=2)
    main_crops: list[CropName] | None = Field(None, max_length=20)
    uses_informal_credit: bool | None = False


class FarmerProfileCreate(FarmerProfileFields):
    """Payload to insert into `farmer_profiles`."""
    user_id: UUID


class FarmerProfile(BaseModel):
    """Row of `farmer_profiles` (PK: user_id)."""
    model_config = ConfigDict(from_attributes=True)

    user_id: UUID
    land_size_decimal: Decimal | None = None
    main_crops: list[str] | None = None
    uses_informal_credit: bool | None = None
    # migration 017 (read-only here; changed through /api/me/verification)
    seller_type: str = "individual"
    farm_name: str | None = None
    farm_type: str | None = None
    verification_status: str = "pending"
    
    model_config = ConfigDict(from_attributes=True)


class BuyerProfileFields(BaseModel):
    """Buyer profile fields a user may set for themselves (no user_id)."""
    model_config = ConfigDict(extra="forbid")

    business_name: OptionalText = Field(None, max_length=150)
    buyer_type: BuyerProfileBuyerType | None = None
    trade_license_no: OptionalText = Field(None, max_length=50)
    delivery_address: OptionalText = Field(None, max_length=500)


class BuyerProfileCreate(BuyerProfileFields):
    """Payload to insert into `buyer_profiles`."""
    user_id: UUID


class BuyerProfile(BaseModel):
    """Row of `buyer_profiles` (PK: user_id)."""
    model_config = ConfigDict(from_attributes=True)

    user_id: UUID
    business_name: str | None = None
    buyer_type: BuyerProfileBuyerType | None = None
    trade_license_no: str | None = None
    delivery_address: str | None = None


class DriverProfileFields(BaseModel):
    """Driver profile fields a user may set for themselves (no user_id)."""
    model_config = ConfigDict(extra="forbid")

    license_no: OptionalText = Field(None, max_length=40)
    vehicle_type: DriverProfileVehicleType | None = None
    vehicle_reg_no: OptionalText = Field(None, max_length=30)
    capacity_kg: Decimal | None = Field(None, ge=0, max_digits=10, decimal_places=2)
    is_available: bool | None = True


class DriverProfileCreate(DriverProfileFields):
    """Payload to insert into `driver_profiles`."""
    user_id: UUID


class DriverProfile(BaseModel):
    """Row of `driver_profiles` (PK: user_id)."""
    model_config = ConfigDict(from_attributes=True)

    user_id: UUID
    license_no: str | None = None
    vehicle_type: DriverProfileVehicleType | None = None
    vehicle_reg_no: str | None = None
    capacity_kg: Decimal | None = None
    is_available: bool | None = None


ProfileFields = FarmerProfileFields | BuyerProfileFields | DriverProfileFields
UserProfile = FarmerProfile | BuyerProfile | DriverProfile


# --------------------------------------------------------------------------
# Authentication API payloads
# --------------------------------------------------------------------------
class _RegistrationBase(BaseModel):
    # Unknown keys (user_id, phone, firebase_uid, is_verified, ...) are rejected.
    model_config = ConfigDict(extra="forbid")

    full_name: TrimmedStr = Field(min_length=2, max_length=120)
    preferred_language: Language = Language.BN
    has_smartphone: bool = True
    union_id: int | None = Field(None, gt=0)
    # Required: the database id of the user's upazila (checked against the union, if any).
    upazila_id: int = Field(gt=0)


class FarmerRegistration(_RegistrationBase):
    role: Literal[UserRole.FARMER]
    profile: FarmerProfileFields = Field(default_factory=FarmerProfileFields)
    # migration 017: individual farmer (the default, nothing more needed) or registered farm
    seller: SellerApplicationIn = Field(default_factory=SellerApplicationIn)


class BuyerRegistration(_RegistrationBase):
    role: Literal[UserRole.BUYER]
    profile: BuyerProfileFields = Field(default_factory=BuyerProfileFields)


class DriverRegistration(_RegistrationBase):
    role: Literal[UserRole.DRIVER]
    profile: DriverProfileFields = Field(default_factory=DriverProfileFields)


# Only farmer, buyer and driver are accepted; any other role fails validation (422).
RegisterRequest = Annotated[
    FarmerRegistration | BuyerRegistration | DriverRegistration,
    Field(discriminator="role"),
]

class Address(BaseModel):
    division_en : str
    division_bn : str
    district_en : str
    district_bn : str
    upazila_en : str
    upazila_bn : str
    union_en : str | None
    union_bn : str | None

class UserUpdate(BaseModel):
    """Fields a user may change on their own account (PATCH /api/auth/me).

    role, phone, firebase_uid, is_verified and avg_rating are deliberately absent;
    sending them is rejected.
    """
    model_config = ConfigDict(extra="forbid")

    full_name: TrimmedStr | None = Field(None, min_length=2, max_length=120)
    preferred_language: Language | None = None
    has_smartphone: bool | None = None
    upazila_id: int | None = Field(None, gt=0)
    union_id: int | None = Field(None, gt=0)


class AuthUserResponse(BaseModel):
    user: User
    profile: UserProfile | None = None
    address : Address | None


class SessionResponse(BaseModel):
    status: Literal["registered", "needs_registration"]
    phone: str
    user: User | None = None
    profile: UserProfile | None = None
    address : Address | None = None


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
