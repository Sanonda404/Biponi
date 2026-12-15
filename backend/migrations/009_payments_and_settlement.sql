-- ============================================================================
-- Migration 009: payments, Cash on Delivery, the settlement ledger, wallets and payouts.
-- ADDITIVE ONLY: new tables, functions and triggers. No existing table, column or row is
-- changed. The legacy payments / fee_ledger / disputes tables from 000 are left exactly as
-- they are (nothing reads or writes them; their statuses do not fit this design).
--
-- New tables:
--   finance_settings    versioned commission, fee and limit policy (the newest row applies)
--   order_payments      one row per payment attempt for an order (bKash or COD)
--   payment_events      append-only timeline of every payment state change
--   cod_collections     the cash a driver or farmer collects for a COD payment
--   refunds             refunds of a paid order (bKash refund or manual cash refund)
--   ledger_journals     one balanced financial event (unique_key makes posting idempotent)
--   ledger_entries      the journal's signed amounts (debit positive); append-only, and a
--                       deferred trigger refuses any journal that does not sum to zero
--   payout_accounts     the bKash number a farmer or driver is paid to (verified by an admin)
--   payout_requests     withdrawals, settled MANUALLY by an admin with a transfer reference
--   finance_audit_log   append-only record of every admin finance action
--
-- Money never lives in a "balance" column: every balance is the sum of ledger_entries.
--
-- Requires 000-008 (run 009_preflight_checks.sql first). Safe to re-run.
-- Undo with 009_payments_and_settlement_rollback.sql.
-- Never run automatically against production: a person applies it after review.
-- ============================================================================
BEGIN;
SET LOCAL lock_timeout = '10s';     -- give up instead of queueing behind live traffic
SET LOCAL statement_timeout = '60s';

-- ---------------------------------------------------------------------------
-- 1. Finance policy (versioned; rows are never edited, a change adds a row)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.finance_settings (
    settings_id              UUID DEFAULT gen_random_uuid() NOT NULL,
    farmer_commission_pct    NUMERIC(5, 2)  NOT NULL DEFAULT 0,
    driver_commission_pct    NUMERIC(5, 2)  NOT NULL DEFAULT 0,
    buyer_platform_fee_pct   NUMERIC(5, 2)  NOT NULL DEFAULT 0,
    buyer_platform_fee_fixed NUMERIC(10, 2) NOT NULL DEFAULT 0,
    cod_fee                  NUMERIC(10, 2) NOT NULL DEFAULT 0,
    cod_max_amount           NUMERIC(12, 2),
    min_withdrawal           NUMERIC(10, 2) NOT NULL DEFAULT 100,
    withdrawal_fee           NUMERIC(10, 2) NOT NULL DEFAULT 0,
    bkash_enabled            BOOLEAN        NOT NULL DEFAULT true,
    cod_enabled              BOOLEAN        NOT NULL DEFAULT true,
    note                     TEXT,
    created_by               UUID,
    created_at               TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    PRIMARY KEY (settings_id),
    FOREIGN KEY (created_by) REFERENCES public.users (user_id) ON DELETE SET NULL,
    CONSTRAINT ck_finance_settings_pcts CHECK (
        farmer_commission_pct BETWEEN 0 AND 50 AND driver_commission_pct BETWEEN 0 AND 50
        AND buyer_platform_fee_pct BETWEEN 0 AND 20),
    CONSTRAINT ck_finance_settings_amounts CHECK (
        buyer_platform_fee_fixed BETWEEN 0 AND 10000 AND cod_fee BETWEEN 0 AND 10000
        AND (cod_max_amount IS NULL OR cod_max_amount > 0)
        AND min_withdrawal BETWEEN 0 AND 100000 AND withdrawal_fee BETWEEN 0 AND 10000),
    CONSTRAINT ck_finance_settings_note CHECK (note IS NULL OR char_length(note) BETWEEN 1 AND 500)
);
CREATE INDEX IF NOT EXISTS ix_finance_settings_created ON public.finance_settings (created_at DESC);
ALTER TABLE public.finance_settings ENABLE ROW LEVEL SECURITY;
-- The starting policy: no commission and no fees until an admin sets them. Only inserted
-- when the table is empty, so re-running 009 never adds a second row.
INSERT INTO public.finance_settings (note)
SELECT 'Initial policy (migration 009): no commission or fees until an admin sets them.'
 WHERE NOT EXISTS (SELECT 1 FROM public.finance_settings);

-- ---------------------------------------------------------------------------
-- 2. Payments of an order
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.order_payments (
    payment_id          UUID DEFAULT gen_random_uuid() NOT NULL,
    order_id            UUID           NOT NULL,
    buyer_id            UUID           NOT NULL,
    method              VARCHAR(20)    NOT NULL,
    status              VARCHAR(20)    NOT NULL,
    amount              NUMERIC(12, 2) NOT NULL,
    currency            VARCHAR(3)     NOT NULL DEFAULT 'BDT',
    subtotal            NUMERIC(12, 2) NOT NULL DEFAULT 0,
    delivery_fee        NUMERIC(12, 2) NOT NULL DEFAULT 0,
    platform_fee        NUMERIC(12, 2) NOT NULL DEFAULT 0,
    cod_fee             NUMERIC(12, 2) NOT NULL DEFAULT 0,
    discount            NUMERIC(12, 2) NOT NULL DEFAULT 0,
    settings_id         UUID           NOT NULL,
    idempotency_key     VARCHAR(80)    NOT NULL,
    provider_payment_id VARCHAR(100),
    provider_trx_id     VARCHAR(100),
    provider_status     VARCHAR(40),
    payer_account       VARCHAR(20),
    redirect_url        TEXT,
    failure_reason      TEXT,
    expires_at          TIMESTAMP WITH TIME ZONE,
    paid_at             TIMESTAMP WITH TIME ZONE,
    created_at          TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    updated_at          TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    PRIMARY KEY (payment_id),
    FOREIGN KEY (order_id)    REFERENCES public.orders (order_id) ON DELETE RESTRICT,
    FOREIGN KEY (buyer_id)    REFERENCES public.users (user_id) ON DELETE RESTRICT,
    FOREIGN KEY (settings_id) REFERENCES public.finance_settings (settings_id) ON DELETE RESTRICT,
    CONSTRAINT uq_order_payments_idempotency_key UNIQUE (idempotency_key),
    CONSTRAINT uq_order_payments_provider_payment_id UNIQUE (provider_payment_id),
    CONSTRAINT uq_order_payments_provider_trx_id UNIQUE (provider_trx_id),
    CONSTRAINT ck_order_payments_method CHECK (method IN ('bkash', 'cod')),
    CONSTRAINT ck_order_payments_status CHECK (status IN (
        'initiated', 'verifying', 'paid', 'failed', 'cancelled', 'expired',
        'cod_pending', 'cash_collected', 'cod_failed', 'cod_cancelled')),
    CONSTRAINT ck_order_payments_method_status CHECK (
        (method = 'bkash' AND status IN ('initiated', 'verifying', 'paid', 'failed', 'cancelled', 'expired'))
        OR (method = 'cod' AND status IN ('cod_pending', 'cash_collected', 'cod_failed', 'cod_cancelled'))),
    CONSTRAINT ck_order_payments_currency CHECK (currency = 'BDT'),
    CONSTRAINT ck_order_payments_amounts CHECK (
        amount > 0 AND subtotal >= 0 AND delivery_fee >= 0 AND platform_fee >= 0
        AND cod_fee >= 0 AND discount >= 0
        AND amount = subtotal + delivery_fee + platform_fee + cod_fee - discount),
    -- A payment counts as paid only with the provider's transaction id (bKash) or the time
    -- the cash was collected (COD).
    CONSTRAINT ck_order_payments_paid CHECK (
        method <> 'bkash' OR ((status = 'paid') = (provider_trx_id IS NOT NULL AND paid_at IS NOT NULL))),
    CONSTRAINT ck_order_payments_collected CHECK (
        method <> 'cod' OR ((status = 'cash_collected') = (paid_at IS NOT NULL)
                            AND provider_payment_id IS NULL AND provider_trx_id IS NULL)),
    CONSTRAINT ck_order_payments_failure_reason CHECK (failure_reason IS NULL OR char_length(failure_reason) BETWEEN 1 AND 500)
);
-- At most one payment in flight per order: an initiated or verifying bKash session, or a
-- COD payment waiting for its cash.
CREATE UNIQUE INDEX IF NOT EXISTS ux_order_payments_one_live
    ON public.order_payments (order_id) WHERE status IN ('initiated', 'verifying', 'cod_pending');
CREATE INDEX IF NOT EXISTS ix_order_payments_order ON public.order_payments (order_id, created_at);
CREATE INDEX IF NOT EXISTS ix_order_payments_buyer_created ON public.order_payments (buyer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_order_payments_status_updated ON public.order_payments (status, updated_at);
ALTER TABLE public.order_payments ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.payment_events (
    event_id    UUID DEFAULT gen_random_uuid() NOT NULL,
    payment_id  UUID        NOT NULL,
    kind        VARCHAR(40) NOT NULL,
    from_status VARCHAR(20),
    to_status   VARCHAR(20),
    actor_id    UUID,
    detail      JSONB       NOT NULL DEFAULT '{}'::jsonb,
    created_at  TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    PRIMARY KEY (event_id),
    FOREIGN KEY (payment_id) REFERENCES public.order_payments (payment_id) ON DELETE RESTRICT,
    FOREIGN KEY (actor_id)   REFERENCES public.users (user_id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS ix_payment_events_payment_created ON public.payment_events (payment_id, created_at);
ALTER TABLE public.payment_events ENABLE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------
-- 3. Cash on Delivery
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.cod_collections (
    collection_id        UUID DEFAULT gen_random_uuid() NOT NULL,
    payment_id           UUID           NOT NULL,
    order_id             UUID           NOT NULL,
    status               VARCHAR(20)    NOT NULL DEFAULT 'pending',
    delivery_code        VARCHAR(6)     NOT NULL,
    code_attempts        SMALLINT       NOT NULL DEFAULT 0,
    collector_id         UUID,
    job_id               UUID,
    amount_expected      NUMERIC(12, 2),
    amount_collected     NUMERIC(12, 2),
    collected_at         TIMESTAMP WITH TIME ZONE,
    failure_reason       TEXT,
    remitted_amount      NUMERIC(12, 2),
    remittance_reference VARCHAR(100),
    reconciled_by        UUID,
    reconciled_at        TIMESTAMP WITH TIME ZONE,
    created_at           TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    updated_at           TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    PRIMARY KEY (collection_id),
    FOREIGN KEY (payment_id)    REFERENCES public.order_payments (payment_id) ON DELETE RESTRICT,
    FOREIGN KEY (order_id)      REFERENCES public.orders (order_id) ON DELETE RESTRICT,
    FOREIGN KEY (collector_id)  REFERENCES public.users (user_id) ON DELETE RESTRICT,
    FOREIGN KEY (job_id)        REFERENCES public.transport_jobs (job_id) ON DELETE RESTRICT,
    FOREIGN KEY (reconciled_by) REFERENCES public.users (user_id) ON DELETE RESTRICT,
    CONSTRAINT uq_cod_collections_payment UNIQUE (payment_id),
    CONSTRAINT ck_cod_collections_status CHECK (status IN ('pending', 'collected', 'reconciled', 'failed', 'cancelled')),
    CONSTRAINT ck_cod_collections_code CHECK (delivery_code ~ '^[0-9]{6}$'),
    CONSTRAINT ck_cod_collections_attempts CHECK (code_attempts BETWEEN 0 AND 50),
    CONSTRAINT ck_cod_collections_collected CHECK (
        (status IN ('collected', 'reconciled'))
        = (collected_at IS NOT NULL AND amount_collected IS NOT NULL AND collector_id IS NOT NULL)),
    CONSTRAINT ck_cod_collections_reconciled CHECK (
        (status = 'reconciled') = (reconciled_at IS NOT NULL AND reconciled_by IS NOT NULL AND remitted_amount IS NOT NULL)),
    CONSTRAINT ck_cod_collections_amounts CHECK (
        (amount_expected IS NULL OR amount_expected > 0) AND (amount_collected IS NULL OR amount_collected > 0)
        AND (remitted_amount IS NULL OR remitted_amount >= 0)),
    CONSTRAINT ck_cod_collections_failure_reason CHECK (failure_reason IS NULL OR char_length(failure_reason) BETWEEN 3 AND 500)
);
CREATE INDEX IF NOT EXISTS ix_cod_collections_order ON public.cod_collections (order_id);
CREATE INDEX IF NOT EXISTS ix_cod_collections_collector_status ON public.cod_collections (collector_id, status);
CREATE INDEX IF NOT EXISTS ix_cod_collections_status_updated ON public.cod_collections (status, updated_at);
ALTER TABLE public.cod_collections ENABLE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------
-- 4. Refunds
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.refunds (
    refund_id              UUID DEFAULT gen_random_uuid() NOT NULL,
    order_id               UUID           NOT NULL,
    payment_id             UUID           NOT NULL,
    buyer_id               UUID           NOT NULL,
    method                 VARCHAR(20)    NOT NULL,
    status                 VARCHAR(20)    NOT NULL DEFAULT 'requested',
    amount                 NUMERIC(12, 2) NOT NULL,
    product_amount         NUMERIC(12, 2) NOT NULL DEFAULT 0,
    delivery_amount        NUMERIC(12, 2) NOT NULL DEFAULT 0,
    fee_amount             NUMERIC(12, 2) NOT NULL DEFAULT 0,
    reason                 TEXT           NOT NULL,
    requested_by           UUID           NOT NULL,
    decided_by             UUID,
    decision_note          TEXT,
    provider_refund_trx_id VARCHAR(100),
    reference              VARCHAR(100),
    failure_reason         TEXT,
    created_at             TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    decided_at             TIMESTAMP WITH TIME ZONE,
    completed_at           TIMESTAMP WITH TIME ZONE,
    updated_at             TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    PRIMARY KEY (refund_id),
    FOREIGN KEY (order_id)     REFERENCES public.orders (order_id) ON DELETE RESTRICT,
    FOREIGN KEY (payment_id)   REFERENCES public.order_payments (payment_id) ON DELETE RESTRICT,
    FOREIGN KEY (buyer_id)     REFERENCES public.users (user_id) ON DELETE RESTRICT,
    FOREIGN KEY (requested_by) REFERENCES public.users (user_id) ON DELETE RESTRICT,
    FOREIGN KEY (decided_by)   REFERENCES public.users (user_id) ON DELETE RESTRICT,
    CONSTRAINT uq_refunds_provider_refund_trx_id UNIQUE (provider_refund_trx_id),
    CONSTRAINT ck_refunds_method CHECK (method IN ('bkash', 'cash')),
    CONSTRAINT ck_refunds_status CHECK (status IN ('requested', 'approved', 'processing', 'completed', 'rejected', 'failed')),
    CONSTRAINT ck_refunds_amounts CHECK (
        amount > 0 AND product_amount >= 0 AND delivery_amount >= 0 AND fee_amount >= 0
        AND amount = product_amount + delivery_amount + fee_amount),
    CONSTRAINT ck_refunds_reason CHECK (char_length(reason) BETWEEN 3 AND 500),
    CONSTRAINT ck_refunds_decision_note CHECK (decision_note IS NULL OR char_length(decision_note) BETWEEN 1 AND 500),
    CONSTRAINT ck_refunds_completed CHECK ((status = 'completed') = (completed_at IS NOT NULL)),
    CONSTRAINT ck_refunds_failure_reason CHECK (failure_reason IS NULL OR char_length(failure_reason) BETWEEN 1 AND 500)
);
-- One refund in progress per payment at a time.
CREATE UNIQUE INDEX IF NOT EXISTS ux_refunds_one_open_per_payment
    ON public.refunds (payment_id) WHERE status IN ('requested', 'approved', 'processing');
CREATE INDEX IF NOT EXISTS ix_refunds_order ON public.refunds (order_id);
CREATE INDEX IF NOT EXISTS ix_refunds_status_created ON public.refunds (status, created_at);
ALTER TABLE public.refunds ENABLE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------
-- 5. Payout accounts and withdrawals (settled manually: no transfer is simulated)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.payout_accounts (
    user_id          UUID         NOT NULL,
    provider         VARCHAR(20)  NOT NULL DEFAULT 'bkash',
    account_number   VARCHAR(11)  NOT NULL,
    holder_name      VARCHAR(100) NOT NULL,
    account_type     VARCHAR(20)  NOT NULL DEFAULT 'personal',
    status           VARCHAR(20)  NOT NULL DEFAULT 'unverified',
    verified_by      UUID,
    verified_at      TIMESTAMP WITH TIME ZONE,
    rejection_reason TEXT,
    created_at       TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    updated_at       TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id),
    FOREIGN KEY (user_id)     REFERENCES public.users (user_id) ON DELETE CASCADE,
    FOREIGN KEY (verified_by) REFERENCES public.users (user_id) ON DELETE SET NULL,
    CONSTRAINT ck_payout_accounts_provider CHECK (provider = 'bkash'),
    CONSTRAINT ck_payout_accounts_number CHECK (account_number ~ '^01[3-9][0-9]{8}$'),
    CONSTRAINT ck_payout_accounts_holder CHECK (char_length(holder_name) BETWEEN 2 AND 100),
    CONSTRAINT ck_payout_accounts_type CHECK (account_type IN ('personal', 'agent', 'merchant')),
    CONSTRAINT ck_payout_accounts_status CHECK (status IN ('unverified', 'verified', 'rejected')),
    CONSTRAINT ck_payout_accounts_verified CHECK ((status = 'verified') = (verified_at IS NOT NULL)),
    CONSTRAINT ck_payout_accounts_rejection CHECK (
        (status = 'rejected') = (rejection_reason IS NOT NULL)
        AND (rejection_reason IS NULL OR char_length(rejection_reason) BETWEEN 3 AND 500))
);
ALTER TABLE public.payout_accounts ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.payout_requests (
    payout_id       UUID DEFAULT gen_random_uuid() NOT NULL,
    user_id         UUID           NOT NULL,
    amount          NUMERIC(12, 2) NOT NULL,
    fee             NUMERIC(12, 2) NOT NULL DEFAULT 0,
    net_amount      NUMERIC(12, 2) NOT NULL,
    method          VARCHAR(20)    NOT NULL DEFAULT 'manual_bkash',
    account_number  VARCHAR(11)    NOT NULL,
    holder_name     VARCHAR(100)   NOT NULL,
    status          VARCHAR(20)    NOT NULL DEFAULT 'requested',
    idempotency_key VARCHAR(80)    NOT NULL,
    reference       VARCHAR(100),
    admin_note      TEXT,
    decided_by      UUID,
    decided_at      TIMESTAMP WITH TIME ZONE,
    completed_at    TIMESTAMP WITH TIME ZONE,
    created_at      TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    updated_at      TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    PRIMARY KEY (payout_id),
    FOREIGN KEY (user_id)    REFERENCES public.users (user_id) ON DELETE RESTRICT,
    FOREIGN KEY (decided_by) REFERENCES public.users (user_id) ON DELETE RESTRICT,
    CONSTRAINT uq_payout_requests_idempotency_key UNIQUE (idempotency_key),
    CONSTRAINT ck_payout_requests_amounts CHECK (amount > 0 AND fee >= 0 AND fee < amount AND net_amount = amount - fee),
    CONSTRAINT ck_payout_requests_method CHECK (method = 'manual_bkash'),
    CONSTRAINT ck_payout_requests_number CHECK (account_number ~ '^01[3-9][0-9]{8}$'),
    CONSTRAINT ck_payout_requests_status CHECK (status IN ('requested', 'approved', 'completed', 'rejected', 'failed', 'cancelled')),
    CONSTRAINT ck_payout_requests_completed CHECK ((status = 'completed') = (completed_at IS NOT NULL AND reference IS NOT NULL)),
    CONSTRAINT ck_payout_requests_admin_note CHECK (admin_note IS NULL OR char_length(admin_note) BETWEEN 1 AND 500)
);
-- One withdrawal in progress per user.
CREATE UNIQUE INDEX IF NOT EXISTS ux_payout_requests_one_open
    ON public.payout_requests (user_id) WHERE status IN ('requested', 'approved');
CREATE INDEX IF NOT EXISTS ix_payout_requests_user_created ON public.payout_requests (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_payout_requests_status_created ON public.payout_requests (status, created_at);
ALTER TABLE public.payout_requests ENABLE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------
-- 6. The double-entry ledger (append-only; every journal sums to zero)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ledger_journals (
    journal_id    UUID DEFAULT gen_random_uuid() NOT NULL,
    unique_key    VARCHAR(120) NOT NULL,
    kind          VARCHAR(40)  NOT NULL,
    order_id      UUID,
    payment_id    UUID,
    refund_id     UUID,
    payout_id     UUID,
    collection_id UUID,
    memo          TEXT,
    created_by    UUID,
    created_at    TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    PRIMARY KEY (journal_id),
    FOREIGN KEY (order_id)      REFERENCES public.orders (order_id) ON DELETE RESTRICT,
    FOREIGN KEY (payment_id)    REFERENCES public.order_payments (payment_id) ON DELETE RESTRICT,
    FOREIGN KEY (refund_id)     REFERENCES public.refunds (refund_id) ON DELETE RESTRICT,
    FOREIGN KEY (payout_id)     REFERENCES public.payout_requests (payout_id) ON DELETE RESTRICT,
    FOREIGN KEY (collection_id) REFERENCES public.cod_collections (collection_id) ON DELETE RESTRICT,
    FOREIGN KEY (created_by)    REFERENCES public.users (user_id) ON DELETE RESTRICT,
    CONSTRAINT uq_ledger_journals_unique_key UNIQUE (unique_key),
    CONSTRAINT ck_ledger_journals_kind CHECK (kind IN (
        'payment_received', 'cod_collected', 'order_allocation', 'cod_reconciled',
        'refund', 'payout_hold', 'payout_completed', 'payout_released'))
);
CREATE INDEX IF NOT EXISTS ix_ledger_journals_order ON public.ledger_journals (order_id);
CREATE INDEX IF NOT EXISTS ix_ledger_journals_created ON public.ledger_journals (created_at DESC);
ALTER TABLE public.ledger_journals ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.ledger_entries (
    entry_id   UUID DEFAULT gen_random_uuid() NOT NULL,
    journal_id UUID           NOT NULL,
    account    VARCHAR(30)    NOT NULL,
    user_id    UUID,
    order_id   UUID,
    amount     NUMERIC(14, 2) NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    PRIMARY KEY (entry_id),
    FOREIGN KEY (journal_id) REFERENCES public.ledger_journals (journal_id) ON DELETE RESTRICT,
    FOREIGN KEY (user_id)    REFERENCES public.users (user_id) ON DELETE RESTRICT,
    FOREIGN KEY (order_id)   REFERENCES public.orders (order_id) ON DELETE RESTRICT,
    CONSTRAINT ck_ledger_entries_account CHECK (account IN (
        'platform_cash', 'platform_revenue', 'order_escrow', 'cash_held',
        'wallet_pending', 'wallet_available', 'payout_hold')),
    CONSTRAINT ck_ledger_entries_amount CHECK (amount <> 0),
    -- A user's accounts name the user; the escrow names its order; the platform's name neither user.
    CONSTRAINT ck_ledger_entries_owner CHECK (
        (account IN ('cash_held', 'wallet_pending', 'wallet_available', 'payout_hold'))
            = (user_id IS NOT NULL)
        AND (account <> 'order_escrow' OR order_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS ix_ledger_entries_journal ON public.ledger_entries (journal_id);
CREATE INDEX IF NOT EXISTS ix_ledger_entries_user_account ON public.ledger_entries (user_id, account);
CREATE INDEX IF NOT EXISTS ix_ledger_entries_order_account ON public.ledger_entries (order_id, account);
CREATE INDEX IF NOT EXISTS ix_ledger_entries_account_created ON public.ledger_entries (account, created_at);
ALTER TABLE public.ledger_entries ENABLE ROW LEVEL SECURITY;

-- Checked at COMMIT (deferred), once all of a journal's entries are in: the sum must be 0.
CREATE OR REPLACE FUNCTION public.ledger_journal_must_balance()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    total NUMERIC;
BEGIN
    SELECT COALESCE(sum(amount), 0) INTO total FROM public.ledger_entries WHERE journal_id = NEW.journal_id;
    IF total <> 0 THEN
        RAISE EXCEPTION 'ledger journal % does not balance (sum %)', NEW.journal_id, total
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS trg_ledger_entries_balanced ON public.ledger_entries;
CREATE CONSTRAINT TRIGGER trg_ledger_entries_balanced
    AFTER INSERT ON public.ledger_entries
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION public.ledger_journal_must_balance();

-- ---------------------------------------------------------------------------
-- 7. Admin audit trail
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.finance_audit_log (
    audit_id    UUID DEFAULT gen_random_uuid() NOT NULL,
    actor_id    UUID        NOT NULL,
    action      VARCHAR(60) NOT NULL,
    target_type VARCHAR(30) NOT NULL,
    target_id   UUID,
    detail      JSONB       NOT NULL DEFAULT '{}'::jsonb,
    created_at  TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    PRIMARY KEY (audit_id),
    FOREIGN KEY (actor_id) REFERENCES public.users (user_id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS ix_finance_audit_log_created ON public.finance_audit_log (created_at DESC);
CREATE INDEX IF NOT EXISTS ix_finance_audit_log_target ON public.finance_audit_log (target_type, target_id);
ALTER TABLE public.finance_audit_log ENABLE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------
-- 8. Append-only tables: rows are never changed or removed
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.finance_append_only()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    RAISE EXCEPTION '% is append-only: % is not allowed', TG_TABLE_NAME, TG_OP
        USING ERRCODE = 'insufficient_privilege';
END;
$$;

DO $$
DECLARE
    t TEXT;
BEGIN
    FOREACH t IN ARRAY ARRAY['ledger_journals', 'ledger_entries', 'payment_events', 'finance_audit_log', 'finance_settings']
    LOOP
        EXECUTE format('DROP TRIGGER IF EXISTS trg_%s_append_only ON public.%I', t, t);
        EXECUTE format('CREATE TRIGGER trg_%s_append_only BEFORE UPDATE OR DELETE ON public.%I '
                       'FOR EACH ROW EXECUTE FUNCTION public.finance_append_only()', t, t);
        EXECUTE format('DROP TRIGGER IF EXISTS trg_%s_no_truncate ON public.%I', t, t);
        EXECUTE format('CREATE TRIGGER trg_%s_no_truncate BEFORE TRUNCATE ON public.%I '
                       'FOR EACH STATEMENT EXECUTE FUNCTION public.finance_append_only()', t, t);
    END LOOP;
END;
$$;

COMMIT;
