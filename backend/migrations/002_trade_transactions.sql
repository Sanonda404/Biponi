-- 002_trade_transactions.sql
-- Milestone 3: offer withdrawal and cancellation, order cancellation record,
-- sample-request cancellation and note, duplicate guards, lookup indexes.
--
-- Additive. Requires 000_initial_schema.sql and 001_add_firebase_uid_to_users.sql.
-- Runs as one transaction: if any statement fails, nothing is applied. Safe to run twice.
-- Run the read-only pre-checks in 002_preflight_checks.sql first.
-- Rollback: 002_trade_transactions_rollback.sql.
--
-- New status values (existing values all stay valid):
--   offers.status           + 'withdrawn'  the author took the offer back; the thread stays open
--                           + 'cancelled'  invalidated by the system because the farmer cancelled
--                                          the listing (never set by a user action on the offer)
--   sample_requests.status  + 'cancelled'  closed by the system because the farmer cancelled the
--                                          listing before the request was completed
-- Threads closed because a listing was cancelled use the existing 'closed' status plus a
-- system message that records the reason.

BEGIN;
SET LOCAL lock_timeout = '10s';     -- give up instead of queueing behind live traffic
SET LOCAL statement_timeout = '60s';

-- 1. Offer statuses -----------------------------------------------------------
ALTER TABLE public.offers DROP CONSTRAINT IF EXISTS ck_offers_status;
ALTER TABLE public.offers ADD CONSTRAINT ck_offers_status
    CHECK (status IN ('pending', 'countered', 'accepted', 'rejected', 'expired', 'withdrawn', 'cancelled'));

-- 2. Sample request statuses --------------------------------------------------
ALTER TABLE public.sample_requests DROP CONSTRAINT IF EXISTS ck_sample_requests_status;
ALTER TABLE public.sample_requests ADD CONSTRAINT ck_sample_requests_status
    CHECK (status IN ('requested', 'approved', 'shipped', 'delivered', 'rejected', 'cancelled'));

-- The buyer's optional message to the farmer when asking for a sample. 'feedback' is the
-- buyer's opinion after delivery and is not reused for this.
ALTER TABLE public.sample_requests ADD COLUMN IF NOT EXISTS request_note TEXT;
ALTER TABLE public.sample_requests DROP CONSTRAINT IF EXISTS ck_sample_requests_request_note_length;
ALTER TABLE public.sample_requests ADD CONSTRAINT ck_sample_requests_request_note_length
    CHECK (request_note IS NULL OR char_length(request_note) BETWEEN 1 AND 500);

-- 3. Order cancellation record ------------------------------------------------
ALTER TABLE public.orders
    ADD COLUMN IF NOT EXISTS cancelled_at        TIMESTAMP WITH TIME ZONE,
    ADD COLUMN IF NOT EXISTS cancelled_by        UUID REFERENCES public.users (user_id) ON DELETE RESTRICT,
    ADD COLUMN IF NOT EXISTS cancellation_reason TEXT;

ALTER TABLE public.orders DROP CONSTRAINT IF EXISTS ck_orders_cancellation_reason_length;
ALTER TABLE public.orders ADD CONSTRAINT ck_orders_cancellation_reason_length
    CHECK (cancellation_reason IS NULL OR char_length(cancellation_reason) BETWEEN 3 AND 500);

-- NOT VALID: enforced for every row inserted or updated from now on, but existing rows are
-- not checked. Orders cancelled before 002 (none exist before Milestone 3, or rows whose
-- cancellation record was removed by the rollback) have no cancelled_at, and inventing a
-- time for them would fabricate data. After restoring their cancellation record (see the
-- rollback notes) run: ALTER TABLE public.orders VALIDATE CONSTRAINT ck_orders_cancelled_at_matches_status;
ALTER TABLE public.orders DROP CONSTRAINT IF EXISTS ck_orders_cancelled_at_matches_status;
ALTER TABLE public.orders ADD CONSTRAINT ck_orders_cancelled_at_matches_status
    CHECK ((status = 'cancelled') = (cancelled_at IS NOT NULL)) NOT VALID;

-- 4. Duplicate guards ---------------------------------------------------------
CREATE UNIQUE INDEX IF NOT EXISTS ux_offers_one_pending_per_thread
    ON public.offers (thread_id) WHERE status = 'pending';

CREATE UNIQUE INDEX IF NOT EXISTS ux_threads_one_open_trade_per_buyer
    ON public.negotiation_threads (listing_id, started_by)
    WHERE thread_type = 'trade' AND status = 'open';

CREATE UNIQUE INDEX IF NOT EXISTS ux_orders_one_per_accepted_offer
    ON public.orders (accepted_offer_id) WHERE accepted_offer_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS ux_sample_requests_one_outstanding
    ON public.sample_requests (listing_id, buyer_id)
    WHERE status IN ('requested', 'approved', 'shipped');

-- 5. Lookup indexes -----------------------------------------------------------
CREATE INDEX IF NOT EXISTS ix_orders_buyer_confirmed      ON public.orders (buyer_id, confirmed_at DESC);
CREATE INDEX IF NOT EXISTS ix_orders_farmer_confirmed     ON public.orders (farmer_id, confirmed_at DESC);
CREATE INDEX IF NOT EXISTS ix_orders_listing              ON public.orders (listing_id);
CREATE INDEX IF NOT EXISTS ix_offers_thread_created       ON public.offers (thread_id, created_at);
CREATE INDEX IF NOT EXISTS ix_chat_messages_thread_sent   ON public.chat_messages (thread_id, sent_at);
CREATE INDEX IF NOT EXISTS ix_thread_participants_user    ON public.thread_participants (user_id);
CREATE INDEX IF NOT EXISTS ix_negotiation_threads_listing ON public.negotiation_threads (listing_id);
CREATE INDEX IF NOT EXISTS ix_sample_requests_buyer       ON public.sample_requests (buyer_id, requested_at DESC);
CREATE INDEX IF NOT EXISTS ix_listings_farmer             ON public.listings (farmer_id);

COMMIT;
