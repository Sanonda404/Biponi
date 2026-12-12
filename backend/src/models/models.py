from __future__ import annotations

import uuid
from datetime import date, datetime
from decimal import Decimal
from typing import Any, Optional

from geoalchemy2 import Geography, Geometry
from sqlalchemy import (
    ARRAY, BigInteger, Boolean, CheckConstraint, Date, DateTime, Enum, ForeignKey,
    Identity, Integer, Numeric, SmallInteger, String, Text, UniqueConstraint, func, text,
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
    FeeLedgerFeeType,
    GroupDealDealType,
    GroupDealMemberStatus,
    GroupDealStatus,
    InputItemCategory,
    Language,
    ListingCreatedVia,
    ListingGrade,
    ListingMediaMediaType,
    ListingStatus,
    MarketPriceSource,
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
    )

    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    phone: Mapped[str] = mapped_column(String(15), unique=True)
    # Firebase Authentication UID. NULL for SMS/voice-only users who never signed in with
    # the app. Added by migrations/001_add_firebase_uid_to_users.sql.
    firebase_uid: Mapped[Optional[str]] = mapped_column(String(128), unique=True, index=True)
    full_name: Mapped[str] = mapped_column(String(120))
    role: Mapped[UserRole] = mapped_column(pg_enum(UserRole))
    preferred_language: Mapped[Optional[Language]] = mapped_column(pg_enum(Language), server_default=text("'bn'"))
    has_smartphone: Mapped[Optional[bool]] = mapped_column(Boolean, server_default=text("false"))
    union_id: Mapped[Optional[int]] = mapped_column(Integer, ForeignKey("unions.union_id", ondelete="SET NULL"))
    is_verified: Mapped[Optional[bool]] = mapped_column(Boolean, server_default=text("false"))
    avg_rating: Mapped[Optional[Decimal]] = mapped_column(Numeric(3, 2))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    # relationships
    union: Mapped[Optional["Union"]] = relationship(foreign_keys="User.union_id", lazy="raise")
    farmer_profile: Mapped[Optional["FarmerProfile"]] = relationship(foreign_keys="FarmerProfile.user_id", lazy="raise", uselist=False, back_populates="user", cascade="all, delete-orphan", passive_deletes=True)
    buyer_profile: Mapped[Optional["BuyerProfile"]] = relationship(foreign_keys="BuyerProfile.user_id", lazy="raise", uselist=False, back_populates="user", cascade="all, delete-orphan", passive_deletes=True)
    driver_profile: Mapped[Optional["DriverProfile"]] = relationship(foreign_keys="DriverProfile.user_id", lazy="raise", uselist=False, back_populates="user", cascade="all, delete-orphan", passive_deletes=True)
    verified_badges: Mapped[list["VerifiedBadge"]] = relationship(foreign_keys="VerifiedBadge.user_id", lazy="raise", back_populates="user", cascade="all, delete-orphan", passive_deletes=True)
    thread_participants: Mapped[list["ThreadParticipant"]] = relationship(foreign_keys="ThreadParticipant.user_id", lazy="raise", back_populates="user", cascade="all, delete-orphan", passive_deletes=True)
    group_deal_members: Mapped[list["GroupDealMember"]] = relationship(foreign_keys="GroupDealMember.user_id", lazy="raise", back_populates="user", cascade="all, delete-orphan", passive_deletes=True)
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

    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="CASCADE"), primary_key=True)
    license_no: Mapped[Optional[str]] = mapped_column(String(40), unique=True)
    vehicle_type: Mapped[Optional[DriverProfileVehicleType]] = mapped_column(pg_enum(DriverProfileVehicleType))
    vehicle_reg_no: Mapped[Optional[str]] = mapped_column(String(30), unique=True)
    capacity_kg: Mapped[Optional[Decimal]] = mapped_column(Numeric(10, 2))
    is_available: Mapped[Optional[bool]] = mapped_column(Boolean, server_default=text("true"))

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
        CheckConstraint("quantity_kg > 0", name="ck_listings_quantity_kg"),
        CheckConstraint("available_qty_kg >= 0", name="ck_listings_available_qty_kg"),
        CheckConstraint("asking_price_per_kg >= 0", name="ck_listings_asking_price_per_kg"),
        CheckConstraint("available_qty_kg IS NULL OR available_qty_kg <= quantity_kg", name="ck_listings_available_le_quantity"),
    )

    listing_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    farmer_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="RESTRICT"))
    crop_id: Mapped[int] = mapped_column(Integer, ForeignKey("crops.crop_id", ondelete="RESTRICT"))
    union_id: Mapped[Optional[int]] = mapped_column(Integer, ForeignKey("unions.union_id", ondelete="SET NULL"))
    collection_point_id: Mapped[Optional[uuid.UUID]] = mapped_column(UUID(as_uuid=True), ForeignKey("collection_points.point_id", ondelete="SET NULL"))
    quantity_kg: Mapped[Decimal] = mapped_column(Numeric(10, 2))
    available_qty_kg: Mapped[Decimal] = mapped_column(Numeric(10, 2))
    asking_price_per_kg: Mapped[Decimal] = mapped_column(Numeric(10, 2))
    grade: Mapped[Optional[ListingGrade]] = mapped_column(pg_enum(ListingGrade))
    harvest_date: Mapped[Optional[date]] = mapped_column(Date)
    available_from: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    expires_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    location: Mapped[Optional[Any]] = mapped_column(Geography(geometry_type='POINT', srid=4326, spatial_index=False))
    created_via: Mapped[Optional[ListingCreatedVia]] = mapped_column(pg_enum(ListingCreatedVia))
    status: Mapped[Optional[ListingStatus]] = mapped_column(pg_enum(ListingStatus), server_default=text("'active'"))
    created_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), server_default=func.now())

    # relationships
    farmer: Mapped["User"] = relationship(foreign_keys="Listing.farmer_id", lazy="raise")
    crop: Mapped["Crop"] = relationship(foreign_keys="Listing.crop_id", lazy="raise")
    union: Mapped[Optional["Union"]] = relationship(foreign_keys="Listing.union_id", lazy="raise")
    collection_point: Mapped[Optional["CollectionPoint"]] = relationship(foreign_keys="Listing.collection_point_id", lazy="raise")
    listing_media: Mapped[list["ListingMedia"]] = relationship(foreign_keys="ListingMedia.listing_id", lazy="raise", back_populates="listing", cascade="all, delete-orphan", passive_deletes=True)
    sample_requests: Mapped[list["SampleRequest"]] = relationship(foreign_keys="SampleRequest.listing_id", lazy="raise", back_populates="listing", cascade="all, delete-orphan", passive_deletes=True)

class ListingMedia(Base):
    __tablename__ = "listing_media"

    media_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    listing_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("listings.listing_id", ondelete="CASCADE"))
    storage_url: Mapped[str] = mapped_column(Text)
    media_type: Mapped[Optional[ListingMediaMediaType]] = mapped_column(pg_enum(ListingMediaMediaType))

    # relationships
    listing: Mapped["Listing"] = relationship(foreign_keys="ListingMedia.listing_id", lazy="raise", back_populates="listing_media")

class SampleRequest(Base):
    __tablename__ = "sample_requests"

    __table_args__ = (
        CheckConstraint("quantity_kg > 0", name="ck_sample_requests_quantity_kg"),
    )

    sample_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    listing_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("listings.listing_id", ondelete="CASCADE"))
    buyer_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="RESTRICT"))
    quantity_kg: Mapped[Optional[Decimal]] = mapped_column(Numeric(6, 2))
    status: Mapped[Optional[SampleRequestStatus]] = mapped_column(pg_enum(SampleRequestStatus), server_default=text("'requested'"))
    feedback: Mapped[Optional[str]] = mapped_column(Text)
    requested_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), server_default=func.now())
    delivered_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))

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

    # relationships
    thread: Mapped["NegotiationThread"] = relationship(foreign_keys="Offer.thread_id", lazy="raise", back_populates="offers")
    proposed_by_user: Mapped["User"] = relationship(foreign_keys="Offer.proposed_by", lazy="raise")
    parent_offer: Mapped[Optional["Offer"]] = relationship(foreign_keys="Offer.parent_offer_id", lazy="raise", remote_side="Offer.offer_id")

class ChatMessage(Base):
    __tablename__ = "chat_messages"

    message_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    thread_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("negotiation_threads.thread_id", ondelete="CASCADE"))
    sender_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="RESTRICT"))
    message_type: Mapped[Optional[ChatMessageMessageType]] = mapped_column(pg_enum(ChatMessageMessageType))
    body: Mapped[Optional[str]] = mapped_column(Text)
    voice_url: Mapped[Optional[str]] = mapped_column(Text)
    offer_id: Mapped[Optional[uuid.UUID]] = mapped_column(UUID(as_uuid=True), ForeignKey("offers.offer_id", ondelete="SET NULL"))
    sent_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), server_default=func.now())
    read_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))

    # relationships
    thread: Mapped["NegotiationThread"] = relationship(foreign_keys="ChatMessage.thread_id", lazy="raise", back_populates="chat_messages")
    sender: Mapped["User"] = relationship(foreign_keys="ChatMessage.sender_id", lazy="raise")
    offer: Mapped[Optional["Offer"]] = relationship(foreign_keys="ChatMessage.offer_id", lazy="raise")


# ==========================================================================
# F. Group Buying / Selling
# ==========================================================================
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

    # relationships
    crop: Mapped[Optional["Crop"]] = relationship(foreign_keys="GroupDeal.crop_id", lazy="raise")
    input: Mapped[Optional["InputItem"]] = relationship(foreign_keys="GroupDeal.input_id", lazy="raise")
    created_by_user: Mapped["User"] = relationship(foreign_keys="GroupDeal.created_by", lazy="raise")
    district: Mapped[Optional["District"]] = relationship(foreign_keys="GroupDeal.district_id", lazy="raise")
    group_deal_members: Mapped[list["GroupDealMember"]] = relationship(foreign_keys="GroupDealMember.group_deal_id", lazy="raise", back_populates="group_deal", cascade="all, delete-orphan", passive_deletes=True)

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

    # relationships
    group_deal: Mapped["GroupDeal"] = relationship(foreign_keys="GroupDealMember.group_deal_id", lazy="raise", back_populates="group_deal_members")
    user: Mapped["User"] = relationship(foreign_keys="GroupDealMember.user_id", lazy="raise", back_populates="group_deal_members")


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
    )

    order_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    listing_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("listings.listing_id", ondelete="RESTRICT"))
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

    # relationships
    listing: Mapped["Listing"] = relationship(foreign_keys="Order.listing_id", lazy="raise")
    farmer: Mapped["User"] = relationship(foreign_keys="Order.farmer_id", lazy="raise")
    buyer: Mapped["User"] = relationship(foreign_keys="Order.buyer_id", lazy="raise")
    accepted_offer: Mapped[Optional["Offer"]] = relationship(foreign_keys="Order.accepted_offer_id", lazy="raise")
    group_deal: Mapped[Optional["GroupDeal"]] = relationship(foreign_keys="Order.group_deal_id", lazy="raise")

class TransportJob(Base):
    __tablename__ = "transport_jobs"

    __table_args__ = (
        CheckConstraint("load_fill_pct BETWEEN 0 AND 100", name="ck_transport_jobs_load_fill_pct"),
    )

    job_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    driver_id: Mapped[Optional[uuid.UUID]] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="SET NULL"))
    agreed_fare: Mapped[Optional[Decimal]] = mapped_column(Numeric(10, 2))
    total_load_kg: Mapped[Optional[Decimal]] = mapped_column(Numeric(10, 2))
    load_fill_pct: Mapped[Optional[Decimal]] = mapped_column(Numeric(5, 2))
    route_geom: Mapped[Optional[Any]] = mapped_column(Geography(geometry_type='LINESTRING', srid=4326, spatial_index=False))
    scheduled_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    status: Mapped[Optional[TransportJobStatus]] = mapped_column(pg_enum(TransportJobStatus), server_default=text("'open'"))

    # relationships
    driver: Mapped[Optional["User"]] = relationship(foreign_keys="TransportJob.driver_id", lazy="raise")
    transport_job_orders: Mapped[list["TransportJobOrder"]] = relationship(foreign_keys="TransportJobOrder.job_id", lazy="raise", back_populates="job", cascade="all, delete-orphan", passive_deletes=True)
    delivery_progress: Mapped[list["DeliveryProgress"]] = relationship(foreign_keys="DeliveryProgress.job_id", lazy="raise", back_populates="job", cascade="all, delete-orphan", passive_deletes=True)

class TransportJobOrder(Base):
    __tablename__ = "transport_job_orders"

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
        CheckConstraint("progress_pct IN (0,25,50,75,100)", name="ck_delivery_progress_progress_pct"),
    )

    progress_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    job_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("transport_jobs.job_id", ondelete="CASCADE"))
    progress_pct: Mapped[Optional[int]] = mapped_column(SmallInteger)
    current_location: Mapped[Optional[Any]] = mapped_column(Geography(geometry_type='POINT', srid=4326, spatial_index=False))
    note: Mapped[Optional[str]] = mapped_column(Text)
    reported_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), server_default=func.now())

    # relationships
    job: Mapped["TransportJob"] = relationship(foreign_keys="DeliveryProgress.job_id", lazy="raise", back_populates="delivery_progress")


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
    group_deal: Mapped[Optional["GroupDeal"]] = relationship(foreign_keys="FeeLedger.group_deal_id", lazy="raise")
    charged_to_user: Mapped["User"] = relationship(foreign_keys="FeeLedger.charged_to", lazy="raise")

class Dispute(Base):
    __tablename__ = "disputes"

    dispute_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    order_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("orders.order_id", ondelete="RESTRICT"))
    raised_by: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="RESTRICT"))
    reason: Mapped[Optional[DisputeReason]] = mapped_column(pg_enum(DisputeReason))
    description: Mapped[Optional[str]] = mapped_column(Text)
    status: Mapped[Optional[DisputeStatus]] = mapped_column(pg_enum(DisputeStatus), server_default=text("'open'"))
    resolution: Mapped[Optional[str]] = mapped_column(Text)
    created_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), server_default=func.now())
    resolved_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))

    # relationships
    order: Mapped["Order"] = relationship(foreign_keys="Dispute.order_id", lazy="raise")
    raised_by_user: Mapped["User"] = relationship(foreign_keys="Dispute.raised_by", lazy="raise")

class Rating(Base):
    __tablename__ = "ratings"

    __table_args__ = (
        UniqueConstraint('order_id', 'rater_id', 'ratee_id', name="uq_ratings_order_id_rater_id_ratee_id"),
        CheckConstraint("score BETWEEN 1 AND 5", name="ck_ratings_score"),
        CheckConstraint("rater_id <> ratee_id", name="ck_ratings_rater_ne_ratee"),
    )

    rating_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()"))
    order_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("orders.order_id", ondelete="RESTRICT"))
    rater_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="RESTRICT"))
    ratee_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="RESTRICT"))
    score: Mapped[Optional[int]] = mapped_column(SmallInteger)
    comment: Mapped[Optional[str]] = mapped_column(Text)
    created_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), server_default=func.now())

    # relationships
    order: Mapped["Order"] = relationship(foreign_keys="Rating.order_id", lazy="raise")
    rater: Mapped["User"] = relationship(foreign_keys="Rating.rater_id", lazy="raise")
    ratee: Mapped["User"] = relationship(foreign_keys="Rating.ratee_id", lazy="raise")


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