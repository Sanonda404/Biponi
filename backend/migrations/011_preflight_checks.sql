-- ============================================================================
-- Read-only checks to run BEFORE 011_district_agents_and_listing_review.sql. Changes nothing.
-- Every query should return the value noted next to it; anything else means stop and
-- look at the database first.
-- ============================================================================

-- 1. Migration 010 is in place (expect: 3 rows).
SELECT table_name FROM information_schema.tables
 WHERE table_schema = 'public' AND table_name IN ('farmer_crops', 'buy_requests', 'bids');

-- 2. The tables 011 references exist (expect: 3 rows).
SELECT table_name FROM information_schema.tables
 WHERE table_schema = 'public' AND table_name IN ('users', 'districts', 'listings');

-- 3. districts.district_id is an integer (expect: 1 row, integer). The agent tables refer to it.
SELECT data_type FROM information_schema.columns
 WHERE table_schema = 'public' AND table_name = 'districts' AND column_name = 'district_id';

-- 4. None of the new tables exist yet (expect: 0, or 2 when re-running 011).
--    Any other number means someone created one by hand: compare its columns with 011
--    (query 4b) first. 011 never changes a table that already exists.
SELECT count(*) FROM information_schema.tables
 WHERE table_schema = 'public' AND table_name IN ('district_agents', 'farmer_messages');

-- 4b. Columns of any such table that already exists (informational).
SELECT table_name, column_name, data_type, is_nullable, column_default
  FROM information_schema.columns
 WHERE table_schema = 'public' AND table_name IN ('district_agents', 'farmer_messages')
 ORDER BY table_name, ordinal_position;

-- 5. The listing columns 011 adds (expect: 0 rows, or 2 when re-running 011).
SELECT column_name, data_type FROM information_schema.columns
 WHERE table_schema = 'public' AND table_name = 'listings' AND column_name IN ('reject_reason', 'reviewed_at');

-- 6. The current listing status check (informational: 011 replaces it with a wider one).
SELECT pg_get_constraintdef(oid) FROM pg_constraint
 WHERE conrelid = 'public.listings'::regclass AND conname = 'ck_listings_status';

-- 7. Listings by status (informational: 011 changes no listing; existing ones keep their status).
SELECT status, count(*) FROM public.listings GROUP BY status ORDER BY status;

-- 8. gen_random_uuid() is available (expect: 1 row).
SELECT proname FROM pg_proc WHERE proname = 'gen_random_uuid' LIMIT 1;
