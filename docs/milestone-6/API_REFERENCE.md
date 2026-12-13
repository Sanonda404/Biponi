# Milestone 6 API reference

All endpoints need `Authorization: Bearer <Firebase ID token>`. Role and identity come from the token only. Error bodies use FastAPI's `{"detail": "..."}` with a plain-language message, as in earlier milestones. Decimals are strings with two places.

## Agricultural intelligence: `/api/intelligence` (read-only)

Roles: buyer, farmer and driver for everything except `/listings` (buyer and farmer only). Other roles, or no token, get 403 / 401.

| Method and path | Parameters | Returns |
|---|---|---|
| `GET /overview` | `crop_id?`, `window` = `30`, `90`, `365` (default) or `all` | `OverviewOut`: availability per unit `{unit, quantity, listings, farmers}[]`; trades `{orders, active, completed, disputed, quantities[]}`; `cancelled_orders`; `unlocated_listings`; `districts_with_stock`; `historical_available`; `generated_at` |
| `GET /areas` | `level` = `division`, `district` (default), `upazila` or `union`; `parent_id?` (**required for `union`**, else 422); `crop_id?`; `window` | `AreaStatsOut`: `areas[]` with `area_id`, names in both languages, `parent_id`, `availability[]`, `trades`. Only areas with data are listed. |
| `GET /rankings` | `metric` = `availability`, `trade_quantity`, `trade_count` or `historical`; `unit` = `kg` or `piece`; `crop_id?`; `window`; `period?` (`YYYY` or `YYYY-YY`) | `RankingOut`: `rows[]` (≤ 5: `rank`, `district_id`, names, `value`, `unit`); `unit`; `period`; `available`; `generated_at` |
| `GET /historical` | `crop_id?`, `period?` | `HistoricalOut`: `available`, `periods[]`, `period`, `season`, `rows[]` (district, `production_tonnes`, `area_hectares`, `source_key`), `sources[]` (full citation) |
| `GET /places` | `q` (1–60 characters, English or Bangla, NFC-normalised, ZWJ/ZWNJ ignored) | `PlaceHit[]` (≤ 20): `level`, `id`, names, and parent ids and names; exact matches first, then prefix, then anywhere |
| `GET /hierarchy` | — | `{divisions[], districts[]}` with `parent_id` |
| `GET /listings` | `crop_id?`, `district_id?`, `upazila_id?`, `union_id?`, `sort` = `newest`, `price_asc` or `price_desc`; `page`; `page_size` (≤ marketplace maximum) | `ListingPage`: the same cards and rules as `GET /api/listings` |

Error codes: 422 for an unknown crop ("Crop not found…"), an invalid parameter, or `union` without `parent_id`.

## Live tracking: `/api/transport/jobs/{job_id}/tracking`

| Method and path | Who | Body | Success | Errors |
|---|---|---|---|---|
| `GET …/tracking` | buyer, farmer or assigned driver of the job | — | `TrackingOut` | 404 for anyone else |
| `POST …/tracking/start` | assigned driver | `{"consent": true}` | `TrackingOut` (`status: active`) | 422 without consent; 403 for a non-driver; 404 if not your job; 409 if the delivery is not `assigned` or `in_progress` |
| `POST …/tracking/pause` | assigned driver | — | `TrackingOut` (`paused`) | 409 if not active |
| `POST …/tracking/resume` | assigned driver | — | `TrackingOut` (`active`) | 409 if not paused |
| `POST …/tracking/stop` | assigned driver | — | `TrackingOut` (`stopped`, trail deleted) | 409 if not sharing |
| `POST …/tracking/location` | assigned driver | `{"lat", "lng", "accuracy_m"?}`; must be inside Bangladesh; `accuracy_m` ≤ 5000 | `PingAck {reported_at, next_report_after_seconds}` | 422 for a bad position; 409 if off, paused or ended; **429 + `Retry-After`** if sent again within 5 s |

`TrackingOut` contains:

- `job_id`, `job_status`, `progress_pct`, `my_relation`
- `status` (`off`, `active`, `paused` or `stopped`), `consent_at`, `started_at`, `paused_at`, `stopped_at`, `stop_reason` (`driver`, `delivered` or `cancelled`)
- `position {lat, lng, accuracy_m, reported_at}` or null (only while active or paused); `age_seconds`; `freshness` (`live`, `recent`, `stale` or `none`)
- `trail[]` (≤ 60 points)
- `pickup` and `destination` (`{lat, lng, precision: exact|area}`)
- `route {available, from_point, distance_km, duration_min, geometry[], provider, reason}`
- `can_share`, `poll_seconds` (10), `min_report_seconds` (5)

## Delivery point: `/api/orders/{order_id}/delivery-location`

| Method | Who | Body | Success | Errors |
|---|---|---|---|---|
| `GET` | the order's buyer or farmer; the driver of its active job | — | `{order_id, lat, lng, address, can_edit}` | 404 for anyone else |
| `PUT` | the order's buyer | `{"lat", "lng", "address"}`; inside Bangladesh; address of 5–300 characters after whitespace clean-up | the same shape | 403 for a farmer or driver; 404 for a stranger; 409 once the order is delivered, completed, cancelled or disputed; 422 for invalid input |

## Changed behaviour of existing endpoints

- `POST /api/transport/jobs/{id}/progress` with `100` also stops live sharing (reason `delivered`) and deletes the trail.
- Cancelling a transport job (`POST /api/transport/jobs/{id}/cancel`), or cancelling its order, also stops sharing (reason `cancelled`).
- `GET /api/transport/jobs/{id}`: the map's destination is the buyer's exact delivery point once one is set, for the buyer, the farmer and the assigned driver. Bidding drivers still see only the area.
- `listing_services.ListingFilters` has a new optional `crop_id`. `GET /api/listings` is unchanged.
