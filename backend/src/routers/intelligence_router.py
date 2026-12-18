"""Milestone 6 agricultural intelligence API (read-only).

Aggregations of real listings and orders by area, Top 5 district rankings, imported
historical statistics, place search, and the marketplace listings of one crop and area.
Open to registered farmers, buyers and drivers (aggregates contain no personal data);
the listing cards are for buyers and farmers. Role comes from the verified token only.
"""

from typing import Annotated

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from src.core.database import get_db
from src.core.security import require_roles
from src.models.models import User as UserModel
from src.core.products import ProductGroup
from src.schemas.enums import UserRole
from src.schemas.intelligence import (
    MAX_PLACE_SEARCH,
    AreaStatsOut,
    HierarchyOut,
    HistoricalOut,
    Level,
    OverviewOut,
    PlaceHit,
    RankingMetric,
    RankingOut,
    TradeWindow,
    UnitName,
)
from src.schemas.marketplace import DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE, ListingPage, ListingSort
from src.services import intelligence_services
from src.services.listing_services import ListingFilters, search_listings

router = APIRouter(prefix="/api/intelligence", tags=["agricultural intelligence"])

member = require_roles(UserRole.BUYER, UserRole.FARMER, UserRole.DRIVER)
trader = require_roles(UserRole.BUYER, UserRole.FARMER)

OptionalId = Annotated[int | None, Query(gt=0, le=2_147_483_647)]
Period = Annotated[str | None, Query(pattern=r"^[0-9]{4}(-[0-9]{2})?$")]


@router.get("/overview", response_model=OverviewOut)
def read_overview(crop_id: OptionalId = None, window: TradeWindow = "365",
                  group: Annotated[ProductGroup | None, Query(description="crops, fish, meat or eggs")] = None,
                  _: UserModel = Depends(member), db: Session = Depends(get_db)) -> OverviewOut:
    """National totals for one crop (or all crops): availability per selling unit, trades."""
    return intelligence_services.overview(db, crop_id=crop_id, window=window, group=group)


@router.get("/areas", response_model=AreaStatsOut)
def read_areas(level: Level = "district", parent_id: OptionalId = None, crop_id: OptionalId = None,
               window: TradeWindow = "365", group: Annotated[ProductGroup | None, Query(description="crops, fish, meat or eggs")] = None,
               _: UserModel = Depends(member), db: Session = Depends(get_db)) -> AreaStatsOut:
    """Availability and trades per area at one level. `parent_id` limits districts to a
    division, upazilas to a district and unions to an upazila (required for unions)."""
    return intelligence_services.area_stats(db, crop_id=crop_id, level=level, parent_id=parent_id, window=window,
                                            group=group)


@router.get("/rankings", response_model=RankingOut)
def read_rankings(metric: RankingMetric = "availability", unit: UnitName = "kg", crop_id: OptionalId = None,
                  window: TradeWindow = "365", period: Period = None, group: Annotated[ProductGroup | None, Query(description="crops, fish, meat or eggs")] = None,
                  _: UserModel = Depends(member), db: Session = Depends(get_db)) -> RankingOut:
    """Top 5 districts by availability, trade quantity (both per unit), trade count, or
    imported historical production (tonnes)."""
    return intelligence_services.rankings(db, crop_id=crop_id, metric=metric, unit=unit, window=window, period=period,
                                          group=group)


@router.get("/historical", response_model=HistoricalOut)
def read_historical(crop_id: OptionalId = None, period: Period = None, _: UserModel = Depends(member),
                    db: Session = Depends(get_db)) -> HistoricalOut:
    """Imported official production by district, with its sources. `available` is false
    until a verified dataset has been imported."""
    return intelligence_services.historical(db, crop_id=crop_id, period=period)


@router.get("/places", response_model=list[PlaceHit])
def read_places(q: Annotated[str, Query(min_length=1, max_length=MAX_PLACE_SEARCH)],
                _: UserModel = Depends(member), db: Session = Depends(get_db)) -> list[PlaceHit]:
    """Divisions, districts, upazilas and unions whose English or Bangla name contains `q`."""
    return intelligence_services.search_places(db, q)


@router.get("/hierarchy", response_model=HierarchyOut)
def read_hierarchy(_: UserModel = Depends(member), db: Session = Depends(get_db)) -> HierarchyOut:
    """All divisions and districts with their parent ids."""
    return intelligence_services.hierarchy(db)


@router.get("/listings", response_model=ListingPage)
def read_local_listings(
    crop_id: OptionalId = None,
    group: Annotated[ProductGroup | None, Query(description="crops, fish, meat or eggs")] = None,
    district_id: OptionalId = None,
    upazila_id: OptionalId = None,
    union_id: OptionalId = None,
    sort: ListingSort = ListingSort.NEWEST,
    page: Annotated[int, Query(ge=1, le=10_000)] = 1,
    page_size: Annotated[int, Query(ge=1, le=MAX_PAGE_SIZE)] = DEFAULT_PAGE_SIZE,
    _: UserModel = Depends(trader),
    db: Session = Depends(get_db),
) -> ListingPage:
    """Marketplace listings that can be bought now, for the selected crop and area. The same
    query and cards as GET /api/listings (no second marketplace)."""
    return search_listings(db, ListingFilters(crop_id=crop_id, group=group, district_id=district_id, upazila_id=upazila_id,
                                              union_id=union_id, sort=sort, page=page, page_size=page_size))

