from decimal import Decimal
from typing import Optional, Any
from uuid import UUID

from fastapi import HTTPException, status
from sqlalchemy import select, text
from sqlalchemy.exc import DBAPIError
from sqlalchemy.orm import Session

from src.models.models import (
    GroupBuy,
    GroupBuyMember,
    GroupSell,
    GroupSellMember,
    ListingPriceLimit,
    Upazila,
    User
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
    NearMemberOut
)


def _raise_db_error(err: DBAPIError) -> None:
    msg = str(getattr(err, "orig", err))
    lower = msg.lower()
    if "not found" in lower:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=msg)
    if "only the listing owner" in lower or "cannot form a buying group on your own" in lower or "not allowed" in lower:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=msg)
    raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=msg)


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
        members=[GroupSellMemberOut.model_validate(m) for m in visible_members],
    )


def update_group_sell(
    group_id: UUID, payload: GroupSellUpdate, actor_id: UUID, db: Session
) -> GroupSellOut:
    group = db.scalar(select(GroupSell).where(GroupSell.group_id == group_id).with_for_update())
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

    row = db.execute(
        text("SELECT * FROM group_sell_join_preview(:gid, :mmin)"),
        {"gid": str(group_id), "mmin": member_min},
    ).mappings().first()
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
        return GroupSellMemberOut.model_validate(member)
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

    try:
        existing = db.scalar(
            select(GroupSellMember).where(
                GroupSellMember.group_id == group_id,
                GroupSellMember.farmer_id == payload.farmer_id,
            )
        )
        if existing is None:
            member = GroupSellMember(
                group_id=group_id,
                farmer_id=payload.farmer_id,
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
        return GroupSellMemberOut.model_validate(member)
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
        return GroupSellMemberOut.model_validate(member)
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
        members=[GroupBuyMemberOut.model_validate(m) for m in visible_members],
    )


def update_group_buy(
    group_id: UUID, payload: GroupBuyUpdate, actor_id: UUID, db: Session
) -> GroupBuyOut:
    group = db.scalar(select(GroupBuy).where(GroupBuy.group_id == group_id).with_for_update())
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

    row = db.execute(
        text("SELECT * FROM group_buy_join_preview(:gid, :mmax)"),
        {"gid": str(group_id), "mmax": member_max},
    ).mappings().first()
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
        return GroupBuyMemberOut.model_validate(member)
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

    try:
        existing = db.scalar(
            select(GroupBuyMember).where(
                GroupBuyMember.group_id == group_id,
                GroupBuyMember.buyer_id == payload.buyer_id,
            )
        )
        if existing is None:
            member = GroupBuyMember(
                group_id=group_id,
                buyer_id=payload.buyer_id,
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
        return GroupBuyMemberOut.model_validate(member)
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
        return GroupBuyMemberOut.model_validate(member)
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
            role=str(_get_attr(u, "role")) if _get_attr(u, "role") is not None else None,
            district_id=_get_attr(u, "district_id", "district"),
            upazila_id=_get_attr(u, "upazila_id", "upazila"),
        )
        for u in users
    ]


def get_near_members_by_district(db: Session, current_user: User) -> list[NearMemberOut]:
    user_id = current_user.user_id
    upazila_val = current_user.upazila_id
    district_val = db.scalar(select(Upazila.district_id).where(Upazila.upazila_id == upazila_val))
    role_val = current_user.role

    if district_val is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Current user does not have a district set.",
        )


    stmt = select(User).join(Upazila, Upazila.upazila_id == User.upazila_id).where(Upazila.district_id == district_val)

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
            role=str(_get_attr(u, "role")) if _get_attr(u, "role") is not None else None,
            district_id=_get_attr(u, "district_id", "district"),
            upazila_id=_get_attr(u, "upazila_id", "upazila"),
        )
        for u in users
    ]