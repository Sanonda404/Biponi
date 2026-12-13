// Crop catalogue integration: the database catalogue is the only source of crops.
// Rows below are copied from the production crops table (ids, names, category, unit).
import "./support/tsx-hooks.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement as h, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import type { CropSummary } from "../src/lib/marketplace-types.ts";

const crops = await import("../src/lib/crops.ts");
const { normalizeSearch } = await import("../src/lib/marketplace-query.ts");
const { tradeApi } = await import("../src/lib/trade-api.ts");
const { translate } = await import("../src/lib/language.ts");
const { fixtureListing } = await import("../src/lib/trade-fixtures.ts");
const { LanguageProvider } = await import("../src/components/language-context.tsx");
const { CropPicker } = await import("../src/components/trade/CropPicker.tsx");

const render = (element: ReactElement) =>
  renderToStaticMarkup(h(MemoryRouter, null, h(LanguageProvider, null, element)));

// পেঁয়াজ as stored (NFC: য + nukta) and as some keyboards type it (precomposed য়)
const ONION_BN = "পেঁয়াজ";
const ONION_BN_PRECOMPOSED = "পেঁয়াজ";

const CATALOGUE: CropSummary[] = [ // API order: category, then English name
  { crop_id: 99, name_en: "Mango", name_bn: "আম", category: "fruit", default_unit: "kg" },
  { crop_id: 9, name_en: "Lentil (Masur)", name_bn: "মসুর", category: "pulse", default_unit: "kg" },
  { crop_id: 31, name_en: "Onion", name_bn: ONION_BN, category: "spice", default_unit: "maund" },
  { crop_id: 56, name_en: "Cauliflower", name_bn: "ফুলকপি", category: "vegetable", default_unit: "piece" },
  { crop_id: 45, name_en: "Potato", name_bn: "আলু", category: "vegetable", default_unit: "maund" },
  { crop_id: 46, name_en: "Sweet Potato", name_bn: "মিষ্টি আলু", category: "vegetable", default_unit: "kg" },
];
const ids = (list: CropSummary[]) => list.map((c) => c.crop_id);

test("search matches English or Bangla names, any case, extra spaces ignored", () => {
  assert.deepEqual(ids(crops.filterCrops(CATALOGUE, "potato")), [45, 46]);
  assert.deepEqual(ids(crops.filterCrops(CATALOGUE, "  SWEET   potato ")), [46]);
  assert.deepEqual(ids(crops.filterCrops(CATALOGUE, "masur")), [9]);
  assert.deepEqual(ids(crops.filterCrops(CATALOGUE, "আলু")), [45, 46]);
  assert.deepEqual(ids(crops.filterCrops(CATALOGUE, "ফুলকপি")), [56]);
  assert.deepEqual(ids(crops.filterCrops(CATALOGUE, "")), ids(CATALOGUE));
  assert.deepEqual(ids(crops.filterCrops(CATALOGUE, "rice")), []);
});

test("Bangla typed with precomposed য় still finds the stored name", () => {
  assert.notEqual(ONION_BN_PRECOMPOSED, ONION_BN);
  assert.deepEqual(ids(crops.filterCrops(CATALOGUE, ONION_BN_PRECOMPOSED)), [31]);
  assert.equal(normalizeSearch(` ${ONION_BN_PRECOMPOSED} `), ONION_BN); // marketplace search box too
});

test("category filter uses the database categories, alone or with a search", () => {
  assert.deepEqual(ids(crops.filterCrops(CATALOGUE, "", "vegetable")), [56, 45, 46]);
  assert.deepEqual(ids(crops.filterCrops(CATALOGUE, "sweet", "vegetable")), [46]);
  assert.deepEqual(ids(crops.filterCrops(CATALOGUE, "", "grain")), []);
  assert.deepEqual(
    crops.categoriesIn(CATALOGUE).map((c) => c.value),
    ["vegetable", "fruit", "pulse", "spice"], // only categories in use, marketplace order
  );
});

test("crops are found by their real id; units are explained, not converted", () => {
  assert.equal(crops.findCrop(CATALOGUE, 45)?.name_en, "Potato");
  assert.equal(crops.findCrop(CATALOGUE, 1), null); // id 1 is not assumed to exist
  assert.equal(crops.findCrop(CATALOGUE, null), null);
  assert.equal(crops.unitNote("kg"), null);
  assert.match(crops.unitNote("maund") ?? "", /maund.*listed in kg/); // maund is not a selling unit
  assert.match(crops.unitNote("piece") ?? "", /by the piece or by the kg/);
});

test("the catalogue is loaded once and shared; a failure is retried", async () => {
  const original = tradeApi.crops;
  let calls = 0;
  try {
    crops.resetCropCache();
    tradeApi.crops = async () => {
      calls += 1;
      if (calls === 1) throw new Error("offline");
      return CATALOGUE;
    };
    await assert.rejects(crops.loadCrops(), /offline/);
    assert.deepEqual(await crops.loadCrops(), CATALOGUE);
    assert.deepEqual(await crops.loadCrops(), CATALOGUE);
    assert.equal(calls, 2);
  } finally {
    tradeApi.crops = original;
    crops.resetCropCache();
  }
});

test("crop picker: real ids as values, both names, category chips in use", () => {
  const html = render(h(CropPicker, { value: null, onChange: () => {}, crops: CATALOGUE }));
  const values = [...html.matchAll(/type="radio"[^>]*value="(\d+)"/g)].map((m) => Number(m[1]));
  assert.deepEqual(values, ids(CATALOGUE));
  assert.match(html, /Cauliflower/);
  assert.match(html, /ফুলকপি/);
  assert.match(html, /Search in English or Bangla/);
  for (const label of ["All crops", "Vegetables", "Fruits", "Pulses", "Spices"]) assert.match(html, new RegExp(label));
  assert.doesNotMatch(html, /Grains/); // no grain in this catalogue
  assert.doesNotMatch(html, /checked=""/);
});

test("crop picker: the selected crop is checked and its usual unit is explained", () => {
  const html = render(h(CropPicker, { value: 56, onChange: () => {}, crops: CATALOGUE }));
  const checked = [...html.matchAll(/<input type="radio"[^>]*>/g)].map((m) => m[0]).filter((tag) => tag.includes('checked=""'));
  assert.equal(checked.length, 1);
  assert.match(checked[0], /value="56"/);
  assert.match(html, /Selected crop/);
  assert.match(html, /Usually sold by the piece/);
  const kg = render(h(CropPicker, { value: 46, onChange: () => {}, crops: CATALOGUE }));
  assert.doesNotMatch(kg, /Usually sold by/);
});

test("crop picker shows a loading state until the catalogue arrives", () => {
  const html = render(h(CropPicker, { value: null, onChange: () => {} }));
  assert.match(html, /role="status"/);
  assert.match(html, /Loading crops/);
});

test("shared example data uses a real catalogue crop", () => {
  assert.deepEqual(fixtureListing.crop, CATALOGUE[4]); // Potato, crop 45, by the maund
});

test("crop picker text is translated to Bangla", () => {
  for (const text of [
    "Crop", "Crop category", "Selected crop", "Search in English or Bangla", "No crops match your search.",
    "Usually sold by the maund. On Biponi it is listed in kg.",
    "Usually sold by the piece. You can list it by the piece or by the kg.",
    "Could not load crops", "Loading crops…", "All crops", "maund", "piece",
  ]) {
    assert.notEqual(translate(text, "bn"), text, text);
  }
});
