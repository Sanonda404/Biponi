from datetime import datetime, timezone
from decimal import Decimal
from uuid import UUID

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from src.models.models import Crop, District, Listing, Union, Upazila, User
from src.models.district_agents import DistrictAgent, FarmerMessage
from src.schemas.enums import ListingStatus
from src.schemas.district_agent import (
    BilingualName,
    DistrictAgentCreate,
    DistrictAgentResponse,
    FarmerMessageCreate,
    FarmerMessageReply,
    FarmerMessageResponse,
    FarmerSummaryResponse,
    MessageStatus,
    PendingListingResponse,
    ListingReviewResponse
)


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _bilingual(en: str | None, bn: str | None) -> BilingualName:
    return BilingualName(en=en, bn=bn)


def resolve_initial_listing_status(
    farmer: User,
    completed_orders: int = 0,
) -> ListingStatus:
    """Trusted farmers (avg_rating >= 4.0 and completed_orders >= 10) publish directly;
    everyone else enters pending_review."""
    rating = Decimal(str(farmer.avg_rating or 0))
    if rating >= Decimal("4.0") and completed_orders >= 10:
        return ListingStatus.ACTIVE
    return ListingStatus.PENDING_REVIEW


def _get_user_district(db: Session, user: User) -> District:
    district = db.execute(
        select(District)
        .join(Upazila, Upazila.district_id == District.district_id)
        .where(Upazila.upazila_id == user.upazila_id)
    ).scalar_one_or_none()
    if district is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Could not resolve district from user's upazila.",
        )
    return district


def _build_agent_response(db: Session, agent: DistrictAgent) -> DistrictAgentResponse:
    district = db.get(District, agent.district_id)
    dist_en = district.name_en if district else ""
    dist_bn = district.name_bn if district else ""
    return DistrictAgentResponse(
        agent_id=agent.agent_id,
        user_id=agent.user_id,
        name=agent.name,
        phone_number=agent.phone_number,
        status="active" if agent.is_active else "inactive",
        is_active=agent.is_active,
        district_id=agent.district_id,
        district_name_en=dist_en,
        district_name_bn=dist_bn,
        district=_bilingual(dist_en, dist_bn),
        created_at=agent.created_at,
    )

def get_active_agent_for_user(db: Session, current_user: User) -> DistrictAgent:
    stmt = select(DistrictAgent).where(
        (DistrictAgent.user_id == current_user.user_id)
        | (DistrictAgent.firebase_uid == current_user.firebase_uid)
    )
    agent = db.execute(stmt).scalar_one_or_none()
    if not agent or not agent.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Active district agent access required.",
        )
    return agent


def get_agent_profile_response(db: Session, current_user: User) -> DistrictAgentResponse:
    agent = get_active_agent_for_user(db, current_user)
    return _build_agent_response(db, agent)


def create_district_agent(
    db: Session,
    payload: DistrictAgentCreate,
) -> DistrictAgentResponse:
    existing_district = db.execute(
        select(DistrictAgent).where(DistrictAgent.district_id == payload.district_id)
    ).scalar_one_or_none()
    if existing_district:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="A district agent is already assigned to this district.",
        )

    existing_agent = db.execute(
        select(DistrictAgent).where(
            (DistrictAgent.phone_number == payload.phone_number)
            | (DistrictAgent.firebase_uid == payload.firebase_uid)
        )
    ).scalar_one_or_none()
    if existing_agent:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Agent with this phone number or Firebase UID already exists.",
        )

    agent = DistrictAgent(**payload.model_dump())
    db.add(agent)
    db.commit()
    db.refresh(agent)
    return _build_agent_response(db, agent)


def _build_farmer_summary(
    user: User,
    upazila: Upazila | None,
    district: District | None,
    union: Union | None,
) -> FarmerSummaryResponse:
    return FarmerSummaryResponse(
        user_id=user.user_id,
        full_name=user.full_name,
        phone=user.phone,
        is_verified=bool(user.is_verified),
        avg_rating=float(user.avg_rating) if user.avg_rating is not None else None,
        upazila_name_en=upazila.name_en if upazila else None,
        upazila_name_bn=upazila.name_bn if upazila else None,
        upazila=_bilingual(
            upazila.name_en if upazila else None,
            upazila.name_bn if upazila else None,
        ),
        union_name_en=union.name_en if union else None,
        union_name_bn=union.name_bn if union else None,
        union=_bilingual(
            union.name_en if union else None,
            union.name_bn if union else None,
        ),
        district_name_en=district.name_en if district else None,
        district_name_bn=district.name_bn if district else None,
        district=_bilingual(
            district.name_en if district else None,
            district.name_bn if district else None,
        ),
    )


def list_district_farmers(
    db: Session,
    agent: DistrictAgentResponse,
    verified_only: bool | None = None,
) -> list[FarmerSummaryResponse]:
    stmt = (
        select(User, Upazila, District, Union)
        .join(Upazila, User.upazila_id == Upazila.upazila_id)
        .join(District, Upazila.district_id == District.district_id)
        .outerjoin(Union, User.union_id == Union.union_id)
        .where(District.district_id == agent.district_id, User.role == "farmer")
        .order_by(User.full_name.asc())
    )
    if verified_only is not None:
        stmt = stmt.where(User.is_verified.is_(verified_only))

    rows = db.execute(stmt).all()
    return [
        _build_farmer_summary(user, upazila, district, union)
        for user, upazila, district, union in rows
    ]


def verify_farmer(
    db: Session,
    agent: DistrictAgent,
    farmer_id: UUID,
) -> FarmerSummaryResponse:
    row = db.execute(
        select(User, Upazila, District, Union)
        .join(Upazila, User.upazila_id == Upazila.upazila_id)
        .join(District, Upazila.district_id == District.district_id)
        .outerjoin(Union, User.union_id == Union.union_id)
        .where(User.user_id == farmer_id)
    ).first()
    if not row:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Farmer not found.",
        )

    farmer, upazila, district, union = row
    if district.district_id != agent.district_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Farmer belongs to a different district.",
        )

    farmer.is_verified = True
    db.commit()
    db.refresh(farmer)
    return _build_farmer_summary(farmer, upazila, district, union)


def list_pending_listings_for_agent(
    db: Session,
    agent: DistrictAgent,
) -> list[PendingListingResponse]:
    stmt = (
        select(Listing, User, Crop, Upazila, District, Union)
        .join(User, Listing.farmer_id == User.user_id)
        .join(Crop, Listing.crop_id == Crop.crop_id)
        .join(Upazila, User.upazila_id == Upazila.upazila_id)
        .join(District, Upazila.district_id == District.district_id)
        .outerjoin(Union, Listing.union_id == Union.union_id)
        .where(
            Listing.status == ListingStatus.PENDING_REVIEW,
            District.district_id == agent.district_id,
        )
        .order_by(Listing.created_at.desc())
    )
    rows = db.execute(stmt).all()

    return [
        PendingListingResponse(
            listing_id=listing.listing_id,
            farmer_id=farmer.user_id,
            farmer_name=farmer.full_name,
            farmer_phone=farmer.phone,
            farmer_is_verified=bool(farmer.is_verified),
            farmer_avg_rating=float(farmer.avg_rating) if farmer.avg_rating is not None else None,
            crop_name_en=crop.name_en,
            crop_name_bn=crop.name_bn,
            crop=_bilingual(crop.name_en, crop.name_bn),
            union_name_en=union.name_en if union else None,
            union_name_bn=union.name_bn if union else None,
            union=_bilingual(
                union.name_en if union else None,
                union.name_bn if union else None,
            ),
            upazila_name_en=upazila.name_en,
            upazila_name_bn=upazila.name_bn,
            upazila=_bilingual(upazila.name_en, upazila.name_bn),
            district_name_en=district.name_en,
            district_name_bn=district.name_bn,
            district=_bilingual(district.name_en, district.name_bn),
            quantity_kg=listing.quantity_kg,
            available_qty_kg=listing.available_qty_kg,
            asking_price_per_kg=listing.asking_price_per_kg,
            selling_unit=listing.selling_unit.value if hasattr(listing.selling_unit, "value") else str(listing.selling_unit),
            description=listing.description,
            status=listing.status if hasattr(listing.status, "value") else str(listing.status),
            created_at=listing.created_at,
        )
        for listing, farmer, crop, upazila, district, union in rows
    ]


def review_listing(
    db: Session,
    agent: DistrictAgent,
    listing_id: UUID,
    new_status: str,
    reject_reason: str | None = None,
) -> ListingReviewResponse:
    row = db.execute(
        select(Listing, User, Crop)
        .join(User, Listing.farmer_id == User.user_id)
        .join(Crop, Listing.crop_id == Crop.crop_id)
        .where(Listing.listing_id == listing_id)
    ).first()
    if not row:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Listing not found.",
        )

    listing, farmer, crop = row
    farmer_district = _get_user_district(db, farmer)
    if farmer_district.district_id != agent.district_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Listing is outside your assigned district.",
        )

    if new_status == "rejected":
        if not (reject_reason and reject_reason.strip()):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Rejection reason is required when rejecting a listing.",
            )
        listing.status = ListingStatus.REJECTED
        listing.reject_reason = reject_reason.strip()
    else:
        listing.status = ListingStatus.ACTIVE
        listing.reject_reason = None

    listing.reviewed_at = _utcnow()
    db.commit()
    db.refresh(listing)

    return ListingReviewResponse(
        listing_id=listing.listing_id,
        crop_name_en=crop.name_en,
        crop_name_bn=crop.name_bn,
        crop=_bilingual(crop.name_en, crop.name_bn),
        farmer_name=farmer.full_name,
        status=str(listing.status),
        reject_reason=listing.reject_reason,
        reviewed_at=listing.reviewed_at,
    )


def _build_message_response(
    msg: FarmerMessage,
    farmer: User,
    upazila: Upazila | None,
    district: District | None,
    agent: DistrictAgent | None,
) -> FarmerMessageResponse:
    return FarmerMessageResponse(
        message_id=msg.message_id,
        farmer_id=farmer.user_id,
        farmer_name=farmer.full_name,
        farmer_phone=farmer.phone,
        agent_name=agent.name if agent else None,
        district_name_en=district.name_en if district else None,
        district_name_bn=district.name_bn if district else None,
        district=_bilingual(
            district.name_en if district else None,
            district.name_bn if district else None,
        ),
        upazila_name_en=upazila.name_en if upazila else None,
        upazila_name_bn=upazila.name_bn if upazila else None,
        upazila=_bilingual(
            upazila.name_en if upazila else None,
            upazila.name_bn if upazila else None,
        ),
        subject=msg.subject,
        message_text=msg.message_text,
        status=msg.status,
        reply=msg.reply,
        replied_at=msg.replied_at,
        created_at=msg.created_at,
    )


def create_farmer_message(
    db: Session,
    farmer: User,
    payload: FarmerMessageCreate,
) -> FarmerMessageResponse:
    district = _get_user_district(db, farmer)
    upazila = db.get(Upazila, farmer.upazila_id)

    assigned_agent = db.execute(
        select(DistrictAgent).where(
            DistrictAgent.district_id == district.district_id,
            DistrictAgent.is_active.is_(True),
        )
    ).scalar_one_or_none()

    msg = FarmerMessage(
        farmer_id=farmer.user_id,
        sender_user_id=farmer.user_id,
        district_id=district.district_id,
        agent_id=assigned_agent.agent_id if assigned_agent else None,
        subject=payload.subject.strip() if payload.subject else None,
        message_text=payload.message_text.strip(),
        status="open",
    )
    db.add(msg)
    db.commit()
    db.refresh(msg)
    return _build_message_response(msg, farmer, upazila, district, assigned_agent)


def list_my_farmer_messages(
    db: Session,
    farmer: User,
) -> list[FarmerMessageResponse]:
    district = _get_user_district(db, farmer)
    upazila = db.get(Upazila, farmer.upazila_id)

    rows = db.execute(
        select(FarmerMessage, DistrictAgent)
        .outerjoin(DistrictAgent, FarmerMessage.agent_id == DistrictAgent.agent_id)
        .where(FarmerMessage.farmer_id == farmer.user_id)
        .order_by(FarmerMessage.created_at.desc())
    ).all()

    return [
        _build_message_response(msg, farmer, upazila, district, agent)
        for msg, agent in rows
    ]


def list_agent_messages(
    db: Session,
    agent: DistrictAgent,
    status_filter: MessageStatus | None = None,
) -> list[FarmerMessageResponse]:
    district = db.get(District, agent.district_id)

    stmt = (
        select(FarmerMessage, User, Upazila)
        .join(User, FarmerMessage.farmer_id == User.user_id)
        .outerjoin(Upazila, User.upazila_id == Upazila.upazila_id)
        .where(FarmerMessage.district_id == agent.district_id)
    )
    if status_filter is not None:
        stmt = stmt.where(FarmerMessage.status == status_filter)
    stmt = stmt.order_by(FarmerMessage.created_at.desc())

    rows = db.execute(stmt).all()
    return [
        _build_message_response(msg, farmer, upazila, district, agent)
        for msg, farmer, upazila in rows
    ]


def reply_to_farmer_message(
    db: Session,
    agent: DistrictAgent,
    message_id: UUID,
    payload: FarmerMessageReply,
) -> FarmerMessageResponse:
    msg = db.get(FarmerMessage, message_id)
    if not msg:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Message not found.",
        )
    if msg.district_id != agent.district_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Message belongs to another district.",
        )

    farmer = db.get(User, msg.farmer_id)
    if not farmer:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Farmer not found.",
        )

    upazila = db.get(Upazila, farmer.upazila_id)
    district = db.get(District, agent.district_id)

    msg.agent_id = agent.agent_id
    msg.reply = payload.reply.strip()
    msg.replied_at = _utcnow()
    msg.status = payload.status

    db.commit()
    db.refresh(msg)
    return _build_message_response(msg, farmer, upazila, district, agent)