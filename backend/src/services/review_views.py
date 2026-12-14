"""Turn review rows into API responses, a page at a time (no query per review).

What a viewer sees depends on who they are:
  * everyone: the review, its categories, photos, the response, and the reviewer's and
    reviewed person's public identity (name, role, identity-verification flag);
  * the reviewer and the reviewed person also see order_id, job_id and status, plus what
    they may do next (edit until the 24-hour deadline, add photos, respond);
  * moderators additionally see the moderation record.
Report details and moderation notes never reach anyone else.
"""

from __future__ import annotations

from datetime import timedelta
from typing import Any
from uuid import UUID

from sqlalchemy import and_, func, select
from sqlalchemy.orm import Session

from src.models.models import Order, Rating, RatingCategoryScore, ReviewMedia, ReviewModerationEvent
from src.models.models import User as UserModel
from src.schemas.enums import OrderStatus
from src.schemas.review import (
    EDIT_WINDOW_HOURS,
    MAX_REVIEW_PHOTOS,
    CategoryScoreOut,
    ModerationEventOut,
    ModerationInfo,
    ModeratorReviewOut,
    ReviewOut,
    ReviewPermissions,
    ReviewPhotoOut,
    ReviewResponseOut,
)
from src.services.listing_services import safe_media_url
from src.services.review_common import DELIVERED, PUBLISHED, is_admin, order_frozen, people, reviewer

EDIT_WINDOW = timedelta(hours=EDIT_WINDOW_HOURS)

REVIEW_COLUMNS = (
    Rating.rating_id,
    Rating.order_id,
    Rating.job_id,
    Rating.rater_id,
    Rating.ratee_id,
    Rating.rater_role,
    Rating.ratee_role,
    Rating.score,
    Rating.title,
    Rating.comment,
    Rating.status,
    Rating.created_at,
    Rating.edited_at,
    Rating.response,
    Rating.responded_at,
    Rating.hidden_at,
    Rating.hidden_by,
    Rating.hidden_reason,
    # Decided by the database clock, never the app server's.
    (Rating.created_at > func.clock_timestamp() - EDIT_WINDOW).label("edit_open"),
    and_(Order.status.in_(DELIVERED), Order.status != OrderStatus.DISPUTED.value,
         ~order_frozen(Rating.order_id)).label("order_open"),
)


def review_select():
    return select(*REVIEW_COLUMNS).select_from(Rating).join(Order, Order.order_id == Rating.order_id)


def review_row(db: Session, rating_id: UUID) -> Any | None:
    return db.execute(review_select().where(Rating.rating_id == rating_id)).one_or_none()


def can_edit(row: Any, me: UUID) -> bool:
    return (row.rater_id == me and row.status == PUBLISHED and bool(row.edit_open) and bool(row.order_open)
            and row.response is None and row.rater_role is not None)


def build(db: Session, rows: list[Any], viewer: UserModel, *, moderator: bool = False) -> list[ReviewOut]:
    if not rows:
        return []
    ids = [row.rating_id for row in rows]
    categories: dict[UUID, list[CategoryScoreOut]] = {i: [] for i in ids}
    for c in db.execute(
        select(RatingCategoryScore.rating_id, RatingCategoryScore.category, RatingCategoryScore.score)
        .where(RatingCategoryScore.rating_id.in_(ids))
        .order_by(RatingCategoryScore.rating_id, RatingCategoryScore.category)
    ):
        categories[c.rating_id].append(CategoryScoreOut(category=c.category, score=c.score))
    photos: dict[UUID, list[ReviewPhotoOut]] = {i: [] for i in ids}
    for m in db.execute(
        select(ReviewMedia.rating_id, ReviewMedia.media_id, ReviewMedia.storage_url, ReviewMedia.position,
               ReviewMedia.content_type, ReviewMedia.byte_size)
        .where(ReviewMedia.rating_id.in_(ids))
        .order_by(ReviewMedia.rating_id, ReviewMedia.position)
    ):
        url = safe_media_url(m.storage_url)
        if url is not None:
            photos[m.rating_id].append(ReviewPhotoOut(media_id=m.media_id, url=url, position=m.position,
                                                      content_type=m.content_type, byte_size=m.byte_size))
    me = viewer.user_id
    sees_moderation = moderator and is_admin(viewer)
    events: dict[UUID, list] = {i: [] for i in ids}
    if sees_moderation:
        for e in db.execute(
            select(ReviewModerationEvent.rating_id, ReviewModerationEvent.action, ReviewModerationEvent.reason,
                   ReviewModerationEvent.moderator_id, ReviewModerationEvent.created_at)
            .where(ReviewModerationEvent.rating_id.in_(ids))
            .order_by(ReviewModerationEvent.rating_id, ReviewModerationEvent.created_at, ReviewModerationEvent.event_id)
        ):
            events[e.rating_id].append(e)
    names = people(db, [i for row in rows for i in (row.rater_id, row.ratee_id, row.hidden_by)]
                   + [e.moderator_id for history in events.values() for e in history])

    out: list[ReviewOut] = []
    for row in rows:
        mine, about_me = row.rater_id == me, row.ratee_id == me
        published = row.status == PUBLISHED
        editable = can_edit(row, me)
        private = mine or about_me or sees_moderation
        data: dict[str, Any] = dict(
            review_id=row.rating_id,
            score=row.score,
            title=row.title,
            comment=row.comment,
            categories=categories[row.rating_id],
            photos=photos[row.rating_id],
            reviewer=reviewer(names.get(row.rater_id), row.rater_role),
            reviewee=reviewer(names.get(row.ratee_id), row.ratee_role),
            verified_transaction=row.rater_role is not None,
            created_at=row.created_at,
            edited_at=row.edited_at,
            response=(ReviewResponseOut(text=row.response, responded_at=row.responded_at)
                      if row.response is not None else None),
            order_id=row.order_id if private else None,
            job_id=row.job_id if private else None,
            status=row.status if private else None,
            is_mine=mine,
            is_about_me=about_me,
            permissions=ReviewPermissions(
                can_edit=editable,
                can_add_photos=editable and len(photos[row.rating_id]) < MAX_REVIEW_PHOTOS,
                can_respond=about_me and published and row.response is None,
                can_report=not mine and published,
                edit_deadline=(row.created_at + EDIT_WINDOW) if mine and row.created_at else None,
            ),
        )
        if sees_moderation:
            moderator_name = names.get(row.hidden_by)
            out.append(ModeratorReviewOut(**data, moderation=ModerationInfo(
                hidden_at=row.hidden_at, hidden_reason=row.hidden_reason,
                hidden_by=moderator_name[0] if moderator_name else None,
                history=[ModerationEventOut(action=e.action, reason=e.reason,
                                            moderator=names.get(e.moderator_id, ("Moderator",))[0],
                                            created_at=e.created_at)
                         for e in events[row.rating_id]])))
        else:
            out.append(ReviewOut(**data))
    return out


def build_one(db: Session, rating_id: UUID, viewer: UserModel, *, moderator: bool = False) -> ReviewOut:
    row = review_row(db, rating_id)
    assert row is not None
    return build(db, [row], viewer, moderator=moderator)[0]
