// Farmer dashboard fixes: selling units on the farmer's cards (kg vs pieces, never converted
// or added together), cancellation kept in the list, the read-only crop catalogue, and the
// Bangla text. Server-side render checks, no browser.
import "./support/tsx-hooks.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement as h, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import type { ListingResponse } from "../src/types/farmer.ts";
import type { ActiveListingItem, DashboardSummary, RecentOrderItem } from "../src/types/types.ts";

const { LanguageProvider } = await import("../src/components/language-context.tsx");
const { ListingItemCard } = await import("../src/components/farmer/listings/ListingItemCard.tsx");
const { RecentListingsCard } = await import("../src/components/farmer/dashboard/RecentListingsCard.tsx");
const { RecentOrdersCard } = await import("../src/components/farmer/dashboard/RecentOrdersCard.tsx");
const { DashboardStatsGrid } = await import("../src/components/farmer/dashboard/DashboardStatsGrid.tsx");
const farmer = await import("../src/lib/farmer-listings.ts");
const { translate } = await import("../src/lib/language.ts");

const render = (element: ReactElement) => renderToStaticMarkup(h(MemoryRouter, null, h(LanguageProvider, null, element)));
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const noop = async () => {};

// What GET /api/farmer/listings returns (decimals are two-place strings there).
const pieceListing = {
  listing_id: "5d4c3b2a-1f0e-4d9c-8b7a-6f5e4d3c2b1a",
  farmer_id: "40000000-0000-4000-8000-000000000001",
  crop_id: 56,
  crop: { crop_id: 56, name_en: "Cauliflower", name_bn: "ফুলকপি", default_unit: "piece" },
  selling_unit: "piece",
  description: null,
  union_id: 1001,
  collection_point_id: null,
  quantity_kg: "12.00",
  available_qty_kg: "7.00",
  asking_price_per_kg: "35.00",
  harvest_date: null,
  available_from: null,
  expires_at: null,
  status: "active",
  created_at: "2026-12-01T08:00:00Z",
} as unknown as ListingResponse;
const kgListing = {
  ...pieceListing,
  listing_id: "6e5d4c3b-2a1f-4e0d-9c8b-7a6f5e4d3c2b",
  crop_id: 45,
  crop: { crop_id: 45, name_en: "Potato", name_bn: "আলু", default_unit: "maund" },
  selling_unit: "kg",
  quantity_kg: "300.00",
  available_qty_kg: "250.50",
  asking_price_per_kg: "25.50",
} as unknown as ListingResponse;

// ---------------------------------------------------------------------------
// units
// ---------------------------------------------------------------------------
test("quantities keep the listing's own unit", () => {
  assert.equal(farmer.quantityText("7.00", { selling_unit: "piece" }), "7 pieces");
  assert.equal(farmer.quantityText(1, { selling_unit: "piece" }), "1 piece");
  assert.equal(farmer.quantityText("250.50", { selling_unit: "kg" }), "250.50 kg");
  assert.equal(farmer.quantityText("40", {}), "40 kg"); // older data without a unit is kg
  assert.equal(farmer.perUnitText({ selling_unit: "piece" }), "per piece");
  assert.equal(farmer.perUnitText(null), "per kg");
});

test("stock is shown per unit and never added together", () => {
  assert.deepEqual(farmer.stockParts(300, 7), ["300 kg", "7 pieces"]);
  assert.deepEqual(farmer.stockParts("0.00", 12), ["12 pieces"]);
  assert.deepEqual(farmer.stockParts(0, 0), ["0 kg"]);
  assert.deepEqual(farmer.stockParts(undefined, undefined), ["0 kg"]);
});

test("a new listing's stock goes to its own unit's total", () => {
  const summary = { active_listings_count: 1, total_available_kg: 300, total_available_pieces: 0, avg_rating: null };
  const withPieces = farmer.addCreatedToSummary(summary, { selling_unit: "piece", available_qty_kg: "12.00" });
  assert.deepEqual(withPieces, { ...summary, active_listings_count: 2, total_available_kg: 300, total_available_pieces: 12 });
  const withKg = farmer.addCreatedToSummary(withPieces, { selling_unit: "kg", available_qty_kg: "50.50" });
  assert.equal(withKg.total_available_kg, 350.5); // a number, not "300" + "50.50"
  assert.equal(withKg.total_available_pieces, 12);
});

test("farmer listing card: pieces for a piece listing, kg for a kg listing", () => {
  const piece = text(render(h(ListingItemCard, { listing: pieceListing, deletingId: null, onDelete: noop })));
  assert.match(piece, /৳35 per piece/);
  // The redesigned card (origin/main) words the stock as "Left to sell … Out of …".
  assert.match(piece, /Left to sell 7 pieces Out of 12 pieces/);
  assert.doesNotMatch(piece, /\bkg\b/);

  const kg = text(render(h(ListingItemCard, { listing: kgListing, deletingId: null, onDelete: noop })));
  assert.match(kg, /৳25\.5 per kg/);
  assert.match(kg, /Left to sell 250\.50 kg Out of 300 kg/);
  assert.doesNotMatch(kg, /piece/);
});

test("dashboard cards: recent listings, recent orders and stock use the right unit", () => {
  const item = (unit: "kg" | "piece", qty: number): ActiveListingItem => ({
    listing_id: `id-${unit}`, crop_id: 1, crop_name_en: unit === "kg" ? "Potato" : "Cauliflower",
    crop_name_bn: "x", selling_unit: unit, quantity_kg: qty, available_qty_kg: qty, asking_price_per_kg: 35,
    status: "active", harvest_date: null, expires_at: null,
  });
  const recent = text(render(h(RecentListingsCard, { listings: [item("piece", 12), item("kg", 300)] })));
  assert.match(recent, /12 pieces \/ 12 pieces/);
  assert.match(recent, /300 kg \/ 300 kg/);
  assert.match(recent, /per piece/);

  const order: RecentOrderItem = {
    order_id: "o1", listing_id: "id-piece", crop_name_en: "Cauliflower", crop_name_bn: "ফুলকপি", buyer_id: "b",
    buyer_name: "Dhaka Fresh Mart", selling_unit: "piece", quantity_kg: 5, price_per_kg: 35, total_amount: 175,
    status: "confirmed", confirmed_at: "2026-12-02T08:00:00Z",
  };
  const orders = text(render(h(RecentOrdersCard, { orders: [order] })));
  assert.match(orders, /5 pieces @ ৳35 per piece/);
  assert.doesNotMatch(orders, /\bkg\b/);

  const summary: DashboardSummary = {
    active_listings_count: 2, total_available_kg: 300, total_available_pieces: 7, open_negotiations_count: 0,
    pending_offers_count: 0, active_orders_count: 1, completed_orders_count: 0, total_sales_amount_bdt: 0,
    unread_notifications_count: 0, avg_rating: "4.50" as unknown as number, // as older servers sent it
  };
  const stats = text(render(h(DashboardStatsGrid, { summary })));
  assert.match(stats, /300 kg · 7 pieces/);
  assert.match(stats, /4\.5 \/ 5\.0/); // no crash on a string rating
});

test("units in Bangla", () => {
  assert.equal(translate("7 pieces", "bn"), "৭ পিস");
  assert.equal(translate("1 piece", "bn"), "১ টি");
  assert.equal(translate("300 kg", "bn"), "৩০০ কেজি");
  assert.equal(translate("per piece", "bn"), "প্রতি পিস");
  assert.equal(translate("Price per piece (৳)", "bn"), "প্রতি পিসের দাম (৳)");
  assert.equal(translate("Quantity (pieces)", "bn"), "পরিমাণ (পিস)");
});

// ---------------------------------------------------------------------------
// cancellation
// ---------------------------------------------------------------------------
test("a cancelled listing stays in the list, in place, with the server's copy", () => {
  const list = [kgListing, pieceListing];
  const answer = { ...pieceListing, status: "cancelled" as const, available_qty_kg: 7 };
  const updated = farmer.replaceListing(list, farmer.cancelledVersion(pieceListing, answer));
  assert.equal(updated.length, 2);
  assert.deepEqual(updated.map((l) => l.listing_id), list.map((l) => l.listing_id));
  assert.equal(updated[1].status, "cancelled");
  assert.equal(updated[0], kgListing); // others untouched
  assert.equal(farmer.replaceListing(list, { ...kgListing, listing_id: "unknown" }).every((l, i) => l === list[i]), true);
});

test("without a usable answer the listing is still marked cancelled (only after success)", () => {
  assert.equal(farmer.cancelledVersion(pieceListing, null).status, "cancelled");
  assert.equal(farmer.cancelledVersion(pieceListing, { listing_id: "someone-else" }).status, "cancelled");
  assert.equal(farmer.isCancelled({ status: "cancelled" }), true);
  assert.equal(farmer.isCancelled({ status: "sold" }), false);
});

test("farmer listing card: no cancel action on a cancelled listing", () => {
  const active = render(h(ListingItemCard, { listing: pieceListing, deletingId: null, onDelete: noop }));
  assert.match(text(active), /Cancel this post/);
  const cancelled = render(h(ListingItemCard, {
    listing: { ...pieceListing, status: "cancelled" }, deletingId: null, onDelete: noop,
  }));
  assert.doesNotMatch(text(cancelled), /Cancel this post|Yes, cancel/);
  // The redesigned card keeps one button on every listing: the link to its details. Nothing else.
  const buttons = cancelled.match(/<button[^>]*>.*?<\/button>/g) ?? [];
  assert.equal(buttons.length, 1);
  assert.match(text(buttons[0]!), /Open post details/);
  assert.match(text(cancelled), /Cancelled by you/);
  assert.match(text(cancelled), /Past orders and records are still saved/);
  const busy = render(h(ListingItemCard, { listing: pieceListing, deletingId: pieceListing.listing_id, onDelete: noop }));
  assert.match(busy, /<button[^>]*disabled/); // no second request while one is in flight
});

// ---------------------------------------------------------------------------
// crop catalogue (read only)
// ---------------------------------------------------------------------------
test("the dashboard never tries to create crops", () => {
  const api = readFileSync(new URL("../src/api/farmer_api.ts", import.meta.url), "utf8");
  const modal = readFileSync(new URL("../src/components/farmer/listings/CreateListingModal.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(api, /createCrop|method: "POST",\s*body: input/);
  assert.doesNotMatch(modal, /createCrop|isNewCropMode|A new crop entry will be created/);
  assert.match(modal, /maintained centrally by Biponi/);
  assert.match(modal, /selling_unit: sellingUnit/);
});

test("every new farmer-screen string has Bangla", () => {
  const pairs: string[][] = JSON.parse(readFileSync(new URL("../src/lib/translations-farmer.json", import.meta.url), "utf8"));
  assert.ok(pairs.length >= 10);
  for (const [en, bn] of pairs) {
    assert.equal(translate(en, "bn"), bn, en);
    assert.match(bn, /[ঀ-৿]/, en);
  }
});
