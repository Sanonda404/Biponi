"""Settlement: sharing out an order's money, Cash on Delivery, and COD reconciliation.

Allocation ("alloc:<order>")
    When an order is delivered and fully paid, its escrow is shared out once:
      farmer   product price - farmer commission - the fare (only if the FARMER booked transport)
      driver   the fare - driver commission (only for a completed Biponi delivery)
      Biponi   both commissions + the buyer's platform fee + the COD fee
    Paid by bKash: the shares are available at once. Paid in cash: they stay pending until an
    admin reconciles the cash the collector brought in. Anything left in escrow (a delivery
    fee the buyer paid for a delivery that never happened) is refunded automatically.

Cash on Delivery
    The buyer gets a 6-digit delivery code. Whoever hands over the goods collects the cash:
    the assigned driver for a Biponi delivery (after starting it), otherwise the farmer.
    Collecting needs the buyer's code and exactly the amount the server computes; five wrong
    codes lock the collection and alert the admins. A driver cannot mark a delivery complete
    while its COD cash is uncollected.

Reconciliation ("codrec:<collection>")
    The collector keeps their own share of that order from the cash and remits the rest; the
    admin records the remittance and every other share of the order becomes available.
"""

from __future__ import annotations

import logging
import secrets
from typing import Any, Iterable
from uuid import UUID

from sqlalchemy import func, insert, select, update
from sqlalchemy.orm import Session

from src.models.models import CodCollection, Crop, Listing, Order, OrderPayment, TransportJob, TransportJobOrder
from src.models.models import User as UserModel
from src.schemas.enums import NotificationType, OrderStatus, TransportJobStatus
from src.schemas.finance import AdminCodOut, CodCollectIn, CodTaskOut, Page, ReasonIn, RemittanceIn
from src.services.finance_common import (
    DELIVERED_ORDER,
    MAX_CODE_ATTEMPTS,
    SETTLED,
    ZERO,
    Line,
    admin_ids,
    allocation_key,
    audit,
    balance,
    earnings_account,
    is_allocated,
    lock_order,
    money,
    order_charges,
    order_row,
    payment_event,
    pct_of,
    pending_by_user,
    post_journal,
    refunded_parts,
    taka,
    value_of,
)
from src.services.notification_services import notify
from src.services.trade_common import CommitThenRaise, conflict, forbidden, invalid, not_found, page_count, write_transaction

logger = logging.getLogger(__name__)

E_NO_COD = "There is no cash payment to collect for this order."
E_NOT_COLLECTOR_DRIVER = "Only the driver delivering this order can collect its cash."
E_NOT_COLLECTOR_FARMER = "The driver delivering this order collects its cash."
E_WAIT_DRIVER = "A driver has not been assigned yet. The driver will collect the cash on delivery."
E_START_FIRST = "Start the delivery before collecting the cash."
E_CODE = "The delivery code is not correct. {n} attempts left."
E_LOCKED = "Too many wrong delivery codes. Biponi support has been alerted and will help."
E_AMOUNT = "Collect exactly {n}."
E_UNCOLLECTED = "Collect the cash on delivery first: ask the buyer for their delivery code."
E_COLLECTION = "This cash collection was not found."
E_NOT_SETTLED = "This order is not settled yet: it must be delivered and fully paid first."
E_REMIT = "The collector should remit {n} (the cash collected minus their own share)."
E_RECONCILE_STATE = "Only collected cash can be reconciled."
REF_TYPE = "order"


def new_delivery_code() -> str:
    return f"{secrets.randbelow(1_000_000):06d}"


def crop_of(db: Session, order_id: UUID) -> str:
    name = db.execute(
        select(Crop.name_en).select_from(Order).join(Listing, Listing.listing_id == Order.listing_id)
        .join(Crop, Crop.crop_id == Listing.crop_id).where(Order.order_id == order_id)
    ).scalar_one_or_none()
    return name or "Crop"


# ---------------------------------------------------------------------------
# allocation
# ---------------------------------------------------------------------------
def _dispute_in_progress(db: Session, order_id: UUID) -> bool:
    from src.models.models import Dispute  # local: keeps the import list above unchanged

    return db.execute(select(Dispute.dispute_id).where(
        Dispute.order_id == order_id, Dispute.status.in_(("open", "investigating")))).first() is not None


def try_allocate(db: Session, order_id: UUID, *, actor_id: UUID | None = None) -> bool:
    """Share out a delivered, fully paid order's escrow (once). Runs inside the caller's
    transaction, with the order row locked. Returns True when it posted."""
    if is_allocated(db, order_id):
        return False
    order = order_row(db, order_id)
    if order is None or value_of(order.status) not in DELIVERED_ORDER:
        return False
    charges = order_charges(db, order)
    if charges.paid <= ZERO or charges.due > ZERO:
        return False
    if _dispute_in_progress(db, order_id):
        # Migration 012: while a dispute is open or being investigated, the money waits in
        # escrow; resolving the dispute calls this again (admin_services.decide_dispute).
        return False
    escrow = -balance(db, "order_escrow", order_id=order_id)
    if escrow <= ZERO:
        return False

    settings = charges.settings
    refunded = refunded_parts(db, order_id)
    product = max(ZERO, money(charges.subtotal - refunded["product"]))
    commission = pct_of(product, settings.farmer_commission_pct)
    job = charges.job
    delivered_by_driver = job is not None and value_of(job.status) == TransportJobStatus.COMPLETED.value and job.driver_id
    fare = money(job.fare_share if job is not None and job.fare_share is not None else (job.agreed_fare if job else 0))
    farmer_fare = fare if delivered_by_driver and charges.delivery_payer == "farmer" else ZERO
    if not delivered_by_driver:
        driver_gross = ZERO
    elif charges.delivery_payer == "farmer":
        driver_gross = fare
    else:
        driver_gross = max(ZERO, money(charges.delivery_fee - refunded["delivery"]))
    driver_commission = pct_of(driver_gross, settings.driver_commission_pct)
    driver_net = money(driver_gross - driver_commission)
    farmer_net = money(product - commission - farmer_fare)
    fees = max(ZERO, money(charges.platform_fee + charges.cod_fee - refunded["fee"]))
    revenue = money(commission + driver_commission + fees)
    allocated = money(farmer_net + driver_net + revenue)
    leftover = money(escrow - allocated)
    if leftover < ZERO:
        logger.error("Order %s escrow (%s) is below its allocation (%s); left for an admin to review.",
                     order_id, escrow, allocated)
        return False

    account = earnings_account(db, order_id)
    post_journal(
        db, key=allocation_key(order_id), kind="order_allocation", order_id=order_id, created_by=actor_id,
        memo="Order delivered: payment shared out",
        lines=[
            Line("order_escrow", allocated, order_id=order_id),
            Line(account, -farmer_net, user_id=order.farmer_id, order_id=order_id),
            Line(account, -driver_net, user_id=job.driver_id if delivered_by_driver else None, order_id=order_id),
            Line("platform_revenue", -revenue),
        ],
    )
    crop = crop_of(db, order_id)
    pending = account == "wallet_pending"
    title = "Earnings pending cash reconciliation" if pending else "Earnings added to your wallet"
    notify(db, [order.farmer_id], type=NotificationType.ORDER_UPDATE, title=title,
           body=f"{crop}: {taka(farmer_net)}.", ref_type="wallet", ref_id=order_id)
    if delivered_by_driver and driver_net != ZERO:
        notify(db, [job.driver_id], type=NotificationType.ORDER_UPDATE, title=title,
               body=f"{crop} delivery: {taka(driver_net)}.", ref_type="wallet", ref_id=order_id)

    if leftover > ZERO:
        # Paid for but not owed (e.g. a delivery fee for a delivery that was cancelled).
        from src.services.refund_services import auto_refund_payment

        payment = db.execute(
            select(OrderPayment).where(OrderPayment.order_id == order_id, OrderPayment.status.in_(SETTLED))
            .order_by(OrderPayment.paid_at.desc()).limit(1)
        ).scalar_one()
        auto_refund_payment(db, order, payment, reason="Unused delivery fee returned automatically.",
                            actor=actor_id or order.buyer_id, delivery_only=leftover)
    return True


# ---------------------------------------------------------------------------
# who collects COD cash
# ---------------------------------------------------------------------------
def _collector(db: Session, order: Any) -> tuple[str | None, UUID | None, Any]:
    """(role, user_id, job) of whoever collects this order's COD cash now.
    role None: nobody yet (transport requested, no driver assigned)."""
    job = db.execute(
        select(TransportJob.job_id, TransportJob.driver_id, TransportJob.status)
        .join(TransportJobOrder, TransportJobOrder.job_id == TransportJob.job_id)
        .where(TransportJobOrder.order_id == order.order_id, TransportJob.status != TransportJobStatus.CANCELLED)
        .order_by(TransportJob.created_at.desc()).limit(1)
    ).one_or_none()
    if job is None:
        return "farmer", order.farmer_id, None
    status = value_of(job.status)
    if status == TransportJobStatus.OPEN.value or job.driver_id is None:
        return None, None, job
    return "driver", job.driver_id, job


def _task(db: Session, me: UUID, order: Any, coll: CodCollection | None) -> CodTaskOut:
    if coll is None:
        raise not_found(E_NO_COD)
    role, collector_id, job = _collector(db, order)
    can_collect = (coll.status == "pending" and collector_id == me and coll.code_attempts < MAX_CODE_ATTEMPTS
                   and (role == "farmer" or (job is not None and value_of(job.status) == TransportJobStatus.IN_PROGRESS.value)))
    expected = coll.amount_expected
    if coll.status == "pending":
        expected = order_charges(db, order, with_cod=True).due
    remittance = None
    if coll.status == "collected" and coll.collector_id == me:
        own = pending_by_user(db, order.order_id).get(me, ZERO)
        remittance = max(ZERO, money(coll.amount_collected - own))
    buyer = db.execute(select(UserModel.full_name).where(UserModel.user_id == order.buyer_id)).scalar_one_or_none()
    return CodTaskOut(
        order_id=order.order_id, collection_id=coll.collection_id, payment_id=coll.payment_id, status=coll.status,
        amount_expected=expected, amount_collected=coll.amount_collected, crop_name=crop_of(db, order.order_id),
        buyer_name=buyer, can_collect=can_collect, locked=coll.code_attempts >= MAX_CODE_ATTEMPTS,
        attempts_left=max(0, MAX_CODE_ATTEMPTS - coll.code_attempts), collected_at=coll.collected_at,
        reconciled_at=coll.reconciled_at, remittance_due=remittance, failure_reason=coll.failure_reason,
    )


def _latest_collection(db: Session, order_id: UUID, *, lock: bool = False) -> CodCollection | None:
    query = (select(CodCollection).where(CodCollection.order_id == order_id)
             .order_by(CodCollection.created_at.desc()).limit(1).execution_options(populate_existing=True))
    if lock:
        query = query.with_for_update()
    return db.execute(query).scalar_one_or_none()


def _fresh(db: Session, collection_id: UUID) -> CodCollection:
    """Re-read a collection after a Core UPDATE (the session's copy would be stale)."""
    return db.execute(select(CodCollection).where(CodCollection.collection_id == collection_id)
                      .execution_options(populate_existing=True)).scalar_one()


def _visible_to(db: Session, me: UUID, order: Any) -> bool:
    if me == order.farmer_id:
        return True
    return db.execute(
        select(TransportJob.job_id).join(TransportJobOrder, TransportJobOrder.job_id == TransportJob.job_id)
        .where(TransportJobOrder.order_id == order.order_id, TransportJob.driver_id == me)
    ).first() is not None


def cod_task(db: Session, me: UserModel, order_id: UUID) -> CodTaskOut:
    order = order_row(db, order_id)
    if order is None or not _visible_to(db, me.user_id, order):
        raise not_found("This order was not found.")
    return _task(db, me.user_id, order, _latest_collection(db, order_id))


def my_cod_tasks(db: Session, me: UserModel, *, page: int, page_size: int) -> Page[CodTaskOut]:
    """COD collections this user collects (driver deliveries, or the farmer's own sales)."""
    driver_orders = (
        select(TransportJobOrder.order_id).join(TransportJob, TransportJob.job_id == TransportJobOrder.job_id)
        .where(TransportJob.driver_id == me.user_id, TransportJob.status != TransportJobStatus.CANCELLED)
    )
    farmer_orders = select(Order.order_id).where(Order.farmer_id == me.user_id)
    base = select(CodCollection.collection_id).where(
        CodCollection.order_id.in_(driver_orders.union(farmer_orders)),
        CodCollection.status.in_(("pending", "collected", "reconciled", "failed")),
    )
    total = db.execute(select(func.count()).select_from(base.subquery())).scalar_one()
    rows = db.execute(
        select(CodCollection).where(CodCollection.collection_id.in_(base))
        .order_by(CodCollection.created_at.desc()).limit(page_size).offset((page - 1) * page_size)
    ).scalars().all()
    items = []
    for coll in rows:
        order = order_row(db, coll.order_id)
        role, collector_id, _job = _collector(db, order)
        # A farmer whose order a driver delivers sees nothing to collect here.
        if coll.status == "pending" and collector_id != me.user_id:
            continue
        if coll.status != "pending" and coll.collector_id not in (None, me.user_id):
            continue
        items.append(_task(db, me.user_id, order, coll))
    return Page[CodTaskOut](items=items, total=total, page=page, page_size=page_size, pages=page_count(total, page_size))


# ---------------------------------------------------------------------------
# collecting
# ---------------------------------------------------------------------------
def collect_cod(db: Session, me: UserModel, order_id: UUID, body: CodCollectIn) -> CodTaskOut:
    with write_transaction(db):
        order = lock_order(db, order_id)
        if not _visible_to(db, me.user_id, order):
            raise not_found("This order was not found.")
        payment = db.execute(
            select(OrderPayment).where(OrderPayment.order_id == order_id, OrderPayment.status == "cod_pending")
            .with_for_update().execution_options(populate_existing=True)
        ).scalar_one_or_none()
        if payment is None:
            coll = _latest_collection(db, order_id)
            if coll is not None and coll.status in ("collected", "reconciled") and coll.collector_id == me.user_id:
                return _task(db, me.user_id, order, coll)  # already collected: a retried request
            raise conflict(E_NO_COD)
        coll = db.execute(
            select(CodCollection).where(CodCollection.payment_id == payment.payment_id).with_for_update()
            .execution_options(populate_existing=True)
        ).scalar_one()
        role, collector_id, job = _collector(db, order)
        if role is None:
            raise conflict(E_WAIT_DRIVER)
        if collector_id != me.user_id:
            raise forbidden(E_NOT_COLLECTOR_DRIVER if role == "driver" else E_NOT_COLLECTOR_FARMER)
        if role == "driver" and value_of(job.status) != TransportJobStatus.IN_PROGRESS.value:
            raise conflict(E_START_FIRST)
        if coll.code_attempts >= MAX_CODE_ATTEMPTS:
            raise conflict(E_LOCKED)
        if not secrets.compare_digest(body.code, coll.delivery_code):
            attempts = coll.code_attempts + 1
            db.execute(update(CodCollection).where(CodCollection.collection_id == coll.collection_id)
                       .values(code_attempts=attempts, updated_at=func.clock_timestamp())
                       .execution_options(synchronize_session=False))
            payment_event(db, payment.payment_id, "cod_code_wrong", actor_id=me.user_id, detail={"attempt": attempts})
            if attempts >= MAX_CODE_ATTEMPTS:
                notify(db, admin_ids(db), type=NotificationType.SYSTEM, title="COD collection locked",
                       body=f"Order {str(order_id)[:8]}: {MAX_CODE_ATTEMPTS} wrong delivery codes.",
                       ref_type="cod", ref_id=coll.collection_id)
                notify(db, [order.buyer_id], type=NotificationType.ORDER_UPDATE, title="COD collection locked",
                       body="Too many wrong delivery codes were entered. Biponi support will contact you.",
                       ref_type=REF_TYPE, ref_id=order_id)
                raise CommitThenRaise(conflict(E_LOCKED))
            raise CommitThenRaise(invalid(E_CODE.format(n=MAX_CODE_ATTEMPTS - attempts)))

        charges = order_charges(db, order, with_cod=True)
        expected = charges.due
        if expected <= ZERO:
            raise conflict(E_NO_COD)
        if money(body.amount) != expected:
            raise invalid(E_AMOUNT.format(n=taka(expected)))
        parts = charges.remaining_parts()
        if money(sum(parts.values(), ZERO)) != expected:
            logger.error("Order %s: COD parts %s do not add up to %s.", order_id, parts, expected)
            raise conflict("This payment needs a review by Biponi support before the cash can be collected.")
        db.execute(
            update(OrderPayment).where(OrderPayment.payment_id == payment.payment_id, OrderPayment.status == "cod_pending")
            .values(status="cash_collected", amount=expected, subtotal=parts["subtotal"],
                    delivery_fee=parts["delivery_fee"], platform_fee=parts["platform_fee"], cod_fee=parts["cod_fee"],
                    paid_at=func.clock_timestamp(), updated_at=func.clock_timestamp())
            .execution_options(synchronize_session=False)
        )
        db.execute(
            update(CodCollection).where(CodCollection.collection_id == coll.collection_id)
            .values(status="collected", collector_id=me.user_id, job_id=job.job_id if job is not None else None,
                    amount_expected=expected, amount_collected=expected, collected_at=func.clock_timestamp(),
                    updated_at=func.clock_timestamp())
            .execution_options(synchronize_session=False)
        )
        payment_event(db, payment.payment_id, "cash_collected", from_status="cod_pending", to_status="cash_collected",
                      actor_id=me.user_id, detail={"amount": f"{expected:.2f}", "collector": role})
        post_journal(
            db, key=f"cod:{coll.collection_id}", kind="cod_collected", order_id=order_id,
            payment_id=payment.payment_id, collection_id=coll.collection_id, created_by=me.user_id,
            memo=f"Cash on delivery collected by the {role}",
            lines=[Line("cash_held", expected, user_id=me.user_id, order_id=order_id),
                   Line("order_escrow", -expected, order_id=order_id)],
        )
        crop = crop_of(db, order_id)
        notify(db, [order.buyer_id], type=NotificationType.ORDER_UPDATE, title="Cash payment recorded",
               body=f"{crop}: {taka(expected)} paid in cash.", ref_type=REF_TYPE, ref_id=order_id)
        if role == "driver":
            notify(db, [order.farmer_id], type=NotificationType.ORDER_UPDATE, title="Cash collected for your order",
                   body=f"{crop}: {taka(expected)}.", ref_type=REF_TYPE, ref_id=order_id)
        else:
            # The farmer handed the goods over in person: that is the delivery.
            db.execute(
                update(Order).where(Order.order_id == order_id, Order.status == OrderStatus.CONFIRMED)
                .values(status=OrderStatus.DELIVERED).execution_options(synchronize_session=False)
            )
            notify(db, [order.buyer_id], type=NotificationType.ORDER_UPDATE, title="Order handed over",
                   body=f"{crop}: received.", ref_type=REF_TYPE, ref_id=order_id)
            try_allocate(db, order_id, actor_id=me.user_id)
        return _task(db, me.user_id, lock_order(db, order_id), _fresh(db, coll.collection_id))


def fail_cod(db: Session, me: UserModel, order_id: UUID, body: ReasonIn) -> CodTaskOut:
    """The collector could not get the cash (buyer refused, absent, ...)."""
    with write_transaction(db):
        order = lock_order(db, order_id)
        if not _visible_to(db, me.user_id, order):
            raise not_found("This order was not found.")
        payment = db.execute(
            select(OrderPayment).where(OrderPayment.order_id == order_id, OrderPayment.status == "cod_pending")
            .with_for_update()
        ).scalar_one_or_none()
        if payment is None:
            raise conflict(E_NO_COD)
        role, collector_id, _job = _collector(db, order)
        if collector_id != me.user_id:
            raise forbidden(E_NOT_COLLECTOR_DRIVER if role == "driver" else E_NOT_COLLECTOR_FARMER)
        db.execute(update(OrderPayment).where(OrderPayment.payment_id == payment.payment_id)
                   .values(status="cod_failed", failure_reason=body.reason, updated_at=func.clock_timestamp())
                   .execution_options(synchronize_session=False))
        db.execute(update(CodCollection).where(CodCollection.payment_id == payment.payment_id)
                   .values(status="failed", failure_reason=body.reason, collector_id=me.user_id,
                           updated_at=func.clock_timestamp())
                   .execution_options(synchronize_session=False))
        payment_event(db, payment.payment_id, "cod_failed", from_status="cod_pending", to_status="cod_failed",
                      actor_id=me.user_id, detail={"reason": body.reason[:200]})
        crop = crop_of(db, order_id)
        notify(db, [order.buyer_id, order.farmer_id], exclude=me.user_id, type=NotificationType.ORDER_UPDATE,
               title="Cash on delivery not collected", body=f"{crop}: {body.reason[:200]}", ref_type=REF_TYPE,
               ref_id=order_id)
        notify(db, admin_ids(db), type=NotificationType.SYSTEM, title="Cash on delivery not collected",
               body=f"Order {str(order_id)[:8]}: {body.reason[:200]}", ref_type="cod", ref_id=order_id)
        return _task(db, me.user_id, order, _latest_collection(db, order_id))


# ---------------------------------------------------------------------------
# hooks called by the delivery, transport and order services (same transaction)
# ---------------------------------------------------------------------------
def assert_cash_collected(db: Session, order_ids: Iterable[UUID]) -> None:
    """Before a driver marks a delivery complete: no COD cash may be left uncollected."""
    ids = list(order_ids)
    if not ids:
        return
    if db.execute(select(OrderPayment.payment_id).where(OrderPayment.order_id.in_(ids),
                                                         OrderPayment.status == "cod_pending")).first():
        raise conflict(E_UNCOLLECTED)


def on_orders_delivered(db: Session, order_ids: Iterable[UUID], *, actor_id: UUID | None = None) -> None:
    for order_id in order_ids:
        if try_allocate(db, order_id, actor_id=actor_id):
            continue
        order = order_row(db, order_id)
        if order is None or is_allocated(db, order_id):
            continue
        charges = order_charges(db, order)
        # Only orders already in the payment flow (a payment exists) get the reminder.
        if charges.due > ZERO and db.execute(select(OrderPayment.payment_id)
                                             .where(OrderPayment.order_id == order_id)).first():
            notify(db, [order.buyer_id], type=NotificationType.ORDER_UPDATE, title="Payment due",
                   body=f"{crop_of(db, order_id)}: {taka(charges.due)} is still to be paid.",
                   ref_type=REF_TYPE, ref_id=order_id)


def refresh_cod_amount(db: Session, order_ids: Iterable[UUID]) -> None:
    """The delivery fee changed (driver assigned or transport cancelled): a waiting COD
    payment now expects the new total, and the buyer is told."""
    for order_id in order_ids:
        payment = db.execute(
            select(OrderPayment).where(OrderPayment.order_id == order_id, OrderPayment.status == "cod_pending")
            .with_for_update().execution_options(populate_existing=True)
        ).scalar_one_or_none()
        if payment is None:
            continue
        order = order_row(db, order_id)
        charges = order_charges(db, order, with_cod=True)
        parts = charges.remaining_parts()
        amount = money(sum(parts.values(), ZERO))
        if amount <= ZERO or amount == money(payment.amount):
            continue
        db.execute(update(OrderPayment).where(OrderPayment.payment_id == payment.payment_id)
                   .values(amount=amount, subtotal=parts["subtotal"], delivery_fee=parts["delivery_fee"],
                           platform_fee=parts["platform_fee"], cod_fee=parts["cod_fee"],
                           updated_at=func.clock_timestamp())
                   .execution_options(synchronize_session=False))
        db.execute(update(CodCollection).where(CodCollection.payment_id == payment.payment_id)
                   .values(amount_expected=amount, updated_at=func.clock_timestamp())
                   .execution_options(synchronize_session=False))
        payment_event(db, payment.payment_id, "amount_updated",
                      detail={"from": f"{money(payment.amount):.2f}", "to": f"{amount:.2f}"})
        notify(db, [order.buyer_id], type=NotificationType.ORDER_UPDATE, title="Cash on delivery amount updated",
               body=f"{crop_of(db, order_id)}: pay {taka(amount)} on delivery.", ref_type=REF_TYPE, ref_id=order_id)


def on_driver_assigned(db: Session, order_ids: Iterable[UUID], driver_id: UUID) -> None:
    ids = list(order_ids)
    refresh_cod_amount(db, ids)
    for order_id in ids:
        payment = db.execute(select(OrderPayment.amount).where(OrderPayment.order_id == order_id,
                                                               OrderPayment.status == "cod_pending")).first()
        if payment is not None:
            notify(db, [driver_id], type=NotificationType.ORDER_UPDATE, title="Collect cash on delivery",
                   body=f"{crop_of(db, order_id)}: collect {taka(payment.amount)} from the buyer.",
                   ref_type=REF_TYPE, ref_id=order_id)


# ---------------------------------------------------------------------------
# admin: reconciliation
# ---------------------------------------------------------------------------
def _admin_cod(db: Session, coll: CodCollection) -> AdminCodOut:
    name, role = None, None
    if coll.collector_id is not None:
        user = db.execute(select(UserModel.full_name, UserModel.role).where(UserModel.user_id == coll.collector_id)).one()
        name, role = user.full_name, value_of(user.role)
    due = None
    if coll.status == "collected":
        own = pending_by_user(db, coll.order_id).get(coll.collector_id, ZERO)
        due = max(ZERO, money(coll.amount_collected - own))
    return AdminCodOut(
        collection_id=coll.collection_id, order_id=coll.order_id, payment_id=coll.payment_id, status=coll.status,
        collector_id=coll.collector_id, collector_name=name, collector_role=role,
        amount_expected=coll.amount_expected, amount_collected=coll.amount_collected, remittance_due=due,
        remitted_amount=coll.remitted_amount, remittance_reference=coll.remittance_reference,
        locked=coll.code_attempts >= MAX_CODE_ATTEMPTS, code_attempts=coll.code_attempts,
        collected_at=coll.collected_at, reconciled_at=coll.reconciled_at, failure_reason=coll.failure_reason,
        created_at=coll.created_at,
    )


def admin_list(db: Session, *, status: str | None, page: int, page_size: int) -> Page[AdminCodOut]:
    base = select(CodCollection.collection_id)
    if status == "locked":
        base = base.where(CodCollection.status == "pending", CodCollection.code_attempts >= MAX_CODE_ATTEMPTS)
    elif status:
        base = base.where(CodCollection.status == status)
    total = db.execute(select(func.count()).select_from(base.subquery())).scalar_one()
    rows = db.execute(
        select(CodCollection).where(CodCollection.collection_id.in_(base))
        .order_by(CodCollection.updated_at.desc()).limit(page_size).offset((page - 1) * page_size)
    ).scalars().all()
    return Page[AdminCodOut](items=[_admin_cod(db, c) for c in rows], total=total, page=page, page_size=page_size,
                             pages=page_count(total, page_size))


def _lock_collection(db: Session, collection_id: UUID) -> CodCollection:
    order_id = db.execute(select(CodCollection.order_id).where(CodCollection.collection_id == collection_id)).scalar_one_or_none()
    if order_id is None:
        raise not_found(E_COLLECTION)
    lock_order(db, order_id)  # lock order: order -> collection
    return db.execute(
        select(CodCollection).where(CodCollection.collection_id == collection_id).with_for_update()
        .execution_options(populate_existing=True)
    ).scalar_one()


def reconcile(db: Session, admin: UserModel, collection_id: UUID, body: RemittanceIn) -> AdminCodOut:
    with write_transaction(db):
        coll = _lock_collection(db, collection_id)
        if coll.status == "reconciled":
            return _admin_cod(db, coll)
        if coll.status != "collected":
            raise conflict(E_RECONCILE_STATE)
        order_id = coll.order_id
        if not is_allocated(db, order_id) and not try_allocate(db, order_id, actor_id=admin.user_id):
            raise conflict(E_NOT_SETTLED)
        collector = coll.collector_id
        cash = money(coll.amount_collected)
        pending = pending_by_user(db, order_id)
        own = pending.pop(collector, ZERO)
        remit = max(ZERO, money(cash - own))
        kept = min(own, cash) if own > ZERO else ZERO
        if money(body.remitted_amount) != remit:
            raise invalid(E_REMIT.format(n=taka(remit)))
        lines = [
            Line("platform_cash", remit),
            Line("cash_held", -cash, user_id=collector, order_id=order_id),
            Line("wallet_pending", own, user_id=collector, order_id=order_id),
            # A share larger than the cash in hand: the rest becomes available.
            Line("wallet_available", -money(own - kept) if own > ZERO else ZERO, user_id=collector, order_id=order_id),
        ]
        for user_id, amount in pending.items():
            lines += [Line("wallet_pending", amount, user_id=user_id, order_id=order_id),
                      Line("wallet_available", -amount, user_id=user_id, order_id=order_id)]
        post_journal(db, key=f"codrec:{collection_id}", kind="cod_reconciled", lines=lines, order_id=order_id,
                     payment_id=coll.payment_id, collection_id=collection_id, created_by=admin.user_id,
                     memo=f"COD cash reconciled (reference {body.reference})")
        db.execute(update(CodCollection).where(CodCollection.collection_id == collection_id)
                   .values(status="reconciled", remitted_amount=remit, remittance_reference=body.reference,
                           reconciled_by=admin.user_id, reconciled_at=func.clock_timestamp(),
                           updated_at=func.clock_timestamp())
                   .execution_options(synchronize_session=False))
        payment_event(db, coll.payment_id, "cod_reconciled", actor_id=admin.user_id,
                      detail={"remitted": f"{remit:.2f}", "kept_by_collector": f"{kept:.2f}"})
        audit(db, admin.user_id, "cod.reconcile", "cod_collection", collection_id,
              {"order_id": order_id, "remitted": remit, "reference": body.reference, "kept_by_collector": kept})
        crop = crop_of(db, order_id)
        notify(db, [collector], type=NotificationType.ORDER_UPDATE, title="Cash remittance recorded",
               body=f"{crop}: {taka(remit)} received by Biponi.", ref_type="wallet", ref_id=order_id)
        notify(db, list(pending), type=NotificationType.ORDER_UPDATE, title="Earnings now available",
               body=f"{crop}: the cash payment was reconciled.", ref_type="wallet", ref_id=order_id)
        return _admin_cod(db, _fresh(db, collection_id))


def unlock(db: Session, admin: UserModel, collection_id: UUID) -> AdminCodOut:
    """After support has checked the buyer's identity: allow five more code attempts."""
    with write_transaction(db):
        coll = _lock_collection(db, collection_id)
        if coll.status != "pending":
            raise conflict("Only a collection that is still waiting for its cash can be unlocked.")
        db.execute(update(CodCollection).where(CodCollection.collection_id == collection_id)
                   .values(code_attempts=0, updated_at=func.clock_timestamp())
                   .execution_options(synchronize_session=False))
        payment_event(db, coll.payment_id, "cod_unlocked", actor_id=admin.user_id)
        audit(db, admin.user_id, "cod.unlock", "cod_collection", collection_id, {"attempts_before": coll.code_attempts})
        return _admin_cod(db, _fresh(db, collection_id))


def create_collection(db: Session, payment_id: UUID, order_id: UUID, amount) -> None:
    db.execute(insert(CodCollection).values(
        payment_id=payment_id, order_id=order_id, status="pending", delivery_code=new_delivery_code(),
        amount_expected=money(amount), created_at=func.clock_timestamp(), updated_at=func.clock_timestamp(),
    ))
