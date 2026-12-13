# Ratings, Reviews and Community Trust (Milestone 7)

Farmers, buyers and drivers review each other after a delivered transaction. Reviews feed
`users.avg_rating` and three community badges: Trusted Farmer, Trusted Buyer and Reliable
Driver. Everything is decided by the backend from the database. The browser never sends
who is reviewing, who is reviewed, a status or a rating total.

Code:

| Area | Files |
|---|---|
| Schema | `backend/migrations/006_ratings_reviews_and_trust.sql`, plus pre-flight and rollback scripts |
| Router | `backend/src/routers/review_router.py` |
| Eligibility | `backend/src/services/review_eligibility.py` |
| Create, edit, respond, report | `backend/src/services/review_services.py` |
| Photos | `backend/src/services/review_media_services.py` |
| Average and badges | `backend/src/services/reputation_services.py` |
| Public summaries and lists | `backend/src/services/reputation_query_services.py` |
| Moderation | `backend/src/services/review_moderation_services.py` |
| Shared rules and messages | `backend/src/services/review_common.py`, `backend/src/services/review_views.py` |
| Request and response models | `backend/src/schemas/review.py` |
| Review count and badges on other screens | `backend/src/services/reputation_brief.py` (used by `trade_common.parties` and `listing_services`) |
| Orphaned photo sweep | `backend/src/services/review_photo_sweep.py`, `backend/scripts/sweep_orphan_review_photos.py` |
| Backend tests | `backend/tests/test_reviews_postgres.py`, `backend/tests/test_migration_006.py` |
| Web app | `frontend/src/lib/review-*.ts`, `frontend/src/components/reviews/`, `frontend/src/pages/{ReputationPage,ReviewPage,AdminReviewsPage}.tsx`, `frontend/src/lib/translations-reviews.json` |
| Web app tests | `frontend/tests/reviews.test.ts` |

## Authentication

Every endpoint needs `Authorization: Bearer <Firebase ID token>` from a phone sign-in, and a
registered Biponi user. Without a token the answer is 401; a signed-in user who is not
registered gets 403.

| Who | May call |
|---|---|
| Farmers, buyers, drivers | Order review status, create, edit, photos, respond |
| Any registered user | Read a review, report a review, reputation summary, review list. Access is limited to people they can reach through a record they may see. |
| `admin` role | `/api/admin/...` moderation endpoints |

Nobody can register as `admin` (registration accepts farmer, buyer and driver only), and the
role cannot be changed through account settings. Biponi staff set it in the database.

## Eligibility rules

`review_eligibility.py` is the only place that decides who may review whom. Create and
the order review status endpoint both use it.

**Buyer and farmer.** Each may review the other when:

- the order is `delivered` or `completed`;
- the order is not `cancelled`;
- the order is not `disputed`, and has no `disputes` row that is `open` or `investigating`.

**Buyer or farmer and the driver.** Each side may review the other when:

- the driver was assigned to a transport job that carried the order;
- that job is `completed`;
- the order itself also meets the buyer-and-farmer conditions above.

The review stores the `job_id`.

**One review per delivery.** A transport job can carry several orders. A review that
involves the driver is unique per (job, reviewer, reviewed person), so one delivery is
always one review, however many orders it carried. The partial unique index
`ux_ratings_job_rater_ratee` backs this up.

**Never allowed:**

- reviewing yourself;
- a second review of the same person for the same order or delivery;
- a review by someone who did not take part. They get 404, as if the order did not exist.

**What the request supplies.** It names only `order_id`, `ratee_role` and, for driver
reviews, `job_id`. These only *select* a candidate. The people involved are always read
from `orders`, `transport_job_orders` and `transport_jobs`. If the order had exactly one
completed delivery, `job_id` may be left out and the server fills it in.

**Categories per relationship.** Categories are optional. A category that does not fit the
relationship is refused with 422.

| Reviewer → reviewed | Categories |
|---|---|
| buyer → farmer | crop_quality, product_freshness, quantity_accuracy, packaging, communication |
| driver → farmer | packaging, communication, professionalism |
| farmer → buyer | payment_reliability, communication, order_coordination, professionalism |
| driver → buyer | communication, order_coordination, professionalism |
| buyer or farmer → driver | punctuality, product_handling, communication, delivery_reliability |

The table lives in `review_common.CATEGORIES`; the database CHECK
`ck_rating_category_scores_category` allows all eleven categories, and the web app's copy
(`review-format.categoriesFor`) is compared with it by a frontend test.

## Endpoints

All paths start with `/api`. Responses never contain a `user_id`, a phone number or a
Firebase UID; people appear as `{full_name, role, is_verified}`. Times are ISO 8601 with a
timezone, and decimals are strings with two places.

| Method and path | Who | What |
|---|---|---|
| `GET /orders/{order_id}/reviews` | Farmer, buyer or driver of the order | Who you can review, who you already reviewed, and why not |
| `POST /reviews` | Farmer, buyer, driver | Write a review (201) |
| `GET /reviews/mine?page=&page_size=` | Farmer, buyer, driver | Reviews the caller wrote, newest first, hidden ones included (marked `status: "hidden"`, without the moderator's note) |
| `GET /reviews/{review_id}` | Any user | One published review. A hidden one is visible only to its author. |
| `PUT /reviews/{review_id}` | The reviewer | Replace stars, title, comment and categories, within 24 hours |
| `POST /reviews/{review_id}/response` | The reviewed person | One public response (201) |
| `POST /reviews/{review_id}/reports` | Any user except the author | Report a review (201) |
| `POST /reviews/{review_id}/photos` | The reviewer | Add one photo (multipart `file`). 201, or 200 if the same picture is already on the review. |
| `DELETE /reviews/{review_id}/photos/{media_id}` | The reviewer | Remove a photo |
| `GET /reputation` | Any user | Summary of one person: yourself, or the person selected by the query |
| `GET /reputation/reviews` | Any user | Paginated published reviews about that person |
| `GET /admin/review-reports?status=open\|dismissed\|actioned\|all` | Admin | Reports, oldest first, with the full review and its moderation history |
| `GET /admin/review-reports/summary` | Admin | `{total, open, actioned, dismissed, hidden_reviews}` for the dashboard |
| `GET /admin/reviews/{review_id}` | Admin | A review with its moderation record |
| `POST /admin/reviews/{review_id}/hide` | Admin | Hide a review (`{"reason": "..."}`) |
| `POST /admin/reviews/{review_id}/restore` | Admin | Publish a hidden review again (optional body `{"reason": "..."}`, up to 500 characters, kept in the history) |
| `POST /admin/review-reports/{report_id}/dismiss` | Admin | Close a report without changing the review |

### Selecting the person for `/reputation` and `/reputation/reviews`

People are never looked up by user id. Pass **at most one** of the following:

| Query | Person | Who may ask |
|---|---|---|
| *(none)* | yourself | anyone |
| `listing_id` | the listing's farmer | buyers (who browse the marketplace) and that farmer |
| `order_id` and `role=buyer\|farmer\|driver` (optional `job_id`) | that participant of the order | the order's buyer, farmer and delivering driver |
| `job_id` | the driver of a transport job | the job's requester, its driver, and the buyers and farmers of its orders |
| `transport_offer_id` | the driver who made the offer | the same people as for `job_id` |

Any other combination gets 422. A record the caller cannot see gets 404.

`/reputation/reviews` also accepts these filters:

- `stars` (1 to 5);
- `with_photos=true`;
- `reviewer_role=buyer|farmer|driver`;
- `sort=newest|highest|lowest` (default `newest`);
- `page` (from 1);
- `page_size` (1 to 50, default 10).

### Examples

Write a review (the buyer, after delivery):

```http
POST /api/reviews
{
  "order_id": "5f0c…",
  "ratee_role": "farmer",
  "score": 4,
  "title": "Fresh potatoes",
  "comment": "Good quality, a few bags were light.",
  "categories": {"crop_quality": 5, "quantity_accuracy": 3}
}
```

Review the driver of the delivery:

```http
POST /api/reviews
{"order_id": "5f0c…", "ratee_role": "driver", "job_id": "9a1e…", "score": 5,
 "categories": {"punctuality": 5, "product_handling": 5}}
```

Response (`ReviewOut`, as the reviewer sees it):

```json
{
  "review_id": "c3d2…", "score": 4, "title": "Fresh potatoes",
  "comment": "Good quality, a few bags were light.",
  "categories": [{"category": "crop_quality", "score": 5}, {"category": "quantity_accuracy", "score": 3}],
  "photos": [],
  "reviewer": {"full_name": "Dhaka Fresh Mart", "role": "buyer", "is_verified": false},
  "reviewee": {"full_name": "Rahima Khatun", "role": "farmer", "is_verified": true},
  "verified_transaction": true,
  "created_at": "2026-12-14T09:12:03.120+00:00", "edited_at": null, "response": null,
  "order_id": "5f0c…", "job_id": null, "status": "published",
  "is_mine": true, "is_about_me": false,
  "permissions": {"can_edit": true, "can_add_photos": true, "can_respond": false,
                  "can_report": false, "edit_deadline": "2026-12-15T09:12:03.120+00:00"}
}
```

`order_id`, `job_id` and `status` are filled in only for the reviewer, the reviewed person
and moderators. Everyone else gets `null`.

Reputation summary (`GET /api/reputation?listing_id=…`):

```json
{
  "full_name": "Rahima Khatun", "role": "farmer", "is_verified": true,
  "member_since": "2026-03-02T10:00:00+00:00",
  "average_rating": "4.80", "review_count": 6,
  "distribution": {"1": 0, "2": 0, "3": 0, "4": 1, "5": 5},
  "category_averages": {"communication": "4.50", "crop_quality": "4.83"},
  "photo_review_count": 2, "completed_transactions": 9,
  "badges": [{"badge_type": "trusted_farmer", "earned_at": "…", "review_count": 6,
              "average_rating": "4.83", "counterparty_count": 4,
              "explanation": "This badge is earned through successful transactions and positive reviews from other Biponi users. It represents community trust, not identity or document verification."}],
  "is_me": false
}
```

`is_verified` is identity verification by staff. It is reported separately from
`badges` and is never changed by reviews.

Order review status (`GET /api/orders/{id}/reviews`, as the buyer):

```json
{
  "order_id": "5f0c…", "order_status": "delivered", "my_role": "buyer",
  "reviewable": true, "reason": null, "reviews_written": 1, "reviews_possible": 2,
  "participants": [
    {"role": "farmer", "full_name": "Rahima Khatun", "is_verified": true, "avg_rating": "4.80",
     "job_id": null, "state": "reviewed", "reason": null, "my_review_id": "c3d2…"},
    {"role": "driver", "full_name": "Sumon Ali", "is_verified": false, "avg_rating": null,
     "job_id": "9a1e…", "state": "can_review", "reason": null, "my_review_id": null}
  ],
  "categories": {"farmer": ["crop_quality", "quantity_accuracy", "communication"],
                 "driver": ["punctuality", "product_handling", "communication", "professionalism"]}
}
```

Each participant's `state` is one of:

- `can_review`;
- `reviewed`;
- `not_yet`: the order or delivery is not finished;
- `closed`: the order is cancelled or disputed.

## Editing, responses and reports

**Editing.** Only the reviewer, and only within **24 hours** of writing the review, measured
by the database clock. The review must also:

- be published;
- have no response yet (a response must never end up answering a different text);
- belong to an order that is still not cancelled or disputed.

Every field is validated again. The order, the reviewed person, the delivery and
`created_at` never change. `edited_at` and `updated_at` are set, and the average and badge
are recalculated.

**Responses.** Only the reviewed person may respond, once per review, with 1 to 1,000
characters. A response does not change the review. The reviewer is notified.

**Reports.** Anyone who can see a review may report it, except its author, once per review.
Reasons are `fake`, `abusive`, `spam`, `irrelevant`, `misleading_photographs` and `other`, with optional details of
up to 1,000 characters. A report never hides or deletes anything by itself, and report
details are shown only to moderators.

## Photos

Each review can have up to **3** photos, at most **5 MB** each, in JPEG, PNG or WebP. The
reviewer adds them one at a time after creating the review, while the review can still be
edited.

**Validation.** `image_files.clean_image` (the same code as listing photos) decides the
type from the file's bytes, never the name or `Content-Type`. It refuses files it cannot
parse and removes metadata (GPS, device, time). Oversized files get 413, other types 415,
and broken files 422.

**Storage.** Photos go to the same Supabase bucket as listing photos (`LISTING_PHOTOS_BUCKET`).
The path is `reviews/{review_id}/{random uuid}.{jpg|png|webp}`, a CHECK constraint enforces
that format, and uploads use `x-upsert: false`, so nothing is ever overwritten. The
service-role key is used only by the backend.

**Upload steps:**

1. Run quick checks without holding locks.
2. Store the file.
3. Lock the review row, check everything again, and insert the `review_media` row at the
   first free position.
4. If step 3 fails, delete the file again.

The same picture uploaded twice is returned as it is (200), and nothing is stored twice.

**Deleting.** The row is removed first, then the file.

## Average rating and badges

**Which reviews count.** Both `users.avg_rating` and the badges count only reviews that:

- are `published`;
- were written through this API, so the roles are recorded;
- belong to an order that is `delivered` or `completed`, and not disputed.

**When numbers are recalculated.** The average and the badge are recalculated in the same
transaction whenever a review is created, edited, hidden or restored. That transaction
first locks the reviewed person's `users` row (`SELECT … FOR UPDATE`), so simultaneous
reviews of one person are applied one after the other and none is lost. `avg_rating` is
`NULL` while there are no counted reviews.

**Badge type.** The badge follows the person's role: farmer → Trusted Farmer, buyer →
Trusted Buyer, driver → Reliable Driver. It is earned from counted reviews **about that
role**.

**Badge conditions.** All three must hold:

- at least `TRUST_BADGE_MIN_REVIEWS` reviews (default 5);
- an average of at least `TRUST_BADGE_MIN_AVERAGE` (default 4.5), on the same two-place
  rounding that users see;
- from at least `TRUST_BADGE_MIN_REVIEWERS` different people (default 3).

**Counting.** Driver reviews are counted per delivery and reviewer, never per order.
Orders without reviews never earn a badge.

**Badge lifecycle:**

- There is one row per person and badge (`uq_community_badges_user_type`).
- When the person stops qualifying, the badge is set to `revoked`, with `revoked_at`.
- If they qualify again later, it becomes `active` again with a new `earned_at`.
- A notification is sent only when the state changes, so recalculating never notifies twice.

**Separate from identity verification.** `users.is_verified` and `verified_badges` are
never read or written by this feature.

## Notifications

The feature uses the existing `system` notification type, so the `notifications` CHECK
constraint is unchanged. `ref_type` tells the app what `ref_id` points to.

| Event | Recipient | `ref_type` / `ref_id` | Title |
|---|---|---|---|
| New review | Reviewed person | `review` / review id | You received a new review |
| Response | Reviewer | `review` / review id | Your review received a response |
| Badge earned or earned again | Badge holder | `community_badge` / badge id | You earned the Trusted Farmer badge (or Trusted Buyer, Reliable Driver) |
| Badge revoked | Badge holder | `community_badge` / badge id | Your Trusted Farmer badge was removed (or Trusted Buyer, Reliable Driver) |

Titles and badge bodies are fixed English strings that the web app translates (they are
keys in `translations-reviews.json`). Review bodies carry only names and numbers, so they
read the same in both languages: a new review is `"<reviewer> · ★ 4/5"`, a response is the
responder's name. The bell opens `/reviews/{id}` for `review` and `/reputation` for
`community_badge` (`transport-format.notificationTarget`).

## Moderation

Moderators are users with the `admin` role.

**Hiding a review.** Hide sets `status = hidden`, `hidden_at`, `hidden_by` and
`hidden_reason`, and marks the review's open reports `actioned` (with `resolved_by` and
`resolved_at`). A hidden review:

- disappears from every public list and summary;
- stops counting at once;
- returns 404 to everyone except its author, who sees `status: "hidden"` but not the
  moderator's reason;
- cannot be edited, responded to or reported.

**Restoring.** Restore publishes the review again and recalculates. `hidden_by` and
`hidden_reason` keep the last hide decision.

**Dismissing.** Dismiss closes a report without changing the review.

**Moderation history.** Every hide and restore also inserts a row into
`review_moderation_events` (review, moderator, `hide` or `restore`, reason, time) in the same
transaction as the change, so a decision and its record are saved together or not at all.
A refused action (hiding a hidden review, restoring a published one) records nothing. A hide
always has a reason; a restore may have one. The table is append-only: triggers refuse
`UPDATE`, `DELETE` and `TRUNCATE`, and its foreign keys use `RESTRICT`, so a reviewed rating or
a moderator with history cannot be deleted either. Moderators see the history, oldest first,
in `moderation.history`; nobody else ever does.

## Reputation on other screens

`Party` (orders, negotiations, samples, deliveries) and `FarmerPublic` (listing cards and
details) carry two extra fields next to `avg_rating`:

- `review_count`: counted reviews of that person;
- `community_badges`: active badge types, e.g. `["trusted_farmer"]`.

`reputation_brief` computes them for a whole page of people in one query, so a page of
listing cards costs no extra round trip per card. The fields are additive; nothing that was
there before changed.

## Disputes

Biponi has no endpoint or service that opens, escalates or resolves a dispute yet; disputes
are only read. Reviews of a disputed order stop counting in public summaries, lists and the
`review_count` above at once, because those read the dispute state directly. For the stored
numbers (`users.avg_rating` and badges) there is a hook:
`reputation_services.sync_order_reputation(db, order_id)`. Whatever code later writes
disputes must call it in the same transaction, after writing the dispute. It locks everyone
reviewed on the order (in id order, so two calls never deadlock) and recalculates them. It is
tested, but nothing calls it today, because there is no dispute write path to call it from.

## Orphaned photo sweep

If the server stops between storing a review photo and saving its row, the file has no row.
It is never shown. To find and remove such files:

```bash
cd backend
.venv312/Scripts/python.exe scripts/sweep_orphan_review_photos.py               # dry run (default)
.venv312/Scripts/python.exe scripts/sweep_orphan_review_photos.py --execute     # delete what the dry run lists
```

- Dry run is the default: it lists `would delete: reviews/...` and deletes nothing.
- `--execute` is required to delete.
- Files younger than `--min-age-hours` (default 24, at least 1) are skipped, so uploads in
  progress are safe.
- A path referenced by any `review_media` row is never deleted. The references are read
  again, read-only, just before deleting.
- Only paths under `reviews/` are considered.
- It never runs on startup or on a schedule.

## Web app

| Where | What |
|---|---|
| Listing cards | Farmer's average, number of reviews and badge (the explanation is the badge's description, since the whole card is a link) |
| Listing details (buyers) | Average, number of reviews opening the farmer's reviews, badges with an explanation popover |
| Negotiations, orders, samples | Counterparty's reviews count and badges; "See reviews" on orders, and on negotiations for buyers |
| Order page | "Reviews" section: who you can review, who you reviewed, and why not yet. The form opens in a dialog. The transport section shows again (it had been overwritten in merge 44a9261). |
| Delivery page | Driver reviews for the buyer and farmer, reputation links for the order's parties, and "Review this delivery" for the buyer, farmer and assigned driver |
| Transport offers | "Driver reviews" on each driver's offer, for the requester and the order's parties |
| `/reputation` | Own summary and reviews received, plus "Reviews I wrote" (editable within the window). Linked from the account menu and Account settings. |
| `/reviews/:id` | One review with the actions the backend allows (edit, respond, report); review notifications open it |
| `/admin/reviews` | Moderation dashboard for admin accounts (counts, reports, history, hide, restore and dismiss with confirmation). Admins reach it from the "not available in the marketplace app" screen. |

The form saves the text first, then sends each photo, with its own progress, through
`POST /reviews/{id}/photos`. A photo that fails can be retried or removed without sending the
review again. The submit button is disabled and guarded while a request is in flight. The
browser checks the same limits as the server (stars, 80 and 2,000 characters, the categories
that fit, JPEG/PNG/WebP, 5 MB, 3 photos), but the server decides. Every visible string has a
Bangla translation in `translations-reviews.json`.

## Errors

All errors have the shape `{"detail": "<message>"}`. The messages are fixed strings in
`review_common.py`, so the frontend may match them.

| Status | When |
|---|---|
| 401 | No token, or an invalid one |
| 403 | Wrong role (for example a buyer calling `/admin/...`, or an admin writing a review); editing someone else's review; responding when you are not the reviewed person; reporting your own review |
| 404 | Order, review, photo, person or report not found, or not visible to you |
| 409 | Not delivered yet; cancelled; disputed; delivery not completed; already reviewed; already responded; already reported; past the 24-hour window; review has a response; review hidden; 3 photos already |
| 411 / 413 / 415 / 422 | Photo upload: size unknown / too large / not JPEG, PNG or WebP / unreadable or missing |
| 422 | Invalid body: unknown fields, out-of-range stars, text too long, a category that does not fit, wrong `job_id`, self-review |
| 502 | Photo storage failed (nothing is saved) |
| 503 | Photo storage not configured, or the database is busy (lock timeout); retry |

## Configuration

All settings are optional and read from the environment each time a badge is
recalculated. An invalid value falls back to the default and logs a warning.

| Variable | Default | Allowed |
|---|---|---|
| `TRUST_BADGE_MIN_REVIEWS` | 5 | whole number 1 to 1000 |
| `TRUST_BADGE_MIN_AVERAGE` | 4.5 | number 1 to 5 |
| `TRUST_BADGE_MIN_REVIEWERS` | 3 | whole number 1 to 1000 |

Photos reuse the existing `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` and
`LISTING_PHOTOS_BUCKET`. Without them, photo upload answers 503 and the rest of the feature
works.

Changing a threshold does not touch existing badges until the next review event for that
person.

## Testing locally

The tests need a throwaway PostgreSQL. The database name must end in `_test` or `_it`.
Production Supabase is never used.

```bash
cd backend
BIPONI_PG_TEST_URL="postgresql://postgres@127.0.0.1:54329/reviews_test" \
  .venv312/Scripts/python.exe -m pytest -q tests/test_migration_006.py tests/test_reviews_postgres.py
```

Each test rebuilds the schema from migrations 000 to 006. Firebase is mocked, and Supabase
Storage is an in-memory fake. `test_acceptance_scenario_with_web_app_payloads` walks one
order from "not yet" to reviews, photos, an edit, a response, reports and moderation, with
the bodies the web app sends.

Web app tests (no browser, no network):

```bash
cd frontend
node --test tests/reviews.test.ts
```

## Known limitations

- **No dispute write path.** Stored averages and badges follow a dispute only once the code
  that will write disputes calls `sync_order_reputation`, or at the next review event for
  that person (see Disputes). Public summaries, lists and counts follow at once.
- **Farmers reach "My reputation" from Account settings and notifications.** The farmer
  dashboard navbar is a protected file and was not changed.
- **Farmers cannot open a buyer's full review list from a negotiation.** No record
  identifies the buyer to a farmer before an order exists. The buyer's review count and
  badges still show. Once there is an order, "See reviews" works from the order.
- **Reviews written before 006 do not count.** Such rows (none are known) have no roles,
  are not counted, and cannot be edited.
