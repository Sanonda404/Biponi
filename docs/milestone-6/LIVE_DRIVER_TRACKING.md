# Live driver tracking

Code:

- **Backend:** `backend/src/services/tracking_services.py`, `routing_services.py`, `routers/tracking_router.py`, `schemas/tracking.py`
- **Frontend:** `components/transport/LiveTracking.tsx`, `DeliveryPointPicker.tsx`, `hooks/use-location-sharing.ts`, `lib/tracking-*.ts`

## Who can do what

| Action | Assigned driver | Order's buyer | Order's farmer | Other driver / buyer / farmer / public |
|---|---|---|---|---|
| Start, pause, resume or stop sharing | ✔ (delivery `assigned` or `in_progress`) | ✘ 403 | ✘ 403 | ✘ 404 / 401 |
| Send a position | ✔ (sharing `active`) | ✘ 403 | ✘ 403 | ✘ 404 / 401 |
| See position, trail and route | ✔ | ✔ | ✔ | ✘ 404 / 401 |
| Set the delivery point | ✘ | ✔ (order confirmed, awaiting a driver or in transit) | ✘ 403 | ✘ 404 |
| See the delivery point | ✔ once assigned | ✔ | ✔ | ✘ 404 |

Identity and role come from the verified Firebase token only; the browser never sends user ids. A delivery that isn't yours returns 404, so outsiders cannot tell whether it exists.

## Lifecycle

1. **Assignment.** The farmer or buyer accepts a driver's offer (Milestone 5), and the job becomes `assigned`.
2. **Start.** On the job page the driver presses **Start sharing**. A consent dialog explains who sees the position, how often it is sent, how to stop, and that the trail is deleted afterwards. `POST …/tracking/start` requires `{"consent": true}` and records `consent_at`. The buyer and farmer get a notification ("Live location sharing started").
3. **Sharing.** The browser's `watchPosition` runs **only while sharing is active and the page is open**. A position is sent at most every 15 s, or sooner after moving 50 m. The server limit is one every 5 s per delivery: faster calls get 429 with `Retry-After`, and the client backs off. Positions outside Bangladesh, or with accuracy worse than 1 km, are not sent. The server re-validates the Bangladesh bounds and accuracy (≤ 5,000 m).
4. **Pause and resume.** Pings are refused (409) while paused. The last position stays visible, marked by its age.
5. **Stop.** The driver can stop at any time. Sharing also stops **automatically** when the delivery reaches 100 % (reason `delivered`) or the job is cancelled by anyone, including when its order is cancelled (reason `cancelled`). The ping trail and the last position are **deleted** when sharing stops; after that, pings and restarts are refused (409). Only the Milestone 5 milestone updates remain.
6. **Restart.** A driver who stopped early can start again on the same active delivery, with fresh consent.

Even with a stale `delivery_tracking` row, the view never shows a finished delivery as being tracked.

## What buyers and farmers see

The view polls `GET …/tracking` every 10 s while the page is visible. It shows:

- the driver's last position, with an accuracy circle above 30 m
- the trail: up to 60 points shown, 200 kept while sharing
- pickup and destination (exact points, or "area" circles when no exact point may be shown)
- the delivery progress bar
- the sharing state and the time of the last update
- a freshness badge: **Live** (≤ 60 s), **A few minutes old** (≤ 5 min), **Not updated recently**
- the route

## Routes and ETA

- **When a route is shown.** A route needs an exact destination (the buyer's delivery point) and `ROUTING_OSRM_URL`. The route starts from the driver's position if it is live or recent, otherwise from the pickup.
- **Distance and ETA.** They come from the routing server: `distance_km`, and `duration_min` rounded **up**. Geometry is limited to 400 points.
- **No route.** Otherwise the response says `available: false` with a reason ("No road-routing service is configured.", "The road-routing service did not return a route.", "The exact delivery point is not set yet."). The screen then says "No road route available" and "A straight line is not a road route, so none is drawn." The Milestone 5 map (used before and after the live phase) still draws its dashed line, explicitly labelled "Straight line, not a road route".
- **What the provider receives.** Only coordinates, never names or ids. Results are cached per ~100 m cell pair for 5 minutes (30 s after a failure), so polling clients do not flood the provider.
- **The public OSRM demo server** is not suitable for production. Host OSRM yourself (with Bangladesh OpenStreetMap data) or use a provider whose terms allow this use.

## Delivery point

On the order page, the buyer clicks the map or uses **Use my current location** (an explicit tap, with the browser permission prompt), writes a 5–300 character address, and saves it with `PUT /api/orders/{id}/delivery-location`.

- It is stored in the existing `orders.delivery_location` and `orders.delivery_address`.
- The farmer and the assigned driver see it. Prospective drivers see only the union "area" point, as in Milestone 5.
- It is locked once the order is delivered, completed, cancelled or disputed.
- The app never invents coordinates. With no point set, the destination stays an area and no route is drawn.

## Honest limits of browser GPS

A web page cannot track in the background:

- Phones usually stop reporting when the browser is minimised or the screen locks.
- iOS Safari stops immediately; Android Chrome stops after a short time.

The driver's panel tells drivers to keep the page open, and buyers and farmers see the position age grow to "Not updated recently" when updates stop. True background tracking would need a native app; see [KNOWN_LIMITATIONS.md](KNOWN_LIMITATIONS.md).

## Privacy and retention

- Precise positions exist only for active deliveries. They are deleted when sharing stops, and at most 200 are kept while sharing.
- `delivery_tracking` keeps only the sharing state and timestamps (consent, start, pause, stop and the reason), not positions, after stopping.
- GPS never appears in public listing APIs, job lists or the transport job detail for outsiders. Tests check this.
- The `driver_profiles.current_location` from Milestone 5 (the driver's own availability position) is unchanged and is not exposed by these endpoints.
- All new tables have row-level security enabled, with no policies. They are reachable only through the backend's database role, never through Supabase's public API.
