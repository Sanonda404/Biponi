import logging
from datetime import datetime, timezone
from decimal import Decimal
from typing import Optional
from uuid import UUID

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.exc import DBAPIError
from sqlalchemy.orm import Session

from src.models.buy_requests import Bid, BuyRequest, FarmerCrop
from src.models.models import Crop, District, Division, Union, Upazila, User, BuyerProfile
from src.schemas.buy_requests import (
    BidCreate,
    BidDecision,
    BidOut,
    BidUpdate,
    BuyRequestCreate,
    BuyRequestDetailOut,
    BuyRequestOut,
    BuyRequestUpdate,
    CatchmentLevel,
    FarmerCropCreate,
    FarmerCropOut,
)
from src.schemas.enums import UserRole

logger = logging.getLogger(__name__)


def _raise_db_error(err: DBAPIError) -> None:
    """Turn a database refusal into an HTTP error without sending SQL or constraint text to
    the browser. Messages a database function raises on purpose (RAISE EXCEPTION, SQLSTATE
    P0001) are meant for people and keep their meaning; anything that is not a data-integrity
    refusal (for example a missing column) goes to the app's error handler unchanged."""
    orig = getattr(err, "orig", None)
    sqlstate = getattr(orig, "sqlstate", None) or ""
    if sqlstate == "P0001":
        msg = str(orig).splitlines()[0] if str(orig) else "The request was refused."
        lower = msg.lower()
        if "not found" in lower:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=msg)
        if any(k in lower for k in ("only verified buyers", "only farmers", "not allowed", "only the farmer", "only the buyer")):
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=msg)
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=msg)
    if sqlstate.startswith("23"):
        logger.info("Buy-request write refused by the database (SQLSTATE %s)", sqlstate)
        if sqlstate == "23505":
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="This already exists.")
        if sqlstate == "23503":
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST,
                                detail="A crop, place or person in this request does not exist.")
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="These values are not allowed.")
    raise err


def _is_role(user: User, target: UserRole) -> bool:
    role = user.role.value if isinstance(user.role, UserRole) else str(user.role)
    return role == target.value


def _union_in_catchment(db: Session, req: BuyRequest, union_id: Optional[int]) -> bool:
    if union_id is None:
        return False
    if req.catchment_level == CatchmentLevel.COUNTRY.value:
        return True
    if req.catchment_level == CatchmentLevel.UNION.value:
        return union_id == req.catchment_union_id

    row = (
        db.execute(
            select(Upazila.upazila_id, District.district_id, District.division_id)
            .select_from(Union)
            .join(Upazila, Upazila.upazila_id == Union.upazila_id)
            .join(District, District.district_id == Upazila.district_id)
            .where(Union.union_id == union_id)
        )
        .first()
    )
    if not row:
        return False
    upz_id, dist_id, div_id = row
    if req.catchment_level == CatchmentLevel.UPAZILA.value:
        return upz_id == req.catchment_upazila_id
    if req.catchment_level == CatchmentLevel.DISTRICT.value:
        return dist_id == req.catchment_district_id
    if req.catchment_level == CatchmentLevel.DIVISION.value:
        return div_id == req.catchment_division_id
    return False


def _catchment_labels(db: Session, req: BuyRequest) -> tuple[Optional[str], Optional[str]]:
    level = req.catchment_level
    if level == CatchmentLevel.COUNTRY.value:
        return "All Bangladesh", "সারা বাংলাদেশ"
    if level == CatchmentLevel.DIVISION.value and req.catchment_division_id:
        div = db.get(Division, req.catchment_division_id)
        return (f"{div.name_en} Division", f"{div.name_bn} বিভাগ") if div else (None, None)
    if level == CatchmentLevel.DISTRICT.value and req.catchment_district_id:
        dist = db.get(District, req.catchment_district_id)
        return (f"{dist.name_en} District", f"{dist.name_bn} জেলা") if dist else (None, None)
    if level == CatchmentLevel.UPAZILA.value and req.catchment_upazila_id:
        upz = db.get(Upazila, req.catchment_upazila_id)
        return (f"{upz.name_en} Upazila", f"{upz.name_bn} উপজেলা") if upz else (None, None)
    if level == CatchmentLevel.UNION.value and req.catchment_union_id:
        uni = db.get(Union, req.catchment_union_id)
        return (f"{uni.name_en} Union", f"{uni.name_bn} ইউনিয়ন") if uni else (None, None)
    return None, None


def _serialize_farmer_crop(db: Session, row: FarmerCrop) -> FarmerCropOut:
    crop = db.get(Crop, row.crop_id)
    return FarmerCropOut(
        farmer_id=row.farmer_id,
        crop_id=row.crop_id,
        crop_name_en=crop.name_en if crop else None,
        crop_name_bn=crop.name_bn if crop else None,
        created_at=row.created_at,
    )


def _serialize_request(db: Session, req: BuyRequest) -> BuyRequestOut:
    crop = db.get(Crop, req.crop_id)
    buyer = db.get(User, req.buyer_id)
    buyer_profile = db.get(BuyerProfile, req.buyer_id)
    if buyer_profile is None:
        pass
    delivery_union = db.get(Union, req.delivery_union_id)
    cat_en, cat_bn = _catchment_labels(db, req)
    remaining = max(Decimal("0.00"), Decimal(req.quantity_kg) - Decimal(req.filled_qty_kg))

    return BuyRequestOut(
        request_id=req.request_id,
        buyer_id=req.buyer_id,
        buyer_name=buyer.full_name if buyer else None,
        buyer_company=buyer_profile.business_name if buyer_profile else None,
        buyer_type=buyer_profile.buyer_type if buyer_profile else None,
        crop_id=req.crop_id,
        crop_name_en=crop.name_en if crop else None,
        crop_name_bn=crop.name_bn if crop else None,
        selling_unit=req.selling_unit,
        quantity_kg=req.quantity_kg,
        filled_qty_kg=req.filled_qty_kg,
        remaining_qty_kg=remaining,
        price_low=req.price_low if req.price_low else None,
        price_high=req.price_high,
        delivery_union_id=req.delivery_union_id,
        delivery_union_en=delivery_union.name_en if delivery_union else "",
        delivery_union_bn=delivery_union.name_bn if delivery_union else "",
        delivery_address=req.delivery_address,
        needed_by=req.needed_by,
        bids_close_at=req.bids_close_at,
        quality_notes=req.quality_notes,
        catchment_level=req.catchment_level,
        catchment_division_id=req.catchment_division_id,
        catchment_district_id=req.catchment_district_id,
        catchment_upazila_id=req.catchment_upazila_id,
        catchment_union_id=req.catchment_union_id,
        catchment_label_en=cat_en,
        catchment_label_bn=cat_bn,
        status=req.status,
        created_at=req.created_at,
    )


def _serialize_bid(db: Session, bid: Bid) -> BidOut:
    farmer = db.get(User, bid.farmer_id)
    pickup_union = db.get(Union, bid.pickup_union_id)

    return BidOut(
        bid_id=bid.bid_id,
        request_id=bid.request_id,
        farmer_id=bid.farmer_id,
        farmer_name=farmer.full_name if farmer else "",
        offered_qty_kg=bid.offered_qty_kg,
        price_per_kg=bid.price_per_kg,
        ready_by=bid.ready_by,
        pickup_union_id=bid.pickup_union_id,
        pickup_union_en=pickup_union.name_en if pickup_union else "",
        pickup_union_bn=pickup_union.name_bn if pickup_union else "",
        pickup_address=bid.pickup_address,
        note=bid.note,
        accepted_qty_kg=bid.accepted_qty_kg,
        status=bid.status,
        created_at=bid.created_at,
        updated_at=bid.updated_at,
    )


# --- Farmer Crops ---

def list_my_crops(db: Session, current_user: User) -> list[FarmerCropOut]:
    rows = db.scalars(
        select(FarmerCrop)
        .where(FarmerCrop.farmer_id == current_user.user_id)
        .order_by(FarmerCrop.created_at.desc())
    ).all()
    return [_serialize_farmer_crop(db, r) for r in rows]


def add_my_crop(payload: FarmerCropCreate, current_user: User, db: Session) -> FarmerCropOut:
    if not _is_role(current_user, UserRole.FARMER):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only farmers can register crops.")
    try:
        existing = db.scalar(
            select(FarmerCrop).where(
                FarmerCrop.farmer_id == current_user.user_id,
                FarmerCrop.crop_id == payload.crop_id,
            )
        )
        if existing:
            return _serialize_farmer_crop(db, existing)
        row = FarmerCrop(farmer_id=current_user.user_id, crop_id=payload.crop_id)
        db.add(row)
        db.commit()
        db.refresh(row)
        return _serialize_farmer_crop(db, row)
    except DBAPIError as err:
        db.rollback()
        _raise_db_error(err)
        raise


def remove_my_crop(crop_id: int, current_user: User, db: Session) -> None:
    row = db.scalar(
        select(FarmerCrop).where(
            FarmerCrop.farmer_id == current_user.user_id,
            FarmerCrop.crop_id == crop_id,
        )
    )
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Crop not found in your crops.")
    try:
        db.delete(row)
        db.commit()
    except DBAPIError as err:
        db.rollback()
        _raise_db_error(err)
        raise


# --- Buy Requests ---

def create_buy_request(payload: BuyRequestCreate, current_user: User, db: Session) -> BuyRequestOut:
    if not _is_role(current_user, UserRole.BUYER):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only buyers can post buy requests.")
    if not current_user.is_verified:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only Premium Verified buyers can post buy requests. Ask your district agent to verify your account.")
    try:
        row = BuyRequest(
            buyer_id=current_user.user_id,
            crop_id=payload.crop_id,
            quantity_kg=payload.quantity_kg,
            filled_qty_kg=Decimal("0"),
            price_low=payload.price_low,
            price_high=payload.price_high,
            delivery_union_id=payload.delivery_union_id,
            delivery_address=payload.delivery_address,
            needed_by=payload.needed_by,
            bids_close_at=payload.bids_close_at,
            quality_notes=payload.quality_notes,
            catchment_level=payload.catchment_level.value,
            catchment_division_id=payload.catchment_division_id,
            catchment_district_id=payload.catchment_district_id,
            catchment_upazila_id=payload.catchment_upazila_id,
            catchment_union_id=payload.catchment_union_id,
            status="open",
        )
        db.add(row)
        db.commit()
        db.refresh(row)
        return _serialize_request(db, row)
    except DBAPIError as err:
        db.rollback()
        _raise_db_error(err)
        raise


def list_buy_requests(
    db: Session,
    current_user: User,
    *,
    crop_id: Optional[int] = None,
    req_status: Optional[str] = None,
    mine: bool = False,
    eligible_for_me: bool = False,
) -> list[BuyRequestOut]:
    stmt = select(BuyRequest)
    if crop_id is not None:
        stmt = stmt.where(BuyRequest.crop_id == crop_id)
    if req_status:
        stmt = stmt.where(BuyRequest.status == req_status)
    if mine:
        stmt = stmt.where(BuyRequest.buyer_id == current_user.user_id)

    rows = db.scalars(stmt.order_by(BuyRequest.created_at.desc())).all()

    if eligible_for_me:
        my_crop_ids = set(
            db.scalars(select(FarmerCrop.crop_id).where(FarmerCrop.farmer_id == current_user.user_id)).all()
        )
        if not my_crop_ids:
            return []
        rows = [
            r
            for r in rows
            if r.status == "open"
            and r.crop_id in my_crop_ids
            and _union_in_catchment(db, r, current_user.union_id)
        ]

    return [_serialize_request(db, r) for r in rows]

def list_public_buy_requests(
    db: Session,
    crop_id: Optional[int] = None,
) -> list[BuyRequestOut]:
    stmt = select(BuyRequest)
    if crop_id is not None:
        stmt = stmt.where(BuyRequest.crop_id == crop_id)
    stmt=stmt.where(BuyRequest.status == "open")

    rows = db.scalars(stmt.order_by(BuyRequest.created_at.desc())).all()
    return [_serialize_request(db, r) for r in rows]


def get_buy_request_detail(request_id: UUID, current_user: User, db: Session) -> BuyRequestDetailOut:
    req = db.get(BuyRequest, request_id)
    if not req:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Buy request not found.")

    if req.buyer_id == current_user.user_id:
        bids = db.scalars(
            select(Bid)
            .where(Bid.request_id == request_id, Bid.status != "withdrawn")
            .order_by(Bid.price_per_kg.asc(), Bid.created_at.asc())
        ).all()
    else:
        bids = db.scalars(
            select(Bid).where(Bid.request_id == request_id, Bid.farmer_id == current_user.user_id)
        ).all()

    base = _serialize_request(db, req)
    return BuyRequestDetailOut(**base.model_dump(), bids=[_serialize_bid(db, b) for b in bids])


def update_buy_request(
    request_id: UUID, payload: BuyRequestUpdate, current_user: User, db: Session
) -> BuyRequestOut:
    req = db.scalar(select(BuyRequest).where(BuyRequest.request_id == request_id).with_for_update())
    if not req:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Buy request not found.")
    if req.buyer_id != current_user.user_id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only the request owner can update.")

    try:
        if payload.quality_notes is not None:
            req.quality_notes = payload.quality_notes
        if payload.bids_close_at is not None:
            req.bids_close_at = payload.bids_close_at
        if payload.status is not None:
            req.status = payload.status

        if any(
            v is not None
            for v in (
                payload.catchment_level,
                payload.catchment_division_id,
                payload.catchment_district_id,
                payload.catchment_upazila_id,
                payload.catchment_union_id,
            )
        ):
            if payload.catchment_level is None:
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="catchment_level is required.")
            req.catchment_level = payload.catchment_level.value
            req.catchment_division_id = payload.catchment_division_id
            req.catchment_district_id = payload.catchment_district_id
            req.catchment_upazila_id = payload.catchment_upazila_id
            req.catchment_union_id = payload.catchment_union_id

        db.commit()
        db.refresh(req)
        return _serialize_request(db, req)
    except DBAPIError as err:
        db.rollback()
        _raise_db_error(err)
        raise


# --- Bids ---

def create_bid(request_id: UUID, payload: BidCreate, current_user: User, db: Session) -> BidOut:
    if not _is_role(current_user, UserRole.FARMER):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only farmers can submit bids.")

    req = db.get(BuyRequest, request_id)
    if not req:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Buy request not found.")
    if req.status != "open" or req.bids_close_at <= datetime.now(timezone.utc):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Bidding is closed for this request.")
    if (req.price_low and payload.price_per_kg < req.price_low) or payload.price_per_kg > req.price_high:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Price must be between {req.price_low} and {req.price_high}.",
        )
    if current_user.union_id is None:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Set your union before bidding.")
    if not _union_in_catchment(db, req, current_user.union_id):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Request is outside your catchment area.")

    existing = db.scalar(
        select(Bid).where(Bid.request_id == request_id, Bid.farmer_id == current_user.user_id)
    )
    if existing:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="You already have a bid on this request.")

    try:
        bid = Bid(
            request_id=request_id,
            farmer_id=current_user.user_id,
            offered_qty_kg=payload.offered_qty_kg,
            price_per_kg=payload.price_per_kg,
            ready_by=payload.ready_by,
            pickup_union_id=payload.pickup_union_id or current_user.union_id,
            pickup_address=payload.pickup_address,
            note=payload.note,
            accepted_qty_kg=None,
            status="submitted",
        )
        db.add(bid)
        db.commit()
        db.refresh(bid)
        return _serialize_bid(db, bid)
    except DBAPIError as err:
        db.rollback()
        _raise_db_error(err)
        raise


def list_bids_for_request(request_id: UUID, current_user: User, db: Session) -> list[BidOut]:
    req = db.get(BuyRequest, request_id)
    if not req:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Buy request not found.")

    if req.buyer_id == current_user.user_id:
        rows = db.scalars(
            select(Bid)
            .where(Bid.request_id == request_id, Bid.status == "withdrawn")
            .order_by(Bid.price_per_kg.asc(), Bid.created_at.asc())
        ).all()
    else:
        rows = db.scalars(
            select(Bid).where(Bid.request_id == request_id, Bid.farmer_id == current_user.user_id)
        ).all()
    return [_serialize_bid(db, r) for r in rows]


def list_my_bids(db: Session, current_user: User, *, bid_status: Optional[str] = None) -> list[BidOut]:
    stmt = select(Bid).where(Bid.farmer_id == current_user.user_id)
    if bid_status:
        stmt = stmt.where(Bid.status == bid_status)
    rows = db.scalars(stmt.order_by(Bid.updated_at.desc())).all()
    return [_serialize_bid(db, r) for r in rows]


def get_bid_detail(bid_id: UUID, current_user: User, db: Session) -> BidOut:
    bid = db.get(Bid, bid_id)
    if not bid:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Bid not found.")
    req = db.get(BuyRequest, bid.request_id)
    if bid.farmer_id != current_user.user_id and (not req or req.buyer_id != current_user.user_id):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Access denied.")
    return _serialize_bid(db, bid)


def update_bid(bid_id: UUID, payload: BidUpdate, current_user: User, db: Session) -> BidOut:
    bid = db.scalar(select(Bid).where(Bid.bid_id == bid_id).with_for_update())
    if not bid:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Bid not found.")
    if bid.farmer_id != current_user.user_id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only the bid owner can edit this bid.")

    req = db.get(BuyRequest, bid.request_id)
    if not req:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Buy request not found.")

    if bid.status not in ("submitted", "withdrawn"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="This bid can no longer be edited.")
    if req.status != "open" or req.bids_close_at <= datetime.now(timezone.utc):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Bidding is closed for this request.")

    next_price = payload.price_per_kg if payload.price_per_kg is not None else bid.price_per_kg
    if (req.price_low and next_price < req.price_low) or next_price > req.price_high:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Price must be between {req.price_low} and {req.price_high}.",
        )

    try:
        if payload.offered_qty_kg is not None:
            bid.offered_qty_kg = payload.offered_qty_kg
        if payload.price_per_kg is not None:
            bid.price_per_kg = payload.price_per_kg
        if payload.ready_by is not None:
            bid.ready_by = payload.ready_by
        if payload.pickup_union_id is not None:
            bid.pickup_union_id = payload.pickup_union_id
        if payload.pickup_address is not None:
            bid.pickup_address = payload.pickup_address
        if payload.note is not None:
            bid.note = payload.note

        db.commit()
        db.refresh(bid)
        return _serialize_bid(db, bid)
    except DBAPIError as err:
        db.rollback()
        _raise_db_error(err)
        raise


def decide_bid(bid_id: UUID, payload: BidDecision, current_user: User, db: Session) -> BidOut:
    bid = db.scalar(select(Bid).where(Bid.bid_id == bid_id).with_for_update())
    if not bid:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Bid not found.")
    req = db.scalar(select(BuyRequest).where(BuyRequest.request_id == bid.request_id).with_for_update())
    if not req:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Buy request not found.")

    try:
        if payload.action == "accept":
            if req.buyer_id != current_user.user_id:
                raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only the buyer can accept bids.")
            if req.status != "open":
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Request is not open for accepting bids.")
            if bid.status != "submitted":
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Only submitted bids can be accepted.")

            remaining = Decimal(req.quantity_kg) - Decimal(req.filled_qty_kg)
            if remaining <= 0:
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Request is already full.")

            accept_qty = (
                payload.accepted_qty_kg
                if payload.accepted_qty_kg is not None
                else min(Decimal(bid.offered_qty_kg), remaining)
            )
            if accept_qty > Decimal(bid.offered_qty_kg):
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Accepted quantity exceeds offered quantity.")
            if accept_qty > remaining:
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"Only {remaining} kg remaining.")

            bid.accepted_qty_kg = accept_qty
            bid.status = "accepted"
            # Migration 010 creates no trigger, so the request's filled quantity is kept here,
            # under the row lock taken above (two accepts on one request cannot both pass the
            # remaining-quantity check).
            req.filled_qty_kg = Decimal(req.filled_qty_kg) + accept_qty
            if Decimal(req.filled_qty_kg) >= Decimal(req.quantity_kg) and req.status == "open":
                req.status = "full"

        elif payload.action == "reject":
            if req.buyer_id != current_user.user_id:
                raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only the buyer can reject bids.")
            if bid.status != "submitted":
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Only submitted bids can be rejected.")
            bid.status = "rejected"

        elif payload.action == "withdraw":
            if bid.farmer_id != current_user.user_id:
                raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only the farmer can withdraw this bid.")
            if bid.status != "submitted":
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Only submitted bids can be withdrawn.")
            bid.status = "withdrawn"

        elif payload.action == "resubmit":
            if bid.farmer_id != current_user.user_id:
                raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only the farmer can resubmit this bid.")
            if bid.status != "withdrawn":
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Only withdrawn bids can be resubmitted.")
            if req.status != "open" or req.bids_close_at <= datetime.now(timezone.utc):
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Bidding is closed for this request.")
            if (req.price_low and bid.price_per_kg < req.price_low) or bid.price_per_kg > req.price_high:
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Bid price is outside the allowed range.")
            bid.status = "submitted"

        db.commit()
        db.refresh(bid)
        return _serialize_bid(db, bid)
    except DBAPIError as err:
        db.rollback()
        _raise_db_error(err)
        raise

def get_optimized_bid(request_id : UUID, current_user: User, db: Session, alpha : float = 0.6, include_new_farmers : bool = True, cutoff_rating : float = 0):
    req = db.get(BuyRequest, request_id)
    if not req:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Buy request not found.")

    if req.buyer_id != current_user.user_id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only author can view")

    rows = db.scalars(
        select(Bid)
        .where(Bid.request_id == request_id)
    ).all()
    
    # 
