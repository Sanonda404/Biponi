"""Group Deals API (/api/group-deals). Every rule is enforced in group_buy_sell_services:
the caller is always the verified, registered user; ids and quantities in a body never
decide who may do what."""

from decimal import Decimal
from typing import Annotated, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.orm import Session

from src.core.database import get_db
from src.core.security import get_active_user  # farmers waiting for agent verification are refused
from src.models.models import User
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
    GroupSellCreate,
    GroupSellDetailOut,
    GroupSellMemberInvite,
    GroupSellMemberOut,
    GroupSellMemberRequest,
    GroupSellMemberStatusUpdate,
    GroupSellOut,
    GroupSellPreviewOut,
    GroupSellUpdate,
    GroupStatus,
    ListingPriceLimitOut,
    ListingPriceLimitUpsert,
    MyGroupsFilter,
    NearMemberOut,
)
from src.services import group_buy_sell_services as svc

router = APIRouter(prefix="/api/group-deals", tags=["group-deals"])

Me = Annotated[User, Depends(get_active_user)]
Db = Annotated[Session, Depends(get_db)]
StatusFilter = Annotated[Optional[GroupStatus], Query(alias="status")]
PreviewPrice = Annotated[Decimal, Query(ge=0, max_digits=10, decimal_places=2)]
PreviewQty = Annotated[Optional[Decimal], Query(gt=0, max_digits=10, decimal_places=2)]


# --- Selling groups ---

@router.post("/sell", response_model=GroupSellOut, status_code=status.HTTP_201_CREATED)
def post_group_sell(payload: GroupSellCreate, me: Me, db: Db) -> GroupSellOut:
    return svc.create_group_sell(payload, me, db)


@router.get("/sell", response_model=list[GroupSellOut])
def get_group_sells(me: Me, db: Db, status_filter: StatusFilter = None,
                    listing_id: Optional[UUID] = None) -> list[GroupSellOut]:
    return svc.list_group_sells(db, group_status=status_filter, listing_id=listing_id)


@router.get("/sell/{group_id}", response_model=GroupSellDetailOut)
def get_group_sell(group_id: UUID, me: Me, db: Db) -> GroupSellDetailOut:
    return svc.get_group_sell_detail(group_id, me, db)


@router.patch("/sell/{group_id}", response_model=GroupSellOut)
def patch_group_sell(group_id: UUID, payload: GroupSellUpdate, me: Me, db: Db) -> GroupSellOut:
    return svc.update_group_sell(group_id, payload, me, db)


@router.get("/sell/{group_id}/preview", response_model=GroupSellPreviewOut)
def get_group_sell_preview(group_id: UUID, member_min: PreviewPrice, me: Me, db: Db,
                           qty: PreviewQty = None) -> GroupSellPreviewOut:
    return svc.preview_group_sell_join(group_id, member_min, qty, me, db)


@router.post("/sell/{group_id}/request", response_model=GroupSellMemberOut, status_code=status.HTTP_201_CREATED)
def post_group_sell_request(group_id: UUID, payload: GroupSellMemberRequest, me: Me, db: Db) -> GroupSellMemberOut:
    return svc.request_join_group_sell(group_id, payload, me, db)


@router.post("/sell/{group_id}/invite", response_model=GroupSellMemberOut, status_code=status.HTTP_201_CREATED)
def post_group_sell_invite(group_id: UUID, payload: GroupSellMemberInvite, me: Me, db: Db) -> GroupSellMemberOut:
    return svc.invite_to_group_sell(group_id, payload, me, db)


@router.patch("/sell/{group_id}/members/{member_id}/status", response_model=GroupSellMemberOut)
def patch_group_sell_member_status(group_id: UUID, member_id: UUID, payload: GroupSellMemberStatusUpdate,
                                   me: Me, db: Db) -> GroupSellMemberOut:
    return svc.update_group_sell_member_status(group_id, member_id, payload.status, me, db)


# --- Buying groups ---

@router.post("/buy", response_model=GroupBuyOut, status_code=status.HTTP_201_CREATED)
def post_group_buy(payload: GroupBuyCreate, me: Me, db: Db) -> GroupBuyOut:
    return svc.create_group_buy(payload, me, db)


@router.get("/buy", response_model=list[GroupBuyOut])
def get_group_buys(me: Me, db: Db, status_filter: StatusFilter = None,
                   listing_id: Optional[UUID] = None) -> list[GroupBuyOut]:
    return svc.list_group_buys(db, group_status=status_filter, listing_id=listing_id)


@router.get("/buy/{group_id}", response_model=GroupBuyDetailOut)
def get_group_buy(group_id: UUID, me: Me, db: Db) -> GroupBuyDetailOut:
    return svc.get_group_buy_detail(group_id, me, db)


@router.patch("/buy/{group_id}", response_model=GroupBuyOut)
def patch_group_buy(group_id: UUID, payload: GroupBuyUpdate, me: Me, db: Db) -> GroupBuyOut:
    return svc.update_group_buy(group_id, payload, me, db)


@router.get("/buy/{group_id}/preview", response_model=GroupBuyPreviewOut)
def get_group_buy_preview(group_id: UUID, member_max: PreviewPrice, me: Me, db: Db,
                          qty: PreviewQty = None) -> GroupBuyPreviewOut:
    return svc.preview_group_buy_join(group_id, member_max, qty, me, db)


@router.post("/buy/{group_id}/request", response_model=GroupBuyMemberOut, status_code=status.HTTP_201_CREATED)
def post_group_buy_request(group_id: UUID, payload: GroupBuyMemberRequest, me: Me, db: Db) -> GroupBuyMemberOut:
    return svc.request_join_group_buy(group_id, payload, me, db)


@router.post("/buy/{group_id}/invite", response_model=GroupBuyMemberOut, status_code=status.HTTP_201_CREATED)
def post_group_buy_invite(group_id: UUID, payload: GroupBuyMemberInvite, me: Me, db: Db) -> GroupBuyMemberOut:
    return svc.invite_to_group_buy(group_id, payload, me, db)


@router.patch("/buy/{group_id}/members/{member_id}/status", response_model=GroupBuyMemberOut)
def patch_group_buy_member_status(group_id: UUID, member_id: UUID, payload: GroupBuyMemberStatusUpdate,
                                  me: Me, db: Db) -> GroupBuyMemberOut:
    return svc.update_group_buy_member_status(group_id, member_id, payload.status, me, db)


# --- A listing owner's own minimum price (owner only) ---

@router.get("/listings/{listing_id}/price-limit", response_model=Optional[ListingPriceLimitOut])
def get_listing_price_limit(listing_id: UUID, me: Me, db: Db) -> Optional[ListingPriceLimitOut]:
    return svc.get_listing_price_limit(listing_id, me, db)


@router.put("/listings/{listing_id}/price-limit", response_model=ListingPriceLimitOut)
def put_listing_price_limit(listing_id: UUID, payload: ListingPriceLimitUpsert, me: Me, db: Db) -> ListingPriceLimitOut:
    return svc.upsert_listing_price_limit(listing_id, payload, me, db)


# --- People with the caller's role nearby, to invite ---

@router.get("/near_members/upazila", response_model=list[NearMemberOut])
def list_near_members_upazila(me: Me, db: Db) -> list[NearMemberOut]:
    return svc.get_near_members_by_upazila(db, me)


@router.get("/near_members/district", response_model=list[NearMemberOut])
def list_near_members_district(me: Me, db: Db) -> list[NearMemberOut]:
    return svc.get_near_members_by_district(db, me)


# --- The caller's own groups and open groups nearby (farmers: selling, buyers: buying) ---

@router.get("/my", response_model=list[GroupDealSummaryOut])
def list_my_groups(me: Me, db: Db,
                   which: Annotated[MyGroupsFilter, Query(alias="status")] = MyGroupsFilter.ALL) -> list[GroupDealSummaryOut]:
    return svc.list_my_groups(db, me, which)
