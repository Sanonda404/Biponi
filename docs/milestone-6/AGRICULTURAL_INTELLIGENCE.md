# Agricultural intelligence: rules and calculations

Code: `backend/src/services/intelligence_services.py` (rules in the module docstring), `backend/src/routers/intelligence_router.py`, `frontend/src/pages/AgriculturalIntelligencePage.tsx`.

The route is `/agricultural-intelligence`. It is open to registered buyers, farmers and drivers; listing cards are shown to buyers and farmers. Links: "Crop intelligence" in the buyer/driver header. The farmer navbar's existing "ফসল মানচিত্র" button and the old `/crop-map` URL redirect here.

## Crop selection

- **Catalogue:** the existing catalogue only (`GET /api/crops`, `lib/crops.ts`). There is no second catalogue, crop ids are unchanged, and nothing is seeded.
- **Display:** names in the current language, with the other language beside them.
- **Search:** English or Bangla. Text is normalised with Unicode NFC and zero-width joiners are removed, so য়/ড়/ঢ় match whether they are typed precomposed or decomposed.
- **Filters:** category chips, and "All crops", which aggregates every crop (still per unit).

## Availability: "Available now"

A listing counts when a buyer could act on it now. This is the same rule as the marketplace (`listing_services.available_condition`):

- `status = 'active'`, **and**
- `available_qty_kg > 0`, **and**
- `expires_at` is null or in the future.

Cancelled, expired, sold, reserved and empty listings are excluded.

- `available_qty_kg` is summed **per selling unit** (`kg` or `piece`). Kilograms and pieces are **never added together**. The page has a unit switch, and the other unit's total is shown separately.
- Each figure comes with its number of listings and number of distinct farmers, per unit.
- The location is the listing's union, then upazila, district and division. Listings without a union are counted in the national totals as "listings without a location", and are never placed on the map.

## Trades

- **Counted:** orders whose status is not `cancelled`, excluding sample orders. One row per order, with no joins that could repeat it, so nothing is double-counted.
- **Categories:**
  - in progress = `confirmed`, `awaiting_driver`, `in_transit`
  - completed = `delivered`, `completed`
  - disputed = `disputed`
- **Cancelled orders** are only counted ("Cancelled orders (not counted)"), never summed.
- **Quantities:** `orders.quantity_kg`, summed per the listing's selling unit.
- **Place:** the listing's location, i.e. where the crop came from.
- **Period** (`window`): 30, 90 or 365 days, or all time, filtered on `orders.confirmed_at`.

## Top 5 districts

`GET /api/intelligence/rankings?metric=…`

| Metric | Value | Unit |
|---|---|---|
| `availability` | Quantity available now | kg or pieces (choose one) |
| `trade_quantity` | Quantity in non-cancelled orders in the period | kg or pieces |
| `trade_count` | Number of non-cancelled orders in the period | orders |
| `historical` | Imported official production for the latest (or chosen) period | tonnes |

- Only values above zero are ranked. Ties are broken by district id.
- `available: false` means there is nothing to rank. For `historical`, that means no dataset has been imported.
- Each row shows its rank, the name in both languages, the value and the unit, and a bar relative to the leader.
- Clicking a row selects that district on the map.

## Official statistics

See [HISTORICAL_DATA_SOURCES.md](HISTORICAL_DATA_SOURCES.md).

- Shown only after a verified dataset has been imported. Until then the panel says "Not available yet" and explains why. Nothing is estimated.
- When several sources cover a crop and period, the most recently published one is used.
- Annual rows (`season = 'all'`) are used when present; otherwise the seasonal rows are summed.

## Local listings (the purchase flow)

`GET /api/intelligence/listings` calls the marketplace's own `search_listings`, with a new optional `crop_id` filter plus district, upazila and union, so the cards and rules match `/api/listings`. There is no second marketplace.

- **Each card:** photo, crop name in both languages, farmer (with a verified badge), quantity and unit, price per unit, location, harvest or listing date, and status.
- **Buyers** get "View details" and "Make an offer". The offer button opens the existing offer form on the listing page; from there the existing negotiation → order flow continues.
- **Farmers** see the cards without buying actions.
- **Drivers** see the analysis but not the listings.
- **Controls:** sort (newest, price ascending or descending), pagination of 8 per page, and loading, empty and error states.
- **Scope:** a division alone does not filter listings (listing filters go from district down), and the page says so.

## Visualisations

Every visualisation shows its legend or units, its period, and its source:

- **Map legends:** colour classes with the unit, the trade period, the data source and the boundary source.
- **Summary cards:** the unit, the period, and an "Updated" time.
- **Ranking:** measure, unit, period, source and update time.
- **Official statistics chart (recharts):** tonnes per district (top 10), the period, the season, and the full source citation with a link.

## Caching and invalidation

- **Server:** aggregations are cached in memory for `INTELLIGENCE_CACHE_SECONDS` (default 60; `0` disables), keyed by every parameter. A new listing or order therefore shows up within a minute; there is no write-side invalidation.
- **Import:** a historical import is a separate process, so restart the API or wait for the TTL. `intelligence_services.clear_cache()` exists for tests and admin tooling.
- **Browser:** boundary files are cached per session, and the crop catalogue is loaded once per page load.
