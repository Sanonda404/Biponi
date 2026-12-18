-- ============================================================================
-- Migration 016: fish, meat and eggs in the product catalogue.
-- ADDITIVE ONLY: one CHECK widened, new catalogue rows inserted, one NULL-able column added.
-- No existing catalogue row, crop_id, listing or order is changed.
--
-- Biponi's catalogue is the crops table (the name is kept: every listing, order, price and
-- intelligence query joins it by crop_id). Its category already grouped crops (vegetable,
-- fruit, grain, pulse, spice, other); three product groups join them:
--
-- 1. crops.category may also be 'fish', 'meat' or 'egg'
--      ck_crops_category widened. The application derives the product group from the
--      category: the six crop categories form "Crops", the new ones "Fish", "Meat", "Eggs".
--
-- 2. Catalogue products for the new groups (new identity ids; the user approved this seed)
--      Fish (kg):   Rui, Katla, Mrigal, Tilapia, Pangasius, Koi, Shing, Magur, Pabda, Hilsa,
--                   Bagda shrimp, Golda prawn
--      Meat (kg):   Broiler chicken, Sonali chicken, Deshi chicken, Duck, Goat (khashi), Sheep
--                   No beef or other cattle meat: Biponi does not list it.
--      Eggs (piece): Farm chicken eggs, Deshi chicken eggs, Duck eggs, Quail eggs
--      A row is inserted only when no catalogue row has that English name (safe to re-run).
--
-- 3. listings.product_details (JSONB, NULL-able)
--      The few facts a fish, meat or egg post needs that a crop post does not: how it is kept
--      (live / fresh / frozen), farmed or wild, farming method, packaging. The API accepts
--      only the keys allowed for the product's group; crop posts leave it NULL. The catch,
--      slaughter or laying date uses the existing listings.harvest_date.
--
-- Requires 000-015 (run 016_preflight_checks.sql first). Safe to re-run.
-- Undo with 016_product_categories_rollback.sql.
-- Never run automatically against production: a person applies it after review.
-- ============================================================================
BEGIN;
SET LOCAL lock_timeout = '10s';     -- give up instead of queueing behind live traffic
SET LOCAL statement_timeout = '60s';

-- ---------------------------------------------------------------------------
-- 1. Product groups
-- ---------------------------------------------------------------------------
ALTER TABLE public.crops DROP CONSTRAINT IF EXISTS ck_crops_category;
ALTER TABLE public.crops ADD CONSTRAINT ck_crops_category
    CHECK (category IN ('vegetable', 'fruit', 'grain', 'pulse', 'spice', 'other', 'fish', 'meat', 'egg'));

-- ---------------------------------------------------------------------------
-- 2. Catalogue products (only those not there yet, matched by English name)
-- ---------------------------------------------------------------------------
-- A catalogue loaded with explicit ids (OVERRIDING SYSTEM VALUE) leaves the identity behind
-- its rows, and the first new row would collide with crop_id 1. Move it past the highest id;
-- it only ever moves forward, so no id is reused.
DO $$
DECLARE
    seq text := pg_get_serial_sequence('public.crops', 'crop_id');
    top integer;
BEGIN
    SELECT max(crop_id) INTO top FROM public.crops;
    IF seq IS NOT NULL AND top IS NOT NULL THEN
        EXECUTE format('SELECT setval(%L, GREATEST(%s, (SELECT last_value FROM %s)))', seq, top, seq);
    END IF;
END $$;

INSERT INTO public.crops (name_en, name_bn, category, default_unit, perishability_days)
SELECT v.name_en, v.name_bn, v.category, v.default_unit, v.perishability_days
  FROM (VALUES
    ('Rui',               'রুই',                 'fish', 'kg',    2),
    ('Katla',             'কাতলা',               'fish', 'kg',    2),
    ('Mrigal',            'মৃগেল',               'fish', 'kg',    2),
    ('Tilapia',           'তেলাপিয়া',            'fish', 'kg',    2),
    ('Pangasius',         'পাঙ্গাস',              'fish', 'kg',    2),
    ('Koi',               'কৈ',                  'fish', 'kg',    3),
    ('Shing',             'শিং',                 'fish', 'kg',    3),
    ('Magur',             'মাগুর',               'fish', 'kg',    3),
    ('Pabda',             'পাবদা',               'fish', 'kg',    2),
    ('Hilsa',             'ইলিশ',                'fish', 'kg',    2),
    ('Bagda shrimp',      'বাগদা চিংড়ি',          'fish', 'kg',    2),
    ('Golda prawn',       'গলদা চিংড়ি',           'fish', 'kg',    2),
    ('Broiler chicken',   'ব্রয়লার মুরগি',         'meat', 'kg',    2),
    ('Sonali chicken',    'সোনালি মুরগি',         'meat', 'kg',    2),
    ('Deshi chicken',     'দেশি মুরগি',           'meat', 'kg',    2),
    ('Duck',              'হাঁস',                'meat', 'kg',    2),
    ('Goat (khashi)',     'খাসি',                'meat', 'kg',    2),
    ('Sheep',             'ভেড়া',                'meat', 'kg',    2),
    ('Farm chicken eggs', 'ফার্মের মুরগির ডিম',     'egg',  'piece', 21),
    ('Deshi chicken eggs','দেশি মুরগির ডিম',       'egg',  'piece', 21),
    ('Duck eggs',         'হাঁসের ডিম',            'egg',  'piece', 21),
    ('Quail eggs',        'কোয়েলের ডিম',          'egg',  'piece', 21)
  ) AS v(name_en, name_bn, category, default_unit, perishability_days)
 WHERE NOT EXISTS (SELECT 1 FROM public.crops c WHERE lower(c.name_en) = lower(v.name_en));

-- ---------------------------------------------------------------------------
-- 3. Product-specific facts on a post
-- ---------------------------------------------------------------------------
ALTER TABLE public.listings ADD COLUMN IF NOT EXISTS product_details JSONB;
ALTER TABLE public.listings DROP CONSTRAINT IF EXISTS ck_listings_product_details;
ALTER TABLE public.listings ADD CONSTRAINT ck_listings_product_details
    CHECK (product_details IS NULL
           OR (jsonb_typeof(product_details) = 'object' AND octet_length(product_details::text) <= 2000));

COMMIT;
