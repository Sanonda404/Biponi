from datetime import date, datetime
from decimal import Decimal
from typing import Optional
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator

from src.schemas.enums import (
    ChatMessageMessageType,
    NegotiationThreadStatus,
    NegotiationThreadThreadType,
    OfferStatus,
    ThreadParticipantRoleInThread,
)
from src.schemas.order import Order


class NegotiationThreadCreate(BaseModel):
    """Payload to start a negotiation thread."""

    thread_type: NegotiationThreadThreadType
    started_by: Optional[UUID] = None  # Populated from current_user in router if omitted
    counterparty_id: Optional[UUID] = None  # Optional explicit counterparty (e.g. for transport)
    listing_id: Optional[UUID] = None
    order_id: Optional[UUID] = None
    status: Optional[NegotiationThreadStatus] = NegotiationThreadStatus.OPEN

    @model_validator(mode="after")
    def validate_target(self) -> "NegotiationThreadCreate":
        thread_val = (
            self.thread_type.value
            if hasattr(self.thread_type, "value")
            else str(self.thread_type)
        )
        if thread_val == "trade" and self.listing_id is None:
            raise ValueError("listing_id is required when thread_type is 'trade'.")
        if thread_val == "transport" and self.order_id is None:
            raise ValueError("order_id is required when thread_type is 'transport'.")
        return self


class NegotiationThread(BaseModel):
    """Row of `negotiation_threads` (PK: thread_id)."""

    model_config = ConfigDict(from_attributes=True)

    thread_id: UUID
    thread_type: NegotiationThreadThreadType
    listing_id: Optional[UUID] = None
    order_id: Optional[UUID] = None
    started_by: UUID
    status: Optional[NegotiationThreadStatus] = None
    created_at: Optional[datetime] = None


class ThreadParticipantCreate(BaseModel):
    """Payload to insert into `thread_participants`."""

    thread_id: UUID
    user_id: UUID
    role_in_thread: Optional[ThreadParticipantRoleInThread] = None


class ThreadParticipant(BaseModel):
    """Row of `thread_participants` (PK: thread_id, user_id)."""

    model_config = ConfigDict(from_attributes=True)

    thread_id: UUID
    user_id: UUID
    role_in_thread: Optional[ThreadParticipantRoleInThread] = None


class OfferCreate(BaseModel):
    """Payload to propose or counter an offer inside a thread."""

    thread_id: Optional[UUID] = None  # Can also be passed via path param in router
    proposed_by: Optional[UUID] = None  # Populated from current_user in router if omitted
    parent_offer_id: Optional[UUID] = None
    price_per_kg: Optional[Decimal] = Field(default=None, max_digits=10, decimal_places=2, ge=0)
    quantity_kg: Optional[Decimal] = Field(default=None, max_digits=10, decimal_places=2, gt=0)
    transport_fare: Optional[Decimal] = Field(default=None, max_digits=10, decimal_places=2, ge=0)
    delivery_terms: Optional[str] = None
    delivery_date: Optional[date] = None
    status: Optional[OfferStatus] = OfferStatus.PENDING
    expires_at: Optional[datetime] = None


class Offer(BaseModel):
    """Row of `offers` (PK: offer_id)."""

    model_config = ConfigDict(from_attributes=True)

    offer_id: UUID
    thread_id: UUID
    proposed_by: UUID
    parent_offer_id: Optional[UUID] = None
    price_per_kg: Optional[Decimal] = None
    quantity_kg: Optional[Decimal] = None
    transport_fare: Optional[Decimal] = None
    delivery_terms: Optional[str] = None
    delivery_date: Optional[date] = None
    status: Optional[OfferStatus] = None
    created_at: Optional[datetime] = None
    expires_at: Optional[datetime] = None


class ChatMessageCreate(BaseModel):
    """Payload to send a message in a negotiation thread."""

    thread_id: Optional[UUID] = None  # Can also be passed via path param in router
    sender_id: Optional[UUID] = None  # Populated from current_user in router if omitted
    message_type: Optional[ChatMessageMessageType] = None
    body: Optional[str] = None
    voice_url: Optional[str] = None
    offer_id: Optional[UUID] = None
    read_at: Optional[datetime] = None


class ChatMessage(BaseModel):
    """Row of `chat_messages` (PK: message_id)."""

    model_config = ConfigDict(from_attributes=True)

    message_id: UUID
    thread_id: UUID
    sender_id: UUID
    message_type: Optional[ChatMessageMessageType] = None
    body: Optional[str] = None
    voice_url: Optional[str] = None
    offer_id: Optional[UUID] = None
    sent_at: Optional[datetime] = None
    read_at: Optional[datetime] = None


class NegotiationThreadDetail(NegotiationThread):
    """Thread with participants, offer history, and chat messages."""

    participants: list[ThreadParticipant] = []
    offers: list[Offer] = []
    messages: list[ChatMessage] = []


class OfferAcceptResponse(BaseModel):
    """Returned when an offer is accepted and converted into a confirmed Order."""

    offer: Offer
    order: Order