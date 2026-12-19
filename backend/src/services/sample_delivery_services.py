"""Sample deliveries by a company-provided driver (migration 017).

The district agent of the listing farmer's district sees every sample request of that
district, types in the driver the buyer's company provides (name, phone, vehicle type,
optional registration number) and moves the delivery forward:
    assigned -> picked_up -> in_transit -> delivered.
The sample request follows: picked up / in transit = "shipped", delivered = "delivered".
Buyer and farmer are notified at each step and see the driver on their sample.

These drivers are stored only in sample_deliveries: they are not Biponi users, and
driver_profiles / transport_jobs are never read or written here.
"""

from __future__ import annotations

from uuid import UUID

from fastapi import HTTPException, status
from sqlalchemy import func, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session, aliased

from src.models.district_agents import DistrictAgent
from src.models.models import BuyerProfile, Crop, District, Listing, SampleRequest, Union, Upazila, User
from src.models.sample_deliveries import SAMPLE_DELIVERY_STAGES, SampleDelivery
from src.schemas.enums import NotificationType, SampleRequestStatus
from src.schemas.sample_delivery import (
    AgentSampleOut,
    SampleDeliveryOut,
    SampleDriverIn,
    SamplePartyOut,
    SampleStageIn,
)
from src.services.notification_services import notify
from src.services.trade_common import write_transaction

SAMPLE_DELIVERY_REF = "sample_delivery"
E_NOT_IN_DISTRICT = "This sample request is not in your district."
E_NOT_APPROVED = "A driver can be assigned only after the farmer has approved the sample request."
E_NO_DRIVER = "Assign a driver before updating the delivery."
E_DELIVERED = "This sample has already been delivered."
E_STAGE_ORDER = "A delivery can only move forward: assigned, picked up, in transit, delivered."

STAGE_LABELS = {
    "assigned": "Driver assigned",
    "picked_up": "Picked up",
    "in_transit": "In transit",
    "delivered": "Delivered",
}


def _value(enum_or_str) -> str | None:
    return getattr(enum_or_str, "value", enum_or_str)


def deliveries_available(db: Session) -> bool:
    """False while migration 017 is not applied yet: samples then simply show no driver."""
    return db.execute(select(func.to_regclass("public.sample_deliveries"))).scalar() is not None


def delivery_out(row: SampleDelivery | None) -> SampleDeliveryOut | None:
    if row is None:
        return None
    return SampleDeliveryOut(
        driver_name=row.driver_name, driver_phone=row.driver_phone, vehicle_type=row.vehicle_type,
        vehicle_reg_no=row.vehicle_reg_no, stage=row.stage, assigned_at=row.assigned_at,
        picked_up_at=row.picked_up_at, in_transit_at=row.in_transit_at, delivered_at=row.delivered_at,
    )


def deliveries_for(db: Session, sample_ids: list[UUID]) -> dict[UUID, SampleDeliveryOut]:
    if not sample_ids or not deliveries_available(db):
        return {}
    rows = db.execute(select(SampleDelivery).where(SampleDelivery.sample_id.in_(sample_ids))).scalars().all()
    return {row.sample_id: delivery_out(row) for row in rows}


def _next_stages(sample_status: str, delivery: SampleDeliveryOut | None) -> list[str]:
    if delivery is None or sample_status not in (SampleRequestStatus.APPROVED.value, SampleRequestStatus.SHIPPED.value):
        return []
    return list(SAMPLE_DELIVERY_STAGES[SAMPLE_DELIVERY_STAGES.index(delivery.stage) + 1:])


def _can_assign(sample_status: str, delivery: SampleDeliveryOut | None) -> bool:
    if delivery is not None:
        return delivery.stage != "delivered" and sample_status in (
            SampleRequestStatus.APPROVED.value, SampleRequestStatus.SHIPPED.value)
    return sample_status == SampleRequestStatus.APPROVED.value


def _place(*names: str | None) -> str:
    return ", ".join(name for name in names if name)


def _district_samples(db: Session, district_id: int, sample_id: UUID | None = None):
    farmer = aliased(User)
    buyer = aliased(User)
    f_upazila, f_district, l_union = aliased(Upazila), aliased(District), aliased(Union)
    b_upazila, b_district, b_union = aliased(Upazila), aliased(District), aliased(Union)
    stmt = (
        select(
            SampleRequest.sample_id, SampleRequest.status, SampleRequest.requested_at, SampleRequest.quantity_kg,
            SampleRequest.request_note, SampleRequest.listing_id,
            Crop.name_en.label("crop_en"), Crop.name_bn.label("crop_bn"),
            farmer.user_id.label("farmer_id"), farmer.full_name.label("farmer_name"), farmer.phone.label("farmer_phone"),
            buyer.user_id.label("buyer_id"), buyer.full_name.label("buyer_name"), buyer.phone.label("buyer_phone"),
            BuyerProfile.business_name, BuyerProfile.delivery_address,
            l_union.name_en.label("pickup_union"), f_upazila.name_en.label("pickup_upazila"),
            f_district.name_en.label("pickup_district"),
            b_union.name_en.label("buyer_union"), b_upazila.name_en.label("buyer_upazila"),
            b_district.name_en.label("buyer_district"),
        )
        .select_from(SampleRequest)
        .join(Listing, Listing.listing_id == SampleRequest.listing_id)
        .join(Crop, Crop.crop_id == Listing.crop_id)
        .join(farmer, farmer.user_id == Listing.farmer_id)
        .join(f_upazila, f_upazila.upazila_id == farmer.upazila_id)
        .join(f_district, f_district.district_id == f_upazila.district_id)
        .outerjoin(l_union, l_union.union_id == Listing.union_id)
        .join(buyer, buyer.user_id == SampleRequest.buyer_id)
        .outerjoin(BuyerProfile, BuyerProfile.user_id == buyer.user_id)
        .outerjoin(b_union, b_union.union_id == buyer.union_id)
        .outerjoin(b_upazila, b_upazila.upazila_id == buyer.upazila_id)
        .outerjoin(b_district, b_district.district_id == b_upazila.district_id)
        .where(f_district.district_id == district_id)
        .order_by(SampleRequest.requested_at.desc())
    )
    if sample_id is not None:
        stmt = stmt.where(SampleRequest.sample_id == sample_id)
    return db.execute(stmt).all()


def _agent_view(row, delivery: SampleDeliveryOut | None) -> AgentSampleOut:
    sample_status = _value(row.status)
    return AgentSampleOut(
        sample_id=row.sample_id, status=sample_status, requested_at=row.requested_at,
        quantity_kg=row.quantity_kg, note=row.request_note, listing_id=row.listing_id,
        product_en=row.crop_en, product_bn=row.crop_bn,
        buyer=SamplePartyOut(user_id=row.buyer_id, full_name=row.buyer_name, phone=row.buyer_phone,
                             business_name=row.business_name),
        farmer=SamplePartyOut(user_id=row.farmer_id, full_name=row.farmer_name, phone=row.farmer_phone),
        pickup_location=_place(row.pickup_union, row.pickup_upazila, row.pickup_district),
        delivery_address=row.delivery_address or _place(row.buyer_union, row.buyer_upazila, row.buyer_district),
        delivery=delivery,
        can_assign=_can_assign(sample_status, delivery),
        next_stages=_next_stages(sample_status, delivery),
    )


def list_agent_samples(db: Session, agent: DistrictAgent, status_filter: str | None = None) -> list[AgentSampleOut]:
    rows = _district_samples(db, agent.district_id)
    if status_filter:
        rows = [row for row in rows if _value(row.status) == status_filter]
    deliveries = deliveries_for(db, [row.sample_id for row in rows])
    return [_agent_view(row, deliveries.get(row.sample_id)) for row in rows]


def _one(db: Session, agent: DistrictAgent, sample_id: UUID):
    rows = _district_samples(db, agent.district_id, sample_id)
    if not rows:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=E_NOT_IN_DISTRICT)
    return rows[0]


def _require_table(db: Session) -> None:
    if not deliveries_available(db):
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                            detail="Sample deliveries are not enabled yet (migration 017).")


def _locked(db: Session, sample_id: UUID):
    sample_status = _value(db.execute(
        select(SampleRequest.status).where(SampleRequest.sample_id == sample_id).with_for_update()
    ).scalar_one())
    delivery = db.execute(
        select(SampleDelivery).where(SampleDelivery.sample_id == sample_id).with_for_update()
    ).scalar_one_or_none()
    return sample_status, delivery


def _notify(db: Session, row, title: str, body: str) -> None:
    notify(db, [row.buyer_id, row.farmer_id], type=NotificationType.DELIVERY_PROGRESS,
           title=title, body=body, ref_type=SAMPLE_DELIVERY_REF, ref_id=row.sample_id)


def _driver_text(body: SampleDriverIn) -> str:
    vehicle = body.vehicle_type + (f" ({body.vehicle_reg_no})" if body.vehicle_reg_no else "")
    return f"{body.driver_name}, {body.driver_phone}, {vehicle}"


def assign_driver(db: Session, agent: DistrictAgent, sample_id: UUID, body: SampleDriverIn) -> AgentSampleOut:
    """Enter (or correct) the company-provided driver of an approved sample request."""
    _require_table(db)
    row = _one(db, agent, sample_id)
    with write_transaction(db):
        sample_status, delivery = _locked(db, sample_id)
        current = delivery_out(delivery)
        if current is not None and current.stage == "delivered":
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=E_DELIVERED)
        if not _can_assign(sample_status, current):
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=E_NOT_APPROVED)
        values = body.model_dump()
        db.execute(
            insert(SampleDelivery)
            .values(sample_id=sample_id, assigned_by=agent.user_id, **values)
            .on_conflict_do_update(
                index_elements=[SampleDelivery.sample_id],
                set_={**values, "assigned_by": agent.user_id, "updated_at": func.now()},
            )
        )
        product = row.crop_en
        if current is None:
            _notify(db, row, f"Driver assigned for your {product} sample",
                    f"Your district agent assigned a driver: {_driver_text(body)}.")
        else:
            _notify(db, row, f"Driver details updated for your {product} sample",
                    f"New driver details: {_driver_text(body)}.")
    db.expire_all()
    return _agent_view(_one(db, agent, sample_id), deliveries_for(db, [sample_id]).get(sample_id))


def update_stage(db: Session, agent: DistrictAgent, sample_id: UUID, body: SampleStageIn) -> AgentSampleOut:
    """Move the sample delivery forward; the sample request's status follows."""
    _require_table(db)
    row = _one(db, agent, sample_id)
    with write_transaction(db):
        sample_status, delivery = _locked(db, sample_id)
        if delivery is None:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=E_NO_DRIVER)
        if delivery.stage == "delivered":
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=E_DELIVERED)
        if body.stage not in _next_stages(sample_status, delivery_out(delivery)):
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=E_STAGE_ORDER)
        now = func.now()
        db.execute(
            update(SampleDelivery).where(SampleDelivery.sample_id == sample_id)
            .values(stage=body.stage, updated_at=now, **{f"{body.stage}_at": now})
            .execution_options(synchronize_session=False)
        )
        if body.stage == "delivered":
            sample_values = {"status": SampleRequestStatus.DELIVERED, "delivered_at": now}
        else:
            sample_values = {"status": SampleRequestStatus.SHIPPED}
        db.execute(
            update(SampleRequest).where(SampleRequest.sample_id == sample_id)
            .values(**sample_values).execution_options(synchronize_session=False)
        )
        _notify(db, row, f"{row.crop_en} sample: {STAGE_LABELS[body.stage]}",
                f"Driver {delivery.driver_name} ({delivery.driver_phone}) - {STAGE_LABELS[body.stage].lower()}.")
    db.expire_all()
    return _agent_view(_one(db, agent, sample_id), deliveries_for(db, [sample_id]).get(sample_id))
