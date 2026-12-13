from datetime import datetime, timezone
from decimal import Decimal
from typing import Optional
from uuid import UUID

from fastapi import HTTPException, status
from sqlalchemy import and_, or_, select
from sqlalchemy.orm import Session
from enum import Enum

from src.models.models import (
    ChatMessage as ChatMessageModel,
    Listing,
    NegotiationThread as NegotiationThreadModel,
    Offer as OfferModel,
    Order as OrderModel,
    ThreadParticipant as ThreadParticipantModel,
)
from src.schemas.enums import (
    ListingStatus,
    NegotiationThreadStatus,
    NegotiationThreadThreadType,
    OfferStatus,
    OrderStatus,
    ThreadParticipantRoleInThread,
)
from src.schemas.negotiation import (
    ChatMessage,
    ChatMessageCreate,
    NegotiationThread,
    NegotiationThreadCreate,
    NegotiationThreadDetail,
    Offer,
    OfferAcceptResponse,
    OfferCreate,
    ThreadParticipant,
)
from src.schemas.order import Order

ZERO = Decimal("0.00")


def _enum_str(value: Enum | None) -> str:
    if value is None:
        return ""
    return value.value.lower() if hasattr(value, "value") else str(value).lower()


def _resolve_enum_member(enum_cls, candidates: tuple[str, ...], fallback_val: str):
    for name in candidates:
        if hasattr(enum_cls, name):
            return getattr(enum_cls, name)
    for member in enum_cls:
        if _enum_str(member) == fallback_val.lower():
            return member
    return fallback_val


from enum import Enum
from typing import Optional, TypeVar
from sqlalchemy import ColumnElement, true

EnumT = TypeVar("EnumT", bound=Enum)


def _get_enum_member(
    enum_cls: type[EnumT],
    candidates: tuple[str, ...],
    fallback_value: Optional[str] = None,
) -> Optional[EnumT]:
    for name in candidates:
        if name in enum_cls.__members__:
            return enum_cls.__members__[name]

    if fallback_value is not None:
        target = fallback_value.lower()
        for member in enum_cls:
            member_val = (
                member.value.lower()
                if isinstance(member.value, str)
                else str(member.value).lower()
            )
            if member_val == target:
                return member

    return None


def _eq_enum_if_present(
    column: object,
    enum_cls: type[EnumT],
    candidates: tuple[str, ...],
    fallback_value: Optional[str] = None,
) -> ColumnElement[bool]:
    member = _get_enum_member(enum_cls, candidates, fallback_value)
    if member is None:
        return true()
    expr = column == member
    return expr  # type: ignore[return-value]


def _resolve_superseded_offer_status() -> Optional[OfferStatus]:
    return _get_enum_member(
        OfferStatus,
        ("COUNTERED", "SUPERSEDED", "WITHDRAWN", "REJECTED"),
        "rejected",
    )


def _resolve_closed_thread_status() -> Optional[NegotiationThreadStatus]:
    return _get_enum_member(
        NegotiationThreadStatus,
        ("ACCEPTED", "COMPLETED", "SETTLED", "CLOSED"),
        "closed",
    )


def _resolve_sold_out_status() -> Optional[ListingStatus]:
    return _get_enum_member(
        ListingStatus,
        ("SOLD_OUT", "SOLD", "DEPLETED"),
        "sold",
    )


def _resolve_participant_role(role_name: str) -> Optional[ThreadParticipantRoleInThread]:
    return _get_enum_member(
        ThreadParticipantRoleInThread,
        (role_name.upper(),),
        role_name.lower(),
    )


def _require_participant(db: Session, thread_id: UUID, user_id: UUID) -> None:
    participant = db.scalar(
        select(ThreadParticipantModel).where(
            ThreadParticipantModel.thread_id == thread_id,
            ThreadParticipantModel.user_id == user_id,
        )
    )
    if participant is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You are not a participant in this negotiation thread.",
        )


def _ensure_participant(
    db: Session,
    thread_id: UUID,
    user_id: UUID,
    role: Optional[ThreadParticipantRoleInThread] = None,
) -> None:
    existing = db.scalar(
        select(ThreadParticipantModel).where(
            ThreadParticipantModel.thread_id == thread_id,
            ThreadParticipantModel.user_id == user_id,
        )
    )
    if existing is None:
        db.add(
            ThreadParticipantModel(
                thread_id=thread_id,
                user_id=user_id,
                role_in_thread=role,
            )
        )


def create_or_get_thread(
    payload: NegotiationThreadCreate,
    db: Session,
    *,
    actor_id: Optional[UUID] = None,
) -> NegotiationThread:
    """Create a trade or transport negotiation thread (or return an existing open trade thread)."""
    starter_id = actor_id or payload.started_by
    if starter_id is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="started_by is required.",
        )

    thread_type_str = _enum_str(payload.thread_type)
    participants_to_add: list[tuple[UUID, Optional[ThreadParticipantRoleInThread]]] = []

    if thread_type_str == "trade":
        if payload.listing_id is None:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="listing_id is required for trade negotiation threads.",
            )

        listing = db.scalar(select(Listing).where(Listing.listing_id == payload.listing_id))
        if listing is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Listing {payload.listing_id} not found.",
            )

        if listing.farmer_id == starter_id:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Listing owner cannot start a buyer trade thread on their own listing.",
            )

        # Reuse an existing open trade thread between this starter and listing if present
        existing_thread = db.scalar(
            select(NegotiationThreadModel).where(
                _eq_enum_if_present(
                    NegotiationThreadModel.thread_type,
                    NegotiationThreadThreadType,
                    ("TRADE",),
                    "trade",
                ),
                NegotiationThreadModel.listing_id == payload.listing_id,
                NegotiationThreadModel.started_by == starter_id,
                _eq_enum_if_present(
                    NegotiationThreadModel.status,
                    NegotiationThreadStatus,
                    ("OPEN",),
                    "open",
                ),
            )
        )
        if existing_thread is not None:
            return NegotiationThread.model_validate(existing_thread)

        participants_to_add.append((starter_id, _resolve_participant_role("buyer")))
        participants_to_add.append((listing.farmer_id, _resolve_participant_role("farmer")))

    elif thread_type_str == "transport":
        if payload.order_id is None:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="order_id is required for transport negotiation threads.",
            )

        order = db.scalar(select(OrderModel).where(OrderModel.order_id == payload.order_id))
        if order is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Order {payload.order_id} not found.",
            )

        participants_to_add.append((starter_id, None))
        if payload.counterparty_id and payload.counterparty_id != starter_id:
            participants_to_add.append((payload.counterparty_id, None))
        else:
            if order.farmer_id != starter_id:
                participants_to_add.append((order.farmer_id, _resolve_participant_role("farmer")))
            if order.buyer_id != starter_id:
                participants_to_add.append((order.buyer_id, _resolve_participant_role("buyer")))
    else:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Unsupported thread_type: {payload.thread_type}",
        )

    thread = NegotiationThreadModel(
        thread_type=payload.thread_type,
        listing_id=payload.listing_id,
        order_id=payload.order_id,
        started_by=starter_id,
        status=payload.status or NegotiationThreadStatus.OPEN,
    )
    db.add(thread)
    db.flush()

    for uid, role in participants_to_add:
        _ensure_participant(db, thread.thread_id, uid, role)

    db.commit()
    db.refresh(thread)
    return NegotiationThread.model_validate(thread)


def list_user_threads(
    db: Session,
    *,
    user_id: UUID,
    thread_status: Optional[NegotiationThreadStatus] = None,
) -> list[NegotiationThread]:
    """List negotiation threads where user_id is a participant."""
    stmt = (
        select(NegotiationThreadModel)
        .join(
            ThreadParticipantModel,
            ThreadParticipantModel.thread_id == NegotiationThreadModel.thread_id,
        )
        .where(ThreadParticipantModel.user_id == user_id)
    )
    if thread_status is not None:
        stmt = stmt.where(NegotiationThreadModel.status == thread_status)

    stmt = stmt.order_by(NegotiationThreadModel.created_at.desc().nullslast())
    threads = db.scalars(stmt).all()
    return [NegotiationThread.model_validate(t) for t in threads]


def get_thread_detail(
    thread_id: UUID,
    user_id: UUID,
    db: Session,
) -> NegotiationThreadDetail:
    """Fetch a thread along with its participants, offers, and messages."""
    thread = db.scalar(
        select(NegotiationThreadModel).where(NegotiationThreadModel.thread_id == thread_id)
    )
    if thread is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Negotiation thread {thread_id} not found.",
        )

    _require_participant(db, thread_id, user_id)

    participants = db.scalars(
        select(ThreadParticipantModel).where(ThreadParticipantModel.thread_id == thread_id)
    ).all()

    offers = db.scalars(
        select(OfferModel)
        .where(OfferModel.thread_id == thread_id)
        .order_by(OfferModel.created_at.asc().nullslast())
    ).all()

    messages = db.scalars(
        select(ChatMessageModel)
        .where(ChatMessageModel.thread_id == thread_id)
        .order_by(ChatMessageModel.sent_at.asc().nullslast())
    ).all()

    return NegotiationThreadDetail(
        thread_id=thread.thread_id,
        thread_type=thread.thread_type,
        listing_id=thread.listing_id,
        order_id=thread.order_id,
        started_by=thread.started_by,
        status=thread.status,
        created_at=thread.created_at,
        participants=[ThreadParticipant.model_validate(p) for p in participants],
        offers=[Offer.model_validate(o) for o in offers],
        messages=[ChatMessage.model_validate(m) for m in messages],
    )


def propose_offer(
    thread_id: UUID,
    payload: OfferCreate,
    db: Session,
    *,
    proposed_by: Optional[UUID] = None,
) -> Offer:
    """Create a new offer or counter-offer in an open thread."""
    proposer_id = proposed_by or payload.proposed_by
    if proposer_id is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="proposed_by is required.",
        )

    thread = db.scalar(
        select(NegotiationThreadModel)
        .where(NegotiationThreadModel.thread_id == thread_id)
        .with_for_update()
    )
    if thread is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Negotiation thread {thread_id} not found.",
        )

    _require_participant(db, thread_id, proposer_id)

    if _enum_str(thread.status) != "open":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Cannot send offers in a closed or settled thread.",
        )

    if payload.price_per_kg is None or payload.price_per_kg < ZERO:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="price_per_kg must be >= 0.",
        )
    if payload.quantity_kg is None or payload.quantity_kg <= ZERO:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="quantity_kg must be > 0.",
        )

    # Mark any previous pending offers in this thread as superseded/countered
    prior_pending_offers = db.scalars(
        select(OfferModel).where(
            OfferModel.thread_id == thread_id,
            OfferModel.status == OfferStatus.PENDING,
        )
    ).all()
    superseded_status = _resolve_superseded_offer_status()
    for prior in prior_pending_offers:
        prior.status = superseded_status

    offer = OfferModel(
        thread_id=thread_id,
        proposed_by=proposer_id,
        parent_offer_id=payload.parent_offer_id,
        price_per_kg=payload.price_per_kg,
        quantity_kg=payload.quantity_kg,
        transport_fare=payload.transport_fare if payload.transport_fare is not None else ZERO,
        delivery_terms=payload.delivery_terms,
        delivery_date=payload.delivery_date,
        status=OfferStatus.PENDING,
        expires_at=payload.expires_at,
    )
    db.add(offer)
    db.commit()
    db.refresh(offer)
    return Offer.model_validate(offer)


def accept_offer(
    offer_id: UUID,
    actor_id: UUID,
    db: Session,
    *,
    delivery_address: Optional[str] = None,
) -> OfferAcceptResponse:
    """Accept a pending trade offer, lock listing stock, and create a confirmed Order."""
    offer = db.scalar(
        select(OfferModel)
        .where(OfferModel.offer_id == offer_id)
        .with_for_update()
    )
    if offer is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Offer {offer_id} not found.",
        )

    thread = db.scalar(
        select(NegotiationThreadModel)
        .where(NegotiationThreadModel.thread_id == offer.thread_id)
        .with_for_update()
    )
    if thread is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Parent negotiation thread not found.",
        )

    _require_participant(db, thread.thread_id, actor_id)

    if _enum_str(thread.status) != "open":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Negotiation thread is no longer open.",
        )

    if _enum_str(offer.status) != "pending":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Offer is not pending (current status: {_enum_str(offer.status)}).",
        )

    if offer.proposed_by == actor_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="You cannot accept an offer that you proposed yourself.",
        )

    if offer.expires_at is not None and offer.expires_at <= datetime.now(timezone.utc):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This offer has expired.",
        )

    if _enum_str(thread.thread_type) != "trade" or thread.listing_id is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Only trade offers tied to a listing can be accepted into an order.",
        )

    # Lock listing and verify stock
    listing = db.scalar(
        select(Listing)
        .where(Listing.listing_id == thread.listing_id)
        .with_for_update()
    )
    if listing is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Associated listing not found.",
        )

    if _enum_str(listing.status) != "active":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Listing is no longer active.",
        )

    agreed_qty = offer.quantity_kg or ZERO
    agreed_price = offer.price_per_kg if offer.price_per_kg is not None else listing.asking_price_per_kg
    if agreed_qty <= ZERO or agreed_price is None or agreed_price < ZERO:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Offer has invalid quantity or price.",
        )

    current_available = listing.available_qty_kg if listing.available_qty_kg is not None else ZERO
    if agreed_qty > current_available:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Insufficient listing stock ({current_available} kg available) for {agreed_qty} kg offer.",
        )

    # Determine buyer and farmer for the order
    buyer_id = actor_id if listing.farmer_id == offer.proposed_by else offer.proposed_by
    if buyer_id == listing.farmer_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Buyer and farmer cannot be the same user.",
        )

    # Decrement stock and mark depleted if 0
    remaining_qty = (current_available - agreed_qty).quantize(Decimal("0.01"))
    listing.available_qty_kg = remaining_qty
    if remaining_qty == ZERO:
        listing.status = _resolve_sold_out_status()

    # Accept this offer, decline/supersede other pending offers, and settle thread
    offer.status = OfferStatus.ACCEPTED
    other_pending = db.scalars(
        select(OfferModel).where(
            OfferModel.thread_id == thread.thread_id,
            OfferModel.offer_id != offer.offer_id,
            OfferModel.status == OfferStatus.PENDING,
        )
    ).all()
    superseded_status = _resolve_superseded_offer_status()
    for other in other_pending:
        other.status = superseded_status

    thread.status = _resolve_closed_thread_status()

    total_amount = (agreed_qty * agreed_price).quantize(Decimal("0.01"))
    new_order = OrderModel(
        listing_id=listing.listing_id,
        farmer_id=listing.farmer_id,
        buyer_id=buyer_id,
        accepted_offer_id=offer.offer_id,
        quantity_kg=agreed_qty,
        price_per_kg=agreed_price,
        total_amount=total_amount,
        delivery_address=delivery_address or offer.delivery_terms,
        status=OrderStatus.CONFIRMED,
        confirmed_at=datetime.now(timezone.utc),
    )
    db.add(new_order)
    db.commit()
    db.refresh(offer)
    db.refresh(new_order)

    return OfferAcceptResponse(
        offer=Offer.model_validate(offer),
        order=Order.model_validate(new_order),
    )


def reject_offer(
    offer_id: UUID,
    actor_id: UUID,
    db: Session,
) -> Offer:
    """Reject a pending offer."""
    offer = db.scalar(
        select(OfferModel)
        .where(OfferModel.offer_id == offer_id)
        .with_for_update()
    )
    if offer is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Offer {offer_id} not found.",
        )

    _require_participant(db, offer.thread_id, actor_id)

    if _enum_str(offer.status) != "pending":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Cannot reject offer with status '{_enum_str(offer.status)}'.",
        )

    offer.status = OfferStatus.REJECTED
    db.commit()
    db.refresh(offer)
    return Offer.model_validate(offer)


def send_message(
    thread_id: UUID,
    payload: ChatMessageCreate,
    db: Session,
    *,
    sender_id: Optional[UUID] = None,
) -> ChatMessage:
    """Send a chat message (text, voice, or offer note) inside a negotiation thread."""
    actual_sender_id = sender_id or payload.sender_id
    if actual_sender_id is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="sender_id is required.",
        )

    thread = db.scalar(
        select(NegotiationThreadModel).where(NegotiationThreadModel.thread_id == thread_id)
    )
    if thread is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Negotiation thread {thread_id} not found.",
        )

    _require_participant(db, thread_id, actual_sender_id)

    if not (payload.body and payload.body.strip()) and not payload.voice_url and payload.offer_id is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Message must include body text, voice_url, or offer_id.",
        )

    msg = ChatMessageModel(
        thread_id=thread_id,
        sender_id=actual_sender_id,
        message_type=payload.message_type,
        body=payload.body.strip() if payload.body else None,
        voice_url=payload.voice_url,
        offer_id=payload.offer_id,
        sent_at=datetime.now(timezone.utc),
    )
    db.add(msg)
    db.commit()
    db.refresh(msg)
    return ChatMessage.model_validate(msg)


def list_messages(
    thread_id: UUID,
    user_id: UUID,
    db: Session,
) -> list[ChatMessage]:
    """List messages in a negotiation thread for an authorized participant."""
    thread = db.scalar(
        select(NegotiationThreadModel).where(NegotiationThreadModel.thread_id == thread_id)
    )
    if thread is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Negotiation thread {thread_id} not found.",
        )

    _require_participant(db, thread_id, user_id)

    messages = db.scalars(
        select(ChatMessageModel)
        .where(ChatMessageModel.thread_id == thread_id)
        .order_by(ChatMessageModel.sent_at.asc().nullslast())
    ).all()
    return [ChatMessage.model_validate(m) for m in messages]