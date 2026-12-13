"""Find (and, only when asked, remove) review photo files that no review_media row points to.

    python scripts/sweep_orphan_review_photos.py             # dry run: report only
    python scripts/sweep_orphan_review_photos.py --execute   # delete the reported files

Dry run is the default. Files younger than --min-age-hours (default 24) are never touched,
and a path referenced by any review_media row is never deleted (the references are read
again just before deleting). Database access is read only and never deletes a row. Prints
storage paths only (no secrets, no personal data). Never runs automatically.
"""

from __future__ import annotations

import argparse
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

from dotenv import load_dotenv

BACKEND = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND))

REFERENCED_SQL = "SELECT storage_path FROM public.review_media WHERE storage_path IS NOT NULL"


def referenced_paths(engine) -> set[str]:
    from sqlalchemy import text

    with engine.connect() as conn:
        conn.execute(text("SET TRANSACTION READ ONLY"))
        return set(conn.execute(text(REFERENCED_SQL)).scalars())


def run(storage, engine, *, execute: bool, min_age_hours: float, out=print) -> list[str]:
    from src.services.review_photo_sweep import delete_orphans, find_orphans

    known = referenced_paths(engine)
    cutoff = datetime.now(timezone.utc) - timedelta(hours=min_age_hours)
    orphans = find_orphans(storage, known, cutoff)
    out(f"{len(known)} review photo rows; {len(orphans)} unreferenced files older than {min_age_hours} h.")
    for path in orphans:
        out(f"  {'delete' if execute else 'would delete'}: {path}")
    if not orphans:
        return []
    if not execute:
        out("Dry run. Nothing was deleted. Re-run with --execute to delete these files.")
        return []
    deleted = delete_orphans(storage, orphans, referenced_paths(engine))
    out(f"Deleted {len(deleted)} files.")
    return deleted


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--execute", action="store_true", help="delete the files (default: dry run)")
    parser.add_argument("--min-age-hours", type=float, default=24.0)
    args = parser.parse_args(argv)
    if args.min_age_hours < 1:
        parser.error("--min-age-hours must be at least 1")
    load_dotenv(BACKEND / ".env")

    from sqlalchemy import create_engine

    from src.core.config import get_config
    from src.core.database import engine_options
    from src.services.photo_storage import get_photo_storage

    storage = get_photo_storage()
    if storage is None:
        print("Photo storage is not configured. Nothing done.")
        return 2
    url = get_config().DATABASE_URL
    engine = create_engine(url, **engine_options(url))
    try:
        run(storage, engine, execute=args.execute, min_age_hours=args.min_age_hours)
    finally:
        engine.dispose()
    return 0


if __name__ == "__main__":
    sys.exit(main())
