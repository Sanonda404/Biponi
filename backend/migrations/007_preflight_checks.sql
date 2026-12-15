-- ============================================================================
-- Read-only checks to run BEFORE 007_group_deals_and_user_upazila.sql. Changes nothing.
-- Every query should return the value noted next to it; anything else means stop and
-- look at the database first.
-- ============================================================================

-- 1. Migration 006 is in place (expect: 2 rows).
SELECT table_name FROM information_schema.tables
 WHERE table_schema = 'public' AND table_name IN ('community_badges', 'review_moderation_events');

-- 2. The tables 007 extends or references exist (expect: 5 rows).
SELECT table_name FROM information_schema.tables
 WHERE table_schema = 'public' AND table_name IN ('users', 'upazilas', 'unions', 'listings', 'orders');

-- 3. None of the new tables exist yet (expect: 0, or 5 when re-running 007).
--    Any other number, or 5 on a database 007 never ran on, means someone created them by
--    hand: compare their columns with 007 (query 3b) before running it. 007 never changes
--    a table that already exists, so a hand-made table keeps whatever it has.
SELECT count(*) FROM information_schema.tables
 WHERE table_schema = 'public'
   AND table_name IN ('group_sell', 'group_sell_members', 'group_buy', 'group_buy_members',
                      'listing_price_limits');

-- 3b. Columns of any such table that already exists (informational).
SELECT table_name, column_name, data_type, is_nullable, column_default
  FROM information_schema.columns
 WHERE table_schema = 'public'
   AND table_name IN ('group_sell', 'group_sell_members', 'group_buy', 'group_buy_members',
                      'listing_price_limits')
 ORDER BY table_name, ordinal_position;

-- 4. users.upazila_id (expect: 0 rows, or 1 row "integer" when it was added by hand or by
--    a previous run of 007; any other type means stop).
SELECT data_type FROM information_schema.columns
 WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'upazila_id';

-- 5. When users.upazila_id already exists: every value is a real upazila
--    (expect: 0). Skip this query when check 4 returned no row.
-- SELECT count(*) FROM public.users u
--  WHERE u.upazila_id IS NOT NULL
--    AND NOT EXISTS (SELECT 1 FROM public.upazilas z WHERE z.upazila_id = u.upazila_id);

-- 6. No index name 007 creates is used by another object (expect: 0, or 8 when re-running).
SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname = 'public'
   AND c.relname IN ('ix_users_upazila', 'ix_group_sell_status_created', 'ix_group_sell_creator',
                     'ix_group_sell_members_farmer', 'ix_group_buy_listing',
                     'ix_group_buy_status_created', 'ix_group_buy_creator',
                     'ix_group_buy_members_buyer');

-- 6b. users has at most one foreign key to upazilas (expect: 0, or 1 when the column was
--     added by hand or 007 already ran; 007 then keeps that one instead of adding another).
SELECT count(*) FROM pg_constraint
 WHERE conrelid = 'public.users'::regclass AND contype = 'f'
   AND confrelid = 'public.upazilas'::regclass;

-- 7. Users whose upazila 007 can fill in from their union, and users it cannot
--    (informational; the second group keeps no upazila until they set their location).
SELECT count(*) FILTER (WHERE union_id IS NOT NULL) AS users_with_union,
       count(*) FILTER (WHERE union_id IS NULL)     AS users_without_union
  FROM public.users;
