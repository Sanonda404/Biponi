-- ============================================================================
-- Rollback for 015_buy_request_selling_unit.sql.
-- Refuses (changes nothing) while a buy request is measured in anything but kg: dropping the
-- column would silently turn its pieces or maunds into kilograms.
-- The code since commit 35e5e71 needs this column: roll back only together with that code.
-- ============================================================================
BEGIN;
SET LOCAL lock_timeout = '10s';

DO $$
DECLARE
    other_units boolean := false;
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'buy_requests' AND column_name = 'selling_unit'
    ) THEN
        -- dynamic SQL: the column may already be gone when the rollback is re-run
        EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.buy_requests WHERE selling_unit <> ''kg'')' INTO other_units;
    END IF;
    IF other_units THEN
        RAISE EXCEPTION 'Rollback 015 refused: some buy requests are not measured in kg.';
    END IF;
END $$;

ALTER TABLE public.buy_requests DROP CONSTRAINT IF EXISTS ck_buy_requests_selling_unit;
ALTER TABLE public.buy_requests DROP COLUMN IF EXISTS selling_unit;

COMMIT;
