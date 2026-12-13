"""Shared rules of the review system (Milestone 7, migration 006).

Which reviews COUNT (towards users.avg_rating, community badges and the public lists):
  * status 'published' (hidden reviews never count and are never listed publicly);
  * written after migration 006 by the server's eligibility engine (rater_role is set);
  * the order it belongs to is delivered or completed and not under dispute (orders.status
    'disputed', or an open / investigating row in `disputes`). A disputed transaction is
    frozen: no new reviews or edits, and its reviews do not count until it is settled.

Lock order (avoids deadlocks): the reviewed user's `users` row, then the `ratings` row.
"""

from __future__ import annotations

import os
import logging
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation
from typing import Iterable
from uuid import UUID

from fastapi import HTTPException, status
from sqlalchemy import and_, exists, select
from sqlalchemy.orm import Session

from src.models.models import Dispute, Order, Rating
from src.models.models import User as UserModel
from src.schemas.enums import DisputeStatus, OrderStatus, UserRole
from src.schemas.review import Reviewer

logger = logging.getLogger(__name__)

REVIEW_ROLES = ("farmer", "buyer", "driver")
DELIVERED = (OrderStatus.DELIVERED.value, OrderStatus.COMPLETED.value)
ACTIVE_DISPUTES = (DisputeStatus.OPEN.value, DisputeStatus.INVESTIGATING.value)

PUBLISHED = "published"
HIDDEN = "hidden"

# Categories that fit each relationship: (reviewer role, reviewed role) -> categories.
# Values are limited by ck_rating_category_scores_category (migration 006).
CATEGORIES: dict[tuple[str, str], tuple[str, ...]] = {
    ("buyer", "farmer"): ("crop_quality", "product_freshness", "quantity_accuracy", "packaging", "communication"),
    ("driver", "farmer"): ("packaging", "communication", "professionalism"),
    ("farmer", "buyer"): ("payment_reliability", "communication", "order_coordination", "professionalism"),
    ("driver", "buyer"): ("communication", "order_coordination", "professionalism"),
    ("buyer", "driver"): ("punctuality", "product_handling", "communication", "delivery_reliability"),
    ("farmer", "driver"): ("punctuality", "product_handling", "communication", "delivery_reliability"),
}

BADGE_FOR_ROLE = {"farmer": "trusted_farmer", "buyer": "trusted_buyer", "driver": "reliable_driver"}
BADGE_NAMES = {"trusted_farmer": "Trusted Farmer", "trusted_buyer": "Trusted Buyer",
               "reliable_driver": "Reliable Driver"}

# Notifications use the existing 'system' type (no change to ck_notifications_type);
# ref_type tells the app what ref_id points to.
REVIEW_REF = "review"
BADGE_REF = "community_badge"

# ---------------------------------------------------------------------------
# error catalogue (exact strings; the frontend may match them)
# ---------------------------------------------------------------------------
E_ORDER = "This order was not found."
E_REVIEW = "This review was not found."
E_NOT_DELIVERED = "You can review this order once it has been delivered."
E_CANCELLED = "Cancelled orders cannot be reviewed."
E_DISPUTED = "Reviews are paused while this order is in dispute."
E_DELIVERY_NOT_DONE = "You can review this delivery once it is completed."
E_NOT_PARTICIPANT = "Choose another participant of this order."
E_JOB = "Choose the completed delivery that carried this order."
E_JOB_NOT_DRIVER = "A delivery is named only when the driver is part of the review."
E_SELF = "You cannot review yourself."
E_ALREADY = "You have already reviewed this person for this order."
E_ALREADY_DELIVERY = "You have already reviewed this person for this delivery."
E_CATEGORY = "This rating category does not apply to this review."
E_ONLY_REVIEWER = "Only the person who wrote this review can change it."
E_EDIT_WINDOW = "A review can be changed only within 24 hours of writing it."
E_RESPONDED = "This review has a response and can no longer be changed."
E_HIDDEN = "This review has been hidden by a moderator."
E_ONLY_REVIEWEE = "Only the person who was reviewed can respond."
E_ALREADY_RESPONDED = "This review already has a response."
E_OWN_REPORT = "You cannot report your own review."
E_ALREADY_REPORTED = "You have already reported this review."
E_REPORT = "This report was not found."
E_REPORT_CLOSED = "This report has already been resolved."
E_ALREADY_HIDDEN = "This review is already hidden."
E_NOT_HIDDEN = "This review is not hidden."
E_SUBJECT = "Name one person: a listing, an order participant, a delivery or a transport offer."
E_PERSON = "This person was not found."
E_ROLE_NEEDED = "Say which participant of the order you mean (buyer, farmer or driver)."


def not_found(detail: str) -> HTTPException:
    return HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=detail)


def conflict(detail: str) -> HTTPException:
    return HTTPException(status_code=status.HTTP_409_CONFLICT, detail=detail)


def forbidden(detail: str) -> HTTPException:
    return HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=detail)


def invalid(detail: str) -> HTTPException:
    return HTTPException(status_code=422, detail=detail)


def value(enum_or_str) -> str | None:
    return getattr(enum_or_str, "value", enum_or_str)


def order_frozen(order_id_column=Order.order_id):
    """SQL: the order has a dispute that is still open or being investigated."""
    return exists().where(Dispute.order_id == order_id_column, Dispute.status.in_(ACTIVE_DISPUTES))


def counted():
    """SQL conditions for a review that counts (join Rating to Order on order_id)."""
    return and_(
        Rating.status == PUBLISHED,
        Rating.rater_role.is_not(None),
        Order.status.in_(DELIVERED),
        Order.status != OrderStatus.DISPUTED.value,
        ~order_frozen(Rating.order_id),
    )


def categories_for(rater_role: str, ratee_role: str) -> tuple[str, ...]:
    return CATEGORIES.get((rater_role, ratee_role), ())


def check_categories(rater_role: str, ratee_role: str, categories: dict[str, int]) -> None:
    allowed = categories_for(rater_role, ratee_role)
    if any(category not in allowed for category in categories):
        raise invalid(E_CATEGORY)


def lock_user(db: Session, user_id: UUID) -> None:
    """Serialises every change to one person's reviews and reputation."""
    db.execute(select(UserModel.user_id).where(UserModel.user_id == user_id).with_for_update()).one()


def people(db: Session, user_ids: Iterable[UUID | None]) -> dict[UUID, tuple[str, str | None, bool]]:
    """user_id -> (full name, role, identity verified). Never returned with the id itself."""
    ids = list(dict.fromkeys(i for i in user_ids if i is not None))
    if not ids:
        return {}
    rows = db.execute(
        select(UserModel.user_id, UserModel.full_name, UserModel.role, UserModel.is_verified)
        .where(UserModel.user_id.in_(ids))
    ).all()
    return {row.user_id: (row.full_name, value(row.role), bool(row.is_verified)) for row in rows}


def reviewer(person: tuple[str, str | None, bool] | None, role: str | None) -> Reviewer:
    name, user_role, verified = person or ("Biponi user", None, False)
    shown = role or (user_role if user_role in REVIEW_ROLES else None)
    return Reviewer(full_name=name, role=shown, is_verified=verified)


def review_role(user: UserModel) -> str | None:
    role = value(user.role)
    return role if role in REVIEW_ROLES else None


def is_admin(user: UserModel) -> bool:
    return value(user.role) == UserRole.ADMIN.value


# ---------------------------------------------------------------------------
# community badge thresholds (environment, read on every calculation)
# ---------------------------------------------------------------------------
@dataclass(frozen=True)
class Thresholds:
    min_reviews: int = 5
    min_average: Decimal = Decimal("4.50")
    min_reviewers: int = 3


def _int_setting(name: str, default: int) -> int:
    raw = (os.environ.get(name) or "").strip()
    if not raw:
        return default
    try:
        number = int(raw)
    except ValueError:
        number = 0
    if not 1 <= number <= 1000:
        logger.warning("%s must be a whole number from 1 to 1000; using %s.", name, default)
        return default
    return number


def _average_setting(name: str, default: Decimal) -> Decimal:
    raw = (os.environ.get(name) or "").strip()
    if not raw:
        return default
    try:
        number = Decimal(raw)
    except InvalidOperation:
        number = Decimal(0)
    if not number.is_finite() or not Decimal(1) <= number <= Decimal(5):
        logger.warning("%s must be a number from 1 to 5; using %s.", name, default)
        return default
    return number.quantize(Decimal("0.01"))


def thresholds() -> Thresholds:
    """TRUST_BADGE_MIN_REVIEWS (default 5), TRUST_BADGE_MIN_AVERAGE (4.5) and
    TRUST_BADGE_MIN_REVIEWERS (3). Invalid values fall back to the default with a warning."""
    defaults = Thresholds()
    return Thresholds(
        min_reviews=_int_setting("TRUST_BADGE_MIN_REVIEWS", defaults.min_reviews),
        min_average=_average_setting("TRUST_BADGE_MIN_AVERAGE", defaults.min_average),
        min_reviewers=_int_setting("TRUST_BADGE_MIN_REVIEWERS", defaults.min_reviewers),
    )
