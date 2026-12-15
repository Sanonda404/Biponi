"""Review moderation (Milestone 7): for accounts with the `admin` role only.

The admin role cannot be chosen at registration (schemas/user.py accepts farmer, buyer and
driver only) and cannot be changed through account settings: Biponi staff assign it in the
database. The router guards every endpoint here with require_roles(UserRole.ADMIN).

  * hide: the review leaves every public list and stops counting at once (avg_rating and
    the badge are recalculated in the same transaction); open reports on it are marked
    'actioned' with who and when;
  * restore: the review is published and counts again (recalculated the same way);
    hidden_by and hidden_reason keep the last hide decision;
  * every hide and restore also appends a row to review_moderation_events (who, what, why,
    when) in the SAME transaction, so the history and the review can never disagree. The
    table is append-only (a database trigger refuses UPDATE, DELETE and TRUNCATE);
  * dismiss: an open report is closed without changing the review.
Reports are never deleted, and a report never hides a review by itself.
"""

from __future__ import annotations

from uuid import UUID

from sqlalchemy import func, insert, select, update
from sqlalchemy.orm import Session

from src.models.models import Rating, ReviewModerationEvent, ReviewReport
from src.models.models import User as UserModel
from src.schemas.review import ModeratorReviewOut, ReportOut, ReportPage, ReportSummary
from src.services.reputation_services import refresh_reputation
from src.services.review_common import (
    E_ALREADY_HIDDEN,
    E_NOT_HIDDEN,
    E_REPORT,
    E_REPORT_CLOSED,
    E_REVIEW,
    HIDDEN,
    PUBLISHED,
    conflict,
    lock_user,
    not_found,
    people,
    reviewer,
)
from src.services.review_views import build, review_row, review_select
from src.services.trade_common import db_clock, page_count, write_transaction


def get_review(db: Session, admin: UserModel, rating_id: UUID) -> ModeratorReviewOut:
    row = review_row(db, rating_id)
    if row is None:
        raise not_found(E_REVIEW)
    return build(db, [row], admin, moderator=True)[0]


def _change(db: Session, admin: UserModel, rating_id: UUID, *, hide: bool, reason: str | None) -> ModeratorReviewOut:
    with write_transaction(db):
        row = review_row(db, rating_id)
        if row is None:
            raise not_found(E_REVIEW)
        lock_user(db, row.ratee_id)
        db.execute(select(Rating.rating_id).where(Rating.rating_id == rating_id).with_for_update()).one()
        row = review_row(db, rating_id)
        now = db_clock(db)
        if hide:
            if row.status == HIDDEN:
                raise conflict(E_ALREADY_HIDDEN)
            db.execute(update(Rating).where(Rating.rating_id == rating_id).values(
                status=HIDDEN, hidden_at=now, hidden_by=admin.user_id, hidden_reason=reason, updated_at=now))
            db.execute(update(ReviewReport).where(ReviewReport.rating_id == rating_id, ReviewReport.status == "open")
                       .values(status="actioned", resolved_at=now, resolved_by=admin.user_id))
        else:
            if row.status != HIDDEN:
                raise conflict(E_NOT_HIDDEN)
            db.execute(update(Rating).where(Rating.rating_id == rating_id).values(
                status=PUBLISHED, hidden_at=None, updated_at=now))
        db.execute(insert(ReviewModerationEvent).values(
            rating_id=rating_id, moderator_id=admin.user_id, action="hide" if hide else "restore",
            reason=reason, created_at=now))
        refresh_reputation(db, row.ratee_id)
    return get_review(db, admin, rating_id)


def hide_review(db: Session, admin: UserModel, rating_id: UUID, reason: str) -> ModeratorReviewOut:
    return _change(db, admin, rating_id, hide=True, reason=reason)


def restore_review(db: Session, admin: UserModel, rating_id: UUID, reason: str | None = None) -> ModeratorReviewOut:
    return _change(db, admin, rating_id, hide=False, reason=reason)


def _reports(db: Session, admin: UserModel, rows) -> list[ReportOut]:
    review_rows = {
        r.rating_id: r for r in db.execute(
            review_select().where(Rating.rating_id.in_([row.rating_id for row in rows] or [None]))
        ).all()
    }
    reviews = {r.review_id: r for r in build(db, list(review_rows.values()), admin, moderator=True)}
    names = people(db, [row.reporter_id for row in rows])
    return [
        ReportOut(report_id=row.report_id, reason=row.reason, details=row.details, status=row.status,
                  created_at=row.created_at, resolved_at=row.resolved_at,
                  reporter=reviewer(names.get(row.reporter_id), None), review=reviews[row.rating_id])
        for row in rows
    ]


def list_reports(db: Session, admin: UserModel, *, status: str | None, page: int, page_size: int) -> ReportPage:
    base = select(ReviewReport)
    if status is not None:
        base = base.where(ReviewReport.status == status)
    total = db.execute(select(func.count()).select_from(base.subquery())).scalar_one()
    rows = db.execute(
        base.order_by(ReviewReport.created_at, ReviewReport.report_id).limit(page_size).offset((page - 1) * page_size)
    ).scalars().all()
    return ReportPage(items=_reports(db, admin, rows), total=total, page=page, page_size=page_size,
                      pages=page_count(total, page_size))


def report_summary(db: Session) -> ReportSummary:
    counts = dict(db.execute(select(ReviewReport.status, func.count()).group_by(ReviewReport.status)).all())
    hidden = db.execute(select(func.count()).select_from(Rating).where(Rating.status == HIDDEN)).scalar_one()
    return ReportSummary(total=sum(counts.values()), open=counts.get("open", 0), actioned=counts.get("actioned", 0),
                         dismissed=counts.get("dismissed", 0), hidden_reviews=hidden)


def dismiss_report(db: Session, admin: UserModel, report_id: UUID) -> ReportOut:
    with write_transaction(db):
        changed = db.execute(
            update(ReviewReport).where(ReviewReport.report_id == report_id, ReviewReport.status == "open")
            .values(status="dismissed", resolved_at=func.clock_timestamp(), resolved_by=admin.user_id)
            .returning(ReviewReport.report_id)
        ).first()
        if changed is None:
            exists_ = db.execute(select(ReviewReport.report_id).where(ReviewReport.report_id == report_id)).first()
            raise conflict(E_REPORT_CLOSED) if exists_ else not_found(E_REPORT)
    row = db.execute(select(ReviewReport).where(ReviewReport.report_id == report_id)).scalar_one()
    return _reports(db, admin, [row])[0]
