-- ============================================================================
-- Read-only checks to run BEFORE 014_agent_invites_and_delivery_handover.sql. Changes nothing.
-- Every query should return the value noted next to it; anything else means stop and
-- look at the database first.
-- ============================================================================

-- 1. Migration 013 is in place (expect: 1 row).
SELECT table_name FROM information_schema.tables
 WHERE table_schema = 'public' AND table_name = 'media_assets';

-- 2. The tables 014 changes or refers to exist (expect: 3 rows).
SELECT table_name FROM information_schema.tables
 WHERE table_schema = 'public' AND table_name IN ('district_agents', 'transport_jobs', 'users');

-- 3. The new table does not exist yet (expect: 0 rows, or 1 when re-running 014).
SELECT table_name FROM information_schema.tables
 WHERE table_schema = 'public' AND table_name = 'delivery_handovers';

-- 4. No district has two ACTIVE agents (expect: 0 rows; the new unique index needs this).
SELECT district_id, count(*) FROM public.district_agents WHERE is_active
 GROUP BY district_id HAVING count(*) > 1;

-- 5. firebase_uid is still NOT NULL (expect: 'NO', or 'YES' when re-running 014).
SELECT is_nullable FROM information_schema.columns
 WHERE table_schema = 'public' AND table_name = 'district_agents' AND column_name = 'firebase_uid';

-- 6. Jobs that will get a handover code (informational).
SELECT status, count(*) FROM public.transport_jobs
 WHERE status IN ('assigned', 'in_progress') GROUP BY status;

-- 7. gen_random_uuid() and md5() are available (expect: 1 row, ok = true).
SELECT length(md5(gen_random_uuid()::text)) = 32 AS ok;
