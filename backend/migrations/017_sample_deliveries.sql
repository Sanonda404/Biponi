-- ============================================================================
-- Migration 017: company-provided drivers for sample deliveries.
-- ADDITIVE ONLY: one new table. No existing table, column, constraint or index is
-- changed, and no row is touched.
--
-- A buyer's sample request (sample_requests) is delivered by a driver the buyer's company
-- provides. These drivers are NOT Biponi users and NOT rows of driver_profiles/transport_jobs.
-- The district agent responsible for the farmer's district types the driver's details in and
-- moves the delivery through its stages; the buyer and the farmer see the details.
--
--   sample_deliveries   at most one row per sample request:
--     driver_name, driver_phone, vehicle_type, vehicle_reg_no (optional)
--     stage: assigned -> picked_up -> in_transit -> delivered (with a timestamp each)
--     assigned_by: the user account of the district agent who entered the driver
--
-- Rollback: 017_sample_deliveries_rollback.sql (drops only this table).
-- ============================================================================
BEGIN;
SET LOCAL lock_timeout = '10s';

CREATE TABLE IF NOT EXISTS public.sample_deliveries (
    sample_id       UUID PRIMARY KEY
                    REFERENCES public.sample_requests (sample_id) ON DELETE CASCADE,
    driver_name     VARCHAR(120) NOT NULL,
    driver_phone    VARCHAR(20)  NOT NULL,
    vehicle_type    VARCHAR(60)  NOT NULL,
    vehicle_reg_no  VARCHAR(40),
    stage           VARCHAR(12)  NOT NULL DEFAULT 'assigned',
    assigned_by     UUID REFERENCES public.users (user_id) ON DELETE SET NULL,
    assigned_at     TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    picked_up_at    TIMESTAMP WITH TIME ZONE,
    in_transit_at   TIMESTAMP WITH TIME ZONE,
    delivered_at    TIMESTAMP WITH TIME ZONE,
    updated_at      TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
    CONSTRAINT ck_sample_deliveries_stage
        CHECK (stage IN ('assigned', 'picked_up', 'in_transit', 'delivered')),
    CONSTRAINT ck_sample_deliveries_driver_name CHECK (char_length(btrim(driver_name)) >= 1),
    CONSTRAINT ck_sample_deliveries_driver_phone CHECK (driver_phone ~ '^\+?[0-9]{6,15}$'),
    CONSTRAINT ck_sample_deliveries_vehicle_type CHECK (char_length(btrim(vehicle_type)) >= 1),
    CONSTRAINT ck_sample_deliveries_vehicle_reg_no
        CHECK (vehicle_reg_no IS NULL OR char_length(btrim(vehicle_reg_no)) >= 1)
);

COMMENT ON TABLE public.sample_deliveries IS
    'Company-provided (non-Biponi) driver and delivery stage of a sample request; entered by the district agent (migration 017).';

COMMIT;
