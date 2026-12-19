"""Company-provided drivers of sample deliveries (migration 017).

A new table only: SampleRequest and every other model are unchanged. These drivers are
not Biponi users and have nothing to do with driver_profiles or transport_jobs.
"""

import uuid
from datetime import datetime
from typing import Optional

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, String, func, text
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from src.core.database import Base

SAMPLE_DELIVERY_STAGES = ("assigned", "picked_up", "in_transit", "delivered")


class SampleDelivery(Base):
    __tablename__ = "sample_deliveries"

    __table_args__ = (
        CheckConstraint("stage IN ('assigned', 'picked_up', 'in_transit', 'delivered')",
                        name="ck_sample_deliveries_stage"),
    )

    sample_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("sample_requests.sample_id", ondelete="CASCADE"), primary_key=True
    )
    driver_name: Mapped[str] = mapped_column(String(120), nullable=False)
    driver_phone: Mapped[str] = mapped_column(String(20), nullable=False)
    vehicle_type: Mapped[str] = mapped_column(String(60), nullable=False)
    vehicle_reg_no: Mapped[Optional[str]] = mapped_column(String(40))
    stage: Mapped[str] = mapped_column(String(12), nullable=False, server_default=text("'assigned'"))
    assigned_by: Mapped[Optional[uuid.UUID]] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="SET NULL")
    )
    assigned_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())
    picked_up_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    in_transit_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    delivered_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())
