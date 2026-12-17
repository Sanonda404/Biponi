"""Administrators create district agents (name, phone number, district): one step that sets up
the agent's Firebase phone sign-in, their Biponi account (users, role agent) and the
district_agents record.

Only an administrator reaches this (require_admin on both endpoints). What it refuses:
  * a phone number that is not a Bangladeshi mobile number (the only sign-in Biponi accepts);
  * a district that does not exist, or already has an agent;
  * a phone number or Firebase UID that already belongs to an agent;
  * a phone number of an existing farmer, buyer, driver or administrator account: the agent's
    own number is needed, and an existing account is never silently turned into an agent
    (that would change what its owner can do and see);
  * a Firebase UID that belongs to an account with a different phone number.

The Firebase identity: the existing phone-number user is reused, otherwise one is created
(Firebase Admin SDK, the same app that verifies tokens). The agent signs in later with an SMS
code to that number as usual; no password or code is ever made or shown here. Firebase is
called before the database transaction (no lock is held during a network call), and every
check is repeated inside the transaction, where unique indexes settle any race.
"""

from __future__ import annotations

import logging
import re
from typing import Callable

from fastapi import HTTPException, status
from sqlalchemy import insert, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from src.models.district_agents import DistrictAgent
from src.models.models import District
from src.models.models import User as UserModel
from src.schemas.district_agent import DistrictAgentResponse
from src.schemas.enums import UserRole
from src.schemas.user import BD_PHONE_PATTERN
from src.services.district_agent_services import _build_agent_response
from src.services.finance_common import audit
from src.services.trade_common import conflict, invalid, write_transaction

logger = logging.getLogger(__name__)

E_PHONE = "Enter the agent's Bangladeshi mobile number, for example 01712345678."
E_DISTRICT = "Choose a valid district."
E_DISTRICT_TAKEN = "This district already has a district agent."
E_AGENT_EXISTS = "An agent with this phone number or sign-in already exists."
E_OTHER_ROLE = ("This phone number already belongs to a {role} account. Use the agent's own number: "
                "an existing account is never turned into an agent.")
E_UID_TAKEN = "This Firebase sign-in already belongs to another Biponi account."
E_FIREBASE = ("Firebase could not set up the agent's phone sign-in right now. Check the server's Firebase "
              "service-account settings and try again.")
E_NAME = "Enter the agent's name (2 to 120 characters)."

_bd_phone = re.compile(BD_PHONE_PATTERN)

# (phone in E.164, display name) -> Firebase UID. Raises IdentityUnavailable.
IdentityProvider = Callable[[str, str], str]


class IdentityUnavailable(RuntimeError):
    pass


def normalise_phone(raw: str) -> str:
    digits = re.sub(r"[\s\-()]", "", raw or "")
    if digits.startswith("+"):
        candidate = digits
    elif digits.startswith("880"):
        candidate = "+" + digits
    elif digits.startswith("01"):
        candidate = "+88" + digits
    else:
        candidate = digits
    if not _bd_phone.fullmatch(candidate):
        raise invalid(E_PHONE)
    return candidate


def firebase_identity(phone: str, name: str) -> str:
    """The Firebase UID for this phone number: the existing user, or a new one."""
    try:
        from firebase_admin import auth as firebase_auth
        from firebase_admin import exceptions as firebase_exceptions

        from src.core.firebase import FirebaseConfigurationError, get_firebase_app
    except ImportError:  # pragma: no cover - firebase-admin is a dependency
        raise IdentityUnavailable("firebase-admin is not installed") from None
    try:
        app = get_firebase_app()
        try:
            return firebase_auth.get_user_by_phone_number(phone, app=app).uid
        except firebase_auth.UserNotFoundError:
            return firebase_auth.create_user(phone_number=phone, display_name=name[:120], app=app).uid
    except (FirebaseConfigurationError, firebase_exceptions.FirebaseError, ValueError) as exc:
        logger.warning("Firebase agent identity failed: %s", type(exc).__name__)
        raise IdentityUnavailable(type(exc).__name__) from None
    except Exception as exc:  # google-auth credential errors and the like
        logger.warning("Firebase agent identity failed: %s", type(exc).__name__)
        raise IdentityUnavailable(type(exc).__name__) from None


def get_identity_provider() -> IdentityProvider:
    """FastAPI dependency (tests replace it: they never call Firebase)."""
    return firebase_identity


def _checks(db: Session, phone: str, district_id: int) -> UserModel | None:
    """Everything that can be refused before Firebase is called; the existing account, if any."""
    if db.get(District, district_id) is None:
        raise invalid(E_DISTRICT)
    if db.execute(select(DistrictAgent.agent_id).where(DistrictAgent.district_id == district_id)).first():
        raise conflict(E_DISTRICT_TAKEN)
    if db.execute(select(DistrictAgent.agent_id).where(DistrictAgent.phone_number == phone)).first():
        raise conflict(E_AGENT_EXISTS)
    user = db.execute(select(UserModel).where(UserModel.phone == phone)).scalar_one_or_none()
    if user is not None and getattr(user.role, "value", user.role) != UserRole.AGENT.value:
        raise conflict(E_OTHER_ROLE.format(role=getattr(user.role, "value", user.role)))
    return user


def create_agent(db: Session, admin: UserModel, *, name: str, phone_number: str, district_id: int,
                 firebase_uid: str | None, provider: IdentityProvider | None) -> DistrictAgentResponse:
    name = " ".join((name or "").split())
    if not 2 <= len(name) <= 120:
        raise invalid(E_NAME)
    phone = normalise_phone(phone_number)
    existing = _checks(db, phone, district_id)
    db.rollback()  # no transaction stays open while Firebase is called

    uid = firebase_uid
    if uid is None and existing is not None and existing.firebase_uid:
        uid = existing.firebase_uid
    if uid is None:
        if provider is None:
            raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=E_FIREBASE)
        try:
            uid = provider(phone, name)
        except IdentityUnavailable:
            raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=E_FIREBASE) from None

    try:
        with write_transaction(db):
            existing = _checks(db, phone, district_id)
            if db.execute(select(DistrictAgent.agent_id).where(DistrictAgent.firebase_uid == uid)).first():
                raise conflict(E_AGENT_EXISTS)
            holder = db.execute(select(UserModel.user_id, UserModel.phone).where(UserModel.firebase_uid == uid)).one_or_none()
            if holder is not None and holder.phone != phone:
                raise conflict(E_UID_TAKEN)
            if existing is None:
                user_id = db.execute(insert(UserModel).values(
                    phone=phone, firebase_uid=uid, full_name=name, role=UserRole.AGENT,
                ).returning(UserModel.user_id)).scalar_one()
            else:
                user_id = existing.user_id
                if existing.firebase_uid is None:
                    existing.firebase_uid = uid
                elif existing.firebase_uid != uid:
                    raise conflict(E_UID_TAKEN)
            agent_id = db.execute(insert(DistrictAgent).values(
                user_id=user_id, district_id=district_id, name=name, phone_number=phone,
                firebase_uid=uid, is_active=True,
            ).returning(DistrictAgent.agent_id)).scalar_one()
            audit(db, admin.user_id, "agent.create", "district_agent", agent_id,
                  {"district_id": district_id, "user_id": str(user_id), "linked_existing_account": existing is not None})
    except IntegrityError:
        raise conflict(E_AGENT_EXISTS) from None
    agent = db.get(DistrictAgent, agent_id)
    return _build_agent_response(db, agent)

