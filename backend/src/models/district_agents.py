import uuid
from datetime import datetime, timezone
from typing import Optional

from sqlalchemy import Boolean, CheckConstraint, DateTime, ForeignKey, Index, Integer, String, Text, text
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

# Replace with your project's Base and Opochila model
from src.core.database import Base
from src.models.models import Upazila


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


class DistrictAgent(Base):
    __tablename__ = "district_agents"

    __table_args__ = (
        Index("idx_district_agents_district_active", "district_id", "is_active"),
        # migration 014: one ACTIVE agent per district (a replaced agent keeps their row)
        Index("ux_district_agents_active_district", "district_id", unique=True,
              postgresql_where=text("is_active"), sqlite_where=text("is_active")),
        CheckConstraint("char_length(name) >= 1", name="ck_district_agents_name"),  # migration 011
    )

    agent_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()")
    )
    user_id: Mapped[Optional[uuid.UUID]] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="SET NULL"), unique=True
    )
    # districts.district_id is an INTEGER (it was mapped as a UUID, which PostgreSQL refuses).
    district_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("districts.district_id", ondelete="RESTRICT"), nullable=False
    )
    name: Mapped[str] = mapped_column(String(150), nullable=False)
    phone_number: Mapped[str] = mapped_column(String(30), unique=True, nullable=False)
    # NULL until the invited agent's first SMS-verified sign-in links it (migration 014).
    firebase_uid: Mapped[Optional[str]] = mapped_column(String(128), unique=True, nullable=True, index=True)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default=text("true"), default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)

    messages: Mapped[list["FarmerMessage"]] = relationship(back_populates="agent", lazy="raise")


class FarmerMessage(Base):
    """Support / problem messages sent by farmers to their district agent / admin."""

    __tablename__ = "farmer_messages"

    __table_args__ = (
        Index("idx_farmer_messages_farmer_created", "farmer_id", "created_at"),
        Index("idx_farmer_messages_district_status", "district_id", "status", "created_at"),
        # migration 011
        CheckConstraint("status IN ('open', 'in_progress', 'resolved')", name="ck_farmer_messages_status"),
        CheckConstraint("char_length(message_text) >= 1", name="ck_farmer_messages_text"),
    )

    message_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()")
    )
    farmer_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="CASCADE"), nullable=False, index=True
    )
    sender_user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="CASCADE"), nullable=False
    )
    district_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("districts.district_id", ondelete="RESTRICT"), nullable=False, index=True
    )
    agent_id: Mapped[Optional[uuid.UUID]] = mapped_column(
        UUID(as_uuid=True), ForeignKey("district_agents.agent_id", ondelete="SET NULL")
    )
    subject: Mapped[Optional[str]] = mapped_column(String(200))
    message_text: Mapped[str] = mapped_column(Text, nullable=False)
    status: Mapped[str] = mapped_column(String(24), nullable=False, server_default=text("'open'"), default="open")
    reply: Mapped[Optional[str]] = mapped_column(Text)
    replied_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=_utcnow)

    agent: Mapped[Optional["DistrictAgent"]] = relationship(back_populates="messages", lazy="raise")