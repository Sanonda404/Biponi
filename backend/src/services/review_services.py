"""Writing and managing reviews (Milestone 7): create, read, edit, respond, report.

Every write is one transaction (trade_common.write_transaction: lock_timeout 5 s, a lock
timeout or deadlock answers 503). Writes that move a person's numbers lock that person's
`users` row first, then the review, then recalculate avg_rating and the community badge
before committing (reputation_services). The unique indexes of migration 006 back up every
"only once" rule; a violation answers the same 409 the check would have.

Rules:
  * create: only what review_eligibility allows; categories must fit the relationship;
  * edit: the reviewer only, within 24 hours of writing it (database clock), while the
    review is published, has no response yet and its order is not disputed or cancelled;
    the order, the reviewed person, the job and created_at never change;
  * respond: the reviewed person only, once, on a published review; the review is unchanged;
  * report: anyone who can see the review except its author, once per review; a report
    never hides or deletes anything by itself (moderators decide).
"""

from __future__ import annotations

from contextlib import contextmanager
from typing import Iterator
from uuid import UUID

from sqlalchemy import delete, func, insert, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from src.models.models import Rating, RatingCategoryScore, ReviewReport
from src.models.models import User as UserModel
from src.schemas.enums import NotificationType
from src.schemas.review import (
    CreateReviewIn,
    OrderReviewsOut,
    ParticipantOut,
    ReportIn,
    ReportReceipt,
    ResponseIn,
    ReviewContentIn,
    ReviewOut,
    ReviewPage,
)
from src.services import review_eligibility as eligibility
from src.services.notification_services import notify
from src.services.reputation_services import refresh_reputation
from src.services.review_common import (
    CATEGORIES,
    E_ALREADY,
    E_ALREADY_DELIVERY,
    E_ALREADY_REPORTED,
    E_ALREADY_RESPONDED,
    E_EDIT_WINDOW,
    E_HIDDEN,
    E_ONLY_REVIEWEE,
    E_ONLY_REVIEWER,
    E_OWN_REPORT,
    E_RESPONDED,
    E_REVIEW,
    HIDDEN,
    REVIEW_REF,
    check_categories,
    conflict,
    forbidden,
    is_admin,
    lock_user,
    not_found,
    people,
)
from src.services.review_views import build, build_one, review_row, review_select
from src.services.trade_common import _constraint, page_count, write_transaction

# A unique violation means a competing request won the race: same answer as the check.
REVIEW_GUARDS = {
    "uq_ratings_order_id_rater_id_ratee_id": E_ALREADY,
    "ux_ratings_job_rater_ratee": E_ALREADY_DELIVERY,
    "uq_review_reports_rating_reporter": E_ALREADY_REPORTED,
}


@contextmanager
def review_transaction(db: Session) -> Iterator[None]:
    try:
        with write_transaction(db):
            yield
    except IntegrityError as exc:
        detail = REVIEW_GUARDS.get(_constraint(exc) or "")
        if detail is not None:
            raise conflict(detail) from None
        raise


# ---------------------------------------------------------------------------
# order review status
# ---------------------------------------------------------------------------
def order_reviews(db: Session, me: UserModel, order_id: UUID) -> OrderReviewsOut:
    """Who the caller can review for this order, who they already reviewed, and why not."""
    ctx, my_role, found = eligibility.order_candidates(db, me.user_id, order_id)
    ratings = dict(db.execute(
        select(UserModel.user_id, UserModel.avg_rating)
        .where(UserModel.user_id.in_([c.target.ratee_id for c in found] or [me.user_id]))
    ).all())
    names = people(db, [c.target.ratee_id for c in found])
    participants = []
    for c in found:
        name, _, verified = names.get(c.target.ratee_id, ("Biponi user", None, False))
        participants.append(ParticipantOut(
            role=c.target.ratee_role, full_name=name, is_verified=verified,
            avg_rating=ratings.get(c.target.ratee_id), job_id=c.target.job_id,
            state=c.state, reason=c.reason, my_review_id=c.review_id,
        ))
    open_reasons = [c.reason for c in found if c.state in ("closed", "not_yet") and c.reason]
    return OrderReviewsOut(
        order_id=ctx.order_id,
        order_status=ctx.status,
        my_role=my_role,
        reviewable=any(c.state == "can_review" for c in found),
        reason=None if any(c.state == "can_review" for c in found) else (open_reasons[0] if open_reasons else None),
        participants=participants,
        reviews_written=sum(1 for c in found if c.state == "reviewed"),
        reviews_possible=len(found),
        categories={ratee: list(cats) for (rater, ratee), cats in CATEGORIES.items() if rater == my_role},
    )


# ---------------------------------------------------------------------------
# create
# ---------------------------------------------------------------------------
def _save_categories(db: Session, rating_id: UUID, categories: dict[str, int]) -> None:
    if categories:
        db.execute(insert(RatingCategoryScore), [
            {"rating_id": rating_id, "category": category, "score": score}
            for category, score in sorted(categories.items())
        ])


def create_review(db: Session, me: UserModel, body: CreateReviewIn) -> ReviewOut:
    with review_transaction(db):
        # Who is reviewed comes from the database; lock them, then check everything again
        # with the lock held (statuses may have changed in between).
        first = eligibility.resolve_target(db, me.user_id, body.order_id, body.ratee_role, body.job_id)
        lock_user(db, first.ratee_id)
        target = eligibility.resolve_target(db, me.user_id, body.order_id, body.ratee_role, body.job_id)
        check_categories(target.rater_role, target.ratee_role, body.categories)
        now = func.clock_timestamp()
        rating_id = db.execute(
            insert(Rating).values(
                order_id=target.order_id, job_id=target.job_id,
                rater_id=target.rater_id, rater_role=target.rater_role,
                ratee_id=target.ratee_id, ratee_role=target.ratee_role,
                score=body.score, title=body.title, comment=body.comment,
                status="published", created_at=now, updated_at=now,
            ).returning(Rating.rating_id)
        ).scalar_one()
        _save_categories(db, rating_id, body.categories)
        refresh_reputation(db, target.ratee_id)
        notify(db, [target.ratee_id], type=NotificationType.SYSTEM, title="You received a new review",
               body=f"{me.full_name} · ★ {body.score}/5", ref_type=REVIEW_REF, ref_id=rating_id)
    return build_one(db, rating_id, me)


# ---------------------------------------------------------------------------
# read
# ---------------------------------------------------------------------------
def _visible_row(db: Session, me: UserModel, rating_id: UUID):
    """A published review, or a hidden one for its author or a moderator; else 404."""
    row = review_row(db, rating_id)
    if row is None or (row.status == HIDDEN and row.rater_id != me.user_id and not is_admin(me)):
        raise not_found(E_REVIEW)
    return row


def get_review(db: Session, me: UserModel, rating_id: UUID) -> ReviewOut:
    return build(db, [_visible_row(db, me, rating_id)], me)[0]


def my_reviews(db: Session, me: UserModel, *, page: int, page_size: int) -> ReviewPage:
    """Reviews the caller wrote, newest first, including hidden ones (their author sees the
    state, never the moderator's note)."""
    base = review_select().where(Rating.rater_id == me.user_id)
    total = db.execute(select(func.count()).select_from(base.with_only_columns(Rating.rating_id).subquery())
                       ).scalar_one()
    rows = db.execute(base.order_by(Rating.created_at.desc(), Rating.rating_id)
                      .limit(page_size).offset((page - 1) * page_size)).all()
    return ReviewPage(items=build(db, rows, me), total=total, page=page, page_size=page_size,
                      pages=page_count(total, page_size))


# ---------------------------------------------------------------------------
# edit
# ---------------------------------------------------------------------------
def lock_review(db: Session, rating_id: UUID):
    db.execute(select(Rating.rating_id).where(Rating.rating_id == rating_id).with_for_update()).one()
    return review_row(db, rating_id)


def check_editable(row) -> None:
    """The reviewer may still change this review (caller has checked who they are)."""
    if row.status == HIDDEN:
        raise conflict(E_HIDDEN)
    if row.response is not None:
        raise conflict(E_RESPONDED)
    if not row.edit_open or row.rater_role is None:
        raise conflict(E_EDIT_WINDOW)


def owned_review(db: Session, me: UserModel, rating_id: UUID):
    """The caller's own review (403 for someone else's published review, 404 otherwise)."""
    row = review_row(db, rating_id)
    if row is None or (row.rater_id != me.user_id and row.status == HIDDEN):
        raise not_found(E_REVIEW)
    if row.rater_id != me.user_id:
        raise forbidden(E_ONLY_REVIEWER)
    return row


def edit_review(db: Session, me: UserModel, rating_id: UUID, body: ReviewContentIn) -> ReviewOut:
    with review_transaction(db):
        row = owned_review(db, me, rating_id)
        lock_user(db, row.ratee_id)
        row = lock_review(db, rating_id)
        check_editable(row)
        eligibility.check_still_open(db, row.order_id)
        check_categories(row.rater_role, row.ratee_role, body.categories)
        now = func.clock_timestamp()
        db.execute(
            update(Rating).where(Rating.rating_id == rating_id)
            .values(score=body.score, title=body.title, comment=body.comment, edited_at=now, updated_at=now)
            .execution_options(synchronize_session=False)
        )
        db.execute(delete(RatingCategoryScore).where(RatingCategoryScore.rating_id == rating_id))
        _save_categories(db, rating_id, body.categories)
        refresh_reputation(db, row.ratee_id)
    return build_one(db, rating_id, me)


# ---------------------------------------------------------------------------
# respond
# ---------------------------------------------------------------------------
def respond(db: Session, me: UserModel, rating_id: UUID, body: ResponseIn) -> ReviewOut:
    with review_transaction(db):
        row = _visible_row(db, me, rating_id)
        if row.ratee_id != me.user_id:
            raise forbidden(E_ONLY_REVIEWEE)
        row = lock_review(db, rating_id)
        if row.status == HIDDEN:
            raise conflict(E_HIDDEN)
        if row.response is not None:
            raise conflict(E_ALREADY_RESPONDED)
        now = func.clock_timestamp()
        db.execute(
            update(Rating).where(Rating.rating_id == rating_id, Rating.response.is_(None))
            .values(response=body.text, responded_at=now, updated_at=now)
            .execution_options(synchronize_session=False)
        )
        notify(db, [row.rater_id], type=NotificationType.SYSTEM, title="Your review received a response",
               body=me.full_name, ref_type=REVIEW_REF, ref_id=rating_id)
    return build_one(db, rating_id, me)


# ---------------------------------------------------------------------------
# report
# ---------------------------------------------------------------------------
def report_review(db: Session, me: UserModel, rating_id: UUID, body: ReportIn) -> ReportReceipt:
    with review_transaction(db):
        row = _visible_row(db, me, rating_id)
        if row.rater_id == me.user_id:
            raise forbidden(E_OWN_REPORT)
        if row.status == HIDDEN:  # only moderators reach here for a hidden review
            raise conflict(E_HIDDEN)
        existing = db.execute(
            select(ReviewReport.report_id)
            .where(ReviewReport.rating_id == rating_id, ReviewReport.reporter_id == me.user_id)
        ).scalar_one_or_none()
        if existing is not None:
            raise conflict(E_ALREADY_REPORTED)
        report = db.execute(
            insert(ReviewReport).values(rating_id=rating_id, reporter_id=me.user_id, reason=body.reason,
                                        details=body.details, status="open", created_at=func.clock_timestamp())
            .returning(ReviewReport.report_id, ReviewReport.status, ReviewReport.created_at)
        ).one()
    return ReportReceipt(report_id=report.report_id, status=report.status, created_at=report.created_at)
