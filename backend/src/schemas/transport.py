from pydantic import BaseModel, Field
from uuid import UUID
from decimal import Decimal
from datetime import datetime, date
from src.schemas.enums import(
    TransportJobStatus,
)
from typing import Any, Literal
from src.schemas.grography import GeoPoint

class TransportJobCreate(BaseModel):
    """Payload to insert into `transport_jobs`."""
    driver_id: UUID | None = None
    agreed_fare: Decimal | None = Field(None, max_digits=10, decimal_places=2)
    total_load_kg: Decimal | None = Field(None, max_digits=10, decimal_places=2)
    load_fill_pct: Decimal | None = Field(None, max_digits=5, decimal_places=2, ge=0, le=100)
    route_geom: list[GeoPoint] | None = None
    scheduled_at: datetime | None = None
    status: TransportJobStatus | None = TransportJobStatus.OPEN

class TransportJob(BaseModel):
    """Row of `transport_jobs` (PK: job_id)."""
    job_id: UUID
    driver_id: UUID | None = None
    agreed_fare: Decimal | None = None
    total_load_kg: Decimal | None = None
    load_fill_pct: Decimal | None = None
    route_geom: Any | None = None
    scheduled_at: datetime | None = None
    status: TransportJobStatus | None = None

class TransportJobOrderCreate(BaseModel):
    """Payload to insert into `transport_job_orders`."""
    job_id: UUID
    order_id: UUID
    pickup_sequence: int | None = None
    pickup_location: GeoPoint | None = None
    fare_share: Decimal | None = Field(None, max_digits=10, decimal_places=2)

class TransportJobOrder(BaseModel):
    """Row of `transport_job_orders` (PK: job_id, order_id)."""
    job_id: UUID
    order_id: UUID
    pickup_sequence: int | None = None
    pickup_location: Any | None = None
    fare_share: Decimal | None = None

class DeliveryProgressCreate(BaseModel):
    """Payload to insert into `delivery_progress`."""
    job_id: UUID
    progress_pct: Literal[0, 25, 50, 75, 100] | None = None
    current_location: GeoPoint | None = None
    note: str | None = None

class DeliveryProgress(BaseModel):
    """Row of `delivery_progress` (PK: progress_id)."""
    progress_id: UUID
    job_id: UUID
    progress_pct: Literal[0, 25, 50, 75, 100] | None = None
    current_location: Any | None = None
    note: str | None = None
    reported_at: datetime | None = None
