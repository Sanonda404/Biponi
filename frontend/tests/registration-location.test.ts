// Registration location (division -> district -> upazila -> union) and group-deal links.
// Run with `npm test`. Components render with renderToStaticMarkup (no browser), so effects
// never run: the rendered form is the first, still-loading state.
import "./support/tsx-hooks.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { GeographyHierarchy } from "../src/lib/registration-location.ts";

const {
  EMPTY_REGISTRATION_LOCATION,
  changeRegistrationLocation,
  districtsFor,
  geographyPath,
  registrationLocationError,
  registrationLocationIds,
} = await import("../src/lib/registration-location.ts");
const { RegistrationLocationFields } = await import("../src/components/registration/RegistrationLocationFields.tsx");
const { LanguageProvider } = await import("../src/components/language-context.tsx");
const { fieldLabel } = await import("../src/lib/api.ts");
const { translate } = await import("../src/lib/language.ts");
const { notificationTarget } = await import("../src/lib/transport-format.ts");

// Database ids, as GET /api/geography/hierarchy returns them.
const RAJSHAHI = 1;
const DHAKA = 3;
const BOGURA = 10;
const NAOGAON = 11;
const GAZIPUR = 30;
const BOGURA_SADAR = 100;
const SHERPUR = 101;
const districts = [
  { id: BOGURA, division_id: RAJSHAHI, name_en: "Bogura", name_bn: "বগুড়া" },
  { id: NAOGAON, division_id: RAJSHAHI, name_en: "Naogaon", name_bn: "নওগাঁ" },
  { id: GAZIPUR, division_id: DHAKA, name_en: "Gazipur", name_bn: "গাজীপুর" },
];
const lists = {
  divisions: [
    { id: RAJSHAHI, name_en: "Rajshahi", name_bn: "রাজশাহী" },
    { id: DHAKA, name_en: "Dhaka", name_bn: "ঢাকা" },
  ],
  districts,
  upazilas: [
    { id: BOGURA_SADAR, district_id: BOGURA, name_en: "Bogura Sadar", name_bn: "বগুড়া সদর" },
    { id: SHERPUR, district_id: BOGURA, name_en: "Sherpur", name_bn: "শেরপুর" },
  ],
  unions: [
    { id: 1000, upazila_id: BOGURA_SADAR, name_en: "Gokul", name_bn: "গোকুল" },
    { id: 1001, upazila_id: BOGURA_SADAR, name_en: "Shakharia", name_bn: "শাখারিয়া" },
  ],
};

test("choosing Bogura first fills in Rajshahi as its division", () => {
  const next = changeRegistrationLocation(EMPTY_REGISTRATION_LOCATION, "district_id", BOGURA, districts);
  assert.deepEqual(next, { division_id: RAJSHAHI, district_id: BOGURA, upazila_id: null, union_id: null });
});

test("a higher level clears every level below it", () => {
  const full = { division_id: RAJSHAHI, district_id: BOGURA, upazila_id: BOGURA_SADAR, union_id: 1000 };
  assert.deepEqual(changeRegistrationLocation(full, "upazila_id", SHERPUR, districts),
    { ...full, upazila_id: SHERPUR, union_id: null });
  assert.deepEqual(changeRegistrationLocation(full, "district_id", NAOGAON, districts),
    { division_id: RAJSHAHI, district_id: NAOGAON, upazila_id: null, union_id: null });
  assert.deepEqual(changeRegistrationLocation(full, "division_id", DHAKA, districts),
    { division_id: DHAKA, district_id: null, upazila_id: null, union_id: null });
  assert.deepEqual(changeRegistrationLocation(full, "union_id", 1001, districts), { ...full, union_id: 1001 });
});

test("re-choosing the district's own division keeps everything below it", () => {
  const full = { division_id: RAJSHAHI, district_id: BOGURA, upazila_id: BOGURA_SADAR, union_id: 1000 };
  assert.deepEqual(changeRegistrationLocation(full, "division_id", RAJSHAHI, districts), full);
  assert.deepEqual(changeRegistrationLocation(full, "division_id", null, districts), EMPTY_REGISTRATION_LOCATION);
});

test("districts are filtered by the chosen division, or all are offered", () => {
  assert.deepEqual(districtsFor(RAJSHAHI, districts).map((d) => d.id), [BOGURA, NAOGAON]);
  assert.deepEqual(districtsFor(null, districts).map((d) => d.id), [BOGURA, NAOGAON, GAZIPUR]);
});

test("a chosen upazila is never reported as missing", () => {
  const chosen = { division_id: RAJSHAHI, district_id: BOGURA, upazila_id: BOGURA_SADAR, union_id: 1000 };
  assert.equal(registrationLocationError(chosen, lists), null);
  assert.deepEqual(registrationLocationIds(chosen), { upazila_id: BOGURA_SADAR, union_id: 1000 });
  // An upazila with no unions listed can be sent without one.
  assert.equal(registrationLocationError({ ...chosen, upazila_id: SHERPUR, union_id: null }, lists), null);
});

test("each missing level gets its own message, in order", () => {
  const empty = EMPTY_REGISTRATION_LOCATION;
  assert.equal(registrationLocationError(empty, lists), "Select your district.");
  assert.equal(registrationLocationError({ ...empty, division_id: RAJSHAHI, district_id: BOGURA }, lists), "Select your upazila.");
  assert.equal(
    registrationLocationError({ division_id: RAJSHAHI, district_id: BOGURA, upazila_id: BOGURA_SADAR, union_id: null }, lists),
    "Select your union.",
  );
  // A union from another upazila, or an upazila from another district, is not accepted.
  assert.equal(
    registrationLocationError({ division_id: RAJSHAHI, district_id: BOGURA, upazila_id: BOGURA_SADAR, union_id: 9999 }, lists),
    "Select your union.",
  );
  assert.equal(
    registrationLocationError({ division_id: RAJSHAHI, district_id: NAOGAON, upazila_id: BOGURA_SADAR, union_id: 1000 }, lists),
    "Select your upazila.",
  );
  assert.equal(registrationLocationIds(empty), null);
  for (const message of ["Select your district.", "Select your upazila.", "Select your union."]) {
    assert.notEqual(translate(message, "bn"), message);
  }
});

test("the hierarchy request only asks for the levels that are chosen", () => {
  assert.equal(geographyPath(null, null), "/api/geography/hierarchy");
  assert.equal(geographyPath(BOGURA, null), "/api/geography/hierarchy?district_id=10");
  assert.equal(geographyPath(BOGURA, BOGURA_SADAR), "/api/geography/hierarchy?district_id=10&upazila_id=100");
  // An upazila without its district is never sent.
  assert.equal(geographyPath(null, BOGURA_SADAR), "/api/geography/hierarchy");
});

test("the location fields render labelled, required selects while loading", () => {
  const api = { hierarchy: () => new Promise<GeographyHierarchy>(() => {}) };
  const html = renderToStaticMarkup(
    h(LanguageProvider, null,
      h(RegistrationLocationFields, { value: EMPTY_REGISTRATION_LOCATION, onChange: () => {}, api })),
  );
  assert.match(html, /<fieldset/);
  assert.match(html, /Your location/);
  for (const label of ["Division", "District", "Upazila", "Union"]) assert.match(html, new RegExp(`>${label}`));
  assert.equal((html.match(/<select/g) ?? []).length, 4);
  // District and upazila are always required; the division only narrows the district list.
  assert.equal((html.match(/<select[^>]*\srequired=""/g) ?? []).length >= 2, true);
  // Every select has a label pointing at it.
  const ids = [...html.matchAll(/<select[^>]*\sid="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(ids.length, 4);
  for (const id of ids) assert.match(html, new RegExp(`for="${id.replace(/[:]/g, "\\:")}"`));
  assert.doesNotMatch(html, /নির্বাচন করুন/); // no hard-coded Bangla placeholder in English
});

test("server errors about the upazila name the field", () => {
  assert.equal(fieldLabel("upazila_id"), "Upazila");
  for (const message of [
    "Unknown upazila. Please choose your location again.",
    "This union is not in the chosen upazila. Please choose your location again.",
  ]) assert.notEqual(translate(message, "bn"), message);
});

test("group deal notifications open the group", () => {
  assert.equal(notificationTarget({ ref_type: "group_sell", ref_id: "g1" }), "/group-deals/sell/g1");
  assert.equal(notificationTarget({ ref_type: "group_buy", ref_id: "g2" }), "/group-deals/buy/g2");
});

test("group deal messages with a number still translate", () => {
  const message = "This would take the group past its maximum quantity: 50 kg.";
  const bn = translate(message, "bn");
  assert.notEqual(bn, message);
  assert.match(bn, /৫০/);
  assert.notEqual(translate("Only farmers can start or join a selling group.", "bn"), "Only farmers can start or join a selling group.");
});
