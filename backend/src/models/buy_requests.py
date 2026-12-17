from datetime import date, datetime
from decimal import Decimal
from typing import Optional
import uuid

from sqlalchemy import (
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column
from src.models.models import pg_enum
from src.core.database import Base
from src.schemas.enums import SellingUnit

class FarmerCrop(Base):
    __tablename__ = "farmer_crops"
    __table_args__ = (Index("ix_farmer_crops_crop", "crop_id"),)  # migration 010

    farmer_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("users.user_id", ondelete="CASCADE"),
        primary_key=True,
    )
    crop_id: Mapped[int] = mapped_column(
        Integer,
        ForeignKey("crops.crop_id", ondelete="CASCADE"),
        primary_key=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class BuyRequest(Base):
    __tablename__ = "buy_requests"
    # migration 010
    __table_args__ = (
        CheckConstraint("quantity_kg > 0 AND filled_qty_kg >= 0", name="ck_buy_requests_quantity_kg"),
        CheckConstraint("price_low >= 0 AND price_high >= price_low", name="ck_buy_requests_price_range"),
        CheckConstraint(
            "catchment_level IN ('country', 'division', 'district', 'upazila', 'union')",
            name="ck_buy_requests_catchment_level",
        ),
        CheckConstraint(
            "status IN ('open', 'full', 'closed', 'fulfilled', 'cancelled')", name="ck_buy_requests_status"
        ),
        Index("ix_buy_requests_buyer_created", "buyer_id", text("created_at DESC")),
        Index("ix_buy_requests_crop_status", "crop_id", "status"),
    )

    request_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, server_default=func.gen_random_uuid()
    )
    buyer_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("users.user_id", ondelete="RESTRICT"),
        nullable=False,
    )
    crop_id: Mapped[int] = mapped_column(
        Integer,
        ForeignKey("crops.crop_id", ondelete="RESTRICT"),
        nullable=False,
    )
    quantity_kg: Mapped[Decimal] = mapped_column(Numeric(12, 2), nullable=False)
    selling_unit: Mapped[SellingUnit] = mapped_column(pg_enum(SellingUnit), server_default=text("'kg'"), default=SellingUnit.KG)
    filled_qty_kg: Mapped[Decimal] = mapped_column(
        Numeric(12, 2), nullable=False, server_default="0"
    )
    price_low: Mapped[Optional[Decimal]] = mapped_column(Numeric(10, 2), nullable=False)
    price_high: Mapped[Decimal] = mapped_column(Numeric(10, 2), nullable=False)
    delivery_union_id: Mapped[int] = mapped_column(
        Integer,
        ForeignKey("unions.union_id"),
        nullable=False,
    )
    delivery_address: Mapped[str] = mapped_column(Text, nullable=False)
    needed_by: Mapped[date] = mapped_column(Date, nullable=False)
    bids_close_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    quality_notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    catchment_level: Mapped[str] = mapped_column(Text, nullable=False)
    catchment_division_id: Mapped[Optional[int]] = mapped_column(
        Integer, ForeignKey("divisions.division_id"), nullable=True
    )
    catchment_district_id: Mapped[Optional[int]] = mapped_column(
        Integer, ForeignKey("districts.district_id"), nullable=True
    )
    catchment_upazila_id: Mapped[Optional[int]] = mapped_column(
        Integer, ForeignKey("upazilas.upazila_id"), nullable=True
    )
    catchment_union_id: Mapped[Optional[int]] = mapped_column(
        Integer, ForeignKey("unions.union_id"), nullable=True
    )

    status: Mapped[str] = mapped_column(Text, nullable=False, server_default="open")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class Bid(Base):
    __tablename__ = "bids"
    # migration 010
    __table_args__ = (
        UniqueConstraint("request_id", "farmer_id", name="uq_bids_request_farmer"),
        CheckConstraint(
            "offered_qty_kg > 0 AND price_per_kg >= 0 AND (accepted_qty_kg IS NULL"
            " OR (accepted_qty_kg > 0 AND accepted_qty_kg <= offered_qty_kg))",
            name="ck_bids_quantities",
        ),
        CheckConstraint(
            "status IN ('submitted', 'accepted', 'rejected', 'withdrawn', 'expired', 'cancelled')",
            name="ck_bids_status",
        ),
        Index("ix_bids_farmer_created", "farmer_id", text("created_at DESC")),
    )

    bid_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, server_default=func.gen_random_uuid()
    )
    request_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("buy_requests.request_id", ondelete="CASCADE"),
        nullable=False,
    )
    farmer_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("users.user_id", ondelete="RESTRICT"),
        nullable=False,
    )
    offered_qty_kg: Mapped[Decimal] = mapped_column(Numeric(10, 2), nullable=False)
    price_per_kg: Mapped[Decimal] = mapped_column(Numeric(10, 2), nullable=False)
    ready_by: Mapped[date] = mapped_column(Date, nullable=False)
    pickup_union_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("unions.union_id"), nullable=False
    )
    pickup_address: Mapped[str] = mapped_column(Text, nullable=False)
    note: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    accepted_qty_kg: Mapped[Optional[Decimal]] = mapped_column(Numeric(10, 2), nullable=True)
    status: Mapped[str] = mapped_column(Text, nullable=False, server_default="submitted")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )