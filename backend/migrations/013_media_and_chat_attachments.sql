-- ============================================================================
-- Migration 013: photos, videos and voice messages (posts and chat).
-- ADDITIVE ONLY: three new tables and three new NULL columns on chat_messages. No table is
-- dropped or recreated, no existing column is changed, no existing row is touched.
--
--   media_assets       one uploaded file (photo, video or voice recording). Only metadata is
--                      stored here; the bytes live in object storage (MEDIA_STORAGE: a private
--                      Supabase Storage bucket, or a local folder in development) under the
--                      random storage_key. A video can have a poster image (poster_key) made
--                      on the uploader's device. deleted_at marks a file its owner removed
--                      (the row stays, so chat history and audits keep their references).
--   listing_media_assets  videos attached to a crop listing, in display order. Listing PHOTOS keep
--                      use listing_media (migration 003), which already does photos well.
--   buy_request_media  photos and videos attached to a buyer's request, in display order.
--   chat_messages.media_asset_id     a photo, video or voice message (NULL for text, offers
--                                    and system events, i.e. every existing row)
--   chat_messages.client_message_id  the sender's own id for one send, so a retried upload
--                                    never creates the message twice
--   chat_messages.deleted_at         the sender removed the message (shown as "deleted")
--
-- Photo / video messages keep message_type 'text' (with an optional caption in body) and
-- voice messages use the existing 'voice' type, so the 000 check on message_type is unchanged.
--
-- Requires 000-012 (run 013_preflight_checks.sql first). Safe to re-run.
-- Undo with 013_media_and_chat_attachments_rollback.sql.
-- Never run automatically against production: a person applies it after review.
-- ============================================================================
BEGIN;
SET LOCAL lock_timeout = '10s';     -- give up instead of queueing behind live traffic
SET LOCAL statement_timeout = '60s';

-- ---------------------------------------------------------------------------
-- 1. Media files
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.media_assets (
    asset_id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id         UUID NOT NULL,
    kind             VARCHAR(8) NOT NULL,
    mime_type        VARCHAR(40) NOT NULL,
    size_bytes       BIGINT NOT NULL,
    duration_seconds NUMERIC(8, 2),
    storage_key      VARCHAR(200) NOT NULL,
    poster_key       VARCHAR(200),
    created_at       TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    deleted_at       TIMESTAMP WITH TIME ZONE,
    CONSTRAINT fk_media_assets_owner FOREIGN KEY (owner_id) REFERENCES public.users (user_id) ON DELETE RESTRICT,
    CONSTRAINT ck_media_assets_kind CHECK (kind IN ('image', 'video', 'audio')),
    CONSTRAINT ck_media_assets_mime CHECK (mime_type IN (
        'image/jpeg', 'image/png', 'image/webp',
        'video/mp4', 'video/webm', 'video/quicktime',
        'audio/webm', 'audio/ogg', 'audio/mp4', 'audio/mpeg')),
    CONSTRAINT ck_media_assets_size CHECK (size_bytes > 0 AND size_bytes <= 524288000),
    CONSTRAINT ck_media_assets_duration CHECK (duration_seconds IS NULL OR duration_seconds > 0 AND duration_seconds <= 3600),
    CONSTRAINT ck_media_assets_poster CHECK (poster_key IS NULL OR kind = 'video'),
    CONSTRAINT ux_media_assets_storage_key UNIQUE (storage_key),
    CONSTRAINT ux_media_assets_poster_key UNIQUE (poster_key)
);
CREATE INDEX IF NOT EXISTS ix_media_assets_owner_created ON public.media_assets (owner_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- 2. Post attachments (a file belongs to at most one post)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.listing_media_assets (
    listing_id UUID NOT NULL,
    asset_id   UUID NOT NULL,
    position   SMALLINT NOT NULL DEFAULT 0,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    CONSTRAINT pk_listing_media_assets PRIMARY KEY (listing_id, asset_id),
    CONSTRAINT fk_listing_media_assets_listing FOREIGN KEY (listing_id) REFERENCES public.listings (listing_id) ON DELETE CASCADE,
    CONSTRAINT fk_listing_media_assets_asset FOREIGN KEY (asset_id) REFERENCES public.media_assets (asset_id) ON DELETE CASCADE,
    CONSTRAINT ux_listing_media_assets_asset UNIQUE (asset_id),
    CONSTRAINT ck_listing_media_assets_position CHECK (position BETWEEN 0 AND 99)
);

CREATE TABLE IF NOT EXISTS public.buy_request_media (
    request_id UUID NOT NULL,
    asset_id   UUID NOT NULL,
    position   SMALLINT NOT NULL DEFAULT 0,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    CONSTRAINT pk_buy_request_media PRIMARY KEY (request_id, asset_id),
    CONSTRAINT fk_buy_request_media_request FOREIGN KEY (request_id) REFERENCES public.buy_requests (request_id) ON DELETE CASCADE,
    CONSTRAINT fk_buy_request_media_asset FOREIGN KEY (asset_id) REFERENCES public.media_assets (asset_id) ON DELETE CASCADE,
    CONSTRAINT ux_buy_request_media_asset UNIQUE (asset_id),
    CONSTRAINT ck_buy_request_media_position CHECK (position BETWEEN 0 AND 99)
);

-- ---------------------------------------------------------------------------
-- 3. Chat attachments
-- ---------------------------------------------------------------------------
ALTER TABLE public.chat_messages ADD COLUMN IF NOT EXISTS media_asset_id UUID;
ALTER TABLE public.chat_messages ADD COLUMN IF NOT EXISTS client_message_id UUID;
ALTER TABLE public.chat_messages ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE public.chat_messages DROP CONSTRAINT IF EXISTS fk_chat_messages_media_asset;
ALTER TABLE public.chat_messages ADD CONSTRAINT fk_chat_messages_media_asset
    FOREIGN KEY (media_asset_id) REFERENCES public.media_assets (asset_id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS ix_chat_messages_media_asset ON public.chat_messages (media_asset_id)
    WHERE media_asset_id IS NOT NULL;
-- One message per send: a retried upload with the same client id finds the first one.
CREATE UNIQUE INDEX IF NOT EXISTS ux_chat_messages_sender_client ON public.chat_messages (sender_id, client_message_id)
    WHERE client_message_id IS NOT NULL;

-- Same protection as every other table: no access through Supabase's public API roles.
ALTER TABLE public.media_assets      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.listing_media_assets     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.buy_request_media ENABLE ROW LEVEL SECURITY;

COMMIT;
