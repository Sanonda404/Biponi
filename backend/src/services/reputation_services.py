"""Average rating and community badges (Milestone 7): kept by the server only.

refresh_reputation() runs inside the transaction of every change that can move a person's
numbers (a review written, edited, hidden or restored), after the caller has locked that
person's `users` row (review_common.lock_user). Two reviews of the same person therefore
never compute their averages from each other's half-finished state: the second waits for
the first to commit, then reads it.

users.avg_rating = mean of the person's COUNTED reviews (review_common.counted), rounded to
two places; NULL when there are none. The browser can never write it.

Community badges (Trusted Farmer / Trusted Buyer / Reliable Driver) follow the person's
role and are earned from counted reviews ABOUT that role:
  * at least TRUST_BADGE_MIN_REVIEWS reviews (default 5);
  * an average of at least TRUST_BADGE_MIN_AVERAGE (default 4.5), on the same two-place
    rounding that is shown to users;
  * from at least TRUST_BADGE_MIN_REVIEWERS different people (default 3).
Driver reviews are counted per delivery (transport job) and reviewer, never per order.
Placing orders alone earns nothing. A badge is revoked as soon as the person no longer
qualifies, and earned again (with a new earned_at) if they qualify later. One row per
person and badge (uq_community_badges_user_type); a notification is sent only when the
badge changes state, so recalculating repeatedly never notifies twice.

These badges are community reputation. users.is_verified and verified_badges (identity
verification by staff) are never read or written here.
"""

from __future__ import annotations

from decimal import Decimal
from uuid import UUID

from sqlalchemy import distinct, func, insert, select, tuple_, update
from sqlalchemy.orm import Session

from src.models.models import CommunityBadge, Order, Rating
from src.models.models import User as UserModel
from src.schemas.enums import NotificationType
from src.schemas.review import BADGE_EXPLANATION
from src.services.notification_services import notify
from src.services.review_common import (
    BADGE_FOR_ROLE,
    BADGE_NAMES,
    BADGE_REF,
    counted,
    lock_user,
    thresholds,
    value,
)
from src.services.trade_common import db_clock

ZERO = Decimal("0.00")


def _counted_reviews(user_id: UUID):
    return (
        select(Rating.rating_id)
        .select_from(Rating)
        .join(Order, Order.order_id == Rating.order_id)
        .where(Rating.ratee_id == user_id, counted())
    )


def average_rating(db: Session, user_id: UUID) -> Decimal | None:
    base = _counted_reviews(user_id).with_only_columns(func.round(func.avg(Rating.score), 2))
    return db.execute(base).scalar_one()


def badge_stats(db: Session, user_id: UUID, role: str) -> tuple[int, Decimal | None, int]:
    """(qualifying reviews, average, distinct reviewers) of reviews about `role`."""
    reviews = (func.count(distinct(tuple_(Rating.job_id, Rating.rater_id))) if role == "driver"
               else func.count())
    row = db.execute(
        _counted_reviews(user_id)
        .where(Rating.ratee_role == role)
        .with_only_columns(reviews, func.round(func.avg(Rating.score), 2), func.count(distinct(Rating.rater_id)))
    ).one()
    return int(row[0] or 0), row[1], int(row[2] or 0)


def refresh_reputation(db: Session, user_id: UUID) -> None:
    """Recalculate avg_rating and the community badge. The caller holds lock_user(user_id)."""
    average = average_rating(db, user_id)
    db.execute(
        update(UserModel).where(UserModel.user_id == user_id).values(avg_rating=average)
        .execution_options(synchronize_session=False)
    )
    role = value(db.execute(select(UserModel.role).where(UserModel.user_id == user_id)).scalar_one())
    badge_type = BADGE_FOR_ROLE.get(role)
    if badge_type is not None:
        _refresh_badge(db, user_id, role, badge_type)


def sync_order_reputation(db: Session, order_id: UUID) -> list[UUID]:
    """Recalculate everyone reviewed on one order, e.g. after a dispute is opened or resolved.

    Biponi has no dispute write path yet (disputes are only read). Whatever code later opens,
    escalates or resolves a dispute must call this inside the same transaction, after writing
    the dispute, so reviews of a disputed order stop counting at once and count again when the
    dispute closes in the parties' favour. Users are locked in id order (the same order for
    every caller, so two syncs never deadlock); returns the ids recalculated.
    """
    ratees = sorted(db.execute(
        select(Rating.ratee_id).distinct().where(Rating.order_id == order_id, Rating.ratee_id.is_not(None))
    ).scalars(), key=str)
    for user_id in ratees:
        lock_user(db, user_id)
    for user_id in ratees:
        refresh_reputation(db, user_id)
    return ratees


def _refresh_badge(db: Session, user_id: UUID, role: str, badge_type: str) -> None:
    count, average, reviewers = badge_stats(db, user_id, role)
    limits = thresholds()
    qualifies = (count >= limits.min_reviews and average is not None and average >= limits.min_average
                 and reviewers >= limits.min_reviewers)
    stats = {"review_count": count, "average_rating": average if average is not None else ZERO,
             "counterparty_count": reviewers}
    current = db.execute(
        select(CommunityBadge.badge_id, CommunityBadge.status)
        .where(CommunityBadge.user_id == user_id, CommunityBadge.badge_type == badge_type)
        .with_for_update()
    ).one_or_none()
    now = db_clock(db)
    name = BADGE_NAMES[badge_type]

    if qualifies and current is None:
        badge_id = db.execute(
            insert(CommunityBadge).values(user_id=user_id, badge_type=badge_type, status="active", earned_at=now,
                                          updated_at=now, **stats)
            .returning(CommunityBadge.badge_id)
        ).scalar_one()
        _notify_earned(db, user_id, badge_id, name)
    elif qualifies and current.status != "active":
        db.execute(update(CommunityBadge).where(CommunityBadge.badge_id == current.badge_id)
                   .values(status="active", revoked_at=None, earned_at=now, updated_at=now, **stats))
        _notify_earned(db, user_id, current.badge_id, name)
    elif qualifies:
        db.execute(update(CommunityBadge).where(CommunityBadge.badge_id == current.badge_id)
                   .values(updated_at=now, **stats))
    elif current is not None and current.status == "active":
        db.execute(update(CommunityBadge).where(CommunityBadge.badge_id == current.badge_id)
                   .values(status="revoked", revoked_at=now, updated_at=now, **stats))
        notify(db, [user_id], type=NotificationType.SYSTEM, title=f"Your {name} badge was removed",
               body="Your recent reviews no longer meet the requirements for this community badge. "
                    "Keep trading well to earn it again.",
               ref_type=BADGE_REF, ref_id=current.badge_id)
    # not qualified and no active badge: nothing to change


def _notify_earned(db: Session, user_id: UUID, badge_id: UUID, name: str) -> None:
    notify(db, [user_id], type=NotificationType.SYSTEM, title=f"You earned the {name} badge",
           body=BADGE_EXPLANATION, ref_type=BADGE_REF, ref_id=badge_id)
