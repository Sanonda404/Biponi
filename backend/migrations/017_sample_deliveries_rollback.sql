-- Rollback of migration 017: drops only the sample_deliveries table (its driver details are lost).
BEGIN;
SET LOCAL lock_timeout = '10s';
DROP TABLE IF EXISTS public.sample_deliveries;
COMMIT;
