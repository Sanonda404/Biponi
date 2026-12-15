"""Admin finance API (migration 009). Admins only; every change is audited."""

from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Body, Depends, Query
from sqlalchemy.orm import Session

from src.core.database import get_db
from src.core.security import require_roles
from src.models.models import User as UserModel
from src.schemas.enums import UserRole
from src.schemas.finance import (
    AdminCodOut,
    AdminPaymentDetail,
    AdminPaymentOut,
    AdminPayoutAccountOut,
    AdminPayoutOut,
    AdminRefundIn,
    AdminRefundOut,
    AuditOut,
    FinanceOverviewOut,
    FinanceSettingsIn,
    FinanceSettingsOut,
    NoteIn,
    Page,
    ReasonIn,
    ReconcileOut,
    ReferenceIn,
    RefundOut,
    RefundSplitIn,
    RemittanceIn,
)
from src.schemas.marketplace import DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE
from src.services import finance_admin_services, payment_services, refund_services, settlement_services, wallet_services
from src.services.finance_common import audit
from src.services.payment_provider import PaymentProvider, get_payment_provider
from src.services.trade_common import write_transaction

router = APIRouter(prefix="/api/admin/finance", tags=["admin finance"])

admin_only = require_roles(UserRole.ADMIN)
PageNo = Annotated[int, Query(ge=1, le=10_000)]
PageSize = Annotated[int, Query(ge=1, le=MAX_PAGE_SIZE)]
Provider = Annotated[PaymentProvider | None, Depends(get_payment_provider)]
PaymentStatus = Literal["initiated", "verifying", "paid", "failed", "cancelled", "expired",
                        "cod_pending", "cash_collected", "cod_failed", "cod_cancelled"]


@router.get("/overview", response_model=FinanceOverviewOut)
def overview(user: UserModel = Depends(admin_only), db: Session = Depends(get_db)) -> FinanceOverviewOut:
    return finance_admin_services.overview(db)


@router.get("/payments", response_model=Page[AdminPaymentOut])
def payments(status: PaymentStatus | None = None, method: Literal["bkash", "cod"] | None = None,
             q: Annotated[str | None, Query(max_length=100)] = None, page: PageNo = 1,
             page_size: PageSize = DEFAULT_PAGE_SIZE, user: UserModel = Depends(admin_only),
             db: Session = Depends(get_db)) -> Page[AdminPaymentOut]:
    return finance_admin_services.payments(db, status=status, method=method, q=q, page=page, page_size=page_size)


@router.post("/payments/reconcile", response_model=ReconcileOut)
def reconcile_payments(provider: Provider, user: UserModel = Depends(admin_only), db: Session = Depends(get_db)) -> ReconcileOut:
    """Ask bKash about every unfinished payment older than two minutes and settle it."""
    result = payment_services.reconcile_stale(db, provider)
    with write_transaction(db):
        audit(db, user.user_id, "payments.reconcile", "payments", None, result.model_dump())
    return result


@router.get("/payments/{payment_id}", response_model=AdminPaymentDetail)
def payment_detail(payment_id: UUID, user: UserModel = Depends(admin_only), db: Session = Depends(get_db)) -> AdminPaymentDetail:
    return finance_admin_services.payment_detail(db, payment_id)


@router.get("/refunds", response_model=Page[AdminRefundOut])
def refunds(status: Literal["requested", "approved", "processing", "completed", "rejected", "failed"] | None = None,
            page: PageNo = 1, page_size: PageSize = DEFAULT_PAGE_SIZE, user: UserModel = Depends(admin_only),
            db: Session = Depends(get_db)) -> Page[AdminRefundOut]:
    return refund_services.admin_list(db, status=status, page=page, page_size=page_size)


@router.post("/orders/{order_id}/refunds", response_model=RefundOut, status_code=201)
def create_refund(order_id: UUID, body: AdminRefundIn, user: UserModel = Depends(admin_only),
                  db: Session = Depends(get_db)) -> RefundOut:
    return refund_services.admin_create(db, user, order_id, body)


@router.post("/refunds/{refund_id}/approve", response_model=RefundOut)
def approve_refund(refund_id: UUID, body: RefundSplitIn, user: UserModel = Depends(admin_only),
                   db: Session = Depends(get_db)) -> RefundOut:
    return refund_services.approve(db, user, refund_id, body)


@router.post("/refunds/{refund_id}/reject", response_model=RefundOut)
def reject_refund(refund_id: UUID, body: ReasonIn, user: UserModel = Depends(admin_only),
                  db: Session = Depends(get_db)) -> RefundOut:
    return refund_services.reject(db, user, refund_id, body)


@router.post("/refunds/{refund_id}/process", response_model=RefundOut)
def process_refund(refund_id: UUID, provider: Provider, body: Annotated[ReferenceIn | None, Body()] = None,
                   user: UserModel = Depends(admin_only), db: Session = Depends(get_db)) -> RefundOut:
    """bKash: refund through bKash. Cash: record the reference of the cash returned."""
    return refund_services.process(db, user, refund_id, provider, body)


@router.get("/payouts", response_model=Page[AdminPayoutOut])
def payouts(status: Literal["requested", "approved", "completed", "rejected", "failed", "cancelled"] | None = None,
            page: PageNo = 1, page_size: PageSize = DEFAULT_PAGE_SIZE, user: UserModel = Depends(admin_only),
            db: Session = Depends(get_db)) -> Page[AdminPayoutOut]:
    return wallet_services.admin_payouts(db, status=status, page=page, page_size=page_size)


@router.post("/payouts/{payout_id}/approve", response_model=AdminPayoutOut)
def approve_payout(payout_id: UUID, body: NoteIn, user: UserModel = Depends(admin_only),
                   db: Session = Depends(get_db)) -> AdminPayoutOut:
    return wallet_services.approve_payout(db, user, payout_id, body)


@router.post("/payouts/{payout_id}/reject", response_model=AdminPayoutOut)
def reject_payout(payout_id: UUID, body: ReasonIn, user: UserModel = Depends(admin_only),
                  db: Session = Depends(get_db)) -> AdminPayoutOut:
    return wallet_services.reject_payout(db, user, payout_id, body)


@router.post("/payouts/{payout_id}/complete", response_model=AdminPayoutOut)
def complete_payout(payout_id: UUID, body: ReferenceIn, user: UserModel = Depends(admin_only),
                    db: Session = Depends(get_db)) -> AdminPayoutOut:
    """Record that the money was sent by bKash outside Biponi, with its transaction id."""
    return wallet_services.complete_payout(db, user, payout_id, body)


@router.post("/payouts/{payout_id}/fail", response_model=AdminPayoutOut)
def fail_payout(payout_id: UUID, body: ReasonIn, user: UserModel = Depends(admin_only),
                db: Session = Depends(get_db)) -> AdminPayoutOut:
    return wallet_services.fail_payout(db, user, payout_id, body)


@router.get("/payout-accounts", response_model=Page[AdminPayoutAccountOut])
def payout_accounts(status: Literal["unverified", "verified", "rejected"] | None = None, page: PageNo = 1,
                    page_size: PageSize = DEFAULT_PAGE_SIZE, user: UserModel = Depends(admin_only),
                    db: Session = Depends(get_db)) -> Page[AdminPayoutAccountOut]:
    return wallet_services.admin_accounts(db, status=status, page=page, page_size=page_size)


@router.post("/payout-accounts/{user_id}/verify", response_model=AdminPayoutAccountOut)
def verify_account(user_id: UUID, user: UserModel = Depends(admin_only), db: Session = Depends(get_db)) -> AdminPayoutAccountOut:
    return wallet_services.verify_account(db, user, user_id)


@router.post("/payout-accounts/{user_id}/reject", response_model=AdminPayoutAccountOut)
def reject_account(user_id: UUID, body: ReasonIn, user: UserModel = Depends(admin_only),
                   db: Session = Depends(get_db)) -> AdminPayoutAccountOut:
    return wallet_services.reject_account(db, user, user_id, body)


@router.get("/cod", response_model=Page[AdminCodOut])
def cod(status: Literal["pending", "collected", "reconciled", "failed", "cancelled", "locked"] | None = None,
        page: PageNo = 1, page_size: PageSize = DEFAULT_PAGE_SIZE, user: UserModel = Depends(admin_only),
        db: Session = Depends(get_db)) -> Page[AdminCodOut]:
    return settlement_services.admin_list(db, status=status, page=page, page_size=page_size)


@router.post("/cod/{collection_id}/reconcile", response_model=AdminCodOut)
def reconcile_cod(collection_id: UUID, body: RemittanceIn, user: UserModel = Depends(admin_only),
                  db: Session = Depends(get_db)) -> AdminCodOut:
    return settlement_services.reconcile(db, user, collection_id, body)


@router.post("/cod/{collection_id}/unlock", response_model=AdminCodOut)
def unlock_cod(collection_id: UUID, user: UserModel = Depends(admin_only), db: Session = Depends(get_db)) -> AdminCodOut:
    return settlement_services.unlock(db, user, collection_id)


@router.get("/settings", response_model=FinanceSettingsOut)
def get_settings(user: UserModel = Depends(admin_only), db: Session = Depends(get_db)) -> FinanceSettingsOut:
    return finance_admin_services.get_settings(db)


@router.get("/settings/history", response_model=list[FinanceSettingsOut])
def settings_history(user: UserModel = Depends(admin_only), db: Session = Depends(get_db)) -> list[FinanceSettingsOut]:
    return finance_admin_services.settings_history(db)


@router.put("/settings", response_model=FinanceSettingsOut)
def update_settings(body: FinanceSettingsIn, user: UserModel = Depends(admin_only),
                    db: Session = Depends(get_db)) -> FinanceSettingsOut:
    return finance_admin_services.update_settings(db, user, body)


@router.get("/audit", response_model=Page[AuditOut])
def audit_log(page: PageNo = 1, page_size: PageSize = DEFAULT_PAGE_SIZE, user: UserModel = Depends(admin_only),
              db: Session = Depends(get_db)) -> Page[AuditOut]:
    return finance_admin_services.audit_log(db, page=page, page_size=page_size)
