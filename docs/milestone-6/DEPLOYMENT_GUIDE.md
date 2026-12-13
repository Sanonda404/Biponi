# Deployment guide (Milestone 6)

**Order matters.** Milestone 6 is built on Milestone 5 (branch `feat/milestone-5-driver-delivery`, migration 004). Deploy Milestone 5 first: merge it, apply 004 and check it. Then deploy this milestone.

## 1. Database

Run this once per environment, on staging first. Never use these steps to seed data.

1. **Back up.** Take a Supabase backup (Dashboard → Database → Backups), or a `pg_dump` of `public`.
2. **Preflight.** Run `backend/migrations/005_preflight_checks.sql` in the SQL editor. It is read-only. Every result must match the value noted next to its query; for example, query 1 returns one row, because 004 must be present.
3. **Apply.** Run `backend/migrations/005_agricultural_intelligence_and_tracking.sql`, either in the SQL editor or with:
   `psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f backend/migrations/005_agricultural_intelligence_and_tracking.sql`.
   It runs in one transaction, so it either applies completely or not at all. Re-running it is harmless.
4. **Verify.**
   - The four new tables exist and are empty: `agri_data_sources`, `historical_crop_production`, `delivery_tracking`, `driver_location_pings`.
   - The five new indexes exist (`\di ix_listings_crop_status` …).
   - In Table editor → each new table, RLS shows **enabled**. Add **no** policies; only the backend reads these tables.
5. **Rollback (only if needed).** Run `005_agricultural_intelligence_and_tracking_rollback.sql`. It drops only 005's objects, **including any imported statistics and tracking state**.

### Historical statistics (optional, later)

Import only a verified official dataset, with a dry run first, as described in [HISTORICAL_DATA_SOURCES.md](HISTORICAL_DATA_SOURCES.md):

```sh
cd backend
python -m scripts.import_historical_production --csv <file.csv> --metadata <file.json>                                    # dry run
python -m scripts.import_historical_production --csv <file.csv> --metadata <file.json> --apply --confirm-host <db host>   # import
```

Then restart the API, or wait for `INTELLIGENCE_CACHE_SECONDS`.

## 2. Backend

1. Deploy the code. There are no new Python dependencies.
2. Optionally set `ROUTING_OSRM_URL`, `ROUTING_TIMEOUT_SECONDS` and `INTELLIGENCE_CACHE_SECONDS` ([ENVIRONMENT_SETUP.md](ENVIRONMENT_SETUP.md)).
3. Check with a real token. `GET /api/intelligence/hierarchy` should return 8 divisions and 64 districts, and `GET /docs` should list the 15 new operations.

## 3. Frontend

1. There are no new npm dependencies. `package.json` and the lock file are unchanged.
2. Optionally set `VITE_SATELLITE_TILE_URL` and `VITE_SATELLITE_ATTRIBUTION`, then build. Keep `VITE_API_BASE_URL` as before.
3. Make sure `public/geo/` is deployed with the build. Vite copies it into `dist/geo/`, and Vercel serves it as a static asset. Its files can be cached for a long time; they change only when the boundary build script is re-run.
4. Smoke test:
   - `/agricultural-intelligence` loads the map.
   - `/crop-map` redirects to it.
   - The theme toggle persists across a reload.
   - On HTTPS, a driver's browser asks for location permission when they start sharing.

## Files in this milestone

### Backend: new

- `migrations/005_agricultural_intelligence_and_tracking.sql`, `…_rollback.sql`, `005_preflight_checks.sql`
- `src/schemas/intelligence.py`, `src/schemas/tracking.py`
- `src/services/intelligence_services.py`, `historical_import.py`, `tracking_services.py`, `routing_services.py`
- `src/routers/intelligence_router.py`, `tracking_router.py`
- `scripts/import_historical_production.py`
- `tests/test_migration_005.py`, `test_intelligence_postgres.py`, `test_tracking_postgres.py`, `test_routing_rules.py`

### Backend: modified

- `src/main.py`: two routers registered
- `src/models/models.py`: 4 models
- `src/services/listing_services.py`: optional `crop_id` filter
- `src/services/delivery_services.py`: stops tracking at 100 %
- `src/services/transport_services.py`: stops tracking on cancel
- `tests/pg_support.py`: applies 005
- `.env.example`

### Frontend: new

- `public/geo/**`: boundary data and README
- `scripts/build_geo_boundaries.py`
- `src/pages/AgriculturalIntelligencePage.tsx`
- `src/components/intelligence/*`: `GeoMap`, `MapParts`, `PlaceSearch`, `CropSelector`, `AreaStats`, `DistrictRanking`, `HistoricalPanel`, `LocalListings`, `PageLoading`
- `src/components/transport/LiveTracking.tsx`, `DeliveryPointPicker.tsx`
- `src/components/theme-provider.tsx`
- `src/hooks/use-geo-layer.ts`, `use-location-sharing.ts`, `use-theme.ts`
- `src/lib/intelligence-{types,api,format}.ts`, `geo-boundaries.ts`, `map-config.ts`, `theme.ts`, `tracking-{types,api,format}.ts`, `translations-intelligence.json`
- `tests/intelligence.test.ts`

### Frontend: modified

- `index.html`: applies the theme before the first paint
- `src/App.tsx`: theme provider, toasts, new route, `/crop-map` redirect
- `src/styles.css`: green dark palette, Bangla font fallback, map and motion styles
- `src/vite-env.d.ts`
- `src/lib/language.ts`: registers the new translations
- `src/lib/crops.ts`: ZWJ/ZWNJ-insensitive search
- `src/components/language-context.tsx`: remembers the language
- `MarketPlaceHeader.tsx`: Crop intelligence link and theme toggle
- `farmer/dashboard/DashboardNavbar.tsx`: theme toggle only
- `buyer/BuyerTradeActions.tsx`: "Make an offer" from a card opens the offer form
- `transport/TransportJobView.tsx`: live tracking while the delivery is active
- `transport/OrderTransportSection.tsx`: delivery point
- `marketplace/DriverView.tsx`, `trade/TradeBits.tsx`: dark-mode colours
- `.env.example`

### Docs

- `docs/milestone-6/*` (12 files)
