-- ============================================================================
-- Read-only checks to run BEFORE 005_agricultural_intelligence_and_tracking.sql.
-- Changes nothing. Every query should return the value noted next to it; anything
-- else means stop and look at the data first.
-- ============================================================================

-- 1. Migration 004 is in place (expect: 1 row).
SELECT table_name FROM information_schema.tables
 WHERE table_schema = 'public' AND table_name = 'transport_offers';

-- 2. The tables 005 references exist (expect: 5 rows).
SELECT table_name FROM information_schema.tables
 WHERE table_schema = 'public'
   AND table_name IN ('crops', 'districts', 'transport_jobs', 'users', 'listings');

-- 3. None of the new tables exist yet (expect: 0, or 4 when re-running 005).
SELECT count(*) FROM information_schema.tables
 WHERE table_schema = 'public'
   AND table_name IN ('agri_data_sources', 'historical_crop_production', 'delivery_tracking', 'driver_location_pings');

-- 4. No index name 005 creates is used by another object (expect: 0, or 5 when re-running).
SELECT count(*) FROM pg_indexes
 WHERE schemaname = 'public'
   AND indexname IN ('ix_listings_crop_status', 'ix_listings_union', 'ix_orders_status_confirmed',
                     'ix_unions_upazila', 'ix_upazilas_district');

-- 5. Sizes of the indexed tables (informational: index builds take a short lock).
SELECT (SELECT count(*) FROM public.listings) AS listings,
       (SELECT count(*) FROM public.orders)   AS orders,
       (SELECT count(*) FROM public.unions)   AS unions;
