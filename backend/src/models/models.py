from __future__ import annotations

import uuid
from datetime import date, datetime
from decimal import Decimal
from typing import Any, Optional

from geoalchemy2 import Geography, Geometry
from sqlalchemy import (
    ARRAY, CHAR, BigInteger, Boolean, CheckConstraint, Date, DateTime, Enum, ForeignKey,
    Identity, Index, Integer, Numeric, SmallInteger, String, Text, UniqueConstraint, func, text,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from src.core.database import Base
from src.schemas.enums import (
    BuyerProfileBuyerType,
    BuyerSubscriptionStatus,
    ChatMessageMessageType,
    CropAdvisoryDemandLevel,
    CropAdvisorySeason,
    CropCategory,
    CropDefaultUnit,
    CropSupplyStatMetric,
    DeviceTokenPlatform,
    DisputeReason,
    DisputeStatus,
    DriverProfileVehicleType,
    DriverVerificationStatus,
    FeeLedgerFeeType,
    GroupDealDealType,
    GroupDealMemberStatus,
    GroupDealStatus,
    InputItemCategory,
    Language,
    ListingMediaMediaType,
    ListingStatus,
    MarketPriceSource,
    SellingUnit,
    NegotiationThreadStatus,
    NegotiationThreadThreadType,
    NotificationChannel,
    NotificationStatus,
    NotificationType,
    OfferStatus,
    OrderStatus,
    PaymentMethod,
    PaymentType,
    PaymentStatus,
    PriceAlertChannel,
    PriceAlertCondition,
    SampleRequestStatus,
    SmsMessageDirection,
    SmsMessageStatus,
    ThreadParticipantRoleInThread,
    TransportJobStatus,
    TransportOfferStatus,
    UserAccessChannel,
    UserRole,
    UserStatus,
    VerifiedBadgeBadgeType,
    VoiceSessionChannel,
    VoiceSessionStatus,
)


def pg_enum(enum_cls):
    """Store as TEXT (DB has a CHECK constraint); map to/from the Python enum."""
    return Enum(
        enum_cls, native_enum=False, create_constraint=False, validate_strings=True,
        values_callable=lambda e: [m.value for m in e], length=40,
    )


# ==========================================================================
# A. Geography
# ==========================================================================
class Division(Base):
    __tablename__ = "divisions"

    division_id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name_en: Mapped[str] = mapped_column(String(80))
    name_bn: Mapped[str] = mapped_column(String(80))
    geom: Mapped[Optional[Any]] = mapped_column(Geometry(geometry_type='MULTIPOLYGON', srid=4326, spatial_index=False))

class District(Base):
    __tablename__ = "districts"

    district_id: Mapped[int] = mapped_column(Integer, autoincrement=False, primary_key=True)
    division_id: Mapped[int] = mapped_column(Integer, ForeignKey("divisions.division_id", ondelete="RESTRICT"))
    name_en: Mapped[str] = mapped_column(String(80))
    name_bn: Mapped[str] = mapped_column(String(80))
    geom: Mapped[Optional[Any]] = mapped_column(Geometry(geometry_type='MULTIPOLYGON', srid=4326, spatial_index=False))

    # relationships
    division: Mapped["Division"] = relationship(foreign_keys="District.division_id", lazy="raise")

class Upazila(Base):
    __tablename__ = "upazilas"

    upazila_id: Mapped[int] = mapped_column(Integer, autoincrement=False, primary_key=True)
    district_id: Mapped[int] = mapped_column(Integer, ForeignKey("districts.district_id", ondelete="RESTRICT"))
    name_en: Mapped[str] = mapped_column(String(80))
    name_bn: Mapped[str] = mapped_column(String(80))
    geom: Mapped[Optional[Any]] = mapped_column(Geometry(geometry_type='MULTIPOLYGON', srid=4326, spatial_index=False))

    # relationships
    district: Mapped["District"] = relationship(foreign_keys="Upazila.district_id", lazy="raise")

class Union(Base):
    __tablename__ = "unions"

    union_id: Mapped[int] = mapped_column(Integer, autoincrement=False, primary_key=True)
    upazila_id: Mapped[int] = mapped_column(Integer, ForeignKey("upazilas.upazila_id", ondelete="RESTRICT"))
    name_en: Mapped[str] = mapped_column(String(80))
    name_bn: Mapped[str] = mapped_column(String(80))
    geom: Mapped[Optional[Any]] = mapped_column(Geometry(geometry_type='MULTIPOLYGON', srid=4326, spatial_index=False))

    # relationships
    upazila: Mapped["Upazila"] = relationship(foreign_keys="Union.upazila_id", lazy="raise")


# ==========================================================================
# B. Users & Trust
# ==========================================================================
class User(Base):
    __tablename__ = "users"

    __table_args__ = (
        CheckConstraint("avg_rating BETWEEN 0 AND 5", name="ck_users_avg_rating"),
        # migration 012: administrators can suspend an account (records are kept)
        CheckConstraint("account_status IN ('active', 'suspended')", name="ck_users_account_status"),
    )

    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    phone: Mapped[str] = mapped_column(String(15), unique=True)
    # Firebase Authentication UID. NULL for SMS/voice-only users who never signed in with
    # the app. Added by migrations/001_add_firebase_uid_to_users.sql.
    firebase_uid: Mapped[Optional[str]] = mapped_column(String(128), unique=True, index=True)
    full_name: Mapped[str] = mapped_column(String(120))
    role: Mapped[UserRole] = mapped_column(pg_enum(UserRole))
    preferred_language: Mapped[Optional[Language]] = mapped_column(pg_enum(Language), server_default=text("'bn'"))
    # Registration requires it, but accounts older than migration 007 may have none: the
    # column stays NULL-able (migration 007), so the model maps it NULL-able too.
    upazila_id: Mapped[Optional[int]] = mapped_column(Integer, ForeignKey("upazilas.upazila_id", ondelete="SET NULL"), nullable=True)
    has_smartphone: Mapped[Optional[bool]] = mapped_column(Boolean, server_default=text("false"))
    union_id: Mapped[Optional[int]] = mapped_column(Integer, ForeignKey("unions.union_id", ondelete="SET NULL"))
    is_verified: Mapped[Optional[bool]] = mapped_column(Boolean, server_default=text("false"))
    avg_rating: Mapped[Optional[Decimal]] = mapped_column(Numeric(3, 2))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    # migration 012. Staff-managed: never part of a self-service payload.
    account_status: Mapped[str] = mapped_column(String(16), server_default=text("'active'"), default="active", nullable=False)
    suspended_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    suspension_reason: Mapped[Optional[str]] = mapped_column(Text)

    # relationships
    upazila: Mapped[Optional["Upazila"]] = relationship(foreign_keys="User.upazila_id", lazy="raise")
    union: Mapped[Optional["Union"]] = relationship(foreign_keys="User.union_id", lazy="raise")
    farmer_profile: Mapped[Optional["FarmerProfile"]] = relationship(foreign_keys="FarmerProfile.user_id", lazy="raise", uselist=False, back_populates="user", cascade="all, delete-orphan", passive_deletes=True)
    buyer_profile: Mapped[Optional["BuyerProfile"]] = relationship(foreign_keys="BuyerProfile.user_id", lazy="raise", uselist=False, back_populates="user", cascade="all, delete-orphan", passive_deletes=True)
    driver_profile: Mapped[Optional["DriverProfile"]] = relationship(foreign_keys="DriverProfile.user_id", lazy="raise", uselist=False, back_populates="user", cascade="all, delete-orphan", passive_deletes=True)
    verified_badges: Mapped[list["VerifiedBadge"]] = relationship(foreign_keys="VerifiedBadge.user_id", lazy="raise", back_populates="user", cascade="all, delete-orphan", passive_deletes=True)
    thread_participants: Mapped[list["ThreadParticipant"]] = relationship(foreign_keys="ThreadParticipant.user_id", lazy="raise", back_populates="user", cascade="all, delete-orphan", passive_deletes=True)
    buyer_subscriptions: Mapped[list["BuyerSubscription"]] = relationship(foreign_keys="BuyerSubscription.user_id", lazy="raise", back_populates="user", cascade="all, delete-orphan", passive_deletes=True)
    notifications: Mapped[list["Notification"]] = relationship(foreign_keys="Notification.user_id", lazy="raise", back_populates="user", cascade="all, delete-orphan", passive_deletes=True)
    device_tokens: Mapped[list["DeviceToken"]] = relationship(foreign_keys="DeviceToken.user_id", lazy="raise", back_populates="user", cascade="all, delete-orphan", passive_deletes=True)
    price_alerts: Mapped[list["PriceAlert"]] = relationship(foreign_keys="PriceAlert.user_id", lazy="raise", back_populates="user", cascade="all, delete-orphan", passive_deletes=True)

class FarmerProfile(Base):
    __tablename__ = "farmer_profiles"

    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="CASCADE"), primary_key=True)
    land_size_decimal: Mapped[Optional[Decimal]] = mapped_column(Numeric(8, 2))
    main_crops: Mapped[Optional[list[str]]] = mapped_column(ARRAY(Text))
    uses_informal_credit: Mapped[Optional[bool]] = mapped_column(Boolean, server_default=text("false"))
    # migration 017: individual farmer or registered farm, and its district-agent verification.
    # users.is_verified stays the badge flag; it is true exactly when the status is 'verified'.
    seller_type: Mapped[str] = mapped_column(String(12), server_default=text("'individual'"), default="individual", nullable=False)
    farm_name: Mapped[Optional[str]] = mapped_column(String(150))
    farm_type: Mapped[Optional[str]] = mapped_column(String(16))
    farm_type_other: Mapped[Optional[str]] = mapped_column(String(80))
    farm_address: Mapped[Optional[str]] = mapped_column(String(500))
    representative_title: Mapped[Optional[str]] = mapped_column(String(80))
    farming_notes: Mapped[Optional[str]] = mapped_column(String(2000))
    verification_status: Mapped[str] = mapped_column(String(16), server_default=text("'pending'"), default="pending", nullable=False)
    verification_message: Mapped[Optional[str]] = mapped_column(String(1000))
    verification_updated_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    review_district_id: Mapped[Optional[int]] = mapped_column(Integer, ForeignKey("districts.district_id", ondelete="SET NULL"))

    # relationships
    user: Mapped["User"] = relationship(foreign_keys="FarmerProfile.user_id", lazy="raise", back_populates="farmer_profile")

class BuyerProfile(Base):
    __tablename__ = "buyer_profiles"

    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="CASCADE"), primary_key=True)
    business_name: Mapped[Optional[str]] = mapped_column(String(150))
    buyer_type: Mapped[Optional[BuyerProfileBuyerType]] = mapped_column(pg_enum(BuyerProfileBuyerType))
    trade_license_no: Mapped[Optional[str]] = mapped_column(String(50))
    delivery_address: Mapped[Optional[str]] = mapped_column(Text)

    # relationships
    user: Mapped["User"] = relationship(foreign_keys="BuyerProfile.user_id", lazy="raise", back_populates="buyer_profile")

class DriverProfile(Base):
    __tablename__ = "driver_profiles"

    __table_args__ = (
        # migration 004
        CheckConstraint("verification_status IN ('pending', 'verified', 'rejected', 'suspended')",
                        name="ck_driver_profiles_verification_status"),
        CheckConstraint(
            "(last_lat IS NULL) = (last_lng IS NULL) AND (last_lat IS NULL) = (last_located_at IS NULL)"
            " AND (last_lat IS NULL OR last_lat BETWEEN -90 AND 90)"
            " AND (last_lng IS NULL OR last_lng BETWEEN -180 AND 180)",
            name="ck_driver_profiles_last_location"),
    )

    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="CASCADE"), primary_key=True)
    license_no: Mapped[Optional[str]] = mapped_column(String(40), unique=True)
    vehicle_type: Mapped[Optional[DriverProfileVehicleType]] = mapped_column(pg_enum(DriverProfileVehicleType))
    vehicle_reg_no: Mapped[Optional[str]] = mapped_column(String(30), unique=True)
    capacity_kg: Mapped[Optional[Decimal]] = mapped_column(Numeric(10, 2))
    is_available: Mapped[Optional[bool]] = mapped_column(Boolean, server_default=text("true"))
    # migration 004. verification_status is staff-managed: never part of a self-service payload.
    # The last reported position is plain latitude/longitude (a frequently overwritten value,
    # readable without PostGIS); delivery_progress keeps the per-milestone history.
    verification_status: Mapped[DriverVerificationStatus] = mapped_column(
        pg_enum(DriverVerificationStatus), server_default=text("'pending'"), nullable=False)
    verified_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    last_lat: Mapped[Optional[Decimal]] = mapped_column(Numeric(9, 6))
    last_lng: Mapped[Optional[Decimal]] = mapped_column(Numeric(9, 6))
    last_located_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    # migration 012: the reason given with the last verification decision
    verification_note: Mapped[Optional[str]] = mapped_column(Text)

    # relationships
    user: Mapped["User"] = relationship(foreign_keys="DriverProfile.user_id", lazy="raise", back_populates="driver_profile")

class VerifiedBadge(Base):
    __tablename__ = "verified_badges"

    badge_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="CASCADE"))
    badge_type: Mapped[Optional[VerifiedBadgeBadgeType]] = mapped_column(pg_enum(VerifiedBadgeBadgeType))
    issued_by: Mapped[Optional[uuid.UUID]] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="SET NULL"))
    issued_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), server_default=func.now())
    expires_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))

    # relationships
    user: Mapped["User"] = relationship(foreign_keys="VerifiedBadge.user_id", lazy="raise", back_populates="verified_badges")
    issued_by_user: Mapped[Optional["User"]] = relationship(foreign_keys="VerifiedBadge.issued_by", lazy="raise")

class CollectionPoint(Base):
    __tablename__ = "collection_points"

    point_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    name: Mapped[str] = mapped_column(String(120))
    union_id: Mapped[Optional[int]] = mapped_column(Integer, ForeignKey("unions.union_id", ondelete="SET NULL"))
    agent_id: Mapped[Optional[uuid.UUID]] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="SET NULL"))
    location: Mapped[Optional[Any]] = mapped_column(Geography(geometry_type='POINT', srid=4326, spatial_index=False))
    is_active: Mapped[Optional[bool]] = mapped_column(Boolean, server_default=text("true"))

    # relationships
    union: Mapped[Optional["Union"]] = relationship(foreign_keys="CollectionPoint.union_id", lazy="raise")
    agent: Mapped[Optional["User"]] = relationship(foreign_keys="CollectionPoint.agent_id", lazy="raise")


# ==========================================================================
# C. Crop Catalog
# ==========================================================================
class Crop(Base):
    __tablename__ = "crops"

    __table_args__ = (
        CheckConstraint("season_start_month BETWEEN 1 AND 12", name="ck_crops_season_start_month"),
        CheckConstraint("season_end_month BETWEEN 1 AND 12", name="ck_crops_season_end_month"),
    )

    crop_id: Mapped[int] = mapped_column(Integer, Identity(always=True), primary_key=True)
    name_en: Mapped[str] = mapped_column(String(80))
    name_bn: Mapped[str] = mapped_column(String(80))
    category: Mapped[Optional[CropCategory]] = mapped_column(pg_enum(CropCategory))
    default_unit: Mapped[Optional[CropDefaultUnit]] = mapped_column(pg_enum(CropDefaultUnit))
    season_start_month: Mapped[Optional[int]] = mapped_column(SmallInteger)
    season_end_month: Mapped[Optional[int]] = mapped_column(SmallInteger)
    perishability_days: Mapped[Optional[int]] = mapped_column(SmallInteger)

class InputItem(Base):
    __tablename__ = "input_items"

    input_id: Mapped[int] = mapped_column(Integer, Identity(always=True), primary_key=True)
    name_en: Mapped[str] = mapped_column(String(100))
    name_bn: Mapped[Optional[str]] = mapped_column(String(100))
    category: Mapped[Optional[InputItemCategory]] = mapped_column(pg_enum(InputItemCategory))
    unit: Mapped[Optional[str]] = mapped_column(String(20))


# ==========================================================================
# D. Listings & Samples
# ==========================================================================
class Listing(Base):
    __tablename__ = "listings"

    __table_args__ = (
        Index("ix_listings_farmer", "farmer_id"),  # migration 002
        CheckConstraint("quantity_kg > 0", name="ck_listings_quantity_kg"),
        CheckConstraint("available_qty_kg >= 0", name="ck_listings_available_qty_kg"),
        CheckConstraint("asking_price_per_kg >= 0", name="ck_listings_asking_price_per_kg"),
        CheckConstraint("available_qty_kg IS NULL OR available_qty_kg <= quantity_kg", name="ck_listings_available_le_quantity"),
        # migration 003 (it also adds ck_listings_piece_whole_numbers, PostgreSQL only)
        CheckConstraint("description IS NULL OR char_length(description) BETWEEN 1 AND 2000", name="ck_listings_description_length"),
        CheckConstraint("selling_unit IN ('kg', 'piece')", name="ck_listings_selling_unit"),
        # migration 011: the district agent's listing review
        CheckConstraint("reject_reason IS NULL OR char_length(reject_reason) BETWEEN 1 AND 1000",
                        name="ck_listings_reject_reason"),
        # migration 016 (PostgreSQL also checks it is a JSON object of at most 2000 bytes)
        Index("ix_listings_pending_review", text("created_at DESC"),
              postgresql_where=text("status = 'pending_review'"), sqlite_where=text("status = 'pending_review'")),
    )

    listing_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    farmer_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="RESTRICT"))
    crop_id: Mapped[int] = mapped_column(Integer, ForeignKey("crops.crop_id", ondelete="RESTRICT"))
    union_id: Mapped[Optional[int]] = mapped_column(Integer, ForeignKey("unions.union_id", ondelete="SET NULL"))
    collection_point_id: Mapped[Optional[uuid.UUID]] = mapped_column(UUID(as_uuid=True), ForeignKey("collection_points.point_id", ondelete="SET NULL"))
    quantity_kg: Mapped[Decimal] = mapped_column(Numeric(10, 2))
    available_qty_kg: Mapped[Decimal] = mapped_column(Numeric(10, 2))
    asking_price_per_kg: Mapped[Decimal] = mapped_column(Numeric(10, 2))
    harvest_date: Mapped[Optional[date]] = mapped_column(Date)
    available_from: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    expires_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    status: Mapped[Optional[ListingStatus]] = mapped_column(pg_enum(ListingStatus), server_default=text("'pending_review'"))
    reject_reason: Mapped[Optional[str]] = mapped_column(Text)
    reviewed_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    # migration 012: who decided the review (an administrator, or a district agent)
    reviewed_by: Mapped[Optional[uuid.UUID]] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="SET NULL"))
    reviewed_by_agent: Mapped[Optional[uuid.UUID]] = mapped_column(UUID(as_uuid=True), ForeignKey("district_agents.agent_id", ondelete="SET NULL"))
    created_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), server_default=func.now())
    # migration 003. The *_kg amount columns hold amounts in this unit; it never changes.
    description: Mapped[Optional[str]] = mapped_column(Text)
    selling_unit: Mapped[SellingUnit] = mapped_column(pg_enum(SellingUnit), server_default=text("'kg'"), default=SellingUnit.KG)
    # migration 016: the facts a fish, meat or egg post needs (keys per product group, see
    # src/core/products.py); NULL for crops.
    product_details: Mapped[Optional[dict[str, Any]]] = mapped_column(JSONB(none_as_null=True))  # None is SQL NULL

    # relationships
    farmer: Mapped["User"] = relationship(foreign_keys="Listing.farmer_id", lazy="raise")
    crop: Mapped["Crop"] = relationship(foreign_keys="Listing.crop_id", lazy="raise")
    union: Mapped[Optional["Union"]] = relationship(foreign_keys="Listing.union_id", lazy="raise")
    collection_point: Mapped[Optional["CollectionPoint"]] = relationship(foreign_keys="Listing.collection_point_id", lazy="raise")
    listing_media: Mapped[list["ListingMedia"]] = relationship(foreign_keys="ListingMedia.listing_id", lazy="raise", back_populates="listing", cascade="all, delete-orphan", passive_deletes=True)
    sample_requests: Mapped[list["SampleRequest"]] = relationship(foreign_keys="SampleRequest.listing_id", lazy="raise", back_populates="listing", cascade="all, delete-orphan", passive_deletes=True)

class ListingMedia(Base):
    __tablename__ = "listing_media"

    __table_args__ = (  # migration 003
        CheckConstraint("content_type IS NULL OR content_type IN ('image/jpeg', 'image/png', 'image/webp')", name="ck_listing_media_content_type"),
        CheckConstraint("byte_size IS NULL OR byte_size BETWEEN 1 AND 5242880", name="ck_listing_media_byte_size"),
        CheckConstraint("position BETWEEN 0 AND 99", name="ck_listing_media_position"),
        Index("ux_listing_media_storage_path", "storage_path", unique=True,
              postgresql_where=text("storage_path IS NOT NULL"), sqlite_where=text("storage_path IS NOT NULL")),
        Index("ux_listing_media_listing_sha256", "listing_id", "content_sha256", unique=True,
              postgresql_where=text("content_sha256 IS NOT NULL"), sqlite_where=text("content_sha256 IS NOT NULL")),
        Index("ix_listing_media_listing_position", "listing_id", "position", "created_at"),
    )

    media_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    listing_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("listings.listing_id", ondelete="CASCADE"))
    storage_url: Mapped[str] = mapped_column(Text)
    media_type: Mapped[Optional[ListingMediaMediaType]] = mapped_column(pg_enum(ListingMediaMediaType))
    # migration 003: where the file is in Supabase Storage and what it is (NULL on older rows)
    storage_path: Mapped[Optional[str]] = mapped_column(Text)
    content_type: Mapped[Optional[str]] = mapped_column(String(40))
    byte_size: Mapped[Optional[int]] = mapped_column(Integer)
    content_sha256: Mapped[Optional[str]] = mapped_column(String(64))
    position: Mapped[int] = mapped_column(SmallInteger, server_default=text("0"), default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    # relationships
    listing: Mapped["Listing"] = relationship(foreign_keys="ListingMedia.listing_id", lazy="raise", back_populates="listing_media")

class SampleRequest(Base):
    __tablename__ = "sample_requests"

    __table_args__ = (
        CheckConstraint("quantity_kg > 0", name="ck_sample_requests_quantity_kg"),
        # migration 002
        Index("ux_sample_requests_one_outstanding", "listing_id", "buyer_id", unique=True,
              postgresql_where=text("status IN ('requested', 'approved', 'shipped')"),
              sqlite_where=text("status IN ('requested', 'approved', 'shipped')")),
        Index("ix_sample_requests_buyer", "buyer_id", text("requested_at DESC")),
        CheckConstraint("request_note IS NULL OR char_length(request_note) BETWEEN 1 AND 500", name="ck_sample_requests_request_note_length"),
    )

    sample_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    listing_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("listings.listing_id", ondelete="CASCADE"))
    buyer_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="RESTRICT"))
    quantity_kg: Mapped[Optional[Decimal]] = mapped_column(Numeric(6, 2))
    status: Mapped[Optional[SampleRequestStatus]] = mapped_column(pg_enum(SampleRequestStatus), server_default=text("'requested'"))
    feedback: Mapped[Optional[str]] = mapped_column(Text)
    requested_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), server_default=func.now())
    delivered_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    request_note: Mapped[Optional[str]] = mapped_column(Text)  # migration 002

    # relationships
    listing: Mapped["Listing"] = relationship(foreign_keys="SampleRequest.listing_id", lazy="raise", back_populates="sample_requests")
    buyer: Mapped["User"] = relationship(foreign_keys="SampleRequest.buyer_id", lazy="raise")


# ==========================================================================
# E. Negotiation (Structured Offers + Chat)
# ==========================================================================
class NegotiationThread(Base):
    __tablename__ = "negotiation_threads"

    __table_args__ = (
        CheckConstraint("(thread_type = 'trade' AND listing_id IS NOT NULL) OR (thread_type = 'transport' AND order_id IS NOT NULL)", name="ck_negotiation_threads_thread_target"),
        # migration 002
        Index("ux_threads_one_open_trade_per_buyer", "listing_id", "started_by", unique=True,
              postgresql_where=text("thread_type = 'trade' AND status = 'open'"),
              sqlite_where=text("thread_type = 'trade' AND status = 'open'")),
        Index("ix_negotiation_threads_listing", "listing_id"),
    )

    thread_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    thread_type: Mapped[NegotiationThreadThreadType] = mapped_column(pg_enum(NegotiationThreadThreadType))
    listing_id: Mapped[Optional[uuid.UUID]] = mapped_column(UUID(as_uuid=True), ForeignKey("listings.listing_id", ondelete="SET NULL"))
    order_id: Mapped[Optional[uuid.UUID]] = mapped_column(UUID(as_uuid=True), ForeignKey("orders.order_id", ondelete="SET NULL"))
    started_by: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="RESTRICT"))
    status: Mapped[Optional[NegotiationThreadStatus]] = mapped_column(pg_enum(NegotiationThreadStatus), server_default=text("'open'"))
    created_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), server_default=func.now())

    # relationships
    listing: Mapped[Optional["Listing"]] = relationship(foreign_keys="NegotiationThread.listing_id", lazy="raise")
    order: Mapped[Optional["Order"]] = relationship(foreign_keys="NegotiationThread.order_id", lazy="raise")
    started_by_user: Mapped["User"] = relationship(foreign_keys="NegotiationThread.started_by", lazy="raise")
    thread_participants: Mapped[list["ThreadParticipant"]] = relationship(foreign_keys="ThreadParticipant.thread_id", lazy="raise", back_populates="thread", cascade="all, delete-orphan", passive_deletes=True)
    offers: Mapped[list["Offer"]] = relationship(foreign_keys="Offer.thread_id", lazy="raise", back_populates="thread", cascade="all, delete-orphan", passive_deletes=True)
    chat_messages: Mapped[list["ChatMessage"]] = relationship(foreign_keys="ChatMessage.thread_id", lazy="raise", back_populates="thread", cascade="all, delete-orphan", passive_deletes=True)

class ThreadParticipant(Base):
    __tablename__ = "thread_participants"

    __table_args__ = (
        Index("ix_thread_participants_user", "user_id"),  # migration 002
    )

    thread_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("negotiation_threads.thread_id", ondelete="CASCADE"), primary_key=True)
    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="CASCADE"), primary_key=True)
    role_in_thread: Mapped[Optional[ThreadParticipantRoleInThread]] = mapped_column(pg_enum(ThreadParticipantRoleInThread))

    # relationships
    thread: Mapped["NegotiationThread"] = relationship(foreign_keys="ThreadParticipant.thread_id", lazy="raise", back_populates="thread_participants")
    user: Mapped["User"] = relationship(foreign_keys="ThreadParticipant.user_id", lazy="raise", back_populates="thread_participants")

class Offer(Base):
    __tablename__ = "offers"

    __table_args__ = (
        CheckConstraint("price_per_kg >= 0", name="ck_offers_price_per_kg"),
        CheckConstraint("quantity_kg > 0", name="ck_offers_quantity_kg"),
        CheckConstraint("transport_fare >= 0", name="ck_offers_transport_fare"),
        # migration 002
        Index("ux_offers_one_pending_per_thread", "thread_id", unique=True,
              postgresql_where=text("status = 'pending'"), sqlite_where=text("status = 'pending'")),
        Index("ix_offers_thread_created", "thread_id", "created_at"),
    )

    offer_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    thread_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("negotiation_threads.thread_id", ondelete="CASCADE"))
    proposed_by: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="RESTRICT"))
    parent_offer_id: Mapped[Optional[uuid.UUID]] = mapped_column(UUID(as_uuid=True), ForeignKey("offers.offer_id", ondelete="SET NULL"))
    price_per_kg: Mapped[Optional[Decimal]] = mapped_column(Numeric(10, 2))
    quantity_kg: Mapped[Optional[Decimal]] = mapped_column(Numeric(10, 2))
    transport_fare: Mapped[Optional[Decimal]] = mapped_column(Numeric(10, 2))
    delivery_terms: Mapped[Optional[str]] = mapped_column(Text)
    delivery_date: Mapped[Optional[date]] = mapped_column(Date)
    status: Mapped[Optional[OfferStatus]] = mapped_column(pg_enum(OfferStatus), server_default=text("'pending'"))
    created_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), server_default=func.now())
    expires_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    # migration 012: the agreed payment arrangement (see PaymentTerms). NULL = none agreed.
    payment_terms: Mapped[Optional[str]] = mapped_column(String(24))
    advance_amount: Mapped[Optional[Decimal]] = mapped_column(Numeric(12, 2))
    balance_due_date: Mapped[Optional[date]] = mapped_column(Date)

    # relationships
    thread: Mapped["NegotiationThread"] = relationship(foreign_keys="Offer.thread_id", lazy="raise", back_populates="offers")
    proposed_by_user: Mapped["User"] = relationship(foreign_keys="Offer.proposed_by", lazy="raise")
    parent_offer: Mapped[Optional["Offer"]] = relationship(foreign_keys="Offer.parent_offer_id", lazy="raise", remote_side="Offer.offer_id")

class ChatMessage(Base):
    __tablename__ = "chat_messages"

    __table_args__ = (
        Index("ix_chat_messages_thread_sent", "thread_id", "sent_at"),  # migration 002
        Index("ix_chat_messages_media_asset", "media_asset_id", postgresql_where=text("media_asset_id IS NOT NULL")),  # 013
        Index("ux_chat_messages_sender_client", "sender_id", "client_message_id", unique=True,
              postgresql_where=text("client_message_id IS NOT NULL")),  # 013
    )

    message_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    thread_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("negotiation_threads.thread_id", ondelete="CASCADE"))
    sender_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="RESTRICT"))
    message_type: Mapped[Optional[ChatMessageMessageType]] = mapped_column(pg_enum(ChatMessageMessageType))
    body: Mapped[Optional[str]] = mapped_column(Text)
    voice_url: Mapped[Optional[str]] = mapped_column(Text)
    offer_id: Mapped[Optional[uuid.UUID]] = mapped_column(UUID(as_uuid=True), ForeignKey("offers.offer_id", ondelete="SET NULL"))
    sent_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), server_default=func.now())
    read_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    # migration 013: a photo, video or voice message, the sender's id for one send, and removal
    media_asset_id: Mapped[Optional[uuid.UUID]] = mapped_column(UUID(as_uuid=True), ForeignKey("media_assets.asset_id", ondelete="SET NULL"))
    client_message_id: Mapped[Optional[uuid.UUID]] = mapped_column(UUID(as_uuid=True))
    deleted_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))

    # relationships
    thread: Mapped["NegotiationThread"] = relationship(foreign_keys="ChatMessage.thread_id", lazy="raise", back_populates="chat_messages")
    sender: Mapped["User"] = relationship(foreign_keys="ChatMessage.sender_id", lazy="raise")
    offer: Mapped[Optional["Offer"]] = relationship(foreign_keys="ChatMessage.offer_id", lazy="raise")


# ==========================================================================
# F. Group Buying / Selling
# ==========================================================================
# Legacy pooling tables from 000. Nothing writes them any more (Group Deals use the tables
# below, migration 007), but orders.group_deal_id and fee_ledger.group_deal_id still point
# at group_deals, so they stay mapped and their rows are kept.
class GroupDeal(Base):
    __tablename__ = "group_deals"

    __table_args__ = (
        CheckConstraint("target_qty > 0", name="ck_group_deals_target_qty"),
        CheckConstraint("num_nonnulls(crop_id, input_id) = 1", name="ck_group_deals_crop_xor_input"),
    )

    group_deal_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    deal_type: Mapped[Optional[GroupDealDealType]] = mapped_column(pg_enum(GroupDealDealType))
    crop_id: Mapped[Optional[int]] = mapped_column(Integer, ForeignKey("crops.crop_id", ondelete="SET NULL"))
    input_id: Mapped[Optional[int]] = mapped_column(Integer, ForeignKey("input_items.input_id", ondelete="SET NULL"))
    created_by: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="RESTRICT"))
    district_id: Mapped[Optional[int]] = mapped_column(Integer, ForeignKey("districts.district_id", ondelete="SET NULL"))
    target_qty: Mapped[Optional[Decimal]] = mapped_column(Numeric(12, 2))
    current_qty: Mapped[Optional[Decimal]] = mapped_column(Numeric(12, 2))
    unit_price: Mapped[Optional[Decimal]] = mapped_column(Numeric(10, 2))
    deadline: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    status: Mapped[Optional[GroupDealStatus]] = mapped_column(pg_enum(GroupDealStatus), server_default=text("'forming'"))


class GroupDealMember(Base):
    __tablename__ = "group_deal_members"

    __table_args__ = (
        CheckConstraint("committed_qty > 0", name="ck_group_deal_members_committed_qty"),
    )

    group_deal_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("group_deals.group_deal_id", ondelete="CASCADE"), primary_key=True)
    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="CASCADE"), primary_key=True)
    committed_qty: Mapped[Optional[Decimal]] = mapped_column(Numeric(10, 2))
    status: Mapped[Optional[GroupDealMemberStatus]] = mapped_column(pg_enum(GroupDealMemberStatus), server_default=text("'joined'"))
    joined_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), server_default=func.now())


# Group Deals (migration 007). A selling group pools other farmers' produce behind one
# farmer's own listing; a buying group pools buyers' demand for another farmer's listing.
# cur_qty is kept by the backend as the sum of JOINED members, inside the same locked
# transaction that changes a member. Nothing here ever changes a listing's price.
GROUP_STATUSES = "'open', 'closed', 'fulfilled', 'cancelled'"
GROUP_MEMBER_STATUSES = "'invited', 'requested', 'joined', 'declined', 'withdrawn'"
PICKUP_MODES = "'hub_pickup', 'shared_transport', 'seller_pickup'"


class GroupSell(Base):
    __tablename__ = "group_sell"

    __table_args__ = (
        CheckConstraint("max_qty IS NULL OR max_qty > 0", name="ck_group_sell_max_qty"),
        CheckConstraint("cur_qty >= 0", name="ck_group_sell_cur_qty"),
        CheckConstraint("min_price >= 0", name="ck_group_sell_min_price"),
        CheckConstraint(f"pickup_mode IN ({PICKUP_MODES})", name="ck_group_sell_pickup_mode"),
        CheckConstraint("pickup_location IS NULL OR char_length(pickup_location) <= 300", name="ck_group_sell_pickup_location"),
        CheckConstraint(f"status IN ({GROUP_STATUSES})", name="ck_group_sell_status"),
        Index("ix_group_sell_status_created", "status", text("created_at DESC")),
        Index("ix_group_sell_creator", "creator_id"),
    )

    group_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    listing_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("listings.listing_id", ondelete="CASCADE"), unique=True)
    creator_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="RESTRICT"))
    max_qty: Mapped[Optional[Decimal]] = mapped_column(Numeric(10, 2))
    cur_qty: Mapped[Decimal] = mapped_column(Numeric(10, 2), server_default=text("0"))
    min_price: Mapped[Decimal] = mapped_column(Numeric(10, 2))
    pickup_mode: Mapped[str] = mapped_column(Text, server_default=text("'hub_pickup'"))
    pickup_location: Mapped[Optional[str]] = mapped_column(Text)
    status: Mapped[str] = mapped_column(Text, server_default=text("'open'"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class GroupSellMember(Base):
    __tablename__ = "group_sell_members"

    __table_args__ = (
        CheckConstraint("committed_qty_kg > 0", name="ck_group_sell_members_committed_qty_kg"),
        CheckConstraint("offered_min_price >= 0", name="ck_group_sell_members_offered_min_price"),
        CheckConstraint("pickup_note IS NULL OR char_length(pickup_note) <= 500", name="ck_group_sell_members_pickup_note"),
        CheckConstraint(f"status IN ({GROUP_MEMBER_STATUSES})", name="ck_group_sell_members_status"),
        Index("ix_group_sell_members_farmer", "farmer_id"),
    )

    group_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("group_sell.group_id", ondelete="CASCADE"), primary_key=True)
    farmer_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="RESTRICT"), primary_key=True)
    committed_qty_kg: Mapped[Decimal] = mapped_column(Numeric(10, 2))
    offered_min_price: Mapped[Decimal] = mapped_column(Numeric(10, 2))
    pickup_note: Mapped[Optional[str]] = mapped_column(Text)
    status: Mapped[str] = mapped_column(Text, server_default=text("'requested'"))
    joined_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class GroupBuy(Base):
    __tablename__ = "group_buy"

    __table_args__ = (
        CheckConstraint("max_qty IS NULL OR max_qty > 0", name="ck_group_buy_max_qty"),
        CheckConstraint("cur_qty >= 0", name="ck_group_buy_cur_qty"),
        CheckConstraint("max_price >= 0", name="ck_group_buy_max_price"),
        CheckConstraint(f"pickup_mode IN ({PICKUP_MODES})", name="ck_group_buy_pickup_mode"),
        CheckConstraint("pickup_location IS NULL OR char_length(pickup_location) <= 300", name="ck_group_buy_pickup_location"),
        CheckConstraint(f"status IN ({GROUP_STATUSES})", name="ck_group_buy_status"),
        Index("ix_group_buy_listing", "listing_id"),
        Index("ix_group_buy_status_created", "status", text("created_at DESC")),
        Index("ix_group_buy_creator", "creator_id"),
    )

    group_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    listing_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("listings.listing_id", ondelete="CASCADE"))
    creator_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="RESTRICT"))
    order_id: Mapped[Optional[uuid.UUID]] = mapped_column(UUID(as_uuid=True), ForeignKey("orders.order_id", ondelete="SET NULL"), unique=True)
    max_qty: Mapped[Optional[Decimal]] = mapped_column(Numeric(10, 2))
    cur_qty: Mapped[Decimal] = mapped_column(Numeric(10, 2), server_default=text("0"))
    max_price: Mapped[Decimal] = mapped_column(Numeric(10, 2))
    pickup_mode: Mapped[str] = mapped_column(Text, server_default=text("'hub_pickup'"))
    pickup_location: Mapped[Optional[str]] = mapped_column(Text)
    status: Mapped[str] = mapped_column(Text, server_default=text("'open'"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class GroupBuyMember(Base):
    __tablename__ = "group_buy_members"

    __table_args__ = (
        CheckConstraint("qty_kg > 0", name="ck_group_buy_members_qty_kg"),
        CheckConstraint("offered_max_price >= 0", name="ck_group_buy_members_offered_max_price"),
        CheckConstraint("pickup_note IS NULL OR char_length(pickup_note) <= 500", name="ck_group_buy_members_pickup_note"),
        CheckConstraint(f"status IN ({GROUP_MEMBER_STATUSES})", name="ck_group_buy_members_status"),
        Index("ix_group_buy_members_buyer", "buyer_id"),
    )

    group_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("group_buy.group_id", ondelete="CASCADE"), primary_key=True)
    buyer_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="RESTRICT"), primary_key=True)
    qty_kg: Mapped[Decimal] = mapped_column(Numeric(10, 2))
    offered_max_price: Mapped[Decimal] = mapped_column(Numeric(10, 2))
    pickup_note: Mapped[Optional[str]] = mapped_column(Text)
    status: Mapped[str] = mapped_column(Text, server_default=text("'requested'"))
    joined_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class ListingPriceLimit(Base):
    """The listing owner's own minimum price per kg (migration 007). Only that farmer sets it;
    it never changes the listing's asking price."""

    __tablename__ = "listing_price_limits"

    __table_args__ = (
        CheckConstraint("min_price_per_kg >= 0", name="ck_listing_price_limits_min_price_per_kg"),
    )

    listing_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("listings.listing_id", ondelete="CASCADE"), primary_key=True)
    min_price_per_kg: Mapped[Decimal] = mapped_column(Numeric(10, 2))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


# ==========================================================================
# G. Orders & Transport
# ==========================================================================
class Order(Base):
    __tablename__ = "orders"

    __table_args__ = (
        CheckConstraint("quantity_kg > 0", name="ck_orders_quantity_kg"),
        CheckConstraint("price_per_kg >= 0", name="ck_orders_price_per_kg"),
        CheckConstraint("total_amount >= 0", name="ck_orders_total_amount"),
        CheckConstraint("buyer_id <> farmer_id", name="ck_orders_buyer_ne_farmer"),
        # migration 002
        CheckConstraint("cancellation_reason IS NULL OR char_length(cancellation_reason) BETWEEN 3 AND 500", name="ck_orders_cancellation_reason_length"),
        CheckConstraint("(status = 'cancelled') = (cancelled_at IS NOT NULL)", name="ck_orders_cancelled_at_matches_status"),
        Index("ux_orders_one_per_accepted_offer", "accepted_offer_id", unique=True,
              postgresql_where=text("accepted_offer_id IS NOT NULL"), sqlite_where=text("accepted_offer_id IS NOT NULL")),
        Index("ix_orders_buyer_confirmed", "buyer_id", text("confirmed_at DESC")),
        Index("ix_orders_farmer_confirmed", "farmer_id", text("confirmed_at DESC")),
        Index("ix_orders_listing", "listing_id"),
        # migration 010: an order comes from a listing or from a buy-request bid
        CheckConstraint("listing_id IS NOT NULL OR bid_id IS NOT NULL", name="ck_orders_listing_or_bid"),
    )

    order_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    farmer_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="RESTRICT"))
    buyer_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="RESTRICT"))
    accepted_offer_id: Mapped[Optional[uuid.UUID]] = mapped_column(UUID(as_uuid=True), ForeignKey("offers.offer_id", ondelete="SET NULL"))
    group_deal_id: Mapped[Optional[uuid.UUID]] = mapped_column(UUID(as_uuid=True), ForeignKey("group_deals.group_deal_id", ondelete="SET NULL"))
    is_sample_order: Mapped[Optional[bool]] = mapped_column(Boolean, server_default=text("false"))
    quantity_kg: Mapped[Optional[Decimal]] = mapped_column(Numeric(10, 2))
    price_per_kg: Mapped[Optional[Decimal]] = mapped_column(Numeric(10, 2))
    total_amount: Mapped[Optional[Decimal]] = mapped_column(Numeric(12, 2))
    delivery_address: Mapped[Optional[str]] = mapped_column(Text)
    delivery_location: Mapped[Optional[Any]] = mapped_column(Geography(geometry_type='POINT', srid=4326, spatial_index=False))
    status: Mapped[Optional[OrderStatus]] = mapped_column(pg_enum(OrderStatus), server_default=text("'confirmed'"))
    confirmed_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), server_default=func.now())
    completed_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    # migration 002
    cancelled_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    cancelled_by: Mapped[Optional[uuid.UUID]] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="RESTRICT"))
    cancellation_reason: Mapped[Optional[str]] = mapped_column(Text)
    # migration 012: the agreed payment arrangement (see PaymentTerms). NULL = none agreed.
    payment_terms: Mapped[Optional[str]] = mapped_column(String(24))
    advance_amount: Mapped[Optional[Decimal]] = mapped_column(Numeric(12, 2))
    balance_due_date: Mapped[Optional[date]] = mapped_column(Date)

    # relationships
    listing: Mapped["Listing"] = relationship(foreign_keys="Order.listing_id", lazy="raise")
    farmer: Mapped["User"] = relationship(foreign_keys="Order.farmer_id", lazy="raise")
    buyer: Mapped["User"] = relationship(foreign_keys="Order.buyer_id", lazy="raise")
    accepted_offer: Mapped[Optional["Offer"]] = relationship(foreign_keys="Order.accepted_offer_id", lazy="raise")
    
    listing_id: Mapped[Optional[uuid.UUID]] = mapped_column(
        UUID(as_uuid=True), ForeignKey("listings.listing_id", ondelete="RESTRICT"), nullable=True
    )
    bid_id: Mapped[Optional[uuid.UUID]] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("bids.bid_id", ondelete="RESTRICT"),
        nullable=True,
        unique=True,
    )

class TransportJob(Base):
    __tablename__ = "transport_jobs"

    __table_args__ = (
        CheckConstraint("load_fill_pct BETWEEN 0 AND 100", name="ck_transport_jobs_load_fill_pct"),
        # migration 004
        CheckConstraint("required_vehicle_type IS NULL OR required_vehicle_type IN ('pickup', 'mini_truck', 'truck', 'van')",
                        name="ck_transport_jobs_required_vehicle_type"),
        CheckConstraint("pickup_date IS NULL OR expected_delivery_date IS NULL OR pickup_date <= expected_delivery_date",
                        name="ck_transport_jobs_dates"),
        CheckConstraint("conditions IS NULL OR char_length(conditions) BETWEEN 1 AND 500",
                        name="ck_transport_jobs_conditions_length"),
        CheckConstraint("cancellation_reason IS NULL OR char_length(cancellation_reason) BETWEEN 3 AND 500",
                        name="ck_transport_jobs_cancellation_reason_length"),
        CheckConstraint("total_load_kg IS NULL OR total_load_kg > 0", name="ck_transport_jobs_load_positive"),
        CheckConstraint("(status = 'cancelled') = (cancelled_at IS NOT NULL)",
                        name="ck_transport_jobs_cancelled_at_matches_status"),
        Index("ix_transport_jobs_status_created", "status", text("created_at DESC")),
        Index("ix_transport_jobs_driver_status", "driver_id", "status"),
        Index("ix_transport_jobs_requested_by", "requested_by", text("created_at DESC")),
    )

    job_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    driver_id: Mapped[Optional[uuid.UUID]] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="SET NULL"))
    agreed_fare: Mapped[Optional[Decimal]] = mapped_column(Numeric(10, 2))
    total_load_kg: Mapped[Optional[Decimal]] = mapped_column(Numeric(10, 2))
    load_fill_pct: Mapped[Optional[Decimal]] = mapped_column(Numeric(5, 2))
    route_geom: Mapped[Optional[Any]] = mapped_column(Geography(geometry_type='LINESTRING', srid=4326, spatial_index=False))
    scheduled_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    status: Mapped[Optional[TransportJobStatus]] = mapped_column(pg_enum(TransportJobStatus), server_default=text("'open'"))
    # migration 004
    requested_by: Mapped[Optional[uuid.UUID]] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="RESTRICT"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    pickup_date: Mapped[Optional[date]] = mapped_column(Date)
    expected_delivery_date: Mapped[Optional[date]] = mapped_column(Date)
    required_vehicle_type: Mapped[Optional[DriverProfileVehicleType]] = mapped_column(pg_enum(DriverProfileVehicleType))
    conditions: Mapped[Optional[str]] = mapped_column(Text)
    accepted_offer_id: Mapped[Optional[uuid.UUID]] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("transport_offers.offer_id", ondelete="SET NULL", name="fk_transport_jobs_accepted_offer", use_alter=True))
    assigned_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    started_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    completed_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    cancelled_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    cancelled_by: Mapped[Optional[uuid.UUID]] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="RESTRICT"))
    cancellation_reason: Mapped[Optional[str]] = mapped_column(Text)

    # relationships
    driver: Mapped[Optional["User"]] = relationship(foreign_keys="TransportJob.driver_id", lazy="raise")
    transport_job_orders: Mapped[list["TransportJobOrder"]] = relationship(foreign_keys="TransportJobOrder.job_id", lazy="raise", back_populates="job", cascade="all, delete-orphan", passive_deletes=True)
    delivery_progress: Mapped[list["DeliveryProgress"]] = relationship(foreign_keys="DeliveryProgress.job_id", lazy="raise", back_populates="job", cascade="all, delete-orphan", passive_deletes=True)

class TransportJobOrder(Base):
    __tablename__ = "transport_job_orders"

    __table_args__ = (
        Index("ix_transport_job_orders_order", "order_id"),  # migration 004
    )

    job_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("transport_jobs.job_id", ondelete="CASCADE"), primary_key=True)
    order_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("orders.order_id", ondelete="RESTRICT"), primary_key=True)
    pickup_sequence: Mapped[Optional[int]] = mapped_column(SmallInteger)
    pickup_location: Mapped[Optional[Any]] = mapped_column(Geography(geometry_type='POINT', srid=4326, spatial_index=False))
    fare_share: Mapped[Optional[Decimal]] = mapped_column(Numeric(10, 2))

    # relationships
    job: Mapped["TransportJob"] = relationship(foreign_keys="TransportJobOrder.job_id", lazy="raise", back_populates="transport_job_orders")
    order: Mapped["Order"] = relationship(foreign_keys="TransportJobOrder.order_id", lazy="raise")

class DeliveryProgress(Base):
    __tablename__ = "delivery_progress"

    __table_args__ = (
        # migration 008 adds 10 ("Arrived at pickup") to the milestones of 000/004
        CheckConstraint("progress_pct IN (0,10,25,50,75,100)", name="ck_delivery_progress_progress_pct"),
        # migration 004: each milestone once per job, always forward from the previous one
        CheckConstraint("previous_pct IS NULL OR (previous_pct IN (0, 10, 25, 50, 75) AND progress_pct > previous_pct)",
                        name="ck_delivery_progress_previous_pct"),
        CheckConstraint("note IS NULL OR char_length(note) BETWEEN 1 AND 500", name="ck_delivery_progress_note_length"),
        Index("ux_delivery_progress_job_pct", "job_id", "progress_pct", unique=True),
        Index("ix_delivery_progress_job_reported", "job_id", "reported_at"),
    )

    progress_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    job_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("transport_jobs.job_id", ondelete="CASCADE"))
    progress_pct: Mapped[Optional[int]] = mapped_column(SmallInteger)
    current_location: Mapped[Optional[Any]] = mapped_column(Geography(geometry_type='POINT', srid=4326, spatial_index=False))
    note: Mapped[Optional[str]] = mapped_column(Text)
    reported_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), server_default=func.now())
    # migration 004
    driver_id: Mapped[Optional[uuid.UUID]] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="SET NULL"))
    previous_pct: Mapped[Optional[int]] = mapped_column(SmallInteger)

    # relationships
    job: Mapped["TransportJob"] = relationship(foreign_keys="DeliveryProgress.job_id", lazy="raise", back_populates="delivery_progress")


class DeliveryHandover(Base):
    """Migration 014: proof that the buyer received the goods. The buyer's 6-digit code is made
    when a driver is assigned; "Delivered" needs the code, the buyer's own confirmation in the
    app, or the cash-on-delivery collection (which checks the buyer's COD code)."""
    __tablename__ = "delivery_handovers"

    __table_args__ = (
        CheckConstraint("code ~ '^[0-9]{6}$'", name="ck_delivery_handovers_code"),
        CheckConstraint("failed_attempts BETWEEN 0 AND 100", name="ck_delivery_handovers_attempts"),
        CheckConstraint("method IS NULL OR method IN ('code', 'buyer', 'cash')", name="ck_delivery_handovers_method"),
        CheckConstraint("(confirmed_at IS NULL) = (method IS NULL)", name="ck_delivery_handovers_confirmed"),
    )

    job_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("transport_jobs.job_id", ondelete="CASCADE"), primary_key=True)
    code: Mapped[str] = mapped_column(String(6), nullable=False)
    failed_attempts: Mapped[int] = mapped_column(SmallInteger, nullable=False, server_default=text("0"), default=0)
    confirmed_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    confirmed_by: Mapped[Optional[uuid.UUID]] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="SET NULL"))
    method: Mapped[Optional[str]] = mapped_column(String(12))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)


class TransportOffer(Base):
    """Migration 004: one fare offer or counteroffer in the negotiation between a transport
    job's requester and one driver. Kept apart from the crop `offers` table on purpose."""
    __tablename__ = "transport_offers"

    __table_args__ = (
        CheckConstraint("fare > 0", name="ck_transport_offers_fare"),
        CheckConstraint("capacity_kg IS NULL OR capacity_kg > 0", name="ck_transport_offers_capacity_kg"),
        CheckConstraint("vehicle_type IS NULL OR vehicle_type IN ('pickup', 'mini_truck', 'truck', 'van')",
                        name="ck_transport_offers_vehicle_type"),
        CheckConstraint("pickup_date IS NULL OR expected_delivery_date IS NULL OR pickup_date <= expected_delivery_date",
                        name="ck_transport_offers_dates"),
        CheckConstraint("conditions IS NULL OR char_length(conditions) BETWEEN 1 AND 500",
                        name="ck_transport_offers_conditions_length"),
        CheckConstraint("status IN ('pending', 'countered', 'accepted', 'rejected', 'withdrawn', 'cancelled')",
                        name="ck_transport_offers_status"),
        Index("ux_transport_offers_one_pending", "job_id", "driver_id", unique=True,
              postgresql_where=text("status = 'pending'"), sqlite_where=text("status = 'pending'")),
        Index("ux_transport_offers_one_accepted", "job_id", unique=True,
              postgresql_where=text("status = 'accepted'"), sqlite_where=text("status = 'accepted'")),
        Index("ix_transport_offers_job_created", "job_id", "created_at"),
        Index("ix_transport_offers_driver_created", "driver_id", text("created_at DESC")),
    )

    offer_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    job_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("transport_jobs.job_id", ondelete="CASCADE"), nullable=False)
    driver_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="RESTRICT"), nullable=False)
    proposed_by: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="RESTRICT"), nullable=False)
    parent_offer_id: Mapped[Optional[uuid.UUID]] = mapped_column(UUID(as_uuid=True), ForeignKey("transport_offers.offer_id", ondelete="SET NULL"))
    fare: Mapped[Decimal] = mapped_column(Numeric(10, 2), nullable=False)
    vehicle_type: Mapped[Optional[DriverProfileVehicleType]] = mapped_column(pg_enum(DriverProfileVehicleType))
    capacity_kg: Mapped[Optional[Decimal]] = mapped_column(Numeric(10, 2))
    pickup_date: Mapped[Optional[date]] = mapped_column(Date)
    expected_delivery_date: Mapped[Optional[date]] = mapped_column(Date)
    conditions: Mapped[Optional[str]] = mapped_column(Text)
    status: Mapped[TransportOfferStatus] = mapped_column(pg_enum(TransportOfferStatus), server_default=text("'pending'"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    responded_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))


# ==========================================================================
# H. Payments, Fees, Disputes & Ratings
# ==========================================================================
class Payment(Base):
    __tablename__ = "payments"

    __table_args__ = (
        CheckConstraint("amount > 0", name="ck_payments_amount"),
    )

    payment_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    order_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("orders.order_id", ondelete="RESTRICT"))
    payer_id: Mapped[Optional[uuid.UUID]] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="SET NULL"))
    payee_id: Mapped[Optional[uuid.UUID]] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="SET NULL"))
    payment_type: Mapped[Optional[PaymentType]] = mapped_column(pg_enum(PaymentType))
    method: Mapped[Optional[PaymentMethod]] = mapped_column(pg_enum(PaymentMethod))
    amount: Mapped[Optional[Decimal]] = mapped_column(Numeric(12, 2))
    gateway_txn_id: Mapped[Optional[str]] = mapped_column(String(80), unique=True)
    status: Mapped[Optional[PaymentStatus]] = mapped_column(pg_enum(PaymentStatus), server_default=text("'pending'"))
    created_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), server_default=func.now())
    released_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))

    # relationships
    order: Mapped["Order"] = relationship(foreign_keys="Payment.order_id", lazy="raise")
    payer: Mapped[Optional["User"]] = relationship(foreign_keys="Payment.payer_id", lazy="raise")
    payee: Mapped[Optional["User"]] = relationship(foreign_keys="Payment.payee_id", lazy="raise")

class FeeLedger(Base):
    __tablename__ = "fee_ledger"

    __table_args__ = (
        CheckConstraint("rate_pct BETWEEN 0 AND 100", name="ck_fee_ledger_rate_pct"),
        CheckConstraint("amount >= 0", name="ck_fee_ledger_amount"),
        CheckConstraint("num_nonnulls(order_id, job_id, group_deal_id) >= 1", name="ck_fee_ledger_has_reference"),
    )

    fee_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    fee_type: Mapped[Optional[FeeLedgerFeeType]] = mapped_column(pg_enum(FeeLedgerFeeType))
    order_id: Mapped[Optional[uuid.UUID]] = mapped_column(UUID(as_uuid=True), ForeignKey("orders.order_id", ondelete="SET NULL"))
    job_id: Mapped[Optional[uuid.UUID]] = mapped_column(UUID(as_uuid=True), ForeignKey("transport_jobs.job_id", ondelete="SET NULL"))
    group_deal_id: Mapped[Optional[uuid.UUID]] = mapped_column(UUID(as_uuid=True), ForeignKey("group_deals.group_deal_id", ondelete="SET NULL"))
    charged_to: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="RESTRICT"))
    rate_pct: Mapped[Optional[Decimal]] = mapped_column(Numeric(4, 2))
    amount: Mapped[Optional[Decimal]] = mapped_column(Numeric(10, 2))
    created_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), server_default=func.now())

    # relationships
    order: Mapped[Optional["Order"]] = relationship(foreign_keys="FeeLedger.order_id", lazy="raise")
    job: Mapped[Optional["TransportJob"]] = relationship(foreign_keys="FeeLedger.job_id", lazy="raise")
    charged_to_user: Mapped["User"] = relationship(foreign_keys="FeeLedger.charged_to", lazy="raise")

class Dispute(Base):
    __tablename__ = "disputes"

    __table_args__ = (
        # migration 012: one open (or investigating) dispute per order and person
        Index("ux_disputes_one_open_per_order_raiser", "order_id", "raised_by", unique=True,
              postgresql_where=text("status IN ('open', 'investigating')"),
              sqlite_where=text("status IN ('open', 'investigating')")),
    )

    dispute_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    order_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("orders.order_id", ondelete="RESTRICT"))
    raised_by: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="RESTRICT"))
    reason: Mapped[Optional[DisputeReason]] = mapped_column(pg_enum(DisputeReason))
    description: Mapped[Optional[str]] = mapped_column(Text)
    status: Mapped[Optional[DisputeStatus]] = mapped_column(pg_enum(DisputeStatus), server_default=text("'open'"))
    resolution: Mapped[Optional[str]] = mapped_column(Text)
    created_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), server_default=func.now())
    resolved_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    # migration 012
    admin_note: Mapped[Optional[str]] = mapped_column(Text)
    resolved_by: Mapped[Optional[uuid.UUID]] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="SET NULL"))
    updated_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), server_default=func.now())

    # relationships
    order: Mapped["Order"] = relationship(foreign_keys="Dispute.order_id", lazy="raise")
    raised_by_user: Mapped["User"] = relationship(foreign_keys="Dispute.raised_by", lazy="raise")

class Rating(Base):
    __tablename__ = "ratings"

    __table_args__ = (
        UniqueConstraint('order_id', 'rater_id', 'ratee_id', name="uq_ratings_order_id_rater_id_ratee_id"),
        CheckConstraint("score BETWEEN 1 AND 5", name="ck_ratings_score"),
        CheckConstraint("rater_id <> ratee_id", name="ck_ratings_rater_ne_ratee"),
        # migration 006
        CheckConstraint("title IS NULL OR char_length(title) BETWEEN 1 AND 80", name="ck_ratings_title_length"),
        CheckConstraint("comment IS NULL OR char_length(comment) BETWEEN 1 AND 2000", name="ck_ratings_comment_length"),
        CheckConstraint(
            "(rater_role IS NULL OR rater_role IN ('farmer', 'buyer', 'driver'))"
            " AND (ratee_role IS NULL OR ratee_role IN ('farmer', 'buyer', 'driver'))"
            " AND (rater_role IS NULL OR ratee_role IS NULL OR rater_role <> ratee_role)",
            name="ck_ratings_roles"),
        CheckConstraint(
            "rater_role IS NULL OR ratee_role IS NULL"
            " OR (rater_role = 'driver' OR ratee_role = 'driver') = (job_id IS NOT NULL)",
            name="ck_ratings_driver_job"),
        CheckConstraint("status IN ('published', 'hidden')", name="ck_ratings_status"),
        CheckConstraint("(status = 'hidden') = (hidden_at IS NOT NULL)", name="ck_ratings_hidden_matches_status"),
        CheckConstraint(
            "(response IS NULL) = (responded_at IS NULL)"
            " AND (response IS NULL OR char_length(response) BETWEEN 1 AND 1000)",
            name="ck_ratings_response"),
        CheckConstraint("hidden_reason IS NULL OR char_length(hidden_reason) BETWEEN 1 AND 500",
                        name="ck_ratings_hidden_reason_length"),
        Index("ux_ratings_job_rater_ratee", "job_id", "rater_id", "ratee_id", unique=True,
              postgresql_where=text("job_id IS NOT NULL"), sqlite_where=text("job_id IS NOT NULL")),
        Index("ix_ratings_ratee_created", "ratee_id", text("created_at DESC")),
        Index("ix_ratings_rater_created", "rater_id", text("created_at DESC")),
    )

    rating_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    order_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("orders.order_id", ondelete="RESTRICT"))
    rater_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="RESTRICT"))
    ratee_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="RESTRICT"))
    score: Mapped[Optional[int]] = mapped_column(SmallInteger)
    comment: Mapped[Optional[str]] = mapped_column(Text)
    created_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), server_default=func.now())
    # migration 006. Roles are the parties' roles in the transaction ('farmer', 'buyer',
    # 'driver'), recorded by the server; NULL only on rows written before 006. A review that
    # involves the driver carries the transport job it is about.
    title: Mapped[Optional[str]] = mapped_column(String(80))
    rater_role: Mapped[Optional[str]] = mapped_column(String(20))
    ratee_role: Mapped[Optional[str]] = mapped_column(String(20))
    job_id: Mapped[Optional[uuid.UUID]] = mapped_column(UUID(as_uuid=True), ForeignKey("transport_jobs.job_id", ondelete="RESTRICT"))
    status: Mapped[str] = mapped_column(String(20), server_default=text("'published'"), default="published")
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    edited_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    response: Mapped[Optional[str]] = mapped_column(Text)
    responded_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    hidden_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    hidden_by: Mapped[Optional[uuid.UUID]] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="SET NULL"))
    hidden_reason: Mapped[Optional[str]] = mapped_column(Text)

    # relationships
    order: Mapped["Order"] = relationship(foreign_keys="Rating.order_id", lazy="raise")
    rater: Mapped["User"] = relationship(foreign_keys="Rating.rater_id", lazy="raise")
    ratee: Mapped["User"] = relationship(foreign_keys="Rating.ratee_id", lazy="raise")
    job: Mapped[Optional["TransportJob"]] = relationship(foreign_keys="Rating.job_id", lazy="raise")
    category_scores: Mapped[list["RatingCategoryScore"]] = relationship(
        foreign_keys="RatingCategoryScore.rating_id", lazy="raise", back_populates="rating",
        cascade="all, delete-orphan", passive_deletes=True)
    media: Mapped[list["ReviewMedia"]] = relationship(
        foreign_keys="ReviewMedia.rating_id", lazy="raise", back_populates="rating",
        cascade="all, delete-orphan", passive_deletes=True, order_by="ReviewMedia.position")


class RatingCategoryScore(Base):
    """Per-category stars of one review (migration 006)."""
    __tablename__ = "rating_category_scores"

    __table_args__ = (
        CheckConstraint("score BETWEEN 1 AND 5", name="ck_rating_category_scores_score"),
        CheckConstraint(
            "category IN ('crop_quality', 'product_freshness', 'quantity_accuracy', 'packaging', 'communication',"
            " 'payment_reliability', 'order_coordination', 'professionalism',"
            " 'punctuality', 'product_handling', 'delivery_reliability')",
            name="ck_rating_category_scores_category"),
    )

    rating_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("ratings.rating_id", ondelete="CASCADE"), primary_key=True)
    category: Mapped[str] = mapped_column(String(40), primary_key=True)
    score: Mapped[int] = mapped_column(SmallInteger)

    rating: Mapped["Rating"] = relationship(foreign_keys="RatingCategoryScore.rating_id", lazy="raise", back_populates="category_scores")


class ReviewMedia(Base):
    """A review photo in Supabase Storage, uploaded through the backend only (migration 006)."""
    __tablename__ = "review_media"

    __table_args__ = (
        UniqueConstraint("storage_path", name="uq_review_media_storage_path"),
        UniqueConstraint("rating_id", "position", name="uq_review_media_position"),
        UniqueConstraint("rating_id", "content_sha256", name="uq_review_media_sha256"),
        CheckConstraint("content_type IN ('image/jpeg', 'image/png', 'image/webp')", name="ck_review_media_content_type"),
        CheckConstraint("byte_size BETWEEN 1 AND 5242880", name="ck_review_media_byte_size"),
        CheckConstraint("content_sha256 ~ '^[0-9a-f]{64}$'", name="ck_review_media_sha256"),
        CheckConstraint("position BETWEEN 0 AND 2", name="ck_review_media_position"),
        CheckConstraint(r"storage_path ~ '^reviews/[0-9a-f-]{36}/[0-9a-f-]{36}\.(jpg|png|webp)$'",
                        name="ck_review_media_storage_path"),
    )

    media_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    rating_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("ratings.rating_id", ondelete="CASCADE"))
    uploaded_by: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="RESTRICT"))
    storage_path: Mapped[str] = mapped_column(Text)
    storage_url: Mapped[str] = mapped_column(Text)
    content_type: Mapped[str] = mapped_column(String(40))
    byte_size: Mapped[int] = mapped_column(Integer)
    content_sha256: Mapped[str] = mapped_column(String(64))
    position: Mapped[int] = mapped_column(SmallInteger)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    rating: Mapped["Rating"] = relationship(foreign_keys="ReviewMedia.rating_id", lazy="raise", back_populates="media")


class ReviewReport(Base):
    """A user's report that a review is fake, abusive, ... (migration 006)."""
    __tablename__ = "review_reports"

    __table_args__ = (
        UniqueConstraint("rating_id", "reporter_id", name="uq_review_reports_rating_reporter"),
        CheckConstraint("reason IN ('fake', 'abusive', 'spam', 'irrelevant', 'misleading_photographs', 'other')",
                        name="ck_review_reports_reason"),
        CheckConstraint("details IS NULL OR char_length(details) BETWEEN 1 AND 1000", name="ck_review_reports_details"),
        CheckConstraint("status IN ('open', 'dismissed', 'actioned')", name="ck_review_reports_status"),
        CheckConstraint("(status = 'open') = (resolved_at IS NULL)", name="ck_review_reports_resolved"),
        Index("ix_review_reports_status_created", "status", "created_at"),
    )

    report_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    rating_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("ratings.rating_id", ondelete="CASCADE"))
    reporter_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="RESTRICT"))
    reason: Mapped[str] = mapped_column(String(40))
    details: Mapped[Optional[str]] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(20), server_default=text("'open'"), default="open")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    resolved_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    resolved_by: Mapped[Optional[uuid.UUID]] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="SET NULL"))


class ReviewModerationEvent(Base):
    """Append-only history of moderation decisions (migration 006): one row per hide or
    restore, written in the same transaction as the change. A database trigger refuses
    UPDATE, DELETE and TRUNCATE on this table."""
    __tablename__ = "review_moderation_events"

    __table_args__ = (
        CheckConstraint("action IN ('hide', 'restore')", name="ck_review_moderation_events_action"),
        CheckConstraint("reason IS NULL OR char_length(reason) BETWEEN 1 AND 500",
                        name="ck_review_moderation_events_reason"),
        CheckConstraint("action <> 'hide' OR reason IS NOT NULL", name="ck_review_moderation_events_hide_reason"),
        Index("ix_review_moderation_events_rating_created", "rating_id", "created_at"),
    )

    event_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    rating_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("ratings.rating_id", ondelete="RESTRICT"))
    moderator_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="RESTRICT"))
    action: Mapped[str] = mapped_column(String(20))
    reason: Mapped[Optional[str]] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class CommunityBadge(Base):
    """Trusted Farmer / Trusted Buyer / Reliable Driver, earned from reviews and kept by the
    server (migration 006). Community reputation, NOT identity verification: separate from
    verified_badges and users.is_verified, which nothing here changes."""
    __tablename__ = "community_badges"

    __table_args__ = (
        UniqueConstraint("user_id", "badge_type", name="uq_community_badges_user_type"),
        CheckConstraint("badge_type IN ('trusted_farmer', 'trusted_buyer', 'reliable_driver')", name="ck_community_badges_type"),
        CheckConstraint("status IN ('active', 'revoked')", name="ck_community_badges_status"),
        CheckConstraint("(status = 'revoked') = (revoked_at IS NOT NULL)", name="ck_community_badges_revoked"),
        CheckConstraint("review_count >= 0 AND counterparty_count >= 0 AND average_rating BETWEEN 0 AND 5",
                        name="ck_community_badges_counts"),
    )

    badge_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="CASCADE"))
    badge_type: Mapped[str] = mapped_column(String(40))
    status: Mapped[str] = mapped_column(String(20), server_default=text("'active'"), default="active")
    earned_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    revoked_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    review_count: Mapped[int] = mapped_column(Integer)
    average_rating: Mapped[Decimal] = mapped_column(Numeric(3, 2))
    counterparty_count: Mapped[int] = mapped_column(Integer)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


# ==========================================================================
# I. Subscriptions
# ==========================================================================
class SubscriptionPlan(Base):
    __tablename__ = "subscription_plans"

    plan_id: Mapped[int] = mapped_column(Integer, Identity(always=True), primary_key=True)
    name: Mapped[str] = mapped_column(String(50), unique=True)
    price_monthly: Mapped[Optional[Decimal]] = mapped_column(Numeric(10, 2))
    features: Mapped[Optional[dict[str, Any]]] = mapped_column(JSONB)

class BuyerSubscription(Base):
    __tablename__ = "buyer_subscriptions"

    subscription_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="CASCADE"))
    plan_id: Mapped[int] = mapped_column(Integer, ForeignKey("subscription_plans.plan_id", ondelete="RESTRICT"))
    start_date: Mapped[Optional[date]] = mapped_column(Date)
    end_date: Mapped[Optional[date]] = mapped_column(Date)
    status: Mapped[Optional[BuyerSubscriptionStatus]] = mapped_column(pg_enum(BuyerSubscriptionStatus), server_default=text("'active'"))

    # relationships
    user: Mapped["User"] = relationship(foreign_keys="BuyerSubscription.user_id", lazy="raise", back_populates="buyer_subscriptions")
    plan: Mapped["SubscriptionPlan"] = relationship(foreign_keys="BuyerSubscription.plan_id", lazy="raise")


# ==========================================================================
# J. Market Analysis, Price Analytics & Crop Maps
# ==========================================================================
class MarketPrice(Base):
    __tablename__ = "market_prices"

    __table_args__ = (
        CheckConstraint("price_per_kg >= 0", name="ck_market_prices_price_per_kg"),
    )

    price_id: Mapped[int] = mapped_column(BigInteger, Identity(always=True), primary_key=True)
    crop_id: Mapped[int] = mapped_column(Integer, ForeignKey("crops.crop_id", ondelete="RESTRICT"))
    district_id: Mapped[int] = mapped_column(Integer, ForeignKey("districts.district_id", ondelete="RESTRICT"))
    union_id: Mapped[Optional[int]] = mapped_column(Integer, ForeignKey("unions.union_id", ondelete="SET NULL"))
    source: Mapped[Optional[MarketPriceSource]] = mapped_column(pg_enum(MarketPriceSource))
    price_per_kg: Mapped[Optional[Decimal]] = mapped_column(Numeric(10, 2))
    recorded_on: Mapped[Optional[date]] = mapped_column(Date)

    # relationships
    crop: Mapped["Crop"] = relationship(foreign_keys="MarketPrice.crop_id", lazy="raise")
    district: Mapped["District"] = relationship(foreign_keys="MarketPrice.district_id", lazy="raise")
    union: Mapped[Optional["Union"]] = relationship(foreign_keys="MarketPrice.union_id", lazy="raise")

class PriceForecast(Base):
    __tablename__ = "price_forecasts"

    forecast_id: Mapped[int] = mapped_column(BigInteger, Identity(always=True), primary_key=True)
    crop_id: Mapped[int] = mapped_column(Integer, ForeignKey("crops.crop_id", ondelete="RESTRICT"))
    district_id: Mapped[int] = mapped_column(Integer, ForeignKey("districts.district_id", ondelete="RESTRICT"))
    forecast_date: Mapped[Optional[date]] = mapped_column(Date)
    predicted_price: Mapped[Optional[Decimal]] = mapped_column(Numeric(10, 2))
    lower_bound: Mapped[Optional[Decimal]] = mapped_column(Numeric(10, 2))
    upper_bound: Mapped[Optional[Decimal]] = mapped_column(Numeric(10, 2))
    model_version: Mapped[Optional[str]] = mapped_column(String(30))
    generated_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), server_default=func.now())

    # relationships
    crop: Mapped["Crop"] = relationship(foreign_keys="PriceForecast.crop_id", lazy="raise")
    district: Mapped["District"] = relationship(foreign_keys="PriceForecast.district_id", lazy="raise")

class CropSupplyStat(Base):
    __tablename__ = "crop_supply_stats"

    __table_args__ = (
        UniqueConstraint('crop_id', 'union_id', 'stat_date', 'metric', name="uq_crop_supply_stats_crop_id_union_id_stat_date_metric"),
    )

    stat_id: Mapped[int] = mapped_column(BigInteger, Identity(always=True), primary_key=True)
    crop_id: Mapped[int] = mapped_column(Integer, ForeignKey("crops.crop_id", ondelete="RESTRICT"))
    union_id: Mapped[int] = mapped_column(Integer, ForeignKey("unions.union_id", ondelete="RESTRICT"))
    stat_date: Mapped[Optional[date]] = mapped_column(Date)
    metric: Mapped[Optional[CropSupplyStatMetric]] = mapped_column(pg_enum(CropSupplyStatMetric))
    quantity_kg: Mapped[Optional[Decimal]] = mapped_column(Numeric(14, 2))
    value_tk: Mapped[Optional[Decimal]] = mapped_column(Numeric(14, 2))
    is_historical: Mapped[Optional[bool]] = mapped_column(Boolean, server_default=text("false"))

    # relationships
    crop: Mapped["Crop"] = relationship(foreign_keys="CropSupplyStat.crop_id", lazy="raise")
    union: Mapped["Union"] = relationship(foreign_keys="CropSupplyStat.union_id", lazy="raise")

class CropAdvisory(Base):
    __tablename__ = "crop_advisories"

    __table_args__ = (
        CheckConstraint("suitability_score BETWEEN 0 AND 100", name="ck_crop_advisories_suitability_score"),
    )

    advisory_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    crop_id: Mapped[int] = mapped_column(Integer, ForeignKey("crops.crop_id", ondelete="RESTRICT"))
    district_id: Mapped[int] = mapped_column(Integer, ForeignKey("districts.district_id", ondelete="RESTRICT"))
    season: Mapped[Optional[CropAdvisorySeason]] = mapped_column(pg_enum(CropAdvisorySeason))
    suitability_score: Mapped[Optional[int]] = mapped_column(SmallInteger)
    demand_level: Mapped[Optional[CropAdvisoryDemandLevel]] = mapped_column(pg_enum(CropAdvisoryDemandLevel))
    message_en: Mapped[Optional[str]] = mapped_column(Text)
    message_bn: Mapped[Optional[str]] = mapped_column(Text)
    valid_from: Mapped[Optional[date]] = mapped_column(Date)
    valid_to: Mapped[Optional[date]] = mapped_column(Date)

    # relationships
    crop: Mapped["Crop"] = relationship(foreign_keys="CropAdvisory.crop_id", lazy="raise")
    district: Mapped["District"] = relationship(foreign_keys="CropAdvisory.district_id", lazy="raise")


# ==========================================================================
# K. Voice / SMS / Call Bot
# ==========================================================================
class VoiceSession(Base):
    __tablename__ = "voice_sessions"

    session_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    user_id: Mapped[Optional[uuid.UUID]] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="SET NULL"))
    phone: Mapped[Optional[str]] = mapped_column(String(15))
    channel: Mapped[Optional[VoiceSessionChannel]] = mapped_column(pg_enum(VoiceSessionChannel))
    language: Mapped[Optional[Language]] = mapped_column(pg_enum(Language))
    started_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), server_default=func.now())
    ended_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    status: Mapped[Optional[VoiceSessionStatus]] = mapped_column(pg_enum(VoiceSessionStatus))

    # relationships
    user: Mapped[Optional["User"]] = relationship(foreign_keys="VoiceSession.user_id", lazy="raise")
    voice_interactions: Mapped[list["VoiceInteraction"]] = relationship(foreign_keys="VoiceInteraction.session_id", lazy="raise", back_populates="session", cascade="all, delete-orphan", passive_deletes=True)

class VoiceInteraction(Base):
    __tablename__ = "voice_interactions"

    __table_args__ = (
        CheckConstraint("confidence BETWEEN 0 AND 1", name="ck_voice_interactions_confidence"),
    )

    interaction_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    session_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("voice_sessions.session_id", ondelete="CASCADE"))
    turn_no: Mapped[Optional[int]] = mapped_column(SmallInteger)
    stt_transcript: Mapped[Optional[str]] = mapped_column(Text)
    dtmf_input: Mapped[Optional[str]] = mapped_column(String(10))
    intent: Mapped[Optional[str]] = mapped_column(String(60))
    entities: Mapped[Optional[dict[str, Any]]] = mapped_column(JSONB)
    confidence: Mapped[Optional[Decimal]] = mapped_column(Numeric(4, 3))
    response_text: Mapped[Optional[str]] = mapped_column(Text)
    tts_audio_url: Mapped[Optional[str]] = mapped_column(Text)
    created_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), server_default=func.now())

    # relationships
    session: Mapped["VoiceSession"] = relationship(foreign_keys="VoiceInteraction.session_id", lazy="raise", back_populates="voice_interactions")

class SmsMessage(Base):
    __tablename__ = "sms_messages"

    sms_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    user_id: Mapped[Optional[uuid.UUID]] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="SET NULL"))
    phone: Mapped[Optional[str]] = mapped_column(String(15))
    direction: Mapped[Optional[SmsMessageDirection]] = mapped_column(pg_enum(SmsMessageDirection))
    body: Mapped[Optional[str]] = mapped_column(String(480))
    parsed_intent: Mapped[Optional[str]] = mapped_column(String(60))
    provider_msg_id: Mapped[Optional[str]] = mapped_column(String(80))
    status: Mapped[Optional[SmsMessageStatus]] = mapped_column(pg_enum(SmsMessageStatus), server_default=text("'queued'"))
    created_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), server_default=func.now())

    # relationships
    user: Mapped[Optional["User"]] = relationship(foreign_keys="SmsMessage.user_id", lazy="raise")


# ==========================================================================
# L. Notifications & Alerts
# ==========================================================================
class Notification(Base):
    __tablename__ = "notifications"

    __table_args__ = (
        Index("ix_notifications_user_sent", "user_id", text("sent_at DESC")),  # migration 004
    )

    notification_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="CASCADE"))
    type: Mapped[Optional[NotificationType]] = mapped_column(pg_enum(NotificationType))
    channel: Mapped[Optional[NotificationChannel]] = mapped_column(pg_enum(NotificationChannel))
    title: Mapped[Optional[str]] = mapped_column(Text)
    body: Mapped[Optional[str]] = mapped_column(Text)
    ref_type: Mapped[Optional[str]] = mapped_column(String(30))
    ref_id: Mapped[Optional[uuid.UUID]] = mapped_column(UUID(as_uuid=True))
    status: Mapped[Optional[NotificationStatus]] = mapped_column(pg_enum(NotificationStatus), server_default=text("'queued'"))
    sent_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    read_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))

    # relationships
    user: Mapped["User"] = relationship(foreign_keys="Notification.user_id", lazy="raise", back_populates="notifications")

class DeviceToken(Base):
    __tablename__ = "device_tokens"

    token_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="CASCADE"))
    fcm_token: Mapped[str] = mapped_column(Text, unique=True)
    platform: Mapped[Optional[DeviceTokenPlatform]] = mapped_column(pg_enum(DeviceTokenPlatform))
    last_seen_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))

    # relationships
    user: Mapped["User"] = relationship(foreign_keys="DeviceToken.user_id", lazy="raise", back_populates="device_tokens")

class PriceAlert(Base):
    __tablename__ = "price_alerts"

    __table_args__ = (
        CheckConstraint("threshold_price >= 0", name="ck_price_alerts_threshold_price"),
    )

    alert_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="CASCADE"))
    crop_id: Mapped[int] = mapped_column(Integer, ForeignKey("crops.crop_id", ondelete="RESTRICT"))
    district_id: Mapped[Optional[int]] = mapped_column(Integer, ForeignKey("districts.district_id", ondelete="SET NULL"))
    condition: Mapped[Optional[PriceAlertCondition]] = mapped_column(pg_enum(PriceAlertCondition))
    threshold_price: Mapped[Optional[Decimal]] = mapped_column(Numeric(10, 2))
    channel: Mapped[Optional[PriceAlertChannel]] = mapped_column(pg_enum(PriceAlertChannel))
    is_active: Mapped[Optional[bool]] = mapped_column(Boolean, server_default=text("true"))

    # relationships
    user: Mapped["User"] = relationship(foreign_keys="PriceAlert.user_id", lazy="raise", back_populates="price_alerts")
    crop: Mapped["Crop"] = relationship(foreign_keys="PriceAlert.crop_id", lazy="raise")
    district: Mapped[Optional["District"]] = relationship(foreign_keys="PriceAlert.district_id", lazy="raise")


# ==========================================================================
# M. Milestone 6: historical agricultural statistics and live driver tracking
#    (migration 005_agricultural_intelligence_and_tracking.sql)
# ==========================================================================
class AgriDataSource(Base):
    """One published dataset (e.g. a BBS yearbook table) imported by
    scripts/import_historical_production.py. Never filled by the application itself."""
    __tablename__ = "agri_data_sources"

    __table_args__ = (
        UniqueConstraint("source_key", name="uq_agri_data_sources_key"),
        CheckConstraint("publication_year BETWEEN 1970 AND 2100", name="ck_agri_data_sources_year"),
        CheckConstraint("reference_period ~ '^[0-9]{4}(-[0-9]{2})?$'", name="ck_agri_data_sources_period"),
        CheckConstraint("geographic_level IN ('district')", name="ck_agri_data_sources_level"),
        CheckConstraint("file_sha256 ~ '^[0-9a-f]{64}$'", name="ck_agri_data_sources_sha"),
    )

    source_id: Mapped[int] = mapped_column(Integer, Identity(always=True), primary_key=True)
    source_key: Mapped[str] = mapped_column(String(80), nullable=False)
    title: Mapped[str] = mapped_column(Text, nullable=False)
    publisher: Mapped[str] = mapped_column(String(200), nullable=False)
    publication_year: Mapped[int] = mapped_column(SmallInteger, nullable=False)
    reference_period: Mapped[str] = mapped_column(String(20), nullable=False)
    geographic_level: Mapped[str] = mapped_column(String(20), nullable=False)
    url: Mapped[Optional[str]] = mapped_column(Text)
    methodology: Mapped[Optional[str]] = mapped_column(Text)
    license: Mapped[Optional[str]] = mapped_column(Text)
    file_sha256: Mapped[str] = mapped_column(CHAR(64), nullable=False)
    imported_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)


class HistoricalCropProduction(Base):
    """District-level production from a verified source, in tonnes (never marketplace stock)."""
    __tablename__ = "historical_crop_production"

    __table_args__ = (
        UniqueConstraint("source_id", "crop_id", "district_id", "reference_period", "season",
                         name="uq_historical_crop_production"),
        CheckConstraint("area_hectares IS NULL OR area_hectares >= 0", name="ck_historical_crop_production_area"),
        CheckConstraint("production_tonnes >= 0", name="ck_historical_crop_production_tonnes"),
        CheckConstraint("reference_period ~ '^[0-9]{4}(-[0-9]{2})?$'", name="ck_historical_crop_production_period"),
        CheckConstraint("season ~ '^[a-z_]{1,40}$'", name="ck_historical_crop_production_season"),
        Index("ix_historical_crop_production_crop_period", "crop_id", "reference_period"),
    )

    record_id: Mapped[int] = mapped_column(BigInteger, Identity(always=True), primary_key=True)
    source_id: Mapped[int] = mapped_column(Integer, ForeignKey("agri_data_sources.source_id", ondelete="CASCADE"), nullable=False)
    crop_id: Mapped[int] = mapped_column(Integer, ForeignKey("crops.crop_id", ondelete="RESTRICT"), nullable=False)
    district_id: Mapped[int] = mapped_column(Integer, ForeignKey("districts.district_id", ondelete="RESTRICT"), nullable=False)
    reference_period: Mapped[str] = mapped_column(String(20), nullable=False)
    season: Mapped[str] = mapped_column(String(40), server_default=text("'all'"), nullable=False)
    area_hectares: Mapped[Optional[Decimal]] = mapped_column(Numeric(14, 2))
    production_tonnes: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False)


class DeliveryTracking(Base):
    """Live location sharing for one delivery, by its assigned driver, with consent."""
    __tablename__ = "delivery_tracking"

    __table_args__ = (
        CheckConstraint("status IN ('active', 'paused', 'stopped')", name="ck_delivery_tracking_status"),
        CheckConstraint("stop_reason IS NULL OR stop_reason IN ('driver', 'delivered', 'cancelled')",
                        name="ck_delivery_tracking_stop_reason"),
        CheckConstraint("(status = 'stopped') = (stopped_at IS NOT NULL)", name="ck_delivery_tracking_stopped"),
        CheckConstraint(
            "(last_lat IS NULL) = (last_lng IS NULL) AND (last_lat IS NULL) = (last_reported_at IS NULL)"
            " AND (last_lat IS NULL OR last_lat BETWEEN -90 AND 90)"
            " AND (last_lng IS NULL OR last_lng BETWEEN -180 AND 180)"
            " AND (last_accuracy_m IS NULL OR last_accuracy_m >= 0)",
            name="ck_delivery_tracking_last_location"),
    )

    job_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("transport_jobs.job_id", ondelete="CASCADE"), primary_key=True)
    driver_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="RESTRICT"), nullable=False)
    status: Mapped[str] = mapped_column(String(20), nullable=False)
    consent_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    paused_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    stopped_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    stop_reason: Mapped[Optional[str]] = mapped_column(String(20))
    last_lat: Mapped[Optional[Decimal]] = mapped_column(Numeric(9, 6))
    last_lng: Mapped[Optional[Decimal]] = mapped_column(Numeric(9, 6))
    last_accuracy_m: Mapped[Optional[Decimal]] = mapped_column(Numeric(8, 1))
    last_reported_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)


class DriverLocationPing(Base):
    """A short movement trail for an active delivery; deleted when sharing ends."""
    __tablename__ = "driver_location_pings"

    __table_args__ = (
        CheckConstraint("lat BETWEEN -90 AND 90 AND lng BETWEEN -180 AND 180 AND (accuracy_m IS NULL OR accuracy_m >= 0)",
                        name="ck_driver_location_pings_position"),
        Index("ix_driver_location_pings_job_recorded", "job_id", text("recorded_at DESC")),
    )

    ping_id: Mapped[int] = mapped_column(BigInteger, Identity(always=True), primary_key=True)
    job_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("transport_jobs.job_id", ondelete="CASCADE"), nullable=False)
    driver_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="RESTRICT"), nullable=False)
    lat: Mapped[Decimal] = mapped_column(Numeric(9, 6), nullable=False)
    lng: Mapped[Decimal] = mapped_column(Numeric(9, 6), nullable=False)
    accuracy_m: Mapped[Optional[Decimal]] = mapped_column(Numeric(8, 1))
    recorded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)


# ==========================================================================
# H. Payments, COD, ledger and payouts (migration 009)
# The CHECK constraints, the deferred "every journal balances" trigger and the append-only
# triggers live in migrations/009_payments_and_settlement.sql. Balances are never stored:
# they are sums of ledger_entries (src/services/ledger_services.py).
# ==========================================================================
LIVE_PAYMENT_STATUSES = "('initiated', 'verifying', 'cod_pending')"
OPEN_REFUND_STATUSES = "('requested', 'approved', 'processing')"
OPEN_PAYOUT_STATUSES = "('requested', 'approved')"


class FinanceSettings(Base):
    """Commission, fee and limit policy. Append-only: the newest row applies."""
    __tablename__ = "finance_settings"

    __table_args__ = (
        Index("ix_finance_settings_created", text("created_at DESC")),
    )

    settings_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    farmer_commission_pct: Mapped[Decimal] = mapped_column(Numeric(5, 2), server_default=text("0"))
    driver_commission_pct: Mapped[Decimal] = mapped_column(Numeric(5, 2), server_default=text("0"))
    buyer_platform_fee_pct: Mapped[Decimal] = mapped_column(Numeric(5, 2), server_default=text("0"))
    buyer_platform_fee_fixed: Mapped[Decimal] = mapped_column(Numeric(10, 2), server_default=text("0"))
    cod_fee: Mapped[Decimal] = mapped_column(Numeric(10, 2), server_default=text("0"))
    cod_max_amount: Mapped[Optional[Decimal]] = mapped_column(Numeric(12, 2))
    min_withdrawal: Mapped[Decimal] = mapped_column(Numeric(10, 2), server_default=text("100"))
    withdrawal_fee: Mapped[Decimal] = mapped_column(Numeric(10, 2), server_default=text("0"))
    bkash_enabled: Mapped[bool] = mapped_column(Boolean, server_default=text("true"))
    cod_enabled: Mapped[bool] = mapped_column(Boolean, server_default=text("true"))
    note: Mapped[Optional[str]] = mapped_column(Text)
    created_by: Mapped[Optional[uuid.UUID]] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="SET NULL"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class OrderPayment(Base):
    """One payment attempt for an order: a bKash checkout session or a COD promise."""
    __tablename__ = "order_payments"

    __table_args__ = (
        UniqueConstraint("idempotency_key", name="uq_order_payments_idempotency_key"),
        UniqueConstraint("provider_payment_id", name="uq_order_payments_provider_payment_id"),
        UniqueConstraint("provider_trx_id", name="uq_order_payments_provider_trx_id"),
        Index("ux_order_payments_one_live", "order_id", unique=True,
              postgresql_where=text(f"status IN {LIVE_PAYMENT_STATUSES}"),
              sqlite_where=text(f"status IN {LIVE_PAYMENT_STATUSES}")),
        Index("ix_order_payments_order", "order_id", "created_at"),
        Index("ix_order_payments_buyer_created", "buyer_id", text("created_at DESC")),
        Index("ix_order_payments_status_updated", "status", "updated_at"),
    )

    payment_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    order_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("orders.order_id", ondelete="RESTRICT"))
    buyer_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="RESTRICT"))
    method: Mapped[str] = mapped_column(String(20))
    status: Mapped[str] = mapped_column(String(20))
    amount: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    currency: Mapped[str] = mapped_column(String(3), server_default=text("'BDT'"))
    subtotal: Mapped[Decimal] = mapped_column(Numeric(12, 2), server_default=text("0"))
    delivery_fee: Mapped[Decimal] = mapped_column(Numeric(12, 2), server_default=text("0"))
    platform_fee: Mapped[Decimal] = mapped_column(Numeric(12, 2), server_default=text("0"))
    cod_fee: Mapped[Decimal] = mapped_column(Numeric(12, 2), server_default=text("0"))
    discount: Mapped[Decimal] = mapped_column(Numeric(12, 2), server_default=text("0"))
    settings_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("finance_settings.settings_id", ondelete="RESTRICT"))
    idempotency_key: Mapped[str] = mapped_column(String(80))
    provider_payment_id: Mapped[Optional[str]] = mapped_column(String(100))
    provider_trx_id: Mapped[Optional[str]] = mapped_column(String(100))
    provider_status: Mapped[Optional[str]] = mapped_column(String(40))
    payer_account: Mapped[Optional[str]] = mapped_column(String(20))
    redirect_url: Mapped[Optional[str]] = mapped_column(Text)
    failure_reason: Mapped[Optional[str]] = mapped_column(Text)
    expires_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    paid_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class PaymentEvent(Base):
    """Append-only timeline of a payment (provider responses are stored sanitized)."""
    __tablename__ = "payment_events"

    __table_args__ = (
        Index("ix_payment_events_payment_created", "payment_id", "created_at"),
    )

    event_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    payment_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("order_payments.payment_id", ondelete="RESTRICT"))
    kind: Mapped[str] = mapped_column(String(40))
    from_status: Mapped[Optional[str]] = mapped_column(String(20))
    to_status: Mapped[Optional[str]] = mapped_column(String(20))
    actor_id: Mapped[Optional[uuid.UUID]] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="RESTRICT"))
    detail: Mapped[dict] = mapped_column(JSONB, server_default=text("'{}'::jsonb"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class CodCollection(Base):
    """The cash collected for a COD payment, by the delivering driver or the farmer."""
    __tablename__ = "cod_collections"

    __table_args__ = (
        UniqueConstraint("payment_id", name="uq_cod_collections_payment"),
        Index("ix_cod_collections_order", "order_id"),
        Index("ix_cod_collections_collector_status", "collector_id", "status"),
        Index("ix_cod_collections_status_updated", "status", "updated_at"),
    )

    collection_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    payment_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("order_payments.payment_id", ondelete="RESTRICT"))
    order_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("orders.order_id", ondelete="RESTRICT"))
    status: Mapped[str] = mapped_column(String(20), server_default=text("'pending'"))
    delivery_code: Mapped[str] = mapped_column(String(6))
    code_attempts: Mapped[int] = mapped_column(SmallInteger, server_default=text("0"))
    collector_id: Mapped[Optional[uuid.UUID]] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="RESTRICT"))
    job_id: Mapped[Optional[uuid.UUID]] = mapped_column(UUID(as_uuid=True), ForeignKey("transport_jobs.job_id", ondelete="RESTRICT"))
    amount_expected: Mapped[Optional[Decimal]] = mapped_column(Numeric(12, 2))
    amount_collected: Mapped[Optional[Decimal]] = mapped_column(Numeric(12, 2))
    collected_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    failure_reason: Mapped[Optional[str]] = mapped_column(Text)
    remitted_amount: Mapped[Optional[Decimal]] = mapped_column(Numeric(12, 2))
    remittance_reference: Mapped[Optional[str]] = mapped_column(String(100))
    reconciled_by: Mapped[Optional[uuid.UUID]] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="RESTRICT"))
    reconciled_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class Refund(Base):
    __tablename__ = "refunds"

    __table_args__ = (
        UniqueConstraint("provider_refund_trx_id", name="uq_refunds_provider_refund_trx_id"),
        Index("ux_refunds_one_open_per_payment", "payment_id", unique=True,
              postgresql_where=text(f"status IN {OPEN_REFUND_STATUSES}"),
              sqlite_where=text(f"status IN {OPEN_REFUND_STATUSES}")),
        Index("ix_refunds_order", "order_id"),
        Index("ix_refunds_status_created", "status", "created_at"),
    )

    refund_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    order_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("orders.order_id", ondelete="RESTRICT"))
    payment_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("order_payments.payment_id", ondelete="RESTRICT"))
    buyer_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="RESTRICT"))
    method: Mapped[str] = mapped_column(String(20))
    status: Mapped[str] = mapped_column(String(20), server_default=text("'requested'"))
    amount: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    product_amount: Mapped[Decimal] = mapped_column(Numeric(12, 2), server_default=text("0"))
    delivery_amount: Mapped[Decimal] = mapped_column(Numeric(12, 2), server_default=text("0"))
    fee_amount: Mapped[Decimal] = mapped_column(Numeric(12, 2), server_default=text("0"))
    reason: Mapped[str] = mapped_column(Text)
    requested_by: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="RESTRICT"))
    decided_by: Mapped[Optional[uuid.UUID]] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="RESTRICT"))
    decision_note: Mapped[Optional[str]] = mapped_column(Text)
    provider_refund_trx_id: Mapped[Optional[str]] = mapped_column(String(100))
    reference: Mapped[Optional[str]] = mapped_column(String(100))
    failure_reason: Mapped[Optional[str]] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    decided_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    completed_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class PayoutAccount(Base):
    """The bKash number a farmer or driver is paid to. An admin verifies it; any edit
    makes it unverified again."""
    __tablename__ = "payout_accounts"

    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="CASCADE"), primary_key=True)
    provider: Mapped[str] = mapped_column(String(20), server_default=text("'bkash'"))
    account_number: Mapped[str] = mapped_column(String(11))
    holder_name: Mapped[str] = mapped_column(String(100))
    account_type: Mapped[str] = mapped_column(String(20), server_default=text("'personal'"))
    status: Mapped[str] = mapped_column(String(20), server_default=text("'unverified'"))
    verified_by: Mapped[Optional[uuid.UUID]] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="SET NULL"))
    verified_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    rejection_reason: Mapped[Optional[str]] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class PayoutRequest(Base):
    """A withdrawal. Settled manually by an admin who records the transfer reference."""
    __tablename__ = "payout_requests"

    __table_args__ = (
        UniqueConstraint("idempotency_key", name="uq_payout_requests_idempotency_key"),
        Index("ux_payout_requests_one_open", "user_id", unique=True,
              postgresql_where=text(f"status IN {OPEN_PAYOUT_STATUSES}"),
              sqlite_where=text(f"status IN {OPEN_PAYOUT_STATUSES}")),
        Index("ix_payout_requests_user_created", "user_id", text("created_at DESC")),
        Index("ix_payout_requests_status_created", "status", "created_at"),
    )

    payout_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="RESTRICT"))
    amount: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    fee: Mapped[Decimal] = mapped_column(Numeric(12, 2), server_default=text("0"))
    net_amount: Mapped[Decimal] = mapped_column(Numeric(12, 2))
    method: Mapped[str] = mapped_column(String(20), server_default=text("'manual_bkash'"))
    account_number: Mapped[str] = mapped_column(String(11))
    holder_name: Mapped[str] = mapped_column(String(100))
    status: Mapped[str] = mapped_column(String(20), server_default=text("'requested'"))
    idempotency_key: Mapped[str] = mapped_column(String(80))
    reference: Mapped[Optional[str]] = mapped_column(String(100))
    admin_note: Mapped[Optional[str]] = mapped_column(Text)
    decided_by: Mapped[Optional[uuid.UUID]] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="RESTRICT"))
    decided_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    completed_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class LedgerJournal(Base):
    """One balanced financial event. unique_key makes posting it idempotent."""
    __tablename__ = "ledger_journals"

    __table_args__ = (
        UniqueConstraint("unique_key", name="uq_ledger_journals_unique_key"),
        Index("ix_ledger_journals_order", "order_id"),
        Index("ix_ledger_journals_created", text("created_at DESC")),
    )

    journal_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    unique_key: Mapped[str] = mapped_column(String(120))
    kind: Mapped[str] = mapped_column(String(40))
    order_id: Mapped[Optional[uuid.UUID]] = mapped_column(UUID(as_uuid=True), ForeignKey("orders.order_id", ondelete="RESTRICT"))
    payment_id: Mapped[Optional[uuid.UUID]] = mapped_column(UUID(as_uuid=True), ForeignKey("order_payments.payment_id", ondelete="RESTRICT"))
    refund_id: Mapped[Optional[uuid.UUID]] = mapped_column(UUID(as_uuid=True), ForeignKey("refunds.refund_id", ondelete="RESTRICT"))
    payout_id: Mapped[Optional[uuid.UUID]] = mapped_column(UUID(as_uuid=True), ForeignKey("payout_requests.payout_id", ondelete="RESTRICT"))
    collection_id: Mapped[Optional[uuid.UUID]] = mapped_column(UUID(as_uuid=True), ForeignKey("cod_collections.collection_id", ondelete="RESTRICT"))
    memo: Mapped[Optional[str]] = mapped_column(Text)
    created_by: Mapped[Optional[uuid.UUID]] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="RESTRICT"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class LedgerEntry(Base):
    """A signed amount on one account (debit positive). Append-only."""
    __tablename__ = "ledger_entries"

    __table_args__ = (
        Index("ix_ledger_entries_journal", "journal_id"),
        Index("ix_ledger_entries_user_account", "user_id", "account"),
        Index("ix_ledger_entries_order_account", "order_id", "account"),
        Index("ix_ledger_entries_account_created", "account", "created_at"),
    )

    entry_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    journal_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("ledger_journals.journal_id", ondelete="RESTRICT"))
    account: Mapped[str] = mapped_column(String(30))
    user_id: Mapped[Optional[uuid.UUID]] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="RESTRICT"))
    order_id: Mapped[Optional[uuid.UUID]] = mapped_column(UUID(as_uuid=True), ForeignKey("orders.order_id", ondelete="RESTRICT"))
    amount: Mapped[Decimal] = mapped_column(Numeric(14, 2))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class FinanceAuditLog(Base):
    """Append-only record of every admin finance action."""
    __tablename__ = "finance_audit_log"

    __table_args__ = (
        Index("ix_finance_audit_log_created", text("created_at DESC")),
        Index("ix_finance_audit_log_target", "target_type", "target_id"),
    )

    audit_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    actor_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="RESTRICT"))
    action: Mapped[str] = mapped_column(String(60))
    target_type: Mapped[str] = mapped_column(String(30))
    target_id: Mapped[Optional[uuid.UUID]] = mapped_column(UUID(as_uuid=True))
    detail: Mapped[dict] = mapped_column(JSONB, server_default=text("'{}'::jsonb"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

# ==========================================================================
# N. Photos, videos and voice messages (migration 013)
# ==========================================================================
# Only metadata: the files are in object storage (src/services/media_storage.py).
class MediaAsset(Base):
    __tablename__ = "media_assets"

    __table_args__ = (
        CheckConstraint("kind IN ('image', 'video', 'audio')", name="ck_media_assets_kind"),
        CheckConstraint("size_bytes > 0 AND size_bytes <= 524288000", name="ck_media_assets_size"),
        CheckConstraint("poster_key IS NULL OR kind = 'video'", name="ck_media_assets_poster"),
        Index("ix_media_assets_owner_created", "owner_id", text("created_at DESC")),
    )

    asset_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    owner_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="RESTRICT"))
    kind: Mapped[str] = mapped_column(String(8))
    mime_type: Mapped[str] = mapped_column(String(40))
    size_bytes: Mapped[int] = mapped_column(BigInteger)
    duration_seconds: Mapped[Optional[Decimal]] = mapped_column(Numeric(8, 2))
    storage_key: Mapped[str] = mapped_column(String(200), unique=True)
    poster_key: Mapped[Optional[str]] = mapped_column(String(200), unique=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    deleted_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))


class ListingMediaAsset(Base):
    """Videos of a crop listing (its photos stay in listing_media, migration 003)."""
    __tablename__ = "listing_media_assets"

    __table_args__ = (CheckConstraint("position BETWEEN 0 AND 99", name="ck_listing_media_assets_position"),)

    listing_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("listings.listing_id", ondelete="CASCADE"), primary_key=True)
    asset_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("media_assets.asset_id", ondelete="CASCADE"), primary_key=True, unique=True)
    position: Mapped[int] = mapped_column(SmallInteger, server_default=text("0"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class BuyRequestMedia(Base):
    """Reference photos and videos of a buyer's request."""
    __tablename__ = "buy_request_media"

    __table_args__ = (CheckConstraint("position BETWEEN 0 AND 99", name="ck_buy_request_media_position"),)

    request_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("buy_requests.request_id", ondelete="CASCADE"), primary_key=True)
    asset_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("media_assets.asset_id", ondelete="CASCADE"), primary_key=True, unique=True)
    position: Mapped[int] = mapped_column(SmallInteger, server_default=text("0"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
