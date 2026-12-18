"""The admin workspace (migration 012): dashboard, users, drivers, district coverage, listings,
orders, disputes and the audit trail.

Rules kept here:
  * Every number comes from the database rows; nothing is estimated or invented.
  * Every change an administrator makes writes a finance_audit_log row (append-only in the
    database) in the same transaction: who, what, when, why, and the state before and after.
  * Nothing is deleted. Suspending an account keeps every order, payment and review.
  * An administrator cannot suspend themselves or the last active administrator.
  * Order monitoring is read-only: an order's status, amounts and payments change only through
    their own flows (delivery, payment, refund), never by an admin edit.
  * Opening or deciding a dispute never moves money by itself: refunds stay a separate,
    explicit finance action. While a dispute is in progress the order's money is not shared
    out (settlement_services.try_allocate waits) and its reviews do not count.
"""

from __future__ import annotations

from datetime import date, timedelta
from decimal import Decimal
from typing import Any, Iterable
from uuid import UUID

from sqlalchemy import Date, String, case, cast, distinct, func, or_, select, update
from sqlalchemy.dialects.postgresql import distinct_on
from sqlalchemy.orm import Session, aliased

from src.models.buy_requests import Bid, BuyRequest
from src.models.district_agents import DistrictAgent, FarmerMessage
from src.models.models import (
    BuyerProfile,
    CodCollection,
    CommunityBadge,
    Crop,
    DeliveryHandover,
    DeliveryProgress,
    Dispute,
    District,
    DriverProfile,
    FarmerProfile,
    FinanceAuditLog,
    LedgerEntry,
    Listing,
    ListingMedia,
    Order,
    OrderPayment,
    PayoutRequest,
    Rating,
    Refund,
    ReviewReport,
    TransportJob,
    TransportJobOrder,
    Upazila,
    VerifiedBadge,
)
from src.models.models import User as UserModel
from src.schemas.admin import (
    AdminDriverRow,
    AdminListingRow,
    AdminOrderBrief,
    AdminOrderDetail,
    AdminOrderRow,
    AdminPaymentLine,
    AdminUserDetail,
    AdminUserRow,
    AuditOut,
    AgentRow,
    AttentionOut,
    CoverageOut,
    DashboardOut,
    DayPoint,
    DisputeOut,
    DistrictCoverage,
    NamedCount,
    Page,
    TimelineEvent,
)
from src.schemas.enums import (
    DriverVerificationStatus,
    ListingStatus,
    NotificationType,
    OrderStatus,
    TransportJobStatus,
    UserRole,
)
from src.services import payment_terms
from src.services.finance_common import SETTLED, ZERO, audit, money, order_charges, payments_ready, value_of
from src.services.listing_services import safe_media_url
from src.services.notification_services import notify
from src.services.trade_common import (
    conflict,
    db_clock,
    dhaka_today,
    forbidden,
    invalid,
    not_found,
    page_count,
    write_transaction,
)

E_USER = "This account was not found."
E_SELF = "You cannot suspend your own account."
E_LAST_ADMIN = "This is the last active administrator: it cannot be suspended."
E_ALREADY_SUSPENDED = "This account is already suspended."
E_NOT_SUSPENDED = "This account is not suspended."
E_VERIFY_SAME = "This account already has that verification state."
E_DRIVER = "This driver was not found."
E_DRIVER_ACTION = "This action is not possible for a driver who is {status}."
E_DRIVER_REASON = "Give a reason (at least 3 characters) for this decision."
E_DRIVER_VEHICLE = "The driver has not added their vehicle type and registration number yet."
E_AGENT = "This district agent was not found."
E_AGENT_SAME = "The agent is already {state}."
E_AGENT_DISTRICT_BUSY = ("{district} already has an active district agent. Pause that agent first, or move "
                         "this agent to a district without one.")
E_AGENT_SAME_DISTRICT = "The agent already works in this district."
E_AGENT_DISTRICT = "Choose a valid district."
E_LISTING = "This listing was not found."
E_TAKEDOWN = "Only a live listing can be taken down."
E_ORDER = "This order was not found."
E_DISPUTE = "This dispute was not found."
E_DISPUTE_PARTY = "Only the buyer, the farmer or the driver of this order can raise a dispute."
E_DISPUTE_CANCELLED = "A cancelled order cannot be disputed."
E_DISPUTE_OPEN = "You already have a dispute in progress for this order."
E_DISPUTE_CLOSED = "This dispute is already closed."
E_DISPUTE_SAME = "The dispute is already being investigated."

CHART_DAYS = 30
OPEN_DISPUTES = ("open", "investigating")
ACTIVE_JOBS = (TransportJobStatus.ASSIGNED.value, TransportJobStatus.IN_PROGRESS.value)
DELIVERED = (OrderStatus.DELIVERED.value, OrderStatus.COMPLETED.value)


# ---------------------------------------------------------------------------
# small helpers
# ---------------------------------------------------------------------------
def _count(db: Session, query) -> int:
    return int(db.execute(select(func.count()).select_from(query.subquery())).scalar_one())


def _dhaka_day(column):
    return cast(func.timezone("Asia/Dhaka", column), Date)


def _days(db: Session, column, *, where=(), amount=None) -> list[DayPoint]:
    """One point per Bangladesh calendar day of the last CHART_DAYS days (zeros included)."""
    today = dhaka_today(db)
    start = today - timedelta(days=CHART_DAYS - 1)
    day = _dhaka_day(column)
    cols = [day.label("day"), func.count().label("n")]
    if amount is not None:
        cols.append(func.coalesce(func.sum(amount), 0).label("amount"))
    rows = db.execute(select(*cols).where(column.is_not(None), day >= start, *where).group_by(day)).all()
    found = {r.day: r for r in rows}
    points = []
    for i in range(CHART_DAYS):
        d = start + timedelta(days=i)
        r = found.get(d)
        points.append(DayPoint(day=d, count=int(r.n) if r else 0,
                               amount=money(r.amount) if (r is not None and amount is not None) else ZERO))
    return points


def _place_columns():
    return (Upazila.name_en.label("upazila_en"), Upazila.name_bn.label("upazila_bn"),
            District.district_id.label("district_id"), District.name_en.label("district_en"),
            District.name_bn.label("district_bn"))


def _with_place(stmt, user_col):
    return (stmt.outerjoin(Upazila, user_col == Upazila.upazila_id)
            .outerjoin(District, Upazila.district_id == District.district_id))


def _audit_rows(db: Session, *, target_id: UUID | None = None, target_type: str | None = None,
                action: str | None = None, page: int = 1, page_size: int = 20) -> Page[AuditOut]:
    query = select(FinanceAuditLog, UserModel.full_name).join(UserModel, UserModel.user_id == FinanceAuditLog.actor_id)
    conditions = []
    if target_id is not None:
        conditions.append(FinanceAuditLog.target_id == target_id)
    if target_type:
        conditions.append(FinanceAuditLog.target_type == target_type)
    if action:
        conditions.append(FinanceAuditLog.action.startswith(action, autoescape=True))
    total = db.execute(select(func.count()).select_from(FinanceAuditLog).where(*conditions)).scalar_one()
    rows = db.execute(query.where(*conditions).order_by(FinanceAuditLog.created_at.desc())
                      .limit(page_size).offset((page - 1) * page_size)).all()
    return Page[AuditOut](
        items=[AuditOut(audit_id=a.audit_id, actor_name=name, action=a.action, target_type=a.target_type,
                        target_id=a.target_id, detail=a.detail, created_at=a.created_at) for a, name in rows],
        total=total, page=page, page_size=page_size, pages=page_count(total, page_size))


def audit_trail(db: Session, *, target_type: str | None, target_id: UUID | None, action: str | None,
                page: int, page_size: int) -> Page[AuditOut]:
    return _audit_rows(db, target_id=target_id, target_type=target_type, action=action, page=page, page_size=page_size)


def _order_money(db: Session, order: Any, today: date) -> tuple[Any, list[Any], str, payment_terms.Schedule] | None:
    """Charges, payments, payment state and schedule of one order (None before migration 009)."""
    if not payments_ready(db):
        return None
    charges = order_charges(db, order)
    payments = db.execute(
        select(OrderPayment.payment_id, OrderPayment.method, OrderPayment.status, OrderPayment.amount,
               OrderPayment.provider_trx_id, OrderPayment.paid_at, OrderPayment.created_at)
        .where(OrderPayment.order_id == order.order_id).order_by(OrderPayment.created_at)
    ).all()
    return charges, payments, payment_terms.payment_state(order, charges, payments, today), \
        payment_terms.schedule(order, charges, today)


def _order_columns():
    return (Order.order_id, Order.buyer_id, Order.farmer_id, Order.status, Order.total_amount, Order.listing_id,
            Order.is_sample_order, Order.quantity_kg, Order.price_per_kg, Order.confirmed_at, Order.payment_terms,
            Order.advance_amount, Order.balance_due_date, Order.delivery_address, Order.cancellation_reason,
            Order.cancelled_at, Order.completed_at)


def outstanding(db: Session, *, limit: int = 2000, buyer_id: UUID | None = None,
                farmer_id: UUID | None = None) -> list[tuple[Any, Any, payment_terms.Schedule]]:
    """Delivered orders that still owe money, plus orders with agreed payment terms that are
    not yet fully paid (server-computed). Optionally only one buyer's or farmer's orders.

    Returns (order row, charges, schedule) for each order whose due amount is above zero.
    """
    if not payments_ready(db):
        return []
    today = dhaka_today(db)
    stmt = (
        select(*_order_columns())
        .where(Order.status.notin_((OrderStatus.CANCELLED.value,)), Order.is_sample_order.isnot(True),
               or_(Order.status.in_(DELIVERED), Order.payment_terms.in_(payment_terms.CREDIT_TERMS)))
        .order_by(Order.confirmed_at.desc()).limit(limit)
    )
    if buyer_id is not None:
        stmt = stmt.where(Order.buyer_id == buyer_id)
    if farmer_id is not None:
        stmt = stmt.where(Order.farmer_id == farmer_id)
    rows = db.execute(stmt).all()
    out = []
    for order in rows:
        charges = order_charges(db, order)
        if charges.due > ZERO:
            out.append((order, charges, payment_terms.schedule(order, charges, today)))
    return out


# ---------------------------------------------------------------------------
# dashboard
# ---------------------------------------------------------------------------
def dashboard(db: Session) -> DashboardOut:
    roles = dict(db.execute(select(UserModel.role, func.count()).group_by(UserModel.role)).all())
    users_by_role = {value_of(k): int(v) for k, v in roles.items()}
    orders = dict(db.execute(select(Order.status, func.count()).group_by(Order.status)).all())
    orders_by_status = {value_of(k): int(v) for k, v in orders.items()}
    listings = {value_of(k): int(v) for k, v in
                db.execute(select(Listing.status, func.count()).group_by(Listing.status)).all()}
    drivers = {value_of(k): int(v) for k, v in
               db.execute(select(DriverProfile.verification_status, func.count())
                          .group_by(DriverProfile.verification_status)).all()}
    agents_total = _count(db, select(DistrictAgent.agent_id))
    agents_active = _count(db, select(DistrictAgent.agent_id).where(DistrictAgent.is_active.is_(True)))
    districts_total = _count(db, select(District.district_id))
    covered = _count(db, select(DistrictAgent.district_id).where(DistrictAgent.is_active.is_(True)).distinct())

    ready = payments_ready(db)
    settled_count, settled_amount = 0, ZERO
    payments_daily: list[DayPoint] = []
    methods: list[NamedCount] = []
    collections_pending = withdrawals_pending = 0
    if ready:
        row = db.execute(select(func.count(), func.coalesce(func.sum(OrderPayment.amount), 0))
                         .where(OrderPayment.status.in_(SETTLED))).one()
        settled_count, settled_amount = int(row[0]), money(row[1])
        payments_daily = _days(db, OrderPayment.paid_at, where=(OrderPayment.status.in_(SETTLED),),
                               amount=OrderPayment.amount)
        methods = [NamedCount(name=m, count=int(n), amount=money(a)) for m, n, a in db.execute(
            select(OrderPayment.method, func.count(), func.coalesce(func.sum(OrderPayment.amount), 0))
            .where(OrderPayment.status.in_(SETTLED)).group_by(OrderPayment.method)).all()]
        collections_pending = _count(db, select(CodCollection.collection_id).where(CodCollection.status == "pending"))
        withdrawals_pending = _count(db, select(PayoutRequest.payout_id)
                                     .where(PayoutRequest.status.in_(("requested", "approved"))))
    owed = outstanding(db)
    fees_pending_orders, fees_pending_amount = 0, ZERO
    platform_collected = driver_collected = ZERO
    if ready:
        sums = db.execute(select(func.coalesce(func.sum(OrderPayment.platform_fee), 0),
                                 func.coalesce(func.sum(OrderPayment.delivery_fee), 0))
                          .where(OrderPayment.status.in_(SETTLED))).one()
        platform_collected, driver_collected = money(sums[0]), money(sums[1])
        # Confirmed orders whose buyer has not paid the confirmation fee yet (transport waits).
        waiting = db.execute(select(Order.order_id, Order.buyer_id, Order.farmer_id, Order.total_amount)
                             .where(Order.status == OrderStatus.CONFIRMED).limit(2000)).all()
        for order in waiting:
            left = order_charges(db, order, with_cod=False).confirmation_fee_left
            if left > ZERO:
                fees_pending_orders += 1
                fees_pending_amount += left
    agreed_fares = money(db.execute(select(func.coalesce(func.sum(TransportJob.agreed_fare), 0))
                                    .where(TransportJob.status.in_(("assigned", "in_progress", "completed")))).scalar_one())

    since = dhaka_today(db) - timedelta(days=CHART_DAYS - 1)
    decisions = db.execute(
        select(Listing.status, func.count()).where(Listing.reviewed_at.is_not(None),
                                                   _dhaka_day(Listing.reviewed_at) >= since)
        .group_by(Listing.status)).all()
    listing_decisions = [NamedCount(name=value_of(s), count=int(n)) for s, n in decisions]
    jobs = db.execute(select(TransportJob.status, func.count())
                      .where(TransportJob.created_at >= func.now() - timedelta(days=CHART_DAYS))
                      .group_by(TransportJob.status)).all()

    return DashboardOut(
        generated_at=db_clock(db),
        users_total=sum(users_by_role.values()), users_by_role=users_by_role,
        users_suspended=_count(db, select(UserModel.user_id).where(UserModel.account_status == "suspended")),
        users_verified=_count(db, select(UserModel.user_id).where(UserModel.is_verified.is_(True))),
        users_unverified=_count(db, select(UserModel.user_id).where(UserModel.is_verified.isnot(True))),
        agents_active=agents_active, agents_total=agents_total, districts_total=districts_total,
        districts_without_agent=max(0, districts_total - covered),
        drivers_pending=drivers.get("pending", 0), drivers_verified=drivers.get("verified", 0),
        listings_active=listings.get("active", 0), listings_pending=listings.get("pending_review", 0),
        listings_rejected=listings.get("rejected", 0),
        orders_total=sum(orders_by_status.values()), orders_by_status=orders_by_status,
        payments_settled_count=settled_count, payments_settled_amount=settled_amount,
        deliveries_active=_count(db, select(TransportJob.job_id).where(TransportJob.status.in_(ACTIVE_JOBS))),
        collections_pending=collections_pending,
        outstanding_orders=len(owed), outstanding_amount=money(sum((c.due for _, c, _ in owed), ZERO)),
        overdue_orders=sum(1 for _, _, s in owed if s.overdue),
        withdrawals_pending=withdrawals_pending,
        reviews_reported=_count(db, select(ReviewReport.report_id).where(ReviewReport.status == "open")),
        disputes_open=_count(db, select(Dispute.dispute_id).where(Dispute.status.in_(OPEN_DISPUTES))),
        confirmation_fees_pending_orders=fees_pending_orders, confirmation_fees_pending_amount=money(fees_pending_amount),
        platform_fees_collected=platform_collected,
        transport_requests_open=_count(db, select(TransportJob.job_id).where(TransportJob.status == "open")),
        deliveries_completed=_count(db, select(TransportJob.job_id).where(TransportJob.status == "completed")),
        driver_fees_collected=driver_collected, driver_fees_agreed=agreed_fares,
        agent_reviews_30d=_count(db, select(Listing.listing_id).where(
            Listing.reviewed_by_agent.is_not(None), Listing.reviewed_at.is_not(None),
            _dhaka_day(Listing.reviewed_at) >= since)),
        registrations=_days(db, UserModel.created_at),
        orders_daily=_days(db, Order.confirmed_at, amount=Order.total_amount),
        payments_daily=payments_daily, payment_methods=methods, listing_decisions=listing_decisions,
        delivery_outcomes=[NamedCount(name=value_of(s), count=int(n)) for s, n in jobs],
        refunds_pending=_refunds_pending(db, ready),
        deliveries_need_help=_deliveries_need_help(db, ready),
        agents_awaiting_sign_in=_count(db, select(DistrictAgent.agent_id).where(DistrictAgent.firebase_uid.is_(None))),
    )


REFUNDS_WAITING = ("requested", "approved", "processing", "failed")


def _refunds_pending(db: Session, ready: bool) -> int:
    if not ready:
        return 0
    return _count(db, select(Refund.refund_id).where(Refund.status.in_(REFUNDS_WAITING)))


def _deliveries_need_help(db: Session, ready: bool) -> int:
    """Deliveries stuck on a locked code: the handover code (014) or the COD code (009)."""
    from src.services.finance_common import MAX_CODE_ATTEMPTS
    from src.services.handover_services import handover_ready

    count = 0
    if handover_ready(db):
        count += _count(db, select(DeliveryHandover.job_id)
                        .join(TransportJob, TransportJob.job_id == DeliveryHandover.job_id)
                        .where(DeliveryHandover.confirmed_at.is_(None),
                               DeliveryHandover.failed_attempts >= MAX_CODE_ATTEMPTS,
                               TransportJob.status.in_(ACTIVE_JOBS)))
    if ready:
        count += _count(db, select(CodCollection.collection_id).where(
            CodCollection.status == "pending", CodCollection.code_attempts >= MAX_CODE_ATTEMPTS))
    return count


def attention(db: Session) -> AttentionOut:
    """What waits for an admin, counted cheaply (the menu polls this)."""
    ready = payments_ready(db)
    districts_total = _count(db, select(District.district_id))
    covered = _count(db, select(DistrictAgent.district_id).where(DistrictAgent.is_active.is_(True)).distinct())
    withdrawals = (_count(db, select(PayoutRequest.payout_id).where(PayoutRequest.status.in_(("requested", "approved"))))
                   if ready else 0)
    return AttentionOut(
        listings_pending=_count(db, select(Listing.listing_id).where(Listing.status == ListingStatus.PENDING_REVIEW)),
        drivers_pending=_count(db, select(DriverProfile.user_id).where(DriverProfile.verification_status == "pending")),
        disputes_open=_count(db, select(Dispute.dispute_id).where(Dispute.status.in_(OPEN_DISPUTES))),
        reviews_reported=_count(db, select(ReviewReport.report_id).where(ReviewReport.status == "open")),
        withdrawals_pending=withdrawals,
        refunds_pending=_refunds_pending(db, ready),
        deliveries_need_help=_deliveries_need_help(db, ready),
        districts_without_agent=max(0, districts_total - covered),
    )


# ---------------------------------------------------------------------------
# users
# ---------------------------------------------------------------------------
def _user_row(row) -> AdminUserRow:
    u = row[0]
    return AdminUserRow(
        user_id=u.user_id, full_name=u.full_name, phone=u.phone, role=value_of(u.role),
        account_status=u.account_status or "active", is_verified=bool(u.is_verified), avg_rating=u.avg_rating,
        district_id=row.district_id, district_en=row.district_en, district_bn=row.district_bn,
        upazila_en=row.upazila_en, upazila_bn=row.upazila_bn,
        driver_status=value_of(row.driver_status) if row.driver_status is not None else None,
        created_at=u.created_at,
    )


def list_users(db: Session, *, q: str | None, role: str | None, status: str | None, verified: bool | None,
               district_id: int | None, page: int, page_size: int) -> Page[AdminUserRow]:
    stmt = _with_place(select(UserModel, *_place_columns(), DriverProfile.verification_status.label("driver_status"))
                       .outerjoin(DriverProfile, DriverProfile.user_id == UserModel.user_id), UserModel.upazila_id)
    conditions = []
    if q:
        like = f"%{q.strip()}%"
        conditions.append(or_(UserModel.full_name.ilike(like), UserModel.phone.ilike(like)))
    if role:
        conditions.append(UserModel.role == UserRole(role))
    if status:
        conditions.append(UserModel.account_status == status)
    if verified is not None:
        conditions.append(UserModel.is_verified.is_(True) if verified else UserModel.is_verified.isnot(True))
    if district_id is not None:
        conditions.append(District.district_id == district_id)
    stmt = stmt.where(*conditions)
    total = _count(db, stmt.with_only_columns(UserModel.user_id))
    rows = db.execute(stmt.order_by(UserModel.created_at.desc(), UserModel.user_id)
                      .limit(page_size).offset((page - 1) * page_size)).all()
    return Page[AdminUserRow](items=[_user_row(r) for r in rows], total=total, page=page, page_size=page_size,
                              pages=page_count(total, page_size))


def _profile(db: Session, user: UserModel) -> dict:
    role = value_of(user.role)
    if role == UserRole.FARMER.value:
        p = db.get(FarmerProfile, user.user_id)
        return {"land_size_decimal": p.land_size_decimal, "main_crops": p.main_crops or []} if p else {}
    if role == UserRole.BUYER.value:
        p = db.get(BuyerProfile, user.user_id)
        return {"business_name": p.business_name, "buyer_type": value_of(p.buyer_type)} if p else {}
    if role == UserRole.DRIVER.value:
        p = db.get(DriverProfile, user.user_id)
        return {"vehicle_type": value_of(p.vehicle_type), "vehicle_reg_no": p.vehicle_reg_no,
                "capacity_kg": p.capacity_kg, "verification_status": value_of(p.verification_status),
                "verification_note": p.verification_note} if p else {}
    return {}


def _jsonable(data: dict) -> dict:
    return {k: (str(v) if isinstance(v, (Decimal, UUID)) else v) for k, v in data.items()}


def user_detail(db: Session, me: UserModel, user_id: UUID) -> AdminUserDetail:
    stmt = _with_place(select(UserModel, *_place_columns(), DriverProfile.verification_status.label("driver_status"))
                       .outerjoin(DriverProfile, DriverProfile.user_id == UserModel.user_id)
                       .where(UserModel.user_id == user_id), UserModel.upazila_id)
    row = db.execute(stmt).first()
    if row is None:
        raise not_found(E_USER)
    base = _user_row(row)
    user = row[0]

    def order_sum(column) -> Decimal:
        return money(db.execute(select(func.coalesce(func.sum(Order.total_amount), 0))
                                .where(column == user_id, Order.status != OrderStatus.CANCELLED.value)).scalar_one())

    owed_as_buyer = receivable = ZERO
    for order, charges, _plan in outstanding(db):
        if order.buyer_id == user_id:
            owed_as_buyer += charges.due
        if order.farmer_id == user_id:
            receivable += min(charges.due, max(ZERO, charges.subtotal - charges.paid_parts.get("subtotal", ZERO)))

    farmer, buyer = aliased(UserModel), aliased(UserModel)
    crop_en, crop_bn = _crop_columns()
    recent = db.execute(
        _crop_joins(select(Order.order_id, Order.buyer_id, Order.farmer_id, Order.total_amount, Order.status,
                           Order.confirmed_at, farmer.full_name.label("farmer_name"), buyer.full_name.label("buyer_name"),
                           crop_en, crop_bn)
                    .join(farmer, farmer.user_id == Order.farmer_id).join(buyer, buyer.user_id == Order.buyer_id))
        .where(or_(Order.buyer_id == user_id, Order.farmer_id == user_id))
        .order_by(Order.confirmed_at.desc()).limit(10)
    ).all()
    deliveries = _count(db, select(TransportJob.job_id).where(TransportJob.driver_id == user_id,
                                                              TransportJob.status == TransportJobStatus.COMPLETED.value))
    return AdminUserDetail(
        **base.model_dump(),
        suspended_at=user.suspended_at, suspension_reason=user.suspension_reason,
        preferred_language=value_of(user.preferred_language),
        profile=_jsonable(_profile(db, user)),
        orders_as_buyer=_count(db, select(Order.order_id).where(Order.buyer_id == user_id)),
        orders_as_farmer=_count(db, select(Order.order_id).where(Order.farmer_id == user_id)),
        deliveries_completed=deliveries,
        listings_total=_count(db, select(Listing.listing_id).where(Listing.farmer_id == user_id)),
        bought_amount=order_sum(Order.buyer_id), sold_amount=order_sum(Order.farmer_id),
        reviews_received=_count(db, select(Rating.rating_id).where(Rating.ratee_id == user_id,
                                                                    Rating.status == "published")),
        community_badges=list(db.execute(select(CommunityBadge.badge_type).where(
            CommunityBadge.user_id == user_id, CommunityBadge.status == "active")).scalars()),
        verified_badges=[value_of(b) for b in db.execute(select(VerifiedBadge.badge_type).where(
            VerifiedBadge.user_id == user_id)).scalars() if b is not None],
        outstanding_as_buyer=money(owed_as_buyer), receivable_as_farmer=money(receivable),
        recent_orders=[AdminOrderBrief(
            order_id=r.order_id, role="buyer" if r.buyer_id == user_id else "farmer",
            counterparty=r.farmer_name if r.buyer_id == user_id else r.buyer_name,
            crop_en=r.crop_en, crop_bn=r.crop_bn, total_amount=r.total_amount, status=value_of(r.status),
            confirmed_at=r.confirmed_at) for r in recent],
        audit=_audit_rows(db, target_id=user_id, page_size=20).items,
        is_self=user_id == me.user_id,
        is_agent=db.execute(select(DistrictAgent.agent_id).where(DistrictAgent.user_id == user_id)).first() is not None,
    )


def _lock_user(db: Session, user_id: UUID) -> UserModel:
    user = db.execute(select(UserModel).where(UserModel.user_id == user_id).with_for_update()).scalar_one_or_none()
    if user is None:
        raise not_found(E_USER)
    return user


def suspend_user(db: Session, me: UserModel, user_id: UUID, reason: str) -> AdminUserDetail:
    with write_transaction(db):
        if user_id == me.user_id:
            raise forbidden(E_SELF)
        user = _lock_user(db, user_id)
        if user.account_status == "suspended":
            raise conflict(E_ALREADY_SUSPENDED)
        if value_of(user.role) == UserRole.ADMIN.value:
            # Lock every admin row (id order) so two admins cannot suspend each other at once.
            admins = db.execute(select(UserModel.user_id, UserModel.account_status)
                                .where(UserModel.role == UserRole.ADMIN).order_by(UserModel.user_id)
                                .with_for_update()).all()
            if sum(1 for a in admins if a.account_status != "suspended" and a.user_id != user_id) < 1:
                raise conflict(E_LAST_ADMIN)
        now = db_clock(db)
        user.account_status, user.suspended_at, user.suspension_reason = "suspended", now, reason
        audit(db, me.user_id, "user.suspend", "user", user_id,
              {"reason": reason, "previous": {"account_status": "active"}, "new": {"account_status": "suspended"},
               "role": value_of(user.role)})
        notify(db, [user_id], type=NotificationType.SYSTEM, title="Your Biponi account is suspended",
               body=f"Reason: {reason}", ref_type="user", ref_id=user_id)
    return user_detail(db, me, user_id)


def reactivate_user(db: Session, me: UserModel, user_id: UUID, reason: str) -> AdminUserDetail:
    with write_transaction(db):
        user = _lock_user(db, user_id)
        if user.account_status != "suspended":
            raise conflict(E_NOT_SUSPENDED)
        previous = user.suspension_reason
        user.account_status, user.suspended_at, user.suspension_reason = "active", None, None
        audit(db, me.user_id, "user.reactivate", "user", user_id,
              {"reason": reason, "previous": {"account_status": "suspended", "suspension_reason": previous},
               "new": {"account_status": "active"}})
        notify(db, [user_id], type=NotificationType.SYSTEM, title="Your Biponi account is active again",
               body=reason, ref_type="user", ref_id=user_id)
    return user_detail(db, me, user_id)


def set_verified(db: Session, me: UserModel, user_id: UUID, verified: bool, reason: str) -> AdminUserDetail:
    """Identity verification (users.is_verified). Separate from reputation (ratings, badges)."""
    with write_transaction(db):
        user = _lock_user(db, user_id)
        if bool(user.is_verified) == verified:
            raise conflict(E_VERIFY_SAME)
        user.is_verified = verified
        # migration 017: a farmer's verification status follows (verified / suspended), with history
        from src.services.verification_services import sync_admin_verified_flag

        sync_admin_verified_flag(db, me.user_id, user, verified, reason)
        audit(db, me.user_id, "user.verify" if verified else "user.unverify", "user", user_id,
              {"reason": reason, "previous": {"is_verified": not verified}, "new": {"is_verified": verified}})
    return user_detail(db, me, user_id)


# ---------------------------------------------------------------------------
# drivers
# ---------------------------------------------------------------------------
# action -> (statuses it may start from, status it leads to, reason required)
DRIVER_TRANSITIONS: dict[str, tuple[tuple[str, ...], str, bool]] = {
    "approve": (("pending", "rejected"), "verified", False),
    "reject": (("pending",), "rejected", True),
    "suspend": (("verified", "pending"), "suspended", True),
    "restore": (("suspended",), "verified", True),
    "request_correction": (("pending", "verified", "rejected"), "pending", True),
}


def _driver_query():
    completed = func.count(distinct(case((TransportJob.status == TransportJobStatus.COMPLETED.value, TransportJob.job_id))))
    active = func.count(distinct(case((TransportJob.status.in_(ACTIVE_JOBS), TransportJob.job_id))))
    cancelled = func.count(distinct(case((TransportJob.status == TransportJobStatus.CANCELLED.value, TransportJob.job_id))))
    return (select(DriverProfile, UserModel, completed.label("completed"), active.label("active"),
                   cancelled.label("cancelled"))
            .join(UserModel, UserModel.user_id == DriverProfile.user_id)
            .outerjoin(TransportJob, TransportJob.driver_id == DriverProfile.user_id)
            .group_by(DriverProfile.user_id, UserModel.user_id))


def _driver_rows(db: Session, rows) -> list[AdminDriverRow]:
    ids = [r[0].user_id for r in rows]
    reviews = dict(db.execute(select(Rating.ratee_id, func.count()).where(Rating.ratee_id.in_(ids),
                                                                          Rating.status == "published")
                              .group_by(Rating.ratee_id)).all()) if ids else {}
    cash: dict = {}
    pending: dict = {}
    if ids and payments_ready(db):
        cash = dict(db.execute(select(LedgerEntry.user_id, func.sum(LedgerEntry.amount))
                               .where(LedgerEntry.account == "cash_held", LedgerEntry.user_id.in_(ids))
                               .group_by(LedgerEntry.user_id)).all())
        pending = dict(db.execute(select(CodCollection.collector_id, func.count())
                                  .where(CodCollection.collector_id.in_(ids), CodCollection.status == "pending")
                                  .group_by(CodCollection.collector_id)).all())
    out = []
    for r in rows:
        d, u = r[0], r[1]
        out.append(AdminDriverRow(
            user_id=u.user_id, full_name=u.full_name, phone=u.phone, account_status=u.account_status or "active",
            vehicle_type=value_of(d.vehicle_type), vehicle_reg_no=d.vehicle_reg_no, license_no=d.license_no,
            capacity_kg=d.capacity_kg, verification_status=value_of(d.verification_status),
            verification_note=d.verification_note, verified_at=d.verified_at, is_available=d.is_available,
            deliveries_completed=int(r.completed), deliveries_active=int(r.active),
            deliveries_cancelled=int(r.cancelled), avg_rating=u.avg_rating,
            reviews_received=int(reviews.get(u.user_id, 0)), cash_held=money(cash.get(u.user_id) or 0),
            collections_pending=int(pending.get(u.user_id, 0)), last_located_at=d.last_located_at,
            created_at=u.created_at,
        ))
    return out


def list_drivers(db: Session, *, status: str | None, q: str | None, page: int, page_size: int) -> Page[AdminDriverRow]:
    conditions = []
    if status:
        conditions.append(DriverProfile.verification_status == DriverVerificationStatus(status))
    if q:
        like = f"%{q.strip()}%"
        conditions.append(or_(UserModel.full_name.ilike(like), UserModel.phone.ilike(like),
                              DriverProfile.vehicle_reg_no.ilike(like)))
    total = _count(db, select(DriverProfile.user_id).join(UserModel, UserModel.user_id == DriverProfile.user_id)
                   .where(*conditions))
    rows = db.execute(_driver_query().where(*conditions)
                      .order_by(case((DriverProfile.verification_status == DriverVerificationStatus.PENDING, 0), else_=1),
                                UserModel.created_at.desc())
                      .limit(page_size).offset((page - 1) * page_size)).all()
    return Page[AdminDriverRow](items=_driver_rows(db, rows), total=total, page=page, page_size=page_size,
                                pages=page_count(total, page_size))


def driver_detail(db: Session, user_id: UUID) -> AdminDriverRow:
    rows = db.execute(_driver_query().where(DriverProfile.user_id == user_id)).all()
    if not rows:
        raise not_found(E_DRIVER)
    return _driver_rows(db, rows)[0]


def decide_driver(db: Session, me: UserModel, user_id: UUID, action: str, reason: str | None) -> AdminDriverRow:
    """Identity / vehicle verification only: ratings and badges are never touched here."""
    starts, target, needs_reason = DRIVER_TRANSITIONS[action]
    if needs_reason and (not reason or len(reason) < 3):
        raise invalid(E_DRIVER_REASON)
    with write_transaction(db):
        profile = db.execute(select(DriverProfile).where(DriverProfile.user_id == user_id).with_for_update()
                             ).scalar_one_or_none()
        if profile is None:
            raise not_found(E_DRIVER)
        current = value_of(profile.verification_status)
        if current not in starts:
            raise conflict(E_DRIVER_ACTION.format(status=current))
        if target == "verified" and (profile.vehicle_type is None or not profile.vehicle_reg_no):
            raise conflict(E_DRIVER_VEHICLE)
        previous = {"verification_status": current, "verification_note": profile.verification_note}
        now = db_clock(db)
        profile.verification_status = DriverVerificationStatus(target)
        profile.verification_note = reason if reason else None
        if target == "verified":
            profile.verified_at = now
        profile.updated_at = now
        active_jobs = _count(db, select(TransportJob.job_id).where(TransportJob.driver_id == user_id,
                                                                    TransportJob.status.in_(ACTIVE_JOBS)))
        audit(db, me.user_id, f"driver.{action}", "driver", user_id,
              {"reason": reason, "previous": previous,
               "new": {"verification_status": target, "verification_note": profile.verification_note},
               "active_jobs": active_jobs})
        titles = {
            "approve": "Your driver account is verified", "restore": "Your driver account is verified again",
            "reject": "Your driver verification was not approved", "suspend": "Your driver account is suspended",
            "request_correction": "Please correct your vehicle details",
        }
        notify(db, [user_id], type=NotificationType.SYSTEM, title=titles[action], body=reason,
               ref_type="driver", ref_id=user_id)
    return driver_detail(db, user_id)


# ---------------------------------------------------------------------------
# district coverage (read-only view over the district-agent feature, plus an audited toggle)
# ---------------------------------------------------------------------------
def coverage(db: Session) -> CoverageOut:
    pending = dict(db.execute(
        select(Upazila.district_id, func.count())
        .select_from(Listing).join(UserModel, UserModel.user_id == Listing.farmer_id)
        .join(Upazila, Upazila.upazila_id == UserModel.upazila_id)
        .where(Listing.status == ListingStatus.PENDING_REVIEW).group_by(Upazila.district_id)).all())
    farmers = dict(db.execute(
        select(Upazila.district_id, func.count()).select_from(UserModel)
        .join(Upazila, Upazila.upazila_id == UserModel.upazila_id)
        .where(UserModel.role == UserRole.FARMER).group_by(Upazila.district_id)).all())
    messages = dict(db.execute(select(FarmerMessage.district_id, func.count())
                               .where(FarmerMessage.status != "resolved").group_by(FarmerMessage.district_id)).all())
    places = db.execute(select(District.district_id, District.name_en, District.name_bn)
                        .order_by(District.name_en)).all()
    names = {p.district_id: p for p in places}
    agents = db.execute(
        select(DistrictAgent.agent_id, DistrictAgent.name, DistrictAgent.phone_number, DistrictAgent.district_id,
               DistrictAgent.is_active, DistrictAgent.firebase_uid, DistrictAgent.created_at)
        .order_by(DistrictAgent.created_at.desc(), DistrictAgent.agent_id)
    ).all()
    # Since migration 014 a district can keep former (paused) agents: show its active agent,
    # otherwise its newest one.
    shown: dict[int, Any] = {}
    for agent in agents:
        current = shown.get(agent.district_id)
        if current is None or (agent.is_active and not current.is_active):
            shown[agent.district_id] = agent
    districts = []
    for p in places:
        a = shown.get(p.district_id)
        districts.append(DistrictCoverage(
            district_id=p.district_id, name_en=p.name_en, name_bn=p.name_bn,
            agent_id=a.agent_id if a else None, agent_name=a.name if a else None,
            agent_phone=a.phone_number if a else None, agent_active=bool(a.is_active) if a else None,
            agent_awaiting_sign_in=(a.firebase_uid is None) if a else None,
            farmers=int(farmers.get(p.district_id, 0)), pending_listings=int(pending.get(p.district_id, 0)),
            open_messages=int(messages.get(p.district_id, 0))))
    uncovered = [d for d in districts if not d.agent_active]
    rows = [AgentRow(
        agent_id=a.agent_id, name=a.name, phone_number=a.phone_number, district_id=a.district_id,
        district_en=names[a.district_id].name_en if a.district_id in names else "",
        district_bn=names[a.district_id].name_bn if a.district_id in names else "",
        is_active=bool(a.is_active), awaiting_sign_in=a.firebase_uid is None, created_at=a.created_at,
    ) for a in agents]
    return CoverageOut(
        districts=districts, agents_total=len(rows), agents_active=sum(1 for a in rows if a.is_active),
        districts_without_agent=len(uncovered),
        pending_without_agent=sum(d.pending_listings for d in uncovered),
        agents=rows, agents_awaiting_sign_in=sum(1 for a in rows if a.awaiting_sign_in),
    )


def _other_active_agent(db: Session, district_id: int, agent_id: UUID) -> bool:
    return db.execute(select(DistrictAgent.agent_id).where(
        DistrictAgent.district_id == district_id, DistrictAgent.is_active.is_(True),
        DistrictAgent.agent_id != agent_id)).first() is not None


def _district_label(db: Session, district_id: int) -> str:
    name = db.execute(select(District.name_en).where(District.district_id == district_id)).scalar_one_or_none()
    return name or "This district"


def set_agent_active(db: Session, me: UserModel, agent_id: UUID, active: bool, reason: str) -> CoverageOut:
    with write_transaction(db):
        agent = db.execute(select(DistrictAgent).where(DistrictAgent.agent_id == agent_id).with_for_update()
                           ).scalar_one_or_none()
        if agent is None:
            raise not_found(E_AGENT)
        if bool(agent.is_active) == active:
            raise conflict(E_AGENT_SAME.format(state="active" if active else "inactive"))
        if active and _other_active_agent(db, agent.district_id, agent.agent_id):
            raise conflict(E_AGENT_DISTRICT_BUSY.format(district=_district_label(db, agent.district_id)))
        agent.is_active = active
        audit(db, me.user_id, "agent.activate" if active else "agent.deactivate", "district_agent", agent_id,
              {"reason": reason, "district_id": agent.district_id, "previous": {"is_active": not active},
               "new": {"is_active": active}})
    return coverage(db)


def move_agent(db: Session, me: UserModel, agent_id: UUID, district_id: int, reason: str) -> CoverageOut:
    """Give an agent another district (audited). An active agent needs a district without an
    active agent; before migration 014 the district must have no agent at all."""
    from src.services.agent_provisioning import invites_supported

    one_per_district = not invites_supported(db)
    with write_transaction(db):
        agent = db.execute(select(DistrictAgent).where(DistrictAgent.agent_id == agent_id).with_for_update()
                           ).scalar_one_or_none()
        if agent is None:
            raise not_found(E_AGENT)
        if db.get(District, district_id) is None:
            raise invalid(E_AGENT_DISTRICT)
        if agent.district_id == district_id:
            raise conflict(E_AGENT_SAME_DISTRICT)
        busy = (db.execute(select(DistrictAgent.agent_id).where(DistrictAgent.district_id == district_id)).first()
                if one_per_district or agent.is_active else None)
        if busy is not None and (one_per_district or _other_active_agent(db, district_id, agent.agent_id)):
            raise conflict(E_AGENT_DISTRICT_BUSY.format(district=_district_label(db, district_id)))
        previous = agent.district_id
        agent.district_id = district_id
        audit(db, me.user_id, "agent.move", "district_agent", agent_id,
              {"reason": reason, "previous": {"district_id": previous}, "new": {"district_id": district_id}})
    return coverage(db)


# ---------------------------------------------------------------------------
# listings
# ---------------------------------------------------------------------------
def list_listings(db: Session, *, status: str | None, q: str | None, district_id: int | None,
                  page: int, page_size: int, listing_id: UUID | None = None) -> Page[AdminListingRow]:
    covered = (select(DistrictAgent.agent_id)
               .where(DistrictAgent.district_id == District.district_id, DistrictAgent.is_active.is_(True)).exists())
    reviewer, reviewer_agent = aliased(UserModel), aliased(DistrictAgent)
    orders = (select(func.count()).where(Order.listing_id == Listing.listing_id).correlate(Listing)
              .scalar_subquery())
    stmt = _with_place(
        select(Listing, UserModel.full_name.label("farmer_name"), UserModel.is_verified.label("farmer_verified"),
               Crop.name_en.label("crop_en"), Crop.name_bn.label("crop_bn"), *_place_columns(),
               covered.label("covered"), reviewer.full_name.label("admin_name"),
               reviewer_agent.name.label("agent_name"), orders.label("orders"))
        .join(UserModel, UserModel.user_id == Listing.farmer_id).join(Crop, Crop.crop_id == Listing.crop_id)
        .outerjoin(reviewer, reviewer.user_id == Listing.reviewed_by)
        .outerjoin(reviewer_agent, reviewer_agent.agent_id == Listing.reviewed_by_agent), UserModel.upazila_id)
    conditions = []
    if status == "other":
        conditions.append(Listing.status.in_((ListingStatus.RESERVED, ListingStatus.SOLD, ListingStatus.EXPIRED,
                                              ListingStatus.CANCELLED)))
    elif status:
        conditions.append(Listing.status == ListingStatus(status))
    if q:
        like = f"%{q.strip()}%"
        conditions.append(or_(UserModel.full_name.ilike(like), Crop.name_en.ilike(like), Crop.name_bn.ilike(like)))
    if district_id is not None:
        conditions.append(District.district_id == district_id)
    if listing_id is not None:
        conditions.append(Listing.listing_id == listing_id)
    stmt = stmt.where(*conditions)
    total = _count(db, stmt.with_only_columns(Listing.listing_id))
    order = Listing.created_at.asc() if status == "pending_review" else Listing.created_at.desc()
    rows = db.execute(stmt.order_by(order, Listing.listing_id).limit(page_size).offset((page - 1) * page_size)).all()
    ids = [r.Listing.listing_id for r in rows]
    photos: dict[UUID, list[str]] = {i: [] for i in ids}
    if ids:
        for listing_id, url in db.execute(select(ListingMedia.listing_id, ListingMedia.storage_url)
                                          .where(ListingMedia.listing_id.in_(ids))
                                          .order_by(ListingMedia.position, ListingMedia.created_at)).all():
            safe = safe_media_url(url)
            if safe and len(photos[listing_id]) < 4:
                photos[listing_id].append(safe)
    items = []
    for r in rows:
        li = r.Listing
        items.append(AdminListingRow(
            listing_id=li.listing_id, status=value_of(li.status), crop_en=r.crop_en, crop_bn=r.crop_bn,
            quantity=li.quantity_kg, available=li.available_qty_kg, unit=value_of(li.selling_unit) or "kg",
            price_per_unit=li.asking_price_per_kg, description=li.description, farmer_id=li.farmer_id,
            farmer_name=r.farmer_name, farmer_verified=bool(r.farmer_verified), district_id=r.district_id,
            district_en=r.district_en, district_bn=r.district_bn, upazila_en=r.upazila_en, upazila_bn=r.upazila_bn,
            district_has_active_agent=bool(r.covered) if r.district_id is not None else False,
            reject_reason=li.reject_reason, reviewed_at=li.reviewed_at,
            reviewer=r.admin_name or r.agent_name,
            reviewer_kind="admin" if r.admin_name else ("agent" if r.agent_name else None),
            photos=photos.get(li.listing_id, []), orders=int(r.orders or 0), created_at=li.created_at,
        ))
    return Page[AdminListingRow](items=items, total=total, page=page, page_size=page_size,
                                 pages=page_count(total, page_size))


def take_down_listing(db: Session, me: UserModel, listing_id: UUID, reason: str) -> AdminListingRow:
    """Stop buyers seeing a live listing (it becomes 'rejected' with the reason; the farmer can
    correct it and send it for review again). Orders already placed are not affected."""
    with write_transaction(db):
        listing = db.execute(select(Listing).where(Listing.listing_id == listing_id).with_for_update()
                             ).scalar_one_or_none()
        if listing is None:
            raise not_found(E_LISTING)
        if value_of(listing.status) != ListingStatus.ACTIVE.value:
            raise conflict(E_TAKEDOWN)
        listing.status, listing.reject_reason = ListingStatus.REJECTED, reason
        listing.reviewed_at, listing.reviewed_by, listing.reviewed_by_agent = db_clock(db), me.user_id, None
        audit(db, me.user_id, "listing.take_down", "listing", listing_id,
              {"reason": reason, "previous": {"status": "active"}, "new": {"status": "rejected"}})
        notify(db, [listing.farmer_id], type=NotificationType.SYSTEM, title="Your listing was taken down",
               body=f"Reason: {reason}. You can correct it and send it for review again.",
               ref_type="listing", ref_id=listing_id)
    return list_listings(db, status=None, q=None, district_id=None, page=1, page_size=1,
                         listing_id=listing_id).items[0]


def record_listing_review(db: Session, listing_id: UUID, *, admin: UserModel | None, agent_id: UUID | None,
                          decision: str, reason: str | None) -> None:
    """Called by the district-agent review (Sanonda's feature) inside its transaction: remember
    who decided, and audit an administrator's decision (agents are recorded on the listing)."""
    db.execute(update(Listing).where(Listing.listing_id == listing_id).values(
        reviewed_by=admin.user_id if admin is not None else None, reviewed_by_agent=agent_id))
    if admin is not None:
        audit(db, admin.user_id, f"listing.{'approve' if decision == 'active' else 'reject'}", "listing", listing_id,
              {"reason": reason, "previous": {"status": "pending_review"}, "new": {"status": decision}})


# ---------------------------------------------------------------------------
# orders (read-only)
# ---------------------------------------------------------------------------
def _crop_columns():
    listing_crop, request_crop = aliased(Crop, name="listing_crop"), aliased(Crop, name="request_crop")
    _crop_columns.aliases = (listing_crop, request_crop)
    return (func.coalesce(listing_crop.name_en, request_crop.name_en).label("crop_en"),
            func.coalesce(listing_crop.name_bn, request_crop.name_bn).label("crop_bn"))


def _crop_joins(stmt):
    listing_crop, request_crop = _crop_columns.aliases
    return (stmt.outerjoin(Listing, Listing.listing_id == Order.listing_id)
            .outerjoin(listing_crop, listing_crop.crop_id == Listing.crop_id)
            .outerjoin(Bid, Bid.bid_id == Order.bid_id)
            .outerjoin(BuyRequest, BuyRequest.request_id == Bid.request_id)
            .outerjoin(request_crop, request_crop.crop_id == BuyRequest.crop_id))


def _orders_stmt():
    farmer, buyer, driver = aliased(UserModel), aliased(UserModel), aliased(UserModel)
    crop_en, crop_bn = _crop_columns()
    job = (select(TransportJob.job_id, TransportJob.driver_id, TransportJob.status, TransportJobOrder.order_id)
           .join(TransportJobOrder, TransportJobOrder.job_id == TransportJob.job_id)
           .where(TransportJob.status != TransportJobStatus.CANCELLED.value)
           .ext(distinct_on(TransportJobOrder.order_id))
           .order_by(TransportJobOrder.order_id, TransportJob.created_at.desc()).subquery())
    disputes = (select(func.count()).where(Dispute.order_id == Order.order_id, Dispute.status.in_(OPEN_DISPUTES))
                .correlate(Order).scalar_subquery())
    stmt = _crop_joins(
        select(*_order_columns(), Listing.selling_unit.label("unit"), crop_en, crop_bn,
               farmer.full_name.label("farmer_name"), buyer.full_name.label("buyer_name"),
               job.c.driver_id, driver.full_name.label("driver_name"), job.c.status.label("delivery_status"),
               job.c.job_id.label("delivery_job_id"),
               disputes.label("disputes_open"))
        .join(farmer, farmer.user_id == Order.farmer_id).join(buyer, buyer.user_id == Order.buyer_id))
    stmt = stmt.outerjoin(job, job.c.order_id == Order.order_id).outerjoin(driver, driver.user_id == job.c.driver_id)
    return stmt, farmer, buyer


def _order_row(db: Session, r: Any, today: date) -> tuple[AdminOrderRow, Any]:
    money_ = _order_money(db, r, today)
    if money_ is None:
        paid = due = ZERO
        state, method, plan, charges, payments = "unavailable", None, None, None, []
    else:
        charges, payments, state, plan = money_
        paid, due = charges.paid, charges.due
        settled = [p for p in payments if p.status in SETTLED or p.status in ("initiated", "verifying", "cod_pending")]
        method = settled[-1].method if settled else None
    row = AdminOrderRow(
        order_id=r.order_id, status=value_of(r.status), crop_en=r.crop_en, crop_bn=r.crop_bn,
        quantity=r.quantity_kg, unit=value_of(r.unit) or "kg", price_per_unit=r.price_per_kg,
        total_amount=r.total_amount, farmer_id=r.farmer_id, farmer_name=r.farmer_name, buyer_id=r.buyer_id,
        buyer_name=r.buyer_name, driver_id=r.driver_id, driver_name=r.driver_name,
        delivery_status=value_of(r.delivery_status) if r.delivery_status is not None else None,
        payment_terms=r.payment_terms, advance_amount=r.advance_amount, balance_due_date=r.balance_due_date,
        payment_state=state, payment_method=method, paid=paid, due=due,
        overdue=bool(plan and plan.overdue), disputes_open=int(r.disputes_open or 0), confirmed_at=r.confirmed_at,
    )
    return row, (charges, payments)


def list_orders(db: Session, *, status: str | None, q: str | None, payment: str | None, page: int,
                page_size: int) -> Page[AdminOrderRow]:
    stmt, farmer, buyer = _orders_stmt()
    conditions = []
    if status:
        conditions.append(Order.status == OrderStatus(status))
    if q:
        like = f"%{q.strip()}%"
        conditions.append(or_(farmer.full_name.ilike(like), buyer.full_name.ilike(like),
                              cast(Order.order_id, String).ilike(like)))
    if payment == "baki":
        conditions.append(Order.balance_due_date.is_not(None))
    elif payment == "disputed":
        conditions.append(Order.order_id.in_(select(Dispute.order_id).where(Dispute.status.in_(OPEN_DISPUTES))))
    stmt = stmt.where(*conditions)
    total = _count(db, stmt.with_only_columns(Order.order_id))
    rows = db.execute(stmt.order_by(Order.confirmed_at.desc(), Order.order_id)
                      .limit(page_size).offset((page - 1) * page_size)).all()
    today = dhaka_today(db)
    return Page[AdminOrderRow](items=[_order_row(db, r, today)[0] for r in rows], total=total, page=page,
                               page_size=page_size, pages=page_count(total, page_size))


def _timeline(db: Session, order: Any, payments: list[Any], disputes: list[DisputeOut]) -> list[TimelineEvent]:
    events: list[TimelineEvent] = []
    if order.confirmed_at:
        events.append(TimelineEvent(at=order.confirmed_at, kind="order", label="Order confirmed"))
    for p in payments:
        events.append(TimelineEvent(at=p.created_at, kind="payment",
                                    label=f"{'bKash' if p.method == 'bkash' else 'Cash on delivery'} payment started",
                                    detail=f"৳{money(p.amount):,.2f}"))
        if p.paid_at:
            events.append(TimelineEvent(at=p.paid_at, kind="payment",
                                        label="Payment received" if p.method == "bkash" else "Cash collected",
                                        detail=f"৳{money(p.amount):,.2f}"))
    jobs = db.execute(
        select(TransportJob.job_id, TransportJob.created_at, TransportJob.assigned_at, TransportJob.started_at,
               TransportJob.completed_at, TransportJob.cancelled_at)
        .join(TransportJobOrder, TransportJobOrder.job_id == TransportJob.job_id)
        .where(TransportJobOrder.order_id == order.order_id)).all()
    for j in jobs:
        for at, label in ((j.created_at, "Transport requested"), (j.assigned_at, "Driver assigned"),
                          (j.started_at, "Delivery started"), (j.completed_at, "Delivery completed"),
                          (j.cancelled_at, "Transport cancelled")):
            if at:
                events.append(TimelineEvent(at=at, kind="delivery", label=label))
        for p in db.execute(select(DeliveryProgress.reported_at, DeliveryProgress.progress_pct, DeliveryProgress.note)
                            .where(DeliveryProgress.job_id == j.job_id)).all():
            if p.reported_at:
                events.append(TimelineEvent(at=p.reported_at, kind="delivery",
                                            label=_MILESTONE_LABELS.get(p.progress_pct, f"Delivery {p.progress_pct}%"),
                                            detail=p.note))
        handover = _handover_of(db, j.job_id)
        if handover is not None and handover.confirmed_at:
            events.append(TimelineEvent(at=handover.confirmed_at, kind="delivery", label="Handover confirmed",
                                        detail=_HANDOVER_METHODS.get(handover.method)))
    if payments_ready(db):
        for r in db.execute(select(Refund.created_at, Refund.status, Refund.amount, Refund.completed_at)
                            .where(Refund.order_id == order.order_id)).all():
            events.append(TimelineEvent(at=r.created_at, kind="refund", label=f"Refund {r.status}",
                                        detail=f"৳{money(r.amount):,.2f}"))
    for d in disputes:
        if d.created_at:
            events.append(TimelineEvent(at=d.created_at, kind="dispute", label=f"Dispute raised ({d.reason})",
                                        detail=d.raised_by_name))
        if d.resolved_at:
            events.append(TimelineEvent(at=d.resolved_at, kind="dispute", label=f"Dispute {d.status}",
                                        detail=d.resolution))
    if order.cancelled_at:
        events.append(TimelineEvent(at=order.cancelled_at, kind="order", label="Order cancelled",
                                    detail=order.cancellation_reason))
    if order.completed_at:
        events.append(TimelineEvent(at=order.completed_at, kind="order", label="Order completed"))
    return sorted(events, key=lambda e: e.at)


_MILESTONE_LABELS = {0: "Driver assigned (milestone)", 10: "Arrived at pickup", 25: "Harvest picked up",
                     50: "Heading to buyer", 75: "Arrived at destination", 100: "Delivered"}
_HANDOVER_METHODS = {"code": "Driver entered the buyer's handover code", "buyer": "Buyer confirmed receipt in the app",
                     "cash": "Cash on delivery collected with the buyer's code"}


def no_delivery_to_stop():
    return conflict("This order has no delivery with an assigned driver to stop.")


def _handover_of(db: Session, job_id: UUID) -> Any:
    from src.services.handover_services import handover_ready

    if not handover_ready(db):
        return None
    return db.execute(select(DeliveryHandover.confirmed_at, DeliveryHandover.method)
                      .where(DeliveryHandover.job_id == job_id)).one_or_none()


def order_detail(db: Session, order_id: UUID) -> AdminOrderDetail:
    stmt, _f, _b = _orders_stmt()
    r = db.execute(stmt.where(Order.order_id == order_id)).first()
    if r is None:
        raise not_found(E_ORDER)
    today = dhaka_today(db)
    row, (charges, payments) = _order_row(db, r, today)
    disputes = order_disputes(db, order_id)
    return AdminOrderDetail(
        **row.model_dump(),
        subtotal=charges.subtotal if charges else money(r.total_amount),
        delivery_fee=charges.delivery_fee if charges else ZERO,
        platform_fee=charges.platform_fee if charges else ZERO, cod_fee=charges.cod_fee if charges else ZERO,
        total_due=charges.total if charges else money(r.total_amount),
        refunded=charges.refunded if charges else ZERO,
        delivery_address=r.delivery_address, cancellation_reason=r.cancellation_reason,
        payments=[AdminPaymentLine(payment_id=p.payment_id, method=p.method, status=p.status, amount=p.amount,
                                   provider_trx_id=p.provider_trx_id, paid_at=p.paid_at, created_at=p.created_at)
                  for p in payments],
        timeline=_timeline(db, r, payments, disputes), disputes=disputes,
        delivery_job_id=r.delivery_job_id,
        delivery_can_stop=value_of(r.delivery_status) in ("assigned", "in_progress") if r.delivery_status else False,
    )


# ---------------------------------------------------------------------------
# disputes
# ---------------------------------------------------------------------------
def _dispute_stmt():
    raiser, resolver, farmer, buyer = aliased(UserModel), aliased(UserModel), aliased(UserModel), aliased(UserModel)
    crop_en, crop_bn = _crop_columns()
    return _crop_joins(
        select(Dispute, raiser.full_name.label("raiser_name"), raiser.role.label("raiser_role"),
               resolver.full_name.label("resolver_name"), farmer.full_name.label("farmer_name"),
               buyer.full_name.label("buyer_name"), Order.total_amount, crop_en, crop_bn)
        .select_from(Dispute).join(Order, Order.order_id == Dispute.order_id)
        .join(raiser, raiser.user_id == Dispute.raised_by).outerjoin(resolver, resolver.user_id == Dispute.resolved_by)
        .join(farmer, farmer.user_id == Order.farmer_id).join(buyer, buyer.user_id == Order.buyer_id))


def _dispute_out(r) -> DisputeOut:
    d = r.Dispute
    return DisputeOut(
        dispute_id=d.dispute_id, order_id=d.order_id, raised_by=d.raised_by, raised_by_name=r.raiser_name,
        raised_by_role=value_of(r.raiser_role), reason=value_of(d.reason) or "other", description=d.description,
        status=value_of(d.status) or "open", admin_note=d.admin_note, resolution=d.resolution,
        resolved_by_name=r.resolver_name, created_at=d.created_at, updated_at=d.updated_at,
        resolved_at=d.resolved_at, crop_en=r.crop_en, crop_bn=r.crop_bn, farmer_name=r.farmer_name,
        buyer_name=r.buyer_name, order_total=r.total_amount,
    )


def order_disputes(db: Session, order_id: UUID) -> list[DisputeOut]:
    rows = db.execute(_dispute_stmt().where(Dispute.order_id == order_id).order_by(Dispute.created_at.desc())).all()
    return [_dispute_out(r) for r in rows]


def list_disputes(db: Session, *, status: str | None, page: int, page_size: int) -> Page[DisputeOut]:
    conditions = []
    if status == "active":
        conditions.append(Dispute.status.in_(OPEN_DISPUTES))
    elif status:
        conditions.append(Dispute.status == status)
    total = db.execute(select(func.count()).select_from(Dispute).where(*conditions)).scalar_one()
    rows = db.execute(_dispute_stmt().where(*conditions).order_by(Dispute.created_at.desc())
                      .limit(page_size).offset((page - 1) * page_size)).all()
    return Page[DisputeOut](items=[_dispute_out(r) for r in rows], total=total, page=page, page_size=page_size,
                            pages=page_count(total, page_size))


def _order_parties(db: Session, order_id: UUID) -> tuple[Any, set[UUID]]:
    order = db.execute(select(Order.order_id, Order.buyer_id, Order.farmer_id, Order.status)
                       .where(Order.order_id == order_id)).one_or_none()
    if order is None:
        raise not_found(E_ORDER)
    drivers = set(db.execute(
        select(TransportJob.driver_id).join(TransportJobOrder, TransportJobOrder.job_id == TransportJob.job_id)
        .where(TransportJobOrder.order_id == order_id, TransportJob.driver_id.is_not(None))).scalars())
    return order, {order.buyer_id, order.farmer_id, *drivers}


def my_order_disputes(db: Session, me: UserModel, order_id: UUID) -> list[DisputeOut]:
    _order, parties = _order_parties(db, order_id)
    if me.user_id not in parties:
        raise not_found(E_ORDER)
    return order_disputes(db, order_id)


def _after_dispute_change(db: Session, order_id: UUID) -> None:
    """Reviews of a disputed order stop (or start again) counting; when the last dispute
    closes, a delivered and fully paid order's money can be shared out."""
    from src.services.reputation_services import sync_order_reputation

    sync_order_reputation(db, order_id)


def raise_dispute(db: Session, me: UserModel, order_id: UUID, reason: str, description: str) -> list[DisputeOut]:
    with write_transaction(db):
        order, parties = _order_parties(db, order_id)
        if me.user_id not in parties:
            raise forbidden(E_DISPUTE_PARTY)
        if value_of(order.status) == OrderStatus.CANCELLED.value:
            raise conflict(E_DISPUTE_CANCELLED)
        db.execute(select(Order.order_id).where(Order.order_id == order_id).with_for_update())
        if db.execute(select(Dispute.dispute_id).where(Dispute.order_id == order_id, Dispute.raised_by == me.user_id,
                                                       Dispute.status.in_(OPEN_DISPUTES))).first():
            raise conflict(E_DISPUTE_OPEN)
        dispute_id = db.execute(Dispute.__table__.insert().values(
            order_id=order_id, raised_by=me.user_id, reason=reason, description=description, status="open",
            created_at=func.clock_timestamp(), updated_at=func.clock_timestamp()).returning(Dispute.dispute_id)
        ).scalar_one()
        _after_dispute_change(db, order_id)
        others = [p for p in parties if p != me.user_id] + list(_admin_ids(db))
        notify(db, others, type=NotificationType.DISPUTE, title="A dispute was raised on an order",
               body=description[:200], ref_type="order", ref_id=order_id, exclude=me.user_id)
        audit_dispute = dispute_id  # raised by a participant: recorded in disputes itself
        del audit_dispute
    return order_disputes(db, order_id)


def _admin_ids(db: Session) -> Iterable[UUID]:
    return db.execute(select(UserModel.user_id).where(UserModel.role == UserRole.ADMIN,
                                                      UserModel.account_status == "active")).scalars()


def decide_dispute(db: Session, me: UserModel, dispute_id: UUID, status: str, note: str) -> DisputeOut:
    with write_transaction(db):
        dispute = db.execute(select(Dispute).where(Dispute.dispute_id == dispute_id).with_for_update()
                             ).scalar_one_or_none()
        if dispute is None:
            raise not_found(E_DISPUTE)
        current = value_of(dispute.status) or "open"
        if current not in OPEN_DISPUTES:
            raise conflict(E_DISPUTE_CLOSED)
        if status == "investigating" and current == "investigating":
            raise conflict(E_DISPUTE_SAME)
        now = db_clock(db)
        previous = {"status": current, "admin_note": dispute.admin_note}
        dispute.status = status
        dispute.admin_note = note
        dispute.updated_at = now
        if status in ("resolved", "rejected"):
            dispute.resolution, dispute.resolved_at, dispute.resolved_by = note, now, me.user_id
        db.flush()  # the checks below (reviews, settlement) read the dispute's new status
        audit(db, me.user_id, f"dispute.{status}", "dispute", dispute_id,
              {"order_id": dispute.order_id, "note": note, "previous": previous, "new": {"status": status}})
        _after_dispute_change(db, dispute.order_id)
        order, parties = _order_parties(db, dispute.order_id)
        notify(db, parties, type=NotificationType.DISPUTE,
               title={"investigating": "Biponi is looking into the dispute", "resolved": "The dispute is resolved",
                      "rejected": "The dispute was closed"}[status], body=note, ref_type="order",
               ref_id=dispute.order_id, exclude=me.user_id)
        order_id = dispute.order_id
        if status in ("resolved", "rejected") and payments_ready(db):
            # The money of a delivered, fully paid order was waiting for the dispute; it is shared
            # out now only if no other dispute is still in progress (try_allocate checks).
            from src.services import settlement_services

            settlement_services.try_allocate(db, order_id)
    rows = db.execute(_dispute_stmt().where(Dispute.dispute_id == dispute_id)).all()
    return _dispute_out(rows[0])


def has_active_dispute(db: Session, order_id: UUID) -> bool:
    return db.execute(select(Dispute.dispute_id).where(Dispute.order_id == order_id,
                                                       Dispute.status.in_(OPEN_DISPUTES))).first() is not None



def order_names(db: Session, order_ids: list[UUID]) -> dict[UUID, Any]:
    """Crop (from the listing or the buy request) and party names for a set of orders."""
    if not order_ids:
        return {}
    farmer, buyer = aliased(UserModel), aliased(UserModel)
    crop_en, crop_bn = _crop_columns()
    stmt = _crop_joins(
        select(Order.order_id, crop_en, crop_bn, farmer.full_name.label("farmer_name"),
               buyer.full_name.label("buyer_name"))
        .join(farmer, farmer.user_id == Order.farmer_id).join(buyer, buyer.user_id == Order.buyer_id))
    return {r.order_id: r for r in db.execute(stmt.where(Order.order_id.in_(order_ids))).all()}
