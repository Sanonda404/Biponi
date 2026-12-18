"""Shared building blocks for the Milestone 3 trade services.

Transaction rules (see the Milestone 3 spec, A7):
  * one request = one transaction, committed once by write_transaction();
  * locks are taken in a fixed order: listing -> thread -> offer -> order -> sample, with
    SELECT ... FOR UPDATE on one table at a time;
  * SET LOCAL lock_timeout = '5s'; a timeout or deadlock answers 503 (E-BUSY);
  * every status or stock change is a conditional UPDATE whose row count is checked;
  * times that order events or decide expiry come from clock_timestamp(), read after the
    locks are held;
  * the partial unique indexes from migration 002 are backstops: a violation maps to the
    same 409 the service logic would have returned.
"""

from __future__ import annotations

import json
from contextlib import contextmanager
from datetime import date, datetime, timedelta
from decimal import Decimal
from typing import Any, Iterator
from uuid import UUID

from fastapi import HTTPException, status
from sqlalchemy import Date, and_, case, cast, func, or_, select, update
from sqlalchemy.exc import IntegrityError, OperationalError
from sqlalchemy.orm import Session

from src.models.models import ChatMessage, Crop, Listing, Offer
from src.models.models import User as UserModel
from src.schemas.enums import (
    ChatMessageMessageType,
    ListingStatus,
    OfferStatus,
    SellingUnit,
    UserRole,
)
from src.schemas.marketplace import CropSummary
from src.schemas.trade import OFFER_LIFETIME_HOURS, ListingRef, Party
from src.services.listing_services import LISTING_NOT_FOUND, _cover_photo, _media_for
from src.services.reputation_brief import reputation_brief

# Roles that take part in trade in Milestone 3. Drivers, agents and admins get 403.
TRADE_ROLES = (UserRole.BUYER, UserRole.FARMER)

# ---------------------------------------------------------------------------
# error catalogue (exact strings; both UIs may match them)
# ---------------------------------------------------------------------------
E_LISTING = LISTING_NOT_FOUND  # "This listing was not found or is no longer available."
E_THREAD = "This negotiation was not found."
E_OFFER = "This offer was not found."
E_ORDER = "This order was not found."
E_SAMPLE = "This sample request was not found."
E_OWN_OFFER = "You cannot answer your own offer."
E_NOT_YOUR_OFFER = "Only the person who made this offer can withdraw it."
E_UNAVAILABLE = "This listing is no longer available."
E_STOCK = "Only {n} kg is still available."
E_STOCK_PIECES = "Only {n} pieces are still available."
E_WHOLE_PIECES = "This crop is sold by the piece: use a whole number."
E_SAMPLE_PIECES = "A sample can be 1 to 5 whole pieces."
E_THREAD_EXISTS = "You already have an open negotiation for this listing."
E_STALE = "A newer offer exists. Refresh to see it."
E_OFFER_ANSWERED = "This offer has already been answered."
E_OFFER_EXPIRED = "This offer has expired."
E_THREAD_CLOSED = "This negotiation is no longer open."
E_NOT_CANCELLABLE = "This order can no longer be cancelled."
E_SAMPLE_EXISTS = "You already have a sample request for this listing."
E_SAMPLE_ANSWERED = "This sample request has already been answered."
E_ADDRESS = "Add a delivery address in Account settings first."
E_BUSY = "The system is busy. Please try again."
E_DELIVERY_DATE = "Choose a delivery date between today and 90 days from now."
E_CROP = "Choose a crop from the list."
E_UNION = "Choose a valid union."
E_LISTING_CLOSED = "This listing can no longer be changed."
E_LISTING_DATES = "The end date must be in the future."
E_LISTING_EMPTY = "The available quantity must be more than 0 kg."

# A unique-index violation means a competing request won the race: same answer as the
# service check it backs up.
UNIQUE_GUARDS = {
    "ux_threads_one_open_trade_per_buyer": E_THREAD_EXISTS,
    "ux_offers_one_pending_per_thread": E_STALE,
    "ux_orders_one_per_accepted_offer": E_OFFER_ANSWERED,
    "ux_sample_requests_one_outstanding": E_SAMPLE_EXISTS,
    # migration 009 (payments)
    "ux_order_payments_one_live": "A payment for this order is already in progress.",
    "uq_order_payments_idempotency_key": "This request was already used for a different payment.",
    "ux_refunds_one_open_per_payment": "A refund for this payment is already in progress.",
    "ux_payout_requests_one_open": "You already have a withdrawal in progress.",
    "uq_payout_requests_idempotency_key": "This request was already used for a different withdrawal.",
}


def not_found(detail: str) -> HTTPException:
    return HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=detail)


def conflict(detail: str) -> HTTPException:
    return HTTPException(status_code=status.HTTP_409_CONFLICT, detail=detail)


def forbidden(detail: str) -> HTTPException:
    return HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=detail)


def invalid(detail: str) -> HTTPException:
    return HTTPException(status_code=422, detail=detail)  # Unprocessable Content


def unit_of(row: Any) -> str:
    """The listing's selling unit ('kg' for rows read before migration 003 or without the column)."""
    return _status_value(getattr(row, "selling_unit", None)) or SellingUnit.KG.value


def stock_conflict(available: Decimal, unit: str = SellingUnit.KG.value) -> HTTPException:
    template = E_STOCK_PIECES if unit == SellingUnit.PIECE.value else E_STOCK
    return conflict(template.format(n=format_kg(available)))


def is_whole(value: Decimal) -> bool:
    return value == value.to_integral_value()


def check_unit_quantity(quantity: Decimal | None, unit: str) -> None:
    """Quantities of a piece listing (stock, offers, orders) are whole numbers."""
    if quantity is not None and unit == SellingUnit.PIECE.value and not is_whole(quantity):
        raise invalid(E_WHOLE_PIECES)


def format_kg(value: Decimal) -> str:
    text = f"{value:.2f}"
    return text[:-3] if text.endswith(".00") else text


class CommitThenRaise(Exception):
    """Raised inside write_transaction() to keep the work done so far, then answer with `error`.

    Used when finding an overdue offer: its expiry is recorded, then the caller gets 409.
    """

    def __init__(self, error: HTTPException):
        super().__init__(error.detail)
        self.error = error


def _sqlstate(exc: Exception) -> str | None:
    orig = getattr(exc, "orig", None)
    return getattr(orig, "sqlstate", None) or getattr(orig, "pgcode", None)


def _constraint(exc: IntegrityError) -> str | None:
    diag = getattr(getattr(exc, "orig", None), "diag", None)
    return getattr(diag, "constraint_name", None)


@contextmanager
def write_transaction(db: Session) -> Iterator[None]:
    """One request, one transaction: commit on success, roll back on any error."""
    try:
        db.execute(select(func.set_config("lock_timeout", "5s", True)))  # = SET LOCAL
        yield
        db.commit()
    except CommitThenRaise as exc:
        db.commit()
        raise exc.error from None
    except HTTPException:
        db.rollback()
        raise
    except IntegrityError as exc:
        db.rollback()
        detail = UNIQUE_GUARDS.get(_constraint(exc) or "")
        if detail is not None:
            raise conflict(detail) from None
        raise
    except OperationalError as exc:
        db.rollback()
        if _sqlstate(exc) in {"55P03", "40P01", "40001"}:  # lock timeout, deadlock, serialization
            raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=E_BUSY) from None
        raise
    except BaseException:
        db.rollback()
        raise


def db_clock(db: Session) -> datetime:
    """The database's clock_timestamp() (never the app server's clock)."""
    return db.execute(select(func.clock_timestamp())).scalar_one()


def dhaka_today(db: Session) -> date:
    """Today's date in Bangladesh, from the database clock."""
    return db.execute(select(cast(func.timezone("Asia/Dhaka", func.clock_timestamp()), Date))).scalar_one()


def check_delivery_date(db: Session, delivery_date: date | None) -> None:
    if delivery_date is None:
        return
    today = dhaka_today(db)
    if not today <= delivery_date <= today + timedelta(days=90):
        raise invalid(E_DELIVERY_DATE)


def offer_expiry():
    return func.clock_timestamp() + timedelta(hours=OFFER_LIFETIME_HOURS)


# ---------------------------------------------------------------------------
# listings
# ---------------------------------------------------------------------------
def listing_available(model: Any = Listing):
    """Buyable right now: active, stock left, not past its end date (database clock)."""
    return and_(
        model.status == ListingStatus.ACTIVE,
        model.available_qty_kg > 0,
        or_(model.expires_at.is_(None), model.expires_at > func.clock_timestamp()),
    )


def is_listing_available(row: Any, now: datetime) -> bool:
    return (
        _status_value(row.listing_status) == ListingStatus.ACTIVE.value
        and row.available_qty_kg is not None
        and row.available_qty_kg > 0
        and (row.listing_expires_at is None or row.listing_expires_at > now)
    )


def effective_listing_status(row: Any, now: datetime) -> str:
    value = _status_value(row.listing_status) or ListingStatus.ACTIVE.value
    if value == ListingStatus.ACTIVE.value and row.listing_expires_at is not None and row.listing_expires_at <= now:
        return ListingStatus.EXPIRED.value
    return value


def _status_value(value: Any) -> str | None:
    return getattr(value, "value", value)


# Columns every trade read needs to build a ListingRef; join Listing and Crop.
LISTING_REF_COLUMNS = (
    Listing.listing_id,
    Listing.farmer_id.label("listing_farmer_id"),
    Listing.asking_price_per_kg,
    Listing.available_qty_kg,
    Listing.status.label("listing_status"),
    Listing.expires_at.label("listing_expires_at"),
    Listing.selling_unit,
    Crop.crop_id,
    Crop.name_en.label("crop_name_en"),
    Crop.name_bn.label("crop_name_bn"),
    Crop.category.label("crop_category"),
    Crop.default_unit.label("crop_unit"),
)


def crop_summary(row: Any) -> CropSummary:
    return CropSummary(
        crop_id=row.crop_id,
        name_en=row.crop_name_en,
        name_bn=row.crop_name_bn,
        category=row.crop_category,
        default_unit=row.crop_unit,
    )


def listing_ref(row: Any, now: datetime, photos: dict[UUID, str | None]) -> ListingRef:
    return ListingRef(
        listing_id=row.listing_id,
        crop=crop_summary(row),
        asking_price_per_kg=row.asking_price_per_kg,
        available_qty_kg=row.available_qty_kg,
        selling_unit=row.selling_unit,
        status=effective_listing_status(row, now),
        is_available=is_listing_available(row, now),
        photo_url=photos.get(row.listing_id),
    )


def cover_photos(db: Session, listing_ids: list[UUID]) -> dict[UUID, str | None]:
    media = _media_for(db, list(dict.fromkeys(listing_ids)))
    return {listing_id: _cover_photo(items) for listing_id, items in media.items()}


# ---------------------------------------------------------------------------
# people
# ---------------------------------------------------------------------------
def parties(db: Session, user_ids: list[UUID]) -> dict[UUID, Party]:
    """Public profile of each user: never phone, Firebase UID or user_id."""
    ids = list(dict.fromkeys(i for i in user_ids if i is not None))
    if not ids:
        return {}
    rows = db.execute(
        select(UserModel.user_id, UserModel.full_name, UserModel.is_verified, UserModel.avg_rating, UserModel.role)
        .where(UserModel.user_id.in_(ids))
    ).all()
    brief = reputation_brief(db, ids)  # Milestone 7: review count and community badges
    farmers = [row.user_id for row in rows if getattr(row.role, "value", row.role) == "farmer"]
    sellers = _seller_identities(db, farmers)  # migration 017: individual farmer or registered farm
    return {
        row.user_id: Party(full_name=row.full_name, is_verified=bool(row.is_verified), avg_rating=row.avg_rating,
                           review_count=brief[row.user_id][0], community_badges=brief[row.user_id][1],
                           **sellers.get(row.user_id, {}))
        for row in rows
    }


def _seller_identities(db: Session, ids: list[UUID]) -> dict[UUID, dict]:
    from src.services.verification_services import seller_identities

    return seller_identities(db, ids)


# ---------------------------------------------------------------------------
# offers and events
# ---------------------------------------------------------------------------
def effective_offer_status():
    """Offer status as of now: a pending offer past its expiry reads as expired."""
    return case(
        (and_(Offer.status == OfferStatus.PENDING, Offer.expires_at <= func.clock_timestamp()), OfferStatus.EXPIRED.value),
        else_=Offer.status,
    )


def event_body(kind: str, by: str | None, *, reason: str | None = None, order_id: UUID | None = None) -> str:
    payload: dict[str, Any] = {"kind": kind, "by": by}
    if reason:
        payload["reason"] = reason
    if order_id is not None:
        payload["order_id"] = str(order_id)
    return json.dumps(payload, ensure_ascii=False, separators=(",", ":"))


def add_event(
    db: Session,
    *,
    thread_id: UUID,
    sender_id: UUID,
    kind: str,
    by: str | None,
    offer_id: UUID | None = None,
    reason: str | None = None,
    order_id: UUID | None = None,
    system: bool = False,
) -> None:
    """Record an offer event or system event in the thread's history."""
    db.execute(
        ChatMessage.__table__.insert().values(
            thread_id=thread_id,
            sender_id=sender_id,
            message_type=(ChatMessageMessageType.SYSTEM if system else ChatMessageMessageType.OFFER_EVENT).value,
            body=event_body(kind, by, reason=reason, order_id=order_id),
            offer_id=offer_id,
            sent_at=func.clock_timestamp(),
        )
    )


def expire_overdue(db: Session, thread_id: UUID, roles: dict[UUID, str]) -> list[UUID]:
    """Mark the thread's overdue pending offer expired and record it. Caller holds the thread lock."""
    rows = db.execute(
        update(Offer)
        .where(
            Offer.thread_id == thread_id,
            Offer.status == OfferStatus.PENDING,
            Offer.expires_at <= func.clock_timestamp(),
        )
        .values(status=OfferStatus.EXPIRED)
        .returning(Offer.offer_id, Offer.proposed_by)
        .execution_options(synchronize_session=False)
    ).all()
    for row in rows:
        add_event(db, thread_id=thread_id, sender_id=row.proposed_by, kind="offer_expired",
                  by=roles.get(row.proposed_by), offer_id=row.offer_id)
    return [row.offer_id for row in rows]


def page_count(total: int, page_size: int) -> int:
    return (total + page_size - 1) // page_size if total else 0
