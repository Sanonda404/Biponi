"""Orders: created only by accepting an offer (negotiation_services.accept_offer).

Milestone 3 lets either party cancel a confirmed order (spec D5). Stock goes back to the
listing exactly once: only the transaction whose conditional UPDATE moves the order from
confirmed to cancelled restores it.

Milestone 5: an order waiting for its assigned driver (awaiting_driver) can still be
cancelled; its open or assigned transport is cancelled in the same transaction and kept as
history. Once the driver has started the delivery, the order can no longer be cancelled.
"""

from __future__ import annotations

from uuid import UUID

from sqlalchemy import case, func, literal, or_, select, update
from sqlalchemy.orm import Session

from src.models.models import Crop, Listing, Offer, Order, TransportJob, TransportJobOrder
from src.models.models import User as UserModel
from src.schemas.enums import ListingStatus, OrderStatus, TransportJobStatus
from src.schemas.trade import (
    Cancellation,
    CancelOrderIn,
    OrderOut,
    OrderPermissions,
    Page,
)
from src.services.trade_common import (
    E_NOT_CANCELLABLE,
    E_ORDER,
    LISTING_REF_COLUMNS,
    add_event,
    conflict,
    cover_photos,
    db_clock,
    listing_ref,
    not_found,
    page_count,
    parties,
    write_transaction,
)
from src.services import payment_hooks
from src.services.finance_common import confirmation_fee_left
from src.services.transport_services import cancel_for_order

# Statuses from which either party may still cancel (no delivery under way).
CANCELLABLE = (OrderStatus.CONFIRMED, OrderStatus.AWAITING_DRIVER)


def _in_delivery(db: Session, order_ids: list[UUID]) -> set[UUID]:
    """Orders whose driver has started the delivery."""
    if not order_ids:
        return set()
    return set(db.execute(
        select(TransportJobOrder.order_id).join(TransportJob, TransportJob.job_id == TransportJobOrder.job_id)
        .where(TransportJobOrder.order_id.in_(order_ids), TransportJob.status == TransportJobStatus.IN_PROGRESS)
    ).scalars())


def _value(enum_or_str) -> str | None:
    return getattr(enum_or_str, "value", enum_or_str)


def _mine(me: UUID):
    return or_(Order.buyer_id == me, Order.farmer_id == me)


def order_views(db: Session, me: UUID, order_ids: list[UUID]) -> list[OrderOut]:
    if not order_ids:
        return []
    rows = db.execute(
        select(
            Order.order_id, Order.status.label("order_status"), Order.buyer_id, Order.farmer_id.label("seller_id"),
            Order.quantity_kg.label("order_qty"), Order.price_per_kg, Order.total_amount, Order.delivery_address,
            Order.accepted_offer_id, Order.confirmed_at, Order.completed_at, Order.cancelled_at,
            Order.cancelled_by, Order.cancellation_reason, Offer.thread_id,
            Order.payment_terms, Order.advance_amount, Order.balance_due_date,
            *LISTING_REF_COLUMNS,
        )
        .select_from(Order)
        .join(Listing, Listing.listing_id == Order.listing_id)
        .join(Crop, Crop.crop_id == Listing.crop_id)
        .outerjoin(Offer, Offer.offer_id == Order.accepted_offer_id)
        .where(Order.order_id.in_(order_ids), _mine(me))
    ).all()
    by_id = {row.order_id: row for row in rows}
    now = db_clock(db)
    people = parties(db, [row.seller_id if row.buyer_id == me else row.buyer_id for row in rows])
    photos = cover_photos(db, [row.listing_id for row in rows])
    delivering = _in_delivery(db, list(by_id))
    cancellable = {s.value for s in CANCELLABLE}

    views = []
    for order_id in order_ids:
        row = by_id.get(order_id)
        if row is None:
            continue
        my_role = "buyer" if row.buyer_id == me else "farmer"
        status = _value(row.order_status)
        cancellation = None
        if status == OrderStatus.CANCELLED.value:
            by = None
            if row.cancelled_by is not None:
                by = "buyer" if row.cancelled_by == row.buyer_id else "farmer" if row.cancelled_by == row.seller_id else None
            cancellation = Cancellation(cancelled_at=row.cancelled_at, cancelled_by=by, reason=row.cancellation_reason)
        views.append(OrderOut(
            order_id=row.order_id,
            status=status,
            my_role=my_role,
            listing=listing_ref(row, now, photos),
            counterparty=people[row.seller_id if my_role == "buyer" else row.buyer_id],
            quantity_kg=row.order_qty,
            price_per_kg=row.price_per_kg,
            total_amount=row.total_amount,
            delivery_address=row.delivery_address,
            thread_id=row.thread_id,
            accepted_offer_id=row.accepted_offer_id,
            confirmed_at=row.confirmed_at,
            completed_at=row.completed_at,
            cancellation=cancellation,
            permissions=OrderPermissions(can_cancel=status in cancellable and row.order_id not in delivering),
            payment_terms=row.payment_terms,
            advance_amount=row.advance_amount,
            balance_due_date=row.balance_due_date,
        ))
    return views


def get_order(db: Session, me: UUID, order_id: UUID) -> OrderOut:
    views = order_views(db, me, [order_id])
    if not views:
        raise not_found(E_ORDER)
    return views[0].model_copy(update={"confirmation_fee_left": confirmation_fee_left(db, order_id)})


def list_orders(db: Session, me: UUID, *, status: OrderStatus | None, page: int, page_size: int) -> Page[OrderOut]:
    """Buyers see their purchases, farmers their sales; newest first."""
    base = select(Order.order_id).where(_mine(me))
    if status is not None:
        base = base.where(Order.status == status)
    total = db.execute(select(func.count()).select_from(base.subquery())).scalar_one()
    ids = list(db.execute(
        base.order_by(Order.confirmed_at.desc().nulls_last(), Order.order_id)
        .limit(page_size).offset((page - 1) * page_size)
    ).scalars())
    return Page[OrderOut](items=order_views(db, me, ids), total=total, page=page, page_size=page_size,
                          pages=page_count(total, page_size))


def cancel_order(db: Session, me: UserModel, order_id: UUID, body: CancelOrderIn) -> OrderOut:
    """S14 / D5: cancel a confirmed (or awaiting-driver) order and put its quantity back, exactly once."""
    located = db.execute(
        select(Order.listing_id).where(Order.order_id == order_id, _mine(me.user_id))
    ).one_or_none()
    if located is None:
        raise not_found(E_ORDER)
    with write_transaction(db):
        # lock order: listing -> order
        db.execute(select(Listing.listing_id).where(Listing.listing_id == located.listing_id).with_for_update()).one()
        order = db.execute(
            select(Order.status, Order.buyer_id, Order.accepted_offer_id)
            .where(Order.order_id == order_id).with_for_update()
        ).one()
        status = _value(order.status)
        if status == OrderStatus.CANCELLED.value:
            return get_order(db, me.user_id, order_id)  # idempotent: nothing changes
        if status not in {s.value for s in CANCELLABLE}:
            raise conflict(E_NOT_CANCELLABLE)
        # lock order continues: order -> transport_jobs (raises if the delivery has started)
        cancel_for_order(db, order_id, me.user_id, body.reason)
        cancelled = db.execute(
            update(Order)
            .where(Order.order_id == order_id, Order.status.in_(CANCELLABLE))
            .values(status=OrderStatus.CANCELLED, cancelled_at=func.clock_timestamp(),
                    cancelled_by=me.user_id, cancellation_reason=body.reason)
            .returning(Order.quantity_kg)
            .execution_options(synchronize_session=False)
        ).all()
        if len(cancelled) != 1:
            raise conflict(E_NOT_CANCELLABLE)
        quantity = cancelled[0].quantity_kg
        payment_hooks.order_cancelled(db, order_id, me.user_id)  # close payments, queue refunds
        # Only now, in the same transaction, does the stock go back.
        db.execute(
            update(Listing)
            .where(Listing.listing_id == located.listing_id)
            .values(
                available_qty_kg=func.least(Listing.quantity_kg, Listing.available_qty_kg + quantity),
                status=case((Listing.status == ListingStatus.SOLD, literal(ListingStatus.ACTIVE.value)),
                            else_=Listing.status),
            )
            .execution_options(synchronize_session=False)
        )
        if order.accepted_offer_id is not None:
            thread_id = db.execute(
                select(Offer.thread_id).where(Offer.offer_id == order.accepted_offer_id)
            ).scalar_one_or_none()
            if thread_id is not None:
                add_event(db, thread_id=thread_id, sender_id=me.user_id, kind="order_cancelled",
                          by="buyer" if me.user_id == order.buyer_id else "farmer",
                          reason=body.reason, order_id=order_id, system=True)
    return get_order(db, me.user_id, order_id)
