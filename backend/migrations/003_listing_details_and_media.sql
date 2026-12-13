-- 003_listing_details_and_media.sql
-- Milestone 4: listing description, selling unit (kg or piece), listing photo metadata.
--
-- STATUS: PROPOSAL, awaiting review. NOT run against Supabase.
-- Additive. Requires 000, 001 and 002. Runs as one transaction: if any statement fails,
-- nothing is applied. Safe to run twice. Run 003_preflight_checks.sql first.
-- Rollback: 003_listing_details_and_media_rollback.sql. Documentation: docs/milestone-4/MIGRATION_003.md
--
-- Selling unit. The existing amount columns keep their names (renaming them would break every
-- query and API field), and from now on hold amounts IN THE LISTING'S SELLING UNIT:
--   listings.quantity_kg, available_qty_kg, asking_price_per_kg   (per kg or per piece)
--   offers.quantity_kg, price_per_kg; orders.quantity_kg, price_per_kg; sample_requests.quantity_kg
-- Every existing listing becomes 'kg', which is what its numbers already mean. A listing's unit
-- never changes after creation (enforced by the API, like crop_id), so the offers, orders and
-- samples that belong to it can never mix units. Maund is deliberately not allowed yet.

BEGIN;
SET LOCAL lock_timeout = '5s';      -- give up instead of queueing behind live traffic
SET LOCAL statement_timeout = '60s';

-- 1. Listing description ------------------------------------------------------
ALTER TABLE public.listings ADD COLUMN IF NOT EXISTS description TEXT;
ALTER TABLE public.listings DROP CONSTRAINT IF EXISTS ck_listings_description_length;
ALTER TABLE public.listings ADD CONSTRAINT ck_listings_description_length
    CHECK (description IS NULL OR char_length(description) BETWEEN 1 AND 2000);

-- 2. Selling unit ---------------------------------------------------------------
-- NOT NULL DEFAULT 'kg': existing rows read as 'kg' without a table rewrite (PostgreSQL 11+).
ALTER TABLE public.listings ADD COLUMN IF NOT EXISTS selling_unit VARCHAR(40) NOT NULL DEFAULT 'kg';
ALTER TABLE public.listings DROP CONSTRAINT IF EXISTS ck_listings_selling_unit;
ALTER TABLE public.listings ADD CONSTRAINT ck_listings_selling_unit
    CHECK (selling_unit IN ('kg', 'piece'));
-- Pieces are counted, never fractional.
ALTER TABLE public.listings DROP CONSTRAINT IF EXISTS ck_listings_piece_whole_numbers;
ALTER TABLE public.listings ADD CONSTRAINT ck_listings_piece_whole_numbers
    CHECK (selling_unit <> 'piece' OR (quantity_kg = trunc(quantity_kg) AND available_qty_kg = trunc(available_qty_kg)));

-- 3. Listing photo metadata -----------------------------------------------------
-- storage_url stays the public URL every reader already uses. New rows also record where
-- the file is in Supabase Storage (to delete it), what it is, and its order on the listing.
-- Rows from before 003 keep NULL metadata and still display.
ALTER TABLE public.listing_media
    ADD COLUMN IF NOT EXISTS storage_path   TEXT,
    ADD COLUMN IF NOT EXISTS content_type   VARCHAR(40),
    ADD COLUMN IF NOT EXISTS byte_size      INTEGER,
    ADD COLUMN IF NOT EXISTS content_sha256 VARCHAR(64),
    ADD COLUMN IF NOT EXISTS position       SMALLINT NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS created_at     TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now();

ALTER TABLE public.listing_media DROP CONSTRAINT IF EXISTS ck_listing_media_content_type;
ALTER TABLE public.listing_media ADD CONSTRAINT ck_listing_media_content_type
    CHECK (content_type IS NULL OR content_type IN ('image/jpeg', 'image/png', 'image/webp'));
ALTER TABLE public.listing_media DROP CONSTRAINT IF EXISTS ck_listing_media_byte_size;
ALTER TABLE public.listing_media ADD CONSTRAINT ck_listing_media_byte_size
    CHECK (byte_size IS NULL OR byte_size BETWEEN 1 AND 5242880);
ALTER TABLE public.listing_media DROP CONSTRAINT IF EXISTS ck_listing_media_content_sha256;
ALTER TABLE public.listing_media ADD CONSTRAINT ck_listing_media_content_sha256
    CHECK (content_sha256 IS NULL OR content_sha256 ~ '^[0-9a-f]{64}$');
ALTER TABLE public.listing_media DROP CONSTRAINT IF EXISTS ck_listing_media_position;
ALTER TABLE public.listing_media ADD CONSTRAINT ck_listing_media_position
    CHECK (position BETWEEN 0 AND 99);
ALTER TABLE public.listing_media DROP CONSTRAINT IF EXISTS ck_listing_media_storage_path;
ALTER TABLE public.listing_media ADD CONSTRAINT ck_listing_media_storage_path
    CHECK (storage_path IS NULL OR storage_path ~ '^listings/[0-9a-f-]{36}/[0-9a-f-]{36}\.(jpg|png|webp)$');

-- One row per stored file, and the same picture at most once per listing (retries and
-- double clicks cannot create duplicate photos).
CREATE UNIQUE INDEX IF NOT EXISTS ux_listing_media_storage_path
    ON public.listing_media (storage_path) WHERE storage_path IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS ux_listing_media_listing_sha256
    ON public.listing_media (listing_id, content_sha256) WHERE content_sha256 IS NOT NULL;
-- Photos of a listing in display order (marketplace cards and the gallery).
CREATE INDEX IF NOT EXISTS ix_listing_media_listing_position
    ON public.listing_media (listing_id, position, created_at);

COMMIT;
