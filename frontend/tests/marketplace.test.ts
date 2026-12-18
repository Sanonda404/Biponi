// Buyer marketplace logic. Run with `npm test` (Node's built-in test runner).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  CATEGORIES,
  DEFAULT_QUERY,
  MAX_SEARCH_LENGTH,
  SORTS,
  backToMarketplace,
  clearFilters,
  cropName,
  formatDate,
  formatKg,
  formatTaka,
  gradeLabel,
  hasActiveFilters,
  isListingId,
  isUpcoming,
  listingPath,
  locationLabel,
  normalizeSearch,
  pageWindow,
  parseMarketQuery,
  rangeLabel,
  toApiParams,
  toSearchParams,
  updateQuery,
  type MarketQuery,
} from "../src/lib/marketplace-query.ts";
import { BUYER_LIMITS, BUYER_TYPES, buyerAccountChanges, buyerAccountForm, buyerTypeLabel } from "../src/lib/buyer.ts";
import type { ApiUser, BuyerProfile } from "../src/lib/api.ts";

const query = (patch: Partial<MarketQuery> = {}): MarketQuery => ({ ...DEFAULT_QUERY, ...patch });

// ---------------------------------------------------------------------------
// URL state
// ---------------------------------------------------------------------------
test("query: categories and sorts match the backend enum values", () => {
  assert.deepEqual(
    CATEGORIES.map((c) => c.value),
    ["vegetable", "fruit", "grain", "pulse", "spice", "other"],
  );
  assert.deepEqual(
    SORTS.map((s) => s.value),
    ["newest", "price_asc", "price_desc"],
  );
});

test("query: parses a full marketplace URL", () => {
  const parsed = parseMarketQuery(
    new URLSearchParams("q=potato&category=vegetable&district=10&upazila=100&union=1001&sort=price_asc&page=3"),
  );
  assert.deepEqual(parsed, {
    q: "potato",
    category: "vegetable",
    districtId: 10,
    upazilaId: 100,
    unionId: 1001,
    sort: "price_asc",
    page: 3,
  });
});

test("query: invalid or hostile URL values fall back to defaults", () => {
  const parsed = parseMarketQuery(
    new URLSearchParams("category=weapons&district=-4&upazila=1.5&union=abc&sort=drop&page=0"),
  );
  assert.deepEqual(parsed, DEFAULT_QUERY);
  assert.equal(parseMarketQuery(new URLSearchParams("page=99999999")).page, 1);
  assert.equal(parseMarketQuery(new URLSearchParams("district=99999999999")).districtId, null);
});

test("query: search text is trimmed, collapsed and capped", () => {
  assert.equal(normalizeSearch("  red   potato \n"), "red potato");
  assert.equal(normalizeSearch(null), "");
  assert.equal(normalizeSearch("x".repeat(200)).length, MAX_SEARCH_LENGTH);
  assert.equal(parseMarketQuery(new URLSearchParams(`q=${"a".repeat(200)}`)).q.length, MAX_SEARCH_LENGTH);
});

test("query: URL round-trip keeps state and leaves out defaults", () => {
  assert.equal(toSearchParams(DEFAULT_QUERY).toString(), "");
  const state = query({ q: "আলু", category: "vegetable", districtId: 10, sort: "price_desc", page: 2 });
  assert.deepEqual(parseMarketQuery(toSearchParams(state)), state);
});

test("query: API parameters use the backend names", () => {
  const params = toApiParams(query({ q: "rice", category: "grain", districtId: 1, upazilaId: 2, unionId: 3, page: 4 }), 8);
  assert.equal(
    params.toString(),
    "q=rice&category=grain&district_id=1&upazila_id=2&union_id=3&sort=newest&page=4&page_size=8",
  );
  assert.equal(toApiParams(DEFAULT_QUERY).toString(), "sort=newest&page=1&page_size=12");
});

test("query: changing a filter returns to page 1; paging keeps filters", () => {
  const start = query({ q: "rice", category: "grain", page: 5 });
  assert.equal(updateQuery(start, { sort: "price_asc" }).page, 1);
  assert.equal(updateQuery(start, { category: "fruit" }).page, 1);
  const paged = updateQuery(start, { page: 6 });
  assert.deepEqual(paged, { ...start, page: 6 });
});

test("query: a new district clears upazila and union; a new upazila clears union", () => {
  const start = query({ districtId: 10, upazilaId: 100, unionId: 1001 });
  assert.deepEqual(updateQuery(start, { districtId: 20 }), query({ districtId: 20 }));
  assert.deepEqual(updateQuery(start, { upazilaId: 101 }), query({ districtId: 10, upazilaId: 101 }));
  // Same district again: nothing below it is cleared.
  assert.deepEqual(updateQuery(start, { districtId: 10 }), { ...start, page: 1 });
});

test("query: active filters and clearing them (sort is kept)", () => {
  assert.equal(hasActiveFilters(DEFAULT_QUERY), false);
  assert.equal(hasActiveFilters(query({ sort: "price_asc", page: 3 })), false);
  assert.equal(hasActiveFilters(query({ q: "x" })), true);
  assert.equal(hasActiveFilters(query({ unionId: 5 })), true);
  assert.deepEqual(clearFilters(query({ q: "x", districtId: 1, sort: "price_desc", page: 4 })), query({ sort: "price_desc" }));
});

// ---------------------------------------------------------------------------
// Navigation safety
// ---------------------------------------------------------------------------
test("navigation: listing IDs must be UUIDs", () => {
  assert.equal(isListingId("3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e"), true);
  for (const bad of [undefined, "", "123", "../admin", "3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4", "x".repeat(36)]) {
    assert.equal(isListingId(bad), false, String(bad));
  }
  assert.equal(listingPath("a/b?c"), "/listings/a%2Fb%3Fc");
});

test("navigation: 'Back to marketplace' only returns to the marketplace", () => {
  assert.equal(backToMarketplace({ from: "/?q=rice&page=2" }), "/?q=rice&page=2");
  assert.equal(backToMarketplace({ from: "/" }), "/");
  for (const bad of [
    null,
    undefined,
    "/?q=x",
    { from: "https://evil.example" },
    { from: "//evil.example" },
    { from: "/\\evil.example" },
    { from: "/account" },
    { from: "javascript:alert(1)" },
    { from: 42 },
  ]) {
    assert.equal(backToMarketplace(bad), "/", JSON.stringify(bad));
  }
});

// ---------------------------------------------------------------------------
// Display
// ---------------------------------------------------------------------------
test("display: names follow the language, with a fallback", () => {
  assert.equal(cropName({ name_en: "Potato", name_bn: "আলু" }, "bn"), "আলু");
  assert.equal(cropName({ name_en: "Potato", name_bn: "আলু" }, "en"), "Potato");
  assert.equal(cropName({ name_en: "Potato", name_bn: "" }, "bn"), "Potato");
  const place = (id: number, name_en: string) => ({ id, name_en, name_bn: name_en.toUpperCase() });
  assert.equal(
    locationLabel({ union: place(1, "Sherpur"), upazila: place(2, "Sherpur Sadar"), district: place(3, "Bogura") }, "en"),
    "Sherpur Sadar, Bogura",
  );
  assert.equal(locationLabel({ union: null, upazila: null, district: place(3, "Bogura") }, "en"), "Bogura");
  assert.equal(locationLabel(null, "en"), "");
});

test("display: prices, quantities and grades", () => {
  assert.equal(formatTaka("25.00"), "৳25");
  assert.equal(formatTaka("1250.5"), "৳1,250.50");
  assert.equal(formatTaka("150000"), "৳1,50,000");
  assert.equal(formatTaka(null), "");
  assert.equal(formatTaka("abc"), "");
  assert.equal(formatKg("1500.00"), "1,500 kg");
  assert.equal(gradeLabel("A"), "Grade A");
  assert.equal(gradeLabel("ungraded"), "Ungraded");
  assert.equal(gradeLabel(null), null);
});

test("display: dates use fixed month names and the local calendar day", () => {
  assert.equal(formatDate("2026-09-03"), "3 Sep 2026");
  assert.equal(formatDate("2026-12-12"), "12 Dec 2026");
  assert.equal(formatDate("not a date"), "");
  assert.equal(formatDate(null), "");
  const now = new Date("2026-06-01T10:00:00");
  assert.equal(isUpcoming("2026-06-02", now), true);
  assert.equal(isUpcoming("2026-05-31", now), false);
  assert.equal(isUpcoming(null, now), false);
});

test("pagination: page window and range", () => {
  assert.deepEqual(pageWindow(1, 1), [1]);
  assert.deepEqual(pageWindow(1, 0), []);
  assert.deepEqual(pageWindow(1, 3), [1, 2, 3]);
  assert.deepEqual(pageWindow(5, 10), [1, "gap", 4, 5, 6, "gap", 10]);
  assert.deepEqual(rangeLabel(2, 12, 30), { from: 13, to: 24 });
  assert.deepEqual(rangeLabel(3, 12, 30), { from: 25, to: 30 });
  assert.deepEqual(rangeLabel(1, 12, 0), { from: 0, to: 0 });
});

// ---------------------------------------------------------------------------
// Account settings
// ---------------------------------------------------------------------------
const user: ApiUser = {
  user_id: "u1",
  phone: "+8801712345678",
  full_name: "Rahim Traders",
  role: "buyer",
  preferred_language: "bn",
  has_smartphone: true,
  union_id: null,
  is_verified: false,
  avg_rating: null,
  created_at: "2026-01-01T00:00:00Z",
};
const profile: BuyerProfile = {
  user_id: "u1",
  business_name: "Rahim Store",
  buyer_type: "retailer",
  trade_license_no: null,
  delivery_address: "Dhaka",
};

test("account: unchanged form sends nothing", () => {
  assert.deepEqual(buyerAccountChanges(user, profile, buyerAccountForm(user, profile)), { account: null, profile: null });
});

test("account: only changed account fields are sent; the profile is sent whole", () => {
  const form = { ...buyerAccountForm(user, profile), fullName: "  Rahim Ahmed ", tradeLicense: " TL-1 " };
  assert.deepEqual(buyerAccountChanges(user, profile, form), {
    account: { full_name: "Rahim Ahmed" },
    profile: { business_name: "Rahim Store", buyer_type: "retailer", trade_license_no: "TL-1", delivery_address: "Dhaka" },
  });
  const cleared = { ...buyerAccountForm(user, profile), businessName: "   ", buyerType: "" as const };
  const changes = buyerAccountChanges(user, profile, cleared);
  assert.ok(typeof changes !== "string");
  assert.equal(changes.account, null);
  assert.deepEqual(changes.profile, { business_name: null, buyer_type: null, trade_license_no: null, delivery_address: "Dhaka" });
});

test("account: a missing profile row is created from the form", () => {
  const form = { ...buyerAccountForm(user, null), businessName: "New Shop" };
  const changes = buyerAccountChanges(user, null, form);
  assert.ok(typeof changes !== "string");
  assert.equal(changes.profile?.business_name, "New Shop");
});

test("account: role and phone are never part of an update", () => {
  const form = { ...buyerAccountForm(user, profile), fullName: "Someone Else", preferredLanguage: "en" as const };
  const changes = buyerAccountChanges(user, profile, form);
  assert.ok(typeof changes !== "string");
  assert.deepEqual(Object.keys(changes.account ?? {}).sort(), ["full_name", "preferred_language"]);
  assert.ok(!("role" in (changes.account ?? {})) && !("phone" in (changes.account ?? {})));
});

test("account: validation mirrors the backend limits", () => {
  const base = buyerAccountForm(user, profile);
  assert.equal(buyerAccountChanges(user, profile, { ...base, fullName: " a " }), "Enter your full name.");
  assert.equal(
    buyerAccountChanges(user, profile, { ...base, fullName: "x".repeat(BUYER_LIMITS.fullNameMax + 1) }),
    "Your name is too long.",
  );
  assert.equal(
    buyerAccountChanges(user, profile, { ...base, businessName: "x".repeat(BUYER_LIMITS.businessName + 1) }),
    "The business name is too long.",
  );
  assert.equal(
    buyerAccountChanges(user, profile, { ...base, tradeLicense: "x".repeat(BUYER_LIMITS.tradeLicense + 1) }),
    "The trade license number is too long.",
  );
  assert.equal(
    buyerAccountChanges(user, profile, { ...base, deliveryAddress: "x".repeat(BUYER_LIMITS.deliveryAddress + 1) }),
    "The delivery address is too long.",
  );
  assert.equal(
    buyerAccountChanges(user, profile, { ...base, buyerType: "admin" as never }),
    "Choose a valid buyer type.",
  );
});

test("account: buyer types match the backend enum", () => {
  assert.deepEqual(
    BUYER_TYPES.map((t) => t.value),
    ["retailer", "restaurant", "chain", "wholesaler", "other"],
  );
  assert.equal(buyerTypeLabel("chain"), "Chain store");
  assert.equal(buyerTypeLabel(null), null);
});

// ---------------------------------------------------------------------------
// Translations
// ---------------------------------------------------------------------------
test("translations: every fixed buyer-marketplace label has a Bangla translation", () => {
  const pairs = JSON.parse(readFileSync(new URL("../src/lib/translations.json", import.meta.url), "utf8")) as string[][];
  const bangla = new Map(pairs.map(([en, bn]) => [en, bn]));
  const labels = [
    ...CATEGORIES.map((c) => c.label),
    ...SORTS.map((s) => s.label),
    ...BUYER_TYPES.map((t) => t.label),
    "Grade",
    "Ungraded",
    "Find crops",
    "Recently added",
    "Near you",
    "Available crops",
    "Search results",
    "No products match your search",
    "No products are listed yet",
    "Could not load products",
    "Could not load this listing",
    "Listing not available",
    "This listing was not found or is no longer available.",
    "Back to marketplace",
    "View details",
    "Account settings",
    "Buyer accounts only",
    "This page is only available to buyer accounts.",
    "Location filters will appear once district and union data has been added.",
    ...["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
  ];
  const missing = labels.filter((label) => !bangla.get(label));
  assert.deepEqual(missing, []);
});
