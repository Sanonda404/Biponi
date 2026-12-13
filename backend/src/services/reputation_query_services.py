"""Public reputation: summaries and review lists (Milestone 7).

A person is never looked up by user_id (Biponi never puts user ids in responses or URLs).
The caller names someone through a record they are already allowed to see, and the server
resolves the person and checks that right:
  * nothing               -> the caller themself;
  * listing_id            -> the listing's farmer (buyers, who browse the marketplace, and
                             the farmer themself);
  * order_id + role       -> the buyer, farmer or driver of an order the caller took part in
                             (job_id optionally picks the delivery when there were several);
  * job_id                -> the driver of a transport job the caller requested, drives or
                             has an order on;
  * transport_offer_id    -> the driver who made that transport offer (for the job's
                             requester and order parties choosing a driver).
Anything else answers 404, exactly like a record that does not exist.

Only counted reviews (review_common.counted) are summarised or listed; hidden reviews,
report details and moderation notes never appear here.
"""

from __future__ import annotations

from decimal import Decimal
from uuid import UUID

from sqlalchemy import exists, func, or_, select
from sqlalchemy.orm import Session

from src.models.models import CommunityBadge, Listing, Order, Rating, RatingCategoryScore, ReviewMedia
from src.models.models import TransportJob, TransportJobOrder, TransportOffer
from src.models.models import User as UserModel
from src.schemas.enums import TransportJobStatus, UserRole
from src.schemas.review import BadgeOut, ReputationOut, ReviewPage
from src.services import review_eligibility as eligibility
from src.services.review_common import (
    DELIVERED,
    E_PERSON,
    E_ROLE_NEEDED,
    E_SUBJECT,
    counted,
    invalid,
    not_found,
    review_role,
    value,
)
from src.services.review_views import build, review_select
from src.services.trade_common import page_count


# ---------------------------------------------------------------------------
# who is meant
# ---------------------------------------------------------------------------
def _job_party(me: UUID):
    """SQL: the caller is the buyer or farmer of an order on the job."""
    return exists().where(
        TransportJobOrder.job_id == TransportJob.job_id,
        TransportJobOrder.order_id == Order.order_id,
        or_(Order.buyer_id == me, Order.farmer_id == me),
    )


def resolve_subject(db: Session, me: UserModel, *, listing_id: UUID | None = None, order_id: UUID | None = None,
                    role: str | None = None, job_id: UUID | None = None,
                    transport_offer_id: UUID | None = None) -> UUID:
    chosen = [x for x in (listing_id, order_id, transport_offer_id) if x is not None]
    if job_id is not None and order_id is None:
        chosen.append(job_id)
    if len(chosen) > 1 or (role is not None and order_id is None):
        raise invalid(E_SUBJECT)
    if not chosen:
        return me.user_id

    if listing_id is not None:
        farmer_id = db.execute(select(Listing.farmer_id).where(Listing.listing_id == listing_id)).scalar_one_or_none()
        if farmer_id is None or not (value(me.role) == UserRole.BUYER.value or farmer_id == me.user_id):
            raise not_found(E_PERSON)
        return farmer_id

    if order_id is not None:
        if role is None:
            raise invalid(E_ROLE_NEEDED)
        ctx, _ = eligibility.participant_order(db, me.user_id, order_id)
        if role == "buyer":
            return ctx.buyer_id
        if role == "farmer":
            return ctx.farmer_id
        jobs = [j for j in ctx.jobs if j.driver_id is not None and (job_id is None or j.job_id == job_id)]
        jobs.sort(key=lambda j: j.status == TransportJobStatus.COMPLETED.value)  # completed last
        if not jobs:
            raise not_found(E_PERSON)
        return jobs[-1].driver_id

    if job_id is not None:
        driver_id = db.execute(
            select(TransportJob.driver_id).where(
                TransportJob.job_id == job_id,
                or_(TransportJob.requested_by == me.user_id, TransportJob.driver_id == me.user_id,
                    _job_party(me.user_id)),
            )
        ).scalar_one_or_none()
        if driver_id is None:
            raise not_found(E_PERSON)
        return driver_id

    driver_id = db.execute(
        select(TransportOffer.driver_id)
        .join(TransportJob, TransportJob.job_id == TransportOffer.job_id)
        .where(
            TransportOffer.offer_id == transport_offer_id,
            or_(TransportJob.requested_by == me.user_id, TransportOffer.driver_id == me.user_id,
                _job_party(me.user_id)),
        )
    ).scalar_one_or_none()
    if driver_id is None:
        raise not_found(E_PERSON)
    return driver_id


# ---------------------------------------------------------------------------
# summary
# ---------------------------------------------------------------------------
def _counted_for(user_id: UUID):
    return select().select_from(Rating).join(Order, Order.order_id == Rating.order_id).where(
        Rating.ratee_id == user_id, counted())


def reputation(db: Session, me: UserModel, user_id: UUID) -> ReputationOut:
    person = db.execute(select(UserModel).where(UserModel.user_id == user_id)).scalar_one_or_none()
    if person is None:
        raise not_found(E_PERSON)
    role = review_role(person)

    distribution = {stars: 0 for stars in range(1, 6)}
    for score, count in db.execute(
        _counted_for(user_id).with_only_columns(Rating.score, func.count()).group_by(Rating.score)
    ):
        if score in distribution:
            distribution[score] = count
    total = sum(distribution.values())
    average = (Decimal(sum(s * c for s, c in distribution.items())) / total).quantize(Decimal("0.01")) \
        if total else None

    category_averages = {
        category: Decimal(avg).quantize(Decimal("0.01"))
        for category, avg in db.execute(
            _counted_for(user_id)
            .join(RatingCategoryScore, RatingCategoryScore.rating_id == Rating.rating_id)
            .with_only_columns(RatingCategoryScore.category, func.avg(RatingCategoryScore.score))
            .group_by(RatingCategoryScore.category)
            .order_by(RatingCategoryScore.category)
        )
    }
    photo_reviews = db.execute(
        _counted_for(user_id)
        .where(exists().where(ReviewMedia.rating_id == Rating.rating_id))
        .with_only_columns(func.count())
    ).scalar_one()

    if role == "driver":
        completed = db.execute(select(func.count()).select_from(TransportJob).where(
            TransportJob.driver_id == user_id, TransportJob.status == TransportJobStatus.COMPLETED.value)).scalar_one()
    elif role in ("farmer", "buyer"):
        party = Order.farmer_id if role == "farmer" else Order.buyer_id
        completed = db.execute(select(func.count()).select_from(Order).where(
            party == user_id, Order.status.in_(DELIVERED))).scalar_one()
    else:
        completed = 0

    badges = [
        BadgeOut(badge_type=b.badge_type, earned_at=b.earned_at, review_count=b.review_count,
                 average_rating=b.average_rating, counterparty_count=b.counterparty_count)
        for b in db.execute(
            select(CommunityBadge).where(CommunityBadge.user_id == user_id, CommunityBadge.status == "active")
            .order_by(CommunityBadge.earned_at)
        ).scalars()
    ]
    return ReputationOut(
        full_name=person.full_name, role=role, is_verified=bool(person.is_verified),
        member_since=person.created_at, average_rating=average, review_count=total,
        distribution=distribution, category_averages=category_averages, photo_review_count=photo_reviews,
        completed_transactions=completed, badges=badges, is_me=user_id == me.user_id,
    )


# ---------------------------------------------------------------------------
# review list
# ---------------------------------------------------------------------------
def review_list(db: Session, me: UserModel, user_id: UUID, *, stars: int | None, with_photos: bool,
                reviewer_role: str | None, sort: str, page: int, page_size: int) -> ReviewPage:
    base = review_select().where(Rating.ratee_id == user_id, counted())
    if stars is not None:
        base = base.where(Rating.score == stars)
    if with_photos:
        base = base.where(exists().where(ReviewMedia.rating_id == Rating.rating_id))
    if reviewer_role is not None:
        base = base.where(Rating.rater_role == reviewer_role)
    total = db.execute(select(func.count()).select_from(base.with_only_columns(Rating.rating_id).subquery())
                       ).scalar_one()
    order = {
        "newest": (Rating.created_at.desc(), Rating.rating_id),
        "highest": (Rating.score.desc(), Rating.created_at.desc(), Rating.rating_id),
        "lowest": (Rating.score.asc(), Rating.created_at.desc(), Rating.rating_id),
    }[sort]
    rows = db.execute(base.order_by(*order).limit(page_size).offset((page - 1) * page_size)).all()
    return ReviewPage(items=build(db, rows, me), total=total, page=page, page_size=page_size,
                      pages=page_count(total, page_size))
