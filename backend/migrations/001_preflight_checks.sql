-- =============================================================================
-- 001_preflight_checks.sql  —  READ-ONLY
--
-- Run in the Supabase SQL Editor BEFORE 001_add_firebase_uid_to_users.sql.
-- Every statement is a SELECT: nothing here changes data, schema or settings.
-- No query returns phone numbers in full (P9 masks them).
--
-- How to run: paste the file, select ONE statement at a time, press Run, and compare
-- with "Expected". A row marked BLOCKER means: stop and fix before the migration.
-- =============================================================================


-- P1. Server and extensions.
--     Expected: server_version 15 or later; extensions list includes postgis
--     (models use geometry/geography; not needed for auth, needed for later phases).
SELECT current_setting('server_version') AS server_version,
       current_user                       AS sql_editor_role,
       (SELECT string_agg(extname || ' ' || extversion, ', ' ORDER BY extname)
          FROM pg_extension WHERE extname IN ('postgis', 'pgcrypto')) AS extensions;


-- P2. Auth tables exist.   Expected: 0 rows.   Any row = BLOCKER.
SELECT t AS missing_table
FROM unnest(ARRAY['users', 'farmer_profiles', 'buyer_profiles', 'driver_profiles', 'unions']) AS t
WHERE to_regclass('public.' || t) IS NULL;


-- P3. Columns the backend maps: missing, or of an incompatible type.
--     Expected: exactly ONE row — users.firebase_uid / missing (the migration adds it).
--     If firebase_uid is NOT listed, the column already exists: run P11 before migrating.
--     Any other row = BLOCKER (the backend selects every mapped column on each request).
--     "native enum" rows are not blockers by themselves: compare values in P5.
WITH expected(table_name, column_name, ok_types) AS (VALUES
    ('users', 'user_id',            ARRAY['uuid']),
    ('users', 'phone',              ARRAY['varchar', 'text']),
    ('users', 'firebase_uid',       ARRAY['varchar', 'text']),
    ('users', 'full_name',          ARRAY['varchar', 'text']),
    ('users', 'role',               ARRAY['varchar', 'text']),
    ('users', 'preferred_language', ARRAY['varchar', 'text']),
    ('users', 'has_smartphone',     ARRAY['bool']),
    ('users', 'union_id',           ARRAY['int2', 'int4', 'int8']),
    ('users', 'is_verified',        ARRAY['bool']),
    ('users', 'avg_rating',         ARRAY['numeric']),
    ('users', 'created_at',         ARRAY['timestamptz']),
    ('farmer_profiles', 'user_id',              ARRAY['uuid']),
    ('farmer_profiles', 'land_size_decimal',    ARRAY['numeric']),
    ('farmer_profiles', 'main_crops',           ARRAY['_text', '_varchar']),
    ('farmer_profiles', 'uses_informal_credit', ARRAY['bool']),
    ('buyer_profiles', 'user_id',          ARRAY['uuid']),
    ('buyer_profiles', 'business_name',    ARRAY['varchar', 'text']),
    ('buyer_profiles', 'buyer_type',       ARRAY['varchar', 'text']),
    ('buyer_profiles', 'trade_license_no', ARRAY['varchar', 'text']),
    ('buyer_profiles', 'delivery_address', ARRAY['varchar', 'text']),
    ('driver_profiles', 'user_id',        ARRAY['uuid']),
    ('driver_profiles', 'license_no',     ARRAY['varchar', 'text']),
    ('driver_profiles', 'vehicle_type',   ARRAY['varchar', 'text']),
    ('driver_profiles', 'vehicle_reg_no', ARRAY['varchar', 'text']),
    ('driver_profiles', 'capacity_kg',    ARRAY['numeric']),
    ('driver_profiles', 'is_available',   ARRAY['bool']),
    ('unions', 'union_id', ARRAY['int2', 'int4', 'int8'])
)
SELECT e.table_name, e.column_name,
       CASE WHEN c.column_name IS NULL THEN 'missing'
            WHEN c.data_type = 'USER-DEFINED' THEN 'native enum ' || c.udt_name || ': check P5'
            ELSE 'type is ' || c.udt_name || ', expected one of ' || array_to_string(e.ok_types, '/')
       END AS problem
FROM expected e
LEFT JOIN information_schema.columns c
       ON c.table_schema = 'public' AND c.table_name = e.table_name AND c.column_name = e.column_name
WHERE c.column_name IS NULL OR NOT (c.udt_name = ANY (e.ok_types))
ORDER BY e.table_name, e.column_name;


-- P4. Columns the database has but the backend does not map (e.g. status, access_channel).
--     Expected: 0 rows, or only rows with blocks_registration = false.
--     blocks_registration = true (NOT NULL and no default) = BLOCKER: the registration
--     INSERT cannot fill that column.
SELECT c.table_name, c.column_name, c.data_type, c.is_nullable, c.column_default,
       (c.is_nullable = 'NO' AND c.column_default IS NULL
        AND c.is_identity = 'NO' AND c.is_generated = 'NEVER') AS blocks_registration
FROM information_schema.columns c
WHERE c.table_schema = 'public'
  AND c.table_name IN ('users', 'farmer_profiles', 'buyer_profiles', 'driver_profiles')
  AND (c.table_name, c.column_name) NOT IN (VALUES
        ('users', 'user_id'), ('users', 'phone'), ('users', 'firebase_uid'), ('users', 'full_name'),
        ('users', 'role'), ('users', 'preferred_language'), ('users', 'has_smartphone'),
        ('users', 'union_id'), ('users', 'is_verified'), ('users', 'avg_rating'), ('users', 'created_at'),
        ('farmer_profiles', 'user_id'), ('farmer_profiles', 'land_size_decimal'),
        ('farmer_profiles', 'main_crops'), ('farmer_profiles', 'uses_informal_credit'),
        ('buyer_profiles', 'user_id'), ('buyer_profiles', 'business_name'), ('buyer_profiles', 'buyer_type'),
        ('buyer_profiles', 'trade_license_no'), ('buyer_profiles', 'delivery_address'),
        ('driver_profiles', 'user_id'), ('driver_profiles', 'license_no'), ('driver_profiles', 'vehicle_type'),
        ('driver_profiles', 'vehicle_reg_no'), ('driver_profiles', 'capacity_kg'), ('driver_profiles', 'is_available'))
ORDER BY 1, 2;


-- P5. Allowed values enforced by the database (CHECK constraints, and native enum labels).
--     Expected to ALLOW at least these values (the backend writes them):
--       users.role               farmer, buyer, driver  (agent, admin exist but are never self-registered)
--       users.preferred_language bn, en
--       buyer_profiles.buyer_type    retailer, restaurant, chain, wholesaler, other
--       driver_profiles.vehicle_type pickup, mini_truck, truck, van
--     A value missing here = BLOCKER for that role or option (INSERT fails with a CHECK error).
SELECT conrelid::regclass::text AS table_name, conname::text AS constraint_name,
       pg_get_constraintdef(oid) AS definition
FROM pg_constraint
WHERE contype = 'c'
  AND conrelid IN ('public.users'::regclass, 'public.farmer_profiles'::regclass,
                   'public.buyer_profiles'::regclass, 'public.driver_profiles'::regclass)
UNION ALL
SELECT 'enum type', t.typname::text, string_agg(e.enumlabel, ', ' ORDER BY e.enumsortorder)
FROM pg_type t JOIN pg_enum e ON e.enumtypid = t.oid
JOIN information_schema.columns c
  ON c.udt_name = t.typname AND c.table_schema = 'public'
 AND c.table_name IN ('users', 'buyer_profiles', 'driver_profiles')
GROUP BY t.typname
ORDER BY 1, 2;


-- P6. Unique indexes the duplicate-account protection relies on.
--     Expected: 0 rows.
--     users.phone missing            = BLOCKER (two accounts could share one phone).
--     *_profiles.user_id missing     = BLOCKER (a user could get two profiles).
--     driver_profiles.license_no / vehicle_reg_no missing = not a blocker (the backend
--     also checks), but concurrent duplicates become possible; add them later.
SELECT r.table_name, r.column_name AS missing_unique_index_on
FROM (VALUES ('users', 'user_id'), ('users', 'phone'),
             ('farmer_profiles', 'user_id'), ('buyer_profiles', 'user_id'), ('driver_profiles', 'user_id'),
             ('driver_profiles', 'license_no'), ('driver_profiles', 'vehicle_reg_no')) AS r(table_name, column_name)
WHERE NOT EXISTS (
    SELECT 1
    FROM pg_index i
    JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = i.indkey[0]
    WHERE i.indrelid = to_regclass('public.' || r.table_name)
      AND i.indisunique AND i.indnkeyatts = 1 AND i.indpred IS NULL
      AND a.attname = r.column_name);


-- P7. Foreign keys from the profile tables and users.union_id.   Expected: 4 rows
--     (farmer/buyer/driver_profiles.user_id -> users, users.union_id -> unions).
--     Fewer rows is not a blocker for sign-in, but orphan rows become possible.
SELECT conrelid::regclass AS table_name, pg_get_constraintdef(oid) AS definition
FROM pg_constraint
WHERE contype = 'f'
  AND conrelid IN ('public.users'::regclass, 'public.farmer_profiles'::regclass,
                   'public.buyer_profiles'::regclass, 'public.driver_profiles'::regclass)
ORDER BY 1;


-- P8. Phone numbers. Firebase always sends +8801XXXXXXXXX; only rows in exactly that
--     format can be linked to an existing account on first sign-in.
--     Expected: not_e164 = 0 and same_number_twice = 0.
--     not_e164 > 0: those people get "needs registration" and cannot register either
--       (their phone is not linked); fix the rows first (see P9).
--     same_number_twice > 0: one person has two rows in different formats; merge first.
SELECT count(*)                                                        AS total_users,
       count(*) FILTER (WHERE phone !~ '^\+8801[3-9][0-9]{8}$')        AS not_e164,
       count(*) FILTER (WHERE phone IS NULL)                           AS null_phone,
       (SELECT count(*) FROM (
            SELECT regexp_replace(regexp_replace(phone, '[^0-9]', '', 'g'), '^(880|0)', '')
            FROM public.users GROUP BY 1 HAVING count(*) > 1) d)        AS same_number_twice
FROM public.users;


-- P9. Only if P8 shows not_e164 > 0: the offending rows, masked.
SELECT user_id, role,
       left(phone, 4) || repeat('*', greatest(length(phone) - 6, 0)) || right(phone, 2) AS masked_phone,
       length(phone) AS phone_length
FROM public.users
WHERE phone !~ '^\+8801[3-9][0-9]{8}$'
ORDER BY created_at
LIMIT 50;


-- P10. Union IDs. The registration form sends union_id 1..4540 from the frontend gazetteer
--      (frontend/src/data/bangladesh-map.json). Expected: unions = 4540, min 1, max 4540,
--      and the three sample names below match:
--        1 = সুবিল    2000 = গজালিয়া    4540 = কালিয়ারা গাবরাগাতি
--      Mismatch: picking a location shows "Unknown union" (the field is optional, so
--      sign-in and registration without a location still work). Not a blocker.
SELECT (SELECT count(*) FROM public.unions)                AS unions,
       (SELECT min(union_id) FROM public.unions)           AS min_id,
       (SELECT max(union_id) FROM public.unions)           AS max_id,
       (SELECT name_bn FROM public.unions WHERE union_id = 1)    AS name_1,
       (SELECT name_bn FROM public.unions WHERE union_id = 2000) AS name_2000,
       (SELECT name_bn FROM public.unions WHERE union_id = 4540) AS name_4540;


-- P11. Only if P3 did NOT list users.firebase_uid (column already exists):
--      duplicates would make the migration's CREATE UNIQUE INDEX fail (the migration then
--      rolls back as a whole; nothing is half-applied).   Expected: 0 rows.
-- SELECT firebase_uid, count(*) FROM public.users
-- WHERE firebase_uid IS NOT NULL GROUP BY 1 HAVING count(*) > 1;


-- P12. Row Level Security and public API exposure (information for the later RLS step;
--      NOT changed by the migration).
--      anon_can_select = true with rls_enabled = false means anyone holding the
--      frontend's Supabase anon key could read that table through the REST API.
SELECT c.relname AS table_name,
       c.relrowsecurity AS rls_enabled,
       (SELECT count(*) FROM pg_policies p
         WHERE p.schemaname = 'public' AND p.tablename = c.relname) AS policies,
       pg_get_userbyid(c.relowner) AS owner,
       CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon')
            THEN has_table_privilege('anon', c.oid, 'SELECT') END AS anon_can_select
FROM pg_class c
WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
ORDER BY 1;


-- P13. Triggers on the auth tables (something else writing to users would show here).
--      Expected: 0 rows, or triggers you recognise.
SELECT tgrelid::regclass AS table_name, tgname, pg_get_triggerdef(oid) AS definition
FROM pg_trigger
WHERE NOT tgisinternal
  AND tgrelid IN ('public.users'::regclass, 'public.farmer_profiles'::regclass,
                  'public.buyer_profiles'::regclass, 'public.driver_profiles'::regclass);


-- =============================================================================
-- AFTER the migration (still read-only): confirm it applied.
-- =============================================================================

-- V1. Expected: one row: character varying | 128 | YES
SELECT data_type, character_maximum_length, is_nullable
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'firebase_uid';

-- V2. Expected: one row: CREATE UNIQUE INDEX ix_users_firebase_uid ON public.users USING btree (firebase_uid)
SELECT indexdef FROM pg_indexes
WHERE schemaname = 'public' AND tablename = 'users' AND indexname = 'ix_users_firebase_uid';

-- V3. Expected: linked_users = 0 right after migrating; it grows as people sign in.
SELECT count(*) FILTER (WHERE firebase_uid IS NOT NULL) AS linked_users, count(*) AS total_users
FROM public.users;
