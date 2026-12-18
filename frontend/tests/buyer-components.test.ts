// Server-side render checks of the buyer marketplace components (no browser needed).
// The components are imported after the .tsx hooks are registered.
import "./support/tsx-hooks.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement as h, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import type { ListingCard, ListingDetail, ListingPage } from "../src/lib/marketplace-types.ts";

const { LanguageProvider } = await import("../src/components/language-context.tsx");
const { ListingCard: Card } = await import("../src/components/buyer/ListingCard.tsx");
const { ListingResults } = await import("../src/components/buyer/ListingResults.tsx");
const { ListingDetailView } = await import("../src/components/buyer/ListingDetailView.tsx");
const { LocationFilters } = await import("../src/components/buyer/MarketplaceFilters.tsx");
const { PaginationBar } = await import("../src/components/buyer/PaginationBar.tsx");
const { DEFAULT_QUERY } = await import("../src/lib/marketplace-query.ts");

const render = (element: ReactElement) =>
  renderToStaticMarkup(h(MemoryRouter, null, h(LanguageProvider, null, element)));
const noop = () => {};

const place = (id: number, name_en: string, name_bn: string) => ({ id, name_en, name_bn });
const card: ListingCard = {
  listing_id: "3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e",
  crop: { crop_id: 1, name_en: "Potato", name_bn: "আলু", category: "vegetable", default_unit: "kg" },
  asking_price_per_kg: "25.00",
  available_qty_kg: "1500.00",
  quantity_kg: "2000.00",
  grade: "A",
  harvest_date: "2026-11-20",
  available_from: null,
  expires_at: null,
  created_at: "2026-12-01T08:00:00Z",
  status: "active",
  farmer: { full_name: "Karim Mia", is_verified: true, avg_rating: "4.50" },
  location: {
    union: place(1001, "Sherpur", "শেরপুর"),
    upazila: place(100, "Sherpur Sadar", "শেরপুর সদর"),
    district: place(10, "Bogura", "বগুড়া"),
  },
  photo_url: null,
};
const page = (items: ListingCard[], total = items.length): ListingPage => ({
  items,
  total,
  page: 1,
  page_size: 12,
  pages: Math.ceil(total / 12),
});

test("card: shows crop, price, quantity, grade, farmer, location and a details link", () => {
  const html = render(h(Card, { listing: card, returnState: { from: "/?q=potato" } }));
  for (const text of ["Potato", "৳25", "per kg", "1,500 kg", "Grade A", "Karim Mia", "Sherpur Sadar, Bogura", "View details", "Vegetables", "20 Nov 2026"]) {
    assert.ok(html.includes(text), `missing ${text}`);
  }
  assert.ok(html.includes(`href="/listings/${card.listing_id}"`));
});

test("card: a listing without photo or location still renders", () => {
  const html = render(h(Card, { listing: { ...card, location: null, grade: null, harvest_date: null } }));
  assert.ok(html.includes("Potato"));
  assert.ok(!html.includes("<img"), "placeholder instead of an image");
});

test("results: loading, error and both empty states", () => {
  const props = { filtered: false, onRetry: noop, onClearFilters: noop };
  assert.ok(render(h(ListingResults, { ...props, state: { status: "loading" } })).includes('aria-busy="true"'));

  const error = render(h(ListingResults, { ...props, state: { status: "error", error: new Error("Cannot reach the Biponi server.") } }));
  assert.ok(error.includes("Could not load products") && error.includes("Cannot reach the Biponi server.") && error.includes("Try again"));

  const empty = render(h(ListingResults, { ...props, state: { status: "success", data: page([]) } }));
  assert.ok(empty.includes("No products are listed yet"));

  const noMatch = render(h(ListingResults, { ...props, filtered: true, state: { status: "success", data: page([]) } }));
  assert.ok(noMatch.includes("No products match your search") && noMatch.includes("Clear search and filters"));
});

test("results: renders one card per listing", () => {
  const items = [card, { ...card, listing_id: "4f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e" }];
  const html = render(h(ListingResults, { filtered: false, onRetry: noop, onClearFilters: noop, state: { status: "success", data: page(items) } }));
  assert.equal(html.match(/data-testid="listing-card"/g)?.length, 2);
});

test("detail: full information, safe map links, no private farmer data", () => {
  const detail: ListingDetail = {
    ...card,
    available_from: "2099-01-05",
    farmer: { ...card.farmer, member_since: "2025-03-10T00:00:00Z", active_listings: 3 },
    photos: [
      { media_id: "m1", url: "https://cdn.example/potato-1.jpg", media_type: "photo" },
      { media_id: "m2", url: "https://cdn.example/potato-2.jpg", media_type: "photo" },
    ],
    collection_point: { point_id: "p1", name: "Sherpur Hub", is_active: true, union: card.location!.union, coordinates: { lat: 24.6, lng: 89.4 } },
    coordinates: { lat: 24.61, lng: 89.41 },
  };
  const html = render(h(ListingDetailView, { listing: detail }));
  for (const text of ["Potato", "৳25", "Karim Mia", "Verified Farmer", "3 active listings", "Sherpur Hub", "Upcoming harvest", "5 Jan 2099", "Open in map"]) {
    assert.ok(html.includes(text), `missing ${text}`);
  }
  assert.ok(html.includes('rel="noopener noreferrer"'));
  assert.ok(html.includes("https://www.google.com/maps/search/?api=1&amp;query=24.610000,89.410000"));
  assert.ok(!/phone|\+880/i.test(html));
  assert.equal(html.match(/aria-label="Show photo \d"/g)?.length, 2);
});

test("detail: optional data missing", () => {
  const detail: ListingDetail = {
    ...card,
    location: null,
    farmer: { ...card.farmer, member_since: null, active_listings: 1, avg_rating: null },
    photos: [],
    collection_point: null,
    coordinates: null,
  };
  const html = render(h(ListingDetailView, { listing: detail }));
  assert.ok(html.includes("The farmer has not set a location for this listing."));
  assert.ok(!html.includes("Collection point") && !html.includes("Open in map"));
});

test("filters: empty geography explains why location filters are unavailable", () => {
  const html = render(
    h(LocationFilters, {
      query: DEFAULT_QUERY,
      locations: { status: "success", data: { districts: [], upazilas: [], unions: [], home: null } },
      onChange: noop,
    }),
  );
  assert.ok(html.includes("Location filters will appear once district and union data has been added."));
  assert.equal(html.match(/<select[^>]*disabled/g)?.length, 3);
});

test("filters: districts from the database are offered", () => {
  const html = render(
    h(LocationFilters, {
      query: DEFAULT_QUERY,
      locations: { status: "success", data: { districts: [place(10, "Bogura", "বগুড়া")], upazilas: [], unions: [], home: null } },
      onChange: noop,
    }),
  );
  assert.ok(html.includes('<option value="10">Bogura</option>'));
});

test("pagination: range text and current page", () => {
  const html = render(h(PaginationBar, { page: 2, pages: 3, pageSize: 12, total: 30, onPage: noop }));
  assert.ok(html.includes("Showing 13–24 of 30"));
  assert.equal(html.match(/aria-current="page"/g)?.length, 1);
  assert.ok(/aria-current="page" aria-label="Page 2"/.test(html));
  assert.equal(render(h(PaginationBar, { page: 1, pages: 0, pageSize: 12, total: 0, onPage: noop })), "");
});
