// Milestone 4: listing publishing UI. Server-side render checks of the shared listing
// components (no browser), the unit rules, the photo upload transport with a fake XHR,
// and English / Bangla text.
import "./support/tsx-hooks.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement as h, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import type { ListingCard, ListingDetail } from "../src/lib/marketplace-types.ts";
import type { XhrLike } from "../src/lib/listing-photos.ts";

const { LanguageProvider } = await import("../src/components/language-context.tsx");
const listing = await import("../src/components/listing/index.ts");
const { ListingCard: Card } = await import("../src/components/buyer/ListingCard.tsx");
const { ListingDetailView } = await import("../src/components/buyer/ListingDetailView.tsx");
const units = await import("../src/lib/units.ts");
const photos = await import("../src/lib/listing-photos.ts");
const locations = await import("../src/lib/location-api.ts");
const format = await import("../src/lib/trade-format.ts");
const fx = await import("../src/lib/trade-fixtures.ts");
const { translate } = await import("../src/lib/language.ts");

const render = (element: ReactElement) => renderToStaticMarkup(h(MemoryRouter, null, h(LanguageProvider, null, element)));
const noop = () => {};
const place = (id: number, name_en: string, name_bn: string) => ({ id, name_en, name_bn });

const pieceCard: ListingCard = {
  listing_id: "5d4c3b2a-1f0e-4d9c-8b7a-6f5e4d3c2b1a",
  crop: { crop_id: 56, name_en: "Cauliflower", name_bn: "ফুলকপি", category: "vegetable", default_unit: "piece" },
  asking_price_per_kg: "35.00",
  available_qty_kg: "120.00",
  quantity_kg: "150.00",
  selling_unit: "piece",
  description: "Fresh white heads, each over 1 kg.\nPicked this morning.",
  grade: "A",
  harvest_date: null,
  available_from: null,
  expires_at: null,
  created_at: "2026-12-01T08:00:00Z",
  status: "active",
  farmer: { full_name: "Rahima Khatun", is_verified: true, avg_rating: null },
  location: { union: place(1001, "Khamarkandi", "খামারকান্দি"), upazila: place(100, "Sherpur", "শেরপুর"), district: place(10, "Bogura", "বগুড়া") },
  photo_url: "https://example.supabase.co/storage/v1/object/public/listing-photos/listings/a/b.jpg",
};

const detail: ListingDetail = {
  ...pieceCard,
  farmer: { ...pieceCard.farmer, member_since: "2026-01-01", active_listings: 2 },
  photos: [
    { media_id: "m1", url: "https://example.supabase.co/a.jpg", media_type: "photo" },
    { media_id: "m2", url: "https://example.supabase.co/b.jpg", media_type: "photo" },
  ],
  collection_point: null,
  coordinates: null,
};

// ---------------------------------------------------------------------------
// units
// ---------------------------------------------------------------------------
test("units: quantities and prices are labelled in the listing's unit", () => {
  assert.equal(units.formatQuantity("1500.00", "kg"), "1,500 kg");
  assert.equal(units.formatQuantity("120.00", "piece"), "120 pieces");
  assert.equal(units.formatQuantity("1", "piece"), "1 piece");
  assert.equal(units.formatQuantity(null, "piece"), "");
  assert.equal(units.perUnitLabel("piece"), "per piece");
  assert.equal(units.perUnitLabel("kg"), "per kg");
  assert.equal(units.unitOf({ selling_unit: "piece" }), "piece");
  assert.equal(units.unitOf({}), "kg"); // older responses
  assert.equal(units.suggestedUnit("maund"), "kg");
  assert.equal(units.suggestedUnit("piece"), "piece");
  assert.ok(units.isWholeNumber("12.00") && !units.isWholeNumber("12.5"));
});

test("units: offers and samples on a piece listing need whole pieces", () => {
  const today = "2026-12-13";
  const form = { price: "35", quantity: "10.5", deliveryDate: "", terms: "" };
  const half = format.validateOfferTerms(form, { availableKg: "120", today, unit: "piece" });
  assert.equal(half.ok, false);
  assert.equal(!half.ok && half.message, "This crop is sold by the piece: use a whole number.");
  assert.equal(format.validateOfferTerms(form, { availableKg: "120", today, unit: "kg" }).ok, true);
  const whole = format.validateOfferTerms({ ...form, quantity: "10" }, { availableKg: "120", today, unit: "piece" });
  assert.ok(whole.ok && whole.value.quantity_kg === "10.00");
  const sample = format.validateSample({ quantity: "0.5", note: "" }, "120", "piece");
  assert.equal(!sample.ok && sample.message, "A sample can be 1 to 5 whole pieces.");
  assert.equal(format.validateSample({ quantity: "2", note: "" }, "120", "piece").ok, true);
  assert.equal(format.validateSample({ quantity: "0.5", note: "" }, "120").ok, true);
});

// ---------------------------------------------------------------------------
// buyer card and detail
// ---------------------------------------------------------------------------
test("card: price per piece, pieces available, short description, cover photo", () => {
  const html = render(h(Card, { listing: pieceCard }));
  for (const text of ["Cauliflower", "৳35", "per piece", "120 pieces", "Rahima Khatun", "Fresh white heads", "line-clamp-2"]) {
    assert.ok(html.includes(text), `missing ${text}`);
  }
  assert.ok(html.includes(`src="${pieceCard.photo_url}"`));
  assert.ok(!html.includes("per kg"));
});

test("card: Bangla shows the crop and units in Bangla, the description as written", () => {
  const html = renderToStaticMarkup(
    h(MemoryRouter, null, h(LanguageProvider, null, h(Card, { listing: { ...pieceCard, description: "তাজা ফুলকপি" } }))),
  );
  assert.ok(html.includes("তাজা ফুলকপি"));
  assert.equal(translate("120 pieces", "bn"), "১২০ পিস");
  assert.equal(translate("per piece", "bn"), "প্রতি পিস");
  assert.equal(translate("Fresh white heads", "bn"), "Fresh white heads"); // user text is not machine-translated
});

test("card: a kg listing without description still renders as before", () => {
  const html = render(h(Card, { listing: { ...pieceCard, selling_unit: "kg", description: null, available_qty_kg: "1500.00" } }));
  assert.ok(html.includes("per kg") && html.includes("1,500 kg"));
  assert.ok(!html.includes("line-clamp-2"));
});

test("detail: gallery, full description, unit facts, farmer and location", () => {
  const html = render(h(ListingDetailView, { listing: detail }));
  for (const text of ["About this harvest", "Picked this morning.", "By the piece", "120 pieces", "150 pieces", "per piece",
    "Rahima Khatun", "Bogura", "Previous photo", "Next photo", "1 / 2", "Show photo 2"]) {
    assert.ok(html.includes(text), `missing ${text}`);
  }
  assert.ok(html.includes('src="https://example.supabase.co/a.jpg"'));
});

// ---------------------------------------------------------------------------
// shared components
// ---------------------------------------------------------------------------
test("gallery: one photo has no arrows; none shows the placeholder", () => {
  const one = render(h(listing.ListingImageGallery, { photos: detail.photos.slice(0, 1), alt: "Cauliflower", category: "vegetable" }));
  assert.ok(!one.includes("Next photo") && one.includes("a.jpg"));
  const none = render(h(listing.ListingImageGallery, { photos: [], alt: "Cauliflower", category: "vegetable" }));
  assert.ok(none.includes('role="img"') && none.includes('aria-label="Cauliflower"'));
});

test("description: short, full with toggle, empty", () => {
  assert.ok(render(h(listing.ListingDescription, { text: "abc", variant: "short" })).includes("line-clamp-2"));
  const long = render(h(listing.ListingDescription, { text: "x".repeat(400) }));
  assert.ok(long.includes("Show more") && long.includes('aria-expanded="false"'));
  assert.equal(render(h(listing.ListingDescription, { text: "  " })), "");
  assert.ok(render(h(listing.ListingDescription, { text: null, emptyText: "No description" })).includes("No description"));
});

test("selling unit selector: native radios, maund note, locked on edit", () => {
  const html = render(h(listing.SellingUnitSelector, { value: "kg", onChange: noop, cropUnit: "maund" }));
  assert.equal((html.match(/type="radio"/g) ?? []).length, 2);
  assert.ok(html.includes('value="kg"') && html.includes('value="piece"') && html.includes('name="selling_unit"'));
  assert.ok(html.includes("Crops usually sold by the maund are listed in kg."));
  const locked = render(h(listing.SellingUnitSelector, { value: "piece", locked: true }));
  assert.equal((locked.match(/disabled=""/g) ?? []).length, 2);
  assert.ok(locked.includes("The selling unit cannot be changed after the listing is created."));
});

test("location selector: three lists, lower ones wait for the level above", () => {
  const api = { options: () => new Promise<never>(noop) };
  const html = render(h(listing.LocationSelector, { value: locations.EMPTY_LOCATION, onChange: noop, api }));
  for (const text of ["District", "Upazila", "Union", "Choose the level above first", 'aria-busy="true"']) {
    assert.ok(html.includes(text), `missing ${text}`);
  }
  assert.equal((html.match(/<select/g) ?? []).length, 3);
  assert.equal((html.match(/disabled=""/g) ?? []).length, 2);
});

test("location: changing a level clears the levels below; only complete values are saved", () => {
  const full = { district_id: 10, upazila_id: 100, union_id: 1001 };
  assert.deepEqual(locations.changeLocation(full, "district_id", 26), { district_id: 26, upazila_id: null, union_id: null });
  assert.deepEqual(locations.changeLocation(full, "upazila_id", 101), { district_id: 10, upazila_id: 101, union_id: null });
  assert.deepEqual(locations.changeLocation(full, "union_id", 1002), { ...full, union_id: 1002 });
  assert.deepEqual(locations.completeLocation(full), full);
  assert.equal(locations.completeLocation({ ...full, union_id: null }), null);
});

test("status badge and summary card", () => {
  assert.ok(render(h(listing.ListingStatusBadge, { status: "sold" })).includes("Sold out"));
  assert.ok(render(h(listing.ListingStatusBadge, { status: "cancelled" })).includes('data-status="cancelled"'));
  const html = render(h(listing.ListingSummaryCard, { listing: fx.fixturePieceListing }));
  for (const text of ["Cauliflower", "Active", "৳35", "per piece", "120 pieces", "Sherpur, Bogura"]) {
    assert.ok(html.includes(text), `missing ${text}`);
  }
  const withPhoto = render(h(listing.ListingSummaryCard, { listing: fx.fixtureFarmerListing }));
  assert.ok(withPhoto.includes(fx.fixturePhotos.items[0].url) && withPhoto.includes("Large potatoes"));
});

// ---------------------------------------------------------------------------
// uploader
// ---------------------------------------------------------------------------
const pending = () => new Promise<never>(noop);
const idleApi = { list: pending, policy: pending, upload: pending, remove: pending, reorder: pending };

test("uploader: loading state before the policy and photos arrive", () => {
  const html = render(h(listing.ListingImageUploader, { listingId: "x", api: idleApi }));
  assert.ok(html.includes('aria-busy="true"') && html.includes("Loading photos…"));
});

test("uploader: saved photos in order, cover, controls and the add tile", () => {
  const html = render(
    h(listing.ListingImageUploader, {
      listingId: fx.fixtureListing.listing_id,
      api: idleApi,
      initialPhotos: fx.fixturePhotos.items,
      initialPolicy: fx.fixtureUploadPolicy,
    }),
  );
  assert.equal((html.match(/data-testid="saved-photo"/g) ?? []).length, 2);
  assert.ok(html.indexOf(fx.fixturePhotos.items[0].url) < html.indexOf(fx.fixturePhotos.items[1].url));
  for (const text of ["Cover", "Remove photo", "Make cover photo", "Move later", "Add photos", "Photos left", 'type="file"',
    'accept="image/*"', "multiple", "2 / 6"]) {
    assert.ok(html.includes(text), `missing ${text}`);
  }
});

test("uploader: storage off, full, and cancelled listings", () => {
  const off = render(h(listing.ListingImageUploader, {
    listingId: "x", api: idleApi, initialPhotos: [],
    initialPolicy: { ...fx.fixtureUploadPolicy, enabled: false, can_upload: false, reason: "Photo upload is not available yet." },
  }));
  assert.ok(off.includes("Photo upload is not available yet.") && !off.includes('type="file"'));
  assert.ok(off.includes("No photos yet."));
  const full = render(h(listing.ListingImageUploader, {
    listingId: "x", api: idleApi, initialPhotos: fx.fixturePhotos.items,
    initialPolicy: { ...fx.fixtureUploadPolicy, can_upload: false, remaining: 0, reason: "A listing can have at most 6 photos. Remove one first." },
  }));
  assert.ok(full.includes("at most 6 photos") && !full.includes('type="file"') && full.includes("Remove photo"));
  const frozen = render(h(listing.ListingImageUploader, {
    listingId: "x", api: idleApi, initialPhotos: fx.fixturePhotos.items,
    initialPolicy: { ...fx.fixtureUploadPolicy, can_upload: false, reason: "This listing can no longer be changed." },
  }));
  assert.ok(frozen.includes("Photos of a cancelled listing are kept as they are.") && !frozen.includes("Remove photo"));
});

test("uploader: Bangla", () => {
  for (const text of ["Add photos", "Remove photo", "Cover", "Uploading…", "Upload progress", "Retry",
    "Each photo can be at most 5 MB.", "Use a JPEG, PNG or WebP photo.", "Photo upload is not available yet.",
    "Selling unit", "Description", "Previous photo", "Choose a union in the selected upazila."]) {
    assert.notEqual(translate(text, "bn"), text, text);
  }
});

test("photo rules: checks, resizing, slots, ordering", () => {
  assert.equal(photos.precheckFile({ type: "application/pdf", size: 10 }), "Use a JPEG, PNG or WebP photo.");
  assert.equal(photos.precheckFile({ type: "image/heic", size: 3_000_000 }), null); // converted in the browser
  assert.equal(photos.precheckFile({ type: "image/jpeg", size: 50 * 1024 * 1024 }), "Each photo can be at most 5 MB.");
  assert.equal(photos.needsConversion({ type: "image/jpeg", size: 900_000 }, 1200, 900), false);
  assert.equal(photos.needsConversion({ type: "image/heic", size: 900_000 }, 1200, 900), true);
  assert.equal(photos.needsConversion({ type: "image/jpeg", size: 6_000_000 }, 1200, 900), true);
  assert.equal(photos.needsConversion({ type: "image/png", size: 900_000 }, 4000, 3000), true);
  assert.deepEqual(photos.fitWithin(4000, 3000), { width: 1600, height: 1200 });
  assert.deepEqual(photos.fitWithin(800, 600), { width: 800, height: 600 });
  assert.equal(photos.freeSlots(6, 4, 1), 1);
  assert.equal(photos.freeSlots(6, 6, 2), 0);
  assert.deepEqual(photos.moveItem(["a", "b", "c"], 2, 0), ["c", "a", "b"]);
  assert.deepEqual(photos.moveItem(["a", "b"], 0, 5), ["a", "b"]);
  assert.equal(photos.formatBytes(412_345), "403 KB");
  assert.equal(photos.uploadName("image/webp"), "photo.webp");
});

// ---------------------------------------------------------------------------
// upload transport (fake XHR: no network)
// ---------------------------------------------------------------------------
class FakeXhr implements XhrLike {
  static last: FakeXhr;
  method = "";
  url = "";
  headers: Record<string, string> = {};
  body: FormData | null = null;
  status = 0;
  responseText = "";
  aborted = false;
  upload: XhrLike["upload"] = { onprogress: null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  constructor() {
    FakeXhr.last = this;
  }
  open(method: string, url: string) {
    this.method = method;
    this.url = url;
  }
  setRequestHeader(name: string, value: string) {
    this.headers[name] = value;
  }
  send(body: FormData) {
    this.body = body;
  }
  abort() {
    this.aborted = true;
    this.onabort?.();
  }
  respond(status: number, payload: unknown) {
    this.status = status;
    this.responseText = JSON.stringify(payload);
    this.onload?.();
  }
}

const deps = { origin: "https://api.test", token: async () => "id-token", makeXhr: () => new FakeXhr() };
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

test("upload: multipart to the backend with the token, progress, created vs duplicate", async () => {
  const progress: number[] = [];
  const result = photos.uploadListingPhoto("L1", new Blob(["jpeg"], { type: "image/jpeg" }), "photo.jpg",
    { onProgress: (f) => progress.push(f) }, deps);
  await tick();
  const xhr = FakeXhr.last;
  assert.equal(xhr.method, "POST");
  assert.equal(xhr.url, "https://api.test/api/farmer/listings/L1/photos");
  assert.equal(xhr.headers.Authorization, "Bearer id-token");
  assert.ok(xhr.body?.get("file") instanceof Blob);
  xhr.upload.onprogress?.({ loaded: 50, total: 100, lengthComputable: true });
  xhr.respond(201, fx.fixturePhotos);
  const done = await result;
  assert.equal(done.created, true);
  assert.equal(done.photos.items.length, 2);
  assert.deepEqual(progress, [0.5, 1]);

  const again = photos.uploadListingPhoto("L1", new Blob(["jpeg"]), "photo.jpg", {}, deps);
  await tick();
  FakeXhr.last.respond(200, fx.fixturePhotos);
  assert.equal((await again).created, false);
});

test("upload: server errors keep their message; network failure and cancel", async () => {
  const tooBig = photos.uploadListingPhoto("L1", new Blob(["x"]), "photo.jpg", {}, deps);
  await tick();
  FakeXhr.last.respond(413, { detail: "Each photo can be at most 5 MB." });
  await assert.rejects(tooBig, (err: Error & { status?: number }) => err.message === "Each photo can be at most 5 MB." && err.status === 413);

  const off = photos.uploadListingPhoto("L1", new Blob(["x"]), "photo.jpg", {}, deps);
  await tick();
  FakeXhr.last.respond(503, { detail: "Photo upload is not available yet." });
  await assert.rejects(off, /not available yet/);

  const dropped = photos.uploadListingPhoto("L1", new Blob(["x"]), "photo.jpg", {}, deps);
  await tick();
  FakeXhr.last.onerror?.();
  await assert.rejects(dropped, /The upload stopped/);

  const controller = new AbortController();
  const cancelled = photos.uploadListingPhoto("L1", new Blob(["x"]), "photo.jpg", { signal: controller.signal }, deps);
  await tick();
  controller.abort();
  await assert.rejects(cancelled, (err: Error) => err.name === "AbortError");
  assert.equal(FakeXhr.last.aborted, true);

  await assert.rejects(photos.uploadListingPhoto("L1", new Blob(["x"]), "a.jpg", {}, { ...deps, origin: null }), /not configured/);
});

test("uploader: accepts FarmerListing.photos directly", () => {
  const html = render(h(listing.ListingImageUploader, {
    listingId: fx.fixtureFarmerListing.listing_id, api: idleApi,
    initialPhotos: fx.fixtureFarmerListing.photos, initialPolicy: fx.fixtureUploadPolicy,
  }));
  assert.equal((html.match(/data-testid="saved-photo"/g) ?? []).length, 2);
});
