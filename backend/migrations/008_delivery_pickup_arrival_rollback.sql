-- ============================================================================
-- Rollback for 008_delivery_pickup_arrival.sql: restores the 004 milestone constraints.
--
-- It deletes nothing. If any delivery already recorded "Arrived at pickup" (10), the old
-- constraints cannot hold, so the rollback stops with an error and changes nothing: decide
-- what to do with those rows first (008_preflight_checks.sql, query 4, lists them).
-- The backend keeps working after a rollback: it skips milestone 10 when the database does
-- not allow it.
-- Safe to re-run.
-- ============================================================================
BEGIN;
SET LOCAL lock_timeout = '10s';
SET LOCAL statement_timeout = '60s';

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM public.delivery_progress WHERE progress_pct = 10 OR previous_pct = 10) THEN
        RAISE EXCEPTION 'Rollback of 008 stopped: some deliveries recorded "Arrived at pickup" (milestone 10). Nothing was changed.';
    END IF;
END
$$;

ALTER TABLE public.delivery_progress DROP CONSTRAINT IF EXISTS ck_delivery_progress_progress_pct;
ALTER TABLE public.delivery_progress ADD CONSTRAINT ck_delivery_progress_progress_pct
    CHECK (progress_pct IN (0, 25, 50, 75, 100));

ALTER TABLE public.delivery_progress DROP CONSTRAINT IF EXISTS ck_delivery_progress_previous_pct;
ALTER TABLE public.delivery_progress ADD CONSTRAINT ck_delivery_progress_previous_pct
    CHECK (previous_pct IS NULL OR (previous_pct IN (0, 25, 50, 75) AND progress_pct > previous_pct));

COMMIT;
