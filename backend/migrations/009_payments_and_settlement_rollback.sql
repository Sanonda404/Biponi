-- ============================================================================
-- Rollback for 009_payments_and_settlement.sql.
--
-- WARNING: this removes every payment record, COD collection, refund, payout account,
-- withdrawal, ledger entry and finance audit row, WITH THEIR DATA. That is the financial
-- history of the platform: export it first (pg_dump of these tables) and keep the export.
-- Do not roll back once real money has moved; fix forward instead.
-- Orders, transport jobs, users and everything from 000-008 are not touched, and neither
-- are the legacy payments / fee_ledger / disputes tables.
-- Safe to re-run.
-- ============================================================================
BEGIN;
SET LOCAL lock_timeout = '10s';
SET LOCAL statement_timeout = '60s';

DROP TABLE IF EXISTS public.ledger_entries;
DROP TABLE IF EXISTS public.ledger_journals;
DROP TABLE IF EXISTS public.finance_audit_log;
DROP TABLE IF EXISTS public.payout_requests;
DROP TABLE IF EXISTS public.payout_accounts;
DROP TABLE IF EXISTS public.refunds;
DROP TABLE IF EXISTS public.cod_collections;
DROP TABLE IF EXISTS public.payment_events;
DROP TABLE IF EXISTS public.order_payments;
DROP TABLE IF EXISTS public.finance_settings;

DROP FUNCTION IF EXISTS public.ledger_journal_must_balance();
DROP FUNCTION IF EXISTS public.finance_append_only();

COMMIT;
