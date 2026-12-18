-- ============================================================================
-- Migration 017: individual farmers and registered farms, verified by district agents.
-- ADDITIVE ONLY: NULL-able / defaulted columns on farmer_profiles and three new tables.
-- No user, role, listing, order, chat or permission row is changed, except that
-- farmer_profiles.verification_status is filled from the existing users.is_verified.
--
-- 1. farmer_profiles: who is selling, and where their verification stands
--      seller_type          'individual' (default: every existing farmer) or 'farm'.
--                           Both stay role 'farmer': same listings, orders, chats and
--                           permissions. An individual can later become a farm on the same
--                           account (nothing is copied or lost).
--      farm_name, farm_type, farm_type_other, farm_address, representative_title
--                           required for a farm (ck_farmer_profiles_farm_fields), unused
--                           for an individual. The farm's district is the account's own
--                           (users.upazila_id); a farm with sites in several districts is
--                           verified where its main site is (see docs).
--      farming_notes        optional free text from the farmer.
--      verification_status  pending | under_review | info_required | verified | rejected |
--                           suspended. users.is_verified stays the one flag every page shows
--                           as the badge; the API keeps the two in step (is_verified is true
--                           exactly when the status is 'verified').
--      verification_message the last message to the applicant (reason, what is missing).
--      review_district_id   NULL: the account's own district reviews it. Set by an admin to
--                           hand the review to another district's agent.
--
-- 2. farm_registrations: numbers the farmer or farm gives (DLS farm registration, DoF
--    hatchery registration, trade licence, TIN, BIN, RJSC, cooperative, DAE Farmer Card...).
--    Nothing here means a government office confirmed the number: Biponi has no link to
--    those registries. Agents only record that they saw a matching document.
--
-- 3. verification_documents: certificates and farm photos in PRIVATE storage
--    (keys verification/yyyy/mm/<random>.ext, served only by short-lived signed links to the
--    applicant, the reviewing agent and admins). Never a public URL.
--
-- 4. verification_events: the append-only history of every submission and decision, with
--    the agent's internal notes (never shown to the applicant). UPDATE is refused.
--
-- Requires 000-016 (run 017_preflight_checks.sql first). Safe to re-run.
-- Undo with 017_farm_registration_and_verification_rollback.sql.
-- Never run automatically against production: a person applies it after review.
-- ============================================================================
BEGIN;
SET LOCAL lock_timeout = '10s';     -- give up instead of queueing behind live traffic
SET LOCAL statement_timeout = '60s';

-- ---------------------------------------------------------------------------
-- 1. farmer_profiles
-- ---------------------------------------------------------------------------
ALTER TABLE public.farmer_profiles
    ADD COLUMN IF NOT EXISTS seller_type             VARCHAR(12)  NOT NULL DEFAULT 'individual',
    ADD COLUMN IF NOT EXISTS farm_name               VARCHAR(150),
    ADD COLUMN IF NOT EXISTS farm_type               VARCHAR(16),
    ADD COLUMN IF NOT EXISTS farm_type_other         VARCHAR(80),
    ADD COLUMN IF NOT EXISTS farm_address            VARCHAR(500),
    ADD COLUMN IF NOT EXISTS representative_title    VARCHAR(80),
    ADD COLUMN IF NOT EXISTS farming_notes           VARCHAR(2000),
    ADD COLUMN IF NOT EXISTS verification_status     VARCHAR(16)  NOT NULL DEFAULT 'pending',
    ADD COLUMN IF NOT EXISTS verification_message    VARCHAR(1000),
    ADD COLUMN IF NOT EXISTS verification_updated_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS review_district_id      INTEGER;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_farmer_profiles_review_district') THEN
        ALTER TABLE public.farmer_profiles ADD CONSTRAINT fk_farmer_profiles_review_district
            FOREIGN KEY (review_district_id) REFERENCES public.districts (district_id) ON DELETE SET NULL;
    END IF;
END $$;

ALTER TABLE public.farmer_profiles DROP CONSTRAINT IF EXISTS ck_farmer_profiles_seller_type;
ALTER TABLE public.farmer_profiles ADD CONSTRAINT ck_farmer_profiles_seller_type
    CHECK (seller_type IN ('individual', 'farm'));
ALTER TABLE public.farmer_profiles DROP CONSTRAINT IF EXISTS ck_farmer_profiles_farm_type;
ALTER TABLE public.farmer_profiles ADD CONSTRAINT ck_farmer_profiles_farm_type
    CHECK (farm_type IS NULL OR farm_type IN ('crop', 'poultry', 'dairy', 'livestock', 'fish', 'mixed', 'other'));
ALTER TABLE public.farmer_profiles DROP CONSTRAINT IF EXISTS ck_farmer_profiles_farm_fields;
ALTER TABLE public.farmer_profiles ADD CONSTRAINT ck_farmer_profiles_farm_fields
    CHECK (seller_type = 'individual'
           OR (char_length(btrim(farm_name)) >= 2 AND farm_type IS NOT NULL
               AND char_length(btrim(farm_address)) >= 3));
ALTER TABLE public.farmer_profiles DROP CONSTRAINT IF EXISTS ck_farmer_profiles_verification_status;
ALTER TABLE public.farmer_profiles ADD CONSTRAINT ck_farmer_profiles_verification_status
    CHECK (verification_status IN ('pending', 'under_review', 'info_required', 'verified', 'rejected', 'suspended'));

-- Existing farmers: already verified stays verified; everyone else waits for their agent.
UPDATE public.farmer_profiles fp
   SET verification_status = 'verified'
  FROM public.users u
 WHERE u.user_id = fp.user_id AND u.is_verified IS TRUE AND fp.verification_status = 'pending';

CREATE INDEX IF NOT EXISTS ix_farmer_profiles_verification
    ON public.farmer_profiles (verification_status, seller_type);
CREATE INDEX IF NOT EXISTS ix_farmer_profiles_review_district
    ON public.farmer_profiles (review_district_id) WHERE review_district_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 2. farm_registrations
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.farm_registrations (
    registration_id   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id           UUID         NOT NULL REFERENCES public.users (user_id) ON DELETE CASCADE,
    kind              VARCHAR(20)  NOT NULL,
    number            VARCHAR(60)  NOT NULL,
    issuing_authority VARCHAR(150),
    issued_on         DATE,
    expires_on        DATE,
    created_at        TIMESTAMPTZ  NOT NULL DEFAULT now(),
    CONSTRAINT ck_farm_registrations_kind CHECK (kind IN (
        'dls_farm', 'dof_hatchery', 'dof_fish_farm', 'trade_licence', 'tin', 'bin',
        'rjsc', 'cooperative', 'farmer_card', 'other')),
    CONSTRAINT ck_farm_registrations_number CHECK (char_length(btrim(number)) >= 1),
    CONSTRAINT ck_farm_registrations_dates CHECK (expires_on IS NULL OR issued_on IS NULL OR expires_on >= issued_on),
    CONSTRAINT uq_farm_registrations_number UNIQUE (user_id, kind, number)
);
CREATE INDEX IF NOT EXISTS ix_farm_registrations_user ON public.farm_registrations (user_id);

-- ---------------------------------------------------------------------------
-- 3. verification_documents
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.verification_documents (
    document_id     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id         UUID         NOT NULL REFERENCES public.users (user_id) ON DELETE CASCADE,
    registration_id UUID         REFERENCES public.farm_registrations (registration_id) ON DELETE SET NULL,
    kind            VARCHAR(16)  NOT NULL,
    storage_key     VARCHAR(200) NOT NULL,
    mime_type       VARCHAR(40)  NOT NULL,
    size_bytes      INTEGER      NOT NULL,
    label           VARCHAR(120),
    uploaded_by     UUID         REFERENCES public.users (user_id) ON DELETE SET NULL,
    created_at      TIMESTAMPTZ  NOT NULL DEFAULT now(),
    CONSTRAINT ck_verification_documents_kind CHECK (kind IN ('certificate', 'trade_licence', 'farm_photo', 'other')),
    CONSTRAINT ck_verification_documents_mime CHECK (mime_type IN ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
    CONSTRAINT ck_verification_documents_size CHECK (size_bytes > 0 AND size_bytes <= 10485760),
    CONSTRAINT ck_verification_documents_key CHECK (storage_key ~ '^verification/[0-9]{4}/[0-9]{2}/[0-9a-f]{32}\.(jpg|png|webp|pdf)$'),
    CONSTRAINT uq_verification_documents_key UNIQUE (storage_key)
);
CREATE INDEX IF NOT EXISTS ix_verification_documents_user ON public.verification_documents (user_id, created_at);

-- ---------------------------------------------------------------------------
-- 4. verification_events (append-only)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.verification_events (
    event_id       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id        UUID         NOT NULL REFERENCES public.users (user_id) ON DELETE CASCADE,
    action         VARCHAR(20)  NOT NULL,
    from_status    VARCHAR(16),
    to_status      VARCHAR(16),
    actor_role     VARCHAR(10)  NOT NULL,
    actor_user_id  UUID         REFERENCES public.users (user_id) ON DELETE SET NULL,
    actor_agent_id UUID         REFERENCES public.district_agents (agent_id) ON DELETE SET NULL,
    message        VARCHAR(1000),
    note           VARCHAR(2000),
    created_at     TIMESTAMPTZ  NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT ck_verification_events_action CHECK (action IN (
        'submitted', 'resubmitted', 'review_started', 'info_requested', 'approved', 'rejected',
        'suspended', 'reinstated', 'reassigned', 'note', 'upgraded_to_farm', 'details_changed')),
    CONSTRAINT ck_verification_events_actor CHECK (actor_role IN ('applicant', 'agent', 'admin', 'system'))
);
CREATE INDEX IF NOT EXISTS ix_verification_events_user ON public.verification_events (user_id, created_at);

CREATE OR REPLACE FUNCTION public.verification_events_append_only() RETURNS trigger
    LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'verification_events is append-only';
END $$;
DROP TRIGGER IF EXISTS tr_verification_events_append_only ON public.verification_events;
CREATE TRIGGER tr_verification_events_append_only BEFORE UPDATE ON public.verification_events
    FOR EACH ROW EXECUTE FUNCTION public.verification_events_append_only();

COMMIT;
