"""Dashboard reads: the trade summary (S1), a buyer's activity on one listing (B2) and a
farmer's summary of one of their own listings (F3)."""

from __future__ import annotations

from uuid import UUID

from sqlalchemy import and_, func, select
from sqlalchemy.orm import Session

from src.models.models import (
    ChatMessage,
    Crop,
    Listing,
    NegotiationThread,
    Offer,
    Order,
    SampleRequest,
    ThreadParticipant,
)
from src.models.models import User as UserModel
from src.schemas.enums import (
    NegotiationThreadStatus,
    NegotiationThreadThreadType,
    OfferStatus,
    OrderStatus,
    SampleRequestStatus,
    UserRole,
)
from src.schemas.trade import ActivityOrder, FarmerListingSummary, ListingActivity, TradeSummary
from src.services.sample_services import OUTSTANDING, sample_views
from src.services.trade_common import (
    E_LISTING,
    LISTING_REF_COLUMNS,
    cover_photos,
    db_clock,
    listing_ref,
    not_found,
)

TRADE = NegotiationThreadThreadType.TRADE
# Same rule as the farmer dashboard's earnings: money counts once the delivery is done.
EARNED = (OrderStatus.DELIVERED, OrderStatus.COMPLETED)


def trade_summary(db: Session, me: UserModel) -> TradeSummary:
    mine = and_(ThreadParticipant.thread_id == NegotiationThread.thread_id, ThreadParticipant.user_id == me.user_id)
    offers_awaiting = db.execute(
        select(func.count())
        .select_from(Offer)
        .join(NegotiationThread, NegotiationThread.thread_id == Offer.thread_id)
        .join(ThreadParticipant, mine)
        .where(
            NegotiationThread.thread_type == TRADE,
            NegotiationThread.status == NegotiationThreadStatus.OPEN,
            Offer.status == OfferStatus.PENDING,
            Offer.expires_at > func.clock_timestamp(),
            Offer.proposed_by != me.user_id,
        )
    ).scalar_one()
    open_threads = db.execute(
        select(func.count())
        .select_from(NegotiationThread)
        .join(ThreadParticipant, mine)
        .where(NegotiationThread.thread_type == TRADE, NegotiationThread.status == NegotiationThreadStatus.OPEN)
    ).scalar_one()
    unread = db.execute(
        select(func.count())
        .select_from(ChatMessage)
        .join(NegotiationThread, NegotiationThread.thread_id == ChatMessage.thread_id)
        .join(ThreadParticipant, mine)
        .where(NegotiationThread.thread_type == TRADE, ChatMessage.sender_id != me.user_id,
               ChatMessage.read_at.is_(None))
    ).scalar_one()
    active_orders = db.execute(
        select(func.count()).select_from(Order).where(
            (Order.buyer_id == me.user_id) | (Order.farmer_id == me.user_id),
            Order.status.in_([OrderStatus.CONFIRMED, OrderStatus.AWAITING_DRIVER, OrderStatus.IN_TRANSIT]),
        )
    ).scalar_one()
    samples_awaiting = 0
    if getattr(me.role, "value", me.role) == UserRole.FARMER.value:
        samples_awaiting = db.execute(
            select(func.count()).select_from(SampleRequest)
            .join(Listing, Listing.listing_id == SampleRequest.listing_id)
            .where(Listing.farmer_id == me.user_id, SampleRequest.status == SampleRequestStatus.REQUESTED)
        ).scalar_one()
    return TradeSummary(
        offers_awaiting_me=offers_awaiting,
        open_threads=open_threads,
        unread_messages=unread,
        active_orders=active_orders,
        samples_awaiting_me=samples_awaiting,
    )


def my_listing_activity(db: Session, me: UserModel, listing_id: UUID) -> ListingActivity:
    """B2: answers for any listing that exists, so a buyer can find their history even
    after the listing sold out or was cancelled."""
    exists = db.execute(select(Listing.listing_id).where(Listing.listing_id == listing_id)).first()
    if exists is None:
        raise not_found(E_LISTING)
    open_thread_id = db.execute(
        select(NegotiationThread.thread_id).where(
            NegotiationThread.listing_id == listing_id,
            NegotiationThread.started_by == me.user_id,
            NegotiationThread.thread_type == TRADE,
            NegotiationThread.status == NegotiationThreadStatus.OPEN,
        )
    ).scalar_one_or_none()
    sample_id = db.execute(
        select(SampleRequest.sample_id).where(
            SampleRequest.listing_id == listing_id,
            SampleRequest.buyer_id == me.user_id,
            SampleRequest.status.in_(OUTSTANDING),
        )
    ).scalar_one_or_none()
    samples = sample_views(db, me.user_id, [sample_id]) if sample_id else []
    orders = db.execute(
        select(Order.order_id, Order.status, Order.confirmed_at)
        .where(Order.listing_id == listing_id, Order.buyer_id == me.user_id)
        .order_by(Order.confirmed_at.desc(), Order.order_id)
    ).all()
    return ListingActivity(
        open_thread_id=open_thread_id,
        outstanding_sample=samples[0] if samples else None,
        orders=[ActivityOrder(order_id=o.order_id, status=getattr(o.status, "value", o.status),
                              confirmed_at=o.confirmed_at) for o in orders],
    )


def farmer_listing_summary(db: Session, me: UserModel, listing_id: UUID) -> FarmerListingSummary:
    """F3: only the listing's own farmer; anyone else's listing answers 404 like a missing one.
    Cancelled, sold-out and expired listings still answer, so their history stays visible."""
    row = db.execute(
        select(*LISTING_REF_COLUMNS)
        .select_from(Listing)
        .join(Crop, Crop.crop_id == Listing.crop_id)
        .where(Listing.listing_id == listing_id, Listing.farmer_id == me.user_id)
    ).first()
    if row is None:
        raise not_found(E_LISTING)
    orders_count, earned = db.execute(
        select(
            func.count().filter(Order.status != OrderStatus.CANCELLED),
            func.coalesce(func.sum(Order.total_amount).filter(Order.status.in_(EARNED)), 0),
        ).where(Order.listing_id == listing_id)
    ).one()
    threads, open_threads = db.execute(
        select(
            func.count(),
            func.count().filter(NegotiationThread.status == NegotiationThreadStatus.OPEN),
        ).where(NegotiationThread.listing_id == listing_id, NegotiationThread.thread_type == TRADE)
    ).one()
    return FarmerListingSummary(
        listing_id=listing_id,
        listing=listing_ref(row, db_clock(db), cover_photos(db, [listing_id])),
        total_earned_bdt=earned,
        orders_count=orders_count,
        negotiations_count=threads,
        open_negotiations_count=open_threads,
    )
