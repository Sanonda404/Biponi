"""Farmer and driver wallets, payout accounts and withdrawals (migration 009).

Balances are sums of ledger entries, never stored numbers:
  available        earnings that can be withdrawn
  pending          earnings waiting for their COD cash to be reconciled
  on hold          set aside for a withdrawal in progress
  cash to remit    COD cash this user collected and has not handed to Biponi yet
  withdrawable     available minus cash to remit (cash in hand is settled first)

Withdrawals are settled MANUALLY: bKash Tokenized Checkout has no payout API, and Biponi does
not simulate transfers. A request moves the amount from available to on hold at once; an
admin sends the money from Biponi's bKash merchant/agent account to the user's verified
number and records the bKash transaction id as the reference (only then is it "completed"),
or rejects it, which releases the hold.
"""

from __future__ import annotations

from typing import Any
from uuid import UUID

from sqlalchemy import func, insert, select, update
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.orm import Session

from src.models.models import Crop, LedgerEntry, LedgerJournal, Listing, Order, PayoutAccount, PayoutRequest
from src.models.models import User as UserModel
from src.schemas.enums import NotificationType, UserRole
from src.schemas.finance import (
    AdminPayoutAccountOut,
    AdminPayoutOut,
    NoteIn,
    Page,
    PayoutAccountIn,
    PayoutAccountOut,
    ReasonIn,
    ReferenceIn,
    WalletOut,
    WalletTransactionOut,
    WithdrawalIn,
    WithdrawalOut,
)
from src.services.finance_common import (
    ZERO,
    Line,
    admin_ids,
    audit,
    current_settings,
    money,
    post_journal,
    taka,
    value_of,
)
from src.services.notification_services import notify
from src.services.payment_provider import mask_account
from src.services.trade_common import conflict, invalid, not_found, page_count, write_transaction

E_NO_ACCOUNT = "Add your bKash payout number first."
E_UNVERIFIED = "Your payout number is waiting for verification by Biponi."
E_REJECTED_ACCOUNT = "Your payout number was not accepted. Update it and try again."
E_MIN = "The minimum withdrawal is {n}."
E_BALANCE = "You can withdraw at most {n} now."
E_FEE = "The amount must be more than the withdrawal fee ({n})."
E_OPEN = "You already have a withdrawal in progress."
E_PAYOUT = "This withdrawal was not found."
E_PAYOUT_STATE = "This withdrawal cannot be changed now."
E_IDEMPOTENCY = "This request was already used for a different withdrawal."
E_ACCOUNT = "This payout account was not found."
WALLET_ACCOUNTS = ("wallet_pending", "wallet_available", "payout_hold", "cash_held")


def _role(user: UserModel) -> str:
    return value_of(user.role)


def wallet(db: Session, me: UserModel) -> WalletOut:
    balances = {}
    for account, total in db.execute(
        select(LedgerEntry.account, func.sum(LedgerEntry.amount)).where(LedgerEntry.user_id == me.user_id)
        .group_by(LedgerEntry.account)
    ).all():
        balances[account] = money(total)
    available = -balances.get("wallet_available", ZERO)
    pending = -balances.get("wallet_pending", ZERO)
    on_hold = -balances.get("payout_hold", ZERO)
    cash = balances.get("cash_held", ZERO)
    earned = db.execute(
        select(func.coalesce(func.sum(LedgerEntry.amount), 0)).join(LedgerJournal, LedgerJournal.journal_id == LedgerEntry.journal_id)
        .where(LedgerEntry.user_id == me.user_id, LedgerJournal.kind.in_(("order_allocation", "refund")),
               LedgerEntry.account.in_(("wallet_pending", "wallet_available")))
    ).scalar_one()
    withdrawn = db.execute(
        select(func.coalesce(func.sum(PayoutRequest.amount), 0))
        .where(PayoutRequest.user_id == me.user_id, PayoutRequest.status == "completed")
    ).scalar_one()
    settings = current_settings(db)
    account = db.get(PayoutAccount, me.user_id)
    open_ = db.execute(select(PayoutRequest.payout_id).where(
        PayoutRequest.user_id == me.user_id, PayoutRequest.status.in_(("requested", "approved")))).first()
    return WalletOut(
        role=_role(me), available=available, pending=pending, on_hold=on_hold, cash_to_remit=cash,
        withdrawable=max(ZERO, money(available - cash)), lifetime_earnings=-money(earned),
        total_withdrawn=money(withdrawn), min_withdrawal=settings.min_withdrawal, withdrawal_fee=settings.withdrawal_fee,
        payout_account_status=account.status if account else None, open_withdrawal=open_ is not None,
    )


def transactions(db: Session, me: UserModel, *, page: int, page_size: int) -> Page[WalletTransactionOut]:
    base = select(LedgerEntry.entry_id).where(LedgerEntry.user_id == me.user_id, LedgerEntry.account.in_(WALLET_ACCOUNTS))
    total = db.execute(select(func.count()).select_from(base.subquery())).scalar_one()
    rows = db.execute(
        select(LedgerEntry.entry_id, LedgerEntry.account, LedgerEntry.amount, LedgerEntry.order_id,
               LedgerEntry.created_at, LedgerJournal.kind, LedgerJournal.memo, Crop.name_en)
        .join(LedgerJournal, LedgerJournal.journal_id == LedgerEntry.journal_id)
        .outerjoin(Order, Order.order_id == LedgerEntry.order_id)
        .outerjoin(Listing, Listing.listing_id == Order.listing_id)
        .outerjoin(Crop, Crop.crop_id == Listing.crop_id)
        .where(LedgerEntry.user_id == me.user_id, LedgerEntry.account.in_(WALLET_ACCOUNTS))
        .order_by(LedgerEntry.created_at.desc(), LedgerEntry.entry_id).limit(page_size).offset((page - 1) * page_size)
    ).all()
    items = [
        WalletTransactionOut(
            entry_id=r.entry_id, kind=r.kind, account=r.account,
            # Wallet accounts are liabilities (credit = money in); cash held is the reverse.
            amount=money(r.amount) if r.account == "cash_held" else -money(r.amount),
            order_id=r.order_id, crop_name=r.name_en, memo=r.memo, created_at=r.created_at,
        )
        for r in rows
    ]
    return Page[WalletTransactionOut](items=items, total=total, page=page, page_size=page_size,
                                      pages=page_count(total, page_size))


# ---------------------------------------------------------------------------
# payout account
# ---------------------------------------------------------------------------
def _account_out(row: PayoutAccount) -> PayoutAccountOut:
    return PayoutAccountOut(
        provider=row.provider, account_number_masked=mask_account(row.account_number) or "", holder_name=row.holder_name,
        account_type=row.account_type, status=row.status, rejection_reason=row.rejection_reason,
        verified_at=row.verified_at, updated_at=row.updated_at,
    )


def get_account(db: Session, me: UserModel) -> PayoutAccountOut | None:
    row = db.get(PayoutAccount, me.user_id)
    return _account_out(row) if row else None


def set_account(db: Session, me: UserModel, body: PayoutAccountIn) -> PayoutAccountOut:
    """Add or change the payout number. Any change needs a new verification."""
    with write_transaction(db):
        existing = db.execute(select(PayoutAccount).where(PayoutAccount.user_id == me.user_id).with_for_update()
                              .execution_options(populate_existing=True)).scalar_one_or_none()
        if existing is not None and (existing.account_number, existing.holder_name, existing.account_type) == (
                body.account_number, body.holder_name, body.account_type):
            return _account_out(existing)
        db.execute(
            pg_insert(PayoutAccount)
            .values(user_id=me.user_id, provider="bkash", account_number=body.account_number,
                    holder_name=body.holder_name, account_type=body.account_type, status="unverified",
                    created_at=func.clock_timestamp(), updated_at=func.clock_timestamp())
            .on_conflict_do_update(
                index_elements=["user_id"],
                set_=dict(account_number=body.account_number, holder_name=body.holder_name,
                          account_type=body.account_type, status="unverified", verified_by=None, verified_at=None,
                          rejection_reason=None, updated_at=func.clock_timestamp()),
            )
        )
        notify(db, admin_ids(db), type=NotificationType.SYSTEM, title="Payout number to verify",
               body=f"{me.full_name or 'A user'} ({_role(me)}) added or changed their bKash payout number.",
               ref_type="payout_account", ref_id=me.user_id)
    row = db.get(PayoutAccount, me.user_id)
    db.refresh(row)
    return _account_out(row)


# ---------------------------------------------------------------------------
# withdrawals
# ---------------------------------------------------------------------------
def _withdrawal_out(row: Any) -> WithdrawalOut:
    return WithdrawalOut(
        payout_id=row.payout_id, amount=row.amount, fee=row.fee, net_amount=row.net_amount, method=row.method,
        account_number_masked=mask_account(row.account_number) or "", status=row.status, reference=row.reference,
        admin_note=row.admin_note, created_at=row.created_at, decided_at=row.decided_at, completed_at=row.completed_at,
    )


def withdrawals(db: Session, me: UserModel, *, page: int, page_size: int) -> Page[WithdrawalOut]:
    base = select(PayoutRequest.payout_id).where(PayoutRequest.user_id == me.user_id)
    total = db.execute(select(func.count()).select_from(base.subquery())).scalar_one()
    rows = db.execute(select(PayoutRequest).where(PayoutRequest.user_id == me.user_id)
                      .order_by(PayoutRequest.created_at.desc()).limit(page_size).offset((page - 1) * page_size)).scalars().all()
    return Page[WithdrawalOut](items=[_withdrawal_out(r) for r in rows], total=total, page=page, page_size=page_size,
                               pages=page_count(total, page_size))


def request_withdrawal(db: Session, me: UserModel, body: WithdrawalIn) -> WithdrawalOut:
    with write_transaction(db):
        # The payout account row is the per-user lock: two withdrawals cannot race past the balance check.
        account = db.execute(select(PayoutAccount).where(PayoutAccount.user_id == me.user_id).with_for_update()
                             .execution_options(populate_existing=True)).scalar_one_or_none()
        existing = db.execute(select(PayoutRequest).where(PayoutRequest.idempotency_key == body.idempotency_key)).scalar_one_or_none()
        if existing is not None:
            if existing.user_id != me.user_id:
                raise conflict(E_IDEMPOTENCY)
            return _withdrawal_out(existing)
        if account is None:
            raise conflict(E_NO_ACCOUNT)
        if account.status == "rejected":
            raise conflict(E_REJECTED_ACCOUNT)
        if account.status != "verified":
            raise conflict(E_UNVERIFIED)
        if db.execute(select(PayoutRequest.payout_id).where(
                PayoutRequest.user_id == me.user_id, PayoutRequest.status.in_(("requested", "approved")))).first():
            raise conflict(E_OPEN)
        settings = current_settings(db)
        amount = money(body.amount)
        fee = money(settings.withdrawal_fee)
        if amount < money(settings.min_withdrawal):
            raise invalid(E_MIN.format(n=taka(settings.min_withdrawal)))
        if amount <= fee:
            raise invalid(E_FEE.format(n=taka(fee)))
        balances = dict(db.execute(
            select(LedgerEntry.account, func.sum(LedgerEntry.amount)).where(LedgerEntry.user_id == me.user_id)
            .group_by(LedgerEntry.account)
        ).all())
        withdrawable = max(ZERO, money(-money(balances.get("wallet_available", 0)) - money(balances.get("cash_held", 0))))
        if amount > withdrawable:
            raise invalid(E_BALANCE.format(n=taka(withdrawable)))
        payout_id = db.execute(insert(PayoutRequest).values(
            user_id=me.user_id, amount=amount, fee=fee, net_amount=money(amount - fee), method="manual_bkash",
            account_number=account.account_number, holder_name=account.holder_name, status="requested",
            idempotency_key=body.idempotency_key, created_at=func.clock_timestamp(), updated_at=func.clock_timestamp(),
        ).returning(PayoutRequest.payout_id)).scalar_one()
        post_journal(db, key=f"payout-hold:{payout_id}", kind="payout_hold", payout_id=payout_id, created_by=me.user_id,
                     memo="Withdrawal requested",
                     lines=[Line("wallet_available", amount, user_id=me.user_id),
                            Line("payout_hold", -amount, user_id=me.user_id)])
        notify(db, admin_ids(db), type=NotificationType.SYSTEM, title="Withdrawal requested",
               body=f"{me.full_name or 'A user'}: {taka(amount)}.", ref_type="payout", ref_id=payout_id)
    return _withdrawal_out(db.get(PayoutRequest, payout_id))


def _release(db: Session, payout: PayoutRequest, actor: UUID, key: str) -> None:
    post_journal(db, key=key, kind="payout_released", payout_id=payout.payout_id, created_by=actor,
                 memo="Withdrawal hold released",
                 lines=[Line("payout_hold", money(payout.amount), user_id=payout.user_id),
                        Line("wallet_available", -money(payout.amount), user_id=payout.user_id)])


def _lock_payout(db: Session, payout_id: UUID, *, owner: UUID | None = None) -> PayoutRequest:
    query = select(PayoutRequest).where(PayoutRequest.payout_id == payout_id)
    if owner is not None:
        query = query.where(PayoutRequest.user_id == owner)
    row = db.execute(query.with_for_update().execution_options(populate_existing=True)).scalar_one_or_none()
    if row is None:
        raise not_found(E_PAYOUT)
    return row


def cancel_withdrawal(db: Session, me: UserModel, payout_id: UUID) -> WithdrawalOut:
    with write_transaction(db):
        payout = _lock_payout(db, payout_id, owner=me.user_id)
        if payout.status == "cancelled":
            return _withdrawal_out(payout)
        if payout.status != "requested":
            raise conflict(E_PAYOUT_STATE)
        db.execute(update(PayoutRequest).where(PayoutRequest.payout_id == payout_id)
                   .values(status="cancelled", updated_at=func.clock_timestamp()).execution_options(synchronize_session=False))
        _release(db, payout, me.user_id, f"payout-release:{payout_id}")
    return _withdrawal_out(db.get(PayoutRequest, payout_id))


# ---------------------------------------------------------------------------
# admin
# ---------------------------------------------------------------------------
def _admin_payout(row: PayoutRequest, user: Any) -> AdminPayoutOut:
    return AdminPayoutOut(**_withdrawal_out(row).model_dump(), user_id=row.user_id, user_name=user.full_name,
                          user_role=value_of(user.role), account_number=row.account_number, holder_name=row.holder_name)


def admin_payouts(db: Session, *, status: str | None, page: int, page_size: int) -> Page[AdminPayoutOut]:
    base = select(PayoutRequest.payout_id)
    if status:
        base = base.where(PayoutRequest.status == status)
    total = db.execute(select(func.count()).select_from(base.subquery())).scalar_one()
    rows = db.execute(
        select(PayoutRequest, UserModel.full_name, UserModel.role).join(UserModel, UserModel.user_id == PayoutRequest.user_id)
        .where(PayoutRequest.payout_id.in_(base)).order_by(PayoutRequest.created_at.desc())
        .limit(page_size).offset((page - 1) * page_size)
    ).all()
    return Page[AdminPayoutOut](items=[_admin_payout(r[0], r) for r in rows], total=total, page=page,
                                page_size=page_size, pages=page_count(total, page_size))


def _admin_payout_by_id(db: Session, payout_id: UUID) -> AdminPayoutOut:
    row = db.get(PayoutRequest, payout_id)
    db.refresh(row)
    user = db.execute(select(UserModel.full_name, UserModel.role).where(UserModel.user_id == row.user_id)).one()
    return _admin_payout(row, user)


def _decide(db: Session, admin: UserModel, payout_id: UUID, *, allowed: tuple[str, ...], new: str, note: str | None,
            reference: str | None = None, release: bool = False, complete: bool = False) -> AdminPayoutOut:
    with write_transaction(db):
        payout = _lock_payout(db, payout_id)
        if payout.status == new:
            return _admin_payout_by_id(db, payout_id)
        if payout.status not in allowed:
            raise conflict(E_PAYOUT_STATE)
        values: dict[str, Any] = dict(status=new, decided_by=admin.user_id, decided_at=func.clock_timestamp(),
                                      updated_at=func.clock_timestamp())
        if note:
            values["admin_note"] = note
        if complete:
            values.update(reference=reference, completed_at=func.clock_timestamp())
            fee = money(payout.fee)
            post_journal(db, key=f"payout-done:{payout_id}", kind="payout_completed", payout_id=payout_id,
                         created_by=admin.user_id, memo=f"Withdrawal sent by bKash (reference {reference})",
                         lines=[Line("payout_hold", money(payout.amount), user_id=payout.user_id),
                                Line("platform_cash", -money(payout.net_amount)),
                                Line("platform_revenue", -fee)])
        db.execute(update(PayoutRequest).where(PayoutRequest.payout_id == payout_id).values(**values)
                   .execution_options(synchronize_session=False))
        if release:
            _release(db, payout, admin.user_id, f"payout-release:{payout_id}")
        audit(db, admin.user_id, f"payout.{new}", "payout", payout_id,
              {"amount": payout.amount, "note": note, "reference": reference})
        titles = {"approved": "Withdrawal approved", "rejected": "Withdrawal rejected",
                  "completed": "Withdrawal sent", "failed": "Withdrawal failed"}
        body = {"approved": f"{taka(payout.net_amount)} will be sent to your bKash number.",
                "rejected": f"{taka(payout.amount)} is back in your available balance. {note or ''}".strip(),
                "completed": f"{taka(payout.net_amount)} was sent. bKash reference: {reference}.",
                "failed": f"{taka(payout.amount)} is back in your available balance. {note or ''}".strip()}[new]
        notify(db, [payout.user_id], type=NotificationType.SYSTEM, title=titles[new], body=body,
               ref_type="payout", ref_id=payout_id)
    return _admin_payout_by_id(db, payout_id)


def approve_payout(db: Session, admin: UserModel, payout_id: UUID, body: NoteIn) -> AdminPayoutOut:
    return _decide(db, admin, payout_id, allowed=("requested",), new="approved", note=body.note)


def reject_payout(db: Session, admin: UserModel, payout_id: UUID, body: ReasonIn) -> AdminPayoutOut:
    return _decide(db, admin, payout_id, allowed=("requested", "approved"), new="rejected", note=body.reason, release=True)


def complete_payout(db: Session, admin: UserModel, payout_id: UUID, body: ReferenceIn) -> AdminPayoutOut:
    return _decide(db, admin, payout_id, allowed=("approved",), new="completed", note=body.note,
                   reference=body.reference, complete=True)


def fail_payout(db: Session, admin: UserModel, payout_id: UUID, body: ReasonIn) -> AdminPayoutOut:
    return _decide(db, admin, payout_id, allowed=("approved",), new="failed", note=body.reason, release=True)


def admin_accounts(db: Session, *, status: str | None, page: int, page_size: int) -> Page[AdminPayoutAccountOut]:
    base = select(PayoutAccount.user_id)
    if status:
        base = base.where(PayoutAccount.status == status)
    total = db.execute(select(func.count()).select_from(base.subquery())).scalar_one()
    rows = db.execute(
        select(PayoutAccount, UserModel.full_name, UserModel.role, UserModel.phone)
        .join(UserModel, UserModel.user_id == PayoutAccount.user_id).where(PayoutAccount.user_id.in_(base))
        .order_by(PayoutAccount.updated_at.desc()).limit(page_size).offset((page - 1) * page_size)
    ).all()
    items = [AdminPayoutAccountOut(
        user_id=a.user_id, user_name=name, user_role=value_of(role), user_phone=phone, account_number=a.account_number,
        holder_name=a.holder_name, account_type=a.account_type, status=a.status, rejection_reason=a.rejection_reason,
        updated_at=a.updated_at) for a, name, role, phone in rows]
    return Page[AdminPayoutAccountOut](items=items, total=total, page=page, page_size=page_size,
                                       pages=page_count(total, page_size))


def _decide_account(db: Session, admin: UserModel, user_id: UUID, *, verify: bool, reason: str | None) -> AdminPayoutAccountOut:
    with write_transaction(db):
        row = db.execute(select(PayoutAccount).where(PayoutAccount.user_id == user_id).with_for_update()
                         .execution_options(populate_existing=True)).scalar_one_or_none()
        if row is None:
            raise not_found(E_ACCOUNT)
        values = (dict(status="verified", verified_by=admin.user_id, verified_at=func.clock_timestamp(), rejection_reason=None)
                  if verify else dict(status="rejected", verified_by=None, verified_at=None, rejection_reason=reason))
        db.execute(update(PayoutAccount).where(PayoutAccount.user_id == user_id)
                   .values(**values, updated_at=func.clock_timestamp()).execution_options(synchronize_session=False))
        audit(db, admin.user_id, "payout_account.verify" if verify else "payout_account.reject", "payout_account", user_id,
              {"account": mask_account(row.account_number), "reason": reason})
        notify(db, [user_id], type=NotificationType.SYSTEM,
               title="Payout number verified" if verify else "Payout number not accepted",
               body="You can now withdraw your earnings." if verify else (reason or ""), ref_type="payout_account",
               ref_id=user_id)
    row = db.get(PayoutAccount, user_id)
    db.refresh(row)
    user = db.execute(select(UserModel.full_name, UserModel.role, UserModel.phone).where(UserModel.user_id == user_id)).one()
    return AdminPayoutAccountOut(
        user_id=user_id, user_name=user.full_name, user_role=value_of(user.role), user_phone=user.phone,
        account_number=row.account_number, holder_name=row.holder_name, account_type=row.account_type, status=row.status,
        rejection_reason=row.rejection_reason, updated_at=row.updated_at)


def verify_account(db: Session, admin: UserModel, user_id: UUID) -> AdminPayoutAccountOut:
    return _decide_account(db, admin, user_id, verify=True, reason=None)


def reject_account(db: Session, admin: UserModel, user_id: UUID, body: ReasonIn) -> AdminPayoutAccountOut:
    return _decide_account(db, admin, user_id, verify=False, reason=body.reason)


EARNER_ROLES = (UserRole.FARMER, UserRole.DRIVER)
