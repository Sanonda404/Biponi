-- ============================================================================
-- Migration 010: buy requests ("buy posts"), farmers' bids and the crops a farmer grows.
-- ADDITIVE ONLY: no table is recreated, no column is dropped, no existing row is changed.
--
-- The buy-posts code (merged from main: src/models/buy_requests.py and the Order model)
-- maps three tables and orders.bid_id, but no migration created them, so every query that
-- loads an order failed with "column orders.bid_id does not exist". This migration adds:
--   farmer_crops   the crops a farmer grows (decides which buy requests they are shown)
--   buy_requests   a buyer's request for a crop: quantity, price range, place, deadline
--                  and the area (country, division, district, upazila or union) it is open to
--   bids           a farmer's offer on a buy request (one per farmer per request)
--   orders.bid_id  the bid an order came from (at most one order per bid)
-- and relaxes orders.listing_id to NULL-able, as the Order model now maps it, because an
-- order made from a bid has no listing. A new check keeps every order tied to a listing or
-- a bid, so no order can exist with neither. Every existing order has a listing, so the
-- check holds for every existing row.
--
-- The rules (who may post, bid, accept, reject, withdraw or resubmit; the catchment area;
-- the remaining quantity) are enforced by the backend in src/services/buy_requests_services.py.
-- The status and quantity checks below only refuse values the API itself never writes.
--
-- Requires 000-009 (run 010_preflight_checks.sql first). Safe to re-run: a table that
-- already exists is left exactly as it is (compare it with this file first; preflight 4b).
-- Undo with 010_buy_requests_and_bids_rollback.sql.
-- Never run automatically against production: a person applies it after review.
-- ============================================================================
BEGIN;
SET LOCAL lock_timeout = '10s';     -- give up instead of queueing behind live traffic
SET LOCAL statement_timeout = '60s';

-- ---------------------------------------------------------------------------
-- 1. The crops a farmer grows
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.farmer_crops (
    farmer_id  UUID    NOT NULL,
    crop_id    INTEGER NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    PRIMARY KEY (farmer_id, crop_id),
    FOREIGN KEY (farmer_id) REFERENCES public.users (user_id) ON DELETE CASCADE,
    FOREIGN KEY (crop_id) REFERENCES public.crops (crop_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS ix_farmer_crops_crop ON public.farmer_crops (crop_id);
ALTER TABLE public.farmer_crops ENABLE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------
-- 2. Buy requests
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.buy_requests (
    request_id            UUID DEFAULT gen_random_uuid() NOT NULL,
    buyer_id              UUID           NOT NULL,
    crop_id               INTEGER        NOT NULL,
    quantity_kg           NUMERIC(12, 2) NOT NULL,
    filled_qty_kg         NUMERIC(12, 2) DEFAULT 0 NOT NULL,
    price_low             NUMERIC(10, 2) NOT NULL,
    price_high            NUMERIC(10, 2) NOT NULL,
    delivery_union_id     INTEGER        NOT NULL,
    delivery_address      TEXT           NOT NULL,
    needed_by             DATE           NOT NULL,
    bids_close_at         TIMESTAMP WITH TIME ZONE NOT NULL,
    quality_notes         TEXT,
    catchment_level       TEXT           NOT NULL,
    catchment_division_id INTEGER,
    catchment_district_id INTEGER,
    catchment_upazila_id  INTEGER,
    catchment_union_id    INTEGER,
    status                TEXT DEFAULT 'open' NOT NULL,
    created_at            TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    PRIMARY KEY (request_id),
    FOREIGN KEY (buyer_id) REFERENCES public.users (user_id) ON DELETE RESTRICT,
    FOREIGN KEY (crop_id) REFERENCES public.crops (crop_id) ON DELETE RESTRICT,
    FOREIGN KEY (delivery_union_id) REFERENCES public.unions (union_id),
    FOREIGN KEY (catchment_division_id) REFERENCES public.divisions (division_id),
    FOREIGN KEY (catchment_district_id) REFERENCES public.districts (district_id),
    FOREIGN KEY (catchment_upazila_id) REFERENCES public.upazilas (upazila_id),
    FOREIGN KEY (catchment_union_id) REFERENCES public.unions (union_id),
    CONSTRAINT ck_buy_requests_quantity_kg CHECK (quantity_kg > 0 AND filled_qty_kg >= 0),
    CONSTRAINT ck_buy_requests_price_range CHECK (price_low >= 0 AND price_high >= price_low),
    CONSTRAINT ck_buy_requests_catchment_level
        CHECK (catchment_level IN ('country', 'division', 'district', 'upazila', 'union')),
    CONSTRAINT ck_buy_requests_status
        CHECK (status IN ('open', 'full', 'closed', 'fulfilled', 'cancelled'))
);
CREATE INDEX IF NOT EXISTS ix_buy_requests_buyer_created ON public.buy_requests (buyer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_buy_requests_crop_status ON public.buy_requests (crop_id, status);
ALTER TABLE public.buy_requests ENABLE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------
-- 3. Bids (one per farmer per request)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.bids (
    bid_id          UUID DEFAULT gen_random_uuid() NOT NULL,
    request_id      UUID           NOT NULL,
    farmer_id       UUID           NOT NULL,
    offered_qty_kg  NUMERIC(10, 2) NOT NULL,
    price_per_kg    NUMERIC(10, 2) NOT NULL,
    ready_by        DATE           NOT NULL,
    pickup_union_id INTEGER        NOT NULL,
    pickup_address  TEXT           NOT NULL,
    note            TEXT,
    accepted_qty_kg NUMERIC(10, 2),
    status          TEXT DEFAULT 'submitted' NOT NULL,
    created_at      TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at      TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    PRIMARY KEY (bid_id),
    CONSTRAINT uq_bids_request_farmer UNIQUE (request_id, farmer_id),
    FOREIGN KEY (request_id) REFERENCES public.buy_requests (request_id) ON DELETE CASCADE,
    FOREIGN KEY (farmer_id) REFERENCES public.users (user_id) ON DELETE RESTRICT,
    FOREIGN KEY (pickup_union_id) REFERENCES public.unions (union_id),
    CONSTRAINT ck_bids_quantities CHECK (
        offered_qty_kg > 0 AND price_per_kg >= 0
        AND (accepted_qty_kg IS NULL OR (accepted_qty_kg > 0 AND accepted_qty_kg <= offered_qty_kg))),
    CONSTRAINT ck_bids_status
        CHECK (status IN ('submitted', 'accepted', 'rejected', 'withdrawn', 'expired', 'cancelled'))
);
CREATE INDEX IF NOT EXISTS ix_bids_farmer_created ON public.bids (farmer_id, created_at DESC);
ALTER TABLE public.bids ENABLE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------
-- 4. orders.bid_id, and orders.listing_id becomes NULL-able
-- ---------------------------------------------------------------------------
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS bid_id UUID;

-- One foreign key to bids and one unique constraint, whatever they are called: a database
-- where the column was added by hand may already have them, and a second would be a duplicate.
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
          FROM pg_constraint c
          JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
         WHERE c.conrelid = 'public.orders'::regclass
           AND c.contype = 'f'
           AND c.confrelid = 'public.bids'::regclass
           AND a.attname = 'bid_id'
    ) THEN
        ALTER TABLE public.orders ADD CONSTRAINT fk_orders_bid_id
            FOREIGN KEY (bid_id) REFERENCES public.bids (bid_id) ON DELETE RESTRICT;
    END IF;
    IF NOT EXISTS (
        SELECT 1
          FROM pg_index i
          JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = i.indkey[0]
         WHERE i.indrelid = 'public.orders'::regclass
           AND i.indisunique
           AND i.indnatts = 1
           AND a.attname = 'bid_id'
    ) THEN
        ALTER TABLE public.orders ADD CONSTRAINT uq_orders_bid_id UNIQUE (bid_id);
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
         WHERE conrelid = 'public.orders'::regclass AND conname = 'ck_orders_listing_or_bid'
    ) THEN
        ALTER TABLE public.orders ADD CONSTRAINT ck_orders_listing_or_bid
            CHECK (listing_id IS NOT NULL OR bid_id IS NOT NULL);
    END IF;
END $$;

ALTER TABLE public.orders ALTER COLUMN listing_id DROP NOT NULL;

COMMIT;
