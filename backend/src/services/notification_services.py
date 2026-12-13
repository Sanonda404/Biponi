"""In-app notifications (the existing `notifications` table).

Rows are written inside the caller's transaction, so a notification exists exactly when the
event it describes was committed. Titles are short English phrases the frontend translates;
bodies carry the details. Only the owner of a notification can ever read or mark it.
"""

from __future__ import annotations

from typing import Iterable
from uuid import UUID

from sqlalchemy import func, insert, select, update
from sqlalchemy.orm import Session

from src.models.models import Notification
from src.schemas.enums import NotificationChannel, NotificationStatus, NotificationType
from src.schemas.transport import NotificationOut, NotificationPage
from src.services.trade_common import db_clock, not_found, page_count

E_NOTIFICATION = "This notification was not found."
TRANSPORT_REF = "transport_job"


def notify(
    db: Session,
    user_ids: Iterable[UUID | None],
    *,
    type: NotificationType,
    title: str,
    body: str | None = None,
    ref_type: str | None = TRANSPORT_REF,
    ref_id: UUID | None = None,
    exclude: UUID | None = None,
) -> int:
    """Queue one in-app notification per distinct recipient (never the actor `exclude`)."""
    recipients = [u for u in dict.fromkeys(user_ids) if u is not None and u != exclude]
    if not recipients:
        return 0
    now = db_clock(db)  # the database's clock, read once for the whole batch
    db.execute(
        insert(Notification),
        [
            {
                "user_id": user_id,
                "type": type,
                "channel": NotificationChannel.IN_APP,
                "title": title,
                "body": body,
                "ref_type": ref_type,
                "ref_id": ref_id,
                # In-app delivery is the row itself: it is "sent" once committed.
                "status": NotificationStatus.SENT,
                "sent_at": now,
            }
            for user_id in recipients
        ],
    )
    return len(recipients)


def _out(row: Notification) -> NotificationOut:
    return NotificationOut(
        notification_id=row.notification_id,
        type=getattr(row.type, "value", row.type),
        title=row.title,
        body=row.body,
        ref_type=row.ref_type,
        ref_id=row.ref_id,
        sent_at=row.sent_at,
        read_at=row.read_at,
    )


def list_notifications(db: Session, me: UUID, *, unread_only: bool, page: int, page_size: int) -> NotificationPage:
    base = select(Notification).where(Notification.user_id == me)
    if unread_only:
        base = base.where(Notification.read_at.is_(None))
    total = db.execute(select(func.count()).select_from(base.subquery())).scalar_one()
    unread = db.execute(
        select(func.count()).select_from(Notification)
        .where(Notification.user_id == me, Notification.read_at.is_(None))
    ).scalar_one()
    rows = db.execute(
        base.order_by(Notification.sent_at.desc().nulls_last(), Notification.notification_id)
        .limit(page_size).offset((page - 1) * page_size)
    ).scalars().all()
    return NotificationPage(items=[_out(r) for r in rows], total=total, unread=unread, page=page,
                            page_size=page_size, pages=page_count(total, page_size))


def mark_read(db: Session, me: UUID, notification_id: UUID) -> NotificationOut:
    """Mark one of the caller's notifications read (idempotent; someone else's answers 404)."""
    db.execute(
        update(Notification)
        .where(Notification.notification_id == notification_id, Notification.user_id == me,
               Notification.read_at.is_(None))
        .values(read_at=func.clock_timestamp(), status=NotificationStatus.READ)
        .execution_options(synchronize_session=False)
    )
    db.commit()
    row = db.execute(
        select(Notification).where(Notification.notification_id == notification_id, Notification.user_id == me)
    ).scalar_one_or_none()
    if row is None:
        raise not_found(E_NOTIFICATION)
    return _out(row)


def mark_all_read(db: Session, me: UUID) -> int:
    result = db.execute(
        update(Notification)
        .where(Notification.user_id == me, Notification.read_at.is_(None))
        .values(read_at=func.clock_timestamp(), status=NotificationStatus.READ)
        .execution_options(synchronize_session=False)
    )
    db.commit()
    return result.rowcount or 0
