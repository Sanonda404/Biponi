-- ============================================================================
-- Read-only checks to run BEFORE 015_buy_request_selling_unit.sql. Changes nothing.
-- Every query should return the value noted next to it; anything else means stop and
-- look at the database first.
-- ============================================================================

-- 1. Migration 014 is in place (expect: 1 row).
SELECT table_name FROM information_schema.tables
 WHERE table_schema = 'public' AND table_name = 'delivery_handovers';

-- 2. The table 015 changes exists (expect: 1 row).
SELECT table_name FROM information_schema.tables
 WHERE table_schema = 'public' AND table_name = 'buy_requests';

-- 3. The column does not exist yet (expect: 0 rows, or 1 when re-running 015).
SELECT column_name FROM information_schema.columns
 WHERE table_schema = 'public' AND table_name = 'buy_requests' AND column_name = 'selling_unit';

-- 4. Buy requests that will read 'kg' (informational).
SELECT count(*) AS buy_requests FROM public.buy_requests;
