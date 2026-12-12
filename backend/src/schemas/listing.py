from pydantic import BaseModel,Field
from decimal import Decimal
from uuid import UUID
from src.schemas.enums import(
    ListingGrade,
    ListingCreatedVia,
    ListingMediaMediaType,
    ListingStatus,
    SampleRequestStatus
)
from datetime import date, datetime
from src.schemas.grography import GeoPoint
from typing import Any

class ListingCreate(BaseModel):
    """Payload to insert into `listings`."""
    farmer_id: UUID
    crop_id: int
    union_id: int | None = None
    collection_point_id: UUID | None = None
    quantity_kg: Decimal = Field(max_digits=10, decimal_places=2, gt=0)
    available_qty_kg: Decimal | None = Field(None, max_digits=10, decimal_places=2, ge=0)
    asking_price_per_kg: Decimal = Field(max_digits=10, decimal_places=2, ge=0)
    grade: ListingGrade | None = None
    harvest_date: date | None = None
    available_from: datetime | None = None
    expires_at: datetime | None = None
    location: GeoPoint | None = None
    created_via: ListingCreatedVia | None = None
    status: ListingStatus | None = ListingStatus.ACTIVE

class Listing(BaseModel):
    """Row of `listings` (PK: listing_id)."""
    listing_id: UUID
    farmer_id: UUID
    crop_id: int
    union_id: int | None = None
    collection_point_id: UUID | None = None
    quantity_kg: Decimal
    available_qty_kg: Decimal
    asking_price_per_kg: Decimal
    grade: ListingGrade | None = None
    harvest_date: date | None = None
    available_from: datetime | None = None
    expires_at: datetime | None = None
    location: Any | None = None
    created_via: ListingCreatedVia | None = None
    status: ListingStatus | None = None
    created_at: datetime | None = None

class ListingMediaCreate(BaseModel):
    """Payload to insert into `listing_media`."""
    listing_id: UUID
    storage_url: str
    media_type: ListingMediaMediaType | None = None

class ListingMedia(BaseModel):
    """Row of `listing_media` (PK: media_id)."""
    media_id: UUID
    listing_id: UUID
    storage_url: str
    media_type: ListingMediaMediaType | None = None

class SampleRequestCreate(BaseModel):
    """Payload to insert into `sample_requests`."""
    listing_id: UUID
    buyer_id: UUID
    quantity_kg: Decimal | None = Field(None, max_digits=6, decimal_places=2, gt=0)
    status: SampleRequestStatus | None = SampleRequestStatus.REQUESTED
    feedback: str | None = None
    delivered_at: datetime | None = None

class SampleRequest(BaseModel):
    """Row of `sample_requests` (PK: sample_id)."""
    sample_id: UUID
    listing_id: UUID
    buyer_id: UUID
    quantity_kg: Decimal | None = None
    status: SampleRequestStatus | None = None
    feedback: str | None = None
    requested_at: datetime | None = None
    delivered_at: datetime | None = None
