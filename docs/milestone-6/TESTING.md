# Testing (Milestone 6)

## Automated

### Backend

Run from `backend/`.

```sh
# no database needed (PostgreSQL tests are skipped)
python -m pytest -q
# against a THROWAWAY PostgreSQL (never Supabase); runs every migration 000-005 into it
BIPONI_PG_TEST_URL=postgresql://postgres@127.0.0.1:54329/biponi_it python -m pytest -q
```

| File | Tests | What it covers |
|---|---|---|
| `tests/test_migration_005.py` | 5 | Applies 005 over 004 with data and keeps rows; idempotent; constraints; read-only preflight; rollback to 004, then reapply |
| `tests/test_intelligence_postgres.py` | 13 | Overview counts; kg and pieces never mixed; cancelled, expired, inactive and sample listings/orders excluded; area levels and the union-needs-parent rule; Top 5 for every metric; historical import → traceable output; seasonal summing; Bangla/English place search (precomposed, decomposed, with ZWNJ); hierarchy; local listings reuse the marketplace rules; roles and auth; cache behaviour; CSV validator rejects bad files |
| `tests/test_tracking_postgres.py` | 12 | Full lifecycle on a real assigned delivery: consent required → start (notifications) → ping → 429 and Retry-After → buyer and farmer see the position and trail → pause blocks pings → resume → 25/50/75/100 % → tracking stopped "delivered", trail deleted, later pings 409. Plus: only the parties see positions (other buyer or driver 404, no token 401, non-drivers 403); no coordinates in other drivers' job views or the public listings; position validation; tracking needs an assigned delivery; stop deletes the trail and restart needs new consent; cancelling stops tracking; trail cap; delivery point (buyer only, farmer read-only, strangers 404, assigned driver sees it, bidders see only the area, locked after delivery); routes only from the routing service (mocked) and never without an exact destination |
| `tests/test_routing_rules.py` | 13 | No route when unconfigured or given a non-http URL; parsing, caching, timeout clamping; every failure mode becomes "unavailable", never a guessed route; geometry thinning keeps both ends |

All earlier suites run unchanged on the 005 schema: `test_postgres_integration.py` compares the models with the migrated database, and the transport and trade suites now also exercise the tracking hooks in delivery and cancellation.

**Results on 2026-12-13:**

- without PostgreSQL: **202 passed, 252 skipped**
- with a temporary PostgreSQL 18 cluster: **454 passed, 0 failed**

### Frontend

Run from `frontend/`.

```sh
npm test          # node --test tests/
npx tsc -b
npm run build
npx eslint .
```

`tests/intelligence.test.ts` has 25 tests:

- **Units and scales:** kg and pieces are never mixed; colour scale classes and legend; Bangla digit formatting.
- **Boundaries:** names match database places, with aliases, and duplicates are never guessed. The bundled files are complete: 64 districts with ids 1–64, 8 divisions, 544 upazilas, 5,160 unions, and every coordinate is inside Bangladesh.
- **Navigation and state:** selection drill-down and breadcrumbs; URL state round-trip, with bad values falling back to defaults; place-search result → selection.
- **Search and settings:** Bangla crop search (ZWNJ, NFD); satellite tile template safety and the Esri fallback; theme persistence with storage that throws; the theme toggle.
- **Translations:** every Milestone 6 string has Bangla.
- **Rendering:**
  - crop selector, summary cards (units, exclusions), Top 5 (ranks, units, the missing-historical message)
  - historical panel (never shows figures without a source, cites its source)
  - legend (units, period, sources, "imagery does not identify crops")
  - breadcrumbs and switches as buttons and radios; area list; info panel; listing cards (both crop names; offers only for buyers)
- **Tracking rules:** send at most every 15 s or after 50 m, only inside Bangladesh, never while blocked; route text only from the routing service.
- **Tracking screens:** buyers and farmers get no controls; the driver must start sharing explicitly; the indicator shows while sharing.
- **Routing:** the route is registered and `/crop-map` redirects.

**Results:**

- `npm test`: **150 passed, 0 failed** (125 earlier tests + 25 new)
- `tsc -b`: no errors
- `npm run build`: succeeds. The intelligence page is its own lazy chunk (≈485 kB, 142 kB gzipped, mostly recharts). The main bundle's size warning predates this milestone.
- ESLint: **12 errors, all pre-existing** (11 `react-refresh/only-export-components` in shadcn/ui and older files, 1 `no-explicit-any` in `LoginPage`); **0 new**.

## Manual checks

Use a development or staging backend with migration 005 applied, never production.

### Agricultural intelligence

1. Sign in as a buyer and open **Crop intelligence** in the header. Also open the old `/crop-map` URL; it should redirect to the new page.
2. Choose a crop by typing Bangla (for example আলু), then filter by category.
3. Change the unit between kg and pieces. No figure should combine both units.
4. Click a district, an upazila, and then a union. Check the breadcrumbs, the outline, and that the info panel shows the area's names in both languages.
5. Search for "Bogura", then "বগুড়া", then a union name.
6. Switch between **Crop availability**, **Confirmed trades** and **Combined**. Check the legend's units and period.
7. Open the **Satellite map** and switch between **Exploration** and the two overlays. Check the attribution and the "does not identify crops" note.
8. Rank the Top 5 by each measure. **Official production** should say the statistics have not been imported.
9. Under the map, open a listing card and choose **Make an offer**. The offer form should open on the listing page. Send an offer, then check that the negotiation appears.
10. Sign in as a farmer: the page has no buying actions. Sign in as a driver: the page shows analysis only.
11. Toggle **Dark mode**, reload, and set the theme to **System**. Switch to বাংলা and check that nothing is clipped. Try a phone-width screen.

### Live tracking

You need a real test delivery: an order, a transport request, a driver's offer, then acceptance.

1. As the buyer, open the order and set the **Delivery point** (map click plus an address). As the farmer, check that it shows read-only.
2. As the assigned driver, open the job. Press **Start sharing**, read the consent dialog, agree, and allow location in the browser.
3. As the buyer and as the farmer, open the job. Within about 10 s the driver's position appears with **Live**, together with the trail and the last update time.
4. As an unassigned driver, try `/transport/<job>`. It should be refused, with no coordinates.
5. As the driver, **Pause**. Buyers see the position age grow, and the badge changes after 1 minute.
6. As the driver, **Resume**, then report 25 → 100 %. Sharing stops on its own, the trail is gone, and the status says "Location sharing ended".
7. With `ROUTING_OSRM_URL` set: a purple road route with km and ETA appears. Without it: "No road route available", and no line is drawn.
