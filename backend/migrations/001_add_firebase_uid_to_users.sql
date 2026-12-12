-- =============================================================================
-- 001_add_firebase_uid_to_users.sql
--
-- STATUS: PENDING MANUAL APPLICATION.
--   This file has NOT been run against the live Supabase database. The live schema
--   could not be inspected from the development environment, so run the pre-flight
--   checks below in the Supabase SQL editor first.
--
-- WHY: Firebase phone sign-in identifies people by a Firebase UID. The backend links
--   each users row to exactly one UID (src/services/user_services.py).
--   * NULL is allowed: SMS/voice-only users never sign in with Firebase.
--   * UNIQUE: one Biponi account per Firebase identity. PostgreSQL allows many NULLs
--     in a unique index, so existing rows are unaffected.
--
-- SAFETY: Additive only. No data is changed or deleted. Existing users keep their
--   rows and are linked automatically on their first verified sign-in with the same
--   phone number.
--
-- DEPLOY ORDER: apply this BEFORE deploying the backend that maps users.firebase_uid;
--   otherwise every query on users fails with "column users.firebase_uid does not exist".
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. PRE-FLIGHT CHECKS: run migrations/001_preflight_checks.sql first (read-only).
--    Proceed only if it reports no BLOCKER. Its V1-V3 queries confirm this migration
--    afterwards.
--    Note: the Python enums UserStatus and UserAccessChannel exist in
--    src/schemas/enums.py but NO column in the SQLAlchemy model uses them; check P4
--    of the pre-flight file shows whether the live table has such columns.
-- -----------------------------------------------------------------------------


-- -----------------------------------------------------------------------------
-- 2. MIGRATION
-- -----------------------------------------------------------------------------
BEGIN;

ALTER TABLE public.users
    ADD COLUMN IF NOT EXISTS firebase_uid varchar(128);

-- Same name SQLAlchemy uses for `unique=True, index=True` on User.firebase_uid.
CREATE UNIQUE INDEX IF NOT EXISTS ix_users_firebase_uid
    ON public.users (firebase_uid);

COMMENT ON COLUMN public.users.firebase_uid IS
    'Firebase Authentication UID (phone sign-in). NULL for SMS/voice-only users.';

COMMIT;


-- -----------------------------------------------------------------------------
-- 3. RECOMMENDED, REVIEW BEFORE RUNNING: block Supabase's public REST API.
--    Enabling RLS without policies denies access through the anon/authenticated
--    API roles, while the backend's direct connection (table owner) keeps working.
--    Do NOT run this if any client reads these tables directly through Supabase.
-- -----------------------------------------------------------------------------
-- ALTER TABLE public.users           ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE public.farmer_profiles ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE public.buyer_profiles  ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE public.driver_profiles ENABLE ROW LEVEL SECURITY;


-- -----------------------------------------------------------------------------
-- 4. ROLLBACK (only if needed; removes the link between users and Firebase UIDs)
-- -----------------------------------------------------------------------------
-- DROP INDEX IF EXISTS public.ix_users_firebase_uid;
-- ALTER TABLE public.users DROP COLUMN IF EXISTS firebase_uid;
