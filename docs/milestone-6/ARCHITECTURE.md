# Milestone 6: architecture

This milestone adds three things on top of Milestone 5 (driver management, transport and delivery):

1. **Agricultural intelligence.** A new page at `/agricultural-intelligence`. It has an administrative map and a satellite map, crop analysis, the Top 5 districts, official statistics, and the local marketplace listings.
2. **Live driver tracking.** The assigned driver shares their position with consent. The buyer and farmer see it, with a road route when a routing server is configured. The buyer chooses an exact delivery point.
3. **Site-wide UI work.** Light, dark and system themes, Bangla/English for every new string, and a few fixes for dark mode and mobile.

```
Browser (React 19 + Vite)                                   FastAPI (SQLAlchemy 2)                PostgreSQL 17 (Supabase)
──────────────────────────────                              ─────────────────────                 ────────────────────────
/agricultural-intelligence                                  /api/intelligence/*                   listings, orders (existing)
  CropSelector ── GET /api/crops (existing catalogue)        intelligence_services                 divisions … unions (existing)
  GeoMap (Leaflet) ── /geo/*.json (static boundaries)          · aggregations per unit             agri_data_sources        (new)
           └── satellite tiles (VITE_SATELLITE_TILE_URL)       · in-process TTL cache              historical_crop_production (new)
  AnalyticsCards / AreaList / AreaInfoPanel ── /overview, /areas
  DistrictRanking ── /rankings                               historical_import (+ CLI) ───────────▶ (validated import only)
  HistoricalPanel ── /historical
  PlaceSearch ── /places        LocalListings ── /listings ─▶ listing_services.search_listings (same as /api/listings)

/transport/:jobId  LiveTracking (poll 10 s)                 /api/transport/jobs/{id}/tracking*    delivery_tracking        (new)
  TrackingControls ── navigator.geolocation (consent)         tracking_services                   driver_location_pings    (new)
  LiveTrackingMap  ── route geometry from the API             routing_services ── OSRM (optional)
/orders/:orderId   DeliveryPointPicker                       /api/orders/{id}/delivery-location   orders.delivery_location (existing)
```

## Decisions

| Topic | Decision | Why |
|---|---|---|
| Map library | Leaflet (already a dependency) for both maps and the delivery maps | No new packages. It is lazy-loaded with its CSS, so other pages don't pay for it. |
| Boundaries | Static, simplified GeoJSON in `frontend/public/geo/`, built from geoBoundaries (BBS/OCHA). Upazilas and unions are split per district. | These are authentic published boundaries; nothing is drawn by hand. Files are about 5–60 kB gzipped each and load per level. |
| Boundary to DB link | Districts carry the Biponi district id. Divisions, upazilas and unions are matched by English name within their parent, one-to-one only. | geoBoundaries has no BBS codes. A name that is ambiguous on either side stays unmatched (grey, dashed, listed) rather than guessed. |
| Satellite imagery | `VITE_SATELLITE_TILE_URL`, defaulting to Esri World Imagery (already used by the M5 delivery map) with attribution | No private keys in the browser. Imagery is a separate layer from the data, and every legend says it does not identify crops. |
| Live updates | Polling every 10 s (`useLiveResource`), only while the page is visible | The app uses Firebase auth against FastAPI, and Supabase Realtime would need Supabase auth or RLS policies for these tables. EventSource cannot send the bearer token. Polling is simple, cheap and works behind any proxy. |
| Road routes | Backend proxy to an OSRM-compatible server (`ROUTING_OSRM_URL`), cached for 5 min (30 s after a failure) | With nothing configured, the route is "unavailable" and gives a reason. A straight line is never presented as a route. Only coordinates go to the provider. |
| Caching | In-process TTL cache for intelligence aggregations (`INTELLIGENCE_CACHE_SECONDS`, default 60) | Exploring the map asks for the same aggregation repeatedly, and a minute of staleness is acceptable for a market overview. The cache is per worker. |
| Theme | `ThemeProvider` with light, dark or system, stored in `localStorage`; an inline script in `index.html` applies it before the first paint | No flash of the wrong theme, and no new dependency. |
| Old `/crop-map` | It redirects to `/agricultural-intelligence`. The old files stay in place but are no longer routed. | That page used mock listings and illustrative yields. Existing links (farmer navbar, hero) keep working. |

## Data flow on the intelligence page

1. Page state lives in the URL query (`crop`, `unit`, `window`, `map`, `view`, `overlay`, `top`, `division`, `district`, `upazila`, `union`, `rank`, `sort`, `page`). Links can be shared, and the back button walks back through the selections.
2. The displayed level follows the selection: Bangladesh → divisions or districts → the districts of a division → the upazilas of a district → the unions of an upazila.
3. For that level, `useGeoLayer` loads the boundary file and the database places (the hierarchy, or `/api/locations`), and pairs them.
4. `GET /api/intelligence/areas` returns availability per selling unit and trade counts for every area with data. The map colours the polygons, and the area list shows every database place, including places without a polygon.
5. Choosing an area updates the listings: `GET /api/intelligence/listings` uses the marketplace's own query.
6. From a listing, buyers go to the existing listing page. "Make an offer" opens the existing offer form, and from there the existing negotiation and order flow continues.

## Files

The full lists of created and modified files are in [DEPLOYMENT_GUIDE.md](DEPLOYMENT_GUIDE.md#files-in-this-milestone).
