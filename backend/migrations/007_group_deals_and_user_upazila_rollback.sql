-- ============================================================================
-- Rollback for 007_group_deals_and_user_upazila.sql.
--
-- WARNING: this removes every selling group, buying group, their members and the listing
-- owners' minimum prices, and users.upazila_id, WITH THEIR DATA. Export anything you need
-- first. Users keep their union_id, so their upazila can be derived again. The legacy
-- group_deals / group_deal_members tables and everything from 000-006 are not touched.
-- The backend from this branch needs 007: roll the code back as well, or every request
-- that loads a user will fail.
-- Safe to re-run.
-- ============================================================================
BEGIN;
SET LOCAL lock_timeout = '10s';
SET LOCAL statement_timeout = '60s';

DROP TABLE IF EXISTS public.group_buy_members;
DROP TABLE IF EXISTS public.group_buy;
DROP TABLE IF EXISTS public.group_sell_members;
DROP TABLE IF EXISTS public.group_sell;
DROP TABLE IF EXISTS public.listing_price_limits;

DROP INDEX IF EXISTS public.ix_users_upazila;
ALTER TABLE public.users DROP CONSTRAINT IF EXISTS fk_users_upazila_id;
ALTER TABLE public.users DROP COLUMN IF EXISTS upazila_id;

COMMIT;
