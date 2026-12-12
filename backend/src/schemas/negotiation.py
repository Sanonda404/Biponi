from pydantic import BaseModel,Field
from uuid import UUID
from src.schemas.enums import(
    NegotiationThreadStatus,
    NegotiationThreadThreadType,
    ThreadParticipantRoleInThread,
    ChatMessageMessageType,
    OfferStatus
)
from decimal import Decimal
from datetime import datetime, date

class NegotiationThreadCreate(BaseModel):
    """Payload to insert into `negotiation_threads`."""
    thread_type: NegotiationThreadThreadType
    started_by: UUID
    listing_id: UUID | None = None
    order_id: UUID | None = None
    status: NegotiationThreadStatus | None = NegotiationThreadStatus.OPEN


class NegotiationThread(BaseModel):
    """Row of `negotiation_threads` (PK: thread_id)."""
    thread_id: UUID
    thread_type: NegotiationThreadThreadType
    listing_id: UUID | None = None
    order_id: UUID | None = None
    started_by: UUID
    status: NegotiationThreadStatus | None = None
    created_at: datetime | None = None

class ThreadParticipantCreate(BaseModel):
    """Payload to insert into `thread_participants`."""
    thread_id: UUID
    user_id: UUID
    role_in_thread: ThreadParticipantRoleInThread | None = None

class ThreadParticipant(BaseModel):
    """Row of `thread_participants` (PK: thread_id, user_id)."""
    thread_id: UUID
    user_id: UUID
    role_in_thread: ThreadParticipantRoleInThread | None = None

class OfferCreate(BaseModel):
    """Payload to insert into `offers`."""
    thread_id: UUID
    proposed_by: UUID
    parent_offer_id: UUID | None = None
    price_per_kg: Decimal | None = Field(None, max_digits=10, decimal_places=2, ge=0)
    quantity_kg: Decimal | None = Field(None, max_digits=10, decimal_places=2, gt=0)
    transport_fare: Decimal | None = Field(None, max_digits=10, decimal_places=2, ge=0)
    delivery_terms: str | None = None
    delivery_date: date | None = None
    status: OfferStatus | None = OfferStatus.PENDING
    expires_at: datetime | None = None
class Offer(BaseModel):
    """Row of `offers` (PK: offer_id)."""
    offer_id: UUID
    thread_id: UUID
    proposed_by: UUID
    parent_offer_id: UUID | None = None
    price_per_kg: Decimal | None = None
    quantity_kg: Decimal | None = None
    transport_fare: Decimal | None = None
    delivery_terms: str | None = None
    delivery_date: date | None = None
    status: OfferStatus | None = None
    created_at: datetime | None = None
    expires_at: datetime | None = None

class ChatMessageCreate(BaseModel):
    """Payload to insert into `chat_messages`."""
    thread_id: UUID
    sender_id: UUID
    message_type: ChatMessageMessageType | None = None
    body: str | None = None
    voice_url: str | None = None
    offer_id: UUID | None = None
    read_at: datetime | None = None


class ChatMessage(BaseModel):
    """Row of `chat_messages` (PK: message_id)."""
    message_id: UUID
    thread_id: UUID
    sender_id: UUID
    message_type: ChatMessageMessageType | None = None
    body: str | None = None
    voice_url: str | None = None
    offer_id: UUID | None = None
    sent_at: datetime | None = None
    read_at: datetime | None = None
