BEGIN;

-- 1. 24-hour payment window on orders (used by pending-payment / checkout flow)
ALTER TABLE orders
    ADD COLUMN IF NOT EXISTS payment_due_at TIMESTAMPTZ NULL;

CREATE INDEX IF NOT EXISTS ix_orders_pending_payment_due
    ON orders (payment_due_at)
    WHERE status = 'pending_payment' AND payment_due_at IS NOT NULL;

-- 2. Explicit driver payment choice on transport_jobs
ALTER TABLE transport_jobs
    ADD COLUMN IF NOT EXISTS driver_payment_mode VARCHAR(24) NULL;

ALTER TABLE transport_jobs
    DROP CONSTRAINT IF EXISTS ck_transport_jobs_driver_payment_mode;

ALTER TABLE transport_jobs
    ADD CONSTRAINT ck_transport_jobs_driver_payment_mode
    CHECK (driver_payment_mode IS NULL OR driver_payment_mode IN ('on_driver_confirm', 'cash_to_driver'));

-- 3. Optional: append a 5% buyer platform fee policy row (keep newest row semantics)
INSERT INTO finance_settings (
    farmer_commission_pct,
    driver_commission_pct,
    buyer_platform_fee_pct,
    buyer_platform_fee_fixed,
    cod_fee,
    bkash_enabled,
    cod_enabled,
    note
)
SELECT
    COALESCE((SELECT farmer_commission_pct FROM finance_settings ORDER BY created_at DESC LIMIT 1), 0),
    COALESCE((SELECT driver_commission_pct FROM finance_settings ORDER BY created_at DESC LIMIT 1), 0),
    5.00,
    0.00,
    COALESCE((SELECT cod_fee FROM finance_settings ORDER BY created_at DESC LIMIT 1), 0),
    COALESCE((SELECT bkash_enabled FROM finance_settings ORDER BY created_at DESC LIMIT 1), true),
    COALESCE((SELECT cod_enabled FROM finance_settings ORDER BY created_at DESC LIMIT 1), true),
    '5% buyer platform fee policy'
WHERE NOT EXISTS (
    SELECT 1 FROM finance_settings
    WHERE buyer_platform_fee_pct = 5.00 AND buyer_platform_fee_fixed = 0.00
    ORDER BY created_at DESC LIMIT 1
);

COMMIT;

ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_status_check;

ALTER TABLE orders ADD CONSTRAINT orders_status_check CHECK (
    status IN (
        'pending_payment',
        'confirmed',
        'awaiting_driver',
        'in_transit',
        'delivered',
        'completed',
        'cancelled'
    )
);