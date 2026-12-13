"""Milestone 6 agricultural intelligence API contract (read-only aggregations).

Every figure comes from the database:
* availability: active marketplace listings that can still be bought (same rule as the
  marketplace: status active, stock left, not expired), summed PER SELLING UNIT. Kilograms
  and pieces are never added together.
* trades: orders that were not cancelled, by the listing's location, summed per selling
  unit. Sample orders are excluded. Cancelled orders are only counted, never summed.
* historical: official statistics imported with scripts/import_historical_production.py,
  in tonnes, each row traceable to its source. Absent until a dataset is imported.

Decimals are serialised as strings with two places, like the rest of the API.
"""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict

from src.schemas.marketplace import CropSummary
from src.schemas.trade import Dec

Level = Literal["division", "district", "upazila", "union"]
UnitName = Literal["kg", "piece"]
RankingMetric = Literal["availability", "trade_quantity", "trade_count", "historical"]
TradeWindow = Literal["30", "90", "365", "all"]

TRADE_WINDOW_DAYS: dict[str, int | None] = {"30": 30, "90": 90, "365": 365, "all": None}
MAX_PLACE_SEARCH = 60
MAX_PLACE_RESULTS = 20
TOP_N = 5


class _Out(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class UnitQuantity(_Out):
    unit: UnitName
    quantity: Dec


class AvailabilityStat(_Out):
    """Listings that can be bought now, for one selling unit."""

    unit: UnitName
    quantity: Dec
    listings: int
    farmers: int


class TradeStat(_Out):
    """Orders that were not cancelled. active: confirmed / awaiting a driver / in transit;
    completed: delivered or completed; disputed: under dispute."""

    orders: int = 0
    active: int = 0
    completed: int = 0
    disputed: int = 0
    quantities: list[UnitQuantity] = []


class AreaStat(_Out):
    level: Level
    area_id: int
    name_en: str
    name_bn: str
    parent_id: int | None = None
    availability: list[AvailabilityStat] = []
    trades: TradeStat = TradeStat()


class AreaStatsOut(_Out):
    crop: CropSummary | None
    level: Level
    parent_id: int | None
    window: TradeWindow
    areas: list[AreaStat]
    generated_at: datetime


class OverviewOut(_Out):
    crop: CropSummary | None
    window: TradeWindow
    availability: list[AvailabilityStat]
    trades: TradeStat
    cancelled_orders: int
    unlocated_listings: int  # available listings with no union (counted in totals, not on the map)
    districts_with_stock: int
    historical_available: bool
    generated_at: datetime


class RankingRow(_Out):
    rank: int
    district_id: int
    name_en: str
    name_bn: str
    value: Dec
    unit: Literal["kg", "piece", "orders", "tonnes"]


class RankingOut(_Out):
    crop: CropSummary | None
    metric: RankingMetric
    unit: Literal["kg", "piece", "orders", "tonnes"]
    window: TradeWindow
    period: str | None
    rows: list[RankingRow]
    available: bool  # False: no data for this metric (e.g. historical data not imported)
    generated_at: datetime


class DataSourceOut(_Out):
    source_key: str
    title: str
    publisher: str
    publication_year: int
    reference_period: str
    geographic_level: str
    url: str | None
    methodology: str | None
    license: str | None
    imported_at: datetime


class HistoricalRow(_Out):
    district_id: int
    name_en: str
    name_bn: str
    production_tonnes: Dec
    area_hectares: Dec | None
    source_key: str


class HistoricalOut(_Out):
    crop: CropSummary | None
    available: bool
    periods: list[str]
    period: str | None
    season: str | None
    rows: list[HistoricalRow]
    sources: list[DataSourceOut]


class PlaceHit(_Out):
    level: Literal["division", "district", "upazila", "union"]
    id: int
    name_en: str
    name_bn: str
    division_id: int | None = None
    district_id: int | None = None
    upazila_id: int | None = None
    district_name_en: str | None = None
    district_name_bn: str | None = None
    upazila_name_en: str | None = None
    upazila_name_bn: str | None = None


class HierarchyPlace(_Out):
    id: int
    name_en: str
    name_bn: str
    parent_id: int | None = None


class HierarchyOut(_Out):
    """Divisions and districts (small, cached); upazilas and unions come from /api/locations."""

    divisions: list[HierarchyPlace]
    districts: list[HierarchyPlace]
