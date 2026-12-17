
from fastapi import HTTPException
from sqlalchemy.orm import Session
from sqlalchemy import select, func, and_, cast, String, inspect
from typing import List, Optional
from src.models.models import FarmerProfile, Listing as ListingModel
from src.schemas.listing import ListingCreate, Listing
from src.schemas.farmer_dashboard import (
    DashboardSummary,
    MarketPriceSnapshot,
    ActiveListingItem,
    RecentOrderItem,
    FarmerDashboardResponse,
    
)
from src.models.models import (
    District,
    Upazila,
    Union,
    FarmerProfile,
    Crop,
    NegotiationThread,
    ThreadParticipant,
    Offer,
    Order,
    Notification,
    MarketPrice,
    PriceForecast,
    User
)
from decimal import Decimal
from uuid import UUID

ZERO = Decimal("0.00")

def _enum_val(v) -> Optional[str]:
    if v is None:
        return None
    return v.value if hasattr(v, "value") else str(v)

def farmer_district(db: Session, union_id: Optional[int], upazila_id: Optional[int] = None):
    """(district_id, name_en) of the farmer's union, following unions.upazila_id ->
    upazilas.district_id; without a union, of their upazila (users.upazila_id, migration 007).

    None when neither is set or a row in the chain is missing (inner joins: an incomplete
    chain never yields some other district).
    """
    if union_id is not None:
        return db.execute(
            select(District.district_id, District.name_en)
            .select_from(Union)
            .join(Upazila, Upazila.upazila_id == Union.upazila_id)
            .join(District, District.district_id == Upazila.district_id)
            .where(Union.union_id == union_id)
        ).first()
    if upazila_id is not None:
        return db.execute(
            select(District.district_id, District.name_en)
            .select_from(Upazila)
            .join(District, District.district_id == Upazila.district_id)
            .where(Upazila.upazila_id == upazila_id)
        ).first()
    return None


def get_dashboard_summary(farmer_id: UUID, current_user: User, db: Session) -> FarmerDashboardResponse:
    # 1. Farmer profile + district lookup via User -> Union -> Upazila -> District
    farmer_profile = db.scalar(
        select(FarmerProfile).where(FarmerProfile.user_id == farmer_id)
    )
    district_row = farmer_district(db, current_user.union_id, getattr(current_user, "upazila_id", None))
    district_id: Optional[int] = district_row.district_id if district_row else None
    district_name_en: str = district_row.name_en if district_row else ""

    # 2. Active listings count & available stock, per selling unit (kg and pieces never mix)
    is_piece = cast(ListingModel.selling_unit, String) == "piece"
    active_listing_stats = db.execute(
        select(
            func.count(ListingModel.listing_id).label("cnt"),
            func.coalesce(func.sum(ListingModel.available_qty_kg).filter(~is_piece), ZERO).label("avail_kg"),
            func.coalesce(func.sum(ListingModel.available_qty_kg).filter(is_piece), ZERO).label("avail_pieces"),
        ).where(
            ListingModel.farmer_id == farmer_id,
            cast(ListingModel.status, String) == "active",
        )
    ).one()

    recent_listings_rows = db.execute(
        select(
            ListingModel.listing_id,
            ListingModel.crop_id,
            Crop.name_en.label("crop_name_en"),
            Crop.name_bn.label("crop_name_bn"),
            ListingModel.quantity_kg,
            ListingModel.available_qty_kg,
            ListingModel.asking_price_per_kg,
            ListingModel.selling_unit,
            ListingModel.status,
            ListingModel.harvest_date,
            ListingModel.expires_at,
        )
        .join(Crop, ListingModel.crop_id == Crop.crop_id)
        .where(ListingModel.farmer_id == farmer_id)
        .order_by(ListingModel.created_at.desc())
        .limit(5)
    ).all()

    # The same media buyers see (one query for the five posts; the first photo is the cover).
    from src.services.listing_services import _cover_photo, _media_for
    recent_media = _media_for(db, [r.listing_id for r in recent_listings_rows])

    # 3. Open negotiations & pending offers involving this farmer
    open_negotiations_count = (
        db.scalar(
            select(func.count(NegotiationThread.thread_id))
            .join(
                ThreadParticipant,
                ThreadParticipant.thread_id == NegotiationThread.thread_id,
            )
            .where(
                ThreadParticipant.user_id == farmer_id,
                cast(NegotiationThread.status, String) == "open",
            )
        )
        or 0
    )

    pending_offers_count = (
        db.scalar(
            select(func.count(Offer.offer_id))
            .join(NegotiationThread, Offer.thread_id == NegotiationThread.thread_id)
            .join(
                ThreadParticipant,
                and_(
                    ThreadParticipant.thread_id == NegotiationThread.thread_id,
                    ThreadParticipant.user_id == farmer_id,
                ),
            )
            .where(
                Offer.proposed_by != farmer_id,
                cast(Offer.status, String) == "pending",
            )
        )
        or 0
    )

    # 4. Orders summary & recent orders
    completed_statuses = ("completed", "delivered")
    cancelled_statuses = ("cancelled", "rejected", "refunded")

    active_orders_count = (
        db.scalar(
            select(func.count(Order.order_id)).where(
                Order.farmer_id == farmer_id,
                cast(Order.status, String).notin_(completed_statuses + cancelled_statuses),
            )
        )
        or 0
    )

    completed_orders_stats = db.execute(
        select(
            func.count(Order.order_id).label("cnt"),
            func.coalesce(func.sum(Order.total_amount), ZERO).label("total_bdt"),
        ).where(
            Order.farmer_id == farmer_id,
            cast(Order.status, String).in_(completed_statuses),
        )
    ).one()

    BuyerUser = inspect(User).local_table.alias("buyer_user")
    recent_orders_rows = db.execute(
        select(
            Order.order_id,
            Order.listing_id,
            Crop.name_en.label("crop_name_en"),
            Crop.name_bn.label("crop_name_bn"),
            Order.buyer_id,
            BuyerUser.c.full_name.label("buyer_name"),
            Order.quantity_kg,
            Order.price_per_kg,
            Order.total_amount,
            ListingModel.selling_unit,
            Order.status,
            Order.confirmed_at,
        )
        .join(ListingModel, Order.listing_id == ListingModel.listing_id)
        .join(Crop, ListingModel.crop_id == Crop.crop_id)
        .join(BuyerUser, Order.buyer_id == BuyerUser.c.user_id)
        .where(Order.farmer_id == farmer_id)
        .order_by(Order.confirmed_at.desc())
        .limit(5)
    ).all()

    # 5. Unread notifications
    unread_notifications_count = (
        db.scalar(
            select(func.count(Notification.notification_id)).where(
                Notification.user_id == farmer_id,
                Notification.read_at.is_(None),
            )
        )
        or 0
    )

    # 6. Market price & latest forecast snapshots for farmer's district (if known)
    market_prices: list[MarketPriceSnapshot] = []
    if district_id is not None:
        latest_price_subq = (
            select(
                MarketPrice.crop_id,
                func.max(MarketPrice.price_id).label("max_price_id"),
            )
            .where(MarketPrice.district_id == district_id)
            .group_by(MarketPrice.crop_id)
            .subquery()
        )

        latest_forecast_subq = (
            select(
                PriceForecast.crop_id,
                func.max(PriceForecast.forecast_id).label("max_forecast_id"),
            )
            .where(PriceForecast.district_id == district_id)
            .group_by(PriceForecast.crop_id)
            .subquery()
        )

        price_rows = db.execute(
            select(
                Crop.crop_id,
                Crop.name_en.label("crop_name_en"),
                Crop.name_bn.label("crop_name_bn"),
                MarketPrice.price_per_kg,
                MarketPrice.recorded_on,
                PriceForecast.predicted_price.label("latest_forecast_price"),
                PriceForecast.forecast_date,
            )
            .select_from(latest_price_subq)
            .join(MarketPrice, MarketPrice.price_id == latest_price_subq.c.max_price_id)
            .join(Crop, Crop.crop_id == latest_price_subq.c.crop_id)
            .outerjoin(
                latest_forecast_subq,
                latest_forecast_subq.c.crop_id == latest_price_subq.c.crop_id,
            )
            .outerjoin(
                PriceForecast,
                PriceForecast.forecast_id == latest_forecast_subq.c.max_forecast_id,
            )
            .order_by(MarketPrice.recorded_on.desc().nullslast())
            .limit(8)
        ).all()

        market_prices = [
            MarketPriceSnapshot(
                crop_id=row.crop_id,
                crop_name_en=row.crop_name_en,
                crop_name_bn=row.crop_name_bn,
                district_id=district_id,
                district_name_en=district_name_en,
                price_per_kg=row.price_per_kg,
                recorded_on=row.recorded_on,
                latest_forecast_price=row.latest_forecast_price,
                forecast_date=row.forecast_date,
            )
            for row in price_rows
        ]

    return FarmerDashboardResponse(
        user_id=current_user.user_id,
        full_name=current_user.full_name,
        union_id=current_user.union_id,
        district_id=district_id,
        land_size_decimal=farmer_profile.land_size_decimal if farmer_profile else None,
        main_crops=(farmer_profile.main_crops or []) if farmer_profile else [],
        summary=DashboardSummary(
            active_listings_count=active_listing_stats.cnt or 0,
            total_available_kg=active_listing_stats.avail_kg or ZERO,
            total_available_pieces=active_listing_stats.avail_pieces or ZERO,
            open_negotiations_count=open_negotiations_count,
            pending_offers_count=pending_offers_count,
            active_orders_count=active_orders_count,
            completed_orders_count=completed_orders_stats.cnt or 0,
            total_sales_amount_bdt=completed_orders_stats.total_bdt or ZERO,
            unread_notifications_count=unread_notifications_count,
            avg_rating=current_user.avg_rating,
        ),
        recent_listings=[
            ActiveListingItem(
                listing_id=r.listing_id,
                crop_id=r.crop_id,
                crop_name_en=r.crop_name_en,
                crop_name_bn=r.crop_name_bn,
                quantity_kg=r.quantity_kg,
                available_qty_kg=r.available_qty_kg,
                asking_price_per_kg=r.asking_price_per_kg,
                selling_unit=_enum_val(r.selling_unit) or "kg",
                status=_enum_val(r.status),
                harvest_date=r.harvest_date,
                expires_at=r.expires_at,
                photo_url=_cover_photo(recent_media.get(r.listing_id, [])),
                photos=recent_media.get(r.listing_id, []),
            )
            for r in recent_listings_rows
        ],
        recent_orders=[
            RecentOrderItem(
                order_id=r.order_id,
                listing_id=r.listing_id,
                crop_name_en=r.crop_name_en,
                crop_name_bn=r.crop_name_bn,
                buyer_id=r.buyer_id,
                buyer_name=r.buyer_name,
                quantity_kg=r.quantity_kg,
                price_per_kg=r.price_per_kg,
                total_amount=r.total_amount,
                selling_unit=_enum_val(r.selling_unit) or "kg",
                status=_enum_val(r.status),
                confirmed_at=r.confirmed_at,
            )
            for r in recent_orders_rows
        ],
        market_prices=market_prices,
    )



def create_new_listing(payload: ListingCreate, farmer_id: UUID, db : Session)->Listing:
    
    #create new listing
    new_listing = ListingModel(
        farmer_id = farmer_id,
        **payload.model_dump()
    )

    db.add(new_listing)
    db.commit()
    db.refresh(new_listing)

    return Listing.model_validate(new_listing)


def get_listings_by_farmer(farmer_id: UUID, db: Session) -> List[Listing]:
    listings = db.query(ListingModel).filter(ListingModel.farmer_id == farmer_id).all()
    return [Listing.model_validate(listing) for listing in listings]

def update_existing_listing(farmer_id: UUID, listing_id: UUID, payload: ListingCreate, db: Session) -> Listing:
    # Fetch the existing listing
    existing_listing = db.query(ListingModel).filter(
        ListingModel.farmer_id == farmer_id,
        ListingModel.listing_id == listing_id
    ).first()

    if not existing_listing:
        raise HTTPException(status_code=404, detail="Listing not found")

    # Update the fields provided in the payload
    update_data = payload.model_dump(exclude_unset=True)
    for key, value in update_data.items():
        setattr(existing_listing, key, value)

    db.commit()
    db.refresh(existing_listing)

    return Listing.model_validate(existing_listing)

def delete_existing_listing(farmer_id: UUID, listing_id: UUID, db: Session) -> Listing:
    # Fetch the existing listing
    existing_listing = db.query(ListingModel).filter(
        ListingModel.farmer_id == farmer_id,
        ListingModel.listing_id == listing_id
    ).first()

    if not existing_listing:
        raise HTTPException(status_code=404, detail="Listing not found")

    # Delete the listing
    db.delete(existing_listing)
    db.commit()

    return Listing.model_validate(existing_listing)