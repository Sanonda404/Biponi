"""Farmer listing management (Q3): the one implementation behind /api/farmer/listings.

The farmer is always the authenticated user: farmer_id is never read from a request.
"Deleting" a listing is a soft cancellation that keeps every record (Q5):
  * the listing becomes 'cancelled' and disappears from the marketplace;
  * its open negotiation threads are closed with a system message (kind listing_cancelled);
  * their pending offers become 'cancelled' (migration 002), so nobody can accept them;
  * requested or approved sample requests become 'cancelled' (migration 002);
  * confirmed orders are NOT touched: each must be cancelled on its own, with a reason.
New negotiations and sample requests are refused because the listing is no longer available.
Photos are kept too (they are history of what was sold); see listing_photo_services.

Selling unit (migration 003): 'kg' or 'piece', chosen at creation and never changed, like
crop_id. quantity_kg / available_qty_kg / asking_price_per_kg are in that unit; a piece
listing only ever holds whole numbers of pieces.
"""

from __future__ import annotations

from decimal import Decimal
from uuid import UUID

from sqlalchemy import func, or_, select, update, insert
from sqlalchemy.orm import Session

from src.models.models import CollectionPoint, Crop, Listing, NegotiationThread, Offer, Order, SampleRequest, User
from src.models.models import User as UserModel
from src.schemas.enums import (
    ListingStatus,
    NegotiationThreadStatus,
    NegotiationThreadThreadType,
    OfferStatus,
    OrderStatus,
    SampleRequestStatus,
)
from src.core.products import check_unit, clean_product_details, group_of
from src.schemas.marketplace import CropSummary
from src.schemas.trade import (
    FarmerListing,
    FarmerListingCounts,
    FarmerListingPermissions,
    ListingCreateIn,
    ListingUpdateIn,
    Page,
    ReasonIn,
)
from src.services.listing_services import (
    _CARD_COLUMNS,
    _details,
    _cover_photo,
    _escape_like,
    _location,
    _media_for,
    _with_joins,
    normalize_search,
)
from src.services.trade_common import (
    E_CROP,
    E_LISTING,
    E_LISTING_CLOSED,
    E_LISTING_DATES,
    E_LISTING_EMPTY,
    add_event,
    check_unit_quantity,
    conflict,
    db_clock,
    invalid,
    not_found,
    page_count,
    write_transaction,
)
from src.services.location_services import check_location_chain

TRADE = NegotiationThreadThreadType.TRADE
CANCELLABLE_SAMPLES = (SampleRequestStatus.REQUESTED, SampleRequestStatus.APPROVED)
MIN_AUTO_APPROVE_RATING = Decimal("4.00")
MIN_AUTO_APPROVE_ORDERS = 10

def _value(enum_or_str) -> str | None:
    return getattr(enum_or_str, "value", enum_or_str)


# ---------------------------------------------------------------------------
# reads
# ---------------------------------------------------------------------------
def _count_by_listing(db: Session, stmt) -> dict[UUID, int]:
    return dict(db.execute(stmt).all())


def farmer_listing_views(db: Session, me: UUID, listing_ids: list[UUID]) -> list[FarmerListing]:
    if not listing_ids:
        return []
    rows = db.execute(
        _with_joins(select(*_CARD_COLUMNS, Listing.collection_point_id))
        .where(Listing.listing_id.in_(listing_ids), Listing.farmer_id == me)
    ).all()
    by_id = {row.listing_id: row for row in rows}
    ids = list(by_id)
    now = db_clock(db)

    open_threads = _count_by_listing(db, select(NegotiationThread.listing_id, func.count())
        .where(NegotiationThread.listing_id.in_(ids), NegotiationThread.thread_type == TRADE,
               NegotiationThread.status == NegotiationThreadStatus.OPEN)
        .group_by(NegotiationThread.listing_id))
    pending_offers = _count_by_listing(db, select(NegotiationThread.listing_id, func.count())
        .join(Offer, Offer.thread_id == NegotiationThread.thread_id)
        .where(NegotiationThread.listing_id.in_(ids), NegotiationThread.status == NegotiationThreadStatus.OPEN,
               Offer.status == OfferStatus.PENDING, Offer.expires_at > func.clock_timestamp())
        .group_by(NegotiationThread.listing_id))
    samples = _count_by_listing(db, select(SampleRequest.listing_id, func.count())
        .where(SampleRequest.listing_id.in_(ids),
               SampleRequest.status.in_([SampleRequestStatus.REQUESTED, SampleRequestStatus.APPROVED,
                                         SampleRequestStatus.SHIPPED]))
        .group_by(SampleRequest.listing_id))
    confirmed = _count_by_listing(db, select(Order.listing_id, func.count())
        .where(Order.listing_id.in_(ids),
               Order.status.in_([OrderStatus.CONFIRMED, OrderStatus.AWAITING_DRIVER, OrderStatus.IN_TRANSIT]))
        .group_by(Order.listing_id))
    committed = dict(db.execute(select(Order.listing_id, func.sum(Order.quantity_kg))
        .where(Order.listing_id.in_(ids), Order.status != OrderStatus.CANCELLED)
        .group_by(Order.listing_id)).all())
    photos = _media_for(db, ids)

    views = []
    for listing_id in listing_ids:
        row = by_id.get(listing_id)
        if row is None:
            continue
        status = _value(row.status) or ListingStatus.ACTIVE.value
        if status == ListingStatus.ACTIVE.value and row.expires_at is not None and row.expires_at <= now:
            status = ListingStatus.EXPIRED.value
        available = (status == ListingStatus.ACTIVE.value and row.available_qty_kg > 0)
        views.append(FarmerListing(
            listing_id=row.listing_id,
            farmer_id=me,
            crop_id=row.crop_id,
            union_id=row.union_id,
            collection_point_id=row.collection_point_id,
            crop=CropSummary(crop_id=row.crop_id, name_en=row.crop_name_en, name_bn=row.crop_name_bn,
                             category=row.crop_category, default_unit=row.crop_unit),
            selling_unit=_value(row.selling_unit) or "kg",
            description=row.description,
            quantity_kg=row.quantity_kg,
            available_qty_kg=row.available_qty_kg,
            committed_qty_kg=committed.get(listing_id) or Decimal("0"),
            asking_price_per_kg=row.asking_price_per_kg,
            harvest_date=row.harvest_date,
            available_from=row.available_from,
            expires_at=row.expires_at,
            status=status,
            is_available=available,
            created_at=row.created_at,
            location=_location(row),
            photo_url=_cover_photo(photos.get(listing_id, [])),
            photos=photos.get(listing_id, []),
            reject_reason=row.reject_reason,
            reviewed_at=row.reviewed_at,
            product_details=_details(row.product_details),
            counts=FarmerListingCounts(
                open_threads=open_threads.get(listing_id, 0),
                pending_offers=pending_offers.get(listing_id, 0),
                outstanding_samples=samples.get(listing_id, 0),
                confirmed_orders=confirmed.get(listing_id, 0),
            ),
            permissions=FarmerListingPermissions(
                can_edit=status != ListingStatus.CANCELLED.value,
                can_cancel=status != ListingStatus.CANCELLED.value,
            ),
        ))
    return views


def get_my_listing(db: Session, me: UUID, listing_id: UUID) -> FarmerListing:
    views = farmer_listing_views(db, me, [listing_id])
    if not views:
        raise not_found(E_LISTING)
    return views[0]


def list_my_listings(
    db: Session, me: UUID, *, status: ListingStatus | None, page: int, page_size: int,
    crop_id: int | None = None, union_id: int | None = None, search: str | None = None,
) -> Page[FarmerListing]:
    """The caller's listings, newest first. search matches the crop's English or Bangla name."""
    base = select(Listing.listing_id).where(Listing.farmer_id == me)
    if crop_id is not None:
        base = base.where(Listing.crop_id == crop_id)
    if union_id is not None:
        base = base.where(Listing.union_id == union_id)
    term = normalize_search(search)
    if term:
        pattern = f"%{_escape_like(term)}%"
        base = base.where(Listing.crop_id.in_(
            select(Crop.crop_id).where(or_(Crop.name_en.ilike(pattern, escape="\\"),
                                           Crop.name_bn.ilike(pattern, escape="\\")))))
    if status is ListingStatus.EXPIRED:
        base = base.where((Listing.status == ListingStatus.EXPIRED) | (
            (Listing.status == ListingStatus.ACTIVE) & (Listing.expires_at <= func.clock_timestamp())))
    elif status is ListingStatus.ACTIVE:
        base = base.where(Listing.status == ListingStatus.ACTIVE,
                          (Listing.expires_at.is_(None)) | (Listing.expires_at > func.clock_timestamp()))
    elif status is not None:
        base = base.where(Listing.status == status)
    total = db.execute(select(func.count()).select_from(base.subquery())).scalar_one()
    ids = list(db.execute(
        base.order_by(Listing.created_at.desc().nulls_last(), Listing.listing_id)
        .limit(page_size).offset((page - 1) * page_size)
    ).scalars())
    return Page[FarmerListing](items=farmer_listing_views(db, me, ids), total=total, page=page,
                               page_size=page_size, pages=page_count(total, page_size))


# ---------------------------------------------------------------------------
# writes
# ---------------------------------------------------------------------------
E_COLLECTION_POINT = "Choose an open collection point."


def _check_place(db: Session, body: ListingCreateIn | ListingUpdateIn) -> None:
    """The union (with the upazila / district sent with it) and the collection point, if sent."""
    if body.union_id is not None:
        check_location_chain(db, body.union_id, upazila_id=body.upazila_id, district_id=body.district_id)
    if body.collection_point_id is not None:
        point = db.execute(
            select(CollectionPoint.is_active).where(CollectionPoint.point_id == body.collection_point_id)
        ).first()
        if point is None or point.is_active is False:
            raise invalid(E_COLLECTION_POINT)


def create_listing(db: Session, me: UserModel, body: ListingCreateIn) -> FarmerListing:
    unit = body.selling_unit
    check_unit_quantity(body.quantity_kg, unit)

    with write_transaction(db):
        _check_place(db, body)

        # Single round-trip to validate crop, check DB clock, and evaluate farmer trust
        crop_exists_sq = (
            select(Crop.crop_id)
            .where(Crop.crop_id == body.crop_id)
            .exists()
        )
        crop_category_sq = select(Crop.category).where(Crop.crop_id == body.crop_id).scalar_subquery()
        completed_orders_sq = (
            select(func.count(Order.order_id))
            .where(
                Order.farmer_id == me.user_id,
                Order.status == OrderStatus.COMPLETED,
            )
            .scalar_subquery()
        )

        check_row = db.execute(
            select(
                crop_exists_sq.label("crop_exists"),
                crop_category_sq.label("crop_category"),
                func.clock_timestamp().label("now"),
                User.avg_rating,
                completed_orders_sq.label("completed_orders"),
            ).where(User.user_id == me.user_id)
        ).one()

        if not check_row.crop_exists:
            raise invalid(E_CROP)
        details = _product_rules(check_row.crop_category, unit, body.product_details)

        if body.expires_at is not None and body.expires_at <= check_row.now:
            raise invalid(E_LISTING_DATES)

        is_trusted = (
            check_row.avg_rating is not None
            and check_row.avg_rating >= MIN_AUTO_APPROVE_RATING
            and check_row.completed_orders >= MIN_AUTO_APPROVE_ORDERS
        )
        listing_status = (
            ListingStatus.ACTIVE.value
            if is_trusted
            else ListingStatus.PENDING_REVIEW.value
        )

        listing_id = db.execute(
        insert(Listing)
        .values(
            farmer_id=me.user_id,
            crop_id=body.crop_id,
            selling_unit=unit,
            description=body.description,
            union_id=body.union_id if body.union_id is not None else me.union_id,
            collection_point_id=body.collection_point_id,
            quantity_kg=body.quantity_kg,
            available_qty_kg=body.quantity_kg,
            asking_price_per_kg=body.asking_price_per_kg,
            harvest_date=body.harvest_date,
            available_from=body.available_from,
            expires_at=body.expires_at,
            product_details=details,
            status=listing_status,
            created_at=check_row.now,
        )
        .returning(Listing.listing_id)
    ).scalar_one()

    return get_my_listing(db, me.user_id, listing_id)


def _product_rules(category, unit, details) -> dict[str, str] | None:
    """Migration 016: the unit and the product details must suit the product's group (eggs are
    counted, fish may say farmed or wild, ...). Returns the details to store."""
    group = group_of(category)
    try:
        check_unit(group, unit)
        return clean_product_details(group, details)
    except ValueError as exc:
        raise invalid(str(exc)) from None


def _lock_my_listing(db: Session, me: UUID, listing_id: UUID):
    row = db.execute(
        select(Listing.listing_id, Listing.status, Listing.available_qty_kg, Listing.quantity_kg,
               Listing.available_from, Listing.expires_at, Listing.selling_unit, Listing.crop_id)
        .where(Listing.listing_id == listing_id, Listing.farmer_id == me)
        .with_for_update()
    ).one_or_none()
    if row is None:
        raise not_found(E_LISTING)
    return row


def update_listing(db: Session, me: UserModel, listing_id: UUID, body: ListingUpdateIn) -> FarmerListing:
    """Edit description, price,dates, union, collection point and the quantity still for
    sale (row-locked).

    Never touches crop_id, selling_unit, photos, orders, offers or sample requests.
    """
    sent = body.model_fields_set
    with write_transaction(db):
        listing = _lock_my_listing(db, me.user_id, listing_id)
        if _value(listing.status) == ListingStatus.CANCELLED.value:
            raise conflict(E_LISTING_CLOSED)
        now = db_clock(db)
        values: dict = {}
        for field in ("asking_price_per_kg", "harvest_date", "available_from", "expires_at"):
            if field in sent:
                values[field] = getattr(body, field)
        if "asking_price_per_kg" in sent and body.asking_price_per_kg is None:
            raise invalid("The asking price is required.")
        if "description" in sent:
            values["description"] = body.description
        if "product_details" in sent:
            category = db.execute(select(Crop.category).where(Crop.crop_id == listing.crop_id)).scalar_one_or_none()
            values["product_details"] = _product_rules(category, listing.selling_unit, body.product_details)
        _check_place(db, body)
        if "union_id" in sent:
            values["union_id"] = body.union_id  # null clears it
        if "collection_point_id" in sent:
            values["collection_point_id"] = body.collection_point_id  # null clears it
        expires_at = values.get("expires_at", listing.expires_at)
        available_from = values.get("available_from", listing.available_from)
        if "expires_at" in sent and expires_at is not None and expires_at <= now:
            raise invalid(E_LISTING_DATES)
        if expires_at is not None and available_from is not None and expires_at <= available_from:
            raise invalid("The end date must be after the start date.")

        available = listing.available_qty_kg
        if "available_qty_kg" in sent:
            if body.available_qty_kg is None:
                raise invalid(E_LISTING_EMPTY)
            check_unit_quantity(body.available_qty_kg, _value(listing.selling_unit) or "kg")
            committed = db.execute(
                select(func.coalesce(func.sum(Order.quantity_kg), 0))
                .where(Order.listing_id == listing_id, Order.status != OrderStatus.CANCELLED)
            ).scalar_one()
            if committed + body.available_qty_kg <= 0:
                raise invalid(E_LISTING_EMPTY)
            available = body.available_qty_kg
            values["available_qty_kg"] = available
            values["quantity_kg"] = committed + available

        status = _value(listing.status)
        if status == ListingStatus.REJECTED.value:
            # The farmer's answer to the agent's reason ("update or create a new post"): the edited
            # listing goes back to the review queue, still hidden from buyers until approved.
            values["status"] = ListingStatus.PENDING_REVIEW.value
            values["reject_reason"] = None
            values["reviewed_at"] = None
            values["reviewed_by"] = None
            values["reviewed_by_agent"] = None
        elif available == 0:
            values["status"] = ListingStatus.SOLD.value
        elif status in (ListingStatus.SOLD.value, ListingStatus.EXPIRED.value) and (
            expires_at is None or expires_at > now
        ):
            values["status"] = ListingStatus.ACTIVE.value
        if values:
            db.execute(
                update(Listing).where(Listing.listing_id == listing_id).values(**values)
                .execution_options(synchronize_session=False)
            )
    return get_my_listing(db, me.user_id, listing_id)


def cancel_listing(db: Session, me: UserModel, listing_id: UUID, body: ReasonIn | None) -> FarmerListing:
    """Soft-cancel a listing and close what depends on it (lock order: listing -> threads -> offers -> samples)."""
    reason = body.reason if body else None
    with write_transaction(db):
        listing = _lock_my_listing(db, me.user_id, listing_id)
        if _value(listing.status) == ListingStatus.CANCELLED.value:
            return get_my_listing(db, me.user_id, listing_id)  # idempotent
        db.execute(
            update(Listing).where(Listing.listing_id == listing_id, Listing.status != ListingStatus.CANCELLED)
            .values(status=ListingStatus.CANCELLED).execution_options(synchronize_session=False)
        )
        thread_ids = list(db.execute(
            select(NegotiationThread.thread_id)
            .where(NegotiationThread.listing_id == listing_id, NegotiationThread.thread_type == TRADE,
                   NegotiationThread.status == NegotiationThreadStatus.OPEN)
            .order_by(NegotiationThread.thread_id)
            .with_for_update()
        ).scalars())
        for thread_id in thread_ids:
            db.execute(
                update(Offer).where(Offer.thread_id == thread_id, Offer.status == OfferStatus.PENDING)
                .values(status=OfferStatus.CANCELLED).execution_options(synchronize_session=False)
            )
            db.execute(
                update(NegotiationThread)
                .where(NegotiationThread.thread_id == thread_id, NegotiationThread.status == NegotiationThreadStatus.OPEN)
                .values(status=NegotiationThreadStatus.CLOSED).execution_options(synchronize_session=False)
            )
            add_event(db, thread_id=thread_id, sender_id=me.user_id, kind="listing_cancelled", by="farmer",
                      reason=reason, system=True)
        db.execute(
            update(SampleRequest)
            .where(SampleRequest.listing_id == listing_id, SampleRequest.status.in_(CANCELLABLE_SAMPLES))
            .values(status=SampleRequestStatus.CANCELLED).execution_options(synchronize_session=False)
        )
    return get_my_listing(db, me.user_id, listing_id)
