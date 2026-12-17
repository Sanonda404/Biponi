-- ============================================================================
-- Rollback for 013_media_and_chat_attachments.sql.
-- WARNING: this forgets every uploaded photo, video and voice message (the files stay in
-- object storage; delete them there separately if wanted) and turns photo / video / voice
-- chat messages into empty text messages. Take a backup first.
-- ============================================================================
BEGIN;
SET LOCAL lock_timeout = '10s';

DROP INDEX IF EXISTS public.ux_chat_messages_sender_client;
DROP INDEX IF EXISTS public.ix_chat_messages_media_asset;
ALTER TABLE public.chat_messages DROP CONSTRAINT IF EXISTS fk_chat_messages_media_asset;
ALTER TABLE public.chat_messages DROP COLUMN IF EXISTS deleted_at;
ALTER TABLE public.chat_messages DROP COLUMN IF EXISTS client_message_id;
ALTER TABLE public.chat_messages DROP COLUMN IF EXISTS media_asset_id;

DROP TABLE IF EXISTS public.buy_request_media;
DROP TABLE IF EXISTS public.listing_media_assets;
DROP TABLE IF EXISTS public.media_assets;

COMMIT;
