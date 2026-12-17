"""Admin finance: overview, payments, policy, audit trail, ledger check (migration 009).

Every admin action that changes money or policy writes a finance_audit_log row in the same
transaction (refunds, payouts, payout accounts and COD reconciliation do it in their own
services). The audit log, the ledger and the policy history are append-only in the database.
"""

from __future__ import annotations

from datetime import timedelta
from decimal import Decimal
from typing import Any
from uuid import UUID

from sqlalchemy import func, insert, or_, select
from sqlalchemy.orm import Session

from src.core.config import get_config
from src.services.payment_provider import bkash_status_reason
from src.models.models import (
    CodCollection,
    FinanceAuditLog,
    FinanceSettings,
    LedgerEntry,
    LedgerJournal,
    Order,
    OrderPayment,
    PaymentEvent,
    PayoutAccount,
    PayoutRequest,
    Refund,
)
from src.models.models import User as UserModel
from src.schemas.finance import (
    AdminPaymentDetail,
    AdminPaymentOut,
    AuditOut,
    FinanceOverviewOut,
    FinanceSettingsIn,
    FinanceSettingsOut,
    LedgerCheck,
    Page,
)
from src.services.finance_common import MAX_CODE_ATTEMPTS, ZERO, audit, current_settings, money
from src.services.payment_services import _crop_and_names, _refunded_by_payment, _cod_out, payment_out
from src.services.refund_services import refunds_for_order
from src.services.trade_common import db_clock, not_found, page_count, write_transaction


def _sum(db: Session, account: str) -> Any:
    return money(db.execute(select(func.coalesce(func.sum(LedgerEntry.amount), 0))
                            .where(LedgerEntry.account == account)).scalar_one())


def ledger_check(db: Session) -> LedgerCheck:
    total = money(db.execute(select(func.coalesce(func.sum(LedgerEntry.amount), 0))).scalar_one())
    unbalanced = db.execute(select(func.count()).select_from(
        select(LedgerEntry.journal_id).group_by(LedgerEntry.journal_id).having(func.sum(LedgerEntry.amount) != 0).subquery()
    )).scalar_one()
    return LedgerCheck(balanced=total == ZERO and unbalanced == 0, total=total, unbalanced_journals=unbalanced)


def overview(db: Session) -> FinanceOverviewOut:
    config = get_config()
    now = db_clock(db)
    since = now - timedelta(hours=24)
    paid_today = db.execute(
        select(func.count(), func.coalesce(func.sum(OrderPayment.amount), 0))
        .where(OrderPayment.status.in_(("paid", "cash_collected")), OrderPayment.paid_at >= since)
    ).one()

    def count(query) -> int:
        return db.execute(select(func.count()).select_from(query.subquery())).scalar_one()

    counts = {
        "refunds_waiting": count(select(Refund.refund_id).where(Refund.status.in_(("requested", "approved", "processing")))),
        "payouts_waiting": count(select(PayoutRequest.payout_id).where(PayoutRequest.status.in_(("requested", "approved")))),
        "accounts_to_verify": count(select(PayoutAccount.user_id).where(PayoutAccount.status == "unverified")),
        "cod_to_reconcile": count(select(CodCollection.collection_id).where(CodCollection.status == "collected")),
        "cod_locked": count(select(CodCollection.collection_id).where(CodCollection.status == "pending",
                                                                       CodCollection.code_attempts >= MAX_CODE_ATTEMPTS)),
        "cod_pending": count(select(CodCollection.collection_id).where(CodCollection.status == "pending")),
        "payments_unfinished": count(select(OrderPayment.payment_id).where(
            OrderPayment.status.in_(("initiated", "verifying")), OrderPayment.updated_at < now - timedelta(minutes=2))),
        "payments_failed_24h": count(select(OrderPayment.payment_id).where(
            OrderPayment.status == "failed", OrderPayment.updated_at >= since)),
    }
    return FinanceOverviewOut(
        platform_cash=_sum(db, "platform_cash"), escrow=-_sum(db, "order_escrow"), revenue=-_sum(db, "platform_revenue"),
        wallets_pending=-_sum(db, "wallet_pending"), wallets_available=-_sum(db, "wallet_available"),
        payouts_on_hold=-_sum(db, "payout_hold"), cash_with_collectors=_sum(db, "cash_held"),
        payments_today=paid_today[0], paid_today=money(paid_today[1]), counts=counts, ledger=ledger_check(db),
        bkash_configured=config.bkash_configured, bkash_unavailable_reason=bkash_status_reason(),
    )


def _admin_payment(p: Any, names: Any, refunded: Any) -> AdminPaymentOut:
    return AdminPaymentOut(
        **payment_out(p, refunded).model_dump(), buyer_name=names.buyer_name if names else None,
        farmer_name=names.farmer_name if names else None, crop_name=names.name_en if names else None,
        provider_payment_id=p.provider_payment_id, provider_status=p.provider_status,
    )


def payments(db: Session, *, status: str | None, method: str | None, q: str | None, page: int,
             page_size: int) -> Page[AdminPaymentOut]:
    query = select(OrderPayment.payment_id)
    if status:
        query = query.where(OrderPayment.status == status)
    if method:
        query = query.where(OrderPayment.method == method)
    if q:
        term = q.strip()
        conditions = [OrderPayment.provider_trx_id == term, OrderPayment.provider_payment_id == term]
        try:
            as_uuid = UUID(term)
            conditions += [OrderPayment.payment_id == as_uuid, OrderPayment.order_id == as_uuid]
        except ValueError:
            pass
        query = query.where(or_(*conditions))
    total = db.execute(select(func.count()).select_from(query.subquery())).scalar_one()
    rows = db.execute(select(OrderPayment).where(OrderPayment.payment_id.in_(query))
                      .order_by(OrderPayment.created_at.desc()).limit(page_size).offset((page - 1) * page_size)).scalars().all()
    names = _crop_and_names(db, list({r.order_id for r in rows}))
    refunded = _refunded_by_payment(db, [r.payment_id for r in rows])
    return Page[AdminPaymentOut](
        items=[_admin_payment(r, names.get(r.order_id), refunded.get(r.payment_id, ZERO)) for r in rows],
        total=total, page=page, page_size=page_size, pages=page_count(total, page_size))


def payment_detail(db: Session, payment_id: UUID) -> AdminPaymentDetail:
    p = db.get(OrderPayment, payment_id)
    if p is None:
        raise not_found("This payment was not found.")
    db.refresh(p)
    names = _crop_and_names(db, [p.order_id]).get(p.order_id)
    events = db.execute(select(PaymentEvent).where(PaymentEvent.payment_id == payment_id)
                        .order_by(PaymentEvent.created_at)).scalars().all()
    coll = db.execute(select(CodCollection).where(CodCollection.payment_id == payment_id)).scalar_one_or_none()
    base = _admin_payment(p, names, _refunded_by_payment(db, [payment_id]).get(payment_id, ZERO))
    return AdminPaymentDetail(
        **base.model_dump(),
        events=[{"kind": e.kind, "from_status": e.from_status, "to_status": e.to_status,
                 "detail": e.detail, "created_at": e.created_at.isoformat()} for e in events],
        refunds=[r for r in refunds_for_order(db, p.order_id) if r.payment_id == payment_id],
        # The admin never needs the buyer's delivery code.
        cod=_cod_out(coll, for_buyer=False, collector=None),
    )


def _settings_out(row: FinanceSettings) -> FinanceSettingsOut:
    config = get_config()
    return FinanceSettingsOut(
        settings_id=row.settings_id, farmer_commission_pct=row.farmer_commission_pct,
        driver_commission_pct=row.driver_commission_pct, buyer_platform_fee_pct=row.buyer_platform_fee_pct,
        buyer_platform_fee_fixed=row.buyer_platform_fee_fixed, cod_fee=row.cod_fee, cod_max_amount=row.cod_max_amount,
        min_withdrawal=row.min_withdrawal, withdrawal_fee=row.withdrawal_fee, bkash_enabled=row.bkash_enabled,
        cod_enabled=row.cod_enabled, note=row.note, created_at=row.created_at,
        bkash_configured=config.bkash_configured, bkash_unavailable_reason=bkash_status_reason(),
        bkash_mode=config.BKASH_MODE,
    )


def _norm(value: Any) -> Any:
    return f"{money(value):.2f}" if isinstance(value, Decimal) else value


def get_settings(db: Session) -> FinanceSettingsOut:
    return _settings_out(current_settings(db))


def settings_history(db: Session, *, limit: int = 20) -> list[FinanceSettingsOut]:
    rows = db.execute(select(FinanceSettings).order_by(FinanceSettings.created_at.desc()).limit(limit)).scalars().all()
    return [_settings_out(r) for r in rows]


def update_settings(db: Session, admin: UserModel, body: FinanceSettingsIn) -> FinanceSettingsOut:
    """A policy change adds a row; payments already made keep the policy they were made under."""
    with write_transaction(db):
        before = current_settings(db)
        values = body.model_dump(exclude={"note"})
        settings_id = db.execute(insert(FinanceSettings).values(
            **values, note=body.note, created_by=admin.user_id, created_at=func.clock_timestamp(),
        ).returning(FinanceSettings.settings_id)).scalar_one()
        changes = {k: {"from": _norm(getattr(before, k)), "to": _norm(v)} for k, v in values.items()
                   if _norm(getattr(before, k)) != _norm(v)}
        audit(db, admin.user_id, "settings.update", "finance_settings", settings_id, {"changes": changes, "note": body.note})
    return _settings_out(db.get(FinanceSettings, settings_id))


def audit_log(db: Session, *, page: int, page_size: int) -> Page[AuditOut]:
    total = db.execute(select(func.count()).select_from(FinanceAuditLog)).scalar_one()
    rows = db.execute(
        select(FinanceAuditLog, UserModel.full_name).join(UserModel, UserModel.user_id == FinanceAuditLog.actor_id)
        .order_by(FinanceAuditLog.created_at.desc()).limit(page_size).offset((page - 1) * page_size)
    ).all()
    return Page[AuditOut](items=[AuditOut(audit_id=a.audit_id, actor_name=name, action=a.action, target_type=a.target_type,
                                          target_id=a.target_id, detail=a.detail, created_at=a.created_at)
                                 for a, name in rows],
                          total=total, page=page, page_size=page_size, pages=page_count(total, page_size))


def journal_count(db: Session) -> int:
    return db.execute(select(func.count()).select_from(LedgerJournal)).scalar_one()


def orders_awaiting_payment(db: Session) -> int:
    """Delivered orders that still owe money (informational)."""
    paid = select(OrderPayment.order_id).where(OrderPayment.status.in_(("paid", "cash_collected")))
    return db.execute(select(func.count()).select_from(Order)
                      .where(Order.status.in_(("delivered", "completed")), Order.order_id.not_in(paid))).scalar_one()
