# Milestone 4: end-to-end test plan

## Preconditions

1. Migration 003 is applied on Supabase, and both preflight sections give their expected results.
2. Storage is configured: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, and the `listing-photos` bucket (public, 5 MB, JPEG/PNG/WebP, no write policies). See [STORAGE.md](STORAGE.md).
3. The backend and frontend from this milestone are deployed, or running locally against Supabase.
4. **Two real accounts** with Firebase phone sign-in: one farmer and one buyer. The buyer needs a delivery address (Account settings).
5. Two different photos are on the farmer's phone, one taken with location on (to check that metadata is removed).

## The 18 steps

**Automated** means it is covered by the test suites today:

- backend on a temporary PostgreSQL with a fake Storage;
- frontend render and logic tests.

**Manual** means it needs real Firebase sign-in, real Supabase Storage and two people or two browsers.

| # | Step | Expected result | Automated coverage | Manual |
|---|---|---|---|---|
| 1 | **Farmer login** | OTP sign-in lands on the farmer home | Auth tests (mocked Firebase) | Yes: real OTP |
| 2 | **Farmer sets location** (district → upazila → union) | Saved; `GET /api/me/location` returns it; a wrong combination is refused | `test_listing_publishing`: hierarchy, other user untouched, 401; frontend: selector, clearing lower levels | Yes, once the farmer UI is wired |
| 3 | **Choose crop** | Search "ফুলকপি" / "cauliflower" finds crop 56 | `test_crop_catalogue`, `crops.test.ts` | Yes |
| 4 | **Create listing** (piece unit, 120, ৳35, Bangla description) | 201; unit `piece`; description kept with its line breaks | `test_create_with_description_and_piece_unit`, `test_unit_rules` | Yes |
| 5 | **Upload photos** (2 photos, then the same one again) | Progress bars; 2 saved; the repeat says "already on the listing"; the stored file has no GPS | `test_upload_*`, `test_duplicates_and_the_photo_limit`, `test_image_files`, uploader and XHR tests | **Yes: real Storage.** Download the stored file and check it has no EXIF GPS (for example with `exiftool`) |
| 6 | **Publish** | Status `active`; buyers can see it | `test_buyer_sees_unit_description_and_ordered_photos` | Yes |
| 7 | **Refresh** (farmer) | The listing, description, unit and photos all reload | `get_my_listing` after every write | Yes: F5 on the edit page |
| 8 | **Persistence** (edit the price and description, reorder photos, refresh) | Changes saved; photos unchanged by the edit; the new cover is first | `test_crop_and_unit_cannot_change_but_description_can`, `test_delete_and_reorder` | Yes |
| 9 | **Buyer login** | Marketplace opens | Auth tests | Yes: second account or browser |
| 10 | **Discovery** (search "ফুলকপি", category Vegetables, the farmer's district, sort by price) | The listing appears with the Bangla crop name, farmer, cover photo, "৳35 per piece", "120 pieces", location and 2 lines of description | Buyer search tests and the card render tests | Yes: EN and BN |
| 11 | **Photo display** | The cover is visible; no broken image; the URL is a Supabase public URL | Card and gallery render tests | **Yes: real URL loads** |
| 12 | **Listing detail** | Gallery with arrows; full description with "Show more"; farmer, location, unit facts; offer and sample buttons | Detail render test | Yes |
| 13 | **Negotiation** (offer 20 pieces at ৳33; then try 10.5) | Thread created; 10.5 is refused (the form, and 422 from the server) | `test_offers_orders_and_samples_follow_the_unit`, trade tests | Yes: both accounts |
| 14 | **Acceptance** (the farmer counters at ৳34, the buyer accepts) | Order created: 20 × ৳34 = ৳680 | Trade suites | Yes |
| 15 | **Order** | Order page shows "20 pieces", "Price per piece"; stock 100 | Same test (`available_qty_kg` 30 after 20 of 50) | Yes |
| 16 | **Cancellation** (the buyer cancels with a reason) | Order cancelled; the farmer sees the reason | Same test and the cancellation suites | Yes |
| 17 | **Stock restoration** | Stock is back to 120; the listing is active again | Same test (back to 50) | Yes |
| 18 | **Sample request** (0.5, then 2 pieces) | 0.5 refused; 2 pieces requested; the farmer approves | Same test; frontend `validateSample` | Yes |

### Extra manual checks

- **Farmer cancels the listing.** Photos stay; adding or removing photos is refused; the listing disappears from the marketplace; open negotiations close.
- **Storage off** (remove the key locally). The listing form works; the photo section says "Photo upload is not available yet."
- **A 7th photo** is refused. **A 6 MB original** is shrunk by the browser and uploads. **A PDF renamed .jpg** is refused.
- **Phone in portrait.** The photo shows upright: the orientation is applied by the browser or kept by the backend.
- **Leaving mid-upload** cancels the upload; refresh and check that no extra photo appeared.
- **Bangla.** Switch the language: units read "পিস" / "কেজি", the photo controls are in Bangla, and the description is shown as written.

## Why the manual run needs two real accounts

- Buyer and farmer roles come from the database. A listing can't be negotiated by its own farmer, so one account can't cover both sides.
- Firebase OTP sign-in and Supabase Storage can't be faked in a real browser run.

## Running the automated parts

```bash
# backend (opt-in PostgreSQL: a throwaway LOCAL database whose name ends in _it or _test)
cd backend
BIPONI_PG_TEST_URL=postgresql://postgres@127.0.0.1:54329/biponi_it ./.venv312/Scripts/python.exe -m pytest -o addopts=""
# frontend
cd frontend && npm test && npx tsc -b && npm run build
```
