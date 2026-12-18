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
    Division,
    District,
)
from src.models.district_agents import DistrictAgent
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
    Address,
)
from src.schemas.district_agent import DistrictAgentResponse
from src.services.district_agent_services import _build_agent_response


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
    "This phone number is already linked to another sign-in. "
    "Please contact Biponi support."
)
DETAILS_IN_USE = "Some of these details are already registered to another account."
UNKNOWN_UNION = "Unknown union. Please choose your location again."
UNKNOWN_UPAZILA = "Unknown upazila. Please choose your location again."
UNION_NOT_IN_UPAZILA = (
    "This union is not in the chosen upazila. Please choose your location again."
)


def _conflict(detail: str) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_409_CONFLICT,
        detail=detail,
    )


def _user_by_uid(db: Session, uid: str) -> UserModel | None:
    return db.scalar(
        select(UserModel).where(UserModel.firebase_uid == uid)
    )

def _agent_by_uid(db: Session, uid: str) -> DistrictAgent | None:
    return db.scalar(
        select(DistrictAgent).where(DistrictAgent.firebase_uid == uid)
    )


def _union_exists(db: Session, union_id: int) -> bool:
    return (
        db.scalar(
            select(UnionModel.union_id).where(
                UnionModel.union_id == union_id
            )
        )
        is not None
    )


def _upazila_exists(db: Session, upazila_id: int) -> bool:
    # Only the id: selecting the whole row would also load the geometry column.
    return (
        db.scalar(
            select(UpazilaModel.upazila_id).where(
                UpazilaModel.upazila_id == upazila_id
            )
        )
        is not None
    )


def get_address(
    db: Session,
    upazila_id: int | None,
    union_id: int | None,
) -> Address | None:
    """Names of the user's division, district, upazila and union, for display.

    Read-only and never fatal: an account must still load when its location is
    incomplete (accounts made before users.upazila_id have only a union) or no
    longer matches the geography tables, so this returns None instead of raising.
    """

    if union_id is None and upazila_id is None:
        return None

    if upazila_id is None:
        upazila_id = db.scalar(
            select(UnionModel.upazila_id).where(UnionModel.union_id == union_id)
        )
        if upazila_id is None:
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
        .join(
            District,
            District.district_id == UpazilaModel.district_id,
        )
        .join(
            Division,
            Division.division_id == District.division_id,
        )
        .where(UpazilaModel.upazila_id == upazila_id)
    ).mappings().first()

    if row is None:
        return None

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

        if union_row is not None:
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


def _check_registration_location(
    db: Session,
    upazila_id: int,
    union_id: int | None,
) -> None:
    """
    The upazila must exist and the union, when one is chosen,
    must belong to it.

    The browser sends database IDs. A stale or manually created
    location pair is rejected before it causes a foreign-key error.
    """

    if not _upazila_exists(db, upazila_id):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=UNKNOWN_UPAZILA,
        )

    if union_id is None:
        return

    union_upazila = db.scalar(
        select(UnionModel.upazila_id).where(
            UnionModel.union_id == union_id
        )
    )

    if union_upazila is None:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=UNKNOWN_UNION,
        )

    if union_upazila != upazila_id:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=UNION_NOT_IN_UPAZILA,
        )


def _sync_verified_phone(
    db: Session,
    user: UserModel,
    phone: str,
) -> None:
    """
    Firebase re-verified a new number for this UID:
    keep users.phone synchronized with it.
    """

    taken = db.scalar(
        select(UserModel.user_id).where(
            UserModel.phone == phone,
            UserModel.user_id != user.user_id,
        )
    )

    if taken is not None:
        db.rollback()
        raise _conflict(
            "This phone number belongs to another Biponi account."
        )

    user.phone = phone

    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise _conflict(
            "This phone number belongs to another Biponi account."
        ) from None

    db.refresh(user)

def get_agent(db: Session, identity : FirebaseIdentity)-> DistrictAgent | None:
    """The district agent behind a verified sign-in. An invited agent (migration 014) is linked
    to it on their first SMS-verified sign-in with the invited number."""
    agent = _agent_by_uid(db, identity.uid)
    if agent is None:
        from src.services.agent_provisioning import link_invited_agent

        agent = link_invited_agent(db, identity.uid, identity.phone)
    return agent

def check_agent(db: Session, identity : FirebaseIdentity)-> DistrictAgentResponse | None:
    agent = get_agent(db, identity)
    if agent is None:
        return None
    return _build_agent_response(db, agent)

def resolve_user_from_claims(
    db: Session,
    identity: FirebaseIdentity,
) -> UserModel | None:
    """
    Find the Biponi user for a verified Firebase identity.

    1. Match on firebase_uid.
    2. Otherwise match the verified phone on a row whose
       firebase_uid IS NULL and link it.
    3. A phone already linked to another UID is a conflict.
    4. No match: the caller must register.
    """

    user = _user_by_uid(db, identity.uid)

    if user is not None:
        if user.phone != identity.phone:
            _sync_verified_phone(db, user, identity.phone)

        return user

    # Lock the row so two first sign-ins cannot both link it.
    user = db.scalar(
        select(UserModel)
        .where(UserModel.phone == identity.phone)
        .with_for_update()
    )

    if user is None:
        db.rollback()
        return None

    if user.firebase_uid == identity.uid:
        return user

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


def get_user_profile(
    db: Session,
    user: UserModel,
) -> ProfileModel | None:
    """
    Return the role profile belonging to the user,
    or None if it has not been created.
    """

    model = PROFILE_MODELS.get(UserRole(user.role))

    if model is None:
        return None

    return db.get(model, user.user_id)


def _ensure_driver_identifiers_free(
    db: Session,
    fields: DriverProfileFields,
    user_id: uuid.UUID | None,
) -> None:

    checks = (
        (
            DriverProfileModel.license_no,
            fields.license_no,
            "driving licence number",
        ),
        (
            DriverProfileModel.vehicle_reg_no,
            fields.vehicle_reg_no,
            "vehicle registration number",
        ),
    )

    for column, value, label in checks:
        if value is None:
            continue

        query = select(DriverProfileModel.user_id).where(
            column == value
        )

        if user_id is not None:
            query = query.where(
                DriverProfileModel.user_id != user_id
            )

        if db.scalar(query) is not None:
            raise _conflict(
                f"This {label} is already registered."
            )


def register_user(
    db: Session,
    identity: FirebaseIdentity,
    payload: Any,
) -> tuple[UserModel, ProfileModel]:
    """
    Create the user and their role profile in ONE transaction.

    phone and firebase_uid come from the verified Firebase identity,
    never from the registration payload.
    """

    if resolve_user_from_claims(db, identity) is not None:
        raise _conflict(ALREADY_REGISTERED)

    role = UserRole(payload.role)

    if role not in PROFILE_MODELS:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This role cannot be registered.",
        )

    _check_registration_location(
        db,
        payload.upazila_id,
        payload.union_id,
    )

    if role is UserRole.DRIVER:
        _ensure_driver_identifiers_free(
            db,
            payload.profile,
            user_id=None,
        )

    user_data = UserCreate(
        role=role,
        phone=identity.phone,
        firebase_uid=identity.uid,
        full_name=payload.full_name,
        preferred_language=payload.preferred_language,
        has_smartphone=payload.has_smartphone,
        union_id=payload.union_id,
        upazila_id=payload.upazila_id,
    )

    user_id = uuid.uuid4()

    user = UserModel(
        user_id=user_id,
        **user_data.model_dump(),
    )

    profile_data = PROFILE_CREATE[role](
        user_id=user_id,
        **payload.profile.model_dump(),
    )

    profile = PROFILE_MODELS[role](
        **profile_data.model_dump()
    )

    try:
        db.add(user)
        db.flush()

        # User row first because the profile foreign key
        # references the users table.
        db.add(profile)
        if role is UserRole.FARMER:
            # migration 017: individual farmer or registered farm, waiting for the district agent
            from src.services.verification_services import apply_registration

            db.flush()
            apply_registration(db, user, profile, payload.seller)
        db.commit()

    except IntegrityError:
        db.rollback()

        exists = db.scalar(
            select(UserModel.user_id).where(
                or_(
                    UserModel.firebase_uid == identity.uid,
                    UserModel.phone == identity.phone,
                )
            )
        )

        raise _conflict(
            ALREADY_REGISTERED
            if exists is not None
            else DETAILS_IN_USE
        ) from None

    db.refresh(user)
    db.refresh(profile)

    return user, profile


def update_user_account(
    db: Session,
    user: UserModel,
    changes: UserUpdate,
) -> UserModel:
    """
    Apply self-service account changes.

    role, phone, firebase_uid, is_verified and avg_rating
    are not part of UserUpdate, so they cannot change here.

    Location rules:
    - The selected upazila must exist.
    - The selected union must exist.
    - The union must belong to the selected upazila.
    - Changing a union automatically synchronizes its upazila
      when no explicit upazila is supplied.
    """

    data = changes.model_dump(exclude_unset=True)

    for key in (
        "full_name",
        "preferred_language",
        "has_smartphone",
    ):
        if key in data and data[key] is None:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=f"{key} cannot be empty.",
            )

    # Determine the resulting location after applying changes.
    new_union_id = data.get("union_id", user.union_id)
    new_upazila_id = data.get("upazila_id", user.upazila_id)

    # Validate the upazila independently.
    if (
        new_upazila_id is not None
        and not _upazila_exists(db, new_upazila_id)
    ):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=UNKNOWN_UPAZILA,
        )

    # Validate the union and its relationship with the upazila.
    if new_union_id is not None:

        if not _union_exists(db, new_union_id):
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=UNKNOWN_UNION,
            )

        union_upazila_id = db.scalar(
            select(UnionModel.upazila_id).where(
                UnionModel.union_id == new_union_id
            )
        )

        if union_upazila_id is None:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=UNKNOWN_UNION,
            )

        # If a union was selected without an explicit upazila,
        # automatically synchronize the user's upazila.
        if (
            "upazila_id" not in data
            or new_upazila_id is None
        ):
            data["upazila_id"] = union_upazila_id

        # If both were supplied, they must match.
        elif new_upazila_id != union_upazila_id:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=UNION_NOT_IN_UPAZILA,
            )

    # Apply the validated account changes.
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
    db: Session,
    user: UserModel,
    data: ProfileFields | dict[str, Any],
) -> ProfileModel:
    """
    Replace the profile that matches the user's OWN role.

    Fields belonging to another role are rejected with 422.
    The authenticated user is always the profile owner.
    """

    role = UserRole(user.role)
    schema = PROFILE_FIELDS.get(role)

    if schema is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This account type has no editable profile.",
        )

    raw = (
        data.model_dump(exclude_unset=True)
        if isinstance(data, BaseModel)
        else data
    )

    try:
        fields = schema.model_validate(raw)

    except ValidationError as exc:
        errors = exc.errors(include_url=False)

        for error in errors:
            error["loc"] = ("body", *error["loc"])

        raise RequestValidationError(errors) from None

    if role is UserRole.DRIVER:
        _ensure_driver_identifiers_free(
            db,
            fields,
            user_id=user.user_id,
        )

    profile = get_user_profile(db, user)

    if profile is None:
        # Legacy account created before role profiles existed.
        profile = PROFILE_MODELS[role](
            user_id=user.user_id
        )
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