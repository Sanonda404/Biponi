"""Milestone 5 rules that need no database: milestone order, distances, request validation."""

from __future__ import annotations

from datetime import date

import pytest
from pydantic import ValidationError

from src.schemas.transport import (
    CancelTransportIn,
    DriverLocationIn,
    LatLng,
    ProgressIn,
    TransportOfferIn,
    TransportRequestIn,
    next_progress,
)
from src.services.transport_common import _blockers, DriverState, haversine_km


def test_milestones_follow_each_other():
    # Assigned -> Arrived at pickup -> Harvest picked up -> Heading to buyer -> Arrived -> Delivered
    assert [next_progress(p) for p in (0, 10, 25, 50, 75)] == [10, 25, 50, 75, 100]
    assert next_progress(100) is None  # nothing after delivery
    assert next_progress(None) is None and next_progress(30) is None
    # A database before migration 008 skips "Arrived at pickup".
    assert [next_progress(p, pickup_arrival=False) for p in (0, 25, 50, 75)] == [25, 50, 75, 100]
    assert next_progress(10, pickup_arrival=False) is None


def test_milestone_constraint_is_read_from_the_database_definition():
    from src.services.delivery_milestones import _allowed_values

    assert _allowed_values("CHECK ((progress_pct = ANY (ARRAY[0, 25, 50, 75, 100])))") == {0, 25, 50, 75, 100}
    assert 10 in _allowed_values("CHECK ((progress_pct = ANY (ARRAY[0, 10, 25, 50, 75, 100])))")
    assert _allowed_values(
        "CHECK (((previous_pct IS NULL) OR ((previous_pct = ANY (ARRAY[0, 25, 50, 75])) AND (progress_pct > previous_pct))))"
    ) == {0, 25, 50, 75}
    assert _allowed_values("CHECK ((progress_pct >= 0))") is None


def test_straight_line_distance():
    bogura, dhaka = LatLng(lat=24.8466, lng=89.3712), LatLng(lat=23.7465, lng=90.3760)
    assert 150 < haversine_km(bogura, dhaka) < 160
    assert haversine_km(dhaka, dhaka) == 0


def test_requests_refuse_unknown_fields_and_bad_dates():
    with pytest.raises(ValidationError):
        TransportRequestIn(pickup_date=date(2026, 12, 20), expected_delivery_date=date(2026, 12, 21), driver_id="x")
    with pytest.raises(ValidationError, match="delivery date cannot be before"):
        TransportRequestIn(pickup_date=date(2026, 12, 21), expected_delivery_date=date(2026, 12, 20))
    with pytest.raises(ValidationError):
        TransportRequestIn(pickup_date=date(2026, 12, 20), expected_delivery_date=date(2026, 12, 21),
                           estimated_load_kg="0")
    ok = TransportRequestIn(pickup_date=date(2026, 12, 20), expected_delivery_date=date(2026, 12, 20),
                            conditions="  Keep dry.  ")
    assert ok.conditions == "Keep dry."
    with pytest.raises(ValidationError, match="at most 500"):
        TransportRequestIn(pickup_date=date(2026, 12, 20), expected_delivery_date=date(2026, 12, 20), conditions="x" * 501)


def test_offers_need_a_positive_fare_and_no_status():
    with pytest.raises(ValidationError):
        TransportOfferIn(fare="0")
    with pytest.raises(ValidationError):
        TransportOfferIn(fare="100", status="accepted")
    with pytest.raises(ValidationError):
        TransportOfferIn(fare="100.005")  # at most two decimal places
    assert str(TransportOfferIn(fare="2500.50").fare) == "2500.50"


def test_positions_must_be_in_bangladesh_and_complete():
    assert DriverLocationIn(lat=24.85, lng=89.37).lat == 24.85
    for lat, lng in ((51.5, -0.12), (24.85, 95.0), (10.0, 89.0)):
        with pytest.raises(ValidationError, match="outside Bangladesh"):
            DriverLocationIn(lat=lat, lng=lng)
    with pytest.raises(ValidationError, match="both latitude and longitude"):
        ProgressIn(progress_pct=25, lat=24.8)
    with pytest.raises(ValidationError):
        ProgressIn(progress_pct=0)  # 0 is recorded on assignment, never reported
    with pytest.raises(ValidationError):
        ProgressIn(progress_pct=30)
    assert ProgressIn(progress_pct=100).lat is None


def test_cancellation_reason_length():
    assert CancelTransportIn().reason is None
    assert CancelTransportIn(reason="   ").reason is None
    with pytest.raises(ValidationError):
        CancelTransportIn(reason="no")


def test_driver_blockers():
    ready = DriverState(user_id=None, full_name="D", is_verified=False, avg_rating=None, union_id=None,
                        has_profile=True, vehicle_type="van", vehicle_reg_no="REG", capacity_kg=500,
                        is_available=True, verification_status="pending")
    assert _blockers(ready) == []  # pending verification may work; staff can suspend
    ready.verification_status = "suspended"
    ready.is_available = False
    ready.capacity_kg = 0
    assert _blockers(ready) == ["verification", "availability", "capacity_kg"]
    ready.has_profile = False
    assert _blockers(ready) == ["profile"]
