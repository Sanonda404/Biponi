"""Milestone 5 API: drivers, transport requests and negotiation, delivery progress, notifications.

Identity and role come only from the verified Firebase token (require_roles); every record
is checked against that user in the services. A record the caller may not see answers 404,
exactly like a missing one. No endpoint accepts a driver_id, buyer_id, farmer_id or status.
"""

from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Body, Depends, Query, status
from sqlalchemy.orm import Session

from src.core.database import get_db
from src.core.security import get_current_user, require_roles
from src.models.models import User as UserModel
from src.schemas.enums import TransportJobStatus, UserRole
from src.schemas.marketplace import DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE
from src.schemas.trade import Page
from src.schemas.transport import (
    CancelTransportIn,
    DriverDashboardOut,
    DriverLocationIn,
    DriverProfileOut,
    NotificationOut,
    NotificationPage,
    ProgressIn,
    TransportJobDetail,
    TransportJobOut,
    TransportOfferIn,
    TransportRequestIn,
    TransportSummaryOut,
)
from src.services import delivery_services, driver_services, handover_services, notification_services, transport_services

router = APIRouter(prefix="/api", tags=["transport"])

driver_only = require_roles(UserRole.DRIVER)
trader = require_roles(UserRole.BUYER, UserRole.FARMER)
participant = require_roles(UserRole.BUYER, UserRole.FARMER, UserRole.DRIVER)

PageNo = Annotated[int, Query(ge=1, le=10_000)]
PageSize = Annotated[int, Query(ge=1, le=MAX_PAGE_SIZE)]
OptionalCancel = Annotated[CancelTransportIn | None, Body()]


# --- driver ------------------------------------------------------------------
@router.get("/driver/profile", response_model=DriverProfileOut)
def driver_profile(user: UserModel = Depends(driver_only), db: Session = Depends(get_db)) -> DriverProfileOut:
    """D1: the driver's profile, verification status and what (if anything) blocks work.
    Vehicle details and availability are edited with PUT /api/auth/me/profile."""
    return driver_services.get_profile(db, user)


@router.put("/driver/location", response_model=DriverProfileOut)
def driver_location(body: DriverLocationIn, user: UserModel = Depends(driver_only),
                    db: Session = Depends(get_db)) -> DriverProfileOut:
    """D2: report the driver's current position (shown to the parties of assigned deliveries)."""
    return driver_services.update_location(db, user, body)


@router.get("/driver/dashboard", response_model=DriverDashboardOut)
def driver_dashboard(user: UserModel = Depends(driver_only), db: Session = Depends(get_db)) -> DriverDashboardOut:
    """D3: counts and earnings, all from the database."""
    return driver_services.dashboard(db, user)


@router.get("/driver/jobs", response_model=Page[TransportJobOut])
def driver_jobs(
    status: Literal["assigned", "in_progress", "completed", "cancelled"] | None = None,
    page: PageNo = 1,
    page_size: PageSize = DEFAULT_PAGE_SIZE,
    user: UserModel = Depends(driver_only),
    db: Session = Depends(get_db),
) -> Page[TransportJobOut]:
    """D4: deliveries assigned to the driver (history included)."""
    return driver_services.my_jobs(db, user, status=status, page=page, page_size=page_size)


@router.get("/driver/offers", response_model=Page[TransportJobOut])
def driver_offers(
    pending_only: bool = False,
    page: PageNo = 1,
    page_size: PageSize = DEFAULT_PAGE_SIZE,
    user: UserModel = Depends(driver_only),
    db: Session = Depends(get_db),
) -> Page[TransportJobOut]:
    """D5: requests the driver has sent offers on."""
    return driver_services.my_offers(db, user, pending_only=pending_only, page=page, page_size=page_size)


@router.get("/transport/requests", response_model=Page[TransportJobOut])
def open_requests(
    district_id: Annotated[int | None, Query(gt=0, le=2_147_483_647)] = None,
    page: PageNo = 1,
    page_size: PageSize = DEFAULT_PAGE_SIZE,
    user: UserModel = Depends(driver_only),
    db: Session = Depends(get_db),
) -> Page[TransportJobOut]:
    """D6: open requests that fit the driver's vehicle (empty while the driver cannot work)."""
    return driver_services.available_requests(db, user, district_id=district_id, page=page, page_size=page_size)


@router.post("/transport/jobs/{job_id}/offers", response_model=TransportJobDetail, status_code=status.HTTP_201_CREATED)
def make_transport_offer(job_id: UUID, body: TransportOfferIn, user: UserModel = Depends(driver_only),
                         db: Session = Depends(get_db)) -> TransportJobDetail:
    """D7: the driver offers a fare for an open request."""
    return transport_services.make_offer(db, user, job_id, body)


@router.post("/transport/jobs/{job_id}/start", response_model=TransportJobDetail)
def start_delivery(job_id: UUID, user: UserModel = Depends(driver_only),
                   db: Session = Depends(get_db)) -> TransportJobDetail:
    """D8: the assigned driver starts the delivery."""
    return delivery_services.start_delivery(db, user, job_id)


@router.post("/transport/jobs/{job_id}/progress", response_model=TransportJobDetail, status_code=status.HTTP_201_CREATED)
def report_progress(job_id: UUID, body: ProgressIn, user: UserModel = Depends(driver_only),
                    db: Session = Depends(get_db)) -> TransportJobDetail:
    """D9: the assigned driver records the next milestone (25, 50, 75, then 100)."""
    return delivery_services.report_progress(db, user, job_id, body)


# --- buyer and farmer --------------------------------------------------------
@router.post("/orders/{order_id}/transport", response_model=TransportJobDetail, status_code=status.HTTP_201_CREATED)
def request_transport(order_id: UUID, body: TransportRequestIn, user: UserModel = Depends(trader),
                      db: Session = Depends(get_db)) -> TransportJobDetail:
    """T1: ask drivers for transport for one of the caller's confirmed orders."""
    return transport_services.request_transport(db, user, order_id, body)


@router.get("/orders/{order_id}/transport", response_model=list[TransportJobOut])
def order_transport(order_id: UUID, user: UserModel = Depends(trader),
                    db: Session = Depends(get_db)) -> list[TransportJobOut]:
    """T2: every transport request of one of the caller's orders, newest first."""
    return transport_services.order_transport(db, user, order_id)


@router.get("/transport/jobs", response_model=Page[TransportJobOut])
def party_jobs(
    status: TransportJobStatus | None = None,
    page: PageNo = 1,
    page_size: PageSize = DEFAULT_PAGE_SIZE,
    user: UserModel = Depends(trader),
    db: Session = Depends(get_db),
) -> Page[TransportJobOut]:
    """T3: transport on all of the caller's orders."""
    return transport_services.list_party_jobs(db, user, status=status, page=page, page_size=page_size)


@router.get("/transport/summary", response_model=TransportSummaryOut)
def party_summary(user: UserModel = Depends(trader), db: Session = Depends(get_db)) -> TransportSummaryOut:
    """T4: dashboard counts for the caller's transport."""
    return transport_services.party_summary(db, user)


# --- shared --------------------------------------------------------------------
@router.get("/transport/jobs/{job_id}", response_model=TransportJobDetail)
def read_job(job_id: UUID, user: UserModel = Depends(participant),
             db: Session = Depends(get_db)) -> TransportJobDetail:
    """S1: one transport request with negotiation, progress and map (what the caller may see)."""
    return transport_services.get_job(db, user, job_id)


@router.post("/transport/jobs/{job_id}/cancel", response_model=TransportJobDetail)
def cancel_job(job_id: UUID, body: OptionalCancel = None, user: UserModel = Depends(participant),
               db: Session = Depends(get_db)) -> TransportJobDetail:
    """S2: the requester (open/assigned) or the assigned driver (until the harvest is picked up;
    with a reason once started) cancels."""
    return transport_services.cancel_job(db, user, job_id, body or CancelTransportIn())


@router.post("/transport/jobs/{job_id}/confirm-receipt", response_model=TransportJobDetail)
def confirm_receipt(job_id: UUID, user: UserModel = Depends(trader),
                    db: Session = Depends(get_db)) -> TransportJobDetail:
    """The buyer confirms they received the harvest (migration 014), so the driver can mark the
    delivery as delivered without the handover code."""
    handover_services.buyer_confirm(db, user, job_id)
    return transport_services.get_job(db, user, job_id)


@router.post("/transport/offers/{offer_id}/accept", response_model=TransportJobDetail)
def accept_offer(offer_id: UUID, user: UserModel = Depends(participant),
                 db: Session = Depends(get_db)) -> TransportJobDetail:
    """S3: accept the other side's pending offer; this assigns the driver."""
    return transport_services.accept_offer(db, user, offer_id)


@router.post("/transport/offers/{offer_id}/reject", response_model=TransportJobDetail)
def reject_offer(offer_id: UUID, user: UserModel = Depends(participant),
                 db: Session = Depends(get_db)) -> TransportJobDetail:
    """S4: decline the other side's pending offer."""
    return transport_services.reject_offer(db, user, offer_id)


@router.post("/transport/offers/{offer_id}/counter", response_model=TransportJobDetail, status_code=status.HTTP_201_CREATED)
def counter_offer(offer_id: UUID, body: TransportOfferIn, user: UserModel = Depends(participant),
                  db: Session = Depends(get_db)) -> TransportJobDetail:
    """S5: answer the other side's pending offer with new terms."""
    return transport_services.counter_offer(db, user, offer_id, body)


@router.post("/transport/offers/{offer_id}/withdraw", response_model=TransportJobDetail)
def withdraw_offer(offer_id: UUID, user: UserModel = Depends(participant),
                   db: Session = Depends(get_db)) -> TransportJobDetail:
    """S6: withdraw your own pending offer."""
    return transport_services.withdraw_offer(db, user, offer_id)


# --- notifications (any registered user, own records only) -------------------
@router.get("/notifications", response_model=NotificationPage)
def list_notifications(
    unread_only: bool = False,
    page: PageNo = 1,
    page_size: PageSize = DEFAULT_PAGE_SIZE,
    user: UserModel = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> NotificationPage:
    """N1: the caller's notifications, newest first."""
    return notification_services.list_notifications(db, user.user_id, unread_only=unread_only, page=page,
                                                    page_size=page_size)


@router.post("/notifications/read-all")
def read_all(user: UserModel = Depends(get_current_user), db: Session = Depends(get_db)) -> dict[str, int]:
    """N2: mark every notification of the caller read."""
    return {"updated": notification_services.mark_all_read(db, user.user_id)}


@router.post("/notifications/{notification_id}/read", response_model=NotificationOut)
def read_one(notification_id: UUID, user: UserModel = Depends(get_current_user),
             db: Session = Depends(get_db)) -> NotificationOut:
    """N3: mark one of the caller's notifications read."""
    return notification_services.mark_read(db, user.user_id, notification_id)
