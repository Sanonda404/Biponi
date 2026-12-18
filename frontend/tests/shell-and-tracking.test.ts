// App shell navigation, the Auto/Desktop/Mobile view switch, delivery stages and live-tracking
// arithmetic. Pure functions plus static renders (no browser). Run with `npm test`.
import "./support/tsx-hooks.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement as h, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import type { ProgressEntry } from "../src/lib/transport-types.ts";
import type { Tracking } from "../src/lib/tracking-types.ts";

const nav = await import("../src/lib/nav-config.ts");
const vm = await import("../src/lib/view-mode.ts");
const stages = await import("../src/lib/delivery-stages.ts");
const tf = await import("../src/lib/tracking-format.ts");
const { translate } = await import("../src/lib/language.ts");
const { LanguageProvider } = await import("../src/components/language-context.tsx");
const { DeliveryStages } = await import("../src/components/transport/DeliveryStages.tsx");
const { EmptyState } = await import("../src/components/kit/States.tsx");
const { StatTile } = await import("../src/components/kit/StatTile.tsx");

const render = (element: ReactElement) => renderToStaticMarkup(h(MemoryRouter, null, h(LanguageProvider, null, element)));

// ---------------------------------------------------------------------------
// role-aware navigation
// ---------------------------------------------------------------------------
test("each role gets its own menu; unknown roles get none", () => {
  for (const role of ["farmer", "buyer", "driver", "admin"]) assert.equal(nav.navFor(role)?.role, role);
  assert.equal(nav.navFor(null), null);
  assert.equal(nav.navFor("superuser"), null);
  const farmer = nav.navFor("farmer")!;
  // The farmer menu: Main, Account & Finance, Support (Part 6); the phone bar keeps the daily four.
  assert.deepEqual(farmer.groups.map((g) => g.label), ["Main", "Account & Finance", "Support"]);
  assert.deepEqual(nav.allItems(farmer).map((i) => i.label), ["Dashboard", "My Products", "Orders & Offers", "Market Intelligence", "My Wallet", "Review & Reputation", "My Verification", "Supplies & Finance", "Get Help"]);
  assert.deepEqual(nav.bottomItems(farmer).map((i) => i.id), ["home", "sell", "orders", "wallet"]);
  assert.equal(farmer.action?.label, "Make a Post");
  assert.equal(farmer.action?.id, "new-listing");
  assert.equal(nav.navFor("buyer")!.action, undefined); // only farmers create listings
  assert.equal(nav.bottomItems(nav.navFor("admin")!).length, 0); // moderators work on desktop
  // Nothing in the menu is out of reach on a phone: a section the bottom bar cannot hold brings
  // back the menu sheet (the farmer's eight sections); roles whose bar holds them all have none.
  for (const role of ["buyer", "driver"]) {
    const menu = nav.navFor(role)!;
    const all = nav.allItems(menu).map((i) => i.id);
    assert.deepEqual(nav.bottomItems(menu).map((i) => i.id).sort(), [...all].sort(), role);
    assert.equal(nav.needsMenuSheet(menu), false, role);
  }
  assert.equal(nav.needsMenuSheet(farmer), true);
  assert.equal(nav.needsMenuSheet(nav.navFor("admin")!), true);
});

test("every menu label reads in Bangla", () => {
  const missing: string[] = [];
  for (const role of ["farmer", "buyer", "driver", "admin"]) {
    const menu = nav.navFor(role)!;
    const labels = [menu.menuLabel, ...menu.groups.map((g) => g.label), ...nav.allItems(menu).flatMap((i) => [i.label, i.short ?? i.label, ...(i.subItems ?? []).map((s) => s.label)])];
    if (menu.action) labels.push(menu.action.label);
    for (const label of labels) if (/[A-Za-z]/.test(translate(label, "bn"))) missing.push(label);
  }
  assert.deepEqual([...new Set(missing)], []);
});

test("the active item is the deepest match, and query items win over the bare path", () => {
  const driver = nav.navFor("driver")!;
  // origin/main: "active" (/) holds the trips, "jobs" holds the requests and offers sub-tabs.
  assert.equal(nav.activeItemId(driver, "/", ""), "active");
  assert.equal(nav.activeItemId(driver, "/", "?jobs=requests"), "jobs");
  assert.equal(nav.activeItemId(driver, "/", "?jobs=offers"), "jobs"); // a sub-tab keeps its section lit
  assert.equal(nav.activeItemId(driver, "/", "?jobs=completed"), "history");
  assert.equal(nav.activeItemId(driver, "/", "?jobs=assigned"), "active"); // a list without its own item
  const buyer = nav.navFor("buyer")!;
  assert.equal(nav.activeItemId(buyer, "/orders/123", ""), "orders");
  assert.equal(nav.activeItemId(buyer, "/ordersx", ""), null); // never a partial segment
  assert.equal(nav.activeItemId(buyer, "/transport/abc", ""), null);
});

// ---------------------------------------------------------------------------
// Auto / Desktop / Mobile
// ---------------------------------------------------------------------------
function memory(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), data };
}

test("the view mode is remembered, and anything unexpected means Auto", () => {
  const store = memory();
  assert.equal(vm.readViewMode(store), "auto");
  vm.writeViewMode(store, "mobile");
  assert.equal(vm.readViewMode(store), "mobile");
  assert.equal(vm.readViewMode(memory({ [vm.VIEW_MODE_KEY]: "tablet" })), "auto");
  assert.equal(vm.readViewMode(null), "auto");
  const broken = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } };
  assert.equal(vm.readViewMode(broken), "auto");
  assert.doesNotThrow(() => vm.writeViewMode(broken, "desktop"));
});

test("Mobile on a wide screen shows a real phone-sized viewport; Desktop on a phone widens the layout", () => {
  assert.equal(vm.topLevelLayout("mobile", 1440), "phone-frame");
  assert.equal(vm.topLevelLayout("mobile", 390), "page"); // already a phone: no frame in a frame
  assert.equal(vm.topLevelLayout("auto", 1440), "page");
  assert.equal(vm.topLevelLayout("desktop", 1440), "page");
  assert.equal(vm.viewportContent("desktop", 390), vm.DESKTOP_VIEWPORT);
  assert.equal(vm.viewportContent("desktop", 1440), vm.DEFAULT_VIEWPORT);
  assert.equal(vm.viewportContent("auto", 390), vm.DEFAULT_VIEWPORT);
  const phone = vm.PREVIEW_DEVICES.find((d) => d.id === "phone")!;
  assert.equal(vm.frameScale(phone, 2000, 2000), 1); // never enlarged
  assert.ok(vm.frameScale(phone, 2000, 600) < 1);
});

test("frame messages accept only same-app routes and known modes", () => {
  assert.deepEqual(vm.parseFrameMessage({ type: "biponi:route", url: "/orders?status=open" }), { type: "biponi:route", url: "/orders?status=open" });
  assert.equal(vm.parseFrameMessage({ type: "biponi:route", url: "//evil.example/x" }), null);
  assert.equal(vm.parseFrameMessage({ type: "biponi:route", url: "https://evil.example/" }), null);
  assert.deepEqual(vm.parseFrameMessage({ type: "biponi:view-mode", mode: "desktop" }), { type: "biponi:view-mode", mode: "desktop" });
  assert.equal(vm.parseFrameMessage({ type: "biponi:view-mode", mode: "tv" }), null);
  assert.equal(vm.parseFrameMessage("hello"), null);
});

// ---------------------------------------------------------------------------
// delivery stages
// ---------------------------------------------------------------------------
const entry = (pct: 0 | 10 | 25 | 50 | 75 | 100, at: string, note: string | null = null): ProgressEntry => ({
  progress_pct: pct, previous_pct: null, label: "", note, location: null, reported_at: at,
});

test("the stage follows the job status and the latest milestone", () => {
  assert.equal(stages.currentStage("open", null), null);
  assert.equal(stages.currentStage("cancelled", 25), null);
  assert.equal(stages.currentStage("assigned", 0), "assigned");
  assert.equal(stages.currentStage("in_progress", 0), "heading_pickup");
  assert.equal(stages.currentStage("in_progress", 10), "at_pickup");
  assert.equal(stages.currentStage("in_progress", 25), "picked_up");
  assert.equal(stages.currentStage("in_progress", 50), "heading_buyer");
  assert.equal(stages.currentStage("in_progress", 75), "arrived");
  assert.equal(stages.currentStage("completed", 100), "delivered");
  assert.equal(stages.stageFraction("delivered"), 1);
  assert.equal(stages.stageFraction(null), 0);
});

test("every stage gets its recorded time; nothing is invented", () => {
  const steps = stages.stageSteps({
    status: "in_progress",
    progress_pct: 25,
    started_at: "2026-12-14T02:00:00Z",
    progress: [entry(0, "2026-12-14T01:00:00Z"), entry(10, "2026-12-14T02:30:00Z"), entry(25, "2026-12-14T03:00:00Z", "10 sacks")],
  });
  assert.deepEqual(steps.map((s) => s.state), ["done", "done", "done", "current", "upcoming", "upcoming", "upcoming"]);
  assert.equal(steps[1].at, "2026-12-14T02:00:00Z"); // heading to pickup = when the delivery started
  assert.equal(steps[3].note, "10 sacks");
  assert.equal(steps[4].at, null);
});

test("a stage passed without a record (before migration 008) is skipped, not given a time", () => {
  const steps = stages.stageSteps({
    status: "in_progress",
    progress_pct: 50,
    started_at: null,
    progress: [entry(0, "2026-12-14T01:00:00Z"), entry(25, "2026-12-14T03:00:00Z"), entry(50, "2026-12-14T04:00:00Z")],
  });
  const atPickup = steps.find((s) => s.id === "at_pickup")!;
  assert.equal(atPickup.state, "skipped");
  assert.equal(atPickup.at, null);
  assert.equal(steps.find((s) => s.id === "heading_buyer")!.state, "current");
});

test("a cancelled delivery keeps what it reached and has no current stage", () => {
  const steps = stages.stageSteps({ status: "cancelled", progress_pct: 25, progress: [entry(0, "a"), entry(10, "b"), entry(25, "c")] });
  assert.ok(!steps.some((s) => s.state === "current"));
  assert.equal(steps.find((s) => s.id === "picked_up")!.state, "done");
  assert.equal(steps.find((s) => s.id === "heading_buyer")!.state, "upcoming");
  const early = stages.stageSteps({ status: "cancelled", progress_pct: 0, started_at: null, progress: [entry(0, "a")] });
  assert.deepEqual(early.slice(0, 2).map((s) => s.state), ["done", "upcoming"]);
});

test("the stage list renders every stage, marks the current one and reads in Bangla", () => {
  const html = render(h(DeliveryStages, { job: { status: "in_progress", progress_pct: 10, progress: [entry(0, "2026-12-14T01:00:00Z"), entry(10, "2026-12-14T02:00:00Z")] } }));
  assert.equal((html.match(/aria-current="step"/g) ?? []).length, 1);
  assert.match(html, /aria-current="step"[^>]*>[\s\S]*?Arrived at pickup/);
  for (const stage of stages.DELIVERY_STAGES) {
    assert.notEqual(translate(stage.label, "bn"), stage.label, `untranslated: ${stage.label}`);
  }
  for (const action of Object.values(stages.DRIVER_ACTIONS)) assert.notEqual(translate(action, "bn"), action, `untranslated: ${action}`);
});

// ---------------------------------------------------------------------------
// live tracking: arrival estimate and marker movement
// ---------------------------------------------------------------------------
const NOW = Date.parse("2026-12-14T06:00:00Z");
function tracking(overrides: Partial<Tracking> = {}): Tracking {
  return {
    job_id: "j", job_status: "in_progress", progress_pct: 50, my_relation: "buyer", status: "active",
    consent_at: null, started_at: null, paused_at: null, stopped_at: null, stop_reason: null,
    position: { lat: 24.0, lng: 90.0, accuracy_m: 10, reported_at: "2026-12-14T05:59:30Z" },
    age_seconds: 30, freshness: "live", trail: [], pickup: null, destination: null,
    route: { available: true, from_point: "driver", distance_km: 40, duration_min: 55, geometry: [], provider: "OSRM", reason: null },
    can_share: false, poll_seconds: 10, min_report_seconds: 10,
    ...overrides,
  };
}

test("the arrival time comes only from a real road route that starts at a fresh driver position", () => {
  const eta = tf.arrivalEstimate(tracking(), NOW)!;
  assert.equal(eta.at, Date.parse("2026-12-14T05:59:30Z") + 55 * 60_000); // counted from the fix, not from now
  assert.equal(eta.minutes, 55); // 54.5 rounded
  assert.equal(tf.arrivalEstimate(tracking({ progress_pct: 10 }), NOW), null); // before pickup the route skips the farm
  assert.equal(tf.arrivalEstimate(tracking({ freshness: "stale" }), NOW), null);
  assert.equal(tf.arrivalEstimate(tracking({ route: { ...tracking().route, from_point: "pickup" } }), NOW), null);
  assert.equal(tf.arrivalEstimate(tracking({ route: { ...tracking().route, available: false, duration_min: null } }), NOW), null);
  assert.equal(tf.arrivalEstimate(tracking({ position: null }), NOW), null);
  assert.equal(tf.arrivalEstimate(tracking({ job_status: "completed", progress_pct: 100 }), NOW), null);
  assert.equal(tf.etaText(0), "Arriving now");
  assert.equal(tf.etaText(35), "about 35 min");
  assert.equal(tf.etaText(80), "about 1 h 20 min");
  assert.equal(tf.etaText(120), "about 2 h");
  assert.match(translate("about 35 min", "bn"), /প্রায় ৩৫ মিনিট/);
});

test("the marker glides between two real fixes and never overshoots", () => {
  const a = { lat: 24, lng: 90 };
  const b = { lat: 24.01, lng: 90.02 };
  assert.deepEqual(tf.interpolate(a, b, 0), a);
  assert.deepEqual(tf.interpolate(a, b, 1), b);
  assert.deepEqual(tf.interpolate(a, b, 7), b);
  const mid = tf.interpolate(a, b, 0.5);
  assert.ok(Math.abs(mid.lat - 24.005) < 1e-9 && Math.abs(mid.lng - 90.01) < 1e-9);
  assert.equal(tf.easeOutCubic(0), 0);
  assert.equal(tf.easeOutCubic(1), 1);
  assert.ok(tf.easeOutCubic(0.5) > 0.5); // fast start, gentle stop
  assert.ok(tf.distanceMeters(a, b) < tf.GLIDE_MAX_METERS);
});

// ---------------------------------------------------------------------------
// kit
// ---------------------------------------------------------------------------
test("kit pieces render accessible markup", () => {
  const empty = render(h(EmptyState, { title: "No listings yet", body: "List a harvest." }));
  assert.match(empty, /No listings yet/);
  const tile = render(h(StatTile, { label: "Active Orders", value: "3", to: "/orders" }));
  assert.match(tile, /href="\/orders"/);
  assert.match(tile, /Active Orders/);
});
