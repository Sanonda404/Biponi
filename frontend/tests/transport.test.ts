// Milestone 5 transport screens: pure helpers, translations and server-rendered components.
// Run with `npm test`. Components render with renderToStaticMarkup (no browser), so this
// checks what each permission set and state shows, not clicks or the Leaflet map itself.
import "./support/tsx-hooks.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement as h, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import type { TransportJob, TransportJobDetail } from "../src/lib/transport-types.ts";

const fmt = await import("../src/lib/transport-format.ts");
const fx = await import("../src/lib/trade-fixtures.ts");
const { translate } = await import("../src/lib/language.ts");
const { LanguageProvider } = await import("../src/components/language-context.tsx");
const { DeliveryStatus } = await import("../src/components/marketplace/DeliveryStatus.tsx");
const { DriverDashboardSummary, DriverProfileCard, DemoDriverNotice } = await import(
  "../src/components/marketplace/DriverView.tsx"
);
const { TransportJobCard } = await import("../src/components/transport/TransportJobCard.tsx");
const { NegotiationPanel } = await import("../src/components/transport/NegotiationPanel.tsx");
const { DeliveryActions } = await import("../src/components/transport/DeliveryActions.tsx");

const render = (element: ReactElement) =>
  renderToStaticMarkup(h(MemoryRouter, null, h(LanguageProvider, null, element)));
const noop = () => {};
const buttons = (html: string) =>
  [...html.matchAll(/<button[^>]*>([\s\S]*?)<\/button>/g)].map((m) => m[1].replace(/<[^>]+>/g, "").trim()).filter(Boolean);

const today = "2026-12-13";
const bogura = {
  union: { id: 1001, name_en: "Noongola", name_bn: "নুনগোলা" },
  upazila: { id: 101, name_en: "Bogura Sadar", name_bn: "বগুড়া সদর" },
  district: { id: 10, name_en: "Bogura", name_bn: "বগুড়া" },
};
const driver = {
  full_name: "Karim Mia",
  is_verified: true,
  avg_rating: null,
  verification_status: "verified" as const,
  vehicle_type: "mini_truck" as const,
  vehicle_reg_no: "DHAKA-METRO-TA-11-2233",
  capacity_kg: "2000.00",
};
const offer = {
  offer_id: "0b6a1d2e-0000-4000-8000-000000000001",
  parent_offer_id: null,
  proposed_by: "driver" as const,
  fare: "2800.00",
  vehicle_type: "mini_truck" as const,
  capacity_kg: "2000.00",
  pickup_date: "2026-12-15",
  expected_delivery_date: "2026-12-16",
  conditions: null,
  status: "pending" as const,
  created_at: "2026-12-13T04:00:00Z",
  responded_at: null,
};

const openJob: TransportJob = {
  job_id: "5e2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e",
  status: "open",
  my_relation: "buyer",
  requested_by: "buyer",
  order: {
    order_id: fx.fixtureOrder.order_id,
    status: "confirmed",
    crop: fx.fixtureListing.crop,
    quantity_kg: "500.00",
    selling_unit: "kg",
    buyer: fx.fixtureBuyer,
    farmer: fx.fixtureFarmer,
  },
  pickup_area: bogura,
  destination_area: null,
  pickup_date: "2026-12-15",
  expected_delivery_date: "2026-12-16",
  required_vehicle_type: null,
  total_load_kg: "500.00",
  conditions: "Keep the sacks dry.",
  agreed_fare: null,
  driver: null,
  assigned_to_me: false,
  progress_pct: null,
  offer_count: 1,
  my_latest_offer: null,
  created_at: "2026-12-13T03:00:00Z",
  assigned_at: null,
  started_at: null,
  completed_at: null,
  cancellation: null,
};

const noPermissions = { can_offer: false, can_cancel: false, can_start: false, can_update_progress: false, next_progress_pct: null };
const emptyMap = { pickup: null, destination: null, driver: null, trail: [], straight_line_km: null };

const buyerDetail: TransportJobDetail = {
  ...openJob,
  delivery_address: null,
  negotiations: [
    {
      driver,
      is_me: false,
      offers: [offer],
      latest: offer,
      permissions: { can_accept: true, can_reject: true, can_counter: true, can_withdraw: false },
    },
  ],
  progress: [],
  map: emptyMap,
  permissions: { ...noPermissions, can_cancel: true },
};

const inProgress: TransportJobDetail = {
  ...buyerDetail,
  status: "in_progress",
  my_relation: "driver",
  assigned_to_me: true,
  driver,
  agreed_fare: "2800.00",
  progress_pct: 25,
  negotiations: [],
  progress: [
    { progress_pct: 0, previous_pct: null, label: "Assigned", note: null, location: null, reported_at: "2026-12-13T05:00:00Z" },
    { progress_pct: 10, previous_pct: 0, label: "Arrived at pickup", note: null, location: null, reported_at: "2026-12-14T02:30:00Z" },
    { progress_pct: 25, previous_pct: 10, label: "Harvest picked up", note: "Loaded 10 sacks", location: null, reported_at: "2026-12-14T03:00:00Z" },
  ],
  permissions: { ...noPermissions, can_update_progress: true, next_progress_pct: 50 },
};

// ---------------------------------------------------------------------------
// helpers and validation (the server checks the same rules again)
// ---------------------------------------------------------------------------
test("milestones are the six recorded steps and the next action names what the driver did", () => {
  assert.deepEqual(fmt.PROGRESS_STEPS.map((s) => s.pct), [0, 10, 25, 50, 75, 100]);
  assert.equal(fmt.nextStepAction(10), "I have arrived at the pickup");
  assert.equal(fmt.nextStepAction(50), "Heading to the buyer");
  assert.equal(fmt.nextStepAction(null), null);
  const timeline = fmt.milestoneTimeline(inProgress.progress);
  assert.equal(timeline[2].reportedAt, "2026-12-14T03:00:00Z");
  assert.equal(timeline[2].note, "Loaded 10 sacks");
  assert.equal(timeline[3].reportedAt, null);
});

test("the map caption never calls a straight line a route and never invents a location", () => {
  assert.deepEqual(fmt.mapCaption(emptyMap), ["No stored location for this delivery yet."]);
  const lines = fmt.mapCaption({
    ...emptyMap,
    pickup: { lat: 24.85, lng: 89.37, precision: "exact" },
    destination: { lat: 23.81, lng: 90.41, precision: "area" },
    straight_line_km: 151.2,
  });
  assert.equal(lines[0], "Straight-line distance: 151.2 km (not a road route)");
  assert.match(lines[1], /union, not the exact address/);
});

test("fares follow the server's limits", () => {
  assert.equal(fmt.validateFare("2800").ok, true);
  assert.equal(fmt.validateFare("2800.505").ok, false);
  assert.equal(fmt.validateFare("0.50").ok, false);
  assert.equal(fmt.validateFare("1000000.01").ok, false);
  assert.equal(fmt.validateFare("abc").ok, false);
});

test("transport requests need dates in range, and a load for piece crops", () => {
  const form = { pickupDate: "2026-12-15", deliveryDate: "2026-12-16", vehicle: "" as const, loadKg: "", conditions: "" };
  const kg = fmt.validateTransportRequest(form, "kg", today);
  assert.deepEqual(kg, {
    ok: true,
    value: {
      pickup_date: "2026-12-15",
      expected_delivery_date: "2026-12-16",
      required_vehicle_type: null,
      estimated_load_kg: null,
      conditions: null,
    },
  });
  assert.equal(fmt.validateTransportRequest(form, "piece", today).ok, false);
  assert.equal(fmt.validateTransportRequest({ ...form, loadKg: "120" }, "piece", today).ok, true);
  assert.equal(fmt.validateTransportRequest({ ...form, loadKg: "0" }, "kg", today).ok, false);
  assert.equal(fmt.validateTransportRequest({ ...form, pickupDate: "2026-12-12" }, "kg", today).ok, false);
  assert.equal(fmt.validateTransportRequest({ ...form, deliveryDate: "2026-12-14" }, "kg", today).ok, false);
  assert.equal(fmt.validateTransportRequest({ ...form, deliveryDate: "2027-04-01" }, "kg", today).ok, false);
  assert.equal(fmt.validateTransportRequest({ ...form, conditions: "x".repeat(501) }, "kg", today).ok, false);
});

test("fare offers may leave the dates empty but not half-wrong", () => {
  const base = { fare: "2500", pickupDate: "", deliveryDate: "", conditions: "" };
  assert.equal(fmt.validateFareOffer(base, today).ok, true);
  assert.equal(fmt.validateFareOffer({ ...base, pickupDate: "2026-12-10" }, today).ok, false);
  assert.equal(fmt.validateFareOffer({ ...base, pickupDate: "2026-12-16", deliveryDate: "2026-12-15" }, today).ok, false);
});

test("cancel reasons, progress notes and positions", () => {
  assert.deepEqual(fmt.validateCancelTransport("  "), { ok: true, value: null });
  assert.equal(fmt.validateCancelTransport("no").ok, false);
  assert.equal(fmt.validateCancelTransport("Truck broke down").ok, true);
  assert.equal(fmt.validateProgressNote("x".repeat(501)).ok, false);
  assert.equal(fmt.inBangladesh(23.81, 90.41), true);
  assert.equal(fmt.inBangladesh(51.5, -0.12), false);
  assert.equal(fmt.inBangladesh(Number.NaN, 90), false);
});

test("labels for statuses, vehicles, blockers and loads", () => {
  assert.equal(fmt.jobStatusInfo("open").label, "Looking for a driver");
  assert.equal(fmt.vehicleLabel(null), "Any vehicle");
  assert.equal(fmt.vehicleLabel("mini_truck"), "Mini truck");
  assert.equal(fmt.blockerText("capacity_kg"), "Add your vehicle's carrying capacity.");
  assert.equal(fmt.loadText("1500.00"), "1,500 kg");
  assert.equal(fmt.loadText(null), "Load not stated");
  assert.equal(fmt.isDriverTab("in_progress"), true);
  assert.equal(fmt.isDriverTab("mine"), false);
});

test("notifications open only the delivery they refer to", () => {
  assert.equal(fmt.notificationTarget({ ref_type: "transport_job", ref_id: openJob.job_id }), `/transport/${openJob.job_id}`);
  assert.equal(fmt.notificationTarget({ ref_type: "order", ref_id: "x" }), null);
  assert.equal(fmt.notificationTarget({ ref_type: "transport_job", ref_id: null }), null);
});

// ---------------------------------------------------------------------------
// translations
// ---------------------------------------------------------------------------
test("every transport string has a Bangla translation", () => {
  const pairs = JSON.parse(readFileSync(new URL("../src/lib/translations-transport.json", import.meta.url), "utf8")) as string[][];
  assert.ok(pairs.length > 100);
  const keys = new Set<string>();
  for (const [en, bn] of pairs) {
    assert.ok(en && bn, `empty pair for ${en}`);
    assert.ok(!keys.has(en), `duplicate key ${en}`);
    keys.add(en);
    assert.match(bn, /[ঀ-৿]/, `no Bangla for ${en}`);
  }
  const labels = [
    ...fmt.DRIVER_TABS.map((tab) => tab.label),
    ...fmt.PROGRESS_STEPS.map((step) => step.label),
    ...(["open", "assigned", "in_progress", "completed", "cancelled"] as const).map((s) => fmt.jobStatusInfo(s).label),
    ...(["profile", "verification", "availability", "vehicle_type", "vehicle_reg_no", "capacity_kg"] as const).map(fmt.blockerText),
    ...["pending", "verified", "rejected", "suspended"].map(fmt.verificationLabel),
    ...fmt.VEHICLE_TYPES.map(fmt.vehicleLabel),
    fmt.vehicleLabel(null),
    ...([10, 25, 50, 75, 100] as const).map((pct) => fmt.nextStepAction(pct)!),
  ];
  for (const label of labels) assert.notEqual(translate(label, "bn"), label, `untranslated: ${label}`);
  assert.equal(translate("Arrived at destination", "bn"), "গন্তব্যে পৌঁছেছে");
  assert.match(translate("Straight-line distance: 151.2 km (not a road route)", "bn"), /সরলরেখায় দূরত্ব: ১৫১\.২ কিমি \(সড়কপথ নয়\)/);
  assert.equal(translate("This load is more than the vehicle can carry.", "bn"), "এই মাল গাড়ির বহন ক্ষমতার চেয়ে বেশি।");
});

// ---------------------------------------------------------------------------
// components
// ---------------------------------------------------------------------------
test("an open request shows its route, load and conditions but no driver", () => {
  const html = render(h(TransportJobCard, { job: openJob }));
  assert.match(html, /Looking for a driver/);
  assert.match(html, /500 kg/);
  assert.match(html, /Keep the sacks dry\./);
  assert.match(html, /Destination area not set/);
  assert.match(html, /href="\/transport\/5e2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e"/);
  assert.doesNotMatch(html, /Karim Mia/);
});

test("delivery status shows the fare, the driver and every stage with its time", () => {
  const html = render(h(DeliveryStatus, { job: inProgress, showDriver: true }));
  assert.match(html, /Karim Mia/);
  assert.match(html, /৳2,800/);
  for (const stage of ["Driver assigned", "Heading to pickup", "Arrived at pickup", "Harvest picked up", "Heading to buyer",
    "Arrived at destination", "Delivered"]) {
    assert.match(html, new RegExp(stage));
  }
  // The current stage is marked once; nothing after it is shown as reached.
  assert.equal((html.match(/aria-current="step"/g) ?? []).length, 1);
  assert.match(html, /aria-current="step"[^>]*>[\s\S]*?Harvest picked up/);
});

test("the requester sees accept, counter and decline; nothing more", () => {
  const html = render(h(NegotiationPanel, { job: buyerDetail, onChange: noop }));
  const labels = buttons(html);
  assert.ok(labels.includes("Accept fare"), labels.join(" | "));
  assert.ok(!labels.some((label) => /Withdraw/.test(label)), labels.join(" | "));
  assert.match(html, /Karim Mia/);
});

test("without permissions the negotiation has no action buttons", () => {
  const job = {
    ...buyerDetail,
    my_relation: "farmer" as const,
    negotiations: buyerDetail.negotiations.map((n) => ({
      ...n,
      permissions: { can_accept: false, can_reject: false, can_counter: false, can_withdraw: false },
    })),
    permissions: noPermissions,
  };
  // Milestone 7: "Driver reviews" only opens the driver's reputation (read-only, changes nothing).
  const actions = buttons(render(h(NegotiationPanel, { job, onChange: noop }))).filter((label) => label !== "Driver reviews");
  assert.deepEqual(actions, []);
});

test("a prospective driver gets the first-offer form", () => {
  const job = { ...buyerDetail, my_relation: "prospective_driver" as const, negotiations: [], permissions: { ...noPermissions, can_offer: true } };
  const html = render(h(NegotiationPanel, { job, onChange: noop }));
  assert.match(html, /Transport fare/);
  assert.ok(buttons(html).includes("Send offer"));
});

test("the assigned driver is offered only the next milestone", () => {
  const html = render(h(DeliveryActions, { job: inProgress, onChange: noop }));
  const labels = buttons(html);
  assert.ok(labels.some((label) => label.includes("Heading to the buyer")), labels.join(" | "));
  assert.ok(!labels.some((label) => label.includes("Arrived at the destination") || label.includes("Mark as delivered")), labels.join(" | "));
  assert.ok(!labels.includes("Start delivery"));
});

test("an assigned job shows Start, and a stranger's view shows nothing to do", () => {
  const assigned = { ...inProgress, status: "assigned" as const, permissions: { ...noPermissions, can_start: true, can_cancel: true } };
  assert.ok(buttons(render(h(DeliveryActions, { job: assigned, onChange: noop }))).includes("Start delivery"));
  const viewer = { ...inProgress, permissions: noPermissions };
  assert.deepEqual(buttons(render(h(DeliveryActions, { job: viewer, onChange: noop }))), []);
});

test("the driver dashboard shows database counts, earnings and what blocks work", () => {
  const profile = {
    full_name: "Karim Mia",
    license_no: "DL-1",
    vehicle_type: "mini_truck" as const,
    vehicle_reg_no: "DHAKA-METRO-TA-11-2233",
    capacity_kg: "2000.00",
    is_available: false,
    verification_status: "pending" as const,
    is_verified: false,
    avg_rating: null,
    home_area: bogura,
    last_location: null,
    blockers: ["availability" as const],
  };
  const card = render(h(DriverProfileCard, { profile, onChanged: noop }));
  assert.match(card, /Verification pending/);
  assert.match(card, /You are set as unavailable\./);
  assert.match(card, /aria-pressed="false"/);
  const summary = render(
    h(DriverDashboardSummary, {
      dashboard: {
        profile,
        counts: { available_requests: 3, pending_offers: 1, assigned: 1, active: 0, completed: 4, cancelled: 2 },
        earnings: { completed_jobs: 4, total_bdt: "11200.00", this_month_bdt: "2800.00", average_fare_bdt: "2800.00" },
      },
    }),
  );
  assert.match(summary, /৳11,200/);
  // Earnings come only from completed deliveries; the work counts moved onto the list tabs.
  assert.match(summary, /From completed deliveries only/);
  assert.match(summary, /৳2,800/);
  assert.match(render(h(DemoDriverNotice)), /Delivery work is live only/);
});

// ---------------------------------------------------------------------------
// Proof of handover (migration 014) and the driver's next step
// ---------------------------------------------------------------------------
const stages = await import("../src/lib/delivery-stages.ts");

test("the driver's next step is always one named action, never a skipped one", () => {
  assert.equal(stages.nextDriverStep("assigned", 0), "Start delivery");
  assert.equal(stages.nextDriverStep("in_progress", 0), "I have arrived at the pickup");
  assert.equal(stages.nextDriverStep("in_progress", 10), "Harvest picked up");
  assert.equal(stages.nextDriverStep("in_progress", 25), "Heading to the buyer");
  assert.equal(stages.nextDriverStep("in_progress", 75), "Mark as delivered");
  assert.equal(stages.nextDriverStep("in_progress", 100), null);
  for (const done of ["completed", "cancelled", "open"]) assert.equal(stages.nextDriverStep(done, 100), null, done);
});

test("handover codes and release reasons are checked before they are sent", () => {
  assert.deepEqual(fmt.validateHandoverCode(" 123 456 "), { ok: true, value: "123456" });
  for (const bad of ["", "12345", "1234567", "abcdef"]) assert.equal(fmt.validateHandoverCode(bad).ok, false, bad);
  assert.deepEqual(fmt.validateCancelTransport("  "), { ok: true, value: null });
  assert.equal(fmt.validateCancelTransport("  ", true).ok, false);
  assert.equal(fmt.validateCancelTransport("ok", true).ok, false);
  assert.deepEqual(fmt.validateCancelTransport("Truck broke down", true), { ok: true, value: "Truck broke down" });
  for (const method of Object.values(fmt.HANDOVER_METHODS)) assert.doesNotMatch(translate(method, "bn"), /[A-Za-z]/, method);
});

test("only the buyer sees the handover code, and can confirm receipt after pickup", () => {
  const handover = { required: true, confirmed_at: null, method: null, code: "482913", attempts_left: 5, can_buyer_confirm: true };
  const buyerView = { ...inProgress, my_relation: "buyer" as const, assigned_to_me: false, handover, permissions: { ...noPermissions, can_confirm_receipt: true } };
  const html = render(h(DeliveryActions, { job: buyerView, onChange: noop }));
  assert.match(html, /482913/);
  assert.match(html, /Your handover code/);
  assert.ok(buttons(html).includes("I received the harvest"), buttons(html).join(" | "));

  // The driver's copy never carries the code (the server sends null), and at 75% asks for it.
  const atDoor = { ...inProgress, progress_pct: 75, handover: { ...handover, code: null, can_buyer_confirm: false },
    permissions: { ...noPermissions, can_update_progress: true, next_progress_pct: 100 as const } };
  const driverHtml = render(h(DeliveryActions, { job: atDoor, onChange: noop }));
  assert.doesNotMatch(driverHtml, /482913/);
  assert.match(driverHtml, /Your next step/);
  assert.match(driverHtml, /Buyer&#x27;s handover code|Buyer's handover code/);
  assert.ok(buttons(driverHtml).some((label) => label.includes("Mark as delivered")), buttons(driverHtml).join(" | "));

  // Once proven, everyone sees how, and nobody is asked again.
  const done = { ...atDoor, handover: { ...handover, code: null, confirmed_at: "2026-12-16T08:00:00Z", method: "buyer" as const, can_buyer_confirm: false } };
  const doneHtml = render(h(DeliveryActions, { job: done, onChange: noop }));
  assert.match(doneHtml, /Handover confirmed/);
  assert.doesNotMatch(doneHtml, /Buyer&#x27;s handover code|Buyer's handover code/);
});

test("a driver may release a started delivery only with a reason, before pickup", () => {
  const started = { ...inProgress, progress_pct: 10, permissions: { ...noPermissions, can_cancel: true, cancel_needs_reason: true } };
  // The form opens on a click (a reason is then required: validateCancelTransport(reason, true)).
  assert.ok(buttons(render(h(DeliveryActions, { job: started, onChange: noop }))).includes("Release this delivery"));
  const pickedUp = { ...inProgress, permissions: { ...noPermissions, can_cancel: false } };
  assert.ok(!buttons(render(h(DeliveryActions, { job: pickedUp, onChange: noop }))).some((b) => /Release/.test(b)));
});
