// Admin workspace (migration 012): one menu for every admin screen, the records laid out from
// server data (no invented numbers), decisions offered only where the server allows them,
// read-only orders, disputes that never move money, the audit trail, and the Bangla text.
// Server-side renders, no browser. Run with `npm test`.
import "./support/tsx-hooks.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement as h, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import type {
  AdminDriverRow,
  AdminListingRow,
  AdminOrderRow,
  AdminUserRow,
  AuditEntry,
  Dispute,
  DistrictCoverage,
} from "../src/lib/admin-api.ts";

const { LanguageProvider } = await import("../src/components/language-context.tsx");
const { UserRowItem } = await import("../src/pages/AdminUsersPage.tsx");
const { DriverCard } = await import("../src/pages/AdminDriversPage.tsx");
const { OrderRowItem } = await import("../src/pages/AdminOrdersPage.tsx");
const { DisputeCard } = await import("../src/pages/AdminDisputesPage.tsx");
const { AuditRow } = await import("../src/pages/AdminAuditPage.tsx");
const { AdminListingCard } = await import("../src/components/admin/AdminListingsTab.tsx");
const api = await import("../src/lib/admin-api.ts");
const nav = await import("../src/lib/nav-config.ts");
const { translate } = await import("../src/lib/language.ts");

const noop = () => {};
const render = (element: ReactElement) => renderToStaticMarkup(h(MemoryRouter, null, h(LanguageProvider, null, element)));
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

const user: AdminUserRow = {
  user_id: "30000000-0000-4000-8000-000000000002", full_name: "Dhaka Fresh Mart", phone: "+8801711000002",
  role: "buyer", account_status: "suspended", is_verified: true, avg_rating: null, district_id: 26,
  district_en: "Dhaka", district_bn: "ঢাকা", upazila_en: "Savar", upazila_bn: "সাভার", driver_status: null,
  created_at: "2026-12-01T10:00:00Z",
};

function driver(status: AdminDriverRow["verification_status"]): AdminDriverRow {
  return {
    user_id: "d1", full_name: "Sumon Ali", phone: "+8801911000011", account_status: "active", vehicle_type: "mini_truck",
    vehicle_reg_no: "BOGURA-MA-11-0001", license_no: "DL-0001", capacity_kg: "2000.00", verification_status: status,
    verification_note: status === "pending" ? "Plate number unreadable" : null, verified_at: null, is_available: true,
    deliveries_completed: 12, deliveries_active: 1, deliveries_cancelled: 0, avg_rating: "4.60", reviews_received: 9,
    cash_held: "15655.00", collections_pending: 1, last_located_at: null, created_at: "2026-11-01T10:00:00Z",
  };
}

const order: AdminOrderRow = {
  order_id: "50000000-0000-4000-8000-000000000001", status: "delivered", crop_en: "Potato", crop_bn: "আলু",
  quantity: "500.00", unit: "kg", price_per_unit: "20.00", total_amount: "10000.00", farmer_id: "f", farmer_name: "Rahima Khatun",
  buyer_id: "b", buyer_name: "Dhaka Fresh Mart", driver_id: "d", driver_name: "Sumon Ali", delivery_status: "completed",
  payment_terms: "partial_due_date", advance_amount: "3000.00", balance_due_date: "2026-12-10", payment_state: "overdue",
  payment_method: "bkash", paid: "3000.00", due: "8000.00", overdue: true, disputes_open: 1, confirmed_at: "2026-12-01T10:00:00Z",
};

const listing: AdminListingRow = {
  listing_id: "l1", status: "active", crop_en: "Cauliflower", crop_bn: "ফুলকপি", quantity: "40.00", available: "12.00",
  unit: "piece", price_per_unit: "35.00", description: null, farmer_id: "f", farmer_name: "Jamal Uddin", farmer_verified: false,
  district_id: 30, district_en: "Rangpur", district_bn: "রংপুর", upazila_en: "Mithapukur", upazila_bn: "মিঠাপুকুর",
  district_has_active_agent: false, reject_reason: null, reviewed_at: "2026-12-02T10:00:00Z", reviewer: "Rangpur Agent",
  reviewer_kind: "agent", photos: [], orders: 2, created_at: "2026-12-01T10:00:00Z",
};

const dispute: Dispute = {
  dispute_id: "x1", order_id: order.order_id, raised_by: "b", raised_by_name: "Dhaka Fresh Mart", raised_by_role: "buyer",
  reason: "quality", description: "Half of the potatoes are rotten.", status: "open", admin_note: null, resolution: null,
  resolved_by_name: null, created_at: "2026-12-03T10:00:00Z", updated_at: null, resolved_at: null, crop_en: "Potato",
  crop_bn: "আলু", farmer_name: "Rahima Khatun", buyer_name: "Dhaka Fresh Mart", order_total: "10000.00",
};

test("one admin menu reaches every admin screen, and no other role sees it", () => {
  const admin = nav.navFor("admin")!;
  const targets = nav.allItems(admin).map((item) => item.to);
  for (const path of ["/admin", "/admin/users", "/admin/drivers", "/admin/agents", "/admin/listings", "/admin/reviews",
    "/admin/disputes", "/admin/orders", "/admin/finance", "/admin/audit"]) {
    assert.ok(targets.includes(path), path);
  }
  assert.equal(new Set(targets).size, targets.length); // no duplicate pages
  assert.equal(nav.activeItemId(admin, "/admin/users", ""), "users");
  assert.equal(nav.activeItemId(admin, "/admin", ""), "dashboard");
  for (const role of ["farmer", "buyer", "driver"]) {
    assert.ok(!nav.allItems(nav.navFor(role)!).some((item) => item.to.startsWith("/admin")), role);
  }
  const app = read("../src/App.tsx");
  for (const page of ["AdminDashboardPage", "AdminUsersPage", "AdminDriversPage", "AdminAgentsPage", "AdminOrdersPage",
    "AdminDisputesPage", "AdminAuditPage"]) {
    assert.match(app, new RegExp(`<${page} />`), page);
  }
});

test("a user row shows the account's state, role and place from the server", () => {
  const html = text(render(h(UserRowItem, { user, onOpen: noop })));
  assert.match(html, /Dhaka Fresh Mart/);
  assert.match(html, /Savar, Dhaka/);
  assert.match(html, /Suspended/);
  assert.match(html, /Buyer/);
});

test("driver decisions follow the verification state (the server checks the same table)", () => {
  assert.deepEqual(api.DRIVER_ACTIONS.suspended, ["restore"]);
  assert.ok(!api.DRIVER_ACTIONS.verified.includes("approve"));
  const pending = text(render(h(DriverCard, { driver: driver("pending"), onAction: noop })));
  assert.match(pending, /Approve/);
  assert.match(pending, /Plate number unreadable/);
  assert.match(pending, /৳15,655/); // cash the driver holds for Biponi, not their earnings
  const suspended = text(render(h(DriverCard, { driver: driver("suspended"), onAction: noop })));
  assert.match(suspended, /Restore/);
  assert.doesNotMatch(suspended, /Approve/);
});

test("listings show their own unit, reviewer, and a take-down only while live", () => {
  const live = text(render(h(AdminListingCard, { item: listing, onTakeDown: noop })));
  assert.match(live, /12 pcs|12 pieces|12 piece/);
  assert.match(live, /Reviewed by agent Rangpur Agent/);
  assert.match(live, /Take down/);
  const rejected = text(render(h(AdminListingCard, { item: { ...listing, status: "rejected", reject_reason: "Wrong photo" }, onTakeDown: noop })));
  assert.doesNotMatch(rejected, /Take down/); // a rejected listing is never restored from here
  assert.match(rejected, /Wrong photo/);
});

test("an order row shows the agreed terms, paid and due amounts and the overdue date", () => {
  const html = text(render(h(OrderRowItem, { order, onOpen: noop })));
  assert.match(html, /Part advance, rest by a date/);
  assert.match(html, /৳3,000/);
  assert.match(html, /৳8,000/);
  assert.match(html, /Overdue since/);
  assert.match(html, /Dispute/);
  const page = read("../src/pages/AdminOrdersPage.tsx");
  assert.doesNotMatch(page, /method: "(PUT|PATCH|DELETE)"/); // monitoring only
});

test("disputes offer only the next decisions and never a money action", () => {
  const open = text(render(h(DisputeCard, { dispute, onDecide: noop })));
  assert.match(open, /Look into it/);
  assert.match(open, /Resolve/);
  assert.doesNotMatch(open, /Refund|Transfer|Confiscate/i);
  const closed = text(render(h(DisputeCard, { dispute: { ...dispute, status: "resolved", admin_note: "Sacks replaced" }, onDecide: noop })));
  assert.doesNotMatch(closed, /Look into it|Close without action/);
  assert.match(closed, /Sacks replaced/);
});

test("the audit trail shows who, what, why, before and after", () => {
  const entry: AuditEntry = {
    audit_id: "a1", actor_name: "Finance Admin", action: "user.suspend", target_type: "user", target_id: user.user_id,
    detail: { reason: "Fake orders reported", previous: { account_status: "active" }, new: { account_status: "suspended" } },
    created_at: "2026-12-05T10:00:00Z",
  };
  const html = text(render(h(AuditRow, { entry })));
  assert.match(html, /User suspend/);
  assert.match(html, /Finance Admin/);
  assert.match(html, /Fake orders reported/);
  assert.match(html, /Account status: active → After: Account status: suspended/);
});

test("district coverage filters", () => {
  const rows: DistrictCoverage[] = [
    { district_id: 10, name_en: "Bogura", name_bn: "বগুড়া", agent_id: "a", agent_name: "A", agent_phone: "p", agent_active: true, farmers: 3, pending_listings: 0, open_messages: 0 },
    { district_id: 30, name_en: "Rangpur", name_bn: "রংপুর", agent_id: null, agent_name: null, agent_phone: null, agent_active: null, farmers: 1, pending_listings: 2, open_messages: 0 },
    { district_id: 26, name_en: "Dhaka", name_bn: "ঢাকা", agent_id: "b", agent_name: "B", agent_phone: "q", agent_active: false, farmers: 0, pending_listings: 0, open_messages: 1 },
  ];
  assert.deepEqual(api.coverageFilter(rows, "uncovered").map((r) => r.district_id), [30, 26]);
  assert.deepEqual(api.coverageFilter(rows, "waiting").map((r) => r.district_id), [30, 26]);
  assert.equal(api.coverageFilter(rows, "all").length, 3);
  assert.equal(api.taka("12635.00"), "৳12,635");
  assert.equal(api.taka("10.5"), "৳10.50");
});

test("a suspended account is told why, in Bangla too", () => {
  // The guard needs the auth provider, so its source is checked here; the server refuses every
  // request from a suspended account anyway (backend tests).
  const guard = read("../src/components/guard/auth-guards.tsx");
  assert.match(guard, /account_status === "suspended"/);
  assert.match(guard, /<SuspendedScreen reason=/);
  assert.equal(translate("Your account is suspended", "bn"), "আপনার অ্যাকাউন্ট স্থগিত করা হয়েছে");
  assert.doesNotMatch(translate("Your orders, payments and reviews are kept. Please contact Biponi support to appeal.", "bn"), /[A-Za-z]/);
});

test("every admin and payment-terms string has Bangla", () => {
  const pairs = JSON.parse(read("../src/lib/translations-admin.json")) as [string, string][];
  const seen = new Set<string>();
  for (const [en, bn] of pairs) {
    assert.ok(!seen.has(en), `duplicate ${en}`);
    seen.add(en);
    assert.ok(bn && bn.trim(), en);
  }
  for (const phrase of ["Admin dashboard", "Suspend this account?", "Outstanding (baki)", "Payment terms", "Take this listing down?",
    "Deciding a dispute never moves money. While it is open the payment waits; a refund is a separate step in Finance.",
    "Advance payment", "Partial payment", "Outstanding amount", "Payment due date", "Paid", "Pay outstanding"]) {
    assert.doesNotMatch(translate(phrase, "bn"), /[A-Za-z]/, phrase);
  }
  assert.equal(translate("Advance payment", "bn"), "অগ্রিম পরিশোধ");
  assert.equal(translate("Payment due date", "bn"), "পরিশোধের শেষ তারিখ");
  assert.equal(translate("Pay outstanding", "bn"), "বকেয়া পরিশোধ করুন");
  assert.equal(translate("Partial payment", "bn"), "আংশিক পরিশোধ");
  assert.equal(translate("Outstanding amount", "bn"), "বকেয়া টাকা");
  assert.equal(translate("Paid", "bn"), "পরিশোধিত");
});

// ---------------------------------------------------------------------------
// 17 Dec: grouped admin menu with work badges, the dashboard's attention list, district agents
// ---------------------------------------------------------------------------
const { attentionItems } = await import("../src/lib/admin-attention.ts");
const { AttentionList, MetricStrip } = await import("../src/components/admin/AdminKit.tsx");
const { moveTargets, agentState } = api;

test("the admin menu is grouped by job, keeps every page and the audit trail apart from Finance", () => {
  const admin = nav.navFor("admin")!;
  assert.deepEqual(admin.groups.map((g) => g.label),
    ["Overview", "People and access", "Marketplace", "Finance", "Trust and safety", "System"]);
  const where = (id: string) => admin.groups.find((g) => g.items.some((i) => i.id === id))!.label;
  assert.equal(where("audit"), "System");
  assert.equal(where("finance"), "Finance");
  assert.equal(where("agents"), "People and access");
  const ids = nav.allItems(admin).map((i) => i.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const group of admin.groups) for (const item of group.items) assert.doesNotMatch(translate(group.label, "bn") + translate(item.label, "bn"), /[A-Za-z]{3,}/, item.label);
});

test("menu badges count only waiting work and stay short", () => {
  const items = nav.allItems(nav.navFor("admin")!);
  const item = (id: string) => items.find((i) => i.id === id)!;
  const counts = { withdrawals_pending: 4, refunds_pending: 8, drivers_pending: 0, listings_pending: 3 };
  assert.equal(nav.menuBadge(item("finance"), null, counts), "9+");
  assert.equal(nav.menuBadge(item("listings"), null, counts), "3");
  assert.equal(nav.menuBadge(item("drivers"), null, counts), null);
  assert.equal(nav.menuBadge(item("users"), null, counts), null);
  assert.equal(nav.menuBadge(item("listings"), null, null), null);
});

const board = {
  listings_pending: 2, drivers_pending: 0, disputes_open: 1, reviews_reported: 0, withdrawals_pending: 0,
  overdue_orders: 0, districts_without_agent: 60, refunds_pending: 3, deliveries_need_help: 1, agents_awaiting_sign_in: 0,
} as unknown as import("../src/lib/admin-api.ts").Dashboard;

test("the dashboard lists only waiting work, most urgent first, each opening its page", () => {
  const html = render(h(AttentionList, { items: attentionItems(board), emptyTitle: "All clear", emptyText: "Nothing is waiting for an admin right now." }));
  const order = ["Open disputes", "Deliveries stuck on a locked code", "Refunds to process", "Listings waiting for review", "Districts without an active agent"];
  const positions = order.map((label) => html.indexOf(label));
  assert.ok(positions.every((p, i) => p >= 0 && (i === 0 || p > positions[i - 1]!)), positions.join(","));
  assert.doesNotMatch(html, /Drivers waiting for verification|Reported reviews|Withdrawals waiting/);
  for (const href of ["/admin/disputes", "/admin/orders?status=in_transit", "/admin/finance?tab=refunds", "/admin/listings", "/admin/agents"]) {
    assert.ok(html.includes(`href="${href}"`), href);
  }
  const quiet = Object.fromEntries(Object.keys(board).map((k) => [k, 0])) as unknown as typeof board;
  assert.match(render(h(AttentionList, { items: attentionItems(quiet), emptyTitle: "All clear", emptyText: "Nothing is waiting for an admin right now." })), /All clear/);
  for (const item of attentionItems(board)) {
    assert.doesNotMatch(translate(item.label, "bn") + translate(item.action, "bn"), /[A-Za-z]{3,}/, item.label);
  }
});

test("a metric strip is one card whose figures link to their pages", () => {
  const html = render(h(MetricStrip, { title: "Marketplace", metrics: [
    { label: "Live listings", value: "12", to: "/admin/listings?tab=active" },
    { label: "All orders", value: "40" },
  ] }));
  assert.equal(html.match(/<section/g)?.length, 1);
  assert.match(html, /href="\/admin\/listings\?tab=active"/);
  assert.match(html, /40/);
});

test("district agents: one active agent per district, invited agents shown as waiting", () => {
  assert.deepEqual(agentState({ is_active: true, awaiting_sign_in: true }).label, "Waiting for first sign-in");
  assert.deepEqual(agentState({ is_active: true, awaiting_sign_in: false }).label, "Active");
  assert.deepEqual(agentState({ is_active: false, awaiting_sign_in: true }).label, "Paused");
  const district = (id: number, active: boolean | null) => ({ district_id: id, name_en: `D${id}`, name_bn: `D${id}`, agent_id: null,
    agent_name: null, agent_phone: null, agent_active: active, farmers: 0, pending_listings: 0, open_messages: 0 });
  const all = [district(1, true), district(2, null), district(3, false), district(4, true)];
  assert.deepEqual(moveTargets({ district_id: 1, is_active: true }, all).map((d) => d.district_id), [2, 3]);
  // A paused agent may be parked in any other district: resuming is checked by the server.
  assert.deepEqual(moveTargets({ district_id: 1, is_active: false }, all).map((d) => d.district_id), [2, 3, 4]);
});
