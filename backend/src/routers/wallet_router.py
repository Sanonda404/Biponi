"""Wallet API for farmers and drivers (migration 009): balances, history, payout number,
withdrawals (settled manually by Biponi), and the COD cash they collect."""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from src.core.database import get_db
from src.core.security import require_roles
from src.models.models import User as UserModel
from src.schemas.enums import UserRole
from src.schemas.finance import (
    CodTaskOut,
    Page,
    PayoutAccountIn,
    PayoutAccountOut,
    WalletOut,
    WalletTransactionOut,
    WithdrawalIn,
    WithdrawalOut,
)
from src.schemas.marketplace import DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE
from src.services import settlement_services, wallet_services

router = APIRouter(prefix="/api/wallet", tags=["wallet"])

earner = require_roles(UserRole.FARMER, UserRole.DRIVER)
PageNo = Annotated[int, Query(ge=1, le=10_000)]
PageSize = Annotated[int, Query(ge=1, le=MAX_PAGE_SIZE)]


@router.get("", response_model=WalletOut)
def wallet(user: UserModel = Depends(earner), db: Session = Depends(get_db)) -> WalletOut:
    return wallet_services.wallet(db, user)


@router.get("/transactions", response_model=Page[WalletTransactionOut])
def transactions(page: PageNo = 1, page_size: PageSize = DEFAULT_PAGE_SIZE, user: UserModel = Depends(earner),
                 db: Session = Depends(get_db)) -> Page[WalletTransactionOut]:
    return wallet_services.transactions(db, user, page=page, page_size=page_size)


@router.get("/payout-account", response_model=PayoutAccountOut | None)
def payout_account(user: UserModel = Depends(earner), db: Session = Depends(get_db)) -> PayoutAccountOut | None:
    return wallet_services.get_account(db, user)


@router.put("/payout-account", response_model=PayoutAccountOut)
def set_payout_account(body: PayoutAccountIn, user: UserModel = Depends(earner),
                       db: Session = Depends(get_db)) -> PayoutAccountOut:
    """Add or change the bKash payout number (needs verification by Biponi again)."""
    return wallet_services.set_account(db, user, body)


@router.get("/withdrawals", response_model=Page[WithdrawalOut])
def withdrawals(page: PageNo = 1, page_size: PageSize = DEFAULT_PAGE_SIZE, user: UserModel = Depends(earner),
                db: Session = Depends(get_db)) -> Page[WithdrawalOut]:
    return wallet_services.withdrawals(db, user, page=page, page_size=page_size)


@router.post("/withdrawals", response_model=WithdrawalOut, status_code=201)
def request_withdrawal(body: WithdrawalIn, user: UserModel = Depends(earner),
                       db: Session = Depends(get_db)) -> WithdrawalOut:
    return wallet_services.request_withdrawal(db, user, body)


@router.post("/withdrawals/{payout_id}/cancel", response_model=WithdrawalOut)
def cancel_withdrawal(payout_id: UUID, user: UserModel = Depends(earner), db: Session = Depends(get_db)) -> WithdrawalOut:
    return wallet_services.cancel_withdrawal(db, user, payout_id)


@router.get("/cod", response_model=Page[CodTaskOut])
def cod_collections(page: PageNo = 1, page_size: PageSize = DEFAULT_PAGE_SIZE, user: UserModel = Depends(earner),
                    db: Session = Depends(get_db)) -> Page[CodTaskOut]:
    """Cash on delivery this user collects or collected."""
    return settlement_services.my_cod_tasks(db, user, page=page, page_size=page_size)
