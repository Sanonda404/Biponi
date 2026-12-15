from datetime import date, datetime
from decimal import Decimal
from typing import Optional
import uuid

from sqlalchemy import (
    Date,
    DateTime,
    ForeignKey,
    Integer,
    Numeric,
    Text,
    UniqueConstraint,
    func,
)
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from src.core.database import Base  # adjust to your declarative Base import


class FarmerCrop(Base):
    __tablename__ = "farmer_crops"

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
    __table_args__ = (UniqueConstraint("request_id", "farmer_id", name="uq_bids_request_farmer"),)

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