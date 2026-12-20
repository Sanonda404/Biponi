"""Payments API (migration 009): checkout, bKash, Cash on Delivery, receipts, refund requests.

Identity and role come only from the verified Firebase token. No endpoint accepts a buyer,
farmer, driver or user id, an amount to charge, or a payment status: the services compute
amounts and verify every bKash result with bKash. A record the caller may not see answers
404, exactly like a missing one.
"""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Header
from sqlalchemy.orm import Session

from src.core.database import get_db
from src.core.security import require_roles
from src.models.models import User as UserModel
from src.schemas.enums import UserRole
from src.schemas.finance import (
    BakiOut,
    BakiRow,
    BkashCallbackIn,
    CodCollectIn,
    CodTaskOut,
    OrderPaymentBadge,
    OrderPaymentOut,
    Page,
    PaymentConfigOut,
    PaymentDetailOut,
    PaymentListItem,
    PaymentOut,
    ReasonIn,
    RefundOut,
    StartPaymentIn,
    StartPaymentOut,
)
from src.schemas.marketplace import DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE
from src.services import baki_services, payment_services, refund_services, settlement_services
from src.services.payment_provider import PaymentProvider, get_payment_provider

router = APIRouter(prefix="/api", tags=["payments"])

buyer_only = require_roles(UserRole.BUYER)
trader = require_roles(UserRole.BUYER, UserRole.FARMER)
collector = require_roles(UserRole.DRIVER, UserRole.FARMER)
anyone = require_roles(UserRole.BUYER, UserRole.FARMER, UserRole.DRIVER, UserRole.ADMIN)

PageNo = Annotated[int, Query(ge=1, le=10_000)]
PageSize = Annotated[int, Query(ge=1, le=MAX_PAGE_SIZE)]
Provider = Annotated[PaymentProvider | None, Depends(get_payment_provider)]


@router.get("/payments/config", response_model=PaymentConfigOut)
def payments_config(provider: Provider, user: UserModel = Depends(anyone), db: Session = Depends(get_db)) -> PaymentConfigOut:
    """Which payment methods are switched on (never any credential)."""
    return payment_services.payment_config(db, provider)


@router.get("/payments/baki", response_model=BakiOut)
def my_baki(user: UserModel = Depends(trader), db: Session = Depends(get_db)) -> BakiOut:
    """Outstanding balances (বাকি): what a buyer still owes, or what a farmer is still owed."""
    return baki_services.my_baki(db, user)


@router.post("/payments/baki/{order_id}/remind", response_model=BakiRow)
def remind_baki(order_id: UUID, user: UserModel = Depends(require_roles(UserRole.FARMER, UserRole.ADMIN)),
                db: Session = Depends(get_db)) -> BakiRow:
    """Remind the buyer of a balance payable now (once per order every 24 hours, in-app)."""
    return baki_services.remind(db, user, order_id)


@router.get("/payments/me", response_model=Page[PaymentListItem])
def my_payments(page: PageNo = 1, page_size: PageSize = DEFAULT_PAGE_SIZE, user: UserModel = Depends(buyer_only),
                db: Session = Depends(get_db)) -> Page[PaymentListItem]:
    """The buyer's payment history, newest first."""
    return payment_services.my_payments(db, user, page=page, page_size=page_size)


@router.get("/payments/order-status", response_model=list[OrderPaymentBadge])
def order_payment_states(order_ids: Annotated[list[UUID], Query(max_length=100)], user: UserModel = Depends(trader),
                         db: Session = Depends(get_db)) -> list[OrderPaymentBadge]:
    """Payment state of up to 100 of my orders (for order lists)."""
    return payment_services.badges(db, user, list(dict.fromkeys(order_ids)))


@router.post("/payments/bkash/callback", response_model=PaymentOut)
def bkash_callback(body: BkashCallbackIn, provider: Provider, user: UserModel = Depends(buyer_only),
                   db: Session = Depends(get_db)) -> PaymentOut:
    """The bKash return page reports what bKash put on the URL; the server verifies it with bKash."""
    return payment_services.bkash_callback(db, user, body, provider)


@router.get("/payments/{payment_id}", response_model=PaymentDetailOut)
def get_payment(payment_id: UUID, provider: Provider, user: UserModel = Depends(buyer_only),
                db: Session = Depends(get_db)) -> PaymentDetailOut:
    return payment_services.get_payment(db, user, payment_id, provider)


@router.post("/payments/{payment_id}/cancel", response_model=PaymentOut)
def cancel_payment(payment_id: UUID, user: UserModel = Depends(buyer_only), db: Session = Depends(get_db)) -> PaymentOut:
    """Abandon an unfinished bKash checkout, or withdraw a Cash on Delivery choice."""
    return payment_services.cancel_payment(db, user, payment_id)


@router.get("/orders/{order_id}/payment", response_model=OrderPaymentOut)
def order_payment(order_id: UUID, provider: Provider, user: UserModel = Depends(trader),
                  db: Session = Depends(get_db)) -> OrderPaymentOut:
    """Checkout summary of an order: charges, what is paid and due, methods, history."""
    return payment_services.order_payment(db, user, order_id, provider)


@router.post("/orders/{order_id}/payments/bkash", response_model=StartPaymentOut)
def start_bkash(order_id: UUID, body: StartPaymentIn, provider: Provider, user: UserModel = Depends(buyer_only),
                db: Session = Depends(get_db)) -> StartPaymentOut:
    """Start (or resume) a bKash checkout; the browser goes to redirect_url."""
    return payment_services.start_bkash(db, user, order_id, body, provider)


@router.post("/orders/{order_id}/payments/cod", response_model=OrderPaymentOut)
def choose_cod(order_id: UUID, body: StartPaymentIn, provider: Provider, user: UserModel = Depends(buyer_only),
               db: Session = Depends(get_db)) -> OrderPaymentOut:
    """Pay in cash on delivery. The buyer gets a delivery code to give at handover."""
    return payment_services.choose_cod(db, user, order_id, body, provider)


@router.post("/orders/{order_id}/confirm-receipt", response_model=OrderPaymentOut)
def confirm_receipt(order_id: UUID, provider: Provider, user: UserModel = Depends(buyer_only),
                    db: Session = Depends(get_db)) -> OrderPaymentOut:
    """The buyer received an order that was handed over without Biponi transport."""
    return payment_services.confirm_receipt(db, user, order_id, provider)


@router.post("/orders/{order_id}/refund-requests", response_model=RefundOut, status_code=201)
def request_refund(order_id: UUID, body: ReasonIn, user: UserModel = Depends(buyer_only),
                   db: Session = Depends(get_db)) -> RefundOut:
    return refund_services.request_refund(db, user, order_id, body)


@router.get("/orders/{order_id}/cod", response_model=CodTaskOut)
def cod_task(order_id: UUID, user: UserModel = Depends(collector), db: Session = Depends(get_db)) -> CodTaskOut:
    """The cash to collect for an order, as its driver or farmer sees it (never the code)."""
    return settlement_services.cod_task(db, user, order_id)


@router.post("/orders/{order_id}/cod/collect", response_model=CodTaskOut)
def collect_cod(order_id: UUID, body: CodCollectIn, user: UserModel = Depends(collector),
                db: Session = Depends(get_db)) -> CodTaskOut:
    """Record the cash collected, with the buyer's delivery code."""
    return settlement_services.collect_cod(db, user, order_id, body)


@router.post("/orders/{order_id}/cod/fail", response_model=CodTaskOut)
def fail_cod(order_id: UUID, body: ReasonIn, user: UserModel = Depends(collector),
             db: Session = Depends(get_db)) -> CodTaskOut:
    """The cash could not be collected."""
    return settlement_services.fail_cod(db, user, order_id, body)

@router.post("/orders/{order_id}/payments/bkash/mock", response_model=PaymentOut)
def pay_bkash_mock(
    order_id: UUID,
    body: StartPaymentIn,
    user: UserModel = Depends(buyer_only),
    db: Session = Depends(get_db),
) -> PaymentOut:
    return payment_services.mock_pay_bkash(db, user, order_id, body)

@router.post("/transports/{job_id}/payments/bkash/mock", response_model=PaymentOut)
def pay_driver_fare_bkash_mock(
    job_id: UUID,
    idempotency_key: str = Header(..., alias="Idempotency-Key"),
    user: UserModel = Depends(buyer_only),
    db: Session = Depends(get_db),
) -> PaymentOut:
    return payment_services.mock_pay_driver_fare(db, user, job_id, idempotency_key)