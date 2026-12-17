-- ============================================================================
-- Read-only checks to run BEFORE 010_buy_requests_and_bids.sql. Changes nothing.
-- Every query should return the value noted next to it; anything else means stop and
-- look at the database first.
-- ============================================================================

-- 1. Migration 009 is in place (expect: 2 rows).
SELECT table_name FROM information_schema.tables
 WHERE table_schema = 'public' AND table_name IN ('order_payments', 'ledger_entries');

-- 2. The tables 010 references exist (expect: 7 rows).
SELECT table_name FROM information_schema.tables
 WHERE table_schema = 'public'
   AND table_name IN ('users', 'crops', 'orders', 'divisions', 'districts', 'upazilas', 'unions');

-- 3. None of the new tables exist yet (expect: 0, or 3 when re-running 010).
--    Any other number means someone created one by hand (for example from the SQL editor
--    while building the buy-posts feature): compare its columns with 010 (query 3b) first.
--    010 never changes a table that already exists.
SELECT count(*) FROM information_schema.tables
 WHERE table_schema = 'public' AND table_name IN ('farmer_crops', 'buy_requests', 'bids');

-- 3b. Columns of any such table that already exists (informational).
SELECT table_name, column_name, data_type, is_nullable, column_default
  FROM information_schema.columns
 WHERE table_schema = 'public' AND table_name IN ('farmer_crops', 'buy_requests', 'bids')
 ORDER BY table_name, ordinal_position;

-- 3c. Triggers on such tables (informational; expect 0 rows). 010 creates no trigger.
SELECT event_object_table, trigger_name, action_timing, event_manipulation
  FROM information_schema.triggers
 WHERE event_object_schema = 'public'
   AND event_object_table IN ('farmer_crops', 'buy_requests', 'bids', 'orders');

-- 4. orders.bid_id does not exist yet (expect: 0 rows, or 1 row of type uuid when re-running).
SELECT column_name, data_type, is_nullable FROM information_schema.columns
 WHERE table_schema = 'public' AND table_name = 'orders' AND column_name IN ('bid_id', 'listing_id');

-- 5. Every existing order has a listing (expect: 0). The new check
--    ck_orders_listing_or_bid needs every row to have a listing or a bid.
SELECT count(*) FROM public.orders WHERE listing_id IS NULL;

-- 6. No constraint name 010 creates on orders is taken (expect: 0, or 3 when re-running).
SELECT count(*) FROM pg_constraint
 WHERE conrelid = 'public.orders'::regclass
   AND conname IN ('fk_orders_bid_id', 'uq_orders_bid_id', 'ck_orders_listing_or_bid');

-- 7. gen_random_uuid() is available (expect: 1 row).
SELECT proname FROM pg_proc WHERE proname = 'gen_random_uuid' LIMIT 1;
