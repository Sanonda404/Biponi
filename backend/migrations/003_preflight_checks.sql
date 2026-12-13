-- 003_preflight_checks.sql
-- READ ONLY. Changes nothing. Safe to run in the Supabase SQL Editor.
-- Run section BEFORE ahead of 003_listing_details_and_media.sql, and section AFTER once it
-- has been applied (the AFTER queries refer to columns 003 creates).

-- ===================================================================================
-- BEFORE
-- ===================================================================================
-- P1. Migration 002 is applied. Expect 1 row: cancelled_at.
SELECT column_name FROM information_schema.columns
 WHERE table_schema = 'public' AND table_name = 'orders' AND column_name = 'cancelled_at';

-- P2. 003's columns do not exist yet. Expect 0 rows.
--     (If rows appear, 003 was already applied or someone added these columns by hand: stop
--     and compare them with the expected definitions under A2.)
SELECT table_name, column_name, data_type, is_nullable, column_default FROM information_schema.columns
 WHERE table_schema = 'public'
   AND ((table_name = 'listings' AND column_name IN ('description', 'selling_unit'))
     OR (table_name = 'listing_media' AND column_name IN
         ('storage_path', 'content_type', 'byte_size', 'content_sha256', 'position', 'created_at')))
 ORDER BY 1, 2;

-- P3. No object already uses 003's index names. Expect 0 rows.
--     (CREATE INDEX IF NOT EXISTS would silently skip a different object with the same name.)
SELECT relname, relkind FROM pg_class WHERE relnamespace = 'public'::regnamespace
   AND relname IN ('ux_listing_media_storage_path', 'ux_listing_media_listing_sha256', 'ix_listing_media_listing_position');

-- P4. No constraint already uses 003's names. Expect 0 rows.
SELECT conrelid::regclass, conname FROM pg_constraint
 WHERE conname IN ('ck_listings_description_length', 'ck_listings_selling_unit', 'ck_listings_piece_whole_numbers',
                   'ck_listing_media_content_type', 'ck_listing_media_byte_size', 'ck_listing_media_content_sha256',
                   'ck_listing_media_position', 'ck_listing_media_storage_path');

-- P5. Sizes (small: the ALTERs take a brief exclusive lock), owner and RLS of both tables.
--     Note the values: the AFTER section compares against them.
SELECT (SELECT count(*) FROM public.listings) AS listings, (SELECT count(*) FROM public.listing_media) AS media;
SELECT c.oid::regclass AS table_name, pg_get_userbyid(c.relowner) AS owner, c.relrowsecurity AS rls
  FROM pg_class c WHERE c.oid IN ('public.listings'::regclass, 'public.listing_media'::regclass);

-- P6. No other session holds locks on the two tables right now. Expect 0 rows
--     (otherwise 003 waits up to 5 s for them, then fails without changing anything).
SELECT l.pid, l.mode, l.granted FROM pg_locks l
 WHERE l.relation IN ('public.listings'::regclass, 'public.listing_media'::regclass) AND l.pid <> pg_backend_pid();

-- ===================================================================================
-- AFTER
-- ===================================================================================
-- A1. The 8 new constraints exist and are validated. Expect 8 rows, convalidated = t.
SELECT conrelid::regclass, conname, convalidated FROM pg_constraint
 WHERE conname IN ('ck_listings_description_length', 'ck_listings_selling_unit', 'ck_listings_piece_whole_numbers',
                   'ck_listing_media_content_type', 'ck_listing_media_byte_size', 'ck_listing_media_content_sha256',
                   'ck_listing_media_position', 'ck_listing_media_storage_path')
 ORDER BY 1, 2;

-- A2. The 8 new columns. Expect:
--     listing_media | byte_size      | integer                  | YES |
--     listing_media | content_sha256 | character varying        | YES |
--     listing_media | content_type   | character varying        | YES |
--     listing_media | created_at     | timestamp with time zone | NO  | now()
--     listing_media | position       | smallint                 | NO  | 0
--     listing_media | storage_path   | text                     | YES |
--     listings      | description    | text                     | YES |
--     listings      | selling_unit   | character varying        | NO  | 'kg'::character varying
SELECT table_name, column_name, data_type, is_nullable, column_default FROM information_schema.columns
 WHERE table_schema = 'public'
   AND ((table_name = 'listings' AND column_name IN ('description', 'selling_unit'))
     OR (table_name = 'listing_media' AND column_name IN
         ('storage_path', 'content_type', 'byte_size', 'content_sha256', 'position', 'created_at')))
 ORDER BY 1, 2;

-- A3. The 3 new indexes are valid. Expect 3 rows, indisvalid = t.
SELECT c.relname, i.indisvalid, i.indisunique FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
 WHERE c.relname IN ('ux_listing_media_storage_path', 'ux_listing_media_listing_sha256', 'ix_listing_media_listing_position')
 ORDER BY 1;

-- A4. Every existing listing reads as kg, none has a description yet; counts equal P5.
SELECT selling_unit, count(*) AS listings, count(description) AS with_description FROM public.listings GROUP BY 1;
SELECT (SELECT count(*) FROM public.listings) AS listings, (SELECT count(*) FROM public.listing_media) AS media;

-- A5. Owner and RLS unchanged (compare with P5).
SELECT c.oid::regclass AS table_name, pg_get_userbyid(c.relowner) AS owner, c.relrowsecurity AS rls
  FROM pg_class c WHERE c.oid IN ('public.listings'::regclass, 'public.listing_media'::regclass);
