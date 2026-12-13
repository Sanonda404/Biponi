# Milestone 3: farmer-side integration guide

> **Milestone 4 update:** listings now have a `selling_unit` (kg or piece), a `description` and photos, and farmers can set their own location. Every amount below is in the listing's selling unit. See [../milestone-4/FARMER_INTEGRATION.md](../milestone-4/FARMER_INTEGRATION.md).

This guide is for whoever builds the farmer screens: the order dashboard, incoming offers, the negotiation screens, sample management and listing management. The backend, the shared API client, the types and the shared trade components already exist. Build the farmer screens on top of them. Do not add a second transaction system.

Everything below matches the code on branch `feat/milestone-3-transactions`. The backend tests run these endpoints against a real PostgreSQL database.

> **Before any of this works on Supabase**, migration `backend/migrations/002_trade_transactions.sql` has to be reviewed and run by the database owner. It has **not** been run on Supabase. Until it is, these endpoints fail there, because the columns, statuses and indexes they rely on don't exist yet.

---

## 1. What already exists for you

| Need | Use | File |
|---|---|---|
| Call any trade endpoint | `tradeApi.*` (one function per endpoint, with typed bodies and responses) | `frontend/src/lib/trade-api.ts` |
| Types | `ThreadDetail`, `Offer`, `Order`, `Sample`, `FarmerListing`, `TradeSummary`, … plus `TRADE_LIMITS` | `frontend/src/lib/trade-types.ts` |
| Labels, dates, money, validation | `statusInfo`, `eventText`, `formatDateTime`, `timeLeft`, `totalPreview`, `validateOfferTerms`, `validateCounterOffer`, `validateCancelReason`, `listParams` | `frontend/src/lib/trade-format.ts` |
| Example data for every object and state | `fixtureThreadFarmer`, `fixtureSampleFarmer`, `fixtureSummaryFarmer`, `fixtureFarmerListing`, … | `frontend/src/lib/trade-fixtures.ts` |
| A whole negotiation screen (offers, actions, chat) | `<ThreadView thread onChange onOrderCreated onConflict />` | `components/trade/ThreadView.tsx` |
| An order with cancel | `<OrderSummary order onChange onConflict />` | `components/trade/OrderSummary.tsx` |
| A sample request with approve/reject | `<SampleCard sample onChange onConflict />` | `components/trade/SampleCard.tsx` |
| Crop selection for the listing form (real `crop_id`, English/Bangla search, category chips, unit note) | `<CropPicker value={cropId} onChange={(crop) => setCropId(crop.crop_id)} />` | `components/trade/CropPicker.tsx`, `lib/crops.ts` |
| Dashboard counters | `<TradeSummaryStrip state role="farmer" />` | `components/trade/TradeSummaryStrip.tsx` |
| List rows | `<ThreadListItem thread />`, `<OrderListItem order />` | `components/trade/TradeListItems.tsx` |
| Page frame and status filter chips | `<TradePageFrame>`, `<StatusChips>` | `components/trade/TradePageFrame.tsx` |
| Data loading with polling | `useLiveResource(key, load, { pollMs })` | `hooks/use-live-resource.ts` |
| Route guard for farmer pages | `<FarmerOnly />` | `components/auth-guards.tsx` |
| Bangla for your own strings | `frontend/src/lib/translations-farmer.json` (your file; starts as `[]`) | |

**The shared components already work for farmers.** They read `my_role` and `permissions` from the server and show only the buttons the server allows. For example, `ThreadView` given `fixtureThreadFarmer` shows **Withdraw** and **End negotiation**, because the farmer made the pending offer. Given a thread where the buyer's offer is waiting, it shows **Accept / Counteroffer / Reject**. Never decide permissions in the UI.

### Pages you can reuse as they are
`/negotiations/:threadId` and `/orders/:orderId` sit inside `<TradeAccess />`, which admits both buyers and farmers. They work for farmers today. The backend returns only the caller's own records and answers **404** for anyone else's. Link straight to them:

```tsx
<Link to={`/negotiations/${thread.thread_id}`}>…</Link>
<Link to={`/orders/${order.order_id}`}>…</Link>
```

### Pages and links the farmer side still needs
`TradeSummaryStrip` with `role="farmer"` already links to these paths. Create them:

| Path | Content | Data |
|---|---|---|
| `/farmer/negotiations?status=open` | incoming offers and negotiations | `tradeApi.negotiations({ status, page })` |
| `/farmer/samples` | sample requests to answer | `tradeApi.samples({ status, page })` |
| `/farmer/orders` (suggested) | sales | `tradeApi.orders({ status, page })` |
| `/farmer/listings` (suggested) | my listings: create, edit, cancel | `tradeApi.myListings(...)` |

Mount them in `frontend/src/App.tsx` at the marked comment:

```tsx
{/* Farmer pages (farmer side): mount them here inside <Route element={<FarmerOnly />}>, under /farmer/... */}
<Route element={<FarmerOnly />}>
  <Route path="/farmer/negotiations" element={<FarmerNegotiationsPage />} />
  <Route path="/farmer/samples" element={<FarmerSamplesPage />} />
</Route>
```

Put new files under `components/farmer/` and `pages/farmer/`. Keep shared changes small and agree on them first.

### Translations
Add `[english, bangla]` pairs to `frontend/src/lib/translations-farmer.json`. It is loaded after the base and trade files, and **the first occurrence of a key wins**, so you cannot override an existing translation from there. Use `t("...")` with the exact English text. Server error messages and all shared trade texts are already translated in `translations-trade.json`.

---

## 2. Authentication and permissions

- Every request sends `Authorization: Bearer <Firebase ID token>`. `tradeApi` does this for you through `lib/api.ts`.
- The backend verifies the token and loads the user and role **from the database**. It never takes `farmer_id`, `buyer_id`, role or phone number from the request body. Sending them is rejected with 422, because request bodies forbid unknown fields.
- Roles:
  - **buyer-only**: start a negotiation, request a sample, `my-activity`.
  - **farmer-only**: approve or reject a sample, and all `/api/farmer/listings` endpoints.
  - **buyer or farmer**: everything else, limited to the caller's own threads, orders and samples.
  - **any registered user**: `GET /api/crops`.
  - A wrong role gets **403** "You do not have permission to perform this action."
- Someone else's record gets **404**, never 403, so record IDs can't be probed.
- Counterparty data is public profile only: `full_name`, `is_verified`, `avg_rating`. No phone numbers, user IDs or Firebase UIDs.
- The delivery address appears only on orders.

---

## 3. Endpoints

Base URL: `VITE_API_BASE_URL`. All money and quantities are **strings with two decimals** (`"24.50"`). Send them that way too. All timestamps are ISO 8601 with a time zone offset. Lists return `{ items, total, page, page_size, pages }`, with `page` from 1 to 10000 and `page_size` from 1 to 48 (default 12).

### Negotiations and offers

| Method and path | Who | Body | Returns |
|---|---|---|---|
| `POST /api/listings/{listing_id}/negotiations` | buyer | `{price_per_kg, quantity_kg, delivery_date?, delivery_terms?, message?}` | 201 `ThreadDetail` |
| `GET /api/negotiations?status=open\|agreed\|closed\|expired&listing_id=&page=&page_size=` | buyer, farmer | – | `Page<ThreadOut>`, latest activity first |
| `GET /api/negotiations/{thread_id}` | participant | – | `ThreadDetail` (with `offers`, oldest first) |
| `POST /api/negotiations/{thread_id}/offers` | participant | `{price_per_kg, quantity_kg, delivery_date?, delivery_terms?, parent_offer_id}` | 201 `ThreadDetail` |
| `POST /api/offers/{offer_id}/accept` | the participant who did **not** make it | – | `{order: OrderOut, thread: ThreadDetail}` |
| `POST /api/offers/{offer_id}/reject` | the participant who did not make it | optional `{reason}` | `ThreadDetail` |
| `POST /api/offers/{offer_id}/withdraw` | the participant who made it | – | `ThreadDetail` |
| `POST /api/negotiations/{thread_id}/close` | participant | optional `{reason}` | `ThreadDetail` |
| `GET /api/negotiations/{thread_id}/messages?before=<message_id>&limit=1..100` | participant | – | `{items (oldest to newest), has_more}`; default limit 50 |
| `POST /api/negotiations/{thread_id}/messages` | participant, thread open or agreed | `{body}` (1–1000 characters) | 201 `MessageOut` |
| `POST /api/negotiations/{thread_id}/read` | participant | – | 204; marks the other side's messages read |

`parent_offer_id` is the `latest_offer.offer_id` the caller was looking at, or `null` when the thread has no offers. If a newer offer exists, the server answers **409** "A newer offer exists. Refresh to see it." In that case reload the thread; `ThreadView` does this through `onConflict`.

### Orders

| Method and path | Who | Body | Returns |
|---|---|---|---|
| `GET /api/orders?status=confirmed\|awaiting_driver\|in_transit\|delivered\|completed\|cancelled\|disputed&page=` | buyer (purchases), farmer (sales) | – | `Page<OrderOut>`, newest first |
| `GET /api/orders/{order_id}` | buyer or farmer of the order | – | `OrderOut` |
| `POST /api/orders/{order_id}/cancel` | buyer or farmer of the order | `{reason}` (3–500 characters after trimming) | `OrderOut` |

### Samples

| Method and path | Who | Body | Returns |
|---|---|---|---|
| `POST /api/listings/{listing_id}/samples` | buyer | `{quantity_kg (0.10–5.00), note?}` | 201 `SampleOut` |
| `GET /api/samples?status=&listing_id=&page=` | buyer (mine), farmer (for my listings) | – | `Page<SampleOut>` |
| `GET /api/samples/{sample_id}` | buyer or farmer of the sample | – | `SampleOut` |
| `POST /api/samples/{sample_id}/approve` | farmer of the listing | – | `SampleOut` (`approved`) |
| `POST /api/samples/{sample_id}/reject` | farmer of the listing | – | `SampleOut` (`rejected`) |

Shipping, delivery and feedback for samples (`shipped`, `delivered`, `feedback`) have **no endpoints yet**. Those statuses exist in the database but cannot be reached through the API.

### Dashboard and listing activity

| Method and path | Who | Returns |
|---|---|---|
| `GET /api/trade/summary` | buyer, farmer | `{offers_awaiting_me, open_threads, unread_messages, active_orders, samples_awaiting_me}` |
| `GET /api/listings/{listing_id}/my-activity` | buyer | `{open_thread_id, outstanding_sample, orders[]}` |

### Farmer listings and crops

| Method and path | Who | Body | Returns |
|---|---|---|---|
| `GET /api/crops?q=&category=` | any registered user | – | `[{crop_id, name_en, name_bn, category, default_unit}]`, the database catalogue as stored. `q` matches the English or Bangla name; `category` is `vegetable`, `fruit`, `grain`, `pulse`, `spice` or `other` |
| `GET /api/farmer/listings?status=&page=&page_size=` | farmer | – | `Page<FarmerListing>`, own listings only |
| `POST /api/farmer/listings` | farmer | `{crop_id, quantity_kg, asking_price_per_kg, grade?, harvest_date?, available_from?, expires_at?, union_id?}` | 201 `FarmerListing` |
| `GET /api/farmer/listings/{listing_id}` | owner | – | `FarmerListing` |
| `PATCH /api/farmer/listings/{listing_id}` | owner | any of `{available_qty_kg, asking_price_per_kg, grade, harvest_date, available_from, expires_at, union_id}` | `FarmerListing` |
| `POST /api/farmer/listings/{listing_id}/cancel` | owner | optional `{reason}` | `FarmerListing` (`cancelled`) |

Listing rules:
- **Ownership.** `farmer_id` is always the caller. `union_id` defaults to the farmer's own union.
- **Timestamps.** `available_from` and `expires_at` must include a time zone offset.
- **Quantities.** `FarmerListing.committed_qty_kg` is the quantity in orders that are not cancelled. A PATCH sets `available_qty_kg`, the quantity **still for sale**, and the server recalculates the total as `committed + available`. This is why an edit can never take back stock that has already been ordered.
- **Status changes on edit:**
  - Setting `available_qty_kg` to `0` marks the listing `sold`. This is allowed only when some quantity is already ordered; with no orders it is refused (422 "The available quantity must be more than 0 kg."), so cancel the listing instead.
  - Adding stock to a `sold` listing, or moving the end date of an `expired` one into the future, makes it `active` again.
  - A `cancelled` listing cannot be edited (**409**).
- **Cancelling** is a soft cancel. It is idempotent: cancelling twice returns the same listing. In the same database transaction the server:
  - marks pending offers `cancelled`;
  - closes open negotiations, each with a `listing_cancelled` event in its history;
  - marks requested and approved samples `cancelled`.
  
  Confirmed orders stay as they are; cancel them one by one if needed. Nothing is deleted.
- **Crops** come only from the database catalogue (129 crops, ids 1–129 in production). Never hard-code crop ids or names; use `CropPicker` or `GET /api/crops`. A listing's crop cannot be changed after creation (PATCH rejects `crop_id`).
- **Units:** listings are stored and priced **per kg** (`quantity_kg`, `asking_price_per_kg`). 23 crops have `default_unit` `maund` (9) or `piece` (14); show it as information (the picker does), do not convert silently.
- **Not implemented:** photo upload for listings, and a free-text description (the `listings` table has no description column). `photo_url` comes from the existing media table.
- `FarmerListing.permissions` says whether the listing can be edited or cancelled. `counts` gives `open_threads`, `pending_offers`, `outstanding_samples` and `confirmed_orders`.

---

## 4. Workflows and state changes

### Negotiation (thread `open` → `agreed` | `closed`)

```
buyer starts           → thread open, offer #1 pending (by buyer, expires in 48 h)
farmer counteroffers   → offer #1 countered, offer #2 pending (by farmer)
buyer accepts #2       → offer #2 accepted, thread agreed, order confirmed (the terms of #2)
```

- **One pending offer per thread.** A new offer while one is pending is a counteroffer, and the old one becomes `countered`.
- **Only the other side can accept or reject.** Answering your own offer gives **403** "You cannot answer your own offer."
- **Withdraw.** Only the maker can withdraw (`withdrawn`). The thread stays open, so either side can make a new offer.
- **Reject.** The offer becomes `rejected` and the thread stays open.
- **Expiry.** A pending offer past `expires_at` reads as `expired` everywhere, and accepting it gives **409**. The first write to the thread after expiry records an "offer expired" event.
- **Close.** Either side can end the thread (`closed`). A pending offer becomes `withdrawn` if the person closing made it, otherwise `rejected`; the history is kept. (`cancelled` offers come only from a farmer cancelling the listing.)
- **One open negotiation per buyer and listing.** A second gives **409** "You already have an open negotiation for this listing."
- **Accept, step by step.** In one transaction, with rows locked in the order listing → thread → offer, the server:
  - checks the listing is still available;
  - reserves stock (`available_qty_kg -= quantity`; at 0 the listing becomes `sold`);
  - creates the order;
  - marks the offer accepted and the thread agreed.
  
  If there isn't enough stock, the answer is **409** "Only N kg is still available."
- After agreement the thread is read-only for offers, but messages are still allowed.

### Order (`confirmed` → `cancelled`)

- Either side may cancel while the order is `confirmed`, and a reason is required. In the same transaction the server:
  - restores the stock once (capped at the listing total; a `sold` listing becomes `active` again);
  - records who cancelled, when and why (`cancellation`);
  - posts an `order_cancelled` event in the thread.
- Cancelling an already cancelled order returns it unchanged (200).
- Any later status gives **409** "This order can no longer be cancelled."
- Later statuses (`awaiting_driver`, `in_transit`, …) belong to the delivery milestone. No endpoint moves an order past `confirmed` yet.

### Sample (`requested` → `approved` | `rejected`)

- A buyer may have **one outstanding sample per listing**, counting requested, approved and shipped samples.
- The farmer approves or rejects. Approving needs the listing to be available; rejecting does not.
- Cancelling the listing moves open samples to `cancelled`.

### Events in the conversation
`MessageOut.sender` is `"me"`, `"counterparty"` or `"system"`. For events `event = {kind, by, reason, order_id}`, where `kind` is one of `offer_created`, `offer_countered`, `offer_withdrawn`, `offer_rejected`, `offer_accepted`, `offer_expired`, `thread_closed`, `order_cancelled` or `listing_cancelled`. Use `eventText(event, myRole)` for the sentence ("The buyer sent a counteroffer" or "You sent a counteroffer").

---

## 5. Errors

Errors look like `{"detail": "<message>"}`. Validation errors from FastAPI are `{"detail": [{loc, msg, …}]}`, and `lib/api.ts` turns both into `ApiError` with a readable `message`. Show `error.message`, which is already translated through `t()`.

| Status | Meaning | Messages |
|---|---|---|
| 401 | not signed in, or bad token | handled by the auth layer |
| 403 | wrong role, or answering your own offer | "You do not have permission to perform this action.", "You cannot answer your own offer.", "Only the person who made this offer can withdraw it." |
| 404 | not found or not yours | "This listing was not found or is no longer available.", "This negotiation was not found.", "This offer was not found.", "This order was not found.", "This sample request was not found." |
| 409 | the state changed; reload and show the message | "This listing is no longer available.", "Only N kg is still available.", "You already have an open negotiation for this listing.", "A newer offer exists. Refresh to see it.", "This offer has already been answered.", "This offer has expired.", "This negotiation is no longer open.", "This order can no longer be cancelled.", "You already have a sample request for this listing.", "This sample request has already been answered.", "This listing can no longer be changed." |
| 422 | invalid input | field messages, plus "Choose a delivery date between today and 90 days from now.", "Add a delivery address in Account settings first.", "Choose a crop from the list.", "Choose a valid union.", "The end date must be in the future.", "The available quantity must be more than 0 kg." |
| 503 | lock timeout or deadlock; safe to retry | "The system is busy. Please try again." |

**On any 409, reload the record.** The shared components call `onConflict` for this.

---

## 6. Example responses

These are real shapes. `backend/tests/test_trade_fixtures.py` checks every fixture in `trade-fixtures.ts` against the Pydantic response models: each must validate and have exactly the model's fields.

**`GET /api/negotiations/{id}` (as the farmer whose counteroffer is waiting)**

```json
{
  "thread_id": "5b0c4a8e-4f3e-4e7e-9a51-2f7d0c9b8a11",
  "status": "open",
  "my_role": "farmer",
  "listing": {
    "listing_id": "3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e",
    "crop": { "crop_id": 45, "name_en": "Potato", "name_bn": "আলু", "category": "vegetable", "default_unit": "maund" },
    "grade": "A", "asking_price_per_kg": "25.00", "available_qty_kg": "1500.00",
    "status": "active", "is_available": true, "photo_url": null
  },
  "counterparty": { "full_name": "Dhaka Fresh Mart", "is_verified": false, "avg_rating": null },
  "latest_offer": {
    "offer_id": "a1000000-0000-4000-8000-000000000002",
    "parent_offer_id": "a1000000-0000-4000-8000-000000000001",
    "proposed_by": "farmer", "price_per_kg": "24.50", "quantity_kg": "500.00", "total_amount": "12250.00",
    "delivery_date": "2027-01-10", "delivery_terms": "Pickup from Sherpur hub",
    "status": "pending", "created_at": "2026-12-12T11:05:00+06:00", "expires_at": "2026-12-14T11:05:00+06:00"
  },
  "pending_offer_id": "a1000000-0000-4000-8000-000000000002",
  "order_id": null,
  "permissions": { "can_make_offer": false, "can_accept": false, "can_reject": false,
                   "can_withdraw": true, "can_close": true, "can_message": true },
  "unread_count": 0,
  "created_at": "2026-12-12T09:30:00+06:00",
  "last_activity_at": "2026-12-12T11:05:00+06:00",
  "offers": ["…oldest first…"]
}
```

**`POST /api/orders/{id}/cancel` → `OrderOut`**

```json
{
  "order_id": "0d000000-0000-4000-8000-000000000001",
  "status": "cancelled",
  "my_role": "farmer",
  "quantity_kg": "500.00", "price_per_kg": "24.50", "total_amount": "12250.00",
  "delivery_address": "House 4, Road 2, Dhanmondi, Dhaka",
  "thread_id": "5b0c4a8e-4f3e-4e7e-9a51-2f7d0c9b8a11",
  "accepted_offer_id": "a1000000-0000-4000-8000-000000000002",
  "confirmed_at": "2026-12-12T11:20:00+06:00", "completed_at": null,
  "cancellation": { "cancelled_at": "2026-12-13T08:00:00+06:00", "cancelled_by": "farmer", "reason": "Crop damaged by rain" },
  "permissions": { "can_cancel": false },
  "listing": "…", "counterparty": "…"
}
```

**`POST /api/farmer/listings`**

```json
{ "crop_id": 45, "quantity_kg": "2000.00", "asking_price_per_kg": "25.00", "grade": "A",
  "harvest_date": "2026-12-01", "expires_at": "2027-01-31T23:59:00+06:00" }
```

For complete objects in every state, use the fixtures: `fixtureThreadFarmer`, `fixtureThreadAgreed`, `fixtureOrder`, `fixtureOrderCancelled`, `fixtureSampleFarmer`, `fixtureSummaryFarmer`, `fixtureFarmerListing` and `fixtureMessages`.

---

## 7. Testing your screens

- **Render tests.** `frontend/tests/trade.test.ts` shows how to render shared components with fixtures and no browser (`renderToStaticMarkup` + `MemoryRouter` + `LanguageProvider`). `tests/support/tsx-hooks.mjs` loads `.tsx` files and replaces Firebase with a signed-out stub. Run `npm test`.
- **Backend tests.** `backend/tests/test_trade_postgres.py` covers every endpoint against real PostgreSQL. It runs only with `BIPONI_PG_TEST_URL` pointing at a **throwaway** database, never Supabase.
- **Manual checks.** Use two test accounts on a non-production backend, a farmer and a buyer, in two browsers:
  - The buyer makes an offer; it shows up at `/farmer/negotiations`.
  - The farmer counteroffers and the buyer accepts.
  - The order appears for both sides.
  - The farmer cancels the order with a reason, and the stock returns to the listing.
  - The buyer requests a sample; the farmer approves it.
