-- ============================================================================
-- Rollback for 004_transport_and_delivery.sql.
--
-- WARNING: this removes the transport_offers table and the columns 004 added, WITH THEIR
-- DATA (fare negotiations, verification status, job history timestamps, progress authors).
-- Export anything you need first. Tables and columns from 000-003 are not touched.
-- Safe to re-run.
-- ============================================================================
BEGIN;
SET LOCAL lock_timeout = '10s';
SET LOCAL statement_timeout = '60s';

DROP INDEX IF EXISTS public.ix_notifications_user_sent;
DROP INDEX IF EXISTS public.ix_transport_jobs_requested_by;
DROP INDEX IF EXISTS public.ix_transport_jobs_driver_status;
DROP INDEX IF EXISTS public.ix_transport_jobs_status_created;
DROP INDEX IF EXISTS public.ix_transport_job_orders_order;

DROP INDEX IF EXISTS public.ix_delivery_progress_job_reported;
DROP INDEX IF EXISTS public.ux_delivery_progress_job_pct;
ALTER TABLE public.delivery_progress DROP CONSTRAINT IF EXISTS ck_delivery_progress_note_length;
ALTER TABLE public.delivery_progress DROP CONSTRAINT IF EXISTS ck_delivery_progress_previous_pct;
ALTER TABLE public.delivery_progress
    DROP COLUMN IF EXISTS previous_pct,
    DROP COLUMN IF EXISTS driver_id;

ALTER TABLE public.transport_jobs DROP CONSTRAINT IF EXISTS fk_transport_jobs_accepted_offer;
DROP TABLE IF EXISTS public.transport_offers;

ALTER TABLE public.transport_jobs DROP CONSTRAINT IF EXISTS ck_transport_jobs_cancelled_at_matches_status;
ALTER TABLE public.transport_jobs DROP CONSTRAINT IF EXISTS ck_transport_jobs_load_positive;
ALTER TABLE public.transport_jobs DROP CONSTRAINT IF EXISTS ck_transport_jobs_cancellation_reason_length;
ALTER TABLE public.transport_jobs DROP CONSTRAINT IF EXISTS ck_transport_jobs_conditions_length;
ALTER TABLE public.transport_jobs DROP CONSTRAINT IF EXISTS ck_transport_jobs_dates;
ALTER TABLE public.transport_jobs DROP CONSTRAINT IF EXISTS ck_transport_jobs_required_vehicle_type;
ALTER TABLE public.transport_jobs
    DROP COLUMN IF EXISTS cancellation_reason,
    DROP COLUMN IF EXISTS cancelled_by,
    DROP COLUMN IF EXISTS cancelled_at,
    DROP COLUMN IF EXISTS completed_at,
    DROP COLUMN IF EXISTS started_at,
    DROP COLUMN IF EXISTS assigned_at,
    DROP COLUMN IF EXISTS accepted_offer_id,
    DROP COLUMN IF EXISTS conditions,
    DROP COLUMN IF EXISTS required_vehicle_type,
    DROP COLUMN IF EXISTS expected_delivery_date,
    DROP COLUMN IF EXISTS pickup_date,
    DROP COLUMN IF EXISTS created_at,
    DROP COLUMN IF EXISTS requested_by;

ALTER TABLE public.driver_profiles DROP CONSTRAINT IF EXISTS ck_driver_profiles_last_location;
ALTER TABLE public.driver_profiles DROP CONSTRAINT IF EXISTS ck_driver_profiles_verification_status;
ALTER TABLE public.driver_profiles
    DROP COLUMN IF EXISTS updated_at,
    DROP COLUMN IF EXISTS last_located_at,
    DROP COLUMN IF EXISTS last_lng,
    DROP COLUMN IF EXISTS last_lat,
    DROP COLUMN IF EXISTS verified_at,
    DROP COLUMN IF EXISTS verification_status;

COMMIT;
