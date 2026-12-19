"""Account verification by district agents, on the existing users.is_verified column (no schema change).

Farmers (and farms, which register as farmers): an account created on or after
FARMER_VERIFICATION_REQUIRED_SINCE stays "pending" until its district agent verifies it; until
then the farmer API answers 403 E_VERIFICATION_PENDING. Accounts created before that moment
keep the access they had (legacy exemption by users.created_at).

Buyers: is_verified is Premium Verification. Every buyer can use the marketplace; only a
verified buyer can publish buy requests (enforced in buy_requests_services).
"""
import os
from datetime import datetime, timezone
from typing import Any


def _cutoff() -> datetime:
    """FARMER_VERIFICATION_REQUIRED_SINCE (ISO 8601, e.g. 2026-12-19T00:00:00+06:00) if set and
    valid, else midnight 19 December 2026, Bangladesh time (UTC+6), when this rule was introduced."""
    raw = (os.getenv("FARMER_VERIFICATION_REQUIRED_SINCE") or "").strip()
    if raw:
        try:
            parsed = datetime.fromisoformat(raw)
            return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)
        except ValueError:
            pass
    return datetime(2026, 12, 18, 18, 0, tzinfo=timezone.utc)


# Accounts created before this moment are exempt (they registered before agent verification
# became mandatory); every farmer or farm account created since waits for its district agent.
FARMER_VERIFICATION_REQUIRED_SINCE = _cutoff()

E_VERIFICATION_PENDING = "Your account is waiting for verification by your district agent."

# notifications.ref_type for verification results (the column is free text).
VERIFICATION_REF = "account_verification"


def _value(role: Any) -> str:
    return getattr(role, "value", role) or ""


def farmer_verification_pending(user: Any) -> bool:
    """True for a farmer account that must wait for its district agent."""
    if _value(getattr(user, "role", None)) != "farmer" or getattr(user, "is_verified", False):
        return False
    created = getattr(user, "created_at", None)
    if created is None:
        return False
    if created.tzinfo is None:
        created = created.replace(tzinfo=timezone.utc)
    return created >= FARMER_VERIFICATION_REQUIRED_SINCE
