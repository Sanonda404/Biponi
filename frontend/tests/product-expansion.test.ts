// Product expansion (migration 016): crops, fish, meat and eggs on the buyer marketplace and
// the market map, the per-group post rules, and the account language kept across sign-ins.
import "./support/tsx-hooks.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement as h, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";

const { LanguageProvider } = await import("../src/components/language-context.tsx");
const groups = await import("../src/lib/product-groups.ts");
const market = await import("../src/lib/marketplace-query.ts");
const intel = await import("../src/lib/intelligence-format.ts");
const sync = await import("../src/lib/language-sync.ts");
const { translate } = await import("../src/lib/language.ts");
const { CategoryChips } = await import("../src/components/buyer/MarketplaceFilters.tsx");
const { ProductDetailsList } = await import("../src/components/listing/ProductDetails.tsx");

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const render = (element: ReactElement) => renderToStaticMarkup(h(MemoryRouter, null, h(LanguageProvider, null, element)));
const noop = () => {};

// ---------------------------------------------------------------------------
// product groups: the frontend twin of backend src/core/products.py
// ---------------------------------------------------------------------------
test("groups: the catalogue category decides the group; eggs are sold by the piece only", () => {
  assert.equal(groups.groupOfCategory("vegetable"), "crops");
  assert.equal(groups.groupOfCategory(null), "crops", "older products without a category stay crops");
  assert.equal(groups.groupOfCategory("fish"), "fish");
  assert.equal(groups.groupOfCategory("meat"), "meat");
  assert.equal(groups.groupOfCategory("egg"), "eggs");
  assert.equal(groups.productGroupOf({ product_group: "fish", category: "vegetable" }), "fish", "the server's group wins");
  assert.deepEqual([...groups.GROUP_UNITS.eggs], ["piece"]);
  assert.deepEqual([...groups.GROUP_UNITS.fish], ["kg", "piece"]);
  assert.equal(groups.DATE_LABELS.fish, "Catch or harvest date");
  assert.match(groups.GROUP_HINTS.meat, /No beef/);
});

test("groups: only the group's own detail fields are sent, trimmed, with known option values", () => {
  assert.deepEqual(
    groups.cleanProductDetails("fish", { storage: "live", source: "wild", farming_method: "  pond   and cage ", packaging: "x" }),
    { storage: "live", source: "wild", farming_method: "pond and cage" },
  );
  assert.equal(groups.cleanProductDetails("fish", { storage: "smoked" }), null, "unknown option dropped");
  assert.equal(groups.cleanProductDetails("crops", { storage: "fresh" }), null, "crops carry no extra details");
  assert.equal(groups.cleanProductDetails("eggs", { packaging: "a".repeat(200) })!.packaging.length, groups.MAX_DETAIL_TEXT);
  assert.deepEqual(groups.productDetailRows("fish", { source: "farmed", storage: "fresh" }), [
    ["Condition", "Fresh, not frozen"],
    ["Source", "Farmed"],
  ]);
  const html = render(h(ProductDetailsList, { group: "fish", details: { storage: "live" } }));
  assert.match(html, /Alive/);
});

// ---------------------------------------------------------------------------
// buyer marketplace: browse by group
// ---------------------------------------------------------------------------
test("marketplace: the group lives in the URL and is sent to GET /api/listings", () => {
  const q = market.parseMarketQuery(new URLSearchParams("group=fish&q=rui"));
  assert.equal(q.group, "fish");
  assert.equal(market.toSearchParams(q).get("group"), "fish");
  assert.equal(market.toApiParams(q).get("group"), "fish");
  assert.equal(market.parseMarketQuery(new URLSearchParams("group=dairy")).group, null, "unknown groups are ignored");
  // a crop category only belongs with crops (or no group)
  assert.equal(market.parseMarketQuery(new URLSearchParams("group=meat&category=fruit")).category, null);
  assert.equal(market.parseMarketQuery(new URLSearchParams("group=crops&category=fruit")).category, "fruit");
  assert.ok(market.hasActiveFilters({ ...market.DEFAULT_QUERY, group: "eggs" }));
});

test("marketplace: choosing a group clears a crop category; a crop category means crops", () => {
  const veg = { ...market.DEFAULT_QUERY, group: "crops" as const, category: "vegetable" as const };
  assert.deepEqual([market.updateQuery(veg, { group: "fish" }).group, market.updateQuery(veg, { group: "fish" }).category], ["fish", null]);
  const picked = market.updateQuery(market.DEFAULT_QUERY, { category: "spice" });
  assert.equal(picked.group, "crops");
  assert.equal(market.searchCategory({ group: "eggs", category: null }), "egg", "search suggestions follow the group");
  assert.equal(market.categoryLabel("fish"), "Fish");
});

test("marketplace chips: groups first; crop categories only when browsing crops", () => {
  const all = render(h(CategoryChips, { group: null, value: null, onChange: noop }));
  for (const label of ["All products", "Crops", "Fish", "Meat", "Eggs"]) assert.match(all, new RegExp(`>${label}<`));
  assert.doesNotMatch(all, />Vegetables</);
  const crops = render(h(CategoryChips, { group: "crops", value: null, onChange: noop }));
  assert.match(crops, /All crops/);
  assert.match(crops, />Vegetables</);
  assert.match(crops, /aria-pressed="true"[^>]*>(<svg[\s\S]*?<\/svg>)?Crops/);
  const fish = render(h(CategoryChips, { group: "fish", value: null, onChange: noop }));
  assert.doesNotMatch(fish, />Vegetables</, "fish has no crop sub-categories");
});

// ---------------------------------------------------------------------------
// market map: the group narrows every figure; the map re-measures itself
// ---------------------------------------------------------------------------
test("market map: the group is kept in the URL and sent with every request", () => {
  const state = intel.parseIntelligenceParams(new URLSearchParams("group=meat&crop=45"));
  assert.equal(state.group, "meat");
  assert.equal(intel.toIntelligenceParams(state).get("group"), "meat");
  assert.equal(intel.parseIntelligenceParams(new URLSearchParams("group=beef")).group, null);
  assert.equal(intel.toIntelligenceParams(intel.DEFAULT_INTELLIGENCE_STATE).has("group"), false);
  const page = read("../src/pages/AgriculturalIntelligencePage.tsx");
  assert.match(page, /overview\(crop_id, window, signal, group\)/);
  assert.equal((page.match(/crop_id, window, group \}/g) ?? []).length, 3, "areas (map and focus) and rankings");
  assert.match(page, /crop_id,\s+group,\s+district_id/, "listings");
  assert.match(read("../src/components/intelligence/GeoMap.tsx"), /useMapResize\(el, map, ready\)/);
});

// ---------------------------------------------------------------------------
// language: the account's saved language wins on every sign-in and reload
// ---------------------------------------------------------------------------
test("language: the account's language is applied on sign-in, switches are saved, signed-out does nothing", () => {
  let memory = sync.initialSyncMemory("en");
  let action;
  [memory, action] = sync.syncLanguage(memory, { userId: null, preferred: null, language: "en" });
  assert.deepEqual(action, {});
  // signs in: the account says Bangla, the device says English -> Bangla
  [memory, action] = sync.syncLanguage(memory, { userId: "u1", preferred: "bn", language: "en" });
  assert.deepEqual(action, { apply: "bn" });
  // our own switch is not saved back
  [memory, action] = sync.syncLanguage(memory, { userId: "u1", preferred: "bn", language: "bn" });
  assert.deepEqual(action, {});
  // the person switches to English in the header -> saved to the account
  [memory, action] = sync.syncLanguage(memory, { userId: "u1", preferred: "bn", language: "en" });
  assert.deepEqual(action, { save: "en" });
  [memory, action] = sync.syncLanguage(memory, { userId: "u1", preferred: "en", language: "en" });
  assert.deepEqual(action, {});
  // another account on the same device gets its own language
  [memory, action] = sync.syncLanguage(memory, { userId: "u2", preferred: "bn", language: "en" });
  assert.deepEqual(action, { apply: "bn" });
  assert.match(read("../src/App.tsx"), /<AccountLanguageSync \/>/);
});

test("Bangla: product groups, details and the new browsing labels", () => {
  for (const phrase of [
    "Fish", "Meat", "Eggs", "All fish", "All meat", "All eggs", "Crop categories", "Product categories",
    "Catch or harvest date", "Slaughter or processing date", "Laying date", "Alive", "Fresh, not frozen", "Frozen",
    "Wild caught", "Farmed", "Product details", "What are you selling?", "Search products, e.g. potato or rui",
    "See where crops, fish, meat and eggs can be bought now and where they have been traded, from live Biponi posts and orders. Choose an area to find its posts.",
  ]) {
    assert.doesNotMatch(translate(phrase, "bn"), /[A-Za-z]{3,}/, phrase);
  }
  assert.equal(translate("Fresh white heads", "bn"), "Fresh white heads", "farmers' own words are left alone");
});
