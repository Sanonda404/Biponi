-- 002_preflight_checks.sql
-- READ ONLY. Run before 002_trade_transactions.sql and again after it.

-- BEFORE: each of the first four queries must return zero rows. If one returns rows the
-- migration would stop on that statement and change nothing; resolve the rows first.
-- The fifth lists orders already cancelled: they do not block 002 (its cancelled-at check is
-- added NOT VALID) but need their cancellation record restored before VALIDATE CONSTRAINT.
SELECT thread_id FROM public.offers WHERE status = 'pending' GROUP BY thread_id HAVING count(*) > 1;
SELECT listing_id, started_by FROM public.negotiation_threads
 WHERE thread_type = 'trade' AND status = 'open' GROUP BY 1, 2 HAVING count(*) > 1;
SELECT accepted_offer_id FROM public.orders WHERE accepted_offer_id IS NOT NULL GROUP BY 1 HAVING count(*) > 1;
SELECT listing_id, buyer_id FROM public.sample_requests
 WHERE status IN ('requested', 'approved', 'shipped') GROUP BY 1, 2 HAVING count(*) > 1;
SELECT order_id FROM public.orders WHERE status = 'cancelled';

-- Record the current definitions.
SELECT conname, pg_get_constraintdef(oid) FROM pg_constraint
 WHERE conname IN ('ck_offers_status', 'ck_sample_requests_status') ORDER BY 1;

-- AFTER: expect 13 index rows, both widened CHECK constraints, three new order columns and
-- sample_requests.request_note.
SELECT indexname FROM pg_indexes
 WHERE schemaname = 'public' AND (indexname LIKE 'ux\_%' OR indexname LIKE 'ix\_%')
   AND indexname <> 'ix_users_firebase_uid'
 ORDER BY 1;
SELECT column_name, data_type FROM information_schema.columns
 WHERE table_schema = 'public' AND table_name = 'orders' AND column_name LIKE 'cancel%' ORDER BY 1;
SELECT column_name, data_type FROM information_schema.columns
 WHERE table_schema = 'public' AND table_name = 'sample_requests' AND column_name = 'request_note';
