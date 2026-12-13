# Listing photos: storage architecture and Supabase setup

## Architecture

```
Farmer's browser ──multipart POST (Firebase ID token)──▶ Biponi backend ──service-role key──▶ Supabase Storage
                                                                │                                  (bucket: public read)
                                                                └──▶ listing_media row (PostgreSQL)
Buyer's browser ◀──────────── public photo URL (GET, no login) ─────────────────────────────────────┘
```

- **Reading is public.** The bucket is public, so a photo URL works for any buyer without signing. Photos show produce only. All location and camera metadata is removed before storing (see below).
- **Writing happens only through the backend.** The bucket has no `storage.objects` policies for `anon` or `authenticated`, so browsers can't upload, overwrite or delete anything. The backend uses the service-role key, which:
  - lives only in the backend environment;
  - is never returned, logged or included in an error;
  - is not in `repr()`.
- **Why proxy through the backend instead of signed upload URLs?** The backend can then check what the file really is (its bytes, not its name), enforce the size limit, strip GPS/EXIF before anything is stored, and refuse duplicates. With signed URLs, the raw file, including the farm's GPS position, would reach the public bucket first.

## Upload, step by step (`listing_photo_services.add_photo`)

1. **Read and check the file.**
   - The request needs `Content-Length`; anything over 5 MB + 64 KB gets 413 before the body is parsed. The form may contain only one file and one field.
   - The type comes from the file's own signature, never its name or `Content-Type`: JPEG `FF D8 FF`, PNG signature, or `RIFF…WEBP`. Anything else gets 415.
   - Metadata is removed:
     - JPEG: APP1 (EXIF/XMP), APP13 (IPTC) and COM segments, plus anything after the end-of-image marker (for example motion-photo videos). Only the EXIF orientation value is kept, so photos don't appear sideways.
     - PNG: `eXIf`, `tEXt`, `iTXt`, `zTXt` and `tIME` chunks.
     - WebP: EXIF and XMP chunks, and their VP8X flags.
   - A file whose structure doesn't parse gets 422. Pixel data is never decoded.
2. **Quick checks, without locks.** The listing must belong to the caller (otherwise 404), must not be cancelled (409), and must have room (6 photos at most; otherwise 409). If the same picture (same sha256) is already on the listing, the existing photos come back with **200** and nothing is stored.
3. **Store the file.** It goes to `listings/{listing_id}/{random uuid}.{ext}` with `x-upsert: false`. No database transaction is open during this network call. If Storage fails, the answer is 502 and nothing else happens.
4. **Record it.** One transaction locks the listing row and repeats every check from step 2, then inserts the row at the end of the photo order. The answer is **201** with the listing's photos.
5. **Undo on failure.** If step 4 fails for any reason (the listing was cancelled meanwhile, the limit was reached by a parallel upload, the same picture won a race, or a database error), the file from step 3 is deleted again.

**Result:**

- A row always has its file.
- A failed, cancelled or abandoned upload leaves no row.
- There are never duplicate rows.

The only remaining gap is a server crash between steps 3 and 5, which can leave a file with no row. Nobody can see it (it has no row), and the orphan sweep removes it.

**Deleting a photo:**

1. A transaction locks the listing, deletes the row and compacts the order.
2. Then the backend deletes the file.
3. If that delete fails, the photo is already gone from the listing, and the sweep removes the file later.

**Cancelling a listing** keeps its photos as history. Photo changes on a cancelled listing get 409.

**Editing a listing** (`PATCH`) never touches photos.

## Limits

| Limit | Value | Where it is enforced |
|---|---|---|
| Types | JPEG, PNG, WebP | Backend (bytes), DB CHECK, bucket `allowed_mime_types` |
| Size | 5 MB after metadata removal | Backend, DB CHECK, bucket `file_size_limit` |
| Photos per listing | 6 | Backend, under the listing row lock |
| Duplicates | Same sha256 at most once per listing | Backend and `ux_listing_media_listing_sha256` |

The frontend shrinks large phone photos before upload: longest side 1600 px, JPEG quality 0.85. The browser applies the camera rotation while doing this. HEIC photos are converted when the browser can open them.

## Backend configuration (environment variables)

| Name | Example | Notes |
|---|---|---|
| `SUPABASE_URL` | `https://<project-ref>.supabase.co` | Must be https |
| `SUPABASE_SERVICE_ROLE_KEY` | *(secret)* | Backend only. Never in the frontend, `VITE_*` or git |
| `LISTING_PHOTOS_BUCKET` | `listing-photos` | Optional; this is the default |

If `SUPABASE_URL` or the key is missing:

- the upload-policy endpoint returns `enabled: false`;
- uploads answer **503** *"Photo upload is not available yet."*;
- listings, editing and the marketplace all keep working.

`backend/.env` currently has neither variable (checked by name only), so **uploads are off until they are set.**

## Manual Supabase steps (dashboard)

1. **Project Settings → API:** copy the Project URL and the `service_role` key into the backend environment: `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` in `backend/.env` locally, and in the hosting provider's secret settings in production.
2. **Storage → New bucket:**
   - name `listing-photos`
   - **Public bucket: on**
   - file size limit 5 MB
   - allowed MIME types `image/jpeg, image/png, image/webp`

   Or run `python scripts/setup_photo_bucket.py`. It is check-only and prints what it would do; add `--apply` to create or fix the bucket. It prints no secrets.
3. **Storage → Policies:** add **no** policies on `storage.objects` for this bucket. Public read comes from the bucket's public flag; writes come only from the service role.
4. Apply Migration 003 first (see [MIGRATION_003.md](MIGRATION_003.md)), then deploy the backend.
5. Optional, for example weekly: run `python scripts/sweep_orphan_photos.py`. It reports only by default; `--apply` deletes orphan files older than 2 hours. It only reads the database and never deletes rows.

Neither script has been run against Supabase.

## Endpoints

All of these are farmer-only (role checked from the database), and only for the farmer's own listing: another farmer's listing returns 404.

| Method and path | Purpose | Answers |
|---|---|---|
| `GET /api/farmer/listings/{id}/photos` | Photos in display order | 200, 404 |
| `GET /api/farmer/listings/{id}/photos/upload-policy` | Upload authorization: may the caller add a photo now, and what is accepted | 200, 404 |
| `POST /api/farmer/listings/{id}/photos` | Upload one photo (multipart field `file`) | 201 new, 200 duplicate, 409, 411, 413, 415, 422, 502, 503 |
| `DELETE /api/farmer/listings/{id}/photos/{media_id}` | Remove a photo | 200, 404, 409 |
| `PUT /api/farmer/listings/{id}/photos/order` | `{"media_ids": [...]}`, every photo once; the first becomes the cover | 200, 404, 409, 422 |

Buyers read photos through `GET /api/listings/{id}` (`photos`, in order) and `GET /api/listings` (`photo_url`, the cover).
