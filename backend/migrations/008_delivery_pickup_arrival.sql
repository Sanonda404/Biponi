-- ============================================================================
-- Migration 008: the "Arrived at pickup" delivery milestone.
-- ADDITIVE ONLY: no table, column or row is added, changed or removed. Two CHECK constraints
-- on delivery_progress are replaced by wider ones that every existing row already meets.
--
-- Live delivery tracking now follows the driver's real stages:
--   0   Assigned            (recorded when the driver is chosen; "Start" = heading to pickup)
--   10  Arrived at pickup   NEW: the driver reached the farm or collection point
--   25  Harvest picked up
--   50  Heading to buyer
--   75  Arrived at destination
--   100 Delivered
-- Only the driver assigned to a job reports milestones, one step at a time, enforced by the
-- backend (src/services/delivery_services.py). Until 008 runs, the backend skips milestone 10
-- (it reads the constraint), so the code works before and after this migration.
--
-- Requires 000-007 (run 008_preflight_checks.sql first). Safe to re-run.
-- Undo with 008_delivery_pickup_arrival_rollback.sql.
-- Never run automatically against production: a person applies it after review.
-- ============================================================================
BEGIN;
SET LOCAL lock_timeout = '10s';     -- give up instead of queueing behind live traffic
SET LOCAL statement_timeout = '60s';

ALTER TABLE public.delivery_progress DROP CONSTRAINT IF EXISTS ck_delivery_progress_progress_pct;
ALTER TABLE public.delivery_progress ADD CONSTRAINT ck_delivery_progress_progress_pct
    CHECK (progress_pct IN (0, 10, 25, 50, 75, 100));

ALTER TABLE public.delivery_progress DROP CONSTRAINT IF EXISTS ck_delivery_progress_previous_pct;
ALTER TABLE public.delivery_progress ADD CONSTRAINT ck_delivery_progress_previous_pct
    CHECK (previous_pct IS NULL OR (previous_pct IN (0, 10, 25, 50, 75) AND progress_pct > previous_pct));

COMMIT;
