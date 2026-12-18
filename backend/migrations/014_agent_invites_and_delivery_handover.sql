-- ============================================================================
-- Migration 014: district-agent invitations and proof of delivery handover.
-- ADDITIVE / RELAXING ONLY: one new table, one NOT NULL dropped, one unique constraint
-- replaced by a narrower unique index. No table is dropped or recreated, no row is deleted.
--
-- 1. District agents are invited by phone number
--    An administrator creates the agent (name, phone, district) without calling Firebase:
--    district_agents.firebase_uid stays NULL until the agent's first SMS-verified sign-in
--    with that number, which links it (the same rule users.firebase_uid already follows).
--    No Firebase service-account secret is needed to create an agent, and no Firebase
--    account can be left behind when the database refuses the agent.
--      district_agents.firebase_uid   NOT NULL dropped (still unique when set)
--
-- 2. One ACTIVE agent per district (was: one agent per district, ever)
--    A deactivated agent keeps their row (listing reviews and farmer messages refer to it),
--    so the district can be given a new agent, and an agent can move district.
--      district_agents_district_id_key (UNIQUE district_id)  replaced by
--      ux_district_agents_active_district (UNIQUE district_id WHERE is_active)
--
-- 3. Proof of handover for Biponi deliveries
--    When a driver is assigned, the buyer gets a 6-digit handover code. The driver can mark
--    the delivery "Delivered" only with that code, or after the buyer confirmed receipt in
--    the app, or (cash on delivery) after collecting the cash with the buyer's COD code.
--    Before this, "Delivered" was the driver's word alone and released the escrow.
--      delivery_handovers   one row per transport job: the code, wrong attempts, and when,
--                           by whom and how the handover was confirmed
--    Jobs already assigned or in progress get a code here, so they follow the same rule.
--
-- Requires 000-013 (run 014_preflight_checks.sql first). Safe to re-run.
-- Undo with 014_agent_invites_and_delivery_handover_rollback.sql.
-- Never run automatically against production: a person applies it after review.
-- ============================================================================
BEGIN;
SET LOCAL lock_timeout = '10s';     -- give up instead of queueing behind live traffic
SET LOCAL statement_timeout = '60s';

-- ---------------------------------------------------------------------------
-- 1. Agent invitations
-- ---------------------------------------------------------------------------
ALTER TABLE public.district_agents ALTER COLUMN firebase_uid DROP NOT NULL;

-- ---------------------------------------------------------------------------
-- 2. One active agent per district
-- ---------------------------------------------------------------------------
-- Every existing row satisfies the new index: district_id was unique across all rows.
CREATE UNIQUE INDEX IF NOT EXISTS ux_district_agents_active_district
    ON public.district_agents (district_id) WHERE is_active;
ALTER TABLE public.district_agents DROP CONSTRAINT IF EXISTS district_agents_district_id_key;

-- ---------------------------------------------------------------------------
-- 3. Delivery handover
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.delivery_handovers (
    job_id          UUID PRIMARY KEY,
    code            VARCHAR(6)  NOT NULL,
    failed_attempts SMALLINT    NOT NULL DEFAULT 0,
    confirmed_at    TIMESTAMP WITH TIME ZONE,
    confirmed_by    UUID,
    method          VARCHAR(12),
    created_at      TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    CONSTRAINT fk_delivery_handovers_job FOREIGN KEY (job_id)
        REFERENCES public.transport_jobs (job_id) ON DELETE CASCADE,
    CONSTRAINT fk_delivery_handovers_confirmed_by FOREIGN KEY (confirmed_by)
        REFERENCES public.users (user_id) ON DELETE SET NULL,
    CONSTRAINT ck_delivery_handovers_code CHECK (code ~ '^[0-9]{6}$'),
    CONSTRAINT ck_delivery_handovers_attempts CHECK (failed_attempts BETWEEN 0 AND 100),
    -- code: the driver entered the buyer's handover code; buyer: the buyer confirmed receipt
    -- in the app; cash: the driver collected cash on delivery with the buyer's COD code.
    CONSTRAINT ck_delivery_handovers_method CHECK (method IS NULL OR method IN ('code', 'buyer', 'cash')),
    CONSTRAINT ck_delivery_handovers_confirmed CHECK ((confirmed_at IS NULL) = (method IS NULL))
);
ALTER TABLE public.delivery_handovers ENABLE ROW LEVEL SECURITY;

-- Jobs already under way get their code now (strong randomness: gen_random_uuid()).
INSERT INTO public.delivery_handovers (job_id, code)
SELECT j.job_id,
       lpad(((('x' || substr(md5(gen_random_uuid()::text), 1, 8))::bit(32)::bigint % 1000000))::text, 6, '0')
  FROM public.transport_jobs j
 WHERE j.status IN ('assigned', 'in_progress')
ON CONFLICT (job_id) DO NOTHING;

COMMIT;
