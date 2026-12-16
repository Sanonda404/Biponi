-- ============================================================================
-- Rollback for 011_district_agents_and_listing_review.sql.
--
-- WARNING: this removes every district agent and farmer message, WITH THEIR DATA, and each
-- listing's review reason and time. Export them first (pg_dump of these tables) and keep
-- the export.
-- It refuses to run while any listing is 'pending_review' or 'rejected': the 010 status
-- check does not allow those values, and changing a farmer's listing is not a rollback's
-- job. Decide on those listings first. Every other table and row is not touched.
-- NOTE: sign-in in the code merged from main looks up district_agents; after this rollback
-- that code cannot sign anyone in. Roll the code back first.
-- Safe to re-run.
-- ============================================================================
BEGIN;
SET LOCAL lock_timeout = '10s';
SET LOCAL statement_timeout = '60s';

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM public.listings WHERE status IN ('pending_review', 'rejected')) THEN
        RAISE EXCEPTION 'listings in pending_review or rejected exist; 011 cannot be rolled back';
    END IF;
END $$;

DROP TABLE IF EXISTS public.farmer_messages;
DROP TABLE IF EXISTS public.district_agents;

DROP INDEX IF EXISTS public.ix_listings_pending_review;
ALTER TABLE public.listings DROP CONSTRAINT IF EXISTS ck_listings_reject_reason;
ALTER TABLE public.listings ALTER COLUMN status SET DEFAULT 'active';
ALTER TABLE public.listings DROP CONSTRAINT IF EXISTS ck_listings_status;
ALTER TABLE public.listings ADD CONSTRAINT ck_listings_status
    CHECK (status IN ('active', 'reserved', 'sold', 'expired', 'cancelled'));
ALTER TABLE public.listings DROP COLUMN IF EXISTS reviewed_at;
ALTER TABLE public.listings DROP COLUMN IF EXISTS reject_reason;

COMMIT;
