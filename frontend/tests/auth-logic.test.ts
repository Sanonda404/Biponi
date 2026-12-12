// Run with `npm test` (Node's built-in test runner; Node >= 23 strips TypeScript types).
import { test } from "node:test";
import assert from "node:assert/strict";
import { formatBangladeshPhone, normalizeBangladeshPhone } from "../src/lib/phone.ts";
import {
  decideRoute,
  safeReturnPath,
  type AuthStatus,
  type RouteArea,
} from "../src/lib/auth-routing.ts";
import { firebaseAuthErrorMessage, GENERIC_SIGN_IN_ERROR } from "../src/lib/auth-errors.ts";

test("phone: accepts local and international Bangladeshi formats", () => {
  for (const input of [
    "01712345678",
    "+8801712345678",
    "8801712345678",
    "008801712345678",
    "017 1234-5678",
    "০১৭১২৩৪৫৬৭৮",
  ]) {
    assert.equal(normalizeBangladeshPhone(input), "+8801712345678", input);
  }
});

test("phone: rejects numbers outside the backend pattern", () => {
  for (const input of ["", "1712345678", "01212345678", "0171234567", "017123456789", "+14155550100", "+8801712345678x"]) {
    assert.equal(normalizeBangladeshPhone(input), null, input);
  }
});

test("phone: formats E.164 for display", () => {
  assert.equal(formatBangladeshPhone("+8801712345678"), "01712-345678");
  assert.equal(formatBangladeshPhone("not-a-phone"), "not-a-phone");
});

const STATUSES: AuthStatus[] = ["loading", "unauthenticated", "needs_registration", "authenticated", "error"];
const AREAS: RouteArea[] = ["guest", "registration", "app"];
const AREA_BY_PATH: Record<string, RouteArea> = { "/login": "guest", "/register": "registration", "/": "app" };

test("routing: signed-out users go to login, new users to registration, members to the marketplace", () => {
  assert.deepEqual(decideRoute("unauthenticated", "app"), { kind: "redirect", to: "/login" });
  assert.deepEqual(decideRoute("needs_registration", "app"), { kind: "redirect", to: "/register" });
  assert.deepEqual(decideRoute("needs_registration", "guest"), { kind: "redirect", to: "/register" });
  assert.deepEqual(decideRoute("authenticated", "guest"), { kind: "redirect", to: "/" });
  assert.deepEqual(decideRoute("authenticated", "registration"), { kind: "redirect", to: "/" });
  assert.deepEqual(decideRoute("authenticated", "app"), { kind: "render" });
});

test("routing: nothing renders while loading, so the marketplace never flashes", () => {
  for (const area of AREAS) assert.deepEqual(decideRoute("loading", area), { kind: "wait" });
});

test("routing: logout (unauthenticated) blocks registration and marketplace", () => {
  assert.deepEqual(decideRoute("unauthenticated", "registration"), { kind: "redirect", to: "/login" });
  assert.deepEqual(decideRoute("unauthenticated", "guest"), { kind: "render" });
});

test("routing: every redirect lands on a route that renders (no loops)", () => {
  for (const status of STATUSES) {
    for (const area of AREAS) {
      const decision = decideRoute(status, area);
      if (decision.kind !== "redirect") continue;
      const target = AREA_BY_PATH[decision.to];
      assert.ok(target, `unknown target ${decision.to}`);
      assert.deepEqual(decideRoute(status, target), { kind: "render" }, `${status} ${area} -> ${decision.to}`);
    }
  }
});

test("routing: return path after sign-in stays on this site", () => {
  assert.equal(safeReturnPath("/crop-map?crop=rice"), "/crop-map?crop=rice");
  for (const unsafe of [undefined, null, 42, "https://evil.example", "//evil.example", "/\\evil.example", "/login", "/register?x=1"]) {
    assert.equal(safeReturnPath(unsafe), "/", String(unsafe));
  }
});

test("firebase errors map to friendly messages", () => {
  assert.equal(
    firebaseAuthErrorMessage({ code: "auth/invalid-verification-code" }),
    "The code is incorrect. Please check the SMS and try again.",
  );
  assert.equal(
    firebaseAuthErrorMessage({ code: "auth/api-key-not-valid.-please-pass-a-valid-api-key." }),
    "Sign-in is not configured correctly.",
  );
  assert.equal(firebaseAuthErrorMessage(new Error("boom")), GENERIC_SIGN_IN_ERROR);
  assert.equal(firebaseAuthErrorMessage(null), GENERIC_SIGN_IN_ERROR);
});
