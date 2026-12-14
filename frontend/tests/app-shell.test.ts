// App shell and UI redesign: new strings are bilingual and never shadowed by an older key.
import "./support/tsx-hooks.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
// Imported after the hooks so the JSON translation files load like they do in Vite.
const { translate } = await import("../src/lib/language.ts");

const read = (file: string): string[][] => JSON.parse(readFileSync(`src/lib/${file}`, "utf8"));

test("every redesign string has its own Bangla translation", () => {
  const ui = read("translations-ui.json");
  const older = new Set(
    ["translations.json", "translations-trade.json", "translations-farmer.json", "translations-transport.json", "translations-intelligence.json"]
      .flatMap(read)
      .map(([en]) => en),
  );
  const seen = new Set<string>();
  for (const [en, bn] of ui) {
    assert.ok(en && bn, `empty pair ${en}`);
    assert.ok(/[ঀ-৿]/.test(bn!), `no Bangla for ${en}`);
    assert.ok(!seen.has(en!), `duplicate ${en}`);
    assert.ok(!older.has(en!), `already translated elsewhere: ${en}`);
    seen.add(en!);
    assert.equal(translate(en, "bn"), bn);
  }
});

test("server errors are worded for every page, not only sign-in", () => {
  const api = readFileSync("src/lib/api.ts", "utf8");
  assert.doesNotMatch(api, /unavailable: "Authentication service/);
  assert.equal(
    translate("The server could not complete this request. Please try again later.", "bn"),
    "সার্ভার এই অনুরোধটি সম্পন্ন করতে পারেনি। পরে আবার চেষ্টা করুন।",
  );
});
