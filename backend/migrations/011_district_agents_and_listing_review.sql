-- ============================================================================
-- Migration 011: district agents, farmer messages and listing review.
-- ADDITIVE ONLY: new tables and columns, and a wider listing status check. No table is
-- recreated, no column is dropped, no existing row is changed.
--
-- The district-agent code (merged from main: src/models/district_agents.py, the Listing
-- model and the sign-in route) maps two tables and two listing columns that no migration
-- created. Sign-in (POST /api/auth/session) looks up district_agents first, so without this
-- migration EVERY sign-in fails. This migration adds:
--   district_agents    one agent per district, signed in by their own Firebase phone
--                      (created by an admin: POST /api/district-agents)
--   farmer_messages    farmers' support messages to their district agent, and the reply
--   listings.reject_reason, listings.reviewed_at   the agent's listing review
-- and widens ck_listings_status with 'pending_review' and 'rejected': a listing by a farmer
-- who is not yet trusted waits for the district agent's review before buyers can see it.
-- The column default becomes 'pending_review', as the model maps it; the API always sets
-- the status explicitly. Existing listings keep their status.
--
-- Requires 000-010 (run 011_preflight_checks.sql first). Safe to re-run.
-- Undo with 011_district_agents_and_listing_review_rollback.sql.
-- Never run automatically against production: a person applies it after review.
-- ============================================================================
BEGIN;
SET LOCAL lock_timeout = '10s';     -- give up instead of queueing behind live traffic
SET LOCAL statement_timeout = '60s';

-- ---------------------------------------------------------------------------
-- 1. Listing review
-- ---------------------------------------------------------------------------
ALTER TABLE public.listings ADD COLUMN IF NOT EXISTS reject_reason TEXT;
ALTER TABLE public.listings ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMP WITH TIME ZONE;

ALTER TABLE public.listings DROP CONSTRAINT IF EXISTS ck_listings_status;
ALTER TABLE public.listings ADD CONSTRAINT ck_listings_status
    CHECK (status IN ('pending_review', 'active', 'rejected', 'reserved', 'sold', 'expired', 'cancelled'));
ALTER TABLE public.listings ALTER COLUMN status SET DEFAULT 'pending_review';

-- A rejection carries its reason (the API refuses a rejection without one).
ALTER TABLE public.listings DROP CONSTRAINT IF EXISTS ck_listings_reject_reason;
ALTER TABLE public.listings ADD CONSTRAINT ck_listings_reject_reason
    CHECK (reject_reason IS NULL OR char_length(reject_reason) BETWEEN 1 AND 1000);

-- The district agent's queue: pending listings, newest first.
CREATE INDEX IF NOT EXISTS ix_listings_pending_review ON public.listings (created_at DESC)
    WHERE status = 'pending_review';

-- ---------------------------------------------------------------------------
-- 2. District agents
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.district_agents (
    agent_id     UUID DEFAULT gen_random_uuid() NOT NULL,
    user_id      UUID,
    district_id  INTEGER      NOT NULL,
    name         VARCHAR(150) NOT NULL,
    phone_number VARCHAR(30)  NOT NULL,
    firebase_uid VARCHAR(128) NOT NULL,
    is_active    BOOLEAN DEFAULT true NOT NULL,
    created_at   TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    PRIMARY KEY (agent_id),
    CONSTRAINT district_agents_user_id_key UNIQUE (user_id),
    CONSTRAINT district_agents_district_id_key UNIQUE (district_id),
    CONSTRAINT district_agents_phone_number_key UNIQUE (phone_number),
    FOREIGN KEY (user_id) REFERENCES public.users (user_id) ON DELETE SET NULL,
    FOREIGN KEY (district_id) REFERENCES public.districts (district_id) ON DELETE RESTRICT,
    CONSTRAINT ck_district_agents_name CHECK (char_length(name) >= 1)
);
CREATE UNIQUE INDEX IF NOT EXISTS ix_district_agents_firebase_uid ON public.district_agents (firebase_uid);
CREATE INDEX IF NOT EXISTS idx_district_agents_district_active ON public.district_agents (district_id, is_active);
ALTER TABLE public.district_agents ENABLE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------
-- 3. Farmer messages to the district agent
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.farmer_messages (
    message_id     UUID DEFAULT gen_random_uuid() NOT NULL,
    farmer_id      UUID        NOT NULL,
    sender_user_id UUID        NOT NULL,
    district_id    INTEGER     NOT NULL,
    agent_id       UUID,
    subject        VARCHAR(200),
    message_text   TEXT        NOT NULL,
    status         VARCHAR(24) DEFAULT 'open' NOT NULL,
    reply          TEXT,
    replied_at     TIMESTAMP WITH TIME ZONE,
    created_at     TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    PRIMARY KEY (message_id),
    FOREIGN KEY (farmer_id) REFERENCES public.users (user_id) ON DELETE CASCADE,
    FOREIGN KEY (sender_user_id) REFERENCES public.users (user_id) ON DELETE CASCADE,
    FOREIGN KEY (district_id) REFERENCES public.districts (district_id) ON DELETE RESTRICT,
    FOREIGN KEY (agent_id) REFERENCES public.district_agents (agent_id) ON DELETE SET NULL,
    CONSTRAINT ck_farmer_messages_status CHECK (status IN ('open', 'in_progress', 'resolved')),
    CONSTRAINT ck_farmer_messages_text CHECK (char_length(message_text) >= 1)
);
CREATE INDEX IF NOT EXISTS ix_farmer_messages_farmer_id ON public.farmer_messages (farmer_id);
CREATE INDEX IF NOT EXISTS ix_farmer_messages_district_id ON public.farmer_messages (district_id);
CREATE INDEX IF NOT EXISTS idx_farmer_messages_farmer_created ON public.farmer_messages (farmer_id, created_at);
CREATE INDEX IF NOT EXISTS idx_farmer_messages_district_status
    ON public.farmer_messages (district_id, status, created_at);
ALTER TABLE public.farmer_messages ENABLE ROW LEVEL SECURITY;

COMMIT;
