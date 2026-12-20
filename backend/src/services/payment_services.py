"""Buyer payments: checkout, bKash, Cash on Delivery (migration 009).

Nothing the browser says about money is trusted:
  * the amount is computed here from the order (src/services/finance_common.order_charges);
  * an order is paid only after bKash itself confirms the transaction (Execute Payment, or
    Query Payment when Execute times out or was already done) and the confirmed amount,
    currency, invoice number and payment id all match what was created; the bKash
    transaction id may be used once;
  * the return page's "status=success" only starts that verification; it never marks
    anything paid by itself;
  * the buyer's bKash PIN and OTP are entered on bKash's own page: Biponi never sees them.

bKash flow:
  1. POST /api/orders/{id}/payments/bkash  -> a payment row (initiated) is written FIRST, then
     bKash's Create Payment is called outside any transaction, then the session is stored.
     The buyer is sent to bKash's page (redirect_url).
  2. bKash sends the buyer back to the frontend's /payments/bkash/return page, which calls
     POST /api/payments/bkash/callback with bKash's paymentID and status.
  3. The server claims the payment (initiated -> verifying, a conditional UPDATE: a
     duplicate callback finds nothing to claim), executes it with bKash, verifies, and
     records it: payment "paid", ledger journal "payment:<id>", notifications.
  4. Anything left unfinished (timeouts, a closed browser) is settled later by asking bKash
     (refresh_payment), lazily when the buyer looks at the payment, or by an admin. Execute is
     sent at most once per payment (only by the callback that claimed it): bKash runs a payment
     id once, so after a lost answer only Query Payment decides.
"""

from __future__ import annotations

import logging
from datetime import timedelta
from typing import Any
from uuid import UUID

from sqlalchemy import func, insert, select, update
from sqlalchemy.orm import Session

from src.core.config import get_config
from src.models.models import CodCollection, Crop, GroupBuy, Listing, Order, OrderPayment, PaymentEvent, Refund
from src.models.models import User as UserModel
from src.schemas.enums import NotificationType, OrderStatus
from src.schemas.finance import (
    BkashCallbackIn,
    Breakdown,
    CodOut,
    OrderPaymentBadge,
    OrderPaymentOut,
    Page,
    PaymentConfigOut,
    PaymentDetailOut,
    PaymentEventOut,
    PaymentListItem,
    PaymentOptions,
    PaymentOut,
    ReconcileOut,
    StartPaymentIn,
    StartPaymentOut,
)
from src.services import payment_terms, settlement_services
from src.services.payment_terms import FULL_ADVANCE
from src.services.finance_common import (
    BKASH_LIVE,
    BKASH_SESSION_MINUTES,
    BKASH_VERIFY_GIVE_UP_MINUTES,
    COD_ORDER,
    LIVE,
    MAX_CODE_ATTEMPTS,
    PAYABLE_ORDER,
    SETTLED,
    ZERO,
    Charges,
    Line,
    admin_ids,
    current_settings,
    delivery_job,
    lock_order,
    money,
    order_charges,
    order_row,
    order_terms,
    payment_event,
    post_journal,
    split_amount,
    taka,
    unavailable,
    value_of,
)
from src.services.notification_services import notify
from src.services.payment_provider import (
    ALREADY_EXECUTED,
    PaymentProvider,
    ProviderError,
    ProviderPayment,
    failure_reason,
)
from src.services.refund_services import OPEN as OPEN_REFUNDS
from src.services.refund_services import auto_refund_payment, refunds_for_order
from src.services.trade_common import conflict, db_clock, dhaka_today, invalid, not_found, page_count, write_transaction
from src.core.config import Config

logger = logging.getLogger(__name__)

E_ORDER = "This order was not found."
E_PAYMENT = "This payment was not found."
E_NOT_PAYABLE = "This order cannot be paid now."
E_PAID = "This order is already paid."
E_GROUP_OPEN = "This order belongs to a group deal that is still open. Pay once the group closes."
E_VERIFYING = "A payment for this order is being confirmed. Please wait a moment."
E_PREPARING = "A payment for this order is being prepared. Please try again in a moment."
E_BKASH_OFF = "bKash payment is not available right now."
E_COD_OFF = "Cash on Delivery is not available right now."
E_COD_STATUS = "Cash on Delivery can only be chosen before the order is delivered."
E_COD_LIMIT = "Cash on Delivery is available for orders up to {n}."
E_BKASH_START = "bKash could not start the payment. Please try again."
E_IDEMPOTENCY = "This request was already used for a different payment."
E_RECEIPT = "Only an order handed over without Biponi transport can be confirmed here."
E_RECEIPT_COD = "Pay the cash at handover: the farmer records it with your delivery code."
E_CANNOT_CANCEL = "This payment can no longer be cancelled."
E_NOTHING_YET = "Nothing is payable yet under the agreed payment terms. You can still pay everything now."
E_COD_TERMS = "This order was agreed as full payment in advance: please pay with bKash before delivery."
E_NO_FEE = "There is no confirmation fee left to pay on this order."

REF_TYPE = "order"

config = Config()

def _bkash_mock_enabled() -> bool:
    return config.BKASH_MOCK_MODE

# ---------------------------------------------------------------------------
# views
# ---------------------------------------------------------------------------
def _refunded_by_payment(db: Session, payment_ids: list[UUID]) -> dict[UUID, Any]:
    if not payment_ids:
        return {}
    rows = db.execute(
        select(Refund.payment_id, func.sum(Refund.amount))
        .where(Refund.payment_id.in_(payment_ids), Refund.status == "completed").group_by(Refund.payment_id)
    ).all()
    return {pid: money(total) for pid, total in rows}


def payment_out(p: Any, refunded: Any = ZERO, *, show_redirect: bool = False) -> PaymentOut:
    return PaymentOut(
        payment_id=p.payment_id, order_id=p.order_id, method=p.method, status=p.status, amount=p.amount,
        currency=p.currency,
        breakdown=Breakdown(subtotal=p.subtotal, delivery_fee=p.delivery_fee, platform_fee=p.platform_fee,
                            cod_fee=p.cod_fee, discount=p.discount, total=p.amount),
        provider_trx_id=p.provider_trx_id, payer_account=p.payer_account,
        redirect_url=p.redirect_url if show_redirect and p.status == "initiated" else None,
        failure_reason=p.failure_reason, refunded_amount=refunded, expires_at=p.expires_at, paid_at=p.paid_at,
        created_at=p.created_at, updated_at=p.updated_at,
    )


def _crop_and_names(db: Session, order_ids: list[UUID]) -> dict[UUID, Any]:
    if not order_ids:
        return {}
    farmer = UserModel.__table__.alias("farmer")
    buyer = UserModel.__table__.alias("buyer")
    rows = db.execute(
        select(Order.order_id, Crop.name_en, farmer.c.full_name.label("farmer_name"), buyer.c.full_name.label("buyer_name"))
        .join(Listing, Listing.listing_id == Order.listing_id).join(Crop, Crop.crop_id == Listing.crop_id)
        .join(farmer, farmer.c.user_id == Order.farmer_id).join(buyer, buyer.c.user_id == Order.buyer_id)
        .where(Order.order_id.in_(order_ids))
    ).all()
    return {r.order_id: r for r in rows}


def _group_open(db: Session, order_id: UUID) -> bool:
    status = db.execute(select(GroupBuy.status).where(GroupBuy.order_id == order_id)).scalar_one_or_none()
    return status == "open"


def bkash_available(db: Session, provider: PaymentProvider | None) -> tuple[bool, str | None]:
    if provider is None:
        return False, E_BKASH_OFF
    if not current_settings(db).bkash_enabled:
        return False, E_BKASH_OFF
    # Credentials being set is not enough: bKash must actually grant this app a token
    # (cached; see BkashProvider.ready). Test fakes have no ready() and count as ready.
    ready = getattr(provider, "ready", None)
    if callable(ready) and not ready()[0]:
        return False, E_BKASH_OFF
    return True, None


def _options(
    db: Session,
    order: Any,
    charges: Charges,
    provider: PaymentProvider | None,
    payments: list[Any],
) -> PaymentOptions:
    status = value_of(order.status)
    verifying = any(p.status == "verifying" for p in payments)
    group_open = _group_open(db, order.order_id)
    common = None
    if status not in PAYABLE_ORDER or order.is_sample_order:
        common = E_NOT_PAYABLE
    elif charges.due <= ZERO:
        common = E_PAID
    elif group_open:
        common = E_GROUP_OPEN
    elif verifying:
        common = E_VERIFYING

    bkash_ok, bkash_reason = bkash_available(db, provider)
    if not bkash_ok and common is None and _bkash_mock_enabled():
        bkash_ok, bkash_reason = True, None
    if common:
        bkash_ok, bkash_reason = False, common

    settings = charges.settings
    cod_ok, cod_reason = True, None
    cod_due = order_charges(db, order, with_cod=True).due
    if common:
        cod_ok, cod_reason = False, common
    elif not settings.cod_enabled:
        cod_ok, cod_reason = False, E_COD_OFF
    elif status not in COD_ORDER:
        cod_ok, cod_reason = False, E_COD_STATUS
    elif settings.cod_max_amount is not None and cod_due > money(settings.cod_max_amount):
        cod_ok, cod_reason = False, E_COD_LIMIT.format(n=taka(settings.cod_max_amount))
    elif any(p.status == "cod_pending" for p in payments):
        cod_ok, cod_reason = False, None  # already chosen
    terms = order_terms(db, order.order_id)
    if cod_ok and terms.payment_terms == FULL_ADVANCE:
        cod_ok, cod_reason = False, E_COD_TERMS

    # What the buyer would pay now with each method (the COD fee only applies to cash).
    bkash_charges = order_charges(db, order, with_cod=False)
    fee_left = bkash_charges.confirmation_fee_left
    bkash_due = bkash_charges.due
    plan = payment_terms.schedule(terms, bkash_charges, dhaka_today(db))
    return PaymentOptions(
        bkash=bkash_ok,
        bkash_reason=bkash_reason,
        cod=cod_ok,
        cod_reason=cod_reason,
        bkash_amount=max(bkash_due, ZERO),
        cod_amount=max(cod_due, ZERO),
        payment_terms=terms.payment_terms,
        advance_amount=terms.advance_amount,
        due_now=plan.due_now,
        due_later=plan.due_later,
        balance_due_date=terms.balance_due_date,
        overdue=plan.overdue,
        partial_allowed=bkash_ok,
        confirmation_fee=bkash_charges.platform_fee,
        confirmation_fee_left=fee_left,
        confirmation_fee_paid=fee_left <= ZERO,
    )


def _state(order: Any, charges: Charges, payments: list[Any]) -> str:
    if any(p.status == "cod_pending" for p in payments):
        return "cod"
    if any(p.status in BKASH_LIVE for p in payments):
        return "pending"
    if charges.paid > ZERO and charges.refunded >= charges.paid:
        return "refunded"
    if value_of(order.status) == OrderStatus.CANCELLED.value and charges.paid <= ZERO:
        return "not_applicable"
    if charges.paid > ZERO and charges.due <= ZERO:
        return "paid"
    if charges.paid > ZERO:
        return "partially_paid"
    return "unpaid"


def _cod_out(coll: CodCollection | None, *, for_buyer: bool, collector: str | None) -> CodOut | None:
    if coll is None:
        return None
    return CodOut(
        collection_id=coll.collection_id, status=coll.status, amount_expected=coll.amount_expected,
        amount_collected=coll.amount_collected,
        delivery_code=coll.delivery_code if for_buyer and coll.status == "pending" else None,
        collector=collector, locked=coll.code_attempts >= MAX_CODE_ATTEMPTS, collected_at=coll.collected_at,
        reconciled_at=coll.reconciled_at, failure_reason=coll.failure_reason,
    )


def order_payment(db: Session, me: UserModel, order_id: UUID, provider: PaymentProvider | None) -> OrderPaymentOut:
    order = order_row(db, order_id)
    if order is None or me.user_id not in (order.buyer_id, order.farmer_id):
        raise not_found(E_ORDER)
    is_buyer = me.user_id == order.buyer_id
    payments = db.execute(
        select(OrderPayment).where(OrderPayment.order_id == order_id).order_by(OrderPayment.created_at)
    ).scalars().all()
    charges = order_charges(db, order)
    refunded = _refunded_by_payment(db, [p.payment_id for p in payments])
    outs = [payment_out(p, refunded.get(p.payment_id, ZERO), show_redirect=is_buyer) for p in payments]
    live = next((o for o in outs if o.status in LIVE), None)
    coll = db.execute(
        select(CodCollection).where(CodCollection.order_id == order_id).order_by(CodCollection.created_at.desc()).limit(1)
    ).scalar_one_or_none()
    role, _collector_id, _job = settlement_services._collector(db, order)
    refunds = refunds_for_order(db, order_id)
    status = value_of(order.status)
    open_refund = any(r.status in OPEN_REFUNDS for r in refunds)
    names = _crop_and_names(db, [order_id]).get(order_id)
    can_receipt = (is_buyer and status == OrderStatus.CONFIRMED.value and delivery_job(db, order_id) is None
                   and not any(p.status in LIVE for p in payments) and charges.paid > ZERO and charges.due <= ZERO)
    can_refund = (is_buyer and not open_refund and charges.paid > charges.refunded
                  and any(p.status in SETTLED for p in payments))
    return OrderPaymentOut(
        order_id=order_id, my_role="buyer" if is_buyer else "farmer", order_status=status,
        state=_state(order, charges, payments),
        charges=Breakdown(subtotal=charges.subtotal, delivery_fee=charges.delivery_fee,
                          platform_fee=charges.platform_fee, cod_fee=charges.cod_fee, discount=charges.discount,
                          total=charges.total),
        paid=charges.paid, refunded=charges.refunded, due=charges.due,
        delivery_fee_pending=charges.delivery_fee_pending, delivery_fee_payer=charges.delivery_payer,
        group_deal_open=_group_open(db, order_id),
        options=_options(db, order, charges, provider if is_buyer else None, payments) if is_buyer
        else PaymentOptions(bkash=False, cod=False),
        live_payment=live, payments=outs,
        cod=_cod_out(coll, for_buyer=is_buyer, collector=role),
        refunds=refunds, can_confirm_receipt=can_receipt, can_request_refund=can_refund,
        crop_name=names.name_en if names else None,
        counterparty_name=(names.farmer_name if is_buyer else names.buyer_name) if names else None,
        terms_state=payment_terms.payment_state(order_terms(db, order_id), charges, payments, dhaka_today(db)),
    )


def badges(db: Session, me: UserModel, order_ids: list[UUID]) -> list[OrderPaymentBadge]:
    """Payment state of several of my orders (buyer or farmer) for list pages."""
    if not order_ids:
        return []
    orders = db.execute(
        select(Order.order_id, Order.buyer_id, Order.farmer_id, Order.status, Order.total_amount)
        .where(Order.order_id.in_(order_ids), (Order.buyer_id == me.user_id) | (Order.farmer_id == me.user_id))
    ).all()
    out = []
    for order in orders:
        payments = db.execute(select(OrderPayment.method, OrderPayment.status)
                              .where(OrderPayment.order_id == order.order_id)).all()
        charges = order_charges(db, order)
        live = next((p for p in payments if p.status in LIVE), None)
        settled = next((p for p in payments if p.status in SETTLED), None)
        out.append(OrderPaymentBadge(
            order_id=order.order_id, state=_state(order, charges, payments), due=charges.due,
            method=(live or settled).method if (live or settled) else None,
        ))
    return out


def payment_config(db: Session, provider: PaymentProvider | None) -> PaymentConfigOut:
    cfg = get_config()
    settings = current_settings(db)
    available, _ = bkash_available(db, provider)
    mode = cfg.BKASH_MODE if available else None
    return PaymentConfigOut(
        bkash_available=available,
        cod_enabled=bool(settings.cod_enabled),
        bkash_mode=mode,
        bkash_mock_mode=bool(cfg.BKASH_MOCK_MODE and cfg.BKASH_MODE != "production"),
    )


# ---------------------------------------------------------------------------
# starting a payment
# ---------------------------------------------------------------------------
def _by_key(db: Session, me: UserModel, order_id: UUID, key: str) -> OrderPayment | None:
    existing = db.execute(select(OrderPayment).where(OrderPayment.idempotency_key == key)).scalar_one_or_none()
    if existing is not None and (existing.buyer_id != me.user_id or existing.order_id != order_id):
        raise conflict(E_IDEMPOTENCY)
    return existing


def _payable_order(db: Session, me: UserModel, order_id: UUID) -> Any:
    order = lock_order(db, order_id)
    if order.buyer_id != me.user_id:
        raise not_found(E_ORDER)
    if value_of(order.status) not in PAYABLE_ORDER or order.is_sample_order:
        raise conflict(E_NOT_PAYABLE)
    if _group_open(db, order_id):
        raise conflict(E_GROUP_OPEN)
    return order


def _cancel_live(db: Session, payment: OrderPayment, actor: UUID, reason: str) -> None:
    if payment.status == "initiated":
        new = "cancelled"
    elif payment.status == "cod_pending":
        new = "cod_cancelled"
        db.execute(update(CodCollection).where(CodCollection.payment_id == payment.payment_id,
                                               CodCollection.status == "pending")
                   .values(status="cancelled", updated_at=func.clock_timestamp())
                   .execution_options(synchronize_session=False))
    else:
        raise conflict(E_VERIFYING)
    db.execute(update(OrderPayment).where(OrderPayment.payment_id == payment.payment_id,
                                          OrderPayment.status == payment.status)
               .values(status=new, failure_reason=reason, updated_at=func.clock_timestamp())
               .execution_options(synchronize_session=False))
    payment_event(db, payment.payment_id, "cancelled", from_status=payment.status, to_status=new, actor_id=actor,
                  detail={"reason": reason})


def _live(db: Session, order_id: UUID) -> OrderPayment | None:
    return db.execute(
        select(OrderPayment).where(OrderPayment.order_id == order_id, OrderPayment.status.in_(LIVE))
        .with_for_update().execution_options(populate_existing=True)
    ).scalar_one_or_none()


def start_bkash(db: Session, me: UserModel, order_id: UUID, body: StartPaymentIn,
                provider: PaymentProvider | None) -> StartPaymentOut:
    if not bkash_available(db, provider)[0]:
        raise unavailable(E_BKASH_OFF)
    with write_transaction(db):
        order = _payable_order(db, me, order_id)
        if not current_settings(db).bkash_enabled:
            raise unavailable(E_BKASH_OFF)
        existing = _by_key(db, me, order_id, body.idempotency_key)
        if existing is not None:
            return StartPaymentOut(payment=payment_out(existing, show_redirect=True),
                                   redirect_url=existing.redirect_url if existing.status == "initiated" else None)
        now = db_clock(db)
        live = _live(db, order_id)
        if live is not None:
            if live.status == "verifying":
                raise conflict(E_VERIFYING)
            if live.method == "bkash" and live.redirect_url and live.expires_at and live.expires_at > now + timedelta(minutes=5):
                # The buyer came back to an unfinished checkout: resume it.
                return StartPaymentOut(payment=payment_out(live, show_redirect=True), redirect_url=live.redirect_url)
            if live.method == "bkash" and not live.redirect_url and live.created_at > now - timedelta(minutes=2):
                raise conflict(E_PREPARING)
            _cancel_live(db, live, me.user_id, "Replaced by a new bKash payment.")
        charges = order_charges(db, order, with_cod=False)
        if charges.due <= ZERO:
            raise conflict(E_PAID)
        parts = charges.remaining_parts()
        amount = money(sum(parts.values(), ZERO))
        if amount <= ZERO:
            raise conflict(E_PAID)
        if body.pay == "fee":
            # Only the confirmation fee: it confirms the order and unlocks transport.
            fee = charges.confirmation_fee_left
            if fee <= ZERO:
                raise conflict(E_NO_FEE)
            parts, amount = split_amount(parts, fee), money(fee)
        elif body.pay == "due_now":
            # Migration 012: only what the agreed arrangement asks for now (the advance before
            # delivery). Never more than is due: the order row is locked and only one payment can
            # be live, so nothing can be paid twice meanwhile.
            plan = payment_terms.schedule(order_terms(db, order_id), charges, dhaka_today(db))
            if plan.due_now <= ZERO:
                raise conflict(E_NOTHING_YET)
            if plan.due_now < amount:
                parts, amount = split_amount(parts, plan.due_now), money(plan.due_now)
        payment_id = db.execute(insert(OrderPayment).values(
            order_id=order_id, buyer_id=me.user_id, method="bkash", status="initiated", amount=amount,
            subtotal=parts["subtotal"], delivery_fee=parts["delivery_fee"], platform_fee=parts["platform_fee"],
            cod_fee=parts["cod_fee"], discount=ZERO, settings_id=charges.settings.settings_id,
            idempotency_key=body.idempotency_key, expires_at=now + timedelta(minutes=BKASH_SESSION_MINUTES),
            created_at=func.clock_timestamp(), updated_at=func.clock_timestamp(),
        ).returning(OrderPayment.payment_id)).scalar_one()
        payment_event(db, payment_id, "created", to_status="initiated", actor_id=me.user_id,
                      detail={"amount": f"{amount:.2f}"})

    # Outside any transaction: no row lock is held while bKash is called.
    base = get_config().PAYMENT_RETURN_BASE_URL or "http://localhost:5173"
    try:
        session = provider.create_payment(amount=amount, invoice=str(payment_id),
                                          payer_reference=f"ORD-{str(order_id)[:8]}",
                                          callback_url=f"{base}/payments/bkash/return")
    except ProviderError as exc:
        with write_transaction(db):
            lock_order(db, order_id)
            db.execute(update(OrderPayment)
                       .where(OrderPayment.payment_id == payment_id, OrderPayment.status == "initiated",
                              OrderPayment.provider_payment_id.is_(None))
                       .values(status="failed", failure_reason=E_BKASH_START, updated_at=func.clock_timestamp())
                       .execution_options(synchronize_session=False))
            payment_event(db, payment_id, "create_failed", from_status="initiated", to_status="failed",
                          detail={"kind": exc.kind, "code": exc.code, **exc.raw})
        logger.warning("bKash create payment failed for payment %s (%s).", payment_id, exc.kind)
        raise unavailable(E_BKASH_START) from None

    with write_transaction(db):
        lock_order(db, order_id)
        db.execute(update(OrderPayment)
                   .where(OrderPayment.payment_id == payment_id, OrderPayment.status == "initiated",
                          OrderPayment.provider_payment_id.is_(None))
                   .values(provider_payment_id=session.provider_payment_id, redirect_url=session.redirect_url,
                           provider_status="Initiated", updated_at=func.clock_timestamp())
                   .execution_options(synchronize_session=False))
        payment_event(db, payment_id, "session_created", detail=session.raw)
    payment = db.get(OrderPayment, payment_id)
    db.refresh(payment)
    return StartPaymentOut(payment=payment_out(payment, show_redirect=True), redirect_url=payment.redirect_url)


def choose_cod(db: Session, me: UserModel, order_id: UUID, body: StartPaymentIn,
               provider: PaymentProvider | None) -> OrderPaymentOut:
    with write_transaction(db):
        order = _payable_order(db, me, order_id)
        settings = current_settings(db)
        if not settings.cod_enabled:
            raise unavailable(E_COD_OFF)
        if value_of(order.status) not in COD_ORDER:
            raise conflict(E_COD_STATUS)
        if order_terms(db, order_id).payment_terms == FULL_ADVANCE:
            raise conflict(E_COD_TERMS)
        existing = _by_key(db, me, order_id, body.idempotency_key)
        if existing is None:
            live = _live(db, order_id)
            if live is not None and live.status == "cod_pending":
                existing = live  # already chosen
            elif live is not None:
                _cancel_live(db, live, me.user_id, "The buyer chose Cash on Delivery instead.")
        if existing is None:
            charges = order_charges(db, order, with_cod=True)
            if charges.due <= ZERO:
                raise conflict(E_PAID)
            if charges.settings.cod_max_amount is not None and charges.due > money(charges.settings.cod_max_amount):
                raise conflict(E_COD_LIMIT.format(n=taka(charges.settings.cod_max_amount)))
            parts = charges.remaining_parts()
            amount = money(sum(parts.values(), ZERO))
            payment_id = db.execute(insert(OrderPayment).values(
                order_id=order_id, buyer_id=me.user_id, method="cod", status="cod_pending", amount=amount,
                subtotal=parts["subtotal"], delivery_fee=parts["delivery_fee"], platform_fee=parts["platform_fee"],
                cod_fee=parts["cod_fee"], discount=ZERO, settings_id=charges.settings.settings_id,
                idempotency_key=body.idempotency_key, created_at=func.clock_timestamp(),
                updated_at=func.clock_timestamp(),
            ).returning(OrderPayment.payment_id)).scalar_one()
            settlement_services.create_collection(db, payment_id, order_id, amount)
            payment_event(db, payment_id, "created", to_status="cod_pending", actor_id=me.user_id,
                          detail={"amount": f"{amount:.2f}"})
            crop = settlement_services.crop_of(db, order_id)
            notify(db, [order.farmer_id], type=NotificationType.ORDER_UPDATE, title="Buyer chose Cash on Delivery",
                   body=f"{crop}: {taka(amount)} will be paid in cash on delivery.", ref_type=REF_TYPE, ref_id=order_id)
            role, collector_id, _job = settlement_services._collector(db, order)
            if role == "driver":
                notify(db, [collector_id], type=NotificationType.ORDER_UPDATE, title="Collect cash on delivery",
                       body=f"{crop}: collect {taka(amount)} from the buyer.", ref_type=REF_TYPE, ref_id=order_id)
    return order_payment(db, me, order_id, provider)


def cancel_payment(db: Session, me: UserModel, payment_id: UUID) -> PaymentOut:
    """The buyer abandons an unfinished bKash checkout or withdraws a COD choice."""
    order_id = db.execute(select(OrderPayment.order_id).where(OrderPayment.payment_id == payment_id,
                                                               OrderPayment.buyer_id == me.user_id)).scalar_one_or_none()
    if order_id is None:
        raise not_found(E_PAYMENT)
    with write_transaction(db):
        lock_order(db, order_id)
        payment = db.execute(select(OrderPayment).where(OrderPayment.payment_id == payment_id).with_for_update()
                             .execution_options(populate_existing=True)).scalar_one()
        if payment.status in ("cancelled", "cod_cancelled"):
            return payment_out(payment)
        if payment.status not in ("initiated", "cod_pending"):
            raise conflict(E_CANNOT_CANCEL)
        _cancel_live(db, payment, me.user_id, "Cancelled by the buyer.")
    payment = db.get(OrderPayment, payment_id)
    db.refresh(payment)
    return payment_out(payment)


# ---------------------------------------------------------------------------
# verifying and recording a bKash payment
# ---------------------------------------------------------------------------
def finalize(db: Session, payment_id: UUID, result: ProviderPayment | None, *, actor_id: UUID | None) -> None:
    """Record what bKash reported for a payment (idempotent; safe to call repeatedly)."""
    order_id = db.execute(select(OrderPayment.order_id).where(OrderPayment.payment_id == payment_id)).scalar_one()
    with write_transaction(db):
        order = lock_order(db, order_id)
        p = db.execute(select(OrderPayment).where(OrderPayment.payment_id == payment_id).with_for_update()
                       .execution_options(populate_existing=True)).scalar_one()
        if p.status == "paid":
            return
        if result is None or result.status in ("unknown", "pending"):
            if p.status == "verifying":
                payment_event(db, payment_id, "verification_pending", detail=result.raw if result else {})
            return
        if result.status == "failed":
            if p.status not in ("initiated", "verifying"):
                return
            db.execute(update(OrderPayment).where(OrderPayment.payment_id == payment_id)
                       .values(status="failed", provider_status=str(result.raw.get("transactionStatus") or "Failed")[:40],
                               failure_reason=failure_reason(result.error_code), updated_at=func.clock_timestamp())
                       .execution_options(synchronize_session=False))
            payment_event(db, payment_id, "failed", from_status=p.status, to_status="failed",
                          detail={**result.raw, **({"code": result.error_code} if result.error_code else {})})
            notify(db, [p.buyer_id], type=NotificationType.ORDER_UPDATE, title="Payment failed",
                   body=f"{settlement_services.crop_of(db, order_id)}: the bKash payment did not go through.",
                   ref_type=REF_TYPE, ref_id=order_id)
            return

        # bKash says the money was captured: check every detail before believing it.
        problems = []
        if result.amount is None or money(result.amount) != money(p.amount):
            problems.append("amount")
        if result.currency and result.currency != "BDT":
            problems.append("currency")
        if result.invoice and result.invoice != str(p.payment_id):
            problems.append("invoice")
        if result.provider_payment_id and result.provider_payment_id != p.provider_payment_id:
            problems.append("payment id")
        if not result.trx_id:
            problems.append("transaction id")
        elif db.execute(select(OrderPayment.payment_id).where(OrderPayment.provider_trx_id == result.trx_id,
                                                              OrderPayment.payment_id != payment_id)).first():
            problems.append("transaction id already used")
        if problems:
            reason = "Verification failed (" + ", ".join(problems) + "). Biponi support will review it."
            db.execute(update(OrderPayment).where(OrderPayment.payment_id == payment_id)
                       .values(status="failed", failure_reason=reason[:500], provider_status="Completed",
                               updated_at=func.clock_timestamp())
                       .execution_options(synchronize_session=False))
            payment_event(db, payment_id, "verification_failed", from_status=p.status, to_status="failed",
                          detail={"problems": problems, **result.raw})
            notify(db, admin_ids(db), type=NotificationType.SYSTEM, title="Payment verification failed",
                   body=f"Payment {str(payment_id)[:8]}: {', '.join(problems)}.", ref_type="payment", ref_id=payment_id)
            notify(db, [p.buyer_id], type=NotificationType.ORDER_UPDATE, title="Payment needs review",
                   body="Your bKash payment could not be confirmed automatically. Biponi support will contact you.",
                   ref_type=REF_TYPE, ref_id=order_id)
            return

        previous = p.status
        db.execute(update(OrderPayment).where(OrderPayment.payment_id == payment_id)
                   .values(status="paid", provider_trx_id=result.trx_id, provider_status="Completed",
                           payer_account=result.payer_account, paid_at=func.clock_timestamp(), failure_reason=None,
                           updated_at=func.clock_timestamp())
                   .execution_options(synchronize_session=False))
        payment_event(db, payment_id, "paid", from_status=previous, to_status="paid", actor_id=actor_id, detail=result.raw)
        post_journal(db, key=f"payment:{payment_id}", kind="payment_received", order_id=order_id,
                     payment_id=payment_id, created_by=actor_id, memo="bKash payment received",
                     lines=[Line("platform_cash", money(p.amount)), Line("order_escrow", -money(p.amount), order_id=order_id)])
        if value_of(order.status) == OrderStatus.PENDING_PAYMENT.value:
            db.execute(
                update(Order)
                .where(Order.order_id == order_id, Order.status == OrderStatus.PENDING_PAYMENT)
                .values(
                    status=OrderStatus.CONFIRMED,
                    confirmed_at=func.clock_timestamp(),
                )
                .execution_options(synchronize_session=False)
            )
        crop = settlement_services.crop_of(db, order_id)
        notify(db, [p.buyer_id], type=NotificationType.ORDER_UPDATE, title="Payment successful",
               body=f"{crop}: {taka(p.amount)} paid with bKash.", ref_type=REF_TYPE, ref_id=order_id)
        notify(db, [order.farmer_id], type=NotificationType.ORDER_UPDATE, title="Payment received for your order",
               body=f"{crop}: the buyer paid {taka(p.amount)}.", ref_type=REF_TYPE, ref_id=order_id)
        status = value_of(order.status)
        if status == OrderStatus.CANCELLED.value:
            auto_refund_payment(db, order, p, reason="The order was cancelled before the payment completed.",
                                actor=actor_id or p.buyer_id)
        elif status in ("delivered", "completed"):
            settlement_services.try_allocate(db, order_id, actor_id=actor_id)


def _execute_and_verify(db: Session, payment_id: UUID, provider_payment_id: str, provider: PaymentProvider,
                        actor_id: UUID | None) -> None:
    result: ProviderPayment | None = None
    try:
        result = provider.execute_payment(provider_payment_id)
        if result.status != "completed" and result.error_code in ALREADY_EXECUTED:
            result = provider.query_payment(provider_payment_id)
    except ProviderError as exc:
        with write_transaction(db):
            payment_event(db, payment_id, "execute_error", detail={"kind": exc.kind, "code": exc.code, **exc.raw})
        try:
            result = provider.query_payment(provider_payment_id)
        except ProviderError:
            result = None  # still unknown: stays "verifying" until bKash can be asked again
        if (result is not None and result.status == "pending" and exc.kind == "rejected" and exc.code
                and exc.code not in ALREADY_EXECUTED and not exc.token_refused):
            # bKash refused the execution itself (e.g. 2023 insufficient balance) and its query
            # confirms nothing was captured. A payment id can be executed only once (bKash), so
            # it can no longer complete: the payment failed and the buyer may start a new one.
            result = ProviderPayment(status="failed", provider_payment_id=provider_payment_id,
                                     error_code=exc.code, raw=exc.raw)
    finalize(db, payment_id, result, actor_id=actor_id)


def bkash_callback(db: Session, me: UserModel, body: BkashCallbackIn, provider: PaymentProvider | None) -> PaymentOut:
    p = db.execute(select(OrderPayment).where(OrderPayment.provider_payment_id == body.payment_id,
                                              OrderPayment.buyer_id == me.user_id)).scalar_one_or_none()
    if p is None:
        raise not_found(E_PAYMENT)
    payment_id, order_id = p.payment_id, p.order_id
    if p.status in ("paid", "failed", "cancelled", "expired"):
        return payment_out(p)

    if body.status != "success":
        # Ask bKash first: a "cancel" page is not proof that nothing was paid.
        if provider is not None:
            try:
                state = provider.query_payment(body.payment_id)
                if state.status == "completed":
                    finalize(db, payment_id, state, actor_id=me.user_id)
                    return _fresh(db, payment_id)
            except ProviderError:
                pass
        with write_transaction(db):
            lock_order(db, order_id)
            new = "cancelled" if body.status == "cancel" else "failed"
            done = db.execute(update(OrderPayment)
                              .where(OrderPayment.payment_id == payment_id, OrderPayment.status == "initiated")
                              .values(status=new, provider_status=body.status,
                                      failure_reason="Cancelled on bKash." if new == "cancelled" else "bKash reported a failure.",
                                      updated_at=func.clock_timestamp())
                              .execution_options(synchronize_session=False))
            if done.rowcount:
                payment_event(db, payment_id, "callback_" + body.status, from_status="initiated", to_status=new,
                              actor_id=me.user_id)
        return _fresh(db, payment_id)

    if provider is None:
        raise unavailable(E_BKASH_OFF)
    with write_transaction(db):
        lock_order(db, order_id)
        claimed = db.execute(update(OrderPayment)
                             .where(OrderPayment.payment_id == payment_id, OrderPayment.status == "initiated")
                             .values(status="verifying", updated_at=func.clock_timestamp())
                             .execution_options(synchronize_session=False))
        if claimed.rowcount != 1:
            claimed_now = False
        else:
            claimed_now = True
            payment_event(db, payment_id, "callback_success", from_status="initiated", to_status="verifying",
                          actor_id=me.user_id)
    if claimed_now:
        _execute_and_verify(db, payment_id, body.payment_id, provider, me.user_id)
    return _fresh(db, payment_id)


def _fresh(db: Session, payment_id: UUID) -> PaymentOut:
    p = db.get(OrderPayment, payment_id)
    db.refresh(p)
    return payment_out(p, _refunded_by_payment(db, [payment_id]).get(payment_id, ZERO))


def refresh_payment(db: Session, payment_id: UUID, provider: PaymentProvider | None) -> str:
    """Settle an unfinished bKash payment by asking bKash. Returns the resulting status."""
    p = db.get(OrderPayment, payment_id)
    db.refresh(p)
    if p.method != "bkash" or p.status not in BKASH_LIVE or provider is None:
        return p.status
    now = db_clock(db)
    if not p.provider_payment_id:
        if p.created_at < now - timedelta(minutes=5):
            with write_transaction(db):
                lock_order(db, p.order_id)
                db.execute(update(OrderPayment)
                           .where(OrderPayment.payment_id == payment_id, OrderPayment.status == "initiated",
                                  OrderPayment.provider_payment_id.is_(None))
                           .values(status="failed", failure_reason=E_BKASH_START, updated_at=func.clock_timestamp())
                           .execution_options(synchronize_session=False))
                payment_event(db, payment_id, "create_abandoned", from_status="initiated", to_status="failed")
        return _fresh(db, payment_id).status
    try:
        state = provider.query_payment(p.provider_payment_id)
    except ProviderError:
        return p.status
    if state.status == "pending" and p.status == "verifying":
        # The one Execute (sent by the callback that claimed this payment) was not answered and
        # bKash still says "Initiated". Never execute again: bKash runs a payment id only once,
        # and a second execute refused while the first is still running would mark a payment
        # failed that bKash then completes. Wait for Query; still "Initiated" long after means
        # the execute did not go through (bKash: retry from Create), so the buyer may pay again.
        if p.updated_at < now - timedelta(minutes=BKASH_VERIFY_GIVE_UP_MINUTES):
            finalize(db, payment_id, ProviderPayment(status="failed", provider_payment_id=p.provider_payment_id,
                                                     raw=state.raw), actor_id=None)
        return _fresh(db, payment_id).status
    if state.status == "pending" and p.expires_at is not None and p.expires_at < now:
        with write_transaction(db):
            lock_order(db, p.order_id)
            done = db.execute(update(OrderPayment)
                              .where(OrderPayment.payment_id == payment_id, OrderPayment.status == "initiated")
                              .values(status="expired", failure_reason="The bKash checkout expired.",
                                      updated_at=func.clock_timestamp())
                              .execution_options(synchronize_session=False))
            if done.rowcount:
                payment_event(db, payment_id, "expired", from_status="initiated", to_status="expired", detail=state.raw)
        return _fresh(db, payment_id).status
    if state.status in ("completed", "failed"):
        finalize(db, payment_id, state, actor_id=None)
    return _fresh(db, payment_id).status


def reconcile_stale(db: Session, provider: PaymentProvider | None, *, limit: int = 100) -> ReconcileOut:
    """Admin: settle every bKash payment left unfinished for more than two minutes."""
    if provider is None:
        raise unavailable(E_BKASH_OFF)
    now = db_clock(db)
    ids = list(db.execute(
        select(OrderPayment.payment_id).where(OrderPayment.method == "bkash", OrderPayment.status.in_(BKASH_LIVE),
                                              OrderPayment.updated_at < now - timedelta(minutes=2))
        .order_by(OrderPayment.updated_at).limit(limit)
    ).scalars())
    counts = {"paid": 0, "failed": 0, "expired": 0, "still_pending": 0}
    for payment_id in ids:
        status = refresh_payment(db, payment_id, provider)
        if status == "paid":
            counts["paid"] += 1
        elif status in ("failed", "cancelled"):
            counts["failed"] += 1
        elif status == "expired":
            counts["expired"] += 1
        else:
            counts["still_pending"] += 1
    return ReconcileOut(checked=len(ids), **counts)


# ---------------------------------------------------------------------------
# reading payments
# ---------------------------------------------------------------------------
def get_payment(db: Session, me: UserModel, payment_id: UUID, provider: PaymentProvider | None) -> PaymentDetailOut:
    p = db.execute(select(OrderPayment).where(OrderPayment.payment_id == payment_id,
                                              OrderPayment.buyer_id == me.user_id)).scalar_one_or_none()
    if p is None:
        raise not_found(E_PAYMENT)
    if p.status in BKASH_LIVE and provider is not None and p.updated_at < db_clock(db) - timedelta(seconds=15):
        refresh_payment(db, payment_id, provider)  # lazy: settles a payment left half-way
        p = db.get(OrderPayment, payment_id)
        db.refresh(p)
    events = db.execute(select(PaymentEvent.kind, PaymentEvent.from_status, PaymentEvent.to_status, PaymentEvent.created_at)
                        .where(PaymentEvent.payment_id == payment_id).order_by(PaymentEvent.created_at)).all()
    names = _crop_and_names(db, [p.order_id]).get(p.order_id)
    base = payment_out(p, _refunded_by_payment(db, [payment_id]).get(payment_id, ZERO), show_redirect=True)
    return PaymentDetailOut(
        **base.model_dump(),
        events=[PaymentEventOut(kind=e.kind, from_status=e.from_status, to_status=e.to_status, created_at=e.created_at)
                for e in events],
        crop_name=names.name_en if names else None, farmer_name=names.farmer_name if names else None,
    )


def my_payments(db: Session, me: UserModel, *, page: int, page_size: int) -> Page[PaymentListItem]:
    base = select(OrderPayment.payment_id).where(OrderPayment.buyer_id == me.user_id)
    total = db.execute(select(func.count()).select_from(base.subquery())).scalar_one()
    rows = db.execute(
        select(OrderPayment).where(OrderPayment.buyer_id == me.user_id)
        .order_by(OrderPayment.created_at.desc()).limit(page_size).offset((page - 1) * page_size)
    ).scalars().all()
    names = _crop_and_names(db, list({r.order_id for r in rows}))
    refunded = _refunded_by_payment(db, [r.payment_id for r in rows])
    items = []
    for r in rows:
        n = names.get(r.order_id)
        items.append(PaymentListItem(**payment_out(r, refunded.get(r.payment_id, ZERO)).model_dump(),
                                     crop_name=n.name_en if n else None, farmer_name=n.farmer_name if n else None))
    return Page[PaymentListItem](items=items, total=total, page=page, page_size=page_size,
                                 pages=page_count(total, page_size))


# ---------------------------------------------------------------------------
# receipt without Biponi transport, and order cancellation
# ---------------------------------------------------------------------------
def confirm_receipt(db: Session, me: UserModel, order_id: UUID, provider: PaymentProvider | None) -> OrderPaymentOut:
    with write_transaction(db):
        order = lock_order(db, order_id)
        if order.buyer_id != me.user_id:
            raise not_found(E_ORDER)
        if value_of(order.status) in ("delivered", "completed"):
            return order_payment(db, me, order_id, provider)
        if value_of(order.status) != OrderStatus.CONFIRMED.value or delivery_job(db, order_id) is not None:
            raise conflict(E_RECEIPT)
        if db.execute(select(OrderPayment.payment_id).where(OrderPayment.order_id == order_id,
                                                            OrderPayment.status == "cod_pending")).first():
            raise conflict(E_RECEIPT_COD)
        db.execute(update(Order).where(Order.order_id == order_id, Order.status == OrderStatus.CONFIRMED)
                   .values(status=OrderStatus.DELIVERED).execution_options(synchronize_session=False))
        crop = settlement_services.crop_of(db, order_id)
        notify(db, [order.farmer_id], type=NotificationType.ORDER_UPDATE, title="Buyer confirmed receipt",
               body=f"{crop}: received.", ref_type=REF_TYPE, ref_id=order_id)
        settlement_services.on_orders_delivered(db, [order_id], actor_id=me.user_id)
    return order_payment(db, me, order_id, provider)


def on_order_cancelled(db: Session, order_id: UUID, actor_id: UUID) -> None:
    """Hook (inside cancel_order's transaction, order row locked): close unfinished payments
    and queue a full refund of anything already paid."""
    payments = db.execute(
        select(OrderPayment).where(OrderPayment.order_id == order_id).with_for_update()
        .execution_options(populate_existing=True)
    ).scalars().all()
    order = None
    for p in payments:
        if p.status in ("initiated", "cod_pending"):
            _cancel_live(db, p, actor_id, "The order was cancelled.")
        elif p.status == "paid":
            order = order or order_row(db, order_id)
            auto_refund_payment(db, order, p, reason="The order was cancelled.", actor=actor_id)
    # A "verifying" payment is left to finish: if bKash confirms it, finalize() refunds it.

E_WINDOW_EXPIRED = "The 24-hour payment window for this order has expired."


def _assert_not_expired(db: Session, order: Any) -> None:
    due_at = getattr(order, "payment_due_at", None)
    if value_of(order.status) == OrderStatus.PENDING_PAYMENT.value and due_at is not None:
        if due_at <= db_clock(db):
            from src.services import order_services
            order_services.expire_unpaid_orders(db, order_ids=[order.order_id])
            raise conflict(E_WINDOW_EXPIRED)


from uuid import uuid4


def mock_pay_bkash(db: Session, me: UserModel, order_id: UUID, body: StartPaymentIn) -> PaymentOut:
    """Demo/dev-only instant bKash completion (never allowed in production)."""
    cfg = get_config()
    if not cfg.BKASH_MOCK_MODE or cfg.BKASH_MODE == "production":
        raise unavailable(E_BKASH_OFF)

    with write_transaction(db):
        order = _payable_order(db, me, order_id)
        _assert_not_expired(db, order)
        existing = _by_key(db, me, order_id, body.idempotency_key)
        if existing is not None:
            return payment_out(existing)
        live = _live(db, order_id)
        if live is not None and live.status == "verifying":
            raise conflict(E_VERIFYING)
        if live is not None:
            _cancel_live(db, live, me.user_id, "Replaced by mock bKash payment.")

        charges = order_charges(db, order, with_cod=False)
        if charges.due <= ZERO:
            raise conflict(E_PAID)
        parts = charges.remaining_parts()
        amount = money(sum(parts.values(), ZERO))
        now = db_clock(db)
        provider_payment_id = f"MOCK-PAY-{order_id.hex[:12]}-{uuid4().hex[:8]}"
        payment_id = db.execute(
            insert(OrderPayment).values(
                order_id=order_id, buyer_id=me.user_id, method="bkash", status="verifying",
                amount=amount, subtotal=parts["subtotal"], delivery_fee=parts["delivery_fee"],
                platform_fee=parts["platform_fee"], cod_fee=parts["cod_fee"], discount=ZERO,
                settings_id=charges.settings.settings_id, idempotency_key=body.idempotency_key,
                provider_payment_id=provider_payment_id,
                provider_status="MockInitiated", expires_at=now + timedelta(minutes=BKASH_SESSION_MINUTES),
                created_at=func.clock_timestamp(), updated_at=func.clock_timestamp(),
            ).returning(OrderPayment.payment_id)
        ).scalar_one()
        payment_event(db, payment_id, "mock_created", to_status="verifying", actor_id=me.user_id,
                      detail={"amount": f"{amount:.2f}", "mode": "mock"})

    fake_result = ProviderPayment(
        status="completed",
        provider_payment_id=provider_payment_id,
        trx_id=f"MOCK-TRX-{payment_id.hex[:12]}",
        amount=amount,
        currency="BDT",
        invoice=str(payment_id),
        payer_account="01700000000",
        raw={"mock": True},
    )
    finalize(db, payment_id, fake_result, actor_id=me.user_id)
    return _fresh(db, payment_id)

def mock_pay_driver_fare(
    db: Session,
    me: UserModel,
    job_id: UUID,
    idempotency_key: str,
) -> PaymentOut:
    """Demo/dev-only instant bKash settlement for a transport job's agreed fare."""
    cfg = get_config()
    if not cfg.BKASH_MOCK_MODE or cfg.BKASH_MODE == "production":
        raise unavailable(E_BKASH_OFF)

    with write_transaction(db):
        job = _locked_transport_job(db, job_id)  # load job + verify me is buyer
        if value_of(job.driver_payment_mode) != "on_driver_confirm":
            raise conflict("Driver fare is not set to settle on confirmation.")
        if value_of(job.status) not in {"assigned", "in_progress", "completed"}:
            raise conflict("Transport job is not ready for fare settlement.")
        fare = money(job.agreed_fare or ZERO)
        if fare <= ZERO:
            raise conflict("Transport job has no agreed fare.")

        order = _payable_order(db, me, job.order_id)
        existing = _by_key(db, me, job.order_id, idempotency_key)
        if existing is not None:
            return payment_out(existing)

        live = _live(db, job.order_id)
        if live is not None and live.status == "verifying":
            raise conflict(E_VERIFYING)
        if live is not None:
            _cancel_live(db, live, me.user_id, "Replaced by mock driver fare payment.")

        charges = order_charges(db, order, with_cod=False)
        now = db_clock(db)
        provider_payment_id = f"MOCK-FARE-{job_id.hex[:12]}-{uuid4().hex[:8]}"
        payment_id = db.execute(
            insert(OrderPayment).values(
                order_id=job.order_id, buyer_id=me.user_id, method="bkash", status="verifying",
                amount=fare, subtotal=ZERO, delivery_fee=fare,
                platform_fee=ZERO, cod_fee=ZERO, discount=ZERO,
                settings_id=charges.settings.settings_id, idempotency_key=idempotency_key,
                provider_payment_id=provider_payment_id,
                provider_status="MockFareInitiated", expires_at=now + timedelta(minutes=BKASH_SESSION_MINUTES),
                created_at=func.clock_timestamp(), updated_at=func.clock_timestamp(),
            ).returning(OrderPayment.payment_id)
        ).scalar_one()
        payment_event(db, payment_id, "mock_fare_created", to_status="verifying", actor_id=me.user_id,
                      detail={"job_id": str(job_id), "amount": f"{fare:.2f}", "mode": "mock"})

    fake_result = ProviderPayment(
        status="completed",
        provider_payment_id=provider_payment_id,
        trx_id=f"MOCK-FARE-TRX-{payment_id.hex[:12]}",
        amount=fare,
        currency="BDT",
        invoice=f"{job_id}:{payment_id}",
        payer_account="01700000000",
        raw={"mock": True, "job_id": str(job_id), "kind": "driver_fare"},
    )
    finalize(db, payment_id, fake_result, actor_id=me.user_id)
    return _fresh(db, payment_id)
