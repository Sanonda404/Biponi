-- ============================================================================
-- Read-only checks to run BEFORE 006_ratings_reviews_and_trust.sql. Changes nothing.
-- Every query should return the value noted next to it; anything else means stop and
-- look at the data first.
-- ============================================================================

-- 1. Migrations 004 and 005 are in place (expect: 2 rows).
SELECT table_name FROM information_schema.tables
 WHERE table_schema = 'public' AND table_name IN ('transport_offers', 'delivery_tracking');

-- 2. The tables 006 extends or references exist (expect: 4 rows).
SELECT table_name FROM information_schema.tables
 WHERE table_schema = 'public' AND table_name IN ('ratings', 'users', 'orders', 'transport_jobs');

-- 3. None of the new tables exist yet (expect: 0, or 5 when re-running 006).
SELECT count(*) FROM information_schema.tables
 WHERE table_schema = 'public'
   AND table_name IN ('rating_category_scores', 'review_media', 'review_reports', 'community_badges',
                      'review_moderation_events');

-- 4. No index or constraint name 006 creates is used by another object
--    (expect: 0, or 4 when re-running).
SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname = 'public'
   AND c.relname IN ('ux_ratings_job_rater_ratee', 'ix_ratings_ratee_created', 'ix_ratings_rater_created',
                     'ix_review_moderation_events_rating_created');

-- 4b. The append-only guard function is not taken by something else
--     (expect: 0, or 1 when re-running).
SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname = 'public' AND p.proname = 'review_moderation_events_append_only';

-- 5. Existing reviews (informational; expect 0 because nothing wrote ratings before 006).
--    Rows from before 006 keep NULL roles and job and are not counted towards badges.
SELECT count(*) AS ratings,
       count(*) FILTER (WHERE score IS NULL OR score NOT BETWEEN 1 AND 5) AS bad_scores
  FROM public.ratings;

-- 6. users.avg_rating is set anywhere (informational; 006's backend recomputes it from
--    published reviews the next time a user is reviewed).
SELECT count(*) FROM public.users WHERE avg_rating IS NOT NULL;
