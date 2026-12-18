"""Read-only buyer marketplace queries over the farmer-owned `listings` table.

Query shape (no N+1): one COUNT, one row query with crops, farmer and geography joined,
and one batched listing_media query for the whole page. Only scalar columns are
selected, so geography polygons are never loaded and lazy="raise" relationships are
never touched.
"""

from __future__ import annotations

import math
import unicodedata
from dataclasses import dataclass
from typing import Any, Literal
from urllib.parse import urlparse
from uuid import UUID

from fastapi import HTTPException, status
from sqlalchemy import Select, and_, func, or_, select
from sqlalchemy.orm import Session, aliased

from src.models.models import (
    CollectionPoint,
    Crop,
    District,
    Listing,
    ListingMedia,
    Union as UnionModel,
    Upazila,
    User as UserModel,
    Division,
    FarmerProfile,
)
from src.core.products import ProductGroup, categories_of
from src.schemas.enums import CropCategory, ListingMediaMediaType, ListingStatus
from src.services.geometry import geometry_position
from src.services.reputation_brief import reputation_brief
from src.schemas.marketplace import (
    DEFAULT_PAGE_SIZE,
    CollectionPointOut,
    Coordinates,
    CropSummary,
    FarmerPublic,
    FarmerPublicDetail,
    ListingCard,
    ListingDetail,
    ListingLocation,
    ListingPage,
    ListingPhoto,
    ListingSort,
    LocationOptions,
    Place,
)

LISTING_NOT_FOUND = "This listing was not found or is no longer available."
_SAFE_URL_SCHEMES = {"https", "http"}
_MAX_URL_LENGTH = 2048


NearScope = Literal["district", "division", "upazila"]

@dataclass(frozen=True)
class ListingFilters:
    q: str | None = None
    category: CropCategory | None = None
    division_id : int | None = None
    district_id: int | None = None
    upazila_id: int | None = None
    union_id: int | None = None
    near_scope: NearScope | None = None
    sort: ListingSort = ListingSort.ALL
    page: int = 1
    page_size: int = DEFAULT_PAGE_SIZE
    crop_id: int | None = None
    group: ProductGroup | None = None  # migration 016: crops, fish, meat or eggs


def normalize_search(q: str | None) -> str | None:
    """Trim and collapse whitespace; an empty search means 'no search'.

    Unicode NFC as well: Bangla য় / ড় / ঢ় can be typed as one code point or as a
    letter plus nukta, and NFC turns both into the form the crop names are stored in.
    """
    if q is None:
        return None
    cleaned = " ".join(unicodedata.normalize("NFC", q).split())
    return cleaned or None


def in_group(group: str, column: Any = None):
    """Catalogue rows of a product group (migration 016). A product without a category is a
    crop, as every product was before fish, meat and eggs joined the catalogue."""
    column = Crop.category if column is None else column
    members = column.in_([CropCategory(c) for c in categories_of(group)])
    return or_(members, column.is_(None)) if group == "crops" else members


_in_group = in_group


def available_condition(model: Any = Listing):
    """A listing a buyer can act on: active, stock left, not past its expiry."""
    return and_(
        model.status == ListingStatus.ACTIVE,
        model.available_qty_kg > 0,
        or_(model.expires_at.is_(None), model.expires_at > func.now()),
    )


# ---------------------------------------------------------------------------
# helpers
# ---------------------------------------------------------------------------
def _escape_like(text: str) -> str:
    return text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def safe_media_url(url: str | None) -> str | None:
    """Only absolute http(s) URLs reach the browser (no javascript:, data:, relative paths)."""
    if not url:
        return None
    url = url.strip()
    if len(url) > _MAX_URL_LENGTH:
        return None
    parsed = urlparse(url)
    if parsed.scheme.lower() not in _SAFE_URL_SCHEMES or not parsed.netloc:
        return None
    return url


def _coordinates(position: tuple[float, float] | None) -> Coordinates | None:
    if position is None:
        return None
    lng, lat = position
    if math.isnan(lat) or math.isnan(lng) or not (-90 <= lat <= 90 and -180 <= lng <= 180):
        return None
    return Coordinates(lat=lat, lng=lng)


def point_coordinates(value: Any) -> Coordinates | None:
    """Decode a WKB/EWKB POINT (as returned for geography columns) into lat/lng; anything else is None."""
    return _coordinates(geometry_position(value, points_only=True))


def area_coordinates(value: Any) -> Coordinates | None:
    """A position inside a WKB/EWKB area (a union's MULTIPOLYGON), or the point itself; see geometry.py."""
    return _coordinates(geometry_position(value))


def _place(place_id: int | None, name_en: str | None, name_bn: str | None) -> Place | None:
    if place_id is None:
        return None
    return Place(id=place_id, name_en=name_en or "", name_bn=name_bn or name_en or "")


def _location(row: Any) -> ListingLocation | None:
    location = ListingLocation(
        union=_place(row.union_id, row.union_name_en, row.union_name_bn),
        upazila=_place(row.upazila_id, row.upazila_name_en, row.upazila_name_bn),
        district=_place(row.district_id, row.district_name_en, row.district_name_bn),
    )
    return location if (location.union or location.upazila or location.district) else None


def _union_coordinates(db: Session, union_id: int | None) -> Coordinates | None:
    """Map position of a listing: a point inside its union's area (never the farm's exact spot).

    Only the listing's own union is used, the same union its Location panel shows, so a listing
    without a location never gets a map link. None when the union has no stored area.
    """
    if union_id is None:
        return None
    return area_coordinates(db.scalar(select(UnionModel.geom).where(UnionModel.union_id == union_id)))


_CARD_COLUMNS = (
    Listing.listing_id,
    Listing.asking_price_per_kg,
    Listing.available_qty_kg,
    Listing.quantity_kg,
    Listing.selling_unit,
    Listing.description,
    Listing.harvest_date,
    Listing.available_from,
    Listing.expires_at,
    Listing.created_at,
    Listing.status,
    Listing.reject_reason,
    Listing.reviewed_at,
    Listing.product_details,  # migration 016
    Crop.crop_id,
    Crop.name_en.label("crop_name_en"),
    Crop.name_bn.label("crop_name_bn"),
    Crop.category.label("crop_category"),
    Crop.default_unit.label("crop_unit"),
    UserModel.full_name.label("farmer_name"),
    UserModel.is_verified.label("farmer_verified"),
    UserModel.avg_rating.label("farmer_rating"),
    Listing.farmer_id.label("farmer_user_id"),  # Milestone 7: for the reputation brief; never returned
    # migration 017: individual farmer or registered farm (same query, so no extra round trip)
    FarmerProfile.seller_type.label("seller_type"),
    FarmerProfile.farm_name.label("seller_farm_name"),
    FarmerProfile.farm_type.label("seller_farm_type"),
    UnionModel.union_id,
    UnionModel.name_en.label("union_name_en"),
    UnionModel.name_bn.label("union_name_bn"),
    Upazila.upazila_id,
    Upazila.name_en.label("upazila_name_en"),
    Upazila.name_bn.label("upazila_name_bn"),
    District.district_id,
    District.name_en.label("district_name_en"),
    District.name_bn.label("district_name_bn"),
)


def _with_joins(stmt: Select) -> Select:
    return (
        stmt.select_from(Listing)
        .join(Crop, Crop.crop_id == Listing.crop_id)
        .join(UserModel, UserModel.user_id == Listing.farmer_id)
        .outerjoin(FarmerProfile, FarmerProfile.user_id == Listing.farmer_id)
        .outerjoin(UnionModel, UnionModel.union_id == Listing.union_id)
        .outerjoin(Upazila, Upazila.upazila_id == UnionModel.upazila_id)
        .outerjoin(District, District.district_id == Upazila.district_id)
        .outerjoin(Division, Division.division_id == District.division_id)
    )


def _with_filters(stmt: Select, filters: ListingFilters) -> Select:
    stmt = stmt.where(available_condition())
    if filters.q:
        pattern = f"%{_escape_like(filters.q)}%"
        stmt = stmt.where(or_(Crop.name_en.ilike(pattern, escape="\\"), Crop.name_bn.ilike(pattern, escape="\\")))
    if filters.category is not None:
        stmt = stmt.where(Crop.category == filters.category)
    if filters.group is not None:
        stmt = stmt.where(_in_group(filters.group))
    if filters.crop_id is not None:
        stmt = stmt.where(Listing.crop_id == filters.crop_id)

    if filters.near_scope == "division" and filters.upazila_id is not None:
        buyer_upazila = aliased(Upazila)
        buyer_district = aliased(District)
        buyer_division_sq = (
            select(buyer_district.division_id)
            .select_from(buyer_upazila)
            .join(buyer_district, buyer_district.district_id == buyer_upazila.district_id)
            .where(buyer_upazila.upazila_id == filters.upazila_id)
            .scalar_subquery()
        )
        stmt = stmt.where(District.division_id == buyer_division_sq)
    else:
        if filters.district_id is not None:
            stmt = stmt.where(District.district_id == filters.district_id)
        if filters.upazila_id is not None:
            stmt = stmt.where(Upazila.upazila_id == filters.upazila_id)
        if filters.union_id is not None:
            stmt = stmt.where(Listing.union_id == filters.union_id)
    return stmt

def _ordering(sort: ListingSort) -> tuple:
    newest = Listing.created_at.desc().nulls_last()
    if sort is ListingSort.PRICE_ASC:
        return (Listing.asking_price_per_kg.asc(), newest, Listing.listing_id)
    if sort is ListingSort.PRICE_DESC:
        return (Listing.asking_price_per_kg.desc(), newest, Listing.listing_id)
    if sort is ListingSort.EXPIRES_SOON:
        return (Listing.expires_at.asc().nulls_last(), newest, Listing.listing_id)
    return (newest, Listing.listing_id)


def _media_for(db: Session, listing_ids: list[UUID]) -> dict[UUID, list[ListingPhoto]]:
    """All safe media for these listings, in one query, in display order (first = cover)."""
    if not listing_ids:
        return {}
    rows = db.execute(
        select(ListingMedia.listing_id, ListingMedia.media_id, ListingMedia.storage_url, ListingMedia.media_type)
        .where(ListingMedia.listing_id.in_(listing_ids))
        .order_by(ListingMedia.listing_id, ListingMedia.position, ListingMedia.created_at, ListingMedia.media_id)
    ).all()
    media: dict[UUID, list[ListingPhoto]] = {}
    for row in rows:
        url = safe_media_url(row.storage_url)
        if url is not None:
            media.setdefault(row.listing_id, []).append(
                ListingPhoto(media_id=row.media_id, url=url, media_type=row.media_type)
            )
    return media


def _cover_photo(media: list[ListingPhoto]) -> str | None:
    for item in media:
        if item.media_type in (None, ListingMediaMediaType.PHOTO):
            return item.url
    return None


def _card_fields(row: Any) -> dict[str, Any]:
    return {
        "listing_id": row.listing_id,
        "crop": CropSummary(
            crop_id=row.crop_id,
            name_en=row.crop_name_en,
            name_bn=row.crop_name_bn,
            category=row.crop_category,
            default_unit=row.crop_unit,
        ),
        "asking_price_per_kg": row.asking_price_per_kg,
        "available_qty_kg": row.available_qty_kg,
        "quantity_kg": row.quantity_kg,
        "selling_unit": row.selling_unit,
        "description": row.description,
        "harvest_date": row.harvest_date,
        "available_from": row.available_from,
        "expires_at": row.expires_at,
        "created_at": row.created_at,
        "status": row.status,
        "location": _location(row),
        "product_details": _details(row.product_details),
    }


def _details(value: Any) -> dict[str, str] | None:
    """Stored product details as plain strings (only what the API itself accepted is stored)."""
    if not isinstance(value, dict) or not value:
        return None
    return {str(k): str(v) for k, v in value.items() if v is not None}


# ---------------------------------------------------------------------------
# public API
# ---------------------------------------------------------------------------
def _seller(row) -> dict:
    """migration 017: individual farmer or registered farm (a farm shows its name and type)."""
    if row.seller_type == "farm" and row.seller_farm_name:
        return {"seller_type": "farm", "farm_name": row.seller_farm_name, "farm_type": row.seller_farm_type}
    return {"seller_type": "individual", "farm_name": None, "farm_type": None}


def search_listings(db: Session, filters: ListingFilters) -> ListingPage:
    total = db.scalar(_with_filters(_with_joins(select(func.count(Listing.listing_id))), filters)) or 0
    pages = math.ceil(total / filters.page_size) if total else 0

    rows = []
    if total and filters.page <= pages:
        rows = db.execute(
            _with_filters(_with_joins(select(*_CARD_COLUMNS)), filters)
            .order_by(*_ordering(filters.sort))
            .limit(filters.page_size)
            .offset((filters.page - 1) * filters.page_size)
        ).all()

    media = _media_for(db, [row.listing_id for row in rows])
    brief = reputation_brief(db, [row.farmer_user_id for row in rows])
    items = [
        ListingCard(
            **_card_fields(row),
            farmer=FarmerPublic(
                full_name=row.farmer_name,
                is_verified=bool(row.farmer_verified),
                avg_rating=row.farmer_rating,
                review_count=brief[row.farmer_user_id][0],
                community_badges=brief[row.farmer_user_id][1],
                **_seller(row),
            ),
            photo_url=_cover_photo(media.get(row.listing_id, [])),
            photos=media.get(row.listing_id, []),
        )
        for row in rows
    ]
    return ListingPage(items=items, total=total, page=filters.page, page_size=filters.page_size, pages=pages)


def get_listing_detail(db: Session, listing_id: UUID) -> ListingDetail:
    other = aliased(Listing)
    farmer_active = (
        select(func.count(other.listing_id))
        .where(other.farmer_id == Listing.farmer_id, available_condition(other))
        .scalar_subquery()
    )
    point_union = aliased(UnionModel)
    stmt = (
        _with_joins(
            select(
                *_CARD_COLUMNS,
                UserModel.created_at.label("farmer_since"),
                farmer_active.label("farmer_active"),
                CollectionPoint.point_id,
                CollectionPoint.name.label("point_name"),
                CollectionPoint.is_active.label("point_active"),
                CollectionPoint.location.label("point_location"),
                point_union.union_id.label("point_union_id"),
                point_union.name_en.label("point_union_name_en"),
                point_union.name_bn.label("point_union_name_bn"),
            )
        )
        .outerjoin(CollectionPoint, CollectionPoint.point_id == Listing.collection_point_id)
        .outerjoin(point_union, point_union.union_id == CollectionPoint.union_id)
        .where(Listing.listing_id == listing_id, available_condition())
    )
    row = db.execute(stmt).one_or_none()
    if row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=LISTING_NOT_FOUND)

    media = _media_for(db, [row.listing_id]).get(row.listing_id, [])
    brief = reputation_brief(db, [row.farmer_user_id])[row.farmer_user_id]
    collection_point = None
    if row.point_id is not None:
        collection_point = CollectionPointOut(
            point_id=row.point_id,
            name=row.point_name,
            is_active=row.point_active,
            union=_place(row.point_union_id, row.point_union_name_en, row.point_union_name_bn),
            coordinates=point_coordinates(row.point_location),
        )
    return ListingDetail(
        **_card_fields(row),
        farmer=FarmerPublicDetail(
            full_name=row.farmer_name,
            is_verified=bool(row.farmer_verified),
            avg_rating=row.farmer_rating,
            review_count=brief[0],
            community_badges=brief[1],
            **_seller(row),
            member_since=row.farmer_since.date() if row.farmer_since else None,
            active_listings=row.farmer_active or 0,
        ),
        photo_url=_cover_photo(media),
        photos=media,
        collection_point=collection_point,
        coordinates=_union_coordinates(db, row.union_id),
    )


def _places(db: Session, model: Any, id_column: Any, where: Any = None) -> list[Place]:
    stmt = select(id_column.label("id"), model.name_en, model.name_bn).order_by(model.name_en)
    if where is not None:
        stmt = stmt.where(where)
    return [Place(id=row.id, name_en=row.name_en, name_bn=row.name_bn) for row in db.execute(stmt)]


def home_location(db: Session, union_id: int | None) -> ListingLocation | None:
    if union_id is None:
        return None
    row = db.execute(
        select(
            UnionModel.union_id,
            UnionModel.name_en.label("union_name_en"),
            UnionModel.name_bn.label("union_name_bn"),
            Upazila.upazila_id,
            Upazila.name_en.label("upazila_name_en"),
            Upazila.name_bn.label("upazila_name_bn"),
            District.district_id,
            District.name_en.label("district_name_en"),
            District.name_bn.label("district_name_bn"),
        )
        .select_from(UnionModel)
        .outerjoin(Upazila, Upazila.upazila_id == UnionModel.upazila_id)
        .outerjoin(District, District.district_id == Upazila.district_id)
        .where(UnionModel.union_id == union_id)
    ).one_or_none()
    return _location(row) if row is not None else None


def location_options(
    db: Session, *, user: UserModel, district_id: int | None, upazila_id: int | None
) -> LocationOptions:
    return LocationOptions(
        districts=_places(db, District, District.district_id),
        upazilas=_places(db, Upazila, Upazila.upazila_id, Upazila.district_id == district_id)
        if district_id is not None
        else [],
        unions=_places(db, UnionModel, UnionModel.union_id, UnionModel.upazila_id == upazila_id)
        if upazila_id is not None
        else [],
        home=home_location(db, user.union_id),
    )
