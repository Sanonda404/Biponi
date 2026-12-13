-- ============================================================================
-- Rollback for 005_agricultural_intelligence_and_tracking.sql.
--
-- WARNING: this drops the imported historical statistics (agri_data_sources,
-- historical_crop_production) and all live-tracking state (delivery_tracking,
-- driver_location_pings) WITH THEIR DATA. Export anything you need first.
-- Tables and columns from 000-004 are not touched. Safe to re-run.
-- ============================================================================
BEGIN;
SET LOCAL lock_timeout = '10s';
SET LOCAL statement_timeout = '60s';

DROP INDEX IF EXISTS public.ix_upazilas_district;
DROP INDEX IF EXISTS public.ix_unions_upazila;
DROP INDEX IF EXISTS public.ix_orders_status_confirmed;
DROP INDEX IF EXISTS public.ix_listings_union;
DROP INDEX IF EXISTS public.ix_listings_crop_status;

DROP TABLE IF EXISTS public.driver_location_pings;
DROP TABLE IF EXISTS public.delivery_tracking;
DROP TABLE IF EXISTS public.historical_crop_production;
DROP TABLE IF EXISTS public.agri_data_sources;

COMMIT;
