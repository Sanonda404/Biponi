-- =============================================================================
-- 000_initial_schema.sql
--
-- STATUS: PENDING REVIEW / MANUAL APPLICATION. Not run against Supabase.
--
-- WHAT: creates every table the backend maps in src/models/models.py (41 tables),
--   with the same columns, types, defaults, primary keys, foreign keys (incl. ON DELETE
--   rules), UNIQUE and CHECK constraints. Generated from the SQLAlchemy metadata, then
--   reviewed. Three deliberate additions/omissions:
--   * Enum-like columns are VARCHAR(40) (models.pg_enum: native_enum=False). This file
--     adds a CHECK per column (ck_<table>_<column>) listing the values in
--     src/schemas/enums.py, so the database rejects values the API would never write.
--   * users.firebase_uid is NOT created here: 001_add_firebase_uid_to_users.sql adds
--     it (and its unique index). Run 000, then 001.
--   * Row Level Security is enabled on every table, with no policies (end of file),
--     which closes Supabase's public Data API. The backend's role bypasses it.
--
-- ORDER:  000_initial_schema.sql  ->  001_add_firebase_uid_to_users.sql
--         -> V1-V3 in 001_preflight_checks.sql to confirm.
--
-- SAFETY: one transaction, plain CREATE TABLE (no IF NOT EXISTS, no DROP). If ANY of
--   these tables already exists the whole script fails with "relation ... already
--   exists" and nothing is created, so it can never alter or overwrite existing data.
--
-- REQUIRES: PostGIS (geometry/geography columns in 10 tables). Supabase ships it; the
--   script enables it in the `extensions` schema, which is Supabase's default.
-- =============================================================================

BEGIN;

CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS postgis WITH SCHEMA extensions;

-- New tables go to public; geometry/geography types resolve from extensions.
SET LOCAL search_path = public, extensions;
-- ============================================================================
-- A. Geography
-- ============================================================================
CREATE TABLE divisions (
    division_id SERIAL NOT NULL,
    name_en VARCHAR(80) NOT NULL,
    name_bn VARCHAR(80) NOT NULL,
    geom geometry(MULTIPOLYGON,4326),
    PRIMARY KEY (division_id)
);
CREATE TABLE districts (
    district_id INTEGER NOT NULL,
    division_id INTEGER NOT NULL,
    name_en VARCHAR(80) NOT NULL,
    name_bn VARCHAR(80) NOT NULL,
    geom geometry(MULTIPOLYGON,4326),
    PRIMARY KEY (district_id),
    FOREIGN KEY(division_id) REFERENCES divisions (division_id) ON DELETE RESTRICT
);
CREATE TABLE upazilas (
    upazila_id INTEGER NOT NULL,
    district_id INTEGER NOT NULL,
    name_en VARCHAR(80) NOT NULL,
    name_bn VARCHAR(80) NOT NULL,
    geom geometry(MULTIPOLYGON,4326),
    PRIMARY KEY (upazila_id),
    FOREIGN KEY(district_id) REFERENCES districts (district_id) ON DELETE RESTRICT
);
CREATE TABLE unions (
    union_id INTEGER NOT NULL,
    upazila_id INTEGER NOT NULL,
    name_en VARCHAR(80) NOT NULL,
    name_bn VARCHAR(80) NOT NULL,
    geom geometry(MULTIPOLYGON,4326),
    PRIMARY KEY (union_id),
    FOREIGN KEY(upazila_id) REFERENCES upazilas (upazila_id) ON DELETE RESTRICT
);

-- ============================================================================
-- B. Users & Trust
-- ============================================================================
CREATE TABLE users (
    user_id UUID DEFAULT gen_random_uuid() NOT NULL,
    phone VARCHAR(15) NOT NULL,
    full_name VARCHAR(120) NOT NULL,
    role VARCHAR(40) NOT NULL,
    preferred_language VARCHAR(40) DEFAULT 'bn',
    has_smartphone BOOLEAN DEFAULT false,
    union_id INTEGER,
    is_verified BOOLEAN DEFAULT false,
    avg_rating NUMERIC(3, 2),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    PRIMARY KEY (user_id),
    CONSTRAINT ck_users_avg_rating CHECK (avg_rating BETWEEN 0 AND 5),
    UNIQUE (phone),
    FOREIGN KEY(union_id) REFERENCES unions (union_id) ON DELETE SET NULL,
    CONSTRAINT ck_users_role CHECK (role IN ('farmer', 'buyer', 'driver', 'agent', 'admin')),
    CONSTRAINT ck_users_preferred_language CHECK (preferred_language IN ('bn', 'en'))
);
CREATE TABLE farmer_profiles (
    user_id UUID NOT NULL,
    land_size_decimal NUMERIC(8, 2),
    main_crops TEXT[],
    uses_informal_credit BOOLEAN DEFAULT false,
    PRIMARY KEY (user_id),
    FOREIGN KEY(user_id) REFERENCES users (user_id) ON DELETE CASCADE
);
CREATE TABLE buyer_profiles (
    user_id UUID NOT NULL,
    business_name VARCHAR(150),
    buyer_type VARCHAR(40),
    trade_license_no VARCHAR(50),
    delivery_address TEXT,
    PRIMARY KEY (user_id),
    FOREIGN KEY(user_id) REFERENCES users (user_id) ON DELETE CASCADE,
    CONSTRAINT ck_buyer_profiles_buyer_type CHECK (buyer_type IN ('retailer', 'restaurant', 'chain', 'wholesaler', 'other'))
);
CREATE TABLE driver_profiles (
    user_id UUID NOT NULL,
    license_no VARCHAR(40),
    vehicle_type VARCHAR(40),
    vehicle_reg_no VARCHAR(30),
    capacity_kg NUMERIC(10, 2),
    is_available BOOLEAN DEFAULT true,
    PRIMARY KEY (user_id),
    FOREIGN KEY(user_id) REFERENCES users (user_id) ON DELETE CASCADE,
    UNIQUE (license_no),
    UNIQUE (vehicle_reg_no),
    CONSTRAINT ck_driver_profiles_vehicle_type CHECK (vehicle_type IN ('pickup', 'mini_truck', 'truck', 'van'))
);
CREATE TABLE verified_badges (
    badge_id UUID DEFAULT gen_random_uuid() NOT NULL,
    user_id UUID NOT NULL,
    badge_type VARCHAR(40),
    issued_by UUID,
    issued_at TIMESTAMP WITH TIME ZONE DEFAULT now(),
    expires_at TIMESTAMP WITH TIME ZONE,
    PRIMARY KEY (badge_id),
    FOREIGN KEY(user_id) REFERENCES users (user_id) ON DELETE CASCADE,
    FOREIGN KEY(issued_by) REFERENCES users (user_id) ON DELETE SET NULL,
    CONSTRAINT ck_verified_badges_badge_type CHECK (badge_type IN ('identity', 'quality', 'top_seller', 'reliable_driver'))
);
CREATE TABLE collection_points (
    point_id UUID DEFAULT gen_random_uuid() NOT NULL,
    name VARCHAR(120) NOT NULL,
    union_id INTEGER,
    agent_id UUID,
    location geography(POINT,4326),
    is_active BOOLEAN DEFAULT true,
    PRIMARY KEY (point_id),
    FOREIGN KEY(union_id) REFERENCES unions (union_id) ON DELETE SET NULL,
    FOREIGN KEY(agent_id) REFERENCES users (user_id) ON DELETE SET NULL
);

-- ============================================================================
-- C. Crop Catalog
-- ============================================================================
CREATE TABLE crops (
    crop_id INTEGER GENERATED ALWAYS AS IDENTITY,
    name_en VARCHAR(80) NOT NULL,
    name_bn VARCHAR(80) NOT NULL,
    category VARCHAR(40),
    default_unit VARCHAR(40),
    season_start_month SMALLINT,
    season_end_month SMALLINT,
    perishability_days SMALLINT,
    PRIMARY KEY (crop_id),
    CONSTRAINT ck_crops_season_start_month CHECK (season_start_month BETWEEN 1 AND 12),
    CONSTRAINT ck_crops_season_end_month CHECK (season_end_month BETWEEN 1 AND 12),
    CONSTRAINT ck_crops_category CHECK (category IN ('vegetable', 'fruit', 'grain', 'pulse', 'spice', 'other')),
    CONSTRAINT ck_crops_default_unit CHECK (default_unit IN ('kg', 'maund', 'piece'))
);
CREATE TABLE input_items (
    input_id INTEGER GENERATED ALWAYS AS IDENTITY,
    name_en VARCHAR(100) NOT NULL,
    name_bn VARCHAR(100),
    category VARCHAR(40),
    unit VARCHAR(20),
    PRIMARY KEY (input_id),
    CONSTRAINT ck_input_items_category CHECK (category IN ('seed', 'fertilizer', 'pesticide', 'equipment'))
);

-- ============================================================================
-- D. Listings & Samples
-- ============================================================================
CREATE TABLE listings (
    listing_id UUID DEFAULT gen_random_uuid() NOT NULL,
    farmer_id UUID NOT NULL,
    crop_id INTEGER NOT NULL,
    union_id INTEGER,
    collection_point_id UUID,
    quantity_kg NUMERIC(10, 2) NOT NULL,
    available_qty_kg NUMERIC(10, 2) NOT NULL,
    asking_price_per_kg NUMERIC(10, 2) NOT NULL,
    grade VARCHAR(40),
    harvest_date DATE,
    available_from TIMESTAMP WITH TIME ZONE,
    expires_at TIMESTAMP WITH TIME ZONE,
    location geography(POINT,4326),
    created_via VARCHAR(40),
    status VARCHAR(40) DEFAULT 'active',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now(),
    PRIMARY KEY (listing_id),
    CONSTRAINT ck_listings_quantity_kg CHECK (quantity_kg > 0),
    CONSTRAINT ck_listings_available_qty_kg CHECK (available_qty_kg >= 0),
    CONSTRAINT ck_listings_asking_price_per_kg CHECK (asking_price_per_kg >= 0),
    CONSTRAINT ck_listings_available_le_quantity CHECK (available_qty_kg IS NULL OR available_qty_kg <= quantity_kg),
    FOREIGN KEY(farmer_id) REFERENCES users (user_id) ON DELETE RESTRICT,
    FOREIGN KEY(crop_id) REFERENCES crops (crop_id) ON DELETE RESTRICT,
    FOREIGN KEY(union_id) REFERENCES unions (union_id) ON DELETE SET NULL,
    FOREIGN KEY(collection_point_id) REFERENCES collection_points (point_id) ON DELETE SET NULL,
    CONSTRAINT ck_listings_grade CHECK (grade IN ('A', 'B', 'C', 'ungraded')),
    CONSTRAINT ck_listings_created_via CHECK (created_via IN ('app', 'sms', 'voice')),
    CONSTRAINT ck_listings_status CHECK (status IN ('active', 'reserved', 'sold', 'expired', 'cancelled'))
);
CREATE TABLE listing_media (
    media_id UUID DEFAULT gen_random_uuid() NOT NULL,
    listing_id UUID NOT NULL,
    storage_url TEXT NOT NULL,
    media_type VARCHAR(40),
    PRIMARY KEY (media_id),
    FOREIGN KEY(listing_id) REFERENCES listings (listing_id) ON DELETE CASCADE,
    CONSTRAINT ck_listing_media_media_type CHECK (media_type IN ('photo', 'video'))
);
CREATE TABLE sample_requests (
    sample_id UUID DEFAULT gen_random_uuid() NOT NULL,
    listing_id UUID NOT NULL,
    buyer_id UUID NOT NULL,
    quantity_kg NUMERIC(6, 2),
    status VARCHAR(40) DEFAULT 'requested',
    feedback TEXT,
    requested_at TIMESTAMP WITH TIME ZONE DEFAULT now(),
    delivered_at TIMESTAMP WITH TIME ZONE,
    PRIMARY KEY (sample_id),
    CONSTRAINT ck_sample_requests_quantity_kg CHECK (quantity_kg > 0),
    FOREIGN KEY(listing_id) REFERENCES listings (listing_id) ON DELETE CASCADE,
    FOREIGN KEY(buyer_id) REFERENCES users (user_id) ON DELETE RESTRICT,
    CONSTRAINT ck_sample_requests_status CHECK (status IN ('requested', 'approved', 'shipped', 'delivered', 'rejected'))
);

-- ============================================================================
-- E. Negotiation (Structured Offers + Chat)
-- ============================================================================
CREATE TABLE negotiation_threads (
    thread_id UUID DEFAULT gen_random_uuid() NOT NULL,
    thread_type VARCHAR(40) NOT NULL,
    listing_id UUID,
    order_id UUID,
    started_by UUID NOT NULL,
    status VARCHAR(40) DEFAULT 'open',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now(),
    PRIMARY KEY (thread_id),
    CONSTRAINT ck_negotiation_threads_thread_target CHECK ((thread_type = 'trade' AND listing_id IS NOT NULL) OR (thread_type = 'transport' AND order_id IS NOT NULL)),
    FOREIGN KEY(listing_id) REFERENCES listings (listing_id) ON DELETE SET NULL,
    FOREIGN KEY(started_by) REFERENCES users (user_id) ON DELETE RESTRICT,
    CONSTRAINT ck_negotiation_threads_thread_type CHECK (thread_type IN ('trade', 'transport')),
    CONSTRAINT ck_negotiation_threads_status CHECK (status IN ('open', 'agreed', 'closed', 'expired'))
);
CREATE TABLE thread_participants (
    thread_id UUID NOT NULL,
    user_id UUID NOT NULL,
    role_in_thread VARCHAR(40),
    PRIMARY KEY (thread_id, user_id),
    FOREIGN KEY(thread_id) REFERENCES negotiation_threads (thread_id) ON DELETE CASCADE,
    FOREIGN KEY(user_id) REFERENCES users (user_id) ON DELETE CASCADE,
    CONSTRAINT ck_thread_participants_role_in_thread CHECK (role_in_thread IN ('farmer', 'buyer', 'driver'))
);
CREATE TABLE offers (
    offer_id UUID DEFAULT gen_random_uuid() NOT NULL,
    thread_id UUID NOT NULL,
    proposed_by UUID NOT NULL,
    parent_offer_id UUID,
    price_per_kg NUMERIC(10, 2),
    quantity_kg NUMERIC(10, 2),
    transport_fare NUMERIC(10, 2),
    delivery_terms TEXT,
    delivery_date DATE,
    status VARCHAR(40) DEFAULT 'pending',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now(),
    expires_at TIMESTAMP WITH TIME ZONE,
    PRIMARY KEY (offer_id),
    CONSTRAINT ck_offers_price_per_kg CHECK (price_per_kg >= 0),
    CONSTRAINT ck_offers_quantity_kg CHECK (quantity_kg > 0),
    CONSTRAINT ck_offers_transport_fare CHECK (transport_fare >= 0),
    FOREIGN KEY(thread_id) REFERENCES negotiation_threads (thread_id) ON DELETE CASCADE,
    FOREIGN KEY(proposed_by) REFERENCES users (user_id) ON DELETE RESTRICT,
    FOREIGN KEY(parent_offer_id) REFERENCES offers (offer_id) ON DELETE SET NULL,
    CONSTRAINT ck_offers_status CHECK (status IN ('pending', 'countered', 'accepted', 'rejected', 'expired'))
);
CREATE TABLE chat_messages (
    message_id UUID DEFAULT gen_random_uuid() NOT NULL,
    thread_id UUID NOT NULL,
    sender_id UUID NOT NULL,
    message_type VARCHAR(40),
    body TEXT,
    voice_url TEXT,
    offer_id UUID,
    sent_at TIMESTAMP WITH TIME ZONE DEFAULT now(),
    read_at TIMESTAMP WITH TIME ZONE,
    PRIMARY KEY (message_id),
    FOREIGN KEY(thread_id) REFERENCES negotiation_threads (thread_id) ON DELETE CASCADE,
    FOREIGN KEY(sender_id) REFERENCES users (user_id) ON DELETE RESTRICT,
    FOREIGN KEY(offer_id) REFERENCES offers (offer_id) ON DELETE SET NULL,
    CONSTRAINT ck_chat_messages_message_type CHECK (message_type IN ('text', 'voice', 'offer_event', 'system'))
);

-- ============================================================================
-- F. Group Buying / Selling
-- ============================================================================
CREATE TABLE group_deals (
    group_deal_id UUID DEFAULT gen_random_uuid() NOT NULL,
    deal_type VARCHAR(40),
    crop_id INTEGER,
    input_id INTEGER,
    created_by UUID NOT NULL,
    district_id INTEGER,
    target_qty NUMERIC(12, 2),
    current_qty NUMERIC(12, 2),
    unit_price NUMERIC(10, 2),
    deadline TIMESTAMP WITH TIME ZONE,
    status VARCHAR(40) DEFAULT 'forming',
    PRIMARY KEY (group_deal_id),
    CONSTRAINT ck_group_deals_target_qty CHECK (target_qty > 0),
    CONSTRAINT ck_group_deals_crop_xor_input CHECK (num_nonnulls(crop_id, input_id) = 1),
    FOREIGN KEY(crop_id) REFERENCES crops (crop_id) ON DELETE SET NULL,
    FOREIGN KEY(input_id) REFERENCES input_items (input_id) ON DELETE SET NULL,
    FOREIGN KEY(created_by) REFERENCES users (user_id) ON DELETE RESTRICT,
    FOREIGN KEY(district_id) REFERENCES districts (district_id) ON DELETE SET NULL,
    CONSTRAINT ck_group_deals_deal_type CHECK (deal_type IN ('group_selling', 'group_buying', 'input_buying')),
    CONSTRAINT ck_group_deals_status CHECK (status IN ('forming', 'locked', 'fulfilled', 'failed', 'cancelled'))
);
CREATE TABLE group_deal_members (
    group_deal_id UUID NOT NULL,
    user_id UUID NOT NULL,
    committed_qty NUMERIC(10, 2),
    status VARCHAR(40) DEFAULT 'joined',
    joined_at TIMESTAMP WITH TIME ZONE DEFAULT now(),
    PRIMARY KEY (group_deal_id, user_id),
    CONSTRAINT ck_group_deal_members_committed_qty CHECK (committed_qty > 0),
    FOREIGN KEY(group_deal_id) REFERENCES group_deals (group_deal_id) ON DELETE CASCADE,
    FOREIGN KEY(user_id) REFERENCES users (user_id) ON DELETE CASCADE,
    CONSTRAINT ck_group_deal_members_status CHECK (status IN ('joined', 'confirmed', 'withdrawn'))
);

-- ============================================================================
-- G. Orders & Transport
-- ============================================================================
CREATE TABLE orders (
    order_id UUID DEFAULT gen_random_uuid() NOT NULL,
    listing_id UUID NOT NULL,
    farmer_id UUID NOT NULL,
    buyer_id UUID NOT NULL,
    accepted_offer_id UUID,
    group_deal_id UUID,
    is_sample_order BOOLEAN DEFAULT false,
    quantity_kg NUMERIC(10, 2),
    price_per_kg NUMERIC(10, 2),
    total_amount NUMERIC(12, 2),
    delivery_address TEXT,
    delivery_location geography(POINT,4326),
    status VARCHAR(40) DEFAULT 'confirmed',
    confirmed_at TIMESTAMP WITH TIME ZONE DEFAULT now(),
    completed_at TIMESTAMP WITH TIME ZONE,
    PRIMARY KEY (order_id),
    CONSTRAINT ck_orders_quantity_kg CHECK (quantity_kg > 0),
    CONSTRAINT ck_orders_price_per_kg CHECK (price_per_kg >= 0),
    CONSTRAINT ck_orders_total_amount CHECK (total_amount >= 0),
    CONSTRAINT ck_orders_buyer_ne_farmer CHECK (buyer_id <> farmer_id),
    FOREIGN KEY(listing_id) REFERENCES listings (listing_id) ON DELETE RESTRICT,
    FOREIGN KEY(farmer_id) REFERENCES users (user_id) ON DELETE RESTRICT,
    FOREIGN KEY(buyer_id) REFERENCES users (user_id) ON DELETE RESTRICT,
    FOREIGN KEY(accepted_offer_id) REFERENCES offers (offer_id) ON DELETE SET NULL,
    FOREIGN KEY(group_deal_id) REFERENCES group_deals (group_deal_id) ON DELETE SET NULL,
    CONSTRAINT ck_orders_status CHECK (status IN ('confirmed', 'awaiting_driver', 'in_transit', 'delivered', 'completed', 'disputed', 'cancelled'))
);
CREATE TABLE transport_jobs (
    job_id UUID DEFAULT gen_random_uuid() NOT NULL,
    driver_id UUID,
    agreed_fare NUMERIC(10, 2),
    total_load_kg NUMERIC(10, 2),
    load_fill_pct NUMERIC(5, 2),
    route_geom geography(LINESTRING,4326),
    scheduled_at TIMESTAMP WITH TIME ZONE,
    status VARCHAR(40) DEFAULT 'open',
    PRIMARY KEY (job_id),
    CONSTRAINT ck_transport_jobs_load_fill_pct CHECK (load_fill_pct BETWEEN 0 AND 100),
    FOREIGN KEY(driver_id) REFERENCES users (user_id) ON DELETE SET NULL,
    CONSTRAINT ck_transport_jobs_status CHECK (status IN ('open', 'assigned', 'in_progress', 'completed', 'cancelled'))
);
CREATE TABLE transport_job_orders (
    job_id UUID NOT NULL,
    order_id UUID NOT NULL,
    pickup_sequence SMALLINT,
    pickup_location geography(POINT,4326),
    fare_share NUMERIC(10, 2),
    PRIMARY KEY (job_id, order_id),
    FOREIGN KEY(job_id) REFERENCES transport_jobs (job_id) ON DELETE CASCADE,
    FOREIGN KEY(order_id) REFERENCES orders (order_id) ON DELETE RESTRICT
);
CREATE TABLE delivery_progress (
    progress_id UUID DEFAULT gen_random_uuid() NOT NULL,
    job_id UUID NOT NULL,
    progress_pct SMALLINT,
    current_location geography(POINT,4326),
    note TEXT,
    reported_at TIMESTAMP WITH TIME ZONE DEFAULT now(),
    PRIMARY KEY (progress_id),
    CONSTRAINT ck_delivery_progress_progress_pct CHECK (progress_pct IN (0,25,50,75,100)),
    FOREIGN KEY(job_id) REFERENCES transport_jobs (job_id) ON DELETE CASCADE
);

-- ============================================================================
-- H. Payments, Fees, Disputes & Ratings
-- ============================================================================
CREATE TABLE payments (
    payment_id UUID DEFAULT gen_random_uuid() NOT NULL,
    order_id UUID NOT NULL,
    payer_id UUID,
    payee_id UUID,
    payment_type VARCHAR(40),
    method VARCHAR(40),
    amount NUMERIC(12, 2),
    gateway_txn_id VARCHAR(80),
    status VARCHAR(40) DEFAULT 'pending',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now(),
    released_at TIMESTAMP WITH TIME ZONE,
    PRIMARY KEY (payment_id),
    CONSTRAINT ck_payments_amount CHECK (amount > 0),
    FOREIGN KEY(order_id) REFERENCES orders (order_id) ON DELETE RESTRICT,
    FOREIGN KEY(payer_id) REFERENCES users (user_id) ON DELETE SET NULL,
    FOREIGN KEY(payee_id) REFERENCES users (user_id) ON DELETE SET NULL,
    UNIQUE (gateway_txn_id),
    CONSTRAINT ck_payments_payment_type CHECK (payment_type IN ('escrow_hold', 'payout', 'refund')),
    CONSTRAINT ck_payments_method CHECK (method IN ('bkash', 'nagad', 'bank', 'cash')),
    CONSTRAINT ck_payments_status CHECK (status IN ('pending', 'held', 'released', 'failed', 'refunded'))
);
CREATE TABLE fee_ledger (
    fee_id UUID DEFAULT gen_random_uuid() NOT NULL,
    fee_type VARCHAR(40),
    order_id UUID,
    job_id UUID,
    group_deal_id UUID,
    charged_to UUID NOT NULL,
    rate_pct NUMERIC(4, 2),
    amount NUMERIC(10, 2),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now(),
    PRIMARY KEY (fee_id),
    CONSTRAINT ck_fee_ledger_rate_pct CHECK (rate_pct BETWEEN 0 AND 100),
    CONSTRAINT ck_fee_ledger_amount CHECK (amount >= 0),
    CONSTRAINT ck_fee_ledger_has_reference CHECK (num_nonnulls(order_id, job_id, group_deal_id) >= 1),
    FOREIGN KEY(order_id) REFERENCES orders (order_id) ON DELETE SET NULL,
    FOREIGN KEY(job_id) REFERENCES transport_jobs (job_id) ON DELETE SET NULL,
    FOREIGN KEY(group_deal_id) REFERENCES group_deals (group_deal_id) ON DELETE SET NULL,
    FOREIGN KEY(charged_to) REFERENCES users (user_id) ON DELETE RESTRICT,
    CONSTRAINT ck_fee_ledger_fee_type CHECK (fee_type IN ('commission', 'transport', 'group_buying'))
);
CREATE TABLE disputes (
    dispute_id UUID DEFAULT gen_random_uuid() NOT NULL,
    order_id UUID NOT NULL,
    raised_by UUID NOT NULL,
    reason VARCHAR(40),
    description TEXT,
    status VARCHAR(40) DEFAULT 'open',
    resolution TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now(),
    resolved_at TIMESTAMP WITH TIME ZONE,
    PRIMARY KEY (dispute_id),
    FOREIGN KEY(order_id) REFERENCES orders (order_id) ON DELETE RESTRICT,
    FOREIGN KEY(raised_by) REFERENCES users (user_id) ON DELETE RESTRICT,
    CONSTRAINT ck_disputes_reason CHECK (reason IN ('quality', 'quantity', 'late', 'non_payment', 'damage', 'other')),
    CONSTRAINT ck_disputes_status CHECK (status IN ('open', 'investigating', 'resolved', 'rejected'))
);
CREATE TABLE ratings (
    rating_id UUID DEFAULT gen_random_uuid() NOT NULL,
    order_id UUID NOT NULL,
    rater_id UUID NOT NULL,
    ratee_id UUID NOT NULL,
    score SMALLINT,
    comment TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now(),
    PRIMARY KEY (rating_id),
    CONSTRAINT uq_ratings_order_id_rater_id_ratee_id UNIQUE (order_id, rater_id, ratee_id),
    CONSTRAINT ck_ratings_score CHECK (score BETWEEN 1 AND 5),
    CONSTRAINT ck_ratings_rater_ne_ratee CHECK (rater_id <> ratee_id),
    FOREIGN KEY(order_id) REFERENCES orders (order_id) ON DELETE RESTRICT,
    FOREIGN KEY(rater_id) REFERENCES users (user_id) ON DELETE RESTRICT,
    FOREIGN KEY(ratee_id) REFERENCES users (user_id) ON DELETE RESTRICT
);

-- ============================================================================
-- I. Subscriptions
-- ============================================================================
CREATE TABLE subscription_plans (
    plan_id INTEGER GENERATED ALWAYS AS IDENTITY,
    name VARCHAR(50) NOT NULL,
    price_monthly NUMERIC(10, 2),
    features JSONB,
    PRIMARY KEY (plan_id),
    UNIQUE (name)
);
CREATE TABLE buyer_subscriptions (
    subscription_id UUID DEFAULT gen_random_uuid() NOT NULL,
    user_id UUID NOT NULL,
    plan_id INTEGER NOT NULL,
    start_date DATE,
    end_date DATE,
    status VARCHAR(40) DEFAULT 'active',
    PRIMARY KEY (subscription_id),
    FOREIGN KEY(user_id) REFERENCES users (user_id) ON DELETE CASCADE,
    FOREIGN KEY(plan_id) REFERENCES subscription_plans (plan_id) ON DELETE RESTRICT,
    CONSTRAINT ck_buyer_subscriptions_status CHECK (status IN ('active', 'expired', 'cancelled'))
);

-- ============================================================================
-- J. Market Analysis, Price Analytics & Crop Maps
-- ============================================================================
CREATE TABLE market_prices (
    price_id BIGINT GENERATED ALWAYS AS IDENTITY,
    crop_id INTEGER NOT NULL,
    district_id INTEGER NOT NULL,
    union_id INTEGER,
    source VARCHAR(40),
    price_per_kg NUMERIC(10, 2),
    recorded_on DATE,
    PRIMARY KEY (price_id),
    CONSTRAINT ck_market_prices_price_per_kg CHECK (price_per_kg >= 0),
    FOREIGN KEY(crop_id) REFERENCES crops (crop_id) ON DELETE RESTRICT,
    FOREIGN KEY(district_id) REFERENCES districts (district_id) ON DELETE RESTRICT,
    FOREIGN KEY(union_id) REFERENCES unions (union_id) ON DELETE SET NULL,
    CONSTRAINT ck_market_prices_source CHECK (source IN ('platform_trade', 'listing_ask', 'wholesale_market', 'middleman_survey'))
);
CREATE TABLE price_forecasts (
    forecast_id BIGINT GENERATED ALWAYS AS IDENTITY,
    crop_id INTEGER NOT NULL,
    district_id INTEGER NOT NULL,
    forecast_date DATE,
    predicted_price NUMERIC(10, 2),
    lower_bound NUMERIC(10, 2),
    upper_bound NUMERIC(10, 2),
    model_version VARCHAR(30),
    generated_at TIMESTAMP WITH TIME ZONE DEFAULT now(),
    PRIMARY KEY (forecast_id),
    FOREIGN KEY(crop_id) REFERENCES crops (crop_id) ON DELETE RESTRICT,
    FOREIGN KEY(district_id) REFERENCES districts (district_id) ON DELETE RESTRICT
);
CREATE TABLE crop_supply_stats (
    stat_id BIGINT GENERATED ALWAYS AS IDENTITY,
    crop_id INTEGER NOT NULL,
    union_id INTEGER NOT NULL,
    stat_date DATE,
    metric VARCHAR(40),
    quantity_kg NUMERIC(14, 2),
    value_tk NUMERIC(14, 2),
    is_historical BOOLEAN DEFAULT false,
    PRIMARY KEY (stat_id),
    CONSTRAINT uq_crop_supply_stats_crop_id_union_id_stat_date_metric UNIQUE (crop_id, union_id, stat_date, metric),
    FOREIGN KEY(crop_id) REFERENCES crops (crop_id) ON DELETE RESTRICT,
    FOREIGN KEY(union_id) REFERENCES unions (union_id) ON DELETE RESTRICT,
    CONSTRAINT ck_crop_supply_stats_metric CHECK (metric IN ('availability', 'confirmed_trade'))
);
CREATE TABLE crop_advisories (
    advisory_id UUID DEFAULT gen_random_uuid() NOT NULL,
    crop_id INTEGER NOT NULL,
    district_id INTEGER NOT NULL,
    season VARCHAR(40),
    suitability_score SMALLINT,
    demand_level VARCHAR(40),
    message_en TEXT,
    message_bn TEXT,
    valid_from DATE,
    valid_to DATE,
    PRIMARY KEY (advisory_id),
    CONSTRAINT ck_crop_advisories_suitability_score CHECK (suitability_score BETWEEN 0 AND 100),
    FOREIGN KEY(crop_id) REFERENCES crops (crop_id) ON DELETE RESTRICT,
    FOREIGN KEY(district_id) REFERENCES districts (district_id) ON DELETE RESTRICT,
    CONSTRAINT ck_crop_advisories_season CHECK (season IN ('winter', 'summer', 'monsoon')),
    CONSTRAINT ck_crop_advisories_demand_level CHECK (demand_level IN ('low', 'medium', 'high'))
);

-- ============================================================================
-- K. Voice / SMS / Call Bot
-- ============================================================================
CREATE TABLE voice_sessions (
    session_id UUID DEFAULT gen_random_uuid() NOT NULL,
    user_id UUID,
    phone VARCHAR(15),
    channel VARCHAR(40),
    language VARCHAR(40),
    started_at TIMESTAMP WITH TIME ZONE DEFAULT now(),
    ended_at TIMESTAMP WITH TIME ZONE,
    status VARCHAR(40),
    PRIMARY KEY (session_id),
    FOREIGN KEY(user_id) REFERENCES users (user_id) ON DELETE SET NULL,
    CONSTRAINT ck_voice_sessions_channel CHECK (channel IN ('call_bot', 'ivr', 'app_voice', 'helpline')),
    CONSTRAINT ck_voice_sessions_language CHECK (language IN ('bn', 'en')),
    CONSTRAINT ck_voice_sessions_status CHECK (status IN ('completed', 'dropped', 'escalated'))
);
CREATE TABLE voice_interactions (
    interaction_id UUID DEFAULT gen_random_uuid() NOT NULL,
    session_id UUID NOT NULL,
    turn_no SMALLINT,
    stt_transcript TEXT,
    dtmf_input VARCHAR(10),
    intent VARCHAR(60),
    entities JSONB,
    confidence NUMERIC(4, 3),
    response_text TEXT,
    tts_audio_url TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now(),
    PRIMARY KEY (interaction_id),
    CONSTRAINT ck_voice_interactions_confidence CHECK (confidence BETWEEN 0 AND 1),
    FOREIGN KEY(session_id) REFERENCES voice_sessions (session_id) ON DELETE CASCADE
);
CREATE TABLE sms_messages (
    sms_id UUID DEFAULT gen_random_uuid() NOT NULL,
    user_id UUID,
    phone VARCHAR(15),
    direction VARCHAR(40),
    body VARCHAR(480),
    parsed_intent VARCHAR(60),
    provider_msg_id VARCHAR(80),
    status VARCHAR(40) DEFAULT 'queued',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now(),
    PRIMARY KEY (sms_id),
    FOREIGN KEY(user_id) REFERENCES users (user_id) ON DELETE SET NULL,
    CONSTRAINT ck_sms_messages_direction CHECK (direction IN ('inbound', 'outbound')),
    CONSTRAINT ck_sms_messages_status CHECK (status IN ('queued', 'sent', 'delivered', 'failed', 'received'))
);

-- ============================================================================
-- L. Notifications & Alerts
-- ============================================================================
CREATE TABLE notifications (
    notification_id UUID DEFAULT gen_random_uuid() NOT NULL,
    user_id UUID NOT NULL,
    type VARCHAR(40),
    channel VARCHAR(40),
    title TEXT,
    body TEXT,
    ref_type VARCHAR(30),
    ref_id UUID,
    status VARCHAR(40) DEFAULT 'queued',
    sent_at TIMESTAMP WITH TIME ZONE,
    read_at TIMESTAMP WITH TIME ZONE,
    PRIMARY KEY (notification_id),
    FOREIGN KEY(user_id) REFERENCES users (user_id) ON DELETE CASCADE,
    CONSTRAINT ck_notifications_type CHECK (type IN ('new_offer', 'order_update', 'delivery_progress', 'price_alert', 'group_deal', 'dispute', 'system')),
    CONSTRAINT ck_notifications_channel CHECK (channel IN ('push', 'sms', 'voice', 'in_app')),
    CONSTRAINT ck_notifications_status CHECK (status IN ('queued', 'sent', 'read', 'failed'))
);
CREATE TABLE device_tokens (
    token_id UUID DEFAULT gen_random_uuid() NOT NULL,
    user_id UUID NOT NULL,
    fcm_token TEXT NOT NULL,
    platform VARCHAR(40),
    last_seen_at TIMESTAMP WITH TIME ZONE,
    PRIMARY KEY (token_id),
    FOREIGN KEY(user_id) REFERENCES users (user_id) ON DELETE CASCADE,
    UNIQUE (fcm_token),
    CONSTRAINT ck_device_tokens_platform CHECK (platform IN ('android', 'ios', 'web'))
);
CREATE TABLE price_alerts (
    alert_id UUID DEFAULT gen_random_uuid() NOT NULL,
    user_id UUID NOT NULL,
    crop_id INTEGER NOT NULL,
    district_id INTEGER,
    condition VARCHAR(40),
    threshold_price NUMERIC(10, 2),
    channel VARCHAR(40),
    is_active BOOLEAN DEFAULT true,
    PRIMARY KEY (alert_id),
    CONSTRAINT ck_price_alerts_threshold_price CHECK (threshold_price >= 0),
    FOREIGN KEY(user_id) REFERENCES users (user_id) ON DELETE CASCADE,
    FOREIGN KEY(crop_id) REFERENCES crops (crop_id) ON DELETE RESTRICT,
    FOREIGN KEY(district_id) REFERENCES districts (district_id) ON DELETE SET NULL,
    CONSTRAINT ck_price_alerts_condition CHECK (condition IN ('above', 'below')),
    CONSTRAINT ck_price_alerts_channel CHECK (channel IN ('push', 'sms', 'voice'))
);

-- ============================================================================
-- Deferred foreign key: negotiation_threads (E) references orders (G), created later
-- ============================================================================
ALTER TABLE negotiation_threads ADD FOREIGN KEY(order_id) REFERENCES orders (order_id) ON DELETE SET NULL;

-- ============================================================================
-- Row Level Security: ENABLED on all 41 tables, with NO policies.
--   Effect: Supabase's Data API roles (anon, authenticated) can read or write
--   nothing in these tables. The frontend never uses that API; it goes through FastAPI.
--   The backend is unaffected: it connects as `postgres`, which has BYPASSRLS and owns
--   these tables. Deliberately NOT using FORCE ROW LEVEL SECURITY.
--   Undo for one table: ALTER TABLE public.<name> DISABLE ROW LEVEL SECURITY;
-- ============================================================================
ALTER TABLE public.divisions            ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.districts            ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.upazilas             ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.unions               ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.users                ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.farmer_profiles      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.buyer_profiles       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.driver_profiles      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.verified_badges      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.collection_points    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crops                ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.input_items          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.listings             ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.listing_media        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sample_requests      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.negotiation_threads  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.thread_participants  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.offers               ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_messages        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.group_deals          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.group_deal_members   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders               ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transport_jobs       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transport_job_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.delivery_progress    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments             ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fee_ledger           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.disputes             ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ratings              ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscription_plans   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.buyer_subscriptions  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.market_prices        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.price_forecasts      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crop_supply_stats    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crop_advisories      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.voice_sessions       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.voice_interactions   ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sms_messages         ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.device_tokens        ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.price_alerts         ENABLE ROW LEVEL SECURITY;

COMMIT;
