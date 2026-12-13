# Migration 003: listing description, selling unit, photo metadata

**Status: proposal, not applied.** It has been tested only on a temporary local PostgreSQL. Nothing has been run on Supabase.

| File | Purpose |
|---|---|
| `backend/migrations/003_listing_details_and_media.sql` | The migration: one transaction, additive, safe to run twice |
| `backend/migrations/003_preflight_checks.sql` | Read-only checks: section BEFORE and section AFTER |
| `backend/migrations/003_listing_details_and_media_rollback.sql` | Reverses 003 |
| `backend/tests/test_migration_003.py` | 10 tests on a throwaway PostgreSQL |

Requires migrations 000, 001 and 002. Migrations 000–002 are not modified.

## What it changes

### `listings`

| Column | Definition | Existing rows |
|---|---|---|
| `description` | `TEXT NULL`, CHECK 1–2000 characters | NULL |
| `selling_unit` | `VARCHAR(40) NOT NULL DEFAULT 'kg'`, CHECK `IN ('kg','piece')` | `'kg'`. No table rewrite (PostgreSQL 11+ default) |

The migration also adds a CHECK constraint named `ck_listings_piece_whole_numbers`. When `selling_unit = 'piece'`, it requires `quantity_kg` and `available_qty_kg` to be whole numbers.

**The amount columns keep their names.** `quantity_kg`, `available_qty_kg`, `asking_price_per_kg` and the related offer, order and sample columns now mean "amount in the listing's selling unit". Renaming them would break every query and API field for no gain. `ListingRef`, `ListingCard` and `FarmerListing` all return `selling_unit` next to them.

### `listing_media`

| Column | Definition | Purpose |
|---|---|---|
| `storage_path` | `TEXT NULL`, partial UNIQUE, CHECK `listings/<uuid>/<uuid>.(jpg\|png\|webp)` | Where the file is in Storage, so it can be deleted |
| `content_type` | `VARCHAR(40) NULL`, CHECK jpeg/png/webp | The real type, taken from the file's bytes |
| `byte_size` | `INTEGER NULL`, CHECK 1–5,242,880 | Size after metadata removal |
| `content_sha256` | `VARCHAR(64) NULL`, CHECK lower-case hex | Duplicate detection |
| `position` | `SMALLINT NOT NULL DEFAULT 0`, CHECK 0–99 | Display order; position 0 is the cover |
| `created_at` | `TIMESTAMPTZ NOT NULL DEFAULT now()` | Tie-breaker for order, and age for the orphan sweep |

The migration also adds these indexes:

- `ux_listing_media_storage_path`: unique `storage_path` where it is not null. One row per stored file.
- `ux_listing_media_listing_sha256`: unique `(listing_id, content_sha256)` where the hash is not null. The same picture can be on a listing only once, even when two uploads race.
- `ix_listing_media_listing_position` on `(listing_id, position, created_at)`. Used for the cover and gallery queries.

Rows from before 003 keep NULL metadata and position 0, and they still display: `storage_url` is unchanged.

## Compatibility review

| Area | Effect |
|---|---|
| **Orders** | No schema change. An order's `quantity_kg` and `price_per_kg` are in its listing's unit. The unit can never change, so an order can't mix units. `total_amount = price × quantity` holds for both units. |
| **Offers** | No schema change. `price_per_kg` means price per selling unit. For piece listings the service refuses fractional quantities with 422 *"This crop is sold by the piece: use a whole number."* |
| **Stock** | Unchanged mechanics: accepting an offer takes stock and cancelling an order restores it. Both work on the same numbers in the same unit. For piece listings, stock can only become a fractional number through a direct SQL edit, and the CHECK refuses that too. |
| **Samples** | No schema change. Piece listings accept 1–5 whole pieces (422 *"A sample can be 1 to 5 whole pieces."*). Kg listings keep 0.1–5 kg. Samples still never touch stock. |
| **Buyer marketplace** | Cards and detail now return `selling_unit` and `description`. Photos are ordered by `position`, so the cover is the first one. |
| **Crops** | Untouched. Maund crops are listed in kg, with no conversion. |
| **RLS / grants** | Untouched (the preflight compares owner and RLS before and after). |
| **Locks** | `ALTER TABLE` takes an ACCESS EXCLUSIVE lock on `listings` and `listing_media` for milliseconds (no rewrite; CHECK validation scans 0 rows today). `lock_timeout = 5s` means it gives up instead of queueing behind traffic. |

### Immutability

`crop_id` and `selling_unit` cannot be changed through the API. `ListingUpdateIn` forbids both fields, and sending either returns 422. No trigger enforces this in the database.

## Deploy order

1. Run the BEFORE section of `003_preflight_checks.sql` in the Supabase SQL Editor. Every check must give its expected result.
2. Run `003_listing_details_and_media.sql`.
3. Run the whole preflight file again. The AFTER section must give its expected results.
4. Deploy the Milestone 4 backend. **The new backend needs 003**: it reads `selling_unit`, `description` and `position`.
5. Set the storage environment variables and create the bucket (see [STORAGE.md](STORAGE.md)). Without them, photo uploads answer 503 and everything else works.

The old backend keeps working after step 2, because every new column has a default or allows NULL.

## Rollback

1. Deploy a backend without the Milestone 4 code first.
2. Export descriptions and photo metadata (the queries are in the header of the rollback file).
3. Run `003_listing_details_and_media_rollback.sql`.

**What is lost:** descriptions, and the photo metadata columns. Photos still display because `storage_url` is kept, but the backend can no longer delete their files.

**When it refuses:** while any listing is sold by the piece. After the rollback, those quantities and prices would read as kilograms, so the rollback stops instead of changing their meaning silently.

The rollback is safe to run twice, and 003 can be applied again afterwards.

## Tests (temporary PostgreSQL 18, never Supabase)

`backend/tests/test_migration_003.py` has 10 tests, all passing. They cover:

- The columns, constraints and indexes exist and are validated.
- Existing listings read as kg with no description. An existing photo keeps its URL, with position 0. Offers, orders and samples are unchanged.
- Running 003 twice changes nothing.
- Every check rejects bad values and accepts good ones: unit, description length, whole pieces, type, size, hash, position, path, duplicate path, and duplicate picture on the same listing. The same picture on another listing is allowed.
- A piece listing can have sample requests.
- **Atomic:** a pre-existing over-long description makes 003 fail and leaves the schema exactly as it was.
- The preflight BEFORE section runs inside a READ ONLY transaction and changes nothing. After 003, the whole file runs read-only.
- The rollback restores the exact 002 schema, keeps every row, can be re-run, and 003 applies again after it.
- The rollback refuses while a listing is sold by the piece.

The migration 002 tests now build their database without 003 (`apply_listing_migration=False`), so they still test 002 on its own.

Run them:

```
BIPONI_PG_TEST_URL=postgresql://postgres@127.0.0.1:54329/biponi_it \
  ./.venv312/Scripts/python.exe -m pytest tests/test_migration_003.py
```
