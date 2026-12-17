# Payments, wallets, cash on delivery and settlement

This document covers how money moves through Biponi: how buyers pay, how farmers and
drivers are paid, and how admins settle it. It is written for the developers and admins who
run the system.

Status (15 December 2026): the code is complete and tested against a mocked bKash and a
disposable PostgreSQL database. **No real bKash sandbox or production call has been made.**
Migration 009 has **not** been applied to the shared development database or to production.
See [What is not verified yet](#what-is-not-verified-yet).

---

## 1. What a buyer, farmer, driver and admin can do

| Who | What |
| --- | --- |
| Buyer | Open `/orders/:id/checkout` and pay with **bKash** (they are sent to bKash's own page) or choose **cash on delivery (COD)**. They see a 6-digit delivery code for COD, confirm receipt when there was no Biponi transport, ask for a refund, and see every payment at `/payments`. |
| Farmer | See whether the buyer has paid (order page, and badges in `/orders`). When they hand over the crop themselves and the buyer pays cash, they record it with the buyer's code. Their **wallet** (`/wallet`) shows earnings, history, withdrawals, COD cash and their bKash payout number. |
| Driver | Record COD cash at delivery from the job page (amount and the buyer's code). Same wallet as farmers, for delivery earnings. |
| Admin | `/admin/finance`: ledger balances and checks, payments (search, detail, refunds), refunds to approve and process, withdrawals to send by hand, payout numbers to verify, COD cash to reconcile or unlock, fees and commissions (versioned), and the audit log. |

## 2. How the pieces fit

```
Browser ──► FastAPI routers ──► services ──► PostgreSQL (migration 009 tables + ledger)
                                   │
                                   └──► PaymentProvider (BkashProvider, or a fake in tests)
```

* `backend/src/services/payment_provider.py`: the only code that talks to bKash
  (Tokenized Checkout v2: grant token, create, execute, query, refund, refund status). Other
  providers can be added behind the same `PaymentProvider` protocol.
* `payment_services.py`: starts bKash payments, handles the return from bKash, verifies
  every payment with bKash, COD choice, receipt confirmation, stale-payment reconciliation.
* `settlement_services.py`: shares money out when an order is delivered (the
  "allocation"), COD collection with the delivery code, COD reconciliation.
* `refund_services.py`: buyer requests, admin approval and processing, ledger reversals.
* `wallet_services.py`: balances, history, payout numbers, withdrawals (manual payouts).
* `finance_admin_services.py`: overview, lists, settings versions, audit log, ledger check.
* `payment_hooks.py`: the small calls the existing order, transport and delivery code makes
  (order cancelled, driver assigned, transport cancelled, delivered). Each hook does nothing
  before migration 009 is applied, so older databases keep working.
* Routers: `payment_router.py` (`/api/payments/*`, `/api/orders/{id}/payment*`,
  `/api/orders/{id}/cod*`), `wallet_router.py` (`/api/wallet/*`, farmers and drivers),
  `finance_admin_router.py` (`/api/admin/finance/*`, admins).
* Frontend: `src/lib/payment-api.ts`, `payment-types.ts`, `payment-format.ts`;
  `src/components/payments/*`, `src/components/finance/*`; pages `CheckoutPage`,
  `BkashReturnPage`, `PaymentsPage`, `WalletPage`, `AdminFinancePage`.

## 3. What an order costs

The server computes every amount; the browser never sends one it calculated.

```
total = crop price (order total)
      + delivery fee        (the agreed fare share, only if the buyer asked for transport)
      + platform fee        (buyer_platform_fee_pct × crop price + buyer_platform_fee_fixed)
      + COD fee             (only when paying cash)
      − discount            (always 0 for now)
due   = total − paid
```

Fees and commissions live in `finance_settings`. Each change adds a new row (rows are
never edited), and a payment keeps the version it was charged under.

When an order is delivered and fully paid, it is **allocated**:

* farmer net = crop price − farmer commission (and − the fare, when the farmer asked for transport);
* driver net = fare − driver commission;
* Biponi revenue = platform fee + COD fee + both commissions.

Anything left in the order's escrow (an overpayment) is refunded automatically.

## 4. The ledger

Every money movement is a **journal** of signed **entries** (debit positive, credit
negative) that must add up to zero. A deferred database trigger rejects any journal that
does not balance, and other triggers block `UPDATE`, `DELETE` and `TRUNCATE` on the ledger,
payment events, audit log and settings. Corrections are always new journals.

| Account | Meaning |
| --- | --- |
| `platform_cash` | Money Biponi holds (received by bKash, or remitted cash) |
| `order_escrow` (per order) | Paid but not yet shared out |
| `platform_revenue` | Biponi's fees and commissions |
| `wallet_pending` (per user) | Earnings waiting for COD cash to be reconciled |
| `wallet_available` (per user) | Earnings that can be withdrawn |
| `payout_hold` (per user) | Withdrawals requested, not yet sent |
| `cash_held` (per collector) | COD cash a driver or farmer holds for Biponi |

Journals have a unique key, so repeating an operation (a duplicate callback, a retry)
cannot post twice: `payment:<id>`, `cod:<collection>`, `alloc:<order>`, `codrec:<collection>`,
`refund:<id>`, `payout-hold:<id>`, `payout-release:<id>`, `payout-done:<id>`.

`GET /api/admin/finance/overview` reports whether the whole ledger balances.

## 5. Flows

### bKash

1. The buyer presses **Pay with bKash**. The browser sends only a fresh idempotency key.
2. The server computes the amount, stores an `initiated` payment and calls bKash *create*
   outside the database transaction. bKash returns its payment page URL.
   A second press with the same key, or while a session with more than 5 minutes left
   exists, returns the same session.
3. The buyer enters their number, OTP and PIN **on bKash's page only**.
4. bKash sends the browser to `PAYMENT_RETURN_BASE_URL/payments/bkash/return?paymentID=…&status=…`.
   That page posts the payment id to `POST /api/payments/bkash/callback`.
   **The status on the URL is never trusted.**
5. The server claims the payment (`initiated` → `verifying`, so two callbacks cannot both
   run), calls bKash *execute* (or *query* if bKash says it was already executed), and
   checks the amount, currency, invoice number, payment id and that the transaction id is
   new. Only then is it `paid` and posted to the ledger. A mismatch marks it `failed` and
   alerts admins.
6. Timeouts leave it `verifying`. The return page polls, the order page refreshes, and
   `POST /api/admin/finance/payments/reconcile` asks bKash about every payment left
   unfinished for more than two minutes. Checkout sessions that pass their 60-minute expiry
   without being paid are marked expired. Execute is sent **once** per payment (bKash runs a
   payment id only once): a `verifying` payment is settled by Query Payment alone. If bKash
   still reports it `Initiated` 15 minutes after that execute, it did not go through and the
   payment is marked `failed`, so the buyer can pay again.

A payment that succeeds for an order that was cancelled meanwhile is refunded
automatically.

### Cash on delivery

1. The buyer chooses COD (allowed before delivery, within `cod_max_amount`). They get a
   6-digit **delivery code** that only they can see.
2. The collector is the assigned driver once the delivery is under way. With no Biponi
   transport, the farmer is the collector.
3. On handover the collector enters the exact amount and the buyer's code. Five wrong codes
   lock the collection until an admin unlocks it. A farmer's handover also marks the order
   delivered.
4. The cash is now `cash_held` by the collector. Allocation puts everyone's share in
   `wallet_pending`.
5. The collector hands Biponi the cash minus their own share. The admin records it under
   **Cash on delivery → Reconcile**, with a reference. Pending earnings become available.

### Refunds

* The buyer asks from the order page (after payment), or an admin starts one from a payment.
* The admin approves it with a split (crop price, delivery fee, platform fees). The server
  caps it at what is still refundable.
* Processing a bKash payment calls bKash *refund* (outside the transaction; a retry checks
  refund status first). A COD payment is refunded by hand, and the admin records the reference.
* Before allocation the money comes out of escrow. After allocation it is reversed
  proportionally from the farmer's and driver's wallets and Biponi's revenue (new entries;
  history is never edited). A wallet may go negative if the money was already withdrawn;
  the next earnings cover it.

### Withdrawals (manual)

**bKash Tokenized Checkout has no payout or disbursement API, and Biponi does not pretend
to send money.** Payouts are manual:

1. A farmer or driver saves a bKash number (`/wallet` → bKash number). An admin verifies it,
   for example by checking it against the registered phone or by calling.
2. They request a withdrawal of at least `min_withdrawal`. The amount moves to `payout_hold`.
   Only one withdrawal can be open at a time.
3. An admin approves it, sends the net amount from Biponi's own bKash merchant or agent
   account (outside Biponi), and records the bKash transaction id with **Mark as sent**.
   Rejecting it or marking it failed returns the money to the wallet.

The money a person can withdraw is their available balance minus any COD cash they still hold.

## 6. Configuration

All settings are backend environment variables (`backend/.env`; see `backend/.env.example`).
**Nothing bKash-related is ever in the frontend.**

| Variable | Notes |
| --- | --- |
| `BKASH_ENVIRONMENT` | `sandbox` or `production`. Setting it turns bKash on (with the credentials below). Empty: bKash stays off. `BKASH_MODE` is the older name and still works; the two must not disagree. |
| `BKASH_ENABLED` | Optional override: `false` keeps bKash off even when `BKASH_ENVIRONMENT` is set. |
| `BKASH_BASE_URL` | Optional in sandbox (defaults to `https://tokenized.sandbox.bka.sh/v2/tokenized-checkout`); **required** in production, from the merchant onboarding documents. |
| `BKASH_USERNAME`, `BKASH_PASSWORD`, `BKASH_APP_KEY`, `BKASH_APP_SECRET` | Merchant credentials from bKash. Never commit them. |
| `BKASH_ALLOW_PRODUCTION` | Must be `true` as well before production mode is used. |
| `BKASH_TIMEOUT_SECONDS` | 5 to 60, default 30. |
| `BKASH_AUTH_SCHEME` | `raw` (default, as in bKash's samples) or `bearer`. The client switches by itself, once, if bKash refuses one form. |
| `BKASH_TOKEN_CACHE_FILE` | Optional, for local development, e.g. `.bkash_token_cache.json` (git-ignored). Keeps the access token across restarts of a reloading dev server. |
| `PAYMENT_RETURN_BASE_URL` | The frontend origin bKash sends buyers back to. Must be https, or localhost in development. In the sandbox it defaults to the first `CORS_ORIGINS` entry (`http://localhost:5173`); required in production. |

If anything is missing, bKash is reported as unavailable: the admin overview shows the
reason, buyers see that bKash is not available, and COD keeps working. Admins can also
switch bKash and COD off in **Finance → Fees**.

**Credentials alone do not turn bKash on.** Before checkout offers bKash, the backend asks
bKash for an access token (`BkashProvider.ready`). If bKash refuses (wrong credentials, wrong
environment, bKash down), bKash stays off, the admin overview shows why, and the check is not
repeated for ten minutes. A success is trusted for five minutes, and the token itself is
reused for about 55 minutes.

Tokens: bKash blocks an app for an hour after more than **two Grant/Refresh calls in an
hour**. The client therefore renews with the refresh token (`/auth/refresh-token`) about five
minutes before expiry, and never makes a third token request within an hour itself: it
reports bKash as unavailable instead. If bKash refuses a token in the middle of a call (HTTP
401/403 or code 2079), the same call is repeated once with the other Authorization form, then
once with a new token. A refused token means bKash did nothing, so the repeat cannot pay
twice. The token lives in memory (and in `BKASH_TOKEN_CACHE_FILE` when set). Run a single
backend worker, or share the cache, before running several.

Why bKash showed "bKash payment is not available right now" (17 Dec 2026): none of the
`BKASH_*` variables, and no `PAYMENT_RETURN_BASE_URL`, were set in the backend environment, so
`BKASH_ENABLED` was false and no provider was created. The code was complete; the
configuration was missing.

### Sandbox checklist (when credentials arrive)

1. Put the sandbox credentials issued for Biponi in `backend/.env` (never in the frontend, never
   in git):
   ```
   BKASH_ENVIRONMENT=sandbox
   BKASH_USERNAME=...
   BKASH_PASSWORD=...
   BKASH_APP_KEY=...
   BKASH_APP_SECRET=...
   BKASH_TOKEN_CACHE_FILE=.bkash_token_cache.json
   ```
   Start the backend from `backend/` and the frontend on `http://localhost:5173`. Open
   **Admin → Finance**: it should say "bKash sandbox (test) account connected". If it shows a
   reason instead, fix that first. Avoid restarting the backend repeatedly while testing,
   because of the two-tokens-an-hour limit.
2. Apply migration 009 to a **disposable or staging** database (see below), never production first.
3. Pay a test order with the sandbox wallet numbers, OTP and PIN that bKash issued with the
   sandbox credentials. bKash's public documentation does not list test wallets. Use the
   wallets bKash provides for the insufficient-balance and debit-block cases to check that the
   payment ends as `failed` with the matching message, and that the order stays unpaid with
   transport locked.
4. Check: the payment becomes `paid` with a transaction id; the admin overview shows the
   ledger balanced; a cancel on bKash's page shows "Payment cancelled"; closing the tab
   during payment and then running **Check unfinished bKash payments** settles it.
5. Try a refund in the sandbox (refund permission must be enabled on the merchant account).
6. Only after all of this, and with production credentials and `BKASH_ALLOW_PRODUCTION=true`,
   consider production.

Points from bKash's developer documentation (developer.bka.sh, Tokenized Checkout v2) that the
client follows and the sandbox must confirm:

* **Authorization header:** the client sends the bare `id_token`, as bKash's own request
  samples do. The reference table calls it a Bearer token. If the sandbox answers 401 on
  `/payment/create`, try the `Bearer ` prefix first.
* **Invoice field name:** create and execute return `merchantInvoiceNumber`, but query returns
  `merchantInvoice`. The client reads both, so the invoice check also runs after a query.
* **Already-completed codes:** 2062, 2068, 2117 and 2119 all mean "already executed or
  completed". The client then queries the payment instead of marking it failed.
* **Refund status:** the response lists every refund of the payment in `refundTransactions[]`.
  The client reports the newest one. bKash allows at most 10 refunds per payment within
  60 days, and refuses a duplicate refund within 10 minutes.
* **Tokens:** grant and refresh together are limited to two calls an hour, and a breach blocks
  the app for an hour. The client caches one token for about 55 minutes, renews it with the
  refresh token, and never makes a third request in an hour.
* **Declines:** execute errors 2023 (insufficient balance), 2037/2038/2080/2081 (account blocked
  for payments), 2010–2017 (OTP/PIN) and 2018/2019 (time ran out) end the payment as `failed`
  with a clear reason. When bKash refuses an execute outright (HTTP 4xx) and its query shows
  nothing captured, the payment is failed too, because a payment id can be executed only once.
* **`mode`** is not a v2 create field and is never sent.
* **Callback signature:** the callback URL carries `paymentID`, `status` and `signature`.
  The signature is not verified, because the documentation does not say how. The callback
  is never trusted on its own: every return is checked with Execute/Query on the server.

## 7. Migration 009

* `backend/migrations/009_preflight_checks.sql`: read-only checks to run first.
* `backend/migrations/009_payments_and_settlement.sql`: additive only. It creates 10 tables,
  functions, triggers and RLS, changes no existing table or row, and is safe to run twice.
  It seeds one `finance_settings` row with **zero fees**, COD on and a ৳100 minimum withdrawal;
  admins set real fees in **Finance → Fees**.
* `backend/migrations/009_payments_and_settlement_rollback.sql`: drops the 10 tables and their
  functions. **It destroys all payment and ledger data.** Use it only on a test database,
  or after exporting the data.

Before 009 is applied, the app keeps working: payment endpoints answer 503 with "Payments
are not available yet", the order page hides the payment section, and orders, deliveries
and cancellations behave as before.

## 8. Security

* Biponi never asks for, sees or stores a bKash PIN or OTP. The checkout has no such fields.
* A payment is `paid` only after the server has verified it with bKash. The return URL's
  status, redirects and anything the browser says are never trusted.
* Amount, currency, invoice and payment id are checked, and the transaction id must be
  unique, which stops replay.
* Idempotency keys, unique constraints, row locks and the `initiated → verifying` claim stop
  double charges, double callbacks and double withdrawals. Tests cover concurrent callbacks
  and concurrent withdrawals.
* Ownership, roles, amounts, balances and commissions come from the verified token and the
  database, never from the browser.
* Payer numbers are masked (`017*****678`). Raw provider responses are stored through an
  allow-list (no tokens). Admins see full payout numbers because they must send money to them.
* The ledger and audit log are append-only (database triggers), and every admin finance
  action is written to the audit log.

## 9. Tests

* `backend/tests/test_payments_postgres.py`: 19 tests on real PostgreSQL with a fake bKash.
  They cover the full bKash flow, a forged success, amount and transaction mismatches, replay,
  timeouts and reconciliation, idempotency and resume, provider off, open group deals, COD by
  driver and by farmer, wrong-code lock, switching methods, the COD limit, refunds before and
  after allocation, withdrawals, permissions and privacy, settings versions, the append-only
  and balanced ledger, behaviour before 009, and concurrent callbacks and withdrawals.
* `backend/tests/test_payment_provider.py`: the bKash client against a mocked HTTP transport,
  plus configuration gating.
* `backend/tests/test_migration_009.py`: applying twice, constraints, preflight is read-only,
  rollback and reapply.
* `frontend/tests/payments.test.ts`: input rules, what requests carry, no PIN/OTP fields,
  component renders (English and Bangla), routes, menus and notification links.

Run the PostgreSQL tests against a **disposable** database only:

```
BIPONI_PG_TEST_URL=postgresql://postgres@127.0.0.1:54329/scratch_test \
  backend/.venv312/Scripts/python.exe -m pytest backend/tests -q
```

## 10. Advance, part payment and baki (migration 012)

The payment terms extend this payment system: the same order payments, ledger, COD
collection and settlement. There is no separate payment system, and no loans, interest,
credit scores or penalties.

**Agreement.** A payment arrangement is proposed with an offer (`payment_terms`,
`advance_amount`, `balance_due_date`). The other side agrees to it only by accepting that
offer, and accepting copies the terms onto the order. A buyer can propose baki, but only the
farmer's acceptance makes it binding. Once on the order, the terms are not changed.

| Arrangement | Before delivery | After delivery |
|---|---|---|
| `full_advance` | everything (COD refused) | — |
| `on_delivery` | nothing | everything (bKash or cash to the driver) |
| `partial_on_delivery` | the advance | the rest on delivery |
| `partial_due_date` | the advance | the rest by `balance_due_date` |
| `deferred` (baki) | nothing | everything by `balance_due_date` |

The advance is a share of the goods total. Delivery and fees are added on top and fall in the
balance. The due date must fall between the delivery date and 180 days from now.

**Paying.** `POST /api/orders/{id}/payments/bkash` takes `pay: "due_now" | "all"` and never an
amount. `due_now` charges exactly what the arrangement asks for now: the advance before
delivery, or the balance once it is payable. The buyer can also pay everything early. Each
instalment is an ordinary order payment, split goods first. The order row is locked and only
one payment can be live, so nothing is paid twice and nothing is overpaid. The escrow is
shared out once, when the order is delivered and fully paid.

**Reference case** (in `backend/tests/test_payment_terms_postgres.py`): goods 10,000, delivery
1,000, fees 0, advance 3,000.

* The buyer pays 3,000 first.
* The farmer is still owed 7,000, and the buyer still owes 8,000.
* After delivery and the 8,000 balance, the farmer has earned 10,000, the driver 1,000, and
  the buyer has paid 11,000.
* Each of these is posted once.

**Cash.** When the driver collects a cash balance, it is recorded as cash to remit (a
liability), never as the driver's earnings. The driver's earnings are the fare only.

**Baki pages.**

* `/baki` shows a buyer what they still owe and a farmer what they are still owed for their goods.
* `/admin/baki` shows every outstanding balance, overdue ones first.
* Overdue balances are only marked as overdue.
* The farmer or an admin can send the buyer an in-app reminder: at most one per order every 24 hours, and only when something is payable.

## 11. Biponi confirmation fee and buyer-arranged transport (17 Dec 2026)

The **Biponi confirmation fee** is the existing buyer platform fee
(`buyer_platform_fee_pct × crop price + buyer_platform_fee_fixed`, Decimal on the server,
from `finance_settings`). There is no new setting and no new table. Only the buyer pays it.
The farmer never does.

* Every bKash payment now covers the fee first (`INSTALMENT_ORDER` puts `platform_fee`
  before the crop price). The buyer can also pay **only the fee**: `POST
  /api/orders/{id}/payments/bkash` with `pay: "fee"`. The server works out the amount, and
  the browser never sends one. If nothing is left to pay, the server answers 409.
* **The fee unlocks transport.** `POST /api/orders/{id}/transport` refuses (409) until
  the order's settled `platform_fee` parts cover the fee. A failed, cancelled or pending
  bKash payment settles nothing, so it never unlocks transport. A repeated callback is
  credited once (the existing idempotent ledger). Choosing cash on delivery does not unlock
  transport either, because the cash has not been collected yet.
* **Orders from before this change:** the fee is whatever their settled parts already
  cover. An order with no fee (fee settings of 0) has nothing to wait for. A database
  before migration 009 has no payments, so it is never blocked.
* Checkout shows the crop subtotal, the Biponi confirmation fee, the driver delivery fee
  (once a driver is agreed), any COD fee, the total payable and whether the fee is paid.
* **Transport is the buyer's.** Only the order's buyer can request, negotiate, accept,
  reject, withdraw or cancel transport, and the buyer pays the fare. The farmer can see
  the job, its map and live tracking, read-only: the server answers 403 to any farmer
  write, and the UI shows a note instead of the buttons. Jobs a farmer requested before
  this change keep their history.
* `/admin` shows the orders still waiting for the fee (with the amount), the Biponi fees
  collected, open transport requests, completed deliveries, driver fees collected and
  agreed, and agent reviews in the last 30 days.

Tests: `backend/tests/test_confirmation_fee_postgres.py`; amounts adjusted in
`test_payments_postgres.py::test_cod_with_a_biponi_driver` (the fee is paid by bKash first).

## What is not verified yet

* **Real bKash:** no sandbox or production call has been made, because no merchant
  credentials were available. The client follows bKash's published Tokenized Checkout v2
  API and is tested against a mock. The request and response shapes were checked against
  bKash's developer documentation on 2026-12-15 (see the sandbox checklist). Field names
  and error codes must still be confirmed in the sandbox.
* **bKash refunds:** implemented against the published API and not exercised for real. They
  need refund permission on the merchant account.
* **Webhooks/IPN:** not implemented. The browser return plus server-side query and
  reconciliation cover delayed or missed returns.
* **Payouts:** manual by design. Nothing sends money automatically.
* **Confirmation fee screens:** checked by server-side rendering tests only, the same as
  the rest of checkout.
* **bKash sandbox (17 Dec 2026):** the integration was tested against an HTTP-level double of
  the v2 sandbox API (`backend/tests/bkash_sandbox_double.py`), driving the real client, the
  real services and a real PostgreSQL: success, failure, insufficient balance, debit block,
  cancel, expiry, duplicate callbacks, query settlement, refund, no-token-granted, and COD.
  **No request was made to bKash's real sandbox**, because no sandbox credentials were
  available to this work. The endpoints were reachable from the development machine.
* **Browser:** the payment pages were checked by type checking, server-side rendering tests
  and a production build, not by clicking through them in a signed-in browser session.
