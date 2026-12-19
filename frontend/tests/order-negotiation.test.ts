// Order and negotiation integration (client side): one negotiation screen, one listing route
// shared by buyers (trade actions) and farmers (their own listing's summary).
// Run with `npm test`. Components render with renderToStaticMarkup (no browser, no network:
// pages show their loading state).
import "./support/tsx-hooks.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { createElement as h, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import type { AuthContextValue } from "../src/hooks/use-auth.ts";
import type { ApiUser } from "../src/lib/api.ts";
import type { FarmerListingSummary } from "../src/lib/trade-types.ts";

const fx = await import("../src/lib/trade-fixtures.ts");
const { translate } = await import("../src/lib/language.ts");
const { AuthContext } = await import("../src/hooks/use-auth.ts");
const { LanguageProvider } = await import("../src/components/language-context.tsx");
const { MarketProvider } = await import("../src/components/guard/market-context.tsx");
const { ThreadView } = await import("../src/components/trade/ThreadView.tsx");
const { ListingDetailPage } = await import("../src/pages/ListingDetailPage.tsx");

const LISTING = fx.fixtureListing.listing_id;
const noop = () => {};
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const render = (element: ReactElement) =>
  renderToStaticMarkup(h(MemoryRouter, null, h(LanguageProvider, null, element)));

function renderListingPage(role: "buyer" | "farmer") {
  const user = { user_id: "u-1", role, full_name: "Test User", union_id: null } as unknown as ApiUser;
  const auth: AuthContextValue = {
    state: { status: "authenticated", user, profile: null },
    applyAccount: noop,
    retry: noop,
    logout: async () => {},
  };
  return renderToStaticMarkup(
    h(
      MemoryRouter,
      { initialEntries: [`/listings/${LISTING}`] },
      h(
        AuthContext.Provider,
        { value: auth },
        h(
          LanguageProvider,
          null,
          h(
            MarketProvider,
            { account: { id: "u-1", name: "Test User", role, location: "Bogura" } },
            h(Routes, null, h(Route, { path: "/listings/:listingId", element: h(ListingDetailPage) })),
          ),
        ),
      ),
    ),
  );
}

// ---------------------------------------------------------------------------
// routes: one screen per record, shared by both roles
// ---------------------------------------------------------------------------
test("each trade route is declared once and the listing route is shared by buyers and farmers", () => {
  const app = read("../src/App.tsx");
  for (const path of ["/negotiations/:threadId", "/listings/:listingId", "/orders/:orderId", "/transport/:jobId"]) {
    assert.equal(app.split(`path="${path}"`).length - 1, 1, path);
  }
  const tradeGroup = app.slice(app.indexOf("<Route element={<TradeAccess />}>"));
  const groupEnd = tradeGroup.indexOf("</Route>\n") === -1 ? tradeGroup.indexOf("</Route>\r\n") : tradeGroup.indexOf("</Route>\n");
  const group = tradeGroup.slice(0, groupEnd);
  // origin/main formats long routes over several lines: allow any whitespace between attributes.
  assert.match(group, /path="\/listings\/:listingId"\s+element=\{<ListingDetailPage \/>\}/);
  assert.match(group, /path="\/negotiations\/:threadId"\s+element=\{<NegotiationPage \/>\}/);
  assert.doesNotMatch(app, /NegotiationDetail(s)?Page/);
});

test("the duplicate thread-based negotiation client is not part of the app", () => {
  assert.equal(existsSync(new URL("../src/api/negotiationApi.ts", import.meta.url)), false);
  assert.equal(existsSync(new URL("../src/pages/NegotiationDetailsPage.tsx", import.meta.url)), false);
  const sources: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.(ts|tsx)$/.test(name)) sources.push(readFileSync(path, "utf8"));
    }
  };
  walk(new URL("../src", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
  assert.ok(sources.length > 50);
  for (const source of sources) {
    assert.doesNotMatch(source, /\/api\/negotiations\/threads|\/api\/negotiations\/offers|negotiationApi/);
    assert.doesNotMatch(source, /["'`]\/api\/order["'`/]/);
  }
});

test("the farmer summary is read from the owner-only endpoint", () => {
  const api = read("../src/lib/trade-api.ts");
  assert.match(api, /listingSummary: \(listingId: string, signal\?: AbortSignal\) =>\s*apiRequest<FarmerListingSummary>\(`\/api\/listings\/\$\{id\(listingId\)\}\/summary`/);
  const summary: FarmerListingSummary = {
    listing_id: LISTING,
    listing: fx.fixtureListing,
    total_earned_bdt: "7200.00",
    orders_count: 4,
    negotiations_count: 1,
    open_negotiations_count: 0,
  };
  assert.equal(summary.listing.listing_id, LISTING);
});

// ---------------------------------------------------------------------------
// the listing page: buyer actions vs the farmer's own summary
// ---------------------------------------------------------------------------
test("buyers get the marketplace listing page; farmers get their listing summary", () => {
  const buyer = renderListingPage("buyer");
  assert.match(buyer, /Back to marketplace/);
  assert.doesNotMatch(buyer, /My crop post details|Back to my crop posts/);

  // origin/main renamed the farmer's page "My crop post details" (it was "Listing summary").
  const farmer = renderListingPage("farmer");
  assert.match(farmer, /My crop post details/);
  assert.match(farmer, /href="\/listings"[^>]*>[\s\S]*?Back to my crop posts/);
  assert.doesNotMatch(farmer, /Back to marketplace/);
});

// ---------------------------------------------------------------------------
// navigation from a negotiation
// ---------------------------------------------------------------------------
test("a farmer's negotiation links to their listing summary; a buyer's to the listing", () => {
  const farmer = render(h(ThreadView, { thread: fx.fixtureThreadFarmer, onChange: noop }));
  assert.match(farmer, new RegExp(`href="/listings/${LISTING}"[^>]*>[\\s\\S]*?Listing summary`));
  assert.doesNotMatch(farmer, /View listing/);

  const buyer = render(h(ThreadView, { thread: fx.fixtureThreadBuyer, onChange: noop }));
  assert.match(buyer, new RegExp(`href="/listings/${LISTING}"[^>]*>[\\s\\S]*?View listing`));
  assert.doesNotMatch(buyer, /Listing summary/);

  const agreed = render(h(ThreadView, { thread: fx.fixtureThreadAgreed, onChange: noop }));
  assert.match(agreed, new RegExp(`href="/orders/${fx.fixtureThreadAgreed.order_id}"`));
});

// ---------------------------------------------------------------------------
// Bangla
// ---------------------------------------------------------------------------
test("the summary's text is translated and existing translations keep their wording", () => {
  for (const [en, bn] of [
    ["Listing summary", "পোস্টের সারসংক্ষেপ"],
    ["Listing performance summary", "পোস্টের কার্যকারিতা সারসংক্ষেপ"],
    ["Total earned", "মোট আয়"],
    ["Back to my listings", "আমার পোস্টগুলোতে ফিরুন"],
    ["From delivered and completed orders", "ডেলিভারি হওয়া ও সম্পন্ন অর্ডার থেকে"],
    ["No buyer has negotiated on this listing yet.", "এই পোস্টে এখনও কোনো ক্রেতা দরকষাকষি করেননি।"],
  ]) {
    assert.equal(translate(en, "bn"), bn, en);
  }
  // keys the incoming branch also defined keep the wording the rest of the app uses
  assert.equal(translate("Orders", "bn"), "অর্ডার");
  assert.equal(translate("Listing", "bn"), "টি পোস্ট");
  assert.equal(translate("Offer rejected.", "bn"), "প্রস্তাব প্রত্যাখ্যান করা হয়েছে।");
  assert.equal(translate("Price per kg (৳)", "bn"), "প্রতি কেজির দাম (৳)");
});
