from decimal import Decimal
import re
from typing import Any, Literal, Optional
from uuid import UUID

from fastapi import HTTPException, status
from sqlalchemy import and_, exists, not_, select, text
from sqlalchemy.exc import DBAPIError
from sqlalchemy.orm import Session
from collections.abc import Sequence

from src.models.models import (
    GroupBuy,
    GroupBuyMember,
    GroupSell,
    GroupSellMember,
    ListingPriceLimit,
    Upazila,
    User,
)
from src.schemas.group_buy_sell import (
    GroupBuyCreate,
    GroupBuyDetailOut,
    GroupBuyMemberInvite,
    GroupBuyMemberOut,
    GroupBuyMemberRequest,
    GroupBuyMemberStatusUpdate,
    GroupBuyOut,
    GroupBuyPreviewOut,
    GroupBuyUpdate,
    GroupDealSummaryOut,
    GroupRelationship,
    GroupSellCreate,
    GroupSellDetailOut,
    GroupSellMemberInvite,
    GroupSellMemberOut,
    GroupSellMemberRequest,
    GroupSellMemberStatusUpdate,
    GroupSellOut,
    GroupSellPreviewOut,
    GroupSellUpdate,
    ListingPriceLimitOut,
    ListingPriceLimitUpsert,
    NearMemberOut,
)


def _raise_db_error(err: DBAPIError) -> None:
    msg = str(getattr(err, "orig", err))
    lower = msg.lower()
    if "not found" in lower:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=msg)
    if (
        "only the listing owner" in lower
        or "cannot form a buying group on your own" in lower
        or "not allowed" in lower
    ):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=msg)
    raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=msg)


def _get_attr(obj: Any, *names: str) -> Any:
    for name in names:
        val = getattr(obj, name, None)
        if val is not None:
            return val
    return None


def _get_col(model: Any, *names: str) -> Any:
    for name in names:
        col = getattr(model, name, None)
        if col is not None:
            return col
    return None


def _normalize_phone_candidates(raw_phone: str) -> list[str]:
    cleaned = re.sub(r"[\s\-()]+", "", raw_phone.strip())
    candidates = {cleaned}
    if cleaned.startswith("+880") and len(cleaned) > 4:
        candidates.add("0" + cleaned[4:])
    elif cleaned.startswith("880") and len(cleaned) > 3:
        candidates.add("0" + cleaned[3:])
    elif cleaned.startswith("01") and len(cleaned) == 11:
        candidates.add("+88" + cleaned)
        candidates.add("88" + cleaned)
    return [c for c in candidates if c]


def _find_user_by_phone(db: Session, raw_phone: str) -> Optional[User]:
    phone_col = _get_col(User, "phone_number", "phone")
    if phone_col is None:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="User model does not have a phone column.",
        )
    candidates = _normalize_phone_candidates(raw_phone)
    return db.scalar(select(User).where(phone_col.in_(candidates)))


def _resolve_invited_user_id(
    db: Session, *, phone_number: Optional[str], fallback_user_id: Optional[UUID]
) -> UUID:
    if phone_number:
        user = _find_user_by_phone(db, phone_number)
        if user is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="No user found with that phone number.",
            )
        return user.user_id
    if fallback_user_id is not None:
        return fallback_user_id
    raise HTTPException(
        status_code=status.HTTP_400_BAD_REQUEST,
        detail="Phone number is required to invite a member.",
    )


def _serialize_gs_member(db: Session, member: GroupSellMember) -> GroupSellMemberOut:
    user = db.scalar(select(User).where(User.user_id == member.farmer_id))
    return GroupSellMemberOut(
        group_id=member.group_id,
        farmer_id=member.farmer_id,
        phone_number=_get_attr(user, "phone_number", "phone") if user else None,
        full_name=_get_attr(user, "full_name", "name") if user else None,
        committed_qty_kg=member.committed_qty_kg,
        offered_min_price=member.offered_min_price,
        pickup_note=member.pickup_note,
        status=member.status,
        joined_at=member.joined_at,
    )


def _serialize_gb_member(db: Session, member: GroupBuyMember) -> GroupBuyMemberOut:
    user = db.scalar(select(User).where(User.user_id == member.buyer_id))
    return GroupBuyMemberOut(
        group_id=member.group_id,
        buyer_id=member.buyer_id,
        phone_number=_get_attr(user, "phone_number", "phone") if user else None,
        full_name=_get_attr(user, "full_name", "name") if user else None,
        qty_kg=member.qty_kg,
        offered_max_price=member.offered_max_price,
        pickup_note=member.pickup_note,
        status=member.status,
        joined_at=member.joined_at,
    )


def _resolve_user_deal_type(current_user: User) -> Literal["sell", "buy"]:
    raw_role = getattr(current_user.role, "value", current_user.role)
    role_str = str(raw_role or "").strip().lower()
    if role_str in ("buyer",):
        return "buy"
    if role_str in ("seller", "farmer"):
        return "sell"
    raise HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail="Only buyers or sellers can access group deals.",
    )


def _get_current_user_district_id(db: Session, current_user: User) -> Any:
    upazila_val = current_user.upazila_id
    if upazila_val is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Current user does not have an upazila set.",
        )
    district_id = db.scalar(
        select(Upazila.district_id).where(Upazila.upazila_id == upazila_val)
    )
    if district_id is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Current user's upazila does not have a district linked.",
        )
    return district_id


def _sell_to_summary(
    row: GroupSell, relationship: GroupRelationship
) -> GroupDealSummaryOut:
    return GroupDealSummaryOut(
        deal_type="sell",
        group_id=row.group_id,
        listing_id=row.listing_id,
        creator_id=row.creator_id,
        order_id=None,
        max_qty=row.max_qty,
        cur_qty=row.cur_qty,
        price_limit=row.min_price,
        pickup_mode=row.pickup_mode,
        pickup_location=row.pickup_location,
        status=row.status,
        my_relationship=relationship,
        created_at=row.created_at,
    )


def _buy_to_summary(
    row: GroupBuy, relationship: GroupRelationship
) -> GroupDealSummaryOut:
    return GroupDealSummaryOut(
        deal_type="buy",
        group_id=row.group_id,
        listing_id=row.listing_id,
        creator_id=row.creator_id,
        order_id=row.order_id,
        max_qty=row.max_qty,
        cur_qty=row.cur_qty,
        price_limit=row.max_price,
        pickup_mode=row.pickup_mode,
        pickup_location=row.pickup_location,
        status=row.status,
        my_relationship=relationship,
        created_at=row.created_at,
    )


def _near_sell_stmt(
    db: Session,
    current_user: User,
    *,
    scope: Literal["upazila", "district"],
    only_open: bool = True,
):
    user_id = current_user.user_id
    upazila_val = current_user.upazila_id
    if upazila_val is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Current user does not have an upazila set.",
        )

    excluded_member_subq = select(GroupSellMember.group_id).where(
        and_(
            GroupSellMember.group_id == GroupSell.group_id,
            GroupSellMember.farmer_id == user_id,
            GroupSellMember.status.in_(("joined", "invited", "requested")),
        )
    )

    stmt = (
        select(GroupSell)
        .join(User, User.user_id == GroupSell.creator_id)
        .join(Upazila, Upazila.upazila_id == User.upazila_id)
        .where(
            and_(
                GroupSell.creator_id != user_id,
                not_(exists(excluded_member_subq)),
            )
        )
    )

    if only_open:
        stmt = stmt.where(GroupSell.status == "open")

    if scope == "upazila":
        stmt = stmt.where(User.upazila_id == upazila_val)
    else:
        district_val = _get_current_user_district_id(db, current_user)
        stmt = stmt.where(Upazila.district_id == district_val)

    return stmt.order_by(GroupSell.created_at.desc())


def _near_buy_stmt(
    db: Session,
    current_user: User,
    *,
    scope: Literal["upazila", "district"],
    only_open: bool = True,
):
    user_id = current_user.user_id
    upazila_val = current_user.upazila_id
    if upazila_val is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Current user does not have an upazila set.",
        )

    excluded_member_subq = select(GroupBuyMember.group_id).where(
        and_(
            GroupBuyMember.group_id == GroupBuy.group_id,
            GroupBuyMember.buyer_id == user_id,
            GroupBuyMember.status.in_(("joined", "invited", "requested")),
        )
    )

    stmt = (
        select(GroupBuy)
        .join(User, User.user_id == GroupBuy.creator_id)
        .join(Upazila, Upazila.upazila_id == User.upazila_id)
        .where(
            and_(
                GroupBuy.creator_id != user_id,
                not_(exists(excluded_member_subq)),
            )
        )
    )

    if only_open:
        stmt = stmt.where(GroupBuy.status == "open")

    if scope == "upazila":
        stmt = stmt.where(User.upazila_id == upazila_val)
    else:
        district_val = _get_current_user_district_id(db, current_user)
        stmt = stmt.where(Upazila.district_id == district_val)

    return stmt.order_by(GroupBuy.created_at.desc())


# --- Group Sell ---

def create_group_sell(payload: GroupSellCreate, actor_id: UUID, db: Session) -> GroupSellOut:
    try:
        row = GroupSell(
            listing_id=payload.listing_id,
            creator_id=actor_id,
            max_qty=payload.max_qty,
            cur_qty=Decimal("0"),
            min_price=payload.min_price,
            pickup_mode=payload.pickup_mode.value,
            pickup_location=payload.pickup_location,
            status="open",
        )
        db.add(row)
        db.commit()
        db.refresh(row)
        return GroupSellOut.model_validate(row)
    except DBAPIError as err:
        db.rollback()
        _raise_db_error(err)
        raise


def list_group_sells(
    db: Session,
    *,
    group_status: Optional[str] = None,
    listing_id: Optional[UUID] = None,
) -> list[GroupSellOut]:
    stmt = select(GroupSell)
    if group_status:
        stmt = stmt.where(GroupSell.status == group_status)
    if listing_id:
        stmt = stmt.where(GroupSell.listing_id == listing_id)
    stmt = stmt.order_by(GroupSell.created_at.desc())
    rows = db.scalars(stmt).all()
    return [GroupSellOut.model_validate(r) for r in rows]


def get_group_sell_detail(group_id: UUID, actor_id: UUID, db: Session) -> GroupSellDetailOut:
    group = db.scalar(select(GroupSell).where(GroupSell.group_id == group_id))
    if group is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Group sell not found.")

    members = db.scalars(
        select(GroupSellMember).where(GroupSellMember.group_id == group_id)
    ).all()

    is_creator = group.creator_id == actor_id
    visible_members = (
        members if is_creator else [m for m in members if m.farmer_id == actor_id]
    )
    return GroupSellDetailOut(
        **GroupSellOut.model_validate(group).model_dump(),
        members=[_serialize_gs_member(db, m) for m in visible_members],
    )


def update_group_sell(
    group_id: UUID, payload: GroupSellUpdate, actor_id: UUID, db: Session
) -> GroupSellOut:
    group = db.scalar(
        select(GroupSell).where(GroupSell.group_id == group_id).with_for_update()
    )
    if group is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Group sell not found.")
    if group.creator_id != actor_id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only the creator can update.")

    try:
        if payload.status is not None:
            group.status = payload.status.value
        if payload.max_qty is not None:
            group.max_qty = payload.max_qty
        if payload.pickup_mode is not None:
            group.pickup_mode = payload.pickup_mode.value
        if payload.pickup_location is not None:
            group.pickup_location = payload.pickup_location
        db.commit()
        db.refresh(group)
        return GroupSellOut.model_validate(group)
    except DBAPIError as err:
        db.rollback()
        _raise_db_error(err)
        raise


def preview_group_sell_join(
    group_id: UUID, member_min: Decimal, actor_id: UUID, db: Session
) -> GroupSellPreviewOut:
    group = db.scalar(select(GroupSell).where(GroupSell.group_id == group_id))
    if group is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Group sell not found.")
    if group.creator_id != actor_id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Creator only.")

    row = (
        db.execute(
            text("SELECT * FROM group_sell_join_preview(:gid, :mmin)"),
            {"gid": str(group_id), "mmin": member_min},
        )
        .mappings()
        .first()
    )
    if row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Preview unavailable.")
    return GroupSellPreviewOut(**row)


def request_join_group_sell(
    group_id: UUID, payload: GroupSellMemberRequest, actor_id: UUID, db: Session
) -> GroupSellMemberOut:
    try:
        existing = db.scalar(
            select(GroupSellMember).where(
                GroupSellMember.group_id == group_id,
                GroupSellMember.farmer_id == actor_id,
            )
        )
        if existing is None:
            member = GroupSellMember(
                group_id=group_id,
                farmer_id=actor_id,
                committed_qty_kg=payload.committed_qty_kg,
                offered_min_price=payload.offered_min_price,
                pickup_note=payload.pickup_note,
                status="requested",
            )
            db.add(member)
        else:
            existing.committed_qty_kg = payload.committed_qty_kg
            existing.offered_min_price = payload.offered_min_price
            if payload.pickup_note is not None:
                existing.pickup_note = payload.pickup_note
            existing.status = "requested"
            member = existing

        db.commit()
        db.refresh(member)
        return _serialize_gs_member(db, member)
    except DBAPIError as err:
        db.rollback()
        _raise_db_error(err)
        raise


def invite_to_group_sell(
    group_id: UUID, payload: GroupSellMemberInvite, actor_id: UUID, db: Session
) -> GroupSellMemberOut:
    group = db.scalar(select(GroupSell).where(GroupSell.group_id == group_id))
    if group is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Group sell not found.")
    if group.creator_id != actor_id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only creator can invite.")

    target_farmer_id = _resolve_invited_user_id(
        db, phone_number=payload.phone_number, fallback_user_id=payload.farmer_id
    )

    try:
        existing = db.scalar(
            select(GroupSellMember).where(
                GroupSellMember.group_id == group_id,
                GroupSellMember.farmer_id == target_farmer_id,
            )
        )
        if existing is None:
            member = GroupSellMember(
                group_id=group_id,
                farmer_id=target_farmer_id,
                committed_qty_kg=payload.committed_qty_kg,
                offered_min_price=payload.offered_min_price,
                pickup_note=payload.pickup_note,
                status="invited",
            )
            db.add(member)
        else:
            existing.committed_qty_kg = payload.committed_qty_kg
            existing.offered_min_price = payload.offered_min_price
            if payload.pickup_note is not None:
                existing.pickup_note = payload.pickup_note
            existing.status = "invited"
            member = existing

        db.commit()
        db.refresh(member)
        return _serialize_gs_member(db, member)
    except DBAPIError as err:
        db.rollback()
        _raise_db_error(err)
        raise


def update_group_sell_member_status(
    group_id: UUID,
    member_id: UUID,
    payload: GroupSellMemberStatusUpdate,
    actor_id: UUID,
    db: Session,
) -> GroupSellMemberOut:
    member = db.scalar(
        select(GroupSellMember).where(
            GroupSellMember.group_id == group_id,
            GroupSellMember.farmer_id == member_id,
        )
    )
    if member is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Member not found.")

    try:
        member.status = payload.status.value
        db.commit()
        db.refresh(member)
        return _serialize_gs_member(db, member)
    except DBAPIError as err:
        db.rollback()
        _raise_db_error(err)
        raise


# --- Group Buy ---

def create_group_buy(payload: GroupBuyCreate, actor_id: UUID, db: Session) -> GroupBuyOut:
    try:
        row = GroupBuy(
            listing_id=payload.listing_id,
            creator_id=actor_id,
            order_id=None,
            max_qty=payload.max_qty,
            cur_qty=payload.initial_qty_kg,
            max_price=payload.max_price,
            pickup_mode=payload.pickup_mode.value,
            pickup_location=payload.pickup_location,
            status="open",
        )
        db.add(row)
        db.commit()
        db.refresh(row)
        return GroupBuyOut.model_validate(row)
    except DBAPIError as err:
        db.rollback()
        _raise_db_error(err)
        raise


def list_group_buys(
    db: Session,
    *,
    group_status: Optional[str] = None,
    listing_id: Optional[UUID] = None,
) -> list[GroupBuyOut]:
    stmt = select(GroupBuy)
    if group_status:
        stmt = stmt.where(GroupBuy.status == group_status)
    if listing_id:
        stmt = stmt.where(GroupBuy.listing_id == listing_id)
    stmt = stmt.order_by(GroupBuy.created_at.desc())
    rows = db.scalars(stmt).all()
    return [GroupBuyOut.model_validate(r) for r in rows]


def get_group_buy_detail(group_id: UUID, actor_id: UUID, db: Session) -> GroupBuyDetailOut:
    group = db.scalar(select(GroupBuy).where(GroupBuy.group_id == group_id))
    if group is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Group buy not found.")

    members = db.scalars(
        select(GroupBuyMember).where(GroupBuyMember.group_id == group_id)
    ).all()

    is_creator = group.creator_id == actor_id
    visible_members = (
        members if is_creator else [m for m in members if m.buyer_id == actor_id]
    )
    return GroupBuyDetailOut(
        **GroupBuyOut.model_validate(group).model_dump(),
        members=[_serialize_gb_member(db, m) for m in visible_members],
    )


def update_group_buy(
    group_id: UUID, payload: GroupBuyUpdate, actor_id: UUID, db: Session
) -> GroupBuyOut:
    group = db.scalar(
        select(GroupBuy).where(GroupBuy.group_id == group_id).with_for_update()
    )
    if group is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Group buy not found.")
    if group.creator_id != actor_id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only creator can update.")

    try:
        if payload.status is not None:
            group.status = payload.status.value
        if payload.order_id is not None:
            group.order_id = payload.order_id
        if payload.max_qty is not None:
            group.max_qty = payload.max_qty
        if payload.pickup_mode is not None:
            group.pickup_mode = payload.pickup_mode.value
        if payload.pickup_location is not None:
            group.pickup_location = payload.pickup_location
        db.commit()
        db.refresh(group)
        return GroupBuyOut.model_validate(group)
    except DBAPIError as err:
        db.rollback()
        _raise_db_error(err)
        raise


def preview_group_buy_join(
    group_id: UUID, member_max: Decimal, actor_id: UUID, db: Session
) -> GroupBuyPreviewOut:
    group = db.scalar(select(GroupBuy).where(GroupBuy.group_id == group_id))
    if group is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Group buy not found.")
    if group.creator_id != actor_id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Creator only.")

    row = (
        db.execute(
            text("SELECT * FROM group_buy_join_preview(:gid, :mmax)"),
            {"gid": str(group_id), "mmax": member_max},
        )
        .mappings()
        .first()
    )
    if row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Preview unavailable.")
    return GroupBuyPreviewOut(**row)


def request_join_group_buy(
    group_id: UUID, payload: GroupBuyMemberRequest, actor_id: UUID, db: Session
) -> GroupBuyMemberOut:
    try:
        existing = db.scalar(
            select(GroupBuyMember).where(
                GroupBuyMember.group_id == group_id,
                GroupBuyMember.buyer_id == actor_id,
            )
        )
        if existing is None:
            member = GroupBuyMember(
                group_id=group_id,
                buyer_id=actor_id,
                qty_kg=payload.qty_kg,
                offered_max_price=payload.offered_max_price,
                pickup_note=payload.pickup_note,
                status="requested",
            )
            db.add(member)
        else:
            existing.qty_kg = payload.qty_kg
            existing.offered_max_price = payload.offered_max_price
            if payload.pickup_note is not None:
                existing.pickup_note = payload.pickup_note
            existing.status = "requested"
            member = existing

        db.commit()
        db.refresh(member)
        return _serialize_gb_member(db, member)
    except DBAPIError as err:
        db.rollback()
        _raise_db_error(err)
        raise


def invite_to_group_buy(
    group_id: UUID, payload: GroupBuyMemberInvite, actor_id: UUID, db: Session
) -> GroupBuyMemberOut:
    group = db.scalar(select(GroupBuy).where(GroupBuy.group_id == group_id))
    if group is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Group buy not found.")
    if group.creator_id != actor_id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only creator can invite.")

    target_buyer_id = _resolve_invited_user_id(
        db, phone_number=payload.phone_number, fallback_user_id=payload.buyer_id
    )

    try:
        existing = db.scalar(
            select(GroupBuyMember).where(
                GroupBuyMember.group_id == group_id,
                GroupBuyMember.buyer_id == target_buyer_id,
            )
        )
        if existing is None:
            member = GroupBuyMember(
                group_id=group_id,
                buyer_id=target_buyer_id,
                qty_kg=payload.qty_kg,
                offered_max_price=payload.offered_max_price,
                pickup_note=payload.pickup_note,
                status="invited",
            )
            db.add(member)
        else:
            existing.qty_kg = payload.qty_kg
            existing.offered_max_price = payload.offered_max_price
            if payload.pickup_note is not None:
                existing.pickup_note = payload.pickup_note
            existing.status = "invited"
            member = existing

        db.commit()
        db.refresh(member)
        return _serialize_gb_member(db, member)
    except DBAPIError as err:
        db.rollback()
        _raise_db_error(err)
        raise


def update_group_buy_member_status(
    group_id: UUID,
    member_id: UUID,
    payload: GroupBuyMemberStatusUpdate,
    actor_id: UUID,
    db: Session,
) -> GroupBuyMemberOut:
    member = db.scalar(
        select(GroupBuyMember).where(
            GroupBuyMember.group_id == group_id,
            GroupBuyMember.buyer_id == member_id,
        )
    )
    if member is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Member not found.")

    try:
        member.status = payload.status.value
        db.commit()
        db.refresh(member)
        return _serialize_gb_member(db, member)
    except DBAPIError as err:
        db.rollback()
        _raise_db_error(err)
        raise


# --- Listing Price Limit ---

def upsert_listing_price_limit(
    listing_id: UUID, payload: ListingPriceLimitUpsert, db: Session
) -> ListingPriceLimitOut:
    try:
        row = db.scalar(
            select(ListingPriceLimit).where(ListingPriceLimit.listing_id == listing_id)
        )
        if row is None:
            row = ListingPriceLimit(
                listing_id=listing_id,
                min_price_per_kg=payload.min_price_per_kg,
            )
            db.add(row)
        else:
            row.min_price_per_kg = payload.min_price_per_kg
        db.commit()
        db.refresh(row)
        return ListingPriceLimitOut.model_validate(row)
    except DBAPIError as err:
        db.rollback()
        _raise_db_error(err)
        raise


# --- Near Members ---

def get_near_members_by_upazila(db: Session, current_user: User) -> list[NearMemberOut]:
    user_id = current_user.user_id
    upazila_val = current_user.upazila_id
    role_val = current_user.role

    if upazila_val is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Current user does not have an upazila set.",
        )

    upazila_col = _get_col(User, "upazila_id", "upazila")
    if upazila_col is None:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="User model is missing an upazila column.",
        )

    stmt = select(User).where(upazila_col == upazila_val)

    if user_id is not None:
        stmt = stmt.where(User.user_id != user_id)

    role_col = _get_col(User, "role")
    if role_val is not None and role_col is not None:
        stmt = stmt.where(role_col == role_val)

    users = db.scalars(stmt).all()
    return [
        NearMemberOut(
            user_id=u.user_id,
            full_name=_get_attr(u, "full_name", "name"),
            phone_number=_get_attr(u, "phone_number", "phone"),
            role=str(_get_attr(u, "role")) if _get_attr(u, "role") is not None else None,
            district_id=_get_attr(u, "district_id", "district"),
            upazila_id=_get_attr(u, "upazila_id", "upazila"),
        )
        for u in users
    ]


def get_near_members_by_district(db: Session, current_user: User) -> list[NearMemberOut]:
    user_id = current_user.user_id
    district_val = _get_current_user_district_id(db, current_user)
    role_val = current_user.role

    stmt = (
        select(User)
        .join(Upazila, Upazila.upazila_id == User.upazila_id)
        .where(Upazila.district_id == district_val)
    )

    if user_id is not None:
        stmt = stmt.where(User.user_id != user_id)

    role_col = _get_col(User, "role")
    if role_val is not None and role_col is not None:
        stmt = stmt.where(role_col == role_val)

    users = db.scalars(stmt).all()
    return [
        NearMemberOut(
            user_id=u.user_id,
            full_name=_get_attr(u, "full_name", "name"),
            phone_number=_get_attr(u, "phone_number", "phone"),
            role=str(_get_attr(u, "role")) if _get_attr(u, "role") is not None else None,
            district_id=district_val,
            upazila_id=_get_attr(u, "upazila_id", "upazila"),
        )
        for u in users
    ]


# --- Near Groups & Unified Status Filter ---

def get_near_group_sells_by_upazila(db: Session, current_user: User) -> list[GroupSellOut]:
    rows = db.scalars(_near_sell_stmt(db, current_user, scope="upazila")).all()
    return [GroupSellOut.model_validate(r) for r in rows]


def get_near_group_sells_by_district(db: Session, current_user: User) -> list[GroupSellOut]:
    rows = db.scalars(_near_sell_stmt(db, current_user, scope="district")).all()
    return [GroupSellOut.model_validate(r) for r in rows]


def get_near_group_buys_by_upazila(db: Session, current_user: User) -> list[GroupBuyOut]:
    rows = db.scalars(_near_buy_stmt(db, current_user, scope="upazila")).all()
    return [GroupBuyOut.model_validate(r) for r in rows]


def get_near_group_buys_by_district(db: Session, current_user: User) -> list[GroupBuyOut]:
    rows = db.scalars(_near_buy_stmt(db, current_user, scope="district")).all()
    return [GroupBuyOut.model_validate(r) for r in rows]


def get_all_groups_by_status(
    db: Session,
    current_user: User,
    *,
    group_status: Optional[str] = None,
) -> list[GroupDealSummaryOut]:
    user_id = current_user.user_id
    deal_type = _resolve_user_deal_type(current_user)
    normalized = (group_status or "all").strip().lower()

    valid_statuses = {
        "all",
        "creator",
        "joined",
        "invited",
        "requested",
        "near_upazila",
        "near_district",
    }
    if normalized not in valid_statuses:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                f"Invalid status '{group_status}'. Allowed: "
                "all, creator, joined, invited, requested, near_upazila, near_district."
            ),
        )

    results: list[GroupDealSummaryOut] = []

    if deal_type == "sell":
        if normalized == "creator":
            rows = db.scalars(
                select(GroupSell).where(GroupSell.creator_id == user_id)
            ).all()
            results.extend(_sell_to_summary(r, "creator") for r in rows)

        elif normalized == "joined":
            rows = db.scalars(
                select(GroupSell)
                .join(
                    GroupSellMember,
                    and_(
                        GroupSellMember.group_id == GroupSell.group_id,
                        GroupSellMember.farmer_id == user_id,
                        GroupSellMember.status == "joined",
                    ),
                )
                .where(GroupSell.creator_id != user_id)
            ).all()
            results.extend(_sell_to_summary(r, "joined") for r in rows)

        elif normalized in ("invited", "requested"):
            rows = db.scalars(
                select(GroupSell)
                .join(
                    GroupSellMember,
                    and_(
                        GroupSellMember.group_id == GroupSell.group_id,
                        GroupSellMember.farmer_id == user_id,
                        GroupSellMember.status == normalized,
                    ),
                )
                .where(GroupSell.creator_id != user_id)
            ).all()
            results.extend(_sell_to_summary(r, normalized) for r in rows)  # type: ignore[arg-type]

        elif normalized == "near_upazila":
            rows = db.scalars(_near_sell_stmt(db, current_user, scope="upazila")).all()
            results.extend(_sell_to_summary(r, "near_upazila") for r in rows)

        elif normalized == "near_district":
            rows = db.scalars(_near_sell_stmt(db, current_user, scope="district")).all()
            results.extend(_sell_to_summary(r, "near_district") for r in rows)

        elif normalized == "all":
            upazila_ids = {
                r.group_id
                for r in db.scalars(_near_sell_stmt(db, current_user, scope="upazila")).all()
            }
            buckets: list[tuple[Sequence[GroupSell], GroupRelationship]] = [
                (
                    db.scalars(select(GroupSell).where(GroupSell.creator_id == user_id)).all(),
                    "creator",
                ),
                (
                    db.scalars(
                        select(GroupSell)
                        .join(
                            GroupSellMember,
                            and_(
                                GroupSellMember.group_id == GroupSell.group_id,
                                GroupSellMember.farmer_id == user_id,
                                GroupSellMember.status == "joined",
                            ),
                        )
                        .where(GroupSell.creator_id != user_id)
                    ).all(),
                    "joined",
                ),
                (
                    db.scalars(
                        select(GroupSell)
                        .join(
                            GroupSellMember,
                            and_(
                                GroupSellMember.group_id == GroupSell.group_id,
                                GroupSellMember.farmer_id == user_id,
                                GroupSellMember.status == "invited",
                            ),
                        )
                        .where(GroupSell.creator_id != user_id)
                    ).all(),
                    "invited",
                ),
                (
                    db.scalars(
                        select(GroupSell)
                        .join(
                            GroupSellMember,
                            and_(
                                GroupSellMember.group_id == GroupSell.group_id,
                                GroupSellMember.farmer_id == user_id,
                                GroupSellMember.status == "requested",
                            ),
                        )
                        .where(GroupSell.creator_id != user_id)
                    ).all(),
                    "requested",
                ),
            ]
            seen: set[UUID] = set()
            for rows, rel in buckets:
                for r in rows:
                    if r.group_id not in seen:
                        seen.add(r.group_id)
                        results.append(_sell_to_summary(r, rel))

            for r in db.scalars(_near_sell_stmt(db, current_user, scope="district")).all():
                if r.group_id not in seen:
                    seen.add(r.group_id)
                    rel: GroupRelationship = (
                        "near_upazila" if r.group_id in upazila_ids else "near_district"
                    )
                    results.append(_sell_to_summary(r, rel))

    else:
        if normalized == "creator":
            rows = db.scalars(
                select(GroupBuy).where(GroupBuy.creator_id == user_id)
            ).all()
            results.extend(_buy_to_summary(r, "creator") for r in rows)

        elif normalized == "joined":
            rows = db.scalars(
                select(GroupBuy)
                .join(
                    GroupBuyMember,
                    and_(
                        GroupBuyMember.group_id == GroupBuy.group_id,
                        GroupBuyMember.buyer_id == user_id,
                        GroupBuyMember.status == "joined",
                    ),
                )
                .where(GroupBuy.creator_id != user_id)
            ).all()
            results.extend(_buy_to_summary(r, "joined") for r in rows)

        elif normalized in ("invited", "requested"):
            rows = db.scalars(
                select(GroupBuy)
                .join(
                    GroupBuyMember,
                    and_(
                        GroupBuyMember.group_id == GroupBuy.group_id,
                        GroupBuyMember.buyer_id == user_id,
                        GroupBuyMember.status == normalized,
                    ),
                )
                .where(GroupBuy.creator_id != user_id)
            ).all()
            results.extend(_buy_to_summary(r, normalized) for r in rows)  # type: ignore[arg-type]

        elif normalized == "near_upazila":
            rows = db.scalars(_near_buy_stmt(db, current_user, scope="upazila")).all()
            results.extend(_buy_to_summary(r, "near_upazila") for r in rows)

        elif normalized == "near_district":
            rows = db.scalars(_near_buy_stmt(db, current_user, scope="district")).all()
            results.extend(_buy_to_summary(r, "near_district") for r in rows)

        elif normalized == "all":
            upazila_ids = {
                r.group_id
                for r in db.scalars(_near_buy_stmt(db, current_user, scope="upazila")).all()
            }
            buckets_b: list[tuple[Sequence[GroupBuy], GroupRelationship]] = [
                (
                    db.scalars(select(GroupBuy).where(GroupBuy.creator_id == user_id)).all(),
                    "creator",
                ),
                (
                    db.scalars(
                        select(GroupBuy)
                        .join(
                            GroupBuyMember,
                            and_(
                                GroupBuyMember.group_id == GroupBuy.group_id,
                                GroupBuyMember.buyer_id == user_id,
                                GroupBuyMember.status == "joined",
                            ),
                        )
                        .where(GroupBuy.creator_id != user_id)
                    ).all(),
                    "joined",
                ),
                (
                    db.scalars(
                        select(GroupBuy)
                        .join(
                            GroupBuyMember,
                            and_(
                                GroupBuyMember.group_id == GroupBuy.group_id,
                                GroupBuyMember.buyer_id == user_id,
                                GroupBuyMember.status == "invited",
                            ),
                        )
                        .where(GroupBuy.creator_id != user_id)
                    ).all(),
                    "invited",
                ),
                (
                    db.scalars(
                        select(GroupBuy)
                        .join(
                            GroupBuyMember,
                            and_(
                                GroupBuyMember.group_id == GroupBuy.group_id,
                                GroupBuyMember.buyer_id == user_id,
                                GroupBuyMember.status == "requested",
                            ),
                        )
                        .where(GroupBuy.creator_id != user_id)
                    ).all(),
                    "requested",
                ),
            ]
            seen_b: set[UUID] = set()
            for rows, rel in buckets_b:
                for r in rows:
                    if r.group_id not in seen_b:
                        seen_b.add(r.group_id)
                        results.append(_buy_to_summary(r, rel))

            for r in db.scalars(_near_buy_stmt(db, current_user, scope="district")).all():
                if r.group_id not in seen_b:
                    seen_b.add(r.group_id)
                    rel_b: GroupRelationship = (
                        "near_upazila" if r.group_id in upazila_ids else "near_district"
                    )
                    results.append(_buy_to_summary(r, rel_b))

    results.sort(key=lambda item: item.created_at, reverse=True)
    return results