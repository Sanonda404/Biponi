"""Milestone 6 live driver tracking and buyer delivery point (API contract).

Location sharing is started by the ASSIGNED driver, with explicit consent, for one delivery
that is assigned or in progress. Only the order's buyer and farmer and that driver can read
it. Positions are validated against Bangladesh's bounding box (same box as Milestone 5).
"""

from __future__ import annotations

from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from src.schemas.transport import BD_LAT, BD_LNG, LatLng, MapPoint

TrackingStatus = Literal["off", "active", "paused", "stopped"]
Freshness = Literal["live", "recent", "stale", "none"]

MIN_REPORT_SECONDS = 5  # rate limit: at most one position every 5 s per delivery
MAX_TRAIL_POINTS = 200  # positions kept per delivery while sharing (older ones are deleted)
TRAIL_POINTS_SHOWN = 60
LIVE_SECONDS = 60
RECENT_SECONDS = 300
POLL_SECONDS = 10
MAX_ACCURACY_M = 5000.0
ADDRESS_MIN, ADDRESS_MAX = 5, 300


def _in_bangladesh(lat: float, lng: float) -> None:
    if not (BD_LAT[0] <= lat <= BD_LAT[1] and BD_LNG[0] <= lng <= BD_LNG[1]):
        raise ValueError("This location is outside Bangladesh.")


class _In(BaseModel):
    model_config = ConfigDict(extra="forbid", str_max_length=5000)


class TrackingStartIn(_In):
    """`consent` must be true: the driver has read what is shared, with whom, and for how long."""

    consent: Literal[True]


class LocationPingIn(_In):
    lat: float = Field(allow_inf_nan=False)
    lng: float = Field(allow_inf_nan=False)
    accuracy_m: float | None = Field(default=None, ge=0, le=MAX_ACCURACY_M, allow_inf_nan=False)

    @model_validator(mode="after")
    def _position(self):
        _in_bangladesh(self.lat, self.lng)
        return self


class DeliveryLocationIn(_In):
    lat: float = Field(allow_inf_nan=False)
    lng: float = Field(allow_inf_nan=False)
    address: str

    @field_validator("address")
    @classmethod
    def _address(cls, value: str) -> str:
        cleaned = " ".join(value.split())
        if not ADDRESS_MIN <= len(cleaned) <= ADDRESS_MAX:
            raise ValueError(f"The delivery address must be {ADDRESS_MIN} to {ADDRESS_MAX} characters.")
        return cleaned

    @model_validator(mode="after")
    def _position(self):
        _in_bangladesh(self.lat, self.lng)
        return self


class _Out(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class TrackedPosition(_Out):
    lat: float
    lng: float
    accuracy_m: float | None
    reported_at: datetime


class RouteOut(_Out):
    """A road route from the routing provider, or why there is none. `geometry` is empty
    when unavailable: the client must not draw a route then (a straight line is not one)."""

    available: bool
    from_point: Literal["driver", "pickup"] | None = None
    distance_km: float | None = None
    duration_min: float | None = None
    geometry: list[LatLng] = []
    provider: str | None = None
    reason: str | None = None


class TrackingOut(_Out):
    job_id: UUID
    job_status: str
    progress_pct: int | None
    my_relation: Literal["buyer", "farmer", "driver"]
    status: TrackingStatus
    consent_at: datetime | None
    started_at: datetime | None
    paused_at: datetime | None
    stopped_at: datetime | None
    stop_reason: str | None
    position: TrackedPosition | None
    age_seconds: int | None
    freshness: Freshness
    trail: list[LatLng]
    pickup: MapPoint | None
    destination: MapPoint | None
    route: RouteOut
    can_share: bool  # the caller is the assigned driver and the delivery is active
    poll_seconds: int = POLL_SECONDS
    min_report_seconds: int = MIN_REPORT_SECONDS


class PingAck(_Out):
    reported_at: datetime
    next_report_after_seconds: int = MIN_REPORT_SECONDS


class DeliveryLocationOut(_Out):
    order_id: UUID
    lat: float | None
    lng: float | None
    address: str | None
    can_edit: bool
