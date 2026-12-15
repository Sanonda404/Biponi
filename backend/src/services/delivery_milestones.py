"""Which delivery milestones the database accepts.

Milestone 10 ("Arrived at pickup") needs migration 008, which widens two CHECK constraints
on delivery_progress. Rather than fail with a 500 on a database where 008 has not run yet,
the backend reads the constraint and skips the step there, so the code works before and
after the migration. Nothing is cached: tests (and a database migrated while the server
runs) change the answer, and the lookup is one small catalogue read, made only when a
driver reports progress or views a delivery in progress.
"""

from __future__ import annotations

import re

from sqlalchemy import text
from sqlalchemy.orm import Session

from src.schemas.transport import PICKUP_ARRIVAL

_CONSTRAINTS = text(
    "SELECT c.conname, pg_get_constraintdef(c.oid) FROM pg_constraint c "
    "WHERE c.conrelid = to_regclass('delivery_progress') "
    "AND c.conname IN ('ck_delivery_progress_progress_pct', 'ck_delivery_progress_previous_pct')"
)
_ARRAY = re.compile(r"ARRAY\[([^\]]*)\]")


def _allowed_values(definition: str) -> set[int] | None:
    """The milestone values a `... = ANY (ARRAY[0, 10, ...])` check allows (None: not that form)."""
    match = _ARRAY.search(definition)
    if not match:
        return None
    return {int(n) for n in re.findall(r"\d+", match.group(1))}


def pickup_arrival_allowed(db: Session) -> bool:
    """True when delivery_progress accepts milestone 10 (migration 008 applied)."""
    if db.get_bind().dialect.name != "postgresql":
        return True  # tables built from the models already carry 008's constraints
    for _name, definition in db.execute(_CONSTRAINTS).all():
        values = _allowed_values(definition)
        if values is not None and PICKUP_ARRIVAL not in values:
            return False
    return True
