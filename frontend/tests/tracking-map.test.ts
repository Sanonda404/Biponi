// Live delivery map (Phase 3): fixes never move the marker back in time, every tile source
// carries its attribution, the backup map and the street/satellite switch exist, and a stale
// position is drawn as the last known one. Pure functions and source checks, no browser.
import "./support/tsx-hooks.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const format = await import("../src/lib/tracking-format.ts");
const { translate } = await import("../src/lib/language.ts");
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

test("only a newer fix replaces the one on the map", () => {
  const shown = "2026-12-17T10:00:15Z";
  assert.equal(format.isNewerFix(null, shown), true);
  assert.equal(format.isNewerFix(shown, "2026-12-17T10:00:30Z"), true);
  assert.equal(format.isNewerFix(shown, shown), false);                  // the same fix again
  assert.equal(format.isNewerFix(shown, "2026-12-17T10:00:05Z"), false); // a late, older answer
  assert.equal(format.isNewerFix(shown, "not a time"), false);           // never trust a bad time
});

test("every tile source names its provider, and there is a backup", () => {
  for (const name of ["street", "satellite", "backup"] as const) {
    assert.match(format.TILES[name].url, /^https:\/\//);
    assert.ok(format.TILES[name].attribution.length > 5, name);
  }
  assert.match(format.TILES.backup.attribution, /OpenStreetMap/);
  assert.ok(format.TILE_ERRORS_BEFORE_BACKUP >= 2);
});

test("the map switches views in place, falls back, expands and greys a stale driver", () => {
  const src = read("../src/components/transport/LiveTracking.tsx");
  assert.match(src, /setBase\(\(current\) => \(current === "street" \? "satellite" : "street"\)\)/);
  // The view is kept: switching layers never calls setView / fitBounds.
  const tileEffect = src.slice(src.indexOf("// The base map."), src.indexOf("// Expanded view"));
  assert.doesNotMatch(tileEffect, /setView|fitBounds/);
  assert.match(tileEffect, /setBackup\(true\)/);
  assert.match(src, /isNewerFix\(shownAt\.current, position\.reported_at\)/);
  assert.match(src, /is-stale/);
  assert.match(src, /event\.key === "Escape"/);
  assert.match(read("../src/styles.css"), /\.driver-pin\.is-stale/);
  // No invented positions: the only movement is a glide between two real fixes.
  assert.match(src, /interpolate\(from, target/);
});

test("the map controls read in Bangla", () => {
  for (const label of ["Satellite", "Street map", "Full screen map", "Last known position",
    "The usual map did not load, so a backup map is shown."]) {
    assert.notEqual(translate(label, "bn"), label, label);
  }
});
