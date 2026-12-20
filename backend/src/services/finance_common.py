"""Shared building blocks of the payment system (migration 009).

The ledger
----------
Every movement of money is a journal of signed entries (debit positive) that sums to zero;
the database refuses an unbalanced journal at COMMIT and any UPDATE or DELETE of an entry.
Accounts:
  platform_cash     money Biponi actually holds (bKash merchant balance, remitted cash)
  order_escrow      money paid for an order and not yet shared out        (per order)
  cash_held         COD cash a driver or farmer collected for Biponi       (per user)
  wallet_pending    earnings waiting for their COD cash to be reconciled   (per user, order)
  wallet_available  earnings the user can withdraw                         (per user, order)
  payout_hold       earnings set aside for a withdrawal in progress        (per user)
  platform_revenue  commission and fees Biponi has earned
Liabilities (escrow, wallets, holds, revenue) carry credit (negative) balances, so what a
user "has" is minus the sum of their entries.

Journals are posted with a unique key (e.g. "payment:<id>", "alloc:<order>"): posting the
same event twice is a no-op, so retries, duplicate callbacks and races cannot double-count.

Charges
-------
What a buyer owes for an order is computed here, on the server, from the order, its
delivery and the finance policy that applied when the order was first paid:
  subtotal       the order's agreed total (quantity x negotiated price)
  delivery_fee   the agreed fare, when the BUYER requested Biponi transport (when the farmer
                 requested it, the fare comes out of the farmer's proceeds instead)
  platform_fee   buyer fee: subtotal x pct + fixed
  cod_fee        when the buyer pays (or paid) cash on delivery
  discount       always 0 for now (no promotions exist yet)
"""

from __future__ import annotations

from dataclasses import dataclass
from decimal import ROUND_HALF_UP, Decimal
from typing import Any, Iterable
from uuid import UUID

from fastapi import HTTPException, status
from sqlalchemy import func, insert, select, text
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.orm import Session

from src.models.models import (
    FinanceAuditLog,
    FinanceSettings,
    LedgerEntry,
    LedgerJournal,
    Order,
    OrderPayment,
    PaymentEvent,
    Refund,
    TransportJob,
    TransportJobOrder,
)
from src.models.models import User as UserModel
from src.schemas.enums import TransportJobStatus, UserRole

ZERO = Decimal("0.00")
CENT = Decimal("0.01")
PLATFORM_FEE_RATE = Decimal("0.05")

# order_payments.status groups
BKASH_LIVE = ("initiated", "verifying")
LIVE = ("initiated", "verifying", "cod_pending")
SETTLED = ("paid", "cash_collected")
FINAL_BKASH = ("paid", "failed", "cancelled", "expired")

# Orders a buyer may pay for, and the narrower set where COD can still be chosen.
PAYABLE_ORDER = ("confirmed", "awaiting_driver", "in_transit", "delivered", "completed", "pending_payment")
COD_ORDER = ("confirmed", "awaiting_driver", "in_transit")
DELIVERED_ORDER = ("delivered", "completed")

MAX_CODE_ATTEMPTS = 5
BKASH_SESSION_MINUTES = 60  # an unfinished checkout is expired (after asking bKash) after this
# A payment whose single Execute went unanswered and that bKash still reports as "Initiated"
# this long afterwards was not completed (bKash: retry from Create when Query says Initiated).
BKASH_VERIFY_GIVE_UP_MINUTES = 15

E_PAYMENTS_OFF = "Payments are not available yet. Please try again later."
E_PAYMENT = "This payment was not found."
E_ORDER = "This order was not found."


def money(value: Any) -> Decimal:
    return Decimal(value or 0).quantize(CENT, rounding=ROUND_HALF_UP)


def pct_of(amount: Decimal, pct: Decimal) -> Decimal:
    return money(Decimal(amount) * Decimal(pct) / Decimal(100))


def taka(amount: Any) -> str:
    value = money(amount)
    text_ = f"{value:,.2f}"
    return "৳" + (text_[:-3] if text_.endswith(".00") else text_)


def value_of(enum_or_str: Any) -> Any:
    return getattr(enum_or_str, "value", enum_or_str)


def payments_ready(db: Session) -> bool:
    """True when migration 009 is applied. Hooks in older flows (delivery, transport,
    cancellation) do nothing without it, so they keep working on an older database."""
    if db.get_bind().dialect.name != "postgresql":
        return False
    return bool(db.execute(text(
        "SELECT to_regclass('public.order_payments') IS NOT NULL"
        " AND to_regclass('public.ledger_entries') IS NOT NULL"
        " AND to_regclass('public.cod_collections') IS NOT NULL"
    )).scalar_one())


def unavailable(detail: str = E_PAYMENTS_OFF) -> HTTPException:
    return HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=detail)


# ---------------------------------------------------------------------------
# policy
# ---------------------------------------------------------------------------
def current_settings(db: Session) -> FinanceSettings:
    row = db.execute(
        select(FinanceSettings).order_by(FinanceSettings.created_at.desc(), FinanceSettings.settings_id.desc()).limit(1)
    ).scalar_one_or_none()
    if row is None:
        raise unavailable()
    return row


# ---------------------------------------------------------------------------
# ledger
# ---------------------------------------------------------------------------
@dataclass(frozen=True)
class Line:
    account: str
    amount: Decimal
    user_id: UUID | None = None
    order_id: UUID | None = None


def post_journal(
    db: Session, *, key: str, kind: str, lines: Iterable[Line], order_id: UUID | None = None,
    payment_id: UUID | None = None, refund_id: UUID | None = None, payout_id: UUID | None = None,
    collection_id: UUID | None = None, memo: str | None = None, created_by: UUID | None = None,
) -> UUID | None:
    """Post one balanced journal, once. Returns its id, or None when `key` was already
    posted (or every line is zero)."""
    kept = [line for line in lines if money(line.amount) != ZERO]
    total = sum((money(line.amount) for line in kept), ZERO)
    if total != ZERO:
        raise RuntimeError(f"Refusing to post an unbalanced journal ({kind}: {total}).")
    if not kept:
        return None
    journal_id = db.execute(
        pg_insert(LedgerJournal)
        .values(unique_key=key, kind=kind, order_id=order_id, payment_id=payment_id, refund_id=refund_id,
                payout_id=payout_id, collection_id=collection_id, memo=memo, created_by=created_by,
                created_at=func.clock_timestamp())
        .on_conflict_do_nothing(index_elements=["unique_key"])
        .returning(LedgerJournal.journal_id)
    ).scalar_one_or_none()
    if journal_id is None:
        return None
    db.execute(insert(LedgerEntry), [
        {"journal_id": journal_id, "account": line.account, "user_id": line.user_id,
         "order_id": line.order_id, "amount": money(line.amount)}
        for line in kept
    ])
    return journal_id


def journal_exists(db: Session, key: str) -> bool:
    return db.execute(select(LedgerJournal.journal_id).where(LedgerJournal.unique_key == key)).first() is not None


def balance(db: Session, account: str, *, user_id: UUID | None = None, order_id: UUID | None = None) -> Decimal:
    """Raw (debit-positive) balance of an account, optionally for one user and/or order."""
    query = select(func.coalesce(func.sum(LedgerEntry.amount), 0)).where(LedgerEntry.account == account)
    if user_id is not None:
        query = query.where(LedgerEntry.user_id == user_id)
    if order_id is not None:
        query = query.where(LedgerEntry.order_id == order_id)
    return money(db.execute(query).scalar_one())


def user_balances(db: Session, user_id: UUID) -> dict[str, Decimal]:
    rows = db.execute(
        select(LedgerEntry.account, func.sum(LedgerEntry.amount)).where(LedgerEntry.user_id == user_id)
        .group_by(LedgerEntry.account)
    ).all()
    return {account: money(total) for account, total in rows}


def pending_by_user(db: Session, order_id: UUID) -> dict[UUID, Decimal]:
    """What each user still has pending (credit balance, positive) from one order."""
    rows = db.execute(
        select(LedgerEntry.user_id, func.sum(LedgerEntry.amount))
        .where(LedgerEntry.order_id == order_id, LedgerEntry.account == "wallet_pending")
        .group_by(LedgerEntry.user_id)
    ).all()
    return {user_id: -money(total) for user_id, total in rows if money(total) != ZERO}


# ---------------------------------------------------------------------------
# events, audit, notifications
# ---------------------------------------------------------------------------
def payment_event(db: Session, payment_id: UUID, kind: str, *, from_status: str | None = None,
                  to_status: str | None = None, actor_id: UUID | None = None, detail: dict | None = None) -> None:
    db.execute(insert(PaymentEvent).values(
        payment_id=payment_id, kind=kind, from_status=from_status, to_status=to_status, actor_id=actor_id,
        detail=detail or {}, created_at=func.clock_timestamp(),
    ))


def audit(db: Session, actor_id: UUID, action: str, target_type: str, target_id: UUID | None,
          detail: dict | None = None) -> None:
    db.execute(insert(FinanceAuditLog).values(
        actor_id=actor_id, action=action, target_type=target_type, target_id=target_id,
        detail=_jsonable(detail or {}), created_at=func.clock_timestamp(),
    ))


def _jsonable(data: Any) -> Any:
    if isinstance(data, dict):
        return {str(k): _jsonable(v) for k, v in data.items()}
    if isinstance(data, (list, tuple)):
        return [_jsonable(v) for v in data]
    if isinstance(data, Decimal):
        return f"{money(data):.2f}"
    if isinstance(data, UUID):
        return str(data)
    return data


def admin_ids(db: Session) -> list[UUID]:
    return list(db.execute(select(UserModel.user_id).where(UserModel.role == UserRole.ADMIN)).scalars())


# ---------------------------------------------------------------------------
# orders and charges
# ---------------------------------------------------------------------------
def lock_order(db: Session, order_id: UUID) -> Any:
    row = db.execute(
        select(Order.order_id, Order.buyer_id, Order.farmer_id, Order.status, Order.total_amount,
               Order.listing_id, Order.is_sample_order)
        .where(Order.order_id == order_id).with_for_update()
    ).one_or_none()
    if row is None:
        raise HTTPException(status_code=404, detail=E_ORDER)
    return row


def order_row(db: Session, order_id: UUID) -> Any:
    return db.execute(
        select(Order.order_id, Order.buyer_id, Order.farmer_id, Order.status, Order.total_amount,
               Order.listing_id, Order.is_sample_order)
        .where(Order.order_id == order_id)
    ).one_or_none()


def delivery_job(db: Session, order_id: UUID) -> Any:
    """The order's current (not cancelled) Biponi delivery, newest first, or None."""
    return db.execute(
        select(TransportJob.job_id, TransportJob.driver_id, TransportJob.status, TransportJob.requested_by,
               TransportJob.agreed_fare, TransportJobOrder.fare_share)
        .join(TransportJobOrder, TransportJobOrder.job_id == TransportJob.job_id)
        .where(TransportJobOrder.order_id == order_id, TransportJob.status != TransportJobStatus.CANCELLED)
        .order_by(TransportJob.created_at.desc()).limit(1)
    ).one_or_none()


@dataclass
class Charges:
    subtotal: Decimal
    delivery_fee: Decimal
    platform_fee: Decimal
    cod_fee: Decimal
    discount: Decimal
    paid: Decimal
    refunded: Decimal
    delivery_fee_pending: bool
    delivery_payer: str | None
    job: Any
    settings: FinanceSettings
    paid_parts: dict[str, Decimal]

    @property
    def total(self) -> Decimal:
        return money(self.subtotal + self.delivery_fee + self.platform_fee + self.cod_fee - self.discount)

    @property
    def due(self) -> Decimal:
        return max(ZERO, money(self.total - self.paid))

    def remaining_parts(self) -> dict[str, Decimal]:
        """This payment's share of each component: what is not yet covered by settled payments."""
        parts = {
            "subtotal": self.subtotal, "delivery_fee": self.delivery_fee,
            "platform_fee": self.platform_fee, "cod_fee": self.cod_fee,
        }
        return {name: max(ZERO, money(amount - self.paid_parts.get(name, ZERO))) for name, amount in parts.items()}

    @property
    def confirmation_fee_left(self) -> Decimal:
        """The Biponi confirmation fee (the buyer's platform fee) not yet covered by a verified
        payment. Only the buyer pays it; it must be paid before transport can be requested."""
        return max(ZERO, money(self.platform_fee - self.paid_parts.get("platform_fee", ZERO)))


@dataclass(frozen=True)
class OrderCharges:
    subtotal: Decimal
    delivery_fee: Decimal
    platform_fee: Decimal
    cod_fee: Decimal
    discount: Decimal
    settings_id: UUID

    @property
    def total(self) -> Decimal:
        gross = self.subtotal + self.delivery_fee + self.platform_fee + self.cod_fee - self.discount
        return gross if gross > ZERO else ZERO


def _latest_settings(db: Session) -> FinanceSettings:
    row = db.execute(
        select(FinanceSettings).order_by(FinanceSettings.created_at.desc()).limit(1)
    ).scalar_one_or_none()
    if row is None:
        raise RuntimeError("No finance_settings row configured.")
    return row


def _order_charges(
    db: Session,
    order: Order,
    *,
    method: str | None = None,
    include_delivery: bool = True,
) -> OrderCharges:
    """Compute order charges with a locked 5% buyer platform fee on subtotal."""
    settings = _latest_settings(db)
    subtotal = money(order.total_amount)

    # 5% platform fee on positive subtotal
    platform_fee = money(subtotal * PLATFORM_FEE_RATE) if subtotal > ZERO else ZERO

    delivery_fee = ZERO
    if include_delivery:
        job_fare = db.execute(
            select(TransportJob.agreed_fare)
            .join(TransportJobOrder, TransportJobOrder.job_id == TransportJob.job_id)
            .where(
                TransportJobOrder.order_id == order.order_id,
                TransportJob.status.in_(("assigned", "in_progress", "completed")),
            )
            .order_by(TransportJob.assigned_at.desc().nullslast())
            .limit(1)
        ).scalar_one_or_none()
        if job_fare is not None:
            delivery_fee = money(job_fare)

    cod_fee = money(settings.cod_fee) if method == "cod" else ZERO
    discount = ZERO

    return OrderCharges(
        subtotal=subtotal,
        delivery_fee=delivery_fee,
        platform_fee=platform_fee,
        cod_fee=cod_fee,
        discount=discount,
        settings_id=settings.settings_id,
    )


# ---------------------------------------------------------------------------
# allocation state (shared by settlement and refunds)
# ---------------------------------------------------------------------------
def allocation_key(order_id: UUID) -> str:
    return f"alloc:{order_id}"


def is_allocated(db: Session, order_id: UUID) -> bool:
    return journal_exists(db, allocation_key(order_id))


def has_unreconciled_cash(db: Session, order_id: UUID) -> bool:
    from src.models.models import CodCollection  # local: keeps the import list above short

    return db.execute(
        select(CodCollection.collection_id).where(CodCollection.order_id == order_id, CodCollection.status == "collected")
    ).first() is not None


def earnings_account(db: Session, order_id: UUID) -> str:
    """Where an order's earnings sit: pending while its COD cash is not reconciled yet."""
    return "wallet_pending" if has_unreconciled_cash(db, order_id) else "wallet_available"


# Migration 012: an instalment pays the goods first, then the buyer fee, the delivery fee and
# the COD fee, so an advance always goes to the farmer's goods first.
# The confirmation fee comes first, so the first verified payment of an order (however small the
# advance) always confirms it.
INSTALMENT_ORDER = ("platform_fee", "subtotal", "delivery_fee", "cod_fee")


def split_amount(parts: dict[str, Decimal], amount: Decimal) -> dict[str, Decimal]:
    """Share `amount` (at most the sum of `parts`) out over the parts in INSTALMENT_ORDER."""
    left = money(amount)
    out = {name: ZERO for name in parts}
    for name in INSTALMENT_ORDER:
        take = min(left, money(parts.get(name, ZERO)))
        out[name] = take
        left = money(left - take)
    if left > ZERO:
        raise ValueError("The amount is more than what is due.")
    return out


def paid_platform_fee_for_order(db: Session, order_id: UUID) -> Decimal:
    row = db.execute(
        select(func.coalesce(func.sum(OrderPayment.platform_fee), 0))
        .where(OrderPayment.order_id == order_id, OrderPayment.status.in_(SETTLED))
    ).scalar_one()
    return money(row)


def confirmation_fee_left(db: Session, order_id: UUID) -> Decimal:
    if not payments_ready(db):
        return ZERO
    order = db.execute(
        select(Order.order_id, Order.buyer_id, Order.farmer_id, Order.total_amount)
        .where(Order.order_id == order_id)
    ).one()
    charges = _order_charges(db, order, method=None, include_delivery=True)
    paid_fee = paid_platform_fee_for_order(db, order_id)
    return max(ZERO, money(charges.platform_fee - paid_fee))


def order_charges(
    db: Session,
    order: Any,
    *,
    with_cod: bool | None = None,
    include_delivery: bool = True,
) -> Charges:
    """Adapter matching payment_services_2.py's call sites over _order_charges."""
    method = "cod" if with_cod else None
    oc = _order_charges(db, order, method=method, include_delivery=include_delivery)
    rows = db.execute(
        select(OrderPayment.status, OrderPayment.amount, OrderPayment.subtotal,
               OrderPayment.delivery_fee, OrderPayment.platform_fee, OrderPayment.cod_fee)
        .where(OrderPayment.order_id == order.order_id)
    ).all()
    paid = sum((money(r.amount) for r in rows if r.status in SETTLED), ZERO)
    paid_parts = {
        "subtotal": sum((money(r.subtotal) for r in rows if r.status in SETTLED), ZERO),
        "delivery_fee": sum((money(r.delivery_fee) for r in rows if r.status in SETTLED), ZERO),
        "platform_fee": sum((money(r.platform_fee) for r in rows if r.status in SETTLED), ZERO),
        "cod_fee": sum((money(r.cod_fee) for r in rows if r.status in SETTLED), ZERO),
    }
    refunded = refunded_parts(db, order.order_id)
    refunded_total = money(refunded["product"] + refunded["delivery"] + refunded["fee"])
    job = delivery_job(db, order.order_id)
    payer = "buyer" if (job and job.requested_by == order.buyer_id) else ("farmer" if job else None)
    return Charges(
        subtotal=oc.subtotal,
        delivery_fee=oc.delivery_fee,
        platform_fee=oc.platform_fee,
        cod_fee=oc.cod_fee,
        discount=oc.discount,
        paid=paid,
        refunded=refunded_total,
        delivery_fee_pending=bool(job and oc.delivery_fee == ZERO),
        delivery_payer=payer,
        job=job,
        settings=current_settings(db),
        paid_parts=paid_parts,
    )

def order_terms(db: Session, order_id: UUID) -> Any:
    """The order's agreed payment arrangement (migration 012) with its status."""
    return db.execute(
        select(Order.order_id, Order.status, Order.payment_terms, Order.advance_amount, Order.balance_due_date)
        .where(Order.order_id == order_id)
    ).one()


def refunded_parts(db: Session, order_id: UUID) -> dict[str, Decimal]:
    row = db.execute(
        select(func.coalesce(func.sum(Refund.product_amount), 0), func.coalesce(func.sum(Refund.delivery_amount), 0),
               func.coalesce(func.sum(Refund.fee_amount), 0))
        .where(Refund.order_id == order_id, Refund.status == "completed")
    ).one()
    return {"product": money(row[0]), "delivery": money(row[1]), "fee": money(row[2])}
