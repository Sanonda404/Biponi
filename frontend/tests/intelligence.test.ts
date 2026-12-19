// Milestone 6: agricultural intelligence, maps, theme and live tracking (client side).
// Run with `npm test`. Pure rules are tested directly; components render with
// renderToStaticMarkup (no browser), so Leaflet maps themselves are not exercised here.
import "./support/tsx-hooks.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createElement as h, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import type { AreaStat, Historical, Overview, PlaceHit, Ranking } from "../src/lib/intelligence-types.ts";
import type { Tracking } from "../src/lib/tracking-types.ts";
import type { CropSummary, ListingCard } from "../src/lib/marketplace-types.ts";

const fmt = await import("../src/lib/intelligence-format.ts");
const crops = await import("../src/lib/crops.ts");
const mapConfig = await import("../src/lib/map-config.ts");
const theme = await import("../src/lib/theme.ts");
const tf = await import("../src/lib/tracking-format.ts");
const { intelligenceQuery } = await import("../src/lib/intelligence-api.ts");
const { translate } = await import("../src/lib/language.ts");
const { LanguageProvider } = await import("../src/components/language-context.tsx");
const { ThemeProvider, ThemeToggle } = await import("../src/components/theme-provider.tsx");
const { CropSelector } = await import("../src/components/intelligence/CropSelector.tsx");
const { DistrictRanking } = await import("../src/components/intelligence/DistrictRanking.tsx");
const { HistoricalPanel } = await import("../src/components/intelligence/HistoricalPanel.tsx");
const { AnalyticsCards, AreaInfoPanel, AreaList } = await import("../src/components/intelligence/AreaStats.tsx");
const { MapLegend, MapBreadcrumbs, Segmented } = await import("../src/components/intelligence/MapParts.tsx");
const { LocalListingCard } = await import("../src/components/intelligence/LocalListings.tsx");
const { TrackingStatusPanel, TrackingControls } = await import("../src/components/transport/LiveTracking.tsx");

const render = (element: ReactElement) =>
  renderToStaticMarkup(h(MemoryRouter, null, h(ThemeProvider, null, h(LanguageProvider, null, element))));
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const noop = () => {};

// ---------------------------------------------------------------------------
// fixtures
// ---------------------------------------------------------------------------
const potato: CropSummary = { crop_id: 1, name_en: "Potato", name_bn: "আলু", category: "vegetable", default_unit: "kg" };
const cauliflower: CropSummary = { crop_id: 2, name_en: "Cauliflower", name_bn: "ফুলকপি", category: "vegetable", default_unit: "piece" };
const rice: CropSummary = { crop_id: 3, name_en: "Rice (Aman)", name_bn: "আমন ধান", category: "grain", default_unit: "maund" };
// precomposed য় (U+09DF) as the API stores it
const bogura = { name_en: "Bogura", name_bn: "বগুড়া" };

const area = (id: number, kg: string | null, piece: string | null, orders = 0): AreaStat => ({
  level: "district",
  area_id: id,
  name_en: `District ${id}`,
  name_bn: `জেলা ${id}`,
  parent_id: 1,
  availability: [
    ...(kg ? [{ unit: "kg" as const, quantity: kg, listings: 2, farmers: 1 }] : []),
    ...(piece ? [{ unit: "piece" as const, quantity: piece, listings: 1, farmers: 1 }] : []),
  ],
  trades: { orders, active: orders, completed: 0, disputed: 0, quantities: orders ? [{ unit: "kg", quantity: "100.00" }] : [] },
});

const overview: Overview = {
  crop: potato,
  window: "365",
  availability: [
    { unit: "kg", quantity: "1250.00", listings: 3, farmers: 2 },
    { unit: "piece", quantity: "40.00", listings: 1, farmers: 1 },
  ],
  trades: { orders: 5, active: 2, completed: 3, disputed: 0, quantities: [{ unit: "kg", quantity: "300.00" }] },
  cancelled_orders: 1,
  unlocated_listings: 2,
  districts_with_stock: 2,
  historical_available: false,
  generated_at: "2026-12-13T06:00:00Z",
};

const ranking = (metric: Ranking["metric"], available = true): Ranking => ({
  crop: potato,
  metric,
  unit: metric === "trade_count" ? "orders" : metric === "historical" ? "tonnes" : "kg",
  window: "365",
  period: metric === "historical" ? "2025" : null,
  rows: available
    ? [
        { rank: 1, district_id: 10, ...bogura, value: "900.00", unit: "kg" },
        { rank: 2, district_id: 11, name_en: "Naogaon", name_bn: "নওগাঁ", value: "300.00", unit: "kg" },
      ]
    : [],
  available,
  generated_at: "2026-12-13T06:00:00Z",
});

const tracking = (patch: Partial<Tracking> = {}): Tracking => ({
  job_id: "0b6a1d2e-0000-4000-8000-000000000009",
  job_status: "in_progress",
  progress_pct: 50,
  my_relation: "buyer",
  status: "active",
  consent_at: "2026-12-13T05:00:00Z",
  started_at: "2026-12-13T05:00:00Z",
  paused_at: null,
  stopped_at: null,
  stop_reason: null,
  position: { lat: 24.85, lng: 89.37, accuracy_m: 12, reported_at: "2026-12-13T05:10:00Z" },
  age_seconds: 20,
  freshness: "live",
  trail: [],
  pickup: { lat: 24.85, lng: 89.37, precision: "area" },
  destination: { lat: 23.75, lng: 90.37, precision: "exact" },
  route: { available: false, from_point: null, distance_km: null, duration_min: null, geometry: [], provider: null, reason: "No road-routing service is configured." },
  can_share: false,
  poll_seconds: 10,
  min_report_seconds: 5,
  ...patch,
});

// ---------------------------------------------------------------------------
// units, scales and legends
// ---------------------------------------------------------------------------
test("kilograms and pieces are never mixed", () => {
  const a = area(1, "500.00", "30.00", 2);
  assert.equal(fmt.areaValue(a, "availability", "kg"), 500);
  assert.equal(fmt.areaValue(a, "availability", "piece"), 30);
  assert.equal(fmt.areaValue(area(2, null, "7.00"), "availability", "kg"), 0);
  assert.equal(fmt.areaValue(a, "trades", "kg"), 2);
  assert.equal(fmt.tradeQuantityFor(a, "piece"), 0);
  assert.equal(fmt.areaValue(undefined, "availability", "kg"), 0);
});

test("colour scale: zero is white, five round classes, legend covers every class", () => {
  const scale = fmt.makeScale([0, 120, 980], fmt.AVAILABILITY_COLORS);
  assert.deepEqual(scale.breaks, [200, 400, 600, 800, 1000]);
  assert.equal(fmt.colorOf(0, scale), "#ffffff");
  assert.equal(fmt.classOf(1, scale), 1);
  assert.equal(fmt.classOf(200, scale), 1);
  assert.equal(fmt.classOf(201, scale), 2);
  assert.equal(fmt.classOf(980, scale), 5);
  assert.equal(fmt.classOf(5000, scale), 5);
  const rows = fmt.legendRows(scale);
  assert.equal(rows.length, 6);
  assert.equal(rows[0]!.to, null);
  assert.equal(rows[5]!.color, fmt.AVAILABILITY_COLORS[5]);
  assert.deepEqual(fmt.makeScale([], fmt.TRADE_COLORS).breaks, [1, 2, 3, 4, 5]);
  assert.equal(fmt.niceCeil(37), 50);
  assert.equal(fmt.niceCeil(0.3), 0.5);
  assert.equal(fmt.tradeRadius(0, 10), 0);
  assert.ok(fmt.tradeRadius(10, 10) > fmt.tradeRadius(1, 10));
  assert.equal(fmt.barWidth("0", 10), 0);
  assert.equal(fmt.barWidth("1", 1000), 2);
  assert.equal(fmt.barWidth("500", 1000), 50);
});

test("numbers are grouped and turn into Bangla digits with the language", () => {
  assert.equal(fmt.formatAmount("1250000.5"), "12,50,000.5");
  assert.equal(fmt.formatUnitAmount("1200.00", "piece"), "1,200 pieces");
  assert.equal(translate(fmt.formatUnitAmount("1200.00", "kg"), "bn"), "১,২০০ কেজি");
});

// ---------------------------------------------------------------------------
// boundary to database matching
// ---------------------------------------------------------------------------
test("boundary names match database places, with old spellings, never by guessing", () => {
  assert.equal(fmt.placeKey("Bogra Sadar Upazila"), "bogurasadar");
  assert.equal(fmt.placeKey("Chittagong"), "chattogram");
  assert.equal(fmt.placeKey("Cox's Bazar"), "coxsbazar");
  const places = [
    { id: 1, name_en: "Chattogram" },
    { id: 2, name_en: "Bogura Sadar" },
    { id: 3, name_en: "Sherpur" },
    { id: 4, name_en: "Sherpur" },
    { id: 5, name_en: "Shibganj" },
  ];
  const matched = fmt.matchByName(["Chittagong", "Bogra Sadar", "Sherpur", "Unknown", "Shibganj", "Shibganj"], places);
  assert.equal(matched.get(0), 1);
  assert.equal(matched.get(1), 2);
  assert.equal(matched.has(2), false, "a name used twice in the database stays unmatched");
  assert.equal(matched.has(3), false);
  assert.equal(matched.has(4), false, "a name used twice on the map stays unmatched");
  assert.equal(fmt.matchByName(["Gabtali"], [{ id: 9, name_en: "Gabtali Sadar" }]).get(0), 9);
});

test("the bundled boundary files are complete and inside Bangladesh", () => {
  const districts = JSON.parse(readFileSync("public/geo/districts.json", "utf8"));
  const ids = districts.features.map((f: { properties: { id: number } }) => f.properties.id).sort((a: number, b: number) => a - b);
  assert.deepEqual(ids, Array.from({ length: 64 }, (_, i) => i + 1));
  assert.match(districts.metadata.licence, /CC BY/);
  assert.equal(JSON.parse(readFileSync("public/geo/divisions.json", "utf8")).features.length, 8);
  let upazilas = 0;
  let unions = 0;
  for (const id of ids) {
    upazilas += JSON.parse(readFileSync(`public/geo/upazilas/${id}.json`, "utf8")).features.length;
    unions += JSON.parse(readFileSync(`public/geo/unions/${id}.json`, "utf8")).features.length;
  }
  assert.equal(upazilas, 544);
  assert.equal(unions, 5160);
  for (const feature of districts.features) {
    const ring = feature.geometry.type === "Polygon" ? feature.geometry.coordinates[0] : feature.geometry.coordinates[0][0];
    for (const [lng, lat] of ring) assert.ok(lat > 20 && lat < 27 && lng > 87.5 && lng < 93, `${feature.properties.name} out of range`);
  }
  assert.ok(existsSync("public/geo/README.md"));
});

// ---------------------------------------------------------------------------
// selection, URL state and search
// ---------------------------------------------------------------------------
test("selection drills down, breadcrumbs go back up", () => {
  const s0 = fmt.EMPTY_SELECTION;
  assert.equal(fmt.displayLevel(s0, "district"), "district");
  assert.equal(fmt.displayLevel(s0, "division"), "division");
  const s1 = fmt.selectArea(s0, "district", 10, { division_id: 1 });
  assert.deepEqual(s1, { division_id: 1, district_id: 10, upazila_id: null, union_id: null });
  assert.equal(fmt.displayLevel(s1, "district"), "upazila");
  assert.equal(fmt.displayParent(s1), 10);
  const s2 = fmt.selectArea(fmt.selectArea(s1, "upazila", 101), "union", 1001);
  assert.equal(fmt.displayLevel(s2, "district"), "union");
  assert.deepEqual(fmt.deepest(s2), { level: "union", id: 1001 });
  assert.deepEqual(fmt.upTo(s2, "district"), s1);
  assert.deepEqual(fmt.upTo(s2, "country"), s0);
  assert.equal(fmt.hasSelection(s0), false);
  // choosing a district elsewhere clears the old upazila and union
  assert.deepEqual(fmt.selectArea(s2, "district", 11, { division_id: 1 }), { division_id: 1, district_id: 11, upazila_id: null, union_id: null });
});

test("page state survives the URL, and bad values fall back to defaults", () => {
  const state = {
    ...fmt.DEFAULT_INTELLIGENCE_STATE,
    crop_id: 3,
    unit: "piece" as const,
    mode: "satellite" as const,
    satelliteView: "trades" as const,
    selection: { division_id: 1, district_id: 10, upazila_id: 101, union_id: null },
    metric: "historical" as const,
    page: 2,
  };
  const params = fmt.toIntelligenceParams(state);
  assert.equal(params.get("unit"), "piece");
  assert.equal(params.has("window"), false, "defaults are left out");
  assert.deepEqual(fmt.parseIntelligenceParams(params), state);
  const bad = fmt.parseIntelligenceParams(
    new URLSearchParams("crop=-1&unit=ton&window=7&map=x&upazila=5&union=9&page=0&rank=price&district=abc"),
  );
  assert.deepEqual(bad, fmt.DEFAULT_INTELLIGENCE_STATE);
  assert.equal(intelligenceQuery({ crop_id: null, level: "district", parent_id: 3 }), "?level=district&parent_id=3");
});

test("a place search result selects the place with its parents", () => {
  const hit: PlaceHit = {
    level: "union", id: 1001, name_en: "Noongola", name_bn: "নুনগোলা", division_id: 1, district_id: 10, upazila_id: 101,
    district_name_en: "Bogura", district_name_bn: bogura.name_bn, upazila_name_en: "Bogura Sadar", upazila_name_bn: "বগুড়া সদর",
  };
  assert.deepEqual(fmt.selectionForPlace(hit), { division_id: 1, district_id: 10, upazila_id: 101, union_id: 1001 });
  assert.equal(fmt.placeContext(hit, "en"), "Bogura Sadar, Bogura");
  assert.equal(fmt.placeContext(hit, "bn"), `বগুড়া সদর, ${bogura.name_bn}`);
});

test("crop search matches Bangla typed in any normal form, with or without joiners", () => {
  const list = [potato, cauliflower, rice];
  assert.deepEqual(crops.filterCrops(list, "আলু").map((c) => c.crop_id), [1]);
  assert.deepEqual(crops.filterCrops(list, "ফুল‌কপি").map((c) => c.crop_id), [2]);
  assert.deepEqual(crops.filterCrops(list, "  AMAN  ").map((c) => c.crop_id), [3]);
  assert.deepEqual(crops.filterCrops(list, "", "grain").map((c) => c.crop_id), [3]);
  const decomposed = "বগুড়া".normalize("NFD");
  assert.equal(crops.normalizeCropText(decomposed), crops.normalizeCropText(bogura.name_bn));
});

// ---------------------------------------------------------------------------
// satellite configuration and theme
// ---------------------------------------------------------------------------
test("satellite tiles: only safe templates; Esri imagery with attribution otherwise", () => {
  assert.equal(mapConfig.validTileTemplate("https://tiles.example.com/{z}/{x}/{y}.jpg"), "https://tiles.example.com/{z}/{x}/{y}.jpg");
  assert.equal(mapConfig.validTileTemplate("http://tiles.example.com/{z}/{x}/{y}.jpg"), null);
  assert.equal(mapConfig.validTileTemplate("javascript:alert(1)//{z}{x}{y}"), null);
  assert.equal(mapConfig.validTileTemplate("https://tiles.example.com/{z}/{x}.png"), null);
  const fallback = mapConfig.satelliteSource({});
  assert.equal(fallback.configured, false);
  assert.match(fallback.attribution, /Esri/);
  const custom = mapConfig.satelliteSource({
    VITE_SATELLITE_TILE_URL: "https://tiles.example.com/{z}/{x}/{y}.jpg",
    VITE_SATELLITE_ATTRIBUTION: "© Example Imagery",
  });
  assert.deepEqual([custom.configured, custom.provider, custom.attribution], [true, "tiles.example.com", "© Example Imagery"]);
});

test("theme: stored choice, system preference, and storage that throws", () => {
  assert.equal(theme.resolveTheme("system", true), "dark");
  assert.equal(theme.resolveTheme("system", false), "light");
  assert.equal(theme.resolveTheme("light", true), "light");
  assert.equal(theme.parseThemeChoice("purple"), "system");
  const store = new Map<string, string>();
  const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
  theme.writeThemeChoice(storage, "dark");
  assert.equal(theme.readThemeChoice(storage), "dark");
  const broken = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } };
  assert.equal(theme.readThemeChoice(broken), "system");
  assert.doesNotThrow(() => theme.writeThemeChoice(broken, "light"));
  const classes = new Set<string>();
  const root = {
    classList: { toggle: (c: string, on: boolean) => (on ? classes.add(c) : classes.delete(c)) } as unknown as DOMTokenList,
    style: {} as CSSStyleDeclaration,
  };
  theme.applyTheme(root, "dark");
  assert.ok(classes.has("dark"));
  assert.equal(root.style.colorScheme, "dark");
  theme.applyTheme(root, "light");
  assert.ok(!classes.has("dark"));
});

test("the theme toggle offers light, dark and system", () => {
  const html = render(h(ThemeToggle));
  assert.equal((html.match(/role="radio"/g) ?? []).length, 3);
  assert.match(html, /aria-checked="true"[^>]*title="System"/);
});

// ---------------------------------------------------------------------------
// translations
// ---------------------------------------------------------------------------
test("every Milestone 6 string has a Bangla translation", () => {
  const pairs: string[][] = JSON.parse(readFileSync("src/lib/translations-intelligence.json", "utf8"));
  const seen = new Set<string>();
  for (const [en, bn] of pairs) {
    assert.ok(en && bn, `empty pair ${en}`);
    assert.ok(/[ঀ-৿]/.test(bn!), `no Bangla for ${en}`);
    assert.ok(!seen.has(en!), `duplicate ${en}`);
    seen.add(en!);
  }
  for (const phrase of ["Agricultural intelligence", "Top 5 districts", "Share your live location?", "No road route available", "Colour theme"]) {
    assert.notEqual(translate(phrase, "bn"), phrase, phrase);
  }
  assert.equal(translate("5 min ago", "bn"), "৫ মিনিট আগে");
});

// ---------------------------------------------------------------------------
// components
// ---------------------------------------------------------------------------
test("crop selector lists the catalogue with both names and an all-crops option", () => {
  const html = render(h(CropSelector, { crops: [potato, cauliflower, rice], value: 2, onChange: noop }));
  const body = text(html);
  // Broader marketplace: the "all" option now reads "All Products" (crops, fish, meat, eggs).
  assert.match(body, /All Products/);
  assert.match(body, /Cauliflower ফুলকপি/);
  assert.match(html, /aria-selected="true"[^>]*><button[^>]*>.*Cauliflower/s);
  assert.match(body, /Grain/);
  const loading = render(h(CropSelector, { crops: null, value: null, onChange: noop }));
  assert.match(loading, /role="status"/);
  const failed = render(h(CropSelector, { crops: null, value: null, onChange: noop, error: "x", onRetry: noop }));
  assert.match(text(failed), /Could not load crops Try again/);
});

test("summary cards keep units apart and say what is excluded", () => {
  const html = text(render(h(AnalyticsCards, { overview, unit: "kg", windowLabel: "Last 12 months" })));
  assert.match(html, /1,250 kg/);
  assert.match(html, /Also sold by the piece: 40 pieces/);
  assert.match(html, /Cancelled orders \(not counted\): 1/);
  assert.match(html, /Listings without a location .*: 2/);
  const pieces = text(render(h(AnalyticsCards, { overview, unit: "piece", windowLabel: "Last 12 months" })));
  assert.match(pieces, /Available now 40 pieces/);
  assert.match(text(render(h(AnalyticsCards, { overview: null, unit: "kg", windowLabel: "x" }))), /^$/);
});

test("top 5 ranking shows ranks, values and units; historical says when it is missing", () => {
  const html = text(render(h(DistrictRanking, {
    metric: "availability", onMetric: noop, ranking: ranking("availability"), error: null, onRetry: noop, windowLabel: "Last 12 months", onPick: noop,
  })));
  assert.match(html, /1 Bogura 900 kg/);
  assert.match(html, /2 Naogaon 300 kg/);
  assert.match(html, /Source: Biponi listings and orders/);
  const missing = text(render(h(DistrictRanking, {
    metric: "historical", onMetric: noop, ranking: ranking("historical", false), error: null, onRetry: noop, windowLabel: "x", onPick: noop,
  })));
  assert.match(missing, /have not been imported yet/);
  assert.doesNotMatch(missing, /Bogura|Updated/, "no rows and no figures without data");
});

test("historical panel never shows figures without an imported source", () => {
  const unavailable: Historical = { crop: potato, available: false, periods: [], period: null, season: null, rows: [], sources: [] };
  const html = text(render(h(HistoricalPanel, { historical: unavailable, error: null, cropChosen: true, onPeriod: noop })));
  assert.match(html, /Not available yet/);
  assert.match(html, /does not estimate production figures/);
  assert.match(text(render(h(HistoricalPanel, { historical: null, error: null, cropChosen: false, onPeriod: noop }))), /Choose a crop/);
  const available: Historical = {
    crop: potato, available: true, periods: ["2025"], period: "2025", season: "all",
    rows: [{ district_id: 10, ...bogura, production_tonnes: "1200.50", area_hectares: null, source_key: "bbs-2025" }],
    sources: [{
      source_key: "bbs-2025", title: "Yearbook of Agricultural Statistics", publisher: "Bangladesh Bureau of Statistics",
      publication_year: 2026, reference_period: "2025", geographic_level: "district", url: "https://bbs.gov.bd/", methodology: null,
      license: null, imported_at: "2026-12-01T00:00:00Z",
    }],
  };
  const shown = text(render(h(HistoricalPanel, { historical: available, error: null, cropChosen: true, onPeriod: noop })));
  assert.match(shown, /Source: Bangladesh Bureau of Statistics, “Yearbook of Agricultural Statistics” \(2026\)/);
});

test("legend states units, period, sources, and that imagery does not identify crops", () => {
  const scale = fmt.makeScale([100], fmt.AVAILABILITY_COLORS);
  const admin = text(render(h(MapLegend, {
    mode: "admin", view: "combined", availabilityScale: scale, tradeScale: scale, unitLabel: "kg", windowLabel: "Last 90 days", imagery: "Esri", unmatched: 3,
  })));
  assert.match(admin, /Available now \(kg\)/);
  assert.match(admin, /Circle size: number of trades · Last 90 days/);
  assert.match(admin, /Boundary not linked to a Biponi area \(3\)/);
  assert.doesNotMatch(admin, /Imagery/);
  const satellite = text(render(h(MapLegend, {
    mode: "satellite", view: "trades", availabilityScale: scale, tradeScale: scale, unitLabel: "kg", windowLabel: "All time", imagery: "Esri", unmatched: 0,
  })));
  assert.match(satellite, /Trades \(orders\) · All time/);
  assert.match(satellite, /does not identify crops/);
});

test("breadcrumbs, view switches and the area list are buttons", () => {
  const crumbs = render(h(MapBreadcrumbs, { crumbs: [{ key: "bd", label: "Bangladesh", onClick: noop }, { key: "district", label: "Bogura", onClick: null }] }));
  assert.match(crumbs, /<button[^>]*>.*Bangladesh<\/button>/s);
  assert.match(crumbs, /aria-current="location"[^>]*>.*Bogura/s);
  const seg = render(h(Segmented, { label: "Map view", value: "trades", options: fmt.ADMIN_VIEWS, onChange: noop }));
  assert.equal((seg.match(/role="radio"/g) ?? []).length, 3);
  assert.match(seg, /aria-checked="true"[^>]*>Confirmed trades/);
  const list = text(render(h(AreaList, {
    rows: [{ key: "a", id: 10, ...bogura, availability: 900, orders: 2, onMap: true }, { key: "b", id: 11, name_en: "Naogaon", name_bn: "নওগাঁ", availability: 0, orders: 0, onMap: false }],
    level: "district", unitLabel: "kg", selectedId: 10, onSelect: noop, loading: false,
  })));
  assert.match(list, /Bogura 900 · 2/);
  assert.match(list, /Naogaon \(not on map\)/);
  const info = text(render(h(AreaInfoPanel, { level: "district", area: area(10, "900.00", null, 1), name: null, loading: false, windowLabel: "All time", onClear: noop })));
  assert.match(info, /900 kg · 2 listings · 1 farmer/);
});

test("local listing cards: both crop names; offers only for buyers", () => {
  const listing: ListingCard = {
    listing_id: "7c1d0000-0000-4000-8000-000000000001", crop: potato, asking_price_per_kg: "25.00", available_qty_kg: "500.00",
    quantity_kg: "500.00", selling_unit: "kg", description: null, grade: null, harvest_date: "2026-12-01", available_from: null,
    expires_at: null, created_at: "2026-12-02T00:00:00Z", status: "active", farmer: { full_name: "Rahim Uddin", is_verified: true, avg_rating: null },
    location: { union: null, upazila: null, district: { id: 10, ...bogura } }, photo_url: null,
  };
  const buyer = render(h(LocalListingCard, { listing, canBuy: true }));
  assert.match(text(buyer), /Potato আলু Rahim Uddin/);
  assert.match(text(buyer), /500 kg available/);
  assert.match(text(buyer), /View details.*Make an offer/);
  assert.match(buyer, /href="\/listings\/7c1d0000-0000-4000-8000-000000000001"/);
  const farmer = text(render(h(LocalListingCard, { listing, canBuy: false })));
  assert.doesNotMatch(farmer, /Make an offer/);
  assert.match(farmer, /Buyers can view and make offers/);
});

// ---------------------------------------------------------------------------
// live tracking
// ---------------------------------------------------------------------------
test("positions are sent at most every 15 s or after moving 50 m, inside Bangladesh, and never while blocked", () => {
  const here = { lat: 24.85, lng: 89.37, accuracy: 10 };
  const sent = { at: 1_000_000, position: { lat: 24.85, lng: 89.37 } };
  assert.equal(tf.sendDecision(here, null, 0), "send");
  assert.equal(tf.sendDecision(here, sent, sent.at + 5_000), "wait");
  assert.equal(tf.sendDecision(here, sent, sent.at + 15_000), "send");
  assert.equal(tf.sendDecision({ ...here, lat: 24.851 }, sent, sent.at + 5_000), "send", "about 110 m moved");
  assert.equal(tf.sendDecision(here, null, 0, 10), "wait", "server asked to wait");
  assert.equal(tf.sendDecision({ lat: 51.5, lng: -0.12, accuracy: 5 }, null, 0), "outside");
  assert.equal(tf.sendDecision({ ...here, accuracy: 5000 }, null, 0), "inaccurate");
  assert.ok(Math.abs(tf.distanceMeters({ lat: 24.85, lng: 89.37 }, { lat: 24.851, lng: 89.37 }) - 111) < 2);
  assert.equal(tf.canReport({ can_share: true, status: "active" }), true);
  assert.equal(tf.canReport({ can_share: true, status: "paused" }), false);
  assert.equal(tf.canReport({ can_share: false, status: "active" }), false);
});

test("routes are described only when the routing service gave one", () => {
  const none = tf.routeText(tracking().route);
  assert.equal(none.summary, "No road route available");
  assert.doesNotMatch(none.summary, /km/);
  const road = tf.routeText({ available: true, from_point: "driver", distance_km: 201.5, duration_min: 240, geometry: [], provider: "osrm.example.test", reason: null });
  assert.equal(road.summary, "From the driver · 201.5 km · about 240 min by road");
  assert.equal(tf.ageText(20), "20 s ago");
  assert.equal(tf.ageText(400), "6 min ago");
  assert.equal(tf.ageText(null), null);
  assert.equal(tf.deliveryPointProblem(null, "House 4"), "Choose the delivery point on the map.");
  assert.equal(tf.deliveryPointProblem({ lat: 51, lng: 0 }, "House 4"), "The delivery point must be in Bangladesh.");
  assert.equal(tf.deliveryPointProblem({ lat: 23.7, lng: 90.4 }, " a "), "Write the address (5 to 300 characters).");
  assert.equal(tf.deliveryPointProblem({ lat: 23.7, lng: 90.4 }, "House 4, Road 2"), null);
  assert.match(tf.geolocationMessage(1), /denied/);
});

test("buyers and farmers see status, freshness and an honest route line; no controls", () => {
  const html = text(render(h(TrackingStatusPanel, { tracking: tracking() })));
  assert.match(html, /Sharing live location Live/);
  assert.match(html, /20 s ago/);
  assert.match(html, /No road route available No road-routing service is configured\./);
  assert.match(html, /A straight line is not a road route/);
  assert.match(html, /^Heading to buyer /);   // the stage, first, in words
  const ended = text(render(h(TrackingStatusPanel, { tracking: tracking({ status: "stopped", stop_reason: "delivered", position: null, freshness: "none" }) })));
  assert.match(ended, /Location sharing ended/);
  assert.match(ended, /trail was deleted/);
  assert.doesNotMatch(ended, /Last update/);
  assert.equal(render(h(TrackingControls, { tracking: tracking({ my_relation: "farmer" }), onChange: noop })), "");
});

test("the assigned driver must start sharing explicitly; active sharing shows an indicator", () => {
  const off = text(render(h(TrackingControls, {
    tracking: tracking({ my_relation: "driver", can_share: true, status: "off", position: null, freshness: "none" }), onChange: noop,
  })));
  assert.match(off, /Start sharing/);
  assert.doesNotMatch(off, /being shared/);
  assert.match(off, /Keep this page open while driving/);
  const on = text(render(h(TrackingControls, { tracking: tracking({ my_relation: "driver", can_share: true }), onChange: noop })));
  assert.match(on, /being shared with this order(&#x27;|')s buyer and farmer/);
  assert.match(on, /Pause Stop sharing/);
  assert.doesNotMatch(on, /Start sharing/);
  const paused = text(render(h(TrackingControls, { tracking: tracking({ my_relation: "driver", can_share: true, status: "paused" }), onChange: noop })));
  assert.match(paused, /Resume Stop sharing/);
});

test("the agricultural intelligence route is registered and the old crop map redirects", () => {
  const app = readFileSync("src/App.tsx", "utf8");
  assert.match(app, /path="\/agricultural-intelligence"/);
  assert.match(app, /path="\/crop-map"\s+element=\{<Navigate to="\/agricultural-intelligence" replace \/>\}/);
  assert.match(readFileSync("src/components/marketplace/MarketPlaceHeader.tsx", "utf8"), /to: "\/agricultural-intelligence"/);
});
