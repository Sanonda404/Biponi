"""Read-only: which tables and columns does the database lack, and which migration adds them?

Usage (from backend/, with the usual DATABASE_URL in the environment or .env):

    .venv312/Scripts/python.exe scripts/check_database_schema.py

It runs one SELECT on information_schema and changes nothing. The connection string is never
printed. Exit code 0: the database has everything the code maps; 1: something is missing;
2: the check could not run. Apply the migrations it names in order, each with its preflight
checks first, and only on a database you have backed up.
"""

from __future__ import annotations

import re
import sys
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]
MIGRATIONS = BACKEND / "migrations"
sys.path.insert(0, str(BACKEND))

_STATEMENT = re.compile(r"(?is)\b(CREATE\s+TABLE|ALTER\s+TABLE)\b(.*?);")
_TABLE = re.compile(r"(?i)^\s*(?:IF\s+(?:NOT\s+)?EXISTS\s+)?(?:ONLY\s+)?(?:public\.)?([a-z_][a-z0-9_]*)")
_ADD_COLUMN = re.compile(r"(?i)\bADD\s+COLUMN\s+(?:IF\s+NOT\s+EXISTS\s+)?([a-z_][a-z0-9_]*)")


def migration_owners() -> tuple[dict[str, str], dict[tuple[str, str], str]]:
    """{table: migration that creates it}, {(table, column): migration that adds it}."""
    tables: dict[str, str] = {}
    columns: dict[tuple[str, str], str] = {}
    for path in sorted(MIGRATIONS.glob("0*.sql")):
        if "rollback" in path.name or "preflight" in path.name:
            continue
        sql = re.sub(r"--[^\n]*", "", path.read_text(encoding="utf-8"))
        for kind, rest in _STATEMENT.findall(sql):
            match = _TABLE.match(rest)
            if not match:
                continue
            table = match.group(1).lower()
            if kind.upper().startswith("CREATE"):
                tables.setdefault(table, path.name)
            for column in _ADD_COLUMN.findall(rest):
                columns.setdefault((table, column.lower()), path.name)
    return tables, columns


def main() -> int:
    try:
        from src.core.database import engine
        from src.core.schema_check import missing_schema
        from src.models.models import Base
    except Exception as exc:  # configuration problem: say what kind, never the URL
        print(f"Could not load the app's database settings: {type(exc).__name__}")
        return 2
    if engine.dialect.name != "postgresql":
        print("Not a PostgreSQL database; nothing to check.")
        return 2
    try:
        missing_tables, missing_columns = missing_schema(engine, Base.metadata)
    except Exception as exc:
        print(f"Could not read the database schema: {type(exc).__name__}")
        return 2

    if not missing_tables and not missing_columns:
        print("Up to date: every table and column the code maps is present.")
        return 0

    owner_tables, owner_columns = migration_owners()
    pending: dict[str, list[str]] = {}
    for table in missing_tables:
        pending.setdefault(owner_tables.get(table, "unknown migration"), []).append(f"table {table}")
    for table, cols in missing_columns.items():
        for column in cols:
            owner = owner_columns.get((table, column)) or owner_tables.get(table, "unknown migration")
            pending.setdefault(owner, []).append(f"column {table}.{column}")

    print("The database is behind the code. Missing, by the migration that adds it:")
    for migration in sorted(pending):
        print(f"\n  {migration}")
        for item in sorted(pending[migration]):
            print(f"    - {item}")
    print("\nApply the pending migrations in number order, after their preflight checks.")
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
