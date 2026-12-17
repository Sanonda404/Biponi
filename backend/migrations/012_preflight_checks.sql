-- ============================================================================
-- Read-only checks to run BEFORE 012_admin_payment_terms_and_disputes.sql. Changes nothing.
-- Every query should return the value noted next to it; anything else means stop and
-- look at the database first.
-- ============================================================================

-- 1. Migration 011 is in place (expect: 2 rows).
SELECT table_name FROM information_schema.tables
 WHERE table_schema = 'public' AND table_name IN ('district_agents', 'farmer_messages');

-- 2. The tables 012 changes exist (expect: 6 rows).
SELECT table_name FROM information_schema.tables
 WHERE table_schema = 'public'
   AND table_name IN ('users', 'driver_profiles', 'listings', 'offers', 'orders', 'disputes');

-- 3. None of the new columns exist yet (expect: 0 rows, or 16 when re-running 012).
SELECT table_name, column_name FROM information_schema.columns
 WHERE table_schema = 'public' AND (
       (table_name = 'users' AND column_name IN ('account_status', 'suspended_at', 'suspension_reason'))
    OR (table_name = 'driver_profiles' AND column_name = 'verification_note')
    OR (table_name = 'listings' AND column_name IN ('reviewed_by', 'reviewed_by_agent'))
    OR (table_name IN ('offers', 'orders') AND column_name IN ('payment_terms', 'advance_amount', 'balance_due_date'))
    OR (table_name = 'disputes' AND column_name IN ('admin_note', 'resolved_by', 'updated_at')))
 ORDER BY table_name, column_name;

-- 4. No order or person has two disputes in progress (expect: 0 rows). 012 adds a unique
--    index for this; a duplicate would make it fail. Decide on duplicates by hand first.
SELECT order_id, raised_by, count(*) FROM public.disputes
 WHERE status IN ('open', 'investigating') GROUP BY order_id, raised_by HAVING count(*) > 1;

-- 5. Counts (informational: 012 changes none of these rows).
SELECT 'users' AS t, count(*) FROM public.users
UNION ALL SELECT 'offers', count(*) FROM public.offers
UNION ALL SELECT 'orders', count(*) FROM public.orders
UNION ALL SELECT 'disputes', count(*) FROM public.disputes;
