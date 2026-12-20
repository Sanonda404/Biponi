from datetime import date, datetime
from uuid import UUID

from pydantic import BaseModel


class UpdateOfferItem(BaseModel):
    buyer_code: str
    buyer_name: str
    crop_en: str
    crop_bn: str
    offered_price: float | None
    asked_price: float | None
    quantity_kg: float | None
    sent_at: datetime


class UpdateMessageItem(BaseModel):
    buyer_code: str
    buyer_name: str
    crop_en: str
    crop_bn: str
    count: int
    last_at: datetime


class UpdateNotificationItem(BaseModel):
    title: str | None
    body: str | None
    sent_at: datetime | None


class UpdateBidResultItem(BaseModel):
    buyer_name: str
    crop_en: str
    crop_bn: str
    price_per_kg: float
    status: str  # "accepted" or "rejected"


class UpdateCropCount(BaseModel):
    crop_id: int
    name_en: str
    name_bn: str
    count: int
    mine: bool  # the farmer grows or sells this crop


class UpdateMatchingPost(BaseModel):
    request_id: UUID
    buyer_name: str
    crop_en: str
    crop_bn: str
    quantity_kg: float
    price_low: float | None
    price_high: float
    needed_by: date


class DailyUpdateOut(BaseModel):
    since: datetime
    until: datetime
    offers: list[UpdateOfferItem]
    messages: list[UpdateMessageItem]
    notifications: list[UpdateNotificationItem]
    bid_results: list[UpdateBidResultItem]
    posts_total: int
    posts_by_crop: list[UpdateCropCount]
    matching_posts: list[UpdateMatchingPost]
    summary: str
