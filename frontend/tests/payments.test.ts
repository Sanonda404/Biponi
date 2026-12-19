// Payments, wallet, COD and admin finance (client side, migration 009). Pure rules, the API
// module's requests (what the browser sends and never sends), server-side renders of the
// payment components, navigation and routes, notification links and Bangla. No browser and
// no network: nothing here talks to bKash or the backend.
import "./support/tsx-hooks.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement as h, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import type { CodTask, OrderPayment, Payment, Wallet } from "../src/lib/payment-types.ts";

const { LanguageProvider } = await import("../src/components/language-context.tsx");
const { translate } = await import("../src/lib/language.ts");
const fmt = await import("../src/lib/payment-format.ts");
const api = await import("../src/lib/payment-api.ts");
const nav = await import("../src/lib/nav-config.ts");
const { notificationTarget } = await import("../src/lib/transport-format.ts");
const { StatusPill, BreakdownList, Taka } = await import("../src/components/payments/PaymentBits.tsx");
const { CodCollectCard } = await import("../src/components/payments/CodCollectPanel.tsx");
const { OrderPaymentView } = await import("../src/components/payments/OrderPaymentSection.tsx");

const noop = () => {};
const render = (element: ReactElement) => renderToStaticMarkup(h(MemoryRouter, null, h(LanguageProvider, null, element)));
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

function renderBn(element: ReactElement) {
  const g = globalThis as { window?: unknown };
  const previous = g.window;
  g.window = { localStorage: { getItem: (k: string) => (k === "biponi-language" ? "bn" : null), setItem: noop, removeItem: noop } };
  try {
    return render(element);
  } finally {
    if (previous === undefined) delete g.window;
    else g.window = previous;
  }
}

const BREAKDOWN = { subtotal: "12500.00", delivery_fee: "0.00", platform_fee: "135.00", cod_fee: "0.00", discount: "0.00", total: "12635.00" };

function payment(overrides: Partial<Payment> = {}): Payment {
  return {
    payment_id: "p1000000-0000-4000-8000-000000000001",
    order_id: "o1000000-0000-4000-8000-000000000001",
    method: "bkash",
    status: "paid",
    amount: "12635.00",
    currency: "BDT",
    breakdown: BREAKDOWN,
    provider_trx_id: "TRX123ABC",
    payer_account: "017*****678",
    redirect_url: null,
    failure_reason: null,
    refunded_amount: "0.00",
    expires_at: null,
    paid_at: "2026-12-10T06:00:00Z",
    created_at: "2026-12-10T05:59:00Z",
    updated_at: "2026-12-10T06:00:00Z",
    ...overrides,
  };
}

function orderPayment(overrides: Partial<OrderPayment> = {}): OrderPayment {
  return {
    order_id: "o1000000-0000-4000-8000-000000000001",
    my_role: "buyer",
    order_status: "confirmed",
    state: "unpaid",
    charges: BREAKDOWN,
    paid: "0.00",
    refunded: "0.00",
    due: "12635.00",
    delivery_fee_pending: false,
    delivery_fee_payer: null,
    group_deal_open: false,
    options: { bkash: true, bkash_reason: null, cod: true, cod_reason: null, bkash_amount: "12635.00", cod_amount: "12655.00" },
    live_payment: null,
    payments: [],
    cod: null,
    refunds: [],
    can_confirm_receipt: false,
    can_request_refund: false,
    crop_name: "Potato",
    counterparty_name: "Rahima Khatun",
    ...overrides,
  };
}

const WALLET: Wallet = {
  role: "farmer",
  available: "1000.00",
  pending: "0.00",
  on_hold: "0.00",
  cash_to_remit: "0.00",
  withdrawable: "1000.00",
  lifetime_earnings: "1000.00",
  total_withdrawn: "0.00",
  min_withdrawal: "100.00",
  withdrawal_fee: "5.00",
  payout_account_status: "verified",
  open_withdrawal: false,
};

function codTask(overrides: Partial<CodTask> = {}): CodTask {
  return {
    order_id: "o1000000-0000-4000-8000-000000000001",
    collection_id: "c1000000-0000-4000-8000-000000000001",
    payment_id: "p1000000-0000-4000-8000-000000000001",
    status: "pending",
    amount_expected: "12655.00",
    amount_collected: null,
    crop_name: "Potato",
    buyer_name: "Dhaka Fresh Mart",
    can_collect: true,
    locked: false,
    attempts_left: 5,
    collected_at: null,
    reconciled_at: null,
    remittance_due: null,
    failure_reason: null,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// pure rules
// ---------------------------------------------------------------------------
test("status labels cover every state and unknown values fall back to themselves", () => {
  for (const s of ["initiated", "verifying", "paid", "failed", "cancelled", "expired", "cod_pending", "cash_collected", "cod_failed", "cod_cancelled"])
    assert.notEqual(fmt.paymentStatusInfo(s).label, s);
  for (const s of ["unpaid", "pending", "partially_paid", "paid", "cod", "refunded", "not_applicable"]) assert.notEqual(fmt.orderPaymentStateInfo(s).label, s);
  for (const s of ["requested", "approved", "processing", "completed", "rejected", "failed"]) assert.notEqual(fmt.refundStatusInfo(s).label, s);
  for (const s of ["requested", "approved", "completed", "rejected", "failed", "cancelled"]) assert.notEqual(fmt.payoutStatusInfo(s).label, s);
  assert.deepEqual(fmt.paymentStatusInfo("weird"), { label: "weird", tone: "neutral" });
  assert.equal(fmt.paymentStatusInfo("paid").tone, "success");
  assert.equal(fmt.paymentStatusInfo("failed").tone, "danger");
});

test("amounts typed by people are checked before they are sent", () => {
  assert.deepEqual(fmt.parseAmount(" 1,250 "), { ok: true, value: "1250.00" });
  assert.deepEqual(fmt.parseAmount("99.5"), { ok: true, value: "99.50" });
  for (const bad of ["", "abc", "-5", "1.234", "0", "1e3"]) assert.equal(fmt.parseAmount(bad).ok, false, bad);
});

test("a withdrawal needs a verified number, no open request and an amount within the limits", () => {
  assert.deepEqual(fmt.validateWithdrawal("500", WALLET), { ok: true, value: "500.00" });
  assert.equal(fmt.validateWithdrawal("50", WALLET).ok, false); // below the minimum
  assert.equal(fmt.validateWithdrawal("1000.01", WALLET).ok, false); // more than withdrawable
  assert.equal(fmt.validateWithdrawal("500", { ...WALLET, payout_account_status: "unverified" }).ok, false);
  assert.equal(fmt.validateWithdrawal("500", { ...WALLET, payout_account_status: null }).ok, false);
  assert.equal(fmt.validateWithdrawal("500", { ...WALLET, open_withdrawal: true }).ok, false);
  assert.equal(fmt.validateWithdrawal("5", { ...WALLET, min_withdrawal: "0.00" }).ok, false); // not more than the fee
});

test("bKash numbers are normalised like the server does", () => {
  assert.equal(fmt.normaliseBkashNumber("01712345678"), "01712345678");
  assert.equal(fmt.normaliseBkashNumber("+880 1712-345678"), "01712345678");
  assert.equal(fmt.normaliseBkashNumber("8801712345678"), "01712345678");
  for (const bad of ["0171234567", "01212345678", "abc", ""]) assert.equal(fmt.normaliseBkashNumber(bad), null, bad);
  assert.equal(fmt.isDeliveryCode("123456"), true);
  assert.equal(fmt.isDeliveryCode("12345"), false);
  assert.equal(fmt.isDeliveryCode("12a456"), false);
});

test("the bKash return URL is read strictly; anything odd is rejected", () => {
  assert.deepEqual(fmt.readBkashReturn("?paymentID=TR0011abc&status=success"), { paymentId: "TR0011abc", status: "success" });
  assert.deepEqual(fmt.readBkashReturn("?paymentID=X1&status=CANCEL"), { paymentId: "X1", status: "cancel" });
  assert.equal(fmt.readBkashReturn("?paymentID=X1&status=paid"), null);
  assert.equal(fmt.readBkashReturn("?status=success"), null);
  assert.equal(fmt.readBkashReturn("?paymentID=<script>&status=success"), null);
  assert.equal(fmt.isSettling("initiated"), true);
  assert.equal(fmt.isSettling("verifying"), true);
  assert.equal(fmt.isSettling("paid"), false);
});

test("the breakdown hides zero lines but always shows the crop price", () => {
  assert.deepEqual(
    fmt.breakdownRows(BREAKDOWN).map((r) => r.label),
    ["Crop subtotal", "Biponi confirmation fee"],
  );
  const all = fmt.breakdownRows({ subtotal: "1", delivery_fee: "2", platform_fee: "3", cod_fee: "4", discount: "5" });
  assert.deepEqual(all.map((r) => r.label), ["Crop subtotal", "Driver delivery fee", "Biponi confirmation fee", "Cash on delivery fee", "Discount"]);
  assert.equal(all.at(-1)?.negative, true);
});

test("wallet history rows get a readable label", () => {
  assert.equal(fmt.transactionLabel({ kind: "order_allocation", account: "wallet_available", amount: "10" }), "Earnings from an order");
  assert.equal(fmt.transactionLabel({ kind: "cod_reconciled", account: "wallet_available", amount: "10" }), "Earnings now available");
  assert.equal(fmt.transactionLabel({ kind: "something_new", account: "wallet_available", amount: "10" }), "something_new");
});

// ---------------------------------------------------------------------------
// what the browser sends
// ---------------------------------------------------------------------------
test("idempotency keys are unique and accepted by the server's pattern", () => {
  const keys = new Set(Array.from({ length: 50 }, () => api.newIdempotencyKey()));
  assert.equal(keys.size, 50);
  for (const key of keys) assert.match(key, /^[A-Za-z0-9_\-:.]{8,64}$/);
  assert.equal(api.orderIdsQuery(["a", "b"]), "?order_ids=a&order_ids=b");
});

test("payment requests never carry an amount, a status, a user id or a balance", () => {
  const full = read("../src/lib/payment-api.ts");
  // Code only (the header comment explains what is never sent, naming those very words).
  const src = full
    .split(/\r?\n/)
    .filter((line) => !line.trim().startsWith("//"))
    .join("\n");
  // Starting a payment sends only the idempotency key and, since migration 012, which part to
  // pay ("due_now" or "all"): never an amount, which the server works out from the order.
  assert.match(src, /startBkash: \(orderId: string, idempotencyKey: string, pay: "due_now" \| "all" \| "fee" = "due_now"\) =>\s*post<StartPaymentResult>\(`\/api\/orders\/\$\{id\(orderId\)\}\/payments\/bkash`, \{ idempotency_key: idempotencyKey, pay \}\)/);
  // Choosing COD sends only the idempotency key.
  assert.match(src, /chooseCod: \(orderId: string, idempotencyKey: string\) =>\s*post<OrderPayment>\(`\/api\/orders\/\$\{id\(orderId\)\}\/payments\/cod`, \{ idempotency_key: idempotencyKey \}\)/);
  // The bKash return only names the payment; the server verifies it with bKash.
  assert.match(src, /\{ payment_id: paymentId, status \}/);
  for (const forbidden of ["buyer_id", "farmer_id", "user_id:", "driver_id", "balance", "commission", "paid_at", "trx_id"]) {
    assert.equal(src.includes(forbidden), false, forbidden);
  }
});

test("no screen asks for a bKash PIN or OTP, and the checkout has no card or PIN fields", () => {
  for (const file of [
    "../src/pages/CheckoutPage.tsx",
    "../src/pages/BkashReturnPage.tsx",
    "../src/pages/WalletPage.tsx",
    "../src/components/payments/OrderPaymentSection.tsx",
    "../src/components/payments/CodCollectPanel.tsx",
  ]) {
    const src = read(file);
    assert.doesNotMatch(src, /\b(?:name|id|autoComplete)="[^"]*(?:pin|otp|password)[^"]*"/i, file);
    assert.doesNotMatch(src, /-(?:pin|otp|password)`/i, file);
    assert.doesNotMatch(src, /type="password"/, file);
  }
  assert.doesNotMatch(read("../src/pages/CheckoutPage.tsx"), /<input/);
  // Paid is only shown from the server's answer, never from the URL's status.
  const ret = read("../src/pages/BkashReturnPage.tsx");
  assert.match(ret, /paymentApi\.bkashCallback\(params\.paymentId, params\.status\)/);
  assert.doesNotMatch(ret, /params\.status === "success"/);
});

test("no bKash credential or setting reaches the frontend", () => {
  for (const file of ["../src/lib/payment-api.ts", "../src/pages/CheckoutPage.tsx", "../src/lib/payment-types.ts"]) {
    const src = read(file);
    for (const secret of ["app_secret", "BKASH_APP", "BKASH_USERNAME", "BKASH_PASSWORD", "x-app-key", "VITE_BKASH"]) assert.equal(src.includes(secret), false, `${file}: ${secret}`);
  }
});

// ---------------------------------------------------------------------------
// components
// ---------------------------------------------------------------------------
test("status pills, amounts and the breakdown render", () => {
  const pill = render(h(StatusPill, { info: fmt.paymentStatusInfo("paid") }));
  assert.match(pill, />Paid</);
  assert.match(render(h(Taka, { value: "1250.50" })), /৳1,250\.50/);
  assert.match(render(h(Taka, { value: "-20", signed: true })), /−৳20/);
  const list = render(h(BreakdownList, { breakdown: BREAKDOWN }));
  assert.match(list, /Crop subtotal/);
  assert.match(list, /৳12,635/);
  assert.doesNotMatch(list, /Delivery fee/);
});

test("the buyer's section shows what is due and links to the checkout", () => {
  const html = render(h(OrderPaymentView, { data: orderPayment(), onChange: noop, refresh: noop }));
  assert.match(html, /Payment due/);
  assert.match(html, /href="\/orders\/o1000000-0000-4000-8000-000000000001\/checkout"/);
  assert.match(html, /৳12,635/);
  assert.match(html, /All my payments/);
});

test("the buyer sees the COD delivery code; the farmer never does", () => {
  const cod = { collection_id: "c1", status: "pending" as const, amount_expected: "12655.00", amount_collected: null, delivery_code: "482913", collector: "driver" as const, locked: false, collected_at: null, reconciled_at: null, failure_reason: null };
  const buyer = render(h(OrderPaymentView, { data: orderPayment({ state: "cod", cod }), onChange: noop, refresh: noop }));
  assert.match(buyer, /482913/);
  assert.match(buyer, /in cash to the driver/);
  const farmer = render(h(OrderPaymentView, { data: orderPayment({ my_role: "farmer", state: "cod", cod: { ...cod, delivery_code: null } }), onChange: noop, refresh: noop }));
  assert.doesNotMatch(farmer, /482913/);
  assert.match(farmer, /The buyer pays in cash on delivery/);
  assert.doesNotMatch(farmer, /checkout/);
});

test("a paid order shows receipt and refund actions only when the server allows them", () => {
  const paid = orderPayment({ state: "paid", paid: "12635.00", due: "0.00", payments: [payment()], can_confirm_receipt: true, can_request_refund: true });
  const html = render(h(OrderPaymentView, { data: paid, onChange: noop, refresh: noop }));
  assert.match(html, /I received my order/);
  assert.match(html, /Request a refund/);
  assert.match(html, /TRX123ABC/);
  assert.doesNotMatch(html, /\/checkout/);
  const none = render(h(OrderPaymentView, { data: { ...paid, can_confirm_receipt: false, can_request_refund: false }, onChange: noop, refresh: noop }));
  assert.doesNotMatch(none, /I received my order|Request a refund/);
});

test("an open group deal blocks payment with a clear note", () => {
  const html = render(
    h(OrderPaymentView, {
      data: orderPayment({ group_deal_open: true, options: { bkash: false, bkash_reason: "x", cod: false, cod_reason: "x", bkash_amount: "0", cod_amount: "0" } }),
      onChange: noop,
      refresh: noop,
    }),
  );
  assert.match(html, /You can pay once the group deal closes/);
  assert.doesNotMatch(html, /\/checkout/);
});

test("the COD card asks for the amount and the code, and locks after too many wrong codes", () => {
  const open = render(h(CodCollectCard, { task: codTask({ attempts_left: 3 }), onChange: noop }));
  assert.match(open, /Confirm cash received/);
  assert.match(open, /Delivery code/);
  assert.match(open, /inputMode="numeric"/);
  assert.match(open, /Attempts left/);
  assert.match(open, /৳12,655/);
  const locked = render(h(CodCollectCard, { task: codTask({ locked: true, attempts_left: 0 }), onChange: noop }));
  assert.match(locked, /Collection is locked/);
  assert.doesNotMatch(locked, /Confirm cash received/);
  const early = render(h(CodCollectCard, { task: codTask({ can_collect: false }), onChange: noop }));
  assert.match(early, /once the delivery is under way/);
  const done = render(h(CodCollectCard, { task: codTask({ status: "collected", amount_collected: "12655.00", remittance_due: "11000.00" }), onChange: noop }));
  assert.match(done, /Hand over to Biponi/);
});

test("payment screens render in Bangla", () => {
  const html = renderBn(h(OrderPaymentView, { data: orderPayment(), onChange: noop, refresh: noop }));
  assert.match(html, /পেমেন্ট বাকি/);
  assert.match(html, /ফসলের মোট দাম/); // "Crop subtotal" (17 Dec breakdown labels)
  assert.doesNotMatch(html, />Payment due</);
  const cod = renderBn(h(CodCollectCard, { task: codTask(), onChange: noop }));
  assert.match(cod, /নগদ পাওয়া নিশ্চিত করুন/);
});

test("every payment label, message and notification title has a Bangla translation", () => {
  const strings = [
    ...Object.values(fmt.PAYMENT_METHOD_LABEL),
    ...["initiated", "verifying", "paid", "failed", "cancelled", "expired", "cod_pending", "cash_collected", "cod_failed", "cod_cancelled"].map((s) => fmt.paymentStatusInfo(s).label),
    ...["unpaid", "pending", "partially_paid", "paid", "cod", "refunded", "not_applicable"].map((s) => fmt.orderPaymentStateInfo(s).label),
    ...["requested", "approved", "processing", "completed", "rejected", "failed"].map((s) => fmt.refundStatusInfo(s).label),
    ...["requested", "approved", "completed", "rejected", "failed", "cancelled"].map((s) => fmt.payoutStatusInfo(s).label),
    "Payment successful",
    "Payment received for your order",
    "Collect cash on delivery",
    "Earnings now available",
    "Withdrawal sent",
    "Refund completed",
    "Biponi never asks for your bKash PIN or OTP. You enter them only on bKash's own page.",
    "This order belongs to a group deal that is still open. Pay once the group closes.",
    "Wallet",
    "Finance",
    "Earnings & wallet",
  ];
  for (const s of strings) assert.doesNotMatch(translate(s, "bn"), /[A-Za-z]{3,}/, s);
});

// ---------------------------------------------------------------------------
// navigation, routes and notifications
// ---------------------------------------------------------------------------
test("wallet, payments and finance are in each role's menu without changing the bottom bars", () => {
  // origin/main's menus put these pages in sections with sub-tabs, so look at every link a role
  // can tap (sections and their sub-tabs), and at which section lights up on each page.
  const links = (role: string) =>
    nav.allItems(nav.navFor(role)!).flatMap((i) => [i.to, ...(i.subItems ?? []).map((s) => s.to)]);
  assert.ok(links("farmer").includes("/wallet"));
  assert.ok(links("driver").includes("/wallet"));
  assert.ok(links("buyer").includes("/payments"));
  assert.ok(links("admin").includes("/admin/finance"));
  assert.ok(!links("buyer").includes("/wallet"));
  // Farmers: one "Finance & Agricultural Supplies" entry (Wallet, Baki and BRAC tabs), also a bottom tab.
  assert.deepEqual(nav.navFor("farmer")!.bottom, ["home", "sell", "orders", "finance"]);
  assert.equal(nav.activeItemId(nav.navFor("farmer")!, "/wallet", ""), "finance");
  assert.equal(nav.activeItemId(nav.navFor("driver")!, "/wallet", ""), "earnings");
  assert.equal(nav.activeItemId(nav.navFor("farmer")!, "/baki", ""), "finance");
  // Buyers: payments and Baki are under "Savings & Financing" › Wallet.
  assert.equal(nav.activeItemId(nav.navFor("buyer")!, "/payments", ""), "finance");
  assert.equal(nav.activeItemId(nav.navFor("buyer")!, "/baki", ""), "finance");
  assert.equal(nav.activeItemId(nav.navFor("admin")!, "/admin/finance", "?tab=payouts"), "finance");
});

test("payment pages are routed behind the right guards and loaded on demand", () => {
  const app = read("../src/App.tsx");
  assert.match(app, /<Route element=\{<TradeAccess \/>\}>[\s\S]*path="\/orders\/:orderId\/checkout"[\s\S]*path="\/payments\/bkash\/return"[\s\S]*path="\/payments"/);
  assert.match(app, /<Route element=\{<EarnerAccess \/>\}>\s*<Route\s+path="\/wallet"/);
  assert.match(app, /<Route element=\{<AdminAccess \/>\}>[\s\S]*path="\/admin\/finance"/);
  for (const page of ["CheckoutPage", "BkashReturnPage", "PaymentsPage", "WalletPage", "AdminFinancePage"])
    assert.match(app, new RegExp(`const ${page} = lazy\\(`));
});

test("payment notifications open the right page for each role", () => {
  assert.equal(notificationTarget({ ref_type: "order", ref_id: "o1" }), null); // unchanged without a role
  assert.equal(notificationTarget({ ref_type: "order", ref_id: "o1" }, "buyer"), "/orders/o1");
  assert.equal(notificationTarget({ ref_type: "order", ref_id: "o1" }, "driver"), null);
  assert.equal(notificationTarget({ ref_type: "wallet", ref_id: "o1" }, "farmer"), "/wallet");
  assert.equal(notificationTarget({ ref_type: "payout", ref_id: "w1" }, "driver"), "/wallet?tab=withdrawals");
  assert.equal(notificationTarget({ ref_type: "payout", ref_id: "w1" }, "admin"), "/admin/finance?tab=payouts");
  assert.equal(notificationTarget({ ref_type: "payout_account", ref_id: "u1" }, "admin"), "/admin/finance?tab=accounts");
  assert.equal(notificationTarget({ ref_type: "cod", ref_id: "c1" }, "admin"), "/admin/finance?tab=cod");
  assert.equal(notificationTarget({ ref_type: "refund", ref_id: "r1" }, "buyer"), null);
  assert.equal(notificationTarget({ ref_type: "transport_job", ref_id: "j1" }, "buyer"), "/transport/j1");
});
