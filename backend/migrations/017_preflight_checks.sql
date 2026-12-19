-- Preflight for migration 017 (read-only). Every row should say ok = true.
SELECT 'sample_requests exists' AS check, to_regclass('public.sample_requests') IS NOT NULL AS ok
UNION ALL
SELECT 'users exists', to_regclass('public.users') IS NOT NULL
UNION ALL
SELECT 'sample_requests.sample_id is the primary key',
       EXISTS (SELECT 1 FROM pg_index i JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY (i.indkey)
               WHERE i.indrelid = 'public.sample_requests'::regclass AND i.indisprimary AND a.attname = 'sample_id')
UNION ALL
SELECT 'sample_deliveries not present yet (or already from 017)',
       to_regclass('public.sample_deliveries') IS NULL
       OR obj_description(to_regclass('public.sample_deliveries'), 'pg_class') LIKE '%migration 017%';
