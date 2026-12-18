"""Buyer marketplace API (read-only).

Listings are created and managed by the farmer side; these endpoints only read them.
Who may call them is decided from the database role of the verified Firebase user,
never from anything the client sends.
"""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from src.core.database import get_db
from src.core.security import get_current_user, require_roles
from src.models.models import User as UserModel
from src.core.products import ProductGroup
from src.schemas.enums import CropCategory, UserRole
from src.schemas.marketplace import (
    DEFAULT_PAGE_SIZE,
    MAX_PAGE_SIZE,
    MAX_SEARCH_LENGTH,
    ListingDetail,
    ListingPage,
    ListingSort,
    LocationOptions,
)
from src.services.listing_services import (
    ListingFilters,
    get_listing_detail,
    location_options,
    normalize_search,
    search_listings,
    NearScope
)

router = APIRouter(prefix="/api", tags=["marketplace"])

# Roles that may browse the marketplace. Extend here (e.g. UserRole.AGENT) when needed.
MARKETPLACE_ROLES = (UserRole.BUYER,)
marketplace_user = require_roles(*MARKETPLACE_ROLES)

PositiveId = Annotated[int | None, Query(gt=0, le=2_147_483_647)]


@router.get("/listings", response_model=ListingPage)
def list_listings(
    q: Annotated[str | None, Query(max_length=MAX_SEARCH_LENGTH, description="Crop name, English or Bangla")] = None,
    category: CropCategory | None = None,
    group: Annotated[ProductGroup | None, Query(description="crops, fish, meat or eggs")] = None,
    division_id: PositiveId = None,
    district_id: PositiveId = None,
    upazila_id: PositiveId = None,
    union_id: PositiveId = None,
    near_scope: NearScope | None = None,
    sort: ListingSort = ListingSort.NEWEST,
    page: Annotated[int, Query(ge=1, le=10_000)] = 1,
    page_size: Annotated[int, Query(ge=1, le=MAX_PAGE_SIZE)] = DEFAULT_PAGE_SIZE,
    _: UserModel = Depends(marketplace_user),
    db: Session = Depends(get_db),
) -> ListingPage:
    """Available listings (active, stock left, not expired), newest first by default."""
    filters = ListingFilters(
        q=normalize_search(q),
        category=category,
        group=group,
        division_id=division_id,
        district_id=district_id,
        upazila_id=upazila_id,
        union_id=union_id,
        near_scope=near_scope,
        sort=sort,
        page=page,
        page_size=page_size,
    )
    return search_listings(db, filters)

@router.get("/listings/public", response_model=ListingPage)
def list_public_listings(
    q: Annotated[str | None, Query(max_length=MAX_SEARCH_LENGTH, description="Crop name, English or Bangla")] = None,
    category: CropCategory | None = None,
    division_id: PositiveId = None,
    district_id: PositiveId = None,
    upazila_id: PositiveId = None,
    union_id: PositiveId = None,
    near_scope: NearScope | None = None,
    sort: ListingSort = ListingSort.NEWEST,
    page: Annotated[int, Query(ge=1, le=10_000)] = 1,
    page_size: Annotated[int, Query(ge=1, le=MAX_PAGE_SIZE)] = DEFAULT_PAGE_SIZE,
    db: Session = Depends(get_db),
) -> ListingPage:
    """Available listings (active, stock left, not expired), newest first by default."""
    filters = ListingFilters(
        q=normalize_search(q),
        category=category,
        division_id=division_id,
        district_id=district_id,
        upazila_id=upazila_id,
        union_id=union_id,
        near_scope=near_scope,
        sort=sort,
        page=page,
        page_size=page_size,
    )
    return search_listings(db, filters)


@router.get("/listings/{listing_id}", response_model=ListingDetail)
def read_listing(
    listing_id: UUID,
    _: UserModel = Depends(marketplace_user),
    db: Session = Depends(get_db),
) -> ListingDetail:
    """One available listing; 404 if it does not exist or can no longer be bought."""
    return get_listing_detail(db, listing_id)


@router.get("/locations", response_model=LocationOptions)
def read_locations(
    district_id: PositiveId = None,
    upazila_id: PositiveId = None,
    user: UserModel = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> LocationOptions:
    """District list, plus the upazilas of `district_id` and unions of `upazila_id`."""
    return location_options(db, user=user, district_id=district_id, upazila_id=upazila_id)
