"""A person's reputation in brief, for the public profiles other screens already show.

Listing cards, listing details, orders and negotiations show the other person as a public
profile (name, identity verification, average rating). This adds the number of counted
reviews and the active community badges, for many people in one query, so a page of
twelve listing cards never asks the database twelve times.

Kept free of other service imports: trade_common and listing_services use it.
"""

from __future__ import annotations

from typing import Iterable
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import aggregate_order_by
from sqlalchemy.orm import Session

from src.models.models import CommunityBadge, Order, Rating
from src.models.models import User as UserModel
from src.services.review_common import counted


def reputation_brief(db: Session, user_ids: Iterable[UUID | None]) -> dict[UUID, tuple[int, list[str]]]:
    """user_id -> (counted review count, active community badge types)."""
    ids = list(dict.fromkeys(i for i in user_ids if i is not None))
    if not ids:
        return {}
    # One statement for the whole page: review count and badges as correlated subqueries.
    review_count = (
        select(func.count())
        .select_from(Rating)
        .join(Order, Order.order_id == Rating.order_id)
        .where(Rating.ratee_id == UserModel.user_id, counted())
        .correlate(UserModel)
        .scalar_subquery()
    )
    badge_types = (
        select(func.array_agg(aggregate_order_by(CommunityBadge.badge_type, CommunityBadge.badge_type)))
        .where(CommunityBadge.user_id == UserModel.user_id, CommunityBadge.status == "active")
        .correlate(UserModel)
        .scalar_subquery()
    )
    rows = db.execute(
        select(UserModel.user_id, review_count, badge_types).where(UserModel.user_id.in_(ids))
    ).all()
    found = {row[0]: (int(row[1] or 0), list(row[2] or [])) for row in rows}
    return {user_id: found.get(user_id, (0, [])) for user_id in ids}
