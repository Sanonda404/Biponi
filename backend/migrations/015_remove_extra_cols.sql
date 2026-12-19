BEGIN;
SET LOCAL lock_timeout = '10s';

DROP TABLE IF EXISTS public.group_deal_members;
DROP TABLE IF EXISTS public.group_deal;

ALTER TABLE public.orders DROP COLUMN group_deal_id;
ALTER TABLE public.fee_ledger DROP COLUMN group_deal_id;

COMMIT;
