"""Refunds (migration 009).

A refund belongs to one settled payment and never exceeds what is still refundable on it.
Its split (product price / delivery fee / platform fees) decides who gives the money back:
  * while the order's money is still in escrow, the refund comes out of the escrow;
  * after the order was shared out, it is reversed proportionally: the farmer's share of the
    product price, the driver's share of the delivery fee, and Biponi's commission and fees.
    A reversal is a new ledger journal: nothing already posted is ever edited. A user whose
    earnings were already withdrawn can go negative; future earnings cover it.

Who does what:
  buyer   asks for a refund (status "requested"), with a reason
  system  approves a full refund by itself when a paid order is cancelled
  admin   approves (optionally changing the split), rejects, and processes it:
          bKash payments are refunded through bKash's refund API; cash (COD) payments are
          returned by hand and the admin records the reference.
"""

from __future__ import annotations

from typing import Any
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import func, insert, select, update
from sqlalchemy.orm import Session

from src.models.models import Crop, Listing, Order, OrderPayment, Refund
from src.models.models import User as UserModel
from src.schemas.enums import NotificationType
from src.schemas.finance import AdminRefundIn, AdminRefundOut, Page, ReasonIn, ReferenceIn, RefundOut, RefundSplitIn
from src.services.finance_common import (
    SETTLED,
    ZERO,
    Line,
    admin_ids,
    audit,
    balance,
    delivery_job,
    earnings_account,
    lock_order,
    money,
    payment_event,
    pct_of,
    post_journal,
    taka,
)
from src.services.notification_services import notify
from src.services.payment_provider import PaymentProvider, ProviderError
from src.services.trade_common import conflict, invalid, not_found, page_count, write_transaction

E_REFUND = "This refund was not found."
E_NOTHING = "There is nothing left to refund for this order."
E_OPEN = "A refund for this payment is already in progress."
E_STATE = "This refund cannot be changed now."
E_TOO_MUCH = "A refund can be at most {n} for this payment."
E_PART = "The {part} refund can be at most {n}."
E_PROVIDER = "bKash refunds are not available right now."

OPEN = ("requested", "approved", "processing")
COUNTED = ("requested", "approved", "processing", "completed")
REF_TYPE = "order"


def refund_out(row: Any) -> RefundOut:
    return RefundOut(
        refund_id=row.refund_id, order_id=row.order_id, payment_id=row.payment_id, method=row.method,
        status=row.status, amount=row.amount, product_amount=row.product_amount,
        delivery_amount=row.delivery_amount, fee_amount=row.fee_amount, reason=row.reason,
        decision_note=row.decision_note, provider_refund_trx_id=row.provider_refund_trx_id,
        reference=row.reference, failure_reason=row.failure_reason, created_at=row.created_at,
        decided_at=row.decided_at, completed_at=row.completed_at,
    )


def _fresh(db: Session, refund_id: UUID) -> Refund:
    """Re-read a refund after a Core UPDATE (the session's copy would be stale)."""
    return db.execute(select(Refund).where(Refund.refund_id == refund_id)
                      .execution_options(populate_existing=True)).scalar_one()


def refunds_for_order(db: Session, order_id: UUID) -> list[RefundOut]:
    rows = db.execute(select(Refund).where(Refund.order_id == order_id).order_by(Refund.created_at)).scalars().all()
    return [refund_out(r) for r in rows]


def _remaining(db: Session, payment: Any, *, excluding: UUID | None = None) -> dict[str, Any]:
    """What is still refundable on `payment`, per part and in total."""
    query = (
        select(func.coalesce(func.sum(Refund.product_amount), 0), func.coalesce(func.sum(Refund.delivery_amount), 0),
               func.coalesce(func.sum(Refund.fee_amount), 0))
        .where(Refund.payment_id == payment.payment_id, Refund.status.in_(COUNTED))
    )
    if excluding is not None:
        query = query.where(Refund.refund_id != excluding)
    product, delivery, fee = db.execute(query).one()
    parts = {
        "product": max(ZERO, money(payment.subtotal - money(product))),
        "delivery": max(ZERO, money(payment.delivery_fee - money(delivery))),
        "fee": max(ZERO, money(payment.platform_fee + payment.cod_fee - payment.discount - money(fee))),
    }
    parts["total"] = money(parts["product"] + parts["delivery"] + parts["fee"])
    return parts


def _check_split(remaining: dict[str, Any], product, delivery, fee) -> None:
    for name, label, amount in (("product", "product", product), ("delivery", "delivery fee", delivery),
                                ("fee", "platform fee", fee)):
        if money(amount) > remaining[name]:
            raise invalid(E_PART.format(part=label, n=taka(remaining[name])))
    if money(product + delivery + fee) > remaining["total"]:
        raise invalid(E_TOO_MUCH.format(n=taka(remaining["total"])))


def create_refund(db: Session, *, order: Any, payment: Any, product, delivery, fee, reason: str,
                  requested_by: UUID, approved_by: UUID | None = None, auto: bool = False) -> UUID | None:
    """Insert a refund inside the caller's transaction (amounts already checked).
    `auto`: approved by the system (cancelled paid order, unearned delivery fee)."""
    amount = money(money(product) + money(delivery) + money(fee))
    if amount <= ZERO:
        return None
    open_ = db.execute(
        select(Refund.refund_id).where(Refund.payment_id == payment.payment_id, Refund.status.in_(OPEN))
    ).first()
    if open_ is not None:
        if auto:
            return None  # an admin is already handling this payment's refund
        raise conflict(E_OPEN)
    approved = auto or approved_by is not None
    refund_id = db.execute(insert(Refund).values(
        order_id=order.order_id, payment_id=payment.payment_id, buyer_id=order.buyer_id,
        method="bkash" if payment.method == "bkash" else "cash",
        status="approved" if approved else "requested",
        amount=amount, product_amount=money(product), delivery_amount=money(delivery), fee_amount=money(fee),
        reason=reason, requested_by=requested_by, decided_by=approved_by,
        decided_at=func.clock_timestamp() if approved else None,
        created_at=func.clock_timestamp(), updated_at=func.clock_timestamp(),
    ).returning(Refund.refund_id)).scalar_one()
    payment_event(db, payment.payment_id, "refund_created", actor_id=requested_by,
                  detail={"refund_id": str(refund_id), "amount": f"{amount:.2f}", "auto": auto})
    if approved:
        notify(db, [order.buyer_id], type=NotificationType.ORDER_UPDATE, title="Refund approved",
               body=f"{taka(amount)} will be returned to you.", ref_type=REF_TYPE, ref_id=order.order_id)
    notify(db, admin_ids(db), type=NotificationType.SYSTEM,
           title="Refund to process" if approved else "Refund requested",
           body=f"{taka(amount)} for order {str(order.order_id)[:8]}.", ref_type="refund", ref_id=refund_id)
    return refund_id


def auto_refund_payment(db: Session, order: Any, payment: Any, *, reason: str, actor: UUID,
                        delivery_only: Any = None) -> UUID | None:
    """System refund of everything still refundable on a payment (or only `delivery_only`
    of its delivery fee). Never raises for an open refund: an admin already has it."""
    remaining = _remaining(db, payment)
    if delivery_only is not None:
        delivery = min(money(delivery_only), remaining["delivery"])
        rest = money(money(delivery_only) - delivery)
        product = min(rest, remaining["product"])
        return create_refund(db, order=order, payment=payment, product=product, delivery=delivery, fee=ZERO,
                             reason=reason, requested_by=actor, auto=True)
    return create_refund(db, order=order, payment=payment, product=remaining["product"],
                         delivery=remaining["delivery"], fee=remaining["fee"], reason=reason,
                         requested_by=actor, auto=True)


# ---------------------------------------------------------------------------
# buyer
# ---------------------------------------------------------------------------
def request_refund(db: Session, me: UserModel, order_id: UUID, body: ReasonIn) -> RefundOut:
    with write_transaction(db):
        order = lock_order(db, order_id)
        if order.buyer_id != me.user_id:
            raise not_found("This order was not found.")
        payments = db.execute(
            select(OrderPayment).where(OrderPayment.order_id == order_id, OrderPayment.status.in_(SETTLED))
            .order_by(OrderPayment.paid_at.desc()).with_for_update()
        ).scalars().all()
        target = None
        for payment in payments:
            remaining = _remaining(db, payment)
            if remaining["total"] > ZERO:
                target, parts = payment, remaining
                break
        if target is None:
            raise conflict(E_NOTHING)
        refund_id = create_refund(db, order=order, payment=target, product=parts["product"],
                                  delivery=parts["delivery"], fee=parts["fee"], reason=body.reason,
                                  requested_by=me.user_id)
        notify(db, [order.farmer_id], type=NotificationType.ORDER_UPDATE, title="Buyer asked for a refund",
               body=body.reason[:200], ref_type=REF_TYPE, ref_id=order_id)
    return refund_out(_fresh(db, refund_id))


# ---------------------------------------------------------------------------
# posting a completed refund
# ---------------------------------------------------------------------------
def _post_refund(db: Session, refund: Refund, actor: UUID) -> None:
    order_id = refund.order_id
    order = db.execute(select(Order.order_id, Order.farmer_id, Order.buyer_id).where(Order.order_id == order_id)).one()
    escrow = -balance(db, "order_escrow", order_id=order_id)
    amount = money(refund.amount)
    if escrow >= amount:
        # Not shared out yet (or a leftover kept back): straight from the escrow.
        lines = [Line("order_escrow", amount, order_id=order_id), Line("platform_cash", -amount)]
    else:
        payment = db.get(OrderPayment, refund.payment_id)
        from src.models.models import FinanceSettings

        settings = db.get(FinanceSettings, payment.settings_id)
        product = money(refund.product_amount)
        delivery = money(refund.delivery_amount)
        farmer_part = money(product - pct_of(product, settings.farmer_commission_pct))
        job = delivery_job(db, order_id)
        driver_id = job.driver_id if job is not None and delivery > ZERO else None
        driver_part = money(delivery - pct_of(delivery, settings.driver_commission_pct)) if driver_id else ZERO
        revenue_part = money(amount - farmer_part - driver_part)
        account = earnings_account(db, order_id)
        lines = [
            Line(account, farmer_part, user_id=order.farmer_id, order_id=order_id),
            Line(account, driver_part, user_id=driver_id, order_id=order_id),
            Line("platform_revenue", revenue_part),
            Line("platform_cash", -amount),
        ]
    post_journal(db, key=f"refund:{refund.refund_id}", kind="refund", lines=lines, order_id=order_id,
                 payment_id=refund.payment_id, refund_id=refund.refund_id, created_by=actor,
                 memo=f"Refund to buyer ({refund.method})")


def _complete(db: Session, refund: Refund, actor: UUID, *, provider_trx: str | None = None,
              reference: str | None = None) -> None:
    _post_refund(db, refund, actor)
    db.execute(
        update(Refund).where(Refund.refund_id == refund.refund_id)
        .values(status="completed", provider_refund_trx_id=provider_trx, reference=reference,
                completed_at=func.clock_timestamp(), updated_at=func.clock_timestamp(), failure_reason=None)
        .execution_options(synchronize_session=False)
    )
    payment_event(db, refund.payment_id, "refund_completed", actor_id=actor,
                  detail={"refund_id": str(refund.refund_id), "amount": f"{money(refund.amount):.2f}"})
    order = db.execute(select(Order.buyer_id, Order.farmer_id).where(Order.order_id == refund.order_id)).one()
    notify(db, [order.buyer_id], type=NotificationType.ORDER_UPDATE, title="Refund completed",
           body=f"{taka(refund.amount)} was returned to you.", ref_type=REF_TYPE, ref_id=refund.order_id)
    if money(refund.product_amount) > ZERO:
        notify(db, [order.farmer_id], type=NotificationType.ORDER_UPDATE, title="Refund issued for your sale",
               body=f"{taka(refund.product_amount)} of the product price was refunded to the buyer.",
               ref_type=REF_TYPE, ref_id=refund.order_id)


# ---------------------------------------------------------------------------
# admin
# ---------------------------------------------------------------------------
def _lock(db: Session, refund_id: UUID) -> Refund:
    refund = db.execute(
        select(Refund).where(Refund.refund_id == refund_id).with_for_update().execution_options(populate_existing=True)
    ).scalar_one_or_none()
    if refund is None:
        raise not_found(E_REFUND)
    return refund


def _lock_order_of(db: Session, refund_id: UUID) -> Any:
    order_id = db.execute(select(Refund.order_id).where(Refund.refund_id == refund_id)).scalar_one_or_none()
    if order_id is None:
        raise not_found(E_REFUND)
    return lock_order(db, order_id)  # lock order: order -> refund


def admin_create(db: Session, admin: UserModel, order_id: UUID, body: AdminRefundIn) -> RefundOut:
    """An admin refunds part or all of the latest settled payment of an order."""
    with write_transaction(db):
        order = lock_order(db, order_id)
        payment = db.execute(
            select(OrderPayment).where(OrderPayment.order_id == order_id, OrderPayment.status.in_(SETTLED))
            .order_by(OrderPayment.paid_at.desc()).limit(1).with_for_update()
        ).scalar_one_or_none()
        if payment is None:
            raise conflict(E_NOTHING)
        _check_split(_remaining(db, payment), body.product_amount, body.delivery_amount, body.fee_amount)
        refund_id = create_refund(db, order=order, payment=payment, product=body.product_amount,
                                  delivery=body.delivery_amount, fee=body.fee_amount, reason=body.reason,
                                  requested_by=admin.user_id, approved_by=admin.user_id)
        if refund_id is None:
            raise invalid("Enter an amount to refund.")
        audit(db, admin.user_id, "refund.create", "refund", refund_id,
              {"order_id": order_id, "product": body.product_amount, "delivery": body.delivery_amount,
               "fee": body.fee_amount, "reason": body.reason})
    return refund_out(_fresh(db, refund_id))


def approve(db: Session, admin: UserModel, refund_id: UUID, body: RefundSplitIn) -> RefundOut:
    with write_transaction(db):
        _lock_order_of(db, refund_id)
        refund = _lock(db, refund_id)
        if refund.status == "approved":
            return refund_out(refund)
        if refund.status != "requested":
            raise conflict(E_STATE)
        product, delivery, fee = refund.product_amount, refund.delivery_amount, refund.fee_amount
        if money(body.product_amount + body.delivery_amount + body.fee_amount) > ZERO:
            product, delivery, fee = body.product_amount, body.delivery_amount, body.fee_amount
        payment = db.get(OrderPayment, refund.payment_id)
        _check_split(_remaining(db, payment, excluding=refund_id), product, delivery, fee)
        db.execute(
            update(Refund).where(Refund.refund_id == refund_id)
            .values(status="approved", product_amount=money(product), delivery_amount=money(delivery),
                    fee_amount=money(fee), amount=money(money(product) + money(delivery) + money(fee)),
                    decided_by=admin.user_id, decided_at=func.clock_timestamp(), decision_note=body.note,
                    updated_at=func.clock_timestamp())
            .execution_options(synchronize_session=False)
        )
        audit(db, admin.user_id, "refund.approve", "refund", refund_id,
              {"product": product, "delivery": delivery, "fee": fee, "note": body.note})
        notify(db, [refund.buyer_id], type=NotificationType.ORDER_UPDATE, title="Refund approved",
               body=f"{taka(money(product) + money(delivery) + money(fee))} will be returned to you.",
               ref_type=REF_TYPE, ref_id=refund.order_id)
    return refund_out(_fresh(db, refund_id))


def reject(db: Session, admin: UserModel, refund_id: UUID, body: ReasonIn) -> RefundOut:
    with write_transaction(db):
        _lock_order_of(db, refund_id)
        refund = _lock(db, refund_id)
        if refund.status == "rejected":
            return refund_out(refund)
        if refund.status not in ("requested", "approved", "failed"):
            raise conflict(E_STATE)
        db.execute(
            update(Refund).where(Refund.refund_id == refund_id)
            .values(status="rejected", decided_by=admin.user_id, decided_at=func.clock_timestamp(),
                    decision_note=body.reason, updated_at=func.clock_timestamp())
            .execution_options(synchronize_session=False)
        )
        audit(db, admin.user_id, "refund.reject", "refund", refund_id, {"reason": body.reason})
        notify(db, [refund.buyer_id], type=NotificationType.ORDER_UPDATE, title="Refund request declined",
               body=body.reason[:200], ref_type=REF_TYPE, ref_id=refund.order_id)
    return refund_out(_fresh(db, refund_id))


def process(db: Session, admin: UserModel, refund_id: UUID, provider: PaymentProvider | None,
            body: ReferenceIn | None) -> RefundOut:
    """Carry out an approved refund. Cash: the admin returned it by hand and gives the
    reference. bKash: refunded through bKash; a timeout leaves it "processing" and calling
    this again first asks bKash whether the earlier attempt went through."""
    with write_transaction(db):
        _lock_order_of(db, refund_id)
        refund = _lock(db, refund_id)
        if refund.status == "completed":
            return refund_out(refund)
        if refund.status not in ("approved", "processing", "failed"):
            raise conflict(E_STATE)
        if refund.method == "cash":
            if body is None:
                raise invalid("Enter the reference of the cash refund.")
            _complete(db, refund, admin.user_id, reference=body.reference)
            audit(db, admin.user_id, "refund.complete_cash", "refund", refund_id, {"reference": body.reference})
            return refund_out(_fresh(db, refund_id))
        if provider is None:
            raise HTTPException(status_code=503, detail=E_PROVIDER)
        resuming = refund.status == "processing"
        db.execute(
            update(Refund).where(Refund.refund_id == refund_id)
            .values(status="processing", updated_at=func.clock_timestamp())
            .execution_options(synchronize_session=False)
        )
        payment = db.get(OrderPayment, refund.payment_id)
        audit(db, admin.user_id, "refund.process", "refund", refund_id, {"resuming": resuming})
        provider_payment_id, trx_id = payment.provider_payment_id, payment.provider_trx_id
        amount, reason, payment_id = money(refund.amount), refund.reason, refund.payment_id
        sku = f"order-{str(payment.order_id)[:8]}"

    result = None
    try:
        if resuming:
            status_ = provider.refund_status(provider_payment_id=provider_payment_id, trx_id=trx_id)
            if status_.status in ("completed", "pending"):
                result = status_
        if result is None:
            result = provider.refund(provider_payment_id=provider_payment_id, trx_id=trx_id, amount=amount,
                                     reason=reason, sku=sku)
    except ProviderError as exc:
        if exc.kind in ("timeout", "unavailable"):
            return refund_out(_fresh(db, refund_id))  # still processing; try again later
        with write_transaction(db):
            _lock_order_of(db, refund_id)
            _lock(db, refund_id)
            db.execute(
                update(Refund).where(Refund.refund_id == refund_id, Refund.status == "processing")
                .values(status="failed", failure_reason=f"bKash refused the refund ({exc.code or 'error'}).",
                        updated_at=func.clock_timestamp())
                .execution_options(synchronize_session=False)
            )
            payment_event(db, payment_id, "refund_failed", actor_id=admin.user_id, detail=exc.raw)
        return refund_out(_fresh(db, refund_id))

    with write_transaction(db):
        _lock_order_of(db, refund_id)
        refund = _lock(db, refund_id)
        if refund.status != "processing":
            return refund_out(refund)
        if result.status == "completed":
            _complete(db, refund, admin.user_id, provider_trx=result.refund_trx_id)
        elif result.status == "failed":
            db.execute(
                update(Refund).where(Refund.refund_id == refund_id)
                .values(status="failed", failure_reason=f"bKash refused the refund ({result.error_code or 'error'}).",
                        updated_at=func.clock_timestamp())
                .execution_options(synchronize_session=False)
            )
            payment_event(db, refund.payment_id, "refund_failed", actor_id=admin.user_id, detail=result.raw)
    return refund_out(_fresh(db, refund_id))


def admin_list(db: Session, *, status: str | None, page: int, page_size: int) -> Page[AdminRefundOut]:
    base = select(Refund.refund_id)
    if status:
        base = base.where(Refund.status == status)
    total = db.execute(select(func.count()).select_from(base.subquery())).scalar_one()
    rows = db.execute(
        select(Refund, UserModel.full_name, OrderPayment.method, OrderPayment.amount)
        .join(UserModel, UserModel.user_id == Refund.buyer_id)
        .join(OrderPayment, OrderPayment.payment_id == Refund.payment_id)
        .where(Refund.refund_id.in_(base))
        .order_by(Refund.created_at.desc()).limit(page_size).offset((page - 1) * page_size)
    ).all()
    items = [
        AdminRefundOut(**refund_out(r).model_dump(), buyer_name=name, payment_method=method, payment_amount=amount)
        for r, name, method, amount in rows
    ]
    return Page[AdminRefundOut](items=items, total=total, page=page, page_size=page_size,
                                pages=page_count(total, page_size))


def crop_of_order(db: Session, order_id: UUID) -> str | None:
    return db.execute(
        select(Crop.name_en).select_from(Order).join(Listing, Listing.listing_id == Order.listing_id)
        .join(Crop, Crop.crop_id == Listing.crop_id).where(Order.order_id == order_id)
    ).scalar_one_or_none()
