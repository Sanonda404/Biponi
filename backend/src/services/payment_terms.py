"""Payment arrangements agreed in a negotiation (migration 012): advance, partial and baki.

An offer can carry a payment arrangement; accepting the offer copies it to the order, and it
never changes afterwards (a different arrangement needs a new offer, accepted by the other
side). Because only the counterparty can accept an offer, a farmer is never put on credit
without saying yes: when a buyer proposes to pay later, the farmer has to accept it, and
when the farmer offers it, the farmer proposed it.

    full_advance         everything before delivery
    on_delivery          everything on delivery (bKash, or cash with the driver)
    partial_on_delivery  an advance before delivery, the rest on delivery
    partial_due_date     an advance before delivery, the rest by an agreed date (baki)
    deferred             nothing before delivery, everything by an agreed date (baki)

Whatever the arrangement, the Biponi confirmation fee (the buyer's platform fee, if any) is due
when the order is confirmed: it is part of "due now" before delivery, and transport can only be
requested once it is paid.

No interest, no fees for paying later, no lending: Biponi only records what the two sides
agreed and shows who owes what. Every amount here is computed on the server from the order,
its delivery and the settled payments (finance_common.Charges), never taken from the app.

Payment state (one word for lists) is derived, not stored, so the order status, the payment
records and the settlement journals stay the only sources of truth:
    unpaid, advance_due, partially_paid, balance_due, overdue, paid, pending (a bKash payment
    is being verified), cod (cash to be collected), refunded, not_applicable (cancelled)
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date
from decimal import Decimal
from typing import Any

from src.schemas.enums import OrderStatus
from src.services.finance_common import ZERO, Charges, money, value_of
from src.services.trade_common import invalid

FULL_ADVANCE = "full_advance"
ON_DELIVERY = "on_delivery"
PARTIAL_ON_DELIVERY = "partial_on_delivery"
PARTIAL_DUE_DATE = "partial_due_date"
DEFERRED = "deferred"
TERMS = (FULL_ADVANCE, ON_DELIVERY, PARTIAL_ON_DELIVERY, PARTIAL_DUE_DATE, DEFERRED)
WITH_DUE_DATE = (PARTIAL_DUE_DATE, DEFERRED)
WITH_ADVANCE = (PARTIAL_ON_DELIVERY, PARTIAL_DUE_DATE)
CREDIT_TERMS = (ON_DELIVERY, PARTIAL_ON_DELIVERY, PARTIAL_DUE_DATE, DEFERRED)  # part paid after the order

MAX_DUE_DAYS = 180  # a due date at most six months after the agreement

E_TERMS_ADVANCE = "The advance must be more than 0 and less than the total for a part payment."
E_TERMS_DUE_DATE = "Choose the date by which the rest will be paid."
E_TERMS_DUE_PAST = "The payment date must be after the delivery date and within 180 days."
E_TERMS_NO_DATE = "This payment arrangement has no payment date."

DELIVERED = (OrderStatus.DELIVERED.value, OrderStatus.COMPLETED.value)


def normalise_terms(terms: str | None, advance: Decimal | None, due_date: date | None, *,
                    goods_total: Decimal, delivery_date: date | None, today: date) -> tuple[str | None, Decimal | None, date | None]:
    """Check one proposed arrangement and return it in its stored form (or all None).

    goods_total is the offer's quantity x price. The advance is a taka amount of the goods
    total; full_advance stores the whole total and on_delivery / deferred store 0.
    """
    if terms is None:
        return None, None, None
    goods_total = money(goods_total)
    if terms == FULL_ADVANCE:
        advance = goods_total
    elif terms in (ON_DELIVERY, DEFERRED):
        advance = ZERO
    else:
        advance = money(advance or 0)
        if advance <= ZERO or advance >= goods_total:
            raise invalid(E_TERMS_ADVANCE)
    if terms in WITH_DUE_DATE:
        if due_date is None:
            raise invalid(E_TERMS_DUE_DATE)
        earliest = max(today, delivery_date) if delivery_date else today
        if due_date < earliest or (due_date - today).days > MAX_DUE_DAYS:
            raise invalid(E_TERMS_DUE_PAST)
    elif due_date is not None:
        raise invalid(E_TERMS_NO_DATE)
    return terms, advance, due_date if terms in WITH_DUE_DATE else None


@dataclass(frozen=True)
class Schedule:
    """What the buyer owes now and later under the order's arrangement."""
    terms: str | None
    advance: Decimal
    due_now: Decimal          # payable now (the rest of the advance, or the balance once due)
    due_later: Decimal        # owed, but not yet payable under the terms
    due_date: date | None
    overdue: bool
    collect_on_delivery: bool  # the driver may collect the balance in cash on delivery


def schedule(order: Any, charges: Charges, today: date) -> Schedule:
    """`order` needs status, payment_terms, advance_amount and balance_due_date."""
    terms = getattr(order, "payment_terms", None)
    status = value_of(order.status)
    delivered = status in DELIVERED
    due = charges.due
    advance = money(getattr(order, "advance_amount", None) or 0)
    due_date = getattr(order, "balance_due_date", None)
    if status == OrderStatus.CANCELLED.value:
        return Schedule(terms, advance, ZERO, ZERO, due_date, False, False)
    if terms is None or terms == FULL_ADVANCE:
        # No arrangement (orders before 012, bids, group deals): pay any time, as before.
        return Schedule(terms, advance, due, ZERO, None, False, terms is None and not delivered)
    # Before delivery: the confirmation fee plus whatever is left of the advance (payments cover
    # the fee first, then the goods: finance_common.INSTALMENT_ORDER).
    advance_left = max(ZERO, money(advance - charges.paid_parts.get("subtotal", ZERO)))
    before = min(due, money(charges.confirmation_fee_left + advance_left))
    if terms in (ON_DELIVERY, PARTIAL_ON_DELIVERY):
        now = due if delivered else before
        return Schedule(terms, advance, now, money(due - now), None, False, not delivered)
    # partial_due_date / deferred: the balance is payable from delivery until its date.
    now = due if delivered else before
    overdue = due > ZERO and due_date is not None and today > due_date
    return Schedule(terms, advance, now, money(due - now), due_date, overdue, False)


def payment_state(order: Any, charges: Charges, payments: list[Any], today: date) -> str:
    """One word for lists and badges (see the module docstring)."""
    status = value_of(order.status)
    if any(p.status == "cod_pending" for p in payments):
        return "cod"
    if any(p.status in ("initiated", "verifying") for p in payments):
        return "pending"
    if charges.paid > ZERO and charges.refunded >= charges.paid:
        return "refunded"
    if status == OrderStatus.CANCELLED.value:
        return "not_applicable" if charges.paid <= ZERO else "refund_due"
    if charges.paid > ZERO and charges.due <= ZERO:
        return "paid"
    plan = schedule(order, charges, today)
    if plan.overdue:
        return "overdue"
    if plan.terms in WITH_ADVANCE and charges.paid_parts.get("subtotal", ZERO) < plan.advance and status not in DELIVERED:
        return "advance_due"
    if charges.paid > ZERO:
        return "balance_due" if plan.terms in WITH_DUE_DATE or status in DELIVERED else "partially_paid"
    if plan.terms in WITH_DUE_DATE and status in DELIVERED:
        return "balance_due"
    return "unpaid"
