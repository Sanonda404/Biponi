# Photos, videos and voice messages (migration 013)

Biponi lets people add optional photos and videos to farmer listings and buyer requests,
and send photo, video and voice messages in negotiation chat. **Nothing is ever
required**: a listing or request with no media works exactly as before.

## Where media appears

| Place | Photos | Videos | Voice | Who can add | Who can see |
|---|---|---|---|---|---|
| Farmer listing | existing listing photos (unchanged, `listing_media`) | up to 2 | — | the listing's farmer | anyone who can see the listing (active, reserved, sold), plus the owner and admins |
| Buyer request | up to 6 | up to 2 | — | the request's buyer | signed-in users, plus admins |
| Negotiation chat | 1 per message | 1 per message | 1 per message | the thread's buyer and farmer | the thread's buyer and farmer only |

Group deals are built on listings, so a listing's videos show on its group deal too.

Each file is uploaded on its own, with progress and a cancel button. A failed file is
reported, and the other files and the post itself are kept. Photos can be reordered.
Owners can remove files. A sender can delete their own chat message: it becomes "This
message was deleted." for both sides and the file is removed from storage.

## Limits (configurable)

| Setting | Default | Allowed | Meaning |
|---|---|---|---|
| `MEDIA_MAX_IMAGE_MB` | 5 | 1–5 | per photo, after the device has prepared it |
| `MEDIA_MAX_VIDEO_MB` | 50 | 1–500 | per video |
| `MEDIA_MAX_AUDIO_MB` | 10 | 1–50 | per voice message |
| `MEDIA_MAX_PHOTOS_PER_POST` | 6 | 0–20 | buyer request photos |
| `MEDIA_MAX_VIDEOS_PER_POST` | 2 | 0–10 | listing or request videos |
| `MEDIA_MAX_VIDEO_SECONDS` | 180 | 5–3600 | per video |
| `MEDIA_MAX_VOICE_SECONDS` | 300 | 5–3600 | per voice message |

A value outside the allowed range (or not a whole number) stops the server at startup with a clear error. The server sends the current
limits with each post's media (`rules`), and the screens show them.

## Storage

| Setting | Meaning |
|---|---|
| `MEDIA_STORAGE` | `supabase` (a **private** Supabase Storage bucket), `local` (a folder on the API server, for development) or `off` (uploads answer 503). When unset: `supabase` if `MEDIA_BUCKET` and the Supabase settings are present; otherwise `off` on a serverless host (Vercel, AWS Lambda) and `local` elsewhere. `local` is never used on a serverless host. |
| `MEDIA_BUCKET` | The bucket name. **Create it as a private bucket.** Files are never served from a public bucket URL. |
| `MEDIA_LOCAL_DIR` | The folder for `local` mode (default `backend/media_store/`, which is git-ignored and must never be committed). |
| `MEDIA_URL_SECRET` | The key that signs media links. Set a long random value in every deployed environment. If it is unset, the key is derived from `SUPABASE_SERVICE_ROLE_KEY` (so every serverless instance agrees); without either, a per-process random key is used, and links stop working when the server restarts. |

The files go to object storage. PostgreSQL keeps only the metadata: `media_assets`
(owner, kind, type, size, duration, storage key, poster key), `listing_media_assets`,
`buy_request_media`, and `chat_messages.media_asset_id`. The storage keys are random,
server-made names (`kind/yyyy/mm/uuid.ext`). A client cannot choose a path or a URL.

Files are served only through `GET /api/media/{asset_id}/{variant}` with a signed,
expiring link (HMAC-SHA256, about 2 hours). The server checks the signature before it
reads anything. Every response carries `X-Content-Type-Options: nosniff`, a sandboxing
`Content-Security-Policy` and a fixed `Content-Type` from the stored metadata. Videos
and voice messages support byte ranges for seeking.

### Listing (and review) photos

Listing photos keep their own table (`listing_media`, migration 003) and API
(`/api/farmer/listings/{id}/photos`: upload policy, upload, list, reorder, delete), so
marketplace cards and galleries read them as before. Where they are stored:

* **Supabase Storage** (the public `LISTING_PHOTOS_BUCKET`) when `SUPABASE_URL` and the
  service-role key are set, as deployed. Unchanged.
* **The local media folder** otherwise, while `MEDIA_STORAGE` is `local` (the default
  without Supabase): `MEDIA_LOCAL_DIR/listing-photos/listings/{listing_id}/{uuid}.{ext}`.
  The files are served by `GET /api/listing-photos/...` without a login, like the public
  bucket (these photos are shown to every buyer), with the same `nosniff` and sandboxing
  headers; only paths the photo service makes are served. The stored URL is absolute and
  points at this API (`http://127.0.0.1:8000/...`, or the address the upload came in on
  when that is this machine or a private network address). For development and demos only:
  most hosts lose local files on redeploy.
* `MEDIA_STORAGE=off` turns photo uploads off too (the upload policy explains why).

The checks are the same in both modes: the farmer must own the listing, the real file type
is read from the bytes (JPEG, PNG or WebP), at most 5 MB after metadata removal, location
and camera metadata are removed, the same picture is never stored twice on a listing, and a
listing has at most 6 photos. In the browser, the farmer chooses or drags in several photos,
checks the previews and removes any before uploading; large phone photos are shrunk to
1600 px first, and each upload shows its progress and can be retried.

## Security checks (server)

* **Type from the bytes, not the name.** Photos go through the existing `clean_image`
  (sniffing, re-saving and stripping metadata). Videos must start with an MP4/MOV `ftyp`
  box or a WebM/EBML header. Voice messages must be WebM, Ogg, MP4/M4A or MP3. Anything
  else (an executable, HTML, SVG, a script) is refused with 415, whatever its name or
  declared type.
* **Size.** The request's `Content-Length` is checked before the form is parsed, and each
  file is read only up to its limit plus one byte, so a larger file is refused (413).
  Empty files are refused.
* **Counts and ownership are re-checked under a row lock** on the post, so two
  simultaneous uploads cannot pass the limit. Only the post's owner (or a thread
  participant, for chat) can add, reorder or delete. Admins can view but not change.
* **Chat sends are idempotent.** The app sends a `client_message_id`, and a retried send
  returns the first message instead of a duplicate. A stored file whose database write
  fails is removed again.
* **No heavy processing inside requests.** Video posters and durations are made on the
  device (a canvas frame and the media element's duration). The server checks the
  reported duration against the limit but does not transcode.

## Voice messages

The microphone is requested **only when the person presses the microphone button**,
never when a chat opens. The recorder shows a pulsing indicator and the time, stops
automatically at the limit, and offers listen, discard or send. A refused permission, a
missing microphone, a busy microphone, an insecure (http) page and browsers without
`MediaRecorder` each get their own message, and typing keeps working. The format is the
best the browser offers (WebM/Opus, Ogg/Opus or MP4/AAC on Safari).

## Deploying the API on Vercel

The deployed API (`biponi-g6xx.vercel.app`) runs as a Vercel serverless function. Two things
follow:

* **The function cannot keep files.** Its disk is read-only (only a temporary `/tmp` that
  disappears with the instance). Before December 2026 an unset `MEDIA_STORAGE` meant
  `local`, so every chat photo, video and voice message failed to save and the app showed
  "The file could not be saved. Please try again." Now the server detects Vercel
  (`VERCEL` is set) and turns uploads off with a clear message instead, and logs at
  startup: `Media uploads are OFF: ...`.
* **A request may be at most 4.5 MB.** Vercel refuses a larger one before Biponi sees it,
  and the browser only reports a network error. On a serverless host the server lowers the
  photo, video and voice limits to 4 MB (`SERVERLESS_UPLOAD_MB` in
  `backend/src/core/config.py`), and verification documents to 4 MB. Photos are made
  smaller on the device first (about 1600 px), so they fit easily; long videos do not.

To turn uploads on in production (an operator does this; nothing in the code changes):

1. In the Supabase project, create a **private** Storage bucket, e.g. `biponi-media`.
2. In the Vercel project of the **API**, set `MEDIA_BUCKET=biponi-media`, make sure
   `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are set, set `MEDIA_URL_SECRET` to a
   long random value, and optionally `MEDIA_STORAGE=supabase` to make the choice explicit.
3. Make sure migration 013 (media tables) is applied to the production database.
4. Redeploy, then check the function log: it must not say `Media uploads are OFF`. If an
   upload still fails, the log line `Media storage upload failed with HTTP ...` gives
   Supabase's reason (for example `Bucket not found`).

Larger videos would need uploads that go straight from the browser to Supabase Storage with
a signed upload URL (not built yet).

## Migration 013

`backend/migrations/013_media_and_chat_attachments.sql` adds the tables above, three
nullable columns on `chat_messages` (`media_asset_id`, `client_message_id`,
`deleted_at`) and their indexes. Existing rows and text messages are untouched, and it
can be rolled back with `013_media_and_chat_attachments_rollback.sql`. Run
`013_preflight_checks.sql` first. It was applied to the local biponi_dev database on
17 Dec 2026 (after a backup and the preflight checks); it has not been applied to any
shared database.

## Not verified yet

* No real browser or phone was used. Recording, playback, camera capture, drag and drop
  and upload progress are covered by server-rendered component tests and unit tests with
  a fake `XMLHttpRequest`, not by clicking through.
* Private Supabase bucket mode is implemented but has not been exercised against a real
  bucket (the automated tests use `local` storage).
* Photos are re-encoded on the device (`preparePhoto`: rotation, 1600 px, JPEG) and
  cleaned on the server. There are no server-side video thumbnails or transcoding.
* Durations come from the device. The server enforces the limit on the reported value.
* Listing photos in local mode were tested through the API on PostgreSQL (upload, serve,
  persist, duplicate, delete, six-photo limit, ownership) and with server-rendered
  component tests; choosing, dragging and removing photos in a real browser was not.

Tests: `backend/tests/test_media_postgres.py`, `frontend/tests/media.test.ts`.
