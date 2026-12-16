"""LOCAL DEVELOPMENT ONLY: fill divisions, districts, upazilas and unions from the boundary files
bundled with the frontend (frontend/public/geo, geoBoundaries gbOpen; see its README).

Dry run by default: prints what would change and changes nothing.
    python -m seeds.seed_dev_geography
    python -m seeds.seed_dev_geography --apply --confirm-host 127.0.0.1

Why this exists: a fresh local database has no places, so registration, listings and the
marketplace filters cannot be used. Production's places came from elsewhere; this script is
NOT a way to load or change production data:
  * it refuses any database whose host is not 127.0.0.1, localhost or ::1;
  * --apply needs --confirm-host equal to that host;
  * IDs: districts keep the bundled Biponi district id; divisions use the 8 ids of the
    bangladesh-geocode list the districts come from; upazilas use the bundled upazila key;
    unions are numbered 1..N in a fixed order (district, upazila, English name). Apart from
    the districts they are NOT production ids;
  * Bangla names: divisions (the 8 official names), districts (bundled) and upazilas (matched
    by name within the district in frontend/src/data/bangladesh-map.json) are real. Unions
    have no Bangla name in the bundled files, so name_bn repeats the English name; the
    summary counts every such placeholder;
  * rows are only inserted (ON CONFLICT DO NOTHING): an existing row is never changed or
    deleted. The run stops without writing if an existing id holds a different place.
The connection URL is never printed.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path

from dotenv import load_dotenv
from sqlalchemy import create_engine, text
from sqlalchemy.engine import make_url

BACKEND = Path(__file__).resolve().parents[1]
GEO = BACKEND.parent / "frontend" / "public" / "geo"
BANGLA_MAP = BACKEND.parent / "frontend" / "src" / "data" / "bangladesh-map.json"
LOCAL_HOSTS = {"127.0.0.1", "localhost", "::1"}

# English name as spelled in the boundary files -> (division_id, English name, Bangla name).
DIVISIONS = {
    "Chittagong": (1, "Chattogram", "চট্টগ্রাম"),
    "Rajshani": (2, "Rajshahi", "রাজশাহী"),  # the boundary files spell it "Rajshani"
    "Rajshahi": (2, "Rajshahi", "রাজশাহী"),
    "Khulna": (3, "Khulna", "খুলনা"),
    "Barisal": (4, "Barishal", "বরিশাল"),
    "Sylhet": (5, "Sylhet", "সিলেট"),
    "Dhaka": (6, "Dhaka", "ঢাকা"),
    "Rangpur": (7, "Rangpur", "রংপুর"),
    "Mymensingh": (8, "Mymensingh", "ময়মনসিংহ"),
}


def _features(path: Path) -> list[dict]:
    return json.loads(path.read_text(encoding="utf-8"))["features"]


def _geom(feature: dict) -> str | None:
    geometry = feature.get("geometry")
    return json.dumps(geometry, separators=(",", ":")) if geometry else None


def _key(name: str) -> str:
    return "".join(ch for ch in name.lower() if ch.isalnum())


def build_rows() -> dict[str, list[dict]]:
    divisions: dict[int, dict] = {}
    for feature in _features(GEO / "divisions.json"):
        division_id, name_en, name_bn = DIVISIONS[feature["properties"]["name"]]
        divisions[division_id] = {"id": division_id, "parent": None, "name_en": name_en, "name_bn": name_bn,
                                  "geom": _geom(feature)}

    districts = []
    for feature in _features(GEO / "districts.json"):
        p = feature["properties"]
        districts.append({"id": int(p["id"]), "parent": DIVISIONS[p["division"]][0], "name_en": p["name"],
                          "name_bn": p.get("name_bn") or p["name"], "geom": _geom(feature)})

    bangla = {}
    for u in json.loads(BANGLA_MAP.read_text(encoding="utf-8"))["upazilas"]:
        bangla.setdefault((int(u["district"]), _key(u["name"])), u["bn"])

    upazilas, unions = [], []
    for path in sorted((GEO / "upazilas").glob("*.json"), key=lambda p: int(p.stem)):
        for feature in _features(path):
            p = feature["properties"]
            name_bn = bangla.get((int(p["district_id"]), _key(p["name"])))
            upazilas.append({"id": int(p["key"]), "parent": int(p["district_id"]), "name_en": p["name"],
                             "name_bn": name_bn or p["name"], "placeholder": name_bn is None,
                             "geom": _geom(feature)})
    raw_unions = []
    for path in sorted((GEO / "unions").glob("*.json"), key=lambda p: int(p.stem)):
        for feature in _features(path):
            p = feature["properties"]
            raw_unions.append((int(p["district_id"]), int(p["upazila_key"]), p["name"], feature))
    raw_unions.sort(key=lambda r: (r[0], r[1], r[2].lower()))
    for number, (_district, upazila_key, name, feature) in enumerate(raw_unions, start=1):
        unions.append({"id": number, "parent": upazila_key, "name_en": name, "name_bn": name,
                       "placeholder": True, "geom": _geom(feature)})

    for rows in (districts, upazilas, unions):
        for row in rows:  # VARCHAR(80) columns
            row["name_en"], row["name_bn"] = row["name_en"][:80], row["name_bn"][:80]
    return {"divisions": list(divisions.values()), "districts": districts, "upazilas": upazilas, "unions": unions}


# Simplified outlines can self-intersect; ST_MakeValid repairs them and the polygon part is kept.
VALID_GEOM = "ST_Multi(ST_CollectionExtract(ST_MakeValid(ST_SetSRID(ST_GeomFromGeoJSON({}), 4326)), 3))"

TABLES = (  # table, id column, parent column
    ("divisions", "division_id", None),
    ("districts", "district_id", "division_id"),
    ("upazilas", "upazila_id", "district_id"),
    ("unions", "union_id", "upazila_id"),
)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--apply", action="store_true", help="write the rows (default: dry run)")
    parser.add_argument("--confirm-host", help="must equal the database host when --apply is given")
    args = parser.parse_args(argv)

    load_dotenv(BACKEND / ".env")
    url = os.getenv("DATABASE_URL")
    if not url:
        print("DATABASE_URL is not set.")
        return 2
    host = make_url(url).host or ""
    if host not in LOCAL_HOSTS:
        print("Refusing: this loader is for a local development database only (host is not localhost).")
        return 2
    if args.apply and args.confirm_host != host:
        print("Refusing: --apply needs --confirm-host equal to the database host.")
        return 2

    rows = build_rows()
    engine = create_engine(url)
    with engine.begin() as conn:
        if not args.apply:
            conn.execute(text("SET TRANSACTION READ ONLY"))
        conn.execute(text("SET LOCAL search_path = public, extensions"))
        summary = []
        for table, id_col, parent_col in TABLES:
            existing = {r[0]: r[1] for r in conn.execute(text(f"SELECT {id_col}, name_en FROM {table}"))}
            conflicts = [r for r in rows[table] if r["id"] in existing and existing[r["id"]] != r["name_en"]]
            if conflicts:
                print(f"Stopping: {len(conflicts)} {table} id(s) already hold a different place, e.g. "
                      f"{conflicts[0]['id']} ({existing[conflicts[0]['id']]} vs {conflicts[0]['name_en']}).")
                return 1
            new = [r for r in rows[table] if r["id"] not in existing]
            placeholders = sum(1 for r in rows[table] if r.get("placeholder"))
            summary.append(f"{table}: {len(new)} to insert, {len(rows[table]) - len(new)} already present"
                           + (f", {placeholders} with the English name as Bangla placeholder" if placeholders else ""))
            if args.apply and new:
                cols = f"{id_col}, " + (f"{parent_col}, " if parent_col else "") + "name_en, name_bn, geom"
                vals = ":id, " + (":parent, " if parent_col else "") + \
                    ":name_en, :name_bn, " + VALID_GEOM.format(":geom")
                conn.execute(text(f"INSERT INTO {table} ({cols}) VALUES ({vals}) ON CONFLICT ({id_col}) DO NOTHING"),
                             [{k: r[k] for k in ("id", "parent", "name_en", "name_bn", "geom")} for r in new])
        if args.apply:
            conn.execute(text("SELECT setval(pg_get_serial_sequence('divisions', 'division_id'),"
                              " (SELECT max(division_id) FROM divisions))"))
    print(("Applied" if args.apply else "Dry run") + ":")
    for line in summary:
        print("  " + line)
    return 0


if __name__ == "__main__":
    sys.exit(main())
