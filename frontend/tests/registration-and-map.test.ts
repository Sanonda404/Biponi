// Regressions from manual testing: driver sign-up errors and the satellite map.
// Run with `npm test`. Components render with renderToStaticMarkup (no browser).
import "./support/tsx-hooks.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const { capacityError } = await import("../src/lib/account.ts");
const { fieldLabel } = await import("../src/lib/api.ts");
const { translate } = await import("../src/lib/language.ts");
const { GeoMap } = await import("../src/components/intelligence/GeoMap.tsx");
const { LanguageProvider } = await import("../src/components/language-context.tsx");
const { AVAILABILITY_COLORS, TRADE_COLORS, makeScale } = await import("../src/lib/intelligence-format.ts");
const { satelliteSource } = await import("../src/lib/map-config.ts");

test("driver capacity is checked like the server does (NUMERIC(10,2), not negative)", () => {
  for (const ok of ["", "  ", "0", "1500", "2000.5", "1999.99", "99999999.99"]) assert.equal(capacityError(ok), null, ok);
  assert.match(capacityError("-5")!, /in kilograms/);
  assert.match(capacityError("1e3")!, /in kilograms/);
  assert.match(capacityError("abc")!, /in kilograms/);
  assert.match(capacityError("12.345")!, /2 decimal places/);
  assert.match(capacityError("100000000")!, /too large/);
});

test("server validation errors name the form field, in both languages", () => {
  assert.equal(fieldLabel("vehicle_reg_no"), "Vehicle registration number");
  assert.equal(fieldLabel("capacity_kg"), "Capacity (kg)");
  assert.equal(fieldLabel("some_new_field"), "some new field");
  assert.notEqual(translate("Capacity can have at most 2 decimal places.", "bn"), "Capacity can have at most 2 decimal places.");
  assert.notEqual(
    translate(
      "This feature is not available yet because the Biponi database is missing an update. Please try again later or contact support.",
      "bn",
    ),
    "This feature is not available yet because the Biponi database is missing an update. Please try again later or contact support.",
  );
});

test("the element Leaflet owns keeps one class in every map mode", () => {
  // React rewrites a changing className wholesale, which erased Leaflet's own classes
  // (leaflet-container...) on Administrative -> Satellite and hid the satellite tiles.
  const render = (mode: "admin" | "satellite") =>
    renderToStaticMarkup(
      h(LanguageProvider, null,
        h(GeoMap, {
          mode,
          view: mode === "admin" ? "availability" : "explore",
          areas: [],
          outline: [],
          selectedKey: null,
          onSelect: () => {},
          availabilityScale: makeScale([], AVAILABILITY_COLORS),
          tradeScale: makeScale([], TRADE_COLORS),
          maxOrders: 0,
          fitKey: "k",
          satellite: satelliteSource({}),
          label: "Map",
        }),
      ),
    );
  const leafletClass = (html: string) => html.match(/<div role="region" aria-label="Map" class="([^"]*)"/)?.[1];
  const admin = render("admin");
  const satellite = render("satellite");
  assert.ok(leafletClass(admin), "map element rendered");
  assert.equal(leafletClass(admin), leafletClass(satellite));
  assert.doesNotMatch(leafletClass(admin)!, /admin|satellite/);
  assert.match(admin, /class="geo-map geo-map-admin/);
  assert.match(satellite, /class="geo-map geo-map-satellite/);
});
