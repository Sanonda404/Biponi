// Milestone 7: ratings, reviews and community trust (client side). Server-side render checks
// of the review components (no browser, no network), the pure rules behind the form, photos,
// lists and moderation, the photo upload with a fake XHR, guards, notifications and Bangla.
import "./support/tsx-hooks.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement as h, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import type { AuthContextValue } from "../src/hooks/use-auth.ts";
import type { ApiUser } from "../src/lib/api.ts";
import type { XhrLike } from "../src/lib/listing-photos.ts";
import type { Report, Reputation, Review } from "../src/lib/review-types.ts";

const { LanguageProvider } = await import("../src/components/language-context.tsx");
const { AuthContext } = await import("../src/hooks/use-auth.ts");
const { translate } = await import("../src/lib/language.ts");
const fmt = await import("../src/lib/review-format.ts");
const api = await import("../src/lib/review-api.ts");
const { ApiError } = await import("../src/lib/api.ts");
const { notificationTarget } = await import("../src/lib/transport-format.ts");
const { StarDisplay, StarInput } = await import("../src/components/reviews/StarRating.tsx");
const { TrustBadge } = await import("../src/components/reviews/TrustBadge.tsx");
const { ReputationInline } = await import("../src/components/reviews/ReputationInline.tsx");
const { ReputationSummary } = await import("../src/components/reviews/ReputationSummary.tsx");
const { ReviewCard } = await import("../src/components/reviews/ReviewCard.tsx");
const { ReviewFilters } = await import("../src/components/reviews/ReviewList.tsx");
const { ReviewForm } = await import("../src/components/reviews/ReviewForm.tsx");
const { OrderReviewsView } = await import("../src/components/reviews/OrderReviewsSection.tsx");
const { ReportCard } = await import("../src/pages/AdminReviewsPage.tsx");
const { AdminAccess } = await import("../src/components/guard/auth-guards.tsx");
const { PartyLine } = await import("../src/components/trade/TradeBits.tsx");
const { ListingCard } = await import("../src/components/buyer/ListingCard.tsx");

const noop = () => {};
const render = (element: ReactElement) => renderToStaticMarkup(h(MemoryRouter, null, h(LanguageProvider, null, element)));
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

/** Render in Bangla (the language provider reads the saved choice from window.localStorage). */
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

const NO_PERMISSIONS = { can_edit: false, can_add_photos: false, can_respond: false, can_report: false, edit_deadline: null };

function review(overrides: Partial<Review> = {}): Review {
  return {
    review_id: "r1000000-0000-4000-8000-000000000001",
    score: 4,
    title: "Fresh potatoes",
    comment: "Good size, well packed.",
    categories: [
      { category: "crop_quality", score: 5 },
      { category: "packaging", score: 4 },
    ],
    photos: [],
    reviewer: { full_name: "Dhaka Fresh Mart", role: "buyer", is_verified: false },
    reviewee: { full_name: "Rahima Khatun", role: "farmer", is_verified: true },
    verified_transaction: true,
    created_at: "2026-12-10T06:00:00Z",
    edited_at: null,
    response: null,
    order_id: null,
    job_id: null,
    status: null,
    is_mine: false,
    is_about_me: false,
    permissions: { ...NO_PERMISSIONS },
    ...overrides,
  };
}

const reputation: Reputation = {
  full_name: "Rahima Khatun",
  role: "farmer",
  is_verified: true,
  member_since: "2026-01-01T00:00:00Z",
  average_rating: "4.60",
  review_count: 10,
  distribution: { "1": 0, "2": 1, "3": 0, "4": 1, "5": 8 },
  category_averages: { crop_quality: "4.80", packaging: "4.20" },
  photo_review_count: 3,
  completed_transactions: 14,
  badges: [
    {
      badge_type: "trusted_farmer",
      earned_at: "2026-12-01T00:00:00Z",
      review_count: 10,
      average_rating: "4.60",
      counterparty_count: 6,
      explanation: fmt.BADGE_EXPLANATION,
    },
  ],
  is_me: false,
};

// ---------------------------------------------------------------------------
// 1-3: the form, stars and categories
// ---------------------------------------------------------------------------
test("1. the review form shows stars, the relationship's categories, title, comment and photos", () => {
  const html = render(
    h(ReviewForm, {
      target: { kind: "create", orderId: "o1", rateeRole: "farmer", rateeName: "Rahima Khatun" },
      categories: fmt.categoriesFor("buyer", "farmer"),
      onSaved: noop,
      onCancel: noop,
    }),
  );
  for (const text of ["Your rating", "Rate the details", "Title", "Your review", "Photos", "Add photos", "Publish review"]) {
    assert.ok(html.includes(text), text);
  }
  for (const label of ["Crop quality", "Product freshness", "Quantity accuracy", "Packaging", "Communication"]) {
    assert.ok(html.includes(label), label);
  }
  assert.ok(!html.includes("Payment reliability"), "only buyer-to-farmer categories");
  assert.match(html, /accept="image\/jpeg,image\/png,image\/webp"/);
  assert.match(html, /0\/80/); // title counter
  assert.match(html, /0\/2000/); // comment counter
  assert.match(html, /0\/3/); // photos used
});

test("2. stars: five labelled radio buttons to choose, accessible read-only display", () => {
  const input = render(h(StarInput, { value: 3, onChange: noop, label: "Your rating" }));
  assert.equal((input.match(/type="radio"/g) ?? []).length, 5);
  assert.match(input, /aria-label="3 stars"/);
  assert.match(input, /aria-label="1 star"/);
  assert.equal((input.match(/checked=""/g) ?? []).length, 1);
  assert.match(render(h(StarDisplay, { value: 4.5 })), /aria-label="4.5 out of 5 stars"/);
  assert.deepEqual(fmt.starFill(4.5), ["full", "full", "full", "full", "half"]);
  assert.deepEqual(fmt.starFill(0), ["empty", "empty", "empty", "empty", "empty"]);
});

test("3. categories follow who reviews whom, exactly like the backend", () => {
  const backend = read("../../backend/src/services/review_common.py");
  const pairs: [string, string][] = [
    ["buyer", "farmer"], ["driver", "farmer"], ["farmer", "buyer"], ["driver", "buyer"], ["buyer", "driver"], ["farmer", "driver"],
  ];
  for (const [rater, ratee] of pairs) {
    const list = fmt.categoriesFor(rater, ratee);
    const pattern = new RegExp(`\\("${rater}", "${ratee}"\\): \\(([^)]*)\\)`);
    const match = backend.match(pattern);
    assert.ok(match, `${rater}>${ratee} in review_common.CATEGORIES`);
    const expected = [...match[1].matchAll(/"([a-z_]+)"/g)].map((m) => m[1]);
    assert.deepEqual(list, expected, `${rater}>${ratee}`);
  }
  assert.deepEqual(fmt.categoriesFor("farmer", "farmer"), []);
  assert.equal(Object.keys(fmt.CATEGORY_LABELS).length, 11);
});

// ---------------------------------------------------------------------------
// 4-6: validation, photos and limits
// ---------------------------------------------------------------------------
test("4. validation: stars required, text limits after trimming, only fitting categories", () => {
  const allowed = fmt.categoriesFor("buyer", "farmer");
  assert.deepEqual(fmt.validateDraft(fmt.EMPTY_DRAFT, allowed), { score: "Choose 1 to 5 stars." });
  const ok = { ...fmt.EMPTY_DRAFT, score: 5, title: `  ${"a".repeat(80)}  `, comment: "b".repeat(2000) };
  assert.deepEqual(fmt.validateDraft(ok, allowed), {});
  assert.equal(fmt.validateDraft({ ...ok, title: "a".repeat(81) }, allowed).title, "The title can be at most 80 characters.");
  assert.equal(fmt.validateDraft({ ...ok, comment: "b".repeat(2001) }, allowed).comment, "The review can be at most 2000 characters.");
  assert.equal(
    fmt.validateDraft({ ...ok, categories: { payment_reliability: 4 } }, allowed).categories,
    "This rating category does not apply to this review.",
  );
  const body = fmt.draftBody({ score: 4, title: "  ", comment: " Nice ", categories: { packaging: 3, crop_quality: 0 } }, allowed);
  assert.deepEqual(body, { score: 4, title: null, comment: "Nice", categories: { packaging: 3 } });
  const rated = fmt.setCategory(fmt.EMPTY_DRAFT, "packaging", 4);
  assert.deepEqual(rated.categories, { packaging: 4 });
  assert.deepEqual(fmt.setCategory(rated, "packaging", 0).categories, {});
  const c = fmt.counter("x".repeat(1001), 1000);
  assert.equal(c.over, true);
  assert.equal(c.label, "1001/1000");
});

test("5. photos: chosen photos can be removed before upload; progress is tracked per photo", () => {
  const photo = (key: string) => ({ key, name: `${key}.jpg`, size: 10, status: "waiting" as const, progress: 0, error: null });
  let state = fmt.photoReducer([], { type: "add", photos: [photo("a"), photo("b")] });
  state = fmt.photoReducer(state, { type: "remove", key: "a" });
  assert.deepEqual(state.map((p) => p.key), ["b"]);
  state = fmt.photoReducer(state, { type: "start", key: "b" });
  state = fmt.photoReducer(state, { type: "progress", key: "b", progress: 0.6 });
  state = fmt.photoReducer(state, { type: "progress", key: "b", progress: 0.4 }); // never goes back
  assert.equal(state[0].progress, 0.6);
  assert.equal(fmt.overallProgress(state), 0.6);
  state = fmt.photoReducer(state, { type: "failed", key: "b", error: "Use a JPEG, PNG or WebP photo." });
  assert.equal(state[0].status, "failed");
  assert.equal(fmt.overallProgress(state), 0);
  state = fmt.photoReducer(state, { type: "start", key: "b" });
  state = fmt.photoReducer(state, { type: "done", key: "b" });
  assert.deepEqual([state[0].status, state[0].progress, state[0].error], ["done", 1, null]);
});

test("6. photo limits: JPEG, PNG or WebP only, at most 5 MB each, three per review", () => {
  const file = (name: string, type: string, size = 1000) => ({ name, type, size });
  const picked = fmt.pickPhotos(
    [file("a.jpg", "image/jpeg"), file("b.gif", "image/gif"), file("c.png", "image/png", 6 * 1024 * 1024), file("d.webp", "image/webp")],
    0,
  );
  assert.deepEqual(picked.accepted.map((f) => f.name), ["a.jpg", "d.webp"]);
  assert.deepEqual(picked.errors, ["Use a JPEG, PNG or WebP photo.", "Each photo can be at most 5 MB."]);
  const full = fmt.pickPhotos([file("a.jpg", "image/jpeg"), file("b.jpg", "image/jpeg")], 2);
  assert.deepEqual(full.accepted.map((f) => f.name), ["a.jpg"]);
  assert.deepEqual(full.errors, ["A review can have at most 3 photos. Remove one first."]);
  assert.equal(fmt.pickPhotos([file("a.jpg", "image/jpeg", 5 * 1024 * 1024)], 0).accepted.length, 1);
});

// ---------------------------------------------------------------------------
// 7-9: upload success and failure, duplicate submissions
// ---------------------------------------------------------------------------
class FakeXhr implements XhrLike {
  status = 0;
  responseText = "";
  upload: XhrLike["upload"] = { onprogress: null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  url = "";
  headers: Record<string, string> = {};
  body: FormData | null = null;
  private readonly finish: (xhr: FakeXhr) => void;
  constructor(finish: (xhr: FakeXhr) => void) {
    this.finish = finish;
  }
  open(_method: string, url: string) {
    this.url = url;
  }
  setRequestHeader(name: string, value: string) {
    this.headers[name] = value;
  }
  send(body: FormData) {
    this.body = body;
    queueMicrotask(() => this.finish(this));
  }
  abort() {
    this.onabort?.();
  }
}

test("7. a photo upload sends the file to the review with progress and returns the review", async () => {
  let made: FakeXhr | null = null;
  const progress: number[] = [];
  const result = await api.uploadReviewPhoto(
    "r 1",
    new Blob(["x"], { type: "image/jpeg" }),
    "photo.jpg",
    { onProgress: (p) => progress.push(p) },
    {
      origin: "http://api.test",
      token: async () => "TOKEN",
      makeXhr: () =>
        (made = new FakeXhr((xhr) => {
          xhr.upload.onprogress?.({ loaded: 5, total: 10, lengthComputable: true });
          xhr.status = 201;
          xhr.responseText = JSON.stringify(review({ photos: [{ media_id: "m1", url: "u", position: 1, content_type: "image/jpeg", byte_size: 1 }] }));
          xhr.onload?.();
        })),
    },
  );
  assert.equal(made!.url, "http://api.test/api/reviews/r%201/photos");
  assert.equal(made!.headers.Authorization, "Bearer TOKEN");
  assert.ok(made!.body!.get("file"));
  assert.deepEqual(progress, [0.5, 1]);
  assert.equal(result.photos.length, 1);
});

test("8. failed submissions surface the server's message (translated) or a network message", async () => {
  const failing = (status: number, body: unknown) =>
    api.uploadReviewPhoto("r1", new Blob(["x"]), "photo.jpg", {}, {
      origin: "http://api.test",
      token: async () => "T",
      makeXhr: () =>
        new FakeXhr((xhr) => {
          xhr.status = status;
          xhr.responseText = JSON.stringify(body);
          xhr.onload?.();
        }),
    });
  await assert.rejects(failing(409, { detail: "A review can have at most 3 photos. Remove one first." }), (e: unknown) => {
    assert.ok(e instanceof ApiError);
    assert.equal((e as InstanceType<typeof ApiError>).status, 409);
    assert.equal((e as Error).message, "A review can have at most 3 photos. Remove one first.");
    return true;
  });
  await assert.rejects(
    api.uploadReviewPhoto("r1", new Blob(["x"]), "p.jpg", {}, {
      origin: "http://api.test",
      token: async () => "T",
      makeXhr: () => new FakeXhr((xhr) => xhr.onerror?.()),
    }),
    /The upload stopped/,
  );
  await assert.rejects(api.uploadReviewPhoto("r1", new Blob(["x"]), "p.jpg", {}, { origin: null }), /not configured/);
  assert.notEqual(translate("A review can have at most 3 photos. Remove one first.", "bn"), "A review can have at most 3 photos. Remove one first.");
});

test("9. a second submit while the first is in flight is not sent", async () => {
  const guard = fmt.createSubmitGuard();
  let calls = 0;
  let release: () => void = noop;
  const slow = () =>
    new Promise<string>((resolve) => {
      calls += 1;
      release = () => resolve("saved");
    });
  const first = guard.run(slow);
  assert.equal(guard.busy, true);
  assert.equal(await guard.run(slow), null);
  release();
  assert.equal(await first, "saved");
  assert.equal(calls, 1);
  assert.equal(guard.busy, false);
  await assert.rejects(guard.run(async () => Promise.reject(new Error("boom"))), /boom/);
  assert.equal(guard.busy, false, "released after a failure");
});

// ---------------------------------------------------------------------------
// 10-12: edit, respond, report
// ---------------------------------------------------------------------------
test("10. editing: the reviewer's review opens with its content; locked after a response or 24 hours", () => {
  const mine = review({ is_mine: true, status: "published", permissions: { ...NO_PERMISSIONS, can_edit: true, can_add_photos: true, edit_deadline: "2026-12-10T12:00:00Z" } });
  const draft = fmt.draftFromReview(mine);
  assert.deepEqual(draft, { score: 4, title: "Fresh potatoes", comment: "Good size, well packed.", categories: { crop_quality: 5, packaging: 4 } });
  const html = render(h(ReviewCard, { review: mine, onChange: noop, now: new Date("2026-12-10T07:30:00Z") }));
  assert.match(html, /Edit review/);
  assert.match(html, /You can edit this review for 4 more hours\./);
  assert.equal(fmt.editWindowLabel("2026-12-10T12:00:00Z", new Date("2026-12-10T11:59:00Z")), "You can edit this review for 1 more minute.");
  assert.equal(fmt.editWindowLabel("2026-12-10T12:00:00Z", new Date("2026-12-10T12:00:01Z")), null);
  const answered = review({ is_mine: true, status: "published", response: { text: "Thanks", responded_at: "2026-12-10T08:00:00Z" } });
  assert.equal(fmt.lockedReason(answered), "This review has a response and can no longer be changed.");
  assert.doesNotMatch(render(h(ReviewCard, { review: answered, onChange: noop })), /Edit review/);
  assert.equal(fmt.lockedReason(review({ is_mine: true, status: "published" })), "A review can be changed only within 24 hours of writing it.");
  assert.equal(fmt.lockedReason(review({ is_mine: true, status: "hidden" })), "This review has been hidden by a moderator.");
  const editForm = render(h(ReviewForm, { target: { kind: "edit", review: mine }, categories: fmt.categoriesFor("buyer", "farmer"), onSaved: noop }));
  assert.match(editForm, /value="Fresh potatoes"/);
  assert.match(editForm, /Save changes/);
});

test("11. responses: the reviewed person can respond once; the response shows under the review", () => {
  const aboutMe = review({ is_about_me: true, permissions: { ...NO_PERMISSIONS, can_respond: true } });
  assert.match(render(h(ReviewCard, { review: aboutMe, onChange: noop })), />Respond</);
  const answered = review({ response: { text: "Thank you for buying!", responded_at: "2026-12-11T06:00:00Z" } });
  const html = render(h(ReviewCard, { review: answered, onChange: noop }));
  assert.match(html, /Thank you for buying!/);
  assert.match(html, /Response · Rahima Khatun/);
  assert.doesNotMatch(html, />Respond</);
});

test("12. reports: anyone else can report; the reasons include misleading photographs", () => {
  const html = render(h(ReviewCard, { review: review({ permissions: { ...NO_PERMISSIONS, can_report: true } }) }));
  assert.match(html, />Report</);
  assert.doesNotMatch(render(h(ReviewCard, { review: review() })), />Report</);
  assert.deepEqual(
    fmt.REPORT_REASONS.map((r) => r.value),
    ["fake", "abusive", "spam", "irrelevant", "misleading_photographs", "other"],
  );
  const backend = read("../../backend/src/schemas/review.py");
  for (const reason of fmt.REPORT_REASONS) assert.ok(backend.includes(`"${reason.value}"`), reason.value);
});

// ---------------------------------------------------------------------------
// 13-16: summaries, badges, pagination, sorting and filters
// ---------------------------------------------------------------------------
test("13. the reputation summary shows average, count, distribution, transactions and photo share", () => {
  const html = render(h(ReputationSummary, { reputation, onStars: noop }));
  assert.match(html, />4\.6</);
  assert.match(html, /10 reviews/);
  assert.match(html, /80%/); // 8 of 10 five-star reviews
  assert.match(html, /30%/); // 3 of 10 with photos
  assert.match(html, />14</);
  assert.match(html, /Identity verified/);
  assert.match(html, /Crop quality/);
  assert.deepEqual(fmt.distributionRows(reputation).map((r) => r.stars), [5, 4, 3, 2, 1]);
  const empty = render(h(ReputationSummary, { reputation: { ...reputation, average_rating: null, review_count: 0, distribution: {}, badges: [], category_averages: {} } }));
  assert.match(empty, /No reviews yet/);
  assert.equal(fmt.photoShare({ photo_review_count: 0, review_count: 0 }), 0);
});

test("14. community badges: label, explanation, and never presented as identity verification", () => {
  const badge = render(h(TrustBadge, { type: "trusted_farmer" }));
  assert.match(badge, /Trusted Farmer/);
  assert.match(badge, /aria-haspopup="dialog"/);
  const plain = render(h(TrustBadge, { type: "reliable_driver", interactive: false }));
  assert.match(plain, /title="This badge is earned through successful transactions/);
  assert.match(plain, /not identity verification/);
  assert.equal(render(h(TrustBadge, { type: "made_up" })), "");
  const inline = render(h(ReputationInline, { average: "4.80", count: 12, badges: ["trusted_buyer"] }));
  assert.match(inline, /4\.8/);
  assert.match(inline, /12 reviews/);
  assert.match(inline, /Trusted Buyer/);
  // The badge sits beside the separate identity "Verified" mark on a counterparty line.
  const party = render(h(PartyLine, { party: { full_name: "Karim", is_verified: true, avg_rating: "4.80", review_count: 12, community_badges: ["trusted_farmer"] }, role: "Farmer" }));
  assert.match(party, /Verified/);
  assert.match(party, /Trusted Farmer/);
  // Listing cards show the farmer's rating, review count and badge (non-interactive inside the card link).
  const card = render(h(ListingCard, { listing: {
    listing_id: "l1", crop: { crop_id: 1, name_en: "Potato", name_bn: "আলু", category: "vegetable", default_unit: "kg" },
    asking_price_per_kg: "25.00", available_qty_kg: "100.00", quantity_kg: "100.00", selling_unit: "kg", description: null,
    grade: null, harvest_date: null, available_from: null, expires_at: null, created_at: null, status: "active",
    farmer: { full_name: "Rahima", is_verified: false, avg_rating: "4.90", review_count: 7, community_badges: ["trusted_farmer"] },
    location: null, photo_url: null,
  } as never }));
  assert.match(card, /7 reviews/);
  assert.match(card, /data-badge="trusted_farmer"/);
  assert.doesNotMatch(card, /aria-haspopup/);
  // The browser never decides badges: no code sets is_verified or awards a badge.
  for (const file of ["../src/lib/review-api.ts", "../src/lib/review-format.ts"]) {
    assert.doesNotMatch(read(file), /is_verified\s*[:=]\s*true|badge_type\s*[:=]/);
  }
});

test("15. pagination and the review list query: page, size, filters; never a user id", () => {
  assert.equal(api.queryString({ page: 2, page_size: 10, with_photos: false, stars: null }), "?page=2&page_size=10");
  assert.deepEqual(api.subjectParams({ kind: "listing", listing_id: "L" }), { listing_id: "L" });
  assert.deepEqual(api.subjectParams({ kind: "order", order_id: "O", role: "driver", job_id: "J" }), { order_id: "O", role: "driver", job_id: "J" });
  assert.deepEqual(api.subjectParams({ kind: "transport_offer", transport_offer_id: "T" }), { transport_offer_id: "T" });
  assert.deepEqual(api.subjectParams({ kind: "me" }), {});
  const source = read("../src/lib/review-api.ts");
  assert.doesNotMatch(source, /user_id|rater_id|ratee_id|farmer_id|buyer_id/);
  assert.notEqual(api.subjectKey({ kind: "job", job_id: "A" }), api.subjectKey({ kind: "transport_offer", transport_offer_id: "A" }));
});

test("16. sorting and filtering: star chips, photos, reviewer role and sort", () => {
  const html = render(h(ReviewFilters, { query: { stars: 5, with_photos: true, sort: "lowest" }, onChange: noop, roles: fmt.reviewerRolesFor("farmer") }));
  assert.match(html, /aria-pressed="true"[^>]*>5 ★/);
  assert.match(html, /checked=""/);
  assert.match(html, /From buyers/);
  assert.match(html, /From drivers/);
  assert.match(html, /<option value="lowest" selected="">Lowest rated/);
  assert.deepEqual(fmt.SORT_OPTIONS.map((o) => o.value), ["newest", "highest", "lowest"]);
  assert.deepEqual(fmt.reviewerRolesFor("driver"), ["buyer", "farmer"]);
});

// ---------------------------------------------------------------------------
// 17: Bangla
// ---------------------------------------------------------------------------
test("17. every review label, reason, badge, message and count has a Bangla translation", () => {
  const english = [
    ...Object.values(fmt.CATEGORY_LABELS),
    ...fmt.REPORT_REASONS.flatMap((r) => [r.label, r.hint]),
    ...Object.values(fmt.BADGE_INFO).map((b) => b.label),
    ...fmt.SORT_OPTIONS.map((o) => o.label),
    ...fmt.REPORT_STATUS_OPTIONS.map((o) => o.label),
    fmt.BADGE_EXPLANATION,
    "You received a new review",
    "Your review received a response",
    "You earned the Trusted Farmer badge",
    "Your Reliable Driver badge was removed",
    "You can review this order once it has been delivered.",
    "Reviews are paused while this order is in dispute.",
  ];
  for (const text of english) {
    const bn = translate(text, "bn");
    assert.notEqual(bn, text, text);
    assert.match(bn, /[ঀ-৿]/, text);
  }
  assert.equal(translate("12 reviews", "bn"), "১২ টি রিভিউ");
  assert.match(translate("You can edit this review for 5 more hours.", "bn"), /^এই রিভিউটি সম্পাদনা করা যাবে আরও ৫ ঘণ্টা।$/);
  const html = renderBn(h(ReviewCard, { review: review({ permissions: { ...NO_PERMISSIONS, can_report: true } }) }));
  assert.match(html, /ফসলের মান/);
  assert.match(html, /সম্পন্ন লেনদেন/);
  const json = JSON.parse(read("../src/lib/translations-reviews.json")) as string[][];
  assert.equal(new Set(json.map((p) => p[0])).size, json.length, "no duplicate keys");
  assert.ok(json.every((p) => p.length === 2 && p[1].trim()), "every key has a Bangla text");
});

// ---------------------------------------------------------------------------
// 18-19: moderation and access
// ---------------------------------------------------------------------------
function report(overrides: Partial<Report> = {}): Report {
  const base = review({ status: "published" });
  return {
    report_id: "p1",
    reason: "misleading_photographs",
    details: "Photos are from the internet.",
    status: "open",
    created_at: "2026-12-12T00:00:00Z",
    resolved_at: null,
    reporter: { full_name: "Rahima Khatun", role: "farmer", is_verified: true },
    review: { ...base, moderation: { hidden_at: null, hidden_reason: null, hidden_by: null, history: [] } },
    ...overrides,
  };
}

test("18. moderation: reports show reason, content and history; actions follow the state", () => {
  const open = render(h(ReportCard, { report: report(), onAction: noop }));
  assert.match(open, /Misleading photographs/);
  assert.match(open, /Photos are from the internet\./);
  assert.match(open, /Fresh potatoes/);
  assert.match(open, /Hide review/);
  assert.match(open, /Dismiss report/);
  assert.doesNotMatch(open, /Restore review/);
  const hiddenReview = report({
    status: "actioned",
    review: {
      ...report().review,
      status: "hidden",
      moderation: {
        hidden_at: "2026-12-12T01:00:00Z",
        hidden_reason: "Stock photos",
        hidden_by: "Biponi Moderator",
        history: [{ action: "hide", reason: "Stock photos", moderator: "Biponi Moderator", created_at: "2026-12-12T01:00:00Z" }],
      },
    },
  });
  const hidden = render(h(ReportCard, { report: hiddenReview, onAction: noop }));
  assert.match(hidden, /Restore review/);
  assert.doesNotMatch(hidden, /Hide review|Dismiss report/);
  assert.match(hidden, /Moderation history/);
  assert.match(hidden, /Biponi Moderator/);
  assert.deepEqual(fmt.moderationActions({ status: "dismissed", review: { status: "published" } }), { canHide: true, canRestore: false, canDismiss: false });
  assert.equal(fmt.hideReasonError("  "), "Give a reason for hiding this review.");
  assert.equal(fmt.hideReasonError("x".repeat(501)), "The reason can be at most 500 characters.");
  assert.equal(fmt.hideReasonError("Abusive"), null);
});

function renderAdminRoute(role: string) {
  const user = { user_id: "u-1", role, full_name: "Test", union_id: null } as unknown as ApiUser;
  const auth: AuthContextValue = { state: { status: "authenticated", user, profile: null }, applyAccount: noop, retry: noop, logout: async () => {} };
  return renderToStaticMarkup(
    h(MemoryRouter, { initialEntries: ["/admin/reviews"] },
      h(AuthContext.Provider, { value: auth },
        h(LanguageProvider, null,
          h(Routes, null, h(Route, { element: h(AdminAccess) }, h(Route, { path: "/admin/reviews", element: h("p", null, "MODERATION") })))))),
  );
}

test("19. only moderator accounts reach the moderation page (the backend checks again)", () => {
  assert.match(renderAdminRoute("admin"), /MODERATION/);
  for (const role of ["buyer", "farmer", "driver"]) {
    const html = renderAdminRoute(role);
    assert.doesNotMatch(html, /MODERATION/, role);
    assert.match(html, /Moderators only/, role);
  }
  const app = read("../src/App.tsx");
  assert.match(app, /<Route element=\{<AdminAccess \/>\}>[\s\S]*path="\/admin\/reviews"/);
  for (const path of ["/reputation", "/reviews/:reviewId"]) assert.equal(app.split(`path="${path}"`).length - 1, 1, path);
});

// ---------------------------------------------------------------------------
// 20: eligibility and notifications
// ---------------------------------------------------------------------------
test("20. eligibility is explained in plain words; review and badge notifications open the right page", () => {
  const html = render(h(OrderReviewsView, {
    status: {
      order_id: "o1", order_status: "delivered", my_role: "buyer", reviewable: true, reason: null,
      participants: [
        { role: "farmer", full_name: "Rahima", is_verified: true, avg_rating: "4.50", job_id: null, state: "can_review", reason: null, my_review_id: null },
        { role: "driver", full_name: "Sumon", is_verified: false, avg_rating: null, job_id: "j1", state: "reviewed", reason: null, my_review_id: "r9" },
        { role: "driver", full_name: "Rafiq", is_verified: false, avg_rating: null, job_id: "j2", state: "not_yet", reason: "You can review this delivery once it is completed.", my_review_id: null },
      ],
      reviews_written: 1, reviews_possible: 3, categories: {},
    },
    onWrite: noop,
  }));
  assert.match(html, /Write a review/);
  assert.match(html, /href="\/reviews\/r9"/);
  assert.match(html, /You can review this delivery once it is completed\./);
  assert.match(html, /1\/3 reviews written/);
  const onlyJob = render(h(OrderReviewsView, {
    status: { order_id: "o1", order_status: "disputed", my_role: "buyer", reviewable: false, reason: "Reviews are paused while this order is in dispute.",
      participants: [{ role: "driver", full_name: "Sumon", is_verified: false, avg_rating: null, job_id: "j1", state: "closed", reason: "Reviews are paused while this order is in dispute.", my_review_id: null }, { role: "farmer", full_name: "Rahima", is_verified: true, avg_rating: null, job_id: null, state: "closed", reason: null, my_review_id: null }],
      reviews_written: 0, reviews_possible: 2, categories: {} },
    jobId: "j1",
    onWrite: noop,
  }));
  assert.match(onlyJob, /Sumon/);
  assert.doesNotMatch(onlyJob, /Rahima/);
  assert.match(onlyJob, /Reviews closed/);
  assert.match(onlyJob, /paused while this order is in dispute/);
  assert.equal(notificationTarget({ ref_type: "review", ref_id: "abc" }), "/reviews/abc");
  assert.equal(notificationTarget({ ref_type: "community_badge", ref_id: "b1" }), "/reputation");
  assert.equal(notificationTarget({ ref_type: "transport_job", ref_id: "j1" }), "/transport/j1");
  assert.equal(notificationTarget({ ref_type: "order", ref_id: "o1" }), null);
});
