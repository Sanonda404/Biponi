// Platform improvement pass (18 Dec 2026): sign-in routing per role, the district agent
// workspace, listing media for farmers and reviewers, the floating chat, the Top 5 measure
// picker, the My Posts status chips, partner (BRAC) links and the map resize hook.
import "./support/tsx-hooks.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement as h, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import type { PendingListingItem } from "../src/types/districtAgent.ts";
import type { Message, Thread } from "../src/lib/trade-types.ts";

const { LanguageProvider } = await import("../src/components/language-context.tsx");
const routing = await import("../src/lib/auth-routing.ts");
const nav = await import("../src/lib/nav-config.ts");
const chat = await import("../src/lib/chat-format.ts");
const external = await import("../src/lib/external-services.ts");
const reviewFormat = await import("../src/lib/listing-review-format.ts");
const agentFormat = await import("../src/lib/agent-format.ts");
const { notificationTarget } = await import("../src/lib/transport-format.ts");
const { translate } = await import("../src/lib/language.ts");
const { ExternalServicesCard } = await import("../src/components/external/ExternalServicesCard.tsx");
const { PendingListingReviewCard } = await import("../src/components/listing-review/ListingReview.tsx");
const { DistrictRanking } = await import("../src/components/intelligence/DistrictRanking.tsx");
const { ListingsFilterBar } = await import("../src/components/farmer/listings/ListingFiltersBar.tsx");
const { ListingItemCard } = await import("../src/components/farmer/listings/ListingItemCard.tsx");

const noop = () => {};
const render = (element: ReactElement) => renderToStaticMarkup(h(MemoryRouter, null, h(LanguageProvider, null, element)));
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

// ---------------------------------------------------------------------------
// Part 2: "Moderators only" after sign-in
// ---------------------------------------------------------------------------
test("sign-in: each account goes home, and only to a remembered page in its own workspace", () => {
  const farmer = { role: "farmer" };
  const admin = { role: "admin" };
  const agent = { role: "agent", agentActive: true };
  const pausedAgent = { role: "agent", agentActive: false };

  assert.equal(routing.homeFor(farmer), "/");
  assert.equal(routing.homeFor({ role: "buyer" }), "/");
  assert.equal(routing.homeFor({ role: "driver" }), "/");
  assert.equal(routing.homeFor(admin), "/admin");
  assert.equal(routing.homeFor(agent), "/agent");
  assert.equal(routing.homeFor(pausedAgent), "/");

  // The bug: an admin page left in the sign-in redirect greeted the next (non-admin) user.
  assert.equal(routing.returnPathFor("/admin/listings", farmer), "/");
  assert.equal(routing.returnPathFor("/admin", { role: "buyer" }), "/");
  assert.equal(routing.returnPathFor("/agent/farmers", farmer), "/");
  assert.equal(routing.returnPathFor("/admin/users", agent), "/agent");
  assert.equal(routing.returnPathFor("/orders/1", admin), "/admin");
  // Their own pages are kept (deep links still work after a session expires).
  assert.equal(routing.returnPathFor("/orders/1?tab=x", farmer), "/orders/1?tab=x");
  assert.equal(routing.returnPathFor("/admin/listings", admin), "/admin/listings");
  assert.equal(routing.returnPathFor("/agent/listings", agent), "/agent/listings");
  // Unsafe or missing values fall back to home, never off-site or back to /login.
  assert.equal(routing.returnPathFor("//evil.example", admin), "/admin");
  assert.equal(routing.returnPathFor("/login", agent), "/agent");
  assert.equal(routing.returnPathFor(undefined, farmer), "/");
  // "/adminx" is not the admin workspace.
  assert.equal(routing.returnPathFor("/adminx", farmer), "/adminx");

  assert.deepEqual(routing.routeAccount({ status: "loading" }), { role: null });
  assert.deepEqual(
    routing.routeAccount({ status: "authenticated", user: { role: "agent" }, agent: { is_active: true } }),
    { role: "agent", agentActive: true },
  );
});

test("sign-in: guards wait for the account and never send a signed-out person's page to the next user", () => {
  const guards = read("../src/components/guard/auth-guards.tsx");
  assert.match(guards, /returnPathFor\(/);
  assert.match(guards, /signedOut/);
  // The admin check stays: it is fixed at the source, not removed.
  assert.match(guards, /Moderators only/);
  const agentOnly = read("../src/components/guard/AgentsOnly.tsx");
  assert.match(agentOnly, /AgentAccess as AgentOnly/);
  const context = read("../src/components/guard/auth-context.tsx");
  assert.doesNotMatch(context, /console\.log\(['"]session/, "the session (with tokens) is never logged");
});

// ---------------------------------------------------------------------------
// Part 3: the district agent workspace
// ---------------------------------------------------------------------------
test("agents get the shared app shell with their own menu, badges and an activity page", () => {
  const agent = nav.navFor("agent")!;
  assert.ok(agent);
  const targets = nav.allItems(agent).map((item) => item.to);
  assert.deepEqual(targets, ["/agent", "/agent/farmers", "/agent/buyers", "/agent/samples", "/agent/listings", "/agent/messages", "/agent/activity"]);
  assert.equal(nav.bottomItems(agent).length, 4);
  assert.equal(nav.activeItemId(agent, "/agent/farmers", ""), "farmers");
  assert.equal(nav.activeItemId(agent, "/agent", ""), "dashboard");
  for (const role of ["farmer", "buyer", "driver", "admin"]) {
    assert.ok(!nav.allItems(nav.navFor(role)!).some((item) => item.to.startsWith("/agent")), role);
  }
  const counts = nav.agentAttention({ listings_pending: 3, help_open: 12 });
  const listings = nav.allItems(agent).find((item) => item.id === "listings")!;
  const help = nav.allItems(agent).find((item) => item.id === "help")!;
  assert.equal(nav.menuBadge(listings, null, counts), "3");
  assert.equal(nav.menuBadge(help, null, counts), "9+");
  assert.equal(nav.menuBadge(listings, null, nav.agentAttention({ listings_pending: 0, help_open: 0 })), null);

  const app = read("../src/App.tsx");
  assert.match(app, /<Route element=\{<AgentOnly \/>\}>\s*<Route element=\{<AppLayout \/>\}>/);
  assert.match(app, /path="\/agent\/activity"/);
});

function pending(overrides: Partial<PendingListingItem> = {}): PendingListingItem {
  return {
    listing_id: "11111111-1111-4111-8111-111111111111",
    farmer_id: "40000000-0000-4000-8000-000000000004",
    farmer_name: "Jamal Uddin",
    farmer_phone: "+8801611000005",
    farmer_is_verified: true,
    crop_name_en: "Cauliflower",
    crop_name_bn: "ফুলকপি",
    crop: { en: "Cauliflower", bn: "ফুলকপি" },
    union: {},
    upazila: {},
    district: {},
    quantity_kg: "12.00",
    available_qty_kg: "12.00",
    asking_price_per_kg: "35.00",
    selling_unit: "kg",
    status: "pending_review",
    district_has_active_agent: true,
    ...overrides,
  };
}

test("review card: cover photo (never a video), media counts and the full-details button", () => {
  const item = pending({
    photo_url: null,
    photos: [
      { media_id: "v", url: "https://cdn.example/clip.mp4", media_type: "video" },
      { media_id: "p1", url: "https://cdn.example/a.jpg", media_type: "photo" },
      { media_id: "p2", url: "https://cdn.example/b.jpg", media_type: null },
    ],
  });
  assert.equal(reviewFormat.reviewCover(item), "https://cdn.example/a.jpg");
  assert.deepEqual(reviewFormat.mediaCounts(item), { photos: 2, videos: 1 });
  assert.equal(reviewFormat.reviewCover(pending({ photo_url: "https://cdn.example/cover.jpg", photos: [] })), "https://cdn.example/cover.jpg");
  assert.equal(reviewFormat.reviewCover(pending()), null);

  const html = render(h(PendingListingReviewCard, { item, busy: false, onDecide: noop, onOpen: noop }));
  assert.match(html, /src="https:\/\/cdn\.example\/a\.jpg"/);
  assert.doesNotMatch(html, /<img[^>]+clip\.mp4/);
  assert.match(text(html), /2 photos/);
  assert.match(text(html), /1 video/);
  assert.match(text(html), /View details/);
  // Without photos: the crop's placeholder, not a broken image.
  const bare = render(h(PendingListingReviewCard, { item: pending(), busy: false, onDecide: noop }));
  assert.doesNotMatch(bare, /<img/);
  assert.doesNotMatch(text(bare), /View details/);
});

test("review search and farmer filters work on the server's own fields", () => {
  assert.ok(reviewFormat.matchesPostSearch(pending(), "cauli"));
  assert.ok(reviewFormat.matchesPostSearch(pending(), "ফুলকপি"));
  assert.ok(reviewFormat.matchesPostSearch(pending(), "1611"));
  assert.ok(!reviewFormat.matchesPostSearch(pending(), "potato"));

  const farmer = {
    user_id: "f", full_name: "Rahima", phone: "+8801700000000", is_verified: false,
    upazila: {}, union: {}, district: {}, listings_live: 2, listings_pending: 0, help_open: 1,
  };
  assert.ok(agentFormat.matchesFarmerFilter(farmer, "unverified"));
  assert.ok(!agentFormat.matchesFarmerFilter(farmer, "verified"));
  assert.ok(agentFormat.matchesFarmerFilter(farmer, "live"));
  assert.ok(!agentFormat.matchesFarmerFilter(farmer, "pending"));
  assert.ok(agentFormat.matchesFarmerFilter(farmer, "help"));
  assert.ok(agentFormat.matchesFarmerSearch(farmer, "rahi"));
  assert.ok(agentFormat.matchesFarmerSearch(farmer, "  "));
  assert.equal(agentFormat.activityTarget({ kind: "help_replied", at: "", farmer_id: "", farmer_name: "" }), "/agent/messages");
  assert.equal(agentFormat.activityTarget({ kind: "listing_rejected", at: "", farmer_id: "", farmer_name: "" }), "/agent/listings");
});

test("an agent's reply notification opens the farmer's help page", () => {
  assert.equal(notificationTarget({ ref_type: "farmer_message", ref_id: "x" }, "farmer"), "/help");
  assert.equal(notificationTarget({ ref_type: "farmer_message", ref_id: "x" }, "agent"), "/agent/messages");
});

// ---------------------------------------------------------------------------
// Part 1: farmers see the same media buyers see
// ---------------------------------------------------------------------------
test("farmer post card: the cover photo with a fallback, and photo and video counts", () => {
  const listing = {
    listing_id: "l1", farmer_id: "f", crop_id: 1,
    crop: { crop_id: 1, name_en: "Potato", name_bn: "আলু", category: "vegetable" },
    selling_unit: "kg", quantity_kg: "100", available_qty_kg: 100, asking_price_per_kg: "20",
    status: "active", is_available: true, reviewed_at: null,
    photo_url: "https://cdn.example/cover.jpg",
    photos: [
      { media_id: "v", url: "https://cdn.example/clip.mp4", media_type: "video", position: 0 },
      { media_id: "p", url: "https://cdn.example/cover.jpg", media_type: "photo", position: 1 },
      { media_id: "q", url: "https://cdn.example/two.jpg", media_type: "photo", position: 2 },
    ],
    counts: { open_threads: 0, pending_offers: 0, outstanding_samples: 0, confirmed_orders: 0 },
    permissions: { can_edit: true, can_cancel: true },
  };
  const html = render(h(ListingItemCard, { listing: listing as never, deletingId: null, onDelete: async () => {} }));
  assert.match(html, /<img[^>]+src="https:\/\/cdn\.example\/cover\.jpg"/);
  assert.doesNotMatch(html, /<img[^>]+clip\.mp4/);
  assert.match(text(html), /2 photos/);
  assert.match(text(html), /1 video/);

  const dashboard = read("../src/components/farmer/dashboard/RecentListingsCard.tsx");
  assert.match(dashboard, /<ListingPhoto/);
  const detail = read("../src/pages/ListingDetailPage.tsx");
  assert.match(detail, /media_type: mediaType\(p\)/);
  assert.match(detail, /<PostMediaSection kind="listing" postId=\{listing\.listing_id\}/);
});

// ---------------------------------------------------------------------------
// Part 4: floating chat
// ---------------------------------------------------------------------------
function thread(id: string, unread: number, at: string): Thread {
  return {
    thread_id: id, status: "open", my_role: "farmer",
    listing: { listing_id: "l", crop: { crop_id: 1, name_en: "Potato", name_bn: "আলু", category: null, default_unit: null }, asking_price_per_kg: "1", available_qty_kg: "1" },
    counterparty: { full_name: "Karim Mia", is_verified: true, avg_rating: null },
    latest_offer: null, pending_offer_id: null, order_id: null,
    permissions: { can_make_offer: true, can_accept: false, can_reject: false, can_withdraw: false, can_close: true, can_message: true },
    unread_count: unread, created_at: at, last_activity_at: at,
  } as Thread;
}

test("chat: the toast names the newest unread conversation and is skipped when it is on screen", () => {
  const list = [thread("a", 0, "2026-12-18T10:00:00Z"), thread("b", 2, "2026-12-18T09:00:00Z"), thread("c", 1, "2026-12-18T09:30:00Z")];
  assert.equal(chat.newestUnread(list)?.thread_id, "c");
  assert.equal(chat.newestUnread([thread("a", 0, "x")]), null);
  assert.ok(chat.isConversationOnScreen("c", { panelThreadId: "c", pathname: "/" }));
  assert.ok(chat.isConversationOnScreen("c", { panelThreadId: null, pathname: "/negotiations/c" }));
  assert.ok(!chat.isConversationOnScreen("c", { panelThreadId: "b", pathname: "/negotiations" }));

  const msg = (over: Partial<Message>): Message =>
    ({ message_id: "m", sender: "counterparty", message_type: "text", body: null, event: null, offer_id: null, sent_at: "", read_at: null, ...over }) as Message;
  assert.equal(chat.messagePreview(msg({ body: "  hello\n there " }), "farmer"), "hello there");
  assert.equal(chat.messagePreview(msg({ message_type: "image" }), "farmer"), "Sent a photo");
  assert.equal(chat.messagePreview(msg({ message_type: "voice" }), "farmer"), "Sent a voice message");
  assert.equal(chat.messagePreview(msg({ deleted: true, body: "secret" }), "farmer"), "Message removed");
  assert.ok(chat.messagePreview(msg({ body: "x".repeat(200) }), "farmer").length <= 80);
  assert.equal(chat.unreadLabel(0), null);
  assert.equal(chat.unreadLabel(4), "4");
  assert.equal(chat.unreadLabel(40), "9+");
  assert.equal(chat.initials("  Rahima  Khatun Begum"), "RK");
  assert.equal(chat.initials(""), "?");
});

test("chat: opened from the menu (no floating button), one shared poll, reused ChatPanel", () => {
  const shell = read("../src/components/shell/AppShell.tsx");
  assert.equal((shell.match(/tradeApi\.summary\(/g) ?? []).length, 1, "the shell polls the summary once");
  assert.match(shell, /<FloatingChat\s+mode="trade"[\s\S]*?open=\{chatOpen\}/);
  assert.match(shell, /<FloatingChat\s+mode="help"[\s\S]*?open=\{chatOpen\}/);
  // the sidebar, the phone/tablet menu sheet and the top bar each open the same panel
  assert.match(shell, /\{chat && <ChatNavButton chat=\{chat\} collapsed=\{collapsed\} \/>\}/);
  assert.match(shell, /\{chat && <ChatNavButton chat=\{chat\} onNavigate=/);
  assert.match(shell, /\{chat && <TopBarChatButton chat=\{chat\} \/>\}/);
  assert.match(shell, /title=\{collapsed \? tip : undefined\}/, "collapsed: a tooltip with the unread count");
  const widget = read("../src/components/chat/FloatingChat.tsx");
  assert.match(widget, /<ChatPanel/);
  assert.doesNotMatch(widget, /chat-launcher/, "no floating launcher button");
  assert.match(widget, /fixed inset-0 z-50/, "full screen on phones");
  assert.match(widget, /sm:right-0 sm:top-14/, "a right-hand panel under the top bar from tablets up");
  assert.doesNotMatch(widget, /pollMs/, "the chat adds no timer of its own");
  assert.doesNotMatch(widget, /WebSocket/);
  const css = read("../src/styles.css");
  assert.doesNotMatch(css, /\.chat-launcher/);
  assert.match(css, /body:has\(\.chat-window\) \.assistant-launcher \{ display: none; \}/);
});

// ---------------------------------------------------------------------------
// Parts 6 and 7: compact controls
// ---------------------------------------------------------------------------
test("Top 5 districts: one compact measure picker with every measure, no wrapping radio row", () => {
  const html = render(h(DistrictRanking, {
    metric: "trade_count", onMetric: noop, ranking: null, error: null, onRetry: noop, windowLabel: "Last 12 months", onPick: noop,
  }));
  assert.match(html, /<select/);
  assert.equal((html.match(/<option/g) ?? []).length, 4);
  for (const label of ["Available now", "Traded quantity", "Number of trades", "Official production"]) assert.match(html, new RegExp(label));
  assert.match(html, /<option value="trade_count" selected="">/);
  assert.doesNotMatch(html, /role="radio"/);
  assert.doesNotMatch(html, /flex-wrap/);
});

test("My Posts: every status chip in one scrolling row, with counts", () => {
  const html = render(h(ListingsFilterBar, {
    statusFilter: "all", onStatusChange: noop, categoryFilter: "", onCategoryChange: noop, cropFilter: "",
    onCropChange: noop, searchQuery: "", onSearchChange: noop, crops: [], onResetFilters: noop,
    statusCounts: { all: 7, active: 3, pending_review: 2, rejected: 0, reserved: 0, sold: 2, expired: 0, cancelled: 0 },
  }));
  assert.match(html, /h-scroller/);
  assert.equal((html.match(/aria-pressed=/g) ?? []).length, 8);
  assert.match(text(html), /All posts 7/);
  assert.match(text(html), /Live for buyers 3/);
  assert.match(text(html), /Waiting for agent approval 2/);
  // Without counts (still loading) the chips still work.
  const loading = render(h(ListingsFilterBar, {
    statusFilter: "all", onStatusChange: noop, categoryFilter: "", onCategoryChange: noop, cropFilter: "",
    onCropChange: noop, searchQuery: "", onSearchChange: noop, crops: [], onResetFilters: noop,
  }));
  assert.equal((loading.match(/aria-pressed=/g) ?? []).length, 8);
});

// ---------------------------------------------------------------------------
// Part 8: partner (BRAC) links
// ---------------------------------------------------------------------------
test("partner links: checked official BRAC pages, opened safely in a new tab", () => {
  assert.equal(external.safeExternalUrl("https://example.org/loans"), "https://example.org/loans");
  for (const bad of ["", "   ", "http://example.org", "javascript:alert(1)", "data:text/html,x", "/loans", "https://user:pw@example.org", "not a url"]) {
    assert.equal(external.safeExternalUrl(bad), null, bad);
  }
  // Part 8: the four BRAC services (plus the seasonal-loan article), each on a page that was
  // opened and checked; every address is https on brac.net, never an invented deep link.
  const farmer = external.serviceLinks("farmer", {});
  assert.deepEqual(farmer.map((l) => l.service.title), ["BRAC Microfinance", "Agricultural loans", "BRAC Savings", "BRAC Insurance", "BRAC Seeds & Agro"]);
  for (const { url } of farmer) assert.match(url, /^https:\/\/www\.brac\.net\//, url);
  // Buyers' Savings & Finance: microfinance and savings (no farm loans, insurance or seeds).
  assert.deepEqual(external.serviceLinks("buyer", {}).map((l) => l.service.title), ["BRAC Microfinance", "BRAC Savings"]);
  assert.deepEqual(external.sectionLinks("supplies", "farmer", {}).map((l) => l.service.id), ["brac-seeds"]);

  // A valid build setting replaces a link; an invalid one falls back to the checked page.
  const env = { VITE_BRAC_MICROFINANCE_URL: "https://example.org/loan", VITE_BRAC_SAVINGS_URL: "http://insecure.example" };
  const links = external.serviceLinks("farmer", env);
  assert.equal(links[0].url, "https://example.org/loan");
  assert.equal(links[2].url, "https://www.brac.net/program/microfinance/");

  const html = render(h(ExternalServicesCard, { audience: "farmer", env: {} }));
  assert.equal((html.match(/target="_blank"/g) ?? []).length, 3, "the dashboard shows three partner cards");
  assert.equal((html.match(/rel="noopener noreferrer"/g) ?? []).length, 3);
  assert.match(html, /referrerPolicy="no-referrer"|referrerpolicy="no-referrer"/i);
  assert.match(html, /href="\/supplies-finance"/, "and links to every partner service");
  assert.match(text(html), /opens BRAC's website in a new tab|opens BRAC&#x27;s website in a new tab/);
  assert.doesNotMatch(text(html), /Coming soon/);
});

// ---------------------------------------------------------------------------
// Part 5: maps re-measure when their container changes size
// ---------------------------------------------------------------------------
test("maps: every Leaflet map re-measures itself when its container is resized", () => {
  for (const file of ["DeliveryMap.tsx", "DeliveryPointPicker.tsx", "LiveTracking.tsx"]) {
    assert.match(read(`../src/components/transport/${file}`), /useMapResize\(/, file);
  }
  const hook = read("../src/hooks/use-map-resize.ts");
  assert.match(hook, /ResizeObserver/);
  assert.match(hook, /invalidateSize/);
  assert.match(hook, /disconnect\(\)/);
});

// ---------------------------------------------------------------------------
// Bangla for everything new
// ---------------------------------------------------------------------------
test("new screens are translated into Bangla", () => {
  for (const phrase of [
    "Farmers in district", "Posts waiting for review", "Farmers needing help", "View Agent Activity", "My Activity",
    "Agent menu", "Search by name, phone or place", "Messages", "All conversations", "Open the full conversation",
    "Sent a voice message", "New help request", "Agricultural Loan", "Buy Seeds & Fertilizers", "Business Insurance",
    "Coming soon: this link is not set up yet.", "Your agent account is paused", "Crop and price",
  ]) {
    assert.doesNotMatch(translate(phrase, "bn"), /[A-Za-z]/, phrase);
  }
});
