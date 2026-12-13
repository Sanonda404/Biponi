# Known limitations (Milestone 6)

## Data

- **No 2025 official statistics are imported.** The pipeline, validation, storage and display are complete, but a verified BBS or DAE district table for 2025 has to be exported from the publication and imported by an administrator ([HISTORICAL_DATA_SOURCES.md](HISTORICAL_DATA_SOURCES.md)). Until then, every historical view says "Not available yet".
- Historical statistics are **district-level only**. National, upazila and union official figures are not supported.
- **Trades are placed where the crop came from** (the listing's union), not at the buyer's location.
- **Listings without a union** count in the national totals but cannot appear on the map. The page shows how many there are.

## Boundaries

- geoBoundaries has no BBS geocodes. Upazila and union polygons are linked to database places **by English name within their parent**, so spelling differences leave some polygons unlinked (grey, dashed, no figures). Database places without a polygon still appear in the area list. The database has 495 upazilas and the boundary set has 544, because the boundaries split city corporations and thanas.
- The boundaries are simplified (≈130–650 m tolerance) for display. They are not for surveying.
- The boundaries date from 2020 (ADM2–4). Administrative changes after that are not reflected.

## Satellite imagery

- The default Esri World Imagery has no service-level guarantee for this app. Its terms must be checked for production traffic, or another provider configured.
- **Imagery is not analysed.** It is a visual base layer only; no crop detection or classification exists.

## Live tracking

- **Browser GPS stops in the background.** A web page cannot track while minimised or while the phone is locked (iOS stops immediately; Android shortly after). The driver must keep the job page open. Buyers see the update age grow when this happens. Continuous background tracking would need a native or PWA wrapper with background location permission.
- **Updates come by polling every 10 s**, not by push. The worst-case delay is about 10 s, plus the driver's send interval of up to 15 s.
- **Road routes need a self-hosted or licensed OSRM server.** With none configured there is no route or ETA. ETAs come from OSRM's road model and do not include live traffic.
- **The send rate limit is per delivery** (one position every 5 s), held in the database. There is no global per-user or IP rate limiter in front of the API; add one at the proxy or load balancer if needed.

## Caching and scale

- **The aggregation cache is per process and in memory.** With several API workers, each has its own copy for up to 60 s. Nothing is invalidated when data is written; the TTL is the only freshness bound.
- **Aggregations run on demand.** At current sizes they take milliseconds, with the new indexes. Very large tables would need materialised views or background aggregation.
- **The page loads boundary files per level.** On slow connections, the first district view (≈56 kB gzipped) takes a moment, and a loading state is shown.

## UI

- Dark mode applies to every page through the theme tokens. A few older components still use fixed light colours, though Milestone 6 fixed the ones found in shared and driver views. The old `/crop-map` components remain in the repository, unrouted.
- **The intelligence page bundle** is ≈142 kB gzipped, mostly the recharts chart library. It is loaded only when the page is opened.
- **Accessibility:** areas can be chosen with the keyboard through the area list. The Leaflet polygons themselves are pointer-only.
