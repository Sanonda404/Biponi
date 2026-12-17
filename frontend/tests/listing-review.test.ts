// Listing review (migration 011): new crop posts wait for a district agent or, for districts
// without one, an administrator. Admin route and menu, the review card in the listing's own unit,
// the "no agent" filter, the farmer's view of pending and rejected posts, and the Bangla text.
// Server-side renders, no browser. Run with `npm test`.
import "./support/tsx-hooks.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement as h, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import type { PendingListingItem } from "../src/types/districtAgent.ts";

const { LanguageProvider } = await import("../src/components/language-context.tsx");
const { PendingListingReviewCard } = await import("../src/pages/AdminListingReviewPage.tsx");
const { uncovered } = await import("../src/lib/listing-review-api.ts");
const { ListingItemCard } = await import("../src/components/farmer/listings/ListingItemCard.tsx");
const fx = await import("../src/lib/trade-fixtures.ts");
const nav = await import("../src/lib/nav-config.ts");
const { translate } = await import("../src/lib/language.ts");

const noop = () => {};
const render = (element: ReactElement) => renderToStaticMarkup(h(MemoryRouter, null, h(LanguageProvider, null, element)));
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

function renderBn(element: ReactElement) {
  const g = globalThis as { window?: unknown };
  const previous = g.window;
  g.window = { localStorage: { getItem: (k: string) => (k === "biponi-language" ? "bn" : null), setItem: noop, removeItem: noop } };
  try {
    return render(element);
  } finally {
    if (previous === undefined) delete g.window;
    else g.window = previous;
  }
}

function pending(overrides: Partial<PendingListingItem> = {}): PendingListingItem {
  return {
    listing_id: "11111111-1111-4111-8111-111111111111",
    farmer_id: "40000000-0000-4000-8000-000000000004",
    farmer_name: "Jamal Uddin",
    farmer_phone: "+8801611000005",
    farmer_is_verified: false,
    farmer_avg_rating: null,
    crop_name_en: "Cauliflower",
    crop_name_bn: "ফুলকপি",
    crop: { en: "Cauliflower", bn: "ফুলকপি" },
    union_name_en: "Balarhat",
    union_name_bn: "বালারহাট",
    union: { en: "Balarhat", bn: "বালারহাট" },
    upazila_name_en: "Mithapukur",
    upazila_name_bn: "মিঠাপুকুর",
    upazila: { en: "Mithapukur", bn: "মিঠাপুকুর" },
    district_name_en: "Rangpur",
    district_name_bn: "রংপুর",
    district: { en: "Rangpur", bn: "রংপুর" },
    quantity_kg: "12.00",
    available_qty_kg: "12.00",
    asking_price_per_kg: "35.00",
    selling_unit: "piece",
    description: null,
    status: "pending_review",
    created_at: "2026-12-16T08:00:00+06:00",
    district_id: 30,
    district_has_active_agent: false,
    ...overrides,
  };
}

test("admins get a listing review page behind AdminAccess, loaded on demand, in their menu", () => {
  const app = read("../src/App.tsx");
  assert.match(app, /<Route element=\{<AdminAccess \/>\}>[\s\S]*path="\/admin\/listings"[\s\S]*<AdminListingReviewPage \/>/);
  assert.match(app, /const AdminListingReviewPage = lazy\(/);
  const admin = nav.navFor("admin")!;
  assert.ok(nav.allItems(admin).some((item) => item.to === "/admin/listings"));
  assert.equal(nav.activeItemId(admin, "/admin/listings", ""), "listings");
  for (const role of ["farmer", "buyer", "driver"]) {
    assert.ok(!nav.allItems(nav.navFor(role)!).some((item) => item.to === "/admin/listings"), role);
  }
  // the client calls the admin-only endpoints, never the agent's district-limited ones
  const client = read("../src/lib/listing-review-api.ts");
  assert.match(client, /\/api\/district-agents\/admin\/listings/);
  assert.match(client, /method: "POST"/);
});

test("a post waiting for review shows its own unit, its place and whether an agent covers it", () => {
  const card = text(render(h(PendingListingReviewCard, { item: pending(), busy: false, onDecide: noop })));
  assert.match(card, /Cauliflower/);
  assert.match(card, /12 pieces/);
  assert.match(card, /৳35\.00 per piece/);
  assert.doesNotMatch(card, /\bkg\b/);
  assert.match(card, /Balarhat, Mithapukur, Rangpur/);
  assert.match(card, /No agent covers this district/);

  const covered = text(render(h(PendingListingReviewCard, {
    item: pending({ selling_unit: "kg", quantity_kg: "300.00", district_has_active_agent: true, farmer_is_verified: true }),
    busy: false,
    onDecide: noop,
  })));
  assert.match(covered, /300 kg/);
  assert.match(covered, /Verified farmer/);
  assert.doesNotMatch(covered, /No agent covers this district/);

  const nowhere = text(render(h(PendingListingReviewCard, {
    item: pending({ union_name_en: null, union_name_bn: null, upazila_name_en: null, upazila_name_bn: null,
                    district_name_en: null, district_name_bn: null, district_id: null }),
    busy: false,
    onDecide: noop,
  })));
  assert.match(nowhere, /No location on this account/);
});

test("rejecting needs a reason; nothing can be sent twice while a decision is saving", () => {
  const html = render(h(PendingListingReviewCard, { item: pending(), busy: false, onDecide: noop }));
  const buttons = html.match(/<button[^>]*>.*?<\/button>/g) ?? [];
  const approve = buttons.find((b) => /Approve/.test(b))!;
  const reject = buttons.find((b) => /Reject/.test(b))!;
  const isDisabled = (button: string) => /\sdisabled=""/.test(button);
  assert.equal(isDisabled(approve), false);
  assert.equal(isDisabled(reject), true); // no reason typed yet
  const busy = render(h(PendingListingReviewCard, { item: pending(), busy: true, onDecide: noop }));
  assert.equal((busy.match(/<button[^>]*\sdisabled=""/g) ?? []).length, 2);
});

test("the default filter keeps only the posts no agent will see", () => {
  const items = [pending(), pending({ listing_id: "b", district_has_active_agent: true }),
                 pending({ listing_id: "c", district_id: null, district_has_active_agent: false })];
  assert.deepEqual(uncovered(items).map((i) => i.listing_id), [items[0].listing_id, "c"]);
});

test("the review screen and the farmer's waiting and rejected posts read in Bangla", () => {
  const card = text(renderBn(h(PendingListingReviewCard, { item: pending(), busy: false, onDecide: noop })));
  assert.match(card, /ফুলকপি/);
  assert.match(card, /১২ পিস/);
  assert.match(card, /এই জেলায় কোনো প্রতিনিধি নেই/);
  assert.match(card, /অনুমোদন করুন/);
  for (const phrase of [
    "Listing review",
    "New crop posts wait here until a district agent or an admin approves them. Buyers cannot see them before that.",
    "Districts without an agent", "Nothing is waiting for review", "This listing is not waiting for review.",
    "Rejection reason is required when rejecting a listing.", "Approved: buyers can see it now.",
  ]) {
    assert.doesNotMatch(translate(phrase, "bn"), /[A-Za-z]/, phrase);
  }

  const waiting = text(renderBn(h(ListingItemCard, {
    listing: { ...fx.fixturePieceListing, status: "pending_review" } as never, deletingId: null, onDelete: async () => {},
  })));
  assert.match(waiting, /প্রতিনিধির অনুমোদনের অপেক্ষায়/);
  const rejected = text(render(h(ListingItemCard, {
    listing: { ...fx.fixturePieceListing, status: "rejected", reject_reason: "Price too high" } as never,
    deletingId: null, onDelete: async () => {},
  })));
  assert.match(rejected, /Not approved by agent/);
  assert.match(rejected, /Price too high/);
});
