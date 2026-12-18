-- ============================================================================
-- Rollback for 014_agent_invites_and_delivery_handover.sql.
-- Refuses (changes nothing) while it would have to delete or rewrite data:
--   * an invited agent has not signed in yet (firebase_uid is NULL), or
--   * a district has more than one agent row (a replaced or moved agent).
-- Deal with those rows first (decide per agent; nothing here deletes an agent).
-- WARNING: it forgets every delivery handover code and confirmation. Take a backup first.
-- ============================================================================
BEGIN;
SET LOCAL lock_timeout = '10s';

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM public.district_agents WHERE firebase_uid IS NULL) THEN
        RAISE EXCEPTION 'Rollback 014 refused: some district agents have not signed in yet (firebase_uid IS NULL).';
    END IF;
    IF EXISTS (SELECT district_id FROM public.district_agents GROUP BY district_id HAVING count(*) > 1) THEN
        RAISE EXCEPTION 'Rollback 014 refused: a district has more than one agent row.';
    END IF;
END $$;

DROP TABLE IF EXISTS public.delivery_handovers;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'district_agents_district_id_key') THEN
        ALTER TABLE public.district_agents
            ADD CONSTRAINT district_agents_district_id_key UNIQUE (district_id);
    END IF;
END $$;
DROP INDEX IF EXISTS public.ux_district_agents_active_district;
ALTER TABLE public.district_agents ALTER COLUMN firebase_uid SET NOT NULL;

COMMIT;
