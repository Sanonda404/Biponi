-- ============================================================================
-- Migration 006: ratings, reviews and community trust (Milestone 7).
-- ADDITIVE ONLY: no table is recreated, no column is dropped, no existing row is changed
-- except where a new column takes its default.
--
-- Reuses ratings (000): one review per order, reviewer and reviewed user (unique), score
-- 1-5, never a self-review. Adds to it: title, both parties' roles, the transport job a
-- driver review belongs to, moderation state, an edit timestamp and the reviewed user's
-- one public response. New tables:
--   rating_category_scores  per-category stars (crop quality, punctuality, ...)
--   review_media            up to 3 photos per review, stored by the backend only
--   review_reports          "this review is fake / abusive", one per reporter and review
--   community_badges        Trusted Farmer / Trusted Buyer / Reliable Driver, earned from
--                           reviews and kept by the server. Separate from verified_badges
--                           and users.is_verified: community reputation is NOT identity
--                           verification, and nothing here changes either of them.
--   review_moderation_events  append-only history of every hide / restore decision
--                           (a trigger refuses UPDATE, DELETE and TRUNCATE).
--
-- Requires 000-005 (run 006_preflight_checks.sql first). Safe to re-run.
-- Undo with 006_ratings_reviews_and_trust_rollback.sql.
-- Never run automatically against production: a person applies it after review.
-- ============================================================================
BEGIN;
SET LOCAL lock_timeout = '10s';     -- give up instead of queueing behind live traffic
SET LOCAL statement_timeout = '60s';

-- ---------------------------------------------------------------------------
-- 1. ratings: what a review is about, its state and the reviewed user's response
-- ---------------------------------------------------------------------------
ALTER TABLE public.ratings
    ADD COLUMN IF NOT EXISTS title         VARCHAR(80),
    ADD COLUMN IF NOT EXISTS rater_role    VARCHAR(20),
    ADD COLUMN IF NOT EXISTS ratee_role    VARCHAR(20),
    ADD COLUMN IF NOT EXISTS job_id        UUID REFERENCES public.transport_jobs (job_id) ON DELETE RESTRICT,
    ADD COLUMN IF NOT EXISTS status        VARCHAR(20) NOT NULL DEFAULT 'published',
    ADD COLUMN IF NOT EXISTS updated_at    TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    ADD COLUMN IF NOT EXISTS edited_at     TIMESTAMP WITH TIME ZONE,
    ADD COLUMN IF NOT EXISTS response      TEXT,
    ADD COLUMN IF NOT EXISTS responded_at  TIMESTAMP WITH TIME ZONE,
    ADD COLUMN IF NOT EXISTS hidden_at     TIMESTAMP WITH TIME ZONE,
    ADD COLUMN IF NOT EXISTS hidden_by     UUID REFERENCES public.users (user_id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS hidden_reason TEXT;

ALTER TABLE public.ratings DROP CONSTRAINT IF EXISTS ck_ratings_title_length;
ALTER TABLE public.ratings ADD CONSTRAINT ck_ratings_title_length
    CHECK (title IS NULL OR char_length(title) BETWEEN 1 AND 80);
-- NOT VALID: comments written before 006 are not re-checked; every new or edited one is.
ALTER TABLE public.ratings DROP CONSTRAINT IF EXISTS ck_ratings_comment_length;
ALTER TABLE public.ratings ADD CONSTRAINT ck_ratings_comment_length
    CHECK (comment IS NULL OR char_length(comment) BETWEEN 1 AND 2000) NOT VALID;
-- Roles are recorded when the review is written (rows from before 006 have none). Every
-- supported pair is two different roles: buyer-farmer, buyer-driver, farmer-driver.
ALTER TABLE public.ratings DROP CONSTRAINT IF EXISTS ck_ratings_roles;
ALTER TABLE public.ratings ADD CONSTRAINT ck_ratings_roles
    CHECK (
        (rater_role IS NULL OR rater_role IN ('farmer', 'buyer', 'driver'))
        AND (ratee_role IS NULL OR ratee_role IN ('farmer', 'buyer', 'driver'))
        AND (rater_role IS NULL OR ratee_role IS NULL OR rater_role <> ratee_role)
    );
-- A review that involves the driver names the delivery (transport job) it is about.
ALTER TABLE public.ratings DROP CONSTRAINT IF EXISTS ck_ratings_driver_job;
ALTER TABLE public.ratings ADD CONSTRAINT ck_ratings_driver_job
    CHECK (rater_role IS NULL OR ratee_role IS NULL
           OR (rater_role = 'driver' OR ratee_role = 'driver') = (job_id IS NOT NULL));
ALTER TABLE public.ratings DROP CONSTRAINT IF EXISTS ck_ratings_status;
ALTER TABLE public.ratings ADD CONSTRAINT ck_ratings_status
    CHECK (status IN ('published', 'hidden'));
ALTER TABLE public.ratings DROP CONSTRAINT IF EXISTS ck_ratings_hidden_matches_status;
ALTER TABLE public.ratings ADD CONSTRAINT ck_ratings_hidden_matches_status
    CHECK ((status = 'hidden') = (hidden_at IS NOT NULL));
ALTER TABLE public.ratings DROP CONSTRAINT IF EXISTS ck_ratings_response;
ALTER TABLE public.ratings ADD CONSTRAINT ck_ratings_response
    CHECK ((response IS NULL) = (responded_at IS NULL)
           AND (response IS NULL OR char_length(response) BETWEEN 1 AND 1000));
ALTER TABLE public.ratings DROP CONSTRAINT IF EXISTS ck_ratings_hidden_reason_length;
ALTER TABLE public.ratings ADD CONSTRAINT ck_ratings_hidden_reason_length
    CHECK (hidden_reason IS NULL OR char_length(hidden_reason) BETWEEN 1 AND 500);

-- One review of the driver (or by the driver) per delivery, however many orders it carried:
-- a delivery of three orders for one farmer cannot become three reviews.
CREATE UNIQUE INDEX IF NOT EXISTS ux_ratings_job_rater_ratee
    ON public.ratings (job_id, rater_id, ratee_id) WHERE job_id IS NOT NULL;
-- A user's reviews, newest first (profile pages and the aggregate).
CREATE INDEX IF NOT EXISTS ix_ratings_ratee_created ON public.ratings (ratee_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_ratings_rater_created ON public.ratings (rater_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- 2. Per-category stars
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.rating_category_scores (
    rating_id UUID        NOT NULL,
    category  VARCHAR(40) NOT NULL,
    score     SMALLINT    NOT NULL,
    PRIMARY KEY (rating_id, category),
    FOREIGN KEY (rating_id) REFERENCES public.ratings (rating_id) ON DELETE CASCADE,
    CONSTRAINT ck_rating_category_scores_score CHECK (score BETWEEN 1 AND 5)
);
-- Recreated on every run, so re-running 006 brings an earlier copy up to the current list.
ALTER TABLE public.rating_category_scores DROP CONSTRAINT IF EXISTS ck_rating_category_scores_category;
ALTER TABLE public.rating_category_scores ADD CONSTRAINT ck_rating_category_scores_category
    CHECK (category IN (
        'crop_quality', 'product_freshness', 'quantity_accuracy', 'packaging', 'communication',
        'payment_reliability', 'order_coordination', 'professionalism',
        'punctuality', 'product_handling', 'delivery_reliability'));
ALTER TABLE public.rating_category_scores ENABLE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------
-- 3. Review photos (files live in Supabase Storage, written only by the backend)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.review_media (
    media_id       UUID DEFAULT gen_random_uuid() NOT NULL,
    rating_id      UUID         NOT NULL,
    uploaded_by    UUID         NOT NULL,
    storage_path   TEXT         NOT NULL,
    storage_url    TEXT         NOT NULL,
    content_type   VARCHAR(40)  NOT NULL,
    byte_size      INTEGER      NOT NULL,
    content_sha256 VARCHAR(64)  NOT NULL,
    position       SMALLINT     NOT NULL,
    created_at     TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    PRIMARY KEY (media_id),
    FOREIGN KEY (rating_id)   REFERENCES public.ratings (rating_id) ON DELETE CASCADE,
    FOREIGN KEY (uploaded_by) REFERENCES public.users (user_id) ON DELETE RESTRICT,
    CONSTRAINT uq_review_media_storage_path UNIQUE (storage_path),
    CONSTRAINT uq_review_media_position UNIQUE (rating_id, position),
    CONSTRAINT uq_review_media_sha256 UNIQUE (rating_id, content_sha256),
    CONSTRAINT ck_review_media_content_type CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp')),
    CONSTRAINT ck_review_media_byte_size CHECK (byte_size BETWEEN 1 AND 5242880),
    CONSTRAINT ck_review_media_sha256 CHECK (content_sha256 ~ '^[0-9a-f]{64}$'),
    CONSTRAINT ck_review_media_position CHECK (position BETWEEN 0 AND 2),
    CONSTRAINT ck_review_media_storage_path
        CHECK (storage_path ~ '^reviews/[0-9a-f-]{36}/[0-9a-f-]{36}\.(jpg|png|webp)$')
);
ALTER TABLE public.review_media ENABLE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------
-- 4. Reports of fake or abusive reviews
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.review_reports (
    report_id   UUID DEFAULT gen_random_uuid() NOT NULL,
    rating_id   UUID        NOT NULL,
    reporter_id UUID        NOT NULL,
    reason      VARCHAR(40) NOT NULL,
    details     TEXT,
    status      VARCHAR(20) NOT NULL DEFAULT 'open',
    created_at  TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    resolved_at TIMESTAMP WITH TIME ZONE,
    resolved_by UUID,
    PRIMARY KEY (report_id),
    FOREIGN KEY (rating_id)   REFERENCES public.ratings (rating_id) ON DELETE CASCADE,
    FOREIGN KEY (reporter_id) REFERENCES public.users (user_id) ON DELETE RESTRICT,
    FOREIGN KEY (resolved_by) REFERENCES public.users (user_id) ON DELETE SET NULL,
    CONSTRAINT uq_review_reports_rating_reporter UNIQUE (rating_id, reporter_id),
    CONSTRAINT ck_review_reports_details CHECK (details IS NULL OR char_length(details) BETWEEN 1 AND 1000),
    CONSTRAINT ck_review_reports_status CHECK (status IN ('open', 'dismissed', 'actioned')),
    CONSTRAINT ck_review_reports_resolved CHECK ((status = 'open') = (resolved_at IS NULL))
);
-- Recreated on every run (see ck_rating_category_scores_category).
ALTER TABLE public.review_reports DROP CONSTRAINT IF EXISTS ck_review_reports_reason;
ALTER TABLE public.review_reports ADD CONSTRAINT ck_review_reports_reason
    CHECK (reason IN ('fake', 'abusive', 'spam', 'irrelevant', 'misleading_photographs', 'other'));
CREATE INDEX IF NOT EXISTS ix_review_reports_status_created ON public.review_reports (status, created_at);
ALTER TABLE public.review_reports ENABLE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------
-- 5. Community trust badges (earned from reviews; never identity verification)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.community_badges (
    badge_id           UUID DEFAULT gen_random_uuid() NOT NULL,
    user_id            UUID         NOT NULL,
    badge_type         VARCHAR(40)  NOT NULL,
    status             VARCHAR(20)  NOT NULL DEFAULT 'active',
    earned_at          TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    revoked_at         TIMESTAMP WITH TIME ZONE,
    review_count       INTEGER      NOT NULL,
    average_rating     NUMERIC(3, 2) NOT NULL,
    counterparty_count INTEGER      NOT NULL,
    updated_at         TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    PRIMARY KEY (badge_id),
    FOREIGN KEY (user_id) REFERENCES public.users (user_id) ON DELETE CASCADE,
    CONSTRAINT uq_community_badges_user_type UNIQUE (user_id, badge_type),
    CONSTRAINT ck_community_badges_type CHECK (badge_type IN ('trusted_farmer', 'trusted_buyer', 'reliable_driver')),
    CONSTRAINT ck_community_badges_status CHECK (status IN ('active', 'revoked')),
    CONSTRAINT ck_community_badges_revoked CHECK ((status = 'revoked') = (revoked_at IS NOT NULL)),
    CONSTRAINT ck_community_badges_counts CHECK (review_count >= 0 AND counterparty_count >= 0
                                                 AND average_rating BETWEEN 0 AND 5)
);
ALTER TABLE public.community_badges ENABLE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------
-- 6. Moderation history (append-only)
-- ---------------------------------------------------------------------------
-- One row per hide or restore, written in the same transaction as the change to the
-- review. Rows are never changed or removed: the trigger below refuses UPDATE, DELETE and
-- TRUNCATE, and the foreign keys are RESTRICT, so neither the review nor the moderator can
-- be deleted while their history exists.
CREATE TABLE IF NOT EXISTS public.review_moderation_events (
    event_id     UUID DEFAULT gen_random_uuid() NOT NULL,
    rating_id    UUID        NOT NULL,
    moderator_id UUID        NOT NULL,
    action       VARCHAR(20) NOT NULL,
    reason       TEXT,
    created_at   TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    PRIMARY KEY (event_id),
    FOREIGN KEY (rating_id)    REFERENCES public.ratings (rating_id) ON DELETE RESTRICT,
    FOREIGN KEY (moderator_id) REFERENCES public.users (user_id) ON DELETE RESTRICT,
    CONSTRAINT ck_review_moderation_events_action CHECK (action IN ('hide', 'restore')),
    CONSTRAINT ck_review_moderation_events_reason
        CHECK (reason IS NULL OR char_length(reason) BETWEEN 1 AND 500),
    CONSTRAINT ck_review_moderation_events_hide_reason CHECK (action <> 'hide' OR reason IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS ix_review_moderation_events_rating_created
    ON public.review_moderation_events (rating_id, created_at);
ALTER TABLE public.review_moderation_events ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.review_moderation_events_append_only()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    RAISE EXCEPTION 'review_moderation_events is append-only: % is not allowed', TG_OP
        USING ERRCODE = 'insufficient_privilege';
END;
$$;
DROP TRIGGER IF EXISTS trg_review_moderation_events_append_only ON public.review_moderation_events;
CREATE TRIGGER trg_review_moderation_events_append_only
    BEFORE UPDATE OR DELETE ON public.review_moderation_events
    FOR EACH ROW EXECUTE FUNCTION public.review_moderation_events_append_only();
DROP TRIGGER IF EXISTS trg_review_moderation_events_no_truncate ON public.review_moderation_events;
CREATE TRIGGER trg_review_moderation_events_no_truncate
    BEFORE TRUNCATE ON public.review_moderation_events
    FOR EACH STATEMENT EXECUTE FUNCTION public.review_moderation_events_append_only();

COMMIT;
