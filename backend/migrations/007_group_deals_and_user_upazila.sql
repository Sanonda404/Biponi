-- ============================================================================
-- Migration 007: Group Deals tables and the user's own upazila.
-- ADDITIVE ONLY: no table is recreated, no column is dropped, no existing row is deleted.
--
-- The Group Deals code (merged from main) maps five tables and users.upazila_id, but no
-- migration created them, so every query that loads a user failed with
-- "column users.upazila_id does not exist". This migration adds:
--   users.upazila_id      the registered user's upazila (registration now asks for it).
--                         Existing users get it from their union where they have one.
--   group_sell            one selling group per farmer's own listing
--   group_sell_members    farmers who pool produce into a selling group
--   group_buy             buying groups that buyers form on another farmer's listing
--   group_buy_members     buyers in a buying group
--   listing_price_limits  a listing owner's own minimum price per kg
--
-- The rules (who may create, invite, approve, join or withdraw; the group quantity; the
-- previews) are enforced by the backend in src/services/group_buy_sell_services.py. Nothing
-- here changes a listing's asking price. The legacy group_deals / group_deal_members tables
-- from 000 are left untouched, with their rows.
--
-- Requires 000-006 (run 007_preflight_checks.sql first). Safe to re-run.
-- Undo with 007_group_deals_and_user_upazila_rollback.sql.
-- Never run automatically against production: a person applies it after review.
-- ============================================================================
BEGIN;
SET LOCAL lock_timeout = '10s';     -- give up instead of queueing behind live traffic
SET LOCAL statement_timeout = '60s';

-- ---------------------------------------------------------------------------
-- 1. users.upazila_id
-- ---------------------------------------------------------------------------
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS upazila_id INTEGER;

-- One foreign key to upazilas, whatever it is called: a database where the column was
-- added by hand may already have one, and a second would be a duplicate.
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
          FROM pg_constraint c
          JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
         WHERE c.conrelid = 'public.users'::regclass
           AND c.contype = 'f'
           AND c.confrelid = 'public.upazilas'::regclass
           AND a.attname = 'upazila_id'
    ) THEN
        ALTER TABLE public.users ADD CONSTRAINT fk_users_upazila_id
            FOREIGN KEY (upazila_id) REFERENCES public.upazilas (upazila_id) ON DELETE SET NULL;
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS ix_users_upazila ON public.users (upazila_id);

-- Existing users with a union but no upazila take their union's upazila. Rows that already
-- have an upazila are never changed.
UPDATE public.users AS u
   SET upazila_id = un.upazila_id
  FROM public.unions AS un
 WHERE u.upazila_id IS NULL
   AND u.union_id = un.union_id;

-- ---------------------------------------------------------------------------
-- 2. Selling groups
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.group_sell (
    group_id        UUID DEFAULT gen_random_uuid() NOT NULL,
    listing_id      UUID NOT NULL,
    creator_id      UUID NOT NULL,
    max_qty         NUMERIC(10, 2),
    cur_qty         NUMERIC(10, 2) DEFAULT 0 NOT NULL,
    min_price       NUMERIC(10, 2) NOT NULL,
    pickup_mode     TEXT DEFAULT 'hub_pickup' NOT NULL,
    pickup_location TEXT,
    status          TEXT DEFAULT 'open' NOT NULL,
    created_at      TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    PRIMARY KEY (group_id),
    UNIQUE (listing_id),
    FOREIGN KEY (listing_id) REFERENCES public.listings (listing_id) ON DELETE CASCADE,
    FOREIGN KEY (creator_id) REFERENCES public.users (user_id) ON DELETE RESTRICT,
    CONSTRAINT ck_group_sell_max_qty CHECK (max_qty IS NULL OR max_qty > 0),
    CONSTRAINT ck_group_sell_cur_qty CHECK (cur_qty >= 0),
    CONSTRAINT ck_group_sell_min_price CHECK (min_price >= 0),
    CONSTRAINT ck_group_sell_pickup_mode
        CHECK (pickup_mode IN ('hub_pickup', 'shared_transport', 'seller_pickup')),
    CONSTRAINT ck_group_sell_pickup_location
        CHECK (pickup_location IS NULL OR char_length(pickup_location) <= 300),
    CONSTRAINT ck_group_sell_status CHECK (status IN ('open', 'closed', 'fulfilled', 'cancelled'))
);
CREATE INDEX IF NOT EXISTS ix_group_sell_status_created ON public.group_sell (status, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_group_sell_creator ON public.group_sell (creator_id);
ALTER TABLE public.group_sell ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.group_sell_members (
    group_id          UUID NOT NULL,
    farmer_id         UUID NOT NULL,
    committed_qty_kg  NUMERIC(10, 2) NOT NULL,
    offered_min_price NUMERIC(10, 2) NOT NULL,
    pickup_note       TEXT,
    status            TEXT DEFAULT 'requested' NOT NULL,
    joined_at         TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    PRIMARY KEY (group_id, farmer_id),
    FOREIGN KEY (group_id)  REFERENCES public.group_sell (group_id) ON DELETE CASCADE,
    FOREIGN KEY (farmer_id) REFERENCES public.users (user_id) ON DELETE RESTRICT,
    CONSTRAINT ck_group_sell_members_committed_qty_kg CHECK (committed_qty_kg > 0),
    CONSTRAINT ck_group_sell_members_offered_min_price CHECK (offered_min_price >= 0),
    CONSTRAINT ck_group_sell_members_pickup_note
        CHECK (pickup_note IS NULL OR char_length(pickup_note) <= 500),
    CONSTRAINT ck_group_sell_members_status
        CHECK (status IN ('invited', 'requested', 'joined', 'declined', 'withdrawn'))
);
CREATE INDEX IF NOT EXISTS ix_group_sell_members_farmer ON public.group_sell_members (farmer_id);
ALTER TABLE public.group_sell_members ENABLE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------
-- 3. Buying groups
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.group_buy (
    group_id        UUID DEFAULT gen_random_uuid() NOT NULL,
    listing_id      UUID NOT NULL,
    creator_id      UUID NOT NULL,
    order_id        UUID,
    max_qty         NUMERIC(10, 2),
    cur_qty         NUMERIC(10, 2) DEFAULT 0 NOT NULL,
    max_price       NUMERIC(10, 2) NOT NULL,
    pickup_mode     TEXT DEFAULT 'hub_pickup' NOT NULL,
    pickup_location TEXT,
    status          TEXT DEFAULT 'open' NOT NULL,
    created_at      TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    PRIMARY KEY (group_id),
    UNIQUE (order_id),
    FOREIGN KEY (listing_id) REFERENCES public.listings (listing_id) ON DELETE CASCADE,
    FOREIGN KEY (creator_id) REFERENCES public.users (user_id) ON DELETE RESTRICT,
    FOREIGN KEY (order_id)   REFERENCES public.orders (order_id) ON DELETE SET NULL,
    CONSTRAINT ck_group_buy_max_qty CHECK (max_qty IS NULL OR max_qty > 0),
    CONSTRAINT ck_group_buy_cur_qty CHECK (cur_qty >= 0),
    CONSTRAINT ck_group_buy_max_price CHECK (max_price >= 0),
    CONSTRAINT ck_group_buy_pickup_mode
        CHECK (pickup_mode IN ('hub_pickup', 'shared_transport', 'seller_pickup')),
    CONSTRAINT ck_group_buy_pickup_location
        CHECK (pickup_location IS NULL OR char_length(pickup_location) <= 300),
    CONSTRAINT ck_group_buy_status CHECK (status IN ('open', 'closed', 'fulfilled', 'cancelled'))
);
CREATE INDEX IF NOT EXISTS ix_group_buy_listing ON public.group_buy (listing_id);
CREATE INDEX IF NOT EXISTS ix_group_buy_status_created ON public.group_buy (status, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_group_buy_creator ON public.group_buy (creator_id);
ALTER TABLE public.group_buy ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.group_buy_members (
    group_id          UUID NOT NULL,
    buyer_id          UUID NOT NULL,
    qty_kg            NUMERIC(10, 2) NOT NULL,
    offered_max_price NUMERIC(10, 2) NOT NULL,
    pickup_note       TEXT,
    status            TEXT DEFAULT 'requested' NOT NULL,
    joined_at         TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    PRIMARY KEY (group_id, buyer_id),
    FOREIGN KEY (group_id) REFERENCES public.group_buy (group_id) ON DELETE CASCADE,
    FOREIGN KEY (buyer_id) REFERENCES public.users (user_id) ON DELETE RESTRICT,
    CONSTRAINT ck_group_buy_members_qty_kg CHECK (qty_kg > 0),
    CONSTRAINT ck_group_buy_members_offered_max_price CHECK (offered_max_price >= 0),
    CONSTRAINT ck_group_buy_members_pickup_note
        CHECK (pickup_note IS NULL OR char_length(pickup_note) <= 500),
    CONSTRAINT ck_group_buy_members_status
        CHECK (status IN ('invited', 'requested', 'joined', 'declined', 'withdrawn'))
);
CREATE INDEX IF NOT EXISTS ix_group_buy_members_buyer ON public.group_buy_members (buyer_id);
ALTER TABLE public.group_buy_members ENABLE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------
-- 4. A listing owner's own minimum price
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.listing_price_limits (
    listing_id       UUID NOT NULL,
    min_price_per_kg NUMERIC(10, 2) NOT NULL,
    updated_at       TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    PRIMARY KEY (listing_id),
    FOREIGN KEY (listing_id) REFERENCES public.listings (listing_id) ON DELETE CASCADE,
    CONSTRAINT ck_listing_price_limits_min_price_per_kg CHECK (min_price_per_kg >= 0)
);
ALTER TABLE public.listing_price_limits ENABLE ROW LEVEL SECURITY;

COMMIT;
