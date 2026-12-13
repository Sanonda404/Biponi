"""Import one verified historical crop-production dataset (Milestone 6).

    python -m scripts.import_historical_production --csv table.csv --metadata table.json
    python -m scripts.import_historical_production --csv table.csv --metadata table.json \
        --apply --confirm-host db.example.supabase.co

* Dry run by default: validates the files against the database (crops and districts must
  already exist) inside a READ ONLY transaction and prints what would be imported.
* --apply needs --confirm-host equal to the database host, so a wrong environment cannot be
  changed by accident. The whole dataset is inserted in one transaction, or nothing is.
* Datasets are never overwritten: a source_key or a file already imported is refused.
* Never type numbers in by hand: export them from the publication (e.g. the BBS Yearbook of
  Agricultural Statistics) and record the source in the metadata file. See
  docs/milestone-6/HISTORICAL_DATA_SOURCES.md.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path

from dotenv import load_dotenv
from sqlalchemy import create_engine, make_url, text

from src.services import historical_import

ENV_FILE = Path(__file__).resolve().parents[1] / ".env"


def main(argv: list[str] | None = None) -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--csv", type=Path, required=True, help="the data table (UTF-8 CSV)")
    parser.add_argument("--metadata", type=Path, required=True, help="the source description (JSON)")
    parser.add_argument("--apply", action="store_true", help="write the dataset (default: dry run)")
    parser.add_argument("--confirm-host", help="required with --apply: the database host you intend to change")
    parser.add_argument("--database-url-env", default="DATABASE_URL", help="environment variable holding the URL")
    args = parser.parse_args(argv)

    try:
        csv_bytes = args.csv.read_bytes()
        raw_metadata = json.loads(args.metadata.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        print(f"Could not read the input files ({type(exc).__name__}); nothing was changed.")
        return 2

    load_dotenv(ENV_FILE)  # never overrides variables already set
    url = os.environ.get(args.database_url_env, "").strip()
    if not url:
        print(f"{args.database_url_env} is not set; nothing was changed.")
        return 2
    try:
        parsed = make_url(url)
        driver = parsed.get_dialect().driver
    except Exception:  # never echo the URL: it holds the password
        print(f"{args.database_url_env} is not a valid database URL; nothing was changed.")
        return 2
    if args.apply and args.confirm_host != (parsed.host or ""):
        print("--apply needs --confirm-host matching the database host; nothing was changed.")
        return 2

    engine = create_engine(url, connect_args={"prepare_threshold": None} if driver == "psycopg" else {})
    try:
        with engine.connect() as conn:
            tx = conn.begin()
            try:
                if not args.apply:
                    conn.execute(text("SET TRANSACTION READ ONLY"))
                crops, districts = historical_import.load_lookups(conn)
                validation = historical_import.validate_dataset(csv_bytes, raw_metadata, crops=crops,
                                                                districts=districts)
                problems = validation.errors + historical_import.conflicts(conn, validation)
                if problems:
                    tx.rollback()
                    print("The dataset was refused; nothing was changed:\n  " + "\n  ".join(problems[:200]))
                    return 3
                if args.apply:
                    inserted = historical_import.apply(conn, validation)
                    tx.commit()
                    print(f"Imported {inserted} rows from '{validation.metadata.source_key}' "
                          f"(sha256 {validation.sha256}).")
                else:
                    tx.rollback()
                    print(f"Dry run: {len(validation.rows)} valid rows for "
                          f"'{validation.metadata.source_key}' ({validation.metadata.reference_period}). "
                          "Run again with --apply --confirm-host <host> to import.")
            except BaseException:
                tx.rollback()
                raise
    finally:
        engine.dispose()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
