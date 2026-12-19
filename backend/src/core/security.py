"""Authentication and authorisation dependencies.

Identity comes ONLY from a Firebase ID token verified with the Firebase Admin SDK.
A UID or phone number supplied in a request body, query or header is never trusted.
Raw tokens are never logged.
"""

import logging
import re
from collections.abc import Callable

from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from firebase_admin import auth as firebase_auth
from firebase_admin import exceptions as firebase_exceptions
from google.auth import exceptions as google_auth_exceptions
from sqlalchemy.orm import Session

from src.core.config import get_config
from src.core.database import get_db
from src.core.firebase import FirebaseConfigurationError, get_firebase_app
from src.models.models import User as UserModel
from src.schemas.enums import UserRole
from src.schemas.user import BD_PHONE_PATTERN, FirebaseIdentity
from src.models.district_agents import DistrictAgent
from src.core.verification import E_VERIFICATION_PENDING, farmer_verification_pending
from src.services.user_services import resolve_user_from_claims, get_agent

logger = logging.getLogger(__name__)

# Tolerate small clock differences between this server and Google's token issuer.
CLOCK_SKEW_SECONDS = 10

# migration 012
E_SUSPENDED = "This account is suspended. Please contact Biponi support."

_bd_phone = re.compile(BD_PHONE_PATTERN)

bearer_scheme = HTTPBearer(
    auto_error=False,
    scheme_name="FirebaseIdToken",
    description="Firebase ID token from a phone-number sign-in.",
)


def _unauthorized(detail: str) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail=detail,
        headers={"WWW-Authenticate": "Bearer"},
    )


def _service_unavailable() -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        detail="Authentication service is temporarily unavailable. Please try again.",
    )


def verify_firebase_token(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
) -> FirebaseIdentity:
    """Verify `Authorization: Bearer <Firebase ID token>` and return the verified identity."""
    if credentials is None or not credentials.credentials.strip():
        raise _unauthorized("Not authenticated.")
    token = credentials.credentials.strip()

    try:
        app = get_firebase_app()
    except FirebaseConfigurationError as exc:
        logger.error("Firebase Admin is not configured: %s", exc)
        raise _service_unavailable() from None

    try:
        claims = firebase_auth.verify_id_token(
            token,
            app=app,
            check_revoked=get_config().FIREBASE_CHECK_REVOKED,
            clock_skew_seconds=CLOCK_SKEW_SECONDS,
        )
    # Subclasses first: Expired/Revoked derive from InvalidIdTokenError.
    except firebase_auth.ExpiredIdTokenError:
        raise _unauthorized("Your session has expired. Please sign in again.") from None
    except firebase_auth.RevokedIdTokenError:
        raise _unauthorized("Your session has been revoked. Please sign in again.") from None
    except firebase_auth.UserDisabledError:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This account has been disabled.",
        ) from None
    except firebase_auth.InvalidIdTokenError:
        raise _unauthorized("Invalid authentication token.") from None
    except firebase_auth.CertificateFetchError:
        logger.warning("Could not fetch Firebase token-signing certificates.")
        raise _service_unavailable() from None
    except ValueError:
        # Malformed (e.g. not a JWT) tokens.
        raise _unauthorized("Invalid authentication token.") from None
    except (firebase_exceptions.FirebaseError, google_auth_exceptions.GoogleAuthError) as exc:
        logger.warning("Firebase token verification unavailable: %s", type(exc).__name__)
        raise _service_unavailable() from None

    uid = claims.get("uid") or claims.get("sub")
    sign_in_provider = (claims.get("firebase") or {}).get("sign_in_provider")
    phone = claims.get("phone_number")

    if not isinstance(uid, str) or not uid:
        raise _unauthorized("Invalid authentication token.")
    if sign_in_provider != "phone" or not isinstance(phone, str) or not phone:
        raise _unauthorized("Phone number sign-in is required.")
    if not _bd_phone.fullmatch(phone):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only Bangladeshi mobile numbers can use Biponi.",
        )

    return FirebaseIdentity(uid=uid, phone=phone)


def get_current_user(
    identity: FirebaseIdentity = Depends(verify_firebase_token),
    db: Session = Depends(get_db),
) -> UserModel:
    """The registered Biponi user behind the verified token (403 if not registered yet)."""
    user = resolve_user_from_claims(db, identity)
    if user is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Registration required.",
        )
    if getattr(user, "account_status", "active") == "suspended":
        # Sign-in (POST /api/auth/session) still answers, so the app can show the reason.
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=E_SUSPENDED,
        )
    return user

def get_current_agent(
    identity: FirebaseIdentity = Depends(verify_firebase_token),
    db: Session = Depends(get_db),
) -> DistrictAgent:
    """The registered Biponi user behind the verified token (403 if not registered yet)."""
    agent = get_agent(db, identity)
    if agent is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Registration required.",
        )
    if not agent.is_active:
        # A deactivated agent keeps their Firebase sign-in but loses every agent action.
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Active district agent access required.",
        )
    return agent

def get_active_user(user: UserModel = Depends(get_current_user)) -> UserModel:
    """get_current_user, refusing a farmer still waiting for agent verification (403)."""
    if farmer_verification_pending(user):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=E_VERIFICATION_PENDING)
    return user


def require_roles(*roles: UserRole | str, allow_pending: bool = False) -> Callable[..., UserModel]:
    """Dependency factory: allow only users whose role is one of `roles`.

    A farmer waiting for agent verification is refused (403) unless `allow_pending` (only the
    endpoints for reaching their district agent).

    Usage: `user: UserModel = Depends(require_roles(UserRole.FARMER))`
    """
    if not roles:
        raise ValueError("require_roles() needs at least one role.")
    allowed = frozenset(UserRole(role) for role in roles)

    def role_dependency(user: UserModel = Depends(get_current_user)) -> UserModel:
        if UserRole(user.role) not in allowed:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You do not have permission to perform this action.",
            )
        if not allow_pending and farmer_verification_pending(user):
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=E_VERIFICATION_PENDING)
        return user

    return role_dependency


# Administrators only (signed in, registered, role admin). This was an empty placeholder, which
# left POST /api/district-agents/ (create an agent for any Firebase uid) open to anyone.
require_admin = require_roles(UserRole.ADMIN)
