"""The payment system's hooks into the existing order, transport and delivery flows.

Each runs inside the caller's transaction (the order rows are already locked) and does
nothing until migration 009 is applied, so those flows work the same on an older database.
The payment modules are imported lazily to keep the existing services' imports unchanged.
"""

from __future__ import annotations

from typing import Iterable
from uuid import UUID

from sqlalchemy.orm import Session
from sqlalchemy import select, update, insert
from decimal import Decimal
from src.services.finance_common import payments_ready
from src.models.models import CodCollection, OrderPayment, PaymentEvent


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

def driver_assigned_confirm_mode(
    db: Session,
    order_ids: list[UUID],
    driver_id: UUID,
    agreed_fare: Decimal,
) -> None:
    """Record that the driver fare is settled on driver confirmation (not added to COD).

    Leaves any pending COD amount unchanged and logs an event if a payment exists.
    """
    if not order_ids:
        return

    fare = agreed_fare.quantize(Decimal("0.01"))
    for order_id in order_ids:
        live_cod = db.execute(
            select(CodCollection.collection_id, CodCollection.payment_id)
            .join(OrderPayment, OrderPayment.payment_id == CodCollection.payment_id)
            .where(
                CodCollection.order_id == order_id,
                OrderPayment.status == "cod_pending",
            )
        ).first()

        if live_cod is not None:
            # Assign the driver as collector without adding the confirm-mode fare to amount_expected.
            db.execute(
                update(CodCollection)
                .where(CodCollection.collection_id == live_cod.collection_id)
                .values(collector_id=driver_id)
                .execution_options(synchronize_session=False)
            )
            db.execute(
                insert(PaymentEvent).values(
                    payment_id=live_cod.payment_id,
                    kind="driver_fare_confirm_mode",
                    from_status="cod_pending",
                    to_status="cod_pending",
                    actor_id=driver_id,
                    detail={
                        "driver_id": str(driver_id),
                        "agreed_fare": str(fare),
                        "note": "Driver fare due on driver confirmation; not added to COD.",
                    },
                )
            )