"""Negotiations: threads, offers, counteroffers, acceptance and chat (spec D1-D4, D7).

Every function takes the caller (`me`) from the verified token. A thread is visible only
to its two participants; anything else answers 404, exactly like a missing record.
"""

from __future__ import annotations

import json
from datetime import datetime
from uuid import UUID

from sqlalchemy import and_, case, func, literal, select, update
from sqlalchemy.orm import Session, aliased

from src.models.models import (
    BuyerProfile,
    ChatMessage,
    Crop,
    Listing,
    MediaAsset,
    NegotiationThread,
    Offer,
    Order,
    ThreadParticipant,
)
from src.models.models import User as UserModel
from src.schemas.enums import (
    ChatMessageMessageType,
    ListingStatus,
    NegotiationThreadStatus,
    NegotiationThreadThreadType,
    OfferStatus,
    OrderStatus,
    ThreadParticipantRoleInThread,
)
from src.schemas.trade import (
    AcceptOfferOut,
    MakeOfferIn,
    MessageEvent,
    MessageIn,
    MessageOut,
    MessagePage,
    OfferOut,
    Page,
    ReasonIn,
    StartNegotiationIn,
    ThreadDetail,
    ThreadOut,
    ThreadPermissions,
    money,
)
from src.services import media_services
from src.services.payment_terms import normalise_terms
from src.services.trade_common import (
    E_ADDRESS,
    E_LISTING,
    E_NOT_YOUR_OFFER,
    E_OFFER,
    E_OFFER_ANSWERED,
    E_OFFER_EXPIRED,
    E_OWN_OFFER,
    E_STALE,
    E_THREAD,
    E_THREAD_CLOSED,
    E_THREAD_EXISTS,
    E_UNAVAILABLE,
    LISTING_REF_COLUMNS,
    CommitThenRaise,
    add_event,
    check_delivery_date,
    check_unit_quantity,
    conflict,
    cover_photos,
    db_clock,
    dhaka_today,
    effective_offer_status,
    expire_overdue,
    forbidden,
    invalid,
    is_listing_available,
    listing_ref,
    not_found,
    offer_expiry,
    page_count,
    parties,
    stock_conflict,
    unit_of,
    write_transaction,
)

TRADE = NegotiationThreadThreadType.TRADE
OPEN = NegotiationThreadStatus.OPEN


def _value(enum_or_str) -> str | None:
    return getattr(enum_or_str, "value", enum_or_str)


# ---------------------------------------------------------------------------
# reads
# ---------------------------------------------------------------------------
def _last_activity():
    latest_message = (
        select(func.max(ChatMessage.sent_at))
        .where(ChatMessage.thread_id == NegotiationThread.thread_id)
        .scalar_subquery()
    )
    return func.coalesce(latest_message, NegotiationThread.created_at)


def _my_threads(me: UUID):
    """Trade threads the caller takes part in (the participant row proves it)."""
    mine = aliased(ThreadParticipant)
    return (
        select(NegotiationThread.thread_id)
        .join(mine, and_(mine.thread_id == NegotiationThread.thread_id, mine.user_id == me))
        .where(NegotiationThread.thread_type == TRADE)
    )


def _offer_out(row, role_of) -> OfferOut:
    return OfferOut(
        offer_id=row.offer_id,
        parent_offer_id=row.parent_offer_id,
        proposed_by=role_of(row.proposed_by),
        price_per_kg=row.price_per_kg,
        quantity_kg=row.quantity_kg,
        total_amount=money(row.price_per_kg * row.quantity_kg),
        delivery_date=row.delivery_date,
        delivery_terms=row.delivery_terms,
        status=row.effective_status,
        created_at=row.created_at,
        expires_at=row.expires_at,
        payment_terms=row.payment_terms,
        advance_amount=row.advance_amount,
        balance_due_date=row.balance_due_date,
    )


def thread_views(db: Session, me: UUID, thread_ids: list[UUID], *, detail: bool) -> list[ThreadOut | ThreadDetail]:
    """Build Thread (or ThreadDetail) objects for the caller, in the order given.

    A fixed number of queries whatever the page size (no N+1).
    """
    if not thread_ids:
        return []
    mine = aliased(ThreadParticipant)
    other = aliased(ThreadParticipant)
    rows = db.execute(
        select(
            NegotiationThread.thread_id,
            NegotiationThread.status.label("thread_status"),
            NegotiationThread.created_at.label("thread_created_at"),
            mine.role_in_thread.label("my_role"),
            other.user_id.label("counterparty_id"),
            other.role_in_thread.label("counterparty_role"),
            _last_activity().label("last_activity_at"),
            *LISTING_REF_COLUMNS,
        )
        .select_from(NegotiationThread)
        .join(mine, and_(mine.thread_id == NegotiationThread.thread_id, mine.user_id == me))
        .join(other, and_(other.thread_id == NegotiationThread.thread_id, other.user_id != me))
        .join(Listing, Listing.listing_id == NegotiationThread.listing_id)
        .join(Crop, Crop.crop_id == Listing.crop_id)
        .where(NegotiationThread.thread_id.in_(thread_ids), NegotiationThread.thread_type == TRADE)
    ).all()
    by_id = {row.thread_id: row for row in rows}
    now = db_clock(db)

    offers: dict[UUID, list] = {}
    for offer in db.execute(
        select(
            Offer.thread_id, Offer.offer_id, Offer.parent_offer_id, Offer.proposed_by, Offer.price_per_kg,
            Offer.quantity_kg, Offer.delivery_date, Offer.delivery_terms, Offer.created_at, Offer.expires_at,
            Offer.payment_terms, Offer.advance_amount, Offer.balance_due_date,
            effective_offer_status().label("effective_status"),
        )
        .where(Offer.thread_id.in_(list(by_id)))
        .order_by(Offer.thread_id, Offer.created_at, Offer.offer_id)
    ).all():
        offers.setdefault(offer.thread_id, []).append(offer)

    unread = dict(db.execute(
        select(ChatMessage.thread_id, func.count())
        .where(ChatMessage.thread_id.in_(list(by_id)), ChatMessage.sender_id != me, ChatMessage.read_at.is_(None))
        .group_by(ChatMessage.thread_id)
    ).all())

    orders: dict[UUID, UUID] = {}
    for order in db.execute(
        select(Offer.thread_id, Order.order_id)
        .join(Order, Order.accepted_offer_id == Offer.offer_id)
        .where(Offer.thread_id.in_(list(by_id)))
        .order_by(Order.confirmed_at.desc(), Order.order_id)
    ).all():
        orders.setdefault(order.thread_id, order.order_id)

    people = parties(db, [row.counterparty_id for row in rows])
    photos = cover_photos(db, [row.listing_id for row in rows])

    views: list[ThreadOut | ThreadDetail] = []
    for thread_id in thread_ids:
        row = by_id.get(thread_id)
        if row is None:
            continue
        my_role = _value(row.my_role)
        other_role = _value(row.counterparty_role)

        def role_of(user_id, _row=row, _mine=my_role, _other=other_role):
            return _other if user_id == _row.counterparty_id else _mine

        thread_offers = [_offer_out(o, role_of) for o in offers.get(thread_id, [])]
        latest = thread_offers[-1] if thread_offers else None
        pending = latest if latest is not None and latest.status == OfferStatus.PENDING.value else None
        status = _value(row.thread_status)
        is_open = status == OPEN.value
        available = is_listing_available(row, now)
        theirs = pending is not None and pending.proposed_by != my_role
        permissions = ThreadPermissions(
            can_make_offer=is_open and available and (pending is None or theirs),
            can_accept=is_open and theirs,
            can_reject=is_open and theirs,
            can_withdraw=is_open and pending is not None and not theirs,
            can_close=is_open,
            can_message=status in (OPEN.value, NegotiationThreadStatus.AGREED.value),
        )
        fields = dict(
            thread_id=thread_id,
            status=status,
            my_role=my_role,
            listing=listing_ref(row, now, photos),
            counterparty=people[row.counterparty_id],
            latest_offer=latest,
            pending_offer_id=pending.offer_id if pending else None,
            order_id=orders.get(thread_id),
            permissions=permissions,
            unread_count=unread.get(thread_id, 0),
            created_at=row.thread_created_at,
            last_activity_at=row.last_activity_at,
        )
        views.append(ThreadDetail(**fields, offers=thread_offers) if detail else ThreadOut(**fields))
    return views


def get_thread(db: Session, me: UUID, thread_id: UUID) -> ThreadDetail:
    views = thread_views(db, me, [thread_id], detail=True)
    if not views:
        raise not_found(E_THREAD)
    return views[0]  # type: ignore[return-value]


def list_threads(
    db: Session,
    me: UUID,
    *,
    status: NegotiationThreadStatus | None,
    listing_id: UUID | None,
    page: int,
    page_size: int,
) -> Page[ThreadOut]:
    base = _my_threads(me)
    if status is not None:
        base = base.where(NegotiationThread.status == status)
    if listing_id is not None:
        base = base.where(NegotiationThread.listing_id == listing_id)
    total = db.execute(select(func.count()).select_from(base.subquery())).scalar_one()
    ids = list(db.execute(
        base.order_by(_last_activity().desc(), NegotiationThread.thread_id)
        .limit(page_size).offset((page - 1) * page_size)
    ).scalars())
    items = thread_views(db, me, ids, detail=False)
    return Page[ThreadOut](items=items, total=total, page=page, page_size=page_size, pages=page_count(total, page_size))


# ---------------------------------------------------------------------------
# locking helpers (always in the order listing -> thread -> offer)
# ---------------------------------------------------------------------------
def _lock_listing(db: Session, listing_id: UUID | None):
    if listing_id is None:
        return None
    return db.execute(
        select(
            Listing.listing_id, Listing.farmer_id, Listing.status.label("listing_status"),
            Listing.available_qty_kg, Listing.quantity_kg, Listing.expires_at.label("listing_expires_at"),
            Listing.selling_unit,
        )
        .where(Listing.listing_id == listing_id)
        .with_for_update()
    ).one_or_none()


def _lock_thread(db: Session, me: UUID, thread_id: UUID, *, share: bool = False):
    """Lock a trade thread the caller takes part in; None if it is not theirs."""
    mine = aliased(ThreadParticipant)
    return db.execute(
        select(NegotiationThread.thread_id, NegotiationThread.listing_id, NegotiationThread.status)
        .join(mine, and_(mine.thread_id == NegotiationThread.thread_id, mine.user_id == me))
        .where(NegotiationThread.thread_id == thread_id, NegotiationThread.thread_type == TRADE)
        .with_for_update(of=NegotiationThread, read=share)
    ).one_or_none()


def _lock_offer(db: Session, offer_id: UUID):
    return db.execute(
        select(Offer.offer_id, Offer.thread_id, Offer.proposed_by, Offer.status, Offer.price_per_kg,
               Offer.quantity_kg, Offer.expires_at, Offer.payment_terms, Offer.advance_amount,
               Offer.balance_due_date)
        .where(Offer.offer_id == offer_id)
        .with_for_update()
    ).one()


def _roles(db: Session, thread_id: UUID) -> dict[UUID, str]:
    return {
        row.user_id: _value(row.role_in_thread)
        for row in db.execute(
            select(ThreadParticipant.user_id, ThreadParticipant.role_in_thread)
            .where(ThreadParticipant.thread_id == thread_id)
        ).all()
    }


def _locate_offer(db: Session, me: UUID, offer_id: UUID):
    """Thread and listing of an offer in one of the caller's threads (no locks yet)."""
    mine = aliased(ThreadParticipant)
    row = db.execute(
        select(Offer.thread_id, NegotiationThread.listing_id)
        .join(NegotiationThread, NegotiationThread.thread_id == Offer.thread_id)
        .join(mine, and_(mine.thread_id == NegotiationThread.thread_id, mine.user_id == me))
        .where(Offer.offer_id == offer_id, NegotiationThread.thread_type == TRADE)
    ).one_or_none()
    if row is None:
        raise not_found(E_OFFER)
    return row


def _check_terms_against_listing(listing, now: datetime, quantity) -> None:
    """Offer quantity and price are in the listing's selling unit (kg or piece)."""
    if listing is None or not is_listing_available(listing, now):
        raise conflict(E_UNAVAILABLE)
    unit = unit_of(listing)
    check_unit_quantity(quantity, unit)
    if quantity > listing.available_qty_kg:
        raise stock_conflict(listing.available_qty_kg, unit)


def _insert_offer(db: Session, *, thread_id: UUID, me: UUID, parent: UUID | None, body) -> UUID:
    # Migration 012: the payment arrangement is checked here, against this offer's total.
    terms, advance, due_date = normalise_terms(
        body.payment_terms, body.advance_amount, body.balance_due_date,
        goods_total=money(body.price_per_kg * body.quantity_kg), delivery_date=body.delivery_date,
        today=dhaka_today(db))
    return db.execute(
        Offer.__table__.insert().values(
            thread_id=thread_id,
            proposed_by=me,
            parent_offer_id=parent,
            price_per_kg=body.price_per_kg,
            quantity_kg=body.quantity_kg,
            delivery_date=body.delivery_date,
            delivery_terms=body.delivery_terms,
            payment_terms=terms,
            advance_amount=advance,
            balance_due_date=due_date,
            status=OfferStatus.PENDING.value,
            created_at=func.clock_timestamp(),
            expires_at=offer_expiry(),
        ).returning(Offer.offer_id)
    ).scalar_one()


# ---------------------------------------------------------------------------
# writes
# ---------------------------------------------------------------------------
def start_negotiation(db: Session, me: UserModel, listing_id: UUID, body: StartNegotiationIn) -> ThreadDetail:
    """B1 / D1: a buyer opens a negotiation with a first offer."""
    with write_transaction(db):
        listing = _lock_listing(db, listing_id)
        if listing is None:
            raise not_found(E_LISTING)
        now = db_clock(db)
        _check_terms_against_listing(listing, now, body.quantity_kg)
        if listing.farmer_id == me.user_id:
            raise forbidden(E_OWN_OFFER)
        address = db.execute(
            select(BuyerProfile.delivery_address).where(BuyerProfile.user_id == me.user_id)
        ).scalar_one_or_none()
        if not (address or "").strip():
            raise invalid(E_ADDRESS)
        existing = db.execute(
            select(NegotiationThread.thread_id).where(
                NegotiationThread.listing_id == listing_id,
                NegotiationThread.started_by == me.user_id,
                NegotiationThread.thread_type == TRADE,
                NegotiationThread.status == OPEN,
            )
        ).first()
        if existing is not None:
            raise conflict(E_THREAD_EXISTS)
        check_delivery_date(db, body.delivery_date)

        thread_id = db.execute(
            NegotiationThread.__table__.insert().values(
                thread_type=TRADE.value, listing_id=listing_id, started_by=me.user_id,
                status=OPEN.value, created_at=func.clock_timestamp(),
            ).returning(NegotiationThread.thread_id)
        ).scalar_one()
        db.execute(ThreadParticipant.__table__.insert(), [
            {"thread_id": thread_id, "user_id": me.user_id, "role_in_thread": ThreadParticipantRoleInThread.BUYER.value},
            {"thread_id": thread_id, "user_id": listing.farmer_id, "role_in_thread": ThreadParticipantRoleInThread.FARMER.value},
        ])
        offer_id = _insert_offer(db, thread_id=thread_id, me=me.user_id, parent=None, body=body)
        add_event(db, thread_id=thread_id, sender_id=me.user_id, kind="offer_created", by="buyer", offer_id=offer_id)
        if body.message:
            db.execute(ChatMessage.__table__.insert().values(
                thread_id=thread_id, sender_id=me.user_id, message_type=ChatMessageMessageType.TEXT.value,
                body=body.message, sent_at=func.clock_timestamp(),
            ))
    return get_thread(db, me.user_id, thread_id)


def make_offer(db: Session, me: UserModel, thread_id: UUID, body: MakeOfferIn) -> ThreadDetail:
    """S4 / D2: a new offer, or a counteroffer to the other side's pending offer."""
    with write_transaction(db):
        thread = _lock_thread(db, me.user_id, thread_id)
        if thread is None:
            raise not_found(E_THREAD)
        if _value(thread.status) != OPEN.value:
            raise conflict(E_THREAD_CLOSED)
        roles = _roles(db, thread_id)
        expire_overdue(db, thread_id, roles)
        latest = db.execute(
            select(Offer.offer_id, Offer.proposed_by, Offer.status)
            .where(Offer.thread_id == thread_id)
            .order_by(Offer.created_at.desc(), Offer.offer_id.desc())
            .limit(1)
        ).one_or_none()
        latest_id = latest.offer_id if latest is not None else None
        if latest_id != body.parent_offer_id:
            raise conflict(E_STALE)
        countering = latest is not None and _value(latest.status) == OfferStatus.PENDING.value
        if countering:
            if latest.proposed_by == me.user_id:
                raise forbidden(E_OWN_OFFER)
            changed = db.execute(
                update(Offer)
                .where(Offer.offer_id == latest_id, Offer.status == OfferStatus.PENDING)
                .values(status=OfferStatus.COUNTERED)
                .execution_options(synchronize_session=False)
            ).rowcount
            if changed != 1:
                raise conflict(E_STALE)
        listing = db.execute(
            select(Listing.listing_id, Listing.status.label("listing_status"), Listing.available_qty_kg,
                   Listing.expires_at.label("listing_expires_at"), Listing.selling_unit)
            .where(Listing.listing_id == thread.listing_id)
        ).one_or_none()
        _check_terms_against_listing(listing, db_clock(db), body.quantity_kg)
        check_delivery_date(db, body.delivery_date)
        offer_id = _insert_offer(db, thread_id=thread_id, me=me.user_id, parent=latest_id, body=body)
        add_event(db, thread_id=thread_id, sender_id=me.user_id,
                  kind="offer_countered" if countering else "offer_created",
                  by=roles.get(me.user_id), offer_id=offer_id)
    return get_thread(db, me.user_id, thread_id)


def accept_offer(db: Session, me: UserModel, offer_id: UUID) -> AcceptOfferOut:
    """S5 / D3: accept the other side's pending offer, create the order, take the stock."""
    from src.services.order_services import get_order  # local: order_services imports this module

    located = _locate_offer(db, me.user_id, offer_id)
    with write_transaction(db):
        listing = _lock_listing(db, located.listing_id)
        thread = _lock_thread(db, me.user_id, located.thread_id)
        if thread is None:
            raise not_found(E_OFFER)
        offer = _lock_offer(db, offer_id)
        now = db_clock(db)
        roles = _roles(db, located.thread_id)
        if _value(thread.status) != OPEN.value:
            raise conflict(E_THREAD_CLOSED)
        if offer.proposed_by == me.user_id:
            raise forbidden(E_OWN_OFFER)
        status = _value(offer.status)
        if status == OfferStatus.EXPIRED.value:
            raise conflict(E_OFFER_EXPIRED)
        if status != OfferStatus.PENDING.value:
            raise conflict(E_OFFER_ANSWERED)
        if offer.expires_at is not None and offer.expires_at <= now:
            expire_overdue(db, located.thread_id, roles)
            raise CommitThenRaise(conflict(E_OFFER_EXPIRED))
        if listing is None:
            raise conflict(E_UNAVAILABLE)

        # The only place stock goes down.
        taken = db.execute(
            update(Listing)
            .where(
                Listing.listing_id == listing.listing_id,
                Listing.status == ListingStatus.ACTIVE,
                Listing.available_qty_kg >= offer.quantity_kg,
                (Listing.expires_at.is_(None)) | (Listing.expires_at > func.clock_timestamp()),
            )
            .values(
                available_qty_kg=Listing.available_qty_kg - offer.quantity_kg,
                status=case(
                    (Listing.available_qty_kg - offer.quantity_kg == 0, literal(ListingStatus.SOLD.value)),
                    else_=Listing.status,
                ),
            )
            .execution_options(synchronize_session=False)
        ).rowcount
        if taken != 1:
            if is_listing_available(listing, now) and listing.available_qty_kg < offer.quantity_kg:
                raise stock_conflict(listing.available_qty_kg, unit_of(listing))
            raise conflict(E_UNAVAILABLE)

        buyer_id = next(user for user, role in roles.items() if role == ThreadParticipantRoleInThread.BUYER.value)
        address = db.execute(
            select(BuyerProfile.delivery_address).where(BuyerProfile.user_id == buyer_id)
        ).scalar_one_or_none()
        order_id = db.execute(
            Order.__table__.insert().values(
                listing_id=listing.listing_id,
                farmer_id=listing.farmer_id,
                buyer_id=buyer_id,
                accepted_offer_id=offer_id,
                quantity_kg=offer.quantity_kg,
                price_per_kg=offer.price_per_kg,
                total_amount=money(offer.price_per_kg * offer.quantity_kg),
                delivery_address=address,
                status=OrderStatus.CONFIRMED.value,
                confirmed_at=func.clock_timestamp(),
                # Migration 012: the agreed payment arrangement, fixed from now on. Accepting
                # the other side's offer is the consent to it (only they can accept).
                payment_terms=offer.payment_terms,
                advance_amount=offer.advance_amount,
                balance_due_date=offer.balance_due_date,
            ).returning(Order.order_id)
        ).scalar_one()
        accepted = db.execute(
            update(Offer).where(Offer.offer_id == offer_id, Offer.status == OfferStatus.PENDING)
            .values(status=OfferStatus.ACCEPTED).execution_options(synchronize_session=False)
        ).rowcount
        agreed = db.execute(
            update(NegotiationThread)
            .where(NegotiationThread.thread_id == located.thread_id, NegotiationThread.status == OPEN)
            .values(status=NegotiationThreadStatus.AGREED).execution_options(synchronize_session=False)
        ).rowcount
        if accepted != 1 or agreed != 1:
            raise conflict(E_OFFER_ANSWERED)
        add_event(db, thread_id=located.thread_id, sender_id=me.user_id, kind="offer_accepted",
                  by=roles.get(me.user_id), offer_id=offer_id, order_id=order_id)
    return AcceptOfferOut(order=get_order(db, me.user_id, order_id), thread=get_thread(db, me.user_id, located.thread_id))


def _answer_offer(db: Session, me: UserModel, offer_id: UUID, *, withdraw: bool, reason: str | None) -> ThreadDetail:
    located = _locate_offer(db, me.user_id, offer_id)
    with write_transaction(db):
        thread = _lock_thread(db, me.user_id, located.thread_id)
        if thread is None:
            raise not_found(E_OFFER)
        offer = _lock_offer(db, offer_id)
        roles = _roles(db, located.thread_id)
        if _value(thread.status) != OPEN.value:
            raise conflict(E_THREAD_CLOSED)
        mine = offer.proposed_by == me.user_id
        if withdraw and not mine:
            raise forbidden(E_NOT_YOUR_OFFER)
        if not withdraw and mine:
            raise forbidden(E_OWN_OFFER)
        expired_now = offer_id in expire_overdue(db, located.thread_id, roles)
        status = _value(offer.status)
        if expired_now:
            raise CommitThenRaise(conflict(E_OFFER_EXPIRED))
        if status == OfferStatus.EXPIRED.value:
            raise conflict(E_OFFER_EXPIRED)
        if status != OfferStatus.PENDING.value:
            raise conflict(E_OFFER_ANSWERED)
        new_status = OfferStatus.WITHDRAWN if withdraw else OfferStatus.REJECTED
        changed = db.execute(
            update(Offer).where(Offer.offer_id == offer_id, Offer.status == OfferStatus.PENDING)
            .values(status=new_status).execution_options(synchronize_session=False)
        ).rowcount
        if changed != 1:
            raise conflict(E_OFFER_ANSWERED)
        add_event(db, thread_id=located.thread_id, sender_id=me.user_id,
                  kind="offer_withdrawn" if withdraw else "offer_rejected",
                  by=roles.get(me.user_id), offer_id=offer_id, reason=reason)
    return get_thread(db, me.user_id, located.thread_id)


def reject_offer(db: Session, me: UserModel, offer_id: UUID, body: ReasonIn | None) -> ThreadDetail:
    """S6: the other side's pending offer is rejected; the thread stays open."""
    return _answer_offer(db, me, offer_id, withdraw=False, reason=body.reason if body else None)


def withdraw_offer(db: Session, me: UserModel, offer_id: UUID) -> ThreadDetail:
    """S7: the author takes back their pending offer; the thread stays open."""
    return _answer_offer(db, me, offer_id, withdraw=True, reason=None)


def close_thread(db: Session, me: UserModel, thread_id: UUID, body: ReasonIn | None) -> ThreadDetail:
    """S8: end the negotiation. A pending offer becomes withdrawn (closer's) or rejected."""
    with write_transaction(db):
        thread = _lock_thread(db, me.user_id, thread_id)
        if thread is None:
            raise not_found(E_THREAD)
        if _value(thread.status) != OPEN.value:
            raise conflict(E_THREAD_CLOSED)
        roles = _roles(db, thread_id)
        expire_overdue(db, thread_id, roles)
        pending = db.execute(
            select(Offer.offer_id, Offer.proposed_by)
            .where(Offer.thread_id == thread_id, Offer.status == OfferStatus.PENDING)
            .with_for_update()
        ).one_or_none()
        if pending is not None:
            db.execute(
                update(Offer).where(Offer.offer_id == pending.offer_id, Offer.status == OfferStatus.PENDING)
                .values(status=OfferStatus.WITHDRAWN if pending.proposed_by == me.user_id else OfferStatus.REJECTED)
                .execution_options(synchronize_session=False)
            )
        closed = db.execute(
            update(NegotiationThread)
            .where(NegotiationThread.thread_id == thread_id, NegotiationThread.status == OPEN)
            .values(status=NegotiationThreadStatus.CLOSED).execution_options(synchronize_session=False)
        ).rowcount
        if closed != 1:
            raise conflict(E_THREAD_CLOSED)
        add_event(db, thread_id=thread_id, sender_id=me.user_id, kind="thread_closed", by=roles.get(me.user_id),
                  reason=body.reason if body else None, system=True)
    return get_thread(db, me.user_id, thread_id)


# ---------------------------------------------------------------------------
# chat
# ---------------------------------------------------------------------------
def _parse_event(body: str | None) -> MessageEvent | None:
    try:
        data = json.loads(body or "")
        return MessageEvent.model_validate(data)
    except (ValueError, TypeError):
        return None


# Messages people write: text, and (migration 013) photo, video and voice messages.
PERSON_TYPES = (ChatMessageMessageType.TEXT, ChatMessageMessageType.VOICE)
MEDIA_KINDS = {"image": "image", "video": "video", "audio": "voice"}


def _message_out(row, me: UUID, media: dict | None = None) -> MessageOut:
    kind = _value(row.message_type)
    if kind in (ChatMessageMessageType.TEXT.value, ChatMessageMessageType.VOICE.value):
        mine = row.sender_id == me
        sender = "me" if mine else "counterparty"
        if row.deleted_at is not None:
            return MessageOut(
                message_id=row.message_id, sender=sender, message_type="text", body=None,
                offer_id=None, sent_at=row.sent_at, read_at=row.read_at, deleted=True,
            )
        asset = (media or {}).get(row.media_asset_id) if row.media_asset_id else None
        message_type = MEDIA_KINDS.get(asset.kind, "text") if asset is not None else "text"
        if kind == ChatMessageMessageType.VOICE.value and asset is None:
            # A voice message whose file is gone (or a pre-013 voice row): say so, never break.
            return MessageOut(
                message_id=row.message_id, sender=sender, message_type="text", body=None,
                offer_id=None, sent_at=row.sent_at, read_at=row.read_at, deleted=True,
            )
        return MessageOut(
            message_id=row.message_id, sender=sender,
            message_type=message_type, body=row.body, event=None, offer_id=row.offer_id,
            sent_at=row.sent_at, read_at=row.read_at,
            media=media_services.media_out(asset) if asset is not None else None,
            client_message_id=row.client_message_id if mine else None, can_delete=mine,
        )
    return MessageOut(
        message_id=row.message_id, sender="system",
        message_type="system" if kind == ChatMessageMessageType.SYSTEM.value else "offer_event",
        body=None, event=_parse_event(row.body), offer_id=row.offer_id,
        sent_at=row.sent_at, read_at=row.read_at,
    )


_MESSAGE_COLUMNS = (
    ChatMessage.message_id, ChatMessage.sender_id, ChatMessage.message_type, ChatMessage.body,
    ChatMessage.offer_id, ChatMessage.sent_at, ChatMessage.read_at,
    ChatMessage.media_asset_id, ChatMessage.client_message_id, ChatMessage.deleted_at,
)


def _media_of(db: Session, rows) -> dict:
    """The live files of these messages, by asset id (only ever called for a participant)."""
    ids = {row.media_asset_id for row in rows if row.media_asset_id and row.deleted_at is None}
    if not ids:
        return {}
    found = db.execute(
        select(MediaAsset.asset_id, MediaAsset.kind, MediaAsset.mime_type, MediaAsset.size_bytes,
               MediaAsset.duration_seconds, MediaAsset.poster_key, MediaAsset.created_at)
        .where(MediaAsset.asset_id.in_(ids), MediaAsset.deleted_at.is_(None))
    ).all()
    return {row.asset_id: row for row in found}


def _one_message(db: Session, me: UUID, message_id: UUID) -> MessageOut:
    row = db.execute(select(*_MESSAGE_COLUMNS).where(ChatMessage.message_id == message_id)).one()
    return _message_out(row, me, _media_of(db, [row]))


def _require_participant(db: Session, me: UUID, thread_id: UUID):
    row = db.execute(_my_threads(me).add_columns(NegotiationThread.status)
                     .where(NegotiationThread.thread_id == thread_id)).one_or_none()
    if row is None:
        raise not_found(E_THREAD)
    return row


def list_messages(db: Session, me: UUID, thread_id: UUID, *, before: UUID | None, limit: int) -> MessagePage:
    _require_participant(db, me, thread_id)
    stmt = select(*_MESSAGE_COLUMNS).where(
        ChatMessage.thread_id == thread_id,
        ChatMessage.message_type.in_([ChatMessageMessageType.TEXT, ChatMessageMessageType.VOICE,
                                      ChatMessageMessageType.OFFER_EVENT, ChatMessageMessageType.SYSTEM]),
    )
    if before is not None:
        anchor = db.execute(
            select(ChatMessage.sent_at, ChatMessage.message_id)
            .where(ChatMessage.message_id == before, ChatMessage.thread_id == thread_id)
        ).one_or_none()
        if anchor is None:
            raise invalid("This message was not found in the negotiation.")
        stmt = stmt.where(
            (ChatMessage.sent_at < anchor.sent_at)
            | ((ChatMessage.sent_at == anchor.sent_at) & (ChatMessage.message_id < anchor.message_id))
        )
    rows = db.execute(stmt.order_by(ChatMessage.sent_at.desc(), ChatMessage.message_id.desc()).limit(limit + 1)).all()
    has_more = len(rows) > limit
    page = rows[:limit]
    media = _media_of(db, page)
    items = [_message_out(row, me, media) for row in reversed(page)]
    return MessagePage(items=items, has_more=has_more)


def _sent_before(db: Session, me: UUID, thread_id: UUID, client_message_id: UUID | None) -> UUID | None:
    """The message this send already created (same sender and client id), if any."""
    if client_message_id is None:
        return None
    row = db.execute(
        select(ChatMessage.message_id, ChatMessage.thread_id)
        .where(ChatMessage.sender_id == me, ChatMessage.client_message_id == client_message_id)
    ).one_or_none()
    if row is None:
        return None
    if row.thread_id != thread_id:
        raise conflict("This message id was already used in another conversation.")
    return row.message_id


def _lock_open_thread(db: Session, me: UUID, thread_id: UUID):
    thread = _lock_thread(db, me, thread_id, share=True)
    if thread is None:
        raise not_found(E_THREAD)
    if _value(thread.status) not in (OPEN.value, NegotiationThreadStatus.AGREED.value):
        raise conflict(E_THREAD_CLOSED)
    return thread


def send_message(db: Session, me: UserModel, thread_id: UUID, body: MessageIn) -> MessageOut:
    with write_transaction(db):
        _lock_open_thread(db, me.user_id, thread_id)
        message_id = _sent_before(db, me.user_id, thread_id, body.client_message_id)
        if message_id is None:
            message_id = db.execute(
                ChatMessage.__table__.insert().values(
                    thread_id=thread_id, sender_id=me.user_id, message_type=ChatMessageMessageType.TEXT.value,
                    body=body.body, sent_at=func.clock_timestamp(), client_message_id=body.client_message_id,
                ).returning(ChatMessage.message_id)
            ).scalar_one()
    return _one_message(db, me.user_id, message_id)


def check_can_send(db: Session, me: UserModel, thread_id: UUID, client_message_id: UUID | None) -> UUID | None:
    """Before reading an upload: the caller takes part and the chat is open. Returns the
    message a repeated send already created (then nothing is uploaded again)."""
    try:
        _lock_open_thread(db, me.user_id, thread_id)
        return _sent_before(db, me.user_id, thread_id, client_message_id)
    finally:
        db.rollback()  # no lock is held during the upload


def send_media_message(db: Session, me: UserModel, thread_id: UUID, storage, checked, poster,
                       duration: float | None, caption: str | None, client_message_id: UUID | None) -> MessageOut:
    """Migration 013: a photo, video or voice message. The file is stored first; the message
    only exists once its file does, and a failed upload leaves no message (and no file)."""
    earlier = check_can_send(db, me, thread_id, client_message_id)
    if earlier is not None:
        return _one_message(db, me.user_id, earlier)
    key, poster_key = media_services.store_files(storage, checked, poster)
    try:
        with write_transaction(db):
            _lock_open_thread(db, me.user_id, thread_id)
            earlier = _sent_before(db, me.user_id, thread_id, client_message_id)
            if earlier is not None:
                raise _AlreadySent(earlier)
            asset_id = media_services.insert_asset(db, me.user_id, checked, key, poster_key, duration)
            kind = ChatMessageMessageType.VOICE if checked.kind == "audio" else ChatMessageMessageType.TEXT
            message_id = db.execute(
                ChatMessage.__table__.insert().values(
                    thread_id=thread_id, sender_id=me.user_id, message_type=kind.value,
                    body=caption or None, media_asset_id=asset_id, client_message_id=client_message_id,
                    sent_at=func.clock_timestamp(),
                ).returning(ChatMessage.message_id)
            ).scalar_one()
    except _AlreadySent as done:
        media_services.remove_files(storage, [key, poster_key])
        return _one_message(db, me.user_id, done.message_id)
    except BaseException:
        media_services.remove_files(storage, [key, poster_key])
        raise
    return _one_message(db, me.user_id, message_id)


class _AlreadySent(Exception):
    def __init__(self, message_id: UUID):
        super().__init__("already sent")
        self.message_id = message_id


E_NOT_YOUR_MESSAGE = "You can only delete your own messages."


def delete_message(db: Session, me: UserModel, thread_id: UUID, message_id: UUID, storage) -> MessageOut:
    """The sender removes their own text, photo, video or voice message. It stays in the
    conversation as "deleted" (so replies keep their place); its file is removed."""
    keys: list[str | None] = []
    with write_transaction(db):
        _require_participant(db, me.user_id, thread_id)
        row = db.execute(
            select(ChatMessage.sender_id, ChatMessage.message_type, ChatMessage.deleted_at, ChatMessage.media_asset_id)
            .where(ChatMessage.message_id == message_id, ChatMessage.thread_id == thread_id)
            .with_for_update()
        ).one_or_none()
        if row is None or _value(row.message_type) not in (ChatMessageMessageType.TEXT.value, ChatMessageMessageType.VOICE.value):
            raise not_found("This message was not found in the negotiation.")
        if row.sender_id != me.user_id:
            raise forbidden(E_NOT_YOUR_MESSAGE)
        if row.deleted_at is None:
            if row.media_asset_id is not None:
                asset = db.execute(
                    update(MediaAsset).where(MediaAsset.asset_id == row.media_asset_id, MediaAsset.deleted_at.is_(None))
                    .values(deleted_at=func.clock_timestamp())
                    .returning(MediaAsset.storage_key, MediaAsset.poster_key)
                    .execution_options(synchronize_session=False)
                ).one_or_none()
                if asset is not None:
                    keys = [asset.storage_key, asset.poster_key]
            db.execute(update(ChatMessage).where(ChatMessage.message_id == message_id)
                       .values(deleted_at=func.clock_timestamp(), body=None)
                       .execution_options(synchronize_session=False))
    media_services.remove_files(storage, keys)
    return _one_message(db, me.user_id, message_id)


def mark_read(db: Session, me: UserModel, thread_id: UUID) -> None:
    """S11: everything the counterparty (and their events) sent is now read."""
    _require_participant(db, me.user_id, thread_id)
    with write_transaction(db):
        db.execute(
            update(ChatMessage)
            .where(ChatMessage.thread_id == thread_id, ChatMessage.sender_id != me.user_id,
                   ChatMessage.read_at.is_(None))
            .values(read_at=func.clock_timestamp())
            .execution_options(synchronize_session=False)
        )
