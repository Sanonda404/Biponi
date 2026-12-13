"""Who may review whom: the ONE place that decides it (Milestone 7).

A review is always about a genuine transaction the server can see in the database:
  * buyer <-> farmer: both are the parties of the order; the order is delivered or
    completed, not cancelled and not under dispute;
  * buyer/farmer <-> driver: the driver was assigned to a transport job that carried the
    order and the job is completed; the review names that job. A job can carry several
    orders, so the review is unique per (job, reviewer, reviewed person): one delivery is
    one review, however many orders it carried (ux_ratings_job_rater_ratee backs this up).

Nothing the browser sends is trusted: order_id, the reviewed role and job_id only SELECT a
candidate; who the people are comes from orders, transport_job_orders and transport_jobs.
A caller who is not a participant of the order gets 404, as if it did not exist.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from src.models.models import Order, Rating, TransportJob, TransportJobOrder
from src.schemas.enums import OrderStatus, TransportJobStatus
from src.services.review_common import (
    DELIVERED,
    E_ALREADY,
    E_ALREADY_DELIVERY,
    E_CANCELLED,
    E_DELIVERY_NOT_DONE,
    E_DISPUTED,
    E_JOB,
    E_JOB_NOT_DRIVER,
    E_NOT_DELIVERED,
    E_NOT_PARTICIPANT,
    E_ORDER,
    E_SELF,
    conflict,
    invalid,
    not_found,
    order_frozen,
    value,
)


@dataclass(frozen=True)
class Job:
    job_id: UUID
    driver_id: UUID | None
    status: str


@dataclass(frozen=True)
class OrderContext:
    order_id: UUID
    buyer_id: UUID
    farmer_id: UUID
    status: str
    frozen: bool
    jobs: tuple[Job, ...]  # transport jobs that carried the order, cancelled ones left out

    def roles_of(self, user_id: UUID) -> list[str]:
        roles = []
        if user_id == self.buyer_id:
            roles.append("buyer")
        if user_id == self.farmer_id:
            roles.append("farmer")
        if any(job.driver_id == user_id for job in self.jobs):
            roles.append("driver")
        return roles


@dataclass(frozen=True)
class Target:
    """A review the caller may write: every id here comes from the database."""

    order_id: UUID
    rater_id: UUID
    rater_role: str
    ratee_id: UUID
    ratee_role: str
    job_id: UUID | None


@dataclass
class Candidate:
    """One person the caller could review for an order, and whether they can now."""

    target: Target
    state: str = "can_review"  # can_review | reviewed | not_yet | closed
    reason: str | None = None
    review_id: UUID | None = None
    job_status: str | None = None
    extra: dict[str, Any] = field(default_factory=dict)


def load_order(db: Session, order_id: UUID) -> OrderContext | None:
    row = db.execute(
        select(Order.order_id, Order.buyer_id, Order.farmer_id, Order.status,
               order_frozen(Order.order_id).label("frozen"))
        .where(Order.order_id == order_id)
    ).one_or_none()
    if row is None:
        return None
    jobs = db.execute(
        select(TransportJob.job_id, TransportJob.driver_id, TransportJob.status)
        .join(TransportJobOrder, TransportJobOrder.job_id == TransportJob.job_id)
        .where(TransportJobOrder.order_id == order_id,
               TransportJob.status != TransportJobStatus.CANCELLED.value)
        .order_by(TransportJob.created_at, TransportJob.job_id)
    ).all()
    return OrderContext(
        order_id=row.order_id, buyer_id=row.buyer_id, farmer_id=row.farmer_id, status=value(row.status),
        frozen=bool(row.frozen),
        jobs=tuple(Job(job_id=j.job_id, driver_id=j.driver_id, status=value(j.status)) for j in jobs),
    )


def participant_order(db: Session, me: UUID, order_id: UUID) -> tuple[OrderContext, str]:
    """The order and the caller's role in it; 404 for anyone who took no part."""
    ctx = load_order(db, order_id)
    roles = ctx.roles_of(me) if ctx is not None else []
    if ctx is None or not roles:
        raise not_found(E_ORDER)
    return ctx, roles[0]


def candidates(ctx: OrderContext, me: UUID, my_role: str) -> list[Candidate]:
    """Everyone the caller could review for this order, in a stable order."""
    targets: list[Target] = []

    def add(ratee_id: UUID | None, ratee_role: str, job_id: UUID | None) -> None:
        if ratee_id is not None and ratee_id != me:
            targets.append(Target(order_id=ctx.order_id, rater_id=me, rater_role=my_role,
                                  ratee_id=ratee_id, ratee_role=ratee_role, job_id=job_id))

    if my_role in ("buyer", "farmer"):
        other_role = "farmer" if my_role == "buyer" else "buyer"
        add(ctx.farmer_id if other_role == "farmer" else ctx.buyer_id, other_role, None)
        for job in ctx.jobs:
            add(job.driver_id, "driver", job.job_id)
    else:  # driver of one (or more) of the jobs that carried the order
        for job in ctx.jobs:
            if job.driver_id == me:
                add(ctx.buyer_id, "buyer", job.job_id)
                add(ctx.farmer_id, "farmer", job.job_id)
    jobs = {job.job_id: job for job in ctx.jobs}
    return [Candidate(target=t, job_status=jobs[t.job_id].status if t.job_id else None) for t in targets]


def existing_review(db: Session, target: Target) -> UUID | None:
    """The caller's review already covering this target (per delivery for driver reviews)."""
    stmt = select(Rating.rating_id).where(Rating.rater_id == target.rater_id, Rating.ratee_id == target.ratee_id)
    if target.job_id is not None:
        stmt = stmt.where(Rating.job_id == target.job_id)
    else:
        stmt = stmt.where(Rating.order_id == target.order_id, Rating.job_id.is_(None))
    return db.execute(stmt.limit(1)).scalar_one_or_none()


def _order_block(ctx: OrderContext) -> str | None:
    """Why no review can be written for this order now (None: the order allows reviews)."""
    if ctx.status == OrderStatus.CANCELLED.value:
        return E_CANCELLED
    if ctx.frozen or ctx.status == OrderStatus.DISPUTED.value:
        return E_DISPUTED
    if ctx.status not in DELIVERED:
        return E_NOT_DELIVERED
    return None


def assess(db: Session, ctx: OrderContext, candidate: Candidate) -> Candidate:
    """Set the candidate's state: can_review, reviewed, not_yet (wait) or closed (never)."""
    block = _order_block(ctx)
    if block is not None:
        candidate.state = "not_yet" if block == E_NOT_DELIVERED else "closed"
        candidate.reason = block
    elif candidate.target.job_id is not None and candidate.job_status != TransportJobStatus.COMPLETED.value:
        candidate.state, candidate.reason = "not_yet", E_DELIVERY_NOT_DONE
    review_id = existing_review(db, candidate.target)
    if review_id is not None:
        candidate.state, candidate.reason, candidate.review_id = "reviewed", None, review_id
    return candidate


def order_candidates(db: Session, me: UUID, order_id: UUID) -> tuple[OrderContext, str, list[Candidate]]:
    ctx, my_role = participant_order(db, me, order_id)
    return ctx, my_role, [assess(db, ctx, c) for c in candidates(ctx, me, my_role)]


def resolve_target(db: Session, me: UUID, order_id: UUID, ratee_role: str, job_id: UUID | None) -> Target:
    """The review the caller asks to write, checked from scratch; raises if it is not allowed."""
    ctx, my_role = participant_order(db, me, order_id)
    if ratee_role == my_role:
        raise invalid(E_SELF if my_role != "driver" else E_NOT_PARTICIPANT)
    involves_driver = "driver" in (my_role, ratee_role)
    if job_id is not None and not involves_driver:
        raise invalid(E_JOB_NOT_DRIVER)
    options = [c for c in candidates(ctx, me, my_role) if c.target.ratee_role == ratee_role]
    if involves_driver:
        if job_id is None:
            completed = [c for c in options if c.job_status == TransportJobStatus.COMPLETED.value]
            options = completed if len(completed) == 1 else ([] if completed else options[:1])
            if not options and completed:
                raise invalid(E_JOB)  # several completed deliveries: the caller must choose one
        else:
            options = [c for c in options if c.target.job_id == job_id]
            if not options:
                raise invalid(E_JOB)
    if not options:
        if ratee_role == "driver":  # no driver has carried this order
            raise conflict(_order_block(ctx) or E_DELIVERY_NOT_DONE)
        raise invalid(E_NOT_PARTICIPANT)
    candidate = assess(db, ctx, options[0])
    if candidate.target.ratee_id == me:
        raise invalid(E_SELF)
    if candidate.state == "reviewed":
        raise conflict(E_ALREADY_DELIVERY if candidate.target.job_id else E_ALREADY)
    if candidate.state != "can_review":
        raise conflict(candidate.reason or E_NOT_DELIVERED)
    return candidate.target


def check_still_open(db: Session, order_id: UUID) -> None:
    """For edits and photos: the transaction must not have become cancelled or disputed."""
    ctx = load_order(db, order_id)
    if ctx is None:
        raise not_found(E_ORDER)
    block = _order_block(ctx)
    if block is not None:
        raise conflict(block)
