// Advance, part payment and baki (migration 012) on the frontend: the proposal checks, the
// labels, the checkout never sending an amount, the বাকি page for each role and its Bangla.
// Server-side renders, no browser. Run with `npm test`.
import "./support/tsx-hooks.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement as h, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import type { BakiRow } from "../src/lib/payment-types.ts";

const { LanguageProvider } = await import("../src/components/language-context.tsx");
const { BakiCard } = await import("../src/pages/BakiPage.tsx");
const terms = await import("../src/lib/payment-terms.ts");
const nav = await import("../src/lib/nav-config.ts");
const { translate } = await import("../src/lib/language.ts");

const render = (element: ReactElement) => renderToStaticMarkup(h(MemoryRouter, null, h(LanguageProvider, null, element)));
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const noop = () => {};

// The brief's fixture after the 3,000 advance and delivery: 8,000 still owed, 7,000 of it the farmer's.
const row: BakiRow = {
  order_id: "50000000-0000-4000-8000-000000000001", crop_name: "Potato", buyer_name: "Dhaka Fresh Mart",
  farmer_name: "Rahima Khatun", order_status: "delivered", payment_terms: "partial_due_date", advance_amount: "3000.00",
  balance_due_date: "2026-12-27", total: "11000.00", paid: "3000.00", outstanding: "8000.00",
  product_outstanding: "7000.00", delivery_outstanding: "1000.00", due_now: "8000.00", due_later: "0.00",
  overdue: false, state: "balance_due", last_reminded_at: null, can_remind: true,
};

test("a proposed arrangement is checked like the server checks it", () => {
  const today = "2026-12-17";
  const ok = terms.checkTerms({ terms: "partial_due_date", advance: "3000", dueDate: "2026-12-27" }, 10000, today);
  assert.deepEqual(ok, { ok: true, body: { payment_terms: "partial_due_date", advance_amount: "3000.00", balance_due_date: "2026-12-27" } });
  // Full advance and pay-on-delivery send no amount: the server sets it from the offer total.
  assert.deepEqual(terms.checkTerms({ terms: "full_advance", advance: "", dueDate: "" }, 10000, today),
    { ok: true, body: { payment_terms: "full_advance", advance_amount: null, balance_due_date: null } });
  for (const bad of [
    { terms: "partial_on_delivery", advance: "10000", dueDate: "" }, // the whole total is not a part payment
    { terms: "partial_on_delivery", advance: "0", dueDate: "" },
    { terms: "deferred", advance: "", dueDate: "" },                   // baki needs a date
    { terms: "deferred", advance: "", dueDate: "2026-12-16" },         // in the past
    { terms: "deferred", advance: "", dueDate: "2027-07-01" },         // more than 180 days
  ] as const) {
    assert.equal(terms.checkTerms(bad, 10000, today).ok, false, JSON.stringify(bad));
  }
  // Not before the delivery date.
  assert.equal(terms.checkTerms({ terms: "deferred", advance: "", dueDate: "2026-12-20" }, 10000, today, "2026-12-22").ok, false);
  assert.deepEqual(terms.ADVANCE_PRESETS, [25, 50, 75]);
  assert.equal(terms.advanceFor(10000, 25), "2500.00");
  assert.equal(terms.advanceFor(0, 50), "0.00");
});

test("payment states read as labels with a tone, overdue as danger", () => {
  assert.deepEqual(terms.stateInfo("overdue"), { label: "Overdue", tone: "danger" });
  assert.deepEqual(terms.stateInfo("advance_due"), { label: "Advance due", tone: "warning" });
  assert.equal(terms.stateInfo("something_new").tone, "neutral");
  assert.equal(terms.termsLabel(null), "No arrangement");
  assert.equal(terms.termsLabel("deferred"), "Pay later by a date (baki)");
});

test("the checkout asks for a portion, never an amount", () => {
  const src = read("../src/pages/CheckoutPage.tsx");
  // 17 Dec: "fee" pays only the Biponi confirmation fee (the server works out the amount).
  assert.match(src, /const pay = portion === "fee" \? "fee" : hasTerms \? portion : "due_now";\s*const started = await paymentApi\.startBkash\(data\.order_id, key\.current, pay\)/);
  assert.doesNotMatch(src, /startBkash\([^)]*amount/);
  for (const label of ["Due now", "Due later", "Payment due date", "Advance payment", "Pay everything now"]) {
    assert.ok(src.includes(`"${label}"`), label);
  }
});

test("a buyer's baki row offers the checkout; a farmer's offers a reminder", () => {
  const buyer = text(render(h(BakiCard, { row, role: "buyer", onReminded: noop })));
  assert.match(buyer, /Outstanding amount ৳ ?8,000/);
  assert.match(buyer, /Pay outstanding/);
  assert.ok(render(h(BakiCard, { row, role: "buyer", onReminded: noop })).includes(`/orders/${row.order_id}/checkout`));
  assert.doesNotMatch(buyer, /Send reminder/);

  const farmer = render(h(BakiCard, { row, role: "farmer", onReminded: noop }));
  assert.match(text(farmer), /To receive for the crop ৳ ?7,000/); // the goods part, not the delivery fare
  assert.match(text(farmer), /Send reminder/);
  const reminded = render(h(BakiCard, { row: { ...row, can_remind: false, last_reminded_at: "2026-12-17T04:00:00Z" }, role: "farmer", onReminded: noop }));
  assert.match(reminded, /<button[^>]*disabled=""[^>]*>.*Send reminder/s);
  assert.match(text(reminded), /Last reminder/);

  const before = text(render(h(BakiCard, { row: { ...row, due_now: "0.00", due_later: "8000.00" }, role: "buyer", onReminded: noop })));
  assert.match(before, /Payable after delivery/);
  assert.match(before, /Pay early/);
});

test("overdue balances stand out, with no interest or penalty added", () => {
  const html = render(h(BakiCard, { row: { ...row, overdue: true, state: "overdue" }, role: "admin", onReminded: noop }));
  assert.match(text(html), /Overdue/);
  assert.match(text(html), /Dhaka Fresh Mart → Rahima Khatun/);
  assert.match(html, /border-destructive/);
  assert.doesNotMatch(text(html), /interest|penalty|fine/i);
});

test("the baki pages are in each menu", () => {
  const subs = (role: string) => nav.allItems(nav.navFor(role)!).flatMap((i) => [i.to, ...(i.subItems ?? []).map((s) => s.to)]);
  // Buyers: Baki sits under "Savings & Financing" › Wallet (a button on the payments page), so the
  // Wallet tab and its section stay lit on /baki.
  assert.equal(nav.activeItemId(nav.navFor("buyer")!, "/baki", ""), "finance");
  assert.match(readFileSync(new URL("../src/pages/PaymentsPage.tsx", import.meta.url), "utf8"), /to="\/baki"/);
  assert.ok(subs("farmer").includes("/baki"));
  assert.ok(subs("admin").includes("/admin/baki"));
  assert.ok(!subs("driver").includes("/baki"));
});

test("the required Bangla payment words", () => {
  const bn = (s: string) => translate(s, "bn");
  assert.equal(bn("Advance payment"), "অগ্রিম পরিশোধ");
  assert.equal(bn("Partial payment"), "আংশিক পরিশোধ");
  assert.equal(bn("Outstanding amount"), "বকেয়া টাকা");
  assert.equal(bn("Payment due date"), "পরিশোধের শেষ তারিখ");
  assert.equal(bn("Paid"), "পরিশোধিত");
  assert.equal(bn("Pay outstanding"), "বকেয়া পরিশোধ করুন");
  assert.equal(bn("Baki"), "বাকি");
  for (const label of ["Payment terms", "Due now", "Due later", "Send reminder", "Pay everything now", "Overdue"]) {
    assert.notEqual(bn(label), label, label);
  }
});
