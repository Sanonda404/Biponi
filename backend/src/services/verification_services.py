"""Individual farmers and registered farms, verified by their district agent (migration 017).

Rules kept here (the routers only translate HTTP):

* Who reviews: the agent of the account's district (users.upazila_id, or the union's upazila),
  unless an admin handed the review to another district (farmer_profiles.review_district_id).
  An agent can see and decide only applications of that district: every query filters by it
  and every decision checks it again on the locked row (403 otherwise).
* States: pending -> under_review -> verified | rejected | info_required; the applicant answers
  info_required or rejected by correcting and resubmitting (-> pending). Admins can also
  suspend a verified account's verification and reinstate it, and override any decision.
  users.is_verified (the badge every page shows) is true exactly when the status is verified.
* Editing: the applicant may change their seller details while pending, info_required or
  rejected. Once under review or verified, the farm's identity is locked: changes go through
  the district agent (a verified farm would otherwise keep its badge for details nobody saw).
* History: every submission and decision is a verification_events row (append-only). The
  agents' internal notes are never shown to the applicant.
* Registration numbers are recorded as given; Biponi never presents them as confirmed by the
  issuing office. An expired one is flagged to the agent; it does not change the status by
  itself (a person decides).
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime, timezone
from typing import Any, Iterable
from uuid import UUID

from sqlalchemy import case, func, insert, or_, select
from sqlalchemy.orm import Session, aliased

from src.models.district_agents import DistrictAgent
from src.models.models import District, FarmerProfile, Listing, Order, Union, Upazila
from src.models.models import User as UserModel
from src.models.verification import FarmRegistration, VerificationDocument, VerificationEvent
from src.schemas.enums import NotificationType, UserRole
from src.schemas.verification import (
    STATUSES,
    ApplicationDetail,
    ApplicationPage,
    ApplicationSummary,
    DecisionIn,
    DistrictStat,
    DocumentOut,
    EventOut,
    FarmDetailsIn,
    MyVerification,
    PlaceOut,
    RegistrationIn,
    RegistrationOut,
    SellerApplicationIn,
    VerificationStats,
    allowed_kinds,
)
from src.services import media_storage
from src.services.finance_common import audit
from src.services.notification_services import notify
from src.services.review_common import conflict, forbidden, invalid, not_found
from src.services.trade_common import write_transaction

MAX_DOCUMENTS = 12
EDITABLE = ("pending", "info_required", "rejected")
REF = "verification"

E_NOT_FARMER = "Only farmer accounts have a seller verification."
E_NOT_FOUND = "This application was not found."
E_OTHER_DISTRICT = "This application belongs to another district."
E_LOCKED = ("Your details are being reviewed or are already verified, so they cannot be changed here. "
            "Ask your district agent to update them.")
E_MESSAGE_NEEDED = "Write a message to the applicant explaining why."
E_TRANSITION = "This application is {status}; that action is not possible now."
E_RESUBMIT = "Only an application that was rejected or needs more information can be resubmitted."
E_DOCUMENTS_FULL = f"You can upload at most {MAX_DOCUMENTS} documents and photos."
E_DOCUMENT = "This document was not found."
E_ALREADY_FARM = "This account is already a registered farm."
E_UPGRADE_REVIEW = "Your details are being reviewed. Wait for the agent's decision before changing to a farm."
E_DISTRICT = "This district was not found."
E_REGISTRATION = "This registration was not found on your account."

# who may do what, from which status
AGENT_TRANSITIONS: dict[str, tuple[tuple[str, ...], str]] = {
    "start_review": (("pending",), "under_review"),
    "request_info": (("pending", "under_review"), "info_required"),
    "approve": (("pending", "under_review", "info_required"), "verified"),
    "reject": (("pending", "under_review", "info_required"), "rejected"),
}
ADMIN_TRANSITIONS: dict[str, tuple[tuple[str, ...], str]] = {
    "start_review": (("pending",), "under_review"),
    "request_info": (("pending", "under_review", "rejected"), "info_required"),
    # admins may override: approve or reject from any state but the same one
    "approve": (("pending", "under_review", "info_required", "rejected", "suspended"), "verified"),
    "reject": (("pending", "under_review", "info_required", "verified", "suspended"), "rejected"),
    "suspend": (("verified",), "suspended"),
    "reinstate": (("suspended",), "verified"),
}
NEEDS_MESSAGE = ("request_info", "reject", "suspend")
EVENT_OF = {"start_review": "review_started", "request_info": "info_requested", "approve": "approved",
            "reject": "rejected", "suspend": "suspended", "reinstate": "reinstated"}
NOTICE = {
    "info_requested": ("Your district agent needs more information", None),
    "approved": ("Your Biponi account is verified", None),
    "rejected": ("Your verification was not approved", None),
    "suspended": ("Your verification badge has been suspended", None),
    "reinstated": ("Your verification badge is active again", None),
}


def _now() -> datetime:
    return datetime.now(timezone.utc)


# ---------------------------------------------------------------------------
# districts and rows
# ---------------------------------------------------------------------------
_home_upazila = aliased(Upazila)
_union_upazila = aliased(Upazila)


def _home_district_column():
    """The account's district: its upazila's, or its union's upazila's."""
    return func.coalesce(_home_upazila.district_id, _union_upazila.district_id)


def _base_query(*columns):
    home = _home_district_column()
    reviewing = func.coalesce(FarmerProfile.review_district_id, home)
    return (
        select(*columns)
        .select_from(UserModel)
        .outerjoin(FarmerProfile, FarmerProfile.user_id == UserModel.user_id)
        .outerjoin(Union, Union.union_id == UserModel.union_id)
        .outerjoin(_home_upazila, _home_upazila.upazila_id == UserModel.upazila_id)
        .outerjoin(_union_upazila, _union_upazila.upazila_id == Union.upazila_id)
        .where(UserModel.role == UserRole.FARMER)
    ), home, reviewing


def _status_expr():
    """Status for farmers without a profile row (older accounts): from is_verified."""
    return func.coalesce(
        FarmerProfile.verification_status,
        case((UserModel.is_verified.is_(True), "verified"), else_="pending"),
    )


def _home_district(db: Session, user: UserModel) -> int | None:
    if user.upazila_id is not None:
        return db.scalar(select(Upazila.district_id).where(Upazila.upazila_id == user.upazila_id))
    if user.union_id is not None:
        return db.scalar(select(Upazila.district_id).join(Union, Union.upazila_id == Upazila.upazila_id)
                         .where(Union.union_id == user.union_id))
    return None


def reviewing_district(db: Session, user: UserModel, profile: FarmerProfile) -> int | None:
    return profile.review_district_id or _home_district(db, user)


def _lock(db: Session, user_id: UUID) -> tuple[UserModel, FarmerProfile]:
    """The farmer and their profile, locked for a decision; the profile is created for an older
    account that never had one (status from is_verified)."""
    user = db.execute(select(UserModel).where(UserModel.user_id == user_id).with_for_update()).scalar_one_or_none()
    if user is None or _role(user) != "farmer":
        raise not_found(E_NOT_FOUND)
    profile = db.execute(select(FarmerProfile).where(FarmerProfile.user_id == user_id).with_for_update()).scalar_one_or_none()
    if profile is None:
        profile = FarmerProfile(user_id=user_id, seller_type="individual",
                                verification_status="verified" if user.is_verified else "pending")
        db.add(profile)
        db.flush()
    return user, profile


def _role(user: UserModel) -> str:
    return getattr(user.role, "value", user.role)


def _event(db: Session, user_id: UUID, action: str, *, from_status: str | None, to_status: str | None,
           actor_role: str, actor_user_id: UUID | None = None, actor_agent_id: UUID | None = None,
           message: str | None = None, note: str | None = None) -> None:
    db.execute(insert(VerificationEvent).values(
        user_id=user_id, action=action, from_status=from_status, to_status=to_status, actor_role=actor_role,
        actor_user_id=actor_user_id, actor_agent_id=actor_agent_id, message=message, note=note,
    ))


def _set_status(user: UserModel, profile: FarmerProfile, new_status: str, message: str | None) -> None:
    profile.verification_status = new_status
    profile.verification_message = message
    profile.verification_updated_at = _now()
    user.is_verified = new_status == "verified"


# ---------------------------------------------------------------------------
# registration (called inside register_user's transaction)
# ---------------------------------------------------------------------------
def apply_registration(db: Session, user: UserModel, profile: FarmerProfile, seller: SellerApplicationIn) -> None:
    """Seller type, farm details and registration numbers of a new farmer; status pending."""
    _write_seller(profile, seller.seller_type, seller.farm, seller.farming_notes)
    profile.verification_status = "pending"
    profile.verification_updated_at = _now()
    user.is_verified = False
    _replace_registrations(db, user.user_id, seller.registrations)
    _event(db, user.user_id, "submitted", from_status=None, to_status="pending", actor_role="applicant",
           actor_user_id=user.user_id)


def _write_seller(profile: FarmerProfile, seller_type: str, farm: FarmDetailsIn | None, notes: str | None) -> None:
    profile.seller_type = seller_type
    profile.farming_notes = notes
    if farm is None:
        profile.farm_name = profile.farm_type = profile.farm_type_other = None
        profile.farm_address = profile.representative_title = None
        return
    profile.farm_name = farm.farm_name
    profile.farm_type = farm.farm_type
    profile.farm_type_other = farm.farm_type_other
    profile.farm_address = farm.farm_address
    profile.representative_title = farm.representative_title


def _replace_registrations(db: Session, user_id: UUID, registrations: Iterable[RegistrationIn]) -> None:
    """Keep rows whose (kind, number) is unchanged (documents stay linked); replace the rest."""
    wanted = {(r.kind, r.number): r for r in registrations}
    existing = db.execute(select(FarmRegistration).where(FarmRegistration.user_id == user_id)).scalars().all()
    for row in existing:
        new = wanted.pop((row.kind, row.number), None)
        if new is None:
            db.delete(row)
        else:
            row.issuing_authority, row.issued_on, row.expires_on = new.issuing_authority, new.issued_on, new.expires_on
    for reg in wanted.values():
        db.add(FarmRegistration(user_id=user_id, kind=reg.kind, number=reg.number,
                                issuing_authority=reg.issuing_authority, issued_on=reg.issued_on,
                                expires_on=reg.expires_on))
    db.flush()


# ---------------------------------------------------------------------------
# the applicant
# ---------------------------------------------------------------------------
def _require_farmer(user: UserModel) -> None:
    if _role(user) != "farmer":
        raise forbidden(E_NOT_FARMER)


def my_verification(db: Session, user: UserModel) -> MyVerification:
    _require_farmer(user)
    profile = db.get(FarmerProfile, user.user_id)
    status = profile.verification_status if profile else ("verified" if user.is_verified else "pending")
    seller_type = profile.seller_type if profile else "individual"
    return MyVerification(
        seller_type=seller_type,
        status=status,
        is_verified=bool(user.is_verified),
        message=profile.verification_message if profile else None,
        farm_name=profile.farm_name if profile else None,
        farm_type=profile.farm_type if profile else None,
        farm_type_other=profile.farm_type_other if profile else None,
        farm_address=profile.farm_address if profile else None,
        representative_title=profile.representative_title if profile else None,
        farming_notes=profile.farming_notes if profile else None,
        registrations=_registrations(db, user.user_id),
        documents=_documents(db, user.user_id),
        history=_history(db, user.user_id, internal=False),
        can_edit=status in EDITABLE,
        can_resubmit=status in ("info_required", "rejected"),
        can_upgrade=seller_type == "individual" and status not in ("under_review", "suspended"),
        max_documents=MAX_DOCUMENTS,
    )


def update_my_application(db: Session, user: UserModel, body: SellerApplicationIn) -> MyVerification:
    """Correct the seller details while they are not under review or verified."""
    _require_farmer(user)
    with write_transaction(db):
        user, profile = _lock(db, user.user_id)
        if profile.verification_status not in EDITABLE:
            raise conflict(E_LOCKED)
        if body.seller_type != profile.seller_type:
            raise invalid("Use 'become a registered farm' to change an individual account into a farm.")
        _write_seller(profile, body.seller_type, body.farm, body.farming_notes)
        _replace_registrations(db, user.user_id, body.registrations)
        _event(db, user.user_id, "details_changed", from_status=profile.verification_status,
               to_status=profile.verification_status, actor_role="applicant", actor_user_id=user.user_id)
    return my_verification(db, user)


def resubmit(db: Session, user: UserModel) -> MyVerification:
    _require_farmer(user)
    with write_transaction(db):
        user, profile = _lock(db, user.user_id)
        before = profile.verification_status
        if before not in ("info_required", "rejected"):
            raise conflict(E_RESUBMIT)
        _set_status(user, profile, "pending", None)
        _event(db, user.user_id, "resubmitted", from_status=before, to_status="pending", actor_role="applicant",
               actor_user_id=user.user_id)
    return my_verification(db, user)


def upgrade_to_farm(db: Session, user: UserModel, farm: FarmDetailsIn, registrations: list[RegistrationIn]) -> MyVerification:
    """An individual farmer registers their farm on the same account (listings, orders and
    reviews stay). The new farm needs its own review: the status goes back to pending."""
    _require_farmer(user)
    allowed = allowed_kinds("farm", farm.farm_type)
    if any(r.kind not in allowed for r in registrations):
        raise invalid("One of these registrations does not apply to this type of farm.")
    with write_transaction(db):
        user, profile = _lock(db, user.user_id)
        if profile.seller_type == "farm":
            raise conflict(E_ALREADY_FARM)
        before = profile.verification_status
        if before in ("under_review", "suspended"):
            raise conflict(E_UPGRADE_REVIEW)
        _write_seller(profile, "farm", farm, profile.farming_notes)
        _replace_registrations(db, user.user_id, registrations)
        _set_status(user, profile, "pending", None)
        _event(db, user.user_id, "upgraded_to_farm", from_status=before, to_status="pending",
               actor_role="applicant", actor_user_id=user.user_id)
    return my_verification(db, user)


# ---------------------------------------------------------------------------
# documents
# ---------------------------------------------------------------------------
@dataclass(frozen=True)
class CheckedDocument:
    mime_type: str
    extension: str
    data: bytes


def add_document(db: Session, user: UserModel, storage: Any, checked: CheckedDocument, *, kind: str,
                 label: str | None, registration_id: UUID | None) -> MyVerification:
    _require_farmer(user)
    key = media_storage.new_document_key(checked.extension)
    with write_transaction(db):
        user, profile = _lock(db, user.user_id)
        if profile.verification_status not in EDITABLE:
            raise conflict(E_LOCKED)
        count = db.scalar(select(func.count()).select_from(VerificationDocument)
                          .where(VerificationDocument.user_id == user.user_id)) or 0
        if count >= MAX_DOCUMENTS:
            raise conflict(E_DOCUMENTS_FULL)
        if registration_id is not None and db.scalar(
                select(FarmRegistration.registration_id).where(FarmRegistration.registration_id == registration_id,
                                                               FarmRegistration.user_id == user.user_id)) is None:
            raise not_found(E_REGISTRATION)
        storage.put(key, checked.data, checked.mime_type)
        try:
            db.add(VerificationDocument(user_id=user.user_id, registration_id=registration_id, kind=kind,
                                        storage_key=key, mime_type=checked.mime_type, size_bytes=len(checked.data),
                                        label=label, uploaded_by=user.user_id))
            db.flush()
        except Exception:
            storage.delete([key])
            raise
    return my_verification(db, user)


def delete_document(db: Session, user: UserModel, storage: Any, document_id: UUID) -> MyVerification:
    _require_farmer(user)
    with write_transaction(db):
        user, profile = _lock(db, user.user_id)
        if profile.verification_status not in EDITABLE:
            raise conflict(E_LOCKED)
        doc = db.execute(select(VerificationDocument).where(VerificationDocument.document_id == document_id,
                                                            VerificationDocument.user_id == user.user_id)).scalar_one_or_none()
        if doc is None:
            raise not_found(E_DOCUMENT)
        key = doc.storage_key
        db.delete(doc)
    if storage is not None:
        storage.delete([key])
    return my_verification(db, user)


def stored_document(db: Session, document_id: UUID) -> tuple[str, str] | None:
    row = db.execute(select(VerificationDocument.storage_key, VerificationDocument.mime_type)
                     .where(VerificationDocument.document_id == document_id)).first()
    return (row.storage_key, row.mime_type) if row else None


# ---------------------------------------------------------------------------
# views shared by applicant, agent and admin
# ---------------------------------------------------------------------------
def _registrations(db: Session, user_id: UUID) -> list[RegistrationOut]:
    today = date.today()
    rows = db.execute(select(FarmRegistration).where(FarmRegistration.user_id == user_id)
                      .order_by(FarmRegistration.created_at, FarmRegistration.kind)).scalars().all()
    return [RegistrationOut(registration_id=r.registration_id, kind=r.kind, number=r.number,
                            issuing_authority=r.issuing_authority, issued_on=r.issued_on, expires_on=r.expires_on,
                            expired=bool(r.expires_on and r.expires_on < today)) for r in rows]


def _documents(db: Session, user_id: UUID) -> list[DocumentOut]:
    rows = db.execute(select(VerificationDocument).where(VerificationDocument.user_id == user_id)
                      .order_by(VerificationDocument.created_at)).scalars().all()
    out = []
    for d in rows:
        pdf = d.mime_type == "application/pdf"
        download = media_storage.signed_document_path(d.document_id, download=True)
        out.append(DocumentOut(document_id=d.document_id, kind=d.kind, label=d.label, mime_type=d.mime_type,
                               size_bytes=d.size_bytes, registration_id=d.registration_id, created_at=d.created_at,
                               url=download if pdf else media_storage.signed_document_path(d.document_id),
                               download_url=download))
    return out


def _history(db: Session, user_id: UUID, *, internal: bool) -> list[EventOut]:
    actor = aliased(UserModel)
    rows = db.execute(
        select(VerificationEvent, actor.full_name.label("user_name"), DistrictAgent.name.label("agent_name"))
        .outerjoin(actor, actor.user_id == VerificationEvent.actor_user_id)
        .outerjoin(DistrictAgent, DistrictAgent.agent_id == VerificationEvent.actor_agent_id)
        .where(VerificationEvent.user_id == user_id)
        .order_by(VerificationEvent.created_at.desc())
    ).all()
    out = []
    for row in rows:
        e = row.VerificationEvent
        if not internal and e.action == "note":
            continue
        name = row.agent_name or row.user_name
        if not internal and e.actor_role == "admin":
            name = None  # applicants see "Biponi", not a staff member's name
        out.append(EventOut(action=e.action, from_status=e.from_status, to_status=e.to_status, actor_role=e.actor_role,
                            actor_name=name, message=e.message, note=e.note if internal else None,
                            created_at=e.created_at))
    return out


def _summary_columns(home, reviewing):
    docs = (select(func.count()).select_from(VerificationDocument)
            .where(VerificationDocument.user_id == UserModel.user_id).correlate(UserModel).scalar_subquery())
    expired = (select(func.count()).select_from(FarmRegistration)
               .where(FarmRegistration.user_id == UserModel.user_id, FarmRegistration.expires_on < func.current_date())
               .correlate(UserModel).scalar_subquery())
    submitted = (select(func.max(VerificationEvent.created_at))
                 .where(VerificationEvent.user_id == UserModel.user_id,
                        VerificationEvent.action.in_(("submitted", "resubmitted", "upgraded_to_farm")))
                 .correlate(UserModel).scalar_subquery())
    home_district = aliased(District)
    review_district = aliased(District)
    return [
        UserModel.user_id, UserModel.full_name, UserModel.phone, UserModel.is_verified, UserModel.created_at,
        UserModel.preferred_language,
        func.coalesce(FarmerProfile.seller_type, "individual").label("seller_type"),
        FarmerProfile.farm_name, FarmerProfile.farm_type, _status_expr().label("status"),
        FarmerProfile.verification_updated_at, FarmerProfile.review_district_id,
        home.label("home_district_id"), reviewing.label("reviewing_district_id"),
        select(home_district.name_en).where(home_district.district_id == home).scalar_subquery().label("district_en"),
        select(home_district.name_bn).where(home_district.district_id == home).scalar_subquery().label("district_bn"),
        select(review_district.name_en).where(review_district.district_id == FarmerProfile.review_district_id)
        .scalar_subquery().label("reviewing_en"),
        func.coalesce(_home_upazila.name_en, _union_upazila.name_en).label("upazila_en"),
        func.coalesce(_home_upazila.name_bn, _union_upazila.name_bn).label("upazila_bn"),
        Union.name_en.label("union_en"), Union.name_bn.label("union_bn"),
        docs.label("documents"), expired.label("expired"), submitted.label("submitted_at"),
    ]


def _summary(row) -> ApplicationSummary:
    return ApplicationSummary(
        user_id=row.user_id, full_name=row.full_name, phone=row.phone, seller_type=row.seller_type,
        farm_name=row.farm_name, farm_type=row.farm_type, status=row.status, is_verified=bool(row.is_verified),
        place=PlaceOut(district_id=row.home_district_id, district_en=row.district_en, district_bn=row.district_bn,
                       upazila_en=row.upazila_en, upazila_bn=row.upazila_bn, union_en=row.union_en, union_bn=row.union_bn),
        review_district_id=row.review_district_id, reviewing_district_en=row.reviewing_en,
        submitted_at=row.submitted_at, updated_at=row.verification_updated_at,
        documents=row.documents or 0, expired_registrations=row.expired or 0,
    )


@dataclass
class QueueFilters:
    status: str | None = None
    seller_type: str | None = None
    farm_type: str | None = None
    district_id: int | None = None
    upazila_id: int | None = None
    q: str | None = None
    page: int = 1
    page_size: int = 20


def _queue(db: Session, filters: QueueFilters, *, only_district: int | None) -> ApplicationPage:
    stmt, home, reviewing = _base_query()
    conditions = []
    if only_district is not None:
        conditions.append(reviewing == only_district)
    elif filters.district_id is not None:
        conditions.append(or_(home == filters.district_id, reviewing == filters.district_id))
    if filters.status:
        conditions.append(_status_expr() == filters.status)
    if filters.seller_type:
        conditions.append(func.coalesce(FarmerProfile.seller_type, "individual") == filters.seller_type)
    if filters.farm_type:
        conditions.append(FarmerProfile.farm_type == filters.farm_type)
    if filters.upazila_id:
        conditions.append(func.coalesce(_home_upazila.upazila_id, _union_upazila.upazila_id) == filters.upazila_id)
    if filters.q:
        like = f"%{filters.q.strip()}%"
        conditions.append(or_(UserModel.full_name.ilike(like), FarmerProfile.farm_name.ilike(like),
                              UserModel.phone.ilike(like)))
    counted = stmt.with_only_columns(func.count(UserModel.user_id)).where(*conditions)
    total = db.scalar(counted) or 0
    order = case((_status_expr().in_(("pending", "info_required", "under_review")), 0), else_=1)
    rows = db.execute(
        stmt.with_only_columns(*_summary_columns(home, reviewing)).where(*conditions)
        .order_by(order, FarmerProfile.verification_updated_at.desc().nulls_last(), UserModel.created_at.desc())
        .limit(filters.page_size).offset((filters.page - 1) * filters.page_size)
    ).all()
    return ApplicationPage(items=[_summary(r) for r in rows], total=total, page=filters.page, page_size=filters.page_size)


def _detail(db: Session, user_id: UUID, *, only_district: int | None) -> ApplicationDetail:
    stmt, home, reviewing = _base_query()
    row = db.execute(stmt.with_only_columns(*_summary_columns(home, reviewing), FarmerProfile.land_size_decimal,
                                            FarmerProfile.main_crops, FarmerProfile.farming_notes,
                                            FarmerProfile.farm_type_other, FarmerProfile.farm_address,
                                            FarmerProfile.representative_title, FarmerProfile.verification_message)
                     .where(UserModel.user_id == user_id)).first()
    if row is None:
        raise not_found(E_NOT_FOUND)
    if only_district is not None and row.reviewing_district_id != only_district:
        raise forbidden(E_OTHER_DISTRICT)
    summary = _summary(row)
    listings = db.scalar(select(func.count()).select_from(Listing).where(Listing.farmer_id == user_id)) or 0
    orders = db.scalar(select(func.count()).select_from(Order).where(Order.farmer_id == user_id)) or 0
    return ApplicationDetail(
        **summary.model_dump(),
        preferred_language=getattr(row.preferred_language, "value", row.preferred_language),
        land_size_decimal=float(row.land_size_decimal) if row.land_size_decimal is not None else None,
        main_crops=list(row.main_crops or []), farming_notes=row.farming_notes, farm_type_other=row.farm_type_other,
        farm_address=row.farm_address, representative_title=row.representative_title,
        message=row.verification_message, registrations=_registrations(db, user_id),
        documents_list=_documents(db, user_id), history=_history(db, user_id, internal=True),
        member_since=row.created_at, listings_total=listings, orders_total=orders,
        actions=[],  # set by the caller (agent or admin)
    )


# ---------------------------------------------------------------------------
# district agents
# ---------------------------------------------------------------------------
def agent_queue(db: Session, agent: DistrictAgent, filters: QueueFilters) -> ApplicationPage:
    return _queue(db, filters, only_district=agent.district_id)


def agent_detail(db: Session, agent: DistrictAgent, user_id: UUID) -> ApplicationDetail:
    detail = _detail(db, user_id, only_district=agent.district_id)
    detail.actions = [a for a, (sources, _) in AGENT_TRANSITIONS.items() if detail.status in sources]
    return detail


def _decide(db: Session, user_id: UUID, body: DecisionIn, transitions: dict, *, actor_role: str,
            actor_user_id: UUID | None, actor_agent_id: UUID | None, only_district: int | None) -> str:
    if body.action not in transitions:
        raise forbidden("This action is for administrators only.")
    sources, target = transitions[body.action]
    if body.action in NEEDS_MESSAGE and not body.message:
        raise invalid(E_MESSAGE_NEEDED)
    with write_transaction(db):
        user, profile = _lock(db, user_id)
        if only_district is not None and reviewing_district(db, user, profile) != only_district:
            raise forbidden(E_OTHER_DISTRICT)
        before = profile.verification_status
        if before not in sources:
            raise conflict(E_TRANSITION.format(status=before.replace("_", " ")))
        _set_status(user, profile, target, body.message if body.action in NEEDS_MESSAGE else None)
        action = EVENT_OF[body.action]
        _event(db, user_id, action, from_status=before, to_status=target, actor_role=actor_role,
               actor_user_id=actor_user_id, actor_agent_id=actor_agent_id, message=body.message, note=body.note)
        if actor_role == "admin":
            audit(db, actor_user_id, f"verification.{body.action}", "user", user_id,
                  {"previous": before, "new": target, "message": body.message, "note": body.note})
        if action in NOTICE:
            notify(db, [user_id], type=NotificationType.SYSTEM, title=NOTICE[action][0], body=body.message,
                   ref_type=REF, ref_id=user_id)
    return target


def agent_decide(db: Session, agent: DistrictAgent, user_id: UUID, body: DecisionIn) -> ApplicationDetail:
    _decide(db, user_id, body, AGENT_TRANSITIONS, actor_role="agent", actor_user_id=agent.user_id,
            actor_agent_id=agent.agent_id, only_district=agent.district_id)
    return agent_detail(db, agent, user_id)


def _add_note(db: Session, user_id: UUID, note: str, *, actor_role: str, actor_user_id: UUID | None,
              actor_agent_id: UUID | None, only_district: int | None) -> None:
    with write_transaction(db):
        user, profile = _lock(db, user_id)
        if only_district is not None and reviewing_district(db, user, profile) != only_district:
            raise forbidden(E_OTHER_DISTRICT)
        _event(db, user_id, "note", from_status=profile.verification_status, to_status=profile.verification_status,
               actor_role=actor_role, actor_user_id=actor_user_id, actor_agent_id=actor_agent_id, note=note)


def agent_note(db: Session, agent: DistrictAgent, user_id: UUID, note: str) -> ApplicationDetail:
    _add_note(db, user_id, note, actor_role="agent", actor_user_id=agent.user_id, actor_agent_id=agent.agent_id,
              only_district=agent.district_id)
    return agent_detail(db, agent, user_id)


def agent_can_see_document(db: Session, agent: DistrictAgent, document_id: UUID) -> bool:
    owner = db.scalar(select(VerificationDocument.user_id).where(VerificationDocument.document_id == document_id))
    if owner is None:
        return False
    user = db.get(UserModel, owner)
    profile = db.get(FarmerProfile, owner)
    if user is None or profile is None:
        return False
    return reviewing_district(db, user, profile) == agent.district_id


# ---------------------------------------------------------------------------
# admins
# ---------------------------------------------------------------------------
def admin_queue(db: Session, filters: QueueFilters) -> ApplicationPage:
    return _queue(db, filters, only_district=None)


def admin_detail(db: Session, user_id: UUID) -> ApplicationDetail:
    detail = _detail(db, user_id, only_district=None)
    detail.actions = [a for a, (sources, _) in ADMIN_TRANSITIONS.items() if detail.status in sources]
    return detail


def admin_decide(db: Session, admin: UserModel, user_id: UUID, body: DecisionIn) -> ApplicationDetail:
    if body.action in ("approve", "reject") and not body.note and not body.message:
        raise invalid("Give a reason: an admin decision is recorded in the audit log.")
    _decide(db, user_id, body, ADMIN_TRANSITIONS, actor_role="admin", actor_user_id=admin.user_id,
            actor_agent_id=None, only_district=None)
    return admin_detail(db, user_id)


def admin_note(db: Session, admin: UserModel, user_id: UUID, note: str) -> ApplicationDetail:
    _add_note(db, user_id, note, actor_role="admin", actor_user_id=admin.user_id, actor_agent_id=None, only_district=None)
    return admin_detail(db, user_id)


def admin_reassign(db: Session, admin: UserModel, user_id: UUID, district_id: int | None, reason: str) -> ApplicationDetail:
    with write_transaction(db):
        if district_id is not None and db.get(District, district_id) is None:
            raise not_found(E_DISTRICT)
        user, profile = _lock(db, user_id)
        before = profile.review_district_id
        profile.review_district_id = district_id
        _event(db, user_id, "reassigned", from_status=profile.verification_status,
               to_status=profile.verification_status, actor_role="admin", actor_user_id=admin.user_id,
               note=f"Review district {before or 'home'} -> {district_id or 'home'}: {reason}")
        audit(db, admin.user_id, "verification.reassign", "user", user_id,
              {"previous": before, "new": district_id, "reason": reason})
    return admin_detail(db, user_id)


def sync_admin_verified_flag(db: Session, admin_id: UUID, user: UserModel, verified: bool, reason: str) -> None:
    """Admin 'verify / unverify user' (admin_services.set_verified) for a farmer: keep the
    verification status in step and record it. Runs inside the caller's transaction."""
    if _role(user) != "farmer":
        return
    _, profile = _lock(db, user.user_id)
    before = profile.verification_status
    target = "verified" if verified else "suspended"
    if before == target:
        return
    profile.verification_status = target
    profile.verification_message = None if verified else reason
    profile.verification_updated_at = _now()
    _event(db, user.user_id, "approved" if verified else "suspended", from_status=before, to_status=target,
           actor_role="admin", actor_user_id=admin_id, message=None if verified else reason, note=reason)


def sync_agent_verified(db: Session, agent: DistrictAgent, user: UserModel, profile: FarmerProfile | None) -> None:
    """The older 'verify farmer' agent action: record it as an approval."""
    if profile is None:
        _, profile = _lock(db, user.user_id)
    before = profile.verification_status
    if before == "verified":
        return
    profile.verification_status = "verified"
    profile.verification_message = None
    profile.verification_updated_at = _now()
    _event(db, user.user_id, "approved", from_status=before, to_status="verified", actor_role="agent",
           actor_user_id=agent.user_id, actor_agent_id=agent.agent_id)


def stats(db: Session) -> VerificationStats:
    stmt, home, _ = _base_query()
    status = _status_expr()
    seller = func.coalesce(FarmerProfile.seller_type, "individual")
    totals = db.execute(stmt.with_only_columns(seller.label("seller"), status.label("status"), func.count())
                        .group_by(seller, status)).all()
    by_status = {s: 0 for s in STATUSES}
    individual = farm = verified_i = verified_f = 0
    for seller_type, st, count in totals:
        by_status[st] = by_status.get(st, 0) + count
        if seller_type == "farm":
            farm += count
            verified_f += count if st == "verified" else 0
        else:
            individual += count
            verified_i += count if st == "verified" else 0
    per = db.execute(stmt.with_only_columns(
        home.label("district_id"),
        func.count().filter(status.in_(("pending", "under_review", "info_required"))).label("pending"),
        func.count().filter(status == "verified").label("verified"),
        func.count().filter(status == "rejected").label("rejected"),
    ).where(home.isnot(None)).group_by(home)).all()
    names = {d.district_id: d for d in db.execute(select(District.district_id, District.name_en, District.name_bn)).all()}
    agents = set(db.scalars(select(DistrictAgent.district_id).where(DistrictAgent.is_active.is_(True))).all())
    districts = [
        DistrictStat(district_id=r.district_id, district_en=names[r.district_id].name_en,
                     district_bn=names[r.district_id].name_bn, pending=r.pending, verified=r.verified,
                     rejected=r.rejected, has_agent=r.district_id in agents)
        for r in per if r.district_id in names
    ]
    districts.sort(key=lambda d: (-d.pending, d.district_en))
    return VerificationStats(individual_total=individual, farm_total=farm, by_status=by_status,
                             verified_individuals=verified_i, verified_farms=verified_f, districts=districts)


# ---------------------------------------------------------------------------
# seller identity on listings, negotiations and orders
# ---------------------------------------------------------------------------
INDIVIDUAL = {"seller_type": "individual", "farm_name": None, "farm_type": None}


def seller_identities(db: Session, user_ids: Iterable[UUID]) -> dict[UUID, dict]:
    """Individual farmer or registered farm (with its name and type) for each farmer."""
    ids = list(dict.fromkeys(i for i in user_ids if i is not None))
    if not ids:
        return {}
    rows = db.execute(select(FarmerProfile.user_id, FarmerProfile.seller_type, FarmerProfile.farm_name,
                             FarmerProfile.farm_type).where(FarmerProfile.user_id.in_(ids))).all()
    out = {i: dict(INDIVIDUAL) for i in ids}
    for row in rows:
        if row.seller_type == "farm":
            out[row.user_id] = {"seller_type": "farm", "farm_name": row.farm_name, "farm_type": row.farm_type}
    return out

