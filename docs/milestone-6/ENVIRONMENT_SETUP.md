# Environment setup (Milestone 6)

Every Milestone 6 variable is **optional**. With none set, the app works: road routes are reported as unavailable, imagery comes from Esri World Imagery, and aggregations are cached for 60 s. No new secret is needed, and none may be put in the frontend.

## Backend (`backend/.env`, see `backend/.env.example`)

| Variable | Default | Meaning |
|---|---|---|
| `ROUTING_OSRM_URL` | unset (no routes) | Base URL of an OSRM-compatible server, e.g. `https://osrm.example.org`. Only http(s) URLs are accepted. The backend calls `/route/v1/driving/{lng},{lat};{lng},{lat}`. Do not use the public demo server in production. |
| `ROUTING_TIMEOUT_SECONDS` | `4` | Timeout per routing request, clamped to 1–15 s. On a timeout the route is "unavailable". |
| `INTELLIGENCE_CACHE_SECONDS` | `60` | In-memory cache for intelligence aggregations, per API worker. `0` disables it. |

Existing variables (`DATABASE_URL`, `FIREBASE_PROJECT_ID`, …) are unchanged.

### Running OSRM (optional)

1. Download Bangladesh OpenStreetMap data (for example the Geofabrik `bangladesh-latest.osm.pbf`; the data is ODbL, so attribute OpenStreetMap).
2. Run `osrm-extract`, `osrm-partition` and `osrm-customize` with the car profile, then `osrm-routed --algorithm mld`. The official `osrm/osrm-backend` Docker image does this.
3. Set `ROUTING_OSRM_URL` to its address, reachable from the API server only. The browser never calls it.

## Frontend (`frontend/.env.local`, see `frontend/.env.example`)

| Variable | Default | Meaning |
|---|---|---|
| `VITE_SATELLITE_TILE_URL` | Esri World Imagery | Public XYZ template with `{z}`, `{x}`, `{y}`. Only `https://` is accepted, or `http://localhost` in development. Never include an API key: put a proxy in front of providers that need one. |
| `VITE_SATELLITE_ATTRIBUTION` | Esri's attribution | The attribution text that provider requires. |

`VITE_*` values are compiled into the public JavaScript bundle. Treat them as public.

## Static files

`frontend/public/geo/` (about 5.5 MB in 130 files; upazila and union files are loaded per district) is served by Vite or Vercel like any other static asset. To regenerate it, see `frontend/public/geo/README.md`.

## Browser permissions

- Drivers' browsers ask for **location** permission when they start sharing.
- Buyers' browsers ask only if they tap **Use my current location** when choosing a delivery point.
- Geolocation needs HTTPS, or `localhost` in development.
