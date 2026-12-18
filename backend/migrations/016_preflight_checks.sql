-- ============================================================================
-- Read-only checks to run BEFORE 016_product_categories.sql. Changes nothing.
-- Every query should return the value noted next to it; anything else means stop and
-- look at the database first.
-- ============================================================================

-- 1. Migration 015 is in place (expect: 1 row).
SELECT column_name FROM information_schema.columns
 WHERE table_schema = 'public' AND table_name = 'buy_requests' AND column_name = 'selling_unit';

-- 2. Every catalogue row has a category the widened CHECK allows (expect: 0 rows).
SELECT crop_id, category FROM public.crops
 WHERE category IS NOT NULL
   AND category NOT IN ('vegetable', 'fruit', 'grain', 'pulse', 'spice', 'other', 'fish', 'meat', 'egg');

-- 3. Catalogue products 016 would skip because the name exists already (informational;
--    expect: 0 rows on a database that never had them).
SELECT crop_id, name_en, category FROM public.crops
 WHERE lower(name_en) IN ('rui', 'katla', 'mrigal', 'tilapia', 'pangasius', 'koi', 'shing',
       'magur', 'pabda', 'hilsa', 'bagda shrimp', 'golda prawn', 'broiler chicken',
       'sonali chicken', 'deshi chicken', 'duck', 'goat (khashi)', 'sheep',
       'farm chicken eggs', 'deshi chicken eggs', 'duck eggs', 'quail eggs');

-- 4. The new column does not exist yet (expect: 0 rows, or 1 when re-running 016).
SELECT column_name FROM information_schema.columns
 WHERE table_schema = 'public' AND table_name = 'listings' AND column_name = 'product_details';

-- 5. Catalogue size before (informational; 016 adds at most 22 rows).
SELECT category, count(*) FROM public.crops GROUP BY category ORDER BY category;
