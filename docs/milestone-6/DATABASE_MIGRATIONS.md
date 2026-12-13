# Migration 005: agricultural intelligence and live tracking

| File | Purpose |
|---|---|
| `backend/migrations/005_preflight_checks.sql` | 5 read-only checks; run first |
| `backend/migrations/005_agricultural_intelligence_and_tracking.sql` | The migration: additive and re-runnable (`IF NOT EXISTS`), in one transaction, with `lock_timeout` 10 s and `statement_timeout` 60 s |
| `backend/migrations/005_agricultural_intelligence_and_tracking_rollback.sql` | Drops only what 005 created (**with its data**). Re-runnable. |

**Requires:** migrations 000–004 (005 is stacked on Milestone 5's 004). Nothing in 000–004 is modified, dropped or rewritten.

## What it adds

| Object | Notes |
|---|---|
| `agri_data_sources` | One row per imported official publication. `source_key` is unique; `file_sha256` must be 64 hex characters; `reference_period` must look like `YYYY` or `YYYY-YY`; `geographic_level` must be `district`. |
| `historical_crop_production` | Columns: `source_id` → `agri_data_sources` (CASCADE), `crop_id` → `crops` (RESTRICT), `district_id` → `districts` (RESTRICT), `reference_period`, `season` (lowercase, default `all`), `production_tonnes` (≥ 0, NOT NULL), `area_hectares` (≥ 0). Unique on (source, crop, district, period, season); indexed on (crop, period). |
| `delivery_tracking` | One row per transport job (PK `job_id` → `transport_jobs`, CASCADE); `driver_id` → `users`. Status (`active`, `paused` or `stopped`), `consent_at` NOT NULL, timestamps, `stop_reason` (`driver`, `delivered` or `cancelled`), last position. Checks tie `stopped` to `stopped_at` and require lat/lng together. |
| `driver_location_pings` | The trail while sharing: (`job_id` → CASCADE, `driver_id`, `lat`, `lng`, `accuracy_m`, `recorded_at`), indexed on (job, time DESC). It is emptied when sharing stops. |
| Indexes on existing tables | `ix_listings_crop_status (crop_id, status)`, `ix_listings_union (union_id)`, `ix_orders_status_confirmed (status, confirmed_at)`, `ix_unions_upazila (upazila_id)`, `ix_upazilas_district (district_id)` |

Row-level security is **enabled with no policies** on the four new tables. Supabase's public REST/Realtime roles cannot read them; the FastAPI backend's database role can.

There is **no seed data**: no crops, no statistics, no tracking rows.

## Tested on a temporary PostgreSQL (not Supabase)

`backend/tests/test_migration_005.py` runs against a throwaway database (`BIPONI_PG_TEST_URL`). It checks that:

- 005 applies on top of 000–004 with existing rows, which are kept unchanged;
- running 005 a second time is a no-op;
- the constraints reject bad rows: a bad period format, a level other than district, a duplicate source key, negative tonnes, a malformed season, a duplicate production row, an unknown tracking status, `stopped` without `stopped_at`, half a position, and an out-of-range ping;
- the preflight file is read-only;
- rollback returns the schema to exactly the 004 state, and 005 can be applied again afterwards.

`tests/pg_support.py` applies 005 after 004 by default, so every PostgreSQL integration test (Milestones 3–6) runs on the full schema. `test_postgres_integration.py` compares the SQLAlchemy models with the migrated database.

## Applying it to Supabase

The steps are in [DEPLOYMENT_GUIDE.md](DEPLOYMENT_GUIDE.md#database). In short: back up, run the preflight checks, run 005 in the SQL editor (or with `psql -v ON_ERROR_STOP=1 -f`), and check the results. Do this **only** after Milestone 5's migration 004 is live.

The index builds take a short lock on `listings`, `orders`, `unions` and `upazilas`. They are fast at current table sizes. If tables grow large, build the indexes with `CREATE INDEX CONCURRENTLY` outside the transaction first; 005's `IF NOT EXISTS` then skips them.
