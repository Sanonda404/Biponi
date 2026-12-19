from datetime import datetime, timezone
from decimal import Decimal
from uuid import UUID

from fastapi import HTTPException, status
from sqlalchemy import case, func, select
from sqlalchemy.orm import Session

from src.models.models import BuyerProfile, Crop, District, Listing, Union, Upazila, User
from src.core.verification import VERIFICATION_REF
from src.schemas.enums import NotificationType
from src.services.notification_services import notify
from src.schemas.enums import UserRole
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
    ListingReviewResponse,
    AgentActivityItem,
    AgentOverview,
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
    # Only the names: loading the District row would also fetch its boundary polygon on every
    # agent sign-in (this runs for /api/auth/session).
    names = db.execute(
        select(District.name_en, District.name_bn).where(District.district_id == agent.district_id)
    ).one_or_none()
    dist_en = names.name_en if names else ""
    dist_bn = names.name_bn if names else ""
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
        awaiting_sign_in=agent.firebase_uid is None,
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
        created_at=getattr(user, "created_at", None),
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
    activity = _farmer_activity(db, [user.user_id for user, *_ in rows])
    farmers = []
    for user, upazila, district, union in rows:
        summary = _build_farmer_summary(user, upazila, district, union)
        farmers.append(summary.model_copy(update=activity.get(user.user_id, {})))
    return farmers


def _farmer_activity(db: Session, farmer_ids: list[UUID]) -> dict[UUID, dict]:
    """Per farmer: their posts by state, their newest post and their unresolved help requests
    (two grouped queries for the whole list)."""
    if not farmer_ids:
        return {}
    status = Listing.status
    posts = db.execute(
        select(
            Listing.farmer_id,
            func.count().label("total"),
            func.count().filter(status == ListingStatus.ACTIVE).label("live"),
            func.count().filter(status == ListingStatus.PENDING_REVIEW).label("pending"),
            func.count().filter(status == ListingStatus.REJECTED).label("rejected"),
            func.max(Listing.created_at).label("last"),
        )
        .where(Listing.farmer_id.in_(farmer_ids))
        .group_by(Listing.farmer_id)
    ).all()
    help_rows = db.execute(
        select(FarmerMessage.farmer_id, func.count())
        .where(FarmerMessage.farmer_id.in_(farmer_ids), FarmerMessage.status != "resolved")
        .group_by(FarmerMessage.farmer_id)
    ).all()
    out: dict[UUID, dict] = {}
    for row in posts:
        out[row.farmer_id] = {"listings_total": row.total, "listings_live": row.live,
                              "listings_pending": row.pending, "listings_rejected": row.rejected,
                              "last_listing_at": row.last}
    for farmer_id, count in help_rows:
        out.setdefault(farmer_id, {})["help_open"] = count
    return out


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
        .where(User.user_id == farmer_id, User.role == UserRole.FARMER)  # buyers and drivers are not farmers to verify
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
    notify(db, [farmer.user_id], type=NotificationType.SYSTEM, title="Your account has been verified.",
           body="Your district agent verified your account. You can now use Biponi.",
           ref_type=VERIFICATION_REF, ref_id=None)
    db.commit()
    db.refresh(farmer)
    return _build_farmer_summary(farmer, upazila, district, union)


# --- Buyers: Premium Verification (users.is_verified on a buyer account) ------------------------
def _buyer_summary(user: User, profile: BuyerProfile | None, upazila, district, union) -> FarmerSummaryResponse:
    return _build_farmer_summary(user, upazila, district, union).model_copy(update={
        "role": "buyer",
        "business_name": profile.business_name if profile else None,
        "buyer_type": getattr(profile.buyer_type, "value", profile.buyer_type) if profile else None,
        "trade_license_no": profile.trade_license_no if profile else None,
        "delivery_address": profile.delivery_address if profile else None,
    })


def _district_buyers_stmt(district_id: int):
    return (
        select(User, BuyerProfile, Upazila, District, Union)
        .join(Upazila, User.upazila_id == Upazila.upazila_id)
        .join(District, Upazila.district_id == District.district_id)
        .outerjoin(Union, User.union_id == Union.union_id)
        .outerjoin(BuyerProfile, BuyerProfile.user_id == User.user_id)
        .where(District.district_id == district_id, User.role == UserRole.BUYER)
    )


def list_district_buyers(db: Session, agent, verified_only: bool | None = None) -> list[FarmerSummaryResponse]:
    """Buyers whose upazila is in the agent's district (the same matching as farmers)."""
    stmt = _district_buyers_stmt(agent.district_id).order_by(User.created_at.desc())
    if verified_only is not None:
        stmt = stmt.where(User.is_verified.is_(verified_only))
    return [_buyer_summary(u, p, up, d, un) for u, p, up, d, un in db.execute(stmt).all()]


def verify_buyer(db: Session, agent: DistrictAgent, buyer_id: UUID) -> FarmerSummaryResponse:
    """Premium Verification: lets the buyer publish buy requests. Own district only."""
    row = db.execute(_district_buyers_stmt(agent.district_id).where(User.user_id == buyer_id)).first()
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Buyer not found in your district.")
    user, profile, upazila, district, union = row
    user.is_verified = True
    notify(db, [user.user_id], type=NotificationType.SYSTEM, title="Your business is now Premium Verified.",
           body="You can now publish purchase posts and wholesale buying requirements.",
           ref_type=VERIFICATION_REF, ref_id=None)
    db.commit()
    db.refresh(user)
    return _buyer_summary(user, profile, upazila, district, union)


def reject_verification(db: Session, agent: DistrictAgent, user_id: UUID, reason: str) -> dict:
    """Not approved this time: the account stays unverified (never suspended) and its holder is
    told why, so they can correct their details; it stays in the agent's pending list."""
    row = db.execute(
        select(User, District)
        .join(Upazila, User.upazila_id == Upazila.upazila_id)
        .join(District, Upazila.district_id == District.district_id)
        .where(User.user_id == user_id, User.role.in_([UserRole.FARMER, UserRole.BUYER]))
    ).first()
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Account not found.")
    user, district = row
    if district.district_id != agent.district_id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="This account belongs to a different district.")
    if user.is_verified:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="This account is already verified.")
    notify(db, [user.user_id], type=NotificationType.SYSTEM, title="Verification not approved yet",
           body=reason.strip(), ref_type=VERIFICATION_REF, ref_id=None)
    db.commit()
    return {"user_id": str(user.user_id), "is_verified": False, "reason": reason.strip()}


def _status_text(value) -> str:
    return value.value if hasattr(value, "value") else str(value)


def _pending_listings(db: Session, district_id: int | None) -> list[PendingListingResponse]:
    """Listings waiting for review, newest first: one district's (an agent) or all (an admin)."""
    return _review_listings(db, district_id)


def _review_listings(
    db: Session,
    district_id: int | None,
    *,
    listing_id: UUID | None = None,
    limit: int | None = None,
) -> list[PendingListingResponse]:
    """Posts as a reviewer sees them, newest first: those waiting for review, or one post (any
    state) by id. district_id limits them to the farmers of one district (an agent); None is every
    district (an admin). Each comes with its photos, exactly as buyers would see them.

    Places are read by name only (not the PostGIS rows, which carry their boundary polygons), and
    a farmer without a home location still appears in the admin's queue (outer joins).
    """
    covered = (
        select(DistrictAgent.agent_id)
        .where(DistrictAgent.district_id == District.district_id, DistrictAgent.is_active.is_(True))
        .exists()
    )
    stmt = (
        select(
            Listing, User, Crop,
            Upazila.name_en.label("upazila_en"), Upazila.name_bn.label("upazila_bn"),
            District.district_id.label("district_id"),
            District.name_en.label("district_en"), District.name_bn.label("district_bn"),
            Union.name_en.label("union_en"), Union.name_bn.label("union_bn"),
            covered.label("covered"),
        )
        .join(User, Listing.farmer_id == User.user_id)
        .join(Crop, Listing.crop_id == Crop.crop_id)
        .outerjoin(Upazila, User.upazila_id == Upazila.upazila_id)
        .outerjoin(District, Upazila.district_id == District.district_id)
        .outerjoin(Union, Listing.union_id == Union.union_id)
        .order_by(Listing.created_at.desc())
    )
    if listing_id is not None:
        stmt = stmt.where(Listing.listing_id == listing_id)
    else:
        stmt = stmt.where(Listing.status == ListingStatus.PENDING_REVIEW)
    if district_id is not None:
        stmt = stmt.where(District.district_id == district_id)
    if limit is not None:
        stmt = stmt.limit(limit)

    rows = db.execute(stmt).all()
    from src.services.listing_services import _cover_photo, _media_for  # shared with buyers
    media = _media_for(db, [row.Listing.listing_id for row in rows])
    return [
        PendingListingResponse(
            listing_id=row.Listing.listing_id,
            farmer_id=row.User.user_id,
            farmer_name=row.User.full_name,
            farmer_phone=row.User.phone,
            farmer_is_verified=bool(row.User.is_verified),
            farmer_avg_rating=float(row.User.avg_rating) if row.User.avg_rating is not None else None,
            crop_name_en=row.Crop.name_en,
            crop_name_bn=row.Crop.name_bn,
            crop=_bilingual(row.Crop.name_en, row.Crop.name_bn),
            union_name_en=row.union_en,
            union_name_bn=row.union_bn,
            union=_bilingual(row.union_en, row.union_bn),
            upazila_name_en=row.upazila_en,
            upazila_name_bn=row.upazila_bn,
            upazila=_bilingual(row.upazila_en, row.upazila_bn),
            district_name_en=row.district_en,
            district_name_bn=row.district_bn,
            district=_bilingual(row.district_en, row.district_bn),
            quantity_kg=row.Listing.quantity_kg,
            available_qty_kg=row.Listing.available_qty_kg,
            asking_price_per_kg=row.Listing.asking_price_per_kg,
            selling_unit=_status_text(row.Listing.selling_unit),
            description=row.Listing.description,
            status=_status_text(row.Listing.status),
            created_at=row.Listing.created_at,
            district_id=row.district_id,
            district_has_active_agent=bool(row.covered) if row.district_id is not None else False,
            crop_category=_status_text(row.Crop.category) if row.Crop.category is not None else None,
            harvest_date=row.Listing.harvest_date,
            available_from=row.Listing.available_from,
            expires_at=row.Listing.expires_at,
            reject_reason=row.Listing.reject_reason,
            reviewed_at=row.Listing.reviewed_at,
            photo_url=_cover_photo(media.get(row.Listing.listing_id, [])),
            photos=media.get(row.Listing.listing_id, []),
        )
        for row in rows
    ]


def list_pending_listings_for_agent(
    db: Session,
    agent: DistrictAgent,
) -> list[PendingListingResponse]:
    return _pending_listings(db, agent.district_id)


def list_pending_listings_for_admin(
    db: Session,
    district_id: int | None = None,
) -> list[PendingListingResponse]:
    """Every district's queue, for districts without an agent (or while one is away)."""
    return _pending_listings(db, district_id)


def _decide_listing(
    db: Session,
    listing_id: UUID,
    new_status: str,
    reject_reason: str | None,
    *,
    district_id: int | None,
    admin: User | None = None,
    agent_id: UUID | None = None,
) -> ListingReviewResponse:
    """Approve (active) or reject one listing that is waiting for review.

    district_id limits an agent to their own district; None is an admin (any district). The
    listing row is locked, so two reviewers cannot both decide it, and only a listing that is
    still pending_review can be decided: approving must never bring back a sold, cancelled or
    already rejected listing, and rejecting must never pull a live listing with orders.
    """
    row = db.execute(
        select(Listing, User, Crop)
        .join(User, Listing.farmer_id == User.user_id)
        .join(Crop, Listing.crop_id == Crop.crop_id)
        .where(Listing.listing_id == listing_id)
        .with_for_update(of=Listing)
    ).first()
    if not row:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Listing not found.",
        )

    listing, farmer, crop = row
    if district_id is not None:
        farmer_district = _get_user_district(db, farmer)
        if farmer_district.district_id != district_id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Listing is outside your assigned district.",
            )

    if _status_text(listing.status) != ListingStatus.PENDING_REVIEW.value:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This listing is not waiting for review.",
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
    # Integration (admin workspace, migration 012): remember who decided, and audit an admin's
    # decision. Lazy import: admin_services imports this module's neighbours.
    from src.services.admin_services import record_listing_review

    db.flush()
    record_listing_review(db, listing.listing_id, admin=admin, agent_id=agent_id,
                          decision=_status_text(listing.status), reason=listing.reject_reason)
    db.commit()
    db.refresh(listing)

    return ListingReviewResponse(
        listing_id=listing.listing_id,
        crop_name_en=crop.name_en,
        crop_name_bn=crop.name_bn,
        crop=_bilingual(crop.name_en, crop.name_bn),
        farmer_name=farmer.full_name,
        status=_status_text(listing.status),
        reject_reason=listing.reject_reason,
        reviewed_at=listing.reviewed_at,
    )


def review_listing(
    db: Session,
    agent: DistrictAgent,
    listing_id: UUID,
    new_status: str,
    reject_reason: str | None = None,
) -> ListingReviewResponse:
    return _decide_listing(db, listing_id, new_status, reject_reason, district_id=agent.district_id,
                           agent_id=agent.agent_id)


def admin_review_listing(
    db: Session,
    listing_id: UUID,
    new_status: str,
    reject_reason: str | None = None,
    admin: User | None = None,
) -> ListingReviewResponse:
    return _decide_listing(db, listing_id, new_status, reject_reason, district_id=None, admin=admin)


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
    text_value = payload.message_text.strip()
    if not text_value:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Write a message.",
        )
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
        message_text=text_value,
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
    reply_text = payload.reply.strip()
    if not reply_text:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Write a reply.",
        )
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
    msg.reply = reply_text
    msg.replied_at = _utcnow()
    msg.status = payload.status
    # The farmer is told in the app (their bell links to the help page), in the same transaction.
    from src.services.notification_services import notify
    from src.schemas.enums import NotificationType
    notify(db, [msg.farmer_id], type=NotificationType.SYSTEM, title="Your district agent replied",
           body=(msg.subject or reply_text)[:200], ref_type="farmer_message", ref_id=msg.message_id)

    db.commit()
    db.refresh(msg)
    return _build_message_response(msg, farmer, upazila, district, agent)


def get_farmer_district_agent(
    db: Session,
    farmer: User,
) -> DistrictAgentResponse | None:
    district = _get_user_district(db, farmer)
    agent = db.execute(
        select(DistrictAgent).where(
            DistrictAgent.district_id == district.district_id,
            DistrictAgent.is_active.is_(True),
        )
    ).scalar_one_or_none()
    if agent is None:
        return None
    return _build_agent_response(db, agent)

def agent_listing(db: Session, agent: DistrictAgent, listing_id: UUID) -> PendingListingResponse:
    """One post of a farmer in the agent's district, in any state (to inspect it before or after
    deciding). Another district's post answers not found, like a missing one."""
    rows = _review_listings(db, agent.district_id, listing_id=listing_id)
    if not rows:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Listing not found.")
    return rows[0]


def _district_farmers(district_id: int):
    """The farmers whose home is in this district (the same rule as the farmer list)."""
    return (
        select(User.user_id)
        .join(Upazila, User.upazila_id == Upazila.upazila_id)
        .where(Upazila.district_id == district_id, User.role == UserRole.FARMER)
    )


def agent_activity(db: Session, agent: DistrictAgent, limit: int = 50) -> list[AgentActivityItem]:
    """What this agent did, newest first: their listing decisions and their answers to farmers.
    Read from the records themselves (listings.reviewed_by_agent, farmer_messages.agent_id)."""
    decisions = db.execute(
        select(Listing.listing_id, Listing.status, Listing.reviewed_at, Listing.reject_reason,
               User.user_id, User.full_name, Crop.name_en, Crop.name_bn)
        .join(User, Listing.farmer_id == User.user_id)
        .join(Crop, Listing.crop_id == Crop.crop_id)
        .where(Listing.reviewed_by_agent == agent.agent_id, Listing.reviewed_at.is_not(None))
        .order_by(Listing.reviewed_at.desc())
        .limit(limit)
    ).all()
    replies = db.execute(
        select(FarmerMessage.message_id, FarmerMessage.subject, FarmerMessage.replied_at,
               User.user_id, User.full_name)
        .join(User, FarmerMessage.farmer_id == User.user_id)
        .where(FarmerMessage.agent_id == agent.agent_id, FarmerMessage.replied_at.is_not(None))
        .order_by(FarmerMessage.replied_at.desc())
        .limit(limit)
    ).all()
    items = [
        AgentActivityItem(
            kind="listing_rejected" if _status_text(row.status) == ListingStatus.REJECTED.value else "listing_approved",
            at=row.reviewed_at, farmer_id=row.user_id, farmer_name=row.full_name, listing_id=row.listing_id,
            crop=_bilingual(row.name_en, row.name_bn),
            detail=row.reject_reason if _status_text(row.status) == ListingStatus.REJECTED.value else None,
        )
        for row in decisions
    ] + [
        AgentActivityItem(kind="help_replied", at=row.replied_at, farmer_id=row.user_id,
                          farmer_name=row.full_name, message_id=row.message_id, detail=row.subject)
        for row in replies
    ]
    items.sort(key=lambda item: item.at, reverse=True)
    return items[:limit]


def agent_overview(db: Session, agent: DistrictAgent) -> AgentOverview:
    """The agent's dashboard: their district's farmers, posts and help requests, counted from the
    records (nothing estimated), with the newest posts waiting and the agent's latest actions."""
    farmers = _district_farmers(agent.district_id).subquery()
    farmer_counts = db.execute(
        select(func.count(), func.count().filter(User.is_verified.is_(True)))
        .where(User.user_id.in_(select(farmers.c.user_id)))
    ).one()
    status = Listing.status
    in_district = Listing.farmer_id.in_(select(farmers.c.user_id))
    listing_counts = db.execute(
        select(
            func.count().filter(status == ListingStatus.PENDING_REVIEW),
            func.count().filter(status == ListingStatus.ACTIVE),
            func.count(func.distinct(case((status == ListingStatus.ACTIVE, Listing.farmer_id)))),
        ).where(in_district)
    ).one()
    mine = db.execute(
        select(
            func.count().filter(status != ListingStatus.REJECTED),
            func.count().filter(status == ListingStatus.REJECTED),
        ).where(Listing.reviewed_by_agent == agent.agent_id)
    ).one()
    help_counts = db.execute(
        select(func.count(), func.count(func.distinct(FarmerMessage.farmer_id)))
        .where(FarmerMessage.district_id == agent.district_id, FarmerMessage.status != "resolved")
    ).one()
    return AgentOverview(
        agent=_build_agent_response(db, agent),
        farmers_total=farmer_counts[0],
        farmers_verified=farmer_counts[1],
        farmers_active=listing_counts[2],
        listings_pending=listing_counts[0],
        listings_live=listing_counts[1],
        approved_by_me=mine[0],
        rejected_by_me=mine[1],
        help_open=help_counts[0],
        farmers_needing_help=help_counts[1],
        recent_pending=_review_listings(db, agent.district_id, limit=5),
        recent_activity=agent_activity(db, agent, limit=5),
    )
