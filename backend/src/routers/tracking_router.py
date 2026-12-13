"""Milestone 6 live driver tracking and the buyer's delivery point.

Identity and role come only from the verified token. Every record is checked in
tracking_services: sharing is the assigned driver's, reading is the order's buyer and
farmer and the assigned driver's; anyone else gets 404.
"""

from uuid import UUID

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from src.core.database import get_db
from src.core.security import require_roles
from src.models.models import User as UserModel
from src.schemas.enums import UserRole
from src.schemas.tracking import (
    DeliveryLocationIn,
    DeliveryLocationOut,
    LocationPingIn,
    PingAck,
    TrackingOut,
    TrackingStartIn,
)
from src.services import tracking_services

router = APIRouter(prefix="/api", tags=["live tracking"])

driver_only = require_roles(UserRole.DRIVER)
participant = require_roles(UserRole.BUYER, UserRole.FARMER, UserRole.DRIVER)
buyer_only = require_roles(UserRole.BUYER)


@router.get("/transport/jobs/{job_id}/tracking", response_model=TrackingOut)
def read_tracking(job_id: UUID, user: UserModel = Depends(participant), db: Session = Depends(get_db)) -> TrackingOut:
    """Live position, freshness, short trail and road route (when configured) of a delivery."""
    return tracking_services.view(db, user, job_id)


@router.post("/transport/jobs/{job_id}/tracking/start", response_model=TrackingOut)
def start_tracking(job_id: UUID, body: TrackingStartIn, user: UserModel = Depends(driver_only),
                   db: Session = Depends(get_db)) -> TrackingOut:
    """The assigned driver starts sharing (consent must be true)."""
    return tracking_services.start(db, user, job_id)


@router.post("/transport/jobs/{job_id}/tracking/pause", response_model=TrackingOut)
def pause_tracking(job_id: UUID, user: UserModel = Depends(driver_only), db: Session = Depends(get_db)) -> TrackingOut:
    return tracking_services.pause(db, user, job_id)


@router.post("/transport/jobs/{job_id}/tracking/resume", response_model=TrackingOut)
def resume_tracking(job_id: UUID, user: UserModel = Depends(driver_only), db: Session = Depends(get_db)) -> TrackingOut:
    return tracking_services.resume(db, user, job_id)


@router.post("/transport/jobs/{job_id}/tracking/stop", response_model=TrackingOut)
def stop_tracking(job_id: UUID, user: UserModel = Depends(driver_only), db: Session = Depends(get_db)) -> TrackingOut:
    """Stop sharing; the trail and last position are deleted."""
    return tracking_services.stop(db, user, job_id)


@router.post("/transport/jobs/{job_id}/tracking/location", response_model=PingAck)
def report_location(job_id: UUID, body: LocationPingIn, user: UserModel = Depends(driver_only),
                    db: Session = Depends(get_db)) -> PingAck:
    """One position from the driver's device (at most every 5 s; 429 otherwise)."""
    return tracking_services.report(db, user, job_id, body)


@router.get("/orders/{order_id}/delivery-location", response_model=DeliveryLocationOut)
def read_delivery_location(order_id: UUID, user: UserModel = Depends(participant),
                           db: Session = Depends(get_db)) -> DeliveryLocationOut:
    """The exact delivery point: for the order's buyer and farmer and its assigned driver."""
    return tracking_services.get_delivery_location(db, user, order_id)


@router.put("/orders/{order_id}/delivery-location", response_model=DeliveryLocationOut)
def set_delivery_location(order_id: UUID, body: DeliveryLocationIn, user: UserModel = Depends(buyer_only),
                          db: Session = Depends(get_db)) -> DeliveryLocationOut:
    """The buyer chooses the delivery point on the map and writes a readable address."""
    return tracking_services.set_delivery_location(db, user, order_id, body)
