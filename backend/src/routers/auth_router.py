from typing import Any

from fastapi import APIRouter, Body, Depends, status
from sqlalchemy.orm import Session

from src.core.database import get_db
from src.core.security import get_current_user, verify_firebase_token
from src.models.models import User as UserModel
from src.schemas.enums import UserRole
from src.schemas.user import (
    AuthUserResponse,
    BuyerProfile,
    DriverProfile,
    FarmerProfile,
    FirebaseIdentity,
    ProfileFields,
    RegisterRequest,
    SessionResponse,
    User,
    UserProfile,
    UserUpdate,
)
from src.services.user_services import (
    get_user_profile,
    register_user,
    resolve_user_from_claims,
    update_user_account,
    update_user_profile,
    get_address,
    check_agent
)
from src.schemas.district_agent import DistrictAgentResponse

router = APIRouter(tags=["auth"], prefix="/api/auth")

_PROFILE_SCHEMAS = {
    UserRole.FARMER: FarmerProfile,
    UserRole.BUYER: BuyerProfile,
    UserRole.DRIVER: DriverProfile,
}


def _profile_out(user: UserModel, profile: Any | None) -> UserProfile | None:
    schema = _PROFILE_SCHEMAS.get(UserRole(user.role))
    if schema is None or profile is None:
        return None
    return schema.model_validate(profile)


def _auth_user_response(user: UserModel, profile: Any | None, db:Session) -> AuthUserResponse:
    return AuthUserResponse(user=User.model_validate(user), profile=_profile_out(user, profile), address=
                            get_address(db, user.upazila_id, user.union_id))


# Handlers are plain `def`: the SQLAlchemy session is synchronous, so FastAPI runs them
# in its threadpool instead of blocking the event loop.

@router.post("/session", response_model=SessionResponse | DistrictAgentResponse)
def create_session(
    identity: FirebaseIdentity = Depends(verify_firebase_token),
    db: Session = Depends(get_db),
) -> SessionResponse | DistrictAgentResponse:
    """Exchange a verified Firebase ID token for the Biponi account state.

    Links a pre-existing account with the same verified phone on first sign-in.
    Idempotent: safe to call on every app start / token change.
    """
    #check if agent
    agent = check_agent(db, identity)
    if agent is not None:
        return agent
    user = resolve_user_from_claims(db, identity)
    if user is None:
        return SessionResponse(status="needs_registration", phone=identity.phone)
    profile = get_user_profile(db, user)
    return SessionResponse(
        status="registered",
        phone=user.phone,
        user=User.model_validate(user),
        profile=_profile_out(user, profile),
        address = get_address(db, user.upazila_id, user.union_id)
    )


@router.post("/register", response_model=AuthUserResponse, status_code=status.HTTP_201_CREATED)
def register(
    payload: RegisterRequest,
    identity: FirebaseIdentity = Depends(verify_firebase_token),
    db: Session = Depends(get_db),
) -> AuthUserResponse:
    """Create the user and their farmer/buyer/driver profile atomically.

    Phone and Firebase UID come from the verified token, never from the body.
    """
    user, profile = register_user(db, identity, payload)
    return _auth_user_response(user, profile, db)


@router.get("/me", response_model=AuthUserResponse)
def read_me(
    user: UserModel = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> AuthUserResponse:
    return _auth_user_response(user, get_user_profile(db, user),db)


@router.patch("/me", response_model=AuthUserResponse)
def update_me(
    changes: UserUpdate,
    user: UserModel = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> AuthUserResponse:
    """Update your own name, language, smartphone flag or union.

    role, phone, Firebase UID, verification status and rating cannot be changed here.
    """
    user = update_user_account(db, user, changes)
    return _auth_user_response(user, get_user_profile(db, user), db)


@router.put("/me/profile", response_model=AuthUserResponse)
def replace_my_profile(
    payload: ProfileFields = Body(...),
    user: UserModel = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> AuthUserResponse:
    """Replace the profile for YOUR role (farmer, buyer or driver).

    Fields of another role's profile are rejected with 422.
    """
    profile = update_user_profile(db, user, payload)
    return _auth_user_response(user, profile, db)