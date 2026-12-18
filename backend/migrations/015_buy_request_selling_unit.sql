-- ============================================================================
-- Migration 015: the unit a bulk buy request is measured in.
-- ADDITIVE ONLY: one column with a default and a CHECK. No row is changed except that every
-- existing buy request reads 'kg', which is what its quantity_kg and prices already meant.
--
-- Commit 35e5e71 added BuyRequest.selling_unit to the model and the API without a migration,
-- so on a database built from 000-014 every buy-request query failed:
--     column buy_requests.selling_unit does not exist
-- (the API answered 503 DATABASE_OUTDATED on /api/buy-requests for every role).
--
--   buy_requests.selling_unit   'kg' (default), 'piece' or 'maund'
--     The buy-request form offers the three units of the shared SellingUnit enum; the
--     quantity_kg / price columns hold amounts in this unit (as listings.selling_unit does).
--
-- Requires 000-014 (run 015_preflight_checks.sql first). Safe to re-run.
-- Undo with 015_buy_request_selling_unit_rollback.sql.
-- Never run automatically against production: a person applies it after review.
-- ============================================================================
BEGIN;
SET LOCAL lock_timeout = '10s';     -- give up instead of queueing behind live traffic
SET LOCAL statement_timeout = '60s';

ALTER TABLE public.buy_requests ADD COLUMN IF NOT EXISTS selling_unit VARCHAR(40) NOT NULL DEFAULT 'kg';
ALTER TABLE public.buy_requests DROP CONSTRAINT IF EXISTS ck_buy_requests_selling_unit;
ALTER TABLE public.buy_requests ADD CONSTRAINT ck_buy_requests_selling_unit
    CHECK (selling_unit IN ('kg', 'piece', 'maund'));

COMMIT;
