# Individual farmers, registered farms and their verification (migration 017)

Biponi has two kinds of seller. Both use the `farmer` role, so they get the same listings,
negotiations, orders, chat and wallet.

* **Individual farmer.** A small farmer who sells their own produce. Sign-up is one short
  form with no registration numbers. A DAE Farmer Card number can be added if they have
  one, but it is not required.
* **Registered farm.** An agricultural establishment, such as a poultry, dairy, livestock or
  fish farm, a hatchery, or a large crop or mixed farm. Sign-up has five steps: account
  type, farm information, registration details, documents, review and submit.

Both start as **pending**. Each is reviewed by the **district agent** of its district.
Buyers see the badge only after approval:

* **Verified Farmer** for an individual farmer;
* **Verified Farm** for a farm. The badge sits next to the farm's name, with "Represented
  by …" beneath it.

The badge appears on listing cards, listing details, negotiations, orders and the local
listings in Market Intelligence.

> **This badge does not mean government certification.** Biponi has no connection to the
> DLS, DoF, RJSC, NBR or DAE registries. A registration number is shown to agents as
> "provided by the applicant, not confirmed with the issuing office". When agents approve,
> they confirm they reviewed the account and saw matching documents. Nothing in the app
> says "government verified" (a frontend test checks this).

## Statuses

| Status | Meaning | Badge |
|---|---|---|
| `pending` | Submitted and waiting for the district agent | no |
| `under_review` | An agent has started the review | no |
| `info_required` | The agent asked for more; the message is shown to the applicant | no |
| `verified` | Approved | **yes** |
| `rejected` | Refused with a reason; the applicant can correct and resubmit | no |
| `suspended` | An admin paused the badge with a reason | no |

`users.is_verified` is kept equal to `status == verified`, so every existing badge and
check keeps working.

### Who can do what

* **Applicant** (on the My Verification page, `/verification`):
  * edit details, registrations and documents while the status is `pending`,
    `info_required` or `rejected`;
  * resubmit;
  * change an individual account into a registered farm. Listings, orders and history
    stay with the account.
* **District agent** (Verification Management, `/agent/verifications`):
  * sees only applications reviewed by their own district;
  * can start a review, request information (message required), approve, or reject
    (reason required);
  * can add internal notes, which the applicant never sees.
* **Admin** (`/admin/verifications`):
  * sees all districts, with statistics;
  * can do everything an agent can;
  * can override a decision (a reason is required and goes into the audit history);
  * can suspend and reinstate;
  * can reassign a review to another district. This is for a farm whose main site sits
    in a different district from its account address.

Every action is recorded in `verification_events` and shown as the application's history.

## Registration numbers, by farm type

The registrations offered depend on the farm type. All of them are optional.

| Farm type | Suggested first | Also possible |
|---|---|---|
| Poultry, dairy, livestock | DLS farm registration, trade licence | TIN, BIN, RJSC, cooperative, other |
| Fish / aquaculture | DoF hatchery or fish farm registration, trade licence | same |
| Mixed / other | DLS, DoF fish farm, trade licence | same |
| Crop | trade licence | TIN, BIN, RJSC, cooperative, other |
| Individual farmer | Farmer Card | trade licence, other |

Expired registrations are flagged to the agent but not refused.

## Documents

* Accepted: photos (JPEG, PNG, WebP) and PDFs, up to 12 per account.
* Photos are shrunk on the device before sending (longest side 1600 px). PDFs may be at
  most 4 MB. This keeps every upload under Vercel's 4.5 MB request limit (see
  [media.md](media.md)). The server accepts 10 MB on a normal host and 4 MB on a
  serverless one.
* Files are stored under random keys (`verification/yyyy/mm/<hex>.ext`) in the same media
  storage as chat media, and served only through short-lived signed links. Only the
  applicant, the agent of the reviewing district and admins can get those links.
* PDFs always download, never open inline. PDFs with JavaScript, launch actions or
  embedded files are refused.

## API

| Method | Path | Who |
|---|---|---|
| GET, PUT | `/api/me/verification` | applicant |
| POST | `/api/me/verification/resubmit`, `/api/me/verification/upgrade` | applicant |
| POST, DELETE | `/api/me/verification/documents[/{id}]` | applicant |
| GET | `/api/verification/documents/{id}` | signed link |
| GET | `/api/district-agents/verifications[/{user_id}]` | agent |
| POST | `/api/district-agents/verifications/{user_id}/decision`, `/notes` | agent |
| GET | `/api/admin/verifications[/{user_id}]`, `/api/admin/verifications/stats` | admin |
| POST | `/api/admin/verifications/{user_id}/decision`, `/notes`, `/reassign` | admin |

## Migration 017

`backend/migrations/017_farm_registration_and_verification.sql` is **additive**:

* new columns on `farmer_profiles`, nullable or with defaults. Every existing farmer
  becomes `individual`, and their status is copied from `users.is_verified`;
* three new tables: `farm_registrations`, `verification_documents` and
  `verification_events`.

`017_preflight_checks.sql` checks the database first, and
`017_farm_registration_and_verification_rollback.sql` undoes the migration.

**Status (19 Dec 2026):** tested on throwaway test databases only. It has **not** been
applied to the local `biponi_dev` database or to any shared or production database.

**Apply 017 before running this code against a database.** The `FarmerProfile` model
includes the new columns, so without them every request that loads a farmer profile
answers 503 `DATABASE_OUTDATED`. That covers farmer sign-in, profiles and the marketplace
(listings join the seller's profile for the badge). The startup schema check logs the
missing columns.

## Not built yet

* more than one representative per farm, and transferring a farm to another account;
* farms verified in several districts at once (an admin reassigns the review to the main
  site's district instead);
* automatic expiry or re-verification when a registration expires;
* profile photos;
* checking numbers against government registries (no public API exists for them).

## Background research

These sources informed which registrations and documents to ask for:

* DLS e-Trade farm applicant manual:
  https://etrade.dls.gov.bd/manual/user/DLS_User_manual_Others_Farm_Applicant.pdf
* Upazila Livestock Office, farm registration services:
  http://www.dls.baliakandi.rajbari.gov.bd/en/site/page/dbYP-%E0%A6%8F%E0%A6%95-%E0%A6%A8%E0%A6%9C%E0%A6%B0%E0%A7%87
* Poultry farm registration procedure:
  https://www.wikiprocedure.com/index.php/Bangladesh_-_Apply_for_Poultry_or_Quail_or_Turkey_or_Other_Poultry_Registration
* Upazila Fisheries Office (hatchery and fish farm registration):
  http://www.fisheries.sadar.jessore.gov.bd/en
* Smallholder market access in Bangladesh:
  https://pdf.core.ac.uk/corefilesystem/pdf/1016/132653838.pdf
* The DAE Farmer Card:
  https://www.thedailystar.net/news/bangladesh/news/pm-launch-farmer-card-pahela-baishakh-4120906
  and https://www.bssnews.net/news-flash/451017

## Tests

* `backend/tests/test_verification_postgres.py`: status rules, district scope, admin
  overrides, documents, privacy.
* `frontend/tests/seller-verification.test.ts`: badges, registration rules, document
  limits, queue tabs, routes, the sign-up flow, Bangla.
* Real-browser checks of every role at 7 screen sizes, using a local harness with seeded
  data (no production data). Documents were not uploaded in a real browser.
