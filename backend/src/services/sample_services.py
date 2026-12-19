"""Sample requests (spec D6): a buyer asks for a small sample, the listing's farmer answers.

Listing stock is never touched by samples. One outstanding request (requested, approved
or shipped) per buyer and listing, enforced by the service and by migration 002.
"""

from __future__ import annotations

from uuid import UUID

from sqlalchemy import func, or_, select, update
from sqlalchemy.orm import Session

from src.models.models import Crop, Listing, SampleRequest
from src.models.models import User as UserModel
from src.schemas.enums import SampleRequestStatus, SellingUnit
from src.schemas.trade import Page, SampleOut, SamplePermissions, SampleRequestIn
from src.services.sample_delivery_services import deliveries_for
from src.services.trade_common import (
    E_LISTING,
    E_SAMPLE,
    E_SAMPLE_ANSWERED,
    E_SAMPLE_EXISTS,
    E_SAMPLE_PIECES,
    E_UNAVAILABLE,
    LISTING_REF_COLUMNS,
    conflict,
    cover_photos,
    db_clock,
    invalid,
    is_listing_available,
    is_whole,
    listing_ref,
    not_found,
    page_count,
    parties,
    stock_conflict,
    unit_of,
    write_transaction,
)

OUTSTANDING = (SampleRequestStatus.REQUESTED, SampleRequestStatus.APPROVED, SampleRequestStatus.SHIPPED)


def _value(enum_or_str) -> str | None:
    return getattr(enum_or_str, "value", enum_or_str)


def _visible(me: UUID):
    """Buyers see their own requests; farmers see requests on their listings."""
    return or_(SampleRequest.buyer_id == me, Listing.farmer_id == me)


def sample_views(db: Session, me: UUID, sample_ids: list[UUID]) -> list[SampleOut]:
    if not sample_ids:
        return []
    rows = db.execute(
        select(
            SampleRequest.sample_id, SampleRequest.buyer_id, SampleRequest.status.label("sample_status"),
            SampleRequest.quantity_kg.label("sample_qty"), SampleRequest.request_note, SampleRequest.requested_at,
            SampleRequest.delivered_at, SampleRequest.feedback,
            *LISTING_REF_COLUMNS,
        )
        .select_from(SampleRequest)
        .join(Listing, Listing.listing_id == SampleRequest.listing_id)
        .join(Crop, Crop.crop_id == Listing.crop_id)
        .where(SampleRequest.sample_id.in_(sample_ids), _visible(me))
    ).all()
    by_id = {row.sample_id: row for row in rows}
    now = db_clock(db)
    people = parties(db, [row.listing_farmer_id if row.buyer_id == me else row.buyer_id for row in rows])
    photos = cover_photos(db, [row.listing_id for row in rows])
    deliveries = deliveries_for(db, list(by_id))
    views = []
    for sample_id in sample_ids:
        row = by_id.get(sample_id)
        if row is None:
            continue
        my_role = "buyer" if row.buyer_id == me else "farmer"
        status = _value(row.sample_status)
        answerable = my_role == "farmer" and status == SampleRequestStatus.REQUESTED.value
        views.append(SampleOut(
            sample_id=row.sample_id,
            status=status,
            my_role=my_role,
            listing=listing_ref(row, now, photos),
            counterparty=people[row.listing_farmer_id if my_role == "buyer" else row.buyer_id],
            quantity_kg=row.sample_qty,
            note=row.request_note,
            requested_at=row.requested_at,
            delivered_at=row.delivered_at,
            feedback=row.feedback,
            delivery=deliveries.get(row.sample_id),
            permissions=SamplePermissions(
                can_approve=answerable and is_listing_available(row, now),
                can_reject=answerable,
            ),
        ))
    return views


def get_sample(db: Session, me: UUID, sample_id: UUID) -> SampleOut:
    views = sample_views(db, me, [sample_id])
    if not views:
        raise not_found(E_SAMPLE)
    return views[0]


def list_samples(
    db: Session, me: UUID, *, status: SampleRequestStatus | None, listing_id: UUID | None, page: int, page_size: int,
) -> Page[SampleOut]:
    base = (
        select(SampleRequest.sample_id)
        .join(Listing, Listing.listing_id == SampleRequest.listing_id)
        .where(_visible(me))
    )
    if status is not None:
        base = base.where(SampleRequest.status == status)
    if listing_id is not None:
        base = base.where(SampleRequest.listing_id == listing_id)
    total = db.execute(select(func.count()).select_from(base.subquery())).scalar_one()
    ids = list(db.execute(
        base.order_by(SampleRequest.requested_at.desc().nulls_last(), SampleRequest.sample_id)
        .limit(page_size).offset((page - 1) * page_size)
    ).scalars())
    return Page[SampleOut](items=sample_views(db, me, ids), total=total, page=page, page_size=page_size,
                           pages=page_count(total, page_size))


def request_sample(db: Session, me: UserModel, listing_id: UUID, body: SampleRequestIn) -> SampleOut:
    """B3: lock the listing, check it is available, one outstanding request per buyer."""
    with write_transaction(db):
        listing = db.execute(
            select(Listing.listing_id, Listing.farmer_id, Listing.status.label("listing_status"),
                   Listing.available_qty_kg, Listing.expires_at.label("listing_expires_at"), Listing.selling_unit)
            .where(Listing.listing_id == listing_id).with_for_update()
        ).one_or_none()
        if listing is None:
            raise not_found(E_LISTING)
        if not is_listing_available(listing, db_clock(db)) or listing.farmer_id == me.user_id:
            raise conflict(E_UNAVAILABLE)
        unit = unit_of(listing)
        if unit == SellingUnit.PIECE.value and not (is_whole(body.quantity_kg) and body.quantity_kg >= 1):
            raise invalid(E_SAMPLE_PIECES)
        if body.quantity_kg > listing.available_qty_kg:
            raise stock_conflict(listing.available_qty_kg, unit)
        existing = db.execute(
            select(SampleRequest.sample_id).where(
                SampleRequest.listing_id == listing_id,
                SampleRequest.buyer_id == me.user_id,
                SampleRequest.status.in_(OUTSTANDING),
            )
        ).first()
        if existing is not None:
            raise conflict(E_SAMPLE_EXISTS)
        sample_id = db.execute(
            SampleRequest.__table__.insert().values(
                listing_id=listing_id, buyer_id=me.user_id, quantity_kg=body.quantity_kg,
                request_note=body.note, status=SampleRequestStatus.REQUESTED.value,
                requested_at=func.clock_timestamp(),
            ).returning(SampleRequest.sample_id)
        ).scalar_one()
    return get_sample(db, me.user_id, sample_id)


def answer_sample(db: Session, me: UserModel, sample_id: UUID, *, approve: bool) -> SampleOut:
    """F1/F2: the listing's farmer approves or rejects a requested sample."""
    located = db.execute(
        select(SampleRequest.listing_id)
        .join(Listing, Listing.listing_id == SampleRequest.listing_id)
        .where(SampleRequest.sample_id == sample_id, Listing.farmer_id == me.user_id)
    ).one_or_none()
    if located is None:
        raise not_found(E_SAMPLE)
    with write_transaction(db):
        listing = db.execute(
            select(Listing.listing_id, Listing.status.label("listing_status"), Listing.available_qty_kg,
                   Listing.expires_at.label("listing_expires_at"))
            .where(Listing.listing_id == located.listing_id).with_for_update()
        ).one()
        sample = db.execute(
            select(SampleRequest.status).where(SampleRequest.sample_id == sample_id).with_for_update()
        ).one()
        if _value(sample.status) != SampleRequestStatus.REQUESTED.value:
            raise conflict(E_SAMPLE_ANSWERED)
        if approve and not is_listing_available(listing, db_clock(db)):
            raise conflict(E_UNAVAILABLE)
        changed = db.execute(
            update(SampleRequest)
            .where(SampleRequest.sample_id == sample_id, SampleRequest.status == SampleRequestStatus.REQUESTED)
            .values(status=SampleRequestStatus.APPROVED if approve else SampleRequestStatus.REJECTED)
            .execution_options(synchronize_session=False)
        ).rowcount
        if changed != 1:
            raise conflict(E_SAMPLE_ANSWERED)
    return get_sample(db, me.user_id, sample_id)
