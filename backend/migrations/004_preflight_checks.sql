-- ============================================================================
-- Read-only checks to run BEFORE 004_transport_and_delivery.sql. Changes nothing.
-- Every query should return the value noted next to it; anything else means stop and
-- look at the data first.
-- ============================================================================

-- 1. Migrations 002 and 003 are in place (expect: 2 rows).
SELECT column_name FROM information_schema.columns
 WHERE table_schema = 'public'
   AND ((table_name = 'orders' AND column_name = 'cancelled_at')
     OR (table_name = 'listings' AND column_name = 'selling_unit'));

-- 2. The tables 004 extends exist (expect: 5 rows).
SELECT table_name FROM information_schema.tables
 WHERE table_schema = 'public'
   AND table_name IN ('driver_profiles', 'transport_jobs', 'transport_job_orders', 'delivery_progress', 'notifications');

-- 3. No unexpected transport_offers table already (expect: 0, or 1 when re-running 004).
SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'transport_offers';

-- 4. ux_delivery_progress_job_pct can be built: no milestone recorded twice (expect: 0 rows).
SELECT job_id, progress_pct, count(*) FROM public.delivery_progress
 GROUP BY job_id, progress_pct HAVING count(*) > 1;

-- 5. Row counts touched by new defaults (informational).
SELECT (SELECT count(*) FROM public.driver_profiles)   AS driver_profiles,
       (SELECT count(*) FROM public.transport_jobs)    AS transport_jobs,
       (SELECT count(*) FROM public.delivery_progress) AS delivery_progress;

-- 6. Existing cancelled jobs (expect: 0; the NOT VALID status check skips old rows, but
--    such rows would need cancelled_at before they can next be updated).
SELECT count(*) FROM public.transport_jobs WHERE status = 'cancelled';
