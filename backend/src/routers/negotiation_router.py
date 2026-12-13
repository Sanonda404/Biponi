from typing import Optional
from uuid import UUID

from fastapi import APIRouter, Body, Depends, Query, status
from sqlalchemy.orm import Session

from src.core.database import get_db
from src.models.models import User
from src.schemas.enums import NegotiationThreadStatus
from src.core.security import get_current_user
from src.schemas.negotiation import (
    ChatMessage,
    ChatMessageCreate,
    NegotiationThread,
    NegotiationThreadCreate,
    NegotiationThreadDetail,
    Offer,
    OfferAcceptResponse,
    OfferCreate,
)
from src.services.negotiation_services import (
    accept_offer,
    create_or_get_thread,
    get_thread_detail,
    list_messages,
    list_user_threads,
    propose_offer,
    reject_offer,
    send_message,
)

router = APIRouter(prefix="/api/negotiations", tags=["negotiations"])


@router.get("/threads", response_model=list[NegotiationThread])
def get_my_threads(
    thread_status: Optional[NegotiationThreadStatus] = Query(default=None, alias="status"),
    current_user: User = Depends(get_current_user),  # replace with your auth dependency
    db: Session = Depends(get_db),
) -> list[NegotiationThread]:
    """List negotiation threads for the authenticated user."""
    return list_user_threads(db, user_id=current_user.user_id, thread_status=thread_status)


@router.post("/threads", response_model=NegotiationThread, status_code=status.HTTP_201_CREATED)
def start_thread(
    payload: NegotiationThreadCreate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> NegotiationThread:
    """Start or fetch a negotiation thread."""
    return create_or_get_thread(payload, db, actor_id=current_user.user_id)


@router.get("/threads/{thread_id}", response_model=NegotiationThreadDetail)
def read_thread_detail(
    thread_id: UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> NegotiationThreadDetail:
    """Get full details (participants, offers, chat messages) for a thread."""
    return get_thread_detail(thread_id, current_user.user_id, db)


@router.post("/threads/{thread_id}/offers", response_model=Offer, status_code=status.HTTP_201_CREATED)
def create_offer_in_thread(
    thread_id: UUID,
    payload: OfferCreate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Offer:
    """Propose or counter an offer inside a negotiation thread."""
    return propose_offer(thread_id, payload, db, proposed_by=current_user.user_id)


@router.post("/offers/{offer_id}/accept", response_model=OfferAcceptResponse)
def accept_offer_route(
    offer_id: UUID,
    delivery_address: Optional[str] = Body(default=None, embed=True),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> OfferAcceptResponse:
    """Accept a pending offer and create a confirmed Order."""
    return accept_offer(offer_id, current_user.user_id, db, delivery_address=delivery_address)


@router.post("/offers/{offer_id}/reject", response_model=Offer)
def reject_offer_route(
    offer_id: UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Offer:
    """Reject a pending offer."""
    return reject_offer(offer_id, current_user.user_id, db)


@router.get("/threads/{thread_id}/messages", response_model=list[ChatMessage])
def get_thread_messages(
    thread_id: UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[ChatMessage]:
    """Get messages in a negotiation thread."""
    return list_messages(thread_id, current_user.user_id, db)


@router.post(
    "/threads/{thread_id}/messages",
    response_model=ChatMessage,
    status_code=status.HTTP_201_CREATED,
)
def post_thread_message(
    thread_id: UUID,
    payload: ChatMessageCreate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ChatMessage:
    """Post a message in a negotiation thread."""
    return send_message(thread_id, payload, db, sender_id=current_user.user_id)