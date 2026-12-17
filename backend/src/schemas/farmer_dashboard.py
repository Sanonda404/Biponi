from datetime import date, datetime
from decimal import Decimal
from typing import Annotated, Literal, Optional
from uuid import UUID
from pydantic import BaseModel, ConfigDict, Field, PlainSerializer

from src.schemas.marketplace import ListingPhoto

# The dashboard's TypeScript types read these as numbers (it formats them with toFixed and
# toLocaleString), so they are JSON numbers here, not the two-place strings of the trade API.
Num = Annotated[Decimal, PlainSerializer(float, return_type=float, when_used="json")]
SellingUnitName = Literal["kg", "piece", "maund"]


class DashboardSummary(BaseModel):
    active_listings_count: int
    # Stock of active listings, per selling unit: kg and pieces are never added together.
    total_available_kg: Num
    total_available_pieces: Num = Decimal("0")
    open_negotiations_count: int
    pending_offers_count: int
    active_orders_count: int
    completed_orders_count: int
    total_sales_amount_bdt: Num
    unread_notifications_count: int
    avg_rating: Optional[Num] = None


class MarketPriceSnapshot(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    crop_id: int
    crop_name_en: str
    crop_name_bn: str
    district_id: int
    district_name_en: str
    price_per_kg: Optional[Num] = None
    recorded_on: Optional[date] = None
    latest_forecast_price: Optional[Num] = None
    forecast_date: Optional[date] = None


class ActiveListingItem(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    listing_id: UUID
    crop_id: int
    crop_name_en: str
    crop_name_bn: str
    selling_unit: SellingUnitName = "kg"  # unit of the quantities and the price
    quantity_kg: Num
    available_qty_kg: Num
    asking_price_per_kg: Num
    status: Optional[str] = None
    harvest_date: Optional[date] = None
    expires_at: Optional[datetime] = None
    # The post's media, exactly as buyers get it (listing_services._media_for): the first photo
    # is the cover. Older clients ignore these.
    photo_url: Optional[str] = None
    photos: list[ListingPhoto] = Field(default_factory=list)


class RecentOrderItem(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    order_id: UUID
    listing_id: UUID
    crop_name_en: str
    crop_name_bn: str
    buyer_id: UUID
    buyer_name: str
    selling_unit: SellingUnitName = "kg"  # the listing's unit: of quantity_kg and price_per_kg
    quantity_kg: Optional[Num] = None
    price_per_kg: Optional[Num] = None
    total_amount: Optional[Num] = None
    status: Optional[str] = None
    confirmed_at: Optional[datetime] = None


class FarmerDashboardResponse(BaseModel):
    user_id: UUID
    full_name: str
    union_id: Optional[int] = None
    district_id: Optional[int] = None
    land_size_decimal: Optional[Num] = None
    main_crops: list[str] = []
    summary: DashboardSummary
    recent_listings: list[ActiveListingItem]
    recent_orders: list[RecentOrderItem]
    market_prices: list[MarketPriceSnapshot]