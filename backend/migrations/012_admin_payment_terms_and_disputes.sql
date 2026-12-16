-- ============================================================================
-- Migration 012: admin workspace, payment terms (advance / partial / baki) and disputes.
-- ADDITIVE ONLY: new columns, checks and indexes. No table is created or recreated, no
-- column is dropped, no existing row is changed (every new column is NULL or takes a
-- default that describes the row as it already is).
--
--   users.account_status, suspended_at, suspension_reason
--        an administrator can suspend an account (and reactivate it). A suspended user
--        keeps every record (orders, payments, reviews); they only cannot act.
--   driver_profiles.verification_note
--        the reason given with a driver verification decision (rejection, suspension or a
--        request to correct the vehicle details).
--   listings.reviewed_by, listings.reviewed_by_agent
--        who decided a listing review: an administrator (users) or a district agent.
--   offers / orders .payment_terms, advance_amount, balance_due_date
--        the payment arrangement agreed in the negotiation:
--          full_advance         everything before delivery
--          on_delivery          everything on delivery (bKash or cash with the driver)
--          partial_on_delivery  an advance now, the rest on delivery
--          partial_due_date     an advance now, the rest by an agreed date (baki)
--          deferred             nothing before delivery, everything by an agreed date (baki)
--        An order copies the accepted offer's terms; they are not changed afterwards.
--        NULL = an order from before 012 (or a bid / group deal): no arrangement, the buyer
--        pays as before. Biponi charges no interest and lends nothing: the farmer simply
--        agrees to be paid later.
--   disputes.admin_note, resolved_by, updated_at
--        the administrator's handling of a dispute raised on an order.
--
-- Requires 000-011 (run 012_preflight_checks.sql first). Safe to re-run.
-- Undo with 012_admin_payment_terms_and_disputes_rollback.sql.
-- Never run automatically against production: a person applies it after review.
-- ============================================================================
BEGIN;
SET LOCAL lock_timeout = '10s';     -- give up instead of queueing behind live traffic
SET LOCAL statement_timeout = '60s';

-- ---------------------------------------------------------------------------
-- 1. Account status
-- ---------------------------------------------------------------------------
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS account_status VARCHAR(16) DEFAULT 'active' NOT NULL;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS suspended_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS suspension_reason TEXT;

ALTER TABLE public.users DROP CONSTRAINT IF EXISTS ck_users_account_status;
ALTER TABLE public.users ADD CONSTRAINT ck_users_account_status
    CHECK (account_status IN ('active', 'suspended'));
-- A suspension always carries its time and reason; an active account carries neither.
ALTER TABLE public.users DROP CONSTRAINT IF EXISTS ck_users_suspension;
ALTER TABLE public.users ADD CONSTRAINT ck_users_suspension CHECK (
    (account_status = 'suspended') = (suspended_at IS NOT NULL)
    AND (account_status = 'suspended') = (suspension_reason IS NOT NULL)
    AND (suspension_reason IS NULL OR char_length(suspension_reason) BETWEEN 3 AND 500));
CREATE INDEX IF NOT EXISTS ix_users_role_status ON public.users (role, account_status);

-- ---------------------------------------------------------------------------
-- 2. Driver verification note
-- ---------------------------------------------------------------------------
ALTER TABLE public.driver_profiles ADD COLUMN IF NOT EXISTS verification_note TEXT;
ALTER TABLE public.driver_profiles DROP CONSTRAINT IF EXISTS ck_driver_profiles_verification_note;
ALTER TABLE public.driver_profiles ADD CONSTRAINT ck_driver_profiles_verification_note
    CHECK (verification_note IS NULL OR char_length(verification_note) BETWEEN 3 AND 500);

-- ---------------------------------------------------------------------------
-- 3. Who reviewed a listing
-- ---------------------------------------------------------------------------
ALTER TABLE public.listings ADD COLUMN IF NOT EXISTS reviewed_by UUID;
ALTER TABLE public.listings ADD COLUMN IF NOT EXISTS reviewed_by_agent UUID;
ALTER TABLE public.listings DROP CONSTRAINT IF EXISTS fk_listings_reviewed_by;
ALTER TABLE public.listings ADD CONSTRAINT fk_listings_reviewed_by
    FOREIGN KEY (reviewed_by) REFERENCES public.users (user_id) ON DELETE SET NULL;
ALTER TABLE public.listings DROP CONSTRAINT IF EXISTS fk_listings_reviewed_by_agent;
ALTER TABLE public.listings ADD CONSTRAINT fk_listings_reviewed_by_agent
    FOREIGN KEY (reviewed_by_agent) REFERENCES public.district_agents (agent_id) ON DELETE SET NULL;
ALTER TABLE public.listings DROP CONSTRAINT IF EXISTS ck_listings_one_reviewer;
ALTER TABLE public.listings ADD CONSTRAINT ck_listings_one_reviewer
    CHECK (reviewed_by IS NULL OR reviewed_by_agent IS NULL);

-- ---------------------------------------------------------------------------
-- 4. Payment terms on offers and orders
-- ---------------------------------------------------------------------------
ALTER TABLE public.offers ADD COLUMN IF NOT EXISTS payment_terms VARCHAR(24);
ALTER TABLE public.offers ADD COLUMN IF NOT EXISTS advance_amount NUMERIC(12, 2);
ALTER TABLE public.offers ADD COLUMN IF NOT EXISTS balance_due_date DATE;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS payment_terms VARCHAR(24);
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS advance_amount NUMERIC(12, 2);
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS balance_due_date DATE;

DO $$
DECLARE
    t TEXT;
BEGIN
    FOREACH t IN ARRAY ARRAY['offers', 'orders']
    LOOP
        EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT IF EXISTS ck_%s_payment_terms', t, t);
        EXECUTE format($f$ALTER TABLE public.%I ADD CONSTRAINT ck_%s_payment_terms CHECK (
            payment_terms IS NULL AND advance_amount IS NULL AND balance_due_date IS NULL
            OR payment_terms IS NOT NULL AND advance_amount IS NOT NULL AND advance_amount >= 0 AND (
                   payment_terms = 'full_advance'        AND balance_due_date IS NULL
                OR payment_terms = 'on_delivery'         AND advance_amount = 0 AND balance_due_date IS NULL
                OR payment_terms = 'partial_on_delivery' AND advance_amount > 0 AND balance_due_date IS NULL
                OR payment_terms = 'partial_due_date'    AND advance_amount > 0 AND balance_due_date IS NOT NULL
                OR payment_terms = 'deferred'            AND advance_amount = 0 AND balance_due_date IS NOT NULL))$f$,
            t, t);
    END LOOP;
END $$;

-- An order's advance never exceeds the agreed goods total.
ALTER TABLE public.orders DROP CONSTRAINT IF EXISTS ck_orders_advance_le_total;
ALTER TABLE public.orders ADD CONSTRAINT ck_orders_advance_le_total
    CHECK (advance_amount IS NULL OR total_amount IS NULL OR advance_amount <= total_amount);

-- Baki lists: orders with a balance due by a date.
CREATE INDEX IF NOT EXISTS ix_orders_balance_due ON public.orders (balance_due_date)
    WHERE balance_due_date IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 5. Disputes
-- ---------------------------------------------------------------------------
ALTER TABLE public.disputes ADD COLUMN IF NOT EXISTS admin_note TEXT;
ALTER TABLE public.disputes ADD COLUMN IF NOT EXISTS resolved_by UUID;
ALTER TABLE public.disputes ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP WITH TIME ZONE DEFAULT now();
ALTER TABLE public.disputes DROP CONSTRAINT IF EXISTS fk_disputes_resolved_by;
ALTER TABLE public.disputes ADD CONSTRAINT fk_disputes_resolved_by
    FOREIGN KEY (resolved_by) REFERENCES public.users (user_id) ON DELETE SET NULL;
ALTER TABLE public.disputes DROP CONSTRAINT IF EXISTS ck_disputes_admin_note;
ALTER TABLE public.disputes ADD CONSTRAINT ck_disputes_admin_note
    CHECK (admin_note IS NULL OR char_length(admin_note) BETWEEN 3 AND 2000);
CREATE INDEX IF NOT EXISTS ix_disputes_status_created ON public.disputes (status, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_disputes_order ON public.disputes (order_id);
-- One dispute in progress per order and person (the preflight checks no duplicates exist).
CREATE UNIQUE INDEX IF NOT EXISTS ux_disputes_one_open_per_order_raiser ON public.disputes (order_id, raised_by)
    WHERE status IN ('open', 'investigating');

COMMIT;
