# Milestone 4: farmer integration guide

This guide covers wiring the farmer screens to real listing publishing: crop, selling unit, description, location and photos. Everything here is already implemented and tested on the backend and in shared components. The farmer screens (`components/farmer/`, `pages/farmer/`, the farmer routes and `translations-farmer.json`) were **not** changed: they are yours to wire up.

> **Before any of this works against Supabase:** apply Migration 003 ([MIGRATION_003.md](MIGRATION_003.md)). Photo upload also needs the storage setup in [STORAGE.md](STORAGE.md); without it, uploads answer 503 and everything else works.

## 1. The workflow

```
Set location (once) → Pick crop → Pick selling unit → Quantity, price, description → Create listing
      → Upload photos (listing now exists) → Done: buyers see it → Edit later (photos kept) → Cancel (history kept)
```

1. **Location.** `GET /api/me/location`. If `location` is null, show `<LocationSelector>` and save with `PUT /api/me/location`. Both existing Supabase accounts have no union yet.
2. **Crop.** `<CropPicker>` returns a real `crop_id` from the catalogue (129 crops).
3. **Selling unit.** `<SellingUnitSelector>`, preselected with `suggestedUnit(crop.default_unit)`.
4. **Create.** `POST /api/farmer/listings` with `crop_id`, `selling_unit`, `quantity_kg`, `asking_price_per_kg` and optionally `description`, `grade`, dates and `union_id`. If you leave out `union_id`, the farmer's own union is used.
5. **Photos.** With the new `listing_id`, show `<ListingImageUploader listingId=…>`. Photos need an existing listing, so either upload them on a second step after "Create" or go straight to the edit page.
6. **Published.** An `active` listing with stock left appears in the buyer marketplace immediately, cover photo first.
7. **Edit.** `PATCH /api/farmer/listings/{id}`. Crop and unit are locked; photos are never touched by PATCH.
8. **Cancel.** `POST /api/farmer/listings/{id}/cancel`. Open negotiations close, pending offers and open samples are cancelled, and confirmed orders stay. Description and photos are kept.

## 2. Import paths

From `src/components/farmer/*`, prefix the paths with `../`; from `src/pages/farmer/*`, prefix them with `../../`.

```ts
import {
  ListingImageUploader, ListingImageGallery, ListingDescription, SellingUnitSelector,
  LocationSelector, ListingStatusBadge, ListingSummaryCard,
} from "../listing";                                   // src/components/listing/index.ts
import { CropPicker } from "../trade/CropPicker";
import { tradeApi } from "../../lib/trade-api";       // createListing, updateListing, cancelListing, myListings, myListing
import { photoApi } from "../../lib/listing-photos";  // list, policy, upload, remove, reorder
import { locationApi, EMPTY_LOCATION, completeLocation, type LocationValue } from "../../lib/location-api";
import { suggestedUnit, formatQuantity, perUnitLabel, unitOf } from "../../lib/units";
import type { FarmerListing, ListingCreateBody, ListingUpdateBody, UploadPolicy } from "../../lib/trade-types";
import type { SellingUnit } from "../../lib/marketplace-types";
import { TRADE_LIMITS } from "../../lib/trade-types";    // description 2000, maxPhotos 6, maxPhotoBytes 5 MB
```

Example data for building screens before the backend runs, from `src/lib/trade-fixtures.ts`:

- `fixtureFarmerListing`: kg, with a description and 2 photos;
- `fixturePieceListing`: cauliflower, sold by the piece;
- `fixturePhotos`, `fixtureUploadPolicy`, `fixtureMyLocation`.

A backend test checks that these match the real API exactly.

## 3. Components

### `<CropPicker value onChange crops? invalid? name="crop_id">`
Bilingual search (English and Bangla, Unicode-normalised) with category chips. `onChange` receives the whole `CropSummary`; keep `crop.crop_id` and `crop.default_unit`. Never hard-code crop IDs.

### `<SellingUnitSelector value onChange cropUnit? locked? name="selling_unit">`

```tsx
const [unit, setUnit] = useState<SellingUnit>("kg");
// when a crop is picked:
onChange={(crop) => { setCropId(crop.crop_id); setUnit(suggestedUnit(crop.default_unit)); }}

<SellingUnitSelector value={unit} onChange={setUnit} cropUnit={crop?.default_unit} />
// edit page: the unit is fixed
<SellingUnitSelector value={listing.selling_unit} locked />
```

- Maund crops are sold in kg; the selector explains this.
- Label the quantity and price inputs with `quantityInputLabel(unit)` and `priceInputLabel(unit)` from `lib/units.ts`. For pieces, use `inputMode="numeric"`.

### `<LocationSelector value onChange api? disabled? required?>`
District, then upazila, then union, loaded from `GET /api/locations`. Changing a higher level clears the levels below it.

```tsx
const [loc, setLoc] = useState<LocationValue>(EMPTY_LOCATION);
<LocationSelector value={loc} onChange={setLoc} required />
<Button disabled={!completeLocation(loc)} onClick={() => locationApi.setMine(completeLocation(loc)!)}>
  {t("Save location")}
</Button>
```

To prefill from the current location:

```ts
const { location } = await locationApi.mine();
setLoc({
  district_id: location?.district?.id ?? null,
  upazila_id: location?.upazila?.id ?? null,
  union_id: location?.union?.id ?? null,
});
```

For a listing in a different union than the farmer's home, pass `loc.union_id` as `union_id` when creating or editing.

### `<ListingImageUploader listingId initialPhotos? initialPolicy? onChange?>`
A self-contained photo manager:

- It first checks the upload policy.
- Several files can be chosen at once. Each gets a preview and a progress bar, and uploads run one at a time.
- Failed uploads can be retried or removed; running uploads can be cancelled.
- Saved photos can be removed or reordered. The first photo is the "Cover".
- It shows the policy's reason when uploads are off (storage not configured, the listing is full, or the listing is cancelled).

Pass `initialPhotos={listing.photos}` when you already have the `FarmerListing` (it has `media_id` and `url`); otherwise the component fetches the photos. `onChange` is called with the saved photos after every change.

### `<ListingImageGallery photos alt category>`
Read-only gallery with arrows (and the arrow keys) and thumbnails. With no photos it shows the category placeholder.

### `<ListingDescription text variant="short"|"full" emptyText?>`
Shows the farmer's text exactly as written (never machine-translated). `short` clamps to 2 lines; `full` has a "Show more" toggle. For input, use a `<textarea maxLength={TRADE_LIMITS.description}>`. The server trims the text, keeps line breaks and removes control characters; a blank description becomes `null`.

### `<ListingStatusBadge status>` and `<ListingSummaryCard listing>{actions}</ListingSummaryCard>`
For "My listings":

```tsx
{page.items.map((l) => (
  <ListingSummaryCard key={l.listing_id} listing={l}>
    {l.permissions.can_edit && <Button asChild size="sm"><Link to={`/farmer/listings/${l.listing_id}`}>{t("Edit")}</Link></Button>}
  </ListingSummaryCard>
))}
```

## 4. Endpoints

Auth for every call is `Authorization: Bearer <Firebase ID token>`; `apiRequest` adds it. The farmer is always the verified user: never send `farmer_id`. Bodies reject unknown fields with 422. Decimals are sent and returned as strings with 2 places.

### Listings

| Method and path | Body | Notes |
|---|---|---|
| `POST /api/farmer/listings` | `ListingCreateBody` | 201 `FarmerListing` |
| `GET /api/farmer/listings?status=&page=&page_size=` |  | `Page<FarmerListing>` |
| `GET /api/farmer/listings/{id}` |  | 404 if not the caller's |
| `PATCH /api/farmer/listings/{id}` | `ListingUpdateBody` | Only the fields sent change |
| `POST /api/farmer/listings/{id}/cancel` | `{reason?}` | Idempotent |
| `GET /api/crops?q=&category=` |  | The catalogue, read only |

**Create:**

```json
{ "crop_id": 56, "selling_unit": "piece", "quantity_kg": "120", "asking_price_per_kg": "35.00",
  "description": "তাজা ফুলকপি, প্রতিটি ১ কেজির বেশি।\nPicked this morning.",
  "grade": "A", "harvest_date": "2026-12-12", "expires_at": "2026-12-31T18:00:00+06:00" }
```

The response is a `FarmerListing`, which includes:

```json
{ "listing_id": "…", "crop": { "crop_id": 56, "name_en": "Cauliflower", "name_bn": "ফুলকপি", "category": "vegetable", "default_unit": "piece" },
  "selling_unit": "piece", "description": "তাজা ফুলকপি, প্রতিটি ১ কেজির বেশি।\nPicked this morning.",
  "quantity_kg": "120.00", "available_qty_kg": "120.00", "committed_qty_kg": "0.00", "asking_price_per_kg": "35.00",
  "status": "active", "is_available": true, "location": { "union": {…}, "upazila": {…}, "district": {…} },
  "photo_url": null, "photos": [], "counts": {…}, "permissions": { "can_edit": true, "can_cancel": true } }
```

**Edit:**

```json
{ "description": "Updated text", "asking_price_per_kg": "32.00", "available_qty_kg": "100" }
```

- `{"description": null}` clears the description.
- Sending `crop_id` or `selling_unit` gives 422.
- `available_qty_kg` is what is still for sale; the server recalculates the total from the quantity already ordered.

### Units, quantities and prices

- `selling_unit` is `"kg"` (the default) or `"piece"`. It is fixed for the listing's life.
- `quantity_kg`, `available_qty_kg` and `asking_price_per_kg` are **in the selling unit**. The field names are historical.
- Piece listings use whole numbers only. Otherwise the answer is 422 *"This crop is sold by the piece: use a whole number."*
- Buyers' offers, orders and samples on the listing use the same unit:
  - stock messages read "Only 50 pieces are still available.";
  - piece samples are 1–5 whole pieces.
- Show amounts with `formatQuantity(value, unitOf(listing))` and `perUnitLabel(unitOf(listing))`.

### Location

| Method and path | Body | Answers |
|---|---|---|
| `GET /api/me/location` |  | `{ "location": ListingLocation \| null }` |
| `PUT /api/me/location` | `{ "district_id": 10, "upazila_id": 100, "union_id": 1001 }` | 200 with the stored location. 422 when the chain doesn't match: *"Choose a valid district."*, *"Choose an upazila in the selected district."*, *"Choose a union in the selected upazila."* |
| `GET /api/locations?district_id=&upazila_id=` |  | Options for the three lists plus `home` |

`PUT /api/me/location` changes only the caller's own `users.union_id`. The real geography IDs (64 districts, 495 upazilas, 4540 unions) match the bundled map data.

### Photos
See the table in [STORAGE.md](STORAGE.md#endpoints). To upload, use the component, or `photoApi.upload(listingId, blob, "photo.jpg", { onProgress, signal })`. It is multipart field `file` with XHR progress, and returns `{ photos, created }`.

## 5. Errors

`ApiError` carries `status`, `kind` and `message`. The message is the server's exact English sentence; show it with `t(message)`, since Bangla translations exist for all of them.

| Status | Meaning | What to do |
|---|---|---|
| 401 | Token missing or expired (retried once automatically) | Sign in again |
| 403 | Not a farmer | Hide farmer screens for other roles |
| 404 | Not your listing, or it doesn't exist | Go back to "My listings" |
| 409 | State conflict: the listing is cancelled, the photo limit is reached, the listing was changed meanwhile | Reload the listing and show the message |
| 411 / 413 / 415 / 422 | Upload request without a length / photo too big / not JPEG, PNG or WebP / bad field or broken photo | Show the message next to the field or photo |
| 502 | Storage failed; nothing was saved | Offer "Retry" |
| 503 | Photo upload is not configured yet, or the system is busy | Show the message; the listing itself is fine |

## 6. Listing states

| Status | Meaning | Buyers see it | Farmer can edit | Photos can change |
|---|---|---|---|---|
| `active` | For sale | Yes, while stock is above 0 and before `expires_at` | Yes | Yes |
| `sold` | Stock reached 0 | No | Yes (adding stock makes it active again) | Yes |
| `expired` | Past `expires_at` (shown as expired automatically) | No | Yes (a new end date makes it active again) | Yes |
| `reserved` | Not used yet | No | Yes | Yes |
| `cancelled` | Cancelled by the farmer; history kept | No | No | No (kept as they are) |

## 7. Persistence

- Everything is stored in PostgreSQL: the listing, description and unit in `listings`, photo rows in `listing_media`, and files in Supabase Storage. A page refresh reloads it all from `GET /api/farmer/listings/{id}`; there is no local draft state to lose.
- Photos are in `photos` / `photo_url`, ordered by `position`.
- Editing never deletes photos.
- Cancelling never deletes anything.
- Crop IDs come from the existing catalogue and are never created or changed.
