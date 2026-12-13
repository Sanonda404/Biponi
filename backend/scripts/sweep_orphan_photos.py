"""Find (and optionally remove) listing photo files that no listing_media row points to.

    python scripts/sweep_orphan_photos.py            # report only
    python scripts/sweep_orphan_photos.py --apply    # delete the orphan files

Orphans appear only if the server stopped between storing a file and saving its row, or a
file delete failed after its row was removed. Files younger than --min-age-hours (default 2)
are never touched, so uploads in progress are safe. Database access is read only. Never
deletes a database row. Prints paths only (no secrets, no personal data).
"""

from __future__ import annotations

import argparse
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

from dotenv import load_dotenv

BACKEND = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND))


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--apply", action="store_true", help="delete the orphan files (default: report only)")
    parser.add_argument("--min-age-hours", type=float, default=2.0)
    args = parser.parse_args(argv)
    load_dotenv(BACKEND / ".env")

    from sqlalchemy import create_engine, text

    from src.core.config import get_config
    from src.core.database import engine_options
    from src.services.photo_storage import get_photo_storage

    storage = get_photo_storage()
    if storage is None:
        print("Photo storage is not configured (SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY). Nothing done.")
        return 2
    url = get_config().DATABASE_URL
    engine = create_engine(url, **engine_options(url))
    with engine.connect() as conn:
        conn.execute(text("SET TRANSACTION READ ONLY"))
        known = set(conn.execute(text(
            "SELECT storage_path FROM public.listing_media WHERE storage_path IS NOT NULL")).scalars())
    engine.dispose()

    cutoff = datetime.now(timezone.utc) - timedelta(hours=args.min_age_hours)
    orphans: list[str] = []
    for folder in storage.list("listings"):
        if not folder.is_folder:
            continue
        for item in storage.list(folder.path):
            if item.is_folder or item.path in known:
                continue
            if item.created_at is None or item.created_at > cutoff:
                continue
            orphans.append(item.path)

    print(f"{len(known)} photo rows; {len(orphans)} orphan files older than {args.min_age_hours} h.")
    for path in orphans:
        print("  ", path)
    if orphans and args.apply:
        for start in range(0, len(orphans), 100):
            storage.delete(orphans[start:start + 100])
        print("Deleted.")
    elif orphans:
        print("Report only. Re-run with --apply to delete them.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
