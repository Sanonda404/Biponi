// bKash sandbox integration (client side): every reason the server gives when bKash declines a
// payment reads in Bangla. Run with `npm test`. The reasons are the backend's own texts
// (backend/src/services/payment_provider.py FAILURE_REASONS and payment_services.py).
import "./support/tsx-hooks.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const { translate } = await import("../src/lib/language.ts");

const provider = readFileSync(new URL("../../backend/src/services/payment_provider.py", import.meta.url), "utf8");

test("every bKash decline reason the server can send has a Bangla translation", () => {
  const block = provider.slice(provider.indexOf("FAILURE_REASONS = {"), provider.indexOf("DEFAULT_FAILURE_REASON ="));
  const reasons = new Set([...block.matchAll(/"\d{4}": "([^"]+)"/g)].map((m) => m[1]));
  reasons.add("bKash did not complete the payment.");
  assert.ok(reasons.size >= 5, "the reasons were found in the backend source");
  for (const reason of [...reasons, "Cancelled on bKash.", "bKash reported a failure.", "The bKash checkout expired."]) {
    assert.notEqual(translate(reason, "bn"), reason, `missing Bangla for: ${reason}`);
  }
});
