-- ============================================================================
-- Read-only checks to run BEFORE 013_media_and_chat_attachments.sql. Changes nothing.
-- Every query should return the value noted next to it; anything else means stop and
-- look at the database first.
-- ============================================================================

-- 1. Migration 012 is in place (expect: 1 row).
SELECT column_name FROM information_schema.columns
 WHERE table_schema = 'public' AND table_name = 'orders' AND column_name = 'payment_terms';

-- 2. The tables 013 refers to exist (expect: 4 rows).
SELECT table_name FROM information_schema.tables
 WHERE table_schema = 'public' AND table_name IN ('users', 'listings', 'buy_requests', 'chat_messages');

-- 3. None of the new tables exist yet (expect: 0 rows, or 3 when re-running 013).
SELECT table_name FROM information_schema.tables
 WHERE table_schema = 'public' AND table_name IN ('media_assets', 'listing_media_assets', 'buy_request_media');

-- 4. None of the new chat columns exist yet (expect: 0 rows, or 3 when re-running 013).
SELECT column_name FROM information_schema.columns
 WHERE table_schema = 'public' AND table_name = 'chat_messages'
   AND column_name IN ('media_asset_id', 'client_message_id', 'deleted_at');

-- 5. gen_random_uuid() is available (expect: 1 row).
SELECT gen_random_uuid() IS NOT NULL AS ok;

-- 6. Counts (informational: 013 changes none of these rows).
SELECT 'chat_messages' AS t, count(*) FROM public.chat_messages
UNION ALL SELECT 'listings', count(*) FROM public.listings
UNION ALL SELECT 'buy_requests', count(*) FROM public.buy_requests;
