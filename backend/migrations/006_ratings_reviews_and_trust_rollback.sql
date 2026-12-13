-- ============================================================================
-- Rollback for 006_ratings_reviews_and_trust.sql.
--
-- WARNING: this removes review photos' records, category scores, reports, community
-- badges and the moderation history, and the columns 006 added to ratings (titles, roles,
-- delivery link, moderation state, edits and responses), WITH THEIR DATA. Photo FILES in Supabase Storage
-- (reviews/...) are not deleted by SQL; remove them separately if wanted. The ratings
-- rows themselves (score, comment, who reviewed whom) and users.avg_rating are kept.
-- Export anything you need first. Tables and columns from 000-005 are not touched.
-- Safe to re-run.
-- ============================================================================
BEGIN;
SET LOCAL lock_timeout = '10s';
SET LOCAL statement_timeout = '60s';

-- DROP TABLE removes the append-only triggers with the table (they block row changes only).
DROP TABLE IF EXISTS public.review_moderation_events;
DROP FUNCTION IF EXISTS public.review_moderation_events_append_only();
DROP TABLE IF EXISTS public.community_badges;
DROP TABLE IF EXISTS public.review_reports;
DROP TABLE IF EXISTS public.review_media;
DROP TABLE IF EXISTS public.rating_category_scores;

DROP INDEX IF EXISTS public.ix_ratings_rater_created;
DROP INDEX IF EXISTS public.ix_ratings_ratee_created;
DROP INDEX IF EXISTS public.ux_ratings_job_rater_ratee;

ALTER TABLE public.ratings DROP CONSTRAINT IF EXISTS ck_ratings_hidden_reason_length;
ALTER TABLE public.ratings DROP CONSTRAINT IF EXISTS ck_ratings_response;
ALTER TABLE public.ratings DROP CONSTRAINT IF EXISTS ck_ratings_hidden_matches_status;
ALTER TABLE public.ratings DROP CONSTRAINT IF EXISTS ck_ratings_status;
ALTER TABLE public.ratings DROP CONSTRAINT IF EXISTS ck_ratings_driver_job;
ALTER TABLE public.ratings DROP CONSTRAINT IF EXISTS ck_ratings_roles;
ALTER TABLE public.ratings DROP CONSTRAINT IF EXISTS ck_ratings_comment_length;
ALTER TABLE public.ratings DROP CONSTRAINT IF EXISTS ck_ratings_title_length;
ALTER TABLE public.ratings
    DROP COLUMN IF EXISTS hidden_reason,
    DROP COLUMN IF EXISTS hidden_by,
    DROP COLUMN IF EXISTS hidden_at,
    DROP COLUMN IF EXISTS responded_at,
    DROP COLUMN IF EXISTS response,
    DROP COLUMN IF EXISTS edited_at,
    DROP COLUMN IF EXISTS updated_at,
    DROP COLUMN IF EXISTS status,
    DROP COLUMN IF EXISTS job_id,
    DROP COLUMN IF EXISTS ratee_role,
    DROP COLUMN IF EXISTS rater_role,
    DROP COLUMN IF EXISTS title;

COMMIT;
