"""Buyer marketplace: read-only views of farmer listings.

These are response models only. Listings are created and managed by the farmer side
(listings / listing_media tables); the marketplace never writes them.

Privacy: a listing exposes the farmer's PUBLIC profile only (name, verification,
rating, member since). Phone number, Firebase UID and user_id are never returned.
"""

import unicodedata
from datetime import date, datetime
from decimal import Decimal
from enum import Enum
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, computed_field

from src.core.products import ProductGroup, group_of

from src.schemas.enums import (
    CropCategory,
    CropDefaultUnit,
    ListingGrade,
    ListingMediaMediaType,
    ListingStatus,
    SellingUnit,
)

MAX_PAGE_SIZE = 48
DEFAULT_PAGE_SIZE = 12
MAX_SEARCH_LENGTH = 80


def clean_description(value: str | None) -> str | None:
    """Listing description as stored: NFC, no control characters except line breaks,
    trailing spaces trimmed, at most two blank lines in a row; empty means none."""
    if value is None:
        return None
    text = unicodedata.normalize("NFC", value).replace("\r\n", "\n").replace("\r", "\n")
    text = "".join(ch for ch in text if ch in "\n\t" or unicodedata.category(ch) not in ("Cc", "Cf")
                   or ch in "\u200c\u200d")  # keep ZWNJ/ZWJ: Bangla conjuncts need them
    lines = [line.rstrip() for line in text.replace("\t", " ").split("\n")]
    out: list[str] = []
    for line in lines:
        if not line and len(out) >= 2 and not out[-1] and not out[-2]:
            continue
        out.append(line)
    cleaned = "\n".join(out).strip()
    return cleaned or None


class ListingSort(str, Enum):
    ALL = "all"          # alias/default ordering (newest + active priority)
    NEWEST = "newest"
    PRICE_ASC = "price_asc"
    PRICE_DESC = "price_desc"
    EXPIRES_SOON = "expires_soon"


class _Out(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class CropSummary(_Out):
    crop_id: int
    name_en: str
    name_bn: str
    category: CropCategory | None = None
    default_unit: CropDefaultUnit | None = None

    @computed_field  # migration 016: crops, fish, meat or eggs (derived from the category)
    @property
    def product_group(self) -> ProductGroup:
        return group_of(self.category)


class Place(_Out):
    id: int
    name_en: str
    name_bn: str


class ListingLocation(_Out):
    """Where the produce is: union -> upazila -> district (any level may be unknown)."""

    union: Place | None = None
    upazila: Place | None = None
    district: Place | None = None


class Coordinates(_Out):
    lat: float
    lng: float


class FarmerPublic(_Out):
    full_name: str
    is_verified: bool = False
    # migration 017: an individual farmer or a registered farm (its name and type)
    seller_type: Literal["individual", "farm"] = "individual"
    farm_name: str | None = None
    farm_type: str | None = None
    avg_rating: Decimal | None = None
    # Milestone 7: counted reviews and active community badges (reputation, not identity).
    review_count: int = 0
    community_badges: list[str] = []


class FarmerPublicDetail(FarmerPublic):
    member_since: date | None = None
    active_listings: int = 0


class ListingPhoto(_Out):
    media_id: UUID
    url: str
    media_type: ListingMediaMediaType | None = None


class CollectionPointOut(_Out):
    point_id: UUID
    name: str
    is_active: bool | None = None
    union: Place | None = None
    coordinates: Coordinates | None = None


class ListingCard(_Out):
    """One marketplace card."""

    listing_id: UUID
    crop: CropSummary
    asking_price_per_kg: Decimal
    available_qty_kg: Decimal
    quantity_kg: Decimal
    selling_unit: SellingUnit = SellingUnit.KG  # unit of the quantities and the price
    description: str | None = None
    grade: ListingGrade | None = None
    harvest_date: date | None = None
    available_from: datetime | None = None
    expires_at: datetime | None = None
    created_at: datetime | None = None
    status: ListingStatus | None = None
    farmer: FarmerPublic
    location: ListingLocation | None = None
    photo_url: str | None = None
    photos: list[ListingPhoto] = []
    # migration 016: how a fish, meat or egg product is kept, sourced or packed
    product_details: dict[str, str] | None = None


class ListingPage(_Out):
    items: list[ListingCard]
    total: int
    page: int
    page_size: int
    pages: int


class ListingDetail(ListingCard):
    farmer: FarmerPublicDetail
    photos: list[ListingPhoto] = []
    collection_point: CollectionPointOut | None = None
    coordinates: Coordinates | None = None


class LocationOptions(_Out):
    """Cascading location filter options, read from the geography tables.

    `home` is the signed-in user's own union/upazila/district, when known.
    Every list is empty while the geography tables have not been loaded.
    """

    districts: list[Place]
    upazilas: list[Place] = []
    unions: list[Place] = []
    home: ListingLocation | None = None
