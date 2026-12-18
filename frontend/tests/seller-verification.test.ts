// Individual farmers and registered farms (migration 017): the badges buyers see, the
// registration rules by farm type, the sign-up flow, Verification Management, and Bangla.
import "./support/tsx-hooks.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement as h, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";

const { LanguageProvider } = await import("../src/components/language-context.tsx");
const sv = await import("../src/lib/seller-verification.ts");
const { SellerName, VerifiedSellerBadge } = await import("../src/components/verification/SellerBadge.tsx");
const { translate } = await import("../src/lib/language.ts");
const nav = await import("../src/lib/nav-config.ts");

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const render = (element: ReactElement) => renderToStaticMarkup(h(MemoryRouter, null, h(LanguageProvider, null, element)));

const farmer = { full_name: "Rahima Khatun", is_verified: true, seller_type: "individual" as const, farm_name: null, farm_type: null };
const farm = { full_name: "Karim Mia", is_verified: true, seller_type: "farm" as const, farm_name: "Green Valley Poultry", farm_type: "poultry" };

test("badges: Verified Farmer and Verified Farm look different, and unverified sellers get none", () => {
  assert.deepEqual(sv.sellerDisplay(farmer), {
    name: "Rahima Khatun", kind: "Individual farmer", badge: "Verified Farmer", isFarm: false, representative: null,
  });
  assert.deepEqual(sv.sellerDisplay(farm), {
    name: "Green Valley Poultry", kind: "Poultry farm", badge: "Verified Farm", isFarm: true, representative: "Karim Mia",
  });
  assert.equal(sv.sellerDisplay({ ...farm, is_verified: false }).badge, null);
  // older responses (no seller fields) read as an individual farmer
  assert.equal(sv.sellerDisplay({ full_name: "A", is_verified: true }).badge, "Verified Farmer");
  // a farm without a name falls back to the person
  assert.equal(sv.sellerDisplay({ ...farm, farm_name: null }).name, "Karim Mia");

  const farmHtml = render(h(SellerName, { seller: farm }));
  assert.match(farmHtml, /Green Valley Poultry/);
  assert.match(farmHtml, /Verified Farm</);
  assert.match(farmHtml, /Represented by/);
  assert.match(render(h(SellerName, { seller: farmer })), /Verified Farmer</);
  assert.equal(render(h(VerifiedSellerBadge, { seller: { ...farmer, is_verified: false } })), "");
  // never claims a government certification
  for (const file of ["../src/components/verification/SellerBadge.tsx", "../src/lib/seller-verification.ts"]) {
    // comments may explain the rule; the code and its strings may not break it
    const code = read(file).split("\n").filter((line) => !/^\s*(\/\/|\*|\/\*\*)/.test(line)).join("\n");
    assert.doesNotMatch(code, /government[- ]verified|government[- ]certified/i, file);
  }
});

test("registrations follow the farm type, none is required, and bad rows are refused", () => {
  assert.ok(sv.applicableRegistrations("farm", "poultry").includes("dls_farm"));
  assert.ok(!sv.applicableRegistrations("farm", "poultry").includes("dof_hatchery"));
  assert.ok(sv.applicableRegistrations("farm", "fish").includes("dof_hatchery"));
  assert.ok(!sv.applicableRegistrations("farm", "crop").includes("dls_farm"));
  assert.deepEqual([...sv.applicableRegistrations("individual", null)], ["farmer_card", "trade_licence", "other"]);
  assert.deepEqual([...sv.suggestedRegistrations("dairy")], ["dls_farm", "trade_licence"]);

  const row = (over: Partial<ReturnType<typeof sv.emptyRegistration>>) => ({ ...sv.emptyRegistration("dls_farm"), ...over });
  assert.deepEqual(sv.cleanRegistrations([row({ number: "" })], "farm", "poultry"), { registrations: [], error: null });
  const ok = sv.cleanRegistrations([row({ number: " DLS-123 ", issued_on: "2025-01-01", expires_on: "2026-01-01" })], "farm", "poultry");
  assert.equal(ok.error, null);
  assert.equal(ok.registrations[0].number, "DLS-123");
  assert.ok(sv.cleanRegistrations([row({ number: "X" })], "farm", "crop").error, "DLS does not apply to a crop farm");
  assert.ok(sv.cleanRegistrations([row({ number: "X", issued_on: "2026-01-01", expires_on: "2025-01-01" })], "farm", "poultry").error);
  assert.ok(sv.cleanRegistrations([row({ number: "A" }), row({ number: "a" })], "farm", "poultry").error, "listed twice");
  assert.equal(sv.isExpired("2020-01-01", new Date(2026, 0, 1)), true);
  assert.equal(sv.isExpired("2030-01-01", new Date(2026, 0, 1)), false);
  assert.equal(sv.isExpired(null), false);
});

test("farm details and documents are checked before anything is sent", () => {
  assert.equal(sv.farmError(sv.EMPTY_FARM), "Enter the registered name of the farm.");
  const draft = { ...sv.EMPTY_FARM, farm_name: "Green Valley", farm_type: "other" as const, farm_address: "Sherpur" };
  assert.equal(sv.farmError(draft), "Describe the type of farm.");
  assert.equal(sv.farmError({ ...draft, farm_type_other: "Mushroom" }), null);
  assert.equal(sv.farmPayload({ ...draft, farm_type: "poultry", farm_type_other: "ignored" }).farm_type_other, null);

  assert.equal(sv.documentFileError({ type: "application/pdf", size: 1000, name: "licence.pdf" }), null);
  assert.equal(sv.documentFileError({ type: "image/jpeg", size: 1000, name: "farm.jpg" }), null);
  assert.ok(sv.documentFileError({ type: "text/html", size: 1000, name: "page.html" }));
  assert.ok(sv.documentFileError({ type: "image/png", size: 0, name: "empty.png" }));
  // PDFs must fit Vercel's request limit; photos are shrunk on the device, so a big one is fine
  assert.ok(sv.documentFileError({ type: "application/pdf", size: sv.MAX_DOCUMENT_BYTES + 1, name: "big.pdf" }));
  assert.ok(sv.MAX_DOCUMENT_BYTES < 4.5 * 1024 * 1024);
  assert.equal(sv.documentFileError({ type: "image/jpeg", size: 8 * 1024 * 1024, name: "phone.jpg" }), null);
  assert.ok(sv.documentFileError({ type: "image/png", size: sv.MAX_DOCUMENT_PHOTO_BYTES + 1, name: "huge.png" }));
  assert.match(read("../src/lib/verification-api.ts"), /preparePhoto\(file\)/);
  assert.equal(sv.formatFileSize(2.5 * 1024 * 1024), "2.5 MB");
});

test("Verification Management: tabs, decisions and where it lives", () => {
  assert.equal(sv.queueTab(null).id, "pending_individual");
  assert.equal(sv.queueTab("nonsense").id, "pending_individual");
  assert.deepEqual(sv.queueTab("verified_farm"), { id: "verified_farm", label: "Verified farms", status: "verified", seller_type: "farm" });
  assert.deepEqual(sv.decisionNeeds("approve", "agent"), { message: false, reason: false });
  assert.deepEqual(sv.decisionNeeds("approve", "admin"), { message: false, reason: true }, "an admin override needs a reason");
  assert.deepEqual(sv.decisionNeeds("reject", "agent"), { message: true, reason: false });
  assert.deepEqual(sv.decisionNeeds("request_info", "agent"), { message: true, reason: false });
  assert.equal(sv.verificationBase("agent"), "/agent/verifications");
  assert.equal(sv.verificationBase("admin"), "/admin/verifications");

  const app = read("../src/App.tsx");
  for (const path of ["/verification", "/agent/verifications", "/agent/verifications/:userId", "/admin/verifications", "/admin/verifications/:userId"]) {
    assert.ok(app.includes(`path="${path}"`), path);
  }
  assert.equal(nav.activeItemId(nav.navFor("farmer")!, "/verification", ""), "verification");
  assert.equal(nav.activeItemId(nav.navFor("agent")!, "/agent/verifications", ""), "verifications");
  assert.equal(nav.activeItemId(nav.navFor("admin")!, "/admin/verifications", ""), "verifications");
});

test("sign-up: role cards first, then individual farmer (one form) or registered farm (five steps)", () => {
  const page = read("../src/pages/RegisterPage.tsx");
  assert.match(page, /title: "Farmer \/ Farm"/);
  assert.match(page, /title: "Individual farmer"/);
  assert.match(page, /title: "Registered farm"/);
  assert.match(page, /<StepProgress steps=\{FARM_STEPS\} current=\{farmStep\} \/>/);
  assert.deepEqual([...sv.FARM_STEPS], ["Account type", "Farm information", "Registration details", "Documents", "Review and submit"]);
  // documents go up after the account exists, and a failed one never blocks the new account
  assert.match(page, /const account = await authApi\.register\(request\);[\s\S]*sendDocuments\(\)[\s\S]*applyAccount\(account\)/);
  // the chosen language is sent with the registration (it then follows the account everywhere)
  assert.match(page, /preferred_language: preferredLanguage/);
  // the three kinds of need are labelled
  for (const need of ["required", "verification", "optional"]) assert.ok(page.includes(`need="${need}"`), need);
});

test("Bangla: every verification label, status and badge is translated", () => {
  const labels = [
    ...sv.FARM_TYPES.flatMap((f) => [f.label, f.hint]),
    ...Object.values(sv.REGISTRATIONS).flatMap((r) => [r.label, r.help]),
    ...Object.values(sv.STATUS_INFO).flatMap((s) => [s.label, s.help]),
    ...Object.values(sv.ACTION_LABELS),
    ...Object.values(sv.EVENT_LABELS),
    ...sv.QUEUE_TABS.map((tab) => tab.label),
    ...sv.FARM_STEPS,
    ...sv.DOCUMENT_KINDS.map((d) => d.label),
    "Verified Farmer", "Verified Farm", "Individual farmer", "Registered farm", "My Verification", "Verification Management",
  ];
  for (const label of labels) {
    const bn = translate(label, "bn");
    assert.notEqual(bn, label, label);
    // acronyms (DLS, TIN, RJSC, PDF ...) may stay in Latin letters; words may not
    assert.doesNotMatch(bn.replace(/\b[A-Z]{2,}\b|e-TIN/g, ""), /[A-Za-z]{3,}/, label);
  }
});
