-- ============================================================================
-- Migration 004: driver management, transport negotiation and delivery tracking
-- (Milestone 5). ADDITIVE ONLY: no table is recreated, no column is dropped, no
-- existing row is changed except where a new column takes its default.
--
-- Reuses the tables created by 000_initial_schema.sql:
--   driver_profiles, transport_jobs, transport_job_orders, delivery_progress, notifications
-- and adds the one genuinely missing table:
--   transport_offers  (fare offers and counteroffers between a requester and a driver)
--
-- Why a dedicated transport_offers table instead of negotiation_threads/offers:
--   offers carries crop terms (price_per_kg, quantity_kg, CHECKs on both), is referenced by
--   orders.accepted_offer_id and guarded by ux_offers_one_pending_per_thread; the trade
--   services read it by thread. Transport terms (vehicle, capacity, pickup and delivery
--   dates) would have to be bolted onto crop offers, mixing the two negotiations.
--
-- Run 004_preflight_checks.sql first. Safe to re-run (IF NOT EXISTS / DROP ... IF EXISTS).
-- Undo with 004_transport_and_delivery_rollback.sql.
-- Never run automatically against production: a person applies it after review.
-- ============================================================================
BEGIN;
SET LOCAL lock_timeout = '10s';     -- give up instead of queueing behind live traffic
SET LOCAL statement_timeout = '60s';

-- ---------------------------------------------------------------------------
-- 1. driver_profiles: verification and last reported position
-- ---------------------------------------------------------------------------
-- verification_status is set by Biponi staff only (never by the driver's own profile
-- edits). pending and verified drivers may work; rejected and suspended drivers may not.
ALTER TABLE public.driver_profiles
    ADD COLUMN IF NOT EXISTS verification_status VARCHAR(40) NOT NULL DEFAULT 'pending',
    ADD COLUMN IF NOT EXISTS verified_at         TIMESTAMP WITH TIME ZONE,
    ADD COLUMN IF NOT EXISTS last_lat            NUMERIC(9, 6),
    ADD COLUMN IF NOT EXISTS last_lng            NUMERIC(9, 6),
    ADD COLUMN IF NOT EXISTS last_located_at     TIMESTAMP WITH TIME ZONE,
    ADD COLUMN IF NOT EXISTS updated_at          TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now();
ALTER TABLE public.driver_profiles DROP CONSTRAINT IF EXISTS ck_driver_profiles_verification_status;
ALTER TABLE public.driver_profiles ADD CONSTRAINT ck_driver_profiles_verification_status
    CHECK (verification_status IN ('pending', 'verified', 'rejected', 'suspended'));
-- A reported position is all three values or none, inside valid coordinates.
ALTER TABLE public.driver_profiles DROP CONSTRAINT IF EXISTS ck_driver_profiles_last_location;
ALTER TABLE public.driver_profiles ADD CONSTRAINT ck_driver_profiles_last_location
    CHECK (
        (last_lat IS NULL) = (last_lng IS NULL)
        AND (last_lat IS NULL) = (last_located_at IS NULL)
        AND (last_lat IS NULL OR last_lat BETWEEN -90 AND 90)
        AND (last_lng IS NULL OR last_lng BETWEEN -180 AND 180)
    );

-- ---------------------------------------------------------------------------
-- 2. transport_jobs: who asked, when, for what, and the job's own history
-- ---------------------------------------------------------------------------
ALTER TABLE public.transport_jobs
    ADD COLUMN IF NOT EXISTS requested_by           UUID REFERENCES public.users (user_id) ON DELETE RESTRICT,
    ADD COLUMN IF NOT EXISTS created_at             TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    ADD COLUMN IF NOT EXISTS pickup_date            DATE,
    ADD COLUMN IF NOT EXISTS expected_delivery_date DATE,
    ADD COLUMN IF NOT EXISTS required_vehicle_type  VARCHAR(40),
    ADD COLUMN IF NOT EXISTS conditions             TEXT,
    ADD COLUMN IF NOT EXISTS accepted_offer_id      UUID,
    ADD COLUMN IF NOT EXISTS assigned_at            TIMESTAMP WITH TIME ZONE,
    ADD COLUMN IF NOT EXISTS started_at             TIMESTAMP WITH TIME ZONE,
    ADD COLUMN IF NOT EXISTS completed_at           TIMESTAMP WITH TIME ZONE,
    ADD COLUMN IF NOT EXISTS cancelled_at           TIMESTAMP WITH TIME ZONE,
    ADD COLUMN IF NOT EXISTS cancelled_by           UUID REFERENCES public.users (user_id) ON DELETE RESTRICT,
    ADD COLUMN IF NOT EXISTS cancellation_reason    TEXT;
ALTER TABLE public.transport_jobs DROP CONSTRAINT IF EXISTS ck_transport_jobs_required_vehicle_type;
ALTER TABLE public.transport_jobs ADD CONSTRAINT ck_transport_jobs_required_vehicle_type
    CHECK (required_vehicle_type IS NULL OR required_vehicle_type IN ('pickup', 'mini_truck', 'truck', 'van'));
ALTER TABLE public.transport_jobs DROP CONSTRAINT IF EXISTS ck_transport_jobs_dates;
ALTER TABLE public.transport_jobs ADD CONSTRAINT ck_transport_jobs_dates
    CHECK (pickup_date IS NULL OR expected_delivery_date IS NULL OR pickup_date <= expected_delivery_date);
ALTER TABLE public.transport_jobs DROP CONSTRAINT IF EXISTS ck_transport_jobs_conditions_length;
ALTER TABLE public.transport_jobs ADD CONSTRAINT ck_transport_jobs_conditions_length
    CHECK (conditions IS NULL OR char_length(conditions) BETWEEN 1 AND 500);
ALTER TABLE public.transport_jobs DROP CONSTRAINT IF EXISTS ck_transport_jobs_cancellation_reason_length;
ALTER TABLE public.transport_jobs ADD CONSTRAINT ck_transport_jobs_cancellation_reason_length
    CHECK (cancellation_reason IS NULL OR char_length(cancellation_reason) BETWEEN 3 AND 500);
ALTER TABLE public.transport_jobs DROP CONSTRAINT IF EXISTS ck_transport_jobs_load_positive;
ALTER TABLE public.transport_jobs ADD CONSTRAINT ck_transport_jobs_load_positive
    CHECK (total_load_kg IS NULL OR total_load_kg > 0) NOT VALID;
-- NOT VALID: rows written before this migration are not re-checked; every new or updated row is.
ALTER TABLE public.transport_jobs DROP CONSTRAINT IF EXISTS ck_transport_jobs_cancelled_at_matches_status;
ALTER TABLE public.transport_jobs ADD CONSTRAINT ck_transport_jobs_cancelled_at_matches_status
    CHECK ((status = 'cancelled') = (cancelled_at IS NOT NULL)) NOT VALID;

-- ---------------------------------------------------------------------------
-- 3. transport_offers: the transport-fare negotiation (one chain per job and driver)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.transport_offers (
    offer_id               UUID DEFAULT gen_random_uuid() NOT NULL,
    job_id                 UUID NOT NULL,
    driver_id              UUID NOT NULL,   -- the driver this negotiation is with
    proposed_by            UUID NOT NULL,   -- the driver, or the job's requester (counteroffer)
    parent_offer_id        UUID,
    fare                   NUMERIC(10, 2) NOT NULL,
    vehicle_type           VARCHAR(40),
    capacity_kg            NUMERIC(10, 2),
    pickup_date            DATE,
    expected_delivery_date DATE,
    conditions             TEXT,
    status                 VARCHAR(40) NOT NULL DEFAULT 'pending',
    created_at             TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    responded_at           TIMESTAMP WITH TIME ZONE,
    PRIMARY KEY (offer_id),
    FOREIGN KEY (job_id) REFERENCES public.transport_jobs (job_id) ON DELETE CASCADE,
    FOREIGN KEY (driver_id) REFERENCES public.users (user_id) ON DELETE RESTRICT,
    FOREIGN KEY (proposed_by) REFERENCES public.users (user_id) ON DELETE RESTRICT,
    FOREIGN KEY (parent_offer_id) REFERENCES public.transport_offers (offer_id) ON DELETE SET NULL,
    CONSTRAINT ck_transport_offers_fare CHECK (fare > 0),
    CONSTRAINT ck_transport_offers_capacity_kg CHECK (capacity_kg IS NULL OR capacity_kg > 0),
    CONSTRAINT ck_transport_offers_vehicle_type
        CHECK (vehicle_type IS NULL OR vehicle_type IN ('pickup', 'mini_truck', 'truck', 'van')),
    CONSTRAINT ck_transport_offers_dates
        CHECK (pickup_date IS NULL OR expected_delivery_date IS NULL OR pickup_date <= expected_delivery_date),
    CONSTRAINT ck_transport_offers_conditions_length
        CHECK (conditions IS NULL OR char_length(conditions) BETWEEN 1 AND 500),
    CONSTRAINT ck_transport_offers_status
        CHECK (status IN ('pending', 'countered', 'accepted', 'rejected', 'withdrawn', 'cancelled'))
);
-- Backstops for the service checks (a violation answers the same 409):
-- one open offer per job and driver, and at most one accepted offer per job.
CREATE UNIQUE INDEX IF NOT EXISTS ux_transport_offers_one_pending
    ON public.transport_offers (job_id, driver_id) WHERE status = 'pending';
CREATE UNIQUE INDEX IF NOT EXISTS ux_transport_offers_one_accepted
    ON public.transport_offers (job_id) WHERE status = 'accepted';
CREATE INDEX IF NOT EXISTS ix_transport_offers_job_created    ON public.transport_offers (job_id, created_at);
CREATE INDEX IF NOT EXISTS ix_transport_offers_driver_created ON public.transport_offers (driver_id, created_at DESC);
-- Same posture as every table in 000: RLS on, no policies (the backend's own connection
-- is the only reader and writer; the Supabase anon/authenticated keys see nothing).
ALTER TABLE public.transport_offers ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.transport_jobs DROP CONSTRAINT IF EXISTS fk_transport_jobs_accepted_offer;
ALTER TABLE public.transport_jobs ADD CONSTRAINT fk_transport_jobs_accepted_offer
    FOREIGN KEY (accepted_offer_id) REFERENCES public.transport_offers (offer_id) ON DELETE SET NULL;

-- ---------------------------------------------------------------------------
-- 4. delivery_progress: who reported, from which milestone, never twice
-- ---------------------------------------------------------------------------
ALTER TABLE public.delivery_progress
    ADD COLUMN IF NOT EXISTS driver_id    UUID REFERENCES public.users (user_id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS previous_pct SMALLINT;
ALTER TABLE public.delivery_progress DROP CONSTRAINT IF EXISTS ck_delivery_progress_previous_pct;
ALTER TABLE public.delivery_progress ADD CONSTRAINT ck_delivery_progress_previous_pct
    CHECK (previous_pct IS NULL OR (previous_pct IN (0, 25, 50, 75) AND progress_pct > previous_pct));
ALTER TABLE public.delivery_progress DROP CONSTRAINT IF EXISTS ck_delivery_progress_note_length;
ALTER TABLE public.delivery_progress ADD CONSTRAINT ck_delivery_progress_note_length
    CHECK (note IS NULL OR char_length(note) BETWEEN 1 AND 500) NOT VALID;
-- Each milestone is recorded once per job (preflight checks there are no duplicates).
CREATE UNIQUE INDEX IF NOT EXISTS ux_delivery_progress_job_pct
    ON public.delivery_progress (job_id, progress_pct);
CREATE INDEX IF NOT EXISTS ix_delivery_progress_job_reported ON public.delivery_progress (job_id, reported_at);

-- ---------------------------------------------------------------------------
-- 5. lookups the new screens need
-- ---------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS ix_transport_job_orders_order ON public.transport_job_orders (order_id);
CREATE INDEX IF NOT EXISTS ix_transport_jobs_status_created ON public.transport_jobs (status, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_transport_jobs_driver_status ON public.transport_jobs (driver_id, status);
CREATE INDEX IF NOT EXISTS ix_transport_jobs_requested_by ON public.transport_jobs (requested_by, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_notifications_user_sent ON public.notifications (user_id, sent_at DESC);

COMMIT;
