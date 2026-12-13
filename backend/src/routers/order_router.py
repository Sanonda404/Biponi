from typing import Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel
from sqlalchemy.orm import Session

from src.core.database import get_db
from src.models.models import User
from src.schemas.enums import OrderStatus, UserRole
from src.schemas.order import Order, OrderCreate
from src.services.order_services import (
    cancel_order,
    create_new_order,
    list_all_orders,
    update_order_status,
)
from src.core.security import get_current_user

router = APIRouter(prefix="/api/order", tags=["orders"])

# Roles allowed to place direct buyer orders. Extend if needed.
BUYER_ROLES = {UserRole.BUYER}

# Roles that may browse orders. Extend here (e.g. UserRole.AGENT) when needed.
ORDER_READ_ROLES = {UserRole.BUYER, UserRole.FARMER}


class OrderStatusUpdateRequest(BaseModel):
    status: OrderStatus


class OrderPage(BaseModel):
    items: list[Order]
    total: int
    page: int
    page_size: int


def _role_matches(user: User, allowed_roles: set[UserRole]) -> bool:
    role = user.role
    if role is None:
        return False
    if role in allowed_roles:
        return True
    role_val = role.value.lower() if hasattr(role, "value") else str(role).lower()
    return role_val in {r.value.lower() for r in allowed_roles}


def _require_buyer(current_user: User) -> User:
    if not _role_matches(current_user, BUYER_ROLES):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only buyers can place orders.",
        )
    return current_user


def _require_order_reader(current_user: User) -> User:
    if not _role_matches(current_user, ORDER_READ_ROLES):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You are not permitted to view orders.",
        )
    return current_user


@router.post("", response_model=Order, status_code=status.HTTP_201_CREATED)
def create_order(
    payload: OrderCreate,
    current_user: User = Depends(get_current_user),  # replace with your auth dependency
    db: Session = Depends(get_db),
) -> Order:
    """Create a new order for the authenticated buyer."""
    _require_buyer(current_user)
    return create_new_order(payload, db, buyer_id=current_user.user_id)


@router.get("/orders", response_model=OrderPage)
def list_orders(
    order_status: Optional[OrderStatus] = Query(default=None, alias="status"),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=20, ge=1, le=100),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> OrderPage:
    """List orders visible to the current user (as buyer or farmer)."""
    _require_order_reader(current_user)

    all_orders = list_all_orders(
        db,
        user_id=current_user.user_id,
        order_status=order_status,
    )
    total = len(all_orders)
    start = (page - 1) * page_size
    end = start + page_size

    return OrderPage(
        items=all_orders[start:end],
        total=total,
        page=page,
        page_size=page_size,
    )


@router.get("/{order_id}", response_model=Order)
def get_order_detail(
    order_id: UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Order:
    """Get a single order if the current user is the buyer or farmer on it."""
    _require_order_reader(current_user)

    orders = list_all_orders(db, user_id=current_user.user_id)
    for item in orders:
        if item.order_id == order_id:
            return item

    raise HTTPException(
        status_code=status.HTTP_404_NOT_FOUND,
        detail=f"Order {order_id} not found.",
    )


@router.post("/{order_id}/cancel", response_model=Order)
def cancel_order_route(
    order_id: UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Order:
    """Cancel an order and restore listing stock (allowed for involved buyer or farmer)."""
    _require_order_reader(current_user)

    user_orders = {o.order_id for o in list_all_orders(db, user_id=current_user.user_id)}
    if order_id not in user_orders:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Order {order_id} not found.",
        )

    return cancel_order(order_id, db)


@router.patch("/{order_id}/status", response_model=Order)
def update_order_status_route(
    order_id: UUID,
    body: OrderStatusUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> Order:
    """Update order status (e.g. awaiting_driver, in_transit, delivered, completed, cancelled)."""
    _require_order_reader(current_user)

    user_orders = {o.order_id for o in list_all_orders(db, user_id=current_user.user_id)}
    if order_id not in user_orders:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Order {order_id} not found.",
        )

    # Buyers should use cancellation/dispute flows rather than advancing fulfillment stages directly
    if _role_matches(current_user, BUYER_ROLES) and body.status not in {
        OrderStatus.CANCELLED,
        OrderStatus.DISPUTED,
        OrderStatus.COMPLETED,
    }:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Buyers cannot set this fulfillment status.",
        )

    return update_order_status(order_id, body.status, db)