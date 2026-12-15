-- ============================================================================
-- Read-only checks to run BEFORE 008_delivery_pickup_arrival.sql. Changes nothing.
-- Every query should return the value noted next to it; anything else means stop and
-- look at the database first.
-- ============================================================================

-- 1. Migration 007 is in place (expect: 1 row).
SELECT column_name FROM information_schema.columns
 WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'upazila_id';

-- 2. delivery_progress has the columns 004 added (expect: 2 rows).
SELECT column_name FROM information_schema.columns
 WHERE table_schema = 'public' AND table_name = 'delivery_progress'
   AND column_name IN ('previous_pct', 'driver_id');

-- 3. The two constraints 008 replaces (expect: 2 rows; before 008 neither mentions 10).
SELECT conname, pg_get_constraintdef(oid) FROM pg_constraint
 WHERE conrelid = 'public.delivery_progress'::regclass
   AND conname IN ('ck_delivery_progress_progress_pct', 'ck_delivery_progress_previous_pct');

-- 4. Rows on milestone 10 (expect: 0 before 008; after 008 these block its rollback).
SELECT job_id, progress_pct, previous_pct, reported_at FROM public.delivery_progress
 WHERE progress_pct = 10 OR previous_pct = 10;

-- 5. Every row already meets the new, wider constraints (expect: 0).
SELECT count(*) FROM public.delivery_progress
 WHERE progress_pct IS NOT NULL AND progress_pct NOT IN (0, 10, 25, 50, 75, 100);
