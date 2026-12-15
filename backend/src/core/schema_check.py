"""Read-only startup check: does the database have every table and column the models use?

A migration that was never applied shows up first as a 503 DATABASE_OUTDATED on some page
(see src.core.errors). This check finds the same problem at startup and logs, in one place,
every table and column the code expects but the database lacks, so whoever runs the server
knows which migration is missing before anyone opens a page.

It only reads information_schema (one query) and never changes anything. It runs only on
PostgreSQL and never stops the server: a failure to check is logged and ignored.
"""

from __future__ import annotations

import logging
from collections import defaultdict

from sqlalchemy import MetaData, text
from sqlalchemy.engine import Engine

logger = logging.getLogger(__name__)

_COLUMNS = text(
    "SELECT table_name, column_name FROM information_schema.columns "
    "WHERE table_schema = current_schema()"
)


def missing_schema(engine: Engine, metadata: MetaData) -> tuple[list[str], dict[str, list[str]]]:
    """(missing tables, {table: missing columns}) for the tables in `metadata`."""
    with engine.connect() as conn:
        rows = conn.execute(_COLUMNS).all()
    present: dict[str, set[str]] = defaultdict(set)
    for table_name, column_name in rows:
        present[table_name].add(column_name)
    missing_tables: list[str] = []
    missing_columns: dict[str, list[str]] = {}
    for table in sorted(metadata.tables.values(), key=lambda t: t.name):
        if table.schema not in (None, "public"):
            continue
        if table.name not in present:
            missing_tables.append(table.name)
            continue
        absent = sorted(c.name for c in table.columns if c.name not in present[table.name])
        if absent:
            missing_columns[table.name] = absent
    return missing_tables, missing_columns


def log_schema_status(engine: Engine, metadata: MetaData) -> bool | None:
    """Log what the database lacks. True: up to date, False: behind, None: not checked."""
    if engine.dialect.name != "postgresql":
        return None
    try:
        tables, columns = missing_schema(engine, metadata)
    except Exception as exc:  # never keep the API from starting
        logger.warning("Could not check the database schema at startup: %s", type(exc).__name__)
        return None
    if not tables and not columns:
        logger.info("Database schema check: every table and column the code uses is present.")
        return True
    details = [f"table {name}" for name in tables]
    details += [f"{name}.{column}" for name, cols in columns.items() for column in cols]
    logger.error(
        "Database schema is behind the code; missing %s. Features that use them answer 503 "
        "DATABASE_OUTDATED until the pending migrations in backend/migrations are applied.",
        ", ".join(details),
    )
    return False
