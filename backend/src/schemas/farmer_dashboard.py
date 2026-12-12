from datetime import date, datetime
from decimal import Decimal
from typing import Optional
from uuid import UUID
from pydantic import BaseModel, ConfigDict


class DashboardSummary(BaseModel):
    active_listings_count: int
    total_available_kg: Decimal
    open_negotiations_count: int
    pending_offers_count: int
    active_orders_count: int
    completed_orders_count: int
    total_sales_amount_bdt: Decimal
    unread_notifications_count: int
    avg_rating: Optional[Decimal] = None


class MarketPriceSnapshot(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    crop_id: int
    crop_name_en: str
    crop_name_bn: str
    district_id: int
    district_name_en: str
    price_per_kg: Optional[Decimal] = None
    recorded_on: Optional[date] = None
    latest_forecast_price: Optional[Decimal] = None
    forecast_date: Optional[date] = None


class ActiveListingItem(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    listing_id: UUID
    crop_id: int
    crop_name_en: str
    crop_name_bn: str
    quantity_kg: Decimal
    available_qty_kg: Decimal
    asking_price_per_kg: Decimal
    status: Optional[str] = None
    harvest_date: Optional[date] = None
    expires_at: Optional[datetime] = None


class RecentOrderItem(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    order_id: UUID
    listing_id: UUID
    crop_name_en: str
    crop_name_bn: str
    buyer_id: UUID
    buyer_name: str
    quantity_kg: Optional[Decimal] = None
    price_per_kg: Optional[Decimal] = None
    total_amount: Optional[Decimal] = None
    status: Optional[str] = None
    confirmed_at: Optional[datetime] = None


class FarmerDashboardResponse(BaseModel):
    user_id: UUID
    full_name: str
    union_id: Optional[int] = None
    district_id: Optional[int] = None
    land_size_decimal: Optional[Decimal] = None
    main_crops: list[str] = []
    summary: DashboardSummary
    recent_listings: list[ActiveListingItem]
    recent_orders: list[RecentOrderItem]
    market_prices: list[MarketPriceSnapshot]