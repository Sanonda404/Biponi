-- ============================================================================
-- Read-only checks to run BEFORE 009_payments_and_settlement.sql. Changes nothing.
-- Every query should return the value noted next to it; anything else means stop and
-- look at the database first.
-- ============================================================================

-- 1. Migrations 004 and 007 are in place (expect: 3 rows).
SELECT table_name FROM information_schema.tables
 WHERE table_schema = 'public' AND table_name IN ('transport_jobs', 'transport_job_orders', 'group_buy');

-- 2. Migration 008 is in place: delivery_progress accepts milestone 10
--    (expect: 1 row whose definition lists 10).
SELECT pg_get_constraintdef(oid) FROM pg_constraint
 WHERE conrelid = 'public.delivery_progress'::regclass AND conname = 'ck_delivery_progress_progress_pct';

-- 3. The tables 009 references exist (expect: 3 rows).
SELECT table_name FROM information_schema.tables
 WHERE table_schema = 'public' AND table_name IN ('users', 'orders', 'transport_jobs');

-- 4. None of the new tables exist yet (expect: 0, or 10 when re-running 009).
--    Any other number means someone created one by hand: compare its columns with 009
--    (query 4b) first. 009 never changes a table that already exists.
SELECT count(*) FROM information_schema.tables
 WHERE table_schema = 'public'
   AND table_name IN ('finance_settings', 'order_payments', 'payment_events', 'cod_collections',
                      'refunds', 'payout_accounts', 'payout_requests', 'ledger_journals',
                      'ledger_entries', 'finance_audit_log');

-- 4b. Columns of any such table that already exists (informational).
SELECT table_name, column_name, data_type, is_nullable
  FROM information_schema.columns
 WHERE table_schema = 'public'
   AND table_name IN ('finance_settings', 'order_payments', 'payment_events', 'cod_collections',
                      'refunds', 'payout_accounts', 'payout_requests', 'ledger_journals',
                      'ledger_entries', 'finance_audit_log')
 ORDER BY table_name, ordinal_position;

-- 5. No function name 009 creates is taken by something else (expect: 0, or 2 when re-running).
SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname = 'public' AND p.proname IN ('ledger_journal_must_balance', 'finance_append_only');

-- 6. gen_random_uuid() is available (expect: 1 row).
SELECT proname FROM pg_proc WHERE proname = 'gen_random_uuid' LIMIT 1;

-- 7. The legacy payment tables from 000 (informational: 009 leaves them alone; a row count
--    above 0 means someone wrote to them and should be asked why).
SELECT (SELECT count(*) FROM public.payments)   AS legacy_payments,
       (SELECT count(*) FROM public.fee_ledger) AS legacy_fee_ledger;

-- 8. Orders by status (informational: existing orders start with no payment record and
--    show as "not paid" until the buyer pays; nothing is back-filled).
SELECT status, count(*) FROM public.orders GROUP BY status ORDER BY status;
