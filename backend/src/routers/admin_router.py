"""The admin workspace API (migration 012). Administrators only, checked on every route by the
same dependency (require_admin); every change is audited in finance_audit_log.

Also the participant side of disputes (/api/orders/{order_id}/disputes): the buyer, the
farmer or the driver of an order can raise one and read their order's disputes.
"""

from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.orm import Session

from src.core.database import get_db
from src.core.security import get_current_user, require_admin
from src.models.models import User as UserModel
from src.schemas.admin import (
    AgentCreateIn,
    AdminDriverRow,
    AdminListingRow,
    AdminOrderDetail,
    AdminOrderRow,
    AdminUserDetail,
    AdminUserRow,
    AgentActiveIn,
    AgentDistrictIn,
    AttentionOut,
    AuditOut,
    CoverageOut,
    DashboardOut,
    DisputeDecisionIn,
    DisputeIn,
    DisputeOut,
    DriverActionIn,
    Page,
    ReasonField,
    VerifyUserIn,
)
from src.schemas.marketplace import DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE
from src.schemas.finance import BakiOut
from src.schemas.district_agent import DistrictAgentResponse
from src.services import admin_services, agent_provisioning, baki_services, transport_services
from src.services.agent_provisioning import IdentityProvider

router = APIRouter(prefix="/api/admin", tags=["admin"])
disputes_router = APIRouter(prefix="/api/orders", tags=["disputes"])

PageNo = Annotated[int, Query(ge=1, le=10_000)]
PageSize = Annotated[int, Query(ge=1, le=MAX_PAGE_SIZE)]
Search = Annotated[str | None, Query(max_length=100)]
Admin = Annotated[UserModel, Depends(require_admin)]
Db = Annotated[Session, Depends(get_db)]


@router.get("/dashboard", response_model=DashboardOut)
def dashboard(admin: Admin, db: Db) -> DashboardOut:
    return admin_services.dashboard(db)


# --- users -------------------------------------------------------------------
@router.get("/attention", response_model=AttentionOut)
def attention(admin: Admin, db: Db) -> AttentionOut:
    """Counts of admin work waiting (the admin menu's badges)."""
    return admin_services.attention(db)


@router.get("/users", response_model=Page[AdminUserRow])
def users(admin: Admin, db: Db, q: Search = None,
          role: Literal["farmer", "buyer", "driver", "agent", "admin"] | None = None,
          account_status: Literal["active", "suspended"] | None = Query(default=None, alias="status"),
          verified: bool | None = None, district_id: Annotated[int | None, Query(ge=1)] = None,
          page: PageNo = 1, page_size: PageSize = DEFAULT_PAGE_SIZE) -> Page[AdminUserRow]:
    return admin_services.list_users(db, q=q, role=role, status=account_status, verified=verified,
                                     district_id=district_id, page=page, page_size=page_size)


@router.get("/users/{user_id}", response_model=AdminUserDetail)
def user_detail(user_id: UUID, admin: Admin, db: Db) -> AdminUserDetail:
    return admin_services.user_detail(db, admin, user_id)


@router.post("/users/{user_id}/suspend", response_model=AdminUserDetail)
def suspend(user_id: UUID, body: ReasonField, admin: Admin, db: Db) -> AdminUserDetail:
    return admin_services.suspend_user(db, admin, user_id, body.reason)


@router.post("/users/{user_id}/reactivate", response_model=AdminUserDetail)
def reactivate(user_id: UUID, body: ReasonField, admin: Admin, db: Db) -> AdminUserDetail:
    return admin_services.reactivate_user(db, admin, user_id, body.reason)


@router.post("/users/{user_id}/verification", response_model=AdminUserDetail)
def verify(user_id: UUID, body: VerifyUserIn, admin: Admin, db: Db) -> AdminUserDetail:
    return admin_services.set_verified(db, admin, user_id, body.verified, body.reason)


# --- drivers -----------------------------------------------------------------
@router.get("/drivers", response_model=Page[AdminDriverRow])
def drivers(admin: Admin, db: Db, q: Search = None,
            verification: Literal["pending", "verified", "rejected", "suspended"] | None = Query(default=None,
                                                                                                 alias="status"),
            page: PageNo = 1, page_size: PageSize = DEFAULT_PAGE_SIZE) -> Page[AdminDriverRow]:
    return admin_services.list_drivers(db, status=verification, q=q, page=page, page_size=page_size)


@router.get("/drivers/{user_id}", response_model=AdminDriverRow)
def driver(user_id: UUID, admin: Admin, db: Db) -> AdminDriverRow:
    return admin_services.driver_detail(db, user_id)


@router.post("/drivers/{user_id}/verification", response_model=AdminDriverRow)
def driver_decision(user_id: UUID, body: DriverActionIn, admin: Admin, db: Db) -> AdminDriverRow:
    return admin_services.decide_driver(db, admin, user_id, body.action, body.reason)


# --- district coverage -------------------------------------------------------
@router.get("/coverage", response_model=CoverageOut)
def coverage(admin: Admin, db: Db) -> CoverageOut:
    return admin_services.coverage(db)


@router.post("/agents", response_model=DistrictAgentResponse, status_code=status.HTTP_201_CREATED)
def create_agent(body: AgentCreateIn, admin: Admin, db: Db,
                 provider: IdentityProvider = Depends(agent_provisioning.get_identity_provider)) -> DistrictAgentResponse:
    """Create a district agent from a name, phone number and district: their account and agent
    record. The agent is linked to their Firebase phone sign-in when they first sign in with
    that number (migration 014; before it, the server finds or creates the Firebase user)."""
    return agent_provisioning.create_agent(db, admin, name=body.name, phone_number=body.phone_number,
                                           district_id=body.district_id, firebase_uid=None, provider=provider)


@router.post("/agents/{agent_id}/active", response_model=CoverageOut)
def agent_active(agent_id: UUID, body: AgentActiveIn, admin: Admin, db: Db) -> CoverageOut:
    return admin_services.set_agent_active(db, admin, agent_id, body.active, body.reason)


@router.post("/agents/{agent_id}/district", response_model=CoverageOut)
def agent_district(agent_id: UUID, body: AgentDistrictIn, admin: Admin, db: Db) -> CoverageOut:
    """Move an agent to another district (audited)."""
    return admin_services.move_agent(db, admin, agent_id, body.district_id, body.reason)


# --- listings ----------------------------------------------------------------
@router.get("/listings", response_model=Page[AdminListingRow])
def listings(admin: Admin, db: Db, q: Search = None,
             listing_status: Literal["pending_review", "active", "rejected", "other"] | None = Query(
                 default=None, alias="status"),
             district_id: Annotated[int | None, Query(ge=1)] = None,
             page: PageNo = 1, page_size: PageSize = DEFAULT_PAGE_SIZE) -> Page[AdminListingRow]:
    return admin_services.list_listings(db, status=listing_status, q=q, district_id=district_id, page=page,
                                        page_size=page_size)


@router.post("/listings/{listing_id}/take-down", response_model=AdminListingRow)
def take_down(listing_id: UUID, body: ReasonField, admin: Admin, db: Db) -> AdminListingRow:
    return admin_services.take_down_listing(db, admin, listing_id, body.reason)


# --- orders (read-only) ------------------------------------------------------
@router.get("/orders", response_model=Page[AdminOrderRow])
def orders(admin: Admin, db: Db, q: Search = None,
           order_status: Literal["confirmed", "awaiting_driver", "in_transit", "delivered", "completed",
                                 "disputed", "cancelled"] | None = Query(default=None, alias="status"),
           payment: Literal["baki", "disputed"] | None = None,
           page: PageNo = 1, page_size: PageSize = DEFAULT_PAGE_SIZE) -> Page[AdminOrderRow]:
    return admin_services.list_orders(db, status=order_status, q=q, payment=payment, page=page, page_size=page_size)


@router.get("/orders/{order_id}", response_model=AdminOrderDetail)
def order(order_id: UUID, admin: Admin, db: Db) -> AdminOrderDetail:
    return admin_services.order_detail(db, order_id)


@router.post("/orders/{order_id}/stop-delivery", response_model=AdminOrderDetail)
def stop_delivery(order_id: UUID, body: ReasonField, admin: Admin, db: Db) -> AdminOrderDetail:
    """Biponi support stops the order's delivery when it cannot be completed (audited). The order
    goes back to `confirmed`: a new delivery can be requested, or the order cancelled."""
    detail = admin_services.order_detail(db, order_id)
    if detail.delivery_job_id is None or not detail.delivery_can_stop:
        raise admin_services.no_delivery_to_stop()
    transport_services.fail_delivery(db, admin, detail.delivery_job_id, body.reason)
    return admin_services.order_detail(db, order_id)


# --- disputes ----------------------------------------------------------------
@router.get("/disputes", response_model=Page[DisputeOut])
def disputes(admin: Admin, db: Db,
             dispute_status: Literal["active", "open", "investigating", "resolved", "rejected"] | None = Query(
                 default=None, alias="status"),
             page: PageNo = 1, page_size: PageSize = DEFAULT_PAGE_SIZE) -> Page[DisputeOut]:
    return admin_services.list_disputes(db, status=dispute_status, page=page, page_size=page_size)


@router.post("/disputes/{dispute_id}", response_model=DisputeOut)
def decide_dispute(dispute_id: UUID, body: DisputeDecisionIn, admin: Admin, db: Db) -> DisputeOut:
    return admin_services.decide_dispute(db, admin, dispute_id, body.status, body.note)


# --- outstanding balances (baki) ---------------------------------------------
@router.get("/baki", response_model=BakiOut)
def all_baki(admin: Admin, db: Db) -> BakiOut:
    """Every order that still owes money under its payment terms, overdue first."""
    return baki_services.all_baki(db)


# --- audit -------------------------------------------------------------------
@router.get("/audit", response_model=Page[AuditOut])
def audit(admin: Admin, db: Db, target_type: Annotated[str | None, Query(max_length=30)] = None,
          target_id: UUID | None = None, action: Annotated[str | None, Query(max_length=60)] = None,
          page: PageNo = 1, page_size: PageSize = DEFAULT_PAGE_SIZE) -> Page[AuditOut]:
    return admin_services.audit_trail(db, target_type=target_type, target_id=target_id, action=action, page=page,
                                      page_size=page_size)


# --- participants: disputes on my order --------------------------------------
@disputes_router.get("/{order_id}/disputes", response_model=list[DisputeOut])
def my_disputes(order_id: UUID, db: Db, me: UserModel = Depends(get_current_user)) -> list[DisputeOut]:
    return admin_services.my_order_disputes(db, me, order_id)


@disputes_router.post("/{order_id}/disputes", response_model=list[DisputeOut], status_code=status.HTTP_201_CREATED)
def raise_dispute(order_id: UUID, body: DisputeIn, db: Db, me: UserModel = Depends(get_current_user)) -> list[DisputeOut]:
    return admin_services.raise_dispute(db, me, order_id, body.reason, body.description)
