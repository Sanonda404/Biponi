"""Milestone 3 trade API: negotiations, offers, chat, orders and samples.

Who may call what is decided from the database role of the verified Firebase user, and
every record is checked against that user: someone else's record answers 404, exactly
like a missing one. Drivers, agents and admins get 403 on every endpoint here.
"""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Body, Depends, Query, Response, status
from sqlalchemy.orm import Session

from src.core.database import get_db
from src.core.security import require_roles
from src.models.models import User as UserModel
from src.schemas.enums import NegotiationThreadStatus, OrderStatus, SampleRequestStatus, UserRole
from src.schemas.marketplace import DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE
from src.schemas.trade import (
    AcceptOfferOut,
    CancelOrderIn,
    FarmerListingSummary,
    ListingActivity,
    MakeOfferIn,
    MessageIn,
    MessageOut,
    MessagePage,
    OrderOut,
    Page,
    ReasonIn,
    SampleOut,
    SampleRequestIn,
    StartNegotiationIn,
    ThreadDetail,
    ThreadOut,
    TradeSummary,
)
from src.services import activity_services, negotiation_services, order_services, sample_services
from src.services.trade_common import TRADE_ROLES
from src.services.order_services import create_order_from_thread

router = APIRouter(prefix="/api", tags=["trade"])

trader = require_roles(*TRADE_ROLES)
buyer_only = require_roles(UserRole.BUYER)
farmer_only = require_roles(UserRole.FARMER)

PageNo = Annotated[int, Query(ge=1, le=10_000)]
PageSize = Annotated[int, Query(ge=1, le=MAX_PAGE_SIZE)]
OptionalReason = Annotated[ReasonIn | None, Body()]


# --- buyer -----------------------------------------------------------------
@router.post("/listings/{listing_id}/negotiations", response_model=ThreadDetail, status_code=status.HTTP_201_CREATED)
def start_negotiation(listing_id: UUID, body: StartNegotiationIn, user: UserModel = Depends(buyer_only),
                      db: Session = Depends(get_db)) -> ThreadDetail:
    """B1: open a negotiation on a listing with a first offer."""
    return negotiation_services.start_negotiation(db, user, listing_id, body)


@router.get("/listings/{listing_id}/my-activity", response_model=ListingActivity)
def my_activity(listing_id: UUID, user: UserModel = Depends(buyer_only),
                db: Session = Depends(get_db)) -> ListingActivity:
    """B2: the caller's open negotiation, outstanding sample and orders for one listing."""
    return activity_services.my_listing_activity(db, user, listing_id)


@router.post("/listings/{listing_id}/samples", response_model=SampleOut, status_code=status.HTTP_201_CREATED)
def request_sample(listing_id: UUID, body: SampleRequestIn, user: UserModel = Depends(buyer_only),
                   db: Session = Depends(get_db)) -> SampleOut:
    """B3: ask the farmer for a sample (0.10-5.00 kg). Stock is not touched."""
    return sample_services.request_sample(db, user, listing_id, body)


# --- farmer ----------------------------------------------------------------
@router.post("/samples/{sample_id}/approve", response_model=SampleOut)
def approve_sample(sample_id: UUID, user: UserModel = Depends(farmer_only),
                   db: Session = Depends(get_db)) -> SampleOut:
    """F1: the listing's farmer approves a requested sample."""
    return sample_services.answer_sample(db, user, sample_id, approve=True)


@router.post("/samples/{sample_id}/reject", response_model=SampleOut)
def reject_sample(sample_id: UUID, user: UserModel = Depends(farmer_only),
                  db: Session = Depends(get_db)) -> SampleOut:
    """F2: the listing's farmer rejects a requested sample."""
    return sample_services.answer_sample(db, user, sample_id, approve=False)


@router.get("/listings/{listing_id}/summary", response_model=FarmerListingSummary)
def listing_summary(listing_id: UUID, user: UserModel = Depends(farmer_only),
                    db: Session = Depends(get_db)) -> FarmerListingSummary:
    """F3: earnings, orders and negotiations for one of the caller's own listings."""
    return activity_services.farmer_listing_summary(db, user, listing_id)


# --- shared ----------------------------------------------------------------
@router.get("/trade/summary", response_model=TradeSummary)
def summary(user: UserModel = Depends(trader), db: Session = Depends(get_db)) -> TradeSummary:
    """S1: dashboard counts for the caller."""
    return activity_services.trade_summary(db, user)


@router.get("/negotiations", response_model=Page[ThreadOut])
def list_negotiations(
    status: NegotiationThreadStatus | None = None,
    listing_id: UUID | None = None,
    page: PageNo = 1,
    page_size: PageSize = DEFAULT_PAGE_SIZE,
    user: UserModel = Depends(trader),
    db: Session = Depends(get_db),
) -> Page[ThreadOut]:
    """S2: the caller's negotiations, most recent activity first."""
    return negotiation_services.list_threads(db, user.user_id, status=status, listing_id=listing_id,
                                             page=page, page_size=page_size)


@router.get("/negotiations/{thread_id}", response_model=ThreadDetail)
def read_negotiation(thread_id: UUID, user: UserModel = Depends(trader),
                     db: Session = Depends(get_db)) -> ThreadDetail:
    """S3: one negotiation with every offer, oldest first."""
    return negotiation_services.get_thread(db, user.user_id, thread_id)


@router.post("/negotiations/{thread_id}/offers", response_model=ThreadDetail, status_code=status.HTTP_201_CREATED)
def make_offer(thread_id: UUID, body: MakeOfferIn, user: UserModel = Depends(trader),
               db: Session = Depends(get_db)) -> ThreadDetail:
    """S4: a new offer, or a counteroffer to the other side's pending offer."""
    return negotiation_services.make_offer(db, user, thread_id, body)


@router.post("/offers/{offer_id}/accept", response_model=AcceptOfferOut)
def accept_offer(offer_id: UUID, user: UserModel = Depends(trader),
                 db: Session = Depends(get_db)) -> AcceptOfferOut:
    """S5: accept the other side's pending offer: creates the order and takes the stock."""
    return negotiation_services.accept_offer(db, user, offer_id)


@router.post("/offers/{offer_id}/reject", response_model=ThreadDetail)
def reject_offer(offer_id: UUID, body: OptionalReason = None, user: UserModel = Depends(trader),
                 db: Session = Depends(get_db)) -> ThreadDetail:
    """S6: reject the other side's pending offer; the negotiation stays open."""
    return negotiation_services.reject_offer(db, user, offer_id, body)


@router.post("/offers/{offer_id}/withdraw", response_model=ThreadDetail)
def withdraw_offer(offer_id: UUID, user: UserModel = Depends(trader),
                   db: Session = Depends(get_db)) -> ThreadDetail:
    """S7: take back your own pending offer; the negotiation stays open."""
    return negotiation_services.withdraw_offer(db, user, offer_id)


@router.post("/negotiations/{thread_id}/close", response_model=ThreadDetail)
def close_negotiation(thread_id: UUID, body: OptionalReason = None, user: UserModel = Depends(trader),
                      db: Session = Depends(get_db)) -> ThreadDetail:
    """S8: end the negotiation."""
    return negotiation_services.close_thread(db, user, thread_id, body)


@router.get("/negotiations/{thread_id}/messages", response_model=MessagePage)
def list_messages(
    thread_id: UUID,
    before: UUID | None = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
    user: UserModel = Depends(trader),
    db: Session = Depends(get_db),
) -> MessagePage:
    """S9: conversation history, oldest to newest; `before` pages back."""
    return negotiation_services.list_messages(db, user.user_id, thread_id, before=before, limit=limit)


@router.post("/negotiations/{thread_id}/messages", response_model=MessageOut, status_code=status.HTTP_201_CREATED)
def send_message(thread_id: UUID, body: MessageIn, user: UserModel = Depends(trader),
                 db: Session = Depends(get_db)) -> MessageOut:
    """S10: send a text message (open or agreed negotiations)."""
    return negotiation_services.send_message(db, user, thread_id, body)


@router.post("/negotiations/{thread_id}/read", status_code=status.HTTP_204_NO_CONTENT)
def mark_read(thread_id: UUID, user: UserModel = Depends(trader), db: Session = Depends(get_db)) -> Response:
    """S11: mark everything the other side sent as read."""
    negotiation_services.mark_read(db, user, thread_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)

@router.post("/negotiations/{thread_id}/order", response_model=OrderOut, status_code=status.HTTP_201_CREATED)
def create_order_from_negotiation(
    thread_id: UUID,
    user: UserModel = Depends(buyer_only),
    db: Session = Depends(get_db),
) -> OrderOut:
    """Create a pending-payment order (24h window) after a negotiation reaches agreement."""
    return order_services.create_order_from_thread(db, user, thread_id)

@router.get("/orders", response_model=Page[OrderOut])
def list_orders(
    status: OrderStatus | None = None,
    page: PageNo = 1,
    page_size: PageSize = DEFAULT_PAGE_SIZE,
    user: UserModel = Depends(trader),
    db: Session = Depends(get_db),
) -> Page[OrderOut]:
    """S12: buyers see their purchases, farmers their sales; newest first."""
    return order_services.list_orders(db, user.user_id, status=status, page=page, page_size=page_size)


@router.get("/orders/{order_id}", response_model=OrderOut)
def read_order(order_id: UUID, user: UserModel = Depends(trader), db: Session = Depends(get_db)) -> OrderOut:
    """S13: one order."""
    return order_services.get_order(db, user.user_id, order_id)


@router.post("/orders/{order_id}/cancel", response_model=OrderOut)
def cancel_order(order_id: UUID, body: CancelOrderIn, user: UserModel = Depends(trader),
                 db: Session = Depends(get_db)) -> OrderOut:
    """S14: cancel a confirmed order (reason required); stock goes back exactly once."""
    return order_services.cancel_order(db, user, order_id, body)


@router.get("/samples", response_model=Page[SampleOut])
def list_samples(
    status: SampleRequestStatus | None = None,
    listing_id: UUID | None = None,
    page: PageNo = 1,
    page_size: PageSize = DEFAULT_PAGE_SIZE,
    user: UserModel = Depends(trader),
    db: Session = Depends(get_db),
) -> Page[SampleOut]:
    """S15: buyers see their requests, farmers the requests on their listings."""
    return sample_services.list_samples(db, user.user_id, status=status, listing_id=listing_id,
                                        page=page, page_size=page_size)


@router.get("/samples/{sample_id}", response_model=SampleOut)
def read_sample(sample_id: UUID, user: UserModel = Depends(trader), db: Session = Depends(get_db)) -> SampleOut:
    """S16: one sample request."""
    return sample_services.get_sample(db, user.user_id, sample_id)
