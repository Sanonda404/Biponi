import logging
from typing import Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

from src.core.database import get_db
from src.core.security import get_active_user  # farmers waiting for agent verification are refused
from src.schemas.buy_requests import (
    BidCreate,
    BidDecision,
    BidOut,
    BidUpdate,
    BuyRequestCreate,
    BuyRequestDetailOut,
    BuyRequestOut,
    BuyRequestUpdate,
    FarmerCropCreate,
    FarmerCropOut,
    BestBids
)
from src.services.buy_requests_services import (
    add_my_crop,
    create_bid,
    create_buy_request,
    decide_bid,
    get_bid_detail,
    get_buy_request_detail,
    list_bids_for_request,
    list_public_buy_requests,
    list_buy_requests,
    list_my_bids,
    list_my_crops,
    remove_my_crop,
    update_bid,
    update_buy_request,
)

from src.services.optimize_bids import get_optimized_bid

router = APIRouter(prefix="/api/buy-requests", tags=["buy-requests"])
logger = logging.getLogger(__name__)
E_BEST_OFFERS = "Best offers could not be calculated right now. Please try again; if it keeps failing, contact support."


# --- Farmer Crops ---

@router.get("/my-crops", response_model=list[FarmerCropOut])
def get_farmer_crops(
    current_user=Depends(get_active_user),
    db: Session = Depends(get_db),
) -> list[FarmerCropOut]:
    return list_my_crops(db, current_user)


@router.post("/my-crops", response_model=FarmerCropOut, status_code=status.HTTP_201_CREATED)
def post_farmer_crop(
    payload: FarmerCropCreate,
    current_user=Depends(get_active_user),
    db: Session = Depends(get_db),
) -> FarmerCropOut:
    return add_my_crop(payload, current_user, db)


@router.delete("/my-crops/{crop_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_farmer_crop(
    crop_id: int,
    current_user=Depends(get_active_user),
    db: Session = Depends(get_db),
) -> None:
    remove_my_crop(crop_id, current_user, db)


# --- Buy Requests ---

@router.post("", response_model=BuyRequestOut, status_code=status.HTTP_201_CREATED)
def post_buy_request(
    payload: BuyRequestCreate,
    current_user=Depends(get_active_user),
    db: Session = Depends(get_db),
) -> BuyRequestOut:
    return create_buy_request(payload, current_user, db)

@router.get("/public", response_model=list[BuyRequestOut])
def get_public_buy_requests(
    crop_id: Optional[int] = Query(default=None),
    db: Session = Depends(get_db),
) -> list[BuyRequestOut]:
    return list_public_buy_requests(db, crop_id)

@router.get("", response_model=list[BuyRequestOut])
def get_buy_requests(
    crop_id: Optional[int] = Query(default=None),
    status_filter: Optional[str] = Query(default=None, alias="status"),
    mine: bool = Query(default=False),
    eligible_for_me: bool = Query(default=False),
    current_user=Depends(get_active_user),
    db: Session = Depends(get_db),
) -> list[BuyRequestOut]:
    return list_buy_requests(
        db,
        current_user,
        crop_id=crop_id,
        req_status=status_filter,
        mine=mine,
        eligible_for_me=eligible_for_me,
    )


@router.get("/{request_id}", response_model=BuyRequestDetailOut)
def get_buy_request(
    request_id: UUID,
    current_user=Depends(get_active_user),
    db: Session = Depends(get_db),
) -> BuyRequestDetailOut:
    return get_buy_request_detail(request_id, current_user, db)


@router.patch("/{request_id}", response_model=BuyRequestOut)
def patch_buy_request(
    request_id: UUID,
    payload: BuyRequestUpdate,
    current_user=Depends(get_active_user),
    db: Session = Depends(get_db),
) -> BuyRequestOut:
    return update_buy_request(request_id, payload, current_user, db)


# --- Bids ---

@router.post("/{request_id}/bids", response_model=BidOut, status_code=status.HTTP_201_CREATED)
def post_bid(
    request_id: UUID,
    payload: BidCreate,
    current_user=Depends(get_active_user),
    db: Session = Depends(get_db),
) -> BidOut:
    return create_bid(request_id, payload, current_user, db)


@router.get("/{request_id}/bids", response_model=list[BidOut])
def get_request_bids(
    request_id: UUID,
    current_user=Depends(get_active_user),
    db: Session = Depends(get_db),
) -> list[BidOut]:
    return list_bids_for_request(request_id, current_user, db)


@router.get("/bids/my", response_model=list[BidOut])
def get_my_bids(
    status_filter: Optional[str] = Query(default=None, alias="status"),
    current_user=Depends(get_active_user),
    db: Session = Depends(get_db),
) -> list[BidOut]:
    return list_my_bids(db, current_user, bid_status=status_filter)


@router.get("/bids/{bid_id}", response_model=BidOut)
def get_single_bid(
    bid_id: UUID,
    current_user=Depends(get_active_user),
    db: Session = Depends(get_db),
) -> BidOut:
    return get_bid_detail(bid_id, current_user, db)


@router.patch("/bids/{bid_id}", response_model=BidOut)
def patch_bid(
    bid_id: UUID,
    payload: BidUpdate,
    current_user=Depends(get_active_user),
    db: Session = Depends(get_db),
) -> BidOut:
    return update_bid(bid_id, payload, current_user, db)


@router.post("/bids/{bid_id}/decision", response_model=BidOut)
def post_bid_decision(
    bid_id: UUID,
    payload: BidDecision,
    current_user=Depends(get_active_user),
    db: Session = Depends(get_db),
) -> BidOut:
    return decide_bid(bid_id, payload, current_user, db)

@router.post("/buy_requests/{request_id}/best", response_model=BestBids)
def get_best_bids(
    request_id: UUID,
    alpha : float = 0.6,
    include_new_farmers : bool = False,
    cutoff_rating : float = 0,
    current_user=Depends(get_active_user),
    db: Session = Depends(get_db),
) -> BestBids:
    try:
        return get_optimized_bid(request_id, current_user, db, alpha, include_new_farmers, cutoff_rating)
    except HTTPException:
        raise
    except Exception:
        # The full traceback goes to the server log; the buyer gets a message about this feature.
        logger.exception("Best-offer matching failed for buy request %s (alpha=%s, include_new_farmers=%s, "
                         "cutoff_rating=%s)", request_id, alpha, include_new_farmers, cutoff_rating)
        raise HTTPException(status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail=E_BEST_OFFERS) from None