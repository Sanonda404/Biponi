-- ============================================================================
-- Rollback for 012_admin_payment_terms_and_disputes.sql.
--
-- WARNING: this removes, WITH THEIR DATA, every account suspension (suspended accounts
-- become active again), driver verification notes, who reviewed each listing, the agreed
-- payment terms of every offer and order (advances and baki due dates), and the
-- administrators' notes on disputes. Export them first (pg_dump of users, driver_profiles,
-- listings, offers, orders and disputes) and keep the export.
-- It refuses to run while any account is suspended: lifting a suspension is a decision for
-- an administrator, not a rollback. Roll the code back first: the 012 code reads these
-- columns. Every other table and row is not touched. Safe to re-run.
-- ============================================================================
BEGIN;
SET LOCAL lock_timeout = '10s';
SET LOCAL statement_timeout = '60s';

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'account_status') THEN
        IF EXISTS (SELECT 1 FROM public.users WHERE account_status = 'suspended') THEN
            RAISE EXCEPTION 'suspended accounts exist; 012 cannot be rolled back';
        END IF;
    END IF;
END $$;

DROP INDEX IF EXISTS public.ux_disputes_one_open_per_order_raiser;
DROP INDEX IF EXISTS public.ix_disputes_order;
DROP INDEX IF EXISTS public.ix_disputes_status_created;
ALTER TABLE public.disputes DROP CONSTRAINT IF EXISTS ck_disputes_admin_note;
ALTER TABLE public.disputes DROP CONSTRAINT IF EXISTS fk_disputes_resolved_by;
ALTER TABLE public.disputes DROP COLUMN IF EXISTS updated_at;
ALTER TABLE public.disputes DROP COLUMN IF EXISTS resolved_by;
ALTER TABLE public.disputes DROP COLUMN IF EXISTS admin_note;

DROP INDEX IF EXISTS public.ix_orders_balance_due;
ALTER TABLE public.orders DROP CONSTRAINT IF EXISTS ck_orders_advance_le_total;
ALTER TABLE public.orders DROP CONSTRAINT IF EXISTS ck_orders_payment_terms;
ALTER TABLE public.offers DROP CONSTRAINT IF EXISTS ck_offers_payment_terms;
ALTER TABLE public.orders DROP COLUMN IF EXISTS balance_due_date;
ALTER TABLE public.orders DROP COLUMN IF EXISTS advance_amount;
ALTER TABLE public.orders DROP COLUMN IF EXISTS payment_terms;
ALTER TABLE public.offers DROP COLUMN IF EXISTS balance_due_date;
ALTER TABLE public.offers DROP COLUMN IF EXISTS advance_amount;
ALTER TABLE public.offers DROP COLUMN IF EXISTS payment_terms;

ALTER TABLE public.listings DROP CONSTRAINT IF EXISTS ck_listings_one_reviewer;
ALTER TABLE public.listings DROP CONSTRAINT IF EXISTS fk_listings_reviewed_by_agent;
ALTER TABLE public.listings DROP CONSTRAINT IF EXISTS fk_listings_reviewed_by;
ALTER TABLE public.listings DROP COLUMN IF EXISTS reviewed_by_agent;
ALTER TABLE public.listings DROP COLUMN IF EXISTS reviewed_by;

ALTER TABLE public.driver_profiles DROP CONSTRAINT IF EXISTS ck_driver_profiles_verification_note;
ALTER TABLE public.driver_profiles DROP COLUMN IF EXISTS verification_note;

DROP INDEX IF EXISTS public.ix_users_role_status;
ALTER TABLE public.users DROP CONSTRAINT IF EXISTS ck_users_suspension;
ALTER TABLE public.users DROP CONSTRAINT IF EXISTS ck_users_account_status;
ALTER TABLE public.users DROP COLUMN IF EXISTS suspension_reason;
ALTER TABLE public.users DROP COLUMN IF EXISTS suspended_at;
ALTER TABLE public.users DROP COLUMN IF EXISTS account_status;

COMMIT;
