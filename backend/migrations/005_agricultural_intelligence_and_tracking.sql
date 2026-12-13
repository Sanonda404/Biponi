-- ============================================================================
-- Migration 005: agricultural intelligence and live driver tracking (Milestone 6).
-- ADDITIVE ONLY: no table is recreated, no column is dropped, no existing row changes.
-- Requires 000-004 (run 005_preflight_checks.sql first).
--
-- 1. agri_data_sources + historical_crop_production
--    Verified historical statistics (e.g. BBS Yearbook of Agricultural Statistics), loaded
--    ONLY by backend/scripts/import_historical_production.py from a published table. Every
--    figure keeps the source it came from. Nothing is inserted by this migration: until a
--    dataset is imported the application reports historical data as unavailable.
--    (crop_supply_stats from 000 is union-level marketplace snapshots, not official
--    statistics, so it is not reused for this.)
--
-- 2. delivery_tracking + driver_location_pings
--    Live location sharing by the ASSIGNED driver of an assigned / in-progress delivery,
--    with explicit consent. Only the latest position and a short trail are kept; the
--    service deletes the trail when sharing stops or the delivery ends.
--
-- Safe to re-run. Undo with 005_agricultural_intelligence_and_tracking_rollback.sql.
-- Never run automatically against production: a person applies it after review.
-- ============================================================================
BEGIN;
SET LOCAL lock_timeout = '10s';
SET LOCAL statement_timeout = '60s';

-- ---------------------------------------------------------------------------
-- 1. Historical agricultural statistics
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.agri_data_sources (
    source_id        INTEGER GENERATED ALWAYS AS IDENTITY,
    source_key       VARCHAR(80)  NOT NULL,   -- stable handle, e.g. 'bbs-yasb-2024'
    title            TEXT         NOT NULL,
    publisher        VARCHAR(200) NOT NULL,
    publication_year SMALLINT     NOT NULL,
    reference_period VARCHAR(20)  NOT NULL,   -- e.g. '2023-24' (Bangladesh fiscal year)
    geographic_level VARCHAR(20)  NOT NULL,
    url              TEXT,
    methodology      TEXT,
    license          TEXT,
    file_sha256      CHAR(64)     NOT NULL,   -- the imported file, for traceability
    imported_at      TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    PRIMARY KEY (source_id),
    CONSTRAINT uq_agri_data_sources_key UNIQUE (source_key),
    CONSTRAINT ck_agri_data_sources_year CHECK (publication_year BETWEEN 1970 AND 2100),
    CONSTRAINT ck_agri_data_sources_period CHECK (reference_period ~ '^[0-9]{4}(-[0-9]{2})?$'),
    CONSTRAINT ck_agri_data_sources_level CHECK (geographic_level IN ('district')),
    CONSTRAINT ck_agri_data_sources_sha CHECK (file_sha256 ~ '^[0-9a-f]{64}$')
);
ALTER TABLE public.agri_data_sources ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.historical_crop_production (
    record_id         BIGINT GENERATED ALWAYS AS IDENTITY,
    source_id         INTEGER NOT NULL,
    crop_id           INTEGER NOT NULL,
    district_id       INTEGER NOT NULL,
    reference_period  VARCHAR(20) NOT NULL,
    season            VARCHAR(40) NOT NULL DEFAULT 'all',  -- e.g. 'aus', 'aman', 'boro'; 'all' = annual
    area_hectares     NUMERIC(14, 2),
    production_tonnes NUMERIC(14, 2) NOT NULL,
    PRIMARY KEY (record_id),
    FOREIGN KEY (source_id)   REFERENCES public.agri_data_sources (source_id) ON DELETE CASCADE,
    FOREIGN KEY (crop_id)     REFERENCES public.crops (crop_id) ON DELETE RESTRICT,
    FOREIGN KEY (district_id) REFERENCES public.districts (district_id) ON DELETE RESTRICT,
    CONSTRAINT uq_historical_crop_production UNIQUE (source_id, crop_id, district_id, reference_period, season),
    CONSTRAINT ck_historical_crop_production_area CHECK (area_hectares IS NULL OR area_hectares >= 0),
    CONSTRAINT ck_historical_crop_production_tonnes CHECK (production_tonnes >= 0),
    CONSTRAINT ck_historical_crop_production_period CHECK (reference_period ~ '^[0-9]{4}(-[0-9]{2})?$'),
    CONSTRAINT ck_historical_crop_production_season CHECK (season ~ '^[a-z_]{1,40}$')
);
CREATE INDEX IF NOT EXISTS ix_historical_crop_production_crop_period
    ON public.historical_crop_production (crop_id, reference_period);
ALTER TABLE public.historical_crop_production ENABLE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------
-- 2. Live driver tracking
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.delivery_tracking (
    job_id           UUID NOT NULL,
    driver_id        UUID NOT NULL,
    status           VARCHAR(20) NOT NULL,
    consent_at       TIMESTAMP WITH TIME ZONE NOT NULL,
    started_at       TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    paused_at        TIMESTAMP WITH TIME ZONE,
    stopped_at       TIMESTAMP WITH TIME ZONE,
    stop_reason      VARCHAR(20),
    last_lat         NUMERIC(9, 6),
    last_lng         NUMERIC(9, 6),
    last_accuracy_m  NUMERIC(8, 1),
    last_reported_at TIMESTAMP WITH TIME ZONE,
    updated_at       TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    PRIMARY KEY (job_id),
    FOREIGN KEY (job_id)    REFERENCES public.transport_jobs (job_id) ON DELETE CASCADE,
    FOREIGN KEY (driver_id) REFERENCES public.users (user_id) ON DELETE RESTRICT,
    CONSTRAINT ck_delivery_tracking_status CHECK (status IN ('active', 'paused', 'stopped')),
    CONSTRAINT ck_delivery_tracking_stop_reason
        CHECK (stop_reason IS NULL OR stop_reason IN ('driver', 'delivered', 'cancelled')),
    CONSTRAINT ck_delivery_tracking_stopped CHECK ((status = 'stopped') = (stopped_at IS NOT NULL)),
    CONSTRAINT ck_delivery_tracking_last_location CHECK (
        (last_lat IS NULL) = (last_lng IS NULL)
        AND (last_lat IS NULL) = (last_reported_at IS NULL)
        AND (last_lat IS NULL OR last_lat BETWEEN -90 AND 90)
        AND (last_lng IS NULL OR last_lng BETWEEN -180 AND 180)
        AND (last_accuracy_m IS NULL OR last_accuracy_m >= 0)
    )
);
ALTER TABLE public.delivery_tracking ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.driver_location_pings (
    ping_id     BIGINT GENERATED ALWAYS AS IDENTITY,
    job_id      UUID NOT NULL,
    driver_id   UUID NOT NULL,
    lat         NUMERIC(9, 6) NOT NULL,
    lng         NUMERIC(9, 6) NOT NULL,
    accuracy_m  NUMERIC(8, 1),
    recorded_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    PRIMARY KEY (ping_id),
    FOREIGN KEY (job_id)    REFERENCES public.transport_jobs (job_id) ON DELETE CASCADE,
    FOREIGN KEY (driver_id) REFERENCES public.users (user_id) ON DELETE RESTRICT,
    CONSTRAINT ck_driver_location_pings_position
        CHECK (lat BETWEEN -90 AND 90 AND lng BETWEEN -180 AND 180 AND (accuracy_m IS NULL OR accuracy_m >= 0))
);
CREATE INDEX IF NOT EXISTS ix_driver_location_pings_job_recorded
    ON public.driver_location_pings (job_id, recorded_at DESC);
ALTER TABLE public.driver_location_pings ENABLE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------------------
-- 3. Lookups for the geographic aggregations
-- ---------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS ix_listings_crop_status ON public.listings (crop_id, status);
CREATE INDEX IF NOT EXISTS ix_listings_union ON public.listings (union_id);
CREATE INDEX IF NOT EXISTS ix_orders_status_confirmed ON public.orders (status, confirmed_at);
CREATE INDEX IF NOT EXISTS ix_unions_upazila ON public.unions (upazila_id);
CREATE INDEX IF NOT EXISTS ix_upazilas_district ON public.upazilas (district_id);

COMMIT;
