from decimal import Decimal
from typing import Optional, Any
from uuid import UUID

from fastapi import APIRouter, Depends, Query, status, HTTPException
from sqlalchemy.orm import Session

from src.core.database import get_db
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
    NearMemberOut,
    GroupDealSummaryOut
)
from src.services.group_buy_sell_services import (
    create_group_buy,
    create_group_sell,
    get_group_buy_detail,
    get_group_sell_detail,
    invite_to_group_buy,
    invite_to_group_sell,
    list_group_buys,
    list_group_sells,
    preview_group_buy_join,
    preview_group_sell_join,
    request_join_group_buy,
    request_join_group_sell,
    update_group_buy,
    update_group_buy_member_status,
    update_group_sell,
    update_group_sell_member_status,
    upsert_listing_price_limit,
    get_near_members_by_upazila,
    get_near_members_by_district,
    get_all_groups_by_status
)
from src.core.security import get_current_user
from src.models.models import User

router = APIRouter(prefix="/api/group-deals", tags=["group-deals"])


# --- Group Sell Endpoints ---

@router.post("/sell", response_model=GroupSellOut, status_code=status.HTTP_201_CREATED)
def post_group_sell(
    payload: GroupSellCreate,
    current_user=Depends(get_current_user),
    db: Session = Depends(get_db),
) -> GroupSellOut:
    return create_group_sell(payload, current_user.user_id, db)


@router.get("/sell", response_model=list[GroupSellOut])
def get_group_sells(
    status_filter: Optional[str] = Query(default=None, alias="status"),
    listing_id: Optional[UUID] = Query(default=None),
    db: Session = Depends(get_db),
) -> list[GroupSellOut]:
    return list_group_sells(db, group_status=status_filter, listing_id=listing_id)


@router.get("/sell/{group_id}", response_model=GroupSellDetailOut)
def get_group_sell(
    group_id: UUID,
    current_user=Depends(get_current_user),
    db: Session = Depends(get_db),
) -> GroupSellDetailOut:
    return get_group_sell_detail(group_id, current_user.user_id, db)


@router.patch("/sell/{group_id}", response_model=GroupSellOut)
def patch_group_sell(
    group_id: UUID,
    payload: GroupSellUpdate,
    current_user=Depends(get_current_user),
    db: Session = Depends(get_db),
) -> GroupSellOut:
    return update_group_sell(group_id, payload, current_user.user_id, db)


@router.get("/sell/{group_id}/preview", response_model=GroupSellPreviewOut)
def get_group_sell_preview(
    group_id: UUID,
    member_min: Decimal = Query(..., ge=0),
    current_user=Depends(get_current_user),
    db: Session = Depends(get_db),
) -> GroupSellPreviewOut:
    return preview_group_sell_join(group_id, member_min, current_user.user_id, db)


@router.post("/sell/{group_id}/request", response_model=GroupSellMemberOut, status_code=status.HTTP_201_CREATED)
def post_group_sell_request(
    group_id: UUID,
    payload: GroupSellMemberRequest,
    current_user=Depends(get_current_user),
    db: Session = Depends(get_db),
) -> GroupSellMemberOut:
    return request_join_group_sell(group_id, payload, current_user.user_id, db)


@router.post("/sell/{group_id}/invite", response_model=GroupSellMemberOut, status_code=status.HTTP_201_CREATED)
def post_group_sell_invite(
    group_id: UUID,
    payload: GroupSellMemberInvite,
    current_user=Depends(get_current_user),
    db: Session = Depends(get_db),
) -> GroupSellMemberOut:
    return invite_to_group_sell(group_id, payload, current_user.user_id, db)


@router.patch("/sell/{group_id}/members/{member_id}/status", response_model=GroupSellMemberOut)
def patch_group_sell_member_status(
    group_id: UUID,
    member_id: UUID,
    payload: GroupSellMemberStatusUpdate,
    current_user=Depends(get_current_user),
    db: Session = Depends(get_db),
) -> GroupSellMemberOut:
    return update_group_sell_member_status(group_id, member_id, payload, current_user.user_id, db)


# --- Group Buy Endpoints ---

@router.post("/buy", response_model=GroupBuyOut, status_code=status.HTTP_201_CREATED)
def post_group_buy(
    payload: GroupBuyCreate,
    current_user=Depends(get_current_user),
    db: Session = Depends(get_db),
) -> GroupBuyOut:
    return create_group_buy(payload, current_user.user_id, db)


@router.get("/buy", response_model=list[GroupBuyOut])
def get_group_buys(
    status_filter: Optional[str] = Query(default=None, alias="status"),
    listing_id: Optional[UUID] = Query(default=None),
    db: Session = Depends(get_db),
) -> list[GroupBuyOut]:
    return list_group_buys(db, group_status=status_filter, listing_id=listing_id)


@router.get("/buy/{group_id}", response_model=GroupBuyDetailOut)
def get_group_buy(
    group_id: UUID,
    current_user=Depends(get_current_user),
    db: Session = Depends(get_db),
) -> GroupBuyDetailOut:
    return get_group_buy_detail(group_id, current_user.user_id, db)


@router.patch("/buy/{group_id}", response_model=GroupBuyOut)
def patch_group_buy(
    group_id: UUID,
    payload: GroupBuyUpdate,
    current_user=Depends(get_current_user),
    db: Session = Depends(get_db),
) -> GroupBuyOut:
    return update_group_buy(group_id, payload, current_user.user_id, db)


@router.get("/buy/{group_id}/preview", response_model=GroupBuyPreviewOut)
def get_group_buy_preview(
    group_id: UUID,
    member_max: Decimal = Query(..., ge=0),
    current_user=Depends(get_current_user),
    db: Session = Depends(get_db),
) -> GroupBuyPreviewOut:
    return preview_group_buy_join(group_id, member_max, current_user.user_id, db)


@router.post("/buy/{group_id}/request", response_model=GroupBuyMemberOut, status_code=status.HTTP_201_CREATED)
def post_group_buy_request(
    group_id: UUID,
    payload: GroupBuyMemberRequest,
    current_user=Depends(get_current_user),
    db: Session = Depends(get_db),
) -> GroupBuyMemberOut:
    return request_join_group_buy(group_id, payload, current_user.user_id, db)


@router.post("/buy/{group_id}/invite", response_model=GroupBuyMemberOut, status_code=status.HTTP_201_CREATED)
def post_group_buy_invite(
    group_id: UUID,
    payload: GroupBuyMemberInvite,
    current_user=Depends(get_current_user),
    db: Session = Depends(get_db),
) -> GroupBuyMemberOut:
    return invite_to_group_buy(group_id, payload, current_user.user_id, db)


@router.patch("/buy/{group_id}/members/{member_id}/status", response_model=GroupBuyMemberOut)
def patch_group_buy_member_status(
    group_id: UUID,
    member_id: UUID,
    payload: GroupBuyMemberStatusUpdate,
    current_user=Depends(get_current_user),
    db: Session = Depends(get_db),
) -> GroupBuyMemberOut:
    return update_group_buy_member_status(group_id, member_id, payload, current_user.user_id, db)


# --- Normal Listing Price Limit ---

@router.put("/listings/{listing_id}/price-limit", response_model=ListingPriceLimitOut)
def put_listing_price_limit(
    listing_id: UUID,
    payload: ListingPriceLimitUpsert,
    _current_user=Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ListingPriceLimitOut:
    return upsert_listing_price_limit(listing_id, payload, db)


@router.get("/near_members/upazila", response_model=list[NearMemberOut])
def list_near_members_upazila(
    current_user=Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[NearMemberOut]:
    return get_near_members_by_upazila(db, current_user)


@router.get("/near_members/district", response_model=list[NearMemberOut])
def list_near_members_district(
    current_user=Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[NearMemberOut]:
    return get_near_members_by_district(db, current_user)

# --- Router (src/routers/group_buy_sell_router.py) ---
@router.get("/my", response_model=list[GroupDealSummaryOut])
def list_my_groups_by_status(
    status_filter: Optional[str] = Query(default="all", alias="status"),
    current_user=Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[GroupDealSummaryOut]:
    return get_all_groups_by_status(db, current_user, group_status=status_filter)