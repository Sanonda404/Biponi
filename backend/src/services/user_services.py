import uuid
from typing import Any, Optional

from fastapi import HTTPException, status
from fastapi.exceptions import RequestValidationError
from pydantic import BaseModel, ValidationError
from sqlalchemy import or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from src.models.models import (
    BuyerProfile as BuyerProfileModel,
    DriverProfile as DriverProfileModel,
    FarmerProfile as FarmerProfileModel,
    Union as UnionModel,
    Upazila as UpazilaModel,
    User as UserModel,
    Division, District
)
from src.schemas.enums import UserRole
from src.schemas.user import (
    BuyerProfileCreate,
    BuyerProfileFields,
    DriverProfileCreate,
    DriverProfileFields,
    FarmerProfileCreate,
    FarmerProfileFields,
    FirebaseIdentity,
    ProfileFields,
    UserCreate,
    UserUpdate,
    Address
)

ProfileModel = FarmerProfileModel | BuyerProfileModel | DriverProfileModel

# One profile table per self-service role. agent/admin accounts have no profile here.
PROFILE_MODELS: dict[UserRole, type[ProfileModel]] = {
    UserRole.FARMER: FarmerProfileModel,
    UserRole.BUYER: BuyerProfileModel,
    UserRole.DRIVER: DriverProfileModel,
}
PROFILE_FIELDS: dict[UserRole, type[BaseModel]] = {
    UserRole.FARMER: FarmerProfileFields,
    UserRole.BUYER: BuyerProfileFields,
    UserRole.DRIVER: DriverProfileFields,
}
PROFILE_CREATE: dict[UserRole, type[BaseModel]] = {
    UserRole.FARMER: FarmerProfileCreate,
    UserRole.BUYER: BuyerProfileCreate,
    UserRole.DRIVER: DriverProfileCreate,
}

ALREADY_REGISTERED = "This account is already registered."
PHONE_LINKED_ELSEWHERE = (
    "This phone number is already linked to another sign-in. Please contact Biponi support."
)
DETAILS_IN_USE = "Some of these details are already registered to another account."
UNKNOWN_UNION = "Unknown union. Please choose your location again."


def _conflict(detail: str) -> HTTPException:
    return HTTPException(status_code=status.HTTP_409_CONFLICT, detail=detail)


def _user_by_uid(db: Session, uid: str) -> UserModel | None:
    return db.scalar(select(UserModel).where(UserModel.firebase_uid == uid))


def _union_exists(db: Session, union_id: int) -> bool:
    return db.scalar(select(UnionModel.union_id).where(UnionModel.union_id == union_id)) is not None

def _upazila_exists(db: Session, upazila_id: int) -> bool:
    return db.scalar(select(UpazilaModel).where(UpazilaModel.upazila_id == upazila_id)) is not None

def get_address(db: Session, upazila_id: int | None, union_id: int | None) -> Address | None:
    if union_id is None and upazila_id is None:
        return None
    row = db.execute(
        select(
            Division.name_en.label("division_en"),
            Division.name_bn.label("division_bn"),
            District.name_en.label("district_en"),
            District.name_bn.label("district_bn"),
            UpazilaModel.name_en.label("upazila_en"),
            UpazilaModel.name_bn.label("upazila_bn"),
        )
        .select_from(UpazilaModel)
        .join(District, District.district_id == UpazilaModel.district_id)
        .join(Division, Division.division_id == District.division_id)
        .where(UpazilaModel.upazila_id == upazila_id)
    ).mappings().first()

    if row is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Upazila not found.",
        )

    union_en: Optional[str] = None
    union_bn: Optional[str] = None

    if union_id is not None:
        union_row = db.execute(
            select(
                UnionModel.name_en.label("union_en"),
                UnionModel.name_bn.label("union_bn"),
            ).where(
                UnionModel.union_id == union_id,
                UnionModel.upazila_id == upazila_id,
            )
        ).mappings().first()

        if union_row is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Union not found for the specified upazila.",
            )

        union_en = union_row["union_en"]
        union_bn = union_row["union_bn"]

    return Address(
        division_en=row["division_en"],
        division_bn=row["division_bn"],
        district_en=row["district_en"],
        district_bn=row["district_bn"],
        upazila_en=row["upazila_en"],
        upazila_bn=row["upazila_bn"],
        union_en=union_en,
        union_bn=union_bn,
    )


def _sync_verified_phone(db: Session, user: UserModel, phone: str) -> None:
    """Firebase re-verified a new number for this UID: keep users.phone in step with it."""
    taken = db.scalar(
        select(UserModel.user_id).where(UserModel.phone == phone, UserModel.user_id != user.user_id)
    )
    if taken is not None:
        db.rollback()
        raise _conflict("This phone number belongs to another Biponi account.")
    user.phone = phone
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise _conflict("This phone number belongs to another Biponi account.") from None
    db.refresh(user)


def resolve_user_from_claims(db: Session, identity: FirebaseIdentity) -> UserModel | None:
    """Find the Biponi user for a verified Firebase identity, linking legacy rows by phone.

    1. Match on firebase_uid.
    2. Otherwise match the verified phone on a row whose firebase_uid IS NULL and link it.
    3. A phone already linked to a different UID is a conflict (409); it is never moved.
    4. No match: the caller must register (returns None).
    """
    user = _user_by_uid(db, identity.uid)
    if user is not None:
        if user.phone != identity.phone:
            _sync_verified_phone(db, user, identity.phone)
        return user

    # Lock the row so two first sign-ins cannot both try to link it.
    user = db.scalar(
        select(UserModel).where(UserModel.phone == identity.phone).with_for_update()
    )
    if user is None:
        db.rollback()
        return None
    if user.firebase_uid == identity.uid:
        return user  # linked by a concurrent request that committed first
    if user.firebase_uid is not None:
        db.rollback()
        raise _conflict(PHONE_LINKED_ELSEWHERE)

    user.firebase_uid = identity.uid
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        linked = _user_by_uid(db, identity.uid)
        if linked is not None and linked.phone == identity.phone:
            return linked
        raise _conflict(PHONE_LINKED_ELSEWHERE) from None
    db.refresh(user)
    return user


def get_user_profile(db: Session, user: UserModel) -> ProfileModel | None:
    """The role profile row belonging to `user`, or None (not created yet / agent / admin)."""
    model = PROFILE_MODELS.get(UserRole(user.role))
    if model is None:
        return None
    return db.get(model, user.user_id)


def _ensure_driver_identifiers_free(
    db: Session, fields: DriverProfileFields, user_id: uuid.UUID | None
) -> None:
    checks = (
        (DriverProfileModel.license_no, fields.license_no, "driving licence number"),
        (DriverProfileModel.vehicle_reg_no, fields.vehicle_reg_no, "vehicle registration number"),
    )
    for column, value, label in checks:
        if value is None:
            continue
        query = select(DriverProfileModel.user_id).where(column == value)
        if user_id is not None:
            query = query.where(DriverProfileModel.user_id != user_id)
        if db.scalar(query) is not None:
            raise _conflict(f"This {label} is already registered.")


def register_user(
    db: Session,
    identity: FirebaseIdentity,
    payload: Any,
) -> tuple[UserModel, ProfileModel]:
    """Create the user and their role profile in ONE transaction.

    phone and firebase_uid come from the verified identity, never from `payload`.
    `payload` is a validated Farmer/Buyer/DriverRegistration.
    """
    if resolve_user_from_claims(db, identity) is not None:
        raise _conflict(ALREADY_REGISTERED)

    role = UserRole(payload.role)
    if role not in PROFILE_MODELS:  # defence in depth; the schema already restricts roles
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="This role cannot be registered.")
    if payload.union_id is not None and not _union_exists(db, payload.union_id):
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=UNKNOWN_UNION)
    if role is UserRole.DRIVER:
        _ensure_driver_identifiers_free(db, payload.profile, user_id=None)

    user_data = UserCreate(
        role=role,
        phone=identity.phone,
        firebase_uid=identity.uid,
        full_name=payload.full_name,
        preferred_language=payload.preferred_language,
        has_smartphone=payload.has_smartphone,
        union_id=payload.union_id,
        upazila_id = payload.upazila_id,
    )
    user_id = uuid.uuid4()
    user = UserModel(user_id=user_id, **user_data.model_dump())
    profile_data = PROFILE_CREATE[role](user_id=user_id, **payload.profile.model_dump())
    profile = PROFILE_MODELS[role](**profile_data.model_dump())

    try:
        db.add(user)
        db.flush()  # users row first: the profile's FK points at it
        db.add(profile)
        db.commit()
    except IntegrityError:
        # A concurrent registration (same phone or UID) or a unique profile field won the race.
        db.rollback()
        exists = db.scalar(
            select(UserModel.user_id).where(
                or_(UserModel.firebase_uid == identity.uid, UserModel.phone == identity.phone)
            )
        )
        raise _conflict(ALREADY_REGISTERED if exists is not None else DETAILS_IN_USE) from None

    db.refresh(user)
    db.refresh(profile)
    return user, profile


def update_user_account(db: Session, user: UserModel, changes: UserUpdate) -> UserModel:
    """Apply self-service account changes. role, phone, firebase_uid, is_verified and
    avg_rating are not part of UserUpdate, so they can never change here."""
    data = changes.model_dump(exclude_unset=True)
    for key in ("full_name", "preferred_language", "has_smartphone"):
        if key in data and data[key] is None:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=f"{key} cannot be empty.",
            )
    if data.get("union_id") is not None and not _union_exists(db, data["union_id"]):
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=UNKNOWN_UNION)
    
    if data.get("upazila_id") is not None and not _upazila_exists(db, data["union_id"]):
            raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=UNKNOWN_UNION)

    for key, value in data.items():
        setattr(user, key, value)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise _conflict(DETAILS_IN_USE) from None
    db.refresh(user)
    return user


def update_user_profile(
    db: Session, user: UserModel, data: ProfileFields | dict[str, Any]
) -> ProfileModel:
    """Replace the profile that matches the user's OWN role (PUT semantics).

    Fields belonging to another role are rejected with 422. The owner is always the
    authenticated user; any user_id in the request is rejected by the schema.
    """
    role = UserRole(user.role)
    schema = PROFILE_FIELDS.get(role)
    if schema is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This account type has no editable profile.",
        )

    raw = data.model_dump(exclude_unset=True) if isinstance(data, BaseModel) else data
    try:
        fields = schema.model_validate(raw)
    except ValidationError as exc:
        errors = exc.errors(include_url=False)
        for error in errors:
            error["loc"] = ("body", *error["loc"])
        raise RequestValidationError(errors) from None

    if role is UserRole.DRIVER:
        _ensure_driver_identifiers_free(db, fields, user_id=user.user_id)

    profile = get_user_profile(db, user)
    if profile is None:  # e.g. a legacy row created before profiles existed
        profile = PROFILE_MODELS[role](user_id=user.user_id)
        db.add(profile)
    for key, value in fields.model_dump().items():
        setattr(profile, key, value)

    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise _conflict(DETAILS_IN_USE) from None
    db.refresh(profile)
    return profile