-- ============================================================================
-- Read-only checks to run BEFORE 017_farm_registration_and_verification.sql. Changes nothing.
-- Every query should return the value noted next to it; anything else means stop and
-- look at the database first.
-- ============================================================================

-- 1. Migration 016 is in place (expect: 1 row).
SELECT column_name FROM information_schema.columns
 WHERE table_schema = 'public' AND table_name = 'listings' AND column_name = 'product_details';

-- 2. The new tables do not exist yet (expect: 0 rows, or 3 when re-running 017).
SELECT table_name FROM information_schema.tables
 WHERE table_schema = 'public'
   AND table_name IN ('farm_registrations', 'verification_documents', 'verification_events');

-- 3. Farmers and their profiles (informational): farmers without a farmer_profiles row are
--    treated as individual farmers by the API, verified or not as users.is_verified says.
SELECT count(*) FILTER (WHERE fp.user_id IS NOT NULL) AS with_profile,
       count(*) FILTER (WHERE fp.user_id IS NULL)     AS without_profile,
       count(*) FILTER (WHERE u.is_verified IS TRUE)  AS verified
  FROM public.users u LEFT JOIN public.farmer_profiles fp ON fp.user_id = u.user_id
 WHERE u.role = 'farmer';

-- 4. No profile row belongs to an account that is not a farmer (expect: 0).
SELECT count(*) FROM public.farmer_profiles fp JOIN public.users u ON u.user_id = fp.user_id
 WHERE u.role <> 'farmer';

-- 5. Districts with an active agent (informational: applications from the others wait for
--    an admin until an agent is appointed or the review is handed to another district).
SELECT count(DISTINCT district_id) FROM public.district_agents WHERE is_active;
