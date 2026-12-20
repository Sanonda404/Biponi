"""Request and response models for payments, COD, refunds, wallets and admin finance (migration 009).

Inputs never carry a buyer, farmer, driver or user id, a payment status, a balance or a
commission: those come from the verified token and the database. Amounts the browser sends
(a COD collection, a withdrawal, an admin refund split) are only compared against what the
server computes itself.
"""

from __future__ import annotations

import re
from datetime import date, datetime
from decimal import Decimal
from typing import Generic, Literal, TypeVar
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator

from src.schemas.trade import Dec, DecIn

T = TypeVar("T")

PaymentMethodName = Literal["bkash", "cod"]
PaymentStatusName = Literal[
    "initiated", "verifying", "paid", "failed", "cancelled", "expired",
    "cod_pending", "cash_collected", "cod_failed", "cod_cancelled",
]
CollectionStatusName = Literal["pending", "collected", "reconciled", "failed", "cancelled"]
RefundStatusName = Literal["requested", "approved", "processing", "completed", "rejected", "failed"]
PayoutStatusName = Literal["requested", "approved", "completed", "rejected", "failed", "cancelled"]
AccountStatusName = Literal["unverified", "verified", "rejected"]
OrderPaymentState = Literal["unpaid", "pending", "partially_paid", "paid", "cod", "refunded", "not_applicable"]

# An idempotency key is chosen by the client once per user action (a UUID is ideal) and
# sent again on a retry of the same action.
IdempotencyKey = Field(min_length=8, max_length=64, pattern=r"^[A-Za-z0-9_\-:.]+$")
BD_MOBILE = re.compile(r"^01[3-9]\d{8}$")


def _clean(value: str | None) -> str | None:
    if value is None:
        return None
    cleaned = " ".join(value.split())
    return cleaned or None


class _In(BaseModel):
    model_config = ConfigDict(extra="forbid", str_max_length=2000)


class _Out(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class Page(_Out, Generic[T]):
    items: list[T]
    total: int
    page: int
    page_size: int
    pages: int


# ---------------------------------------------------------------------------
# requests
# ---------------------------------------------------------------------------
class StartPaymentIn(_In):
    idempotency_key: str = IdempotencyKey
    # Migration 012: which part to pay. The amount itself is never sent: the server works it
    # out from the order's agreed arrangement. due_now = what the arrangement asks for now
    # (the advance, or the balance once it is payable); all = everything still owed (paying a
    # balance early is always allowed); fee = only the Biponi confirmation fee (so the buyer can
    # confirm the order and request transport, then pay the rest as agreed, e.g. in cash).
    pay: Literal["due_now", "all", "fee"] = "due_now"


class BkashCallbackIn(_In):
    """What bKash put on the return URL. Only used to find the payment: the outcome is
    always verified with bKash by the server."""
    payment_id: str = Field(min_length=1, max_length=100, pattern=r"^[A-Za-z0-9_\-]+$")
    status: Literal["success", "failure", "cancel"]


class CodCollectIn(_In):
    amount: DecIn = Field(gt=0, le=Decimal("10000000"))
    code: str = Field(pattern=r"^\d{6}$")


class ReasonIn(_In):
    reason: str = Field(min_length=3, max_length=500)

    @field_validator("reason")
    @classmethod
    def _strip(cls, value: str) -> str:
        cleaned = _clean(value)
        if not cleaned or len(cleaned) < 3:
            raise ValueError("Give a reason of at least 3 characters.")
        return cleaned


class NoteIn(_In):
    note: str | None = Field(default=None, max_length=500)

    @field_validator("note")
    @classmethod
    def _strip(cls, value: str | None) -> str | None:
        return _clean(value)


class PayoutAccountIn(_In):
    account_number: str = Field(min_length=11, max_length=20)
    holder_name: str = Field(min_length=2, max_length=100)
    account_type: Literal["personal", "agent", "merchant"] = "personal"

    @field_validator("account_number")
    @classmethod
    def _number(cls, value: str) -> str:
        digits = re.sub(r"[\s-]", "", value)
        if digits.startswith("+880"):
            digits = "0" + digits[4:]
        elif digits.startswith("880"):
            digits = "0" + digits[3:]
        if not BD_MOBILE.match(digits):
            raise ValueError("Enter a valid Bangladeshi bKash number (01XXXXXXXXX).")
        return digits

    @field_validator("holder_name")
    @classmethod
    def _holder(cls, value: str) -> str:
        cleaned = _clean(value)
        if not cleaned or len(cleaned) < 2:
            raise ValueError("Enter the account holder's name.")
        return cleaned


class WithdrawalIn(_In):
    amount: DecIn = Field(gt=0, le=Decimal("1000000"))
    idempotency_key: str = IdempotencyKey


class RefundSplitIn(_In):
    """An admin's refund: how much of the product price, the delivery fee and the platform
    fees goes back. The server caps the total at what is still refundable."""
    product_amount: DecIn = Field(default=Decimal("0"), ge=0, le=Decimal("10000000"))
    delivery_amount: DecIn = Field(default=Decimal("0"), ge=0, le=Decimal("10000000"))
    fee_amount: DecIn = Field(default=Decimal("0"), ge=0, le=Decimal("10000000"))
    note: str | None = Field(default=None, max_length=500)

    @field_validator("note")
    @classmethod
    def _strip(cls, value: str | None) -> str | None:
        return _clean(value)


class AdminRefundIn(RefundSplitIn):
    reason: str = Field(min_length=3, max_length=500)

    @field_validator("reason")
    @classmethod
    def _reason(cls, value: str) -> str:
        cleaned = _clean(value)
        if not cleaned or len(cleaned) < 3:
            raise ValueError("Give a reason of at least 3 characters.")
        return cleaned


class ReferenceIn(_In):
    """The reference of a transfer made outside Biponi (bKash transaction id, receipt no.)."""
    reference: str = Field(min_length=3, max_length=100)
    note: str | None = Field(default=None, max_length=500)

    @field_validator("reference")
    @classmethod
    def _ref(cls, value: str) -> str:
        cleaned = _clean(value)
        if not cleaned or len(cleaned) < 3:
            raise ValueError("Enter the transfer reference.")
        return cleaned

    @field_validator("note")
    @classmethod
    def _strip(cls, value: str | None) -> str | None:
        return _clean(value)


class RemittanceIn(_In):
    remitted_amount: DecIn = Field(ge=0, le=Decimal("10000000"))
    reference: str = Field(min_length=3, max_length=100)

    @field_validator("reference")
    @classmethod
    def _ref(cls, value: str) -> str:
        cleaned = _clean(value)
        if not cleaned or len(cleaned) < 3:
            raise ValueError("Enter the remittance reference.")
        return cleaned


class FinanceSettingsIn(_In):
    farmer_commission_pct: DecIn = Field(ge=0, le=50)
    driver_commission_pct: DecIn = Field(ge=0, le=50)
    buyer_platform_fee_pct: DecIn = Field(ge=0, le=20)
    buyer_platform_fee_fixed: DecIn = Field(ge=0, le=10000)
    cod_fee: DecIn = Field(ge=0, le=10000)
    cod_max_amount: DecIn | None = Field(default=None, gt=0, le=Decimal("10000000"))
    min_withdrawal: DecIn = Field(ge=0, le=100000)
    withdrawal_fee: DecIn = Field(ge=0, le=10000)
    bkash_enabled: bool
    cod_enabled: bool
    note: str = Field(min_length=3, max_length=500)

    @field_validator("note")
    @classmethod
    def _strip(cls, value: str) -> str:
        cleaned = _clean(value)
        if not cleaned or len(cleaned) < 3:
            raise ValueError("Say why the policy changes (at least 3 characters).")
        return cleaned


# ---------------------------------------------------------------------------
# responses
# ---------------------------------------------------------------------------
class Breakdown(_Out):
    subtotal: Dec
    delivery_fee: Dec
    platform_fee: Dec
    cod_fee: Dec
    discount: Dec
    total: Dec


class PaymentOut(_Out):
    payment_id: UUID
    order_id: UUID
    method: PaymentMethodName
    status: PaymentStatusName
    amount: Dec
    currency: str
    breakdown: Breakdown
    provider_trx_id: str | None = None
    payer_account: str | None = None
    redirect_url: str | None = None
    failure_reason: str | None = None
    refunded_amount: Dec = Decimal("0")
    expires_at: datetime | None = None
    paid_at: datetime | None = None
    created_at: datetime
    updated_at: datetime


class PaymentEventOut(_Out):
    kind: str
    from_status: str | None = None
    to_status: str | None = None
    created_at: datetime


class CodOut(_Out):
    collection_id: UUID
    status: CollectionStatusName
    amount_expected: Dec | None = None
    amount_collected: Dec | None = None
    # Shown to the buyer only: they read it to the driver (or farmer) on handover.
    delivery_code: str | None = None
    collector: Literal["driver", "farmer"] | None = None
    locked: bool = False
    collected_at: datetime | None = None
    reconciled_at: datetime | None = None
    failure_reason: str | None = None


class RefundOut(_Out):
    refund_id: UUID
    order_id: UUID
    payment_id: UUID
    method: Literal["bkash", "cash"]
    status: RefundStatusName
    amount: Dec
    product_amount: Dec
    delivery_amount: Dec
    fee_amount: Dec
    reason: str
    decision_note: str | None = None
    provider_refund_trx_id: str | None = None
    reference: str | None = None
    failure_reason: str | None = None
    created_at: datetime
    decided_at: datetime | None = None
    completed_at: datetime | None = None


class PaymentOptions(_Out):
    bkash: bool
    bkash_reason: str | None = None
    cod: bool
    cod_reason: str | None = None
    # The amount due now with each method (server-computed; the COD fee applies to cash only).
    bkash_amount: Dec = Decimal("0")
    cod_amount: Dec = Decimal("0")
    # Migration 012: the agreed payment arrangement and what it asks for now and later.
    payment_terms: str | None = None
    advance_amount: Dec | None = None
    due_now: Dec = Decimal("0")
    due_later: Dec = Decimal("0")
    balance_due_date: date | None = None
    overdue: bool = False
    partial_allowed: bool = False
    # The Biponi confirmation fee (the buyer's platform fee): what it is, what is left of it, and
    # whether it is paid (transport can only be requested once it is).
    confirmation_fee: Dec = Decimal("0")
    confirmation_fee_left: Dec = Decimal("0")
    confirmation_fee_paid: bool = True


class OrderPaymentOut(_Out):
    """Everything the checkout and order pages need about an order's money."""
    order_id: UUID
    my_role: Literal["buyer", "farmer"]
    order_status: str
    state: OrderPaymentState
    charges: Breakdown
    paid: Dec
    refunded: Dec
    due: Dec
    delivery_fee_pending: bool
    delivery_fee_payer: Literal["buyer", "farmer"] | None = None
    group_deal_open: bool = False
    options: PaymentOptions
    live_payment: PaymentOut | None = None
    payments: list[PaymentOut]
    cod: CodOut | None = None
    refunds: list[RefundOut]
    can_confirm_receipt: bool = False
    can_request_refund: bool = False
    crop_name: str | None = None
    counterparty_name: str | None = None
    # Migration 012: one word for the arrangement's state (advance_due, balance_due, overdue...).
    terms_state: str | None = None


class PaymentDetailOut(PaymentOut):
    events: list[PaymentEventOut]
    crop_name: str | None = None
    farmer_name: str | None = None


class PaymentListItem(PaymentOut):
    crop_name: str | None = None
    farmer_name: str | None = None


class StartPaymentOut(_Out):
    payment: PaymentOut
    redirect_url: str | None = None


class OrderPaymentBadge(_Out):
    order_id: UUID
    state: OrderPaymentState
    due: Dec
    method: PaymentMethodName | None = None


class PaymentConfigOut(_Out):
    bkash_available: bool
    cod_enabled: bool
    bkash_mode: Literal["sandbox", "production"] | None = None
    bkash_mock_mode: bool = False


# --- driver / farmer COD -------------------------------------------------------
class CodTaskOut(_Out):
    """A COD collection as the collector (driver or farmer) sees it: never the code."""
    order_id: UUID
    collection_id: UUID
    payment_id: UUID
    status: CollectionStatusName
    amount_expected: Dec | None = None
    amount_collected: Dec | None = None
    crop_name: str | None = None
    buyer_name: str | None = None
    can_collect: bool = False
    locked: bool = False
    attempts_left: int = 5
    collected_at: datetime | None = None
    reconciled_at: datetime | None = None
    remittance_due: Dec | None = None
    failure_reason: str | None = None


# --- wallet ------------------------------------------------------------------
class WalletOut(_Out):
    role: Literal["farmer", "driver"]
    available: Dec
    pending: Dec
    on_hold: Dec
    cash_to_remit: Dec
    withdrawable: Dec
    lifetime_earnings: Dec
    total_withdrawn: Dec
    min_withdrawal: Dec
    withdrawal_fee: Dec
    payout_account_status: AccountStatusName | None = None
    open_withdrawal: bool = False


class WalletTransactionOut(_Out):
    entry_id: UUID
    kind: str
    account: Literal["wallet_pending", "wallet_available", "payout_hold", "cash_held"]
    amount: Dec  # positive = money in for the user, negative = money out
    order_id: UUID | None = None
    crop_name: str | None = None
    memo: str | None = None
    created_at: datetime


class PayoutAccountOut(_Out):
    provider: Literal["bkash"]
    account_number_masked: str
    holder_name: str
    account_type: Literal["personal", "agent", "merchant"]
    status: AccountStatusName
    rejection_reason: str | None = None
    verified_at: datetime | None = None
    updated_at: datetime


class WithdrawalOut(_Out):
    payout_id: UUID
    amount: Dec
    fee: Dec
    net_amount: Dec
    method: Literal["manual_bkash"]
    account_number_masked: str
    status: PayoutStatusName
    reference: str | None = None
    admin_note: str | None = None
    created_at: datetime
    decided_at: datetime | None = None
    completed_at: datetime | None = None


# --- admin -------------------------------------------------------------------
class FinanceSettingsOut(_Out):
    settings_id: UUID
    farmer_commission_pct: Dec
    driver_commission_pct: Dec
    buyer_platform_fee_pct: Dec
    buyer_platform_fee_fixed: Dec
    cod_fee: Dec
    cod_max_amount: Dec | None = None
    min_withdrawal: Dec
    withdrawal_fee: Dec
    bkash_enabled: bool
    cod_enabled: bool
    note: str | None = None
    created_at: datetime
    bkash_configured: bool = False
    bkash_unavailable_reason: str | None = None
    bkash_mode: str | None = None


class LedgerCheck(_Out):
    balanced: bool
    total: Dec
    unbalanced_journals: int


class FinanceOverviewOut(_Out):
    platform_cash: Dec
    escrow: Dec
    revenue: Dec
    wallets_pending: Dec
    wallets_available: Dec
    payouts_on_hold: Dec
    cash_with_collectors: Dec
    payments_today: int
    paid_today: Dec
    counts: dict[str, int]
    ledger: LedgerCheck
    bkash_configured: bool
    bkash_unavailable_reason: str | None = None


class AdminPaymentOut(PaymentOut):
    buyer_name: str | None = None
    farmer_name: str | None = None
    crop_name: str | None = None
    provider_payment_id: str | None = None
    provider_status: str | None = None


class AdminPaymentDetail(AdminPaymentOut):
    events: list[dict]
    refunds: list[RefundOut]
    cod: CodOut | None = None


class AdminRefundOut(RefundOut):
    buyer_name: str | None = None
    payment_method: PaymentMethodName
    payment_amount: Dec


class AdminPayoutOut(WithdrawalOut):
    user_id: UUID
    user_name: str | None = None
    user_role: str
    account_number: str  # full number: the admin sends the money to it
    holder_name: str


class AdminPayoutAccountOut(_Out):
    user_id: UUID
    user_name: str | None = None
    user_role: str
    user_phone: str | None = None
    account_number: str
    holder_name: str
    account_type: str
    status: AccountStatusName
    rejection_reason: str | None = None
    updated_at: datetime


class AdminCodOut(_Out):
    collection_id: UUID
    order_id: UUID
    payment_id: UUID
    status: CollectionStatusName
    collector_id: UUID | None = None
    collector_name: str | None = None
    collector_role: str | None = None
    amount_expected: Dec | None = None
    amount_collected: Dec | None = None
    remittance_due: Dec | None = None
    remitted_amount: Dec | None = None
    remittance_reference: str | None = None
    locked: bool = False
    code_attempts: int
    collected_at: datetime | None = None
    reconciled_at: datetime | None = None
    failure_reason: str | None = None
    created_at: datetime


class BakiRow(_Out):
    """One order that still owes money (বাকি), computed on the server (migration 012)."""
    order_id: UUID
    crop_name: str | None
    buyer_name: str | None
    farmer_name: str | None
    order_status: str
    payment_terms: str | None
    advance_amount: Decimal | None
    balance_due_date: date | None
    total: Decimal
    paid: Decimal
    outstanding: Decimal           # everything the buyer still owes
    product_outstanding: Decimal   # the farmer's part of it (the goods)
    delivery_outstanding: Decimal  # the delivery fare still owed
    due_now: Decimal               # payable now under the agreed terms
    due_later: Decimal             # owed, not yet payable
    overdue: bool
    state: str
    last_reminded_at: datetime | None
    can_remind: bool


class BakiOut(_Out):
    role: Literal["buyer", "farmer", "admin"]
    items: list[BakiRow]
    total_outstanding: Decimal
    total_overdue: Decimal
    overdue_count: int


class AuditOut(_Out):
    audit_id: UUID
    actor_name: str | None = None
    action: str
    target_type: str
    target_id: UUID | None = None
    detail: dict
    created_at: datetime


class ReconcileOut(_Out):
    checked: int
    paid: int
    failed: int
    expired: int
    still_pending: int
