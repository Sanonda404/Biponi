-- ============================================================================
-- Rollback of migration 017 (farm registration and verification).
-- Refuses while anything 017 introduced holds real data: a farm account, a registration
-- number, an uploaded document, or a verification decision. Removing those would lose
-- records (and leave files in storage), so a person must deal with them first.
-- users.is_verified is not touched: verified farmers stay verified.
-- Safe to re-run.
-- ============================================================================
BEGIN;
SET LOCAL lock_timeout = '10s';
SET LOCAL statement_timeout = '60s';

DO $$
DECLARE
    found BOOLEAN;
BEGIN
    -- dynamic SQL: the tables and columns may already be gone when this is re-run
    IF to_regclass('public.verification_documents') IS NOT NULL THEN
        EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.verification_documents)' INTO found;
        IF found THEN RAISE EXCEPTION 'Rollback 017 refused: verification documents exist.'; END IF;
    END IF;
    IF to_regclass('public.farm_registrations') IS NOT NULL THEN
        EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.farm_registrations)' INTO found;
        IF found THEN RAISE EXCEPTION 'Rollback 017 refused: farm registration numbers exist.'; END IF;
    END IF;
    IF to_regclass('public.verification_events') IS NOT NULL THEN
        EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.verification_events
                                 WHERE action NOT IN (''submitted''))' INTO found;
        IF found THEN RAISE EXCEPTION 'Rollback 017 refused: verification decisions have been recorded.'; END IF;
    END IF;
    IF EXISTS (SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = 'farmer_profiles' AND column_name = 'seller_type') THEN
        EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.farmer_profiles WHERE seller_type = ''farm'')' INTO found;
        IF found THEN RAISE EXCEPTION 'Rollback 017 refused: registered farm accounts exist.'; END IF;
    END IF;
END $$;

DROP TRIGGER IF EXISTS tr_verification_events_append_only ON public.verification_events;
DROP FUNCTION IF EXISTS public.verification_events_append_only();
DROP TABLE IF EXISTS public.verification_events;
DROP TABLE IF EXISTS public.verification_documents;
DROP TABLE IF EXISTS public.farm_registrations;

DROP INDEX IF EXISTS public.ix_farmer_profiles_verification;
DROP INDEX IF EXISTS public.ix_farmer_profiles_review_district;
ALTER TABLE public.farmer_profiles
    DROP CONSTRAINT IF EXISTS ck_farmer_profiles_seller_type,
    DROP CONSTRAINT IF EXISTS ck_farmer_profiles_farm_type,
    DROP CONSTRAINT IF EXISTS ck_farmer_profiles_farm_fields,
    DROP CONSTRAINT IF EXISTS ck_farmer_profiles_verification_status,
    DROP CONSTRAINT IF EXISTS fk_farmer_profiles_review_district;
ALTER TABLE public.farmer_profiles
    DROP COLUMN IF EXISTS seller_type,
    DROP COLUMN IF EXISTS farm_name,
    DROP COLUMN IF EXISTS farm_type,
    DROP COLUMN IF EXISTS farm_type_other,
    DROP COLUMN IF EXISTS farm_address,
    DROP COLUMN IF EXISTS representative_title,
    DROP COLUMN IF EXISTS farming_notes,
    DROP COLUMN IF EXISTS verification_status,
    DROP COLUMN IF EXISTS verification_message,
    DROP COLUMN IF EXISTS verification_updated_at,
    DROP COLUMN IF EXISTS review_district_id;

COMMIT;
