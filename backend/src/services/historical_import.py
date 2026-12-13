"""Validation and loading of official historical crop statistics (Milestone 6).

Used by scripts/import_historical_production.py. A dataset is one CSV file plus a JSON
metadata file describing where it came from. Nothing here creates crops or districts: every
row must name an existing crop and district, or the whole import is refused.

CSV columns (header row required, UTF-8):
    crop             crop_id (number) or the catalogue's English crop name
    district         district_id (number) or the district's English name
    reference_period must equal the metadata's reference_period, e.g. 2023-24
    season           optional: 'all' (annual, default) or a season such as aus / aman / boro
    production_tonnes  required, >= 0, at most two decimals
    area_hectares      optional, >= 0, at most two decimals

Metadata JSON keys: source_key, title, publisher, publication_year, reference_period,
geographic_level ('district'), url, methodology, license.
"""

from __future__ import annotations

import csv
import hashlib
import io
import re
import unicodedata
from dataclasses import dataclass, field
from decimal import Decimal, InvalidOperation
from typing import Any

from sqlalchemy import func, insert, select
from sqlalchemy.engine import Connection

from src.models.models import AgriDataSource, Crop, District, HistoricalCropProduction

PERIOD = re.compile(r"^[0-9]{4}(-[0-9]{2})?$")
SEASON = re.compile(r"^[a-z_]{1,40}$")
KEY = re.compile(r"^[a-z0-9][a-z0-9._-]{2,79}$")
REQUIRED_COLUMNS = {"crop", "district", "reference_period", "production_tonnes"}
OPTIONAL_COLUMNS = {"season", "area_hectares"}
MAX_ROWS = 50_000
# Older English spellings used in published tables -> current district names.
DISTRICT_ALIASES = {
    "bogra": "bogura", "jessore": "jashore", "comilla": "cumilla", "chittagong": "chattogram",
    "barisal": "barishal", "chapai nawabganj": "chapainawabganj", "nawabganj": "chapainawabganj",
    "maulvibazar": "moulvibazar", "netrokona": "netrakona", "jhalokati": "jhalokathi",
}


@dataclass
class Metadata:
    source_key: str
    title: str
    publisher: str
    publication_year: int
    reference_period: str
    geographic_level: str
    url: str | None = None
    methodology: str | None = None
    license: str | None = None


@dataclass
class ValidRow:
    crop_id: int
    district_id: int
    reference_period: str
    season: str
    production_tonnes: Decimal
    area_hectares: Decimal | None


@dataclass
class Validation:
    metadata: Metadata | None = None
    rows: list[ValidRow] = field(default_factory=list)
    errors: list[str] = field(default_factory=list)
    sha256: str = ""

    @property
    def ok(self) -> bool:
        return not self.errors and self.metadata is not None


def _norm(text: str) -> str:
    return " ".join(unicodedata.normalize("NFC", text).strip().lower().replace("-", " ").split())


def validate_metadata(raw: dict[str, Any]) -> tuple[Metadata | None, list[str]]:
    errors: list[str] = []
    if not isinstance(raw, dict):
        return None, ["metadata must be a JSON object"]
    unknown = set(raw) - set(Metadata.__dataclass_fields__)
    if unknown:
        errors.append(f"metadata has unknown keys: {sorted(unknown)}")
    for key in ("source_key", "title", "publisher", "reference_period", "geographic_level"):
        if not isinstance(raw.get(key), str) or not raw[key].strip():
            errors.append(f"metadata.{key} is required")
    year = raw.get("publication_year")
    if not isinstance(year, int) or not 1970 <= year <= 2100:
        errors.append("metadata.publication_year must be a year between 1970 and 2100")
    if isinstance(raw.get("source_key"), str) and not KEY.match(raw["source_key"]):
        errors.append("metadata.source_key: 3-80 characters, lowercase letters, digits, '.', '_' or '-'")
    if isinstance(raw.get("reference_period"), str) and not PERIOD.match(raw["reference_period"]):
        errors.append("metadata.reference_period must look like 2024 or 2023-24")
    if raw.get("geographic_level") != "district":
        errors.append("metadata.geographic_level must be 'district' (the only level supported)")
    for key in ("url", "methodology", "license"):
        if raw.get(key) is not None and not isinstance(raw[key], str):
            errors.append(f"metadata.{key} must be text")
    if isinstance(raw.get("url"), str) and raw["url"] and not raw["url"].startswith(("https://", "http://")):
        errors.append("metadata.url must be an http(s) link to the publication")
    if errors:
        return None, errors
    return Metadata(**{k: (v.strip() if isinstance(v, str) else v) for k, v in raw.items()}), []


def _decimal(text: str, label: str, line: int, errors: list[str], *, required: bool) -> Decimal | None:
    text = (text or "").strip().replace(",", "")
    if not text:
        if required:
            errors.append(f"line {line}: {label} is required")
        return None
    try:
        number = Decimal(text)
    except InvalidOperation:
        errors.append(f"line {line}: {label} '{text}' is not a number")
        return None
    if not number.is_finite() or number < 0:
        errors.append(f"line {line}: {label} must be 0 or more")
        return None
    if number != number.quantize(Decimal("0.01")):
        errors.append(f"line {line}: {label} has more than two decimals")
        return None
    if number >= Decimal("1e12"):
        errors.append(f"line {line}: {label} is too large")
        return None
    return number


def validate_dataset(csv_bytes: bytes, raw_metadata: dict[str, Any], *, crops: dict[int, str],
                     districts: dict[int, str]) -> Validation:
    """Check everything without touching the database. `crops` / `districts` map ids to
    English names, as loaded from the target database."""
    result = Validation(sha256=hashlib.sha256(csv_bytes).hexdigest())
    metadata, errors = validate_metadata(raw_metadata)
    result.metadata, result.errors = metadata, errors
    try:
        text = csv_bytes.decode("utf-8-sig")
    except UnicodeDecodeError:
        result.errors.append("the CSV file is not UTF-8")
        return result
    reader = csv.DictReader(io.StringIO(text))
    header = {(h or "").strip() for h in (reader.fieldnames or [])}
    missing = REQUIRED_COLUMNS - header
    if missing:
        result.errors.append(f"the CSV is missing columns: {sorted(missing)}")
        return result
    unknown = header - REQUIRED_COLUMNS - OPTIONAL_COLUMNS
    if unknown:
        result.errors.append(f"the CSV has unknown columns: {sorted(unknown)}")
        return result

    crop_by_name = {_norm(name): cid for cid, name in crops.items()}
    district_by_name = {_norm(name): did for did, name in districts.items()}
    seen: dict[tuple, int] = {}
    for index, raw in enumerate(reader, start=2):
        if index - 1 > MAX_ROWS:
            result.errors.append(f"more than {MAX_ROWS} rows")
            break
        row = {(k or "").strip(): (v or "").strip() for k, v in raw.items()}
        if not any(row.values()):
            continue
        line_errors: list[str] = []
        crop_text = row.get("crop", "")
        crop_id = int(crop_text) if crop_text.isdigit() and int(crop_text) in crops else crop_by_name.get(_norm(crop_text))
        if crop_id is None:
            line_errors.append(f"line {index}: crop '{crop_text}' is not in the crop catalogue")
        district_text = row.get("district", "")
        if district_text.isdigit():
            district_id = int(district_text) if int(district_text) in districts else None
        else:
            name = _norm(district_text)
            district_id = district_by_name.get(DISTRICT_ALIASES.get(name, name))
        if district_id is None:
            line_errors.append(f"line {index}: district '{district_text}' is not a known district")
        period = row.get("reference_period", "")
        if metadata is not None and period != metadata.reference_period:
            line_errors.append(f"line {index}: reference_period '{period}' differs from the metadata "
                               f"('{metadata.reference_period}')")
        season = (row.get("season") or "all").lower()
        if not SEASON.match(season):
            line_errors.append(f"line {index}: season '{season}' must be lowercase letters (e.g. all, aman, boro)")
        tonnes = _decimal(row.get("production_tonnes", ""), "production_tonnes", index, line_errors, required=True)
        area = _decimal(row.get("area_hectares", ""), "area_hectares", index, line_errors, required=False)
        if line_errors:
            result.errors.extend(line_errors)
            continue
        key = (crop_id, district_id, period, season)
        if key in seen:
            result.errors.append(f"line {index}: duplicates line {seen[key]} (same crop, district, period, season)")
            continue
        seen[key] = index
        result.rows.append(ValidRow(crop_id=crop_id, district_id=district_id, reference_period=period,
                                    season=season, production_tonnes=tonnes, area_hectares=area))
    if not result.rows and not result.errors:
        result.errors.append("the CSV has no data rows")
    by_crop: dict[int, set[str]] = {}
    for r in result.rows:
        by_crop.setdefault(r.crop_id, set()).add(r.season)
    for crop_id, seasons in by_crop.items():
        if "all" in seasons and len(seasons) > 1:
            result.errors.append(f"crop {crops[crop_id]}: mixes annual ('all') and seasonal rows; "
                                 "import annual and seasonal tables as separate datasets")
    return result


def load_lookups(conn: Connection) -> tuple[dict[int, str], dict[int, str]]:
    crops = {r.crop_id: r.name_en for r in conn.execute(select(Crop.crop_id, Crop.name_en))}
    districts = {r.district_id: r.name_en for r in conn.execute(select(District.district_id, District.name_en))}
    return crops, districts


def conflicts(conn: Connection, validation: Validation) -> list[str]:
    """Reasons the dataset cannot be imported into this database (duplicate protection)."""
    found: list[str] = []
    meta = validation.metadata
    if meta is None:
        return found
    if conn.execute(select(func.count()).select_from(AgriDataSource)
                    .where(AgriDataSource.source_key == meta.source_key)).scalar_one():
        found.append(f"source_key '{meta.source_key}' is already imported (datasets are never overwritten)")
    if conn.execute(select(func.count()).select_from(AgriDataSource)
                    .where(AgriDataSource.file_sha256 == validation.sha256)).scalar_one():
        found.append("this exact file was already imported under another source_key")
    return found


def apply(conn: Connection, validation: Validation) -> int:
    """Insert the source and its rows (caller owns the transaction). Returns rows inserted."""
    meta = validation.metadata
    assert meta is not None and validation.ok
    source_id = conn.execute(
        insert(AgriDataSource).values(
            source_key=meta.source_key, title=meta.title, publisher=meta.publisher,
            publication_year=meta.publication_year, reference_period=meta.reference_period,
            geographic_level=meta.geographic_level, url=meta.url, methodology=meta.methodology,
            license=meta.license, file_sha256=validation.sha256,
        ).returning(AgriDataSource.source_id)
    ).scalar_one()
    conn.execute(insert(HistoricalCropProduction), [
        {"source_id": source_id, "crop_id": r.crop_id, "district_id": r.district_id,
         "reference_period": r.reference_period, "season": r.season,
         "production_tonnes": r.production_tonnes, "area_hectares": r.area_hectares}
        for r in validation.rows
    ])
    return len(validation.rows)
