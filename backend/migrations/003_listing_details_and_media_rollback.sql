-- 003_listing_details_and_media_rollback.sql
-- Reverses 003_listing_details_and_media.sql.
--
-- Roll back the APPLICATION first (deploy a backend without Milestone 4 code).
--
-- DATA THAT IS LOST: every listing description, and the photo metadata columns
-- (storage_path, content_type, byte_size, content_sha256, position, created_at). Photos
-- themselves keep working: listing_media.storage_url is kept, so they still display, but the
-- backend can no longer delete their files from Storage (note the paths first).
--
-- REFUSES TO RUN while any listing is sold by the piece: without selling_unit those
-- quantities and prices would silently read as kilograms. Cancel or convert such listings
-- (and settle their orders) first. Export before rolling back:
--   \copy (SELECT listing_id, selling_unit, description FROM listings WHERE selling_unit <> 'kg' OR description IS NOT NULL) TO 'listings_003.csv' CSV HEADER
--   \copy (SELECT media_id, listing_id, storage_path, content_type, byte_size, content_sha256, position, created_at FROM listing_media WHERE storage_path IS NOT NULL) TO 'listing_media_003.csv' CSV HEADER
-- (In the Supabase SQL Editor run the SELECTs and download the results as CSV instead.)

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.columns
               WHERE table_schema = 'public' AND table_name = 'listings' AND column_name = 'selling_unit') THEN
        IF EXISTS (SELECT 1 FROM public.listings WHERE selling_unit <> 'kg') THEN
            RAISE EXCEPTION 'Rollback refused: listings sold by the piece exist; their amounts would read as kg. Resolve them first.';
        END IF;
    END IF;
END $$;

DROP INDEX IF EXISTS public.ix_listing_media_listing_position;
DROP INDEX IF EXISTS public.ux_listing_media_listing_sha256;
DROP INDEX IF EXISTS public.ux_listing_media_storage_path;

ALTER TABLE public.listing_media DROP CONSTRAINT IF EXISTS ck_listing_media_storage_path;
ALTER TABLE public.listing_media DROP CONSTRAINT IF EXISTS ck_listing_media_position;
ALTER TABLE public.listing_media DROP CONSTRAINT IF EXISTS ck_listing_media_content_sha256;
ALTER TABLE public.listing_media DROP CONSTRAINT IF EXISTS ck_listing_media_byte_size;
ALTER TABLE public.listing_media DROP CONSTRAINT IF EXISTS ck_listing_media_content_type;
ALTER TABLE public.listing_media
    DROP COLUMN IF EXISTS created_at,
    DROP COLUMN IF EXISTS position,
    DROP COLUMN IF EXISTS content_sha256,
    DROP COLUMN IF EXISTS byte_size,
    DROP COLUMN IF EXISTS content_type,
    DROP COLUMN IF EXISTS storage_path;

ALTER TABLE public.listings DROP CONSTRAINT IF EXISTS ck_listings_piece_whole_numbers;
ALTER TABLE public.listings DROP CONSTRAINT IF EXISTS ck_listings_selling_unit;
ALTER TABLE public.listings DROP CONSTRAINT IF EXISTS ck_listings_description_length;
ALTER TABLE public.listings
    DROP COLUMN IF EXISTS selling_unit,
    DROP COLUMN IF EXISTS description;

COMMIT;
