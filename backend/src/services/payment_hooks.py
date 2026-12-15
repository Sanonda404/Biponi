"""The payment system's hooks into the existing order, transport and delivery flows.

Each runs inside the caller's transaction (the order rows are already locked) and does
nothing until migration 009 is applied, so those flows work the same on an older database.
The payment modules are imported lazily to keep the existing services' imports unchanged.
"""

from __future__ import annotations

from typing import Iterable
from uuid import UUID

from sqlalchemy.orm import Session

from src.services.finance_common import payments_ready


def before_delivery_complete(db: Session, order_ids: Iterable[UUID]) -> None:
    """A driver cannot mark a delivery complete while its COD cash is uncollected."""
    if payments_ready(db):
        from src.services.settlement_services import assert_cash_collected

        assert_cash_collected(db, order_ids)


def delivered(db: Session, order_ids: Iterable[UUID], actor_id: UUID | None) -> None:
    """Orders were delivered: share out what is fully paid."""
    if payments_ready(db):
        from src.services.settlement_services import on_orders_delivered

        on_orders_delivered(db, list(order_ids), actor_id=actor_id)


def driver_assigned(db: Session, order_ids: Iterable[UUID], driver_id: UUID) -> None:
    """A fare was agreed: a waiting COD payment now includes it, and the driver is told to collect."""
    if payments_ready(db):
        from src.services.settlement_services import on_driver_assigned

        on_driver_assigned(db, list(order_ids), driver_id)


def transport_cancelled(db: Session, order_ids: Iterable[UUID]) -> None:
    """The fare no longer applies: a waiting COD payment drops it."""
    if payments_ready(db):
        from src.services.settlement_services import refresh_cod_amount

        refresh_cod_amount(db, list(order_ids))


def order_cancelled(db: Session, order_id: UUID, actor_id: UUID) -> None:
    """Close unfinished payments of a cancelled order and queue a refund of what was paid."""
    if payments_ready(db):
        from src.services.payment_services import on_order_cancelled

        on_order_cancelled(db, order_id, actor_id)
