-- 002_trade_transactions_rollback.sql
-- Reverses 002_trade_transactions.sql.
--
-- Roll back the APPLICATION first (deploy a backend without Milestone 3 code); the old code
-- neither reads nor writes anything 002 adds. Roll the database back only if the migration
-- itself must go.
--
-- This script DELETES the order cancellation columns and sample_requests.request_note, and RELABELS statuses the old CHECK
-- constraints do not allow:
--   offers.status           'withdrawn' -> 'rejected', 'cancelled' -> 'expired'
--   sample_requests.status  'cancelled' -> 'rejected'
-- Export that data first:
--   \copy (SELECT order_id, cancelled_at, cancelled_by, cancellation_reason FROM orders WHERE cancelled_at IS NOT NULL) TO 'orders_cancellations.csv' CSV HEADER
--   \copy (SELECT offer_id, status FROM offers WHERE status IN ('withdrawn', 'cancelled')) TO 'offers_002_statuses.csv' CSV HEADER
--   \copy (SELECT sample_id, status, request_note FROM sample_requests WHERE status = 'cancelled' OR request_note IS NOT NULL) TO 'samples_002.csv' CSV HEADER
--
-- Re-applying 002 later is safe: the cancelled-at check is added NOT VALID, so orders that
-- are still 'cancelled' without a cancelled_at do not block it. Restore their record from
-- orders_cancellations.csv, then VALIDATE the constraint (see 002_trade_transactions.sql).

BEGIN;
SET LOCAL lock_timeout = '10s';
SET LOCAL statement_timeout = '60s';

DROP INDEX IF EXISTS public.ux_offers_one_pending_per_thread;
DROP INDEX IF EXISTS public.ux_threads_one_open_trade_per_buyer;
DROP INDEX IF EXISTS public.ux_orders_one_per_accepted_offer;
DROP INDEX IF EXISTS public.ux_sample_requests_one_outstanding;
DROP INDEX IF EXISTS public.ix_orders_buyer_confirmed;
DROP INDEX IF EXISTS public.ix_orders_farmer_confirmed;
DROP INDEX IF EXISTS public.ix_orders_listing;
DROP INDEX IF EXISTS public.ix_offers_thread_created;
DROP INDEX IF EXISTS public.ix_chat_messages_thread_sent;
DROP INDEX IF EXISTS public.ix_thread_participants_user;
DROP INDEX IF EXISTS public.ix_negotiation_threads_listing;
DROP INDEX IF EXISTS public.ix_sample_requests_buyer;
DROP INDEX IF EXISTS public.ix_listings_farmer;

ALTER TABLE public.orders DROP CONSTRAINT IF EXISTS ck_orders_cancelled_at_matches_status;
ALTER TABLE public.orders DROP CONSTRAINT IF EXISTS ck_orders_cancellation_reason_length;
ALTER TABLE public.orders
    DROP COLUMN IF EXISTS cancellation_reason,
    DROP COLUMN IF EXISTS cancelled_by,
    DROP COLUMN IF EXISTS cancelled_at;

ALTER TABLE public.sample_requests DROP CONSTRAINT IF EXISTS ck_sample_requests_request_note_length;
ALTER TABLE public.sample_requests DROP COLUMN IF EXISTS request_note;
ALTER TABLE public.sample_requests DROP CONSTRAINT IF EXISTS ck_sample_requests_status;
UPDATE public.sample_requests SET status = 'rejected' WHERE status = 'cancelled';
ALTER TABLE public.sample_requests ADD CONSTRAINT ck_sample_requests_status
    CHECK (status IN ('requested', 'approved', 'shipped', 'delivered', 'rejected'));

ALTER TABLE public.offers DROP CONSTRAINT IF EXISTS ck_offers_status;
UPDATE public.offers SET status = 'rejected' WHERE status = 'withdrawn';
UPDATE public.offers SET status = 'expired'  WHERE status = 'cancelled';
ALTER TABLE public.offers ADD CONSTRAINT ck_offers_status
    CHECK (status IN ('pending', 'countered', 'accepted', 'rejected', 'expired'));

COMMIT;
