"""Idempotent crop seed for the `crops` table (Milestone 3, Q6).

Dry run by default: prints what would change and changes nothing.

    python -m seeds.seed_crops                       # dry run against $DATABASE_URL
    python -m seeds.seed_crops --apply --confirm-host db.example.supabase.co

DATABASE_URL is read the same way the backend reads it: from the environment, else from
backend/.env (a variable already set in the environment wins). The dry run uses a
READ ONLY transaction, so the database itself refuses any write.

Rules:
  * rows are matched by their stable crop_id (seeds/crops_v1.json); ids are inserted with
    OVERRIDING SYSTEM VALUE and the identity sequence is moved past the largest id;
  * existing rows are updated in place (names, category, unit) and never deleted; season
    and perishability columns are never touched;
  * the run stops without changing anything if a crop_id already holds a DIFFERENT crop
    (English name differs) unless --allow-rename, or if the same crop name already exists
    under another crop_id (that would create a duplicate);
  * --apply needs --confirm-host equal to the database host, so a wrong environment cannot
    be written by accident. The connection URL is never printed.
Only the columns that exist in migrations/000_initial_schema.sql are used.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
from dataclasses import dataclass, field
from pathlib import Path

from dotenv import load_dotenv
from sqlalchemy import create_engine, text
from sqlalchemy.engine import Connection, make_url

SEED_FILE = Path(__file__).resolve().parent / "crops_v1.json"
ENV_FILE = Path(__file__).resolve().parents[1] / ".env"  # backend/.env, the file the app loads
CATEGORIES = {"vegetable", "fruit", "grain", "pulse", "spice", "other"}
UNITS = {"kg", "maund", "piece"}
MAX_NAME = 80  # crops.name_en / name_bn are VARCHAR(80)
BENGALI = re.compile(r"[ঀ-৿]")
ENGLISH = re.compile(r"^[A-Za-z][A-Za-z '()-]*$")


@dataclass(frozen=True)
class CropSeed:
    crop_id: int
    name_en: str
    name_bn: str
    category: str
    default_unit: str


@dataclass
class Plan:
    inserts: list[CropSeed] = field(default_factory=list)
    updates: list[tuple[CropSeed, dict]] = field(default_factory=list)
    unchanged: list[CropSeed] = field(default_factory=list)
    conflicts: list[str] = field(default_factory=list)

    @property
    def changes(self) -> int:
        return len(self.inserts) + len(self.updates)


def load_seed(path: Path = SEED_FILE) -> list[CropSeed]:
    data = json.loads(path.read_text(encoding="utf-8"))
    return [CropSeed(**row) for row in data["crops"]]


def validate(crops: list[CropSeed]) -> list[str]:
    """Problems in the seed data itself (no database needed)."""
    errors: list[str] = []
    seen_ids: set[int] = set()
    seen_en: set[str] = set()
    seen_bn: set[str] = set()
    for crop in crops:
        label = f"crop_id {crop.crop_id}"
        if not isinstance(crop.crop_id, int) or isinstance(crop.crop_id, bool) or not 1 <= crop.crop_id <= 2_147_483_647:
            errors.append(f"{label}: crop_id must be a positive integer")
        if crop.crop_id in seen_ids:
            errors.append(f"{label}: duplicate crop_id")
        seen_ids.add(crop.crop_id)
        for name, value in (("name_en", crop.name_en), ("name_bn", crop.name_bn)):
            if not isinstance(value, str) or value != value.strip() or not value:
                errors.append(f"{label}: {name} must be non-empty without surrounding spaces")
            elif len(value) > MAX_NAME:
                errors.append(f"{label}: {name} is longer than {MAX_NAME} characters")
        if isinstance(crop.name_en, str):
            if not ENGLISH.match(crop.name_en):
                errors.append(f"{label}: name_en must be plain English letters")
            key = crop.name_en.casefold()
            if key in seen_en:
                errors.append(f"{label}: duplicate name_en {crop.name_en!r}")
            seen_en.add(key)
        if isinstance(crop.name_bn, str):
            if not BENGALI.search(crop.name_bn) or re.search(r"[A-Za-z]", crop.name_bn):
                errors.append(f"{label}: name_bn must be written in Bangla script")
            if crop.name_bn in seen_bn:
                errors.append(f"{label}: duplicate name_bn")
            seen_bn.add(crop.name_bn)
        if crop.category not in CATEGORIES:
            errors.append(f"{label}: category {crop.category!r} is not one of {sorted(CATEGORIES)}")
        if crop.default_unit not in UNITS:
            errors.append(f"{label}: default_unit {crop.default_unit!r} is not one of {sorted(UNITS)}")
    return errors


def plan(conn: Connection, crops: list[CropSeed], *, allow_rename: bool = False) -> Plan:
    """Compare the seed with the database; read only."""
    existing = {
        row.crop_id: row
        for row in conn.execute(text(
            "SELECT crop_id, name_en, name_bn, category, default_unit FROM public.crops"
        )).all()
    }
    by_en = {(row.name_en or "").casefold(): row.crop_id for row in existing.values()}
    by_bn = {row.name_bn: row.crop_id for row in existing.values()}
    result = Plan()
    for crop in crops:
        other_en = by_en.get(crop.name_en.casefold())
        other_bn = by_bn.get(crop.name_bn)
        if other_en is not None and other_en != crop.crop_id:
            result.conflicts.append(
                f"{crop.name_en!r} already exists as crop_id {other_en}; the seed uses {crop.crop_id}")
            continue
        if other_bn is not None and other_bn != crop.crop_id:
            result.conflicts.append(
                f"the Bangla name of {crop.name_en!r} already exists as crop_id {other_bn}; the seed uses {crop.crop_id}")
            continue
        row = existing.get(crop.crop_id)
        if row is None:
            result.inserts.append(crop)
            continue
        if (row.name_en or "").casefold() != crop.name_en.casefold() and not allow_rename:
            result.conflicts.append(
                f"crop_id {crop.crop_id} holds {row.name_en!r}, the seed says {crop.name_en!r} (use --allow-rename only if that is intended)")
            continue
        changes = {
            column: (getattr(row, column), getattr(crop, column))
            for column in ("name_en", "name_bn", "category", "default_unit")
            if getattr(row, column) != getattr(crop, column)
        }
        if changes:
            result.updates.append((crop, changes))
        else:
            result.unchanged.append(crop)
    return result


UPSERT = text("""
INSERT INTO public.crops (crop_id, name_en, name_bn, category, default_unit)
OVERRIDING SYSTEM VALUE
VALUES (:crop_id, :name_en, :name_bn, :category, :default_unit)
ON CONFLICT (crop_id) DO UPDATE SET
    name_en = EXCLUDED.name_en,
    name_bn = EXCLUDED.name_bn,
    category = EXCLUDED.category,
    default_unit = EXCLUDED.default_unit
""")


def apply(conn: Connection, crops: list[CropSeed], *, allow_rename: bool = False) -> Plan:
    """Upsert inside the caller's transaction. With conflicts it writes nothing and
    returns the plan; the caller must then roll back."""
    conn.execute(text("SET LOCAL lock_timeout = '10s'"))
    # Block concurrent crop inserts while comparing and writing (reads stay allowed).
    conn.execute(text("LOCK TABLE public.crops IN SHARE ROW EXCLUSIVE MODE"))
    result = plan(conn, crops, allow_rename=allow_rename)
    if result.conflicts:
        return result
    rows = [vars(c) for c in result.inserts] + [vars(c) for c, _ in result.updates]
    if rows:
        conn.execute(UPSERT, rows)
    # New crops added later through the app must not collide with seeded ids.
    conn.execute(text(
        "SELECT setval(pg_get_serial_sequence('public.crops', 'crop_id'),"
        " GREATEST((SELECT max(crop_id) FROM public.crops), 1))"
    ))
    return result


def report(result: Plan, *, applied: bool) -> str:
    lines = [f"{'Applied' if applied else 'Dry run'}: {len(result.inserts)} to insert, "
             f"{len(result.updates)} to update, {len(result.unchanged)} unchanged, {len(result.conflicts)} conflicts"]
    lines += [f"  insert {c.crop_id:>3} {c.name_en} / {c.name_bn} ({c.category})" for c in result.inserts]
    for crop, changes in result.updates:
        detail = ", ".join(f"{k}: {old!r} -> {new!r}" for k, (old, new) in changes.items())
        lines.append(f"  update {crop.crop_id:>3} {detail}")
    lines += [f"  CONFLICT {message}" for message in result.conflicts]
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--apply", action="store_true", help="write the changes (default: dry run)")
    parser.add_argument("--confirm-host", help="required with --apply: the database host you intend to change")
    parser.add_argument("--allow-rename", action="store_true", help="allow changing the English name of an existing crop_id")
    parser.add_argument("--database-url-env", default="DATABASE_URL", help="environment variable holding the URL")
    parser.add_argument("--seed-file", type=Path, default=SEED_FILE)
    args = parser.parse_args(argv)

    crops = load_seed(args.seed_file)
    errors = validate(crops)
    if errors:
        print("Seed data is invalid; nothing was changed:\n  " + "\n  ".join(errors))
        return 2
    load_dotenv(ENV_FILE)  # like src/core/config.py; never overrides variables already set
    url = os.environ.get(args.database_url_env, "").strip()
    if not url:
        print(f"{args.database_url_env} is not set; nothing was changed.\n"
              f"Set it in the environment or in backend/.env (see backend/.env.example), e.g.\n"
              f"  {args.database_url_env}=postgresql://<user>:<password>@<host>:5432/postgres")
        return 2
    try:
        parsed = make_url(url)
        driver = parsed.get_dialect().driver
    except Exception:  # never echo the URL: it holds the password
        print(f"{args.database_url_env} is not a valid database URL; nothing was changed.")
        return 2
    host = parsed.host or ""
    if args.apply and args.confirm_host != host:
        print("--apply needs --confirm-host matching the database host; nothing was changed.")
        return 2

    # Same driver option as src/core/database.py (Supabase's transaction pooler).
    engine = create_engine(url, connect_args={"prepare_threshold": None} if driver == "psycopg" else {})
    try:
        with engine.connect() as conn:
            tx = conn.begin()
            try:
                if not args.apply:
                    conn.execute(text("SET TRANSACTION READ ONLY"))  # the dry run cannot write
                if args.apply:
                    result = apply(conn, crops, allow_rename=args.allow_rename)
                else:
                    result = plan(conn, crops, allow_rename=args.allow_rename)
                write = args.apply and not result.conflicts
                if write:
                    tx.commit()
                else:
                    tx.rollback()
            except BaseException:
                tx.rollback()
                raise
    finally:
        engine.dispose()
    print(report(result, applied=write))
    if result.conflicts:
        print("Conflicts found; nothing was changed.")
        return 3
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
