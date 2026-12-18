-- ============================================================================
-- Rollback for 016_product_categories.sql.
-- Refuses (changes nothing) while any data depends on the new product groups:
--   * a listing, buy request or farmer crop refers to a fish, meat or egg product, or
--   * a listing carries product_details.
-- Any other table still referring to one of these products stops the DELETE with a
-- foreign-key error, which rolls the whole script back. Take a backup first.
-- ============================================================================
BEGIN;
SET LOCAL lock_timeout = '10s';

DO $$
DECLARE
    has_details boolean := false;
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'listings' AND column_name = 'product_details'
    ) THEN
        -- dynamic SQL: the column may already be gone when the rollback is re-run
        EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.listings WHERE product_details IS NOT NULL)' INTO has_details;
    END IF;
    IF EXISTS (SELECT 1 FROM public.listings l JOIN public.crops c ON c.crop_id = l.crop_id
                WHERE c.category IN ('fish', 'meat', 'egg')) THEN
        RAISE EXCEPTION 'Rollback 016 refused: listings use fish, meat or egg products.';
    END IF;
    IF EXISTS (SELECT 1 FROM public.buy_requests b JOIN public.crops c ON c.crop_id = b.crop_id
                WHERE c.category IN ('fish', 'meat', 'egg')) THEN
        RAISE EXCEPTION 'Rollback 016 refused: buy requests use fish, meat or egg products.';
    END IF;
    IF EXISTS (SELECT 1 FROM public.farmer_crops f JOIN public.crops c ON c.crop_id = f.crop_id
                WHERE c.category IN ('fish', 'meat', 'egg')) THEN
        RAISE EXCEPTION 'Rollback 016 refused: farmers list fish, meat or egg products as their crops.';
    END IF;
    IF has_details THEN
        RAISE EXCEPTION 'Rollback 016 refused: listings carry product_details.';
    END IF;
END $$;

ALTER TABLE public.listings DROP CONSTRAINT IF EXISTS ck_listings_product_details;
ALTER TABLE public.listings DROP COLUMN IF EXISTS product_details;

DELETE FROM public.crops WHERE category IN ('fish', 'meat', 'egg');

ALTER TABLE public.crops DROP CONSTRAINT IF EXISTS ck_crops_category;
ALTER TABLE public.crops ADD CONSTRAINT ck_crops_category
    CHECK (category IN ('vegetable', 'fruit', 'grain', 'pulse', 'spice', 'other'));

COMMIT;
