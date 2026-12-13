from datetime import datetime, timezone
from decimal import Decimal
from typing import Optional
from uuid import UUID
from enum import Enum

from fastapi import HTTPException, status
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from src.models.models import Listing, Order as OrderModel
from src.schemas.enums import ListingStatus, OrderStatus
from src.schemas.order import Order, OrderCreate

ZERO = Decimal("0.00")

FINAL_OR_NON_CANCELLABLE_STATUSES = {
    OrderStatus.CANCELLED,
    OrderStatus.DELIVERED,
    OrderStatus.COMPLETED,
}


def _enum_str(value: Enum | None) -> str:
    if value is None:
        return ""
    return str(value.value).lower()


def _resolve_sold_out_status() -> ListingStatus:
    """Use 'sold_out' or 'sold' depending on how ListingStatus is defined in enums.py."""
    for member_name in ("SOLD_OUT", "SOLD", "DEPLETED"):
        if hasattr(ListingStatus, member_name):
            return getattr(ListingStatus, member_name)
    return ListingStatus("sold")


def create_new_order(
    payload: OrderCreate,
    db: Session,
    *,
    buyer_id: Optional[UUID] = None,
) -> Order:
    """Create a direct order, lock the listing row, validate stock, and decrement available_qty_kg."""
    resolved_buyer_id: Optional[UUID] = buyer_id or getattr(payload, "buyer_id", None)
    if resolved_buyer_id is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="buyer_id is required to place an order.",
        )

    if payload.quantity_kg is None or payload.quantity_kg <= ZERO:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Order quantity_kg must be greater than 0.",
        )

    # 1. Lock the listing row to prevent race conditions during concurrent orders
    listing = db.scalar(
        select(Listing)
        .where(Listing.listing_id == payload.listing_id)
        .with_for_update()
    )
    if listing is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Listing {payload.listing_id} not found.",
        )

    # 2. Prevent self-buying and verify listing is active
    if listing.farmer_id == resolved_buyer_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="You cannot place an order on your own listing.",
        )

    if _enum_str(listing.status) != "active":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This listing is not active for direct orders.",
        )

    current_available = listing.available_qty_kg if listing.available_qty_kg is not None else ZERO
    if payload.quantity_kg > current_available:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Insufficient stock. Only {current_available} kg available.",
        )

    # 3. Compute authoritative pricing & total server-side
    unit_price = (
        payload.price_per_kg
        if getattr(payload, "price_per_kg", None) is not None
        else listing.asking_price_per_kg
    )
    if unit_price is None or unit_price < ZERO:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid listing price.",
        )

    total_amount = (payload.quantity_kg * unit_price).quantize(Decimal("0.01"))

    # 4. Decrement stock and update listing status if depleted
    remaining_qty = (current_available - payload.quantity_kg).quantize(Decimal("0.01"))
    listing.available_qty_kg = remaining_qty
    if remaining_qty == ZERO:
        listing.status = _resolve_sold_out_status()

    # 5. Create the order
    new_order = OrderModel(
        listing_id=listing.listing_id,
        farmer_id=listing.farmer_id,
        buyer_id=resolved_buyer_id,
        accepted_offer_id=getattr(payload, "accepted_offer_id", None),
        group_deal_id=getattr(payload, "group_deal_id", None),
        is_sample_order=getattr(payload, "is_sample_order", False),
        quantity_kg=payload.quantity_kg,
        price_per_kg=unit_price,
        total_amount=total_amount,
        delivery_address=getattr(payload, "delivery_address", None),
        delivery_location=getattr(payload, "delivery_location", None),
        status=OrderStatus.CONFIRMED,
        confirmed_at=datetime.now(timezone.utc),
    )

    db.add(new_order)
    db.commit()
    db.refresh(new_order)

    return Order.model_validate(new_order)


def list_all_orders(
    db: Session,
    *,
    user_id: Optional[UUID] = None,
    order_status: Optional[OrderStatus] = None,
) -> list[Order]:
    """List orders, optionally scoped to a user (as buyer or farmer) and/or status."""
    stmt = select(OrderModel)

    if user_id is not None:
        stmt = stmt.where(
            or_(
                OrderModel.buyer_id == user_id,
                OrderModel.farmer_id == user_id,
            )
        )

    if order_status is not None:
        stmt = stmt.where(OrderModel.status == order_status)

    stmt = stmt.order_by(OrderModel.confirmed_at.desc().nullslast())
    orders = db.scalars(stmt).all()
    return [Order.model_validate(order) for order in orders]


def cancel_order(order_id: UUID | str, db: Session) -> Order:
    """Cancel an order and restore its quantity back to the parent listing's available_qty_kg."""
    parsed_id = UUID(str(order_id)) if not isinstance(order_id, UUID) else order_id

    order = db.scalar(
        select(OrderModel)
        .where(OrderModel.order_id == parsed_id)
        .with_for_update()
    )
    if order is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Order with id {order_id} not found.",
        )

    if order.status == OrderStatus.CANCELLED:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Order is already cancelled.",
        )

    if order.status in {OrderStatus.DELIVERED, OrderStatus.COMPLETED}:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Cannot cancel an order that is already {_enum_str(order.status)}.",
        )

    # Lock the listing and restore stock safely
    listing = db.scalar(
        select(Listing)
        .where(Listing.listing_id == order.listing_id)
        .with_for_update()
    )
    if listing is not None and order.quantity_kg is not None and order.quantity_kg > ZERO:
        current_available = listing.available_qty_kg if listing.available_qty_kg is not None else ZERO
        max_cap = listing.quantity_kg if listing.quantity_kg is not None else (current_available + order.quantity_kg)
        restored_qty = min(max_cap, current_available + order.quantity_kg).quantize(Decimal("0.01"))
        listing.available_qty_kg = restored_qty

        # Re-activate if it had been marked sold out / depleted and is not expired/paused
        if restored_qty > ZERO and _enum_str(listing.status) in {"sold", "sold_out", "depleted"}:
            listing.status = ListingStatus.ACTIVE

    order.status = OrderStatus.CANCELLED
    db.commit()
    db.refresh(order)

    return Order.model_validate(order)


def update_order_status(
    order_id: UUID | str,
    new_status: OrderStatus,
    db: Session,
) -> Order:
    """Update an order's status, delegating cancellations to restore inventory."""
    if new_status == OrderStatus.CANCELLED:
        return cancel_order(order_id, db)

    parsed_id = UUID(str(order_id)) if not isinstance(order_id, UUID) else order_id

    order = db.scalar(
        select(OrderModel)
        .where(OrderModel.order_id == parsed_id)
        .with_for_update()
    )
    if order is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Order with id {order_id} not found.",
        )

    if order.status in FINAL_OR_NON_CANCELLABLE_STATUSES and new_status != order.status:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Cannot change status from {_enum_str(order.status)} to {_enum_str(new_status)}.",
        )

    order.status = new_status
    if new_status in {OrderStatus.DELIVERED, OrderStatus.COMPLETED} and order.completed_at is None:
        order.completed_at = datetime.now(timezone.utc)

    db.commit()
    db.refresh(order)

    return Order.model_validate(order)