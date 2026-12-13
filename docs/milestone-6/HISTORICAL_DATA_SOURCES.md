# Historical (2025) production data

## Status: no data imported

**No official 2025 figures are bundled with or imported into Biponi.** This milestone delivers the storage, validation, import pipeline and display. Until an administrator imports a verified dataset, every screen says the figures are "Not available yet". Biponi never estimates or invents production figures.

At the time of writing, district-level production for the 2024–25 / 2025 crop year had not been verified as published in a machine-readable form. Its candidate sources are listed below. Import a dataset only after checking the published table yourself.

## Acceptable sources

| Publisher | Publication | Typical coverage |
|---|---|---|
| Bangladesh Bureau of Statistics (BBS) | *Yearbook of Agricultural Statistics* (annual); district tables of the major and minor crops | area (acres or hectares) and production (metric tonnes) by district and season |
| Department of Agricultural Extension (DAE) | Crop production reports, district-wise statistics | area and production by district |

Rules:

- Use the official publication (PDF or Excel) from bbs.gov.bd or dae.gov.bd. Do not use news articles, secondary compilations or model estimates.
- Convert units yourself and say so in `methodology`. For example, acres × 0.404686 = hectares; the stored production is always **metric tonnes**.
- One file covers one source and one reference period.

## Storage (migration 005)

- `agri_data_sources` holds one row per imported publication. Columns: `source_key` (unique), `title`, `publisher`, `publication_year`, `reference_period` (`2025` or `2024-25`), `geographic_level` (`district`), `url`, `methodology`, `license`, `file_sha256` (the SHA-256 of the imported CSV) and `imported_at`.
- `historical_crop_production` holds one row per source, crop, district, period and season, with `production_tonnes` (required, at least 0) and `area_hectares` (optional). A unique key prevents duplicate rows. Crops and districts must already exist; the import never creates them.

## Import pipeline

Code: `backend/src/services/historical_import.py`, `backend/scripts/import_historical_production.py`.

### 1. CSV (UTF-8)

| Column | Required | Notes |
|---|---|---|
| `crop` | yes | crop id, or the exact English catalogue name |
| `district` | yes | district id, or name (old spellings such as Bogra or Chittagong are accepted) |
| `reference_period` | yes | must equal the metadata's period |
| `production_tonnes` | yes | at least 0, at most 2 decimals; thousands separators allowed |
| `season` | no | `all` (default) or a lowercase season such as `aman`, `boro`, `rabi`. A crop's rows must not mix `all` with seasons. |
| `area_hectares` | no | at least 0, at most 2 decimals |

### 2. Metadata JSON

```json
{
  "source_key": "bbs-yas-2025-potato",
  "title": "Yearbook of Agricultural Statistics 2025, Table 2.x",
  "publisher": "Bangladesh Bureau of Statistics",
  "publication_year": 2026,
  "reference_period": "2024-25",
  "geographic_level": "district",
  "url": "https://bbs.gov.bd/...",
  "methodology": "Production in metric tonnes as published; area converted from acres (x 0.404686).",
  "license": "Government of Bangladesh publication"
}
```

### 3. Dry run (default)

The dry run validates everything inside a READ ONLY transaction and prints what it would import:

```sh
cd backend
python -m scripts.import_historical_production --csv potato-2025.csv --metadata potato-2025.json
```

### 4. Apply

Apply only after the dry run is clean, and after a backup:

```sh
python -m scripts.import_historical_production --csv potato-2025.csv --metadata potato-2025.json \
  --apply --confirm-host <the database host you intend to change>
```

How the import behaves:

- The whole file is imported in one transaction, or nothing is.
- A `source_key`, or a file (by SHA-256) that was already imported, is refused. Datasets are never overwritten.
- The database URL is read from `DATABASE_URL`, or the variable named by `--database-url-env`. It is never printed.

### Checks

The validator rejects:

- unknown or missing columns
- unknown crops or districts
- a period different from the metadata's
- negative values, values with more than two decimals, or values that aren't numbers
- duplicate rows
- mixing an annual row with seasonal rows for one crop
- bad metadata (key format, year, period format, level, URL scheme)

## Display

- **Panel:** `GET /api/intelligence/historical?crop_id=…&period=…` returns the rows (district, tonnes, hectares, source key) and full source records. The panel shows the top 10 districts and cites every source, with a link.
- **Ranking:** the Top 5 "Official production" ranking uses the same rows.
