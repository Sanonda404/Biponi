-- ============================================================================
-- Rollback for 010_buy_requests_and_bids.sql.
--
-- WARNING: this removes every buy request, bid and farmer crop, WITH THEIR DATA, and the
-- orders.bid_id column. Export them first (pg_dump of these tables) and keep the export.
-- It refuses to run while any order has no listing (an order made from a bid): those
-- orders would break orders.listing_id NOT NULL, and deleting them is not a rollback's job.
-- Every other table and row from 000-009 is not touched. Safe to re-run.
-- ============================================================================
BEGIN;
SET LOCAL lock_timeout = '10s';
SET LOCAL statement_timeout = '60s';

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM public.orders WHERE listing_id IS NULL) THEN
        RAISE EXCEPTION 'orders without a listing exist (made from bids); 010 cannot be rolled back';
    END IF;
END $$;

ALTER TABLE public.orders ALTER COLUMN listing_id SET NOT NULL;
ALTER TABLE public.orders DROP CONSTRAINT IF EXISTS ck_orders_listing_or_bid;
ALTER TABLE public.orders DROP CONSTRAINT IF EXISTS uq_orders_bid_id;
ALTER TABLE public.orders DROP CONSTRAINT IF EXISTS fk_orders_bid_id;
ALTER TABLE public.orders DROP COLUMN IF EXISTS bid_id;

DROP TABLE IF EXISTS public.bids;
DROP TABLE IF EXISTS public.buy_requests;
DROP TABLE IF EXISTS public.farmer_crops;

COMMIT;
