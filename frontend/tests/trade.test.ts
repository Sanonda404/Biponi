// Milestone 3 trade screens: pure helpers, translations and server-rendered components.
// Run with `npm test`. Components render with renderToStaticMarkup (no browser), so this
// checks what each permission set and state shows, not clicks; see the manual test list.
import "./support/tsx-hooks.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement as h, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";

const fmt = await import("../src/lib/trade-format.ts");
const fx = await import("../src/lib/trade-fixtures.ts");
const { TRADE_LIMITS } = await import("../src/lib/trade-types.ts");
const { translate } = await import("../src/lib/language.ts");
const { LanguageProvider } = await import("../src/components/language-context.tsx");
const { ThreadView } = await import("../src/components/trade/ThreadView.tsx");
const { OfferCard, OfferHistory } = await import("../src/components/trade/OfferCard.tsx");
const { OfferForm } = await import("../src/components/trade/OfferForm.tsx");
const { OrderSummary, OrderStatusTrack } = await import("../src/components/trade/OrderSummary.tsx");
const { SampleCard } = await import("../src/components/trade/SampleCard.tsx");
const { TradeSummaryStrip } = await import("../src/components/trade/TradeSummaryStrip.tsx");
const { ThreadListItem, OrderListItem } = await import("../src/components/trade/TradeListItems.tsx");
const { MessageItem } = await import("../src/components/trade/ChatPanel.tsx");
const { ExpiryIndicator, TradeStatusBadge } = await import("../src/components/trade/TradeBits.tsx");
const { ListingActivityNotes } = await import("../src/components/buyer/BuyerTradeActions.tsx");

const render = (element: ReactElement) =>
  renderToStaticMarkup(h(MemoryRouter, null, h(LanguageProvider, null, element)));
const noop = () => {};
const asyncNoop = async () => {};
/** Visible button labels, in order. */
const buttons = (html: string) =>
  [...html.matchAll(/<button[^>]*>([\s\S]*?)<\/button>/g)].map((m) => m[1].replace(/<[^>]+>/g, "").trim()).filter(Boolean);

const today = "2026-12-13";
const goodOffer = { price: "24.5", quantity: "500", deliveryDate: "", terms: "", message: "" };

// ---------------------------------------------------------------------------
// money and validation (the server checks the same rules again)
// ---------------------------------------------------------------------------
test("money is exact in hundredths and rounds half up like the server", () => {
  assert.equal(fmt.toHundredths("24.5"), 2450n);
  assert.equal(fmt.toHundredths("0.01"), 1n);
  assert.equal(fmt.toHundredths("1.234"), null);
  assert.equal(fmt.toHundredths("-1"), null);
  assert.equal(fmt.toHundredths("1e3"), null);
  assert.equal(fmt.fromHundredths(123456n), "1234.56");
  assert.equal(fmt.fromHundredths(5n), "0.05");
  assert.equal(fmt.totalPreview("24.50", "500"), "12250.00");
  assert.equal(fmt.totalPreview("0.01", "0.5"), "0.01"); // 0.005 rounds half up
  assert.equal(fmt.totalPreview("0.1", "0.2"), "0.02"); // no binary float error
  assert.equal(fmt.totalPreview("abc", "1"), null);
});

test("offer validation accepts good terms and normalises them for the API", () => {
  const result = fmt.validateOfferTerms({ ...goodOffer, terms: "  Pickup  ", message: " Hello " }, { availableKg: "1500.00", today });
  assert.deepEqual(result, {
    ok: true,
    value: { price_per_kg: "24.50", quantity_kg: "500.00", delivery_date: null, delivery_terms: "Pickup", message: "Hello" },
  });
});

test("offer validation names the field and the reason for each bad input", () => {
  const check = (form: Partial<typeof goodOffer>, field: string, message: string, availableKg = "1500.00") => {
    const result = fmt.validateOfferTerms({ ...goodOffer, ...form }, { availableKg, today });
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.field, field);
      assert.equal(result.message, message);
    }
  };
  check({ price: "" }, "price", "Enter a price with at most two decimal places.");
  check({ price: "24.555" }, "price", "Enter a price with at most two decimal places.");
  check({ price: "0" }, "price", "The price must be between ৳0.01 and ৳10,00,000 per kg.");
  check({ price: "1000000.01" }, "price", "The price must be between ৳0.01 and ৳10,00,000 per kg.");
  check({ quantity: "0.99" }, "quantity", "The quantity must be at least 1 kg.");
  check({ quantity: "1500.01" }, "quantity", "You cannot ask for more than is available.");
  check({ price: "1000000", quantity: "99999999" }, "quantity", "The total amount is too large.", "99999999");
  check({ deliveryDate: "2026-12-12" }, "deliveryDate", "Choose a delivery date between today and 90 days from now.");
  check({ deliveryDate: fmt.addDays(today, 91) }, "deliveryDate", "Choose a delivery date between today and 90 days from now.");
  check({ terms: "x".repeat(501) }, "terms", "Delivery terms can be at most 500 characters.");
  check({ message: "x".repeat(1001) }, "message", "Messages can be at most 1000 characters.");
  // limits are inclusive
  assert.equal(fmt.validateOfferTerms({ ...goodOffer, quantity: "1500" }, { availableKg: "1500.00", today }).ok, true);
  assert.equal(fmt.validateOfferTerms({ ...goodOffer, deliveryDate: fmt.addDays(today, 90) }, { availableKg: "1500", today }).ok, true);
  assert.equal(fmt.validateOfferTerms({ ...goodOffer, deliveryDate: today }, { availableKg: "1500", today }).ok, true);
});

test("a counteroffer sends only the terms and the offer it answers", () => {
  const result = fmt.validateCounterOffer(
    { ...goodOffer, message: "ignored" },
    { availableKg: "1500", today, parentOfferId: fx.fixtureFarmerCounter.offer_id },
  );
  assert.ok(result.ok);
  if (result.ok) {
    assert.equal(result.value.parent_offer_id, fx.fixtureFarmerCounter.offer_id);
    assert.equal("message" in result.value, false);
  }
});

test("sample, cancel-reason and message validation", () => {
  assert.deepEqual(fmt.validateSample({ quantity: "2", note: "" }, "1500"), { ok: true, value: { quantity_kg: "2.00", note: null } });
  assert.equal(fmt.validateSample({ quantity: "0.09", note: "" }, "1500").ok, false);
  assert.equal(fmt.validateSample({ quantity: "5.01", note: "" }, "1500").ok, false);
  assert.equal(fmt.validateSample({ quantity: "0.10", note: "" }, "1500").ok, true);
  assert.equal(fmt.validateSample({ quantity: "5", note: "" }, "1500").ok, true);
  assert.equal(fmt.validateSample({ quantity: "2", note: "" }, "1.5").ok, false);
  assert.equal(fmt.validateSample({ quantity: "2", note: "x".repeat(501) }, "1500").ok, false);
  assert.deepEqual(fmt.validateCancelReason("  Rain  "), { ok: true, value: "Rain" });
  assert.equal(fmt.validateCancelReason("ab").ok, false);
  assert.equal(fmt.validateCancelReason("  ab   ").ok, false);
  assert.equal(fmt.validateCancelReason("x".repeat(501)).ok, false);
  assert.equal(fmt.validateMessage("   ").ok, false);
  assert.equal(fmt.validateMessage("x".repeat(1001)).ok, false);
  assert.deepEqual(fmt.validateMessage(" hi "), { ok: true, value: "hi" });
});

test("front-end limits match the backend constants", () => {
  assert.equal(TRADE_LIMITS.maxDeliveryDays, 90);
  assert.equal(TRADE_LIMITS.minOfferKg, 1);
  assert.equal(TRADE_LIMITS.minSampleKg, 0.1);
  assert.equal(TRADE_LIMITS.maxPrice, 1_000_000);
  assert.equal(TRADE_LIMITS.terms, 500);
  assert.equal(TRADE_LIMITS.message, 1000);
  assert.equal(TRADE_LIMITS.reason, 500);
  assert.equal(TRADE_LIMITS.minCancelReason, 3);
  assert.equal(TRADE_LIMITS.note, 500);
});

// ---------------------------------------------------------------------------
// time, events, lists
// ---------------------------------------------------------------------------
test("expiry labels count down and flag the last hours", () => {
  const now = new Date("2026-12-13T00:00:00Z");
  const at = (minutes: number) => new Date(now.getTime() + minutes * 60_000).toISOString();
  assert.equal(fmt.timeLeft(null, now), null);
  assert.equal(fmt.timeLeft("not a date", now), null);
  assert.deepEqual(fmt.timeLeft(at(0), now), { label: "Expired", expired: true, urgent: false });
  assert.deepEqual(fmt.timeLeft(at(1), now), { label: "Expires in 1 minute", expired: false, urgent: true });
  assert.deepEqual(fmt.timeLeft(at(45), now), { label: "Expires in 45 minutes", expired: false, urgent: true });
  assert.deepEqual(fmt.timeLeft(at(60), now), { label: "Expires in 1 hour", expired: false, urgent: true });
  assert.deepEqual(fmt.timeLeft(at(5 * 60 + 59), now), { label: "Expires in 5 hours", expired: false, urgent: true });
  assert.deepEqual(fmt.timeLeft(at(47 * 60), now), { label: "Expires in 47 hours", expired: false, urgent: false });
});

test("dates are shown in Bangladesh time", () => {
  assert.equal(fmt.formatDateTime("2026-12-12T21:30:00Z"), "13 Dec 2026, 03:30");
  assert.equal(fmt.dhakaToday(new Date("2026-12-12T18:30:00Z")), "2026-12-13");
  assert.equal(fmt.dhakaToday(new Date("2026-12-12T17:59:00Z")), "2026-12-12");
  assert.equal(fmt.addDays("2026-12-31", 1), "2027-01-01");
});

test("event text depends on who did it and who is reading", () => {
  const e = (kind: string, by: "buyer" | "farmer" | null) => ({ kind, by, reason: null, order_id: null }) as never;
  assert.equal(fmt.eventText(e("offer_countered", "farmer"), "buyer"), "The farmer sent a counteroffer");
  assert.equal(fmt.eventText(e("offer_countered", "farmer"), "farmer"), "You sent a counteroffer");
  assert.equal(fmt.eventText(e("order_cancelled", "buyer"), "farmer"), "The buyer cancelled the order");
  assert.equal(fmt.eventText(e("listing_cancelled", "farmer"), "buyer"), "The farmer cancelled this listing. The negotiation was closed.");
  assert.equal(fmt.eventText(e("offer_expired", null), "buyer"), "An offer expired");
  assert.equal(fmt.eventText(e("something_new", "buyer"), "buyer"), "Negotiation updated");
});

test("list filters come from the URL and ignore anything unexpected", () => {
  const statuses = fmt.ORDER_FILTERS.map((f) => f.value);
  assert.deepEqual(fmt.listParams(new URLSearchParams("status=cancelled&page=3"), statuses, null), { status: "cancelled", page: 3 });
  assert.deepEqual(fmt.listParams(new URLSearchParams("status=hacked&page=-1"), statuses, null), { status: null, page: 1 });
  assert.deepEqual(fmt.listParams(new URLSearchParams("page=2.5"), statuses, null), { status: null, page: 1 });
  const tabs = fmt.THREAD_TABS.map((tab) => tab.value);
  assert.deepEqual(fmt.listParams(new URLSearchParams(""), tabs, "open"), { status: "open", page: 1 });
  assert.equal(fmt.listSearch(null, 1).toString(), "status=all");
  assert.equal(fmt.listSearch("open", 2).toString(), "status=open&page=2");
  assert.equal(fmt.badgeCount(0), null);
  assert.equal(fmt.badgeCount(4), "4");
  assert.equal(fmt.badgeCount(12), "9+");
});

test("every status has a label", () => {
  const all = {
    offer: ["pending", "accepted", "rejected", "countered", "expired", "withdrawn", "cancelled"],
    thread: ["open", "agreed", "closed", "expired"],
    order: ["confirmed", "awaiting_driver", "in_transit", "delivered", "completed", "cancelled", "disputed"],
    sample: ["requested", "approved", "shipped", "delivered", "rejected", "cancelled"],
  } as const;
  for (const [kind, statuses] of Object.entries(all))
    for (const status of statuses) {
      const info = fmt.statusInfo(kind as never, status);
      assert.ok(info.label && info.label !== status, `${kind}:${status}`);
    }
});

// ---------------------------------------------------------------------------
// Bangla
// ---------------------------------------------------------------------------
test("trade text is translated to Bangla, including counted labels and server errors", () => {
  assert.equal(translate("Accept", "bn"), "গ্রহণ করুন");
  assert.equal(translate("The farmer sent a counteroffer", "bn"), "কৃষক পাল্টা প্রস্তাব পাঠিয়েছেন");
  assert.equal(translate("Expires in 12 hours", "bn"), "মেয়াদ শেষ হতে বাকি ১২ ঘণ্টা");
  assert.equal(translate("Expires in 45 minutes", "bn"), "মেয়াদ শেষ হতে বাকি ৪৫ মিনিট");
  assert.equal(translate("Only 120.50 kg is still available.", "bn"), "মাত্র ১২০.৫০ কেজি এখনও মজুদ আছে।");
  assert.equal(translate("This order can no longer be cancelled.", "bn"), "এই অর্ডার আর বাতিল করা যাবে না।");
  for (const s of ["pending", "withdrawn", "cancelled", "agreed", "awaiting_driver"]) {
    const kind = s === "agreed" ? "thread" : s === "awaiting_driver" ? "order" : "offer";
    const label = fmt.statusInfo(kind, s).label;
    assert.notEqual(translate(label, "bn"), label, label);
  }
});

// ---------------------------------------------------------------------------
// components: what each permission set shows
// ---------------------------------------------------------------------------
test("buyer facing the farmer's counteroffer sees accept, counter, reject and end", () => {
  const html = render(h(ThreadView, { thread: fx.fixtureThreadBuyer, onChange: noop }));
  const labels = buttons(html);
  for (const label of ["Accept", "Counteroffer", "Reject", "End negotiation"]) assert.ok(labels.includes(label), label);
  assert.ok(!labels.includes("Withdraw"));
  assert.match(html, /Farmer&#x27;s offer/);
  assert.match(html, /Offer history/);
  assert.match(html, /Rahima Khatun/);
});

test("the farmer who made the pending offer can only withdraw it or end the negotiation", () => {
  const labels = buttons(render(h(ThreadView, { thread: fx.fixtureThreadFarmer, onChange: noop })));
  assert.ok(labels.includes("Withdraw"));
  assert.ok(labels.includes("End negotiation"));
  for (const label of ["Accept", "Counteroffer", "Reject"]) assert.ok(!labels.includes(label), label);
});

test("an agreed negotiation shows no offer actions and links to the order", () => {
  const html = render(h(ThreadView, { thread: fx.fixtureThreadAgreed, onChange: noop }));
  const labels = buttons(html);
  for (const label of ["Accept", "Counteroffer", "Reject", "Withdraw", "End negotiation", "Make a new offer"])
    assert.ok(!labels.includes(label), label);
  assert.match(html, new RegExp(`href="/orders/${fx.fixtureOrder.order_id}"`));
});

test("with no pending offer either side may make a new one when allowed", () => {
  const thread = {
    ...fx.fixtureThreadBuyer,
    latest_offer: { ...fx.fixtureFarmerCounter, status: "rejected" as const },
    pending_offer_id: null,
    permissions: { ...fx.fixtureThreadBuyer.permissions, can_accept: false, can_reject: false },
  };
  const html = render(h(ThreadView, { thread, onChange: noop }));
  assert.match(html, /There is no offer waiting/);
  assert.ok(buttons(html).includes("Make a new offer"));
});

test("a closed negotiation is read-only", () => {
  const thread = {
    ...fx.fixtureThreadBuyer,
    status: "closed" as const,
    latest_offer: { ...fx.fixtureFarmerCounter, status: "cancelled" as const },
    pending_offer_id: null,
    permissions: { can_make_offer: false, can_accept: false, can_reject: false, can_withdraw: false, can_close: false, can_message: false },
  };
  const labels = buttons(render(h(ThreadView, { thread, onChange: noop })));
  for (const label of ["Accept", "Counteroffer", "Reject", "Withdraw", "End negotiation", "Make a new offer", "Send"])
    assert.ok(!labels.includes(label), label);
});

test("offer cards say whose offer it is and show the agreed terms", () => {
  const mine = render(h(OfferCard, { offer: fx.fixtureBuyerOffer, myRole: "buyer" }));
  assert.match(mine, /Your offer/);
  const theirs = render(h(OfferCard, { offer: fx.fixtureFarmerCounter, myRole: "buyer", isLatest: true }));
  assert.match(theirs, /Farmer&#x27;s offer/);
  assert.match(theirs, /counteroffer/);
  assert.match(theirs, /12,250/);
  const history = render(h(OfferHistory, { offers: [fx.fixtureBuyerOffer, fx.fixtureFarmerCounter], myRole: "farmer" }));
  assert.match(history, /Buyer&#x27;s offer/);
  assert.match(history, /Your offer/);
});

test("expiry indicator shows time left, urgency and expiry", () => {
  const now = new Date("2026-12-14T03:00:00Z");
  assert.match(render(h(ExpiryIndicator, { expiresAt: "2026-12-14T05:05:00Z", now })), /Expires in 2 hours/);
  assert.match(render(h(ExpiryIndicator, { expiresAt: "2026-12-14T02:00:00Z", now })), /Expired/);
  assert.equal(render(h(ExpiryIndicator, { expiresAt: null, now })), "");
});

test("offer form: start mode has a message field, counter mode does not", () => {
  const initial = { price: "25.00", quantity: "", deliveryDate: "", terms: "" };
  const start = render(h(OfferForm, { mode: "start", availableKg: "1500.00", initial, submitLabel: "Send offer", onSubmit: asyncNoop }));
  assert.match(start, /Message to the farmer/);
  assert.match(start, /Price per kg/);
  assert.match(start, /Quantity \(kg\)/);
  assert.match(start, /Delivery date/);
  assert.ok(buttons(start).includes("Send offer"));
  const counter = render(
    h(OfferForm, { mode: "counter", availableKg: "1500.00", initial, submitLabel: "Send counteroffer", onSubmit: asyncNoop, onCancel: noop }),
  );
  assert.doesNotMatch(counter, /Message to the farmer/);
  assert.ok(buttons(counter).includes("Send counteroffer"));
  assert.ok(buttons(counter).includes("Cancel"));
});

test("order summary: cancel only when the server allows it; cancellation details shown", () => {
  const open = render(h(OrderSummary, { order: fx.fixtureOrder, onChange: noop }));
  assert.ok(buttons(open).includes("Cancel order"));
  assert.match(open, /12,250/);
  assert.match(open, /Dhanmondi/);
  assert.match(open, new RegExp(`href="/negotiations/${fx.fixtureOrder.thread_id}"`));
  const closed = render(h(OrderSummary, { order: fx.fixtureOrderCancelled, onChange: noop }));
  assert.ok(!buttons(closed).includes("Cancel order"));
  assert.match(closed, /Order cancelled/);
  assert.match(closed, /Crop damaged by rain/);
  const later = render(h(OrderSummary, { order: { ...fx.fixtureOrder, status: "in_transit", permissions: { can_cancel: false } }, onChange: noop }));
  assert.ok(!buttons(later).includes("Cancel order"));
  assert.match(render(h(OrderStatusTrack, { order: fx.fixtureOrder })), /Order progress/);
});

test("sample card: the buyer waits, the farmer can approve or reject", () => {
  const buyer = render(h(SampleCard, { sample: fx.fixtureSampleBuyer, onChange: noop }));
  assert.match(buyer, /For a quality check/);
  assert.deepEqual(buttons(buyer).filter((b) => b === "Approve" || b === "Reject"), []);
  const farmer = render(h(SampleCard, { sample: fx.fixtureSampleFarmer, onChange: noop }));
  assert.ok(buttons(farmer).includes("Approve"));
  assert.ok(buttons(farmer).includes("Reject"));
  const closed = render(h(SampleCard, { sample: { ...fx.fixtureSampleBuyer, status: "cancelled" }, onChange: noop }));
  assert.match(closed, /Closed because the listing was cancelled/);
});

test("trade summary strip: loading, error and the right links for each role", () => {
  assert.match(render(h(TradeSummaryStrip, { state: { status: "loading" }, role: "buyer" })), /role="status"/);
  assert.equal(render(h(TradeSummaryStrip, { state: { status: "error", error: new Error("x") }, role: "buyer" })), "");
  const buyer = render(h(TradeSummaryStrip, { state: { status: "success", data: fx.fixtureSummaryBuyer }, role: "buyer" }));
  assert.match(buyer, /href="\/negotiations\?status=open"/);
  assert.match(buyer, /href="\/orders"/);
  assert.match(buyer, /Active orders/);
  const farmer = render(h(TradeSummaryStrip, { state: { status: "success", data: fx.fixtureSummaryFarmer }, role: "farmer" }));
  assert.match(farmer, /href="\/farmer\/negotiations\?status=open"/);
  assert.match(farmer, /href="\/farmer\/samples"/);
  assert.doesNotMatch(farmer, /href="\/orders"/);
});

test("list items show counterparty, status, unread count and link to the detail page", () => {
  const thread = render(h(ThreadListItem, { thread: fx.asThread(fx.fixtureThreadBuyer) }));
  assert.match(thread, new RegExp(`href="/negotiations/${fx.fixtureThreadBuyer.thread_id}"`));
  assert.match(thread, /Rahima Khatun/);
  assert.match(thread, /Waiting for your answer/);
  const order = render(h(OrderListItem, { order: fx.fixtureOrder }));
  assert.match(order, new RegExp(`href="/orders/${fx.fixtureOrder.order_id}"`));
  assert.match(order, /Confirmed/);
});

test("conversation: events read from the reader's side; texts are escaped", () => {
  const event = render(h(MessageItem, { message: fx.fixtureMessages[2], myRole: "buyer" }));
  assert.match(event, /The farmer sent a counteroffer/);
  const mine = render(h(MessageItem, { message: { ...fx.fixtureMessages[1], body: "<script>x</script>" }, myRole: "buyer" }));
  assert.doesNotMatch(mine, /<script>/);
  assert.match(mine, /&lt;script&gt;/);
});

test("listing activity notes: continue negotiation, outstanding sample and past orders", () => {
  const html = render(h(ListingActivityNotes, { activity: fx.fixtureActivity }));
  assert.match(html, /You are negotiating on this listing/);
  assert.match(html, new RegExp(`href="/negotiations/${fx.fixtureThreadBuyer.thread_id}"`));
  assert.match(html, /Sample requested/);
  assert.match(html, new RegExp(`href="/orders/${fx.fixtureOrder.order_id}"`));
  assert.equal(render(h(ListingActivityNotes, { activity: { open_thread_id: null, outstanding_sample: null, orders: [] } })), "");
});

test("status badges use readable labels", () => {
  assert.match(render(h(TradeStatusBadge, { kind: "offer", status: "withdrawn" })), /Withdrawn/);
  assert.match(render(h(TradeStatusBadge, { kind: "order", status: "awaiting_driver" })), /Awaiting driver/);
});
